/**
 * Layer 2 — Pure-JS dish salience fallback for Vietnamese plates/bowls/desserts
 * not covered by COCO ObjectDetector labels (zero DOM, zero OpenCV, <1 ms on 160x90).
 */

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isInsideAnyBox(xNorm, yNorm, boxes) {
  for (let i = 0; i < boxes.length; i += 1) {
    const b = boxes[i];
    if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.w) || !Number.isFinite(b.h)) {
      continue;
    }
    if (xNorm >= b.x && xNorm <= b.x + b.w && yNorm >= b.y && yNorm <= b.y + b.h) {
      return true;
    }
  }
  return false;
}

/**
 * Estimate primary dish bounding box via tabletop border-color contrast with
 * percentile clipping so stray background specks cannot stretch the box.
 *
 * @param {{ width: number, height: number, data: ArrayLike<number> } | null} imageData
 * @param {{ excludeBoxes?: Array<{ x: number, y: number, w: number, h: number } | null>, subjectsConfig: Record<string, any> }} params
 * @returns {{ boxNorm: { x: number, y: number, w: number, h: number }, coverageRatio: number } | null}
 */
export function detectDishSalience(imageData, { excludeBoxes = [], subjectsConfig } = {}) {
  if (!subjectsConfig || typeof subjectsConfig !== 'object') {
    throw new TypeError('subjectsConfig is required');
  }
  if (
    !imageData ||
    !imageData.data ||
    !Number.isFinite(imageData.width) ||
    !Number.isFinite(imageData.height) ||
    imageData.width < 8 ||
    imageData.height < 8
  ) {
    return null;
  }

  const width = Math.floor(imageData.width);
  const height = Math.floor(imageData.height);
  const total = width * height;
  const { data } = imageData;
  if (data.length < total * 4) return null;

  const borderPx = Math.max(1, Math.min(subjectsConfig.foodSalienceBorderPx, Math.floor(Math.min(width, height) / 4)));
  const minDistSq = subjectsConfig.foodSalienceMinColorDist * subjectsConfig.foodSalienceMinColorDist;
  const minPixelRatio = subjectsConfig.foodSalienceMinPixelRatio;
  const maxAreaRatio = subjectsConfig.foodSalienceMaxAreaRatio;
  const lowPct = subjectsConfig.foodSalienceClipLowPct;
  const highPct = subjectsConfig.foodSalienceClipHighPct;
  const excludes = Array.isArray(excludeBoxes) ? excludeBoxes.filter(Boolean) : [];

  let br = 0;
  let bg = 0;
  let bb = 0;
  let bn = 0;

  for (let y = 0; y < height; y += 1) {
    const isBorderY = y < borderPx || y >= height - borderPx;
    const yNorm = (y + 0.5) / height;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!isBorderY && x >= borderPx && x < width - borderPx) continue;
      if (excludes.length > 0 && isInsideAnyBox((x + 0.5) / width, yNorm, excludes)) continue;
      const p = (row + x) * 4;
      br += data[p];
      bg += data[p + 1];
      bb += data[p + 2];
      bn += 1;
    }
  }

  if (bn === 0) return null;
  br /= bn;
  bg /= bn;
  bb /= bn;

  const xs = [];
  const ys = [];
  let interiorCount = 0;

  for (let y = borderPx; y < height - borderPx; y += 1) {
    const yNorm = (y + 0.5) / height;
    const row = y * width;
    for (let x = borderPx; x < width - borderPx; x += 1) {
      const xNorm = (x + 0.5) / width;
      if (excludes.length > 0 && isInsideAnyBox(xNorm, yNorm, excludes)) continue;
      interiorCount += 1;
      const p = (row + x) * 4;
      const dr = data[p] - br;
      const dg = data[p + 1] - bg;
      const db = data[p + 2] - bb;
      if (dr * dr + dg * dg + db * db >= minDistSq) {
        xs.push(xNorm);
        ys.push(yNorm);
      }
    }
  }

  if (interiorCount === 0 || xs.length === 0) return null;
  const coverageRatio = xs.length / interiorCount;
  if (coverageRatio < minPixelRatio) return null;

  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);

  const last = xs.length - 1;
  const minX = clamp(xs[Math.floor(last * lowPct)], 0, 1);
  const maxX = clamp(xs[Math.ceil(last * highPct)], minX, 1);
  const minY = clamp(ys[Math.floor(last * lowPct)], 0, 1);
  const maxY = clamp(ys[Math.ceil(last * highPct)], minY, 1);

  const w = maxX - minX;
  const h = maxY - minY;
  const area = w * h;
  if (w <= 0 || h <= 0 || area > maxAreaRatio) {
    return null;
  }

  return {
    boxNorm: { x: minX, y: minY, w, h },
    coverageRatio,
  };
}
