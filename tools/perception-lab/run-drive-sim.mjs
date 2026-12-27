#!/usr/bin/env node
/**
 * Incremental Drive `Dữ l` Perception Calibration Runner (Machine A).
 *
 * STRICT POLICY: `perception_only_no_aesthetic_layout`
 * Photos from Google Drive folder `Dữ l` are casual real-world snapshots used
 * ONLY to calibrate Layer 2 perception/recognition (sky, night/sunset, water,
 * sun disc, food, person, sceneContext). NEVER use them to train aesthetic
 * composition/layout scoring.
 *
 * Commands:
 *   node tools/perception-lab/run-drive-sim.mjs --check-new
 *   node tools/perception-lab/run-drive-sim.mjs --run-new [--out <report.json>]
 *   node tools/perception-lab/run-drive-sim.mjs --mark-learned <report.json>
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(__dirname, 'drive-manifest.json');
const CACHE_DIR = '/tmp/perception-lab-cache';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif)$/i;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadManifest() {
  const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (!raw.driveFolderId || !Array.isArray(raw.entries)) {
    throw new Error(`Invalid manifest at ${MANIFEST_PATH}`);
  }
  return raw;
}

function saveManifest(manifest) {
  manifest.updatedAt = new Date().toISOString();
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.renameSync(tmpPath, MANIFEST_PATH);
}

function isImageFile(item) {
  if (!item || typeof item !== 'object') return false;
  if (typeof item.mimeType === 'string' && item.mimeType.startsWith('image/')) return true;
  if (typeof item.name === 'string' && IMAGE_EXT_RE.test(item.name)) return true;
  return false;
}

function listDriveFiles(folderId) {
  const out = execFileSync('gdrive', ['readonly', 'ls', folderId, '--max', '0', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parsed = JSON.parse(out);
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.files) ? parsed.files : [];
  return items.filter(isImageFile);
}

function checkNew(manifest) {
  const learnedIds = new Set(manifest.entries.map((e) => e.fileId));
  const remoteImages = listDriveFiles(manifest.driveFolderId);
  const newFiles = remoteImages
    .filter((f) => f.id && !learnedIds.has(f.id))
    .map((f) => ({
      fileId: f.id,
      name: f.name,
      mimeType: f.mimeType || 'image/png',
      size: String(f.size ?? ''),
      modifiedTime: f.modifiedTime || '',
    }));

  return {
    driveFolderId: manifest.driveFolderId,
    policy: manifest.policy,
    alreadyLearnedCount: manifest.entries.length,
    remoteImageCount: remoteImages.length,
    newCount: newFiles.length,
    newFiles,
  };
}

async function downloadWithRetry(fileId, destPath, maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      execFileSync('gdrive', ['readonly', 'download', fileId, '--out', destPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
        return destPath;
      }
      throw new Error(`Downloaded empty file for ${fileId}`);
    } catch (err) {
      const stderr = String(err?.stderr || err?.message || '');
      const isRateLimit = /403|429|rateLimit|Quota/i.test(stderr);
      if (attempt < maxAttempts) {
        await sleep(isRateLimit ? 3000 * attempt : 1500);
      } else {
        throw new Error(`Failed downloading ${fileId} after ${maxAttempts} attempts: ${stderr.trim()}`);
      }
    }
  }
  return destPath;
}

function startSimServer(fileList) {
  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if (reqUrl === '/__sim.html') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(html);
      return;
    }
    if (reqUrl.startsWith('/__photo/')) {
      const idx = Number(reqUrl.slice('/__photo/'.length));
      const item = fileList[idx];
      if (!item || !fs.existsSync(item.localPath)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(item.localPath).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(item.localPath).pipe(res);
      return;
    }
    if (reqUrl.startsWith('/src/') || reqUrl.startsWith('/node_modules/')) {
      const fp = path.join(REPO_ROOT, reqUrl);
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
        fs.createReadStream(fp).pipe(res);
        return;
      }
    }
    const distPath = path.join(REPO_ROOT, 'dist', reqUrl === '/' ? 'index.html' : reqUrl);
    if (fs.existsSync(distPath) && fs.statSync(distPath).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(distPath).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(distPath).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end(`404 ${reqUrl}`);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function waitForDebugger(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await sleep(150);
  }
  throw new Error('Chrome DevTools debugger timed out');
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  };
  const openPromise = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  return {
    async send(method, params = {}) {
      await openPromise;
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    close: () => ws.close(),
  };
}

async function runHeadlessSim(downloadedFiles) {
  const { server, port } = await startSimServer(downloadedFiles);
  const debugPort = 9300 + Math.floor(Math.random() * 400);
  const chrome = spawn(
    '/usr/bin/google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
      `--remote-debugging-port=${debugPort}`,
      `http://127.0.0.1:${port}/__sim.html`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let cdp = null;
  try {
    const wsUrl = await waitForDebugger(debugPort);
    cdp = createCdp(wsUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await sleep(700);

    const meta = downloadedFiles.map((f, idx) => ({
      idx,
      fileId: f.fileId,
      name: f.name,
      mimeType: f.mimeType,
      size: f.size,
      modifiedTime: f.modifiedTime,
    }));

    const expr = `
(async () => {
  const cfg = await (await fetch('/config.json')).json();
  const vision = await import('/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs');
  const { FilesetResolver, ObjectDetector, FaceDetector, PoseLandmarker } = vision;
  const wasmUrl = '/node_modules/@mediapipe/tasks-vision/wasm';
  const fileset = await FilesetResolver.forVisionTasks(wasmUrl);

  const localCfg = JSON.parse(JSON.stringify(cfg));
  localCfg.subjects.wasmBaseUrl = wasmUrl;

  const { SubjectDetector } = await import('/src/layer2/subjects.js');
  const { PerceptionPipeline } = await import('/src/layer2/perceptionPipeline.js');
  const { EvaluationEngine } = await import('/src/layer3/evaluationEngine.js');
  const { generalMode } = await import('/src/layer4/modes/general.js');
  const { landscapeMode } = await import('/src/layer4/modes/landscape.js');
  const { foodMode } = await import('/src/layer4/modes/food.js');
  const modes = { general: generalMode, landscape: landscapeMode, food: foodMode };

  const allowList = ['person', ...(cfg.subjects.foodCategories || []), ...(cfg.subjects.tabletopPropCategories || [])];
  const minThresh = Math.min(cfg.subjects.minPersonDetectorConfidence, cfg.subjects.minFoodDetectorConfidence);

  const objDet = await ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: cfg.subjects.personModelUrl, delegate: 'CPU' },
    runningMode: 'IMAGE',
    categoryAllowlist: allowList,
    maxResults: cfg.subjects.maxPersonDetections,
    scoreThreshold: minThresh,
  });
  const faceDet = await FaceDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: cfg.subjects.faceDetectorModelUrl, delegate: 'CPU' },
    runningMode: 'IMAGE',
    minDetectionConfidence: cfg.subjects.minFaceDetectorConfidence,
    minSuppressionThreshold: cfg.subjects.faceDetectorSuppressionThreshold,
  });
  const poseLm = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: cfg.subjects.poseModelUrl, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: cfg.subjects.minPoseDetectionConfidence,
    minPosePresenceConfidence: cfg.subjects.minPosePresenceConfidence,
    minTrackingConfidence: cfg.subjects.minTrackingConfidence,
  });

  const detector = new SubjectDetector(localCfg);
  detector.personDetector = objDet;
  detector.faceDetector = faceDet;
  detector.poseLandmarker = poseLm;
  detector.status = 'ready';

  const items = ${JSON.stringify(meta)};
  const results = [];
  let videoTs = 1000;

  for (const item of items) {
    const img = new Image();
    img.src = '/__photo/' + item.idx;
    await img.decode();

    const maxDim = cfg.camera.subjectMaxDim || 320;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const dw = Math.max(1, Math.round(img.naturalWidth * scale));
    const dh = Math.max(1, Math.round(img.naturalHeight * scale));
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = dw;
    srcCanvas.height = dh;
    srcCanvas.getContext('2d').drawImage(img, 0, 0, dw, dh);

    const area = cfg.camera.sampleWidth * cfg.camera.sampleHeight;
    const ratio = dw / dh;
    const lw = Math.max(8, Math.round(Math.sqrt(area * ratio)));
    const lh = Math.max(8, Math.round(area / lw));
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = lw;
    sampleCanvas.height = lh;
    const sCtx = sampleCanvas.getContext('2d');
    sCtx.drawImage(srcCanvas, 0, 0, lw, lh);
    const imageData = sCtx.getImageData(0, 0, lw, lh);

    const perMode = {};
    for (const runMode of ['landscape', 'food', 'general']) {
      detector.resetTracking();
      const pipe = new PerceptionPipeline({ config: localCfg, subjectDetector: detector });
      const eng = new EvaluationEngine({ config: localCfg });
      let perc, evalRes, sd, diag, elapsedMs = 0;
      for (let i = 0; i < 2; i++) {
        videoTs += 650;
        const fm = {
          timestampMs: videoTs,
          cameraResetSeq: 1,
          cameraFacing: 'rear',
          isMirrored: false,
          aspectRatio: '4:3',
          zoomFactor: 1,
          analysisSize: { width: dw, height: dh },
          captureMaxSize: { width: img.naturalWidth, height: img.naturalHeight },
          imu: { orientation: dh >= dw ? 'portrait' : 'landscape', rollDeg: 0, pitchDeg: runMode === 'food' ? 40 : 0, cameraAngleGroup: runMode === 'food' ? 'high' : 'eye', shakeScore: 0.05, hasImu: true },
        };
        const t0 = performance.now();
        perc = pipe.analyze({ frameMeta: fm, imageData, imageSource: srcCanvas, mode: runMode, hasImu: true });
        sd = pipe.getLastSceneDiagnostics();
        diag = pipe.getLastDiagnostics();
        evalRes = eng.evaluate({ perception: perc, frameMeta: fm, modeSpec: modes[runMode], options: { isSunsetScene: Boolean(sd && (sd.skyType === 'sunset' || sd.sunPointNorm)) } });
        elapsedMs = performance.now() - t0;
      }
      perMode[runMode] = {
        skyPct: Math.round((sd?.skyRatio || 0) * 100),
        skyType: sd?.skyType || 'none',
        waterPct: Math.round((sd?.waterRatio || 0) * 100),
        urban: Number((sd?.urbanClutterScore || 0).toFixed(2)),
        sun: sd?.sunPointNorm ? { x: Number(sd.sunPointNorm.x.toFixed(2)), y: Number(sd.sunPointNorm.y.toFixed(2)) } : null,
        hY: perc.geometry.horizonYNorm !== null ? Number(perc.geometry.horizonYNorm.toFixed(2)) : null,
        hDeg: Number(perc.geometry.horizonDeg.toFixed(1)),
        method: sd?.visualMethod || 'none',
        personCount: perc.subjects.personCount,
        foodCount: diag?.foodCount || 0,
        foodSource: diag?.foodSource || 'none',
        sceneContext: diag?.sceneContext || 'general',
        score: Number(evalRes.scores.total.toFixed(2)),
        phase: evalRes.phase,
        elapsedMs: Number(elapsedMs.toFixed(1)),
      };
    }

    results.push({
      fileId: item.fileId,
      name: item.name,
      mimeType: item.mimeType,
      size: item.size,
      modifiedTime: item.modifiedTime,
      summary: perMode.general,
      modes: perMode,
    });
  }
  return results;
})();
`;

    const evalResp = await cdp.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evalResp.exceptionDetails) {
      throw new Error(`Browser sim failed: ${JSON.stringify(evalResp.exceptionDetails)}`);
    }
    return evalResp.result?.value || [];
  } finally {
    try { cdp?.close(); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
    try { server.close(); } catch {}
  }
}

function markLearned(manifest, reportPath) {
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const items = Array.isArray(report.results) ? report.results : [];
  const existing = new Set(manifest.entries.map((e) => e.fileId));
  let added = 0;
  const now = new Date().toISOString();

  for (const item of items) {
    if (!item?.fileId || existing.has(item.fileId)) continue;
    manifest.entries.push({
      fileId: item.fileId,
      name: item.name || item.fileId,
      mimeType: item.mimeType || 'image/png',
      size: String(item.size ?? ''),
      modifiedTime: item.modifiedTime || '',
      learnedAt: now,
      wave: 'incremental',
      summary: item.summary || item.modes?.general || null,
    });
    existing.add(item.fileId);
    added += 1;
  }

  if (added > 0) {
    saveManifest(manifest);
  }
  return { added, totalLearned: manifest.entries.length, manifestPath: MANIFEST_PATH };
}

async function main() {
  const args = process.argv.slice(2);
  const manifest = loadManifest();

  if (args.includes('--check-new')) {
    console.log(JSON.stringify(checkNew(manifest), null, 2));
    return;
  }

  const markIdx = args.indexOf('--mark-learned');
  if (markIdx !== -1) {
    const reportPath = args[markIdx + 1];
    if (!reportPath) {
      throw new Error('Usage: --mark-learned <report.json>');
    }
    console.log(JSON.stringify(markLearned(manifest, reportPath), null, 2));
    return;
  }

  if (args.includes('--run-new')) {
    const outIdx = args.indexOf('--out');
    const outPath =
      outIdx !== -1 && args[outIdx + 1]
        ? path.resolve(args[outIdx + 1])
        : path.join(CACHE_DIR, `report-${Date.now()}.json`);

    const status = checkNew(manifest);
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    if (status.newFiles.length === 0) {
      const report = {
        generatedAt: new Date().toISOString(),
        policy: manifest.policy,
        driveFolderId: manifest.driveFolderId,
        alreadyLearnedCount: status.alreadyLearnedCount,
        newCount: 0,
        results: [],
      };
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
      console.log(JSON.stringify({ outPath, ...report }, null, 2));
      return;
    }

    const downloaded = [];
    for (const file of status.newFiles) {
      const safeExt = path.extname(file.name) || '.png';
      const localPath = path.join(CACHE_DIR, `${file.fileId}${safeExt}`);
      if (!fs.existsSync(localPath) || fs.statSync(localPath).size === 0) {
        await downloadWithRetry(file.fileId, localPath);
        await sleep(1000);
      }
      downloaded.push({ ...file, localPath });
    }

    const results = await runHeadlessSim(downloaded);
    const report = {
      generatedAt: new Date().toISOString(),
      policy: manifest.policy,
      driveFolderId: manifest.driveFolderId,
      alreadyLearnedCount: status.alreadyLearnedCount,
      newCount: results.length,
      results,
    };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ outPath, ...report }, null, 2));
    return;
  }

  console.error('Usage: node tools/perception-lab/run-drive-sim.mjs --check-new | --run-new [--out <path>] | --mark-learned <report.json>');
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
