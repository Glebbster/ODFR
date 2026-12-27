package odfr

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// RawSpectrum holds an unprocessed spectrum loaded from a spectrometer or text file.
type RawSpectrum struct {
	Format       string    `json:"format"`       // "bes3t" | "ascii" | "esr"
	SourceName   string    `json:"sourceName"`
	X            []float64 `json:"x"`
	Y            []float64 `json:"y"`
	FreqGHz      float64   `json:"freqGHz"`
	DetectedUnit string    `json:"detectedUnit"` // "G" | "mT" | "T"
	ColumnCount  int       `json:"columnCount"`
	ColumnNames  []string  `json:"columnNames"`
	XCol         int       `json:"xCol"`
	YCol         int       `json:"yCol"`
	Warnings     []string  `json:"warnings"`
}

// ReadBES3T loads a Bruker BES3T spectrum pair (.DTA/.DSC, plus .XGF for XTYP=IGD).
// The input path may point to either the .DTA or .DSC file (case-insensitive).
func ReadBES3T(path string) (*RawSpectrum, error) {
	if err := requireRegularFile(path); err != nil {
		return nil, err
	}
	ext := strings.ToLower(filepath.Ext(path))
	if ext != ".dta" && ext != ".dsc" {
		return nil, fmt.Errorf("%s: ожидается файл Bruker BES3T (.DTA или .DSC)", path)
	}
	dir := filepath.Dir(path)
	base := filepath.Base(path)
	stem := strings.TrimSuffix(base, filepath.Ext(base))

	var dtaPath, dscPath, xgfPath string
	if ext == ".dta" {
		dtaPath = path
	} else {
		dscPath = path
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		entryExt := filepath.Ext(name)
		entryStem := strings.TrimSuffix(name, entryExt)
		if !strings.EqualFold(entryStem, stem) {
			continue
		}
		full := filepath.Join(dir, name)
		switch strings.ToLower(entryExt) {
		case ".dta":
			if dtaPath == "" {
				dtaPath = full
			}
		case ".dsc":
			if dscPath == "" {
				dscPath = full
			}
		case ".xgf":
			if xgfPath == "" {
				xgfPath = full
			}
		}
	}
	if dscPath == "" {
		return nil, fmt.Errorf("%s: не найден парный файл описания .DSC", path)
	}
	if dtaPath == "" {
		return nil, fmt.Errorf("%s: не найден парный файл данных .DTA", path)
	}
	if err := requireRegularFile(dscPath); err != nil {
		return nil, err
	}
	if err := requireRegularFile(dtaPath); err != nil {
		return nil, err
	}

	dscRaw, err := os.ReadFile(dscPath)
	if err != nil {
		return nil, err
	}
	dsc := parseBES3TDescriptor(dscRaw)

	xpts, err := parseBES3TInt(dsc, "XPTS", true, 0)
	if err != nil || xpts < 2 {
		return nil, fmt.Errorf("%s: некорректное значение XPTS (требуется >= 2)", dscPath)
	}
	ypts, err := parseBES3TInt(dsc, "YPTS", false, 1)
	if err != nil || ypts < 1 {
		return nil, fmt.Errorf("%s: некорректное значение YPTS", dscPath)
	}

	warnings := []string{}
	if ypts > 1 {
		warnings = append(warnings, fmt.Sprintf("2D BES3T (YPTS=%d): загружен первый срез", ypts))
	}

	ikkf := strings.ToUpper(stripBES3TQuotes(dsc["IKKF"]))
	if ikkf == "" {
		ikkf = "REAL"
	}
	complexData := false
	switch ikkf {
	case "REAL":
	case "CPLX":
		complexData = true
		warnings = append(warnings, "Комплексный BES3T (CPLX): использована действительная часть")
	default:
		return nil, fmt.Errorf("%s: неподдерживаемый формат данных IKKF=%q", dscPath, ikkf)
	}

	irfmt := strings.ToUpper(stripBES3TQuotes(dsc["IRFMT"]))
	realSize, err := bes3tFormatSize(irfmt)
	if err != nil {
		return nil, fmt.Errorf("%s: неподдерживаемый числовой формат IRFMT=%q", dscPath, irfmt)
	}
	pointStride := realSize
	if complexData {
		iifmt := strings.ToUpper(stripBES3TQuotes(dsc["IIFMT"]))
		if iifmt == "" {
			iifmt = irfmt
		}
		imagSize, err := bes3tFormatSize(iifmt)
		if err != nil {
			return nil, fmt.Errorf("%s: неподдерживаемый числовой формат IIFMT=%q", dscPath, iifmt)
		}
		pointStride += imagSize
	}

	bseq := strings.ToUpper(stripBES3TQuotes(dsc["BSEQ"]))
	if bseq == "" {
		bseq = "BIG"
	}
	var order binary.ByteOrder
	switch bseq {
	case "BIG":
		order = binary.BigEndian
	case "LIT":
		order = binary.LittleEndian
	default:
		return nil, fmt.Errorf("%s: неподдерживаемый порядок байт BSEQ=%q", dscPath, bseq)
	}

	dtaInfo, err := os.Stat(dtaPath)
	if err != nil {
		return nil, err
	}
	neededBytes := int64(xpts) * int64(pointStride)
	if neededBytes <= 0 || dtaInfo.Size() < neededBytes {
		return nil, fmt.Errorf("%s: недостаточно данных .DTA (%d байт, требуется минимум %d)", dtaPath, dtaInfo.Size(), neededBytes)
	}
	dtaRaw, err := os.ReadFile(dtaPath)
	if err != nil {
		return nil, err
	}
	if int64(len(dtaRaw)) < neededBytes {
		return nil, fmt.Errorf("%s: недостаточно данных .DTA (%d байт, требуется минимум %d)", dtaPath, len(dtaRaw), neededBytes)
	}

	y := make([]float64, xpts)
	for i := range xpts {
		offset := i * pointStride
		val := readBES3TNumber(dtaRaw[offset:offset+realSize], order, irfmt)
		if !finite(val) {
			return nil, fmt.Errorf("%s: неконечное значение интенсивности в точке %d", dtaPath, i+1)
		}
		y[i] = val
	}

	xtyp := strings.ToUpper(stripBES3TQuotes(dsc["XTYP"]))
	if xtyp == "" {
		xtyp = "IDX"
	}
	x := make([]float64, xpts)
	switch xtyp {
	case "IDX":
		xmin, err := parseBES3TFloat(dsc, "XMIN")
		if err != nil {
			return nil, fmt.Errorf("%s: отсутствует или некорректно значение XMIN", dscPath)
		}
		xwid, err := parseBES3TFloat(dsc, "XWID")
		if err != nil || xwid == 0 {
			return nil, fmt.Errorf("%s: отсутствует или некорректно значение XWID", dscPath)
		}
		denom := float64(xpts - 1)
		for i := range xpts {
			val := xmin + xwid*float64(i)/denom
			if !finite(val) {
				return nil, fmt.Errorf("%s: неконечное значение поля в точке %d", dscPath, i+1)
			}
			x[i] = val
		}
	case "IGD":
		if xgfPath == "" {
			return nil, fmt.Errorf("%s: для XTYP=IGD не найден файл оси поля .XGF", path)
		}
		if err := requireRegularFile(xgfPath); err != nil {
			return nil, err
		}
		xfmt := strings.ToUpper(stripBES3TQuotes(dsc["XFMT"]))
		if xfmt == "" {
			xfmt = "D"
		}
		xSize, err := bes3tFormatSize(xfmt)
		if err != nil {
			return nil, fmt.Errorf("%s: неподдерживаемый формат оси .XGF XFMT=%q", dscPath, xfmt)
		}
		xgfInfo, err := os.Stat(xgfPath)
		if err != nil {
			return nil, err
		}
		neededX := int64(xpts) * int64(xSize)
		if neededX <= 0 || xgfInfo.Size() < neededX {
			return nil, fmt.Errorf("%s: недостаточно данных .XGF (%d байт, требуется минимум %d)", xgfPath, xgfInfo.Size(), neededX)
		}
		xgfRaw, err := os.ReadFile(xgfPath)
		if err != nil {
			return nil, err
		}
		if int64(len(xgfRaw)) < neededX {
			return nil, fmt.Errorf("%s: недостаточно данных .XGF (%d байт, требуется минимум %d)", xgfPath, len(xgfRaw), neededX)
		}
		for i := range xpts {
			offset := i * xSize
			val := readBES3TNumber(xgfRaw[offset:offset+xSize], order, xfmt)
			if !finite(val) {
				return nil, fmt.Errorf("%s: неконечное значение поля .XGF в точке %d", xgfPath, i+1)
			}
			x[i] = val
		}
	default:
		return nil, fmt.Errorf("%s: неподдерживаемый тип оси XTYP=%q", dscPath, xtyp)
	}

	detectedUnit, unitWarning := parseBES3TUnit(dsc["XUNI"])
	if unitWarning != "" {
		warnings = append(warnings, unitWarning)
	}
	freqGHz := parseBES3TFrequency(dsc)

	xName := stripBES3TQuotes(dsc["XNAM"])
	if xName == "" {
		xName = "Field"
	}
	yName := stripBES3TQuotes(dsc["YNAM"])
	if yName == "" {
		yName = "Intensity"
	}

	return &RawSpectrum{
		Format:       "bes3t",
		SourceName:   base,
		X:            x,
		Y:            y,
		FreqGHz:      freqGHz,
		DetectedUnit: detectedUnit,
		ColumnCount:  2,
		ColumnNames:  []string{xName, yName},
		XCol:         0,
		YCol:         1,
		Warnings:     warnings,
	}, nil
}

