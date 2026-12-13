/**
 * Background Service Worker (MV3) for Eldiru Quiz Capture & List.
 * Coordinates script injection, scan state/buffering, storage persistence,
 * rate-limited tab screenshots, and AI solving (Gemini Web / Gemini API / AGY CLI).
 */

importScripts('lib/parser-utils.js', 'lib/ai-client.js');

const MIN_CAPTURE_INTERVAL_MS = 580;
const AGY_NATIVE_HOST_NAME = 'com.qweaz.agybridge';

let activeScan = {
  scanId: null,
  tabId: null,
  status: 'idle', // idle | running | done | error | aborted
  current: 0,
  total: 0,
  collectedCount: 0,
  statusText: '',
  autoAction: 'view',
  error: ''
};

const scanBuffers = new Map();
let lastCaptureAt = 0;
let captureQueue = Promise.resolve();

let activeFill = {
  fillId: null,
  tabId: null,
  status: 'idle', // idle | running | done | error | aborted
  answers: {},
  totalAnswers: 0,
  filledQnos: [],
  failedItems: [],
  pagesProcessed: 0,
  visitedPages: [],
  autoAdvance: true,
  delayMs: 500,
  waitingForLoad: false,
  statusText: '',
  error: ''
};
let fillLoadTimer = null;

let activeAi = {
  solveId: null,
  tabId: null,
  geminiTabId: null,
  ownedGeminiWindowId: null,
  ownedGeminiTabId: null,
  provider: 'gemini_web',
  model: '',
  status: 'idle', // idle | running | done | error | aborted
  statusText: '',
  error: '',
  answerCount: 0,
  durationSeconds: 0,
  elapsedSeconds: 0,
  pid: null,
  stage: '',
  conversationId: '',
  logs: [],
  autoFillTriggered: false,
  startedAt: 0
};
let activeAiAbortController = null;
let pendingGeminiWebJob = null;
let aiHeartbeatTimer = null;
let aiBadgeClearTimer = null;

