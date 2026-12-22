package app

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type CompareRunsRequest struct {
	Dir      string `json:"dir"`
	NamPath  string `json:"namPath"`
	Task     int    `json:"task"`
	Spectrum int    `json:"spectrum"`
	LabelA   string `json:"labelA"`
	LabelB   string `json:"labelB"`
}

// RunComparison reports NPRM from the result model ("result") or recorded
// covariance ("covariance"). A DAT-only start uses "current_inputs" when the
// current saved task is complete. These inputs can differ from the run's
// original inputs. The count and source are omitted when neither is available.
type RunComparison struct {
	LabelA                  string         `json:"labelA"`
	LabelB                  string         `json:"labelB"`
	SSEWA                   *float64       `json:"sseWA,omitempty"`
	SSEWB                   *float64       `json:"sseWB,omitempty"`
	DeltaSSEW               *float64       `json:"deltaSseW,omitempty"`
	SSEWSpA                 *float64       `json:"sseWSpA,omitempty"`
	SSEWSpB                 *float64       `json:"sseWSpB,omitempty"`
	DeltaSSEWSp             *float64       `json:"deltaSseWSp,omitempty"`
	HasDistinctSpectrumLoss bool           `json:"hasDistinctSpectrumLoss"`
	SSEUnwA                 *float64       `json:"sseUnwA,omitempty"`
	SSEUnwB                 *float64       `json:"sseUnwB,omitempty"`
	DeltaSSEUnw             *float64       `json:"deltaSseUnw,omitempty"`
	NprmA                   *int           `json:"nprmA,omitempty"`
	NprmB                   *int           `json:"nprmB,omitempty"`
	DeltaNprm               *int           `json:"deltaNprm,omitempty"`
	NprmSourceA             string         `json:"nprmSourceA,omitempty"`
	NprmSourceB             string         `json:"nprmSourceB,omitempty"`
	CpuA                    *float64       `json:"cpuA,omitempty"`
	CpuB                    *float64       `json:"cpuB,omitempty"`
	DeltaCpu                *float64       `json:"deltaCpu,omitempty"`
	Fractions               []FractionDiff `json:"fractions"`
	HasParComparison        bool           `json:"hasParComparison"`
	SiteCount               int            `json:"siteCount"`
	ParamDiffs              []ParamDiff    `json:"paramDiffs"`
	IssuesA                 []string       `json:"issuesA,omitempty"`
	IssuesB                 []string       `json:"issuesB,omitempty"`

	Conditions *ConditionsComparison `json:"conditions,omitempty"`
}

type ConditionsComparison struct {
	Status      string                 `json:"status"`
	Differences []string               `json:"differences,omitempty"`
	ManifestA   *workspace.RunManifest `json:"manifestA,omitempty"`
	ManifestB   *workspace.RunManifest `json:"manifestB,omitempty"`
}

type FractionDiff struct {
	Site  int      `json:"site"`
	A     *float64 `json:"a,omitempty"`
	B     *float64 `json:"b,omitempty"`
	Delta *float64 `json:"delta,omitempty"`
}

type ParamDiff struct {
	Key    string  `json:"key"`
	Label  string  `json:"label"`
	Site   int     `json:"site"`
	Source string  `json:"source"`
	A      float64 `json:"a"`
	B      float64 `json:"b"`
	Delta  float64 `json:"delta"`
}