func requireRegularFile(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s: путь не является обычным файлом", path)
	}
	return nil
}

func parseBES3TDescriptor(data []byte) map[string]string {
	text := decode(stripUTF8BOM(data), detectEncoding(stripUTF8BOM(data)))
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	params := make(map[string]string)
	for _, rawLine := range strings.Split(text, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "*") || strings.HasPrefix(line, "#") {
			continue
		}
		sep := strings.IndexAny(line, " \t=")
		if sep <= 0 {
			continue
		}
		key := strings.ToUpper(strings.TrimSpace(line[:sep]))
		val := strings.TrimSpace(line[sep:])
		val = strings.TrimLeft(val, "= \t")
		val = strings.TrimSpace(val)
		if key == "" || val == "" {
			continue
		}
		if _, exists := params[key]; !exists {
			params[key] = val
		}
	}
	return params
}

func stripUTF8BOM(data []byte) []byte {
	if len(data) >= 3 && data[0] == 0xef && data[1] == 0xbb && data[2] == 0xbf {
		return data[3:]
	}
	return data
}

func stripBES3TQuotes(value string) string {
	v := strings.TrimSpace(value)
	if len(v) >= 2 && ((v[0] == '\'' && v[len(v)-1] == '\'') || (v[0] == '"' && v[len(v)-1] == '"')) {
		v = v[1 : len(v)-1]
	}
	return strings.TrimSpace(v)
}