function formatLogStamp(startedAt) {
  const sec = Math.max(0, Math.floor((Date.now() - (startedAt || Date.now())) / 1000));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function pushAiLog(message) {
  const clean = String(message || '').trim();
  if (!clean) return;
  const line = `[${formatLogStamp(activeAi.startedAt)}] ${clean}`;
  const prev = activeAi.logs[activeAi.logs.length - 1] || '';
  if (prev.endsWith(`] ${clean}`)) return;
  activeAi.logs = [...activeAi.logs.slice(-5), line];
}

function setActionBadge(text, color) {
  if (!chrome?.action?.setBadgeText) return;
  chrome.action.setBadgeText({ text: String(text || '') }).catch(() => {});
  if (color && chrome?.action?.setBadgeBackgroundColor) {
    chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  }
  if (chrome?.action?.setBadgeTextColor) {
    chrome.action.setBadgeTextColor({ color: '#FFFFFF' }).catch(() => {});
  }
}

function stopAiHeartbeat() {
  if (aiHeartbeatTimer) {
    clearInterval(aiHeartbeatTimer);
    aiHeartbeatTimer = null;
  }
}

function flashFinalActionBadge(text, color) {
  stopAiHeartbeat();
  if (aiBadgeClearTimer) {
    clearTimeout(aiBadgeClearTimer);
    aiBadgeClearTimer = null;
  }
  if (!text) {
    setActionBadge('', null);
    return;
  }
  setActionBadge(text, color);
  aiBadgeClearTimer = setTimeout(() => {
    if (activeAi.status !== 'running') {
      setActionBadge('', null);
    }
    aiBadgeClearTimer = null;
  }, 5500);
}

function startAiHeartbeat(solveId) {
  stopAiHeartbeat();
  if (aiBadgeClearTimer) {
    clearTimeout(aiBadgeClearTimer);
    aiBadgeClearTimer = null;
  }
  setActionBadge('0s', '#2A5BC4');
  aiHeartbeatTimer = setInterval(() => {
    if (activeAi.status !== 'running' || activeAi.solveId !== solveId) {
      stopAiHeartbeat();
      return;
    }
    const sec = Math.max(0, Math.floor((Date.now() - (activeAi.startedAt || Date.now())) / 1000));
    activeAi.elapsedSeconds = sec;
    setActionBadge(sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m`, '#2A5BC4');
    broadcastAiUpdate();
  }, 1000);
}

function publicAiState() {
  return {
    ...activeAi,
    logs: Array.isArray(activeAi.logs) ? [...activeAi.logs] : []
  };
}

function broadcastAiUpdate(extra = {}) {
  chrome.runtime.sendMessage({
    type: 'POPUP_AI_UPDATE',
    ai: publicAiState(),
    ...extra
  }).catch(() => {});
}

async function loadAiConfig() {
  const stored = await chrome.storage.local.get(['eldiruAiConfig']);
  return globalThis.EldiruAiClient.normalizeAiConfig(stored?.eldiruAiConfig || {});
}

async function saveAiConfig(rawConfig) {
  const normalized = globalThis.EldiruAiClient.normalizeAiConfig(rawConfig);
  await chrome.storage.local.set({ eldiruAiConfig: normalized });
  return normalized;
}

async function loadAiContext() {
  const stored = await chrome.storage.local.get(['eldiruAiContext']);
  return globalThis.EldiruAiClient.normalizeAiContext(stored?.eldiruAiContext || {});
}

function waitForTabComplete(tabId, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      if (err) reject(err);
      else resolve();
    };

    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        finish(null);
      }
    };

    const timer = setTimeout(() => {
      finish(new Error('Batas waktu tunggu muat tab Gemini Web terlewati (25 detik).'));
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab?.status === 'complete') {
        finish(null);
      }
    }).catch(() => {});
  });
}

async function closeOwnedGeminiTarget(ownedWindowId, ownedTabId) {
  if (ownedWindowId !== null && ownedWindowId !== undefined) {
    await chrome.windows.remove(ownedWindowId).catch(() => {});
    return;
  }
  if (ownedTabId !== null && ownedTabId !== undefined) {
    await chrome.tabs.remove(ownedTabId).catch(() => {});
  }
}

async function createMinimizedGeminiPopup(targetUrl) {
  let win = null;
  try {
    win = await chrome.windows.create({
      url: targetUrl,
      type: 'popup',
      state: 'minimized'
    });
  } catch (_) {
    // Fallback if a Chromium build rejects state:'minimized' directly on popup creation
    win = await chrome.windows.create({
      url: targetUrl,
      type: 'popup',
      focused: false,
      width: 560,
      height: 700
    });
    if (win?.id !== undefined) {
      await chrome.windows.update(win.id, { state: 'minimized' }).catch(() => {});
    }
  }

  let tab = win?.tabs?.[0] || null;
  if ((!tab || !tab.id) && win?.id !== undefined) {
    const winTabs = await chrome.tabs.query({ windowId: win.id });
    tab = winTabs[0] || null;
  }
  if (!tab || !tab.id) {
    if (win?.id !== undefined) {
      await chrome.windows.remove(win.id).catch(() => {});
    }
    throw new Error('Gagal membuat jendela popup minimized untuk Gemini Web.');
  }

  await waitForTabComplete(tab.id, 25000);
  await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  await sleep(900);
  if (win?.id !== undefined) {
    await chrome.windows.update(win.id, { state: 'minimized' }).catch(() => {});
  }

  return {
    tab,
    ownedWindowId: win?.id ?? null,
    ownedTabId: tab.id,
    createdNew: true
  };
}

async function resolveHostWindowId(preferredTabId) {
  if (preferredTabId !== null && preferredTabId !== undefined) {
    try {
      const tab = await chrome.tabs.get(preferredTabId);
      if (tab?.windowId !== undefined) return tab.windowId;
    } catch (_) {
      // Fall back to last focused normal browser window
    }
  }
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (win?.id !== undefined) return win.id;
  } catch (_) {
    // Let chrome.tabs.create use default window
  }
  return undefined;
}

async function ensureGeminiWebTab(config, sourceTabId = null) {
  const targetUrl = config.geminiWebUrl || 'https://gemini.google.com/app';
  const webMode = config.geminiWebWindowMode || 'same_window_bg';

  if (webMode === 'minimized_popup') {
    const created = await createMinimizedGeminiPopup(targetUrl);
    await chrome.scripting.executeScript({
      target: { tabId: created.tab.id },
      files: ['gemini-web-bridge.js']
    });
    await sleep(400);
    return created;
  }

  const shouldFocus = webMode === 'focus_tab';
  const hostWindowId = await resolveHostWindowId(sourceTabId);
  const queryFilter =
    hostWindowId !== undefined
      ? { url: 'https://gemini.google.com/*', windowId: hostWindowId }
      : { url: 'https://gemini.google.com/*' };

  const existingTabs = await chrome.tabs.query(queryFilter);
  let tab = existingTabs.find((t) => t.id && !t.discarded) || existingTabs[0] || null;
  let createdNew = false;
  let ownedTabId = null;

  if (!tab || !tab.id) {
    const createOpts = {
      url: targetUrl,
      active: shouldFocus
    };
    if (hostWindowId !== undefined) {
      createOpts.windowId = hostWindowId;
    }
    tab = await chrome.tabs.create(createOpts);
    createdNew = true;
    ownedTabId = tab.id;
    await waitForTabComplete(tab.id, 25000);
    await sleep(900);
  } else {
    const customRoomMatch = targetUrl.match(/\/app\/([a-zA-Z0-9_-]+)/);
    if (customRoomMatch && !String(tab.url || '').includes(customRoomMatch[1])) {
      await chrome.tabs.update(tab.id, {
        url: targetUrl,
        active: shouldFocus
      });
      await waitForTabComplete(tab.id, 25000);
      await sleep(900);
    } else if (shouldFocus) {
      await chrome.tabs.update(tab.id, { active: true });
    }
  }

  await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['gemini-web-bridge.js']
  });

  if (createdNew) {
    await sleep(400);
  }

  return {
    tab,
    ownedWindowId: null,
    ownedTabId,
    createdNew
  };
}

async function solveWithGeminiApi(prompt, config, scanData, contextData, signal) {
  const req = globalThis.EldiruAiClient.buildGeminiApiRequest(prompt, config, scanData, contextData);
  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch (_) {
    payload = null;
  }

  if (!res.ok) {
    const apiMsg = payload?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini API gagal (${res.status}): ${apiMsg}`);
  }

  const extracted = globalThis.EldiruAiClient.extractGeminiApiText(payload);
  return {
    text: extracted.text,
    model: config.geminiModel
  };
}

function extractPortFromBridgeUrl(bridgeUrl) {
  try {
    const parsed = new URL(String(bridgeUrl || 'http://127.0.0.1:48321'));
    const p = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    if (Number.isInteger(p) && p >= 1024 && p <= 65535) return p;
  } catch (_) {
    // Fall back to default port
  }
  return 48321;
}

async function probeAgyBridgeHealth(bridgeUrl, timeoutMs = 1800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${bridgeUrl}/health`, { signal: controller.signal });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(res.ok && data?.ok), status: res.status, data };
  } catch (_) {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function sendAgyNativeCommand(payload) {
  return new Promise((resolve, reject) => {
    if (!chrome.runtime?.sendNativeMessage) {
      reject(new Error('Izin nativeMessaging belum aktif. Muat ulang ekstensi di edge://extensions.'));
      return;
    }
    chrome.runtime.sendNativeMessage(AGY_NATIVE_HOST_NAME, payload, (response) => {
      const lastErr = chrome.runtime.lastError;
      if (lastErr) {
        const msg = String(lastErr.message || '');
        if (/not found|forbidden|exited/i.test(msg)) {
          reject(
            new Error(
              'Launcher bridge belum terdaftar di browser. Jalankan bridge\\install-native-host.cmd sekali (atau jalankan bridge\\start-agy-bridge.cmd manual).'
            )
          );
          return;
        }
        reject(new Error(msg || 'Gagal menghubungi native host AGY Bridge.'));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error || 'Native host gagal menjalankan AGY Bridge.'));
        return;
      }
      resolve(response);
    });
  });
}

async function handleStartAgyBridge(rawBridgeUrl) {
  const cfg = await loadAiConfig();
  const bridgeUrl = globalThis.EldiruAiClient.normalizeBridgeUrl(rawBridgeUrl || cfg.agyBridgeUrl);
  const port = extractPortFromBridgeUrl(bridgeUrl);

  const existing = await probeAgyBridgeHealth(bridgeUrl, 1200);
  if (!existing.ok) {
    await sendAgyNativeCommand({ action: 'start', port });
  }

  let models = [];
  try {
    const mRes = await fetch(`${bridgeUrl}/models`);
    const mData = await mRes.json().catch(() => null);
    if (mRes.ok && mData?.ok && Array.isArray(mData.models)) {
      models = mData.models;
    }
  } catch (_) {
    // Optional model refresh
  }

  return {
    ok: true,
    running: true,
    alreadyRunning: existing.ok,
    bridgeUrl,
    models,
    message: existing.ok
      ? `Bridge AGY CLI sudah aktif di ${bridgeUrl}.`
      : `Bridge AGY CLI berhasil diaktifkan di ${bridgeUrl}${models.length ? ` (${models.length} model)` : ''}.`
  };
}

async function handleStopAgyBridge(rawBridgeUrl) {
  const cfg = await loadAiConfig();
  const bridgeUrl = globalThis.EldiruAiClient.normalizeBridgeUrl(rawBridgeUrl || cfg.agyBridgeUrl);
  const port = extractPortFromBridgeUrl(bridgeUrl);

  try {
    const res = await fetch(`${bridgeUrl}/shutdown`, { method: 'POST' });
    if (res.ok) {
      await sleep(250);
      return { ok: true, running: false, message: `Bridge AGY CLI di ${bridgeUrl} dimatikan.` };
    }
  } catch (_) {
    // Try native messaging stop fallback
  }

  try {
    await sendAgyNativeCommand({ action: 'stop', port });
    return { ok: true, running: false, message: `Bridge AGY CLI di ${bridgeUrl} dimatikan.` };
  } catch (_) {
    const probe = await probeAgyBridgeHealth(bridgeUrl, 1000);
    if (!probe.ok) {
      return { ok: true, running: false, message: 'Bridge AGY CLI sudah tidak aktif.' };
    }
    return { ok: false, running: true, error: `Gagal mematikan bridge di ${bridgeUrl}.` };
  }
}

async function solveWithAgyCli(prompt, config, attachments, signal) {
  const endpoint = `${config.agyBridgeUrl}/solve`;
  const health = await probeAgyBridgeHealth(config.agyBridgeUrl, 1200);
  if (!health.ok) {
    try {
      activeAi.statusText = 'Menyalakan Bridge AGY CLI otomatis...';
      pushAiLog('Menyalakan Bridge AGY CLI lewat Native Messaging...');
      broadcastAiUpdate();
      await sendAgyNativeCommand({
        action: 'start',
        port: extractPortFromBridgeUrl(config.agyBridgeUrl)
      });
      activeAi.statusText = `Menjalankan AGY CLI (${config.agyModel})...`;
      pushAiLog('Bridge AGY CLI aktif di 127.0.0.1.');
      broadcastAiUpdate();
    } catch (_) {
      // Proceed to fetch so user gets the clearest actionable error below
    }
  } else {
    pushAiLog(`Terhubung ke Bridge AGY CLI (${health.data?.version || '1.0'}).`);
    broadcastAiUpdate();
  }

  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        model: config.agyModel,
        timeoutSec: config.agyTimeoutSec,
        attachments: Array.isArray(attachments) ? attachments : [],
        stream: true
      }),
      signal
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Proses AGY CLI dibatalkan.');
    }
    throw new Error(
      `Bridge AGY CLI tidak terjangkau di ${config.agyBridgeUrl}. Klik "Aktifkan Bridge" di tab AI (pastikan sudah jalankan bridge\\install-native-host.cmd sekali).`
    );
  }

  const contentType = String(res.headers.get('content-type') || '').toLowerCase();

  // Live NDJSON streaming path (agy-bridge v1.1.0+)
  if (res.ok && contentType.includes('application/x-ndjson') && res.body?.getReader) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    let donePayload = null;
    let streamError = '';

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev = null;
      try {
        ev = JSON.parse(trimmed);
      } catch (_) {
        return;
      }
      if (!ev || typeof ev !== 'object') return;

      if (ev.pid) activeAi.pid = ev.pid;
      if (ev.stage) activeAi.stage = ev.stage;
      if (ev.conversationId) activeAi.conversationId = ev.conversationId;
      if (typeof ev.elapsedSeconds === 'number') {
        activeAi.elapsedSeconds = Math.floor(ev.elapsedSeconds);
      }

      if (ev.type === 'progress' || ev.type === 'heartbeat') {
        if (ev.statusText) activeAi.statusText = ev.statusText;
        if (ev.log) pushAiLog(ev.log);
        broadcastAiUpdate();
      } else if (ev.type === 'done') {
        donePayload = ev;
      } else if (ev.type === 'error') {
        streamError = ev.error || 'AGY CLI gagal memproses soal.';
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf('\n');
        while (nl !== -1) {
          processLine(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          nl = buf.indexOf('\n');
        }
      }
      if (buf.trim()) processLine(buf);
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error('Proses AGY CLI dibatalkan.');
      }
      throw err;
    }

    if (streamError) {
      throw new Error(streamError);
    }
    if (!donePayload?.ok) {
      throw new Error(donePayload?.error || 'Stream AGY CLI terputus sebelum jawaban selesai.');
    }

    pushAiLog(`Jawaban diterima (${String(donePayload.text || '').length} karakter).`);
    broadcastAiUpdate();
    return {
      text: String(donePayload.text || '').trim(),
      model: donePayload.model || config.agyModel,
      durationSeconds: Number(donePayload.durationSeconds) || 0
    };
  }

  // Fallback for older single-JSON bridge instances
  let payload = null;
  try {
    payload = await res.json();
  } catch (_) {
    payload = null;
  }

  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error || `AGY CLI bridge gagal (HTTP ${res.status}).`);
  }

  return {
    text: String(payload.text || '').trim(),
    model: payload.model || config.agyModel,
    durationSeconds: Number(payload.durationSeconds) || 0
  };
}

async function solveWithGeminiWeb(solveId, prompt, config, attachments = [], sourceTabId = null) {
  const webMode = config.geminiWebWindowMode || 'same_window_bg';
  activeAi.statusText =
    webMode === 'minimized_popup'
      ? 'Membuka jendela popup Gemini Web (minimized)...'
      : webMode === 'focus_tab'
        ? 'Membuka tab Gemini Web di jendela ini...'
        : 'Membuka tab latar Gemini Web di jendela browser yang sama...';
  broadcastAiUpdate();

  const session = await ensureGeminiWebTab(config, sourceTabId);
  const { tab, ownedWindowId, ownedTabId, createdNew } = session;
  activeAi.geminiTabId = tab.id;
  activeAi.ownedGeminiWindowId = ownedWindowId;
  activeAi.ownedGeminiTabId = ownedTabId;
  broadcastAiUpdate();

  const timeoutMs = (config.geminiWebTimeoutSec || 240) * 1000;
  const shouldAutoClose = Boolean(config.geminiWebAutoClose);
  const shouldClickNewChat = Boolean(config.geminiWebNewChat) && !createdNew;

  try {
    return await new Promise(async (resolve, reject) => {
      const timer = setTimeout(() => {
        if (pendingGeminiWebJob?.solveId === solveId) {
          pendingGeminiWebJob = null;
          chrome.tabs.sendMessage(tab.id, { type: 'QWEAZ_GEMINI_WEB_ABORT' }).catch(() => {});
          reject(new Error(`Gemini Web melewati batas waktu (${config.geminiWebTimeoutSec} detik).`));
        }
      }, timeoutMs + 15000);

      pendingGeminiWebJob = {
        solveId,
        tabId: tab.id,
        ownedWindowId,
        ownedTabId,
        autoClose: shouldAutoClose,
        resolve: (text) => {
          clearTimeout(timer);
          pendingGeminiWebJob = null;
          resolve({ text, model: 'Gemini Web' });
        },
        reject: (err) => {
          clearTimeout(timer);
          pendingGeminiWebJob = null;
          reject(err);
        }
      };

      try {
        const startRes = await chrome.tabs.sendMessage(tab.id, {
          type: 'QWEAZ_GEMINI_WEB_SOLVE',
          solveId,
          prompt,
          attachments: Array.isArray(attachments) ? attachments : [],
          startNewChat: shouldClickNewChat,
          timeoutMs
        });

        if (!startRes?.ok) {
          pendingGeminiWebJob?.reject(new Error(startRes?.error || 'Tab Gemini Web gagal memulai proses.'));
        }
      } catch (err) {
        pendingGeminiWebJob?.reject(
          new Error(err?.message || 'Tidak bisa berkomunikasi dengan tab Gemini Web.')
        );
      }
    });
  } finally {
    if (shouldAutoClose && (ownedWindowId !== null || ownedTabId !== null)) {
      await closeOwnedGeminiTarget(ownedWindowId, ownedTabId);
    }
    if (activeAi.solveId === solveId) {
      activeAi.ownedGeminiWindowId = null;
      activeAi.ownedGeminiTabId = null;
    }
  }
}

async function handleStartAiSolve(payload = {}) {
  if (activeAi.status === 'running') {
    throw new Error('Proses AI sedang berjalan. Tunggu selesai atau batalkan terlebih dahulu.');
  }

  const stored = await chrome.storage.local.get(['eldiruLatestScan', 'eldiruPopupPrefs']);
  const latestScan = stored?.eldiruLatestScan;
  if (!latestScan || !Array.isArray(latestScan.questions) || latestScan.questions.length === 0) {
    throw new Error('Belum ada hasil soal tersimpan. Klik Ambil Semua Soal terlebih dahulu.');
  }

  const baseConfig = await loadAiConfig();
  const config = payload.configOverride
    ? globalThis.EldiruAiClient.normalizeAiConfig({ ...baseConfig, ...payload.configOverride })
    : baseConfig;
  const contextData = await loadAiContext();
  const binaryAttachments = globalThis.EldiruAiClient.getBinaryContextAttachments(
    contextData,
    config.provider
  );
  const hasCtx = globalThis.EldiruAiClient.hasActiveContext(contextData);

  const prompt = globalThis.EldiruAiClient.buildQuizSolvePrompt(
    latestScan,
    globalThis.EldiruUtils,
    contextData,
    config.provider
  );
  const solveId = `ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const providerLabel = globalThis.EldiruAiClient.PROVIDER_LABELS[config.provider] || config.provider;
  const modelName =
    config.provider === 'gemini_api'
      ? config.geminiModel
      : config.provider === 'agy_cli'
        ? config.agyModel
        : 'Gemini Web';

  const shouldAutoFill =
    typeof payload.autoFill === 'boolean' ? payload.autoFill : Boolean(config.autoFillAfterSolve);
  const autoAdvance =
    typeof payload.autoAdvance === 'boolean'
      ? payload.autoAdvance
      : stored?.eldiruPopupPrefs?.autoAdvance !== false;
  const ctxTag = hasCtx ? ' + konteks materi' : '';

  activeAi = {
    solveId,
    tabId: payload.tabId ?? null,
    geminiTabId: null,
    ownedGeminiWindowId: null,
    ownedGeminiTabId: null,
    provider: config.provider,
    model: modelName,
    status: 'running',
    statusText: `Mengirim ${latestScan.questions.length} soal${ctxTag} ke ${providerLabel}...`,
    error: '',
    answerCount: 0,
    durationSeconds: 0,
    elapsedSeconds: 0,
    pid: null,
    stage: 'start',
    conversationId: '',
    logs: [],
    autoFillTriggered: false,
    startedAt: Date.now()
  };

  pushAiLog(`Memulai ${providerLabel} (${latestScan.questions.length} soal${ctxTag}).`);
  activeAiAbortController = new AbortController();
  startAiHeartbeat(solveId);
  broadcastAiUpdate();

  (async () => {
    try {
      let result;
      if (config.provider === 'gemini_api') {
        activeAi.statusText = `Memproses ${latestScan.questions.length} soal${ctxTag} lewat Gemini API (${config.geminiModel})...`;
        broadcastAiUpdate();
        result = await solveWithGeminiApi(
          prompt,
          config,
          latestScan,
          contextData,
          activeAiAbortController.signal
        );
      } else if (config.provider === 'agy_cli') {
        activeAi.statusText = `Menjalankan AGY CLI (${config.agyModel})${ctxTag}...`;
        broadcastAiUpdate();
        result = await solveWithAgyCli(
          prompt,
          config,
          binaryAttachments,
          activeAiAbortController.signal
        );
      } else {
        result = await solveWithGeminiWeb(
          solveId,
          prompt,
          config,
          binaryAttachments,
          activeAi.tabId
        );
      }

      if (activeAi.solveId !== solveId || activeAi.status !== 'running') {
        return;
      }

      const responseText = String(result?.text || '').trim();
      if (!responseText) {
        throw new Error(`${providerLabel} mengembalikan respons kosong.`);
      }

      const parsed = globalThis.EldiruUtils.parseAnswerInput(responseText);
      const cleanJsonText = parsed.ok
        ? globalThis.EldiruAiClient.formatPureJsonAnswers(parsed)
        : responseText;
      const elapsedSec =
        Number(result?.durationSeconds) || Number(((Date.now() - activeAi.startedAt) / 1000).toFixed(1));

      await chrome.storage.local.set({
        eldiruInputDraft: cleanJsonText,
        eldiruLatestAiResponse: {
          text: cleanJsonText,
          rawText: responseText,
          provider: config.provider,
          model: result?.model || modelName,
          answerCount: parsed.ok ? parsed.count : 0,
          durationSeconds: elapsedSec,
          solvedAt: new Date().toLocaleString('id-ID')
        }
      });

      let autoFillTriggered = false;
      if (shouldAutoFill && parsed.ok && parsed.count > 0 && activeAi.tabId) {
        try {
          const detectRes = await handleDetectTab(activeAi.tabId);
          const d = detectRes?.data;
          const canFill =
            detectRes?.ok &&
            d?.isQuizPage &&
            (d.mode === 'attempt' || (d.mode === 'generic' && d.currentPageQuestionCount > 0));
          if (canFill) {
            await handleStartFill({
              tabId: activeAi.tabId,
              answers: parsed.answers,
              autoAdvance,
              delayMs: 500
            });
            autoFillTriggered = true;
          }
        } catch (_) {
          autoFillTriggered = false;
        }
      }

      activeAi.status = 'done';
      activeAi.answerCount = parsed.ok ? parsed.count : 0;
      activeAi.durationSeconds = elapsedSec;
      activeAi.elapsedSeconds = Math.round(elapsedSec);
      activeAi.autoFillTriggered = autoFillTriggered;
      activeAi.statusText = parsed.ok
        ? autoFillTriggered
          ? `${providerLabel} selesai (${parsed.count} jawaban, ${elapsedSec}d). Mengisi otomatis ke Eldiru...`
          : `${providerLabel} selesai! ${parsed.count} jawaban (${elapsedSec}d) siap diisi di tab Input.`
        : `${providerLabel} selesai (${elapsedSec}d), tetapi format JSON belum terdeteksi. Periksa di tab Input.`;
      pushAiLog(parsed.ok ? `Selesai: ${parsed.count} jawaban ter-parse.` : 'Selesai (periksa format JSON).');
      flashFinalActionBadge(parsed.ok ? 'OK' : '!', parsed.ok ? '#00A846' : '#B45309');
      broadcastAiUpdate({ rawText: cleanJsonText });
    } catch (err) {
      if (activeAi.solveId !== solveId || activeAi.status === 'aborted') {
        return;
      }
      activeAi.status = 'error';
      activeAi.error = err?.message || `Gagal memproses soal dengan ${providerLabel}.`;
      activeAi.statusText = activeAi.error;
      pushAiLog(`Error: ${activeAi.error}`);
      flashFinalActionBadge('ERR', '#C6381E');
      broadcastAiUpdate();
    } finally {
      if (activeAi.solveId === solveId) {
        stopAiHeartbeat();
        activeAiAbortController = null;
      }
    }
  })();

  return { ok: true, solveId };
}

async function handleAbortAiSolve() {
  if (activeAi.status !== 'running') {
    return { ok: true };
  }

  activeAi.status = 'aborted';
  activeAi.statusText = 'Proses AI dibatalkan oleh pengguna.';
  activeAi.error = '';
  pushAiLog('Dibatalkan oleh pengguna.');
  flashFinalActionBadge('', null);

  if (activeAiAbortController) {
    try {
      activeAiAbortController.abort();
    } catch (_) {
      // Ignore abort errors
    }
    activeAiAbortController = null;
  }

  if (pendingGeminiWebJob) {
    const { tabId, ownedWindowId, ownedTabId, autoClose } = pendingGeminiWebJob;
    pendingGeminiWebJob.reject(new Error('Proses Gemini Web dibatalkan.'));
    if (tabId) {
      chrome.tabs.sendMessage(tabId, { type: 'QWEAZ_GEMINI_WEB_ABORT' }).catch(() => {});
    }
    if (autoClose && (ownedWindowId !== null || ownedTabId !== null)) {
      await closeOwnedGeminiTarget(ownedWindowId, ownedTabId);
    }
  } else if (activeAi.ownedGeminiWindowId !== null || activeAi.ownedGeminiTabId !== null) {
    await closeOwnedGeminiTarget(activeAi.ownedGeminiWindowId, activeAi.ownedGeminiTabId);
    activeAi.ownedGeminiWindowId = null;
    activeAi.ownedGeminiTabId = null;
  }

  broadcastAiUpdate();
  return { ok: true };
}

async function handleTestAiConnection(rawConfig) {
  const baseConfig = await loadAiConfig();
  const config = globalThis.EldiruAiClient.normalizeAiConfig({ ...baseConfig, ...(rawConfig || {}) });

  if (config.provider === 'gemini_api') {
    if (!config.geminiApiKey) {
      return { ok: false, error: 'Masukkan Gemini API Key terlebih dahulu.' };
    }
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': config.geminiApiKey }
    });
    let payload = null;
    try {
      payload = await res.json();
    } catch (_) {
      payload = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        error: payload?.error?.message || `API Key ditolak (HTTP ${res.status}).`
      };
    }
    const models = globalThis.EldiruAiClient.parseGeminiModelsList(payload);
    return {
      ok: true,
      message: `Terhubung ke Gemini API (${models.length} model tersedia).`,
      models
    };
  }

  if (config.provider === 'agy_cli') {
    let healthRes;
    try {
      healthRes = await fetch(`${config.agyBridgeUrl}/health`);
    } catch (_) {
      return {
        ok: false,
        error: `Bridge AGY CLI belum berjalan di ${config.agyBridgeUrl}. Jalankan bridge/start-agy-bridge.cmd.`
      };
    }
    const health = await healthRes.json().catch(() => null);
    if (!healthRes.ok || !health?.ok) {
      return {
        ok: false,
        error: health?.error || `Bridge AGY CLI bermasalah (HTTP ${healthRes.status}).`
      };
    }

    let models = [];
    try {
      const mRes = await fetch(`${config.agyBridgeUrl}/models?refresh=1`);
      const mData = await mRes.json().catch(() => null);
      if (mRes.ok && mData?.ok && Array.isArray(mData.models)) {
        models = mData.models;
      }
    } catch (_) {
      // Keep default model list if /models fails
    }

    return {
      ok: true,
      message: `Bridge AGY CLI aktif (${models.length} model ditemukan, Node ${health.nodeVersion || ''}).`,
      models
    };
  }

  // gemini_web
  const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
  if (tabs.length === 0) {
    return {
      ok: true,
      warning: true,
      message: 'Belum ada tab gemini.google.com terbuka. Ekstensi akan membukanya otomatis saat Jawab AI diklik.'
    };
  }

  const tab = tabs[0];
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['gemini-web-bridge.js']
    });
    const ping = await chrome.tabs.sendMessage(tab.id, { type: 'QWEAZ_GEMINI_WEB_PING' });
    if (ping?.ready) {
      return {
        ok: true,
        message: 'Tab Gemini Web aktif dan siap menerima prompt.'
      };
    }
    return {
      ok: false,
      error: 'Tab Gemini Web terbuka tetapi kotak input belum siap. Pastikan akun Google sudah login.'
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Gagal memeriksa tab Gemini Web.'
    };
  }
}

