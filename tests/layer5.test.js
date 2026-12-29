import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseSegmentedSvg, createPoseSvgStore } from '../src/layer5/poseSvgLoader.js';
import {
  DEFAULT_UI_CONFIG,
  computePoseCanvasTransform,
  classifySegmentStyle,
  resolveGuidanceArrowDirection,
  createCanvasRenderer,
} from '../src/layer5/canvasRenderer.js';

const uiConfig = JSON.parse(fs.readFileSync(new URL('../public/ui.config.json', import.meta.url), 'utf8'));

function createMockCtx() {
  const calls = [];
  const state = {
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    shadowColor: 'transparent',
    shadowBlur: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
    lineDashOffset: 0,
    dash: [],
  };
  const ctx = {
    calls,
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v) { state.lineWidth = v; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v) { state.globalAlpha = v; },
    get shadowColor() { return state.shadowColor; },
    set shadowColor(v) { state.shadowColor = v; },
    get shadowBlur() { return state.shadowBlur; },
    set shadowBlur(v) { state.shadowBlur = v; },
    get lineCap() { return state.lineCap; },
    set lineCap(v) { state.lineCap = v; },
    get lineJoin() { return state.lineJoin; },
    set lineJoin(v) { state.lineJoin = v; },
    get lineDashOffset() { return state.lineDashOffset; },
    set lineDashOffset(v) { state.lineDashOffset = v; },
    clearRect: (...args) => calls.push({ op: 'clearRect', args }),
    save: () => calls.push({ op: 'save' }),
    restore: () => calls.push({ op: 'restore' }),
    beginPath: () => calls.push({ op: 'beginPath' }),
    moveTo: (x, y) => calls.push({ op: 'moveTo', x, y }),
    lineTo: (x, y) => calls.push({ op: 'lineTo', x, y }),
    translate: (x, y) => calls.push({ op: 'translate', x, y }),
    scale: (sx, sy) => calls.push({ op: 'scale', sx, sy }),
    rotate: (rad) => calls.push({ op: 'rotate', rad }),
    setTransform: (...args) => calls.push({ op: 'setTransform', args }),
    setLineDash: (arr) => { state.dash = arr.slice(); },
    stroke: () => calls.push({ op: 'stroke', strokeStyle: state.strokeStyle, lineWidth: state.lineWidth }),
    fillText: (...args) => calls.push({ op: 'fillText', args }),
    strokeText: (...args) => calls.push({ op: 'strokeText', args }),
  };
  return ctx;
}

test('parseSegmentedSvg detects forbidden tags and parses segment IDs cleanly', () => {
  const clean = parseSegmentedSvg(
    '<svg viewBox="0 0 1000 1000"><path id="seg-head" d="M 0 0 L 10 10"/></svg>'
  );
  assert.equal(clean.hasForbiddenTags, false);
  assert.equal(clean.segments['seg-head'], 'M 0 0 L 10 10');

  const bad = parseSegmentedSvg('<svg viewBox="0 0 1000 1000"><text>Hi</text><image href="x.png"/></svg>');
  assert.equal(bad.hasForbiddenTags, true);
  assert.deepEqual(bad.forbiddenTags, ['text', 'image']);
});

test('computePoseCanvasTransform scales isotropically and handles mirrorX', () => {
  const rear = computePoseCanvasTransform(720, 960, { xNorm: 0.5, yNorm: 0.4, scale: 0.8, mirrorX: false }, [0, 0, 1000, 1000]);
  assert.equal(rear.scaleX, rear.scaleY);
  assert.equal(rear.translateX, 360);
  assert.equal(rear.translateY, 384);

  const front = computePoseCanvasTransform(720, 960, { xNorm: 0.5, yNorm: 0.4, scale: 0.8, mirrorX: true }, [0, 0, 1000, 1000]);
  assert.equal(front.scaleX, -rear.scaleX);
  assert.equal(front.scaleY, rear.scaleY);
});

