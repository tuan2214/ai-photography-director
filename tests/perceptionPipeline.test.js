import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PerceptionPipeline } from '../src/layer2/perceptionPipeline.js';
import { validatePerceptionData } from '../src/contracts/schemas.js';
import { createDirectorCore } from '../src/core/createDirectorCore.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

function makeHorizonImage(w, h, horizonYAtX, skyVal = 220, groundVal = 70) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const hy = horizonYAtX(x, w, h);
      const val = y < hy ? skyVal : groundVal;
      const idx = (y * w + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function makeSolidImage(w, h, luma) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    data[p] = luma;
    data[p + 1] = luma;
    data[p + 2] = luma;
    data[p + 3] = 255;
  }
  return { width: w, height: h, data };
}

test('PerceptionPipeline outputs valid Schema 14.3, smooths EMA, forwards faceBoxNorm & aspectPx, and resets on cameraResetSeq', () => {
  const fakeDetector = {
    detect(_source, _ts) {
      return {
        personCount: 1,
        primaryBoxNorm: { x: 0.3, y: 0.1, w: 0.4, h: 0.7 },
        frameScale: 'half_body',
        postureBase: 'standing',
        clippedJoints: [],
        faceIssues: [],
        avgVisibility: 0.9,
        landmarks2D: {
          nose: { x: 0.5, y: 0.2, v: 0.95 },
          left_eye: { x: 0.55, y: 0.18, v: 0.95 },
          right_eye: { x: 0.45, y: 0.18, v: 0.95 },
          left_ear: { x: 0.6, y: 0.2, v: 0.9 },
          right_ear: { x: 0.4, y: 0.2, v: 0.9 },
        },
      };
    },
  };

  const pipeline = new PerceptionPipeline({ config, subjectDetector: fakeDetector });
  const brightFaceFrame = makeSolidImage(160, 90, 250);
  const darkFrame = makeSolidImage(160, 90, 80);

  const p1 = pipeline.analyze({
    frameMeta: {
      timestampMs: 1000,
      cameraResetSeq: 0,
      analysisSize: { width: 720, height: 960 },
      imu: { rollDeg: 0, shakeScore: 0.05 },
    },
    imageData: brightFaceFrame,
    imageSource: {},
  });
  assert.equal(validatePerceptionData(p1).valid, true);
  assert.equal(p1.lighting.isFaceBlownOut, true);
  assert.ok(Number.isFinite(p1.lighting.faceMeanLuma) && p1.lighting.faceMeanLuma > 240);

  // EMA smoothing damps jump from 250 toward 80 on same resetSeq
  const p2 = pipeline.analyze({
    frameMeta: {
      timestampMs: 1200,
      cameraResetSeq: 0,
      analysisSize: { width: 720, height: 960 },
      imu: { rollDeg: 0, shakeScore: 0.05 },
    },
    imageData: darkFrame,
    imageSource: {},
  });
  assert.ok(p2.lighting.frameMeanLuma > 100 && p2.lighting.frameMeanLuma < 245);

  // Bumping cameraResetSeq clears EMA buffers so darkFrame reports exact ~80 immediately
  const p3 = pipeline.analyze({
    frameMeta: {
      timestampMs: 1400,
      cameraResetSeq: 1,
      analysisSize: { width: 540, height: 960 },
      imu: { rollDeg: 0, shakeScore: 0.05 },
    },
    imageData: darkFrame,
    imageSource: {},
  });
  assert.ok(Math.abs(p3.lighting.frameMeanLuma - 80) < 1);
  assert.equal(p3.geometry.steadyDurationMs, 0);

  // aspectPx propagation: stretched 160x90 image representing a 9:16 portrait crop tilted 10°
  const portraitAspectPx = 960 / 540;
  const slopeNorm = Math.tan((10 * Math.PI) / 180) / portraitAspectPx;
  const stretchedTilt = makeHorizonImage(
    160,
    90,
    (x, w, h) => h * 0.4 + ((x + 0.5) / w - 0.5) * slopeNorm * h
  );
  const p4 = pipeline.analyze({
    frameMeta: {
      timestampMs: 1600,
      cameraResetSeq: 2,
      analysisSize: { width: 540, height: 960 },
      imu: { rollDeg: 0, shakeScore: 0.05 },
    },
    imageData: stretchedTilt,
    imageSource: null,
  });
  assert.equal(p4.geometry.horizonSource, 'ai_segmentation');
  assert.ok(Math.abs(p4.geometry.horizonDeg - 10) < 1.5, `got ${p4.geometry.horizonDeg}`);
});