function clearFillLoadTimer() {
  if (fillLoadTimer) {
    clearTimeout(fillLoadTimer);
    fillLoadTimer = null;
  }
}

function publicFillState() {
  return {
    fillId: activeFill.fillId,
    tabId: activeFill.tabId,
    status: activeFill.status,
    totalAnswers: activeFill.totalAnswers,
    filledQnos: [...activeFill.filledQnos],
    failedItems: [...activeFill.failedItems],
    pagesProcessed: activeFill.pagesProcessed,
    visitedPages: [...activeFill.visitedPages],
    autoAdvance: activeFill.autoAdvance,
    waitingForLoad: activeFill.waitingForLoad,
    statusText: activeFill.statusText,
    error: activeFill.error
  };
}

function broadcastFillUpdate() {
  chrome.runtime.sendMessage({
    type: 'POPUP_FILL_UPDATE',
    fill: publicFillState()
  }).catch(() => {});
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function broadcastScanUpdate() {
  chrome.runtime.sendMessage({
    type: 'POPUP_SCAN_UPDATE',
    scan: { ...activeScan }
  }).catch(() => {});
}

async function ensureInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['lib/parser-utils.js', 'content.js']
  });
}

async function handleDetectTab(tabId) {
  await ensureInjected(tabId);
  const response = await chrome.tabs.sendMessage(tabId, { type: 'ELDIRU_DETECT' });
  return response;
}

