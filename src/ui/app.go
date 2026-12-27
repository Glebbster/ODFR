package main

import (
	"context"
	"sync"
	"sync/atomic"

	wr "github.com/wailsapp/wails/v2/pkg/runtime"
	"odfr-ui/internal/app"
	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type App struct {
	ctxMu       sync.RWMutex
	ctx         context.Context
	initialDir  string
	dirty       atomic.Bool
	serviceOnce sync.Once
	service     *app.Service
}

func (a *App) startup(ctx context.Context) {
	service := a.appService()
	a.ctxMu.Lock()
	defer a.ctxMu.Unlock()
	a.ctx = ctx
	service.SetContext(ctx)
}

func (a *App) runtimeContext() context.Context {
	a.ctxMu.RLock()
	defer a.ctxMu.RUnlock()
	return a.ctx
}

func (a *App) appService() *app.Service {
	a.serviceOnce.Do(func() {
		a.service = app.NewService(nil, func(name string, data any) {
			if ctx := a.runtimeContext(); ctx != nil {
				wr.EventsEmit(ctx, name, data)
			}
		})
	})
	return a.service
}

func (a *App) GetInitialWorkdir() string { return a.initialDir }
func (a *App) SetDirty(value bool)       { a.dirty.Store(value) }
func (a *App) beforeClose(ctx context.Context) bool {
	active, dirty := a.appService().RunActive(), a.dirty.Load()
	if !active && !dirty {
		return false
	}
	en := false
	if settings, err := a.appService().GetSettings(); err == nil {
		en = settings.Language == "en"
	}
	if active {
		msg := "Расчёт продолжается. Остановите его перед выходом."
		if en {
			msg = "A calculation is running. Stop it before closing this window."
		}
		_, _ = wr.MessageDialog(ctx, wr.MessageDialogOptions{Type: wr.InfoDialog, Title: "ODFR5", Message: msg})
		return true
	}
	msg, yes, no := "Закрыть окно без сохранения изменений?", "Yes", "No"
	if en {
		msg, yes, no = "Close without saving your changes?", "Yes", "No"
	}
	choice, err := wr.MessageDialog(ctx, wr.MessageDialogOptions{Type: wr.QuestionDialog, Title: "ODFR5", Message: msg, Buttons: []string{yes, no}, DefaultButton: no, CancelButton: no})
	return err != nil || choice != yes
}

type FileFilter struct {
	DisplayName string `json:"displayName"`
	Pattern     string `json:"pattern"`
}

func (a *App) PickDirectory() (string, error) {
	return wr.OpenDirectoryDialog(a.runtimeContext(), wr.OpenDialogOptions{})
}

func (a *App) PickFile(title string, filters []FileFilter) (string, error) {
	opts := wr.OpenDialogOptions{Title: title}
	for _, f := range filters {
		opts.Filters = append(opts.Filters, wr.FileFilter{DisplayName: f.DisplayName, Pattern: f.Pattern})
	}
	return wr.OpenFileDialog(a.runtimeContext(), opts)
}

func transportResult[T any](value T, err error) (T, error) {
	return value, app.TransportError(err)
}

func (a *App) GetSettings() (*config.Settings, error) {
	return transportResult(a.appService().GetSettings())
}

func (a *App) SaveSettings(s config.Settings) error {
	return app.TransportError(a.appService().SaveSettings(s))
}

func (a *App) GetBuildInfo() config.BuildInfo { return a.appService().GetBuildInfo() }

func (a *App) RunSingleCalc(req app.RunRequest) error {
	return app.TransportError(a.appService().RunSingleCalc(req))
}

func (a *App) RunFit(req app.RunRequest) error {
	return app.TransportError(a.appService().RunFit(req))
}

func (a *App) StopRun(force bool) error { return app.TransportError(a.appService().StopRun(force)) }

func (a *App) ListActiveJobs() []app.JobStatus { return a.appService().ListActiveJobs() }

func (a *App) StopJob(jobID string, force bool) error {
	return app.TransportError(a.appService().StopJob(jobID, force))
}

func (a *App) CheckExternalChanges(dir, namPath, knownRevision string) (*app.ExternalChangeStatus, error) {
	return transportResult(a.appService().CheckExternalChanges(dir, namPath, knownRevision))
}

func (a *App) CheckExternalChangesForModeling(dir, namPath, label, knownRevision string) (*app.ExternalChangeStatus, error) {
	return transportResult(a.appService().CheckExternalChangesForModeling(dir, namPath, label, knownRevision))
}

func (a *App) InspectTask(t app.TaskInputs) (*app.Inspection, error) {
	return transportResult(a.appService().InspectTask(t))
}

func (a *App) OpenWorkspace(dir, selectedNam string) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().OpenWorkspace(dir, selectedNam))
}

func (a *App) OpenModeling(dir, selectedNam, label string) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().OpenModeling(dir, selectedNam, label))
}

func (a *App) CreateModeling(req app.CreateModelingRequest) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().CreateModeling(req))
}

func (a *App) SaveWorkspace(req app.SaveRequest) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().SaveWorkspace(req))
}

func (a *App) SaveDraftCache(req app.SaveDraftRequest) error {
	return app.TransportError(a.appService().SaveDraftCache(req))
}

func (a *App) LoadDraftCache(dir, namPath string) (*app.DraftCache, error) {
	return transportResult(a.appService().LoadDraftCache(dir, namPath))
}