test('classifySegmentStyle emits Double-Stroke shadow thicker than main stroke', () => {
  const fb = {
    enabled: true,
    fallbackStatic: false,
    selectedPoseId: 'portrait_half_stand_45',
    renderTransform: { xNorm: 0.5, yNorm: 0.4, scale: 1, mirrorX: false },
    activeSegmentId: 'seg-left-arm',
    lockedSegmentIds: ['seg-torso'],
    isPoseLocked: false,
  };
  const active = classifySegmentStyle('seg-left-arm', fb, 500, uiConfig, 0);
  assert.equal(active.state, 'active');
  assert.equal(active.shadowStyle, 'rgba(0, 0, 0, 0.45)');
  assert.ok(active.shadowWidthPx >= active.lineWidthPx + 2);
  assert.ok(active.dashPattern.length === 2);

  const locked = classifySegmentStyle('seg-torso', fb, 500, uiConfig, 0);
  assert.equal(locked.state, 'locked');
  assert.equal(locked.shadowStyle, 'rgba(0, 0, 0, 0.45)');
  assert.equal(locked.dashPattern.length, 0);

  const idle = classifySegmentStyle('seg-head', fb, 500, uiConfig, 0);
  assert.equal(idle.state, 'idle');
});

test('classifySegmentStyle draws occluded segment as dashed faint per ui.config.json config', () => {
  const fb = {
    enabled: true,
    fallbackStatic: false,
    selectedPoseId: 'portrait_half_stand_45',
    renderTransform: { xNorm: 0.5, yNorm: 0.4, scale: 1, mirrorX: false },
    activeSegmentId: 'seg-left-arm',
    lockedSegmentIds: ['seg-torso'],
    isPoseLocked: false,
    occludedSegmentIds: ['seg-right-arm'],
  };

  const occluded = classifySegmentStyle('seg-right-arm', fb, 500, uiConfig, 0);
  assert.equal(occluded.state, 'occluded');
  assert.equal(occluded.strokeStyle, uiConfig.poseOverlay.occludedColor);
  assert.equal(occluded.lineWidthPx, uiConfig.poseOverlay.occludedLineWidthPx);
  assert.equal(occluded.alpha, uiConfig.poseOverlay.occludedAlpha);
  assert.deepEqual(
    occluded.dashPattern,
    [uiConfig.poseOverlay.occludedDashLengthPx, uiConfig.poseOverlay.occludedDashGapPx]
  );
  assert.equal(occluded.dashOffset, 0);
  assert.equal(occluded.shadowGlowColor, 'transparent');

  // A non-occluded active segment still draws normally (no false error)
  const active = classifySegmentStyle('seg-left-arm', fb, 500, uiConfig, 0);
  assert.equal(active.state, 'active');
  assert.notEqual(active.strokeStyle, uiConfig.poseOverlay.occludedColor);

  // Segment not in occludedSegmentIds falls back to idle
  const idleSeg = classifySegmentStyle('seg-head', fb, 500, uiConfig, 0);
  assert.equal(idleSeg.state, 'idle');
});

test('drawPoseOverlay draws occludedSegmentIds dashed faint with ZERO text calls', async () => {
  const svgSample = fs.readFileSync(
    new URL('../public/assets/poses/portrait_half_stand_45.svg', import.meta.url),
    'utf8'
  );
  const store = createPoseSvgStore({
    enablePath2D: false,
    fetchImpl: async () => ({ ok: true, text: async () => svgSample }),
  });
  store.registerCatalog([
    { id: 'portrait_half_stand_45', svgFile: '/assets/poses/portrait_half_stand_45.svg', viewBox: '0 0 1000 1000' },
  ]);
  await store.ensurePoseLoaded('portrait_half_stand_45');

  const ctx = createMockCtx();
  const drawn = [];
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
    poseSvgStore: store,
    pathDrawer: (c, segId) => {
      drawn.push({ segId, strokeStyle: c.strokeStyle, lineWidth: c.lineWidth });
    },
  });

  renderer.render({
    timestamp: 1000,
    imuState: { hasImu: true, smoothRollDeg: 0.4, isLevelLocked: true },
    evaluation: { phase: 'POSE_GUIDANCE', frameReady: true },
    poseFeedback: {
      enabled: true,
      fallbackStatic: false,
      selectedPoseId: 'portrait_half_stand_45',
      renderTransform: { xNorm: 0.5, yNorm: 0.42, scale: 0.85, mirrorX: false },
      activeSegmentId: 'seg-left-arm',
      lockedSegmentIds: ['seg-torso'],
      isPoseLocked: false,
      occludedSegmentIds: ['seg-right-arm'],
    },
    config: { horizon: { fadeStartDeg: 14, hideDeg: 22 } },
    options: { showGrid: true, guidanceHidden: false },
  });

  // 5 segments × 2 passes (Double-Stroke) = 10 strokes
  assert.equal(drawn.length, 10);

  // The occluded seg-right-arm main pass must use occludedColor (faint), not active/error color
  const rightArmDraws = drawn.filter((d) => d.segId === 'seg-right-arm');
  assert.equal(rightArmDraws.length, 2);
  assert.equal(
    rightArmDraws[1].strokeStyle,
    DEFAULT_UI_CONFIG.poseOverlay.occludedColor,
    'Occluded segment main pass must use occludedColor'
  );

  // Verify ZERO text drawing calls
  const textCalls = ctx.calls.filter((c) => c.op === 'fillText' || c.op === 'strokeText');
  assert.equal(textCalls.length, 0);
});

