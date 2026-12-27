package odfr

import (
	"bytes"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
)

type ParamVal struct {
	Value float64 `json:"value"`
	Flag  int     `json:"flag"`
}

type AddNucleus struct {
	In2 int      `json:"in2"`
	APr ParamVal `json:"aPerp"`
	APl ParamVal `json:"aPar"`
	Eq  int      `json:"eq"`
}

type SiteParams struct {
	SiteType    int          `json:"siteType"`
	In2         int          `json:"in2"`
	Gamman      float64      `json:"gamman"`
	Nort        int          `json:"nort"`
	KeyLib      int          `json:"keyLib"`
	Ipdf        int          `json:"ipdf"`
	Ipt         int          `json:"ipt"`
	Itw         int          `json:"itw"`
	Ist         int          `json:"ist"`
	Cgtol       float64      `json:"cgtol"`
	Nstep       int          `json:"nstep"`
	Basis       [5]int       `json:"basis"`
	NonBrownian [3]int       `json:"nonBrownian"`
	Shift       ParamVal     `json:"shift"`
	Phase       ParamVal     `json:"phase"`
	Content     ParamVal     `json:"content"`
	Gib0        ParamVal     `json:"gib0"`
	Gib2        ParamVal     `json:"gib2"`
	GibX        ParamVal     `json:"gibX"`
	Lbg         ParamVal     `json:"lbg"`
	W           [3]ParamVal  `json:"w"`
	Lbl         ParamVal     `json:"lbl"`
	G           [3]ParamVal  `json:"g"`
	A           [3]ParamVal  `json:"a"`
	MagTilt     [3]ParamVal  `json:"magTilt"`
	D           [3]ParamVal  `json:"d"`
	DiffTilt    [3]ParamVal  `json:"diffTilt"`
	Pm          [3]ParamVal  `json:"pm"`
	Jumps       [3]ParamVal  `json:"jumps"`
	Pot1        [3]ParamVal  `json:"pot1"`
	Pot2        [3]ParamVal  `json:"pot2"`
	Lib1        [3]ParamVal  `json:"lib1"`
	Lib2        [3]ParamVal  `json:"lib2"`
	Angles      [3]ParamVal  `json:"angles"`
	AddNuclei   []AddNucleus `json:"addNuclei"`
}

type ParFile struct {
	Path      string       `json:"path"`
	Kcontrol  int          `json:"kcontrol"`
	KeyIparm  int          `json:"keyIparm"`
	KeyCov    int          `json:"keyCov"`
	FileNprm  int          `json:"fileNprm"`
	Nfld      int          `json:"nfld"`
	Naver     int          `json:"naver"`
	KeySpExp  int          `json:"keySpExp"`
	KeySpCalc int          `json:"keySpCalc"`
	ShiftExp  float64      `json:"shiftExp"`
	Rmsn      float64      `json:"rmsn"`
	Iwflag    int          `json:"iwflag"`
	B0        float64      `json:"b0"`
	FieldI    float64      `json:"fieldI"`
	FieldF    float64      `json:"fieldF"`
	Xtol      float64      `json:"xtol"`
	Ftol      float64      `json:"ftol"`
	Gtol      float64      `json:"gtol"`
	Sites     []SiteParams `json:"sites"`
	Raw       string       `json:"raw,omitempty"`
	Source    []byte       `json:"source,omitempty"`
}

func ParsePar(path string, data []byte) (*ParFile, error) {
	encoding := detectEncoding(data)
	p, doc := readParDocument(path, data, encoding)
	if doc.err != nil {
		return nil, doc.err
	}
	p.Raw = decode(data, encoding)
	p.Source = append([]byte(nil), data...)
	return p, nil
}

