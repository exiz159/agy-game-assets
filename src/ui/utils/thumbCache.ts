/**
 * Bounded LRU cache for thumbnail URLs / base64 DataURLs so browsing large vaults
 * never leaks memory indefinitely in the webview.
 */
const MAX_THUMB_CACHE_ENTRIES = 96;
const lruMap = new Map<string, string>();

export function getCachedThumb(key: string): string | undefined {
  const val = lruMap.get(key);
  if (val !== undefined) {
    // Refresh recency
    lruMap.delete(key);
    lruMap.set(key, val);
  }
  return val;
}

export function setCachedThumb(key: string, value: string): void {
  if (lruMap.has(key)) {
    lruMap.delete(key);
  } else if (lruMap.size >= MAX_THUMB_CACHE_ENTRIES) {
    const oldestKey = lruMap.keys().next().value;
    if (oldestKey !== undefined) {
      lruMap.delete(oldestKey);
    }
  }
  lruMap.set(key, value);
}

/**
 * Renders Frame 0 of a horizontal or grid spritesheet onto a thumbnail canvas
 * so wide strips look crisp and recognizable in both Vault cards and Chat inline cards.
 */
export function drawFirstSpriteFrameToCanvas(
  canvas: HTMLCanvasElement,
  im: HTMLImageElement,
  cols: number,
  rows: number,
  pixelated: boolean,
  targetW = 240,
  targetH = 180,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || !im.naturalWidth || !im.naturalHeight) return;
  const fw = im.naturalWidth / Math.max(1, cols);
  const fh = im.naturalHeight / Math.max(1, rows);
  canvas.width = targetW;
  canvas.height = targetH;
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = !pixelated;
  const rawScale = Math.min((targetW * 0.88) / fw, (targetH * 0.88) / fh);
  const scale = pixelated && rawScale >= 1 ? Math.floor(rawScale) : rawScale;
  const dw = Math.max(1, Math.round(fw * scale));
  const dh = Math.max(1, Math.round(fh * scale));
  ctx.drawImage(im, 0, 0, fw, fh, Math.round((targetW - dw) / 2), Math.round((targetH - dh) / 2), dw, dh);
}