test('createCanvasRenderer draws Double-Stroke pose overlay with ZERO text calls and respects guidanceHidden', async () => {
  const svgSample = fs.readFileSync(
    new URL('../public/assets/poses/portrait_half_stand_45.svg', import.meta.url),
    'utf8'
  );
  const store = createPoseSvgStore({
    enablePath2D: false,
    fetchImpl: async () => ({ ok: true, text: async () => svgSample }),
  });
  store.registerCatalog([
    { id: 'portrait_half_stand_45', svgFile: '/assets/poses/portrait_half_stand_45.svg', viewBox: '0 0 1000 1000' },
  ]);
  await store.ensurePoseLoaded('portrait_half_stand_45');

  const ctx = createMockCtx();
  const drawn = [];
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
    poseSvgStore: store,
    pathDrawer: (c, segId) => {
      drawn.push({ segId, strokeStyle: c.strokeStyle, lineWidth: c.lineWidth });
    },
  });

  renderer.render({
    timestamp: 1000,
    imuState: { hasImu: true, smoothRollDeg: 0.4, isLevelLocked: true },
    evaluation: { phase: 'POSE_GUIDANCE', frameReady: true },
    poseFeedback: {
      enabled: true,
      fallbackStatic: false,
      selectedPoseId: 'portrait_half_stand_45',
      renderTransform: { xNorm: 0.5, yNorm: 0.42, scale: 0.85, mirrorX: false },
      activeSegmentId: 'seg-left-arm',
      lockedSegmentIds: ['seg-torso'],
      isPoseLocked: false,
    },
    config: { horizon: { fadeStartDeg: 14, hideDeg: 22 } },
    options: { showGrid: true, guidanceHidden: false },
  });

  // 5 segments × 2 passes (Double-Stroke) = 10 strokes
  assert.equal(drawn.length, 10);
  assert.equal(drawn[0].strokeStyle, 'rgba(0, 0, 0, 0.45)');
  assert.ok(drawn[0].lineWidth > drawn[1].lineWidth, 'Shadow pass must be thicker than main stroke');

  // Verify ZERO text drawing calls
  const textCalls = ctx.calls.filter((c) => c.op === 'fillText' || c.op === 'strokeText');
  assert.equal(textCalls.length, 0);

  // Verify guidanceHidden suppresses all overlay strokes
  ctx.calls.length = 0;
  drawn.length = 0;
  renderer.render({
    timestamp: 1100,
    imuState: { hasImu: true, smoothRollDeg: 0.4, isLevelLocked: true },
    evaluation: { phase: 'POSE_GUIDANCE', frameReady: true },
    poseFeedback: {
      enabled: true,
      fallbackStatic: false,
      selectedPoseId: 'portrait_half_stand_45',
      renderTransform: { xNorm: 0.5, yNorm: 0.42, scale: 0.85, mirrorX: false },
      activeSegmentId: 'seg-left-arm',
      lockedSegmentIds: ['seg-torso'],
      isPoseLocked: false,
    },
    config: { horizon: { fadeStartDeg: 14, hideDeg: 22 } },
    options: { showGrid: true, guidanceHidden: true },
  });
  assert.equal(drawn.length, 0);
  assert.equal(ctx.calls.filter((c) => c.op === 'stroke').length, 0);
});

