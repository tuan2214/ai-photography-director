import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CameraController,
  computeAspectSampleSize,
  computeCroppedSourceRect,
  inferCameraFacingFromLabel,
} from '../src/layer1/camera.js';
import {
  computeOrientation,
  mapOrientationToRollPitch,
  classifyCameraAngleGroup,
  computeShakeScore,
  ImuTracker,
} from '../src/layer1/imu.js';
import { FrameLoop } from '../src/layer1/frameLoop.js';
import { buildCameraFrameMeta } from '../src/layer1/buildFrameMeta.js';
import { validateCameraFrameMeta } from '../src/contracts/schemas.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));

test('computeCroppedSourceRect reproduces object-fit cover and centered CSS zoom', () => {
  // Wide 16:9 video cropped to 3:4 portrait (targetAspectRatio = 0.75)
  const cover = computeCroppedSourceRect({
    videoWidth: 1920,
    videoHeight: 1080,
    targetAspectRatio: 0.75,
    cssZoomFactor: 1,
  });
  assert.equal(cover.sh, 1080);
  assert.equal(cover.sw, 810);
  assert.equal(cover.sx, 555);
  assert.equal(cover.sy, 0);

  // Applying 2x CSS zoom halves cropped width & height while staying centered
  const zoomed = computeCroppedSourceRect({
    videoWidth: 1920,
    videoHeight: 1080,
    targetAspectRatio: 0.75,
    cssZoomFactor: 2,
  });
  assert.equal(zoomed.sw, 405);
  assert.equal(zoomed.sh, 540);
  assert.equal(zoomed.sx, (1920 - 405) / 2);
  assert.equal(zoomed.sy, (1080 - 540) / 2);

  // Invalid dimensions safely return zeros
  assert.deepEqual(
    computeCroppedSourceRect({ videoWidth: 0, videoHeight: 1080, targetAspectRatio: 0.75 }),
    { sx: 0, sy: 0, sw: 0, sh: 0 }
  );
});

test('inferCameraFacingFromLabel classifies USB-C action cams as rear and selfie cams as front', () => {
  assert.equal(inferCameraFacingFromLabel('DJI Osmo Action 4'), 'rear');
  assert.equal(inferCameraFacingFromLabel('USB Video Capture Card'), 'rear');
  assert.equal(inferCameraFacingFromLabel('Front Camera'), 'front');
  assert.equal(inferCameraFacingFromLabel('FaceTime HD Camera'), 'front');
  assert.equal(inferCameraFacingFromLabel('Unknown Device', 'rear'), 'rear');
});

test('computeOrientation and mapOrientationToRollPitch follow pitchDeg sign convention across orientations', () => {
  assert.equal(computeOrientation(0), 'portrait');
  assert.equal(computeOrientation(180), 'portrait');
  assert.equal(computeOrientation(90), 'landscape');
  assert.equal(computeOrientation(-90), 'landscape');
  assert.equal(computeOrientation(270), 'landscape');

  // Portrait upright (valid W3C vectors): eye-level roll (beta=89, gamma=90 -> +1°), 45° food, flat-lay, low-angle
  const eyeRoll1 = mapOrientationToRollPitch({ beta: 89, gamma: 90 }, 'portrait', 0);
  assert.ok(Math.abs(eyeRoll1.rollDeg - 1) < 1e-6);
  assert.ok(Math.abs(eyeRoll1.pitchDeg - 0) < 1e-6);

  const eyeRollNeg4 = mapOrientationToRollPitch({ beta: 86, gamma: -90 }, 'portrait', 0);
  assert.ok(Math.abs(eyeRollNeg4.rollDeg - -4) < 1e-6);
  assert.ok(Math.abs(eyeRollNeg4.pitchDeg - 0) < 1e-6);

  const food45 = mapOrientationToRollPitch({ beta: 45, gamma: 0 }, 'portrait', 0);
  assert.ok(Math.abs(food45.rollDeg) < 1e-6);
  assert.ok(Math.abs(food45.pitchDeg - 45) < 1e-6);
  assert.deepEqual(mapOrientationToRollPitch({ beta: 0, gamma: 0 }, 'portrait', 0), {
    rollDeg: 0,
    pitchDeg: 90,
  });
  const lowAngle = mapOrientationToRollPitch({ beta: 115, gamma: 0 }, 'portrait', 0);
  assert.ok(Math.abs(lowAngle.rollDeg) < 1e-6);
  assert.ok(Math.abs(lowAngle.pitchDeg - -25) < 1e-6);

  // Landscape left (angle 90): eye-level beta=0, gamma=-90 -> roll=0, pitch=0
  const landLeft = mapOrientationToRollPitch({ beta: 0, gamma: -90 }, 'landscape', 90);
  assert.ok(Math.abs(landLeft.rollDeg) < 1e-6);
  assert.ok(Math.abs(landLeft.pitchDeg) < 1e-6);
  // Landscape right (angle -90): eye-level beta=0, gamma=90 -> roll=0, pitch=0
  const landRight = mapOrientationToRollPitch({ beta: 0, gamma: 90 }, 'landscape', -90);
  assert.ok(Math.abs(landRight.rollDeg) < 1e-6);
  assert.ok(Math.abs(landRight.pitchDeg) < 1e-6);
});

