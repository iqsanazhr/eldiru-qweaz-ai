(function () {
  'use strict';

  const MODE_LABELS = {
    attempt: 'Attempt',
    review: 'Review',
    summary: 'Summary',
    generic: 'Quiz'
  };

  const TAB_ORDER = ['capture', 'input', 'ai'];

  const GEMINI_WEB_MODE_HINTS = {
    same_window_bg:
      'Berjalan di tab latar pada jendela browser yang sama dengan Eldiru (tidak membuka jendela baru / app desktop).',
    focus_tab:
      'Membuka atau memakai tab Gemini di jendela browser yang sama dan langsung memfokuskannya agar proses terlihat live.',
    minimized_popup:
      'Membuka Gemini di jendela popup terpisah dalam keadaan minimized di taskbar Windows.'
  };

  let activeTabId = null;
  let detectedData = null;
  let parsedInput = { ok: false, count: 0, answers: {}, formatDetected: 'none', error: '' };
  let aiConfig = null;
  let aiContext = null;
  let hasLatestScan = false;
  let isFillRunning = false;
  let isAiRunning = false;
  let isBridgeRunning = false;
  let isBridgeBusy = false;
  let copyMdTimer = null;
  let eldiruCourseData = null;
  let eldiruSourceTabId = null;
  let selectedEldiruMaterialIds = new Set();
  let isEldiruMaterialsBusy = false;
  let cachedAgyAccountModels = [];
  let agyModelFamilies = [];
  let agyFamilyPreferredTier = new Map();
  let isLoadingAgyModels = false;

  const els = {
    tabCaptureBtn: document.getElementById('tabCaptureBtn'),
    tabInputBtn: document.getElementById('tabInputBtn'),
    tabAiBtn: document.getElementById('tabAiBtn'),
    statusBar: document.getElementById('statusBar'),
    capturePanel: document.getElementById('capturePanel'),
    inputPanel: document.getElementById('inputPanel'),
    aiPanel: document.getElementById('aiPanel'),
    statusLoading: document.getElementById('statusLoading'),
    statusMessage: document.getElementById('statusMessage'),
    statusReady: document.getElementById('statusReady'),
    quizTitle: document.getElementById('quizTitle'),
    statusStats: document.getElementById('statusStats'),
    quizModeChip: document.getElementById('quizModeChip'),
    aiProgressCard: document.getElementById('aiProgressCard'),
    aiProgressText: document.getElementById('aiProgressText'),
    aiProgressTimer: document.getElementById('aiProgressTimer'),
    aiProviderBadge: document.getElementById('aiProviderBadge'),
    aiProgressBar: document.getElementById('aiProgressBar'),
    aiProgressLog: document.getElementById('aiProgressLog'),
    aiProgressSub: document.getElementById('aiProgressSub'),
    btnAbortAi: document.getElementById('btnAbortAi'),
    aiGlobalFeedback: document.getElementById('aiGlobalFeedback'),
    simpleProviderChip: document.getElementById('simpleProviderChip'),
    activeAiLabelInline: document.getElementById('activeAiLabelInline'),
    btnSimpleRun: document.getElementById('btnSimpleRun'),
    captureCountChip: document.getElementById('captureCountChip'),
    optAutoAiAfterScan: document.getElementById('optAutoAiAfterScan'),
    optDownloadSs: document.getElementById('optDownloadSs'),
    quickContextSummary: document.getElementById('quickContextSummary'),
    btnQuickContext: document.getElementById('btnQuickContext'),
    sequentialNotice: document.getElementById('sequentialNotice'),
    lockedCountText: document.getElementById('lockedCountText'),
    progressCard: document.getElementById('progressCard'),
    progressText: document.getElementById('progressText'),
    progressCount: document.getElementById('progressCount'),
    progressBar: document.getElementById('progressBar'),
    collectedInfo: document.getElementById('collectedInfo'),
    btnAbort: document.getElementById('btnAbort'),
    scanFeedback: document.getElementById('scanFeedback'),
    btnStartScan: document.getElementById('btnStartScan'),
    resultActions: document.getElementById('resultActions'),
    btnSolveLatestAi: document.getElementById('btnSolveLatestAi'),
    btnCopyMd: document.getElementById('btnCopyMd'),
    btnOpenLatest: document.getElementById('btnOpenLatest'),
    inputAnswersText: document.getElementById('inputAnswersText'),
    btnSolveFromInput: document.getElementById('btnSolveFromInput'),
    btnClearInput: document.getElementById('btnClearInput'),
    inputParseStatus: document.getElementById('inputParseStatus'),
    inputCountChip: document.getElementById('inputCountChip'),
    optAutoAdvance: document.getElementById('optAutoAdvance'),
    fillProgressCard: document.getElementById('fillProgressCard'),
    fillProgressText: document.getElementById('fillProgressText'),
    fillProgressCount: document.getElementById('fillProgressCount'),
    fillProgressBar: document.getElementById('fillProgressBar'),
    fillPagesInfo: document.getElementById('fillPagesInfo'),
    btnAbortFill: document.getElementById('btnAbortFill'),
    fillFeedback: document.getElementById('fillFeedback'),
    btnStartFill: document.getElementById('btnStartFill'),
    aiConfigStatusChip: document.getElementById('aiConfigStatusChip'),
    btnProviderGeminiWeb: document.getElementById('btnProviderGeminiWeb'),
    btnProviderGeminiApi: document.getElementById('btnProviderGeminiApi'),
    btnProviderAgyCli: document.getElementById('btnProviderAgyCli'),
    aiSectionGeminiWeb: document.getElementById('aiSectionGeminiWeb'),
    aiSectionGeminiApi: document.getElementById('aiSectionGeminiApi'),
    aiSectionAgyCli: document.getElementById('aiSectionAgyCli'),
    btnWebModeSameBg: document.getElementById('btnWebModeSameBg'),
    btnWebModeFocus: document.getElementById('btnWebModeFocus'),
    btnWebModePopup: document.getElementById('btnWebModePopup'),
    geminiWebModeHint: document.getElementById('geminiWebModeHint'),
    inputGeminiWebUrl: document.getElementById('inputGeminiWebUrl'),
    btnOpenGeminiWeb: document.getElementById('btnOpenGeminiWeb'),
    optGeminiWebAutoClose: document.getElementById('optGeminiWebAutoClose'),
    optGeminiWebNewChat: document.getElementById('optGeminiWebNewChat'),
    inputGeminiApiKey: document.getElementById('inputGeminiApiKey'),
    btnToggleApiKey: document.getElementById('btnToggleApiKey'),
    inputGeminiModel: document.getElementById('inputGeminiModel'),
    geminiModelOptions: document.getElementById('geminiModelOptions'),
    optGeminiIncludeImages: document.getElementById('optGeminiIncludeImages'),
    agyBridgeStatusDot: document.getElementById('agyBridgeStatusDot'),
    agyBridgeStatusText: document.getElementById('agyBridgeStatusText'),
    btnToggleAgyBridge: document.getElementById('btnToggleAgyBridge'),
    inputAgyBridgeUrl: document.getElementById('inputAgyBridgeUrl'),
    inputAgyModel: document.getElementById('inputAgyModel'),
    btnAgyModelTrigger: document.getElementById('btnAgyModelTrigger'),
    agyModelTriggerIcon: document.getElementById('agyModelTriggerIcon'),
    agyModelTriggerName: document.getElementById('agyModelTriggerName'),
    agyModelTriggerEffort: document.getElementById('agyModelTriggerEffort'),
    btnRefreshAgyModels: document.getElementById('btnRefreshAgyModels'),
    agyModelPicker: document.getElementById('agyModelPicker'),
    agyModelFamilyCount: document.getElementById('agyModelFamilyCount'),
    agyModelFamilyList: document.getElementById('agyModelFamilyList'),
    agyEffortSection: document.getElementById('agyEffortSection'),
    agyEffortHeading: document.getElementById('agyEffortHeading'),
    agyEffortValueLabel: document.getElementById('agyEffortValueLabel'),
    agyEffortTrackFill: document.getElementById('agyEffortTrackFill'),
    agyEffortDots: document.getElementById('agyEffortDots'),
    inputAgyEffortSlider: document.getElementById('inputAgyEffortSlider'),
    optAutoFillAfterSolve: document.getElementById('optAutoFillAfterSolve'),
    contextCard: document.getElementById('contextCard'),
    contextSummaryChip: document.getElementById('contextSummaryChip'),
    optContextEnabled: document.getElementById('optContextEnabled'),
    inputContextFiles: document.getElementById('inputContextFiles'),
    btnAddContextFiles: document.getElementById('btnAddContextFiles'),
    btnLoadEldiruMaterials: document.getElementById('btnLoadEldiruMaterials'),
    btnClearContext: document.getElementById('btnClearContext'),
    eldiruCoursePicker: document.getElementById('eldiruCoursePicker'),
    eldiruCoursePickerTitle: document.getElementById('eldiruCoursePickerTitle'),
    eldiruCoursePickerCount: document.getElementById('eldiruCoursePickerCount'),
    btnCloseEldiruPicker: document.getElementById('btnCloseEldiruPicker'),
    inputEldiruMaterialSearch: document.getElementById('inputEldiruMaterialSearch'),
    eldiruMaterialList: document.getElementById('eldiruMaterialList'),
    btnSelectAllEldiruMaterials: document.getElementById('btnSelectAllEldiruMaterials'),
    btnImportEldiruMaterials: document.getElementById('btnImportEldiruMaterials'),
    contextFileList: document.getElementById('contextFileList'),
    inputContextText: document.getElementById('inputContextText'),
    contextFeedback: document.getElementById('contextFeedback'),
    aiTestFeedback: document.getElementById('aiTestFeedback'),
    btnTestAi: document.getElementById('btnTestAi'),
    btnSolveFromAiTab: document.getElementById('btnSolveFromAiTab')
  };

  function getTabButton(tabName) {
    if (tabName === 'input') return els.tabInputBtn;
    if (tabName === 'ai') return els.tabAiBtn;
    return els.tabCaptureBtn;
  }

  function switchTab(tabName, moveFocus = false) {
    const target = TAB_ORDER.includes(tabName) ? tabName : 'capture';

    const map = [
      { name: 'capture', btn: els.tabCaptureBtn, panel: els.capturePanel },
      { name: 'input', btn: els.tabInputBtn, panel: els.inputPanel },
      { name: 'ai', btn: els.tabAiBtn, panel: els.aiPanel }
    ];

    for (const item of map) {
      const active = item.name === target;
      item.btn.classList.toggle('active', active);
      item.btn.setAttribute('aria-selected', String(active));
      item.btn.tabIndex = active ? 0 : -1;
      item.panel.classList.toggle('hidden', !active);
    }

    els.statusBar.classList.toggle('hidden', target === 'ai');

    if (moveFocus) {
      getTabButton(target).focus();
    }
    if (target === 'ai' && aiConfig?.provider === 'agy_cli') {
      refreshAgyBridgeStatus();
    }
    chrome.storage.local.set({ eldiruActivePopupTab: target }).catch(() => {});
  }

  function renderBridgeUi(state, label) {
    els.agyBridgeStatusDot.classList.remove('is-on', 'is-off', 'is-busy');
    if (state === 'on') {
      isBridgeRunning = true;
      els.agyBridgeStatusDot.classList.add('is-on');
      els.agyBridgeStatusText.textContent = label || 'Bridge: Aktif';
      els.btnToggleAgyBridge.textContent = 'Matikan Bridge';
      els.btnToggleAgyBridge.classList.add('is-stop');
    } else if (state === 'busy') {
      els.agyBridgeStatusDot.classList.add('is-busy');
      els.agyBridgeStatusText.textContent = label || 'Bridge: Memproses...';
      els.btnToggleAgyBridge.classList.remove('is-stop');
    } else {
      isBridgeRunning = false;
      els.agyBridgeStatusDot.classList.add('is-off');
      els.agyBridgeStatusText.textContent = label || 'Bridge: Mati';
      els.btnToggleAgyBridge.textContent = 'Aktifkan Bridge';
      els.btnToggleAgyBridge.classList.remove('is-stop');
    }
    els.btnToggleAgyBridge.disabled = isBridgeBusy;
  }

  const VENDOR_ICON_SVGS = {
    gemini:
      '<svg viewBox="0 0 24 24" fill="none"><defs><linearGradient id="gemSpk" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#4285F4"/><stop offset="50%" stop-color="#8B5CF6"/><stop offset="100%" stop-color="#34A853"/></linearGradient></defs><path d="M12 2C12.8 7.4 16.6 11.2 22 12C16.6 12.8 12.8 16.6 12 22C11.2 16.6 7.4 12.8 2 12C7.4 11.2 11.2 7.4 12 2Z" fill="url(#gemSpk)"/></svg>',
    claude:
      '<svg viewBox="0 0 24 24" fill="none"><path d="M12 2.5v19M2.5 12h19M5.3 5.3l13.4 13.4M18.7 5.3L5.3 18.7" stroke="#C96A42" stroke-width="2.2" stroke-linecap="round"/></svg>',
    orchestrator:
      '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" fill="#5B6CF0"/><circle cx="12" cy="4.5" r="2" fill="#437CEF"/><circle cx="18.5" cy="16" r="2" fill="#8B5CF6"/><circle cx="5.5" cy="16" r="2" fill="#2A5BC4"/><path d="M12 6.5V9M14.6 13.5l2.2 1.4M9.4 13.5l-2.2 1.4" stroke="#6B7CF0" stroke-width="1.5" stroke-linecap="round"/></svg>',
    other:
      '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="6" fill="#437CEF"/></svg>'
  };

  function getVendorIconSvg(vendor) {
    return VENDOR_ICON_SVGS[vendor] || VENDOR_ICON_SVGS.other;
  }

  function findActiveFamilyAndTier(modelId) {
    for (const fam of agyModelFamilies) {
      const idx = fam.tiers.findIndex((t) => t.id === modelId);
      if (idx !== -1) {
        return { family: fam, tierIndex: idx, tier: fam.tiers[idx] };
      }
    }
    if (agyModelFamilies.length > 0) {
      const fam = agyModelFamilies[0];
      return { family: fam, tierIndex: 0, tier: fam.tiers[0] };
    }
    return null;
  }

  function updateEffortSliderVisual(family, tierIndex) {
    if (!family || family.tiers.length <= 1) {
      els.agyEffortSection.classList.add('hidden');
      return;
    }
    els.agyEffortSection.classList.remove('hidden');
    els.agyEffortHeading.textContent = family.isEffortFamily ? 'Reasoning Effort' : 'Varian Model';
    const maxIdx = family.tiers.length - 1;
    const clampedIdx = Math.max(0, Math.min(maxIdx, tierIndex));
    const activeTier = family.tiers[clampedIdx];

    els.agyEffortValueLabel.textContent = activeTier.label;
    els.inputAgyEffortSlider.min = '0';
    els.inputAgyEffortSlider.max = String(maxIdx);
    els.inputAgyEffortSlider.value = String(clampedIdx);

    const ratio = maxIdx > 0 ? clampedIdx / maxIdx : 1;
    // Align purple gradient pill edge cleanly with the 24px circular thumb at every stop
    els.agyEffortTrackFill.style.width = `calc(24px + (100% - 24px) * ${ratio})`;
    els.agyEffortTrackFill.dataset.effort = String(activeTier.label || 'medium').toLowerCase();

    els.agyEffortDots.innerHTML = '';
    for (let i = 0; i <= maxIdx; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'agy-effort-dot';
      els.agyEffortDots.appendChild(dot);
    }
  }

  function renderAgyModelSelect(models, preferredId = '') {
    const list = Array.isArray(models) ? models.filter((m) => m && m.id) : [];
    const targetId = String(preferredId || els.inputAgyModel.value || aiConfig?.agyModel || '').trim();
    agyModelFamilies = globalThis.EldiruAiClient.groupAgyModelsByFamily(list);

    if (agyModelFamilies.length === 0) {
      const fallbackId = targetId || 'gemini-4-hydrogen-low';
      els.inputAgyModel.value = fallbackId;
      els.agyModelTriggerIcon.innerHTML = getVendorIconSvg('gemini');
      els.agyModelTriggerName.textContent = fallbackId;
      els.agyModelTriggerEffort.textContent = '';
      els.agyModelFamilyCount.textContent = '0 model';
      els.agyModelFamilyList.innerHTML =
        '<div class="eldiru-picker-empty">Aktifkan Bridge AGY CLI untuk memuat daftar model akun Anda.</div>';
      els.agyEffortSection.classList.add('hidden');
      return;
    }

    const found = findActiveFamilyAndTier(targetId);
    const activeFamily = found.family;
    const activeTierIdx = found.tierIndex;
    const activeTier = found.tier;

    els.inputAgyModel.value = activeTier.id;
    agyFamilyPreferredTier.set(activeFamily.key, activeTier.id);

    if (aiConfig && aiConfig.agyModel !== activeTier.id) {
      aiConfig.agyModel = activeTier.id;
      chrome.runtime.sendMessage({ type: 'BG_SAVE_AI_CONFIG', config: aiConfig }).catch(() => {});
    }

    els.agyModelTriggerIcon.innerHTML = getVendorIconSvg(activeFamily.vendor);
    els.agyModelTriggerName.textContent = activeFamily.familyName;
    els.agyModelTriggerEffort.textContent = activeTier.label !== 'Default' ? activeTier.label : '';
    els.agyModelFamilyCount.textContent = `${agyModelFamilies.length} model`;

    els.agyModelFamilyList.innerHTML = '';
    for (const fam of agyModelFamilies) {
      const isSelected = fam.key === activeFamily.key;
      const savedTierId = agyFamilyPreferredTier.get(fam.key);
      const displayTier =
        (isSelected ? activeTier : fam.tiers.find((t) => t.id === savedTierId)) ||
        fam.tiers.find((t) => /^medium$/i.test(t.label)) ||
        fam.tiers[0];

      const row = document.createElement('button');
      row.type = 'button';
      row.className = `agy-family-row${isSelected ? ' is-active' : ''}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', isSelected ? 'true' : 'false');

      const left = document.createElement('span');
      left.className = 'agy-family-row-left';

      const iconSpan = document.createElement('span');
      iconSpan.className = 'agy-vendor-icon';
      iconSpan.innerHTML = getVendorIconSvg(fam.vendor);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'agy-family-name';
      nameSpan.textContent = fam.familyName;

      left.append(iconSpan, nameSpan);
      if (displayTier && displayTier.label !== 'Default') {
        const tierSpan = document.createElement('span');
        tierSpan.className = 'agy-family-tier';
        tierSpan.textContent = displayTier.label;
        left.appendChild(tierSpan);
      }

      row.appendChild(left);
      if (isSelected) {
        const chk = document.createElement('span');
        chk.className = 'agy-family-check';
        chk.innerHTML =
          '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true"><path d="M4.5 10.5L8.2 14.2L15.5 6.3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        row.appendChild(chk);
      }

      row.addEventListener('click', () => {
        // Prefer matching the current effort label when switching families (e.g., High -> High)
        const currentLabel = activeTier.label.toLowerCase();
        const chosenTier =
          fam.tiers.find((t) => t.label.toLowerCase() === currentLabel) ||
          fam.tiers.find((t) => t.id === agyFamilyPreferredTier.get(fam.key)) ||
          fam.tiers.find((t) => /^medium$/i.test(t.label)) ||
          fam.tiers[0];
        if (!chosenTier) return;
        agyFamilyPreferredTier.set(fam.key, chosenTier.id);
        renderAgyModelSelect(cachedAgyAccountModels, chosenTier.id);
        persistAiConfig();
      });

      els.agyModelFamilyList.appendChild(row);
    }

    updateEffortSliderVisual(activeFamily, activeTierIdx);
  }

  async function syncAgyAccountModels(forceRefresh = false) {
    if (isLoadingAgyModels) return;
    isLoadingAgyModels = true;
    els.btnRefreshAgyModels.disabled = true;
    els.btnRefreshAgyModels.classList.add('is-spinning');

    try {
      const bridgeUrl = els.inputAgyBridgeUrl.value || aiConfig?.agyBridgeUrl || 'http://127.0.0.1:48321';
      let res = await chrome.runtime
        .sendMessage({
          type: 'BG_GET_AGY_MODELS',
          bridgeUrl,
          refresh: forceRefresh
        })
        .catch(() => null);

      // Direct loopback fallback if service worker is stale before Reload
      if (!res) {
        const cleanUrl = globalThis.EldiruAiClient.normalizeBridgeUrl(bridgeUrl);
        const direct = await fetch(`${cleanUrl}/models${forceRefresh ? '?refresh=1' : ''}`).catch(() => null);
        const data = direct ? await direct.json().catch(() => null) : null;
        if (direct?.ok && data?.ok && Array.isArray(data.models)) {
          res = { ok: true, models: data.models };
        }
      }

      if (res?.ok && Array.isArray(res.models) && res.models.length > 0) {
        cachedAgyAccountModels = res.models;
        await chrome.storage.local.set({ eldiruAgyAccountModels: res.models }).catch(() => {});
        renderAgyModelSelect(res.models, aiConfig?.agyModel || els.inputAgyModel.value);
        if (forceRefresh) {
          els.aiTestFeedback.textContent = `${res.models.length} model akun AGY CLI berhasil dimuat.`;
          els.aiTestFeedback.className = 'feedback-bar feedback-info';
        }
      } else if (forceRefresh) {
        els.aiTestFeedback.textContent =
          res?.error || 'Aktifkan Bridge AGY CLI terlebih dahulu untuk memuat daftar model akun.';
        els.aiTestFeedback.className = 'feedback-bar feedback-warn';
      }
    } catch (err) {
      if (forceRefresh) {
        els.aiTestFeedback.textContent = err?.message || 'Gagal memuat model akun AGY CLI.';
        els.aiTestFeedback.className = 'feedback-bar feedback-error';
      }
    } finally {
      isLoadingAgyModels = false;
      els.btnRefreshAgyModels.disabled = false;
      els.btnRefreshAgyModels.classList.remove('is-spinning');
    }
  }

  async function refreshAgyBridgeStatus() {
    if (isBridgeBusy) return;
    renderBridgeUi('busy', 'Bridge: Mengecek...');
    try {
      const url = els.inputAgyBridgeUrl.value || aiConfig?.agyBridgeUrl;
      const res = await chrome.runtime.sendMessage({
        type: 'BG_GET_BRIDGE_STATUS',
        bridgeUrl: url
      });
      if (res?.ok && res.running) {
        renderBridgeUi('on', 'Bridge: Aktif');
        syncAgyAccountModels(false);
      } else {
        renderBridgeUi('off', 'Bridge: Mati');
      }
    } catch (_) {
      renderBridgeUi('off', 'Bridge: Mati');
    }
  }

  async function toggleAgyBridge() {
    if (isBridgeBusy) return;
    const cfg = await persistAiConfig();
    isBridgeBusy = true;
    els.aiTestFeedback.classList.add('hidden');
    els.btnToggleAgyBridge.disabled = true;

    const turningOn = !isBridgeRunning;
    renderBridgeUi('busy', turningOn ? 'Menyalakan...' : 'Mematikan...');
    els.btnToggleAgyBridge.textContent = turningOn ? 'Menyalakan...' : 'Mematikan...';

    try {
      const res = await chrome.runtime.sendMessage({
        type: turningOn ? 'BG_START_AGY_BRIDGE' : 'BG_STOP_AGY_BRIDGE',
        bridgeUrl: cfg.agyBridgeUrl
      });

      if (res?.ok) {
        if (Array.isArray(res.models) && res.models.length > 0) {
          cachedAgyAccountModels = res.models;
          chrome.storage.local.set({ eldiruAgyAccountModels: res.models }).catch(() => {});
          renderAgyModelSelect(res.models, aiConfig?.agyModel);
        } else if (res.running) {
          syncAgyAccountModels(false);
        }
        renderBridgeUi(res.running ? 'on' : 'off');
        els.aiTestFeedback.textContent = res.message || (res.running ? 'Bridge aktif.' : 'Bridge dimatikan.');
        els.aiTestFeedback.className = 'feedback-bar feedback-info';
      } else {
        renderBridgeUi(res?.running ? 'on' : 'off');
        els.aiTestFeedback.textContent = res?.error || 'Gagal mengubah status bridge.';
        els.aiTestFeedback.className = 'feedback-bar feedback-error';
      }
    } catch (err) {
      renderBridgeUi('off');
      els.aiTestFeedback.textContent = err?.message || 'Gagal menghubungi service worker.';
      els.aiTestFeedback.className = 'feedback-bar feedback-error';
    } finally {
      isBridgeBusy = false;
      els.btnToggleAgyBridge.disabled = false;
    }
  }

  function populateDatalist(datalistEl, models) {
    if (!datalistEl || !Array.isArray(models)) return;
    datalistEl.innerHTML = '';
    for (const m of models) {
      if (!m?.id) continue;
      const opt = document.createElement('option');
      opt.value = m.id;
      if (m.name && m.name !== m.id) {
        opt.label = m.name;
      }
      datalistEl.appendChild(opt);
    }
  }

  function getProviderLabel(provider) {
    return globalThis.EldiruAiClient.PROVIDER_LABELS[provider] || 'Gemini Web';
  }

  function updateAiActionButtons() {
    const canSolve = hasLatestScan && !isAiRunning;
    const providerLabel = getProviderLabel(aiConfig?.provider || 'gemini_web');

    els.activeAiLabelInline.textContent = providerLabel;
    els.simpleProviderChip.textContent = providerLabel;
    els.aiConfigStatusChip.textContent = providerLabel;
    els.btnSolveLatestAi.textContent = isAiRunning
      ? `Memproses (${providerLabel})...`
      : `Jawab dengan ${providerLabel}`;
    els.btnSolveLatestAi.disabled = !canSolve;
    els.btnSolveFromInput.disabled = !canSolve;
    els.btnSolveFromAiTab.disabled = !canSolve;
  }

  function renderGeminiWebMode(mode) {
    const active = GEMINI_WEB_MODE_HINTS[mode] ? mode : 'same_window_bg';
    els.btnWebModeSameBg.classList.toggle('active', active === 'same_window_bg');
    els.btnWebModeFocus.classList.toggle('active', active === 'focus_tab');
    els.btnWebModePopup.classList.toggle('active', active === 'minimized_popup');
    els.geminiWebModeHint.textContent = GEMINI_WEB_MODE_HINTS[active];
  }

  function getSelectedGeminiWebMode() {
    if (els.btnWebModeFocus.classList.contains('active')) return 'focus_tab';
    if (els.btnWebModePopup.classList.contains('active')) return 'minimized_popup';
    return 'same_window_bg';
  }

  function renderProviderSections(provider) {
    const isWeb = provider === 'gemini_web';
    const isApi = provider === 'gemini_api';
    const isAgy = provider === 'agy_cli';

    els.btnProviderGeminiWeb.classList.toggle('active', isWeb);
    els.btnProviderGeminiApi.classList.toggle('active', isApi);
    els.btnProviderAgyCli.classList.toggle('active', isAgy);

    els.aiSectionGeminiWeb.classList.toggle('hidden', !isWeb);
    els.aiSectionGeminiApi.classList.toggle('hidden', !isApi);
    els.aiSectionAgyCli.classList.toggle('hidden', !isAgy);
    if (isAgy) {
      refreshAgyBridgeStatus();
    }
  }

  function applyAiConfigToForm(cfg) {
    aiConfig = globalThis.EldiruAiClient.normalizeAiConfig(cfg);
    renderProviderSections(aiConfig.provider);
    renderGeminiWebMode(aiConfig.geminiWebWindowMode);

    els.inputGeminiWebUrl.value = aiConfig.geminiWebUrl;
    els.optGeminiWebAutoClose.checked = aiConfig.geminiWebAutoClose;
    els.optGeminiWebNewChat.checked = aiConfig.geminiWebNewChat;

    els.inputGeminiApiKey.value = aiConfig.geminiApiKey;
    els.inputGeminiModel.value = aiConfig.geminiModel;
    els.optGeminiIncludeImages.checked = aiConfig.geminiIncludeImages;

    els.inputAgyBridgeUrl.value = aiConfig.agyBridgeUrl;
    renderAgyModelSelect(cachedAgyAccountModels, aiConfig.agyModel);

    els.optAutoFillAfterSolve.checked = aiConfig.autoFillAfterSolve;
    updateAiActionButtons();
  }

  function readAiConfigFromForm() {
    const activeProvider = els.btnProviderGeminiApi.classList.contains('active')
      ? 'gemini_api'
      : els.btnProviderAgyCli.classList.contains('active')
        ? 'agy_cli'
        : 'gemini_web';

    return globalThis.EldiruAiClient.normalizeAiConfig({
      ...(aiConfig || {}),
      provider: activeProvider,
      geminiWebUrl: els.inputGeminiWebUrl.value,
      geminiWebWindowMode: getSelectedGeminiWebMode(),
      geminiWebAutoClose: els.optGeminiWebAutoClose.checked,
      geminiWebNewChat: els.optGeminiWebNewChat.checked,
      geminiApiKey: els.inputGeminiApiKey.value,
      geminiModel: els.inputGeminiModel.value,
      geminiIncludeImages: els.optGeminiIncludeImages.checked,
      agyBridgeUrl: els.inputAgyBridgeUrl.value,
      agyModel: els.inputAgyModel.value,
      autoFillAfterSolve: els.optAutoFillAfterSolve.checked
    });
  }

  async function persistAiConfig() {
    const nextCfg = readAiConfigFromForm();
    aiConfig = nextCfg;
    updateAiActionButtons();
    await chrome.runtime.sendMessage({ type: 'BG_SAVE_AI_CONFIG', config: nextCfg }).catch(() => {});
    return nextCfg;
  }

  function formatByteSize(bytes) {
    const num = Number(bytes) || 0;
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(0)} KB`;
    return `${(num / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error(`Gagal membaca ${file.name}.`));
      reader.readAsDataURL(file);
    });
  }

  function showContextFeedback(msg, level = 'info') {
    if (!msg) {
      els.contextFeedback.classList.add('hidden');
      return;
    }
    els.contextFeedback.textContent = msg;
    els.contextFeedback.className = `feedback-bar feedback-${level}`;
  }

  function renderAiContext() {
    const ctx = globalThis.EldiruAiClient.normalizeAiContext(aiContext || {});
    aiContext = ctx;

    els.optContextEnabled.checked = ctx.enabled;
    if (els.inputContextText.value !== ctx.text) {
      els.inputContextText.value = ctx.text;
    }

    const fileCount = ctx.files.length;
    const hasText = Boolean(ctx.text.trim());
    const parts = [];
    if (fileCount > 0) parts.push(`${fileCount} file`);
    if (hasText) parts.push('teks');

    const summary = parts.length > 0 ? parts.join(' + ') : 'Kosong';
    els.contextSummaryChip.textContent = ctx.enabled ? summary : 'Nonaktif';

    if (ctx.enabled && parts.length > 0) {
      els.quickContextSummary.textContent = `Konteks aktif: ${summary}`;
      els.quickContextSummary.classList.add('is-active');
      els.btnQuickContext.textContent = 'Ubah';
    } else if (!ctx.enabled && parts.length > 0) {
      els.quickContextSummary.textContent = `Konteks nonaktif (${summary})`;
      els.quickContextSummary.classList.remove('is-active');
      els.btnQuickContext.textContent = 'Atur';
    } else {
      els.quickContextSummary.textContent = 'Konteks materi: Kosong';
      els.quickContextSummary.classList.remove('is-active');
      els.btnQuickContext.textContent = '+ Konteks';
    }

    els.contextFileList.innerHTML = '';
    els.contextFileList.classList.toggle('hidden', fileCount === 0);

    for (const f of ctx.files) {
      const row = document.createElement('div');
      row.className = 'context-file-item';

      const ext = globalThis.EldiruAiClient.getFileExtension(f.name) || (f.kind === 'binary' ? 'FILE' : 'TXT');
      const tag = document.createElement('span');
      tag.className = 'context-file-tag';
      tag.textContent = ext.slice(0, 4);

      const nameEl = document.createElement('span');
      nameEl.className = 'context-file-name';
      nameEl.title = f.name;
      nameEl.textContent = f.name;

      const sizeEl = document.createElement('span');
      sizeEl.className = 'context-file-size';
      sizeEl.textContent = formatByteSize(f.size);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'context-file-remove';
      removeBtn.setAttribute('aria-label', `Hapus ${f.name}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        aiContext.files = aiContext.files.filter((item) => item.id !== f.id);
        persistAiContext();
        renderAiContext();
        showContextFeedback('');
      });

      row.append(tag, nameEl, sizeEl, removeBtn);
      els.contextFileList.appendChild(row);
    }
  }

  async function persistAiContext() {
    aiContext = globalThis.EldiruAiClient.normalizeAiContext({
      ...(aiContext || {}),
      enabled: els.optContextEnabled.checked,
      text: els.inputContextText.value
    });
    await chrome.storage.local.set({ eldiruAiContext: aiContext }).catch(() => {});
    return aiContext;
  }

  async function handleContextFileUpload(fileList) {
    const picked = Array.from(fileList || []);
    if (picked.length === 0) return;

    els.btnAddContextFiles.disabled = true;
    els.btnAddContextFiles.textContent = 'Memproses...';
    showContextFeedback('');

    const currentCtx = globalThis.EldiruAiClient.normalizeAiContext(aiContext || {});
    let totalBytes = currentCtx.files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
    const addedNames = [];
    const errors = [];

    try {
      for (const file of picked) {
        const ext = globalThis.EldiruAiClient.getFileExtension(file.name);
        const isOfficeDoc = ext === 'docx' || ext === 'pptx' || ext === 'ppt';
        const maxAllowedRaw = isOfficeDoc
          ? globalThis.EldiruAiClient.MAX_OFFICE_RAW_BYTES
          : globalThis.EldiruAiClient.MAX_CONTEXT_FILE_BYTES;

        if (file.size > maxAllowedRaw) {
          const maxMb = Math.round(maxAllowedRaw / (1024 * 1024));
          errors.push(`${file.name} melebihi batas ${maxMb} MB.`);
          continue;
        }
        if (!isOfficeDoc && totalBytes + file.size > globalThis.EldiruAiClient.MAX_CONTEXT_TOTAL_BYTES) {
          errors.push(`${file.name} dilewati (total konteks maks. 25 MB).`);
          continue;
        }

        const id = `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        if (ext === 'docx' || ext === 'pptx' || ext === 'ppt') {
          try {
            const buf = await file.arrayBuffer();
            let extracted = '';
            try {
              extracted =
                ext === 'ppt'
                  ? globalThis.EldiruAiClient.extractLegacyPptText(buf)
                  : await globalThis.EldiruAiClient.extractOfficeTextFromZip(buf, ext);
            } catch (_) {
              extracted = '';
            }

            const canAttachRaw =
              file.size <= globalThis.EldiruAiClient.MAX_CONTEXT_FILE_BYTES &&
              totalBytes + file.size <= globalThis.EldiruAiClient.MAX_CONTEXT_TOTAL_BYTES;

            if (canAttachRaw) {
              const base64Data = await fileToBase64(file);
              const mimeType =
                globalThis.EldiruAiClient.BINARY_MIME_BY_EXT[ext] ||
                file.type ||
                'application/octet-stream';
              currentCtx.files.push({
                id,
                name: file.name,
                mimeType,
                size: file.size,
                kind: 'binary',
                textContent: extracted,
                base64Data
              });
              totalBytes += file.size;
              addedNames.push(file.name);
              continue;
            }

            if (extracted) {
              const storedSize = new Blob([extracted]).size;
              if (totalBytes + storedSize > globalThis.EldiruAiClient.MAX_CONTEXT_TOTAL_BYTES) {
                errors.push(`${file.name} dilewati (total konteks penuh).`);
                continue;
              }
              currentCtx.files.push({
                id,
                name: file.name,
                mimeType:
                  globalThis.EldiruAiClient.BINARY_MIME_BY_EXT[ext] ||
                  file.type ||
                  `application/${ext}`,
                size: storedSize,
                kind: 'text',
                textContent: extracted,
                base64Data: ''
              });
              totalBytes += storedSize;
              addedNames.push(`${file.name} (teks ${extracted.length.toLocaleString('id-ID')} kar)`);
              continue;
            }

            if (ext === 'pptx') {
              const remainingBudget = Math.max(0, globalThis.EldiruAiClient.MAX_CONTEXT_TOTAL_BYTES - totalBytes);
              const slideImgs = await globalThis.EldiruAiClient.extractPptxImagesFromZip(
                buf,
                12,
                Math.min(12 * 1024 * 1024, remainingBudget)
              );
              if (slideImgs.length > 0) {
                slideImgs.forEach((img, idx) => {
                  currentCtx.files.push({
                    id: `${id}_img_${idx}`,
                    name: `${file.name} [${img.name}]`,
                    mimeType: img.mimeType,
                    size: img.size,
                    kind: 'binary',
                    textContent: '',
                    base64Data: img.base64Data
                  });
                  totalBytes += img.size;
                });
                addedNames.push(`${file.name} (${slideImgs.length} gambar slide)`);
                continue;
              }
            }

            errors.push(`${file.name} tidak bisa dilampirkan (terlalu besar atau kosong).`);
          } catch (err) {
            errors.push(`${file.name}: ${err?.message || 'gagal membaca file Office.'}`);
          }
        } else if (
          globalThis.EldiruAiClient.BINARY_MIME_BY_EXT[ext] ||
          file.type === 'application/pdf' ||
          String(file.type || '').startsWith('image/')
        ) {
          const mimeType =
            globalThis.EldiruAiClient.BINARY_MIME_BY_EXT[ext] || file.type || 'application/pdf';
          const base64Data = await fileToBase64(file);
          currentCtx.files.push({
            id,
            name: file.name,
            mimeType,
            size: file.size,
            kind: 'binary',
            textContent: '',
            base64Data
          });
          totalBytes += file.size;
          addedNames.push(file.name);
        } else if (
          globalThis.EldiruAiClient.TEXT_FILE_EXTENSIONS.has(ext) ||
          String(file.type || '').startsWith('text/')
        ) {
          const textContent = await file.text();
          currentCtx.files.push({
            id,
            name: file.name,
            mimeType: file.type || 'text/plain',
            size: file.size,
            kind: 'text',
            textContent,
            base64Data: ''
          });
          totalBytes += file.size;
          addedNames.push(file.name);
        } else {
          errors.push(`${file.name}: format .${ext || '?'} belum didukung (gunakan PDF, PPTX, DOCX, teks, atau gambar).`);
        }
      }

      if (addedNames.length > 0) {
        currentCtx.enabled = true;
      }
      aiContext = currentCtx;
      await chrome.storage.local.set({ eldiruAiContext: aiContext }).catch(() => {});
      renderAiContext();

      if (errors.length > 0 && addedNames.length > 0) {
        showContextFeedback(`${addedNames.length} file ditambah. Peringatan: ${errors.join(' ')}`, 'warn');
      } else if (errors.length > 0) {
        showContextFeedback(errors.join(' '), 'error');
      } else if (addedNames.length > 0) {
        showContextFeedback(`${addedNames.length} file materi siap dipakai sebagai konteks AI.`, 'info');
      }
    } catch (err) {
      showContextFeedback(err?.message || 'Gagal membaca file konteks.', 'error');
    } finally {
      els.inputContextFiles.value = '';
      els.btnAddContextFiles.disabled = false;
      els.btnAddContextFiles.textContent = '+ Upload File';
    }
  }

  function base64ToFile(base64Data, name, mimeType) {
    const clean = String(base64Data || '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], name || 'materi_eldiru', {
      type: mimeType || 'application/octet-stream'
    });
  }

  function getAllEldiruMaterialItems() {
    if (!eldiruCourseData || !Array.isArray(eldiruCourseData.sections)) return [];
    const items = [];
    for (const sec of eldiruCourseData.sections) {
      for (const item of sec.items || []) {
        items.push(item);
      }
    }
    return items;
  }

  function getFilteredEldiruSections() {
    if (!eldiruCourseData || !Array.isArray(eldiruCourseData.sections)) return [];
    const q = String(els.inputEldiruMaterialSearch.value || '').trim().toLowerCase();
    if (!q) return eldiruCourseData.sections;
    const out = [];
    for (const sec of eldiruCourseData.sections) {
      const secMatches = String(sec.name || '').toLowerCase().includes(q);
      const matchedItems = secMatches
        ? sec.items || []
        : (sec.items || []).filter((item) => {
            const hay = `${item.title || ''} ${item.badge || ''} ${item.sectionName || ''}`.toLowerCase();
            return hay.includes(q);
          });
      if (matchedItems.length > 0) {
        out.push({ ...sec, items: matchedItems });
      }
    }
    return out;
  }

  function updateEldiruPickerButtons() {
    const selectedCount = selectedEldiruMaterialIds.size;
    els.btnImportEldiruMaterials.disabled = isEldiruMaterialsBusy || selectedCount === 0;
    if (!isEldiruMaterialsBusy) {
      els.btnImportEldiruMaterials.textContent =
        selectedCount > 0 ? `Pasang ke Konteks (${selectedCount})` : 'Pasang ke Konteks';
    }

    const visibleItems = getFilteredEldiruSections().flatMap((s) => s.items || []);
    const allVisibleSelected =
      visibleItems.length > 0 && visibleItems.every((item) => selectedEldiruMaterialIds.has(item.id));
    els.btnSelectAllEldiruMaterials.textContent = allVisibleSelected ? 'Batal Pilih' : 'Pilih Semua';
    els.btnSelectAllEldiruMaterials.disabled = isEldiruMaterialsBusy || visibleItems.length === 0;

    // Keep every rendered checkbox synchronized with busy state so none stay stuck disabled (red not-allowed cursor)
    els.eldiruMaterialList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.disabled = isEldiruMaterialsBusy;
    });
  }

  function renderEldiruMaterialPicker() {
    if (!eldiruCourseData) {
      els.eldiruCoursePicker.classList.add('hidden');
      return;
    }

    els.eldiruCoursePicker.classList.remove('hidden');
    els.eldiruCoursePickerTitle.textContent = eldiruCourseData.courseName || 'Materi Course Eldiru';
    els.eldiruCoursePickerTitle.title = eldiruCourseData.courseName || 'Materi Course Eldiru';
    els.eldiruCoursePickerCount.textContent = `${eldiruCourseData.totalItems || 0} materi`;

    const sections = getFilteredEldiruSections();
    els.eldiruMaterialList.innerHTML = '';

    if (sections.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'eldiru-picker-empty';
      empty.textContent =
        (eldiruCourseData.totalItems || 0) === 0
          ? 'Belum ada file/halaman materi yang dapat diambil di course ini.'
          : 'Tidak ada materi yang cocok dengan pencarian.';
      els.eldiruMaterialList.appendChild(empty);
      updateEldiruPickerButtons();
      return;
    }

    for (const sec of sections) {
      const secWrap = document.createElement('div');
      secWrap.className = 'eldiru-picker-section';

      const secTitle = document.createElement('div');
      secTitle.className = 'eldiru-picker-section-title';
      secTitle.textContent = sec.name || 'Materi Umum';
      secWrap.appendChild(secTitle);

      for (const item of sec.items || []) {
        const isChecked = selectedEldiruMaterialIds.has(item.id);
        const row = document.createElement('label');
        row.className = `eldiru-picker-item${isChecked ? ' is-selected' : ''}`;

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = isChecked;
        cb.disabled = isEldiruMaterialsBusy;
        cb.addEventListener('change', () => {
          if (cb.checked) {
            selectedEldiruMaterialIds.add(item.id);
          } else {
            selectedEldiruMaterialIds.delete(item.id);
          }
          row.classList.toggle('is-selected', cb.checked);
          updateEldiruPickerButtons();
        });

        const badge = document.createElement('span');
        badge.className = 'context-file-tag';
        badge.textContent = String(item.badge || 'FILE').slice(0, 4);

        const titleEl = document.createElement('span');
        titleEl.className = 'eldiru-picker-item-title';
        titleEl.title = `${sec.name} — ${item.title}`;
        titleEl.textContent = item.title;

        row.append(cb, badge, titleEl);
        secWrap.appendChild(row);
      }

      els.eldiruMaterialList.appendChild(secWrap);
    }

    updateEldiruPickerButtons();
  }

  async function sendCourseBridgeMessage(bgType, contentType, payload = {}) {
    const bgRes = await chrome.runtime
      .sendMessage({
        type: bgType,
        ...payload
      })
      .catch(() => null);

    if (bgRes && typeof bgRes === 'object') {
      return bgRes;
    }

    // Fallback when popup.js loaded fresh from disk while background.js service worker hasn't reloaded yet
    let targetTabId = payload.tabId ?? activeTabId;
    if (!targetTabId && chrome?.tabs?.query) {
      const tabs = await chrome.tabs.query({ currentWindow: true }).catch(() => []);
      const candidate =
        tabs.find((t) => /eldiru\.|\/mod\/quiz\/|\/course\/view\.php/i.test(String(t.url || ''))) ||
        tabs.find((t) => t.active && /^https?:\/\//i.test(String(t.url || '')));
      targetTabId = candidate?.id ?? null;
    }

    if (!targetTabId) {
      return {
        ok: false,
        error: 'Tab Eldiru tidak ditemukan. Buka halaman quiz/course Eldiru lalu Reload ekstensi di edge://extensions.'
      };
    }

    try {
      if (chrome?.scripting?.executeScript) {
        await chrome.scripting.executeScript({
          target: { tabId: targetTabId },
          files: ['lib/parser-utils.js', 'content.js']
        });
      }
      const directRes = await chrome.tabs.sendMessage(targetTabId, {
        type: contentType,
        ...payload
      });
      if (directRes && typeof directRes === 'object') {
        return { ...directRes, tabId: targetTabId };
      }
      return {
        ok: false,
        error: 'Ekstensi perlu di-Reload (↻) di edge://extensions dan refresh halaman Eldiru sekali.'
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err?.message ||
          'Gagal terhubung ke halaman Eldiru. Klik Reload (↻) ekstensi di edge://extensions lalu coba lagi.'
      };
    }
  }

  async function loadEldiruCourseMaterials() {
    if (isEldiruMaterialsBusy) return;
    isEldiruMaterialsBusy = true;
    els.btnLoadEldiruMaterials.disabled = true;
    els.btnLoadEldiruMaterials.textContent = 'Memuat...';
    showContextFeedback('Memindai daftar materi course dari Eldiru (read-only)...', 'info');

    try {
      const res = await sendCourseBridgeMessage('BG_LIST_COURSE_MATERIALS', 'ELDIRU_LIST_COURSE_MATERIALS', {
        tabId: activeTabId,
        courseUrl: detectedData?.courseUrl || ''
      });

      if (!res?.ok || !res.data) {
        showContextFeedback(
          res?.error || 'Course Eldiru tidak ditemukan. Buka halaman quiz atau course Eldiru terlebih dahulu.',
          'error'
        );
        return;
      }

      eldiruCourseData = res.data;
      eldiruSourceTabId = res.tabId || activeTabId;
      selectedEldiruMaterialIds = new Set();
      els.inputEldiruMaterialSearch.value = '';
      isEldiruMaterialsBusy = false;
      renderEldiruMaterialPicker();

      if ((eldiruCourseData.totalItems || 0) === 0) {
        showContextFeedback(
          `Course "${eldiruCourseData.courseName}" terbaca, namun tidak ditemukan file PDF/PPTX/DOCX/Halaman materi.`,
          'warn'
        );
      } else {
        showContextFeedback(
          `${eldiruCourseData.totalItems} materi ditemukan di "${eldiruCourseData.courseName}". Centang lalu klik Pasang ke Konteks.`,
          'info'
        );
      }
    } catch (err) {
      showContextFeedback(err?.message || 'Gagal mengambil daftar materi dari Eldiru.', 'error');
    } finally {
      isEldiruMaterialsBusy = false;
      els.btnLoadEldiruMaterials.disabled = false;
      els.btnLoadEldiruMaterials.textContent = 'Ambil dari Eldiru';
      updateEldiruPickerButtons();
    }
  }

  async function importSelectedEldiruMaterials() {
    if (isEldiruMaterialsBusy || !eldiruCourseData) return;
    const allItems = getAllEldiruMaterialItems();
    const chosen = allItems.filter((item) => selectedEldiruMaterialIds.has(item.id));
    if (chosen.length === 0) return;

    isEldiruMaterialsBusy = true;
    els.btnLoadEldiruMaterials.disabled = true;
    els.btnImportEldiruMaterials.disabled = true;
    els.btnSelectAllEldiruMaterials.disabled = true;

    const downloadedFiles = [];
    const fetchErrors = [];

    try {
      for (let i = 0; i < chosen.length; i += 1) {
        const item = chosen[i];
        els.btnImportEldiruMaterials.textContent = `Mengunduh ${i + 1}/${chosen.length}...`;
        showContextFeedback(`Mengunduh (${i + 1}/${chosen.length}): ${item.title}...`, 'info');

        const res = await sendCourseBridgeMessage('BG_FETCH_COURSE_MATERIAL', 'ELDIRU_FETCH_COURSE_MATERIAL', {
          tabId: eldiruSourceTabId || activeTabId,
          item
        });

        if (!res?.ok || !Array.isArray(res.files) || res.files.length === 0) {
          fetchErrors.push(`${item.title}: ${res?.error || 'gagal diunduh.'}`);
          continue;
        }

        for (const f of res.files) {
          if (f.kind === 'text' && f.textContent) {
            downloadedFiles.push(new File([f.textContent], f.name, { type: f.mimeType || 'text/plain' }));
          } else if (f.base64Data) {
            downloadedFiles.push(base64ToFile(f.base64Data, f.name, f.mimeType));
          }
        }
      }

      if (downloadedFiles.length > 0) {
        await handleContextFileUpload(downloadedFiles);
        selectedEldiruMaterialIds.clear();
        els.eldiruCoursePicker.classList.add('hidden');
        if (fetchErrors.length > 0) {
          showContextFeedback(
            `${downloadedFiles.length} materi Eldiru dipasang. Peringatan: ${fetchErrors.join(' ')}`,
            'warn'
          );
        } else {
          showContextFeedback(
            `${downloadedFiles.length} materi dari "${eldiruCourseData.courseName}" berhasil dipasang ke konteks AI.`,
            'info'
          );
        }
      } else {
        showContextFeedback(
          fetchErrors.join(' ') || 'Tidak ada berkas materi yang berhasil diunduh dari Eldiru.',
          'error'
        );
      }
    } catch (err) {
      showContextFeedback(err?.message || 'Gagal mengimpor materi dari Eldiru.', 'error');
    } finally {
      isEldiruMaterialsBusy = false;
      els.btnLoadEldiruMaterials.disabled = false;
      updateEldiruPickerButtons();
    }
  }

  function isFillSupportedOnCurrentPage() {
    if (!detectedData || !detectedData.isQuizPage) return false;
    if (detectedData.mode === 'attempt') return true;
    return detectedData.mode === 'generic' && detectedData.currentPageQuestionCount > 0;
  }

  function updateInputButtonState() {
    els.btnStartFill.disabled =
      !isFillSupportedOnCurrentPage() ||
      isFillRunning ||
      !parsedInput.ok ||
      parsedInput.count === 0;
  }

  function refreshParsedInputPreview() {
    const raw = els.inputAnswersText.value;
    if (!raw.trim()) {
      parsedInput = { ok: false, count: 0, answers: {}, formatDetected: 'none', error: '' };
      els.inputParseStatus.textContent = 'Tempel jawaban AI di atas.';
      els.inputParseStatus.className = 'parse-status';
      els.inputCountChip.textContent = '0 jawaban';
      updateInputButtonState();
      return;
    }

    parsedInput = globalThis.EldiruUtils.parseAnswerInput(raw);
    if (parsedInput.ok && parsedInput.count > 0) {
      els.inputParseStatus.textContent = `Format ${parsedInput.formatDetected} valid`;
      els.inputParseStatus.className = 'parse-status is-valid';
      els.inputCountChip.textContent = `${parsedInput.count} jawaban`;
    } else {
      els.inputParseStatus.textContent = parsedInput.error || 'Format jawaban belum dikenali.';
      els.inputParseStatus.className = 'parse-status is-invalid';
      els.inputCountChip.textContent = '0 jawaban';
    }
    updateInputButtonState();
  }

  function showStatusMessage(msg) {
    els.statusLoading.classList.add('hidden');
    els.statusReady.classList.add('hidden');
    els.statusMessage.textContent = msg;
    els.statusMessage.classList.remove('hidden');
    els.captureCountChip.textContent = 'Siap';
    els.btnStartScan.disabled = true;
    els.btnSimpleRun.disabled = true;
    els.btnSimpleRun.textContent = 'Mulai Mode Simple';
    detectedData = { isQuizPage: false, mode: 'none' };
    updateInputButtonState();
  }

  function showStatusReady(data) {
    detectedData = data;
    els.statusLoading.classList.add('hidden');
    els.statusMessage.classList.add('hidden');
    els.statusReady.classList.remove('hidden');

    const pageCount = Array.isArray(data.pages) ? data.pages.length : 0;
    const totalQ = data.totalNavQuestions || data.currentPageQuestionCount || 0;

    els.quizTitle.textContent = data.quizTitle || 'Quiz Eldiru';
    els.statusStats.textContent = `${pageCount} hal • ${totalQ} soal`;
    els.quizModeChip.textContent = MODE_LABELS[data.mode] || 'Quiz';
    els.captureCountChip.textContent = totalQ > 0 ? `${totalQ} soal` : 'Siap';

    if (data.isSequential && data.lockedQuestionCount > 0) {
      els.lockedCountText.textContent = String(data.lockedQuestionCount);
      els.sequentialNotice.classList.remove('hidden');
    } else {
      els.sequentialNotice.classList.add('hidden');
    }

    const canScan = pageCount > 0 || data.currentPageQuestionCount > 0;
    els.btnStartScan.disabled = !canScan;
    els.btnSimpleRun.disabled = !canScan;
    els.btnSimpleRun.textContent = totalQ > 0 ? `Mulai Mode Simple (${totalQ} Soal)` : 'Mulai Mode Simple';
    updateInputButtonState();
  }

  function setScanButtonState(isRunning) {
    const canScan = Boolean(
      detectedData &&
        detectedData.isQuizPage &&
        ((detectedData.pages && detectedData.pages.length > 0) || detectedData.currentPageQuestionCount > 0)
    );
    els.btnStartScan.disabled = isRunning || !canScan;
    els.btnSimpleRun.disabled = isRunning || !canScan;
  }

  function renderScanState(scan) {
    if (!scan) return;

    if (scan.status === 'running') {
      els.progressCard.classList.remove('hidden');
      els.scanFeedback.classList.add('hidden');
      els.progressText.textContent = scan.statusText || 'Memindai halaman...';
      const total = scan.total || 0;
      const current = scan.current || 0;
      els.progressCount.textContent = total > 0 ? `${current}/${total}` : '...';
      const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 8;
      els.progressBar.style.width = `${pct}%`;
      els.collectedInfo.textContent = `${scan.collectedCount || 0} soal terkumpul`;
      setScanButtonState(true);
      return;
    }

    els.progressCard.classList.add('hidden');
    setScanButtonState(false);

    if (scan.status === 'error') {
      els.scanFeedback.textContent = scan.error || 'Terjadi kesalahan saat scan.';
      els.scanFeedback.className = 'feedback-bar feedback-error';
    } else if (scan.status === 'aborted') {
      els.scanFeedback.textContent = 'Pemindaian dibatalkan.';
      els.scanFeedback.className = 'feedback-bar feedback-warn';
    } else if (scan.status === 'done') {
      hasLatestScan = true;
      updateAiActionButtons();
      els.scanFeedback.textContent = scan.statusText || 'Selesai. Jawab AI, salin MD, atau lihat detail.';
      els.scanFeedback.className = 'feedback-bar feedback-info';
      els.btnOpenLatest.textContent = scan.collectedCount
        ? `Lihat Detail (${scan.collectedCount})`
        : 'Lihat Detail';
      els.resultActions.classList.remove('hidden');
    } else {
      els.scanFeedback.classList.add('hidden');
    }
  }

  function formatElapsedTimer(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    if (s < 60) return `${s}d`;
    const m = Math.floor(s / 60);
    const rem = String(s % 60).padStart(2, '0');
    return `${m}m ${rem}d`;
  }

  function renderAiState(ai, rawText) {
    if (!ai) return;
    isAiRunning = ai.status === 'running';
    updateAiActionButtons();

    if (ai.status === 'running') {
      els.aiProgressCard.classList.remove('hidden');
      els.aiGlobalFeedback.classList.add('hidden');
      els.aiProgressText.textContent = ai.statusText || 'AI sedang mengerjakan soal...';

      const elapsed =
        typeof ai.elapsedSeconds === 'number'
          ? ai.elapsedSeconds
          : ai.startedAt
            ? Math.max(0, Math.floor((Date.now() - ai.startedAt) / 1000))
            : 0;
      els.aiProgressTimer.textContent = formatElapsedTimer(elapsed);

      const provLabel = getProviderLabel(ai.provider);
      els.aiProviderBadge.textContent =
        ai.provider === 'agy_cli' && ai.pid ? `${provLabel} • PID ${ai.pid}` : provLabel;

      const subParts = [];
      if (ai.model) subParts.push(`Model: ${ai.model}`);
      if (ai.conversationId) subParts.push(`Sesi #${String(ai.conversationId).slice(0, 8)}`);
      els.aiProgressSub.textContent = subParts.join(' • ') || 'Menunggu respons...';

      const logs = Array.isArray(ai.logs) ? ai.logs.filter(Boolean) : [];
      if (logs.length > 0) {
        els.aiProgressLog.classList.remove('hidden');
        els.aiProgressLog.textContent = logs.join('\n');
        els.aiProgressLog.scrollTop = els.aiProgressLog.scrollHeight;
      } else {
        els.aiProgressLog.classList.add('hidden');
      }

      els.aiProgressBar.style.width = '100%';
      return;
    }

    els.aiProgressCard.classList.add('hidden');
    els.aiProgressLog.classList.add('hidden');

    if (ai.status === 'error') {
      els.aiGlobalFeedback.textContent = ai.error || 'Gagal memproses soal dengan AI.';
      els.aiGlobalFeedback.className = 'feedback-bar feedback-error';
    } else if (ai.status === 'aborted') {
      els.aiGlobalFeedback.textContent = ai.statusText || 'Proses AI dibatalkan.';
      els.aiGlobalFeedback.className = 'feedback-bar feedback-warn';
    } else if (ai.status === 'done') {
      els.aiGlobalFeedback.textContent = ai.statusText || 'AI selesai menjawab.';
      els.aiGlobalFeedback.className =
        ai.answerCount > 0 ? 'feedback-bar feedback-info' : 'feedback-bar feedback-warn';

      if (typeof rawText === 'string' && rawText.trim()) {
        els.inputAnswersText.value = rawText;
        refreshParsedInputPreview();
        switchTab('input');
      } else {
        chrome.storage.local
          .get(['eldiruInputDraft'])
          .then((s) => {
            if (typeof s?.eldiruInputDraft === 'string' && s.eldiruInputDraft.trim()) {
              els.inputAnswersText.value = s.eldiruInputDraft;
              refreshParsedInputPreview();
            }
          })
          .catch(() => {});
      }
    } else {
      els.aiGlobalFeedback.classList.add('hidden');
    }
  }

  function renderFillState(fill) {
    if (!fill) return;
    isFillRunning = fill.status === 'running';

    if (fill.status === 'running') {
      els.fillProgressCard.classList.remove('hidden');
      els.fillFeedback.classList.add('hidden');
      els.fillProgressText.textContent = fill.statusText || 'Mengisi jawaban...';
      const filledCount = fill.filledQnos?.length || 0;
      const total = fill.totalAnswers || 0;
      els.fillProgressCount.textContent = total > 0 ? `${filledCount}/${total}` : '...';
      const pct = total > 0 ? Math.min(100, Math.max(8, Math.round((filledCount / total) * 100))) : 10;
      els.fillProgressBar.style.width = `${pct}%`;
      els.fillPagesInfo.textContent = `${fill.pagesProcessed || 0} halaman diproses`;
      updateInputButtonState();
      return;
    }

    els.fillProgressCard.classList.add('hidden');
    updateInputButtonState();

    if (fill.status === 'error') {
      els.fillFeedback.textContent = fill.error || 'Terjadi kesalahan saat mengisi jawaban.';
      els.fillFeedback.className = 'feedback-bar feedback-error';
    } else if (fill.status === 'aborted') {
      els.fillFeedback.textContent = fill.statusText || 'Pengisian jawaban dihentikan.';
      els.fillFeedback.className = 'feedback-bar feedback-warn';
    } else if (fill.status === 'done') {
      let msg = fill.statusText || 'Pengisian selesai.';
      if (Array.isArray(fill.failedItems) && fill.failedItems.length > 0) {
        const failedNums = fill.failedItems.map((f) => f.qno).join(', ');
        msg += ` (Tidak cocok di soal: ${failedNums})`;
      }
      els.fillFeedback.textContent = msg;
      els.fillFeedback.className = 'feedback-bar feedback-info';
    } else {
      els.fillFeedback.classList.add('hidden');
    }
  }

  async function loadPreferences() {
    try {
      const stored = await chrome.storage.local.get([
        'eldiruPopupPrefs',
        'eldiruInputDraft',
        'eldiruActivePopupTab',
        'eldiruAiConfig',
        'eldiruAiContext',
        'eldiruAgyAccountModels'
      ]);
      if (Array.isArray(stored?.eldiruAgyAccountModels) && stored.eldiruAgyAccountModels.length > 0) {
        cachedAgyAccountModels = stored.eldiruAgyAccountModels;
      }
      const prefs = stored?.eldiruPopupPrefs;
      if (prefs) {
        if (typeof prefs.downloadSs === 'boolean') {
          els.optDownloadSs.checked = prefs.downloadSs;
        }
        if (typeof prefs.autoAiAfterScan === 'boolean') {
          els.optAutoAiAfterScan.checked = prefs.autoAiAfterScan;
        }
        if (typeof prefs.autoAdvance === 'boolean') {
          els.optAutoAdvance.checked = prefs.autoAdvance;
        }
      }
      if (typeof stored?.eldiruInputDraft === 'string' && stored.eldiruInputDraft) {
        els.inputAnswersText.value = stored.eldiruInputDraft;
      }
      applyAiConfigToForm(stored?.eldiruAiConfig || {});
      aiContext = globalThis.EldiruAiClient.normalizeAiContext(stored?.eldiruAiContext || {});
      renderAiContext();
      if (TAB_ORDER.includes(stored?.eldiruActivePopupTab)) {
        switchTab(stored.eldiruActivePopupTab);
      }
    } catch (_) {
      applyAiConfigToForm({});
      aiContext = globalThis.EldiruAiClient.normalizeAiContext({});
      renderAiContext();
    }
  }

  function savePreferences() {
    chrome.storage.local
      .set({
        eldiruPopupPrefs: {
          downloadSs: els.optDownloadSs.checked,
          autoAiAfterScan: els.optAutoAiAfterScan.checked,
          autoAdvance: els.optAutoAdvance.checked
        }
      })
      .catch(() => {});
  }

  async function startScan(overrideAction = null) {
    if (!activeTabId) return;
    savePreferences();
    const cfg = await persistAiConfig();

    if (overrideAction === 'ai-fill' && cfg.provider === 'gemini_api' && !cfg.geminiApiKey) {
      switchTab('ai');
      els.aiTestFeedback.textContent = 'Isi Gemini API Key terlebih dahulu sebelum menjalankan Mode Simple.';
      els.aiTestFeedback.className = 'feedback-bar feedback-warn';
      els.inputGeminiApiKey.focus();
      return;
    }

    els.scanFeedback.classList.add('hidden');
    els.aiGlobalFeedback.classList.add('hidden');
    setScanButtonState(true);

    let autoAction = overrideAction || 'view';
    if (!overrideAction) {
      if (els.optAutoAiAfterScan.checked) {
        autoAction = 'ai';
      } else if (els.optDownloadSs.checked) {
        autoAction = 'ss';
      }
    }

    const res = await chrome.runtime.sendMessage({
      type: 'BG_START_SCAN',
      tabId: activeTabId,
      autoAction,
      options: {
        includeImages: true,
        useShowAllOnReview: true,
        delayMs: 200,
        pageFrom: null,
        pageTo: null
      }
    });

    if (!res?.ok) {
      setScanButtonState(false);
      els.scanFeedback.textContent = res?.error || 'Gagal memulai scan.';
      els.scanFeedback.className = 'feedback-bar feedback-error';
    }
  }

  async function startAiSolve() {
    const cfg = await persistAiConfig();
    els.aiGlobalFeedback.classList.add('hidden');
    els.aiTestFeedback.classList.add('hidden');

    if (cfg.provider === 'gemini_api' && !cfg.geminiApiKey) {
      switchTab('ai');
      els.aiTestFeedback.textContent = 'Isi Gemini API Key terlebih dahulu sebelum menjalankan mode Gemini API.';
      els.aiTestFeedback.className = 'feedback-bar feedback-warn';
      els.inputGeminiApiKey.focus();
      return;
    }

    isAiRunning = true;
    updateAiActionButtons();

    const res = await chrome.runtime.sendMessage({
      type: 'BG_START_AI_SOLVE',
      tabId: activeTabId,
      autoAdvance: els.optAutoAdvance.checked
    });

    if (!res?.ok) {
      isAiRunning = false;
      updateAiActionButtons();
      els.aiGlobalFeedback.textContent = res?.error || 'Gagal memulai proses AI.';
      els.aiGlobalFeedback.className = 'feedback-bar feedback-error';
    }
  }

  async function testAiConnection() {
    const cfg = await persistAiConfig();
    els.btnTestAi.disabled = true;
    els.btnTestAi.textContent = 'Mengecek...';
    els.aiTestFeedback.classList.add('hidden');

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'BG_TEST_AI_CONNECTION',
        config: cfg
      });

      if (res?.ok) {
        if (Array.isArray(res.models) && res.models.length > 0) {
          if (cfg.provider === 'gemini_api') {
            populateDatalist(els.geminiModelOptions, res.models);
          } else if (cfg.provider === 'agy_cli') {
            cachedAgyAccountModels = res.models;
            chrome.storage.local.set({ eldiruAgyAccountModels: res.models }).catch(() => {});
            renderAgyModelSelect(res.models, cfg.agyModel);
          }
        }
        els.aiTestFeedback.textContent = res.message || 'Koneksi AI berhasil.';
        els.aiTestFeedback.className = res.warning ? 'feedback-bar feedback-warn' : 'feedback-bar feedback-info';
      } else {
        els.aiTestFeedback.textContent = res?.error || 'Tes koneksi gagal.';
        els.aiTestFeedback.className = 'feedback-bar feedback-error';
      }
    } catch (err) {
      els.aiTestFeedback.textContent = err?.message || 'Gagal memeriksa koneksi.';
      els.aiTestFeedback.className = 'feedback-bar feedback-error';
    } finally {
      els.btnTestAi.disabled = false;
      els.btnTestAi.textContent = 'Tes Koneksi';
    }
  }

  async function copyLatestMarkdown() {
    els.btnCopyMd.disabled = true;
    try {
      const stored = await chrome.storage.local.get(['eldiruLatestScan']);
      const latest = stored?.eldiruLatestScan;
      if (!latest || !Array.isArray(latest.questions) || latest.questions.length === 0) {
        els.scanFeedback.textContent = 'Belum ada hasil soal tersimpan. Klik Ambil Semua Soal dahulu.';
        els.scanFeedback.className = 'feedback-bar feedback-warn';
        return;
      }

      const md = globalThis.EldiruUtils.formatAsMarkdown(latest, { includeInputPrompt: true });
      await navigator.clipboard.writeText(md);

      els.btnCopyMd.textContent = 'Tersalin!';
      if (copyMdTimer) clearTimeout(copyMdTimer);
      copyMdTimer = setTimeout(() => {
        els.btnCopyMd.textContent = 'Copy MD';
      }, 1800);

      els.scanFeedback.textContent = `Markdown (${latest.questions.length} soal) berhasil disalin.`;
      els.scanFeedback.className = 'feedback-bar feedback-info';
    } catch (err) {
      els.scanFeedback.textContent = `Gagal menyalin Markdown: ${err?.message || 'Clipboard tidak tersedia.'}`;
      els.scanFeedback.className = 'feedback-bar feedback-error';
    } finally {
      els.btnCopyMd.disabled = false;
    }
  }

  async function startFill() {
    if (!activeTabId || !parsedInput.ok || parsedInput.count === 0) return;
    savePreferences();
    els.fillFeedback.classList.add('hidden');
    isFillRunning = true;
    updateInputButtonState();

    const res = await chrome.runtime.sendMessage({
      type: 'BG_START_FILL',
      tabId: activeTabId,
      answers: parsedInput.answers,
      autoAdvance: els.optAutoAdvance.checked,
      delayMs: 500
    });

    if (!res?.ok) {
      isFillRunning = false;
      updateInputButtonState();
      els.fillFeedback.textContent = res?.error || 'Gagal memulai Mode Input.';
      els.fillFeedback.className = 'feedback-bar feedback-error';
    }
  }

  function handleTabKeydown(e) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const currentTab =
      e.currentTarget === els.tabInputBtn
        ? 'input'
        : e.currentTarget === els.tabAiBtn
          ? 'ai'
          : 'capture';
    const idx = TAB_ORDER.indexOf(currentTab);
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextTab = TAB_ORDER[(idx + delta + TAB_ORDER.length) % TAB_ORDER.length];
    switchTab(nextTab, true);
  }

  function selectProvider(provider) {
    renderProviderSections(provider);
    els.aiTestFeedback.classList.add('hidden');
    persistAiConfig();
  }

  async function init() {
    populateDatalist(els.geminiModelOptions, globalThis.EldiruAiClient.DEFAULT_GEMINI_MODELS);
    renderAgyModelSelect([], '');

    await loadPreferences();
    refreshParsedInputPreview();

    els.tabCaptureBtn.addEventListener('click', () => switchTab('capture'));
    els.tabInputBtn.addEventListener('click', () => switchTab('input'));
    els.tabAiBtn.addEventListener('click', () => switchTab('ai'));
    els.tabCaptureBtn.addEventListener('keydown', handleTabKeydown);
    els.tabInputBtn.addEventListener('keydown', handleTabKeydown);
    els.tabAiBtn.addEventListener('keydown', handleTabKeydown);

    els.optAutoAiAfterScan.addEventListener('change', () => {
      if (els.optAutoAiAfterScan.checked) {
        els.optDownloadSs.checked = false;
      }
      savePreferences();
    });
    els.optDownloadSs.addEventListener('change', () => {
      if (els.optDownloadSs.checked) {
        els.optAutoAiAfterScan.checked = false;
      }
      savePreferences();
    });
    els.optAutoAdvance.addEventListener('change', savePreferences);

    els.inputAnswersText.addEventListener('input', () => {
      chrome.storage.local.set({ eldiruInputDraft: els.inputAnswersText.value }).catch(() => {});
      refreshParsedInputPreview();
    });

    els.btnClearInput.addEventListener('click', () => {
      els.inputAnswersText.value = '';
      chrome.storage.local.remove(['eldiruInputDraft']).catch(() => {});
      els.fillFeedback.classList.add('hidden');
      refreshParsedInputPreview();
      els.inputAnswersText.focus();
    });

    els.btnSimpleRun.addEventListener('click', () => startScan('ai-fill'));
    els.btnStartScan.addEventListener('click', () => startScan());
    els.btnQuickContext.addEventListener('click', () => {
      switchTab('ai');
      els.contextCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    els.btnAddContextFiles.addEventListener('click', () => {
      els.inputContextFiles.click();
    });
    els.inputContextFiles.addEventListener('change', (e) => {
      handleContextFileUpload(e.target.files);
    });
    els.btnLoadEldiruMaterials.addEventListener('click', loadEldiruCourseMaterials);
    els.btnCloseEldiruPicker.addEventListener('click', () => {
      els.eldiruCoursePicker.classList.add('hidden');
    });
    els.inputEldiruMaterialSearch.addEventListener('input', renderEldiruMaterialPicker);
    els.btnSelectAllEldiruMaterials.addEventListener('click', () => {
      const visibleItems = getFilteredEldiruSections().flatMap((s) => s.items || []);
      const allSelected =
        visibleItems.length > 0 && visibleItems.every((item) => selectedEldiruMaterialIds.has(item.id));
      if (allSelected) {
        for (const item of visibleItems) selectedEldiruMaterialIds.delete(item.id);
      } else {
        for (const item of visibleItems) selectedEldiruMaterialIds.add(item.id);
      }
      renderEldiruMaterialPicker();
    });
    els.btnImportEldiruMaterials.addEventListener('click', importSelectedEldiruMaterials);
    els.optContextEnabled.addEventListener('change', () => {
      persistAiContext().then(() => renderAiContext());
    });
    els.inputContextText.addEventListener('input', () => {
      persistAiContext().then(() => renderAiContext());
    });
    els.btnClearContext.addEventListener('click', async () => {
      aiContext = globalThis.EldiruAiClient.normalizeAiContext({ enabled: true, text: '', files: [] });
      els.inputContextText.value = '';
      await chrome.storage.local.set({ eldiruAiContext: aiContext }).catch(() => {});
      renderAiContext();
      showContextFeedback('Semua konteks materi dibersihkan.', 'info');
    });
    els.btnAbort.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'BG_ABORT_SCAN' }).catch(() => {});
    });
    els.btnSolveLatestAi.addEventListener('click', startAiSolve);
    els.btnSolveFromInput.addEventListener('click', startAiSolve);
    els.btnSolveFromAiTab.addEventListener('click', startAiSolve);
    els.btnAbortAi.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'BG_ABORT_AI_SOLVE' }).catch(() => {});
    });

    els.btnCopyMd.addEventListener('click', copyLatestMarkdown);
    els.btnOpenLatest.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'BG_OPEN_VIEWER', autoSs: false }).catch(() => {});
    });

    els.btnStartFill.addEventListener('click', startFill);
    els.btnAbortFill.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'BG_ABORT_FILL' }).catch(() => {});
    });

    els.btnProviderGeminiWeb.addEventListener('click', () => selectProvider('gemini_web'));
    els.btnProviderGeminiApi.addEventListener('click', () => selectProvider('gemini_api'));
    els.btnProviderAgyCli.addEventListener('click', () => selectProvider('agy_cli'));

    els.btnToggleApiKey.addEventListener('click', () => {
      const hidden = els.inputGeminiApiKey.type === 'password';
      els.inputGeminiApiKey.type = hidden ? 'text' : 'password';
      els.btnToggleApiKey.textContent = hidden ? 'Tutup' : 'Lihat';
    });

    els.btnOpenGeminiWeb.addEventListener('click', async () => {
      const cfg = await persistAiConfig();
      chrome.runtime.sendMessage({ type: 'BG_OPEN_GEMINI_WEB', url: cfg.geminiWebUrl }).catch(() => {});
    });

    els.btnToggleAgyBridge.addEventListener('click', toggleAgyBridge);
    els.btnAgyModelTrigger.addEventListener('click', () => {
      const isOpen = !els.agyModelPicker.classList.contains('hidden');
      els.agyModelPicker.classList.toggle('hidden', isOpen);
      els.btnAgyModelTrigger.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
    });
    els.inputAgyEffortSlider.addEventListener('input', () => {
      const found = findActiveFamilyAndTier(els.inputAgyModel.value);
      if (!found) return;
      const idx = Number(els.inputAgyEffortSlider.value) || 0;
      const tier = found.family.tiers[idx];
      if (!tier) return;
      agyFamilyPreferredTier.set(found.family.key, tier.id);
      renderAgyModelSelect(cachedAgyAccountModels, tier.id);
      persistAiConfig();
    });
    els.btnRefreshAgyModels.addEventListener('click', () => syncAgyAccountModels(true));
    els.inputAgyBridgeUrl.addEventListener('change', () => {
      persistAiConfig().then(() => refreshAgyBridgeStatus());
    });

    els.btnWebModeSameBg.addEventListener('click', () => {
      renderGeminiWebMode('same_window_bg');
      persistAiConfig();
    });
    els.btnWebModeFocus.addEventListener('click', () => {
      renderGeminiWebMode('focus_tab');
      persistAiConfig();
    });
    els.btnWebModePopup.addEventListener('click', () => {
      renderGeminiWebMode('minimized_popup');
      persistAiConfig();
    });

    els.btnTestAi.addEventListener('click', async () => {
      await testAiConnection();
      if (aiConfig?.provider === 'agy_cli') {
        refreshAgyBridgeStatus();
      }
    });

    const autoSaveFields = [
      els.inputGeminiWebUrl,
      els.optGeminiWebAutoClose,
      els.optGeminiWebNewChat,
      els.inputGeminiApiKey,
      els.inputGeminiModel,
      els.optGeminiIncludeImages,
      els.inputAgyBridgeUrl,
      els.inputAgyModel,
      els.optAutoFillAfterSolve
    ];
    for (const field of autoSaveFields) {
      field.addEventListener('change', () => {
        persistAiConfig();
      });
    }

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === 'POPUP_SCAN_UPDATE') {
        renderScanState(message.scan);
      } else if (message?.type === 'POPUP_FILL_UPDATE') {
        renderFillState(message.fill);
      } else if (message?.type === 'POPUP_AI_UPDATE') {
        renderAiState(message.ai, message.rawText);
      }
    });

    const [stateRes, fillStateRes, aiStateRes] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'BG_GET_SCAN_STATE' }).catch(() => null),
      chrome.runtime.sendMessage({ type: 'BG_GET_FILL_STATE' }).catch(() => null),
      chrome.runtime.sendMessage({ type: 'BG_GET_AI_STATE' }).catch(() => null)
    ]);

    if (stateRes?.ok) {
      hasLatestScan = Boolean(stateRes.hasLatestScan);
      updateAiActionButtons();
      if (stateRes.hasLatestScan) {
        els.resultActions.classList.remove('hidden');
        els.btnOpenLatest.textContent = stateRes.latestSummary?.totalQuestions
          ? `Lihat Detail (${stateRes.latestSummary.totalQuestions})`
          : 'Lihat Detail';
      }
      if (stateRes.scan && stateRes.scan.status === 'running') {
        renderScanState(stateRes.scan);
      }
    }

    if (aiStateRes?.ok && aiStateRes.ai && aiStateRes.ai.status === 'running') {
      renderAiState(aiStateRes.ai);
    }

    if (fillStateRes?.ok && fillStateRes.fill && fillStateRes.fill.status === 'running') {
      switchTab('input');
      renderFillState(fillStateRes.fill);
    }

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || !tab.id) {
      showStatusMessage('Buka halaman quiz Eldiru (attempt / review) untuk mulai.');
      return;
    }
    activeTabId = tab.id;

    const url = tab.url || '';
    if (
      url.startsWith('chrome://') ||
      url.startsWith('edge://') ||
      url.startsWith('chrome-extension://') ||
      url.startsWith('about:')
    ) {
      showStatusMessage('Buka halaman quiz Eldiru (attempt / review) untuk mulai.');
      return;
    }

    const detectRes = await chrome.runtime
      .sendMessage({
        type: 'BG_DETECT_TAB',
        tabId: activeTabId
      })
      .catch((err) => ({ ok: false, error: err?.message }));

    if (!detectRes?.ok) {
      showStatusMessage(detectRes?.error || 'Muat ulang tab Eldiru lalu buka kembali ekstensi.');
      return;
    }

    const data = detectRes.data;
    if (!data?.isQuizPage) {
      detectedData = data || null;
      if (data?.courseName) {
        els.btnLoadEldiruMaterials.title = `Ambil materi langsung dari ${data.courseName}`;
      }
      showStatusMessage('Buka halaman quiz Eldiru (attempt / review) untuk mulai.');
      return;
    }

    if (data?.courseName) {
      els.btnLoadEldiruMaterials.title = `Ambil materi langsung dari ${data.courseName}`;
    }
    showStatusReady(data);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