// CompareRuns keeps both archived results and their selected spectra under the
// same workspace lease and publication gate.
func (s *Service) CompareRuns(req CompareRunsRequest) (*RunComparison, error) {
	snapshot, release, err := s.openWorkspaceView(req.Dir, req.NamPath)
	if err != nil {
		return nil, err
	}
	defer release()

	read := func(label string) (comparisonRun, error) {
		target, err := workspace.ResolveRunTarget(snapshot.Dir, snapshot.Nam, label)
		if err != nil {
			return comparisonRun{}, labelError(label, err)
		}
		view, err := loadSpectrumView(snapshot, SpectrumViewRequest{
			Dir: req.Dir, NamPath: req.NamPath, Task: req.Task, Spectrum: req.Spectrum, Label: target.Label,
		}, false)
		if err != nil {
			return comparisonRun{}, err
		}
		result, err := workspace.LoadRunResult(snapshot.Dir, snapshot.Nam, target.Label, req.Task)
		if err != nil {
			return comparisonRun{}, err
		}
		task := target.Effective.Tasks[req.Task]
		run := comparisonRun{result: result, issues: comparisonIssues(view, result, task)}
		if view.Finish != nil && len(view.Finish.Hmod) > 0 {
			run.curve, run.fractions, run.useFinish = view.Finish, view.FinishFractions, true
			run.par, run.odf = view.ResultPar, result.ResultOdf
		} else if view.Start != nil && len(view.Start.Hmod) > 0 {
			run.curve, run.fractions = view.Start, view.StartFractions
			if result.Summary.HasFinish {
				run.issues = append(run.issues, fmt.Sprintf("finish model curve unavailable for spectrum %d (using the start curve)", req.Spectrum+1))
			}
		} else {
			message := fmt.Sprintf("run %q: no saved start or finish model curve for task %d spectrum %d", label, req.Task+1, req.Spectrum+1)
			if len(run.issues) > 0 {
				message += ": " + strings.Join(run.issues, "; ")
			}
			return comparisonRun{}, errors.New(message)
		}
		inputs := snapshot.Tasks[req.Task]
		if target.Managed && result.Summary.HasStart && !result.Summary.HasFinish && len(result.Variables) == 0 && result.Covariance == nil {
			inputs = loadTargetTaskInputs(snapshot.Dir, task)
		}
		run.nprm, run.nprmSource = taskNprm(result, task, inputs)
		return run, nil
	}
	a, err := read(req.LabelA)
	if err != nil {
		return nil, err
	}
	b, err := read(req.LabelB)
	if err != nil {
		return nil, err
	}
	result := compareRunResults(a, b)
	result.Conditions = compareConditions(
		workspace.LoadRunManifest(snapshot.Dir, snapshot.Nam, req.LabelA, req.Task, a.useFinish),
		workspace.LoadRunManifest(snapshot.Dir, snapshot.Nam, req.LabelB, req.Task, b.useFinish),
	)
	return result, nil
}

func compareConditions(a, b *workspace.RunManifest) *ConditionsComparison {
	result := &ConditionsComparison{Status: "unknown", ManifestA: a, ManifestB: b}
	if a == nil || b == nil {
		return result
	}
	// PAR hashes preserve the starting parameters for inspection. Different
	// model parameters are expected when comparing runs on the same data.
	dataDiffers := len(a.FieldWindow) != len(b.FieldWindow)
	for i := 1; !dataDiffers && i <= len(a.FieldWindow)/2; i++ {
		key := fmt.Sprintf("specIn/%d", i)
		dataDiffers = a.InputHashes[key] != b.InputHashes[key]
	}
	weightVerdict := compareWeightConditions(a, b)
	for _, condition := range []struct {
		code    string
		differs bool
	}{
		{"data", dataDiffers},
		{"weights", weightVerdict == conditionDiffer},
		{"field_window", !slices.Equal(a.FieldWindow, b.FieldWindow)},
		{"solver", a.SolverSHA256 != b.SolverSHA256},
		{"odf_inputs", a.InputHashes["odfIn"] != b.InputHashes["odfIn"] || !slices.Equal(a.OdfTypes, b.OdfTypes)},
	} {
		if condition.differs {
			result.Differences = append(result.Differences, condition.code)
		}
	}
	switch {
	case len(result.Differences) > 0:
		result.Status = "differ"
	case weightVerdict == conditionUnknown:
		result.Status = "unknown"
	default:
		result.Status = "match"
	}
	return result
}

type conditionVerdict uint8

const (
	conditionMatch conditionVerdict = iota
	conditionDiffer
	conditionUnknown
)

func compareWeightConditions(a, b *workspace.RunManifest) conditionVerdict {
	if a.WeightFlag == nil || b.WeightFlag == nil {
		return conditionUnknown
	}
	flagA, flagB := *a.WeightFlag, *b.WeightFlag
	if flagA != flagB {
		return conditionDiffer
	}
	if (flagA == 4 || flagA == 5) && a.WeightSHA256 != b.WeightSHA256 {
		return conditionDiffer
	}
	if flagA >= 1 && flagA <= 3 || flagA == 5 {
		if len(a.Rmsn) == 0 || len(b.Rmsn) == 0 {
			return conditionUnknown
		}
		// PARreadN.for always applies spectrum 1's effective RMSN (normalized at RNDOFF)
		// to every spectrum. Normalize both sides so manifests written before Wave 5.1
		// (which stored raw per-spectrum RMSN values) compare cleanly with new manifests.
		if workspace.EffectiveRmsn(a.Rmsn[0]) != workspace.EffectiveRmsn(b.Rmsn[0]) {
			return conditionDiffer
		}
	}
	return conditionMatch
}

