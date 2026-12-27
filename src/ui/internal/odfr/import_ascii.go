package odfr

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var (
	asciiFreqAssign  = regexp.MustCompile(`(?i)(?:^|[\s#%*;/,(])(?:mw[ \t]*freq(?:uency)?|freq(?:uency)?\.?|частота)[ \t]*[:=][ \t]*([+-]?(?:[0-9]+(?:[.,][0-9]+)?|[0-9]+\.|\.[0-9]+)(?:[eEdD][+-]?[0-9]+)?)(?:[ \t]*(ghz|mhz|khz|hz|ггц|мгц|кгц|гц))?(?:[ \t,;)\]]|$)`)
	asciiMWFQ        = regexp.MustCompile(`(?i)(?:^|[\s#%*;/,(])mwfq[ \t]*[:=]?[ \t]+([+-]?(?:[0-9]+(?:[.,][0-9]+)?|[0-9]+\.|\.[0-9]+)(?:[eEdD][+-]?[0-9]+)?)(?:[ \t]*(ghz|mhz|khz|hz|ггц|мгц|кгц|гц))?(?:[ \t,;)\]]|$)`)
	decimalCommaNum  = regexp.MustCompile(`^[+-]?[0-9]+,[0-9]+(?:[eEdD][+-]?[0-9]+)?$`)
	multiSpaceSplit  = regexp.MustCompile(`[ \t]{2,}`)
	unitMilliTeslaRe = regexp.MustCompile(`(?i)(?:^|[\s(\[/,])(mT|millitesla|мТл)(?:$|[\s)\]/,;:])`)
	unitGaussWordRe  = regexp.MustCompile(`(?i)(?:^|[\s(\[/,])(gauss|гс)(?:$|[\s)\]/,;:])`)
	unitGaussSymRe   = regexp.MustCompile(`(?:^|[\s(\[/,])G(?:$|[\s)\]/,;:])`)
	unitTeslaWordRe  = regexp.MustCompile(`(?i)(?:^|[\s(\[/,])(tesla|тл)(?:$|[\s)\]/,;:])`)
	unitTeslaSymRe   = regexp.MustCompile(`(?:^|[\s(\[/,])T(?:$|[\s)\]/,;:])`)
	unitTeslaBktRe   = regexp.MustCompile(`[\[(][ \t]*T[ \t]*[\])]`)
)