async function resolveCourseSourceTabId(preferredTabId) {
  if (preferredTabId !== null && preferredTabId !== undefined) {
    try {
      const tab = await chrome.tabs.get(preferredTabId);
      if (tab?.id && /^https?:\/\//i.test(String(tab.url || ''))) {
        return tab.id;
      }
    } catch (_) {
      // fall through
    }
  }
  const allTabs = await chrome.tabs.query({ currentWindow: true });
  const eldiruTab =
    allTabs.find((t) => /eldiru\.|\/mod\/quiz\/|\/course\/view\.php/i.test(String(t.url || ''))) ||
    allTabs.find((t) => t.active && /^https?:\/\//i.test(String(t.url || '')));
  if (!eldiruTab?.id) {
    throw new Error('Tidak ditemukan tab Eldiru / Moodle yang terbuka.');
  }
  return eldiruTab.id;
}

async function handleListCourseMaterials(message) {
  const tabId = await resolveCourseSourceTabId(message?.tabId);
  await ensureInjected(tabId);
  const response = await chrome.tabs.sendMessage(tabId, {
    type: 'ELDIRU_LIST_COURSE_MATERIALS',
    courseUrl: message?.courseUrl || ''
  });
  return {
    ...(response || { ok: false, error: 'Tidak ada respons dari halaman Eldiru.' }),
    tabId
  };
}

async function handleFetchCourseMaterial(message) {
  const tabId = await resolveCourseSourceTabId(message?.tabId);
  await ensureInjected(tabId);
  return chrome.tabs.sendMessage(tabId, {
    type: 'ELDIRU_FETCH_COURSE_MATERIAL',
    item: message?.item || null
  });
}

async function handleStartScan(payload) {
  const { tabId, options = {}, autoAction = 'view' } = payload;
  const scanId = `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  activeScan = {
    scanId,
    tabId,
    status: 'running',
    current: 0,
    total: 0,
    collectedCount: 0,
    statusText: 'Menyiapkan pemindaian halaman...',
    autoAction,
    error: ''
  };

  scanBuffers.set(scanId, new Map());
  broadcastScanUpdate();

  await ensureInjected(tabId);
  const response = await chrome.tabs.sendMessage(tabId, {
    type: 'ELDIRU_START_SCAN',
    options: {
      ...options,
      scanId
    }
  });

  if (!response?.ok) {
    activeScan.status = 'error';
    activeScan.error = response?.error || 'Gagal memulai pemindaian.';
    broadcastScanUpdate();
  }

  return { ok: true, scanId };
}

function mergePageQuestions(scanId, questions) {
  let buffer = scanBuffers.get(scanId);
  if (!buffer) {
    buffer = new Map();
    scanBuffers.set(scanId, buffer);
  }
  for (const q of questions || []) {
    if (!q || !q.id) continue;
    if (!buffer.has(q.id)) {
      buffer.set(q.id, { ...q, _order: buffer.size });
    }
  }
  if (activeScan.scanId === scanId) {
    activeScan.collectedCount = buffer.size;
  }
}

async function finalizeScan(scanId, meta) {
  const buffer = scanBuffers.get(scanId) || new Map();
  const sortedQuestions = Array.from(buffer.values())
    .sort((a, b) => {
      const pageDiff = (Number(a.pageIndex) || 0) - (Number(b.pageIndex) || 0);
      if (pageDiff !== 0) return pageDiff;
      return (a._order || 0) - (b._order || 0);
    })
    .map(({ _order, ...rest }) => rest);

  const autoAction = activeScan.scanId === scanId ? activeScan.autoAction : 'view';
  const scanTabId = activeScan.scanId === scanId ? activeScan.tabId : null;
  const ssEnabled = autoAction === 'ss';
  const autoAi = autoAction === 'ai' || autoAction === 'ai-fill';

  const scanData = {
    meta: {
      ...(meta || {}),
      totalQuestions: sortedQuestions.length,
      ssEnabled
    },
    questions: sortedQuestions,
    scannedAt: new Date().toLocaleString('id-ID')
  };

  await chrome.storage.local.set({ eldiruLatestScan: scanData });
  scanBuffers.delete(scanId);

  if (activeScan.scanId === scanId) {
    activeScan.status = 'done';
    activeScan.collectedCount = sortedQuestions.length;
    activeScan.statusText = ssEnabled
      ? 'Selesai. Membuka halaman untuk mengunduh screenshot...'
      : autoAction === 'ai-fill'
        ? `Scan selesai (${sortedQuestions.length} soal). Lanjut jawab AI & isi otomatis...`
        : autoAi
          ? `Scan selesai (${sortedQuestions.length} soal). Mengirim otomatis ke AI...`
          : `Selesai! ${sortedQuestions.length} soal siap dibuka.`;
    broadcastScanUpdate();
  }

  if (ssEnabled) {
    const viewerUrl = chrome.runtime.getURL('viewer.html?autoss=1');
    await chrome.tabs.create({ url: viewerUrl });
  } else if (autoAi && sortedQuestions.length > 0) {
    const storedPrefs = await chrome.storage.local.get(['eldiruPopupPrefs']).catch(() => ({}));
    const autoAdvance = storedPrefs?.eldiruPopupPrefs?.autoAdvance !== false;
    handleStartAiSolve({
      tabId: scanTabId,
      autoFill: autoAction === 'ai-fill' ? true : undefined,
      autoAdvance
    }).catch(() => {});
  }
}

function captureVisibleTabRateLimited(windowId) {
  const task = captureQueue.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, MIN_CAPTURE_INTERVAL_MS - (now - lastCaptureAt));
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    try {
      lastCaptureAt = Date.now();
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      return { ok: true, dataUrl };
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg.toLowerCase().includes('quota') || msg.includes('MAX_CAPTURE_VISIBLE_TAB')) {
        await sleep(750);
        lastCaptureAt = Date.now();
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
        return { ok: true, dataUrl };
      }
      throw err;
    }
  });

  captureQueue = task.catch(() => {});
  return task;
}

async function processCurrentFillPage(fillId) {
  if (activeFill.fillId !== fillId || activeFill.status !== 'running') {
    return;
  }

  try {
    await ensureInjected(activeFill.tabId);
    const res = await chrome.tabs.sendMessage(activeFill.tabId, {
      type: 'ELDIRU_FILL_CURRENT_PAGE',
      answers: activeFill.answers
    });

    if (activeFill.fillId !== fillId || activeFill.status !== 'running') {
      return;
    }

    if (!res?.ok) {
      throw new Error(res?.error || 'Gagal mengisi soal di halaman aktif.');
    }

    const filledSet = new Set(activeFill.filledQnos);
    for (const qno of res.filled || []) {
      filledSet.add(String(qno));
    }
    activeFill.filledQnos = Array.from(filledSet);

    for (const f of res.failed || []) {
      if (!activeFill.failedItems.some((item) => item.qno === f.qno)) {
        activeFill.failedItems.push(f);
      }
    }

    activeFill.pagesProcessed += 1;
    if (Number.isInteger(res.currentPageIndex) && !activeFill.visitedPages.includes(res.currentPageIndex)) {
      activeFill.visitedPages.push(res.currentPageIndex);
    }

    const remainingKeys = Object.keys(activeFill.answers).filter((k) => !filledSet.has(k));
    const shouldAdvance =
      activeFill.autoAdvance &&
      remainingKeys.length > 0 &&
      res.canAdvance &&
      !res.isLastPage &&
      res.nextPageIndex !== null &&
      !activeFill.visitedPages.includes(res.nextPageIndex);

    if (shouldAdvance) {
      activeFill.statusText = `Halaman ${res.currentPageIndex + 1} diisi (${activeFill.filledQnos.length}/${activeFill.totalAnswers}). Pindah ke halaman ${res.nextPageIndex + 1}...`;
      activeFill.waitingForLoad = true;
      broadcastFillUpdate();

      await sleep(activeFill.delayMs);
      if (activeFill.fillId !== fillId || activeFill.status !== 'running') {
        return;
      }

      clearFillLoadTimer();
      fillLoadTimer = setTimeout(() => {
        if (activeFill.fillId === fillId && activeFill.status === 'running' && activeFill.waitingForLoad) {
          activeFill.status = 'error';
          activeFill.waitingForLoad = false;
          activeFill.error = 'Batas waktu tunggu muat halaman berikutnya terlewati (20 detik).';
          activeFill.statusText = activeFill.error;
          broadcastFillUpdate();
        }
      }, 20000);

      const clickRes = await chrome.tabs.sendMessage(activeFill.tabId, {
        type: 'ELDIRU_CLICK_NEXT_PAGE'
      });

      if (!clickRes?.ok) {
        clearFillLoadTimer();
        activeFill.waitingForLoad = false;
        activeFill.status = 'done';
        activeFill.statusText = `Selesai! ${activeFill.filledQnos.length} dari ${activeFill.totalAnswers} jawaban diisi di ${activeFill.pagesProcessed} halaman. Periksa kembali sebelum Finish attempt.`;
        broadcastFillUpdate();
      }
      return;
    }

    clearFillLoadTimer();
    activeFill.waitingForLoad = false;
    activeFill.status = 'done';
    activeFill.statusText = `Selesai! ${activeFill.filledQnos.length} dari ${activeFill.totalAnswers} jawaban berhasil diisi di ${activeFill.pagesProcessed} halaman. Periksa kembali sebelum Finish attempt.`;
    broadcastFillUpdate();
  } catch (err) {
    clearFillLoadTimer();
    activeFill.waitingForLoad = false;
    activeFill.status = 'error';
    activeFill.error = err?.message || 'Terjadi kesalahan saat mengisi jawaban.';
    activeFill.statusText = activeFill.error;
    broadcastFillUpdate();
  }
}

async function handleStartFill(payload) {
  const { tabId, answers = {}, autoAdvance = true, delayMs = 500 } = payload;
  clearFillLoadTimer();

  const keys = Object.keys(answers);
  if (keys.length === 0) {
    throw new Error('Tidak ada jawaban untuk diisi.');
  }

  const fillId = `fill_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  activeFill = {
    fillId,
    tabId,
    status: 'running',
    answers,
    totalAnswers: keys.length,
    filledQnos: [],
    failedItems: [],
    pagesProcessed: 0,
    visitedPages: [],
    autoAdvance: Boolean(autoAdvance),
    delayMs: Number.isFinite(Number(delayMs)) ? Math.max(150, Number(delayMs)) : 500,
    waitingForLoad: false,
    statusText: 'Mengisi jawaban pada halaman aktif...',
    error: ''
  };
  broadcastFillUpdate();

  processCurrentFillPage(fillId);
  return { ok: true, fillId };
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (
    activeFill.status !== 'running' ||
    !activeFill.waitingForLoad ||
    tabId !== activeFill.tabId ||
    changeInfo.status !== 'complete'
  ) {
    return;
  }

  clearFillLoadTimer();
  activeFill.waitingForLoad = false;

  const currentUrl = String(tab?.url || '').toLowerCase();
  if (currentUrl.includes('/login/index.php')) {
    activeFill.status = 'error';
    activeFill.error = 'Sesi Eldiru habis dan diarahkan ke login.';
    activeFill.statusText = activeFill.error;
    broadcastFillUpdate();
    return;
  }

  if (currentUrl.includes('/mod/quiz/summary.php') || currentUrl.includes('/mod/quiz/review.php')) {
    activeFill.status = 'done';
    activeFill.statusText = `Selesai! ${activeFill.filledQnos.length} dari ${activeFill.totalAnswers} jawaban berhasil diisi di ${activeFill.pagesProcessed} halaman. Halaman ringkasan tercapai.`;
    broadcastFillUpdate();
    return;
  }

  const currentFillId = activeFill.fillId;
  sleep(350).then(() => {
    processCurrentFillPage(currentFillId);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'BG_DETECT_TAB') {
    handleDetectTab(message.tabId)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err?.message || 'Tidak dapat mengakses tab ini (halaman browser sistem tidak didukung).'
        });
      });
    return true;
  }

  if (message.type === 'BG_LIST_COURSE_MATERIALS') {
    handleListCourseMaterials(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err?.message || 'Gagal membaca daftar materi course dari Eldiru.'
        });
      });
    return true;
  }

  if (message.type === 'BG_FETCH_COURSE_MATERIAL') {
    handleFetchCourseMaterial(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err?.message || 'Gagal mengunduh materi course dari Eldiru.'
        });
      });
    return true;
  }

  if (message.type === 'BG_GET_SCAN_STATE') {
    chrome.storage.local.get(['eldiruLatestScan'])
      .then((stored) => {
        const latest = stored?.eldiruLatestScan;
        sendResponse({
          ok: true,
          scan: { ...activeScan },
          hasLatestScan: Boolean(latest && Array.isArray(latest.questions) && latest.questions.length > 0),
          latestSummary: latest
            ? {
                quizTitle: latest.meta?.quizTitle || 'Quiz Eldiru',
                totalQuestions: latest.questions?.length || 0,
                scannedAt: latest.scannedAt || ''
              }
            : null
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Gagal membaca status.' }));
    return true;
  }

  if (message.type === 'BG_START_SCAN') {
    handleStartScan(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        activeScan.status = 'error';
        activeScan.error = err?.message || 'Gagal memulai scan.';
        broadcastScanUpdate();
        sendResponse({ ok: false, error: activeScan.error });
      });
    return true;
  }

  if (message.type === 'BG_ABORT_SCAN') {
    if (activeScan.tabId && activeScan.status === 'running') {
      chrome.tabs.sendMessage(activeScan.tabId, { type: 'ELDIRU_ABORT_SCAN' }).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'BG_OPEN_VIEWER') {
    const viewerUrl = chrome.runtime.getURL(message.autoSs ? 'viewer.html?autoss=1' : 'viewer.html');
    chrome.tabs.create({ url: viewerUrl })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message }));
    return true;
  }

  if (message.type === 'BG_CAPTURE_VISIBLE_TAB') {
    Promise.resolve(sender?.tab?.windowId)
      .then(async (winId) => {
        if (winId !== undefined) return winId;
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        return tabs[0]?.windowId;
      })
      .then((windowId) => {
        if (windowId === undefined) {
          throw new Error('Window tab tidak ditemukan.');
        }
        return captureVisibleTabRateLimited(windowId);
      })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Gagal mengambil tangkapan layar.' }));
    return true;
  }

  if (message.type === 'ELDIRU_SCAN_PROGRESS') {
    if (activeScan.scanId === message.scanId) {
      activeScan.status = 'running';
      activeScan.current = message.current || 0;
      activeScan.total = message.total || 0;
      activeScan.statusText = message.statusText || '';
      broadcastScanUpdate();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'ELDIRU_SCAN_PAGE_RESULT') {
    mergePageQuestions(message.scanId, message.questions);
    broadcastScanUpdate();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'ELDIRU_SCAN_DONE') {
    finalizeScan(message.scanId, message.meta)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        if (activeScan.scanId === message.scanId) {
          activeScan.status = 'error';
          activeScan.error = err?.message || 'Gagal menyimpan hasil scan.';
          broadcastScanUpdate();
        }
        sendResponse({ ok: false, error: err?.message });
      });
    return true;
  }

  if (message.type === 'ELDIRU_SCAN_ERROR') {
    scanBuffers.delete(message.scanId);
    if (activeScan.scanId === message.scanId) {
      activeScan.status = 'error';
      activeScan.error = message.error || 'Pemindaian gagal.';
      activeScan.statusText = activeScan.error;
      broadcastScanUpdate();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'ELDIRU_SCAN_ABORTED') {
    scanBuffers.delete(message.scanId);
    if (activeScan.scanId === message.scanId) {
      activeScan.status = 'aborted';
      activeScan.statusText = 'Pemindaian dibatalkan oleh pengguna.';
      broadcastScanUpdate();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'BG_GET_FILL_STATE') {
    sendResponse({ ok: true, fill: publicFillState() });
    return false;
  }

  if (message.type === 'BG_START_FILL') {
    handleStartFill(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        clearFillLoadTimer();
        activeFill.status = 'error';
        activeFill.waitingForLoad = false;
        activeFill.error = err?.message || 'Gagal memulai pengisian jawaban.';
        activeFill.statusText = activeFill.error;
        broadcastFillUpdate();
        sendResponse({ ok: false, error: activeFill.error });
      });
    return true;
  }

  if (message.type === 'BG_ABORT_FILL') {
    clearFillLoadTimer();
    if (activeFill.status === 'running') {
      activeFill.status = 'aborted';
      activeFill.waitingForLoad = false;
      activeFill.statusText = `Pengisian dihentikan (${activeFill.filledQnos.length}/${activeFill.totalAnswers} terisi).`;
      broadcastFillUpdate();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'BG_GET_AI_CONFIG') {
    loadAiConfig()
      .then((config) => sendResponse({ ok: true, config }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Gagal membaca pengaturan AI.' }));
    return true;
  }

  if (message.type === 'BG_SAVE_AI_CONFIG') {
    saveAiConfig(message.config)
      .then((config) => sendResponse({ ok: true, config }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Gagal menyimpan pengaturan AI.' }));
    return true;
  }

  if (message.type === 'BG_GET_AI_STATE') {
    sendResponse({ ok: true, ai: publicAiState() });
    return false;
  }

  if (message.type === 'BG_START_AI_SOLVE') {
    handleStartAiSolve(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        activeAi.status = 'error';
        activeAi.error = err?.message || 'Gagal memulai proses AI.';
        activeAi.statusText = activeAi.error;
        broadcastAiUpdate();
        sendResponse({ ok: false, error: activeAi.error });
      });
    return true;
  }

  if (message.type === 'BG_ABORT_AI_SOLVE') {
    handleAbortAiSolve()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message }));
    return true;
  }

  if (message.type === 'BG_TEST_AI_CONNECTION') {
    handleTestAiConnection(message.config)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Gagal mengecek koneksi AI.' }));
    return true;
  }

  if (message.type === 'BG_GET_BRIDGE_STATUS') {
    loadAiConfig()
      .then((cfg) => {
        const url = globalThis.EldiruAiClient.normalizeBridgeUrl(message.bridgeUrl || cfg.agyBridgeUrl);
        return probeAgyBridgeHealth(url, 1400).then((probe) => ({
          ok: true,
          running: probe.ok,
          bridgeUrl: url,
          health: probe.data
        }));
      })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, running: false, error: err?.message }));
    return true;
  }

  if (message.type === 'BG_GET_AGY_MODELS') {
    loadAiConfig()
      .then(async (cfg) => {
        const url = globalThis.EldiruAiClient.normalizeBridgeUrl(message.bridgeUrl || cfg.agyBridgeUrl);
        const query = message.refresh ? '?refresh=1' : '';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
          const res = await fetch(`${url}/models${query}`, { signal: controller.signal });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok || !Array.isArray(data.models)) {
            throw new Error(data?.error || `Gagal mengambil model AGY (HTTP ${res.status}).`);
          }
          await chrome.storage.local.set({ eldiruAgyAccountModels: data.models }).catch(() => {});
          return { ok: true, models: data.models };
        } finally {
          clearTimeout(timer);
        }
      })
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err?.name === 'AbortError' ? 'Waktu tunggu memuat model AGY habis.' : err?.message || 'Gagal memuat model AGY.'
        })
      );
    return true;
  }

  if (message.type === 'BG_START_AGY_BRIDGE') {
    handleStartAgyBridge(message.bridgeUrl)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          running: false,
          error: err?.message || 'Gagal mengaktifkan Bridge AGY CLI.'
        })
      );
    return true;
  }

  if (message.type === 'BG_STOP_AGY_BRIDGE') {
    handleStopAgyBridge(message.bridgeUrl)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          running: true,
          error: err?.message || 'Gagal mematikan Bridge AGY CLI.'
        })
      );
    return true;
  }

  if (message.type === 'BG_OPEN_GEMINI_WEB') {
    loadAiConfig()
      .then(async (cfg) => {
        const targetUrl = globalThis.EldiruAiClient.normalizeGeminiWebUrl(message.url || cfg.geminiWebUrl);
        const existing = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
        if (existing[0]?.id) {
          await chrome.tabs.update(existing[0].id, { active: true });
          if (existing[0].windowId !== undefined) {
            await chrome.windows.update(existing[0].windowId, { focused: true }).catch(() => {});
          }
        } else {
          await chrome.tabs.create({ url: targetUrl, active: true });
        }
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: err?.message }));
    return true;
  }

  if (message.type === 'QWEAZ_GEMINI_WEB_PROGRESS') {
    if (activeAi.status === 'running' && activeAi.solveId === message.solveId) {
      activeAi.statusText = message.statusText || activeAi.statusText;
      if (message.statusText) pushAiLog(message.statusText);
      broadcastAiUpdate();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'QWEAZ_GEMINI_WEB_WAKE_ME') {
    const geminiTabId = sender?.tab?.id ?? activeAi.geminiTabId;
    const returnTabId = activeAi.tabId;
    const holdMs = Math.min(900, Math.max(250, Number(message.holdMs) || 400));

    (async () => {
      try {
        if (!geminiTabId) {
          sendResponse({ ok: true, woke: false });
          return;
        }
        const gTab = await chrome.tabs.get(geminiTabId).catch(() => null);
        if (!gTab?.id) {
          sendResponse({ ok: true, woke: false });
          return;
        }

        // Case 1: Separate popup window (minimized_popup) — briefly un-minimize without stealing focus
        if (activeAi.ownedGeminiWindowId && gTab.windowId === activeAi.ownedGeminiWindowId) {
          await chrome.windows
            .update(activeAi.ownedGeminiWindowId, { state: 'normal', focused: false })
            .catch(() => {});
          await sleep(holdMs);
          if (activeAi.status === 'running') {
            await chrome.windows
              .update(activeAi.ownedGeminiWindowId, { state: 'minimized' })
              .catch(() => {});
          }
          sendResponse({ ok: true, woke: true, mode: 'popup' });
          return;
        }

        // Case 2: Background tab in the same window OR another browser window
        const rTab = returnTabId ? await chrome.tabs.get(returnTabId).catch(() => null) : null;
        if (!gTab.active) {
          await chrome.tabs.update(gTab.id, { active: true }).catch(() => {});
          await sleep(holdMs);
          if (rTab?.id && rTab.id !== gTab.id && rTab.windowId === gTab.windowId) {
            await chrome.tabs.update(rTab.id, { active: true }).catch(() => {});
          }
          sendResponse({ ok: true, woke: true, mode: 'tab' });
          return;
        }
      } catch (_) {
        // ignore tab/window errors
      }
      sendResponse({ ok: true, woke: false });
    })();
    return true;
  }

  if (message.type === 'QWEAZ_GEMINI_WEB_DONE') {
    if (pendingGeminiWebJob && pendingGeminiWebJob.solveId === message.solveId) {
      pendingGeminiWebJob.resolve(message.text || '');
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'QWEAZ_GEMINI_WEB_ERROR') {
    if (pendingGeminiWebJob && pendingGeminiWebJob.solveId === message.solveId) {
      pendingGeminiWebJob.reject(new Error(message.error || 'Gemini Web gagal memproses.'));
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