type comparisonRun struct {
	result     *workspace.RunResultSnapshot
	par        *odfr.ParFile
	odf        *odfr.OdfFile
	curve      *odfr.Spectrum
	useFinish  bool
	fractions  []float64
	nprm       *int
	nprmSource string
	issues     []string
}

func comparisonIssues(view *SpectrumView, result *workspace.RunResultSnapshot, task odfr.NamTask) []string {
	issues := slices.Clone(view.Issues)
	for _, issue := range result.Issues {
		if !slices.Contains(issues, issue) {
			issues = append(issues, issue)
		}
	}
	if result.Summary.HasFinish {
		for i, par := range result.ResultPars {
			if par == nil && strings.TrimSpace(task.Spectra[i].ParOut) != "" {
				issues = append(issues, fmt.Sprintf("result PAR unavailable for spectrum %d", i+1))
			}
		}
		if result.ResultOdf == nil && strings.TrimSpace(task.OdfOut) != "" && task.Spectra[0].OdfType >= 2 {
			issues = append(issues, "result ODF unavailable for this task")
		}
	}
	return issues
}

func (run comparisonRun) globalLosses() (weighted, unweighted *float64) {
	summary := run.result.Summary
	weighted = compareMetric(run.curve, "sse_w")
	unweighted = compareMetric(run.curve, "sse_unw")
	if run.useFinish {
		return cmp.Or(weighted, summary.FinishSSEW), cmp.Or(unweighted, summary.FinishSSEUnw)
	}
	// RunSummary has no aggregate start SSE_UNW.
	return cmp.Or(weighted, summary.StartSSEW), unweighted
}

func compareRunResults(a, b comparisonRun) *RunComparison {
	summaryA, summaryB := a.result.Summary, b.result.Summary
	odfA, odfB := a.odf, b.odf
	weightedA, unweightedA := a.globalLosses()
	weightedB, unweightedB := b.globalLosses()
	out := &RunComparison{
		LabelA: summaryA.Label, LabelB: summaryB.Label,
		SSEWA:   weightedA,
		SSEWB:   weightedB,
		SSEWSpA: compareMetric(a.curve, "sse_w_sp"),
		SSEWSpB: compareMetric(b.curve, "sse_w_sp"),
		SSEUnwA: unweightedA,
		SSEUnwB: unweightedB,
		NprmA:   a.nprm, NprmB: b.nprm,
		NprmSourceA: a.nprmSource, NprmSourceB: b.nprmSource,
		CpuA: summaryA.CpuSeconds, CpuB: summaryB.CpuSeconds,
		Fractions:        compareFractions(a.fractions, b.fractions),
		HasParComparison: a.par != nil && b.par != nil,
		SiteCount:        max(len(a.fractions), len(b.fractions)),
		ParamDiffs:       []ParamDiff{},
		IssuesA:          a.issues,
		IssuesB:          b.issues,
	}
	out.DeltaSSEW = compareDelta(out.SSEWA, out.SSEWB)
	out.DeltaSSEWSp = compareDelta(out.SSEWSpA, out.SSEWSpB)
	out.DeltaSSEUnw = compareDelta(out.SSEUnwA, out.SSEUnwB)
	out.DeltaNprm = compareDelta(out.NprmA, out.NprmB)
	out.DeltaCpu = compareDelta(out.CpuA, out.CpuB)
	out.HasDistinctSpectrumLoss = distinctSpectrumLoss(out.SSEWSpA, out.SSEWA) ||
		distinctSpectrumLoss(out.SSEWSpB, out.SSEWB)

	for _, par := range []*odfr.ParFile{a.par, b.par} {
		if par != nil {
			out.SiteCount = max(out.SiteCount, len(par.Sites))
		}
	}
	for _, odf := range []*odfr.OdfFile{odfA, odfB} {
		if odf != nil {
			out.SiteCount = max(out.SiteCount, len(odf.Sites))
		}
	}
	for _, curve := range []*odfr.Spectrum{a.curve, b.curve} {
		if curve != nil {
			out.SiteCount = max(out.SiteCount, len(curve.Components))
		}
	}
	if out.HasParComparison {
		out.ParamDiffs = diffRunParameters(a.par, b.par, odfA, odfB)
	}
	return out
}

func compareMetric(curve *odfr.Spectrum, key string) *float64 {
	if curve != nil {
		// ReadODFRDat normalizes numeric metadata to finite float64 values.
		if value, ok := curve.Metadata[key].(float64); ok {
			return &value
		}
	}
	return nil
}