test('createDirectorCore clears stale snapshots on flipCamera, resets cameraPoseMode on facing change, and resubscribes onDevicesChange after stop/start', async () => {
  const origFetch = globalThis.fetch;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const deviceChangeHandlers = new Set();
  const rafQueue = [];

  const makeStream = (facingMode, deviceId, label) => {
    const track = {
      stopped: false,
      label,
      stop() {
        this.stopped = true;
      },
      getSettings: () => ({ facingMode, deviceId, width: 1920, height: 1080, frameRate: 30 }),
      getCapabilities: () => ({ width: { max: 1920 }, height: { max: 1080 } }),
    };
    return { getVideoTracks: () => [track], getTracks: () => [track] };
  };

  let nextFacing = 'environment';
  const mockNav = {
    mediaDevices: {
      enumerateDevices: async () => [
        { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
        { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
      ],
      getUserMedia: async ({ video }) => {
        const fm = video?.facingMode?.ideal || nextFacing;
        return makeStream(fm, fm === 'user' ? 'front-1' : 'rear-1', fm === 'user' ? 'Front Camera' : 'Back Camera');
      },
      addEventListener(type, fn) {
        if (type === 'devicechange') deviceChangeHandlers.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'devicechange') deviceChangeHandlers.delete(fn);
      },
    },
  };

  const mockVideo = {
    videoWidth: 1920,
    videoHeight: 1080,
    readyState: 4,
    srcObject: null,
    style: {},
    play: async () => {},
  };

  const mockDoc = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        setTransform() {},
        translate() {},
        scale() {},
        drawImage() {},
        getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      }),
    }),
  };

  globalThis.fetch = async (url) => {
    if (String(url).includes('config.json')) {
      return { ok: true, status: 200, json: async () => config };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: mockNav });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: mockDoc });

  try {
    let updates = 0;
    const core = createDirectorCore({
      videoEl: mockVideo,
      onUpdate: () => {
        updates += 1;
      },
    });
    await core.init();
    assert.equal(deviceChangeHandlers.size, 1);

    await core.start();
    // Run first frameLoop callback so lastFrameMeta/lastPerception/lastEvaluation/lastPoseFeedback populate
    rafQueue.shift()(0);
    const before = core.getSnapshot();
    assert.ok(before.frameMeta !== null);
    assert.ok(before.perception !== null);
    assert.ok(before.evaluation !== null);
    assert.ok(before.poseFeedback !== null);

    core.setCameraPoseMode('rear');
    assert.equal(core.getSnapshot().state.cameraPoseMode, 'rear');

    // Flip rear -> front: cached snapshots must be cleared immediately and cameraPoseMode reset to 'auto'
    nextFacing = 'user';
    await core.flipCamera();
    const afterFlip = core.getSnapshot();
    assert.equal(afterFlip.state.cameraState.cameraFacing, 'front');
    assert.equal(afterFlip.state.cameraState.cameraResetSeq, 1);
    assert.equal(afterFlip.state.cameraPoseMode, 'auto');
    assert.equal(afterFlip.frameMeta, null);
    assert.equal(afterFlip.perception, null);
    assert.equal(afterFlip.evaluation, null);
    assert.equal(afterFlip.poseFeedback, null);

    // stop() unsubscribes, restart start() must re-subscribe devicechange
    core.stop();
    assert.equal(deviceChangeHandlers.size, 0);
    await core.start();
    assert.equal(deviceChangeHandlers.size, 1);
    const updatesBefore = updates;
    for (const fn of deviceChangeHandlers) {
      await fn();
    }
    assert.ok(updates > updatesBefore);

    core.stop();
  } finally {
    globalThis.fetch = origFetch;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
    if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
    else delete globalThis.document;
  }
});