func (a *App) LoadModelingDraftCache(dir, namPath, modelID string) (*app.DraftCache, error) {
	return transportResult(a.appService().LoadModelingDraftCache(dir, namPath, modelID))
}

func (a *App) ClearDraftCache(dir, namPath string) error {
	return app.TransportError(a.appService().ClearDraftCache(dir, namPath))
}

func (a *App) ClearModelingDraftCache(dir, namPath, modelID string) error {
	return app.TransportError(a.appService().ClearModelingDraftCache(dir, namPath, modelID))
}

func (a *App) CheckWorkspaceFiles(dir string, nam odfr.NamFile) []workspace.FileStatus {
	return a.appService().CheckWorkspaceFiles(dir, nam)
}

func (a *App) ScanFolderForInit(dir string) (*workspace.InitScan, error) {
	return transportResult(a.appService().ScanFolderForInit(dir))
}

func (a *App) CreateNamFromSelection(req workspace.CreateRequest) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().CreateNamFromSelection(req))
}

func (a *App) BuildNamWorkspace(req app.BuildNamRequest) (*app.BuildNamWorkspaceResult, error) {
	return transportResult(a.appService().BuildNamWorkspace(req))
}

func (a *App) PreviewNamText(nam odfr.NamFile) (string, error) {
	return transportResult(a.appService().PreviewNamText(nam))
}

func (a *App) ApplyRunLabel(dir, namPath, label string) (*odfr.NamFile, error) {
	return transportResult(a.appService().ApplyRunLabel(dir, namPath, label))
}

func (a *App) PreviewParText(p odfr.ParFile) (string, error) {
	return transportResult(a.appService().PreviewParText(p))
}

func (a *App) PreviewOdfText(odf odfr.OdfFile) (string, error) {
	return transportResult(a.appService().PreviewOdfText(odf))
}

func (a *App) FormatSitePar(site odfr.SiteParams, includeSiteType bool) (string, error) {
	return transportResult(a.appService().FormatSitePar(site, includeSiteType))
}

func (a *App) ParseSitePar(text string) (*odfr.SiteParams, error) {
	return transportResult(a.appService().ParseSitePar(text))
}

func (a *App) ListRuns(dir, namPath string, task int) ([]workspace.RunSummary, error) {
	return transportResult(a.appService().ListRuns(dir, namPath, task))
}

func (a *App) LoadRunResult(dir, namPath, label string, task int) (*workspace.RunResultSnapshot, error) {
	return transportResult(a.appService().LoadRunResult(dir, namPath, label, task))
}

func (a *App) CompareRuns(req app.CompareRunsRequest) (*app.RunComparison, error) {
	return transportResult(a.appService().CompareRuns(req))
}

func (a *App) ParseErrorCode(message string) *app.ErrorInfo {
	return (*app.ErrorInfo)(app.ParseErrorCode(message))
}

func (a *App) LoadSpectrumView(req app.SpectrumViewRequest) (*app.SpectrumView, error) {
	return transportResult(a.appService().LoadSpectrumView(req))
}

func (a *App) LoadSeriesView(dir, namPath, label string, task int) (*app.SeriesView, error) {
	return transportResult(a.appService().LoadSeriesView(dir, namPath, label, task))
}

func (a *App) LoadWeights(dir, namPath string, task int) (*workspace.WeightState, error) {
	return transportResult(a.appService().LoadWeights(dir, namPath, task))
}

func (a *App) SaveWeights(dir, namPath string, task int, spectra [][]float64) (*workspace.WeightState, error) {
	return transportResult(a.appService().SaveWeights(dir, namPath, task, spectra))
}

func (a *App) EvaluateODF(par *odfr.ParFile, odf *odfr.OdfFile, site int) (*odfr.ODFDistribution, error) {
	return transportResult(a.appService().EvaluateODF(par, odf, site))
}

func (a *App) InspectRawSpectrum(req app.InspectSpectrumRequest) (*app.InspectedSpectrum, error) {
	return transportResult(a.appService().InspectRawSpectrum(req))
}

func (a *App) SavePreparedEsr(req app.SavePreparedEsrRequest) (*app.SavePreparedEsrResult, error) {
	return transportResult(a.appService().SavePreparedEsr(req))
}

func (a *App) PromoteDatToEsr(req app.DatToEsrRequest) (*app.DatToEsrResult, error) {
	return transportResult(a.appService().PromoteDatToEsr(req))
}

func (a *App) CreateBlankWorkspace(req app.BlankWorkspaceRequest) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().CreateBlankWorkspace(req))
}

func (a *App) GenerateStarterPar(req app.StarterParRequest) (*app.WorkspaceSnapshot, error) {
	return transportResult(a.appService().GenerateStarterPar(req))
}

func (a *App) SynthesizeSpectrum(req app.SynthesizeRequest) (*app.SynthesizeResult, error) {
	return transportResult(a.appService().SynthesizeSpectrum(req))
}

func (a *App) LoadSynthesisState(dir string) (*app.SynthesisState, error) {
	return transportResult(a.appService().LoadSynthesisState(dir))
}

func (a *App) ExportSyntheticEsr(req app.ExportSyntheticRequest) (*app.ExportSyntheticResult, error) {
	return transportResult(a.appService().ExportSyntheticEsr(req))
}
