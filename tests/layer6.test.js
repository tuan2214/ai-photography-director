import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSessionLogger } from '../src/layer6/sessionLogger.js';
import { createOnnxScorerAdapter } from '../src/layer6/onnxScorerAdapter.js';

function createMemStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function readPngDimensions(fileUrl) {
  const buf = fs.readFileSync(fileUrl);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  assert.equal(buf[0], 0x89);
  assert.equal(buf[1], 0x50);
  assert.equal(buf[2], 0x4e);
  assert.equal(buf[3], 0x47);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.length,
  };
}

test('createSessionLogger records telemetry, pairs, randomized blind ratings, and train/test export', () => {
  const storage = createMemStorage();
  // rng = 0.8 => swap = true => leftVariant = 'baseline', rightVariant = 'guided'
  const logger = createSessionLogger({ storage, storageKey: 'test_l6', targetPairs: 200, rng: () => 0.8 });

  logger.recordTelemetry({ metrics: { renderFps: 58, lastAnalysisMs: 12.5 } });
  logger.recordTelemetry({ metrics: { renderFps: 60, lastAnalysisMs: 14.5 } });

  const makeShot = (total) => ({
    method: 'canvas_video_crop',
    frameMeta: { timestampMs: 1000, aspectRatio: '4:3', cameraFacing: 'rear', zoomFactor: 1 },
    evaluation: { mode: 'portrait', phase: 'READY_TO_SHOOT', frameReady: true, scores: { horizon: 0.9, lighting: 0.9, framing: 0.9, headroom: 0.9, jointCut: 1, face: 1, total } },
    metrics: { renderFps: 59, lastAnalysisMs: 13 },
  });

  const p1 = logger.startBlindPair({ sceneLabel: 'Cafe outdoor', mode: 'portrait' });
  logger.recordPairShot(p1.id, 'guided', makeShot(0.92), 'blob:guided-1');
  logger.recordPairShot(p1.id, 'baseline', makeShot(0.68), 'blob:base-1');

  const view = logger.getBlindPairView(p1.id);
  assert.equal(view.leftPreviewUrl, 'blob:base-1');
  assert.equal(view.rightPreviewUrl, 'blob:guided-1');

  // Rater picks right ('guided')
  logger.submitBlindRating(p1.id, { choice: 'right', leftScore: 6, rightScore: 9, notes: 'Headroom better' });

  const p2 = logger.startBlindPair({ sceneLabel: 'Street sunset', mode: 'portrait' });
  logger.recordPairShot(p2.id, 'guided', makeShot(0.85));
  logger.recordPairShot(p2.id, 'baseline', makeShot(0.82));
  logger.submitBlindRating(p2.id, { choice: 'tie' });

  const stats = logger.getStats();
  assert.equal(stats.completePairs, 2);
  assert.equal(stats.ratedPairs, 2);
  assert.equal(stats.guidedWins, 1);
  assert.equal(stats.ties, 1);
  assert.equal(stats.guidedWinRate, 0.5);
  assert.equal(stats.avgFps, 59);
  assert.equal(stats.avgAnalysisMs, 13.5);

  const exported = logger.exportDataset({ testRatio: 0.5 });
  assert.equal(exported.split.trainCount, 1);
  assert.equal(exported.split.testCount, 1);
  assert.equal(exported.train.length + exported.test.length, 2);
});

test('createOnnxScorerAdapter blends model score cleanly and falls back safely', () => {
  const params = {
    factors: { horizon: 0.8, lighting: 0.8, framing: 0.8, headroom: 0.8, jointCut: 0.8, face: 0.8 },
    weights: { horizon: 0.2, lighting: 0.2, framing: 0.2, headroom: 0.2, jointCut: 0.1, face: 0.1 },
  };
  const fallbackOnly = createOnnxScorerAdapter();
  const base = fallbackOnly(params);
  assert.ok(Math.abs(base.total - 0.8) < 1e-6);

  const blended = createOnnxScorerAdapter({
    modelRunner: { predictScores: () => [1.0] },
    blendAlpha: 0.5,
  });
  const res = blended(params);
  assert.ok(Math.abs(res.total - 0.9) < 1e-6);
});

test('defaultFallbackScorer matches EvaluationEngine scorerFn signature and returns full scores', () => {
  const config = {
    scoring: {
      defaultMode: 'general',
      horizonGoodDeg: 1.5,
      horizonZeroDeg: 10,
      weights: {
        general: { horizon: 0.35, lighting: 0.35, framing: 0.15, headroom: 0, jointCut: 0, face: 0.15 },
        portrait: { horizon: 0.15, lighting: 0.25, framing: 0.15, headroom: 0.15, jointCut: 0.15, face: 0.15 },
      },
    },
  };

  // New EvaluationEngine signature: { perception, frameMeta, modeSpec, config, options }
  const scorerParams = {
    perception: { geometry: { horizonDeg: 0 } },
    frameMeta: { timestampMs: 1000 },
    modeSpec: { id: 'portrait' },
    config,
    options: { acceptBacklight: false, poseEnabled: false, isPoseLocked: false },
  };

  const adapter = createOnnxScorerAdapter();
  const scores = adapter(scorerParams);

  const expectedKeys = ['horizon', 'lighting', 'framing', 'headroom', 'jointCut', 'face', 'total'];
  for (const key of expectedKeys) {
    assert.ok(key in scores, `missing score key: ${key}`);
    assert.ok(Number.isFinite(scores[key]) && scores[key] >= 0 && scores[key] <= 1, `invalid score: ${key}`);
  }

  // Bug was `total: 0` because factors/weights were undefined; now total must be > 0.
  assert.ok(scores.total > 0, `total should be > 0, got ${scores.total}`);
  assert.ok(scores.total <= 1);
});

test('PWA PNG icons (192x192, 512x512), manifest.webmanifest, and index.html are valid', () => {
  const i192 = readPngDimensions(new URL('../public/icon-192.png', import.meta.url));
  const i512 = readPngDimensions(new URL('../public/icon-512.png', import.meta.url));
  assert.equal(i192.width, 192);
  assert.equal(i192.height, 192);
  assert.equal(i512.width, 512);
  assert.equal(i512.height, 512);

  const manifest = JSON.parse(
    fs.readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8')
  );
  assert.ok(manifest.icons.some((i) => i.src === '/icon-192.png' && i.sizes === '192x192' && i.type === 'image/png'));
  assert.ok(manifest.icons.some((i) => i.src === '/icon-512.png' && i.sizes === '512x512' && i.type === 'image/png'));

  const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(indexHtml.includes('rel="apple-touch-icon"') && indexHtml.includes('/icon-192.png'));
});