test('PerceptionPipeline stabilizes personCount (dropout grace + confirmation window), majority votes scale/posture, and applies 1-Euro smoothing', () => {
  let seqIdx = 0;
  const frames = [
    // Lock onto personCount = 1 immediately
    { count: 1, scale: 'full_body', posture: 'standing', noseX: 0.5, rawPose: 1, rawFace: 1 },
    // Single dropped frame (0) -> grace frame holds 1
    { count: 0, scale: null, posture: null, noseX: 0.5, rawPose: 0, rawFace: 0 },
    // Back to 1 with tiny jitter -> still 1, jitter smoothed
    { count: 1, scale: 'full_body', posture: 'standing', noseX: 0.506, rawPose: 1, rawFace: 1 },
    // Single stray spike to 2 -> NOT yet confirmed, holds 1
    { count: 2, scale: 'half_body', posture: 'standing', noseX: 0.498, rawPose: 1, rawFace: 2 },
    // Second frame confirming 2 -> transitions cleanly to 2; frameScale majority still full_body
    { count: 2, scale: 'full_body', posture: 'standing', noseX: 0.502, rawPose: 2, rawFace: 2 },
    // Sustained dropouts (3 consecutive zeros == dropoutGraceFrames) -> drops cleanly to 0
    { count: 0, scale: null, posture: null, noseX: 0.5, rawPose: 0, rawFace: 0 },
    { count: 0, scale: null, posture: null, noseX: 0.5, rawPose: 0, rawFace: 0 },
    { count: 0, scale: null, posture: null, noseX: 0.5, rawPose: 0, rawFace: 0 },
  ];

  const fakeDetector = {
    detectWithFaceBox() {
      const f = frames[Math.min(seqIdx, frames.length - 1)];
      seqIdx += 1;
      if (f.count === 0) {
        return {
          subjects: {
            personCount: 0,
            primaryBoxNorm: null,
            frameScale: null,
            postureBase: null,
            clippedJoints: [],
            faceIssues: [],
            avgVisibility: 0,
            landmarks2D: {},
          },
          faceBoxNorm: null,
          diagnostics: { rawPersonCount: 0, rawPoseCount: f.rawPose, rawFaceCount: f.rawFace, unmatchedFaceCount: 0 },
        };
      }
      return {
        subjects: {
          personCount: f.count,
          primaryBoxNorm: { x: 0.3, y: 0.15, w: 0.4, h: 0.6 },
          frameScale: f.scale,
          postureBase: f.posture,
          clippedJoints: [],
          faceIssues: [],
          avgVisibility: 0.9,
          landmarks2D: { nose: { x: f.noseX, y: 0.25, v: 0.95 } },
        },
        faceBoxNorm: { x: 0.45, y: 0.18, w: 0.1, h: 0.12 },
        diagnostics: { rawPersonCount: f.count, rawPoseCount: f.rawPose, rawFaceCount: f.rawFace, unmatchedFaceCount: Math.max(0, f.count - f.rawPose) },
      };
    },
  };

  const pipeline = new PerceptionPipeline({ config, subjectDetector: fakeDetector });
  const run = (ts) =>
    pipeline.analyze({
      frameMeta: { timestampMs: ts, cameraResetSeq: 0, analysisSize: { width: 384, height: 512 }, imu: { rollDeg: 0, shakeScore: 0 } },
      imageData: makeSolidImage(160, 90, 128),
      imageSource: {},
    });

  const p0 = run(1000);
  assert.equal(p0.subjects.personCount, 1);

  const p1 = run(1200); // dropped frame held
  assert.equal(p1.subjects.personCount, 1);
  assert.equal(pipeline.getLastDiagnostics().dropoutMisses, 1);

  const p2 = run(1400); // tiny jitter damped by 1-Euro filter
  assert.equal(p2.subjects.personCount, 1);
  assert.ok(p2.subjects.landmarks2D.nose.x > 0.5 && p2.subjects.landmarks2D.nose.x < 0.506);

  const p3 = run(1600); // single frame spike to 2 ignored
  assert.equal(p3.subjects.personCount, 1);

  const p4 = run(1800); // second frame confirms 2; majority scale stays full_body
  assert.equal(p4.subjects.personCount, 2);
  assert.equal(p4.subjects.frameScale, 'full_body');
  assert.equal(validatePerceptionData(p4).valid, true);

  assert.equal(run(2000).subjects.personCount, 2); // miss 1 held
  assert.equal(run(2200).subjects.personCount, 2); // miss 2 held
  const p7 = run(2400); // miss 3 == dropoutGraceFrames -> clears to 0
  assert.equal(p7.subjects.personCount, 0);
});

