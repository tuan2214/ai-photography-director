/**
 * Layer 6 — Session Logger & Blind Test Dataset Store (Spec §7.1).
 *
 * Node-safe pure ESM module with injectable `storage` and `rng`.
 * Stores ONLY structured metadata/telemetry (never image Blobs) so localStorage stays lightweight.
 * Tracks paired shots (`guided` vs `baseline`) with randomized blind A/B presentation order
 * and exports a train/test split JSON ready for Layer 6 Colab fine-tuning / research reports.
 */

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function defaultStorage() {
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted storage context
  }
  return createMemoryStorage();
}

function sanitizeShot(captureResult) {
  if (!captureResult || typeof captureResult !== 'object') return null;
  return {
    timestampMs: captureResult.frameMeta?.timestampMs ?? Date.now(),
    method: captureResult.method ?? null,
    aspectRatio: captureResult.frameMeta?.aspectRatio ?? null,
    cameraFacing: captureResult.frameMeta?.cameraFacing ?? null,
    zoomFactor: captureResult.frameMeta?.zoomFactor ?? null,
    captureMaxSize: captureResult.frameMeta?.captureMaxSize ?? null,
    imu: captureResult.frameMeta?.imu ?? null,
    lighting: captureResult.perception?.lighting ?? null,
    geometry: captureResult.perception?.geometry ?? null,
    subjectsSummary: captureResult.perception?.subjects
      ? {
          personCount: captureResult.perception.subjects.personCount,
          frameScale: captureResult.perception.subjects.frameScale,
          postureBase: captureResult.perception.subjects.postureBase,
          avgVisibility: captureResult.perception.subjects.avgVisibility,
          clippedJoints: captureResult.perception.subjects.clippedJoints,
          faceIssues: captureResult.perception.subjects.faceIssues,
        }
      : null,
    evaluation: captureResult.evaluation
      ? {
          mode: captureResult.evaluation.mode,
          phase: captureResult.evaluation.phase,
          frameReady: captureResult.evaluation.frameReady,
          scores: captureResult.evaluation.scores,
          activeGuidance: captureResult.evaluation.activeGuidance,
        }
      : null,
    poseFeedback: captureResult.poseFeedback ?? null,
    poseNaturalScore: captureResult.poseMetrics?.postureQuality?.naturalPoseScore ?? null,
    metrics: captureResult.metrics ?? null,
  };
}

function createInitialState() {
  return {
    version: '0.4.0',
    telemetry: {
      samples: 0,
      fpsSum: 0,
      analysisMsSum: 0,
      minFps: null,
      maxAnalysisMs: 0,
      lastUpdatedMs: null,
    },
    captures: [],
    pairs: [],
  };
}

/**
 * Create a Layer 6 session logger & Blind Test store.
 *
 * @param {Object} [options]
 * @param {{ getItem: Function, setItem: Function, removeItem: Function }} [options.storage]
 * @param {string} [options.storageKey='ai_photo_director_layer6_v1']
 * @param {number} [options.targetPairs=200]
 * @param {() => number} [options.rng=Math.random]
 * @param {number} [options.maxCaptures=200]
 */
