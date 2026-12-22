package odfr

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

const (
	MaxVariables = 120
	MaxAddNuclei = 15
)

type PackCounts struct {
	FileNprm          []int `json:"fileNprm"`
	EffectiveFileNprm []int `json:"effectiveFileNprm"`
	Nprm4             int   `json:"nprm4"`
	JVar              int   `json:"jVar"`
	Dependent         int   `json:"dependent"`
}

// ActiveVariable describes one position in Fortran xfit. Path leads to the
// physical value in the input model. Spectrum, Site and Index are one-based.
type ActiveVariable struct {
	Index          int     `json:"index"`
	Spectrum       int     `json:"spectrum"`
	Site           int     `json:"site"`
	Path           string  `json:"path"`
	Label          string  `json:"label"`
	Flag           int     `json:"flag"`
	SourceFlag     int     `json:"sourceFlag"`
	Generated      bool    `json:"generated,omitempty"`
	Transform      string  `json:"transform"`
	Value          float64 `json:"value"`
	OptimizerValue float64 `json:"optimizerValue"`
}

type Diagnostic struct {
	Severity string `json:"severity"`
	Path     string `json:"path"`
	Message  string `json:"message"`
}

type siteParam struct {
	path       string
	value      ParamVal
	sourceFlag int
	generated  bool
}

// Indices are the fparms offsets in eprprm.inc. Keeping them here makes the
// alias-clearing ranges in PARreadN and the transform ranges in xpack explicit.
func siteValues(s SiteParams) map[int]siteParam {
	entries := make(map[int]siteParam, 49+2*len(s.AddNuclei))
	add := func(id int, path string, value ParamVal) {
		entries[id] = siteParam{path: path, value: value, sourceFlag: value.Flag}
	}
	tensor := func(id int, path string, value [3]ParamVal) {
		for i, v := range value {
			add(id+i, fmt.Sprintf("%s.%d", path, i), v)
		}
	}
	add(1, "phase", s.Phase)
	add(2, "gib0", s.Gib0)
	add(3, "gib2", s.Gib2)
	add(4, "gibX", s.GibX)
	tensor(5, "w", s.W)
	tensor(8, "g", s.G)
	tensor(11, "a", s.A)
	tensor(14, "d", s.D)
	tensor(17, "pm", s.Pm)
	tensor(20, "jumps", s.Jumps)
	add(23, "angles.1", s.Angles[1])
	tensor(24, "diffTilt", s.DiffTilt)
	tensor(27, "magTilt", s.MagTilt)
	tensor(30, "pot1", s.Pot1)
	add(33, "pot2.0", s.Pot2[0])
	add(34, "pot2.1", s.Pot2[1])
	add(35, "lbl", s.Lbl)
	add(36, "lbg", s.Lbg)
	add(37, "pot2.2", s.Pot2[2])
	add(46, "content", s.Content)
	add(47, "shift", s.Shift)
	add(48, "angles.0", s.Angles[0])
	add(49, "angles.2", s.Angles[2])
	tensor(53, "lib1", s.Lib1)
	tensor(56, "lib2", s.Lib2)
	for i, n := range s.AddNuclei {
		add(60+2*i, fmt.Sprintf("addNuclei.%d.aPar", i), n.APl)
		add(61+2*i, fmt.Sprintf("addNuclei.%d.aPerp", i), n.APr)
	}
	return entries
}

func sharedSiteParameter(id int) bool {
	return (id >= 5 && id <= 45) || (id >= 47 && id <= 59)
}

func varying(flag int) bool {
	return flag == 1 || flag == 2 || flag == 11 || flag == 12
}

func localVariable(flag int) bool {
	return flag == 11 || flag == 12
}

func supportsTransform(id int) bool {
	return (id >= 8 && id <= 10) || (id >= 14 && id <= 16) || (id >= 20 && id <= 22)
}