test('mapOrientationToRollPitch matches exact W3C 3D gravity projection across 60 poses', () => {
  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function poseToW3c(screenAngle, pitchDeg, cwRollDeg) {
    const p = pitchDeg * deg2rad;
    const r = cwRollDeg * deg2rad;
    const srx = -Math.sin(r) * Math.cos(p);
    const sry = Math.cos(r) * Math.cos(p);
    const uz = Math.sin(p);
    let ux = srx;
    let uy = sry;
    if (screenAngle === 90) {
      ux = sry;
      uy = -srx;
    } else if (screenAngle === -90) {
      ux = -sry;
      uy = srx;
    } else if (screenAngle === 180) {
      ux = -srx;
      uy = -sry;
    }
    const asinUy = Math.asin(clamp(uy, -1, 1));
    const betaRad = uz >= 0 ? asinUy : uy >= 0 ? Math.PI - asinUy : -Math.PI - asinUy;
    const gammaRad = uz >= 0 ? Math.atan2(-ux, uz) : Math.atan2(ux, -uz);
    return { beta: betaRad * rad2deg, gamma: gammaRad * rad2deg };
  }

  let checked = 0;
  for (const angle of [0, 180, 90, -90]) {
    const orient = angle === 90 || angle === -90 ? 'landscape' : 'portrait';
    for (const pitch of [-30, 0, 25, 45, 85]) {
      for (const cwRoll of [-15, 0, 15]) {
        const event = poseToW3c(angle, pitch, cwRoll);
        const out = mapOrientationToRollPitch(event, orient, angle);
        assert.ok(
          Math.abs(out.pitchDeg - pitch) < 0.1,
          `angle=${angle} pitch=${pitch} roll=${cwRoll}: got pitch=${out.pitchDeg}`
        );
        assert.ok(
          Math.abs(out.rollDeg - cwRoll) < 0.1,
          `angle=${angle} pitch=${pitch} roll=${cwRoll}: got roll=${out.rollDeg}`
        );
        checked += 1;
      }
    }
  }
  assert.equal(checked, 60);
});

test('computeAspectSampleSize preserves crop aspect ratio near sampleWidth * sampleHeight', () => {
  assert.deepEqual(computeAspectSampleSize(160, 90, { width: 1280, height: 720 }), {
    width: 160,
    height: 90,
  });
  assert.deepEqual(computeAspectSampleSize(160, 90, { width: 960, height: 720 }), {
    width: 139,
    height: 104,
  });
  assert.deepEqual(computeAspectSampleSize(160, 90, { width: 720, height: 720 }), {
    width: 120,
    height: 120,
  });
  assert.deepEqual(computeAspectSampleSize(160, 90, { width: 720, height: 960 }), {
    width: 104,
    height: 138,
  });
  assert.deepEqual(computeAspectSampleSize(160, 90, { width: 540, height: 960 }), {
    width: 90,
    height: 160,
  });
});

