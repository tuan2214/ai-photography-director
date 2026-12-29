/**
 * Layer 4 — Portrait Photography Mode (`portrait`, Spec §5.2 Step 2a).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from Layers 5/6/core.
 * Objective framing, headroom (~1/10), clipped joints, and objective face issues only
 * (NO smile/expression scoring).
 */

import { LEG_EXEMPT_KEYS } from '../../layer2/poseLandmarksV2.js';

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function scoreHorizon(perception, config) {
  const absDeg = Math.abs(
    Number.isFinite(perception?.geometry?.horizonDeg) ? perception.geometry.horizonDeg : 0
  );
  const { horizonGoodDeg, horizonZeroDeg } = config.scoring;
  if (absDeg <= horizonGoodDeg) return 1;
  if (absDeg >= horizonZeroDeg) return 0;
  return clamp(1 - (absDeg - horizonGoodDeg) / Math.max(horizonZeroDeg - horizonGoodDeg, 1e-6), 0, 1);
}

function scoreLighting(perception, config, options = {}) {
  const l = perception?.lighting;
  const lc = config.lighting;
  if (!l || !lc) return 1;

  const overPenalty = clamp(
    ((l.overexposedPct ?? 0) - lc.frameOverexposedWarnPct) /
      Math.max(lc.frameOverexposedBadPct - lc.frameOverexposedWarnPct, 1e-6),
    0,
    1
  );
  const underPctPenalty = clamp(
    ((l.underexposedPct ?? 0) - lc.frameUnderexposedWarnPct) /
      Math.max(lc.frameUnderexposedBadPct - lc.frameUnderexposedWarnPct, 1e-6),
    0,
    1
  );
  const mean = Number.isFinite(l.frameMeanLuma) ? l.frameMeanLuma : lc.frameIdealMean;
  const underMeanPenalty =
    mean < lc.frameDarkMeanMin
      ? clamp((lc.frameDarkMeanMin - mean) / Math.max(lc.frameDarkMeanMin, 1e-6), 0, 1)
      : 0;
  const overMeanPenalty =
    mean > lc.frameBrightMeanMax
      ? clamp((mean - lc.frameBrightMeanMax) / Math.max(255 - lc.frameBrightMeanMax, 1e-6), 0, 1)
      : 0;
  const faceBlownPenalty = l.isFaceBlownOut ? 1 : 0;
  const faceDarkPenalty =
    !l.isFaceBlownOut && Number.isFinite(l.faceMeanLuma) && l.faceMeanLuma < lc.faceDarkMeanMin
      ? clamp((lc.faceDarkMeanMin - l.faceMeanLuma) / Math.max(lc.faceDarkMeanMin, 1e-6), 0, 1)
      : 0;
  const backlitPenalty =
    options.acceptBacklight || l.isBacklit === false
      ? 0
      : clamp(
          ((l.backlitDiff ?? 0) - lc.backlitDiffWarn) /
            Math.max(lc.backlitDiffBad - lc.backlitDiffWarn, 1e-6),
          0,
          1
        ) * lc.backlightPenaltyScale;

  const penalty = Math.max(
    overPenalty,
    underPctPenalty,
    underMeanPenalty,
    overMeanPenalty,
    faceBlownPenalty,
    faceDarkPenalty,
    backlitPenalty
  );
  return clamp(1 - penalty, 0, 1);
}

function scoreFraming(perception, config) {
  const box = perception?.subjects?.primaryBoxNorm;
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.w)) return 1;

  const { thirdTargets, framingTolerance, framingDeadZoneRatio } = config.modes.portrait;
  if (!Array.isArray(thirdTargets) || thirdTargets.length === 0 || framingTolerance <= 0) return 1;

  const cx = box.x + box.w / 2;
  let minDist = Infinity;
  for (const target of thirdTargets) {
    const dist = Math.abs(cx - target);
    if (dist < minDist) minDist = dist;
  }
  const deadZone = framingTolerance * framingDeadZoneRatio;
  if (minDist <= deadZone) return 1;
  return clamp(1 - (minDist - deadZone) / Math.max(framingTolerance, 1e-6), 0, 1);
}

function scoreHeadroom(perception, config) {
  const box = perception?.subjects?.primaryBoxNorm;
  const pc = config.modes.portrait;
  if (!box || !Number.isFinite(box.y) || !pc) return 1;

  const top = box.y;
  const diff = Math.abs(top - pc.headroomTarget);
  if (diff <= pc.headroomTolerance) return 1;
  const span = Math.max(pc.headroomMax - pc.headroomTarget, 1e-6);
  return clamp(1 - (diff - pc.headroomTolerance) / span, 0, 1);
}

