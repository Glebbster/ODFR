package odfr

import (
	"fmt"
	"os"
)

const (
	MaxOdfRank         = 30
	MaxOdfCoefficients = 150
)

type OdfFile struct {
	Path            string    `json:"path"`
	Control         int       `json:"control"`
	PenFlg          int       `json:"penFlg"`
	PenLev          float64   `json:"penLev"`
	Knet            int       `json:"knet"`
	OdfType         int       `json:"odfType"`
	Sites           []OdfSite `json:"sites"`
	Raw             string    `json:"raw,omitempty"`
	Source          []byte    `json:"source,omitempty"`
	SourceOdfType   *int      `json:"sourceOdfType,omitempty"`
	SourceSiteCount *int      `json:"sourceSiteCount,omitempty"`
}

type OdfSite struct {
	Jmx    int      `json:"jmx"`
	KeyOdf int      `json:"keyOdf"`
	Rows   []OdfRow `json:"rows"`
}

type OdfRow struct {
	Rank         int        `json:"rank"`
	Coefficients []ParamVal `json:"coefficients"`
}

func ParseOdf(path string, data []byte, odfType, siteCount int) (*OdfFile, error) {
	return parseOdf(path, data, odfType, siteCount, false)
}

// ParseResultOdf requires the complete site section written by ODFwrite.
func ParseResultOdf(path string, data []byte, odfType, siteCount int) (*OdfFile, error) {
	return parseOdf(path, data, odfType, siteCount, true)
}

func parseOdf(path string, data []byte, odfType, siteCount int, resultFile bool) (*OdfFile, error) {
	result, doc := readOdf(path, data, odfType, siteCount)
	if doc.err != nil {
		if resultFile {
			return nil, fmt.Errorf("expected %d ODF site blocks in result: %w", siteCount, doc.err)
		}
		return nil, doc.err
	}
	if resultFile {
		if len(result.Sites) != siteCount {
			return nil, fmt.Errorf("%s: expected %d ODF site blocks in result, found %d", path, siteCount, len(result.Sites))
		}
		// ODFwrite puts site blocks before optional order-parameter reports.
		// Probe the next record with the site grammar so comments and reports
		// after the coefficients do not count as additional sites.
		if doc.pos < len(data) {
			tail := document{path: path, encoding: doc.encoding, source: data, reading: true, pos: doc.pos}
			visitOdfSite(&tail, result, &OdfSite{}, siteCount)
			if tail.err == nil {
				return nil, fmt.Errorf("%s: extra ODF site block %d; expected %d", path, siteCount+1, siteCount)
			}
		}
	}
	result.Raw = decode(data, doc.encoding)
	result.Source = append([]byte(nil), data...)
	result.SourceOdfType = &odfType
	result.SourceSiteCount = &siteCount
	return result, nil
}

func ReadOdf(path string, odfType, siteCount int) (*OdfFile, error) {
	return readOdfFile(path, odfType, siteCount, false)
}

// ReadResultOdf requires the complete site section written by ODFwrite.
// Input files can omit these blocks for ODF types 0 and 1.
func ReadResultOdf(path string, odfType, siteCount int) (*OdfFile, error) {
	return readOdfFile(path, odfType, siteCount, true)
}

func readOdfFile(path string, odfType, siteCount int, resultFile bool) (*OdfFile, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return parseOdf(path, data, odfType, siteCount, resultFile)
}

func readOdf(path string, data []byte, odfType, siteCount int) (*OdfFile, *document) {
	doc := newReader(path, data, detectEncoding(data))
	file := &OdfFile{Path: path, OdfType: odfType}
	odfHeader(doc, file)
	if siteCount < 0 || (odfType >= 2 && siteCount > len(data)-doc.pos) {
		doc.fail("impossible ODF site count %d", siteCount)
		return file, doc
	}
	for i := 0; i < siteCount && doc.err == nil; i++ {
		// Types 0 and 1 ignore the coefficient blocks, but ODFwrite
		// still emits them. Keep those blocks editable when present.
		pos, records := doc.pos, len(doc.records)
		site := OdfSite{}
		visitOdfSite(doc, file, &site, i)
		if doc.err != nil && odfType < 2 {
			doc.pos, doc.records, doc.err = pos, doc.records[:records], nil
			break
		}
		file.Sites = append(file.Sites, site)
	}
	return file, doc
}