func readSiteValues(site SiteParams) map[int]siteParam {
	entries := siteValues(site)
	for _, id := range []int{2, 4, 5, 6, 7} {
		entry := entries[id]
		entry.value.Value = math.Abs(entry.value.Value)
		entries[id] = entry
	}
	if entries[4].value.Value > 0 {
		entry := entries[3]
		entry.value.Value = 0
		entries[3] = entry
	}
	for i, nucleus := range site.AddNuclei {
		if nucleus.Eq <= 0 {
			continue
		}
		for component := 0; component < 2; component++ {
			id := 60 + 2*i + component
			base := 60 + 2*(nucleus.Eq-1) + component
			entry := entries[id]
			entry.value = ParamVal{Value: entries[base].value.Value}
			entries[id] = entry
		}
	}
	return entries
}

func spectrumSites(pars []*ParFile, i int) int {
	if i > 0 && pars[i].KeyIparm == 0 && pars[0] != nil {
		return len(pars[0].Sites)
	}
	return len(pars[i].Sites)
}

type packState struct {
	declared []int
	params   [][]map[int]siteParam
}

func preparePack(pars []*ParFile) packState {
	state := packState{declared: make([]int, len(pars)), params: make([][]map[int]siteParam, len(pars))}
	var firstSiteModels []SiteParams
	for i, par := range pars {
		if par == nil {
			continue
		}
		sites := spectrumSites(pars, i)
		// PARreadN reads the raw site blocks, then replaces nnsite with
		// the first file's count when keyiparm is zero.
		raw := make([]map[int]siteParam, max(sites, len(par.Sites)))
		models := make([]SiteParams, len(raw))
		copy(models, par.Sites)
		for j := range raw {
			if j < len(par.Sites) {
				raw[j] = readSiteValues(par.Sites[j])
			} else {
				raw[j] = siteValues(SiteParams{})
			}
		}
		for j := 0; j < sites; j++ {
			alias := models[j].SiteType - 1
			hasAlias := j > 0 && alias >= 0
			if hasAlias && alias < len(models) {
				base := models[alias]
				models[j].In2, models[j].Ipdf, models[j].KeyLib = base.In2, base.Ipdf, base.KeyLib
			}
			for id, entry := range raw[j] {
				flag := entry.value.Flag
				if j > 0 && (id == 23 || id == 47 || id == 48 || id == 49) {
					entry.value.Value = raw[0][id].value.Value
				}
				if hasAlias && id == 1 && alias < len(raw) {
					entry.value.Value = raw[alias][id].value.Value
				}
				if hasAlias && sharedSiteParameter(id) {
					if varying(flag) {
						// PARreadN subtracts these from the declared file
						// number when it clears the aliased parameters.
						state.declared[i]++
					}
					if alias < len(raw) {
						entry.value.Value = raw[alias][id].value.Value
					}
					entry.value.Flag = 0
				} else if (i == 0 && (varying(flag) || flag == 6 || flag == 7)) || (i > 0 && localVariable(flag)) {
					state.declared[i]++
				}
				raw[j][id] = entry
			}
		}
		state.params[i] = raw[:sites]
		if i == 0 || par.KeyIparm != 0 {
			for j, site := range state.params[i] {
				checkPackedSiteValues(site, models[j])
			}
		}
		if i == 0 {
			firstSiteModels = models
			continue
		}
		for j, site := range state.params[i] {
			for id, entry := range site {
				if id != 23 && id != 48 && entry.value.Flag < 10 {
					if j < len(state.params[0]) {
						entry.value.Value = state.params[0][j][id].value.Value
					}
					entry.value.Flag = 0
					site[id] = entry
				}
			}
		}
	}
	if len(state.params) == 0 {
		return state
	}
	for j, model := range firstSiteModels {
		if model.KeyLib < 1 || model.KeyLib > 4 {
			continue
		}
		site := state.params[0][j]
		magnetic := [6]float64{}
		angles := [6]float64{}
		for k := range magnetic {
			magnetic[k] = site[8+k].value.Value
			angles[k] = site[53+k].value.Value
		}
		averaged := librationAverage(model.KeyLib, magnetic, angles)
		// xpack applies libration to the first spectrum and copies its
		// magnetic tensors to later spectra before packing any variables.
		for _, spectrum := range state.params {
			if j < len(spectrum) {
				for k, value := range averaged {
					entry := spectrum[j][8+k]
					entry.value.Value = value
					spectrum[j][8+k] = entry
				}
			}
		}
	}
	// The first spectrum's broadcast flags are interpreted only after
	// all spectra have been read and local flag inheritance resolved.
	for j, site := range state.params[0] {
		for id, param := range site {
			switch param.value.Flag {
			case 6, 7, 8:
				for i := 1; i < len(state.params); i++ {
					if j >= len(state.params[i]) {
						continue
					}
					current, exists := state.params[i][j][id]
					if !exists {
						current.path = param.path
						current.value.Value = param.value.Value
					}
					switch param.value.Flag {
					case 6:
						if !localVariable(current.value.Flag) {
							current.value.Flag = 11
							current.generated = true
						}
					case 7:
						current.value.Flag = 0
					case 8:
						current.value.Flag = 10
					}
					state.params[i][j][id] = current
				}
				param.value.Flag = 1
				if site[id].value.Flag == 8 {
					param.value.Flag = 0
				}
				state.params[0][j][id] = param
			}
		}
	}
	return state
}

