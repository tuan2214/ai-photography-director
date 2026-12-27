/**
 * Layer 6 — Blind Test Modal UI (Spec §7.1).
 *
 * 3-tab workflow:
 * 1. Capture paired shots (guided vs baseline) using `core.capture()`
 * 2. Blind rating (unlabelled A/B with randomized left/right order)
 * 3. Summary stats & JSON dataset export (with train/test split)
 */

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function createBlindTestModal({
  core,
  sessionLogger,
  onCaptureCleanBaseline,
  onExportMessage,
}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'bt-modal-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Blind Test Tầng 6');

  backdrop.innerHTML = `
    <div class="bt-modal">
      <div class="bt-header">
        <h2 class="bt-title">Blind Test · Tầng 6</h2>
        <button id="bt-close-btn" class="pill-btn" type="button" aria-label="Đóng">Đóng</button>
      </div>

      <div class="bt-tabs" role="tablist">
        <button id="bt-tab-capture" class="pill-btn is-active" type="button" role="tab">1. Chụp cặp</button>
        <button id="bt-tab-rate" class="pill-btn" type="button" role="tab">2. Chấm mù</button>
        <button id="bt-tab-report" class="pill-btn" type="button" role="tab">3. Xuất JSON</button>
      </div>

      <section id="bt-panel-capture" class="bt-panel">
        <p id="bt-progress" class="bt-note">Tiến độ: 0 / 200 cặp đối chứng</p>
        <input id="bt-scene-input" class="bt-input" type="text" placeholder="Mô tả ngắn bối cảnh (vd: chân dung ngoài trời ngược nắng)" />
        <div class="bt-row">
          <button id="bt-new-pair-btn" class="pill-btn" type="button">Tạo cặp mới</button>
          <button id="bt-shot-guided-btn" class="bt-btn-primary" type="button">Chụp CÓ hướng dẫn</button>
          <button id="bt-shot-baseline-btn" class="pill-btn" type="button">Chụp KHÔNG hướng dẫn</button>
        </div>
        <div class="bt-pair-grid">
          <div class="bt-shot-card">
            <span class="bt-shot-label">Bản CÓ hướng dẫn</span>
            <img id="bt-preview-guided" class="bt-thumb" alt="Ảnh có hướng dẫn" />
            <span id="bt-status-guided" class="bt-note">Chưa chụp</span>
          </div>
          <div class="bt-shot-card">
            <span class="bt-shot-label">Bản KHÔNG hướng dẫn</span>
            <img id="bt-preview-baseline" class="bt-thumb" alt="Ảnh đối chứng" />
            <span id="bt-status-baseline" class="bt-note">Chưa chụp</span>
          </div>
        </div>
        <p id="bt-capture-msg" class="bt-note"></p>
      </section>

      <section id="bt-panel-rate" class="bt-panel" hidden>
        <p id="bt-rate-info" class="bt-note">Chưa có cặp hoàn chỉnh chờ chấm mù.</p>
        <div id="bt-rate-stage" hidden>
          <div class="bt-pair-grid">
            <div class="bt-shot-card">
              <span class="bt-shot-label">Ảnh A</span>
              <img id="bt-rate-left-img" class="bt-thumb" alt="Ảnh A" />
              <input id="bt-rate-left-score" class="bt-input" type="number" min="1" max="10" step="1" placeholder="Điểm 1–10 (tùy chọn)" />
            </div>
            <div class="bt-shot-card">
              <span class="bt-shot-label">Ảnh B</span>
              <img id="bt-rate-right-img" class="bt-thumb" alt="Ảnh B" />
              <input id="bt-rate-right-score" class="bt-input" type="number" min="1" max="10" step="1" placeholder="Điểm 1–10 (tùy chọn)" />
            </div>
          </div>
          <textarea id="bt-rate-notes" class="bt-textarea" rows="2" placeholder="Ghi chú lý do chọn (tùy chọn)"></textarea>
          <div class="bt-row">
            <button id="bt-pick-left-btn" class="bt-btn-primary" type="button">Ảnh A đẹp hơn</button>
            <button id="bt-pick-tie-btn" class="pill-btn" type="button">Hòa</button>
            <button id="bt-pick-right-btn" class="bt-btn-primary" type="button">Ảnh B đẹp hơn</button>
          </div>
        </div>
      </section>

      <section id="bt-panel-report" class="bt-panel" hidden>
        <div id="bt-stats-grid" class="bt-stat-grid"></div>
        <div class="bt-row">
          <button id="bt-export-btn" class="bt-btn-primary" type="button">Xuất JSON Tầng 6</button>
          <button id="bt-clear-btn" class="bt-btn-danger" type="button">Xóa dữ liệu</button>
        </div>
        <p id="bt-report-msg" class="bt-note"></p>
      </section>
    </div>
  `;

  document.body.appendChild(backdrop);

  const q = (sel) => backdrop.querySelector(sel);
  let activePairId = null;
  let activeRatePairId = null;

  function setTab(tab) {
    const map = {
      capture: [q('#bt-tab-capture'), q('#bt-panel-capture')],
      rate: [q('#bt-tab-rate'), q('#bt-panel-rate')],
      report: [q('#bt-tab-report'), q('#bt-panel-report')],
    };
    for (const [key, [btn, panel]] of Object.entries(map)) {
      btn.classList.toggle('is-active', key === tab);
      panel.hidden = key !== tab;
    }
    if (tab === 'rate') renderRateTab();
    if (tab === 'report') renderReportTab();
  }

  function ensureActivePair() {
    if (activePairId) {
      const existing = sessionLogger.getPairs().find((p) => p.id === activePairId);
      if (existing) return existing;
    }
    const snap = core.getSnapshot();
    const created = sessionLogger.startBlindPair({
      sceneLabel: q('#bt-scene-input').value,
      mode: snap?.state?.mode || 'portrait',
    });
    activePairId = created.id;
    return created;
  }

  function renderCaptureTab() {
    const stats = sessionLogger.getStats();
    q('#bt-progress').textContent = `Tiến độ: ${stats.completePairs} / ${stats.targetPairs} cặp hoàn chỉnh · Đã chấm: ${stats.ratedPairs}`;
    const pair = activePairId ? sessionLogger.getPairs().find((p) => p.id === activePairId) : null;
    const previews = pair ? sessionLogger.getPairPreviews(pair.id) : { guided: null, baseline: null };

    const gImg = q('#bt-preview-guided');
    const bImg = q('#bt-preview-baseline');
    if (previews.guided) gImg.src = previews.guided;
    else gImg.removeAttribute('src');
    if (previews.baseline) bImg.src = previews.baseline;
    else bImg.removeAttribute('src');

    q('#bt-status-guided').textContent = pair?.guided ? 'Đã lưu metadata ✓' : 'Chưa chụp';
    q('#bt-status-baseline').textContent = pair?.baseline ? 'Đã lưu metadata ✓' : 'Chưa chụp';
  }

  function renderRateTab() {
    const nextPair = sessionLogger.getPairs().find((p) => p.guided && p.baseline && !p.rating);
    const infoEl = q('#bt-rate-info');
    const stageEl = q('#bt-rate-stage');

    if (!nextPair) {
      activeRatePairId = null;
      infoEl.textContent = 'Không có cặp hoàn chỉnh nào đang chờ chấm mù. Hãy chụp thêm cặp ở tab 1.';
      stageEl.hidden = true;
      return;
    }

    const view = sessionLogger.getBlindPairView(nextPair.id);
    activeRatePairId = nextPair.id;
    infoEl.textContent = `Bối cảnh: "${view.sceneLabel}" (thứ tự A/B đã trộn ngẫu nhiên, không lộ nhãn).`;
    stageEl.hidden = false;

    const leftImg = q('#bt-rate-left-img');
    const rightImg = q('#bt-rate-right-img');
    if (view.leftPreviewUrl) leftImg.src = view.leftPreviewUrl;
    else leftImg.removeAttribute('src');
    if (view.rightPreviewUrl) rightImg.src = view.rightPreviewUrl;
    else rightImg.removeAttribute('src');

    q('#bt-rate-left-score').value = '';
    q('#bt-rate-right-score').value = '';
    q('#bt-rate-notes').value = '';
  }

  function renderReportTab() {
    const s = sessionLogger.getStats();
    const winPct = s.guidedWinRate === null ? '—' : `${(s.guidedWinRate * 100).toFixed(1)}%`;
    q('#bt-stats-grid').innerHTML = [
      ['Cặp hoàn chỉnh', `${s.completePairs} / ${s.targetPairs}`],
      ['Đã chấm mù', `${s.ratedPairs} cặp`],
      ['Tỉ lệ hướng dẫn thắng', winPct],
      ['Thắng / Thua / Hòa', `${s.guidedWins} / ${s.baselineWins} / ${s.ties}`],
      ['FPS trung bình', `${s.avgFps.toFixed(1)} fps`],
      ['Latency TB / Max', `${s.avgAnalysisMs.toFixed(1)} / ${s.maxAnalysisMs.toFixed(1)} ms`],
    ]
      .map(
        ([label, val]) => `
        <div class="bt-stat-card">
          <div class="bt-stat-label">${escapeHtml(label)}</div>
          <div class="bt-stat-value">${escapeHtml(val)}</div>
        </div>`
      )
      .join('');
  }

  async function captureVariant(variant) {
    const msgEl = q('#bt-capture-msg');
    const snap = core.getSnapshot();
    if (!snap?.state?.running) {
      msgEl.textContent = 'Camera chưa chạy.';
      return;
    }
    const pair = ensureActivePair();
    msgEl.textContent = variant === 'guided' ? 'Đang chụp bản CÓ hướng dẫn...' : 'Đang chụp bản đối chứng...';
    try {
      const result =
        variant === 'baseline' && typeof onCaptureCleanBaseline === 'function'
          ? await onCaptureCleanBaseline()
          : await core.capture();
      const previewUrl = result?.blob ? URL.createObjectURL(result.blob) : null;
      sessionLogger.recordPairShot(pair.id, variant, result, previewUrl);
      msgEl.textContent = variant === 'guided' ? 'Đã lưu ảnh CÓ hướng dẫn.' : 'Đã lưu ảnh KHÔNG hướng dẫn.';
      renderCaptureTab();
    } catch (err) {
      msgEl.textContent = `Lỗi chụp: ${err?.message || err?.name}`;
    }
  }

  function handleRate(choice) {
    if (!activeRatePairId) return;
    const lsRaw = Number(q('#bt-rate-left-score').value);
    const rsRaw = Number(q('#bt-rate-right-score').value);
    sessionLogger.submitBlindRating(activeRatePairId, {
      choice,
      leftScore: Number.isFinite(lsRaw) && lsRaw > 0 ? lsRaw : null,
      rightScore: Number.isFinite(rsRaw) && rsRaw > 0 ? rsRaw : null,
      notes: q('#bt-rate-notes').value,
    });
    renderRateTab();
  }

  function open() {
    backdrop.hidden = false;
    setTab('capture');
    renderCaptureTab();
  }

  function close() {
    backdrop.hidden = true;
  }

  q('#bt-close-btn').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  q('#bt-tab-capture').addEventListener('click', () => setTab('capture'));
  q('#bt-tab-rate').addEventListener('click', () => setTab('rate'));
  q('#bt-tab-report').addEventListener('click', () => setTab('report'));

  q('#bt-new-pair-btn').addEventListener('click', () => {
    const snap = core.getSnapshot();
    const created = sessionLogger.startBlindPair({
      sceneLabel: q('#bt-scene-input').value,
      mode: snap?.state?.mode || 'portrait',
    });
    activePairId = created.id;
    q('#bt-capture-msg').textContent = `Đã tạo cặp mới: ${created.sceneLabel}`;
    renderCaptureTab();
  });

  q('#bt-shot-guided-btn').addEventListener('click', () => captureVariant('guided'));
  q('#bt-shot-baseline-btn').addEventListener('click', () => captureVariant('baseline'));

  q('#bt-pick-left-btn').addEventListener('click', () => handleRate('left'));
  q('#bt-pick-tie-btn').addEventListener('click', () => handleRate('tie'));
  q('#bt-pick-right-btn').addEventListener('click', () => handleRate('right'));

  q('#bt-export-btn').addEventListener('click', () => {
    const dataset = sessionLogger.exportDataset();
    const json = JSON.stringify(dataset, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const fileName = `blind-test-layer6-${Date.now()}.json`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    q('#bt-report-msg').textContent = `Đã xuất ${fileName} (train=${dataset.split.trainCount}, test=${dataset.split.testCount}).`;
    if (typeof onExportMessage === 'function') onExportMessage(fileName);
  });

  q('#bt-clear-btn').addEventListener('click', () => {
    sessionLogger.clear();
    activePairId = null;
    activeRatePairId = null;
    q('#bt-report-msg').textContent = 'Đã xóa toàn bộ dữ liệu Blind Test cục bộ.';
    renderCaptureTab();
    renderReportTab();
  });

  return { open, close };
}