func readParDocument(path string, data []byte, encoding string) (*ParFile, *document) {
	first := newReader(path, data, encoding)
	p := &ParFile{Path: path}
	visitPar(first, p, false, false)
	if first.err == nil || len(first.records[0].values) != 2 {
		return p, first
	}
	// A secondary PAR may omit KeyCov. For the first PAR it is required,
	// and a list-directed READ can obtain it from a continuation line.
	continued := newReader(path, data, encoding)
	alternate := &ParFile{Path: path}
	visitPar(continued, alternate, false, true)
	if continued.err == nil {
		return alternate, continued
	}
	return p, first
}

func ReadPar(path string) (*ParFile, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParsePar(path, data)
}

func MarshalPar(file *ParFile) ([]byte, error) {
	if file == nil {
		return nil, fmt.Errorf("missing PAR file")
	}
	encoding := detectEncoding(file.Source)
	var original *document
	omitZeroKeyCov := false
	if len(file.Source) > 0 {
		_, original = readParDocument(file.Path, file.Source, encoding)
		omitZeroKeyCov = len(original.records[0].values) == 2
	}
	doc := &document{path: file.Path, encoding: encoding}
	visitPar(doc, file, omitZeroKeyCov, false)
	return patch(original, doc)
}

// FormatSite renders a single site block in native ODFR .par format.
// When includeSiteType is true, the leading ItypeSite row (used for sites >= 2)
// is included.
func FormatSite(site SiteParams, includeSiteType bool) (string, error) {
	index := 0
	if includeSiteType {
		index = 1
	}
	doc := &document{path: "site.par", encoding: UTF8}
	visitParSite(doc, &site, index)
	data, err := patch(nil, doc)
	if err != nil {
		return "", err
	}
	return strings.TrimRight(string(data), "\r\n"), nil
}

// ParseSite parses native ODFR .par text representing either:
//   - a full .par file (7 header lines + 1 or more sites), returning a copy of Sites[0];
//   - a site block starting with a leading ItypeSite row (site >= 2); or
//   - a site block starting directly with the (in2, gamman) row (site 1).
func ParseSite(text string) (*SiteParams, error) {
	if strings.TrimSpace(text) == "" {
		return nil, fmt.Errorf("site.par: empty input")
	}
	data := []byte(text)
	encoding := detectEncoding(data)

	// (a) Full .par file: only succeed when all 7 header records are present
	// on their own lines (not a coincidental wrap of a bare site block).
	if par, doc := readParDocument("site.par", data, encoding); doc.err == nil && len(par.Sites) > 0 && hasFullParHeader(doc) {
		site := par.Sites[0]
		nuclei := make([]AddNucleus, len(site.AddNuclei))
		copy(nuclei, site.AddNuclei)
		site.AddNuclei = nuclei
		return &site, nil
	}

	line1, line2 := peekSiteLines(data, encoding)
	if len(line1) == 0 {
		return nil, fmt.Errorf("site.par: empty input")
	}

	// Disambiguate site >= 2 (single leading integer ItypeSite on line 1,
	// then in2 gamman on line 2) from site 1 (in2 gamman directly on line 1).
	line1HasSpin := len(line1) >= 2 && isIntToken(line1[0]) && isRealToken(line1[1])
	line1SingleInt := isIntToken(line1[0]) && !line1HasSpin
	line2HasSpin := len(line2) >= 2 && isIntToken(line2[0]) && (isRealToken(line2[1]) || line2[1].null)

	if line1SingleInt && line2HasSpin {
		return parseSiteBlock(data, encoding, 1)
	}
	if line1HasSpin {
		return parseSiteBlock(data, encoding, 0)
	}
	site, err0 := parseSiteBlock(data, encoding, 0)
	if err0 == nil {
		return site, nil
	}
	if line1SingleInt && len(line1) == 1 {
		if site1, err1 := parseSiteBlock(data, encoding, 1); err1 == nil {
			return site1, nil
		} else {
			return nil, err1
		}
	}
	return nil, err0
}

