package workspace

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"

	"odfr-ui/internal/odfr"
)

const historyAnchorSize = 256

// HistoryCursor captures the end of the history file before launching the fit.
// The GUI only associates appended history from that invocation with its result.
type HistoryCursor struct {
	file   os.FileInfo
	offset int64
	tail   []byte
}

func ReadHistoryCursor(dir string) (HistoryCursor, error) {
	file, err := os.Open(filepath.Join(dir, "history"))
	if errors.Is(err, os.ErrNotExist) {
		return HistoryCursor{}, nil
	}
	if err != nil {
		return HistoryCursor{}, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return HistoryCursor{}, err
	}
	c := HistoryCursor{file: info, offset: info.Size(), tail: make([]byte, min(historyAnchorSize, info.Size()))}
	if len(c.tail) > 0 {
		if _, err := file.ReadAt(c.tail, c.offset-int64(len(c.tail))); err != nil {
			return HistoryCursor{}, err
		}
	}
	return c, nil
}

func (c HistoryCursor) ReadAdded(dir string) ([]byte, error) {
	file, err := os.Open(filepath.Join(dir, "history"))
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() < c.offset || (c.file != nil && !os.SameFile(c.file, info)) {
		return nil, errors.New("solver history was replaced during the fit")
	}
	if len(c.tail) > 0 {
		now := make([]byte, len(c.tail))
		if _, err := file.ReadAt(now, c.offset-int64(len(now))); err != nil {
			return nil, err
		}
		if !bytes.Equal(c.tail, now) {
			return nil, errors.New("solver history changed before the recorded fit")
		}
	}
	if _, err := file.Seek(c.offset, io.SeekStart); err != nil {
		return nil, err
	}
	return io.ReadAll(file)
}

type historyBlock struct {
	task int
	data []byte
}

var simulationLine = regexp.MustCompile(`(?im)^\s*Simulation[ \t]+([0-9]+):[^\S\n]*$`)

func historyBlocks(history []byte) []historyBlock {
	locations := simulationLine.FindAllSubmatchIndex(history, -1)
	blocks := make([]historyBlock, 0, len(locations))
	for i, match := range locations {
		task, err := strconv.Atoi(string(history[match[2]:match[3]]))
		if err != nil {
			continue
		}
		end := len(history)
		if i+1 < len(locations) {
			end = locations[i+1][0]
		}
		blocks = append(blocks, historyBlock{task, history[match[0]:end]})
	}
	return blocks
}

func matchesLoss(actual, expected float64) bool {
	if expected == 0 {
		return actual == 0
	}
	return math.Abs(actual-expected) <= 1e-4*math.Abs(expected)
}

// pathRow matches the solver's fixed minimum-width name fields, permitting
// padding between paths while retaining spaces within each path.
func pathRow(prefix string, paths ...string) *regexp.Regexp {
	chunks := make([]string, len(paths))
	for i, path := range paths {
		chunks[i] = regexp.QuoteMeta(historyPath(strings.TrimSpace(path)))
	}
	return regexp.MustCompile("^" + prefix + strings.Join(chunks, `[ \t]+`) + "$")
}

func historyPath(path string) string {
	if runtime.GOOS == "windows" {
		return strings.ToLower(strings.ReplaceAll(path, "\\", "/"))
	}
	return path
}

func matchHistoryPaths(data []byte, expected odfr.NamTask) bool {
	odf := pathRow("", expected.OdfIn, expected.OdfOut)
	spectra := make([]*regexp.Regexp, len(expected.Spectra))
	for i, spec := range expected.Spectra {
		spectra[i] = pathRow(`files[ \t]*:[ \t]*`, spec.ParIn, spec.ParOut, spec.SpecIn, spec.SpecOut)
	}
	haveODF, found := false, 0
	for _, line := range strings.Split(odfr.DecodeText(data), "\n") {
		line = historyPath(strings.TrimSpace(line))
		if !haveODF {
			haveODF = odf.MatchString(line)
		}
		if strings.HasPrefix(line, "files") && found < len(spectra) {
			if !spectra[found].MatchString(line) {
				return false
			}
			found++
		}
		if haveODF && found == len(spectra) {
			return true
		}
	}
	return false
}

