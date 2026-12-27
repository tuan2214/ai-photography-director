/**
 * Layer 5 — Minimalist Camera UI & Controls (Spec §6).
 *
 * Keeps the viewfinder airy and uncluttered:
 * - Single guidance pill during ADJUST_FRAME; strictly hidden (100% text-free) in POSE_GUIDANCE/POSE_LOCKED.
 * - Quick pose cycling (buttons + horizontal swipe on viewfinder) without breaking Layer 3 stateLock.
 * - Clean toggles: Mode, Grid, Hide Guidance, Accept Backlight, Debug panel (collapsed by default), Blind Test.
 * - Supports external USB-C camera switching when multiple video inputs exist.
 */

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtOptDeg(value) {
  return Number.isFinite(value) ? `${value.toFixed(0)}°` : '—';
}

export function createControlsUI({ rootEl, uiConfig }) {
  let currentUiConfig = uiConfig;
  rootEl.innerHTML = `
    <main id="start-screen" class="start-screen">
      <div class="start-badge">Web PWA · Edge AI</div>
      <h1 class="title">AI Photography Director</h1>
      <p class="start-subtitle">Đạo diễn bố cục, ánh sáng &amp; dáng chụp 2D trực tiếp trên trình duyệt</p>
      <button id="start-btn" class="start-btn" type="button">Bắt đầu</button>
      <div id="status" class="status" aria-live="polite"></div>
    </main>

    <section id="camera-stage" class="camera-stage" hidden>
      <div id="viewport-frame" class="viewport-frame">
        <video id="camera-video" class="camera-video" autoplay playsinline muted></video>
        <canvas id="overlay-canvas" class="overlay-canvas"></canvas>
      </div>

      <header class="top-bar">
        <div class="top-bar-scroll">
          <button id="mode-btn" class="pill-btn is-mode" type="button">Chung</button>
          <button id="grid-btn" class="pill-btn is-active" type="button" aria-pressed="true">Lưới</button>
          <button id="guidance-toggle-btn" class="pill-btn" type="button" aria-pressed="false">Ẩn chỉ dẫn</button>
          <button id="backlight-btn" class="pill-btn" type="button" aria-pressed="false">Ngược sáng</button>
          <button id="debug-btn" class="pill-btn" type="button" aria-pressed="false">Debug</button>
          <button id="blind-test-btn" class="pill-btn pill-accent" type="button">Blind Test</button>
        </div>
        <div id="status-pill" class="status-pill" hidden>Sẵn sàng</div>
        <button id="update-banner" class="update-banner" type="button" hidden>
          Có bản mới, bấm để tải
        </button>
        <button id="update-banner" class="update-banner" type="button" hidden>
          Có bản mới, bấm để tải
        </button>
      </header>

      <aside id="debug-panel" class="debug-panel" aria-live="polite" hidden>Đang đọc thông số...</aside>

      <div id="guidance-pill" class="guidance-pill" role="status" aria-live="polite" hidden>
        <span id="guidance-dot" class="guidance-dot" hidden></span>
        <span id="guidance-text" class="guidance-text"></span>
        <span id="guidance-reason" class="guidance-reason"></span>
      </div>

      <div id="pose-strip" class="pose-strip" hidden>
        <button id="pose-toggle-btn" class="pill-btn" type="button" aria-pressed="false">Dáng 2D</button>
        <button id="pose-prev-btn" class="icon-pill-btn" type="button" aria-label="Dáng trước" hidden>‹</button>
        <button id="pose-next-btn" class="icon-pill-btn" type="button" aria-label="Dáng tiếp" hidden>›</button>
        <button id="cam-pose-mode-btn" class="pill-btn" type="button" hidden>Cầm tay</button>
      </div>

      <footer class="controls-bar">
        <div class="controls-left">
          <div id="ratio-group" class="ratio-group" role="group" aria-label="Tỉ lệ khung hình"></div>
        </div>
        <button id="capture-btn" class="capture-btn" type="button" aria-label="Chụp ảnh">
          <span class="capture-btn-inner"></span>
        </button>
        <div class="action-group">
          <button id="source-btn" class="pill-btn" type="button" hidden aria-label="Đổi nguồn camera">USB</button>
          <button id="zoom-btn" class="pill-btn" type="button">1×</button>
          <button id="flip-btn" class="pill-btn" type="button">Lật cam</button>
        </div>
      </footer>
    </section>
  `;

  const el = {
    startScreen: rootEl.querySelector('#start-screen'),
    startBtn: rootEl.querySelector('#start-btn'),
    statusEl: rootEl.querySelector('#status'),
    cameraStage: rootEl.querySelector('#camera-stage'),
    viewportFrame: rootEl.querySelector('#viewport-frame'),
    videoEl: rootEl.querySelector('#camera-video'),
    canvasEl: rootEl.querySelector('#overlay-canvas'),
    modeBtn: rootEl.querySelector('#mode-btn'),
    gridBtn: rootEl.querySelector('#grid-btn'),
    guidanceToggleBtn: rootEl.querySelector('#guidance-toggle-btn'),
    backlightBtn: rootEl.querySelector('#backlight-btn'),
    debugBtn: rootEl.querySelector('#debug-btn'),
    blindTestBtn: rootEl.querySelector('#blind-test-btn'),
    updateBanner: rootEl.querySelector('#update-banner'),
    debugPanel: rootEl.querySelector('#debug-panel'),
    statusPill: rootEl.querySelector('#status-pill'),
    guidancePill: rootEl.querySelector('#guidance-pill'),
    guidanceDot: rootEl.querySelector('#guidance-dot'),
    guidanceText: rootEl.querySelector('#guidance-text'),
    guidanceReason: rootEl.querySelector('#guidance-reason'),
    poseStrip: rootEl.querySelector('#pose-strip'),
    poseToggleBtn: rootEl.querySelector('#pose-toggle-btn'),
    posePrevBtn: rootEl.querySelector('#pose-prev-btn'),
    poseNextBtn: rootEl.querySelector('#pose-next-btn'),
    camPoseModeBtn: rootEl.querySelector('#cam-pose-mode-btn'),
    ratioGroup: rootEl.querySelector('#ratio-group'),
    captureBtn: rootEl.querySelector('#capture-btn'),
    sourceBtn: rootEl.querySelector('#source-btn'),
    zoomBtn: rootEl.querySelector('#zoom-btn'),
    flipBtn: rootEl.querySelector('#flip-btn'),
  };

  function setStatus(lines) {
    el.statusEl.innerHTML = (lines || []).map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  }

  function showCameraStage() {
    el.startScreen.hidden = true;
    el.cameraStage.hidden = false;
  }

  function renderRatioButtons(aspectRatios, activeRatioId, onSelect) {
    el.ratioGroup.innerHTML = '';
    for (const item of aspectRatios || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill-btn ratio-btn${item.id === activeRatioId ? ' is-active' : ''}`;
      btn.textContent = item.label;
      btn.addEventListener('click', () => onSelect(item.id));
      el.ratioGroup.appendChild(btn);
    }
  }

  function updateToggleButton(btn, active, label) {
    btn.classList.toggle('is-active', Boolean(active));
    btn.setAttribute('aria-pressed', String(Boolean(active)));
    if (label !== undefined) {
      btn.textContent = label;
    }
  }

  function updateGuidancePill(snapshot, uiState) {
    if (uiState.guidanceHidden || !snapshot?.evaluation) {
      el.guidancePill.hidden = true;
      return;
    }

    const { evaluation, poseFeedback } = snapshot;
    const isTextFreePosePhase =
      Boolean(poseFeedback?.enabled) &&
      (evaluation.phase === 'POSE_GUIDANCE' || evaluation.phase === 'POSE_LOCKED');

    // Spec §6: 100% text-free viewfinder during 2D pose guidance
    if (isTextFreePosePhase) {
      el.guidancePill.hidden = true;
      return;
    }

    if (evaluation.frameReady && evaluation.phase === 'READY_TO_SHOOT') {
      el.guidancePill.hidden = false;
      el.guidancePill.classList.add('is-ready');
      el.guidanceDot.hidden = false;
      el.guidanceText.textContent = 'Sẵn sàng chụp';
      el.guidanceReason.textContent = '';
      return;
    }

    if (evaluation.activeGuidance) {
      el.guidancePill.hidden = false;
      el.guidancePill.classList.remove('is-ready');
      el.guidanceDot.hidden = true;
      el.guidanceText.textContent = evaluation.activeGuidance.message;
      el.guidanceReason.textContent = evaluation.activeGuidance.reason || '';
      return;
    }

    el.guidancePill.hidden = true;
  }

  function fmtSkyLabel(skyType) {
    const map = { day: 'Ngày', sunset: 'Hoàng hôn', night: 'Đêm', none: 'Không' };
    return map[String(skyType)] || 'Không';
  }

  function fmtSceneContext(sceneContext) {
    const map = {
      general: 'Trung tính',
      landscape_outdoor: 'Phong cảnh ngoài trời',
      person_solo: 'Một người',
      person_group: 'Nhóm người',
      food_only: 'Chỉ món ăn',
      food_with_diner_bg: 'Món ăn + nền quán',
      person_with_food: 'Người + món ăn',
    };
    return map[String(sceneContext)] || String(sceneContext);
  }

  function updateStatusPill(snapshot) {
    if (!snapshot) {
      el.statusPill.hidden = true;
      return;
    }
    const { evaluation } = snapshot;
    const ready = Boolean(
      evaluation &&
        evaluation.frameReady &&
        (evaluation.phase === 'READY_TO_SHOOT' || evaluation.phase === 'POSE_LOCKED')
    );
    if (ready) {
      el.statusPill.hidden = false;
      el.statusPill.textContent = 'Sẵn sàng';
      el.statusPill.className = 'status-pill is-ready';
    } else {
      el.statusPill.hidden = true;
    }
  }

  function updateDebugPanel(snapshot, core, notes = {}) {
    if (el.debugPanel.hidden || !snapshot) return;
    const config = core.getConfig();
    const { perception, evaluation, poseFeedback, poseMetrics, metrics, state } = snapshot;
    const cam = state.cameraState;
    const imu = state.imuState;

    const videoRes =
      cam?.videoWidth && cam?.videoHeight ? `${cam.videoWidth} × ${cam.videoHeight}` : '—';
    const fps = cam?.trackFps ? `${Math.round(cam.trackFps)} fps` : '—';
    const maxCaps =
      cam?.capsMaxWidth && cam?.capsMaxHeight
        ? `${cam.capsMaxWidth} × ${cam.capsMaxHeight}`
        : 'N/A';

    const imuLine = imu?.hasImu
      ? `IMU Roll: <strong>${imu.smoothRollDeg.toFixed(1)}°</strong> ${imu.isLevelLocked ? '(Đạt ✓)' : '(Nghiêng)'} | Pitch: ${imu.pitchDeg.toFixed(1)}° (${escapeHtml(
          imu.cameraAngleGroup === 'Urban' ? 'Rối nhà/cột' : imu.cameraAngleGroup
        )}) | Shake: ${imu.shakeScore.toFixed(2)}`
      : 'IMU: không có cảm biến thật (desktop)';

    const sceneDiag = perception?.sceneDiagnostics;
    const skyLabel = sceneDiag ? fmtSkyLabel(sceneDiag.skyType) : '—';
    const sceneLabel = sceneDiag ? fmtSceneContext(sceneDiag.sceneContext) : '—';
    const foodLabel = sceneDiag && sceneDiag.foodBoxNorm ? 'Có' : '—';

    const targetHz = config ? Math.round(1000 / config.loop.analysisIntervalMs) : 5;
    const perfLine = `Vẽ: <strong>${metrics.renderFps} FPS</strong> | Phân tích: ${metrics.lastAnalysisMs.toFixed(1)} ms (${targetHz} Hz, #${metrics.analysisCount})`;

    const lines = [
      `<div>Cam: <strong>${escapeHtml(cam?.cameraFacing ?? '—')}</strong> | mirrorX: ${cam?.isMirrored ?? false} | resetSeq: #${cam?.cameraResetSeq ?? 0}</div>`,
      `<div>Tỉ lệ: <strong>${escapeHtml(cam?.aspectRatio ?? '—')}</strong> | Zoom: ${cam?.zoomFactor ?? 1}× (${escapeHtml(cam?.zoomMode ?? 'css')})</div>`,
      `<div>Res: <strong>${videoRes}</strong> (${fps}) | Max: ${maxCaps}</div>`,
      `<div>${imuLine}</div>`,
      `<div>Trời: <strong>${escapeHtml(skyLabel)}</strong> | Bối cảnh: <strong>${escapeHtml(
        sceneLabel
      )}</strong> | Món ăn: ${escapeHtml(foodLabel)}</div>`,
      `<div>${perfLine}</div>`,
    ];

    if (perception) {
      const l = perception.lighting;
      const g = perception.geometry;
      const s = perception.subjects;
      const diag = state.subjectDiagnostics;
      const crowdTag = diag?.isCrowd ? ' (đông)' : '';
      const rawDetail = diag
        ? ` (Det:${diag.rawDetCount ?? 0}/F:${diag.rawFaceCount ?? 0}/Bg:${diag.backgroundCount ?? 0})`
        : '';
      lines.push(
        `<div>Luma: <strong>${l.frameMeanLuma.toFixed(0)}</strong> | Over: ${l.overexposedPct.toFixed(1)}% | Backlit: ${l.backlitDiff.toFixed(0)} | FaceBlown: ${l.isFaceBlownOut}</div>`
      );
      lines.push(
        `<div>Horizon: <strong>${g.horizonDeg.toFixed(1)}°</strong> (${escapeHtml(g.horizonSource)}) | Steady: ${g.isSteady} (${Math.round(g.steadyDurationMs ?? 0)}ms)</div>`
      );
      lines.push(
        `<div>Person: <strong>${s.personCount}</strong>${crowdTag}${rawDetail} | ${escapeHtml(s.frameScale ?? '—')}/${escapeHtml(s.postureBase ?? '—')} | Vis: ${s.avgVisibility.toFixed(2)} | MP: ${escapeHtml(state.subjectDetectorStatus)}</div>`
      );
    } else {
      lines.push(`<div>MP: ${escapeHtml(state.subjectDetectorStatus)}</div>`);
    }

    if (poseMetrics) {
      const q = poseMetrics.postureQuality;
      lines.push(
        `<div>PoseMetrics: Score <strong>${q.naturalPoseScore.toFixed(2)}</strong> | Yaw ${fmtOptDeg(poseMetrics.shoulderYawDeg)} | Tilt ${fmtOptDeg(poseMetrics.headTiltDeg)} | Lean ${fmtOptDeg(poseMetrics.torsoLeanDeg)} | Elb ${fmtOptDeg(poseMetrics.leftElbowAngleDeg)}/${fmtOptDeg(poseMetrics.rightElbowAngleDeg)} | Stiff:${q.isStiffFrontOn}</div>`
      );
    }

    if (evaluation) {
      const guidance = evaluation.activeGuidance ? escapeHtml(evaluation.activeGuidance.message) : '—';
      lines.push(
        `<div>Mode: <strong>${escapeHtml(evaluation.mode)}</strong> | ${escapeHtml(evaluation.phase)} | Score: ${evaluation.scores.total.toFixed(2)} | ${guidance}</div>`
      );
    }

    if (poseFeedback) {
      lines.push(
        `<div>Pose: id=${escapeHtml(poseFeedback.selectedPoseId ?? '—')} | fallback=${poseFeedback.fallbackStatic} | active=${escapeHtml(poseFeedback.activeSegmentId ?? '—')} | locked=[${escapeHtml(poseFeedback.lockedSegmentIds.join(','))}]</div>`
      );
    }

    if (notes.lastCaptureNote) {
      lines.push(`<div>Đã chụp: <strong>${escapeHtml(notes.lastCaptureNote)}</strong></div>`);
    }
    if (notes.lastErrorNote) {
      lines.push(`<div>Lỗi: ${escapeHtml(notes.lastErrorNote)}</div>`);
    }

    el.debugPanel.innerHTML = lines.join('');
  }

  function updateFromSnapshot(snapshot, core, uiState, notes = {}) {
    if (!snapshot) return;
    const { state } = snapshot;
    const cam = state.cameraState;

    const modes = core.getAvailableModes();
    const currentModeObj = modes.find((m) => m.id === state.mode);
    el.modeBtn.textContent = currentModeObj ? currentModeObj.label : state.mode;

    el.zoomBtn.textContent = `${cam?.zoomFactor || 1}×`;

    updateToggleButton(el.gridBtn, uiState.showGrid);
    updateToggleButton(
      el.guidanceToggleBtn,
      uiState.guidanceHidden,
      uiState.guidanceHidden ? 'Hiện chỉ dẫn' : 'Ẩn chỉ dẫn'
    );
    updateToggleButton(el.backlightBtn, state.acceptBacklight);
    updateToggleButton(el.debugBtn, uiState.showDebug);
    el.debugPanel.hidden = !uiState.showDebug;

    const isPortrait = state.mode === 'portrait';
    el.poseStrip.hidden = !isPortrait;
    updateToggleButton(
      el.poseToggleBtn,
      state.poseEnabled,
      state.poseEnabled ? 'Dáng: Bật' : 'Dáng 2D'
    );

    const compatibleCount = isPortrait && state.poseEnabled ? core.getCompatiblePoses().length : 0;
    const showPoseCycle = isPortrait && state.poseEnabled && compatibleCount > 1;
    el.posePrevBtn.hidden = !showPoseCycle;
    el.poseNextBtn.hidden = !showPoseCycle;

    const isFront = cam?.cameraFacing === 'front';
    const showFrontMode = isPortrait && state.poseEnabled && isFront;
    el.camPoseModeBtn.hidden = !showFrontMode;
    if (showFrontMode) {
      const isTripod = state.cameraPoseMode === 'front_tripod';
      el.camPoseModeBtn.textContent = isTripod ? 'Chân máy' : 'Cầm tay';
      el.camPoseModeBtn.classList.toggle('is-active', isTripod);
    }

    updateGuidancePill(snapshot, uiState);
    updateStatusPill(snapshot);
    updateDebugPanel(snapshot, core, notes);
  }

  function setUiConfig(nextConfig) {
    if (nextConfig && typeof nextConfig === 'object') {
      currentUiConfig = nextConfig;
    }
  }

  function attachSwipeHandler(onSwipe) {
    let startX = null;
    let startY = null;

    const onStart = (e) => {
      const pt = e.touches?.[0] || e;
      startX = pt.clientX;
      startY = pt.clientY;
    };

    const onEnd = (e) => {
      if (startX === null || startY === null) return;
      const minDx = currentUiConfig?.poseOverlay?.swipeMinDxPx ?? 48;
      const maxDyRatio = currentUiConfig?.poseOverlay?.swipeMaxDyRatio ?? 0.75;
      const pt = e.changedTouches?.[0] || e;
      const dx = pt.clientX - startX;
      const dy = pt.clientY - startY;
      startX = null;
      startY = null;
      if (Math.abs(dx) >= minDx && Math.abs(dy) <= Math.abs(dx) * maxDyRatio) {
        onSwipe(dx < 0 ? 1 : -1);
      }
    };

    el.viewportFrame.addEventListener('touchstart', onStart, { passive: true });
    el.viewportFrame.addEventListener('touchend', onEnd, { passive: true });

    return () => {
      el.viewportFrame.removeEventListener('touchstart', onStart);
      el.viewportFrame.removeEventListener('touchend', onEnd);
    };
  }

  return {
    el,
    setUiConfig,
    setStatus,
    showCameraStage,
    renderRatioButtons,
    updateFromSnapshot,
    attachSwipeHandler,
  };
}