export function createSessionLogger({
  storage = defaultStorage(),
  storageKey = 'ai_photo_director_layer6_v1',
  targetPairs = 200,
  rng = Math.random,
  maxCaptures = 200,
} = {}) {
  let targetPairsLimit = Number.isFinite(targetPairs) && targetPairs > 0 ? targetPairs : 200;
  let state = loadState();
  /** Transient object URLs kept in memory only (never serialized to localStorage) */
  const transientPreviews = new Map();

  function loadState() {
    try {
      const raw = storage?.getItem?.(storageKey);
      if (!raw) return createInitialState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return createInitialState();
      return {
        version: '0.4.0',
        telemetry: { ...createInitialState().telemetry, ...(parsed.telemetry || {}) },
        captures: Array.isArray(parsed.captures) ? parsed.captures : [],
        pairs: Array.isArray(parsed.pairs) ? parsed.pairs : [],
      };
    } catch {
      return createInitialState();
    }
  }

  function persist() {
    try {
      storage?.setItem?.(storageKey, JSON.stringify(state));
    } catch {
      // Ignore quota errors gracefully
    }
  }

  function recordTelemetry(snapshot) {
    const m = snapshot?.metrics;
    if (!m || !Number.isFinite(m.renderFps) || m.renderFps <= 0) return;
    const t = state.telemetry;
    t.samples += 1;
    t.fpsSum += m.renderFps;
    t.analysisMsSum += Number.isFinite(m.lastAnalysisMs) ? m.lastAnalysisMs : 0;
    t.minFps = t.minFps === null ? m.renderFps : Math.min(t.minFps, m.renderFps);
    if (Number.isFinite(m.lastAnalysisMs)) {
      t.maxAnalysisMs = Math.max(t.maxAnalysisMs, m.lastAnalysisMs);
    }
    t.lastUpdatedMs = Date.now();
    if (t.samples % 10 === 0) persist();
  }

  function recordCapture(captureResult, extraMeta = {}) {
    const entry = {
      id: `cap_${Date.now()}_${state.captures.length + 1}`,
      ...extraMeta,
      shot: sanitizeShot(captureResult),
    };
    state.captures.push(entry);
    if (state.captures.length > maxCaptures) {
      state.captures = state.captures.slice(-maxCaptures);
    }
    persist();
    return entry;
  }

  function startBlindPair({ sceneLabel = '', mode = 'portrait' } = {}) {
    const pairId = `pair_${Date.now()}_${state.pairs.length + 1}`;
    const swap = rng() >= 0.5;
    const pair = {
      id: pairId,
      createdAtMs: Date.now(),
      sceneLabel: String(sceneLabel || '').trim() || `Cảnh #${state.pairs.length + 1}`,
      mode,
      blindOrder: {
        leftVariant: swap ? 'baseline' : 'guided',
        rightVariant: swap ? 'guided' : 'baseline',
      },
      guided: null,
      baseline: null,
      rating: null,
    };
    state.pairs.push(pair);
    persist();
    return pair;
  }

  function recordPairShot(pairId, variant, captureResult, previewUrl = null) {
    if (variant !== 'guided' && variant !== 'baseline') {
      throw new RangeError(`variant must be 'guided' or 'baseline', got ${variant}`);
    }
    const pair = state.pairs.find((p) => p.id === pairId);
    if (!pair) {
      throw new Error(`Không tìm thấy cặp đối chứng: ${pairId}`);
    }
    pair[variant] = sanitizeShot(captureResult);
    if (previewUrl) {
      const prev = transientPreviews.get(pairId) || {};
      prev[variant] = previewUrl;
      transientPreviews.set(pairId, prev);
    }
    persist();
    return pair;
  }

  function getPairPreviews(pairId) {
    return transientPreviews.get(pairId) || { guided: null, baseline: null };
  }

  function getBlindPairView(pairId) {
    const pair = state.pairs.find((p) => p.id === pairId);
    if (!pair || !pair.guided || !pair.baseline) return null;
    const previews = getPairPreviews(pairId);
    return {
      id: pair.id,
      sceneLabel: pair.sceneLabel,
      mode: pair.mode,
      rated: Boolean(pair.rating),
      leftPreviewUrl: previews[pair.blindOrder.leftVariant] || null,
      rightPreviewUrl: previews[pair.blindOrder.rightVariant] || null,
    };
  }

  function submitBlindRating(pairId, { choice, leftScore = null, rightScore = null, raterId = 'anonymous', notes = '' } = {}) {
    if (choice !== 'left' && choice !== 'right' && choice !== 'tie') {
      throw new RangeError(`choice must be 'left', 'right', or 'tie', got ${choice}`);
    }
    const pair = state.pairs.find((p) => p.id === pairId);
    if (!pair) {
      throw new Error(`Không tìm thấy cặp đối chứng: ${pairId}`);
    }
    const winnerVariant =
      choice === 'tie'
        ? 'tie'
        : choice === 'left'
          ? pair.blindOrder.leftVariant
          : pair.blindOrder.rightVariant;

    const guidedScore =
      pair.blindOrder.leftVariant === 'guided' ? leftScore : rightScore;
    const baselineScore =
      pair.blindOrder.leftVariant === 'baseline' ? leftScore : rightScore;

    pair.rating = {
      ratedAtMs: Date.now(),
      raterId: String(raterId || 'anonymous'),
      blindChoice: choice,
      winnerVariant,
      guidedScore: Number.isFinite(guidedScore) ? guidedScore : null,
      baselineScore: Number.isFinite(baselineScore) ? baselineScore : null,
      notes: String(notes || '').trim(),
    };
    persist();
    return pair;
  }

  function getPairs() {
    return state.pairs.slice();
  }

  function getStats() {
    const t = state.telemetry;
    const totalPairs = state.pairs.length;
    const completePairs = state.pairs.filter((p) => p.guided && p.baseline).length;
    const rated = state.pairs.filter((p) => p.rating);
    const guidedWins = rated.filter((p) => p.rating.winnerVariant === 'guided').length;
    const baselineWins = rated.filter((p) => p.rating.winnerVariant === 'baseline').length;
    const ties = rated.filter((p) => p.rating.winnerVariant === 'tie').length;
    const guidedWinRate = rated.length > 0 ? guidedWins / rated.length : null;

    return {
      targetPairs: targetPairsLimit,
      totalPairs,
      completePairs,
      ratedPairs: rated.length,
      unratedCompletePairs: Math.max(0, completePairs - rated.length),
      guidedWins,
      baselineWins,
      ties,
      guidedWinRate,
      captureCount: state.captures.length,
      telemetrySamples: t.samples,
      avgFps: t.samples > 0 ? t.fpsSum / t.samples : 0,
      minFps: t.minFps,
      avgAnalysisMs: t.samples > 0 ? t.analysisMsSum / t.samples : 0,
      maxAnalysisMs: t.maxAnalysisMs,
    };
  }

  function exportDataset({ testRatio = 0.2 } = {}) {
    const ratio = Number.isFinite(testRatio) ? Math.min(0.5, Math.max(0, testRatio)) : 0.2;
    const ratedPairs = state.pairs.filter((p) => p.rating);
    const testCount = ratedPairs.length > 1 ? Math.max(1, Math.round(ratedPairs.length * ratio)) : 0;

    // Deterministic index split (shuffled deterministically by id hash parity/order) so train/test never leak
    const sortedIds = ratedPairs
      .map((p) => p.id)
      .slice()
      .sort((a, b) => a.localeCompare(b));
    const testIdSet = new Set(sortedIds.slice(0, testCount));

    const train = [];
    const test = [];
    for (const pair of state.pairs) {
      if (!pair.rating) continue;
      if (testIdSet.has(pair.id)) {
        test.push(pair);
      } else {
        train.push(pair);
      }
    }

    return {
      schemaVersion: '0.4.0',
      exportedAt: new Date().toISOString(),
      stats: getStats(),
      split: {
        testRatio: ratio,
        trainCount: train.length,
        testCount: test.length,
      },
      train,
      test,
      unratedPairs: state.pairs.filter((p) => !p.rating),
      captures: state.captures,
    };
  }

  function clear() {
    state = createInitialState();
    transientPreviews.clear();
    try {
      storage?.removeItem?.(storageKey);
    } catch {
      // Ignore storage errors
    }
  }

  function setTargetPairs(nextTarget) {
    if (Number.isFinite(nextTarget) && nextTarget > 0) {
      targetPairsLimit = Math.trunc(nextTarget);
    }
  }

  return {
    setTargetPairs,
    recordTelemetry,
    recordCapture,
    startBlindPair,
    recordPairShot,
    getPairPreviews,
    getBlindPairView,
    submitBlindRating,
    getPairs,
    getStats,
    exportDataset,
    clear,
  };
}
