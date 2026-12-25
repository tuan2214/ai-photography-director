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
