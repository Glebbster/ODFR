package workspace

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"odfr-ui/internal/odfr"
)

// SavePreparedEsrRequest specifies source inspection, preprocessing, and target save mode.
type SavePreparedEsrRequest struct {
	Dir         string              `json:"dir"`
	NamPath     string              `json:"namPath"`
	Task        int                 `json:"task"`
	Spectrum    int                 `json:"spectrum"`
	SourcePath  string              `json:"sourcePath"`
	XCol        int                 `json:"xCol"`
	YCol        int                 `json:"yCol"`
	Options     odfr.EsrPrepOptions `json:"options"`
	FreqGHz     float64             `json:"freqGHz"`
	SaveMode    string              `json:"saveMode"`    // "new" | "replace"
	NewFilename string              `json:"newFilename"` // required when saveMode == "new"
	AttachToNam bool                `json:"attachToNam"` // optional when saveMode == "new" && nam != nil
}

// SavedPreparedEsr describes the committed ESR path and any backup created in replace mode.
type SavedPreparedEsr struct {
	Filename            string
	Backup              string
	WrittenFingerprints map[string][sha256.Size]byte `json:"-"`
}

// SavePreparedEsr re-reads the raw source, runs deterministic preprocessing on Go side,
// validates the generated .esr round-trip, and commits transactionally.
// The caller must hold the workspace lock for dir.
func SavePreparedEsr(dir string, nam *odfr.NamFile, req SavePreparedEsrRequest) (SavedPreparedEsr, error) {
	if req.SaveMode != "new" && req.SaveMode != "replace" {
		return SavedPreparedEsr{}, fmt.Errorf("неизвестный режим сохранения ESR %q", req.SaveMode)
	}
	if !promotionFinite(req.FreqGHz) || req.FreqGHz < 0 {
		return SavedPreparedEsr{}, errors.New("частота должна быть неотрицательным конечным числом")
	}
	if strings.TrimSpace(req.SourcePath) == "" {
		return SavedPreparedEsr{}, errors.New("не указан исходный файл спектра")
	}
	sourcePath := Resolve(dir, req.SourcePath)

	var replaceTarget string
	var replaceInfo os.FileInfo
	var replaceOriginal []byte
	if req.SaveMode == "replace" {
		if err := validateRunTask(nam, req.Task); err != nil {
			return SavedPreparedEsr{}, err
		}
		selected := nam.Tasks[req.Task]
		if req.Spectrum < 0 || req.Spectrum >= len(selected.Spectra) {
			return SavedPreparedEsr{}, errors.New("select an available spectrum")
		}
		specIn := selected.Spectra[req.Spectrum].SpecIn
		if strings.TrimSpace(specIn) == "" {
			return SavedPreparedEsr{}, errors.New("у выбранного спектра не задан файл SpecIn")
		}
		var err error
		replaceTarget, err = promotionLocalPath(dir, specIn)
		if err != nil {
			return SavedPreparedEsr{}, err
		}
		replaceInfo, err = os.Lstat(replaceTarget)
		if err != nil {
			return SavedPreparedEsr{}, err
		}
		if !replaceInfo.Mode().IsRegular() {
			return SavedPreparedEsr{}, fmt.Errorf("%s должен быть обычным файлом ESR", replaceTarget)
		}
		sourceInfo, err := os.Stat(sourcePath)
		if err != nil {
			return SavedPreparedEsr{}, err
		}
		if !os.SameFile(sourceInfo, replaceInfo) {
			return SavedPreparedEsr{}, errors.New("режим замены разрешён только для текущего файла SpecIn спектра")
		}
		replaceOriginal, err = os.ReadFile(replaceTarget)
		if err != nil {
			return SavedPreparedEsr{}, err
		}
	}

	raw, err := odfr.InspectRawSpectrumFile(sourcePath, req.XCol, req.YCol)
	if err != nil {
		return SavedPreparedEsr{}, err
	}
	prepared, err := odfr.PreprocessSpectrum(raw.X, raw.Y, req.Options)
	if err != nil {
		return SavedPreparedEsr{}, err
	}
	esrBytes, err := formatAndValidatePreparedESR(raw.SourceName, req.Options, req.FreqGHz, prepared)
	if err != nil {
		return SavedPreparedEsr{}, err
	}

	writes := make(promotionWrites)
	result := SavedPreparedEsr{WrittenFingerprints: make(map[string][sha256.Size]byte)}
	if req.SaveMode == "new" {
		result.Filename, err = saveNewPreparedESR(dir, nam, req, writes, esrBytes, result.WrittenFingerprints)
	} else {
		result.Filename = replaceTarget
		result.Backup, err = replacePreparedESR(writes, replaceTarget, replaceOriginal, replaceInfo, esrBytes)
	}
	if err != nil {
		return SavedPreparedEsr{}, errors.Join(err, writes.rollback())
	}
	result.WrittenFingerprints[result.Filename] = sha256.Sum256(esrBytes)
	if result.Backup != "" {
		result.WrittenFingerprints[result.Backup] = sha256.Sum256(replaceOriginal)
	}
	return result, nil
}

