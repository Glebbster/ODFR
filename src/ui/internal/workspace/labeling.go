package workspace

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode"

	"odfr-ui/internal/odfr"
)

func stem(path string) string {
	name := filepath.Base(path)
	return strings.TrimSuffix(name, filepath.Ext(name))
}

func ValidateLabel(label string) error {
	if label == "" {
		return nil
	}
	if strings.TrimSpace(label) != label || strings.HasSuffix(label, ".") ||
		strings.ContainsAny(label, `<>:"/\|?*`) || strings.IndexFunc(label, unicode.IsControl) >= 0 {
		return fmt.Errorf("invalid run label %q", label)
	}
	name, _, _ := strings.Cut(strings.ToUpper(label), ".")
	switch name {
	case "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
		"LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "COM¹", "COM²", "COM³", "LPT¹", "LPT²", "LPT³":
		return fmt.Errorf("invalid run label %q", label)
	}
	return nil
}

func inOutputSubdir(path string) bool {
	return filepath.Dir(path) != "."
}

func labeledPath(path, label, flatSuffix string) string {
	if strings.TrimSpace(path) == "" {
		return ""
	}
	if inOutputSubdir(path) {
		return filepath.ToSlash(filepath.Join(filepath.Dir(path), label, filepath.Base(path)))
	}
	return label + flatSuffix
}

func flatSpectrumSuffix(path, ext string, multiple bool) string {
	if multiple {
		return "_" + stem(path) + "_res" + ext
	}
	return "_res" + ext
}

func SpectrumCount(nam *odfr.NamFile) int {
	count := 0
	for _, task := range nam.Tasks {
		count += len(task.Spectra)
	}
	return count
}

// ApplyLabel derives output paths from an unchanged NAM without persisting it.
func ApplyLabel(nam *odfr.NamFile, label string) (*odfr.NamFile, error) {
	if err := ValidateLabel(label); err != nil {
		return nil, err
	}
	out := *nam
	out.Tasks = append([]odfr.NamTask(nil), nam.Tasks...)
	claimed := map[string]bool{}
	claim := func(path string) error {
		if strings.TrimSpace(path) == "" {
			return nil
		}
		key := filepath.Clean(path)
		if runtime.GOOS == "windows" {
			key = strings.ToLower(key)
		}
		if claimed[key] {
			return fmt.Errorf("multiple outputs resolve to %s for label %q", path, label)
		}
		claimed[key] = true
		return nil
	}
	multiple := SpectrumCount(nam) > 1
	for i := range out.Tasks {
		task := &out.Tasks[i]
		task.Spectra = append([]odfr.NamSpectrum(nil), task.Spectra...)
		if label == "" {
			continue
		}
		suffix := "_ODFres.par"
		if len(out.Tasks) > 1 {
			suffix = fmt.Sprintf("_task%d_ODFres.par", i+1)
		}
		task.OdfOut = labeledPath(task.OdfOut, label, suffix)
		if err := claim(task.OdfOut); err != nil {
			return nil, err
		}
		for j := range task.Spectra {
			spectrum := &task.Spectra[j]
			spectrum.ParOut = labeledPath(spectrum.ParOut, label, flatSpectrumSuffix(spectrum.ParOut, ".par", multiple))
			spectrum.SpecOut = labeledPath(spectrum.SpecOut, label, flatSpectrumSuffix(spectrum.SpecOut, ".dat", multiple))
			if err := claim(spectrum.ParOut); err != nil {
				return nil, err
			}
			if err := claim(spectrum.SpecOut); err != nil {
				return nil, err
			}
		}
	}
	return &out, nil
}

func fallbackStartBase(spec odfr.NamSpectrum) string {
	for _, candidate := range []string{spec.SpecIn, spec.ParIn} {
		if s := stem(candidate); s != "" {
			return s
		}
	}
	return "spectrum"
}

func StartPath(original, labeled odfr.NamSpectrum, label string, multiple bool) string {
	if strings.TrimSpace(original.SpecOut) == "" {
		base := fallbackStartBase(original)
		if label != "" {
			if multiple {
				return label + "_" + base + "_start.dat"
			}
			return label + "_start.dat"
		}
		return base + "_start.dat"
	}
	if label != "" && !inOutputSubdir(original.SpecOut) {
		if multiple {
			return label + "_" + stem(original.SpecOut) + "_start.dat"
		}
		return label + "_start.dat"
	}
	return strings.TrimSuffix(labeled.SpecOut, filepath.Ext(labeled.SpecOut)) + "_start.dat"
}

// Labels discovers managed modelings and saved legacy starts or finishes that match this NAM's output layout.
func Labels(dir string, nam *odfr.NamFile) []string {
	found := map[string]bool{}
	seenCase := map[string]bool{}
	for _, desc := range DiscoverModelings(dir, nam) {
		found[desc.Name] = true
		seenCase[normalizePathCase(desc.Name)] = true
	}
	for _, label := range legacyLabels(dir, nam) {
		key := normalizePathCase(label)
		if seenCase[key] {
			continue
		}
		seenCase[key] = true
		found[label] = true
	}
	return sortedLabels(found)
}

func legacyLabels(dir string, nam *odfr.NamFile) []string {
	if nam == nil {
		return nil
	}
	found := map[string]bool{}
	multiple := SpectrumCount(nam) > 1
	valid := func(label string) bool {
		return label != "" && ValidateLabel(label) == nil
	}
	for _, task := range nam.Tasks {
		for _, spectrum := range task.Spectra {
			path := spectrum.SpecOut
			searchDir := dir
			if strings.TrimSpace(path) != "" {
				searchDir = Resolve(dir, filepath.Dir(path))
			}
			baseOut := ""
			if strings.TrimSpace(path) != "" {
				baseOut = normalizePathCase(filepath.Base(path))
			}
			baseStart := normalizePathCase(filepath.Base(StartPath(spectrum, spectrum, "", multiple)))
			entries, err := os.ReadDir(searchDir)
			if err != nil {
				continue
			}
			var suffixes []string
			if strings.TrimSpace(path) != "" {
				suffixes = append(suffixes, flatSpectrumSuffix(path, ".dat", multiple))
				if multiple {
					suffixes = append(suffixes, "_"+stem(path)+"_start.dat")
				} else {
					suffixes = append(suffixes, "_start.dat")
				}
			} else if multiple {
				suffixes = append(suffixes, "_"+fallbackStartBase(spectrum)+"_start.dat")
			} else {
				suffixes = append(suffixes, "_start.dat")
			}
			for _, entry := range entries {
				if strings.TrimSpace(path) != "" && inOutputSubdir(path) {
					if !entry.IsDir() || !valid(entry.Name()) {
						continue
					}
					finish := labeledPath(path, entry.Name(), "")
					labeled := spectrum
					labeled.SpecOut = finish
					start := StartPath(spectrum, labeled, entry.Name(), multiple)
					if regularFile(Resolve(dir, finish)) || regularFile(Resolve(dir, start)) {
						found[entry.Name()] = true
					}
					continue
				}
				if entry.IsDir() {
					continue
				}
				entryKey := normalizePathCase(entry.Name())
				if entryKey == baseOut || entryKey == baseStart {
					continue
				}
				for _, suffix := range suffixes {
					label, matched := strings.CutSuffix(entry.Name(), suffix)
					if matched && valid(label) {
						found[label] = true
					}
				}
			}
		}
	}
	return sortedLabels(found)
}