func parseSiteBlock(data []byte, encoding string, index int) (*SiteParams, error) {
	doc := newReader("site.par", data, encoding)
	var site SiteParams
	visitParSite(doc, &site, index)
	if doc.err != nil {
		return nil, doc.err
	}
	spinRecordIdx := 0
	if index > 0 {
		spinRecordIdx = 1
	}
	if len(doc.records) <= spinRecordIdx || !sameLineTokens(doc.source, doc.records[spinRecordIdx].tokens) {
		return nil, fmt.Errorf("site.par: site %d spin: expected in2 and gamman on one line", index+1)
	}
	return &site, nil
}

func peekSiteLines(data []byte, encoding string) (line1, line2 []token) {
	scanner := newReader("site.par", data, encoding)
	for scanner.pos < len(scanner.source) {
		tokens, _, _ := scanner.line()
		if len(tokens) == 0 {
			continue
		}
		if line1 == nil {
			line1 = tokens
		} else {
			line2 = tokens
			break
		}
	}
	return line1, line2
}

func isIntToken(t token) bool {
	if t.null {
		return false
	}
	_, err := strconv.Atoi(t.text)
	return err == nil
}

func isRealToken(t token) bool {
	if t.null {
		return false
	}
	v, err := readReal(t.text)
	return err == nil && !math.IsNaN(v) && !math.IsInf(v, 0)
}

func sameLineTokens(source []byte, tokens []token) bool {
	if len(tokens) < 2 {
		return true
	}
	first := tokens[0].start
	last := tokens[len(tokens)-1].end
	if first < 0 || last > len(source) || first > last {
		return false
	}
	return !bytes.Contains(source[first:last], []byte{'\n'})
}

func hasFullParHeader(doc *document) bool {
	if doc == nil || doc.err != nil || len(doc.records) < 7 {
		return false
	}
	if len(doc.records[0].tokens) < 2 || !sameLineTokens(doc.source, doc.records[0].tokens[:2]) {
		return false
	}
	for i := 1; i < 7; i++ {
		if len(doc.records[i].tokens) < 2 || !sameLineTokens(doc.source, doc.records[i].tokens) {
			return false
		}
	}
	return true
}

func visitPar(d *document, p *ParFile, omitZeroKeyCov, continuedKeyCov bool) {
	d.row("control", "Kcontrol, keyiparm, keyCov", &p.Kcontrol, &p.KeyIparm)
	if d.reading {
		// PARreadN reads the third item only for the first spectrum.
		if continuedKeyCov {
			d.more(&p.KeyCov)
		} else if len(d.left) > 0 {
			_, err := strconv.Atoi(d.left[0].text)
			if err == nil || d.left[0].null {
				d.more(&p.KeyCov)
			}
		}
	} else if !omitZeroKeyCov || p.KeyCov != 0 {
		d.more(&p.KeyCov)
	}
	sites := len(p.Sites)
	d.row("counts", "number of variables, number of sites", &p.FileNprm, &sites)
	if d.err != nil {
		return
	}
	if sites < 1 {
		d.fail("site count must be positive")
		return
	}
	if d.reading {
		// A site needs many records. This bound only rejects an impossible
		// count from the input before allocating, independent of MXSITE.
		if sites > len(d.source)-d.pos {
			d.fail("site count exceeds remaining file size")
			return
		}
		p.Sites = make([]SiteParams, sites)
	}
	d.row("sampling", "number of points, NumAve", &p.Nfld, &p.Naver)
	d.row("spectrum direction", "keys for exp. and calc. spectra", &p.KeySpExp, &p.KeySpCalc)
	d.row("experimental field", "ShiftExp, rmsn, iwflag", &p.ShiftExp, &p.Rmsn, &p.Iwflag)
	d.row("magnetic field", "B0, fieldi, fieldf", &p.B0, &p.FieldI, &p.FieldF)
	d.row("tolerances", "XTOL, FTOL, GTOL", &p.Xtol, &p.Ftol, &p.Gtol)
	for i := range p.Sites {
		visitParSite(d, &p.Sites[i], i)
		if d.err != nil {
			return
		}
	}
}

