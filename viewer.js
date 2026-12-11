(function () {
  'use strict';

  // Chromium software canvas height cap prevents blank exports on very tall quizzes
  const MAX_CANVAS_PHYSICAL_HEIGHT = 14000;

  let scanData = null;
  let viewMode = 'full';
  let searchQuery = '';
  let isCapturing = false;

  const els = {
    toolbarTitle: document.getElementById('toolbarTitle'),
    toolbarMeta: document.getElementById('toolbarMeta'),
    btnSolveAi: document.getElementById('btnSolveAi'),
    btnSsAll: document.getElementById('btnSsAll'),
    btnPrintPdf: document.getElementById('btnPrintPdf'),
    btnExportMenu: document.getElementById('btnExportMenu'),
    exportMenu: document.getElementById('exportMenu'),
    searchInput: document.getElementById('searchInput'),
    modeFullBtn: document.getElementById('modeFullBtn'),
    modeListBtn: document.getElementById('modeListBtn'),
    chkPageDividers: document.getElementById('chkPageDividers'),
    chkFeedback: document.getElementById('chkFeedback'),
    chkCompact: document.getElementById('chkCompact'),
    toast: document.getElementById('toast'),
    loadingState: document.getElementById('loadingState'),
    emptyState: document.getElementById('emptyState'),
    errorState: document.getElementById('errorState'),
    errorStateMessage: document.getElementById('errorStateMessage'),
    btnReloadViewer: document.getElementById('btnReloadViewer'),
    quizSheet: document.getElementById('quizSheet'),
    docHeader: document.getElementById('docHeader'),
    docCourseName: document.getElementById('docCourseName'),
    docTitle: document.getElementById('docTitle'),
    docSummary: document.getElementById('docSummary'),
    questionsContainer: document.getElementById('questionsContainer'),
    docFooter: document.getElementById('docFooter'),
    footerTimestamp: document.getElementById('footerTimestamp'),
    footerSourceLink: document.getElementById('footerSourceLink')
  };

  let toastTimer = null;
  function showToast(msg, durationMs = 3200) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    if (durationMs > 0) {
      toastTimer = setTimeout(() => {
        els.toast.classList.add('hidden');
      }, durationMs);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function nextAnimationFrames(count = 2) {
    return new Promise((resolve) => {
      let remaining = count;
      const step = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Gagal memuat gambar screenshot'));
      img.src = src;
    });
  }

  async function waitForDocumentImages() {
    const imgs = Array.from(els.questionsContainer.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 4000);
        });
      })
    );
  }

  function setToolbarActionsEnabled(enabled) {
    els.btnSolveAi.disabled = !enabled;
    els.btnSsAll.disabled = !enabled;
    els.btnPrintPdf.disabled = !enabled;
    els.btnExportMenu.disabled = !enabled;
  }

  function showViewState(stateName, errorMsg = '') {
    els.loadingState.classList.toggle('hidden', stateName !== 'loading');
    els.emptyState.classList.toggle('hidden', stateName !== 'empty');
    els.errorState.classList.toggle('hidden', stateName !== 'error');
    els.quizSheet.classList.toggle('hidden', stateName !== 'ready');

    if (stateName === 'error' && errorMsg) {
      els.errorStateMessage.textContent = errorMsg;
    }
    setToolbarActionsEnabled(stateName === 'ready');
  }

  function getFilteredQuestions() {
    const questions = Array.isArray(scanData?.questions) ? scanData.questions : [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return questions;
    return questions.filter((item) => {
      const hay = [
        item.qno,
        item.qtypeLabel,
        item.questionTextPlain,
        item.rightAnswerPlain,
        item.feedbackPlain,
        ...(item.options || []).map((o) => `${o.label} ${o.text}`)
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function createQuestionCard(q, index) {
    const card = document.createElement('article');
    card.className = 'question-card';
    card.dataset.pageIndex = String(q.pageIndex ?? 0);
    card.dataset.questionId = q.id || String(index);

    const header = document.createElement('header');
    header.className = 'q-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'q-title-wrap';

    const titleEl = document.createElement('h2');
    titleEl.className = 'q-title';
    titleEl.textContent = `Soal ${q.qno || index + 1}`;
    titleWrap.appendChild(titleEl);

    const pageChip = document.createElement('span');
    pageChip.className = 'q-page-chip';
    pageChip.textContent = `Hal. ${Number(q.pageIndex || 0) + 1}`;
    titleWrap.appendChild(pageChip);

    const headerRight = document.createElement('div');
    headerRight.className = 'q-header-right';

    [q.qtypeLabel, q.state, q.grade].filter(Boolean).forEach((badgeText) => {
      const badge = document.createElement('span');
      badge.className = 'q-badge';
      badge.textContent = badgeText;
      headerRight.appendChild(badge);
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-copy-q';
    copyBtn.textContent = 'Salin';
    copyBtn.setAttribute('aria-label', `Salin Soal ${q.qno || index + 1}`);
    copyBtn.addEventListener('click', async () => {
      const singleText = globalThis.EldiruUtils.formatAsPlainText(
        { meta: { quizTitle: `Soal ${q.qno || index + 1}` }, questions: [q] },
        { includePageMarkers: false, includeFeedback: els.chkFeedback.checked }
      );
      await navigator.clipboard.writeText(singleText);
      showToast(`Soal ${q.qno || index + 1} disalin ke clipboard.`);
    });
    headerRight.appendChild(copyBtn);

    header.appendChild(titleWrap);
    header.appendChild(headerRight);
    card.appendChild(header);

    const body = document.createElement('div');
    body.className = 'q-body';

    if (viewMode === 'full') {
      const qtextDiv = document.createElement('div');
      qtextDiv.className = 'qtext';
      qtextDiv.innerHTML = q.questionTextHtml || '<p><em>(Tidak ada teks soal)</em></p>';
      body.appendChild(qtextDiv);

      if (q.answerBlockHtml) {
        const ablockDiv = document.createElement('div');
        ablockDiv.className = 'ablock';
        ablockDiv.innerHTML = q.answerBlockHtml;
        body.appendChild(ablockDiv);
      }

      if (els.chkFeedback.checked) {
        if (q.feedbackHtml) {
          const fbDiv = document.createElement('div');
          fbDiv.className = 'feedback-box';
          fbDiv.innerHTML = q.feedbackHtml;
          body.appendChild(fbDiv);
        } else if (q.rightAnswerPlain) {
          const fbDiv = document.createElement('div');
          fbDiv.className = 'feedback-box';
          fbDiv.textContent = q.rightAnswerPlain;
          body.appendChild(fbDiv);
        }
      }
    } else {
      const textDiv = document.createElement('div');
      textDiv.className = 'list-question-text';
      textDiv.textContent = q.questionTextPlain || '(Teks soal kosong atau berupa gambar)';
      body.appendChild(textDiv);

      if (Array.isArray(q.options) && q.options.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'list-options';
        for (const opt of q.options) {
          const li = document.createElement('li');
          li.className = 'list-option';
          if (opt.checked) li.classList.add('is-checked');
          if (opt.correctness === 'correct') li.classList.add('is-correct');
          if (opt.correctness === 'incorrect') li.classList.add('is-incorrect');

          const marker = document.createElement('span');
          marker.className = 'list-opt-marker';
          marker.textContent = opt.label ? `${opt.label}.` : (opt.checked ? '[*]' : '-');

          const optText = document.createElement('span');
          optText.textContent = opt.text;

          li.appendChild(marker);
          li.appendChild(optText);
          ul.appendChild(li);
        }
        body.appendChild(ul);
      }

      if (
        (Array.isArray(q.availableChoices) && q.availableChoices.length > 0) ||
        (Array.isArray(q.unitChoices) && q.unitChoices.length > 0) ||
        q.answerHint
      ) {
        const metaNote = document.createElement('div');
        metaNote.className = 'list-meta-note';
        const parts = [];
        if (q.availableChoices?.length > 0) {
          parts.push(`Pilihan tersedia: ${q.availableChoices.join(' | ')}`);
        }
        if (q.unitChoices?.length > 0) {
          parts.push(`Pilihan satuan: ${q.unitChoices.join(' | ')}`);
        }
        if (q.answerHint) {
          parts.push(q.answerHint);
        }
        metaNote.textContent = parts.join(' | ');
        body.appendChild(metaNote);
      }

      if (els.chkFeedback.checked && (q.rightAnswerPlain || q.feedbackPlain)) {
        const fbDiv = document.createElement('div');
        fbDiv.className = 'feedback-box';
        fbDiv.textContent = q.rightAnswerPlain || q.feedbackPlain;
        body.appendChild(fbDiv);
      }
    }

    card.appendChild(body);
    return card;
  }

  function renderFooter(meta) {
    const parts = [];
    if (scanData?.scannedAt) parts.push(`Waktu pindai: ${scanData.scannedAt}`);
    if (meta?.mode) parts.push(`Mode: ${meta.mode}`);

    els.footerTimestamp.textContent = parts.join(' | ');

    if (meta?.sourceUrl && /^https?:\/\//i.test(meta.sourceUrl)) {
      els.footerSourceLink.href = meta.sourceUrl;
      els.footerSourceLink.classList.remove('hidden');
    } else {
      els.footerSourceLink.classList.add('hidden');
    }

    els.docFooter.classList.toggle('hidden', parts.length === 0 && !meta?.sourceUrl);
  }

  function syncSsButtonVisibility() {
    const params = new URLSearchParams(window.location.search);
    const ssEnabled = Boolean(scanData?.meta?.ssEnabled) || params.get('autoss') === '1';
    els.btnSsAll.classList.toggle('hidden', !ssEnabled);
    els.btnExportMenu.classList.toggle('btn-primary', !ssEnabled);
    els.btnExportMenu.classList.toggle('btn-outline', ssEnabled);
  }

  function renderQuestions() {
    syncSsButtonVisibility();
    if (!scanData || !Array.isArray(scanData.questions) || scanData.questions.length === 0) {
      els.toolbarMeta.textContent = 'Belum ada data soal';
      els.docFooter.classList.add('hidden');
      showViewState('empty');
      return;
    }

    showViewState('ready');

    const meta = scanData.meta || {};
    const filtered = getFilteredQuestions();
    const uniquePages = new Set(scanData.questions.map((q) => q.pageIndex)).size;

    els.toolbarTitle.textContent = meta.quizTitle || 'Eldiru Quiz';
    els.toolbarMeta.textContent = `${scanData.questions.length} soal, ${uniquePages} halaman`;
    els.docCourseName.textContent = meta.courseName || 'ELDIRU QUIZ';
    els.docTitle.textContent = meta.quizTitle || 'Daftar Soal Quiz';
    els.docSummary.textContent = `${filtered.length} dari ${scanData.questions.length} soal ditampilkan (${uniquePages} halaman)`;
    document.title = `${meta.quizTitle || 'Eldiru Quiz'} | Eldiru Quiz Viewer`;

    renderFooter(meta);
    els.questionsContainer.innerHTML = '';

    if (filtered.length === 0) {
      const noMatch = document.createElement('div');
      noMatch.className = 'state-card';

      const heading = document.createElement('h2');
      heading.textContent = 'Tidak Ada Soal yang Cocok';
      const desc = document.createElement('p');
      desc.textContent = `Kata kunci "${searchQuery}" tidak ditemukan pada soal atau pilihan jawaban.`;
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-outline btn-sm';
      resetBtn.textContent = 'Hapus Pencarian';
      resetBtn.addEventListener('click', () => {
        searchQuery = '';
        els.searchInput.value = '';
        renderQuestions();
        els.searchInput.focus();
      });

      noMatch.appendChild(heading);
      noMatch.appendChild(desc);
      noMatch.appendChild(resetBtn);
      els.questionsContainer.appendChild(noMatch);
      return;
    }

    let lastPage = null;
    for (let i = 0; i < filtered.length; i += 1) {
      const q = filtered[i];
      if (els.chkPageDividers.checked && q.pageIndex !== lastPage) {
        lastPage = q.pageIndex;
        const divider = document.createElement('div');
        divider.className = 'page-divider';
        divider.dataset.pageIndex = String(q.pageIndex ?? 0);
        divider.textContent = `Halaman ${Number(q.pageIndex || 0) + 1}`;
        els.questionsContainer.appendChild(divider);
      }
      els.questionsContainer.appendChild(createQuestionCard(q, i));
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    return chrome.downloads
      .download({
        url,
        filename,
        saveAs: false
      })
      .finally(() => {
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      });
  }

  async function handleExport(action) {
    if (!scanData) return;
    const opts = {
      includeFeedback: els.chkFeedback.checked,
      includePageMarkers: els.chkPageDividers.checked
    };
    const filteredData = {
      ...scanData,
      questions: getFilteredQuestions()
    };
    const baseName = globalThis.EldiruUtils.slugifyFilename(scanData.meta?.quizTitle || 'eldiru-quiz');

    if (action === 'copy-md') {
      const md = globalThis.EldiruUtils.formatAsMarkdown(filteredData, { ...opts, includeInputPrompt: true });
      await navigator.clipboard.writeText(md);
      showToast('Markdown (+ Prompt AI) disalin ke clipboard.');
    } else if (action === 'copy-txt') {
      const txt = globalThis.EldiruUtils.formatAsPlainText(filteredData, opts);
      await navigator.clipboard.writeText(txt);
      showToast('Daftar soal (Teks) disalin ke clipboard.');
    } else if (action === 'dl-md') {
      const md = globalThis.EldiruUtils.formatAsMarkdown(filteredData, { ...opts, includeInputPrompt: true });
      await downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${baseName}.md`);
      showToast(`File ${baseName}.md (+ Prompt AI) berhasil diunduh.`);
    } else if (action === 'dl-txt') {
      const txt = globalThis.EldiruUtils.formatAsPlainText(filteredData, opts);
      await downloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `${baseName}.txt`);
      showToast(`File ${baseName}.txt berhasil diunduh.`);
    }
  }

  function getDocBounds(el) {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      top: rect.top + window.scrollY,
      bottom: rect.bottom + window.scrollY
    };
  }

  function buildBlockChunks(blocks, maxLogicalHeight) {
    const chunks = [];
    let currentStart = null;
    let currentEnd = null;

    for (const block of blocks) {
      if (currentStart === null) {
        currentStart = block.top;
        currentEnd = block.bottom;
        continue;
      }

      const candidateHeight = block.bottom - currentStart;
      if (candidateHeight <= maxLogicalHeight) {
        currentEnd = Math.max(currentEnd, block.bottom);
      } else {
        chunks.push({ startY: currentStart, endY: currentEnd });
        currentStart = block.top;
        currentEnd = block.bottom;
      }
    }

    if (currentStart !== null) {
      chunks.push({ startY: currentStart, endY: currentEnd });
    }

    return chunks;
  }

  async function captureChunkToPngBlob(chunkStartY, chunkEndY) {
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - viewportH);

    let canvas = null;
    let ctx = null;
    let coveredUntil = chunkStartY;

    while (coveredUntil < chunkEndY - 0.5) {
      const desiredScrollY = Math.min(Math.max(0, Math.floor(coveredUntil)), maxScrollY);
      window.scrollTo({ top: desiredScrollY, left: 0, behavior: 'instant' });
      await nextAnimationFrames(2);
      await sleep(120);

      const actualScrollY = window.scrollY;
      const capRes = await chrome.runtime.sendMessage({ type: 'BG_CAPTURE_VISIBLE_TAB' });
      if (!capRes?.ok || !capRes.dataUrl) {
        throw new Error(capRes?.error || 'Gagal menangkap tab layar.');
      }

      const img = await loadImage(capRes.dataUrl);
      // Measure actual pixel scale from captureVisibleTab output so Windows DPI scaling stays aligned
      const scaleX = img.naturalWidth / viewportW;
      const scaleY = img.naturalHeight / viewportH;

      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewportW * scaleX));
        canvas.height = Math.min(
          MAX_CANVAS_PHYSICAL_HEIGHT,
          Math.max(1, Math.round((chunkEndY - chunkStartY) * scaleY))
        );
        ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      const visTop = Math.max(coveredUntil, actualScrollY);
      const visBottom = Math.min(chunkEndY, actualScrollY + viewportH);

      if (visBottom <= visTop + 0.5) {
        break;
      }

      const srcY = Math.max(0, (visTop - actualScrollY) * scaleY);
      const srcH = Math.min(img.naturalHeight - srcY, (visBottom - visTop) * scaleY);
      const destY = Math.max(0, (visTop - chunkStartY) * scaleY);

      if (srcH > 0) {
        ctx.drawImage(
          img,
          0,
          srcY,
          img.naturalWidth,
          srcH,
          0,
          destY,
          canvas.width,
          srcH
        );
      }

      coveredUntil = visBottom;
    }

    if (!canvas) {
      throw new Error('Tidak ada area yang berhasil ditangkap.');
    }

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal mengonversi canvas ke PNG.'));
      }, 'image/png');
    });
  }

  async function captureRegionToPngs(mode) {
    if (isCapturing) return;
    const cards = Array.from(els.questionsContainer.querySelectorAll('.question-card'));
    if (cards.length === 0) {
      showToast('Tidak ada soal yang tampil untuk di-screenshot.');
      return;
    }

    isCapturing = true;
    const originalTitle = document.title;
    const originalScrollY = window.scrollY;
    const baseName = globalThis.EldiruUtils.slugifyFilename(scanData?.meta?.quizTitle || 'eldiru-quiz');

    try {
      await waitForDocumentImages();
      document.body.classList.add('capturing-ss');
      await nextAnimationFrames(2);

      const dprEstimate = Math.max(window.devicePixelRatio || 1, 1);
      const maxLogicalHeight = Math.floor(MAX_CANVAS_PHYSICAL_HEIGHT / dprEstimate);

      const jobs = [];

      if (mode === 'per-page') {
        const pageGroups = new Map();
        for (const card of cards) {
          const pIdx = Number(card.dataset.pageIndex || 0);
          if (!pageGroups.has(pIdx)) pageGroups.set(pIdx, []);
          pageGroups.get(pIdx).push(card);
        }

        const sortedPageIndices = Array.from(pageGroups.keys()).sort((a, b) => a - b);
        for (const pIdx of sortedPageIndices) {
          const groupCards = pageGroups.get(pIdx);
          const divider = els.questionsContainer.querySelector(`.page-divider[data-page-index="${pIdx}"]`);
          const blocks = groupCards
            .map((c, idx) => {
              const b = getDocBounds(c);
              if (!b) return null;
              if (idx === 0 && divider) {
                const db = getDocBounds(divider);
                if (db) b.top = Math.min(b.top, db.top);
              }
              return {
                top: Math.max(0, b.top - 8),
                bottom: b.bottom + 8
              };
            })
            .filter(Boolean);
          const subChunks = buildBlockChunks(blocks, maxLogicalHeight);
          subChunks.forEach((ch, idx) => {
            const suffix = subChunks.length > 1 ? `_Hal${pIdx + 1}_Part${idx + 1}` : `_Hal${pIdx + 1}`;
            jobs.push({
              filename: `${baseName}${suffix}.png`,
              startY: ch.startY,
              endY: ch.endY
            });
          });
        }
      } else {
        const headerBounds = getDocBounds(els.docHeader);
        const blocks = cards
          .map((card, idx) => {
            const b = getDocBounds(card);
            if (!b) return null;
            const pIdx = card.dataset.pageIndex;
            const prevCard = idx > 0 ? cards[idx - 1] : null;
            if (!prevCard || prevCard.dataset.pageIndex !== pIdx) {
              const divider = els.questionsContainer.querySelector(`.page-divider[data-page-index="${pIdx}"]`);
              if (divider) {
                const db = getDocBounds(divider);
                if (db) b.top = Math.min(b.top, db.top);
              }
            }
            if (idx === 0 && headerBounds) {
              b.top = Math.min(b.top, headerBounds.top);
            }
            return {
              top: Math.max(0, b.top - 8),
              bottom: b.bottom + 8
            };
          })
          .filter(Boolean);

        const chunks = buildBlockChunks(blocks, maxLogicalHeight);
        chunks.forEach((ch, idx) => {
          const suffix = chunks.length > 1 ? `_Part${idx + 1}` : '';
          jobs.push({
            filename: `${baseName}${suffix}.png`,
            startY: ch.startY,
            endY: ch.endY
          });
        });
      }

      let savedCount = 0;
      for (let i = 0; i < jobs.length; i += 1) {
        const job = jobs[i];
        document.title = `[SS ${i + 1}/${jobs.length}] ${originalTitle}`;
        const blob = await captureChunkToPngBlob(job.startY, job.endY);
        await downloadBlob(blob, job.filename);
        savedCount += 1;
      }

      document.body.classList.remove('capturing-ss');
      document.title = originalTitle;
      window.scrollTo({ top: originalScrollY, left: 0, behavior: 'instant' });
      showToast(`Selesai! ${savedCount} file PNG berhasil disimpan.`, 4500);
    } catch (err) {
      document.body.classList.remove('capturing-ss');
      document.title = originalTitle;
      window.scrollTo({ top: originalScrollY, left: 0, behavior: 'instant' });
      showToast(`Gagal screenshot: ${err?.message || 'Error tidak diketahui'}`, 5000);
    } finally {
      isCapturing = false;
    }
  }

  function setExportMenuOpen(open, returnFocus = false) {
    els.exportMenu.classList.toggle('hidden', !open);
    els.btnExportMenu.setAttribute('aria-expanded', String(open));
    if (open) {
      const firstItem = els.exportMenu.querySelector('[role="menuitem"]');
      firstItem?.focus();
    } else if (returnFocus) {
      els.btnExportMenu.focus();
    }
  }

  function bindEvents() {
    els.searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      renderQuestions();
    });

    els.modeFullBtn.addEventListener('click', () => {
      viewMode = 'full';
      els.modeFullBtn.classList.add('active');
      els.modeFullBtn.setAttribute('aria-pressed', 'true');
      els.modeListBtn.classList.remove('active');
      els.modeListBtn.setAttribute('aria-pressed', 'false');
      renderQuestions();
    });

    els.modeListBtn.addEventListener('click', () => {
      viewMode = 'list';
      els.modeListBtn.classList.add('active');
      els.modeListBtn.setAttribute('aria-pressed', 'true');
      els.modeFullBtn.classList.remove('active');
      els.modeFullBtn.setAttribute('aria-pressed', 'false');
      renderQuestions();
    });

    els.chkPageDividers.addEventListener('change', renderQuestions);
    els.chkFeedback.addEventListener('change', renderQuestions);
    els.chkCompact.addEventListener('change', () => {
      document.body.classList.toggle('compact-mode', els.chkCompact.checked);
    });

    els.btnSolveAi.addEventListener('click', async () => {
      els.btnSolveAi.disabled = true;
      els.btnSolveAi.textContent = 'Memproses AI...';
      showToast('Mengirim soal ke AI sesuai pengaturan di tab AI popup...', 5000);
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'BG_START_AI_SOLVE',
          tabId: null,
          autoFill: false
        });
        if (!res?.ok) {
          els.btnSolveAi.disabled = false;
          els.btnSolveAi.textContent = 'Jawab AI';
          showToast(res?.error || 'Gagal menjalankan AI.', 5000);
        }
      } catch (err) {
        els.btnSolveAi.disabled = false;
        els.btnSolveAi.textContent = 'Jawab AI';
        showToast(err?.message || 'Gagal menghubungi service worker.', 5000);
      }
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== 'POPUP_AI_UPDATE' || !message.ai) return;
      const ai = message.ai;
      if (ai.status === 'running') {
        els.btnSolveAi.disabled = true;
        els.btnSolveAi.textContent = 'Memproses AI...';
        if (ai.statusText) showToast(ai.statusText, 6000);
      } else {
        els.btnSolveAi.disabled = !scanData?.questions?.length;
        els.btnSolveAi.textContent = 'Jawab AI';
        if (ai.status === 'done') {
          showToast(ai.statusText || 'AI selesai. Buka tab Input di popup Qweaz untuk mengisi jawaban.', 6000);
        } else if (ai.status === 'error') {
          showToast(ai.error || 'Proses AI gagal.', 6000);
        } else if (ai.status === 'aborted') {
          showToast('Proses AI dibatalkan.', 3500);
        }
      }
    });

    els.btnSsAll.addEventListener('click', () => captureRegionToPngs('all'));
    els.btnPrintPdf.addEventListener('click', () => window.print());
    els.btnReloadViewer.addEventListener('click', () => loadStoredScan());

    els.btnExportMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = !els.exportMenu.classList.contains('hidden');
      setExportMenuOpen(!isOpen, false);
    });

    els.exportMenu.addEventListener('keydown', (e) => {
      const items = Array.from(els.exportMenu.querySelectorAll('[role="menuitem"]'));
      const currentIdx = items.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        setExportMenuOpen(false, true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = items[(currentIdx + 1) % items.length];
        next?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = items[(currentIdx - 1 + items.length) % items.length];
        prev?.focus();
      }
    });

    document.addEventListener('click', () => {
      if (!els.exportMenu.classList.contains('hidden')) {
        setExportMenuOpen(false, false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.exportMenu.classList.contains('hidden')) {
        setExportMenuOpen(false, true);
      }
    });

    els.exportMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-export]');
      if (!btn) return;
      setExportMenuOpen(false, false);
      if (btn.dataset.export === 'print-pdf') {
        window.print();
        return;
      }
      handleExport(btn.dataset.export).catch((err) => {
        showToast(`Ekspor gagal: ${err?.message || 'Error'}`, 4000);
      });
    });
  }

  async function loadStoredScan() {
    showViewState('loading');
    try {
      const stored = await chrome.storage.local.get(['eldiruLatestScan']);
      scanData = stored?.eldiruLatestScan || null;
      renderQuestions();

      const params = new URLSearchParams(window.location.search);
      if (params.get('autoss') === '1' && scanData?.questions?.length > 0) {
        showToast('Menyiapkan screenshot otomatis semua soal...', 1200);
        await waitForDocumentImages();
        await sleep(400);
        captureRegionToPngs('all');
      }
    } catch (err) {
      showViewState('error', err?.message || 'Gagal membaca data tersimpan dari browser.');
    }
  }

  function init() {
    bindEvents();
    loadStoredScan();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
