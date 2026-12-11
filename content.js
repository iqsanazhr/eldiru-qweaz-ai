/**
 * Content script for Eldiru Quiz Capture & List.
 * Detects quiz pagination and scrapes/clones all pages cleanly without mutating the live page.
 */
(function () {
  'use strict';

  if (globalThis.__ELDIRU_CONTENT_LOADED__) {
    return;
  }
  globalThis.__ELDIRU_CONTENT_LOADED__ = true;

  const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
  let scanAborted = false;
  let scanning = false;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Gagal membaca data gambar'));
      reader.readAsDataURL(blob);
    });
  }

  async function inlineImagesInElement(rootEl, baseUrl, imageCache) {
    if (!rootEl) return;
    const imgs = Array.from(rootEl.querySelectorAll('img'));
    for (const img of imgs) {
      const rawSrc = img.getAttribute('src');
      if (!rawSrc) continue;
      if (rawSrc.startsWith('data:') || rawSrc.startsWith('blob:')) {
        img.removeAttribute('srcset');
        continue;
      }

      let absUrl = rawSrc;
      try {
        absUrl = new URL(rawSrc, baseUrl).href;
      } catch (_) {
        continue;
      }

      img.removeAttribute('srcset');

      if (imageCache.has(absUrl)) {
        const cached = imageCache.get(absUrl);
        img.setAttribute('src', cached || absUrl);
        continue;
      }

      try {
        const res = await fetch(absUrl, { credentials: 'include' });
        if (!res.ok) {
          imageCache.set(absUrl, null);
          img.setAttribute('src', absUrl);
          continue;
        }
        const blob = await res.blob();
        if (blob.size > MAX_INLINE_IMAGE_BYTES) {
          imageCache.set(absUrl, null);
          img.setAttribute('src', absUrl);
          continue;
        }
        const dataUrl = await blobToDataUrl(blob);
        if (dataUrl && dataUrl.startsWith('data:')) {
          imageCache.set(absUrl, dataUrl);
          img.setAttribute('src', dataUrl);
        } else {
          imageCache.set(absUrl, null);
          img.setAttribute('src', absUrl);
        }
      } catch (_) {
        imageCache.set(absUrl, null);
        img.setAttribute('src', absUrl);
      }
    }
  }

  async function inlineImagesInHtmlFragment(html, baseUrl, imageCache) {
    if (!html || !html.includes('<img')) return html;
    const container = document.createElement('div');
    container.innerHTML = html;
    await inlineImagesInElement(container, baseUrl, imageCache);
    return container.innerHTML;
  }

  async function inlineImagesForQuestions(questions, baseUrl, imageCache) {
    for (const q of questions) {
      if (scanAborted) break;
      if (q.questionTextHtml) {
        q.questionTextHtml = await inlineImagesInHtmlFragment(q.questionTextHtml, baseUrl, imageCache);
      }
      if (q.answerBlockHtml) {
        q.answerBlockHtml = await inlineImagesInHtmlFragment(q.answerBlockHtml, baseUrl, imageCache);
      }
      if (q.feedbackHtml) {
        q.feedbackHtml = await inlineImagesInHtmlFragment(q.feedbackHtml, baseUrl, imageCache);
      }
    }
    return questions;
  }

  async function fetchHtmlWithRetry(url) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(url, { credentials: 'include' });
        if (!response.ok) {
          if (response.status >= 500 && attempt === 0) {
            await sleep(400);
            continue;
          }
          throw new Error(`HTTP ${response.status} saat mengambil halaman (${url})`);
        }
        const html = await response.text();
        return { html, finalUrl: response.url || url };
      } catch (err) {
        lastError = err;
        if (attempt === 0) {
          await sleep(400);
        }
      }
    }
    throw lastError || new Error(`Gagal mengambil halaman ${url}`);
  }

  function isLoginRedirect(finalUrl, parsedDoc) {
    const lowerFinal = String(finalUrl || '').toLowerCase();
    const hasQue = Boolean(parsedDoc?.querySelector('.que'));
    if (hasQue) return false;
    if (lowerFinal.includes('/login/index.php')) return true;
    const loginForm = parsedDoc?.querySelector('#login, form[action*="login/index.php"]');
    return Boolean(loginForm);
  }

  function buildTargetPages(discovery, options) {
    const pages = Array.isArray(discovery.pages) ? discovery.pages.slice() : [];
    const hasFrom = Number.isInteger(options.pageFrom) && options.pageFrom > 0;
    const hasTo = Number.isInteger(options.pageTo) && options.pageTo > 0;
    const hasCustomRange = hasFrom || hasTo;

    if (
      discovery.mode === 'review' &&
      options.useShowAllOnReview !== false &&
      discovery.showAllUrl &&
      !hasCustomRange
    ) {
      return {
        usedShowAll: true,
        pages: [
          {
            pageIndex: 0,
            pageNumber: 1,
            url: discovery.showAllUrl,
            isCurrent: discovery.currentUrl === discovery.showAllUrl
          }
        ]
      };
    }

    let filtered = pages;
    if (hasCustomRange) {
      const from = hasFrom ? options.pageFrom : 1;
      const to = hasTo ? options.pageTo : Number.MAX_SAFE_INTEGER;
      filtered = pages.filter((p) => p.pageNumber >= from && p.pageNumber <= to);
    }

    if (filtered.length === 0 && discovery.currentPageQuestionCount > 0) {
      filtered = [
        {
          pageIndex: 0,
          pageNumber: 1,
          url: discovery.currentUrl,
          isCurrent: true
        }
      ];
    }

    return { usedShowAll: false, pages: filtered };
  }

  async function runScan(options) {
    const scanId = options.scanId;
    const includeImages = options.includeImages !== false;
    const delayMs = Number.isFinite(Number(options.delayMs)) ? Math.max(0, Number(options.delayMs)) : 200;

    scanning = true;
    scanAborted = false;

    const imageCache = new Map();

    try {
      const discovery = globalThis.EldiruUtils.discoverQuizPages(document, window.location.href);
      if (!discovery.isQuizPage) {
        throw new Error('Halaman ini tidak terdeteksi sebagai halaman quiz Eldiru / Moodle.');
      }

      const plan = buildTargetPages(discovery, options);
      const targetPages = plan.pages;
      if (targetPages.length === 0) {
        throw new Error('Tidak ada halaman soal yang dapat diakses pada rentang yang dipilih.');
      }

      const total = targetPages.length;
      const parser = new DOMParser();

      for (let i = 0; i < total; i += 1) {
        if (scanAborted) {
          chrome.runtime.sendMessage({
            type: 'ELDIRU_SCAN_ABORTED',
            scanId
          }).catch(() => {});
          return;
        }

        const page = targetPages[i];
        const statusLabel = plan.usedShowAll
          ? 'Mengambil semua soal dari mode Tampilkan Semua...'
          : `Mengambil halaman ${i + 1} dari ${total} (Hal. ${page.pageNumber})...`;

        chrome.runtime.sendMessage({
          type: 'ELDIRU_SCAN_PROGRESS',
          scanId,
          current: i + 1,
          total,
          statusText: statusLabel
        }).catch(() => {});

        let questions = [];
        let pageBaseUrl = page.url || window.location.href;

        if (page.isCurrent) {
          // Never mutate live DOM: extractQuestionFromElement clones each .que node first.
          questions = globalThis.EldiruUtils.extractQuestionsFromDocument(
            document,
            window.location.href,
            page.pageIndex
          );
          pageBaseUrl = window.location.href;
        } else {
          if (!page.url) {
            continue;
          }
          const { html, finalUrl } = await fetchHtmlWithRetry(page.url);
          const parsedDoc = parser.parseFromString(html, 'text/html');
          if (isLoginRedirect(finalUrl, parsedDoc)) {
            throw new Error('Sesi Eldiru habis atau diarahkan ke halaman login. Silakan login ulang lalu coba lagi.');
          }
          pageBaseUrl = finalUrl || page.url;
          questions = globalThis.EldiruUtils.extractQuestionsFromDocument(
            parsedDoc,
            pageBaseUrl,
            page.pageIndex
          );
        }

        if (includeImages && questions.length > 0 && !scanAborted) {
          chrome.runtime.sendMessage({
            type: 'ELDIRU_SCAN_PROGRESS',
            scanId,
            current: i + 1,
            total,
            statusText: `Memuat gambar halaman ${i + 1} dari ${total}...`
          }).catch(() => {});
          await inlineImagesForQuestions(questions, pageBaseUrl, imageCache);
        }

        if (scanAborted) {
          chrome.runtime.sendMessage({
            type: 'ELDIRU_SCAN_ABORTED',
            scanId
          }).catch(() => {});
          return;
        }

        await chrome.runtime.sendMessage({
          type: 'ELDIRU_SCAN_PAGE_RESULT',
          scanId,
          pageIndex: page.pageIndex,
          questions
        });

        if (!page.isCurrent && i < total - 1 && delayMs > 0) {
          await sleep(delayMs);
        }
      }

      await chrome.runtime.sendMessage({
        type: 'ELDIRU_SCAN_DONE',
        scanId,
        meta: {
          quizTitle: discovery.quizTitle,
          courseName: discovery.courseName,
          mode: discovery.mode,
          attemptId: discovery.attemptId,
          cmid: discovery.cmid,
          sourceUrl: discovery.currentUrl,
          totalPagesScanned: total,
          totalNavQuestions: discovery.totalNavQuestions,
          isSequential: discovery.isSequential,
          lockedQuestionCount: discovery.lockedQuestionCount,
          usedShowAll: plan.usedShowAll
        }
      });
    } catch (err) {
      await chrome.runtime.sendMessage({
        type: 'ELDIRU_SCAN_ERROR',
        scanId,
        error: err?.message || 'Terjadi kesalahan saat memindai halaman quiz.'
      }).catch(() => {});
    } finally {
      scanning = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'ELDIRU_DETECT') {
      try {
        const data = globalThis.EldiruUtils.discoverQuizPages(document, window.location.href);
        sendResponse({ ok: true, data });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Gagal mendeteksi halaman quiz.' });
      }
      return false;
    }

    if (message.type === 'ELDIRU_ABORT_SCAN') {
      scanAborted = true;
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'ELDIRU_START_SCAN') {
      if (scanning) {
        sendResponse({ ok: false, error: 'Pemindaian sedang berjalan di tab ini.' });
        return false;
      }
      runScan(message.options || {});
      sendResponse({ ok: true, started: true });
      return false;
    }

    if (message.type === 'ELDIRU_FILL_CURRENT_PAGE') {
      try {
        const answers = message.answers || {};
        const fillRes = globalThis.EldiruUtils.fillQuestionsOnDocument(document, answers);
        const nav = globalThis.EldiruUtils.detectNextNavigation(document);
        const currentPageIndex = globalThis.EldiruUtils.normalizePageNumber(window.location.href);
        sendResponse({
          ok: true,
          currentPageIndex,
          filled: fillRes.filled,
          failed: fillRes.failed,
          pageQnos: fillRes.pageQnos,
          matchedOnPageCount: fillRes.matchedOnPageCount,
          canAdvance: nav.canAdvance,
          isLastPage: nav.isLastPage,
          nextPageIndex: nav.nextPageIndex
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Gagal mengisi soal di halaman ini.' });
      }
      return false;
    }

    if (message.type === 'ELDIRU_CLICK_NEXT_PAGE') {
      try {
        const nav = globalThis.EldiruUtils.detectNextNavigation(document);
        if (!nav.canAdvance || nav.isLastPage || !nav.nextButton) {
          sendResponse({ ok: false, reason: 'Halaman terakhir tercapai atau tombol Next tidak tersedia.' });
          return false;
        }
        nav.nextButton.click();
        sendResponse({ ok: true, nextPageIndex: nav.nextPageIndex });
      } catch (err) {
        sendResponse({ ok: false, reason: err?.message || 'Gagal menekan tombol halaman berikutnya.' });
      }
      return false;
    }

    return false;
  });
})();