// InspectRawSpectrumFile reads a Bruker BES3T (.DTA/.DSC), ODFR .esr, or generic ASCII/CSV table.
// Negative xCol/yCol default to 0 and 1 respectively.
func InspectRawSpectrumFile(path string, xCol, yCol int) (*RawSpectrum, error) {
	if err := requireRegularFile(path); err != nil {
		return nil, err
	}
	ext := strings.ToLower(filepath.Ext(path))
	if ext == ".dta" || ext == ".dsc" {
		return ReadBES3T(path)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if hasESRHeader(data) {
		return inspectESRBytes(path, data, xCol, yCol)
	}
	return inspectASCIIBytes(path, data, xCol, yCol)
}

func hasESRHeader(data []byte) bool {
	body := stripUTF8BOM(data)
	for len(body) > 0 {
		var line []byte
		if idx := bytes.IndexByte(body, '\n'); idx >= 0 {
			line = body[:idx+1]
			body = body[idx+1:]
		} else {
			line = body
			body = nil
		}
		field := line[:min(12, len(line))]
		if strings.TrimRight(string(field), " \r\n") == "Spectr:" {
			return true
		}
	}
	return false
}

func inspectESRBytes(path string, data []byte, xCol, yCol int) (*RawSpectrum, error) {
	if xCol < 0 {
		xCol = 0
	}
	if yCol < 0 {
		yCol = 1
	}
	if xCol == yCol || xCol < 0 || xCol >= 2 || yCol < 0 || yCol >= 2 {
		return nil, fmt.Errorf("некорректный выбор столбцов X=%d, Y=%d (всего столбцов: 2)", xCol, yCol)
	}
	spec, err := ParseESR(path, data, 0, 1)
	if err != nil {
		return nil, err
	}
	if len(spec.Hexp) < 2 {
		return nil, fmt.Errorf("%s: в файле ESR недостаточно точек спектра (%d)", path, len(spec.Hexp))
	}
	var freqGHz float64
	if v, ok := spec.Metadata["freq_ghz"].(float64); ok && finite(v) && v > 0 {
		freqGHz = v
	}
	x, y := spec.Hexp, spec.Sexp
	if xCol == 1 && yCol == 0 {
		x, y = spec.Sexp, spec.Hexp
	}
	return &RawSpectrum{
		Format:       "esr",
		SourceName:   filepath.Base(path),
		X:            x,
		Y:            y,
		FreqGHz:      freqGHz,
		DetectedUnit: "G",
		ColumnCount:  2,
		ColumnNames:  []string{"H (G)", "S"},
		XCol:         xCol,
		YCol:         yCol,
		Warnings:     []string{},
	}, nil
}

type asciiCell struct {
	val   float64
	valid bool
}

type asciiParsedTable struct {
	delim         string
	firstDataLine int
	columnCount   int
	rows          [][]asciiCell
}

func inspectASCIIBytes(path string, data []byte, xCol, yCol int) (*RawSpectrum, error) {
	clean := stripUTF8BOM(data)
	text := decode(clean, detectEncoding(clean))
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	lines := strings.Split(text, "\n")

	var table *asciiParsedTable
	for _, delim := range []string{";", "\t", " ", ","} {
		candidate, err := tryParseASCIITable(lines, delim)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		if candidate != nil {
			table = candidate
			break
		}
	}
	if table == nil {
		return nil, fmt.Errorf("%s: не удалось распознать таблицу числовых данных спектра", path)
	}

	if xCol < 0 {
		xCol = 0
	}
	if yCol < 0 {
		yCol = 1
	}
	if xCol == yCol || xCol < 0 || xCol >= table.columnCount || yCol < 0 || yCol >= table.columnCount {
		return nil, fmt.Errorf("некорректный выбор столбцов X=%d, Y=%d (всего столбцов: %d)", xCol, yCol, table.columnCount)
	}

	x := make([]float64, 0, len(table.rows))
	y := make([]float64, 0, len(table.rows))
	for _, row := range table.rows {
		if xCol < len(row) && yCol < len(row) && row[xCol].valid && row[yCol].valid {
			x = append(x, row[xCol].val)
			y = append(y, row[yCol].val)
		}
	}
	if len(x) < 2 {
		return nil, fmt.Errorf("%s: недостаточно числовых точек в выбранных столбцах (%d)", path, len(x))
	}

	headerLines := lines[:table.firstDataLine]
	freqGHz := extractASCIIFrequency(headerLines)
	colNames := extractASCIIColumnNames(headerLines, table.delim, table.columnCount)
	detectedUnit := extractASCIIUnit(colNames[xCol], headerLines, table.delim, xCol)

	return &RawSpectrum{
		Format:       "ascii",
		SourceName:   filepath.Base(path),
		X:            x,
		Y:            y,
		FreqGHz:      freqGHz,
		DetectedUnit: detectedUnit,
		ColumnCount:  table.columnCount,
		ColumnNames:  colNames,
		XCol:         xCol,
		YCol:         yCol,
		Warnings:     []string{},
	}, nil
}

func isASCIIComment(trimmed string) bool {
	return strings.HasPrefix(trimmed, "#") ||
		strings.HasPrefix(trimmed, "%") ||
		strings.HasPrefix(trimmed, "*") ||
		strings.HasPrefix(trimmed, "//")
}

func stripASCIICommentPrefix(trimmed string) string {
	switch {
	case strings.HasPrefix(trimmed, "//"):
		return strings.TrimSpace(trimmed[2:])
	case strings.HasPrefix(trimmed, "#"), strings.HasPrefix(trimmed, "%"), strings.HasPrefix(trimmed, "*"):
		return strings.TrimSpace(trimmed[1:])
	default:
		return trimmed
	}
}

func tryParseASCIITable(lines []string, delim string) (*asciiParsedTable, error) {
	allowDecimalComma := delim != ","
	firstDataLine := -1
	maxCols := 0
	var rows [][]asciiCell

	for idx, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" || isASCIIComment(trimmed) {
			continue
		}
		if delim != " " && !strings.Contains(rawLine, delim) {
			if firstDataLine >= 0 && len(rows) >= 2 {
				break
			}
			continue
		}
		cells, ok, nonFinite := parseASCIIRow(rawLine, delim, allowDecimalComma)
		if nonFinite {
			return nil, fmt.Errorf("строка %d: обнаружено неконечное числовое значение (NaN/Inf)", idx+1)
		}
		if !ok {
			if firstDataLine >= 0 && len(rows) >= 2 {
				// Stop cleanly at trailing text footer after data block.
				break
			}
			// Reset if a stray single numeric line preceded the real header/table.
			firstDataLine = -1
			maxCols = 0
			rows = rows[:0]
			continue
		}
		if firstDataLine < 0 {
			firstDataLine = idx
		}
		if len(cells) > maxCols {
			maxCols = len(cells)
		}
		rows = append(rows, cells)
	}
	if len(rows) < 2 || maxCols < 2 {
		return nil, nil
	}
	return &asciiParsedTable{
		delim:         delim,
		firstDataLine: firstDataLine,
		columnCount:   maxCols,
		rows:          rows,
	}, nil
}