test('PerceptionPipeline gates crowd count updates on fresh scan ticks and requires crowdConfirmScans', () => {
  let idx = 0;
  const seq = [
    { count: 3, stage: 'scan' },   // lock onto 3 immediately, isCrowd = true
    { count: 4, stage: 'cached' }, // cached tick must NOT push into countWindow
    { count: 4, stage: 'cached' }, // cached tick must NOT confirm 4
    { count: 4, stage: 'scan' },   // 1st fresh scan seeing 4 -> still holds 3
    { count: 3, stage: 'scan' },   // returns to 3 -> holds 3
    { count: 5, stage: 'scan' },   // 1st fresh scan seeing 5 -> holds 3
    { count: 5, stage: 'scan' },   // 2nd fresh scan confirming 5 -> transitions to 5
  ];

  const fakeDetector = {
    detectWithFaceBox() {
      const item = seq[Math.min(idx, seq.length - 1)];
      idx += 1;
      return {
        subjects: {
          personCount: item.count,
          primaryBoxNorm: { x: 0.2, y: 0.1, w: 0.4, h: 0.7 },
          frameScale: 'full_body',
          postureBase: 'standing',
          clippedJoints: [],
          faceIssues: [],
          avgVisibility: 0.85,
          landmarks2D: { nose: { x: 0.4, y: 0.2, v: 0.9 } },
        },
        faceBoxNorm: null,
        diagnostics: {
          rawPersonCount: item.count,
          rawDetCount: item.count,
          rawPoseCount: 1,
          rawFaceCount: item.count,
          backgroundCount: 1,
          unmatchedFaceCount: 0,
          lastStage: item.stage,
        },
      };
    },
  };

  const pipeline = new PerceptionPipeline({ config, subjectDetector: fakeDetector });
  const run = (ts) =>
    pipeline.analyze({
      frameMeta: { timestampMs: ts, cameraResetSeq: 0, analysisSize: { width: 240, height: 320 }, imu: { rollDeg: 0, shakeScore: 0 } },
      imageData: makeSolidImage(160, 90, 128),
      imageSource: {},
      mode: 'general',
    });

  assert.equal(run(1000).subjects.personCount, 3);
  assert.equal(pipeline.getLastDiagnostics().isCrowd, true);
  assert.equal(pipeline.getLastDiagnostics().backgroundCount, 1);

  assert.equal(run(1200).subjects.personCount, 3); // cached ignored
  assert.equal(run(1400).subjects.personCount, 3); // cached ignored
  assert.equal(run(1600).subjects.personCount, 3); // 1st fresh scan seeing 4 held
  assert.equal(run(2200).subjects.personCount, 3); // back to 3
  assert.equal(run(2800).subjects.personCount, 3); // 1st fresh scan seeing 5 held
  assert.equal(run(3400).subjects.personCount, 5); // 2nd fresh scan confirms 5
});