test('CameraController preserves active stream and state on flipCamera/selectDevice failure and falls back on unplugged device', async () => {
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const tracks = [];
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
    tracks.push(track);
    return { getVideoTracks: () => [track], getTracks: () => [track] };
  };

  let failNext = null;
  let requestedCount = 0;
  const mockNav = {
    mediaDevices: {
      enumerateDevices: async () => [
        { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
        { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
        { kind: 'videoinput', deviceId: 'usb-1', label: 'DJI Osmo Action 4' },
      ],
      getUserMedia: async ({ video }) => {
        requestedCount += 1;
        if (failNext) {
          const err = failNext;
          failNext = null;
          throw err;
        }
        if (video?.deviceId?.exact === 'usb-1') {
          return makeStream('environment', 'usb-1', 'DJI Osmo Action 4');
        }
        const fm = video?.facingMode?.ideal || 'environment';
        return makeStream(fm, fm === 'user' ? 'front-1' : 'rear-1', fm === 'user' ? 'Front Camera' : 'Back Camera');
      },
      addEventListener() {},
      removeEventListener() {},
    },
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: mockNav });

  try {
    const videoEl = { videoWidth: 1920, videoHeight: 1080, style: {}, srcObject: null, play: async () => {} };
    const cam = new CameraController({ videoEl, config });
    await cam.start();
    await cam.cycleZoom();
    const initial = cam.getState();
    assert.equal(initial.cameraFacing, 'rear');
    assert.equal(initial.isMirrored, false);
    assert.equal(initial.cameraResetSeq, 0);
    assert.equal(initial.zoomFactor, 2);
    assert.equal(tracks[0].stopped, false);

    // Failed flipCamera() must leave old stream alive and state unchanged
    const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    failNext = denied;
    await assert.rejects(() => cam.flipCamera(), { name: 'NotAllowedError' });
    const afterFail = cam.getState();
    assert.equal(afterFail.cameraFacing, 'rear');
    assert.equal(afterFail.isMirrored, false);
    assert.equal(afterFail.cameraResetSeq, 0);
    assert.equal(afterFail.zoomFactor, 2);
    assert.equal(tracks[0].stopped, false);

    // Failed selectDevice() must also preserve active stream and state
    failNext = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    await assert.rejects(() => cam.selectDevice('usb-1'), { name: 'NotAllowedError' });
    assert.equal(cam.getState().deviceId, 'rear-1');
    assert.equal(cam.getState().cameraResetSeq, 0);
    assert.equal(tracks[0].stopped, false);

    // Successful flipCamera() bumps seq exactly once, resets zoom, and stops previous track
    const flipped = await cam.flipCamera();
    assert.equal(flipped.cameraFacing, 'front');
    assert.equal(flipped.isMirrored, true);
    assert.equal(flipped.cameraResetSeq, 1);
    assert.equal(flipped.zoomFactor, 1);
    assert.equal(tracks[0].stopped, true);
    assert.equal(tracks[1].stopped, false);

    // Unplugged USB-C device (NotFoundError) gracefully falls back to default rear camera
    const beforeCalls = requestedCount;
    failNext = Object.assign(new Error('Device missing'), { name: 'NotFoundError' });
    const recovered = await cam.selectDevice('usb-missing');
    assert.equal(requestedCount, beforeCalls + 2);
    assert.equal(recovered.cameraFacing, 'rear');
    assert.equal(recovered.cameraResetSeq, 2);
    assert.equal(tracks[1].stopped, true);

    cam.stop();
  } finally {
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
  }
});

function createCameraTestEnv({ devices, getUserMediaImpl, trackStopEmitsEnded = false }) {
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const tracks = [];
  const makeStream = (facingMode, deviceId, label) => {
    const listeners = new Map();
    const track = {
      stopped: false,
      stopCount: 0,
      label,
      deviceId,
      facingMode,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      async emitEnded(targetOverride) {
        const set = listeners.get('ended');
        if (!set) return;
        const event = { type: 'ended', target: targetOverride === undefined ? track : targetOverride };
        for (const fn of Array.from(set)) {
          await fn(event);
        }
      },
      getEndedListenerCount() {
        return listeners.get('ended')?.size || 0;
      },
      stop() {
        this.stopped = true;
        this.stopCount += 1;
        if (trackStopEmitsEnded) {
          const set = listeners.get('ended');
          if (set) {
            for (const fn of Array.from(set)) {
              fn({ type: 'ended', target: track });
            }
          }
        }
      },
      getSettings: () => (
        deviceId === undefined
          ? { facingMode, width: 1920, height: 1080, frameRate: 30 }
          : { facingMode, deviceId, width: 1920, height: 1080, frameRate: 30 }
      ),
      getCapabilities: () => ({ width: { max: 1920 }, height: { max: 1080 } }),
    };
    tracks.push(track);
    return { getVideoTracks: () => [track], getTracks: () => [track] };
  };

  const mockNav = {
    mediaDevices: {
      enumerateDevices: async () => devices,
      getUserMedia: (constraints) => getUserMediaImpl(constraints, makeStream),
      addEventListener() {},
      removeEventListener() {},
    },
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: mockNav });

  const restore = () => {
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
  };
  return { tracks, restore };
}