func checkPackedSiteValues(site map[int]siteParam, model SiteParams) {
	const rndoff = 2.220446049250313e-16
	if model.In2 <= 0 || (math.Abs(site[11].value.Value) < rndoff &&
		math.Abs(site[12].value.Value) < rndoff && math.Abs(site[13].value.Value) < rndoff) {
		for id := 11; id <= 13; id++ {
			entry := site[id]
			entry.value.Value = 0
			site[id] = entry
		}
	}
	if model.Ipdf <= 0 {
		for id := 17; id <= 19; id++ {
			entry := site[id]
			entry.value.Value = 0
			site[id] = entry
		}
	}
}

// ActiveVariables reports optimizer order even when the editor currently has
// Kcontrol=2. It describes the fit that would run with these input flags.
func ActiveVariables(pars []*ParFile, odf *OdfFile) []ActiveVariable {
	state := preparePack(pars)
	variables := make([]ActiveVariable, 0)
	addEPR := func(spectrum, site, id int, param siteParam) {
		value := param.value.Value
		optimizer := value
		transform := ""
		if param.value.Flag == 2 || param.value.Flag == 12 {
			switch {
			case id >= 8 && id <= 10:
				transform, optimizer = "g_milli", (value-2)*1000
			case (id >= 14 && id <= 16) || (id >= 20 && id <= 22):
				transform, optimizer = "log10", math.Log10(math.Max(value, 1))
			}
		} else if param.value.Flag == 1 && id == 23 {
			// A shared psi has an additive offset initialized at zero.
			optimizer = 0
		}
		variables = append(variables, ActiveVariable{
			Index: len(variables) + 1, Spectrum: spectrum + 1, Site: site + 1,
			Path:  fmt.Sprintf("pars.%d.sites.%d.%s.value", spectrum, site, param.path),
			Label: parameterLabel(id), Flag: param.value.Flag, SourceFlag: param.sourceFlag, Generated: param.generated,
			Transform: transform, Value: value, OptimizerValue: optimizer,
		})
	}
	eachPackedEPR(state, addEPR)
	eachPackedODF(state, odf, func(site, row, coefficient int, value ParamVal) {
		rank := odf.Sites[site].Rows[row].Rank
		order := coefficient
		if !odfInputUsesOddM(odf.OdfType, odf.Control) {
			order *= 2
		}
		variables = append(variables, ActiveVariable{
			Index: len(variables) + 1, Spectrum: 1, Site: site + 1,
			Path:  fmt.Sprintf("odf.sites.%d.rows.%d.coefficients.%d.value", site, row, coefficient),
			Label: fmt.Sprintf("ODF A%d,%d", rank, order), Flag: value.Flag, SourceFlag: value.Flag,
			Value: value.Value, OptimizerValue: value.Value,
		})
	})
	return variables
}

