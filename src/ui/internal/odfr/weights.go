package odfr

import "fmt"

// ParseWeightRecords uses the same record ordering as the solver's sequential
// list-directed scalar READ. A record supplies its first value; blank/comment
// lines are skipped, and a null entry leaves the default weight at one.
func ParseWeightRecords(path string, data []byte) (values []float64, issues []string) {
	doc := newReader(path, data, detectEncoding(data))
	for line := 1; doc.pos < len(data); line++ {
		tokens, _, _ := doc.line()
		if len(tokens) == 0 {
			continue
		}
		if tokens[0].null {
			values = append(values, 1)
			continue
		}
		value, err := readReal(tokens[0].text)
		if err != nil || !finite(value) {
			issues = append(issues, fmt.Sprintf("%s:%d: expected a finite weight", path, line))
			continue
		}
		values = append(values, value)
	}
	return values, issues
}