function isGroupEdgeClipped(perception, config) {
  const personCount = perception?.subjects?.personCount ?? 0;
  const box = perception?.subjects?.primaryBoxNorm;
  const pc = config?.modes?.portrait;
  if (
    personCount < 2 ||
    !box ||
    !pc ||
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.y) ||
    !Number.isFinite(box.w)
  ) {
    return false;
  }
  const margin = pc.groupEdgeClipMargin;
  return box.x <= margin || box.x + box.w >= 1 - margin || box.y <= margin;
}

function directionalFramingMessage(box, targets, fallbackMessage) {
  if (
    !box ||
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.w) ||
    !Array.isArray(targets) ||
    targets.length === 0
  ) {
    return fallbackMessage;
  }
  const cx = box.x + box.w / 2;
  let nearest = targets[0];
  let minDist = Math.abs(cx - nearest);
  for (let i = 1; i < targets.length; i += 1) {
    const dist = Math.abs(cx - targets[i]);
    if (dist < minDist) {
      minDist = dist;
      nearest = targets[i];
    }
  }
  return cx < nearest ? 'Đưa chủ thể sang phải một chút' : 'Đưa chủ thể sang trái một chút';
}

function scoreJointCut(perception, config) {
  const pc = config.modes.portrait;
  const subjects = perception?.subjects;
  const exemptScales = config.scoring?.portrait?.exemptLegsOnUpperBodyScales;
  const kneeCutPenalty = config.scoring?.portrait?.kneeCutPenalty;
  const frameScale = subjects?.frameScale ?? null;
  const exemptLegs = Array.isArray(exemptScales) && frameScale !== null && exemptScales.includes(frameScale);

  const rawClipped = Array.isArray(subjects?.clippedJoints) ? subjects.clippedJoints : [];
  const effectiveClipped = exemptLegs
    ? rawClipped.filter((j) => !LEG_EXEMPT_KEYS.includes(j))
    : rawClipped;
  const clippedSet = new Set(effectiveClipped);

  const penaltyPerJoint = pc.jointCutPenaltyPerJoint;
  let penalty = 0;
  if (effectiveClipped.length > 0 && Number.isFinite(penaltyPerJoint)) {
    penalty += effectiveClipped.length * penaltyPerJoint;
  }
  const kneeCut = Array.isArray(subjects?.kneeCutJoints) ? subjects.kneeCutJoints : [];
  if (kneeCut.length > 0 && Number.isFinite(kneeCutPenalty)) {
    const extraKneeCuts = kneeCut.filter((j) => !clippedSet.has(j));
    penalty += extraKneeCuts.length * kneeCutPenalty;
  }
  if (isGroupEdgeClipped(perception, config) && Number.isFinite(pc.groupEdgeClipPenalty)) {
    penalty += pc.groupEdgeClipPenalty;
  }
  return clamp(1 - penalty, 0, 1);
}

function scoreFace(perception, config) {
  const issues = perception?.subjects?.faceIssues;
  const penaltyPerIssue = config.modes.portrait.faceIssuePenalty;
  if (!Array.isArray(issues) || issues.length === 0 || !Number.isFinite(penaltyPerIssue)) {
    return 1;
  }
  return clamp(1 - issues.length * penaltyPerIssue, 0, 1);
}