func parameterLabel(id int) string {
	names := [...]string{
		"", "Phase", "gib0", "gib2", "gibX", "Wxx", "Wyy", "Wzz",
		"gxx", "gyy", "gzz", "Axx", "Ayy", "Azz", "Dx", "Dy", "Dz",
		"pml", "pmxy", "pmzz", "djf", "djfprp", "oss", "psi",
		"ald", "bed", "gad", "alm", "bem", "gam", "c20", "c22", "c40", "c42", "c44",
		"lbl", "lbg", "dlam",
		46: "Content", "Shift", "angfi", "angksi",
		53: "Libration 1", "Libration 2", "Libration 3", "Libration α", "Libration β", "Libration γ",
	}
	if id >= 60 {
		axis := [2]string{"∥", "⊥"}
		return fmt.Sprintf("A%s (nucleus %d)", axis[(id-60)%2], (id-60)/2+1)
	}
	return names[id]
}

func eachPackedEPR(state packState, visit func(spectrum, site, id int, entry siteParam)) {
	if len(state.params) == 0 {
		return
	}
	// Shared 1/2 first, then local 11/12 even for spectrum one.
	for j, site := range state.params[0] {
		for _, id := range siteIndices(site) {
			entry := site[id]
			if entry.value.Flag == 1 || entry.value.Flag == 2 {
				visit(0, j, id, entry)
			}
		}
	}
	for i, spectrum := range state.params {
		for j, site := range spectrum {
			for _, id := range siteIndices(site) {
				entry := site[id]
				if localVariable(entry.value.Flag) {
					visit(i, j, id, entry)
				}
			}
		}
	}
}

func siteIndices(site map[int]siteParam) []int {
	indices := make([]int, 0, len(site))
	for id := range site {
		indices = append(indices, id)
	}
	sort.Ints(indices)
	return indices
}

func eachPackedODF(state packState, odf *OdfFile, visit func(site, row, coefficient int, value ParamVal)) {
	if odf == nil || odf.OdfType < 2 || odf.Control == 2 {
		return
	}
	maxSites := len(odf.Sites)
	if len(state.params) > 0 {
		maxSites = min(maxSites, len(state.params[0]))
	}
	for j, site := range odf.Sites[:maxSites] {
		if site.KeyOdf != 0 {
			continue
		}
		for r, row := range site.Rows {
			for i, coefficient := range row.Coefficients {
				if coefficient.Flag > 0 && (odf.Control != 1 || i == 0) && (odf.Control != 4 || i%2 == 0) {
					visit(j, r, i, coefficient)
				}
			}
		}
	}
}

func packedCounts(state packState, odf *OdfFile) PackCounts {
	result := PackCounts{FileNprm: state.declared, EffectiveFileNprm: make([]int, len(state.declared))}
	eachPackedEPR(state, func(spectrum, site, id int, entry siteParam) {
		result.EffectiveFileNprm[spectrum]++
		result.JVar++
	})
	for _, sites := range state.params {
		for _, site := range sites {
			for _, entry := range site {
				flag := entry.value.Flag
				if (flag >= 3 && flag <= 5) || (flag >= 13 && flag <= 15) || (flag >= 91 && flag <= 95) {
					result.Dependent++
				}
			}
		}
	}
	eachPackedODF(state, odf, func(site, row, coefficient int, value ParamVal) { result.Nprm4++ })
	result.JVar += result.Nprm4
	return result
}

