export function normalizeExportFormat(value) {
  return value === 'mp4-360' || value === 'mp4' ? value : 'mov';
}

// Keep the preview, desktop encoder and dev-server export on the same pixel grid.
export function exportResolution(format, width, height) {
  const w = Math.min(7680, Math.max(128, Math.round(Number(width) || 1920)));
  const h = Math.min(4320, Math.max(128, Math.round(Number(height) || 1080)));
  if (format === 'mp4-360') {
    // H.264 needs even dimensions on both axes, including the derived height.
    const panoramicWidth = Math.max(256, w - w % 4);
    return { width: panoramicWidth, height: panoramicWidth / 2 };
  }
  if (format === 'mp4') return { width: w - w % 2, height: h - h % 2 };
  return { width: w, height: h };
}
