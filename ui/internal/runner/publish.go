package runner

import (
	"bufio"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type preparedOutput struct {
	target      string
	replacement string
	backup      string
	createOnly  bool
}

// publish prepares every replacement before touching any existing outputs.
// If an installation fails, earlier changes are rolled back in reverse order.
func publish(outputs []publication) error {
	_, _, err := publishWithFingerprints(outputs, ModeFit)
	return err
}

func publishWithFingerprints(outputs []publication, runMode string) ([]string, map[string][32]byte, error) {
	prepared := make([]preparedOutput, 0, len(outputs))
	defer func() {
		for _, file := range prepared {
			_ = os.Remove(file.replacement)
			if file.backup != "" {
				_ = os.Remove(file.backup)
			}
		}
	}()
	seen := map[string]bool{}
	validated := map[string]bool{}
	fingerprints := make(map[string][32]byte)
	var paths []string
	for _, file := range outputs {
		info, err := os.Stat(file.from)
		if file.optional && errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return nil, nil, fmt.Errorf("ODFR5 did not write %s. See the run log", file.to)
		}
		if file.format != outputAuxiliary && !validated[file.from] {
			if err := validateOutput(file); err != nil {
				return nil, nil, fmt.Errorf("invalid solver output: %w", err)
			}
			validated[file.from] = true
		}
		key, err := workspace.CanonicalPath(file.to)
		if err != nil {
			return nil, nil, err
		}
		if seen[key] {
			return nil, nil, fmt.Errorf("multiple outputs resolve to %s", file.to)
		}
		seen[key] = true
		if err := os.MkdirAll(filepath.Dir(file.to), 0o755); err != nil {
			return nil, nil, err
		}
		previous, err := os.Lstat(file.to)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, nil, err
		}
		createOnly := runMode == ModeCalc && !file.preview
		if createOnly && previous != nil {
			return nil, nil, fmt.Errorf("result appeared during calculation: %s", file.to)
		}
		mode := os.FileMode(0o644)
		if previous != nil {
			if !previous.Mode().IsRegular() {
				return nil, nil, fmt.Errorf("output %s is not a regular file", file.to)
			}
			mode = previous.Mode().Perm()
		}
		hash := sha256.New()
		replacement, err := prepareCopy(file.from, file.to, mode, file.header, hash)
		if err != nil {
			return nil, nil, err
		}
		prepared = append(prepared, preparedOutput{target: file.to, replacement: replacement, createOnly: createOnly})
		paths = append(paths, file.to)
		fingerprints[file.to] = [32]byte(hash.Sum(nil))
		if previous != nil {
			backup, err := prepareCopy(file.to, file.to, mode, nil, nil)
			if err != nil {
				return nil, nil, err
			}
			prepared[len(prepared)-1].backup = backup
			if err := os.Chtimes(backup, previous.ModTime(), previous.ModTime()); err != nil {
				return nil, nil, err
			}
		}
	}
	for i, file := range prepared {
		install := os.Rename
		if file.createOnly {
			install = installNewResult
		}
		if err := install(file.replacement, file.target); err != nil {
			for j := i - 1; j >= 0; j-- {
				previous := &prepared[j]
				if previous.backup == "" {
					err = errors.Join(err, os.Remove(previous.target))
					continue
				}
				if restoreErr := os.Rename(previous.backup, previous.target); restoreErr != nil {
					err = errors.Join(err, fmt.Errorf("restore %s from %s: %w", previous.target, previous.backup, restoreErr))
				}
				// When restoration failed, keep the backup for recovery.
				previous.backup = ""
			}
			return nil, nil, err
		}
	}
	return paths, fingerprints, nil
}

// Do not replace a result that appeared since the preflight check. The
// temporary file is in the destination directory. On filesystems without
// hard links (e.g. exFAT), exclusive creation provides the same protection.
func installNewResult(source, target string) error {
	if err := os.Link(source, target); err == nil || errors.Is(err, os.ErrExist) {
		return err
	}
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if err = errors.Join(err, out.Close()); err != nil {
		return errors.Join(err, os.Remove(target))
	}
	return nil
}

func validateOutput(file publication) error {
	data, err := os.ReadFile(file.from)
	if err != nil {
		return fmt.Errorf("read output for %s: %w", file.to, err)
	}
	switch file.format {
	case outputSpectrum:
		curve, err := odfr.ParseODFRDat(file.to, data)
		if err != nil {
			return err
		}
		if len(curve.Hmod) == 0 {
			return fmt.Errorf("%s: ODFR model spectrum is empty", file.to)
		}
	case outputPAR:
		par, err := odfr.ParsePar(file.to, data)
		if err != nil {
			return err
		}
		if file.siteCount > 0 && len(par.Sites) != file.siteCount {
			return fmt.Errorf("%s: expected %d PAR sites, found %d", file.to, file.siteCount, len(par.Sites))
		}
	case outputODF:
		_, err := odfr.ParseResultOdf(file.to, data, file.odfType, file.siteCount)
		return err
	}
	return nil
}

func prepareCopy(source, target string, mode os.FileMode, header []byte, mirror io.Writer) (string, error) {
	input, err := os.Open(source)
	if err != nil {
		return "", err
	}
	defer input.Close()
	output, err := os.CreateTemp(filepath.Dir(target), ".odfr-publish-*")
	if err != nil {
		return "", err
	}
	name := output.Name()
	committed := false
	defer func() {
		if !committed {
			_ = os.Remove(name)
		}
	}()
	err = output.Chmod(mode)
	if err == nil {
		var writer io.Writer = output
		if mirror != nil {
			writer = io.MultiWriter(output, mirror)
		}
		reader := bufio.NewReader(input)
		if header != nil {
			var firstLine string
			firstLine, err = reader.ReadString('\n')
			if err == nil {
				newline := "\n"
				if strings.HasSuffix(firstLine, "\r\n") {
					newline = "\r\n"
				}
				_, err = writer.Write(header)
				if err == nil {
					_, err = io.WriteString(writer, newline)
				}
			}
		}
		if err == nil {
			_, err = io.Copy(writer, reader)
		}
	}
	if err = errors.Join(err, output.Close()); err != nil {
		return "", err
	}
	committed = true
	return name, nil
}
