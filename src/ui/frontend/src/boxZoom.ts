export type PlotGridBounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type PlotPoint = {
  x: number;
  y: number;
};

export type SelectionBoxRect = {
  left: number;
  top: number;
  width: number;
  height: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export const BOX_ZOOM_MIN_PX = 10;

/**
 * Matches SpectrumPanel's ECharts grid[0] margins so box-zoom dragging clamps
 * cleanly to the main spectrum area without crossing into axes or residuals.
 */
export function spectrumGridBounds(width: number, height: number, showResidual: boolean): PlotGridBounds {
  const left = 74;
  const right = Math.max(left + 1, width - 20);
  const top = 24;
  const bottom = showResidual
    ? Math.max(top + 1, height * 0.58)
    : Math.max(top + 1, height - 50);
  return { left, right, top, bottom };
}

export function clampPlotPoint(point: PlotPoint, bounds: PlotGridBounds): PlotPoint {
  return {
    x: Math.max(bounds.left, Math.min(bounds.right, point.x)),
    y: Math.max(bounds.top, Math.min(bounds.bottom, point.y)),
  };
}

export function buildSelectionBox(start: PlotPoint, current: PlotPoint, bounds: PlotGridBounds): SelectionBoxRect {
  const a = clampPlotPoint(start, bounds);
  const b = clampPlotPoint(current, bounds);
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  return {
    left: x1,
    top: y1,
    width: x2 - x1,
    height: y2 - y1,
    x1,
    y1,
    x2,
    y2,
  };
}

export function classifyBoxZoom(rect: Pick<SelectionBoxRect, 'width' | 'height'>): {
  applyX: boolean;
  applyY: boolean;
} {
  return {
    applyX: rect.width >= BOX_ZOOM_MIN_PX,
    applyY: rect.height >= BOX_ZOOM_MIN_PX,
  };
}