test('Phase-1 ADJUST_FRAME never draws pose overlay even when fallbackStatic is true', async () => {
  const svgSample = fs.readFileSync(
    new URL('../public/assets/poses/portrait_half_stand_45.svg', import.meta.url),
    'utf8'
  );
  const store = createPoseSvgStore({
    enablePath2D: false,
    fetchImpl: async () => ({ ok: true, text: async () => svgSample }),
  });
  store.registerCatalog([
    { id: 'portrait_half_stand_45', svgFile: '/assets/poses/portrait_half_stand_45.svg', viewBox: '0 0 1000 1000' },
  ]);
  await store.ensurePoseLoaded('portrait_half_stand_45');

  const ctx = createMockCtx();
  const drawn = [];
  const renderer = createCanvasRenderer({
    canvasEl: { width: 720, height: 960, clientWidth: 720, clientHeight: 960 },
    ctx,
    uiConfig: DEFAULT_UI_CONFIG,
    poseSvgStore: store,
    pathDrawer: (c, segId) => {
      drawn.push({ segId, strokeStyle: c.strokeStyle });
    },
  });

  renderer.render({
    timestamp: 1200,
    imuState: { hasImu: false, smoothRollDeg: 0, isLevelLocked: true },
    perception: { subjects: { primaryBoxNorm: { x: 0.3, y: 0.04, w: 0.4, h: 0.7 } } },
    evaluation: {
      mode: 'portrait',
      phase: 'ADJUST_FRAME',
      frameReady: false,
      activeGuidance: { key: 'headroom', message: 'Ngửa nhẹ máy', reason: 'Sát đỉnh đầu', priority: 50 },
    },
    poseFeedback: {
      enabled: true,
      fallbackStatic: true,
      selectedPoseId: 'portrait_half_stand_45',
      renderTransform: { xNorm: 0.5, yNorm: 0.42, scale: 0.85, mirrorX: false },
      activeSegmentId: null,
      lockedSegmentIds: [],
      isPoseLocked: false,
    },
    config: {
      horizon: { fadeStartDeg: 14, hideDeg: 22 },
      modes: { portrait: { headroomTarget: 0.1, thirdTargets: [0.3333, 0.5, 0.6667] } },
    },
    options: { showGrid: false, guidanceHidden: false },
  });

  assert.equal(drawn.length, 0, 'Pose overlay must NOT render during ADJUST_FRAME');
  // Expect 2 strokes (Double-Stroke shadow + white) for the directional headroom chevron arrow
  assert.equal(ctx.calls.filter((c) => c.op === 'stroke').length, 2);
});

test('resolveGuidanceArrowDirection returns up/down/left/right strictly in ADJUST_FRAME', () => {
  const cfg = { modes: { portrait: { headroomTarget: 0.1, thirdTargets: [0.3333, 0.5, 0.6667] } } };

  assert.equal(
    resolveGuidanceArrowDirection(
      { mode: 'portrait', phase: 'ADJUST_FRAME', activeGuidance: { key: 'headroom' } },
      { subjects: { primaryBoxNorm: { x: 0.3, y: 0.03, w: 0.4, h: 0.7 } } },
      cfg
    ),
    'up'
  );
  assert.equal(
    resolveGuidanceArrowDirection(
      { mode: 'portrait', phase: 'ADJUST_FRAME', activeGuidance: { key: 'headroom' } },
      { subjects: { primaryBoxNorm: { x: 0.3, y: 0.25, w: 0.4, h: 0.6 } } },
      cfg
    ),
    'down'
  );
  assert.equal(
    resolveGuidanceArrowDirection(
      { mode: 'portrait', phase: 'ADJUST_FRAME', activeGuidance: { key: 'framing' } },
      { subjects: { primaryBoxNorm: { x: 0.05, y: 0.1, w: 0.3, h: 0.7 } } },
      cfg
    ),
    'right'
  );
  assert.equal(
    resolveGuidanceArrowDirection(
      { mode: 'portrait', phase: 'ADJUST_FRAME', activeGuidance: { key: 'framing' } },
      { subjects: { primaryBoxNorm: { x: 0.65, y: 0.1, w: 0.3, h: 0.7 } } },
      cfg
    ),
    'left'
  );
  assert.equal(
    resolveGuidanceArrowDirection(
      { mode: 'portrait', phase: 'POSE_GUIDANCE', activeGuidance: { key: 'headroom' } },
      { subjects: { primaryBoxNorm: { x: 0.3, y: 0.03, w: 0.4, h: 0.7 } } },
      cfg
    ),
    null
  );
});