// RecomputeFileNprm sets the on-disk declarations. The effective counts
// describe the actual fitted vector after the Fortran read and broadcast.
func RecomputeFileNprm(pars []*ParFile, odf *OdfFile) PackCounts {
	result := packedCounts(preparePack(pars), odf)
	for i, par := range pars {
		if par != nil {
			par.FileNprm = result.FileNprm[i]
		}
	}
	return result
}

// ComputeInheritance returns inherited JSON field paths for each PAR.
func ComputeInheritance(pars []*ParFile) []map[string]bool {
	result := make([]map[string]bool, len(pars))
	for i, par := range pars {
		fields := make(map[string]bool)
		result[i] = fields
		if i == 0 || par == nil || pars[0] == nil {
			continue
		}
		for _, name := range []string{"kcontrol", "keyCov", "naver", "keySpExp", "keySpCalc", "shiftExp", "rmsn", "iwflag", "xtol", "ftol", "gtol"} {
			fields[name] = true
		}
		if par.KeyIparm == 0 {
			for _, name := range []string{"nfld", "b0", "fieldI", "fieldF"} {
				fields[name] = true
			}
		}
		for j, site := range par.Sites {
			if j >= len(pars[0].Sites) {
				break
			}
			prefix := fmt.Sprintf("sites.%d.", j)
			for id, param := range siteValues(site) {
				if id != 23 && id != 48 && param.value.Flag < 10 {
					fields[prefix+param.path+".value"] = true
					fields[prefix+param.path+".flag"] = true
				}
			}
			if par.KeyIparm == 0 {
				for _, name := range []string{"siteType", "in2", "nort", "keyLib", "ipdf", "ipt", "itw", "ist", "nstep", "basis", "nonBrownian"} {
					fields[prefix+name] = true
				}
				for index := range site.AddNuclei {
					fields[fmt.Sprintf("%saddNuclei.%d.in2", prefix, index)] = true
				}
			}
			for _, name := range []string{"gamman", "cgtol"} {
				fields[prefix+name] = true
			}
		}
	}
	return result
}

func ApplyTensorSymmetry(kind, mode string, baseFlag int) ([3]int, error) {
	kind = strings.ToLower(kind)
	mode = strings.ToLower(mode)
	if kind != "w" && kind != "g" && kind != "a" && kind != "d" {
		return [3]int{}, fmt.Errorf("unknown tensor %q", kind)
	}
	switch baseFlag {
	case 0, 1, 2, 6, 7, 8, 10, 11, 12:
	default:
		return [3]int{}, fmt.Errorf("flag %d is not valid for an independent tensor component", baseFlag)
	}
	offset := 0
	if baseFlag >= 10 {
		offset = 10
	}
	switch mode {
	case "iso", "isotropic":
		return [3]int{baseFlag, 5 + offset, 5 + offset}, nil
	case "axial", "ax":
		axial := 4
		if kind == "w" {
			axial = 5
		}
		return [3]int{baseFlag, axial + offset, baseFlag}, nil
	case "rhomb", "rhombic":
		return [3]int{baseFlag, baseFlag, baseFlag}, nil
	}
	return [3]int{}, fmt.Errorf("unknown tensor symmetry %q", mode)
}