func matchedHistory(blocks []historyBlock, task int, executed odfr.NamTask, nprm int, report RunSummary) ([]byte, *odfr.HistoryReport) {
	if report.FinishSSEW == nil {
		return nil, nil
	}
	for i := len(blocks) - 1; i >= 0; i-- {
		block := blocks[i]
		if block.task != task+1 {
			continue
		}
		final := odfr.ParseHistoryReport(block.data)
		if final == nil || (nprm >= 0 && final.Nprm != nprm) || !matchesLoss(final.SSEW, *report.FinishSSEW) ||
			(report.FinishSSEUnw != nil && !matchesLoss(final.SSEUnw, *report.FinishSSEUnw)) ||
			!matchHistoryPaths(block.data, executed) {
			continue
		}
		return block.data, final
	}
	return nil, nil
}

func covarianceOf(dir string, block []byte, report *odfr.HistoryReport, result RunResultSnapshot) (*odfr.CovarianceSummary, error) {
	if len(block) == 0 || report == nil || !result.covarianceAllowed() {
		return nil, nil
	}
	return odfr.ParseFitHistoryCovariance(filepath.Join(dir, "history"), block, *report, result.ResultPars[0])
}

// StoreFitMetadata runs while the runner still holds the workspace lock, after
// all result files were published. The execution table carries the temporary
// names actually written to the Fortran history.
func StoreFitMetadata(dir string, original, labeled, execution *odfr.NamFile, label string, addedHistory []byte, losses map[int][]LossPoint, frames map[int][]LiveFrame) error {
	return storeFitMetadata(dir, original, labeled, execution, label, addedHistory, losses, frames, nil)
}

// StorePublishedFitMetadata binds diagnostics to the exact files installed by
// the staged fit. Call it under the publication lease.
func StorePublishedFitMetadata(dir string, original, labeled, execution *odfr.NamFile, label string, addedHistory []byte, losses map[int][]LossPoint, frames map[int][]LiveFrame, installed map[string][sha256.Size]byte) error {
	published := canonicalPublishedFingerprints(dir, installed)
	return storeFitMetadata(dir, original, labeled, execution, label, addedHistory, losses, frames, published)
}

func storeFitMetadata(dir string, original, labeled, execution *odfr.NamFile, label string, addedHistory []byte, losses map[int][]LossPoint, frames map[int][]LiveFrame, published map[string][sha256.Size]byte) error {
	var errs []error
	history := historyBlocks(addedHistory)
	for task := range original.Tasks {
		outputs := labeled.Tasks[task]
		metadata := fitMetadata{LossHistory: losses[task+1]}
		if published != nil {
			if !hasPublishedModel(dir, outputs, published) {
				continue
			}
			fingerprint, err := fingerprintResult(dir, outputs, published)
			if err != nil {
				// Record that this fit was published without reliable cached
				// diagnostics. Do not fall back to unrelated legacy history.
				cacheErr := writeFitMetadata(dir, original, label, task, fitMetadata{}, nil)
				errs = append(errs, fmt.Errorf("task %d fit metadata: %w", task+1, errors.Join(err, cacheErr)))
				continue
			}
			metadata.Fingerprint = fingerprint
		}
		res := readRunResult(dir, original, outputs, label, task, true)
		if !res.Summary.HasFinish {
			if published != nil {
				cacheErr := writeFitMetadata(dir, original, label, task, fitMetadata{}, nil)
				errs = append(errs, fmt.Errorf("task %d fit metadata: %w", task+1, errors.Join(errors.New("result disappeared after publication"), cacheErr)))
			}
			continue
		}
		count := -1
		if res.Variables != nil {
			count = len(res.Variables)
		}
		block, report := matchedHistory(history, task, execution.Tasks[task], count, res.Summary)
		if report != nil {
			metadata.CpuSeconds = report.CpuSeconds
			if report.CpuSeconds != nil {
				metadata.NL2Status = report.NL2Status
			}
		}
		covariance, err := covarianceOf(dir, block, report, res)
		if err != nil {
			errs = append(errs, fmt.Errorf("task %d covariance: %w", task+1, err))
		}
		metadata.Covariance = covariance
		if published != nil {
			err = writeFitMetadata(dir, original, label, task, metadata, frames[task+1])
		} else {
			err = saveFitMetadata(dir, original, outputs, label, task, metadata, frames[task+1])
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("task %d fit metadata: %w", task+1, err))
		}
	}
	return errors.Join(errs...)
}