func visitParSite(d *document, s *SiteParams, index int) {
	prefix := fmt.Sprintf("site %d ", index+1)
	row := func(id, label string, fields ...any) {
		d.row(prefix+id, label, fields...)
	}
	pairs := func(id, label string, params ...*ParamVal) {
		row(id, label, paramFields(params)...)
	}
	tensor := func(id, label string, params *[3]ParamVal) {
		pairs(id, label, &params[0], &params[1], &params[2])
	}
	if index > 0 {
		row("type", "ItypeSite", &s.SiteType)
	}
	row("spin", "in2, gamman", &s.In2, &s.Gamman)
	nuclei := len(s.AddNuclei)
	row("additional spins", "number of additional nuclei and their twice spins", &nuclei)
	if d.err != nil {
		return
	}
	if nuclei < 0 || (d.reading && nuclei > len(d.source)-d.pos+len(d.left)) {
		d.fail("impossible additional nucleus count %d", nuclei)
		return
	}
	if d.reading {
		s.AddNuclei = make([]AddNucleus, nuclei)
	}
	for i := range s.AddNuclei {
		d.more(&s.AddNuclei[i].In2)
	}
	row("orientation", "NORT, keyLib", &s.Nort, &s.KeyLib)
	row("diffusion model", "diffusion model, number of potential terms", &s.Ipdf, &s.Ipt)
	row("linewidth frame", "Lorentz frame, number of jump sites", &s.Itw, &s.Ist)
	row("CG", "cgtol, nstep", &s.Cgtol, &s.Nstep)
	row("basis", "LEMX, LOMX, KMX, MMX, IPNMX", &s.Basis[0], &s.Basis[1], &s.Basis[2], &s.Basis[3], &s.Basis[4])
	row("non-Brownian", "ml, mxy, mzz", &s.NonBrownian[0], &s.NonBrownian[1], &s.NonBrownian[2])
	d.header(prefix+"flag heading", "       flag")
	pairs("shift and phase", "Shift, phase, content", &s.Shift, &s.Phase, &s.Content)
	pairs("Gaussian", "gib0, gib2, gibX, Gaussian width", &s.Gib0, &s.Gib2, &s.GibX, &s.Lbg)
	pairs("Lorentzian", "Wxx, Wyy, Wzz, Lorentz width", &s.W[0], &s.W[1], &s.W[2], &s.Lbl)
	tensor("g", "g values", &s.G)
	tensor("A", "A values", &s.A)
	tensor("magnetic tilt", "alm, bem, gam", &s.MagTilt)
	tensor("diffusion", "Dx, Dy, Dz", &s.D)
	tensor("diffusion tilt", "ald, bed, gad", &s.DiffTilt)
	tensor("residence time", "pml, pmxy, pmzz", &s.Pm)
	tensor("jumps", "djf, djfprp, oss", &s.Jumps)
	tensor("potential 1", "c20, c22, c40", &s.Pot1)
	tensor("potential 2", "c42, c44, dlam", &s.Pot2)
	tensor("libration 1", "librations", &s.Lib1)
	tensor("libration 2", "librations", &s.Lib2)
	tensor("angles", "angfi, psi, angksi", &s.Angles)
	for i := range s.AddNuclei {
		nucleus := &s.AddNuclei[i]
		row(fmt.Sprintf("additional nucleus %d", i+1), "A parallel, A perpendicular, iEQ",
			&nucleus.APl.Value, &nucleus.APl.Flag, &nucleus.APr.Value, &nucleus.APr.Flag, &nucleus.Eq)
	}
}

func paramFields(params []*ParamVal) []any {
	fields := make([]any, 0, len(params)*2)
	for _, p := range params {
		fields = append(fields, &p.Value, &p.Flag)
	}
	return fields
}