test('PerceptionPipeline preserves food primaryBoxNorm with 0 people, overrides dish lighting, merges scene bands, and resets cleanly', () => {
  const dishBox = { x: 0.0, y: 0.0, w: 0.25, h: 0.25 };
  const foodDetector = {
    detectWithFaceBox(_source, _ts, opts) {
      assert.equal(opts.mode, 'food');
      return {
        subjects: {
          personCount: 0,
          primaryBoxNorm: dishBox,
          frameScale: null,
          postureBase: null,
          clippedJoints: [],
          faceIssues: [],
          avgVisibility: 0,
          landmarks2D: {},
        },
        faceBoxNorm: null,
        diagnostics: {
          rawPersonCount: 0,
          rawDetCount: 0,
          rawPoseCount: 0,
          rawFaceCount: 0,
          backgroundCount: 0,
          unmatchedFaceCount: 0,
          foodCount: 1,
          foodBoxNorm: dishBox,
          groupEdgeClipped: false,
          primaryPersonBoxNorm: null,
          lastStage: 'food_scan',
        },
      };
    },
  };

  // Frame is bright (210) everywhere except dark dishBox (25) at top-left
  const w = 160;
  const h = 90;
  const foodData = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const inDish = x < Math.ceil(w * 0.25) && y < Math.ceil(h * 0.25);
      const val = inDish ? 25 : 210;
      const idx = (y * w + x) * 4;
      foodData[idx] = val;
      foodData[idx + 1] = val;
      foodData[idx + 2] = val;
      foodData[idx + 3] = 255;
    }
  }

  const pipeline = new PerceptionPipeline({ config, subjectDetector: foodDetector });
  const pf = pipeline.analyze({
    frameMeta: {
      timestampMs: 1000,
      cameraResetSeq: 0,
      analysisSize: { width: 320, height: 180 },
      imu: { rollDeg: 0, shakeScore: 0 },
    },
    imageData: { width: w, height: h, data: foodData },
    imageSource: {},
    mode: 'food',
  });
  assert.equal(validatePerceptionData(pf).valid, true);
  assert.equal(pf.subjects.personCount, 0);
  assert.deepEqual(pf.subjects.primaryBoxNorm, dishBox);
  assert.ok(pf.lighting.bands.centerMeanLuma < 40, `expected dark dish luma, got ${pf.lighting.bands.centerMeanLuma}`);
  assert.equal(pf.lighting.bands.centerShadowPct, 100);
  assert.equal(pipeline.getLastDiagnostics().foodCount, 1);
  assert.deepEqual(pipeline.getLastDiagnostics().foodBoxNorm, dishBox);

  // Landscape scene ratios merged and EMA-smoothed into lighting.bands
  const sceneData = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      if (y < 30) {
        sceneData[idx] = 140; sceneData[idx + 1] = 195; sceneData[idx + 2] = 250; // sky
      } else if (y < 60) {
        sceneData[idx] = 65; sceneData[idx + 1] = 125; sceneData[idx + 2] = 175; // water
      } else {
        const g = (x + y) % 2 === 0 ? 40 : 120;
        sceneData[idx] = g; sceneData[idx + 1] = g + 20; sceneData[idx + 2] = 35; // textured fg
      }
      sceneData[idx + 3] = 255;
    }
  }
  const pl1 = pipeline.analyze({
    frameMeta: {
      timestampMs: 1200,
      cameraResetSeq: 1,
      analysisSize: { width: 320, height: 180 },
      imu: { rollDeg: 0, shakeScore: 0 },
    },
    imageData: { width: w, height: h, data: sceneData },
    imageSource: null,
    mode: 'landscape',
  });
  assert.equal(validatePerceptionData(pl1).valid, true);
  const sceneDiag = pipeline.getLastSceneDiagnostics();
  assert.ok(sceneDiag !== null);
  assert.equal(sceneDiag.visualMethod, 'semantic_sky');
  assert.ok(pl1.lighting.bands.skyRatio > 0.25 && pl1.lighting.bands.skyRatio < 0.45);
  assert.ok(pl1.lighting.bands.waterRatio > 0.25 && pl1.lighting.bands.waterRatio < 0.45);
  assert.ok(pl1.lighting.bands.bottomDetailRatio > 0.5);

  // Second landscape frame with flat gray resets ratios via EMA (damped, not instant jump)
  const pl2 = pipeline.analyze({
    frameMeta: {
      timestampMs: 1400,
      cameraResetSeq: 1,
      analysisSize: { width: 320, height: 180 },
      imu: { rollDeg: 0, shakeScore: 0 },
    },
    imageData: makeSolidImage(w, h, 80),
    imageSource: null,
    mode: 'landscape',
  });
  assert.equal(validatePerceptionData(pl2).valid, true);
  assert.ok(pl2.lighting.bands.skyRatio > 0.1 && pl2.lighting.bands.skyRatio < pl1.lighting.bands.skyRatio);
  assert.ok(pl2.lighting.bands.bottomDetailRatio > 0.2 && pl2.lighting.bands.bottomDetailRatio < pl1.lighting.bands.bottomDetailRatio);

  // cameraResetSeq change clears scene diagnostics & smooth buffers cleanly
  pipeline.analyze({
    frameMeta: {
      timestampMs: 1600,
      cameraResetSeq: 2,
      analysisSize: { width: 320, height: 180 },
      imu: { rollDeg: 0, shakeScore: 0 },
    },
    imageData: null,
    imageSource: null,
    mode: 'landscape',
  });
  assert.equal(pipeline.getLastSceneDiagnostics(), null);
  assert.equal(pipeline.getLastDiagnostics().foodCount, 0);
});