func formatAndValidatePreparedESR(sourceName string, opts odfr.EsrPrepOptions, freqGHz float64, prepared *odfr.PreparedSpectrum) ([]byte, error) {
	n := len(prepared.H)
	if n < 4 || n != len(prepared.Y) {
		return nil, errors.New("После обрезки должно остаться минимум 4 точки")
	}
	for i := range n {
		h, y := prepared.H[i], prepared.Y[i]
		if !promotionFinite(h) || !promotionFinite(y) {
			return nil, fmt.Errorf("неконечное значение спектра в точке %d", i+1)
		}
		if h <= 0 {
			return nil, errors.New("В спектре есть неположительные значения поля. Установите Hmin > 0")
		}
		if i > 0 && h <= prepared.H[i-1] {
			return nil, fmt.Errorf("значения поля должны строго возрастать (точка %d)", i+1)
		}
	}

	unitLabel := opts.FieldUnit
	if unitLabel == "" {
		unitLabel = "G"
	}
	cleanSource := strings.NewReplacer("\r", " ", "\n", " ").Replace(strings.TrimSpace(sourceName))
	var out bytes.Buffer
	fmt.Fprintf(&out, "# Prepared by ODFR5-UI (source=%s, unit=%s, baseline=%d, sg=%d)\n",
		cleanSource, unitLabel, opts.BaselineOrder, opts.SgWindow)
	if freqGHz > 0 {
		fmt.Fprintf(&out, "Freq. = %s\n", formatPreparedFloat(freqGHz))
	}
	out.WriteString("Spectr:\n")
	for i := range n {
		fmt.Fprintf(&out, "%s %s\n", formatPreparedFloat(prepared.H[i]), formatPreparedFloat(prepared.Y[i]))
	}

	data := out.Bytes()
	roundTrip, err := odfr.ParseESR("prepared.esr", data, 0, 1)
	if err != nil {
		return nil, fmt.Errorf("проверка чтения ESR не прошла: %w", err)
	}
	if n <= 4096 {
		if len(roundTrip.Hexp) != n {
			return nil, fmt.Errorf("ODFR сохранит только %d из %d точек при чтении ESR", len(roundTrip.Hexp), n)
		}
	} else if len(roundTrip.Hexp) < 4 || len(roundTrip.Hexp) > 4096 {
		return nil, fmt.Errorf("некорректное число точек после проверки чтения ESR: %d", len(roundTrip.Hexp))
	}
	for i, field := range roundTrip.Hexp {
		if !promotionFinite(field) || !promotionFinite(roundTrip.Sexp[i]) || field <= 0 {
			return nil, fmt.Errorf("некорректная точка спектра после проверки чтения ESR (%d)", i+1)
		}
		if i > 0 && field <= roundTrip.Hexp[i-1] {
			return nil, fmt.Errorf("сетка поля потеряла строгое возрастание после записи ESR (точка %d)", i+1)
		}
	}
	if freqGHz > 0 {
		if parsedFreq, ok := roundTrip.Metadata["freq_ghz"].(float64); !ok || !promotionFinite(parsedFreq) || parsedFreq <= 0 {
			return nil, errors.New("не удалось подтвердить частоту в заголовке ESR")
		}
	}
	return data, nil
}