func splitASCIILine(line, delim string) []string {
	if delim == " " {
		return strings.Fields(line)
	}
	parts := strings.Split(line, delim)
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	// Ignore a single trailing empty cell caused by a line-ending delimiter.
	if len(parts) > 2 && parts[len(parts)-1] == "" {
		parts = parts[:len(parts)-1]
	}
	return parts
}

func parseASCIIRow(line, delim string, allowDecimalComma bool) (cells []asciiCell, ok bool, nonFinite bool) {
	parts := splitASCIILine(line, delim)
	if len(parts) < 2 {
		return nil, false, false
	}
	cells = make([]asciiCell, len(parts))
	validCount := 0
	for i, raw := range parts {
		if raw == "" {
			if delim == " " {
				return nil, false, false
			}
			continue
		}
		v, parsed, isNonFinite := parseASCIIFloat(raw, allowDecimalComma)
		if isNonFinite {
			return nil, false, true
		}
		if !parsed {
			return nil, false, false
		}
		cells[i] = asciiCell{val: v, valid: true}
		validCount++
	}
	if validCount < 2 {
		return nil, false, false
	}
	return cells, true, false
}

func parseASCIIFloat(token string, allowDecimalComma bool) (val float64, ok bool, nonFinite bool) {
	if token == "" || strings.Contains(token, "_") {
		return 0, false, false
	}
	lower := strings.ToLower(token)
	if lower == "nan" || lower == "+nan" || lower == "-nan" ||
		lower == "inf" || lower == "+inf" || lower == "-inf" ||
		lower == "infinity" || lower == "+infinity" || lower == "-infinity" {
		return 0, false, true
	}
	normalized := token
	if allowDecimalComma && strings.Contains(normalized, ",") {
		if !decimalCommaNum.MatchString(normalized) {
			return 0, false, false
		}
		normalized = strings.Replace(normalized, ",", ".", 1)
	}
	v, err := readReal(normalized)
	if err != nil {
		return 0, false, false
	}
	if !finite(v) {
		return 0, false, true
	}
	return v, true, false
}

func extractASCIIFrequency(headerLines []string) float64 {
	for _, rawLine := range headerLines {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if m := asciiFreqAssign.FindStringSubmatch(line); len(m) > 0 {
			if freq, ok := convertASCIIFrequency(m[1], m[2], false); ok {
				return freq
			}
		}
		if m := asciiMWFQ.FindStringSubmatch(line); len(m) > 0 {
			if freq, ok := convertASCIIFrequency(m[1], m[2], true); ok {
				return freq
			}
		}
	}
	return 0
}

