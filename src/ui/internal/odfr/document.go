// Package odfr reads the list-directed input formats and spectral outputs of ODFR5.
package odfr

import (
	"bytes"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	UTF8        = "utf-8"
	Windows1251 = "windows-1251"
)

// Bytes 0x80 through 0xff of the Windows Cyrillic code page.
const cp1251 = "ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ" +
	"\u00a0ЎўЈ¤Ґ¦§Ё©Є«¬\u00ad®Ї°±Ііґµ¶·ё№є»јЅѕї" +
	"АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя"

func detectEncoding(data []byte) string {
	if !utf8.Valid(data) {
		return Windows1251
	}
	return UTF8
}

// DecodeText reads ODFR output text written in UTF-8 or Windows Cyrillic.
func DecodeText(data []byte) string {
	return decode(data, detectEncoding(data))
}

func decode(data []byte, encoding string) string {
	if encoding != Windows1251 {
		return string(data)
	}
	var result strings.Builder
	alphabet := []rune(cp1251)
	for _, b := range data {
		if b < 128 {
			result.WriteByte(b)
		} else {
			result.WriteRune(alphabet[b-128])
		}
	}
	return result.String()
}

func encode(value, encoding string) ([]byte, error) {
	if encoding == "" || encoding == UTF8 {
		return []byte(value), nil
	}
	if encoding != Windows1251 {
		return nil, fmt.Errorf("unsupported encoding %q", encoding)
	}
	var result []byte
	alphabet := []rune(cp1251)
	for _, r := range value {
		if r < 128 {
			result = append(result, byte(r))
		} else if index := slices.Index(alphabet, r); index >= 0 {
			result = append(result, byte(index+128))
		} else {
			return nil, fmt.Errorf("character %q cannot be represented in %s", r, encoding)
		}
	}
	return result, nil
}

type token struct {
	start, end int
	text       string
	null       bool
	stop       bool
}

type record struct {
	id, suffix string
	start, end int
	tokens     []token
	values     []string
}

type document struct {
	path, encoding string
	source         []byte
	reading        bool
	pos            int
	records        []record
	left           []token
	err            error
}

func newReader(path string, data []byte, encoding string) *document {
	pos := 0
	if bytes.HasPrefix(data, []byte{0xef, 0xbb, 0xbf}) {
		pos = 3
	}
	return &document{path: path, encoding: encoding, source: data, reading: true, pos: pos}
}

func (d *document) fail(format string, args ...any) {
	if d.err == nil {
		line := 1
		if len(d.records) > 0 && d.reading {
			start := d.records[len(d.records)-1].start
			line += bytes.Count(d.source[:start], []byte{'\n'})
		}
		d.err = fmt.Errorf("%s:%d: %s", d.path, line, fmt.Sprintf(format, args...))
	}
}

func (d *document) line() ([]token, int, int) {
	start := d.pos
	end := len(d.source)
	if next := bytes.IndexByte(d.source[start:], '\n'); next >= 0 {
		end = start + next + 1
	}
	d.pos = end
	line := d.source[start:end]
	separator := func(b byte) bool { return b == ' ' || b == '\t' || b == '\r' || b == '\n' }
	var tokens []token
	expectValue := true
	for i := 0; i < len(line); {
		if separator(line[i]) {
			i++
			continue
		}
		if line[i] == '!' {
			break
		}
		if line[i] == '/' && (i+1 == len(line) || separator(line[i+1]) || line[i+1] == '!') {
			tokens = append(tokens, token{start: start + i, end: start + i, null: true, stop: true})
			break
		}
		if line[i] == ',' {
			if expectValue {
				tokens = append(tokens, token{start: start + i, end: start + i, null: true})
			}
			expectValue = true
			i++
			continue
		}
		first := i
		repeat := 1
		for i < len(line) && line[i] >= '0' && line[i] <= '9' {
			i++
		}
		hasRepeat := i > first && i < len(line) && line[i] == '*'
		if hasRepeat {
			count, err := strconv.Atoi(string(line[first:i]))
			if err == nil && count > 0 && count <= 4096 {
				repeat = count
				i++
			} else {
				hasRepeat = false
				i = first
			}
		} else {
			i = first
		}
		firstValue := i
		value := ""
		if i < len(line) && (line[i] == '\'' || line[i] == '"') {
			quote := line[i]
			i++
			var content []byte
			for i < len(line) && line[i] != '\n' && line[i] != '\r' {
				if line[i] == quote {
					i++
					if i == len(line) || line[i] != quote {
						break
					}
				}
				content = append(content, line[i])
				i++
			}
			value = decode(content, d.encoding)
		} else {
			for i < len(line) && !separator(line[i]) && line[i] != ',' && line[i] != '!' {
				i++
			}
			value = decode(line[firstValue:i], d.encoding)
		}
		for j := 0; j < repeat; j++ {
			tokens = append(tokens, token{start: start + first, end: start + i, text: value, null: hasRepeat && firstValue == i})
		}
		expectValue = false
	}
	return tokens, start, end
}

// Each list-directed READ starts at a new record. It only consumes the requested
// fields, possibly over several physical lines, and ignores the trailing text.
func (d *document) row(id, suffix string, fields ...any) {
	d.left = nil
	r := record{id: id, suffix: suffix, start: d.pos, end: d.pos}
	d.records = append(d.records, r)
	if d.reading && d.err == nil {
		for len(d.left) == 0 && d.pos < len(d.source) {
			var start, end int
			d.left, start, end = d.line()
			current := &d.records[len(d.records)-1]
			current.start, current.end = start, end
		}
	}
	d.more(fields...)
}