function lightingGuidance(perception, config, options, priority) {
  const l = perception?.lighting;
  const lc = config.lighting;

  if (l?.isFaceBlownOut) {
    return {
      key: 'face_blown_out',
      message: 'Giảm sáng hoặc đổi góc',
      reason: 'Mặt bị cháy sáng',
      priority,
    };
  }
  if (
    lc &&
    ((l?.overexposedPct ?? 0) > lc.frameOverexposedWarnPct ||
      (Number.isFinite(l?.frameMeanLuma) && l.frameMeanLuma > lc.frameBrightMeanMax))
  ) {
    return {
      key: 'overexposed',
      message: 'Giảm sáng khung hình',
      reason: 'Khung hình bị cháy sáng',
      priority,
    };
  }
  if (
    lc &&
    ((l?.underexposedPct ?? 0) > lc.frameUnderexposedWarnPct ||
      (Number.isFinite(l?.frameMeanLuma) && l.frameMeanLuma < lc.frameDarkMeanMin))
  ) {
    return {
      key: 'underexposed',
      message: 'Tìm nơi sáng hơn',
      reason: 'Khung hình bị thiếu sáng',
      priority,
    };
  }
  if (lc && Number.isFinite(l?.faceMeanLuma) && l.faceMeanLuma < lc.faceDarkMeanMin) {
    return {
      key: 'face_dark',
      message: 'Xoay mặt về phía sáng',
      reason: 'Mặt bị tối',
      priority,
    };
  }
  if (!options?.acceptBacklight && l?.isBacklit !== false && lc && (l?.backlitDiff ?? 0) > lc.backlitDiffWarn) {
    return {
      key: 'backlight',
      message: 'Đổi góc tránh ngược sáng',
      reason: 'Nền sáng hơn khuôn mặt',
      priority,
    };
  }
  return {
    key: 'lighting',
    message: 'Điều chỉnh ánh sáng',
    reason: 'Ánh sáng chưa cân bằng',
    priority,
  };
}

export const portraitMode = {
  id: 'portrait',
  label: 'Người',

  evaluateFactors({ perception, config, options = {} }) {
    return {
      horizon: scoreHorizon(perception, config),
      lighting: scoreLighting(perception, config, options),
      framing: scoreFraming(perception, config),
      headroom: scoreHeadroom(perception, config),
      jointCut: scoreJointCut(perception, config),
      face: scoreFace(perception, config),
    };
  },

  guidanceFor(factorKey, { perception, config, options = {}, score = 1 }) {
    const weight = config?.scoring?.weights?.portrait?.[factorKey] ?? 0;
    const priority = Math.round((1 - score) * weight * 100);
    const box = perception?.subjects?.primaryBoxNorm;
    const pc = config.modes.portrait;

    switch (factorKey) {
      case 'horizon':
        return {
          key: 'horizon',
          message: 'Giữ thẳng máy',
          reason: 'Khung hình chân dung bị nghiêng',
          priority,
        };
      case 'lighting':
        return lightingGuidance(perception, config, options, priority);
      case 'framing':
        return {
          key: 'framing',
          message: directionalFramingMessage(
            box,
            pc?.thirdTargets,
            'Căn chủ thể vào tâm hoặc 1/3'
          ),
          reason: 'Vị trí người mẫu lệch khung',
          priority,
        };
      case 'headroom': {
        const tooTight = box && Number.isFinite(box.y) && box.y < pc.headroomTarget;
        const isGroup = (perception?.subjects?.personCount ?? 0) >= 2;
        return {
          key: 'headroom',
          message: tooTight
            ? isGroup
              ? 'Ngửa nhẹ máy để không cắt đỉnh đầu nhóm'
              : 'Ngửa nhẹ máy thêm khoảng đầu'
            : 'Hạ nhẹ khung bớt thừa trên đầu',
          reason: tooTight ? 'Sát đỉnh đầu quá mức' : 'Thừa khoảng trống trên đầu',
          priority,
        };
      }
      case 'jointCut': {
        const groupClipped = isGroupEdgeClipped(perception, config);
        return {
          key: 'joint_cut',
          message: groupClipped
            ? 'Lùi lại để không cắt người ở mép khung'
            : 'Lùi lại để không cắt khớp',
          reason: groupClipped
            ? 'Người trong nhóm quá sát mép khung'
            : 'Khớp tay/chân chạm mép khung',
          priority,
        };
      }
      case 'face': {
        const issues = Array.isArray(perception?.subjects?.faceIssues)
          ? perception.subjects.faceIssues
          : [];
        if (issues.includes('eyes_closed')) {
          return {
            key: 'face',
            message: 'Chờ mở mắt rõ rồi chụp',
            reason: 'Nhắm mắt trong khung hình',
            priority,
          };
        }
        if (issues.includes('face_occluded')) {
          return {
            key: 'face',
            message: 'Tránh vật che khuôn mặt',
            reason: 'Khuôn mặt đang bị che khuất',
            priority,
          };
        }
        return {
          key: 'face',
          message: 'Xoay mặt rõ hơn về ống kính',
          reason: 'Góc mặt quay quá nhiều',
          priority,
        };
      }
      default:
        return {
          key: factorKey,
          message: 'Điều chỉnh khung chân dung',
          reason: factorKey,
          priority,
        };
    }
  },
};

export default portraitMode;
