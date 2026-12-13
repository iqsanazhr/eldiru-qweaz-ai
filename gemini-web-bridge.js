/**
 * On-demand Gemini Web Bridge content script for Qweaz.
 * Injected into https://gemini.google.com/* tabs only when the user invokes Gemini Web solving.
 * Modeled on Coucou Gemini Web Bridge DOM locators & response monitoring, with abort support
 * and clean Markdown/JSON extraction for Eldiru Mode Input.
 */
(function () {
  'use strict';

  const BRIDGE_VERSION = 7;
  if (globalThis.__QWEAZ_GEMINI_WEB_BRIDGE_VERSION__ === BRIDGE_VERSION) {
    return;
  }
  if (typeof globalThis.__QWEAZ_GEMINI_WEB_BRIDGE_LISTENER__ === 'function') {
    try {
      chrome.runtime.onMessage.removeListener(globalThis.__QWEAZ_GEMINI_WEB_BRIDGE_LISTENER__);
    } catch (_) {
      // ignore
    }
  }
  globalThis.__QWEAZ_GEMINI_WEB_BRIDGE__ = true;
  globalThis.__QWEAZ_GEMINI_WEB_BRIDGE_VERSION__ = BRIDGE_VERSION;

  let activeRunId = null;
  let abortRequested = false;
  let badgeHideTimer = null;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function showBadge(text, color = '#0f766e') {
    if (badgeHideTimer) {
      clearTimeout(badgeHideTimer);
      badgeHideTimer = null;
    }

    let badge = document.getElementById('qweaz-gemini-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'qweaz-gemini-badge';
      badge.style.cssText = [
        'position: fixed',
        'bottom: 14px',
        'left: 18px',
        'z-index: 999999',
        'background: #0b0d12',
        'color: #f8fafc',
        'border: 1px solid #334155',
        'border-radius: 999px',
        'padding: 6px 13px',
        'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        'font-size: 11.5px',
        'font-weight: 600',
        'display: flex',
        'align-items: center',
        'gap: 7px',
        'box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28)',
        'pointer-events: none',
        'transition: opacity 0.25s ease'
      ].join(';');

      const dot = document.createElement('span');
      dot.id = 'qweaz-gemini-dot';
      dot.style.cssText = 'width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0;';

      const label = document.createElement('span');
      label.id = 'qweaz-gemini-label';

      badge.append(dot, label);
      document.body.appendChild(badge);
    }

    badge.style.opacity = '1';
    const dot = document.getElementById('qweaz-gemini-dot');
    const label = document.getElementById('qweaz-gemini-label');
    if (dot) dot.style.background = color;
    if (label) label.textContent = text;
  }

  function hideBadgeAfter(ms = 2500) {
    if (badgeHideTimer) clearTimeout(badgeHideTimer);
    badgeHideTimer = setTimeout(() => {
      const badge = document.getElementById('qweaz-gemini-badge');
      if (badge) badge.remove();
    }, ms);
  }

  function isVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (el.offsetParent !== null) return true;
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) return true;
    // In minimized/background/unfocused tabs Chromium throttles layout rects; fall back to computed style
    if ((document.hidden || !document.hasFocus?.()) && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0') {
        return true;
      }
    }
    return false;
  }

  function clickButtonReliably(btn) {
    if (!btn) return false;
    try {
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
      btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    } catch (_) {
      // Ignore PointerEvent fallback errors
    }
    try {
      btn.click();
      return true;
    } catch (_) {
      return false;
    }
  }

  function triggerEnterOnEditor(editor) {
    if (!editor) return;
    const opts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    editor.dispatchEvent(new KeyboardEvent('keydown', opts));
    editor.dispatchEvent(new KeyboardEvent('keypress', opts));
    editor.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function syncEditorValueEvents(editor, promptText) {
    if (!editor) return;
    editor.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: promptText
      })
    );
    editor.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    editor.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    editor.dispatchEvent(new Event('keyup', { bubbles: true, cancelable: true }));
  }

  function getEditor() {
    const selectors = [
      'rich-textarea div[contenteditable="true"]',
      'div.ql-editor[contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]',
      'div[contenteditable="true"]',
      'textarea'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) return el;
    }
    return null;
  }

  function getSendButton() {
    const selectors = [
      'button[aria-label*="Kirim"]',
      'button[aria-label*="Send"]',
      'button.send-button',
      'button[data-test-id="send-button"]',
      'button:has(mat-icon[fonticon="send"])',
      'button:has(svg.send-icon)',
      '.send-button-container button'
    ];
    for (const sel of selectors) {
      try {
        const btns = document.querySelectorAll(sel);
        for (const b of btns) {
          const ariaDisabled = b.getAttribute('aria-disabled') === 'true';
          const label = String(b.getAttribute?.('aria-label') || '').toLowerCase();
          // Never accidentally click Stop / Mic / Cancel / Voice buttons
          if (/stop|berhenti|hentikan|mic|mikrofon|voice|suara|cancel|batal/.test(label)) {
            continue;
          }
          if (isVisible(b) && !b.disabled && !ariaDisabled) {
            return b;
          }
        }
      } catch (_) {
        // Ignore unsupported :has selector variants
      }
    }
    return null;
  }

  function getStopButton() {
    const selectors = [
      'button[aria-label*="Berhenti"]',
      'button[aria-label*="Stop"]',
      'button[aria-label*="Hentikan"]',
      'button.stop-button',
      'button[data-test-id="stop-button"]',
      '.stop-button-container button',
      '.stop-generating-button'
    ];
    for (const sel of selectors) {
      try {
        const btns = document.querySelectorAll(sel);
        for (const b of btns) {
          if (isVisible(b)) return b;
        }
      } catch (_) {
        // Ignore selector errors
      }
    }
    return null;
  }

  function isTrulyActiveIndicator(el) {
    if (!el || el.hidden) return false;
    if (el.getAttribute?.('aria-hidden') === 'true') return false;
    if (el.closest?.('[aria-hidden="true"], [hidden]')) return false;
    if (typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    }
    if (el.offsetParent !== null) return true;
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) return true;
    return false;
  }

  function isGeneratingOrThinking() {
    if (getStopButton()) return true;
    const selectors = [
      'mat-progress-spinner',
      '.loading-spinner',
      '.sparkle-animation',
      '.thinking-indicator',
      '[aria-label*="Thinking"]',
      '[aria-label*="Sedang berpikir"]',
      '.thought-container.thinking',
      'model-thoughts[is-thinking="true"]',
      '.gemini-loader'
    ];
    for (const sel of selectors) {
      try {
        const els = document.querySelectorAll(sel);
        for (const el of els) {
          if (isTrulyActiveIndicator(el)) return true;
        }
      } catch (_) {
        // Ignore
      }
    }
    return false;
  }

  function cleanModelResponseText(el) {
    if (!el) return '';
    const contentEl =
      el.querySelector('message-content') ||
      el.querySelector('.message-content') ||
      el.querySelector('.model-response-text') ||
      el.querySelector('.markdown') ||
      el;

    const clone = contentEl.cloneNode(true);

    clone
      .querySelectorAll(
        '.visually-hidden, .cdk-visually-hidden, [class*="visually-hidden"], ' +
          'button, [role="button"], mat-icon, svg, .response-actions, ' +
          '.sources-container, .source-chips, model-thoughts, .thought-container, ' +
          '.thoughts-container, .avatar-container, .avatar-label'
      )
      .forEach((node) => node.remove());

    clone.querySelectorAll('h1, h2, h3, h4, span, div, p').forEach((node) => {
      const t = (node.textContent || '').trim().toLowerCase();
      if (t === 'gemini said' || t === 'gemini berkata' || t === 'gemini said:' || t === 'gemini:') {
        node.remove();
      }
    });

    // Preserve code blocks cleanly as fenced Markdown so parseAnswerInput finds ```json reliably
    clone.querySelectorAll('code-block, pre').forEach((block) => {
      if (!block.parentNode) return;
      const codeEl = block.querySelector('code') || block;
      let lang = '';
      const decor = block.querySelector('.code-block-decoration, .code-header, [class*="header"]');
      if (decor) {
        const decorTxt = (decor.textContent || '').trim().toLowerCase().split(/\s+/)[0] || '';
        if (/^[a-z0-9+#-]+$/.test(decorTxt)) {
          lang = decorTxt;
        }
      }
      if (!lang) {
        for (const cls of (codeEl.className || '').split(/\s+/)) {
          if (cls.startsWith('language-')) {
            lang = cls.replace('language-', '');
            break;
          }
        }
      }
      const rawCode = (codeEl.innerText || codeEl.textContent || '').trim();
      const marker = document.createElement('div');
      marker.textContent = `\n\`\`\`${lang}\n${rawCode}\n\`\`\`\n`;
      block.replaceWith(marker);
    });

    let text = (clone.innerText || clone.textContent || '').trim();
    text = text.replace(/^(?:gemini\s+said|gemini\s+berkata|gemini)\s*[:\-–—]?\s*/i, '').trim();
    return text;
  }

  async function waitForEditor(timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (abortRequested) throw new Error('Proses Gemini Web dibatalkan.');
      const ed = getEditor();
      if (ed) return ed;
      await sleep(250);
    }
    throw new Error('Kotak input Gemini Web tidak ditemukan. Pastikan kamu sudah login di gemini.google.com.');
  }

  async function maybeStartNewChat() {
    const existingResponses = document.querySelectorAll('model-response').length;
    const isExistingRoom = /\/app\/[a-zA-Z0-9_-]+/.test(window.location.pathname);
    if (!isExistingRoom && existingResponses === 0) return;

    const newBtn = document.querySelector(
      'button[aria-label*="Obrolan baru"], button[aria-label*="New chat"], a[href="/app"], .new-chat-button'
    );
    if (newBtn && isVisible(newBtn)) {
      newBtn.click();
      const start = Date.now();
      while (Date.now() - start < 6000) {
        if (abortRequested) throw new Error('Proses Gemini Web dibatalkan.');
        if (document.querySelectorAll('model-response').length === 0 && getEditor()) {
          await sleep(250);
          return;
        }
        await sleep(200);
      }
    }
  }

  function base64ToFile(base64Data, filename, mimeType) {
    const clean = String(base64Data || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], filename || 'materi.pdf', {
      type: mimeType || 'application/pdf',
      lastModified: Date.now()
    });
  }

  function countAttachedFileChips() {
    const selectors = [
      'uploader-file-preview',
      'file-preview',
      'file-preview-chip',
      '.file-preview-container',
      '.xap-file-preview',
      '[data-test-id*="file-preview" i]',
      '[data-test-id*="attachment" i]',
      '.attachment-chip',
      '.uploaded-file',
      'input-area-v2 button[aria-label*="Hapus" i]',
      'input-area-v2 button[aria-label*="Remove" i]'
    ];
    let count = 0;
    for (const sel of selectors) {
      try {
        count = Math.max(count, document.querySelectorAll(sel).length);
      } catch (_) {
        // Ignore
      }
    }
    return count;
  }

  function isAttachmentUploading() {
    const selectors = [
      'uploader-file-preview mat-progress-spinner',
      'uploader-file-preview mat-progress-bar',
      'file-preview mat-progress-spinner',
      'file-preview mat-progress-bar',
      'input-area-v2 mat-progress-spinner',
      'input-area-v2 mat-progress-bar',
      'input-area-v2 [role="progressbar"]',
      '.file-preview-container .loading-spinner',
      '[aria-label*="Uploading" i]',
      '[aria-label*="Mengunggah" i]'
    ];
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el && isVisible(el)) return true;
      } catch (_) {
        // Ignore
      }
    }
    return false;
  }

  function findFileInputDeep(root = document) {
    const direct = root.querySelector?.('input[type="file"]');
    if (direct) return direct;
    const all = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : [];
    for (const el of all) {
      if (el.shadowRoot) {
        const found = findFileInputDeep(el.shadowRoot);
        if (found) return found;
      }
    }
    return null;
  }

  function hasFilenameInInputArea(filenames) {
    if (!Array.isArray(filenames) || filenames.length === 0) return false;
    const area =
      document.querySelector('input-area-v2, .input-area-container, uploader, fieldset') ||
      document.body;
    const text = (area?.innerText || area?.textContent || '').toLowerCase();
    if (!text) return false;
    return filenames.some((name) => {
      const stem = String(name || '').replace(/\.[^.]+$/, '').trim().toLowerCase();
      if (stem.length < 4) return false;
      const prefix = stem.slice(0, Math.min(12, stem.length));
      return text.includes(prefix);
    });
  }

  async function waitForChipMount(beforeChips, filenames = [], waitMs = 2500) {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      if (abortRequested) throw new Error('Proses Gemini Web dibatalkan.');
      if (
        countAttachedFileChips() > beforeChips ||
        isAttachmentUploading() ||
        hasFilenameInInputArea(filenames)
      ) {
        return true;
      }
      await sleep(150);
    }
    return false;
  }

  async function attachFilesToGeminiWeb(attachments, editor, solveId) {
    if (!Array.isArray(attachments) || attachments.length === 0) return;

    const files = attachments
      .filter((a) => a && a.base64Data)
      .map((a) => base64ToFile(a.base64Data, a.name, a.mimeType));
    if (files.length === 0) return;

    const filenames = files.map((f) => f.name);
    const beforeChips = countAttachedFileChips();
    const dt = new DataTransfer();
    for (const file of files) {
      dt.items.add(file);
    }

    let mounted = false;

    // Strategy 1: Existing hidden <input type="file"> (including shadow DOM)
    const fileInput = findFileInputDeep(document);
    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        mounted = await waitForChipMount(beforeChips, filenames, 2200);
      } catch (_) {
        mounted = false;
      }
    }

    // Strategy 2: Paste ClipboardEvent with DataTransfer onto editor
    if (!mounted) {
      try {
        editor?.focus?.();
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        (editor || document.body).dispatchEvent(pasteEvt);
        mounted = await waitForChipMount(beforeChips, filenames, 1800);
      } catch (_) {
        mounted = false;
      }
    }

    // Strategy 3: Drag & Drop events across Gemini Web dropzone containers
    if (!mounted) {
      const dropTargets = [
        document.querySelector('[xap-file-dropzone]'),
        document.querySelector('uploader'),
        document.querySelector('input-area-v2'),
        document.querySelector('.input-area-container'),
        document.querySelector('chat-window'),
        editor?.closest?.('rich-textarea'),
        editor,
        document.querySelector('main'),
        document.body,
        document
      ].filter(Boolean);

      const seenTargets = new Set();
      for (const target of dropTargets) {
        if (seenTargets.has(target)) continue;
        seenTargets.add(target);
        for (const evtType of ['dragenter', 'dragover', 'drop']) {
          try {
            const dragEvt = new DragEvent(evtType, {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt
            });
            target.dispatchEvent(dragEvt);
          } catch (_) {
            // Ignore DragEvent constructor restrictions
          }
        }
        mounted = await waitForChipMount(beforeChips, filenames, 1600);
        if (mounted) break;
      }
    }

    // Wait up to 35 seconds for Gemini Web to finish uploading attached files before sending
    if (mounted) {
      showBadge(`Qweaz: Mengunggah ${files.length} file ke Gemini Web...`, '#eab308');
      if (solveId) {
        sendProgress(solveId, `Mengunggah ${files.length} file materi ke Gemini Web...`);
      }
      const uploadDeadline = Date.now() + 35000;
      await sleep(1200);
      while (Date.now() < uploadDeadline) {
        if (abortRequested) throw new Error('Proses Gemini Web dibatalkan.');
        if (!isAttachmentUploading()) {
          await sleep(700);
          if (!isAttachmentUploading()) break;
        }
        await sleep(300);
      }
    }
  }

  async function submitPromptToGeminiWeb(promptText, attachments = [], solveId = null) {
    const editor = await waitForEditor(15000);
    if (Array.isArray(attachments) && attachments.length > 0) {
      await attachFilesToGeminiWeb(attachments, editor, solveId);
    }
    editor.focus();

    if (editor.tagName === 'TEXTAREA') {
      editor.value = promptText;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      // Clear any previous draft cleanly
      let p = editor.querySelector('p');
      if (!p) {
        p = document.createElement('p');
        editor.appendChild(p);
      }
      const range = document.createRange();
      const sel = window.getSelection();
      range.selectNodeContents(editor);
      sel.removeAllRanges();
      sel.addRange(range);

      let inserted = false;
      try {
        inserted = document.execCommand('insertText', false, promptText);
      } catch (_) {
        inserted = false;
      }

      const currentLen = (editor.textContent || '').trim().length;
      if (!inserted || currentLen < Math.min(40, promptText.trim().length)) {
        editor.textContent = '';
        const lines = String(promptText).split(/\r?\n/);
        const frag = document.createDocumentFragment();
        for (const line of lines) {
          const lineP = document.createElement('p');
          if (line.length > 0) lineP.textContent = line;
          else lineP.appendChild(document.createElement('br'));
          frag.appendChild(lineP);
        }
        editor.appendChild(frag);
        editor.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertFromPaste',
            data: promptText
          })
        );
        editor.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        editor.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      }
    }

    await sleep(500);
    // Extra sync pulse so Angular/Quill updates send-button state even in background/minimized tabs
    syncEditorValueEvents(editor, promptText);
    await sleep(250);

    let sendBtn = null;
    for (let i = 0; i < 24; i += 1) {
      if (abortRequested) throw new Error('Proses Gemini Web dibatalkan.');
      sendBtn = getSendButton();
      if (sendBtn) break;
      if (i === 5 || i === 12) {
        syncEditorValueEvents(editor, promptText);
      }
      await sleep(250);
    }

    if (sendBtn) {
      clickButtonReliably(sendBtn);
    } else {
      triggerEnterOnEditor(editor);
    }

    // If Edge throttled this background tab, briefly pulse visibility (350ms) so Angular flushes & sends immediately
    if (document.hidden) {
      await requestBackgroundWakePulse(350);
      await sleep(180);
      const stillDraft = (editor.textContent || editor.value || '').trim().length > 0;
      if (stillDraft && !isGeneratingOrThinking()) {
        const retryBtn = getSendButton();
        if (retryBtn) clickButtonReliably(retryBtn);
        else triggerEnterOnEditor(editor);
      }
    }
  }

  function waitForDomOrTimeout(targetNode, ms = 250) {
    return new Promise((resolve) => {
      let done = false;
      let observer = null;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (observer) {
          try {
            observer.disconnect();
          } catch (_) {
            // ignore
          }
        }
        resolve();
      };
      const timer = setTimeout(finish, ms);
      if (targetNode && typeof MutationObserver === 'function') {
        try {
          observer = new MutationObserver(finish);
          observer.observe(targetNode, {
            childList: true,
            subtree: true,
            characterData: true
          });
        } catch (_) {
          // fall back to timer only
        }
      }
    });
  }

  function requestBackgroundWakePulse(holdMs = 350) {
    if (!document.hidden) return Promise.resolve();
    return chrome.runtime
      .sendMessage({
        type: 'QWEAZ_GEMINI_WEB_WAKE_ME',
        holdMs
      })
      .catch(() => {});
  }

  function sendProgress(solveId, statusText) {
    chrome.runtime
      .sendMessage({
        type: 'QWEAZ_GEMINI_WEB_PROGRESS',
        solveId,
        statusText
      })
      .catch(() => {});
  }

  async function runGeminiWebSolve(payload) {
    const { solveId, prompt, attachments = [], startNewChat = true, timeoutMs = 240000 } = payload;
    activeRunId = solveId;
    abortRequested = false;

    try {
      showBadge('Qweaz: Menyiapkan Gemini Web...', '#0284c7');
      sendProgress(solveId, 'Menyiapkan tab Gemini Web...');

      if (startNewChat) {
        await maybeStartNewChat();
      }

      const beforeCount = document.querySelectorAll('model-response').length;

      const attNote = attachments.length > 0 ? ` (+ ${attachments.length} file materi)` : '';
      showBadge(`Qweaz: Mengirim soal${attNote}...`, '#eab308');
      sendProgress(solveId, `Mengirim prompt soal${attNote} ke Gemini Web...`);
      await submitPromptToGeminiWeb(prompt, attachments, solveId);

      const totalStart = Date.now();
      let targetEl = null;
      let lastActiveTime = Date.now();
      let retryCount = 0;
      let lastRetryAt = Date.now();

      // Phase 1: Wait for a new model-response node to appear (retry send cleanly if background tab deferred click)
      while (Date.now() - totalStart < timeoutMs) {
        if (abortRequested) throw new Error('Proses Gemini Web dibatalkan.');

        const allResponses = Array.from(document.querySelectorAll('model-response'));
        if (allResponses.length > beforeCount) {
          targetEl = allResponses[allResponses.length - 1];
          break;
        }

        const generating = isGeneratingOrThinking();
        if (generating) {
          lastActiveTime = Date.now();
          showBadge('Qweaz: Gemini Web sedang berpikir...', '#7c3aed');
          sendProgress(solveId, 'Gemini Web sedang berpikir...');
        } else if (retryCount < 6 && Date.now() - lastRetryAt > 2800) {
          const edNow = getEditor();
          const remainingLen = edNow ? (edNow.textContent || edNow.value || '').trim().length : 0;
          // Only retry sending if the prompt text is STILL sitting inside the editor.
          // If the editor is already empty, the message was already sent and Gemini is processing/uploading.
          if (remainingLen === 0) {
            lastRetryAt = Date.now();
            showBadge('Qweaz: Menunggu respons Gemini Web...', '#7c3aed');
            sendProgress(solveId, 'Pesan sudah terkirim — menunggu Gemini Web mulai menjawab...');
          } else {
            retryCount += 1;
            lastRetryAt = Date.now();
            if (document.hidden) {
              await requestBackgroundWakePulse(450);
              await sleep(180);
            }
            const retryBtn = getSendButton();
            const stateTag = document.hidden ? 'bg' : 'vis';
            if (retryBtn) {
              const bLabel = String(retryBtn.getAttribute?.('aria-label') || retryBtn.className || 'btn')
                .trim()
                .slice(0, 18);
              edNow?.focus?.();
              syncEditorValueEvents(edNow, prompt);
              clickButtonReliably(retryBtn);
              await sleep(160);
              if ((edNow?.textContent || edNow?.value || '').trim().length > 0 && !isGeneratingOrThinking()) {
                triggerEnterOnEditor(edNow);
              }
              sendProgress(
                solveId,
                `Mengirim ulang ke Gemini Web (#${retryCount + 1}, ${remainingLen} kar, ${stateTag}, "${bLabel}")...`
              );
            } else {
              edNow?.focus?.();
              syncEditorValueEvents(edNow, prompt);
              triggerEnterOnEditor(edNow);
              sendProgress(
                solveId,
                `Mencoba Enter kirim ke Gemini Web (#${retryCount + 1}, ${remainingLen} kar, ${stateTag})...`
              );
            }
          }
        }

        if (!generating && Date.now() - lastActiveTime > 60000) {
          break;
        }
        await waitForDomOrTimeout(document.body, 250);
      }

      if (!targetEl) {
        throw new Error(
          'Respons baru Gemini Web tidak muncul dalam 60 detik. Pastikan kamu sudah login dan tab Gemini tidak sedang terkendala.'
        );
      }

      // Phase 2: Monitor streaming until generation stops and text stabilizes
      let lastLength = 0;
      let lastChangeTime = Date.now();
      let hasStartedText = false;
      let lastProgressPush = 0;

      while (Date.now() - totalStart < timeoutMs) {
        if (abortRequested) {
          const stopBtn = getStopButton();
          if (stopBtn) stopBtn.click();
          throw new Error('Proses Gemini Web dibatalkan.');
        }

        const currentText = cleanModelResponseText(targetEl);
        const generating = isGeneratingOrThinking();

        if (currentText.length > 0 && !hasStartedText) {
          hasStartedText = true;
          lastChangeTime = Date.now();
        }

        if (currentText.length !== lastLength) {
          lastLength = currentText.length;
          lastChangeTime = Date.now();
        }

        const now = Date.now();
        if (now - lastProgressPush > 900) {
          lastProgressPush = now;
          const label = generating
            ? hasStartedText
              ? `Gemini Web menulis jawaban (${lastLength} kar)...`
              : 'Gemini Web sedang berpikir...'
            : `Memfinalisasi jawaban (${lastLength} kar)...`;
          showBadge(`Qweaz: ${label}`, '#7c3aed');
          sendProgress(solveId, label);
        }

        const timeSinceChange = now - lastChangeTime;
        const hasStopBtn = Boolean(getStopButton());
        const hasActionBar = Boolean(
          targetEl.querySelector(
            '.response-actions, message-actions, button[aria-label*="Copy" i], button[aria-label*="Salin" i], button[aria-label*="Good response" i], button[aria-label*="Respons bagus" i]'
          )
        );
        const looksCompleteJson = /"answers"\s*:\s*\{[\s\S]*\}\s*\}\s*`{0,3}\s*$/.test(currentText.trim());

        if (!hasStopBtn) {
          if (hasStartedText && hasActionBar && timeSinceChange > 1100) {
            break;
          }
          if (hasStartedText && looksCompleteJson && timeSinceChange > 1800) {
            break;
          }
          if (!generating && hasStartedText && timeSinceChange > 3000) {
            break;
          }
          if (!generating && !hasStartedText && now - totalStart > 25000 && getSendButton()) {
            break;
          }
        }

        await waitForDomOrTimeout(targetEl || document.body, 250);
      }

      // Final short settle to ensure last DOM code-block flush completes
      await sleep(300);
      const finalText = cleanModelResponseText(targetEl);
      if (!finalText) {
        throw new Error('Gemini Web selesai tetapi tidak menghasilkan teks jawaban.');
      }

      showBadge('Qweaz: Jawaban diterima!', '#16a34a');
      hideBadgeAfter(2500);

      chrome.runtime
        .sendMessage({
          type: 'QWEAZ_GEMINI_WEB_DONE',
          solveId,
          text: finalText
        })
        .catch(() => {});
    } catch (err) {
      const msg = err?.message || 'Gagal menjalankan Gemini Web.';
      showBadge(`Qweaz: ${msg.slice(0, 48)}`, '#dc2626');
      hideBadgeAfter(4000);
      chrome.runtime
        .sendMessage({
          type: 'QWEAZ_GEMINI_WEB_ERROR',
          solveId,
          error: msg
        })
        .catch(() => {});
    } finally {
      if (activeRunId === solveId) {
        activeRunId = null;
      }
    }
  }

  const onGeminiRuntimeMessage = (message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'QWEAZ_GEMINI_WEB_PING') {
      const editor = getEditor();
      sendResponse({
        ok: true,
        ready: Boolean(editor),
        busy: Boolean(activeRunId),
        url: window.location.href
      });
      return false;
    }

    if (message.type === 'QWEAZ_GEMINI_WEB_ABORT') {
      abortRequested = true;
      const stopBtn = getStopButton();
      if (stopBtn) stopBtn.click();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'QWEAZ_GEMINI_WEB_SOLVE') {
      if (activeRunId) {
        sendResponse({ ok: false, error: 'Tab Gemini Web sedang memproses permintaan lain.' });
        return false;
      }
      sendResponse({ ok: true });
      runGeminiWebSolve(message);
      return false;
    }

    return false;
  };

  globalThis.__QWEAZ_GEMINI_WEB_BRIDGE_LISTENER__ = onGeminiRuntimeMessage;
  chrome.runtime.onMessage.addListener(onGeminiRuntimeMessage);
})();