func compareDelta[T int | float64](a, b *T) *T {
	if a == nil || b == nil {
		return nil
	}
	delta := *b - *a
	return &delta
}

func valuesDiffer(a, b float64) bool {
	const diffEps = 1e-12
	return math.Abs(b-a) > diffEps*max(1, math.Abs(a), math.Abs(b))
}

func distinctSpectrumLoss(spectrum, global *float64) bool {
	return spectrum != nil && (global == nil || valuesDiffer(*spectrum, *global))
}

func loadTargetTaskInputs(dir string, task odfr.NamTask) TaskSnapshot {
	out := TaskSnapshot{Pars: make([]*odfr.ParFile, len(task.Spectra))}
	for i, sp := range task.Spectra {
		if strings.TrimSpace(sp.ParIn) == "" {
			continue
		}
		if par, err := odfr.ReadPar(workspace.Resolve(dir, sp.ParIn)); err == nil {
			out.Pars[i] = par
		}
	}
	if len(out.Pars) > 0 && out.Pars[0] != nil && strings.TrimSpace(task.OdfIn) != "" {
		if odf, err := odfr.ReadOdf(workspace.Resolve(dir, task.OdfIn), task.Spectra[0].OdfType, len(out.Pars[0].Sites)); err == nil {
			out.Odf = odf
		}
	}
	return out
}

func taskNprm(result *workspace.RunResultSnapshot, task odfr.NamTask, inputs TaskSnapshot) (*int, string) {
	count := len(result.Variables)
	if count > 0 {
		return &count, "result"
	}
	if result.Covariance != nil {
		return &result.Covariance.Nprm, "covariance"
	}
	if len(task.Spectra) == 0 {
		return nil, ""
	}
	complete := func(pars []*odfr.ParFile, odf *odfr.OdfFile) bool {
		if len(pars) != len(task.Spectra) || (task.Spectra[0].OdfType >= 2 && odf == nil) {
			return false
		}
		return !slices.Contains(pars, nil)
	}
	// LoadRunResult uses an empty slice for both missing and zero variables.
	if complete(result.ResultPars, result.ResultOdf) {
		return &count, "result"
	}
	// A start-only calculation archives DAT curves. In that case the saved
	// workspace inputs supply the current task's optimizer variable count.
	if result.Summary.HasStart && !result.Summary.HasFinish && complete(inputs.Pars, inputs.Odf) {
		count = len(odfr.ActiveVariables(inputs.Pars, inputs.Odf))
		return &count, "current_inputs"
	}
	return nil, ""
}

func compareFractions(a, b []float64) []FractionDiff {
	out := []FractionDiff{}
	count := max(len(a), len(b))
	if count < 2 {
		return out
	}
	for i := range count {
		row := FractionDiff{Site: i + 1}
		if i < len(a) {
			row.A = &a[i]
		}
		if i < len(b) {
			row.B = &b[i]
		}
		row.Delta = compareDelta(row.A, row.B)
		out = append(out, row)
	}
	return out
}

func diffRunParameters(parA, parB *odfr.ParFile, odfA, odfB *odfr.OdfFile) []ParamDiff {
	diffs := []ParamDiff{}
	for i := range min(len(parA.Sites), len(parB.Sites)) {
		diffs = appendSiteDiffs(diffs, i, &parA.Sites[i], &parB.Sites[i])
	}
	if odfA != nil && odfB != nil && odfA.OdfType == odfB.OdfType && len(odfA.Sites) == len(odfB.Sites) {
		for i := range odfA.Sites {
			diffs = appendOdfDiffs(diffs, i, odfA, odfB)
		}
	}
	return diffs
}