func parseBES3TInt(dsc map[string]string, key string, required bool, fallback int) (int, error) {
	raw, ok := dsc[key]
	if !ok || strings.TrimSpace(raw) == "" {
		if required {
			return 0, fmt.Errorf("missing %s", key)
		}
		return fallback, nil
	}
	fields := strings.Fields(stripBES3TQuotes(raw))
	if len(fields) == 0 {
		return 0, fmt.Errorf("empty %s", key)
	}
	return strconv.Atoi(fields[0])
}

func parseBES3TFloat(dsc map[string]string, key string) (float64, error) {
	raw, ok := dsc[key]
	if !ok || strings.TrimSpace(raw) == "" {
		return 0, fmt.Errorf("missing %s", key)
	}
	fields := strings.Fields(stripBES3TQuotes(raw))
	if len(fields) == 0 {
		return 0, fmt.Errorf("empty %s", key)
	}
	val, err := readReal(fields[0])
	if err != nil || !finite(val) {
		return 0, fmt.Errorf("invalid %s: %q", key, raw)
	}
	return val, nil
}

func bes3tFormatSize(format string) (int, error) {
	switch format {
	case "D":
		return 8, nil
	case "F", "I":
		return 4, nil
	case "S":
		return 2, nil
	default:
		return 0, errors.New("unsupported BES3T binary format")
	}
}

func readBES3TNumber(buf []byte, order binary.ByteOrder, format string) float64 {
	switch format {
	case "D":
		return math.Float64frombits(order.Uint64(buf[:8]))
	case "F":
		return float64(math.Float32frombits(order.Uint32(buf[:4])))
	case "I":
		return float64(int32(order.Uint32(buf[:4])))
	case "S":
		return float64(int16(order.Uint16(buf[:2])))
	default:
		return math.NaN()
	}
}

func parseBES3TUnit(raw string) (string, string) {
	unit := stripBES3TQuotes(raw)
	if unit == "" {
		return "G", ""
	}
	switch strings.ToLower(unit) {
	case "g", "gauss", "гс":
		return "G", ""
	case "mt", "millitesla", "мтл":
		return "mT", ""
	case "t", "tesla", "тл":
		return "T", ""
	default:
		return "G", fmt.Sprintf("Неизвестная единица поля XUNI=%q: использованы Гс (G)", unit)
	}
}

func parseBES3TFrequency(dsc map[string]string) float64 {
	if raw, ok := dsc["MWFQ"]; ok {
		if freq, ok := parseFrequencyValue(raw, true); ok {
			return freq
		}
	}
	if raw, ok := dsc["FREQUENCYMON"]; ok {
		if freq, ok := parseFrequencyValue(raw, false); ok {
			return freq
		}
	}
	return 0
}

func parseFrequencyValue(raw string, defaultHz bool) (float64, bool) {
	fields := strings.Fields(stripBES3TQuotes(raw))
	if len(fields) == 0 {
		return 0, false
	}
	val, err := readReal(fields[0])
	if err != nil || !finite(val) || val <= 0 {
		return 0, false
	}
	unit := ""
	if len(fields) > 1 {
		unit = strings.ToLower(strings.Trim(fields[1], ".,;"))
	}
	var ghz float64
	switch unit {
	case "ghz", "ггц":
		ghz = val
	case "mhz", "мгц":
		ghz = val / 1e3
	case "khz", "кгц":
		ghz = val / 1e6
	case "hz", "гц":
		ghz = val / 1e9
	default:
		if defaultHz || val > 1e6 {
			ghz = val / 1e9
		} else {
			ghz = val
		}
	}
	if finite(ghz) && ghz >= 0.1 && ghz <= 500 {
		return ghz, true
	}
	return 0, false
}