test('CameraController retries single-ISP NotReadableError and AbortError after stopping previous track without double-stop or firing onTrackEnded', async () => {
  const events = [];
  let failOnceError = null;
  let requestedCalls = 0;

  const env = createCameraTestEnv({
    trackStopEmitsEnded: true,
    devices: [
      { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
      { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
    ],
    getUserMediaImpl: async ({ video }, makeStream) => {
      requestedCalls += 1;
      const fm = video?.facingMode?.ideal || 'environment';
      if (failOnceError) {
        const err = failOnceError;
        failOnceError = null;
        events.push(`gum:${fm}:fail:${err.name}`);
        throw err;
      }
      events.push(`gum:${fm}:ok`);
      const stream = makeStream(fm, fm === 'user' ? 'front-1' : 'rear-1', fm === 'user' ? 'Front Camera' : 'Back Camera');
      const track = stream.getVideoTracks()[0];
      const origStop = track.stop.bind(track);
      track.stop = () => {
        events.push(`stop:${track.deviceId}`);
        origStop();
      };
      return stream;
    },
  });

  try {
    const testConfig = {
      ...config,
      camera: { ...config.camera, singleIspRetryDelayMs: 15 },
    };
    const videoEl = { videoWidth: 1920, videoHeight: 1080, style: {}, srcObject: null, play: async () => {} };
    const cam = new CameraController({ videoEl, config: testConfig });
    const endedEvents = [];
    cam.onTrackEnded((ev) => endedEvents.push(ev));

    await cam.start();
    assert.equal(cam.getState().cameraResetSeq, 0);
    assert.equal(env.tracks[0].getEndedListenerCount(), 1);

    // Flip rear -> front hits NotReadableError first, stops rear-1, waits retry delay, retries and succeeds
    failOnceError = Object.assign(new Error('Device busy'), { name: 'NotReadableError' });
    const startMs = Date.now();
    const flipped = await cam.flipCamera();
    const elapsedMs = Date.now() - startMs;

    assert.deepEqual(events.slice(1), ['gum:user:fail:NotReadableError', 'stop:rear-1', 'gum:user:ok']);
    assert.ok(elapsedMs >= 10, `expected single-ISP delay wait, got ${elapsedMs}ms`);
    assert.equal(env.tracks[0].stopCount, 1);
    assert.equal(env.tracks[1].stopped, false);
    assert.equal(flipped.cameraFacing, 'front');
    assert.equal(flipped.isMirrored, true);
    assert.equal(flipped.cameraResetSeq, 1);
    assert.equal(flipped.zoomFactor, 1);
    assert.equal(endedEvents.length, 0);

    // AbortError path with singleIspRetryDelayMs === 0 skips delay and behaves identically
    cam._config = { ...config, camera: { ...config.camera, singleIspRetryDelayMs: 0 } };
    failOnceError = Object.assign(new Error('Starting videoinput failed'), { name: 'AbortError' });
    const callsBeforeAbort = requestedCalls;
    const flippedBack = await cam.flipCamera();

    assert.equal(requestedCalls, callsBeforeAbort + 2);
    assert.equal(env.tracks[1].stopCount, 1);
    assert.equal(env.tracks[2].stopped, false);
    assert.equal(flippedBack.cameraFacing, 'rear');
    assert.equal(flippedBack.cameraResetSeq, 2);
    assert.equal(endedEvents.length, 0);

    cam.stop();
    assert.equal(env.tracks[2].stopCount, 1);
    assert.equal(endedEvents.length, 0);
  } finally {
    env.restore();
  }
});

test('CameraController rolls back previous stream on single-ISP retry failure and rethrows original error', async () => {
  const queue = [];
  const requestedConstraints = [];

  const env = createCameraTestEnv({
    trackStopEmitsEnded: true,
    devices: [
      { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
      { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
      { kind: 'videoinput', deviceId: 'usb-1', label: 'DJI Osmo Action 4' },
    ],
    getUserMediaImpl: async ({ video }, makeStream) => {
      requestedConstraints.push(video);
      if (queue.length > 0) {
        const next = queue.shift();
        if (next instanceof Error) throw next;
        return next(makeStream);
      }
      if (video?.deviceId?.exact === 'usb-1') {
        return makeStream('environment', 'usb-1', 'DJI Osmo Action 4');
      }
      const fm = video?.facingMode?.ideal || 'environment';
      return makeStream(fm, fm === 'user' ? 'front-1' : 'rear-1', fm === 'user' ? 'Front Camera' : 'Back Camera');
    },
  });

  try {
    const testConfig = {
      ...config,
      camera: { ...config.camera, singleIspRetryDelayMs: 0 },
    };
    const videoEl = { videoWidth: 1920, videoHeight: 1080, style: {}, srcObject: null, play: async () => {} };
    const cam = new CameraController({ videoEl, config: testConfig });
    const endedEvents = [];
    cam.onTrackEnded((ev) => endedEvents.push(ev));

    // Initial start with no prevStream does NOT retry NotReadableError
    const initialErr = Object.assign(new Error('Hardware busy'), { name: 'NotReadableError' });
    queue.push(initialErr);
    const caughtInitial = await cam.start().then(() => null, (e) => e);
    assert.equal(caughtInitial, initialErr);
    assert.equal(requestedConstraints.length, 1);

    // Start built-in rear camera and zoom to 2x
    await cam.start();
    await cam.cycleZoom();
    assert.equal(cam.getState().zoomFactor, 2);
    assert.equal(cam.getState().cameraResetSeq, 0);

    // Case A: built-in rear -> flipCamera fails (NotReadableError) + retry fails (different error) -> rolls back rear
    const originalRearErr = Object.assign(new Error('ISP locked'), { name: 'NotReadableError' });
    const differentRetryErr = Object.assign(new Error('Still blocked'), { name: 'NotAllowedError' });
    queue.push(originalRearErr, differentRetryErr);
    const caughtRear = await cam.flipCamera().then(() => null, (e) => e);

    assert.equal(caughtRear, originalRearErr);
    assert.equal(env.tracks[0].stopCount, 1);
    const restoredRearTrack = env.tracks[1];
    assert.equal(restoredRearTrack.stopped, false);
    assert.equal(restoredRearTrack.getEndedListenerCount(), 1);
    assert.equal(cam.getState().cameraFacing, 'rear');
    assert.equal(cam.getState().zoomFactor, 2);
    assert.equal(cam.getState().cameraResetSeq, 0);
    assert.equal(endedEvents.length, 0);

    // Case B: explicit USB-C device -> flipCamera fails (AbortError) + retry fails -> rolls back exact deviceId
    await cam.selectDevice('usb-1');
    assert.equal(cam.getState().deviceId, 'usb-1');
    assert.equal(cam.getState().cameraResetSeq, 1);
    const beforeUsbRollbackIdx = requestedConstraints.length;
    const originalUsbErr = Object.assign(new Error('Abort during switch'), { name: 'AbortError' });
    queue.push(originalUsbErr, new Error('Retry failed'));
    const caughtUsb = await cam.flipCamera().then(() => null, (e) => e);

    assert.equal(caughtUsb, originalUsbErr);
    assert.deepEqual(requestedConstraints[beforeUsbRollbackIdx + 2].deviceId, { exact: 'usb-1' });
    assert.equal(cam.getState().deviceId, 'usb-1');
    assert.equal(cam.getState().cameraResetSeq, 1);
    assert.equal(endedEvents.length, 0);

    // Restored USB-C track must have 'ended' listener re-attached so unexpected unplug still falls back
    const restoredUsbTrack = env.tracks[3];
    assert.equal(restoredUsbTrack.getEndedListenerCount(), 1);
    await restoredUsbTrack.emitEnded();
    assert.equal(cam.getState().cameraFacing, 'rear');
    assert.equal(cam.getState().deviceId, 'rear-1');
    assert.equal(cam.getState().cameraResetSeq, 2);
    assert.equal(endedEvents.length, 1);
    assert.equal(endedEvents[0].previousDeviceId, 'usb-1');
    assert.equal(endedEvents[0].fallbackSucceeded, true);

    // Case C: retry AND rollback both fail -> clears active stream/track cleanly and rethrows original error
    const failAllErr = Object.assign(new Error('Fatal ISP fault'), { name: 'NotReadableError' });
    queue.push(failAllErr, new Error('Retry fail'), new Error('Rollback fail'));
    const caughtAll = await cam.flipCamera().then(() => null, (e) => e);

    assert.equal(caughtAll, failAllErr);
    assert.equal(cam.getState().deviceId, null);
    assert.equal(videoEl.srcObject, null);
    assert.equal(cam.getState().cameraResetSeq, 2);
    assert.equal(endedEvents.length, 1);

    // Next start() sees no active stream so NotReadableError does not enter single-ISP retry
    const countBeforeFresh = requestedConstraints.length;
    queue.push(Object.assign(new Error('Still down'), { name: 'NotReadableError' }));
    await assert.rejects(() => cam.start(), { name: 'NotReadableError' });
    assert.equal(requestedConstraints.length, countBeforeFresh + 1);
  } finally {
    env.restore();
  }
});

test('CameraController handles unexpected USB-C track ended fallback, listener isolation/unsubscribe, non-explicit end, and fallback failure', async () => {
  let failNext = null;
  let returnNoDeviceId = false;
  let gumCalls = 0;

  const env = createCameraTestEnv({
    trackStopEmitsEnded: true,
    devices: [
      { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
      { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
      { kind: 'videoinput', deviceId: 'usb-1', label: 'DJI Osmo Action 4' },
    ],
    getUserMediaImpl: async ({ video }, makeStream) => {
      gumCalls += 1;
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      if (video?.deviceId?.exact === 'usb-1') {
        return makeStream('environment', 'usb-1', 'DJI Osmo Action 4');
      }
      const fm = video?.facingMode?.ideal || 'environment';
      const devId = returnNoDeviceId ? undefined : fm === 'user' ? 'front-1' : 'rear-1';
      returnNoDeviceId = false;
      return makeStream(fm, devId, fm === 'user' ? 'Front Camera' : 'Back Camera');
    },
  });

  try {
    const testConfig = {
      ...config,
      camera: { ...config.camera, singleIspRetryDelayMs: 0 },
    };
    const videoEl = { videoWidth: 1920, videoHeight: 1080, style: {}, srcObject: null, play: async () => {} };
    const cam = new CameraController({ videoEl, config: testConfig });

    const received = [];
    const unsubTemp = cam.onTrackEnded(() => {
      throw new Error('should be unsubscribed');
    });
    unsubTemp();
    cam.onTrackEnded(() => {
      throw new Error('listener boom');
    });
    cam.onTrackEnded((ev) => received.push(ev));

    await cam.start();
    // Intentional flipCamera() must NOT fire onTrackEnded even though track.stop() dispatches 'ended'
    await cam.flipCamera();
    assert.equal(received.length, 0);
    assert.equal(cam.getState().cameraResetSeq, 1);

    // Select external USB-C camera (same inferred facing 'rear' as defaultFacingMode)
    await cam.selectDevice('usb-1');
    const usbTrack1 = env.tracks[2];
    assert.equal(cam.getState().deviceId, 'usb-1');
    assert.equal(cam.getState().cameraResetSeq, 2);

    // Mismatched target event must be ignored
    await usbTrack1.emitEnded({ other: true });
    assert.equal(received.length, 0);
    assert.equal(cam.getState().deviceId, 'usb-1');

    // Unexpected USB-C unplug falls back to defaultFacingMode even when fallback omits deviceId
    returnNoDeviceId = true;
    await usbTrack1.emitEnded();
    assert.equal(cam.getState().cameraFacing, 'rear');
    assert.equal(cam.getState().cameraResetSeq, 3);
    assert.equal(received.length, 1);
    assert.equal(received[0].reason, 'ended');
    assert.equal(received[0].previousDeviceId, 'usb-1');
    assert.equal(received[0].isExplicitDevice, true);
    assert.equal(received[0].fallbackAttempted, true);
    assert.equal(received[0].fallbackSucceeded, true);
    assert.equal(received[0].fallbackFacing, 'rear');
    assert.equal(received[0].error, null);
    assert.equal(received[0].cameraState.cameraResetSeq, 3);

    // Replaying ended on stale USB-C track must be ignored
    await usbTrack1.emitEnded();
    assert.equal(received.length, 1);

    // Non-explicit built-in track ending unexpectedly notifies without triggering fallback getUserMedia
    const rearTrack = env.tracks[3];
    const callsBeforeRearEnd = gumCalls;
    await rearTrack.emitEnded();
    assert.equal(gumCalls, callsBeforeRearEnd);
    assert.equal(cam.getState().cameraResetSeq, 3);
    assert.equal(received.length, 2);
    assert.equal(received[1].isExplicitDevice, false);
    assert.equal(received[1].fallbackAttempted, false);
    assert.equal(received[1].fallbackSucceeded, false);

    // USB-C unexpected end with failing fallback still notifies listeners and clears active state cleanly
    await cam.selectDevice('usb-1');
    const usbTrack2 = env.tracks[4];
    const seqBeforeFailFallback = cam.getState().cameraResetSeq;
    failNext = Object.assign(new Error('No fallback camera'), { name: 'NotAllowedError' });
    await usbTrack2.emitEnded();
    assert.equal(received.length, 3);
    assert.equal(received[2].isExplicitDevice, true);
    assert.equal(received[2].fallbackAttempted, true);
    assert.equal(received[2].fallbackSucceeded, false);
    assert.equal(received[2].error?.name, 'NotAllowedError');
    assert.equal(cam.getState().deviceId, null);
    assert.equal(videoEl.srcObject, null);
    assert.equal(cam.getState().cameraResetSeq, seqBeforeFailFallback);

    // Intentional stop() on active USB-C camera must NOT trigger fallback or onTrackEnded
    await cam.selectDevice('usb-1');
    const callsBeforeStop = gumCalls;
    cam.stop();
    assert.equal(gumCalls, callsBeforeStop);
    assert.equal(received.length, 3);
  } finally {
    env.restore();
  }
});

test('CameraController aborts pending single-ISP retry cleanly when stop() is called during delay', async () => {
  let gumCalls = 0;
  let failOnce = true;

  const env = createCameraTestEnv({
    devices: [
      { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
      { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
    ],
    getUserMediaImpl: async ({ video }, makeStream) => {
      gumCalls += 1;
      if (video?.facingMode?.ideal === 'user' && failOnce) {
        failOnce = false;
        throw Object.assign(new Error('Busy'), { name: 'NotReadableError' });
      }
      const fm = video?.facingMode?.ideal || 'environment';
      return makeStream(fm, fm === 'user' ? 'front-1' : 'rear-1', fm === 'user' ? 'Front Camera' : 'Back Camera');
    },
  });

  try {
    const testConfig = {
      ...config,
      camera: { ...config.camera, singleIspRetryDelayMs: 40 },
    };
    const videoEl = { videoWidth: 1920, videoHeight: 1080, style: {}, srcObject: null, play: async () => {} };
    const cam = new CameraController({ videoEl, config: testConfig });

    await cam.start();
    const callsAfterStart = gumCalls;
    const flipPromise = cam.flipCamera();
    await new Promise((resolve) => setTimeout(resolve, 10));
    cam.stop();

    await assert.rejects(() => flipPromise, { name: 'NotReadableError' });
    assert.equal(gumCalls, callsAfterStart + 1);
    assert.equal(env.tracks[0].stopCount, 1);
  } finally {
    env.restore();
  }
});

test('classifyCameraAngleGroup and computeShakeScore use config.imu thresholds', () => {
  assert.equal(classifyCameraAngleGroup(-20, config.imu), 'low');
  assert.equal(classifyCameraAngleGroup(0, config.imu), 'eye');
  assert.equal(classifyCameraAngleGroup(45, config.imu), 'high');

  // Constant gravity without variation yields zero shake
  const steady = [
    { ax: 0, ay: 9.81, az: 0, gx: 0, gy: 0, gz: 0 },
    { ax: 0, ay: 9.81, az: 0, gx: 0, gy: 0, gz: 0 },
  ];
  assert.equal(computeShakeScore(steady, config.imu), 0);

  const shaky = [
    { ax: -4, ay: 5, az: 2, gx: 30, gy: 30, gz: 0 },
    { ax: 4, ay: -5, az: -2, gx: 45, gy: 0, gz: 0 },
  ];
  assert.ok(computeShakeScore(shaky, config.imu) > config.imu.shakeSteadyMax);
});

test('ImuTracker preserves Apple-style hysteresis and clears buffers on reset()', () => {
  const tracker = new ImuTracker(config);
  tracker.handleOrientation({ beta: 89, gamma: 90 }, 0);
  assert.equal(tracker.getState().isLevelLocked, true);

  // Stay locked between levelEnterDeg (1.2) and levelExitDeg (2.2)
  for (let i = 0; i < 40; i += 1) {
    tracker.handleOrientation({ beta: 88.2, gamma: 90 }, 0);
  }
  assert.equal(tracker.getState().isLevelLocked, true);

  // Exit lock once smoothRoll exceeds levelExitDeg (2.2)
  for (let i = 0; i < 60; i += 1) {
    tracker.handleOrientation({ beta: 86, gamma: 90 }, 0);
  }
  assert.equal(tracker.getState().isLevelLocked, false);

  tracker.handleMotion({ acceleration: { x: 3, y: 0, z: 0 }, rotationRate: { alpha: 10 } }, 100);
  tracker.handleMotion({ acceleration: { x: -3, y: 0, z: 0 }, rotationRate: { alpha: 20 } }, 200);
  assert.ok(tracker.getState().shakeScore > 0);

  // Pruning old samples drops shake when motionless window elapses
  tracker.handleMotion({ acceleration: { x: 0, y: 0, z: 0 }, rotationRate: { alpha: 0 } }, 1000);
  assert.equal(tracker.getState().shakeScore, 0);

  tracker.reset();
  assert.equal(tracker.getState().hasImu, false);
  assert.equal(tracker.getState().shakeScore, 0);
  assert.equal(tracker.getState().isLevelLocked, false);
});

test('FrameLoop triggers analysis at t=0 and throttles to analysisIntervalMs', () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  let queued = [];
  globalThis.requestAnimationFrame = (cb) => {
    queued.push(cb);
    return queued.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const analyzedAt = [];
    const loop = new FrameLoop({
      analysisIntervalMs: 200,
      onAnalyze: (now) => analyzedAt.push(now),
    });
    loop.start();

    for (const t of [0, 50, 100, 199, 200, 350, 400, 600]) {
      const cb = queued.shift();
      cb(t);
    }
    loop.stop();

    assert.deepEqual(analyzedAt, [0, 200, 400, 600]);
    assert.equal(loop.getMetrics().analysisCount, 4);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
  }
});

test('buildCameraFrameMeta produces strictly valid Schema 14.2 with zero undefined leaks', () => {
  const meta = buildCameraFrameMeta({
    timestampMs: 5000,
    cameraState: {
      cameraFacing: 'front',
      isMirrored: true,
      cameraResetSeq: 2,
      aspectRatio: '1:1',
      zoomFactor: 2,
      analysisSize: { width: 720, height: 720 },
      captureMaxSize: { width: 2160, height: 2160 },
      deviceId: 'cam-1',
      deviceLabel: 'Selfie',
    },
    imuState: {
      orientation: 'portrait',
      smoothRollDeg: -0.4,
      pitchDeg: 5,
      cameraAngleGroup: 'eye',
      shakeScore: 0.05,
    },
  });
  const res = validateCameraFrameMeta(meta);
  assert.equal(res.valid, true, res.errors.join('; '));
  assert.equal(meta.isMirrored, true);
  assert.equal(meta.cameraResetSeq, 2);
});

test('CameraController skips setZoomLevel and applyViewportRatio when stop() runs during single-ISP rollback play()', async () => {
  const queue = [];
  const env = createCameraTestEnv({
    trackStopEmitsEnded: true,
    devices: [
      { kind: 'videoinput', deviceId: 'rear-1', label: 'Back Camera' },
      { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
    ],
    getUserMediaImpl: async ({ video }, makeStream) => {
      if (queue.length > 0) {
        throw queue.shift();
      }
      const fm = video?.facingMode?.ideal || 'environment';
      return makeStream(fm, fm === 'user' ? 'front-1' : 'rear-1', fm === 'user' ? 'Front Camera' : 'Back Camera');
    },
  });

  try {
    const testConfig = {
      ...config,
      camera: { ...config.camera, singleIspRetryDelayMs: 0 },
    };
    let cam = null;
    let triggerStopOnPlay = false;
    const videoEl = {
      videoWidth: 1920,
      videoHeight: 1080,
      style: {},
      srcObject: null,
      play: async () => {
        if (triggerStopOnPlay) {
          cam.stop();
        }
      },
    };
    cam = new CameraController({ videoEl, config: testConfig });

    let zoomCalls = 0;
    let viewportCalls = 0;
    const origSetZoom = cam.setZoomLevel.bind(cam);
    const origApplyViewport = cam.applyViewportRatio.bind(cam);
    cam.setZoomLevel = async (z) => {
      zoomCalls += 1;
      return origSetZoom(z);
    };
    cam.applyViewportRatio = () => {
      viewportCalls += 1;
      return origApplyViewport();
    };

    await cam.start();
    zoomCalls = 0;
    viewportCalls = 0;

    // Trigger rollback: flip fails + retry fails, rollback succeeds, play() calls stop()
    triggerStopOnPlay = true;
    const originalErr = Object.assign(new Error('ISP locked'), { name: 'NotReadableError' });
    queue.push(originalErr, new Error('Retry failed'));
    const caught = await cam.flipCamera().then(() => null, (e) => e);

    assert.equal(caught, originalErr);
    assert.equal(zoomCalls, 0);
    assert.equal(viewportCalls, 0);
    assert.equal(env.tracks[1].stopped, true);
  } finally {
    env.restore();
  }
});
