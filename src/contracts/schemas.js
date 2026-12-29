/**
 * Shared Data Contracts & Runtime Validators (Spec v0.4 Section 14).
 *
 * Pure ESM module: zero DOM dependencies, zero imports from any layer.
 * Every validator returns `{ valid: boolean, errors: string[] }`.
 */

/** @typedef {'rear' | 'front'} CameraFacing */
/** @typedef {'eye' | 'low' | 'high'} CameraAngleGroup */
/** @typedef {'portrait' | 'landscape'} Orientation */
/** @typedef {'ai_segmentation' | 'imu'} HorizonSource */
/** @typedef {'full_body' | 'half_body' | 'close_up'} FrameScale */
/** @typedef {'standing' | 'sitting'} PostureBase */
/** @typedef {'ADJUST_FRAME' | 'POSE_GUIDANCE' | 'POSE_LOCKED' | 'READY_TO_SHOOT'} EvaluationPhase */
/** @typedef {'general' | 'portrait' | 'landscape' | 'food'} DirectorMode */
/** @typedef {'rear' | 'front_handheld' | 'front_tripod'} CameraMode */
/** @typedef {'shoulder_width' | 'body_height'} ScaleAxis */
/** @typedef {'seg-torso' | 'seg-left-arm' | 'seg-right-arm' | 'seg-head' | 'seg-legs'} SegmentId */

/**
 * @typedef {Object} ValidationResult
 * @property {boolean} valid
 * @property {string[]} errors
 */

/**
 * @typedef {Object} Size2D
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {Object} ImuMeta
 * @property {Orientation} orientation
 * @property {number} rollDeg
 * @property {number} pitchDeg
 * @property {CameraAngleGroup} cameraAngleGroup
 * @property {number} shakeScore
 */

/**
 * @typedef {Object} CameraFrameMeta
 * @property {number} timestampMs
 * @property {CameraFacing} cameraFacing
 * @property {boolean} isMirrored
 * @property {number} cameraResetSeq
 * @property {string} aspectRatio
 * @property {number} zoomFactor
 * @property {Size2D} analysisSize
 * @property {Size2D} captureMaxSize
 * @property {ImuMeta} imu
 * @property {string | null} [deviceId]
 * @property {string | null} [deviceLabel]
 */

/**
 * @typedef {Object} LightingBands
 * @property {number} [topMeanLuma]
 * @property {number} [middleMeanLuma]
 * @property {number} [bottomMeanLuma]
 * @property {number} [bottomContrast]
 * @property {number} [centerMeanLuma]
 * @property {number} [centerShadowPct]
 * @property {number} [bottomDetailRatio]
 * @property {number} [skyRatio]
 * @property {number} [waterRatio]
 */

/**
 * @typedef {Object} LightingData
 * @property {number} frameMeanLuma
 * @property {number} overexposedPct
 * @property {number} underexposedPct
 * @property {number} backlitDiff
 * @property {number | null} faceMeanLuma
 * @property {number | null} faceContrast
 * @property {boolean} isFaceBlownOut
 * @property {LightingBands} [bands]
 */

/**
 * @typedef {Object} GeometryData
 * @property {number} horizonDeg
 * @property {HorizonSource} horizonSource
 * @property {number} horizonConfidence
 * @property {boolean} isSteady
 * @property {number | null} [horizonYNorm]
 * @property {number} [steadyDurationMs]
 */

/**
 * @typedef {Object} BoxNorm
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 */

/**
 * @typedef {Object} Landmark2D
 * @property {number} x
 * @property {number} y
 * @property {number} v
 */

/**
 * @typedef {Object} SubjectsData
 * @property {number} personCount
 * @property {BoxNorm | null} primaryBoxNorm
 * @property {FrameScale | null} frameScale
 * @property {PostureBase | null} postureBase
 * @property {string[]} clippedJoints
 * @property {string[]} faceIssues
 * @property {number} avgVisibility
 * @property {Record<string, Landmark2D>} landmarks2D
 */

/**
 * @typedef {Object} PerceptionData
 * @property {number} timestampMs
 * @property {LightingData} lighting
 * @property {GeometryData} geometry
 * @property {SubjectsData} subjects
 */

/**
 * @typedef {Object} EvaluationScores
 * @property {number} horizon
 * @property {number} lighting
 * @property {number} framing
 * @property {number} headroom
 * @property {number} jointCut
 * @property {number} face
 * @property {number} total
 */

/**
 * @typedef {Object} ActiveGuidance
 * @property {string} key
 * @property {string} message
 * @property {string} reason
 * @property {number} priority
 */

/**
 * @typedef {Object} LockedAnchorNorm
 * @property {number} cx
 * @property {number} cy
 * @property {number} scaleRef
 */

/**
 * @typedef {Object} StateLockInfo
 * @property {boolean} isLocked
 * @property {number} toleranceMultiplier
 * @property {LockedAnchorNorm | null} lockedAnchorNorm
 */

/**
 * @typedef {Object} EvaluationState
 * @property {number} timestampMs
 * @property {DirectorMode} mode
 * @property {EvaluationScores} scores
 * @property {EvaluationPhase} phase
 * @property {boolean} frameReady
 * @property {ActiveGuidance | null} activeGuidance
 * @property {StateLockInfo} stateLock
 */

/**
 * @typedef {Object} PoseSegmentRule
 * @property {SegmentId} id
 * @property {number} priority
 * @property {string} rule
 * @property {[number, number]} range
 */

/**
 * @typedef {Object} PoseConfig
 * @property {string} id
 * @property {string} svgFile
 * @property {string} viewBox
 * @property {{ cameraMode: CameraMode[], frameScale: FrameScale[], cameraAngleGroup: CameraAngleGroup[], postureBase: PostureBase[] }} compatible
 * @property {ScaleAxis} scaleAxis
 * @property {{ x: number, y: number }} anchorNorm
 * @property {PoseSegmentRule[]} segments
 */

/**
 * @typedef {Object} PoseRenderTransform
 * @property {number} xNorm
 * @property {number} yNorm
 * @property {number} scale
 * @property {boolean} mirrorX
 */

/**
 * @typedef {Object} PoseFeedbackState
 * @property {boolean} enabled
 * @property {boolean} fallbackStatic
 * @property {string | null} selectedPoseId
 * @property {PoseRenderTransform} renderTransform
 * @property {SegmentId | null} activeSegmentId
 * @property {SegmentId[]} lockedSegmentIds
 * @property {boolean} isPoseLocked
 */

export const CAMERA_FACINGS = Object.freeze(['rear', 'front']);
export const CAMERA_ANGLE_GROUPS = Object.freeze(['eye', 'low', 'high']);
export const ORIENTATIONS = Object.freeze(['portrait', 'landscape']);
export const HORIZON_SOURCES = Object.freeze(['ai_segmentation', 'imu']);
export const FRAME_SCALES = Object.freeze(['full_body', 'half_body', 'close_up']);
export const POSTURE_BASES = Object.freeze(['standing', 'sitting']);
export const EVALUATION_PHASES = Object.freeze([
  'ADJUST_FRAME',
  'POSE_GUIDANCE',
  'POSE_LOCKED',
  'READY_TO_SHOOT',
]);
export const DIRECTOR_MODES = Object.freeze(['general', 'portrait', 'landscape', 'food']);
export const CAMERA_MODES = Object.freeze(['rear', 'front_handheld', 'front_tripod']);
export const SCALE_AXES = Object.freeze(['shoulder_width', 'body_height']);
export const SEGMENT_IDS = Object.freeze([
  'seg-torso',
  'seg-left-arm',
  'seg-right-arm',
  'seg-head',
  'seg-legs',
]);
export const POSE_LANDMARK_NAMES = Object.freeze([
  'nose',
  'left_eye_inner',
  'left_eye',
  'left_eye_outer',
  'right_eye_inner',
  'right_eye',
  'right_eye_outer',
  'left_ear',
  'right_ear',
  'mouth_left',
  'mouth_right',
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_pinky',
  'right_pinky',
  'left_index',
  'right_index',
  'left_thumb',
  'right_thumb',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
  'left_heel',
  'right_heel',
  'left_foot_index',
  'right_foot_index',
]);
export const LEG_MODELS = Object.freeze(['hip_knee_foot_ref', 'hip_knee_ankle']);
export const POSE_STATUSES = Object.freeze(['draft', 'reviewed', 'approved', 'deprecated']);
export const SCENE_TAGS = Object.freeze([
  'indoor',
  'outdoor',
  'forest',
  'city_depth',
  'building_corner',
  'minimal_wall',
  'backlit_art',
  'unknown',
]);
export const LIGHTING_TAGS = Object.freeze([
  'backlight',
  'front',
  'left',
  'right',
  'top',
  'top-left',
  'top-right',
  'center',
  'even',
  'soft',
  'hard',
  'night',
]);
export const LIGHT_DIRECTIONS = Object.freeze([
  'left',
  'right',
  'top',
  'center',
  'even',
  'backlight',
  'front',
]);
export const HORIZON_POLICIES = Object.freeze(['imu_primary', 'imu_cross_check_visual']);
export const SEGMENT_RENDER_STATES = Object.freeze([
  'visible',
  'fallback',
  'dashed_occluded',
  'hidden',
]);
export const LEG_STATUSES = Object.freeze([
  'normal',
  'crossed_legs_pending',
  'crossed_legs_authentic',
  'lr_swap_suspected',
  'shin_tangle_suspected',
  'insufficient_data',
]);
export const VALID_POSE_RULE_NAMES = Object.freeze([
  'shoulder_yaw_deg',
  'shoulder_tilt_deg',
  'torso_lean_deg',
  'head_tilt_deg',
  'head_yaw_ratio',
  'chin_pitch_ratio',
  'left_elbow_angle',
  'right_elbow_angle',
  'left_arm_raise_deg',
  'right_arm_raise_deg',
  'left_upper_arm_angle',
  'right_upper_arm_angle',
  'left_upper_arm_signed_deg',
  'right_upper_arm_signed_deg',
  'left_elbow_rel_shoulder_y',
  'right_elbow_rel_shoulder_y',
  'left_elbow_to_head_dist',
  'right_elbow_to_head_dist',
  'left_wrist_height_ratio',
  'right_wrist_height_ratio',
  'left_thigh_angle',
  'right_thigh_angle',
  'thigh_spread_angle',
  'knee_height_diff',
  'knee_height_diff_frame',
  'knee_height_diff_torso',
  'knee_height_diff_thigh',
  'left_lower_leg_angle',
  'right_lower_leg_angle',
  'left_knee_angle_foot_ref',
  'right_knee_angle_foot_ref',
  'left_knee_angle',
  'right_knee_angle',
  'hip_shift_ratio',
  'stance_width_ratio',
]);
const POSE_LANDMARK_NAME_SET = new Set(POSE_LANDMARK_NAMES);
const VALID_POSE_RULE_NAME_SET = new Set(VALID_POSE_RULE_NAMES);
const VISIBILITY_MODES = Object.freeze([
  'v_only',
  'min_v_p',
  'presence_gated_v',
  'presence_gated_min',
]);
const FOOT_REF_POLICIES = Object.freeze([
  'ankle_only',
  'highest_v_raw',
  'filtered_highest_v',
  'filtered_foot_priority',
]);
const KNEE_DIFF_NORM_METHODS = Object.freeze([
  'avg_thigh_length',
  'torso_height',
  'frame_height',
]);