test('createDirectorCore.setMode resets perceptionPipeline diagnostics and anti-flicker buffers', async () => {
  const origFetch = globalThis.fetch;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const rafQueue = [];
  const makeStream = () => {
    const track = {
      stopped: false,
      label: 'Back Camera',
      stop() { this.stopped = true; },
      getSettings: () => ({ facingMode: 'environment', deviceId: 'rear-1', width: 1920, height: 1080, frameRate: 30 }),
      getCapabilities: () => ({ width: { max: 1920 }, height: { max: 1080 } }),
    };
    return { getVideoTracks: () => [track], getTracks: () => [track] };
  };

  globalThis.fetch = async (url) => {
    if (String(url).includes('config.json')) {
      return { ok: true, status: 200, json: async () => config };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' }],
        getUserMedia: async () => makeStream(),
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          setTransform() {},
          translate() {},
          scale() {},
          drawImage() {},
          getImageData: (_x, _y, w, h) => {
            const data = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y += 1) {
              for (let x = 0; x < w; x += 1) {
                const idx = (y * w + x) * 4;
                if (y < Math.floor(h / 3)) {
                  data[idx] = 140; data[idx + 1] = 195; data[idx + 2] = 250;
                } else {
                  data[idx] = 60; data[idx + 1] = 90; data[idx + 2] = 40;
                }
                data[idx + 3] = 255;
              }
            }
            return { width: w, height: h, data };
          },
        }),
      }),
    },
  });

  try {
    const core = createDirectorCore({
      videoEl: { videoWidth: 1920, videoHeight: 1080, readyState: 4, srcObject: null, style: {}, play: async () => {} },
    });
    await core.init();
    await core.start();
    core.setMode('landscape');
    rafQueue.shift()(0);

    const beforeSwitch = core.getSnapshot();
    assert.ok(beforeSwitch.state.sceneDiagnostics !== null);
    assert.equal(beforeSwitch.state.sceneDiagnostics.visualMethod, 'semantic_sky');
    assert.ok(beforeSwitch.state.sceneDiagnostics.skyRatio > 0.25);

    core.setMode('food');
    const afterSwitch = core.getSnapshot();
    assert.equal(afterSwitch.state.mode, 'food');
    assert.equal(afterSwitch.state.sceneDiagnostics, null);
    assert.equal(afterSwitch.state.subjectDiagnostics.foodCount, 0);
    assert.equal(afterSwitch.state.subjectDiagnostics.stablePersonCount, 0);

    core.stop();
  } finally {
    globalThis.fetch = origFetch;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
    if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
    else delete globalThis.document;
  }
});