func appendSiteDiffs(diffs []ParamDiff, site int, a, b *odfr.SiteParams) []ParamDiff {
	add := func(key, label string, a, b odfr.ParamVal) {
		if valuesDiffer(a.Value, b.Value) {
			diffs = append(diffs, ParamDiff{
				Key: fmt.Sprintf("site.%d.%s", site, key), Label: label, Site: site + 1, Source: "par",
				A: a.Value, B: b.Value, Delta: b.Value - a.Value,
			})
		}
	}
	for _, field := range []struct {
		key, label string
		a, b       odfr.ParamVal
	}{
		{"shift", "Shift", a.Shift, b.Shift},
		{"phase", "Phase", a.Phase, b.Phase},
		{"content", "Content", a.Content, b.Content},
		{"gib0", "Gib0", a.Gib0, b.Gib0},
		{"gib2", "Gib2", a.Gib2, b.Gib2},
		{"gibX", "GibX", a.GibX, b.GibX},
		{"lbg", "Lbg", a.Lbg, b.Lbg},
		{"w.0", "Wₓₓ", a.W[0], b.W[0]},
		{"w.1", "Wᵧᵧ", a.W[1], b.W[1]},
		{"w.2", "W𝑧𝑧", a.W[2], b.W[2]},
		{"lbl", "Lbl", a.Lbl, b.Lbl},
	} {
		add(field.key, field.label, field.a, field.b)
	}
	for _, field := range []struct {
		key    string
		labels [3]string
		a, b   [3]odfr.ParamVal
	}{
		{"g", [3]string{"gₓₓ", "gᵧᵧ", "g𝑧𝑧"}, a.G, b.G},
		{"a", [3]string{"Aₓₓ", "Aᵧᵧ", "A𝑧𝑧"}, a.A, b.A},
		{"d", [3]string{"Dₓ", "Dᵧ", "D𝑧"}, a.D, b.D},
		{"magTilt", [3]string{"alm", "bem", "gam"}, a.MagTilt, b.MagTilt},
		{"diffTilt", [3]string{"ald", "bed", "gad"}, a.DiffTilt, b.DiffTilt},
		{"pot1", [3]string{"c20", "c22", "c40"}, a.Pot1, b.Pot1},
		{"pot2", [3]string{"c42", "c44", "dlam"}, a.Pot2, b.Pot2},
		{"angles", [3]string{"angfi", "psi", "angksi"}, a.Angles, b.Angles},
		{"pm", [3]string{"pml", "pmxy", "pmzz"}, a.Pm, b.Pm},
		{"jumps", [3]string{"djf", "djfprp", "oss"}, a.Jumps, b.Jumps},
		{"lib1", [3]string{"Lib1 x", "Lib1 y", "Lib1 z"}, a.Lib1, b.Lib1},
		{"lib2", [3]string{"Lib2 x", "Lib2 y", "Lib2 z"}, a.Lib2, b.Lib2},
	} {
		for i, label := range field.labels {
			add(fmt.Sprintf("%s.%d", field.key, i), label, field.a[i], field.b[i])
		}
	}
	for i := range min(len(a.AddNuclei), len(b.AddNuclei)) {
		add(fmt.Sprintf("addNuclei.%d.aPar", i), fmt.Sprintf("#%d A∥", i+1), a.AddNuclei[i].APl, b.AddNuclei[i].APl)
		add(fmt.Sprintf("addNuclei.%d.aPerp", i), fmt.Sprintf("#%d A⊥", i+1), a.AddNuclei[i].APr, b.AddNuclei[i].APr)
	}
	return diffs
}

type odfCoordinate struct {
	rank, order int
}

func odfCoefficients(odf *odfr.OdfFile, site int) map[odfCoordinate]float64 {
	step := 2
	if odf.OdfType >= 2 && (odf.Control == 4 || (odf.OdfType == 3 && odf.Control != 3)) {
		step = 1
	}
	values := make(map[odfCoordinate]float64)
	for _, row := range odf.Sites[site].Rows {
		for i, coefficient := range row.Coefficients {
			values[odfCoordinate{rank: row.Rank, order: i * step}] = coefficient.Value
		}
	}
	return values
}

func appendOdfDiffs(diffs []ParamDiff, site int, a, b *odfr.OdfFile) []ParamDiff {
	left, right := odfCoefficients(a, site), odfCoefficients(b, site)
	coordinates := make([]odfCoordinate, 0, len(left)+len(right))
	for coordinate := range left {
		coordinates = append(coordinates, coordinate)
	}
	for coordinate := range right {
		if _, exists := left[coordinate]; !exists {
			coordinates = append(coordinates, coordinate)
		}
	}
	slices.SortFunc(coordinates, func(a, b odfCoordinate) int {
		return cmp.Or(cmp.Compare(a.rank, b.rank), cmp.Compare(a.order, b.order))
	})
	for _, coordinate := range coordinates {
		a, b := left[coordinate], right[coordinate]
		if valuesDiffer(a, b) {
			diffs = append(diffs, ParamDiff{
				Key:   fmt.Sprintf("odf.site.%d.rank.%d.m.%d", site, coordinate.rank, coordinate.order),
				Label: fmt.Sprintf("C(%d, %d)", coordinate.rank, coordinate.order),
				Site:  site + 1, Source: "odf", A: a, B: b, Delta: b - a,
			})
		}
	}
	return diffs
}
