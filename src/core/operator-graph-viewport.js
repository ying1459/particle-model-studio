// View-only coordinates. These values never change the graph or its history.
export const GRAPH_MIN_ZOOM = 0.1;
export const GRAPH_MAX_ZOOM = 2;

function finite(value, fallback = 0) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

export function normalizeGraphViewport(view = {}) {
  return {
    x: finite(view.x),
    y: finite(view.y),
    zoom: Math.min(GRAPH_MAX_ZOOM, Math.max(GRAPH_MIN_ZOOM, finite(view.zoom, 1)))
  };
}

export function graphPointFromViewport(point, view) {
  const { x, y, zoom } = normalizeGraphViewport(view);
  return { x: (finite(point.x) - x) / zoom, y: (finite(point.y) - y) / zoom };
}

export function zoomGraphViewportAt(view, point, nextZoom) {
  const anchor = graphPointFromViewport(point, view);
  const { zoom } = normalizeGraphViewport({ zoom: nextZoom });
  return { x: finite(point.x) - anchor.x * zoom, y: finite(point.y) - anchor.y * zoom, zoom };
}

export function graphRectBounds(rects) {
  if (!rects.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    const x = finite(rect.x);
    const y = finite(rect.y);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + Math.max(0, finite(rect.width)));
    bottom = Math.max(bottom, y + Math.max(0, finite(rect.height)));
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function fitGraphViewport(bounds, size, options = {}) {
  if (!bounds) return { x: 0, y: 0, zoom: 1 };
  const width = Math.max(1, finite(size.width, 1));
  const height = Math.max(1, finite(size.height, 1));
  const padding = Math.max(0, finite(options.padding, 40));
  const zoom = normalizeGraphViewport({ zoom: Math.min(
    finite(options.maxZoom, 1),
    Math.max(1, width - padding * 2) / Math.max(1, finite(bounds.width, 1)),
    Math.max(1, height - padding * 2) / Math.max(1, finite(bounds.height, 1))
  ) }).zoom;
  return {
    x: width / 2 - (finite(bounds.x) + finite(bounds.width) / 2) * zoom,
    y: height / 2 - (finite(bounds.y) + finite(bounds.height) / 2) * zoom,
    zoom
  };
}
