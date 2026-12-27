package workspace

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"odfr-ui/internal/odfr"
)

type RunSummary struct {
	SolverMode    string          `json:"solverMode,omitempty"`
	SolverStatus  string          `json:"solverStatus,omitempty"`
	Label         string          `json:"label"`
	ModelID       string          `json:"modelId,omitempty"`
	Managed       bool            `json:"managed,omitempty"`
	Legacy        bool            `json:"legacy,omitempty"`
	Origin        *ModelingOrigin `json:"origin,omitempty"`
	StartStale    bool            `json:"startStale,omitempty"`
	HasStart      bool            `json:"hasStart"`
	HasFinish     bool            `json:"hasFinish"`
	HasResultPar  bool            `json:"hasResultPar"`
	HasResultOdf  bool            `json:"hasResultOdf"`
	StartSSEW     *float64        `json:"startSSEW,omitempty"`
	FinishSSEW    *float64        `json:"finishSSEW,omitempty"`
	FinishSSEUnw  *float64        `json:"finishSSEUnw,omitempty"`
	DeltaSSEW     *float64        `json:"deltaSSEW,omitempty"`
	ModifiedAt    string          `json:"modifiedAt"`
	HasCovariance bool            `json:"hasCovariance"`
	CpuSeconds    *float64        `json:"cpuSeconds,omitempty"`
}

type RunResultSnapshot struct {
	Summary         RunSummary              `json:"summary"`
	ResultPars      []*odfr.ParFile         `json:"resultPars"`
	ResultOdf       *odfr.OdfFile           `json:"resultOdf,omitempty"`
	Variables       []odfr.ActiveVariable   `json:"variables"`
	Covariance      *odfr.CovarianceSummary `json:"covariance,omitempty"`
	LossHistory     []LossPoint             `json:"lossHistory"`
	Issues          []string                `json:"issues"`
	minpackFinished bool
}

func ListRuns(dir string, nam *odfr.NamFile, task int) ([]RunSummary, error) {
	if err := validateRunTask(nam, task); err != nil {
		return nil, err
	}
	hasManaged := len(DiscoverModelings(dir, nam)) > 0
	labels := append([]string{""}, Labels(dir, nam)...)
	runs := make([]RunSummary, 0, len(labels))
	history := loadLegacyHistory(dir)
	for _, label := range labels {
		target, err := ResolveRunTarget(dir, nam, label)
		if err != nil {
			return nil, err
		}
		res := readRunResultForTarget(dir, nam, target, task, false)
		includeEmpty := target.Managed || (label == "" && hasManaged)
		if !res.Summary.HasStart && !res.Summary.HasFinish && !includeEmpty {
			continue
		}
		readDiagnostics(dir, nam, target.Effective.Tasks[task], target.Label, task, &res, history)
		runs = append(runs, res.Summary)
	}
	sort.SliceStable(runs, func(i, j int) bool {
		left, _ := time.Parse(time.RFC3339Nano, runs[i].ModifiedAt)
		right, _ := time.Parse(time.RFC3339Nano, runs[j].ModifiedAt)
		if !left.Equal(right) {
			return left.After(right)
		}
		return runs[i].Label < runs[j].Label
	})
	return runs, nil
}

func LoadRunResult(dir string, nam *odfr.NamFile, label string, task int) (*RunResultSnapshot, error) {
	if err := validateRunTask(nam, task); err != nil {
		return nil, err
	}
	target, err := ResolveRunTarget(dir, nam, label)
	if err != nil {
		return nil, err
	}
	result := readRunResultForTarget(dir, nam, target, task, true)
	readDiagnostics(dir, nam, target.Effective.Tasks[task], target.Label, task, &result, loadLegacyHistory(dir))
	if result.Variables == nil {
		result.Variables = []odfr.ActiveVariable{}
	}
	return &result, nil
}

func validateRunTask(nam *odfr.NamFile, task int) error {
	if nam == nil || task < 0 || task >= len(nam.Tasks) || len(nam.Tasks[task].Spectra) == 0 {
		return errors.New("select an available task")
	}
	return nil
}