func (d *document) more(fields ...any) {
	r := &d.records[len(d.records)-1]
	for _, field := range fields {
		if d.err != nil {
			return
		}
		if d.reading {
			for len(d.left) == 0 && d.pos < len(d.source) {
				d.left, _, r.end = d.line()
			}
			if len(d.left) == 0 {
				d.fail("%s: unexpected end of input", r.id)
				return
			}
			t := d.left[0]
			if !t.stop {
				d.left = d.left[1:]
			}
			if !t.null {
				var err error
				switch v := field.(type) {
				case *int:
					*v, err = strconv.Atoi(t.text)
				case *float64:
					*v, err = readReal(t.text)
				case *string:
					*v = t.text
				}
				if err != nil {
					d.fail("%s: invalid value %q", r.id, t.text)
					return
				}
			}
			r.tokens = append(r.tokens, t)
		}
		switch v := field.(type) {
		case *int:
			r.values = append(r.values, strconv.Itoa(*v))
		case *float64:
			if math.IsNaN(*v) || math.IsInf(*v, 0) {
				d.fail("%s: expected a finite number", r.id)
				return
			}
			r.values = append(r.values, strconv.FormatFloat(*v, 'g', -1, 64))
		case *string:
			r.values = append(r.values, quoteString(*v))
		}
	}
}

var omittedExponent = regexp.MustCompile(`^([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+))([+-][0-9]+)$`)

func readReal(value string) (float64, error) {
	number := omittedExponent.ReplaceAllString(value, "${1}e${2}")
	number = strings.NewReplacer("d", "e", "D", "E", "q", "e", "Q", "E").Replace(number)
	return strconv.ParseFloat(number, 64)
}

func quoteString(value string) string {
	// Quoting all constructed paths also protects slash, comma, and !.
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}

// Header lines are consumed by Fortran as a character field. Their remaining
// text is informational, so keep the complete original record on edits.
func (d *document) header(id, canonical string) {
	var ignored string
	if d.reading {
		d.row(id, "", &ignored)
		r := &d.records[len(d.records)-1]
		r.values, r.tokens = nil, nil
	} else {
		d.row(id, canonical)
	}
}

type replacement struct {
	start, end int
	text       string
}

func renderRow(r record) string {
	values := strings.Join(r.values, " ")
	if values != "" && r.suffix != "" {
		return values + "    " + r.suffix
	}
	return values + r.suffix
}

// patch replaces edited tokens within existing records and inserts/deletes
// complete records for changes in shape, such as a new nucleus or ODF rank.
func patch(original, edited *document) ([]byte, error) {
	if edited.err != nil {
		return nil, edited.err
	}
	if original == nil {
		var rows []string
		for _, r := range edited.records {
			rows = append(rows, renderRow(r))
		}
		return encode(strings.Join(rows, "\n")+"\n", edited.encoding)
	}
	if original.err != nil {
		return nil, original.err
	}
	eol := "\n"
	if bytes.Contains(original.source, []byte("\r\n")) {
		eol = "\r\n"
	}
	old := make(map[string]int, len(original.records))
	for i, r := range original.records {
		old[r.id] = i
	}
	var changes []replacement
	var pending []string
	index := 0
	for _, current := range edited.records {
		i, exists := old[current.id]
		if !exists {
			pending = append(pending, renderRow(current))
			continue
		}
		prior := original.records[i]
		for index < i {
			r := original.records[index]
			changes = append(changes, replacement{r.start, r.end, ""})
			index++
		}
		if len(pending) > 0 {
			changes = append(changes, replacement{prior.start, prior.start, strings.Join(pending, eol) + eol})
			pending = nil
		}
		changes = append(changes, changedTokens(prior, current)...)
		index++
	}
	for index < len(original.records) {
		r := original.records[index]
		changes = append(changes, replacement{r.start, r.end, ""})
		index++
	}
	if len(pending) > 0 {
		last := original.records[len(original.records)-1].end
		prefix := ""
		if last > 0 && original.source[last-1] != '\n' {
			prefix = eol
		}
		changes = append(changes, replacement{last, last, prefix + strings.Join(pending, eol) + eol})
	}
	var result bytes.Buffer
	start := 0
	for _, edit := range changes {
		result.Write(original.source[start:edit.start])
		data, err := encode(edit.text, edited.encoding)
		if err != nil {
			return nil, err
		}
		result.Write(data)
		start = edit.end
	}
	result.Write(original.source[start:])
	return result.Bytes(), nil
}

func changedTokens(old, current record) []replacement {
	if slices.Equal(old.values, current.values) {
		return nil
	}
	n := len(old.values)
	if len(current.values) < n {
		n = len(current.values)
	}
	var edits []replacement
	for i := 0; i < n; {
		item := old.tokens[i]
		j := i + 1
		for j < len(old.tokens) && old.tokens[j].start == item.start && old.tokens[j].end == item.end {
			j++
		}
		end := min(j, n)
		if end < j || !slices.Equal(old.values[i:end], current.values[i:end]) {
			text := strings.Join(current.values[i:end], " ")
			if item.stop {
				text += " "
			}
			edits = append(edits, replacement{item.start, item.end, text})
		}
		i = j
	}
	if len(current.values) < len(old.values) {
		first := old.tokens[len(current.values)]
		start := first.start
		if len(current.values) > 0 {
			// Remove separators up to the last omitted token. If the
			// former record continued, this also removes now-orphaned
			// physical lines and keeps the suffix on the retained row.
			start = old.tokens[len(current.values)-1].end
		}
		edits = append(edits, replacement{start, old.tokens[len(old.tokens)-1].end, ""})
	}
	if len(current.values) > len(old.values) {
		last := old.tokens[len(old.tokens)-1]
		text := " " + strings.Join(current.values[len(old.values):], " ")
		if last.stop {
			text += " "
		}
		edits = append(edits, replacement{last.end, last.end, text})
	}
	return edits
}