func formatPreparedFloat(v float64) string {
	if v == 0 {
		v = 0
	}
	return strconv.FormatFloat(v, 'g', -1, 64)
}

func saveNewPreparedESR(dir string, nam *odfr.NamFile, req SavePreparedEsrRequest, writes promotionWrites, esrBytes []byte, fingerprints map[string][sha256.Size]byte) (string, error) {
	name := req.NewFilename
	if err := validateSynthesisName(name); err != nil {
		return "", fmt.Errorf("некорректное имя файла ESR: %w", err)
	}
	if strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("имя файла ESR не должно содержать разделителей пути: %q", name)
	}
	if !strings.EqualFold(filepath.Ext(name), ".esr") || stem(name) == "" {
		return "", errors.New("файл должен иметь расширение .esr")
	}
	target, err := promotionLocalPath(dir, name)
	if err != nil {
		return "", err
	}

	if req.AttachToNam && nam != nil {
		if err := validateRunTask(nam, req.Task); err != nil {
			return "", err
		}
		if req.Spectrum < 0 || req.Spectrum >= len(nam.Tasks[req.Task].Spectra) {
			return "", errors.New("select an available spectrum")
		}
		namPath, err := promotionLocalPath(dir, nam.Path)
		if err != nil {
			return "", err
		}
		next, err := ApplyLabel(nam, "")
		if err != nil {
			return "", err
		}
		next.Tasks[req.Task].Spectra[req.Spectrum].SpecIn = name
		updatedNam, err := odfr.MarshalNam(next)
		if err != nil {
			return "", fmt.Errorf("update NAM spectrum path: %w", err)
		}
		if sameCanonicalPath(dir, nam.Path) {
			if err := RecoverSolverNam(dir); err != nil {
				return "", err
			}
		}
		namInfo, err := unchangedPromotionFile(namPath, nam.Source)
		if err != nil {
			return "", err
		}
		if err := createPreparedExclusive(writes, target, esrBytes, 0o644); err != nil {
			return "", err
		}
		if err := replacePromotionFile(namPath, nam.Source, updatedNam, namInfo); err != nil {
			return "", err
		}
		fingerprints[namPath] = sha256.Sum256(updatedNam)
		return target, nil
	}

	if err := createPreparedExclusive(writes, target, esrBytes, 0o644); err != nil {
		return "", err
	}
	return target, nil
}

func replacePreparedESR(writes promotionWrites, target string, original []byte, info os.FileInfo, esrBytes []byte) (string, error) {
	backup, err := createNumberedBackup(writes, target, original, info.Mode().Perm()|0o200)
	if err != nil {
		return "", err
	}
	if err := replacePromotionFile(target, original, esrBytes, info); err != nil {
		return "", err
	}
	return backup, nil
}

func createPreparedExclusive(writes promotionWrites, path string, data []byte, mode os.FileMode) error {
	if err := writeExclusive(path, data, mode); err != nil {
		return fmt.Errorf("create %s: %w", path, err)
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	writes[path] = info
	return nil
}

func createNumberedBackup(writes promotionWrites, target string, data []byte, mode os.FileMode) (string, error) {
	path := target + ".bak"
	if err := createPreparedExclusive(writes, path, data, mode); !errors.Is(err, os.ErrExist) {
		return path, err
	}
	for i := 1; ; i++ {
		path = fmt.Sprintf("%s.bak.%d", target, i)
		if err := createPreparedExclusive(writes, path, data, mode); !errors.Is(err, os.ErrExist) {
			return path, err
		}
	}
}
