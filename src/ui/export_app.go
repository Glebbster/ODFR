package main

import (
	"path/filepath"

	wr "github.com/wailsapp/wails/v2/pkg/runtime"
)

func (a *App) SaveExportFile(defaultName, filterName, pattern, content string, isBinary bool) (string, error) {
	title := "Сохранить экспорт"
	if settings, err := a.appService().GetSettings(); err == nil && settings.Language == "en" {
		title = "Save export"
	}
	options := wr.SaveDialogOptions{Title: title, CanCreateDirectories: true}
	if defaultName != "" {
		options.DefaultFilename = filepath.Base(defaultName)
	}
	if pattern != "" {
		options.Filters = []wr.FileFilter{{DisplayName: filterName, Pattern: pattern}}
	}
	return a.appService().SaveExport(content, isBinary, func() (string, error) {
		return wr.SaveFileDialog(a.runtimeContext(), options)
	})
}