func ValidateTask(pars []*ParFile, odf *OdfFile) []Diagnostic {
	var diagnostics []Diagnostic
	add := func(level, path, format string, args ...any) {
		diagnostics = append(diagnostics, Diagnostic{level, path, fmt.Sprintf(format, args...)})
	}
	if len(pars) == 0 {
		add("error", "pars", "Task has no parameter files.")
		return diagnostics
	}
	state := preparePack(pars)
	counts := packedCounts(state, odf)
	if counts.JVar+counts.Dependent > MaxVariables {
		add("error", "fileNprm", "%d independent and %d dependent parameters exceed MXVAR=%d.", counts.JVar, counts.Dependent, MaxVariables)
	}
	for i, par := range pars {
		prefix := fmt.Sprintf("pars.%d.", i)
		if par == nil {
			add("error", prefix+"path", "Missing PAR file.")
			continue
		}
		if par.B0 <= 0 || !finite(par.B0) {
			add("error", prefix+"b0", "B0 must be positive.")
		}
		if par.Nfld <= 0 {
			add("error", prefix+"nfld", "The number of field points must be positive.")
		}
		for j, site := range par.Sites {
			sitePath := fmt.Sprintf("%ssites.%d.", prefix, j)
			if j > 0 && site.SiteType > len(par.Sites) {
				add("error", sitePath+"siteType", "The inherited site %d is invalid for site %d.", site.SiteType, j+1)
			}
			if len(site.AddNuclei) > MaxAddNuclei {
				add("error", sitePath+"addNuclei", "Maximum additional nuclei per site is %d.", MaxAddNuclei)
			}
			for index, nucleus := range site.AddNuclei {
				if nucleus.Eq > len(site.AddNuclei) {
					add("error", fmt.Sprintf("%saddNuclei.%d.eq", sitePath, index), "The equivalent nucleus %d is invalid.", nucleus.Eq)
				}
			}
			effectiveBasis := site
			if i > 0 && par.KeyIparm == 0 && pars[0] != nil && j < len(pars[0].Sites) {
				effectiveBasis = pars[0].Sites[j]
			}
			if effectiveBasis.In2 > 0 && (effectiveBasis.Basis[4] == 0 || effectiveBasis.Nstep == 0) {
				add("warning", sitePath+"basis", "A site with nonzero nuclear spin has IPNMX or NSTEP equal to zero.")
			}
			for id, param := range siteValues(site) {
				flag := param.value.Flag
				path := sitePath + param.path + ".flag"
				if flag < 0 || (flag > 8 && flag < 10) || (flag > 15 && flag < 91) || flag > 95 {
					add("error", path, "Unsupported variation flag %d.", flag)
				}
				if (flag == 2 || flag == 12) && !supportsTransform(id) {
					add("error", path, "Flag %d is only supported for g, diffusion, and jump parameters.", flag)
				}
			}
		}
		for j, site := range state.params[i] {
			sitePath := fmt.Sprintf("%ssites.%d.", prefix, j)
			if varying(site[47].value.Flag) && varying(site[8].value.Flag) && varying(site[9].value.Flag) && varying(site[10].value.Flag) {
				add("error", sitePath+"shift.flag", "Shift and all three g components cannot vary together.")
			}
			for _, id := range siteIndices(site) {
				param := site[id]
				flag := param.value.Flag
				if base, named := coupledBase(id, flag); named {
					param.value.Value = site[base].value.Value
					site[id] = param
				}
				if flag < 91 || flag > 95 {
					continue
				}
				target := flag - 91
				path := sitePath + param.path + ".flag"
				if target >= len(state.params[i]) {
					add("error", path, "Flag %d requires an existing base site.", flag)
				} else if math.Abs(state.params[i][target][id].value.Value) < 2.220446049250313e-16 {
					add("error", path, "Flag %d requires a nonzero parameter in base site %d.", flag, target+1)
				}
			}
		}
	}
	sort.SliceStable(diagnostics, func(i, j int) bool {
		return diagnostics[i].Path < diagnostics[j].Path
	})
	return diagnostics
}

func coupledBase(id, flag int) (int, bool) {
	switch flag {
	case 3, 13:
		if id >= 56 && id <= 58 {
			return id - 32, true
		}
	case 4, 14:
		if id == 9 || id == 12 || id == 15 {
			return id - 1, true
		}
	case 5, 15:
		switch id {
		case 6, 9, 12, 15:
			return id - 1, true
		case 7, 10, 13, 16:
			return id - 2, true
		}
	}
	return 0, false
}
