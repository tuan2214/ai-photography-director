import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_UI_CONFIG, createCanvasRenderer } from '../src/layer5/canvasRenderer.js';

function createMockCtx() {
  const calls = [];
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 1;
  const ctx = {
    calls,
    get fillStyle() { return fillStyle; },
    set fillStyle(v) { fillStyle = v; },
    get strokeStyle() { return strokeStyle; },
    set strokeStyle(v) { strokeStyle = v; },
    get lineWidth() { return lineWidth; },
    set lineWidth(v) { lineWidth = v; },
    clearRect: (...args) => calls.push({ op: 'clearRect', args }),
    save: () => calls.push({ op: 'save' }),
    restore: () => calls.push({ op: 'restore' }),
    beginPath: () => calls.push({ op: 'beginPath' }),
    moveTo: (x, y) => calls.push({ op: 'moveTo', x, y }),
    lineTo: (x, y) => calls.push({ op: 'lineTo', x, y }),
    arc: (x, y, r, s, e) => calls.push({ op: 'arc', x, y, r, s, e }),
    rect: (x, y, w, h) => calls.push({ op: 'rect', x, y, w, h }),
    fill: () => calls.push({ op: 'fill', fillStyle }),
    stroke: () => calls.push({ op: 'stroke', strokeStyle, lineWidth }),
    translate: (x, y) => calls.push({ op: 'translate', x, y }),
    scale: (sx, sy) => calls.push({ op: 'scale', sx, sy }),
    rotate: (rad) => calls.push({ op: 'rotate', rad }),
    setTransform: (...args) => calls.push({ op: 'setTransform', args }),
    setLineDash: (arr) => {},
    fillText: (...args) => calls.push({ op: 'fillText', args }),
    strokeText: (...args) => calls.push({ op: 'strokeText', args }),
  };
  return ctx;
}

function hasStrokeWith(ctx, substr) {
  return ctx.calls.some((c) => c.op === 'stroke' && String(c.strokeStyle).includes(substr));
}

function hasFill(ctx) {
  return ctx.calls.some((c) => c.op === 'fill');
}

function noTextCalls(ctx) {
  return ctx.calls.filter((c) => c.op === 'fillText' || c.op === 'strokeText').length === 0;
}

test('visualGuides = null does not crash and draws no guide strokes', () => {
  const ctx = createMockCtx();
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
  });
  renderer.render({
    timestamp: 1000,
    options: { showGrid: false, guidanceHidden: false },
    visualGuides: null,
  });
  const strokes = ctx.calls.filter((c) => c.op === 'stroke');
  assert.equal(strokes.length, 0);
  assert.ok(noTextCalls(ctx));
});

test('landscape mode: horizon snap + sun + thirds grid', () => {
  const ctx = createMockCtx();
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
  });
  renderer.render({
    timestamp: 1000,
    options: { showGrid: true, guidanceHidden: false },
    visualGuides: {
      mode: 'landscape',
      sceneContext: 'landscape_outdoor',
      grid: { thirdsX: [0.3333, 0.6667], thirdsY: [0.3333, 0.6667] },
      horizonGuide: {
        detectedYNorm: 0.5,
        targetYNorm: 0.5,
        detectedAngleDeg: 2,
        horizonSource: 'visual',
        aligned: true,
        direction: null,
      },
      sunGuide: {
        currentNorm: { x: 0.8, y: 0.2, radiusNorm: 0.03 },
        targetNorm: { x: 0.3333, y: 0.5 },
        aligned: false,
      },
      subjectBoxes: null,
      targetPointNorm: null,
      pitchGuide: null,
    },
  });
  assert.ok(hasStrokeWith(ctx, '#22c55e'), 'Aligned horizon target should be green');
  assert.ok(hasStrokeWith(ctx, 'rgba(255, 183, 77'), 'Sun ring should be orange');
  assert.ok(noTextCalls(ctx), 'No text drawing calls');
});

test('food mode: pitch bar + clipped dish subject box + target crosshair', () => {
  const ctx = createMockCtx();
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
  });
  renderer.render({
    timestamp: 1000,
    options: { showGrid: false, guidanceHidden: false },
    visualGuides: {
      mode: 'food',
      sceneContext: 'food_only',
      grid: { thirdsX: [0.3333, 0.6667], thirdsY: [0.3333, 0.6667] },
      horizonGuide: null,
      sunGuide: null,
      foregroundCue: { needsForeground: true, zoneYStart: 0.85 },
      subjectBoxes: [
        { role: 'food', box: { x: 0.3, y: 0.4, w: 0.4, h: 0.3 }, aligned: false, clipped: true },
      ],
      targetPointNorm: { x: 0.5, y: 0.55 },
      pitchGuide: { pitchDeg: 40, targetPitchDeg: 45, aligned: false, inFlatLay: true },
    },
  });
  assert.ok(hasStrokeWith(ctx, 'rgba(255, 87, 87'), 'Clipped food should be coral/red');
  assert.ok(hasFill(ctx), 'Expected pitch bar fill');
  assert.ok(noTextCalls(ctx), 'No text drawing calls');
});

test('general mode: mixed person + food subject boxes', () => {
  const ctx = createMockCtx();
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
  });
  renderer.render({
    timestamp: 1000,
    options: { showGrid: false, guidanceHidden: false },
    visualGuides: {
      mode: 'general',
      sceneContext: 'person_with_food',
      grid: { thirdsX: [0.3333, 0.6667], thirdsY: [0.3333, 0.6667] },
      horizonGuide: {
        detectedYNorm: 0.55,
        targetYNorm: 0.5,
        detectedAngleDeg: -3,
        horizonSource: 'imu',
        aligned: false,
        direction: 'up',
      },
      sunGuide: null,
      foregroundCue: null,
      subjectBoxes: [
        { role: 'person', box: { x: 0.2, y: 0.3, w: 0.25, h: 0.5 }, aligned: true, clipped: false },
        { role: 'food', box: { x: 0.55, y: 0.6, w: 0.2, h: 0.15 }, aligned: false, clipped: false },
      ],
      targetPointNorm: null,
      pitchGuide: null,
    },
  });
  assert.ok(hasStrokeWith(ctx, '#22c55e'), 'Aligned person should be green');
  assert.ok(hasStrokeWith(ctx, 'rgba(251, 191, 36'), 'Food should be orange');
  assert.ok(noTextCalls(ctx), 'No text drawing calls');
});

test('foreground cue draws filled zone', () => {
  const ctx = createMockCtx();
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
  });
  renderer.render({
    timestamp: 1000,
    options: { showGrid: false, guidanceHidden: false },
    visualGuides: {
      mode: 'general',
      sceneContext: 'general',
      grid: { thirdsX: [0.3333, 0.6667], thirdsY: [0.3333, 0.6667] },
      horizonGuide: null,
      sunGuide: null,
      foregroundCue: { needsForeground: true, zoneYStart: 0.85 },
      subjectBoxes: null,
      targetPointNorm: null,
      pitchGuide: null,
    },
  });
  assert.ok(hasFill(ctx), 'Expected foreground zone fill');
  assert.ok(noTextCalls(ctx), 'No text drawing calls');
});
