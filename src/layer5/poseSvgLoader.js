/**
 * Layer 5 — Static Segmented SVG Pose Loader (Spec §14.5a & §14.6).
 *
 * Node-safe pure ESM module: zero top-level DOM/Path2D access.
 */

export const REQUIRED_SEGMENT_IDS = Object.freeze([
  'seg-torso',
  'seg-left-arm',
  'seg-right-arm',
  'seg-head',
  'seg-legs',
]);

/**
 * Parse a `viewBox="vx vy vw vh"` attribute into a 4-number tuple.
 * @param {string | null | undefined} raw
 * @returns {[number, number, number, number]}
 */
export function parseViewBox(raw) {
  if (typeof raw !== 'string') return [0, 0, 1000, 1000];
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) {
    return [0, 0, 1000, 1000];
  }
  return /** @type {[number, number, number, number]} */ (parts);
}

/**
 * Parse a Huawei-style Static Segmented SVG string without DOMParser (Node-safe).
 * Extracts `viewBox`, forbidden-tag flags (`<text>`, `<image>`), and `<path id="seg-*" d="...">`.
 *
 * @param {string} svgText
 * @returns {{
 *   viewBox: [number, number, number, number],
 *   viewBoxRaw: string | null,
 *   segments: Record<string, string>,
 *   segmentOrder: string[],
 *   hasForbiddenTags: boolean,
 *   forbiddenTags: string[],
 *   byteLength: number
 * }}
 */
export function parseSegmentedSvg(svgText) {
  const text = typeof svgText === 'string' ? svgText : '';
  const byteLength =
    typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length;

  const viewBoxMatch = text.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const viewBoxRaw = viewBoxMatch ? (viewBoxMatch[1] ?? viewBoxMatch[2] ?? '').trim() : null;
  const viewBox = parseViewBox(viewBoxRaw);

  const forbiddenTags = [];
  if (/<text[\s>/]/i.test(text)) forbiddenTags.push('text');
  if (/<image[\s>/]/i.test(text)) forbiddenTags.push('image');
  if (/<script[\s>/]/i.test(text)) forbiddenTags.push('script');

  /** @type {Record<string, string>} */
  const segments = {};
  /** @type {string[]} */
  const segmentOrder = [];

  const pathTagRegex = /<path\b([^>]*?)\/?>/gi;
  let match;
  while ((match = pathTagRegex.exec(text)) !== null) {
    const attrs = match[1] || '';
    const idMatch = attrs.match(/\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const dMatch = attrs.match(/\bd\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (!idMatch || !dMatch) continue;
    const id = (idMatch[1] ?? idMatch[2] ?? '').trim();
    const d = (dMatch[1] ?? dMatch[2] ?? '').trim();
    if (!id || !d) continue;
    segments[id] = d;
    if (!segmentOrder.includes(id)) {
      segmentOrder.push(id);
    }
  }

  return {
    viewBox,
    viewBoxRaw,
    segments,
    segmentOrder,
    hasForbiddenTags: forbiddenTags.length > 0,
    forbiddenTags,
    byteLength,
  };
}

/**
 * Create a lazy caching store for segmented pose SVGs.
 *
 * @param {Object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.posesConfigUrl='/poses.config.json']
 * @param {boolean} [options.enablePath2D=true]
 */
export function createPoseSvgStore({
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  posesConfigUrl = '/poses.config.json',
  enablePath2D = true,
} = {}) {
  /** @type {Map<string, { id: string, svgFile: string, viewBox: string }>} */
  const catalog = new Map();
  /** @type {Map<string, { id: string, svgFile: string, viewBox: [number, number, number, number], segments: Record<string, string>, segmentOrder: string[], paths: Record<string, any> | null }>} */
  const loaded = new Map();
  /** @type {Map<string, Promise<any>>} */
  const inflight = new Map();
  let firstPoseId = null;

  function registerCatalog(rawPoses) {
    const list = Array.isArray(rawPoses)
      ? rawPoses
      : Array.isArray(rawPoses?.poses)
        ? rawPoses.poses
        : [];
    catalog.clear();
    firstPoseId = null;
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || typeof item.svgFile !== 'string') continue;
      if (!firstPoseId) firstPoseId = item.id;
      catalog.set(item.id, {
        id: item.id,
        svgFile: item.svgFile,
        viewBox: item.viewBox || '0 0 1000 1000',
      });
    }
    return catalog.size;
  }

  function buildPoseRecord(meta, svgText) {
    const parsed = parseSegmentedSvg(svgText);
    const canUsePath2D = enablePath2D && typeof globalThis.Path2D === 'function';
    /** @type {Record<string, any> | null} */
    let paths = null;
    if (canUsePath2D) {
      paths = {};
      for (const [segId, d] of Object.entries(parsed.segments)) {
        paths[segId] = new globalThis.Path2D(d);
      }
    }
    return {
      id: meta.id,
      svgFile: meta.svgFile,
      viewBox: parsed.viewBox,
      segments: parsed.segments,
      segmentOrder: parsed.segmentOrder,
      paths,
    };
  }

  async function ensurePoseLoaded(poseId) {
    if (!poseId || !catalog.has(poseId)) return null;
    if (loaded.has(poseId)) return loaded.get(poseId);
    if (inflight.has(poseId)) return inflight.get(poseId);
    if (typeof fetchImpl !== 'function') return null;

    const meta = catalog.get(poseId);
    const promise = fetchImpl(meta.svgFile)
      .then((res) => {
        if (!res || !res.ok) return null;
        return res.text();
      })
      .then((svgText) => {
        if (!svgText) return null;
        const record = buildPoseRecord(meta, svgText);
        loaded.set(poseId, record);
        return record;
      })
      .catch(() => null)
      .finally(() => {
        inflight.delete(poseId);
      });

    inflight.set(poseId, promise);
    return promise;
  }

  async function preloadCatalog(posesList = null) {
    if (posesList) {
      registerCatalog(posesList);
    } else if (typeof fetchImpl === 'function' && posesConfigUrl) {
      try {
        const res = await fetchImpl(posesConfigUrl);
        if (res && res.ok) {
          const data = await res.json();
          registerCatalog(data);
        }
      } catch {
        // Optional catalog — fail soft
      }
    }
    const ids = Array.from(catalog.keys());
    await Promise.all(ids.map((id) => ensurePoseLoaded(id)));
    return loaded.size;
  }

  function getPose(poseId) {
    if (!poseId) return null;
    const hit = loaded.get(poseId);
    if (hit) return hit;
    if (catalog.has(poseId)) {
      void ensurePoseLoaded(poseId);
    }
    return null;
  }

  function getFallbackPose() {
    if (firstPoseId && loaded.has(firstPoseId)) {
      return loaded.get(firstPoseId);
    }
    const firstLoaded = loaded.values().next();
    return firstLoaded.done ? null : firstLoaded.value;
  }

  function getCatalogIds() {
    return Array.from(catalog.keys());
  }

  return {
    registerCatalog,
    preloadCatalog,
    ensurePoseLoaded,
    getPose,
    getFallbackPose,
    getCatalogIds,
  };
}