func odfHeader(doc *document, file *OdfFile) {
	doc.row("ODF control", "1 - axial ODF, 2 - frozen ODF, 3 - orthorhombic to nonorthorhombic, 4 - reverse", &file.Control)
	doc.row("ODF penalty", "PenFlg, Penalty coefficient, integration net", &file.PenFlg, &file.PenLev, &file.Knet)
	if file.Control < 0 || file.Control > 4 || file.OdfType < 0 || file.OdfType > 3 {
		doc.fail("unsupported ODF type %d or control %d", file.OdfType, file.Control)
	}
}

func odfInputUsesOddM(odfType, control int) bool {
	if odfType < 2 || control == 3 {
		return false
	}
	return control == 4 || odfType == 3
}

func visitOdfSite(doc *document, file *OdfFile, site *OdfSite, index int) {
	prefix := fmt.Sprintf("ODF site %d ", index+1)
	doc.header(prefix+"heading", "ODF with neg.part")
	doc.row(prefix+"rank", "(order, keyODF)", &site.Jmx, &site.KeyOdf)
	if site.Jmx < 0 || site.Jmx > MaxOdfRank {
		doc.fail("Jmx %d outside 0–%d", site.Jmx, MaxOdfRank)
		return
	}
	oddM := odfInputUsesOddM(file.OdfType, file.Control)
	heading := "An0 Fl An2 Fl An4 Fl An6 Fl An8 Fl"
	if oddM {
		heading = "An0 Fl An1 Fl An2 Fl An3 Fl An4 Fl"
	}
	doc.header(prefix+"coefficients heading", heading)
	nrows := site.Jmx/2 + 1
	if doc.reading {
		site.Rows = make([]OdfRow, nrows)
	}
	if len(site.Rows) != nrows {
		doc.fail("%s: rank %d requires %d coefficient rows", prefix, site.Jmx, nrows)
		return
	}
	var total int
	for i := 0; i < nrows && doc.err == nil; i++ {
		rank := 2 * i
		count := i + 1
		if oddM {
			count = rank + 1
		}
		resultCount := count
		if file.OdfType >= 2 && file.Control == 3 {
			resultCount = rank + 1
		} else if file.OdfType >= 2 && file.Control == 4 {
			resultCount = i + 1
		}
		total += resultCount
		if total > MaxOdfCoefficients {
			doc.fail("%s exceeds %d effective coefficients", prefix, MaxOdfCoefficients)
			return
		}
		row := &site.Rows[i]
		if doc.reading {
			row.Rank = rank
			row.Coefficients = make([]ParamVal, count)
		}
		if row.Rank != rank || len(row.Coefficients) != count {
			doc.fail("%s: rank %d needs %d coefficients for type %d, control %d",
				prefix, rank, count, file.OdfType, file.Control)
			return
		}
		params := make([]*ParamVal, count)
		for i := range row.Coefficients {
			params[i] = &row.Coefficients[i]
		}
		doc.row(fmt.Sprintf("%sJ=%d", prefix, rank), "", paramFields(params)...)
	}
}

func MinimalOdf(odfType, siteCount int) *OdfFile {
	result := &OdfFile{OdfType: odfType, Knet: 3000}
	for i := 0; i < siteCount; i++ {
		result.Sites = append(result.Sites, OdfSite{Rows: []OdfRow{
			{Rank: 0, Coefficients: []ParamVal{{Value: 1}}},
		}})
	}
	return result
}

func MarshalOdf(file *OdfFile) ([]byte, error) {
	if file == nil {
		return nil, fmt.Errorf("missing ODF file")
	}
	doc := &document{path: file.Path, encoding: detectEncoding(file.Source)}
	odfHeader(doc, file)
	for i, site := range file.Sites {
		visitOdfSite(doc, file, &site, i)
	}
	var original *document
	if len(file.Source) > 0 {
		odfType, siteCount := file.OdfType, len(file.Sites)
		if file.SourceOdfType != nil {
			odfType = *file.SourceOdfType
		}
		if file.SourceSiteCount != nil {
			siteCount = *file.SourceSiteCount
		}
		_, original = readOdf(file.Path, file.Source, odfType, siteCount)
	}
	return patch(original, doc)
}