func loadLegacyHistory(dir string) []historyBlock {
	data, _ := os.ReadFile(filepath.Join(dir, "history"))
	return historyBlocks(data)
}

// A new Calc can publish a start without replacing the previous Fit.
func latestInputManifest(dir string, nam *odfr.NamFile, summary RunSummary, task int) *RunManifest {
	var start, finish *RunManifest
	if summary.HasStart {
		start = LoadRunManifest(dir, nam, summary.Label, task, false)
	}
	if summary.HasFinish {
		finish = LoadRunManifest(dir, nam, summary.Label, task, true)
	}
	if start == nil {
		return finish
	}
	if finish == nil {
		return start
	}
	startTime, _ := time.Parse(time.RFC3339Nano, start.FinishedAt)
	finishTime, _ := time.Parse(time.RFC3339Nano, finish.FinishedAt)
	if startTime.After(finishTime) {
		return start
	}
	return finish
}

func readRunResultForTarget(dir string, nam *odfr.NamFile, target *RunTarget, task int, full bool) RunResultSnapshot {
	labeled := target.Effective.Tasks[task]
	var originCopy *ModelingOrigin
	if target.Descriptor != nil {
		o := target.Descriptor.Origin
		originCopy = &o
	}
	result := RunResultSnapshot{
		Summary: RunSummary{
			Label:   target.Label,
			ModelID: target.ModelID,
			Managed: target.Managed,
			Legacy:  target.Legacy,
			Origin:  originCopy,
		},
		LossHistory: []LossPoint{},
		Issues:      []string{},
	}
	var modified time.Time
	touchTime := func(path string) {
		if strings.TrimSpace(path) == "" {
			return
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			return
		}
		if info.ModTime().After(modified) {
			modified = info.ModTime()
		}
	}
	has := func(relative string) bool {
		if strings.TrimSpace(relative) == "" {
			return false
		}
		info, err := os.Stat(Resolve(dir, relative))
		if err != nil || !info.Mode().IsRegular() {
			return false
		}
		if info.ModTime().After(modified) {
			modified = info.ModTime()
		}
		return true
	}
	summary := &result.Summary
	summary.HasResultPar = true
	for i, spec := range labeled.Spectra {
		start := target.StartPath(task, i)
		if has(start) {
			summary.HasStart = true
			if summary.StartSSEW == nil {
				summary.StartSSEW, _, _, _ = datLoss(Resolve(dir, start))
			}
		}
		if has(spec.SpecOut) {
			summary.HasFinish = true
			if summary.FinishSSEW == nil {
				var fitStatus string
				summary.FinishSSEW, summary.FinishSSEUnw, summary.SolverMode, fitStatus = datLoss(Resolve(dir, spec.SpecOut))
				if summary.SolverMode == "minpack" {
					summary.SolverStatus = fitStatus
				}
				result.minpackFinished = i == 0 && odfr.MinpackConverged(fitStatus) &&
					summary.FinishSSEW != nil && summary.FinishSSEUnw != nil
			}
		}
		if !has(spec.ParOut) {
			summary.HasResultPar = false
		}
	}
	summary.HasResultOdf = has(labeled.OdfOut)
	if summary.StartSSEW != nil && summary.FinishSSEW != nil {
		delta := *summary.FinishSSEW - *summary.StartSSEW
		summary.DeltaSSEW = &delta
	}
	if !summary.HasStart && !summary.HasFinish && (target.Managed || target.Label == "") {
		touchTime(target.DescriptorPath)
		for _, spec := range labeled.Spectra {
			touchTime(Resolve(dir, spec.ParIn))
		}
		if strings.TrimSpace(labeled.OdfIn) != "" {
			touchTime(Resolve(dir, labeled.OdfIn))
		}
	}
	if !modified.IsZero() {
		summary.ModifiedAt = modified.UTC().Format(time.RFC3339Nano)
	}
	if (summary.HasFinish || summary.HasStart) && (target.Managed || target.Label == "") {
		if manifest := latestInputManifest(dir, nam, *summary, task); manifest != nil {
			for i, spec := range labeled.Spectra {
				expected := manifest.InputHashes[fmt.Sprintf("parIn/%d", i+1)]
				if expected == "" || strings.TrimSpace(spec.ParIn) == "" {
					continue
				}
				if actual, err := hashManifestFile(Resolve(dir, spec.ParIn)); err == nil && actual != expected {
					summary.StartStale = true
					break
				}
			}
			if !summary.StartStale && strings.TrimSpace(labeled.OdfIn) != "" {
				if expected := manifest.InputHashes["odfIn"]; expected != "" {
					if actual, err := hashManifestFile(Resolve(dir, labeled.OdfIn)); err == nil && actual != expected {
						summary.StartStale = true
					}
				}
			}
		}
	}
	if full {
		result.readModels(dir, labeled, labeled)
	}
	return result
}