func convertASCIIFrequency(rawNum, rawUnit string, defaultHz bool) (float64, bool) {
	num := rawNum
	if strings.Contains(num, ",") && !strings.Contains(num, ".") {
		num = strings.Replace(num, ",", ".", 1)
	}
	val, err := readReal(num)
	if err != nil || !finite(val) || val <= 0 {
		return 0, false
	}
	unit := strings.ToLower(strings.TrimSpace(rawUnit))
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

func extractASCIIColumnNames(headerLines []string, delim string, colCount int) []string {
	// Walk backwards from just above the data block to locate the header row.
	// Skip a pure unit subheader row like "[mT];[a.u.]" if a real title row sits right above it.
	var candidate []string
	var unitCandidate []string
	for i := len(headerLines) - 1; i >= 0; i-- {
		trimmed := strings.TrimSpace(headerLines[i])
		if trimmed == "" {
			continue
		}
		body := stripASCIICommentPrefix(trimmed)
		if body == "" {
			continue
		}
		parts := splitHeaderColumns(body, delim, colCount)
		if len(parts) != colCount {
			if candidate != nil || unitCandidate != nil {
				break
			}
			continue
		}
		if isPureUnitRow(parts) {
			if unitCandidate == nil {
				unitCandidate = parts
				continue
			}
			break
		}
		candidate = parts
		break
	}
	if candidate != nil && unitCandidate != nil {
		for i := range candidate {
			if unitCandidate[i] != "" && !strings.Contains(candidate[i], unitCandidate[i]) {
				candidate[i] = fmt.Sprintf("%s (%s)", candidate[i], strings.Trim(unitCandidate[i], "()[]"))
			}
		}
	}
	if candidate == nil {
		candidate = unitCandidate
	}
	if candidate != nil {
		return candidate
	}
	names := make([]string, colCount)
	for i := range colCount {
		names[i] = fmt.Sprintf("Col %d", i+1)
	}
	return names
}

func splitHeaderColumns(line, delim string, colCount int) []string {
	cleanParts := func(raw []string) []string {
		out := make([]string, 0, len(raw))
		for _, item := range raw {
			item = strings.TrimSpace(strings.Trim(item, `"'`))
			if item != "" {
				out = append(out, item)
			}
		}
		return out
	}
	if delim != " " && strings.Contains(line, delim) {
		if parts := cleanParts(splitASCIILine(line, delim)); len(parts) == colCount {
			return parts
		}
	}
	if delim == " " {
		if strings.Contains(line, "=") {
			return nil
		}
		if parts := cleanParts(multiSpaceSplit.Split(line, -1)); len(parts) == colCount {
			return parts
		}
		if parts := cleanParts(strings.Fields(line)); len(parts) == colCount {
			return parts
		}
	}
	for _, alt := range []string{"\t", ";", ","} {
		if alt != delim && strings.Contains(line, alt) {
			if parts := cleanParts(splitASCIILine(line, alt)); len(parts) == colCount {
				return parts
			}
		}
	}
	return nil
}

func isPureUnitRow(parts []string) bool {
	for _, p := range parts {
		stripped := strings.TrimSpace(strings.Trim(p, "()[]"))
		if stripped == "" || len(stripped) > 12 {
			return false
		}
		lower := strings.ToLower(stripped)
		switch lower {
		case "g", "gauss", "гс", "mt", "мтл", "t", "tesla", "тл", "a.u.", "au", "arb", "arb.u.", "отн.ед.", "counts", "v", "mv", "s", "ms", "ns", "ghz", "mhz", "-":
			continue
		default:
			return false
		}
	}
	return true
}

func extractASCIIUnit(xColName string, headerLines []string, delim string, xCol int) string {
	if unit := detectUnitInColumnName(xColName); unit != "" {
		return unit
	}
	// Check raw header lines from bottom to top for explicit field unit hints.
	for i := len(headerLines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(headerLines[i])
		if line == "" {
			continue
		}
		if parts := splitHeaderColumns(stripASCIICommentPrefix(line), delim, max(xCol+1, 2)); len(parts) > xCol {
			if unit := detectUnitInColumnName(parts[xCol]); unit != "" {
				return unit
			}
		}
		if unit := detectUnitInHeaderLine(line); unit != "" {
			return unit
		}
	}
	return "G"
}

func detectUnitInColumnName(name string) string {
	if unitMilliTeslaRe.MatchString(name) {
		return "mT"
	}
	if unitGaussWordRe.MatchString(name) || unitGaussSymRe.MatchString(name) {
		return "G"
	}
	if unitTeslaWordRe.MatchString(name) || unitTeslaSymRe.MatchString(name) {
		return "T"
	}
	return ""
}

func detectUnitInHeaderLine(line string) string {
	if unitMilliTeslaRe.MatchString(line) {
		return "mT"
	}
	if unitGaussWordRe.MatchString(line) {
		return "G"
	}
	if unitTeslaWordRe.MatchString(line) || unitTeslaBktRe.MatchString(line) {
		return "T"
	}
	return ""
}