test('PerceptionPipeline runs food salience fallback, focuses dish on food_with_diner_bg, and forwards hasImu', () => {
  // 1. Food salience fallback when detector finds 0 food on a contrasting plate over neutral table
  const w = 120;
  const h = 90;
  const plateData = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - 60;
      const dy = y - 48;
      const isDish = dx * dx + dy * dy < 22 * 22;
      const p = (y * w + x) * 4;
      plateData[p] = isDish ? 220 : 60;
      plateData[p + 1] = isDish ? 80 : 65;
      plateData[p + 2] = isDish ? 50 : 70;
      plateData[p + 3] = 255;
    }
  }
  const emptyDetector = {
    detectWithFaceBox: () => ({
      subjects: {
        personCount: 0,
        primaryBoxNorm: null,
        frameScale: null,
        postureBase: null,
        clippedJoints: [],
        faceIssues: [],
        avgVisibility: 0,
        landmarks2D: {},
      },
      faceBoxNorm: null,
      diagnostics: { rawPersonCount: 0, foodCount: 0, foodBoxNorm: null, foodBoxes: [], foodSource: 'none', lastStage: 'food_scan' },
    }),
  };
  const salPipe = new PerceptionPipeline({ config, subjectDetector: emptyDetector });
  const salOut = salPipe.analyze({
    frameMeta: { timestampMs: 1000, cameraResetSeq: 0, analysisSize: { width: 320, height: 240 }, imu: { rollDeg: 0, pitchDeg: 50, shakeScore: 0 } },
    imageData: { width: w, height: h, data: plateData },
    imageSource: {},
    mode: 'food',
    hasImu: true,
  });
  const salDiag = salPipe.getLastDiagnostics();
  assert.equal(salDiag.foodCount, 1);
  assert.equal(salDiag.foodSource, 'salience');
  assert.equal(salDiag.sceneContext, 'food_only');
  assert.ok(salOut.subjects.primaryBoxNorm !== null);

  // 2. General mode: food_with_diner_bg focuses primaryBoxNorm on dish and clears clippedJoints
  const foodBox = { x: 0.1, y: 0.42, w: 0.65, h: 0.48 };
  const mixedDetector = {
    detectWithFaceBox: () => ({
      subjects: {
        personCount: 1,
        primaryBoxNorm: { x: 0.25, y: 0.0, w: 0.4, h: 0.3 },
        frameScale: 'half_body',
        postureBase: 'sitting',
        clippedJoints: ['left_wrist'],
        faceIssues: [],
        avgVisibility: 0.5,
        landmarks2D: {},
      },
      faceBoxNorm: null,
      diagnostics: {
        rawPersonCount: 1,
        primaryPersonBoxNorm: { x: 0.25, y: 0.0, w: 0.4, h: 0.3 },
        foodCount: 2,
        foodBoxNorm: foodBox,
        foodBoxes: [foodBox],
        foodSource: 'detector',
        lastStage: 'scan',
      },
    }),
  };
  const mixedPipe = new PerceptionPipeline({ config, subjectDetector: mixedDetector });
  const mixedOut = mixedPipe.analyze({
    frameMeta: { timestampMs: 1000, cameraResetSeq: 0, analysisSize: { width: 320, height: 240 }, imu: { rollDeg: 0, pitchDeg: 35, shakeScore: 0 } },
    imageData: makeSolidImage(160, 90, 120),
    imageSource: {},
    mode: 'general',
    hasImu: true,
  });
  assert.equal(mixedPipe.getLastDiagnostics().sceneContext, 'food_with_diner_bg');
  assert.deepEqual(mixedOut.subjects.primaryBoxNorm, foodBox);
  assert.deepEqual(mixedOut.subjects.clippedJoints, []);

  // 3. hasImu forwarding triggers IMU-roll guard when visual horizon disagrees with real IMU roll
  const tiltedSky = makeHorizonImage(160, 90, (x) => 30 + (x - 80) * Math.tan((9 * Math.PI) / 180), 220, 70);
  const imuPipe = new PerceptionPipeline({ config });
  const imuOut = imuPipe.analyze({
    frameMeta: { timestampMs: 1000, cameraResetSeq: 0, analysisSize: { width: 160, height: 90 }, imu: { rollDeg: 0, pitchDeg: 0, shakeScore: 0 } },
    imageData: tiltedSky,
    mode: 'landscape',
    hasImu: true,
  });
  assert.equal(imuOut.geometry.horizonDeg, 0);
  assert.equal(imuPipe.getLastSceneDiagnostics().visualMethod, 'imu_roll_semantic_y');
});