func readRunResult(dir string, nam *odfr.NamFile, labeled odfr.NamTask, label string, task int, full bool) RunResultSnapshot {
	if target, err := ResolveRunTarget(dir, nam, label); err == nil {
		target.Effective.Tasks[task] = labeled
		return readRunResultForTarget(dir, nam, target, task, full)
	}
	multiple := SpectrumCount(nam) > 1
	starts := make([][]string, len(nam.Tasks))
	starts[task] = make([]string, len(labeled.Spectra))
	for i, spec := range labeled.Spectra {
		starts[task][i] = StartPath(nam.Tasks[task].Spectra[i], spec, label, multiple)
	}
	eff := *nam
	eff.Tasks = append([]odfr.NamTask(nil), nam.Tasks...)
	eff.Tasks[task] = labeled
	return readRunResultForTarget(dir, nam, &RunTarget{
		Label:      label,
		Legacy:     label != "",
		Effective:  &eff,
		StartPaths: starts,
	}, task, full)
}

func (result *RunResultSnapshot) readModels(dir string, original, labeled odfr.NamTask) {
	if result.ResultPars != nil {
		return
	}
	result.ResultPars = make([]*odfr.ParFile, len(labeled.Spectra))
	complete := true
	for i, spec := range labeled.Spectra {
		if strings.TrimSpace(spec.ParOut) != "" {
			parsed, err := odfr.ReadPar(Resolve(dir, spec.ParOut))
			result.ResultPars[i] = parsed
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				result.Issues = append(result.Issues, err.Error())
			}
		}
		complete = complete && result.ResultPars[i] != nil
	}
	first := result.ResultPars[0]
	if first != nil && first.Kcontrol == 0 && result.minpackFinished {
		// Global losses and convergence status describe the same task in
		// every final DAT. Incomplete or mixed outputs cannot own covariance.
		for _, spec := range labeled.Spectra[1:] {
			weighted, unweighted, _, status := datLoss(Resolve(dir, spec.SpecOut))
			if !odfr.MinpackConverged(status) || weighted == nil || unweighted == nil ||
				!matchesLoss(*weighted, *result.Summary.FinishSSEW) ||
				!matchesLoss(*unweighted, *result.Summary.FinishSSEUnw) {
				result.minpackFinished = false
				break
			}
		}
	}
	if first == nil && result.Summary.HasResultOdf {
		first, _ = odfr.ReadPar(Resolve(dir, original.Spectra[0].ParIn))
	}
	if first != nil && result.Summary.HasResultOdf {
		parsed, err := odfr.ReadResultOdf(Resolve(dir, labeled.OdfOut), labeled.Spectra[0].OdfType, len(first.Sites))
		result.ResultOdf = parsed
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			result.Issues = append(result.Issues, err.Error())
		}
	}
	if complete && (result.ResultOdf != nil || labeled.Spectra[0].OdfType < 2) {
		result.Variables = odfr.ActiveVariables(result.ResultPars, result.ResultOdf)
		if result.Variables == nil {
			result.Variables = []odfr.ActiveVariable{}
		}
	}
}

