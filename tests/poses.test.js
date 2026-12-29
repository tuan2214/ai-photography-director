import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validatePoseConfig, validatePoseFeedbackState } from '../src/contracts/schemas.js';
import { PoseGuidanceEngine } from '../src/layer4/poseGuidance.js';
import { REQUIRED_SEGMENT_IDS, parseSegmentedSvg } from '../src/layer5/poseSvgLoader.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config.json', import.meta.url), 'utf8'));
const posesFile = JSON.parse(
  fs.readFileSync(new URL('../public/poses.config.json', import.meta.url), 'utf8')
);
const publicDir = path.resolve(new URL('../public', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

test('public/poses.config.json contains 10 unique poses passing Schema 14.5a', () => {
  assert.ok(Array.isArray(posesFile.poses), 'poses must be an array');
  assert.equal(posesFile.poses.length, 10);

  const ids = new Set();
  for (const pose of posesFile.poses) {
    const res = validatePoseConfig(pose);
    assert.equal(res.valid, true, `Pose ${pose.id} invalid: ${res.errors.join('; ')}`);
    assert.equal(pose.viewBox, '0 0 1000 1000', `Pose ${pose.id} must use viewBox="0 0 1000 1000"`);
    assert.ok(!ids.has(pose.id), `Duplicate pose id: ${pose.id}`);
    ids.add(pose.id);
  }

  const halfBehindHead = posesFile.poses.find((p) => p.id === 'portrait_half_stand_hand_behind_head');
  assert.ok(halfBehindHead, 'portrait_half_stand_hand_behind_head must be declared');
  assert.deepEqual(halfBehindHead.compatible.frameScale, ['half_body']);
  assert.equal(halfBehindHead.occlusionAllowed, true);
  assert.deepEqual(halfBehindHead.occludedJoints, ['right_wrist']);
  assert.equal(typeof halfBehindHead.fallbackRule, 'string');
  assert.ok(halfBehindHead.fallbackRule.length > 0);

  const sitCrossLeg = posesFile.poses.find((p) => p.id === 'portrait_full_sit_stairs_cross_leg');
  assert.ok(sitCrossLeg, 'portrait_full_sit_stairs_cross_leg must be declared');
  assert.deepEqual(sitCrossLeg.compatible.frameScale, ['full_body']);
  assert.deepEqual(sitCrossLeg.compatible.postureBase, ['sitting']);
  assert.equal(sitCrossLeg.legModel, 'hip_knee_foot_ref');
});

test('all 10 Huawei-style SVG files satisfy Spec §14.6 constraints', () => {
  for (const pose of posesFile.poses) {
    const rel = pose.svgFile.replace(/^\/+/, '');
    const fullPath = path.join(publicDir, rel);
    assert.equal(fs.existsSync(fullPath), true, `Missing SVG file: ${fullPath}`);

    const raw = fs.readFileSync(fullPath, 'utf8');
    const parsed = parseSegmentedSvg(raw);

    assert.ok(parsed.byteLength > 0 && parsed.byteLength < 10240, `${pose.id} SVG must be < 10KB (got ${parsed.byteLength})`);
    assert.equal(parsed.viewBoxRaw, '0 0 1000 1000', `${pose.id} SVG viewBox must be "0 0 1000 1000"`);
    assert.deepEqual(parsed.viewBox, [0, 0, 1000, 1000]);
    assert.equal(parsed.hasForbiddenTags, false, `${pose.id} contains forbidden tags: ${parsed.forbiddenTags.join(', ')}`);

    for (const segId of REQUIRED_SEGMENT_IDS) {
      assert.ok(
        typeof parsed.segments[segId] === 'string' && parsed.segments[segId].length > 10,
        `${pose.id} missing valid <path id="${segId}">`
      );
    }
  }
});

test('poses.config.json integrates cleanly with Layer 4 PoseGuidanceEngine across camera modes', () => {
  const engine = new PoseGuidanceEngine({ config, posesConfig: posesFile });

  const rearHalf = engine.getCompatiblePoses({
    frameMeta: { cameraFacing: 'rear', imu: { cameraAngleGroup: 'eye' } },
    perception: { subjects: { frameScale: 'half_body', postureBase: 'standing' } },
    cameraMode: 'auto',
  });
  assert.ok(rearHalf.length >= 2, 'Should offer at least 2 half-body standing poses for cycling');

  const rearFull = engine.getCompatiblePoses({
    frameMeta: { cameraFacing: 'rear', imu: { cameraAngleGroup: 'eye' } },
    perception: { subjects: { frameScale: 'full_body', postureBase: 'standing' } },
    cameraMode: 'auto',
  });
  assert.ok(rearFull.length >= 2, 'Should offer at least 2 full-body standing poses');

  const rearSit = engine.getCompatiblePoses({
    frameMeta: { cameraFacing: 'rear', imu: { cameraAngleGroup: 'eye' } },
    perception: { subjects: { frameScale: 'half_body', postureBase: 'sitting' } },
    cameraMode: 'auto',
  });
  assert.ok(rearSit.length >= 1, 'Should offer at least 1 sitting pose');

  const frontHandheld = engine.getCompatiblePoses({
    frameMeta: { cameraFacing: 'front', imu: { cameraAngleGroup: 'eye' } },
    perception: { subjects: { frameScale: 'close_up', postureBase: 'standing' } },
    cameraMode: 'front_handheld',
  });
  assert.ok(frontHandheld.length >= 1, 'Should offer handheld front camera pose');

  const frontTripod = engine.getCompatiblePoses({
    frameMeta: { cameraFacing: 'front', imu: { cameraAngleGroup: 'eye' } },
    perception: { subjects: { frameScale: 'half_body', postureBase: 'standing' } },
    cameraMode: 'front_tripod',
  });
  assert.ok(frontTripod.length >= 1, 'Should offer tripod front camera pose');

  const fb = engine.update({
    perception: {
      subjects: {
        personCount: 1,
        primaryBoxNorm: { x: 0.28, y: 0.14, w: 0.44, h: 0.72 },
        frameScale: 'half_body',
        postureBase: 'standing',
        clippedJoints: [],
        faceIssues: [],
        avgVisibility: 0.92,
        landmarks2D: {
          left_eye: { x: 0.54, y: 0.22, v: 0.95 },
          right_eye: { x: 0.46, y: 0.22, v: 0.95 },
          left_shoulder: { x: 0.62, y: 0.34, v: 0.95 },
          right_shoulder: { x: 0.38, y: 0.34, v: 0.95 },
          left_elbow: { x: 0.66, y: 0.49, v: 0.95 },
          left_wrist: { x: 0.58, y: 0.55, v: 0.95 },
          left_hip: { x: 0.57, y: 0.66, v: 0.95 },
          right_hip: { x: 0.43, y: 0.66, v: 0.95 },
        },
      },
    },
    evaluation: {
      phase: 'POSE_GUIDANCE',
      frameReady: true,
      stateLock: { isLocked: true, toleranceMultiplier: 1.8, lockedAnchorNorm: { cx: 0.5, cy: 0.45, scaleRef: 0.24 } },
    },
    frameMeta: { cameraFacing: 'rear', isMirrored: false, cameraResetSeq: 1, imu: { cameraAngleGroup: 'eye' } },
    enabled: true,
    cameraMode: 'auto',
  });

  assert.equal(validatePoseFeedbackState(fb).valid, true);
  assert.equal(fb.fallbackStatic, false);
  const firstId = fb.selectedPoseId;
  const nextId = engine.cyclePose(1);
  assert.ok(nextId && nextId !== firstId, 'cyclePose should switch to another compatible pose');
});
