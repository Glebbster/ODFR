package main

import (
	"embed"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"odfr-ui/internal/config"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

// Keep WebView2 storage stable when an existing installation changes EXE name.
func webviewProfile(cache, appData string) string {
	if cache != "" {
		return filepath.Join(cache, "webview")
	}
	if filepath.IsAbs(appData) {
		return filepath.Join(appData, "ODFR5-UI.exe")
	}
	return ""
}

func main() {
	app := &App{}
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		if p, err := filepath.Abs(os.Args[1]); err == nil {
			app.initialDir = p
		}
	}
	var appMenu *menu.Menu
	if runtime.GOOS == "darwin" {
		appMenu = menu.NewMenu()
		appMenu.Append(menu.AppMenu())
		appMenu.Append(menu.EditMenu())
	}
	browserOptions := &windows.Options{}
	if runtime.GOOS == "windows" {
		browserOptions.WebviewUserDataPath = webviewProfile(os.Getenv("ODFR_UI_CACHE"), os.Getenv("APPDATA"))
	}
	err := wails.Run(&options.App{
		Windows: browserOptions, Menu: appMenu, Title: "ODFR " + config.BuildVersion, Width: 1400, Height: 900, MinWidth: 850, MinHeight: 580,
		BackgroundColour: options.NewRGB(244, 247, 245),
		AssetServer:      &assetserver.Options{Assets: assets},
		OnStartup:        app.startup, OnBeforeClose: app.beforeClose,
		Bind: []interface{}{app},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