func (result RunResultSnapshot) covarianceAllowed() bool {
	if result.Summary.FinishSSEW == nil || len(result.Variables) == 0 || len(result.ResultPars) == 0 {
		return false
	}
	first := result.ResultPars[0]
	return first != nil && first.KeyCov != 0 && (first.Kcontrol == 3 ||
		first.Kcontrol == 0 && result.minpackFinished && result.Summary.FinishSSEUnw != nil)
}

func readDiagnostics(dir string, nam *odfr.NamFile, labeled odfr.NamTask, label string, task int, result *RunResultSnapshot, legacy []historyBlock) {
	if !result.Summary.HasFinish {
		return
	}
	cache, known := loadFitMetadata(dir, nam, labeled, label, task)
	if known {
		if cache == nil {
			return
		}
		result.Summary.CpuSeconds = cache.CpuSeconds
		if result.Summary.SolverMode == "nl2sno" && cache.CpuSeconds != nil {
			result.Summary.SolverStatus = cache.NL2Status
		}
		if cache.LossHistory != nil {
			result.LossHistory = cache.LossHistory
		}
		if cache.Covariance != nil {
			result.readModels(dir, labeled, labeled)
			if result.covarianceAllowed() && cache.Covariance.Nprm == len(result.Variables) &&
				len(cache.Covariance.Sigmas) == len(result.Variables) &&
				matchesLoss(cache.Covariance.SSEW, *result.Summary.FinishSSEW) &&
				(result.Summary.FinishSSEUnw == nil || matchesLoss(cache.Covariance.SSEUnw, *result.Summary.FinishSSEUnw)) {
				result.Covariance = cache.Covariance
			}
		}
	} else if len(legacy) > 0 && !result.Summary.Managed {
		result.readModels(dir, labeled, labeled)
		count := -1
		if result.Variables != nil {
			count = len(result.Variables)
		}
		block, report := matchedHistory(legacy, task, labeled, count, result.Summary)
		if report != nil {
			result.Summary.CpuSeconds = report.CpuSeconds
			if result.Summary.SolverMode == "nl2sno" && report.CpuSeconds != nil {
				result.Summary.SolverStatus = report.NL2Status
			}
			covariance, err := covarianceOf(dir, block, report, *result)
			if err != nil {
				result.Issues = append(result.Issues, err.Error())
			}
			result.Covariance = covariance
		}
	}
	result.Summary.HasCovariance = result.Covariance != nil
}

var datLossField = regexp.MustCompile(`\b(SSE_W|SSE_UNW)[ \t]*=[ \t]*([^ \t]+)`)

func datLoss(path string) (weighted *float64, unweighted *float64, mode, fitStatus string) {
	file, err := os.Open(path)
	if err != nil {
		return nil, nil, "", ""
	}
	defer file.Close()
	// All global loss fields are written before the first spectrum row.
	reader := bufio.NewScanner(io.LimitReader(file, 64*1024))
	reader.Buffer(make([]byte, 4096), 64*1024)
	for i := 0; i < 32 && reader.Scan(); i++ {
		line := strings.TrimSpace(reader.Text())
		if strings.HasPrefix(line, "Hexp") || strings.HasPrefix(line, "Hmod") {
			break
		}
		if m, status := odfr.DatMode(line); m != "" || status != "" {
			mode, fitStatus = m, status
		}
		for _, field := range datLossField.FindAllStringSubmatch(line, -1) {
			number := strings.NewReplacer("D", "E", "d", "e").Replace(field[2])
			value, err := strconv.ParseFloat(number, 64)
			if err != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
				continue
			}
			if field[1] == "SSE_W" {
				weighted = &value
			} else {
				unweighted = &value
			}
		}
		if weighted != nil && unweighted != nil {
			break
		}
	}
	return weighted, unweighted, mode, fitStatus
}