const SCORE_KEYS = Object.freeze([
  'horizon',
  'lighting',
  'framing',
  'headroom',
  'jointCut',
  'face',
  'total',
]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @returns {boolean}
 */
function inRange(value, min, max) {
  return isFiniteNumber(value) && value >= min && value <= max;
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isNonNegInt(value) {
  return Number.isInteger(value) && value >= 0;
}

/**
 * @param {string[]} errors
 * @returns {ValidationResult}
 */
function toResult(errors) {
  return { valid: errors.length === 0, errors };
}

/**
 * @param {string[]} errors
 * @param {unknown} arr
 * @param {readonly string[]} allowed
 * @param {string} path
 */
function checkEnumArray(errors, arr, allowed, path) {
  if (!Array.isArray(arr)) {
    errors.push(`${path} must be an array`);
    return;
  }
  for (let i = 0; i < arr.length; i += 1) {
    if (!allowed.includes(arr[i])) {
      errors.push(`${path}[${i}] must be one of ${allowed.join('|')}`);
    }
  }
}

/**
 * @param {string[]} errors
 * @param {unknown} arr
 * @param {string} path
 */
function checkStringArray(errors, arr, path) {
  if (!Array.isArray(arr)) {
    errors.push(`${path} must be an array`);
    return;
  }
  for (let i = 0; i < arr.length; i += 1) {
    if (typeof arr[i] !== 'string') {
      errors.push(`${path}[${i}] must be a string`);
    }
  }
}

/**
 * Validates Schema 14.2 — CameraFrameMeta.
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validateCameraFrameMeta(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['CameraFrameMeta must be an object']);
  }

  if (!isFiniteNumber(obj.timestampMs) || obj.timestampMs < 0) {
    errors.push('timestampMs must be a finite number >= 0');
  }
  if (!CAMERA_FACINGS.includes(obj.cameraFacing)) {
    errors.push(`cameraFacing must be one of ${CAMERA_FACINGS.join('|')}`);
  }
  if (typeof obj.isMirrored !== 'boolean') {
    errors.push('isMirrored must be a boolean');
  }
  if (!isNonNegInt(obj.cameraResetSeq)) {
    errors.push('cameraResetSeq must be an integer >= 0');
  }
  if (!isNonEmptyString(obj.aspectRatio)) {
    errors.push('aspectRatio must be a non-empty string');
  }
  if (!isFiniteNumber(obj.zoomFactor) || obj.zoomFactor <= 0) {
    errors.push('zoomFactor must be a finite number > 0');
  }

  if (!isPlainObject(obj.analysisSize)) {
    errors.push('analysisSize must be an object');
  } else {
    if (!isFiniteNumber(obj.analysisSize.width) || obj.analysisSize.width <= 0) {
      errors.push('analysisSize.width must be a finite number > 0');
    }
    if (!isFiniteNumber(obj.analysisSize.height) || obj.analysisSize.height <= 0) {
      errors.push('analysisSize.height must be a finite number > 0');
    }
  }

  if (!isPlainObject(obj.captureMaxSize)) {
    errors.push('captureMaxSize must be an object');
  } else {
    if (!isFiniteNumber(obj.captureMaxSize.width) || obj.captureMaxSize.width < 0) {
      errors.push('captureMaxSize.width must be a finite number >= 0');
    }
    if (!isFiniteNumber(obj.captureMaxSize.height) || obj.captureMaxSize.height < 0) {
      errors.push('captureMaxSize.height must be a finite number >= 0');
    }
  }

  if (!isPlainObject(obj.imu)) {
    errors.push('imu must be an object');
  } else {
    if (!ORIENTATIONS.includes(obj.imu.orientation)) {
      errors.push(`imu.orientation must be one of ${ORIENTATIONS.join('|')}`);
    }
    if (!isFiniteNumber(obj.imu.rollDeg)) {
      errors.push('imu.rollDeg must be a finite number');
    }
    if (!isFiniteNumber(obj.imu.pitchDeg)) {
      errors.push('imu.pitchDeg must be a finite number');
    }
    if (!CAMERA_ANGLE_GROUPS.includes(obj.imu.cameraAngleGroup)) {
      errors.push(`imu.cameraAngleGroup must be one of ${CAMERA_ANGLE_GROUPS.join('|')}`);
    }
    if (!isFiniteNumber(obj.imu.shakeScore) || obj.imu.shakeScore < 0) {
      errors.push('imu.shakeScore must be a finite number >= 0');
    }
  }

  if (obj.deviceId !== undefined && obj.deviceId !== null && typeof obj.deviceId !== 'string') {
    errors.push('deviceId must be a string or null');
  }
  if (
    obj.deviceLabel !== undefined &&
    obj.deviceLabel !== null &&
    typeof obj.deviceLabel !== 'string'
  ) {
    errors.push('deviceLabel must be a string or null');
  }

  return toResult(errors);
}

/**
 * Validates Schema 14.3 — PerceptionData.
 * Allows null for faceMeanLuma, faceContrast, primaryBoxNorm, frameScale, and postureBase
 * when no subject/face is present (e.g. personCount === 0).
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validatePerceptionData(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['PerceptionData must be an object']);
  }

  if (!isFiniteNumber(obj.timestampMs) || obj.timestampMs < 0) {
    errors.push('timestampMs must be a finite number >= 0');
  }

  if (!isPlainObject(obj.lighting)) {
    errors.push('lighting must be an object');
  } else {
    const l = obj.lighting;
    if (!inRange(l.frameMeanLuma, 0, 255)) {
      errors.push('lighting.frameMeanLuma must be in [0, 255]');
    }
    if (!inRange(l.overexposedPct, 0, 100)) {
      errors.push('lighting.overexposedPct must be in [0, 100]');
    }
    if (!inRange(l.underexposedPct, 0, 100)) {
      errors.push('lighting.underexposedPct must be in [0, 100]');
    }
    if (!isFiniteNumber(l.backlitDiff)) {
      errors.push('lighting.backlitDiff must be a finite number');
    }
    if (l.faceMeanLuma !== null && !inRange(l.faceMeanLuma, 0, 255)) {
      errors.push('lighting.faceMeanLuma must be null or in [0, 255]');
    }
    if (l.faceContrast !== null && (!isFiniteNumber(l.faceContrast) || l.faceContrast < 0)) {
      errors.push('lighting.faceContrast must be null or a finite number >= 0');
    }
    if (typeof l.isFaceBlownOut !== 'boolean') {
      errors.push('lighting.isFaceBlownOut must be a boolean');
    }
    if (l.bands !== undefined) {
      if (!isPlainObject(l.bands)) {
        errors.push('lighting.bands must be an object');
      } else {
        const lumaBandKeys = ['topMeanLuma', 'middleMeanLuma', 'bottomMeanLuma', 'centerMeanLuma'];
        for (const k of lumaBandKeys) {
          if (l.bands[k] !== undefined && !inRange(l.bands[k], 0, 255)) {
            errors.push(`lighting.bands.${k} must be in [0, 255]`);
          }
        }
        if (
          l.bands.bottomContrast !== undefined &&
          (!isFiniteNumber(l.bands.bottomContrast) || l.bands.bottomContrast < 0)
        ) {
          errors.push('lighting.bands.bottomContrast must be a finite number >= 0');
        }
        if (l.bands.centerShadowPct !== undefined && !inRange(l.bands.centerShadowPct, 0, 100)) {
          errors.push('lighting.bands.centerShadowPct must be in [0, 100]');
        }
        const ratioBandKeys = ['bottomDetailRatio', 'skyRatio', 'waterRatio'];
        for (const k of ratioBandKeys) {
          if (l.bands[k] !== undefined && !inRange(l.bands[k], 0, 1)) {
            errors.push(`lighting.bands.${k} must be in [0, 1]`);
          }
        }
      }
    }
    if (l.avgLuma !== undefined && !inRange(l.avgLuma, 0, 255)) {
      errors.push('lighting.avgLuma must be in [0, 255]');
    }
    if (l.lightDirection !== undefined && !LIGHT_DIRECTIONS.includes(l.lightDirection)) {
      errors.push(`lighting.lightDirection must be one of ${LIGHT_DIRECTIONS.join('|')}`);
    }
    if (l.lightingTags !== undefined) {
      checkEnumArray(errors, l.lightingTags, LIGHTING_TAGS, 'lighting.lightingTags');
    }
    if (l.isBacklit !== undefined && typeof l.isBacklit !== 'boolean') {
      errors.push('lighting.isBacklit must be a boolean');
    }
    if (l.ceilingSuspect !== undefined && typeof l.ceilingSuspect !== 'boolean') {
      errors.push('lighting.ceilingSuspect must be a boolean');
    }
    if (l.suppressCeilingAsSky !== undefined && typeof l.suppressCeilingAsSky !== 'boolean') {
      errors.push('lighting.suppressCeilingAsSky must be a boolean');
    }
    if (l.horizonPolicy !== undefined && !HORIZON_POLICIES.includes(l.horizonPolicy)) {
      errors.push(`lighting.horizonPolicy must be one of ${HORIZON_POLICIES.join('|')}`);
    }
    if (l.sceneCandidates !== undefined) {
      checkEnumArray(errors, l.sceneCandidates, SCENE_TAGS, 'lighting.sceneCandidates');
    }
  }

  if (!isPlainObject(obj.geometry)) {
    errors.push('geometry must be an object');
  } else {
    const g = obj.geometry;
    if (!isFiniteNumber(g.horizonDeg)) {
      errors.push('geometry.horizonDeg must be a finite number');
    }
    if (!HORIZON_SOURCES.includes(g.horizonSource)) {
      errors.push(`geometry.horizonSource must be one of ${HORIZON_SOURCES.join('|')}`);
    }
    if (!inRange(g.horizonConfidence, 0, 1)) {
      errors.push('geometry.horizonConfidence must be in [0, 1]');
    }
    if (typeof g.isSteady !== 'boolean') {
      errors.push('geometry.isSteady must be a boolean');
    }
    if (g.horizonYNorm !== undefined && g.horizonYNorm !== null && !inRange(g.horizonYNorm, 0, 1)) {
      errors.push('geometry.horizonYNorm must be null or in [0, 1]');
    }
    if (
      g.steadyDurationMs !== undefined &&
      (!isFiniteNumber(g.steadyDurationMs) || g.steadyDurationMs < 0)
    ) {
      errors.push('geometry.steadyDurationMs must be a finite number >= 0');
    }
  }

  if (!isPlainObject(obj.subjects)) {
    errors.push('subjects must be an object');
  } else {
    const s = obj.subjects;
    if (!isNonNegInt(s.personCount)) {
      errors.push('subjects.personCount must be an integer >= 0');
    }
    if (s.primaryBoxNorm !== null) {
      if (!isPlainObject(s.primaryBoxNorm)) {
        errors.push('subjects.primaryBoxNorm must be null or an object');
      } else {
        for (const key of ['x', 'y', 'w', 'h']) {
          if (!inRange(s.primaryBoxNorm[key], 0, 1)) {
            errors.push(`subjects.primaryBoxNorm.${key} must be in [0, 1]`);
          }
        }
      }
    }
    if (s.frameScale !== null && !FRAME_SCALES.includes(s.frameScale)) {
      errors.push(`subjects.frameScale must be null or one of ${FRAME_SCALES.join('|')}`);
    }
    if (s.postureBase !== null && !POSTURE_BASES.includes(s.postureBase)) {
      errors.push(`subjects.postureBase must be null or one of ${POSTURE_BASES.join('|')}`);
    }
    checkStringArray(errors, s.clippedJoints, 'subjects.clippedJoints');
    checkStringArray(errors, s.faceIssues, 'subjects.faceIssues');
    if (s.kneeCutJoints !== undefined) {
      checkStringArray(errors, s.kneeCutJoints, 'subjects.kneeCutJoints');
    }
    if (s.exemptedLegJoints !== undefined) {
      checkStringArray(errors, s.exemptedLegJoints, 'subjects.exemptedLegJoints');
    }
    if (!inRange(s.avgVisibility, 0, 1)) {
      errors.push('subjects.avgVisibility must be in [0, 1]');
    }
    if (!isPlainObject(s.landmarks2D)) {
      errors.push('subjects.landmarks2D must be an object');
    } else {
      for (const [name, lm] of Object.entries(s.landmarks2D)) {
        if (!isPlainObject(lm)) {
          errors.push(`subjects.landmarks2D.${name} must be an object`);
          continue;
        }
        if (!inRange(lm.x, 0, 1)) {
          errors.push(`subjects.landmarks2D.${name}.x must be in [0, 1]`);
        }
        if (!inRange(lm.y, 0, 1)) {
          errors.push(`subjects.landmarks2D.${name}.y must be in [0, 1]`);
        }
        if (!inRange(lm.v, 0, 1)) {
          errors.push(`subjects.landmarks2D.${name}.v must be in [0, 1]`);
        }
      }
    }
  }

  return toResult(errors);
}

/**
 * Validates Schema 14.4 — EvaluationState.
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validateEvaluationState(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['EvaluationState must be an object']);
  }

  if (!isFiniteNumber(obj.timestampMs) || obj.timestampMs < 0) {
    errors.push('timestampMs must be a finite number >= 0');
  }
  if (!DIRECTOR_MODES.includes(obj.mode)) {
    errors.push(`mode must be one of ${DIRECTOR_MODES.join('|')}`);
  }

  if (!isPlainObject(obj.scores)) {
    errors.push('scores must be an object');
  } else {
    for (const key of SCORE_KEYS) {
      if (!inRange(obj.scores[key], 0, 1)) {
        errors.push(`scores.${key} must be in [0, 1]`);
      }
    }
  }

  if (!EVALUATION_PHASES.includes(obj.phase)) {
    errors.push(`phase must be one of ${EVALUATION_PHASES.join('|')}`);
  }
  if (typeof obj.frameReady !== 'boolean') {
    errors.push('frameReady must be a boolean');
  }

  if (obj.activeGuidance !== null) {
    if (!isPlainObject(obj.activeGuidance)) {
      errors.push('activeGuidance must be null or an object');
    } else {
      if (!isNonEmptyString(obj.activeGuidance.key)) {
        errors.push('activeGuidance.key must be a non-empty string');
      }
      if (!isNonEmptyString(obj.activeGuidance.message)) {
        errors.push('activeGuidance.message must be a non-empty string');
      }
      if (typeof obj.activeGuidance.reason !== 'string') {
        errors.push('activeGuidance.reason must be a string');
      }
      if (!isFiniteNumber(obj.activeGuidance.priority)) {
        errors.push('activeGuidance.priority must be a finite number');
      }
    }
  }

  if (!isPlainObject(obj.stateLock)) {
    errors.push('stateLock must be an object');
  } else {
    if (typeof obj.stateLock.isLocked !== 'boolean') {
      errors.push('stateLock.isLocked must be a boolean');
    }
    if (!isFiniteNumber(obj.stateLock.toleranceMultiplier) || obj.stateLock.toleranceMultiplier < 1) {
      errors.push('stateLock.toleranceMultiplier must be a finite number >= 1');
    }
    if (obj.stateLock.lockedAnchorNorm !== null) {
      if (!isPlainObject(obj.stateLock.lockedAnchorNorm)) {
        errors.push('stateLock.lockedAnchorNorm must be null or an object');
      } else {
        const a = obj.stateLock.lockedAnchorNorm;
        if (!inRange(a.cx, 0, 1)) {
          errors.push('stateLock.lockedAnchorNorm.cx must be in [0, 1]');
        }
        if (!inRange(a.cy, 0, 1)) {
          errors.push('stateLock.lockedAnchorNorm.cy must be in [0, 1]');
        }
        if (!isFiniteNumber(a.scaleRef) || a.scaleRef < 0) {
          errors.push('stateLock.lockedAnchorNorm.scaleRef must be a finite number >= 0');
        }
      }
    }
  }

  return toResult(errors);
}

/**
 * Validates canonical unified PoseConfig (Spec_001 §14.5a + Spec_002 §3.4).
 * Accepts segments with `rule`+`range`, non-empty `rules[]`, or both.
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validatePoseConfig(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['PoseConfig must be an object']);
  }

  if (!isNonEmptyString(obj.id)) {
    errors.push('id must be a non-empty string');
  }
  if (!isNonEmptyString(obj.svgFile) || !obj.svgFile.endsWith('.svg')) {
    errors.push('svgFile must be a non-empty string ending with .svg');
  }
  if (obj.viewBox !== '0 0 1000 1000') {
    errors.push('viewBox must be "0 0 1000 1000"');
  }

  const checkJointArr = (arr, path) => {
    if (!Array.isArray(arr)) {
      errors.push(`${path} must be an array of canonical POSE_LANDMARK_NAMES`);
      return;
    }
    for (let i = 0; i < arr.length; i += 1) {
      if (!isNonEmptyString(arr[i]) || !POSE_LANDMARK_NAME_SET.has(arr[i])) {
        errors.push(`${path}[${i}] unknown landmark name: ${String(arr[i])}`);
      }
    }
  };

  if (!isPlainObject(obj.compatible)) {
    errors.push('compatible must be an object');
  } else {
    checkEnumArray(errors, obj.compatible.cameraMode, CAMERA_MODES, 'compatible.cameraMode');
    checkEnumArray(errors, obj.compatible.frameScale, FRAME_SCALES, 'compatible.frameScale');
    checkEnumArray(
      errors,
      obj.compatible.cameraAngleGroup,
      CAMERA_ANGLE_GROUPS,
      'compatible.cameraAngleGroup'
    );
    checkEnumArray(errors, obj.compatible.postureBase, POSTURE_BASES, 'compatible.postureBase');
  }

  if (!SCALE_AXES.includes(obj.scaleAxis)) {
    errors.push(`scaleAxis must be one of ${SCALE_AXES.join('|')}`);
  }

  if (!isPlainObject(obj.anchorNorm)) {
    errors.push('anchorNorm must be an object');
  } else {
    if (!inRange(obj.anchorNorm.x, 0, 1)) {
      errors.push('anchorNorm.x must be in [0, 1]');
    }
    if (!inRange(obj.anchorNorm.y, 0, 1)) {
      errors.push('anchorNorm.y must be in [0, 1]');
    }
  }

  if (obj.occlusionAllowed !== undefined && typeof obj.occlusionAllowed !== 'boolean') {
    errors.push('occlusionAllowed must be a boolean');
  }
  if (obj.occludedJoints !== undefined) {
    checkJointArr(obj.occludedJoints, 'occludedJoints');
  }
  if (obj.sceneTags !== undefined) {
    if (!Array.isArray(obj.sceneTags) || !obj.sceneTags.every((t) => SCENE_TAGS.includes(t))) {
      errors.push(`sceneTags items must be in ${SCENE_TAGS.join('|')}`);
    }
  }
  if (obj.lightingTags !== undefined) {
    if (!Array.isArray(obj.lightingTags) || !obj.lightingTags.every((t) => LIGHTING_TAGS.includes(t))) {
      errors.push(`lightingTags items must be in ${LIGHTING_TAGS.join('|')}`);
    }
  }
  if (obj.status !== undefined && !POSE_STATUSES.includes(obj.status)) {
    errors.push(`status must be one of ${POSE_STATUSES.join('|')}`);
  }
  if (obj.layoutHint !== undefined && typeof obj.layoutHint !== 'string') {
    errors.push('layoutHint must be a string');
  }
  if (obj.sourceVideo !== undefined && typeof obj.sourceVideo !== 'string') {
    errors.push('sourceVideo must be a string');
  }

  const validateRangePair = (r, path) => {
    if (
      !Array.isArray(r) ||
      r.length !== 2 ||
      !isFiniteNumber(r[0]) ||
      !isFiniteNumber(r[1]) ||
      r[0] > r[1]
    ) {
      errors.push(`${path} must be a [min, max] pair of finite numbers with min <= max`);
    }
  };
  const validateAngleRanges = (map, path) => {
    if (!isPlainObject(map)) {
      errors.push(`${path} must be an object keyed by ${CAMERA_ANGLE_GROUPS.join('|')}`);
      return;
    }
    for (const [k, v] of Object.entries(map)) {
      if (!CAMERA_ANGLE_GROUPS.includes(k)) {
        errors.push(`${path}.${k} unknown cameraAngleGroup`);
      } else {
        validateRangePair(v, `${path}.${k}`);
      }
    }
  };
  const validateFallback = (item, path) => {
    if (item.fallbackRule === undefined) return;
    if (!isNonEmptyString(item.fallbackRule)) {
      errors.push(`${path}.fallbackRule must be a non-empty string`);
    } else if (!VALID_POSE_RULE_NAME_SET.has(item.fallbackRule)) {
      errors.push(`${path}.fallbackRule unknown rule name: ${item.fallbackRule}`);
    }
    validateRangePair(item.fallbackRange, `${path}.fallbackRange`);
    if (item.fallbackRangesByAngleGroup !== undefined) {
      validateAngleRanges(item.fallbackRangesByAngleGroup, `${path}.fallbackRangesByAngleGroup`);
    }
  };

  if (!Array.isArray(obj.segments) || obj.segments.length === 0) {
    errors.push('segments must be a non-empty array');
  } else {
    const seenSegIds = new Set();
    for (let i = 0; i < obj.segments.length; i += 1) {
      const seg = obj.segments[i];
      const sp = `segments[${i}]`;
      if (!isPlainObject(seg)) {
        errors.push(`${sp} must be an object`);
        continue;
      }
      if (!SEGMENT_IDS.includes(seg.id)) {
        errors.push(`${sp}.id must be one of ${SEGMENT_IDS.join('|')}`);
      } else if (seenSegIds.has(seg.id)) {
        errors.push(`${sp}.id duplicate segment id: ${seg.id}`);
      } else {
        seenSegIds.add(seg.id);
      }
      if (!isFiniteNumber(seg.priority) || seg.priority < 0) {
        errors.push(`${sp}.priority must be a finite number >= 0`);
      }
      if (seg.unsigned !== undefined && typeof seg.unsigned !== 'boolean') {
        errors.push(`${sp}.unsigned must be a boolean`);
      }
      if (seg.fallbackUnsigned !== undefined && typeof seg.fallbackUnsigned !== 'boolean') {
        errors.push(`${sp}.fallbackUnsigned must be a boolean`);
      }

      const hasSingleRule = isNonEmptyString(seg.rule);
      const hasRulesArr = Array.isArray(seg.rules) && seg.rules.length > 0;
      if (!hasSingleRule && !hasRulesArr) {
        errors.push(`${sp} must provide either rule+range (Spec_001) or non-empty rules[] (Spec_002)`);
      }
      if (hasSingleRule) {
        if (!VALID_POSE_RULE_NAME_SET.has(seg.rule)) {
          errors.push(`${sp}.rule unknown rule name: ${seg.rule}`);
        }
        validateRangePair(seg.range, `${sp}.range`);
      }
      if (seg.rangesByAngleGroup !== undefined) {
        validateAngleRanges(seg.rangesByAngleGroup, `${sp}.rangesByAngleGroup`);
      }
      validateFallback(seg, sp);

      if (hasRulesArr) {
        for (let j = 0; j < seg.rules.length; j += 1) {
          const sub = seg.rules[j];
          const rp = `${sp}.rules[${j}]`;
          if (!isPlainObject(sub) || !isNonEmptyString(sub.rule)) {
            errors.push(`${rp}.rule must be a non-empty string`);
            continue;
          }
          if (!VALID_POSE_RULE_NAME_SET.has(sub.rule)) {
            errors.push(`${rp}.rule unknown rule name: ${sub.rule}`);
          }
          if (sub.unsigned !== undefined && typeof sub.unsigned !== 'boolean') {
            errors.push(`${rp}.unsigned must be a boolean`);
          }
          if (sub.fallbackUnsigned !== undefined && typeof sub.fallbackUnsigned !== 'boolean') {
            errors.push(`${rp}.fallbackUnsigned must be a boolean`);
          }
          validateRangePair(sub.range, `${rp}.range`);
          if (sub.rangesByAngleGroup !== undefined) {
            validateAngleRanges(sub.rangesByAngleGroup, `${rp}.rangesByAngleGroup`);
          }
          validateFallback(sub, rp);
        }
      }

      if (seg.legModel !== undefined && !LEG_MODELS.includes(seg.legModel)) {
        errors.push(`${sp}.legModel must be one of ${LEG_MODELS.join('|')}`);
      }
      if (seg.occludedJoints !== undefined) {
        checkJointArr(seg.occludedJoints, `${sp}.occludedJoints`);
      }
    }
  }

  return toResult(errors);
}

/** Alias matching calibration docs and unified schema terminology. */
export const validateUnifiedPoseConfig = validatePoseConfig;

/**
 * Validate a full pose catalog (`Array<PoseConfig>` or `{ poses: PoseConfig[] }`)
 * checking per-pose schemas and uniqueness of `pose.id`.
 * @param {unknown} catalog
 * @returns {{ valid: boolean, errors: string[], perPose: Array<{ id: string | null, valid: boolean, errors: string[] }> }}
 */
export function validateUnifiedPoseCatalog(catalog) {
  const poses = Array.isArray(catalog) ? catalog : catalog?.poses;
  if (!Array.isArray(poses)) {
    return { valid: false, errors: ['Catalog must be an array or { poses: [] }'], perPose: [] };
  }
  const allErrors = [];
  const seenPoseIds = new Set();
  const perPose = poses.map((p, i) => {
    const res = validatePoseConfig(p);
    const localErrors = [...res.errors];
    if (isNonEmptyString(p?.id)) {
      if (seenPoseIds.has(p.id)) {
        localErrors.push(`duplicate pose id: ${p.id}`);
      } else {
        seenPoseIds.add(p.id);
      }
    }
    localErrors.forEach((e) => allErrors.push(`poses[${i}] (${p?.id || '?'}): ${e}`));
    return { id: p?.id || null, valid: localErrors.length === 0, errors: localErrors };
  });
  return { valid: allErrors.length === 0, errors: allErrors, perPose };
}

/**
 * Validates Schema 14.5b — PoseFeedbackState (including optional M4 additive fields).
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validatePoseFeedbackState(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['PoseFeedbackState must be an object']);
  }

  if (typeof obj.enabled !== 'boolean') {
    errors.push('enabled must be a boolean');
  }
  if (typeof obj.fallbackStatic !== 'boolean') {
    errors.push('fallbackStatic must be a boolean');
  }
  if (obj.selectedPoseId !== null && !isNonEmptyString(obj.selectedPoseId)) {
    errors.push('selectedPoseId must be null or a non-empty string');
  }

  if (!isPlainObject(obj.renderTransform)) {
    errors.push('renderTransform must be an object');
  } else {
    const rt = obj.renderTransform;
    if (!isFiniteNumber(rt.xNorm)) {
      errors.push('renderTransform.xNorm must be a finite number');
    }
    if (!isFiniteNumber(rt.yNorm)) {
      errors.push('renderTransform.yNorm must be a finite number');
    }
    if (!isFiniteNumber(rt.scale) || rt.scale <= 0) {
      errors.push('renderTransform.scale must be a finite number > 0');
    }
    if (typeof rt.mirrorX !== 'boolean') {
      errors.push('renderTransform.mirrorX must be a boolean');
    }
  }

  if (obj.activeSegmentId !== null && !SEGMENT_IDS.includes(obj.activeSegmentId)) {
    errors.push(`activeSegmentId must be null or one of ${SEGMENT_IDS.join('|')}`);
  }
  checkEnumArray(errors, obj.lockedSegmentIds, SEGMENT_IDS, 'lockedSegmentIds');
  if (typeof obj.isPoseLocked !== 'boolean') {
    errors.push('isPoseLocked must be a boolean');
  }

  if (obj.segmentRenderStates !== undefined) {
    if (!isPlainObject(obj.segmentRenderStates)) {
      errors.push('segmentRenderStates must be an object');
    } else {
      for (const [k, v] of Object.entries(obj.segmentRenderStates)) {
        if (!SEGMENT_IDS.includes(k)) {
          errors.push(`segmentRenderStates.${k} is not a valid segment ID`);
        } else if (!SEGMENT_RENDER_STATES.includes(v)) {
          errors.push(`segmentRenderStates.${k} must be one of ${SEGMENT_RENDER_STATES.join('|')}`);
        }
      }
    }
  }
  if (obj.occludedSegmentIds !== undefined) {
    checkEnumArray(errors, obj.occludedSegmentIds, SEGMENT_IDS, 'occludedSegmentIds');
  }
  if (obj.fallbackUsedSegments !== undefined) {
    checkEnumArray(errors, obj.fallbackUsedSegments, SEGMENT_IDS, 'fallbackUsedSegments');
  }
  if (obj.legStatus !== undefined && !LEG_STATUSES.includes(obj.legStatus)) {
    errors.push(`legStatus must be one of ${LEG_STATUSES.join('|')}`);
  }
  if (obj.kneeCutJoints !== undefined) {
    checkStringArray(errors, obj.kneeCutJoints, 'kneeCutJoints');
  }
  if (obj.exemptedLegJoints !== undefined) {
    checkStringArray(errors, obj.exemptedLegJoints, 'exemptedLegJoints');
  }
  if (obj.frameScale !== undefined && obj.frameScale !== null && !FRAME_SCALES.includes(obj.frameScale)) {
    errors.push(`frameScale must be null or one of ${FRAME_SCALES.join('|')}`);
  }
  if (obj.postureBase !== undefined && obj.postureBase !== null && !POSTURE_BASES.includes(obj.postureBase)) {
    errors.push(`postureBase must be null or one of ${POSTURE_BASES.join('|')}`);
  }

  return toResult(errors);
}

/**
 * Sanity-checks required top-level sections and core values of public/config.json.
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validateConfig(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['config must be an object']);
  }

  const requiredSections = [
    'camera',
    'horizon',
    'imu',
    'loop',
    'aspectRatios',
    'defaultAspectRatioId',
    'lighting',
    'geometry',
    'sceneSegmentation',
    'subjects',
    'scoring',
    'modes',
    'pose',
  ];

  for (const key of requiredSections) {
    if (!(key in obj)) {
      errors.push(`missing required section: ${key}`);
    }
  }

  if (isPlainObject(obj.camera)) {
    const c = obj.camera;
    for (const k of [
      'idealWidth',
      'idealHeight',
      'analysisWidth',
      'analysisHeight',
      'subjectMaxDim',
      'sampleWidth',
      'sampleHeight',
    ]) {
      if (!isFiniteNumber(c[k]) || c[k] <= 0) {
        errors.push(`camera.${k} must be a finite number > 0`);
      }
    }
    if (!isNonEmptyString(c.defaultFacingMode)) {
      errors.push('camera.defaultFacingMode must be a non-empty string');
    }
    if (!Array.isArray(c.zoomLevels) || c.zoomLevels.length === 0) {
      errors.push('camera.zoomLevels must be a non-empty array');
    } else if (!c.zoomLevels.every((z) => isFiniteNumber(z) && z > 0)) {
      errors.push('camera.zoomLevels entries must be finite numbers > 0');
    }
    if (!isFiniteNumber(c.jpegQuality) || c.jpegQuality <= 0 || c.jpegQuality > 1) {
      errors.push('camera.jpegQuality must be in (0, 1]');
    }
    if (typeof c.enableWakeLock !== 'boolean') {
      errors.push('camera.enableWakeLock must be a boolean');
    }
    if (!isFiniteNumber(c.aspectMatchEpsilon) || c.aspectMatchEpsilon < 0) {
      errors.push('camera.aspectMatchEpsilon must be a finite number >= 0');
    }
    if (!isFiniteNumber(c.singleIspRetryDelayMs) || c.singleIspRetryDelayMs < 0) {
      errors.push('camera.singleIspRetryDelayMs must be a finite number >= 0');
    }
  } else if ('camera' in obj) {
    errors.push('camera must be an object');
  }

  if (isPlainObject(obj.horizon)) {
    const h = obj.horizon;
    if (!isFiniteNumber(h.levelEnterDeg) || h.levelEnterDeg < 0) {
      errors.push('horizon.levelEnterDeg must be >= 0');
    }
    if (!isFiniteNumber(h.levelExitDeg) || h.levelExitDeg < h.levelEnterDeg) {
      errors.push('horizon.levelExitDeg must be >= horizon.levelEnterDeg');
    }
    if (!isFiniteNumber(h.fadeStartDeg) || h.fadeStartDeg < 0) {
      errors.push('horizon.fadeStartDeg must be >= 0');
    }
    if (!isFiniteNumber(h.hideDeg) || h.hideDeg <= h.fadeStartDeg) {
      errors.push('horizon.hideDeg must be > horizon.fadeStartDeg');
    }
    if (!isFiniteNumber(h.imuSmoothing) || h.imuSmoothing <= 0 || h.imuSmoothing > 1) {
      errors.push('horizon.imuSmoothing must be in (0, 1]');
    }
  } else if ('horizon' in obj) {
    errors.push('horizon must be an object');
  }

  if (isPlainObject(obj.imu)) {
    const imu = obj.imu;
    if (!isFiniteNumber(imu.angleLowPitchMaxDeg)) {
      errors.push('imu.angleLowPitchMaxDeg must be a finite number');
    }
    if (!isFiniteNumber(imu.angleHighPitchMinDeg)) {
      errors.push('imu.angleHighPitchMinDeg must be a finite number');
    }
    if (
      isFiniteNumber(imu.angleLowPitchMaxDeg) &&
      isFiniteNumber(imu.angleHighPitchMinDeg) &&
      imu.angleLowPitchMaxDeg > imu.angleHighPitchMinDeg
    ) {
      errors.push('imu.angleLowPitchMaxDeg must be <= imu.angleHighPitchMinDeg');
    }
    for (const k of ['shakeWindowMs', 'shakeAccelScale', 'shakeGyroScale']) {
      if (!isFiniteNumber(imu[k]) || imu[k] <= 0) {
        errors.push(`imu.${k} must be a finite number > 0`);
      }
    }
    for (const k of ['shakeAccelWeight', 'shakeGyroWeight', 'shakeSteadyMax', 'steadyDurationMs']) {
      if (!isFiniteNumber(imu[k]) || imu[k] < 0) {
        errors.push(`imu.${k} must be a finite number >= 0`);
      }
    }
  } else if ('imu' in obj) {
    errors.push('imu must be an object');
  }

  if (isPlainObject(obj.loop)) {
    if (!isFiniteNumber(obj.loop.analysisIntervalMs) || obj.loop.analysisIntervalMs <= 0) {
      errors.push('loop.analysisIntervalMs must be a finite number > 0');
    }
  } else if ('loop' in obj) {
    errors.push('loop must be an object');
  }

  const ratioIds = new Set();
  if (!Array.isArray(obj.aspectRatios) || obj.aspectRatios.length === 0) {
    if ('aspectRatios' in obj) {
      errors.push('aspectRatios must be a non-empty array');
    }
  } else {
    for (let i = 0; i < obj.aspectRatios.length; i += 1) {
      const ar = obj.aspectRatios[i];
      if (!isPlainObject(ar)) {
        errors.push(`aspectRatios[${i}] must be an object`);
        continue;
      }
      if (!isNonEmptyString(ar.id)) {
        errors.push(`aspectRatios[${i}].id must be a non-empty string`);
      } else {
        ratioIds.add(ar.id);
      }
      if (!isNonEmptyString(ar.label)) {
        errors.push(`aspectRatios[${i}].label must be a non-empty string`);
      }
      if (!isFiniteNumber(ar.ratio) || ar.ratio <= 0) {
        errors.push(`aspectRatios[${i}].ratio must be a finite number > 0`);
      }
    }
  }

  if ('defaultAspectRatioId' in obj) {
    if (!isNonEmptyString(obj.defaultAspectRatioId)) {
      errors.push('defaultAspectRatioId must be a non-empty string');
    } else if (ratioIds.size > 0 && !ratioIds.has(obj.defaultAspectRatioId)) {
      errors.push('defaultAspectRatioId must match one of aspectRatios[].id');
    }
  }

  if (isPlainObject(obj.lighting)) {
    const l = obj.lighting;
    if (!isFiniteNumber(l.backlightPenaltyScale) || l.backlightPenaltyScale <= 0 || l.backlightPenaltyScale > 1) {
      errors.push('lighting.backlightPenaltyScale must be in (0, 1]');
    }
  } else if ('lighting' in obj) {
    errors.push('lighting must be an object');
  }

  if (isPlainObject(obj.geometry)) {
    const g = obj.geometry;
    if (!isFiniteNumber(g.maxCandidateLineAngleDeg) || g.maxCandidateLineAngleDeg <= 0) {
      errors.push('geometry.maxCandidateLineAngleDeg must be a finite number > 0');
    }
    if (!Number.isInteger(g.numColsMin) || g.numColsMin < 2) {
      errors.push('geometry.numColsMin must be an integer >= 2');
    }
    if (
      !Number.isInteger(g.numColsMax) ||
      (Number.isInteger(g.numColsMin) && g.numColsMax < g.numColsMin)
    ) {
      errors.push('geometry.numColsMax must be an integer >= geometry.numColsMin');
    }
    if (!isFiniteNumber(g.numColsDiv) || g.numColsDiv <= 0) {
      errors.push('geometry.numColsDiv must be a finite number > 0');
    }
    if (!Number.isInteger(g.windowMinPx) || g.windowMinPx < 1) {
      errors.push('geometry.windowMinPx must be an integer >= 1');
    }
    if (!isFiniteNumber(g.windowHeightRatio) || g.windowHeightRatio <= 0 || g.windowHeightRatio >= 0.5) {
      errors.push('geometry.windowHeightRatio must be in (0, 0.5)');
    }
    if (!isFiniteNumber(g.marginTopRatio) || g.marginTopRatio < 0 || g.marginTopRatio >= 1) {
      errors.push('geometry.marginTopRatio must be in [0, 1)');
    }
    if (
      !isFiniteNumber(g.marginBottomRatio) ||
      g.marginBottomRatio > 1 ||
      (isFiniteNumber(g.marginTopRatio) && g.marginBottomRatio <= g.marginTopRatio)
    ) {
      errors.push('geometry.marginBottomRatio must be in (geometry.marginTopRatio, 1]');
    }
    if (!isFiniteNumber(g.inlierTolPx) || g.inlierTolPx <= 0) {
      errors.push('geometry.inlierTolPx must be a finite number > 0');
    }
    if (!isFiniteNumber(g.inlierTolYMin) || g.inlierTolYMin <= 0) {
      errors.push('geometry.inlierTolYMin must be a finite number > 0');
    }
    if (!isFiniteNumber(g.minPairSpanX) || g.minPairSpanX <= 0 || g.minPairSpanX >= 1) {
      errors.push('geometry.minPairSpanX must be in (0, 1)');
    }
    if (!isFiniteNumber(g.inlierScoreWeight) || g.inlierScoreWeight <= 0) {
      errors.push('geometry.inlierScoreWeight must be a finite number > 0');
    }
    if (!isFiniteNumber(g.strengthSaturationMult) || g.strengthSaturationMult <= 0) {
      errors.push('geometry.strengthSaturationMult must be a finite number > 0');
    }
    if (!isFiniteNumber(g.visualImuMaxRollDiffDeg) || g.visualImuMaxRollDiffDeg <= 0) {
      errors.push('geometry.visualImuMaxRollDiffDeg must be a finite number > 0');
    }
    if (!isPlainObject(g.confidenceWeights)) {
      errors.push('geometry.confidenceWeights must be an object');
    } else {
      const cw = g.confidenceWeights;
      const cwKeys = ['consistency', 'strength', 'fitQuality'];
      let sum = 0;
      let allValid = true;
      for (const k of cwKeys) {
        if (!isFiniteNumber(cw[k]) || cw[k] < 0) {
          errors.push(`geometry.confidenceWeights.${k} must be a finite number >= 0`);
          allValid = false;
        } else {
          sum += cw[k];
        }
      }
      if (allValid && sum <= 0) {
        errors.push('geometry.confidenceWeights sum must be > 0');
      }
    }
  } else if ('geometry' in obj) {
    errors.push('geometry must be an object');
  }

  if (isPlainObject(obj.sceneSegmentation)) {
    const ss = obj.sceneSegmentation;
    for (const k of [
      'skyMinHueDeg',
      'skyMaxHueDeg',
      'sunsetWarmMinHueDeg',
      'sunsetWarmMaxHueDeg',
      'sunsetMagentaMinHueDeg',
      'sunsetMagentaMaxHueDeg',
      'waterMinHueDeg',
      'waterMaxHueDeg',
      'reflectedWaterWarmMinHueDeg',
      'reflectedWaterWarmMaxHueDeg',
    ]) {
      if (!inRange(ss[k], 0, 360)) {
        errors.push(`sceneSegmentation.${k} must be in [0, 360]`);
      }
    }
    if (
      inRange(ss.skyMinHueDeg, 0, 360) &&
      inRange(ss.skyMaxHueDeg, 0, 360) &&
      ss.skyMinHueDeg >= ss.skyMaxHueDeg
    ) {
      errors.push('sceneSegmentation.skyMinHueDeg must be < sceneSegmentation.skyMaxHueDeg');
    }
    if (
      inRange(ss.waterMinHueDeg, 0, 360) &&
      inRange(ss.waterMaxHueDeg, 0, 360) &&
      ss.waterMinHueDeg >= ss.waterMaxHueDeg
    ) {
      errors.push('sceneSegmentation.waterMinHueDeg must be < sceneSegmentation.waterMaxHueDeg');
    }
    for (const k of [
      'skyMaxSatBright',
      'skyMinSatBlue',
      'sunsetMinSat',
      'twilightCloudMaxSat',
      'nightSkyMaxSat',
      'nightSkyMaxYRatio',
      'minSkyTypeRatio',
      'waterMinSat',
      'reflectedWaterMinSkyRatio',
      'reflectedWaterMinYRatio',
      'reflectedWaterWarmMinSat',
      'reflectedWaterDayMaxSat',
      'sunMaxAreaRatio',
      'sunBorderMarginX',
      'sunBorderMarginTop',
      'sunMaxYRatio',
      'minSkyRatioForHorizon',
      'maxUrbanVerticalClutter',
      'foregroundDetailMinRatio',
      'minBoundarySpanRatio',
      'boundaryInlierTolY',
      'boundaryJumpMaxY',
      'maxJaggedRatio',
      'skyBarrierTopRatio',
    ]) {
      if (!inRange(ss[k], 0, 1)) {
        errors.push(`sceneSegmentation.${k} must be in [0, 1]`);
      }
    }
    for (const k of [
      'skyMinLumaBright',
      'skyMinLumaBlue',
      'sunsetMinLuma',
      'twilightCloudMinLuma',
      'nightSkyMaxTopLuma',
      'nightSkyMaxBotLuma',
      'nightSkyMaxLuma',
      'skyStepLumaFloor',
      'waterMinLuma',
      'reflectedWaterMinLuma',
      'reflectedWaterDayMinLuma',
      'sunPeakMinLuma',
    ]) {
      if (!inRange(ss[k], 0, 255)) {
        errors.push(`sceneSegmentation.${k} must be in [0, 255]`);
      }
    }
    for (const k of [
      'skyMinTopBotLumaDiff',
      'skyMaxCameraPitchDeg',
      'sunsetMaxLocalGrad',
      'twilightCloudMaxLocalGrad',
      'nightSkyMaxLocalGrad',
      'skySeedMaxGrad',
      'skyStepLumaDropMax',
      'nightSkyStepDiffMax',
      'waterMaxHorizGrad',
      'waterMaxVertGrad',
      'reflectedWaterMaxHorizGrad',
      'reflectedWaterMaxVertGrad',
      'urbanVertGradMin',
      'foregroundEdgeGradMin',
    ]) {
      if (!isFiniteNumber(ss[k]) || ss[k] < 0) {
        errors.push(`sceneSegmentation.${k} must be a finite number >= 0`);
      }
    }
    for (const k of ['skySeedRows', 'sunMinPixels']) {
      if (!Number.isInteger(ss[k]) || ss[k] < 1) {
        errors.push(`sceneSegmentation.${k} must be an integer >= 1`);
      }
    }
  } else if ('sceneSegmentation' in obj) {
    errors.push('sceneSegmentation must be an object');
  }

  if (isPlainObject(obj.subjects)) {
    const s = obj.subjects;
    for (const k of ['wasmBaseUrl', 'poseModelUrl', 'faceModelUrl', 'faceDetectorModelUrl', 'personModelUrl']) {
      if (!isNonEmptyString(s[k])) {
        errors.push(`subjects.${k} must be a non-empty string`);
      }
    }
    if (s.personDetectorDelegate !== 'CPU' && s.personDetectorDelegate !== 'GPU') {
      errors.push('subjects.personDetectorDelegate must be CPU|GPU');
    }
    for (const k of [
      'numPoses',
      'numFaces',
      'maxPersonDetections',
      'crowdCountThreshold',
      'crowdConfirmScans',
      'minValidPoseJoints',
      'personCountWindowSize',
      'countConfirmFrames',
      'dropoutGraceFrames',
      'stateVoteWindowSize',
    ]) {
      if (!Number.isInteger(s[k]) || s[k] < 1) {
        errors.push(`subjects.${k} must be an integer >= 1`);
      }
    }
    for (const k of [
      'minPoseDetectionConfidence',
      'minPosePresenceConfidence',
      'minTrackingConfidence',
      'minFaceDetectionConfidence',
      'minFacePresenceConfidence',
      'minFaceDetectorConfidence',
      'minPersonDetectorConfidence',
      'minFoodDetectorConfidence',
      'personNmsIouMax',
      'foodNmsIouMax',
      'minFoodBoxArea',
      'foodMaxClusterMergeGap',
      'foregroundHeightRatioMin',
      'faceDetectorSuppressionThreshold',
      'minJointVisibility',
      'minPoseBoxJointVisibility',
      'poseNmsIouMax',
      'faceNmsIouMax',
      'minLowerBodyVisibility',
      'minPostureJointVisibility',
      'smoothingAlpha',
    ]) {
      if (!inRange(s[k], 0, 1)) {
        errors.push(`subjects.${k} must be in [0, 1]`);
      }
    }
    for (const k of [
      'personScanIntervalMs',
      'foodScanIntervalMs',
      'landscapePersonScanIntervalMs',
      'poseIntervalMs',
      'faceMeshIntervalMs',
      'faceBoxFallbackHeightRatio',
      'faceBoxFallbackPadXRatio',
      'faceBoxFallbackPadYRatio',
      'minPersonBoxArea',
      'minPersonBoxHeight',
      'poseDuplicateCenterDistMax',
      'minFaceBoxHeight',
      'minFaceBoxWidth',
      'facePoseMatchPadding',
      'minFaceMeshHeight',
      'primaryTrackBonus',
      'primaryTrackMaxDist',
      'primaryJumpResetDist',
      'fullBodyAnatomyHeightMin',
      'closeUpShoulderWidthMin',
      'sittingThighAngleMinDeg',
      'sittingKneeAngleMaxDeg',
      'standingLegTorsoRatioMin',
      'sittingLegTorsoRatioMax',
      'standingFullSpanShoulderRatio',
    ]) {
      if (!isFiniteNumber(s[k]) || s[k] < 0) {
        errors.push(`subjects.${k} must be a finite number >= 0`);
      }
    }
    if (!isFiniteNumber(s.groupEdgeClipMargin) || s.groupEdgeClipMargin < 0 || s.groupEdgeClipMargin >= 0.5) {
      errors.push('subjects.groupEdgeClipMargin must be in [0, 0.5)');
    }
    if (!Array.isArray(s.foodCategories) || s.foodCategories.length === 0) {
      errors.push('subjects.foodCategories must be a non-empty array of non-empty strings');
    } else {
      for (let i = 0; i < s.foodCategories.length; i += 1) {
        if (!isNonEmptyString(s.foodCategories[i])) {
          errors.push(`subjects.foodCategories[${i}] must be a non-empty string`);
        }
      }
    }
    if (!Array.isArray(s.tabletopPropCategories)) {
      errors.push('subjects.tabletopPropCategories must be an array of non-empty strings');
    } else {
      for (let i = 0; i < s.tabletopPropCategories.length; i += 1) {
        if (!isNonEmptyString(s.tabletopPropCategories[i])) {
          errors.push(`subjects.tabletopPropCategories[${i}] must be a non-empty string`);
        }
      }
    }
    if (typeof s.landscapeSkipObjectDetector !== 'boolean') {
      errors.push('subjects.landscapeSkipObjectDetector must be a boolean');
    }
    if (!Number.isInteger(s.foodSalienceBorderPx) || s.foodSalienceBorderPx < 1) {
      errors.push('subjects.foodSalienceBorderPx must be an integer >= 1');
    }
    if (!isFiniteNumber(s.foodSalienceMinColorDist) || s.foodSalienceMinColorDist < 0) {
      errors.push('subjects.foodSalienceMinColorDist must be a finite number >= 0');
    }
    for (const k of [
      'foodSalienceMinPixelRatio',
      'foodSalienceMaxAreaRatio',
      'foodSalienceClipLowPct',
      'foodSalienceClipHighPct',
      'mixedFoodDominantAreaRatio',
      'mixedBgPersonMaxHeight',
      'mixedFoodBottomYMin',
    ]) {
      if (!inRange(s[k], 0, 1)) {
        errors.push(`subjects.${k} must be in [0, 1]`);
      }
    }
    if (
      inRange(s.foodSalienceClipLowPct, 0, 1) &&
      inRange(s.foodSalienceClipHighPct, 0, 1) &&
      s.foodSalienceClipLowPct >= s.foodSalienceClipHighPct
    ) {
      errors.push('subjects.foodSalienceClipLowPct must be < subjects.foodSalienceClipHighPct');
    }
    for (const k of ['landmarkFilterMinCutoff', 'landmarkFilterDCutoff']) {
      if (!isFiniteNumber(s[k]) || s[k] <= 0) {
        errors.push(`subjects.${k} must be a finite number > 0`);
      }
    }
    if (!isFiniteNumber(s.landmarkFilterBeta) || s.landmarkFilterBeta < 0) {
      errors.push('subjects.landmarkFilterBeta must be a finite number >= 0');
    }
    if (!POSTURE_BASES.includes(s.defaultUpperBodyPosture)) {
      errors.push(`subjects.defaultUpperBodyPosture must be one of ${POSTURE_BASES.join('|')}`);
    }
  } else if ('subjects' in obj) {
    errors.push('subjects must be an object');
  }

  if (isPlainObject(obj.scoring)) {
    const sc = obj.scoring;
    if (!inRange(sc.readyScoreThreshold, 0, 1)) {
      errors.push('scoring.readyScoreThreshold must be in [0, 1]');
    }
    if (!DIRECTOR_MODES.includes(sc.defaultMode)) {
      errors.push(`scoring.defaultMode must be one of ${DIRECTOR_MODES.join('|')}`);
    }
    if (!isPlainObject(sc.weights)) {
      errors.push('scoring.weights must be an object');
    } else {
      for (const mode of DIRECTOR_MODES) {
        if (!isPlainObject(sc.weights[mode])) {
          errors.push(`scoring.weights.${mode} must be an object`);
        }
      }
    }
    if (!isPlainObject(sc.guidance)) {
      errors.push('scoring.guidance must be an object');
    } else if (!isFiniteNumber(sc.guidance.guidanceHoldMs) || sc.guidance.guidanceHoldMs < 0) {
      errors.push('scoring.guidance.guidanceHoldMs must be a finite number >= 0');
    }
    if (!isPlainObject(sc.stateLock)) {
      errors.push('scoring.stateLock must be an object');
    } else {
      if (
        !isFiniteNumber(sc.stateLock.toleranceMultiplier) ||
        sc.stateLock.toleranceMultiplier < 1
      ) {
        errors.push('scoring.stateLock.toleranceMultiplier must be >= 1');
      }
      if (!isFiniteNumber(sc.stateLock.poseLockHoldMs) || sc.stateLock.poseLockHoldMs < 0) {
        errors.push('scoring.stateLock.poseLockHoldMs must be >= 0');
      }
      if (
        !isFiniteNumber(sc.stateLock.minAnchorScaleRef) ||
        sc.stateLock.minAnchorScaleRef <= 0 ||
        sc.stateLock.minAnchorScaleRef > 1
      ) {
        errors.push('scoring.stateLock.minAnchorScaleRef must be in (0, 1]');
      }
    }
  } else if ('scoring' in obj) {
    errors.push('scoring must be an object');
  }

  if (isPlainObject(obj.modes)) {
    for (const mode of DIRECTOR_MODES) {
      if (!isPlainObject(obj.modes[mode])) {
        errors.push(`modes.${mode} must be an object`);
      }
    }
    if (
      isPlainObject(obj.modes.general) &&
      (!isFiniteNumber(obj.modes.general.framingDeadZoneRatio) ||
        obj.modes.general.framingDeadZoneRatio < 0)
    ) {
      errors.push('modes.general.framingDeadZoneRatio must be a finite number >= 0');
    }
    if (isPlainObject(obj.modes.portrait)) {
      if (
        !isFiniteNumber(obj.modes.portrait.framingDeadZoneRatio) ||
        obj.modes.portrait.framingDeadZoneRatio < 0
      ) {
        errors.push('modes.portrait.framingDeadZoneRatio must be a finite number >= 0');
      }
      if (
        !isFiniteNumber(obj.modes.portrait.groupEdgeClipMargin) ||
        obj.modes.portrait.groupEdgeClipMargin < 0 ||
        obj.modes.portrait.groupEdgeClipMargin >= 0.5
      ) {
        errors.push('modes.portrait.groupEdgeClipMargin must be in [0, 0.5)');
      }
      if (!inRange(obj.modes.portrait.groupEdgeClipPenalty, 0, 1)) {
        errors.push('modes.portrait.groupEdgeClipPenalty must be in [0, 1]');
      }
    }
    if (isPlainObject(obj.modes.landscape)) {
      if (
        !isFiniteNumber(obj.modes.landscape.horizonDeadZoneRatio) ||
        obj.modes.landscape.horizonDeadZoneRatio < 0
      ) {
        errors.push('modes.landscape.horizonDeadZoneRatio must be a finite number >= 0');
      }
      if (
        !isFiniteNumber(obj.modes.landscape.horizonFalloffMult) ||
        obj.modes.landscape.horizonFalloffMult <= 0
      ) {
        errors.push('modes.landscape.horizonFalloffMult must be a finite number > 0');
      }
      if (!inRange(obj.modes.landscape.skyDominantRatioMin, 0, 1)) {
        errors.push('modes.landscape.skyDominantRatioMin must be in [0, 1]');
      }
      if (
        !isFiniteNumber(obj.modes.landscape.foregroundDetailMin) ||
        obj.modes.landscape.foregroundDetailMin <= 0 ||
        obj.modes.landscape.foregroundDetailMin > 1
      ) {
        errors.push('modes.landscape.foregroundDetailMin must be in (0, 1]');
      }
      if (!inRange(obj.modes.landscape.waterReflectionRatioMin, 0, 1)) {
        errors.push('modes.landscape.waterReflectionRatioMin must be in [0, 1]');
      }
      if (!inRange(obj.modes.landscape.sunPowerPointTolerance, 0, 1)) {
        errors.push('modes.landscape.sunPowerPointTolerance must be in [0, 1]');
      }
      if (!inRange(obj.modes.landscape.horizonAlignTolerance, 0, 1)) {
        errors.push('modes.landscape.horizonAlignTolerance must be in [0, 1]');
      }
    }
    if (isPlainObject(obj.modes.food)) {
      if (
        !isFiniteNumber(obj.modes.food.centerDeadZoneRatio) ||
        obj.modes.food.centerDeadZoneRatio < 0
      ) {
        errors.push('modes.food.centerDeadZoneRatio must be a finite number >= 0');
      }
      if (
        !isFiniteNumber(obj.modes.food.foodMinAreaTarget) ||
        obj.modes.food.foodMinAreaTarget <= 0 ||
        obj.modes.food.foodMinAreaTarget > 1
      ) {
        errors.push('modes.food.foodMinAreaTarget must be in (0, 1]');
      }
      if (
        !isFiniteNumber(obj.modes.food.foodEdgeClipMargin) ||
        obj.modes.food.foodEdgeClipMargin < 0 ||
        obj.modes.food.foodEdgeClipMargin >= 0.5
      ) {
        errors.push('modes.food.foodEdgeClipMargin must be in [0, 0.5)');
      }
    }
  } else if ('modes' in obj) {
    errors.push('modes must be an object');
  }

  if (isPlainObject(obj.pose)) {
    const p = obj.pose;
    if (!inRange(p.minAvgVisibility, 0, 1)) {
      errors.push('pose.minAvgVisibility must be in [0, 1]');
    }
    if (!isFiniteNumber(p.minScale) || p.minScale <= 0) {
      errors.push('pose.minScale must be a finite number > 0');
    }
    if (!isFiniteNumber(p.maxScale) || (isFiniteNumber(p.minScale) && p.maxScale < p.minScale)) {
      errors.push('pose.maxScale must be >= pose.minScale');
    }
    if (!isFiniteNumber(p.nominalShoulderTorsoRatio) || p.nominalShoulderTorsoRatio <= 0) {
      errors.push('pose.nominalShoulderTorsoRatio must be a finite number > 0');
    }
    for (const k of ['segmentExitMarginRatio', 'segmentExitMinDeg', 'stiffShoulderYawMaxDeg', 'stiffArmRaiseMaxDeg', 'stiffElbowStraightMinDeg', 'stiffHipShiftMax', 'idealHeadTiltMaxDeg', 'idealTorsoLeanMaxDeg']) {
      if (!isFiniteNumber(p[k]) || p[k] < 0) {
        errors.push(`pose.${k} must be a finite number >= 0`);
      }
    }
    if (!Number.isInteger(p.segmentUnlockFrames) || p.segmentUnlockFrames < 1) {
      errors.push('pose.segmentUnlockFrames must be an integer >= 1');
    }
    if (!isFiniteNumber(p.deviationMinSpan) || p.deviationMinSpan <= 0) {
      errors.push('pose.deviationMinSpan must be a finite number > 0');
    }
    checkEnumArray(errors, p.rearPriorityOrder, SEGMENT_IDS, 'pose.rearPriorityOrder');
    checkEnumArray(errors, p.frontPriorityOrder, SEGMENT_IDS, 'pose.frontPriorityOrder');
    for (const k of ['idealShoulderYawRange', 'idealArmRaiseRange', 'idealElbowBendRange', 'idealStanceWidthRange', 'idealHipShiftRange']) {
      if (!Array.isArray(p[k]) || p[k].length !== 2 || !p[k].every(isFiniteNumber) || p[k][0] > p[k][1]) {
        errors.push(`pose.${k} must be [min, max] with min <= max`);
      }
    }
    if (!isPlainObject(p.naturalScoreWeights)) {
      errors.push('pose.naturalScoreWeights must be an object');
    } else {
      const nw = p.naturalScoreWeights;
      const nwKeys = ['shoulderAngle', 'armRelaxation', 'headBalance', 'torsoStability', 'lowerBodyBalance'];
      let sum = 0;
      let allValid = true;
      for (const k of nwKeys) {
        if (!isFiniteNumber(nw[k]) || nw[k] < 0) {
          errors.push(`pose.naturalScoreWeights.${k} must be a finite number >= 0`);
          allValid = false;
        } else {
          sum += nw[k];
        }
      }
      if (allValid && sum <= 0) {
        errors.push('pose.naturalScoreWeights sum must be > 0');
      }
    }
  } else if ('pose' in obj) {
    errors.push('pose must be an object');
  }

  // M3 & M4 calibrated config sections/keys (checked whenever present)
  if (isPlainObject(obj.lighting)) {
    const l = obj.lighting;
    if (l.faceBlownOutPixelLuma !== undefined && !inRange(l.faceBlownOutPixelLuma, 0, 255)) {
      errors.push('lighting.faceBlownOutPixelLuma must be in [0, 255]');
    }
    if (l.analysisTargetArea !== undefined && (!Number.isInteger(l.analysisTargetArea) || l.analysisTargetArea < 16)) {
      errors.push('lighting.analysisTargetArea must be an integer >= 16');
    }
    if (l.faceSkinPercentile !== undefined && !inRange(l.faceSkinPercentile, 0, 1)) {
      errors.push('lighting.faceSkinPercentile must be in [0, 1]');
    }
    if (l.ceilingBandRatio !== undefined && (!isFiniteNumber(l.ceilingBandRatio) || l.ceilingBandRatio <= 0 || l.ceilingBandRatio > 1)) {
      errors.push('lighting.ceilingBandRatio must be in (0, 1]');
    }
  }
  if (isPlainObject(obj.geometry)) {
    const g = obj.geometry;
    for (const k of ['indoorHorizonPolicy', 'outdoorHorizonPolicy', 'unknownHorizonPolicy']) {
      if (g[k] !== undefined && !HORIZON_POLICIES.includes(g[k])) {
        errors.push(`geometry.${k} must be one of ${HORIZON_POLICIES.join('|')}`);
      }
    }
    if (g.indoorSceneSuppressVisual !== undefined && typeof g.indoorSceneSuppressVisual !== 'boolean') {
      errors.push('geometry.indoorSceneSuppressVisual must be a boolean');
    }
  }
  if (isPlainObject(obj.sceneSegmentation)) {
    const sc = obj.sceneSegmentation;
    if (sc.indoorCeilingSuppressEnabled !== undefined && typeof sc.indoorCeilingSuppressEnabled !== 'boolean') {
      errors.push('sceneSegmentation.indoorCeilingSuppressEnabled must be a boolean');
    }
    if (sc.indoorCeilingTopRatio !== undefined && (!isFiniteNumber(sc.indoorCeilingTopRatio) || sc.indoorCeilingTopRatio <= 0 || sc.indoorCeilingTopRatio > 1)) {
      errors.push('sceneSegmentation.indoorCeilingTopRatio must be in (0, 1]');
    }
    if (sc.indoorCeilingMinLuma !== undefined && !inRange(sc.indoorCeilingMinLuma, 0, 255)) {
      errors.push('sceneSegmentation.indoorCeilingMinLuma must be in [0, 255]');
    }
    for (const k of ['indoorCeilingMaxSat', 'indoorCeilingMinBrightFrac']) {
      if (sc[k] !== undefined && !inRange(sc[k], 0, 1)) {
        errors.push(`sceneSegmentation.${k} must be in [0, 1]`);
      }
    }
    if (sc.indoorCeilingMaxStd !== undefined && (!isFiniteNumber(sc.indoorCeilingMaxStd) || sc.indoorCeilingMaxStd < 0)) {
      errors.push('sceneSegmentation.indoorCeilingMaxStd must be a finite number >= 0');
    }
  }
  if (isPlainObject(obj.subjects)) {
    const s = obj.subjects;
    if (s.visibilityMode !== undefined && !VISIBILITY_MODES.includes(s.visibilityMode)) {
      errors.push(`subjects.visibilityMode must be one of ${VISIBILITY_MODES.join('|')}`);
    }
    for (const k of ['minJointPresence', 'minLowerBodyPresence', 'minFootPresentPresence', 'poseDuplicateTorsoRatioMax']) {
      if (s[k] !== undefined && !inRange(s[k], 0, 1)) {
        errors.push(`subjects.${k} must be in [0, 1]`);
      }
    }
    if (s.outOfFrameMargin !== undefined && (!isFiniteNumber(s.outOfFrameMargin) || s.outOfFrameMargin < 0)) {
      errors.push('subjects.outOfFrameMargin must be a finite number >= 0');
    }
    if (s.postureWeights !== undefined) {
      if (!isPlainObject(s.postureWeights)) {
        errors.push('subjects.postureWeights must be an object');
      } else {
        for (const [k, v] of Object.entries(s.postureWeights)) {
          if (!isFiniteNumber(v) || v < 0) {
            errors.push(`subjects.postureWeights.${k} must be a finite number >= 0`);
          }
        }
      }
    }
  }
  if (isPlainObject(obj.scoring) && obj.scoring.portrait !== undefined) {
    if (!isPlainObject(obj.scoring.portrait)) {
      errors.push('scoring.portrait must be an object');
    } else {
      const sp = obj.scoring.portrait;
      if (sp.kneeCutPenalty !== undefined && !inRange(sp.kneeCutPenalty, 0, 1)) {
        errors.push('scoring.portrait.kneeCutPenalty must be in [0, 1]');
      }
      if (sp.exemptLegsOnUpperBodyScales !== undefined) {
        checkEnumArray(
          errors,
          sp.exemptLegsOnUpperBodyScales,
          FRAME_SCALES,
          'scoring.portrait.exemptLegsOnUpperBodyScales'
        );
      }
    }
  }
  if (isPlainObject(obj.pose)) {
    const p = obj.pose;
    if (p.legModel !== undefined && !LEG_MODELS.includes(p.legModel)) {
      errors.push(`pose.legModel must be one of ${LEG_MODELS.join('|')}`);
    }
    if (p.footRef !== undefined) {
      if (!isPlainObject(p.footRef)) {
        errors.push('pose.footRef must be an object');
      } else {
        if (p.footRef.policy !== undefined && !FOOT_REF_POLICIES.includes(p.footRef.policy)) {
          errors.push(`pose.footRef.policy must be one of ${FOOT_REF_POLICIES.join('|')}`);
        }
        if (p.footRef.preferredOrder !== undefined) {
          checkEnumArray(errors, p.footRef.preferredOrder, ['foot_index', 'heel', 'ankle'], 'pose.footRef.preferredOrder');
        }
      }
    }
    if (p.kneeHeightDiff !== undefined) {
      if (!isPlainObject(p.kneeHeightDiff)) {
        errors.push('pose.kneeHeightDiff must be an object');
      } else if (p.kneeHeightDiff.normMethod !== undefined && !KNEE_DIFF_NORM_METHODS.includes(p.kneeHeightDiff.normMethod)) {
        errors.push(`pose.kneeHeightDiff.normMethod must be one of ${KNEE_DIFF_NORM_METHODS.join('|')}`);
      }
    }
    if (p.occlusion !== undefined && !isPlainObject(p.occlusion)) {
      errors.push('pose.occlusion must be an object');
    }
    if (p.legCrossing !== undefined && !isPlainObject(p.legCrossing)) {
      errors.push('pose.legCrossing must be an object');
    }
    if (p.renderStates !== undefined && !isPlainObject(p.renderStates)) {
      errors.push('pose.renderStates must be an object');
    }
  }

  return toResult(errors);
}

/**
 * Sanity-checks public/rules/video-rules.json structure.
 * @param {unknown} obj
 * @returns {ValidationResult}
 */
export function validateVideoRules(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return toResult(['videoRules must be an object']);
  }

  if (!isNonEmptyString(obj.version) && (!isFiniteNumber(obj.version) || obj.version < 0)) {
    errors.push('version must be a non-empty string or finite number >= 0');
  }

  if (!Array.isArray(obj.rules)) {
    errors.push('rules must be an array');
    return toResult(errors);
  }

  for (let i = 0; i < obj.rules.length; i += 1) {
    const rule = obj.rules[i];
    if (!isPlainObject(rule)) {
      errors.push(`rules[${i}] must be an object`);
      continue;
    }
    for (const k of ['id', 'source', 'category', 'metric', 'condition']) {
      if (!isNonEmptyString(rule[k])) {
        errors.push(`rules[${i}].${k} must be a non-empty string`);
      }
    }
    const t = rule.threshold;
    const validThreshold =
      isFiniteNumber(t) ||
      (Array.isArray(t) && t.length > 0 && t.every(isFiniteNumber)) ||
      isNonEmptyString(t) ||
      typeof t === 'boolean' ||
      isPlainObject(t);
    if (!validThreshold) {
      errors.push(`rules[${i}].threshold must be a finite number, number array, string, boolean, or object`);
    }
    if (typeof rule.conflictFlag !== 'boolean') {
      errors.push(`rules[${i}].conflictFlag must be a boolean`);
    }
  }

  return toResult(errors);
}
