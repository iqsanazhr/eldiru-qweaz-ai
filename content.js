/**
 * Content script for Eldiru Quiz Capture & List.
 * Detects quiz pagination and scrapes/clones all pages cleanly without mutating the live page.
 */
(function () {
  'use strict';

  const CONTENT_SCRIPT_VERSION = 2;
  if (globalThis.__ELDIRU_CONTENT_VERSION__ === CONTENT_SCRIPT_VERSION) {
    return;
  }
  if (typeof globalThis.__ELDIRU_CONTENT_LISTENER__ === 'function') {
    try {
      chrome.runtime.onMessage.removeListener(globalThis.__ELDIRU_CONTENT_LISTENER__);
    } catch (_) {
      // ignore if previous runtime listener already removed
    }
  }
  globalThis.__ELDIRU_CONTENT_LOADED__ = true;
  globalThis.__ELDIRU_CONTENT_VERSION__ = CONTENT_SCRIPT_VERSION;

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

  const MAX_COURSE_FILE_BYTES = 28 * 1024 * 1024;
  const MAX_FOLDER_FILES = 12;

  const MIME_TO_EXT = {
    'application/pdf': 'pdf',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/msword': 'doc',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'text/csv': 'csv',
    'application/json': 'json',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif'
  };

  function inferExtensionFromMime(mimeType) {
    const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
    return MIME_TO_EXT[clean] || '';
  }

  function sanitizeDownloadedFilename(rawName, fallbackTitle, mimeType) {
    let name = String(rawName || '').trim();
    if (!name) {
      name = String(fallbackTitle || 'Materi_Eldiru').trim();
    }
    // Strip path segments & illegal Windows filename characters
    name = name.replace(/^.*[\\/]/, '').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) name = 'Materi_Eldiru';

    const hasExt = /\.[a-z0-9]{2,5}$/i.test(name);
    if (!hasExt) {
      const ext = inferExtensionFromMime(mimeType);
      if (ext) name = `${name}.${ext}`;
    }
    return name;
  }

  function mergeNavMaterialsIntoCourse(parsed, navItems) {
    const sections = Array.isArray(parsed.sections)
      ? parsed.sections.map((s) => ({ ...s, items: Array.isArray(s.items) ? s.items.slice() : [] }))
      : [];
    const seenUrls = new Set();
    let maxIdx = 0;
    for (const sec of sections) {
      for (const item of sec.items) {
        seenUrls.add(item.url);
        maxIdx += 1;
      }
    }

    const extraItems = [];
    for (const navItem of navItems || []) {
      if (!navItem?.url || seenUrls.has(navItem.url)) continue;
      seenUrls.add(navItem.url);
      maxIdx += 1;
      extraItems.push({
        ...navItem,
        id: `mat_${maxIdx}`
      });
    }

    if (extraItems.length > 0) {
      sections.push({
        id: 'section-nav-fallback',
        name: sections.length > 0 ? 'Materi Lainnya di Course' : 'Materi Course Eldiru',
        items: extraItems
      });
    }

    return {
      ...parsed,
      sections,
      totalItems: maxIdx
    };
  }

  async function listEldiruCourseMaterials(overrideCourseUrl) {
    const detected = globalThis.EldiruUtils.extractCourseInfo(document, window.location.href);
    const navFallbackItems = globalThis.EldiruUtils.extractActivityNavMaterials(document, window.location.href);
    const courseUrl = String(overrideCourseUrl || detected.courseUrl || '').trim();

    if (!courseUrl && navFallbackItems.length === 0) {
      throw new Error(
        'Course Eldiru tidak terdeteksi di tab ini. Buka halaman quiz atau halaman course Eldiru terlebih dahulu.'
      );
    }

    if (courseUrl && globalThis.EldiruUtils.isForbiddenEldiruActivity(courseUrl)) {
      throw new Error('URL ditolak oleh Eldiru Safety Guard.');
    }

    let parsed = {
      courseId: detected.courseId,
      courseName: detected.courseName,
      courseUrl,
      sections: [],
      sectionLinks: [],
      totalItems: 0
    };

    if (courseUrl) {
      let isSameCoursePage = false;
      try {
        const cur = new URL(window.location.href);
        const tgt = new URL(courseUrl);
        isSameCoursePage =
          cur.origin === tgt.origin &&
          cur.pathname === tgt.pathname &&
          cur.searchParams.get('id') === tgt.searchParams.get('id');
      } catch (_) {
        isSameCoursePage = false;
      }

      if (isSameCoursePage) {
        parsed = globalThis.EldiruUtils.extractCourseMaterialsFromDocument(document, courseUrl);
      } else {
        const { html, finalUrl } = await fetchHtmlWithRetry(courseUrl);
        const parser = new DOMParser();
        const parsedDoc = parser.parseFromString(html, 'text/html');
        if (isLoginRedirect(finalUrl, parsedDoc)) {
          throw new Error('Sesi Eldiru habis atau diarahkan ke halaman login. Silakan login ulang.');
        }
        parsed = globalThis.EldiruUtils.extractCourseMaterialsFromDocument(parsedDoc, finalUrl || courseUrl);
      }

      // Support single-section-per-page Moodle courses (e.g. KKN / Pelatihan with 12+ topic tabs)
      if ((parsed.totalItems || 0) === 0 && Array.isArray(parsed.sectionLinks) && parsed.sectionLinks.length > 0) {
        const parser = new DOMParser();
        const collectedSections = [];
        const seenUrls = new Set();
        let idxCounter = 0;

        for (const secLink of parsed.sectionLinks.slice(0, 16)) {
          try {
            const { html: secHtml, finalUrl: secFinalUrl } = await fetchHtmlWithRetry(secLink.url);
            const secDoc = parser.parseFromString(secHtml, 'text/html');
            if (isLoginRedirect(secFinalUrl, secDoc)) continue;
            const secParsed = globalThis.EldiruUtils.extractCourseMaterialsFromDocument(
              secDoc,
              secFinalUrl || secLink.url
            );
            for (const s of secParsed.sections || []) {
              const uniqueItems = [];
              for (const it of s.items || []) {
                if (seenUrls.has(it.url)) continue;
                seenUrls.add(it.url);
                idxCounter += 1;
                uniqueItems.push({ ...it, id: `mat_${idxCounter}` });
              }
              if (uniqueItems.length > 0) {
                collectedSections.push({
                  id: s.id || `sec_${collectedSections.length + 1}`,
                  name: s.name || secLink.name,
                  items: uniqueItems
                });
              }
            }
          } catch (_) {
            // skip individual inaccessible section
          }
        }

        if (collectedSections.length > 0) {
          parsed = {
            ...parsed,
            sections: collectedSections,
            totalItems: idxCounter
          };
        }
      }
    }

    const merged = mergeNavMaterialsIntoCourse(parsed, navFallbackItems);
    return {
      courseId: merged.courseId || detected.courseId,
      courseName: merged.courseName || detected.courseName || 'Course Eldiru',
      courseUrl: merged.courseUrl || courseUrl,
      sections: merged.sections,
      totalItems: merged.totalItems
    };
  }

  async function downloadEldiruFileObject(fileUrl, fallbackTitle) {
    if (globalThis.EldiruUtils.isForbiddenEldiruActivity(fileUrl)) {
      throw new Error('Aktivitas diblokir oleh Eldiru Safety Guard.');
    }

    let response = await fetch(fileUrl, { credentials: 'include', method: 'GET' });
    if (!response.ok) {
      throw new Error(`Gagal mengunduh materi (HTTP ${response.status}).`);
    }

    let finalUrl = response.url || fileUrl;
    let contentType = String(response.headers.get('content-type') || '').toLowerCase();

    // Moodle mod/resource/view.php may return an HTML wrapper page containing the real pluginfile.php link
    if (contentType.includes('text/html')) {
      const html = await response.text();
      const parser = new DOMParser();
      const parsedDoc = parser.parseFromString(html, 'text/html');
      if (isLoginRedirect(finalUrl, parsedDoc)) {
        throw new Error('Sesi Eldiru habis saat mengunduh materi. Silakan login ulang.');
      }

      const resolvedPluginfileUrl = globalThis.EldiruUtils.resolveResourcePluginfileUrlFromDocument(
        parsedDoc,
        finalUrl
      );
      if (!resolvedPluginfileUrl) {
        throw new Error(`Tidak ditemukan tautan file yang dapat diunduh pada "${fallbackTitle}".`);
      }

      response = await fetch(resolvedPluginfileUrl, { credentials: 'include', method: 'GET' });
      if (!response.ok) {
        throw new Error(`Gagal mengunduh berkas pluginfile (HTTP ${response.status}).`);
      }
      finalUrl = response.url || resolvedPluginfileUrl;
      contentType = String(response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error(`"${fallbackTitle}" mengarah ke halaman HTML, bukan berkas materi.`);
      }
    }

    const blob = await response.blob();
    if (blob.size > MAX_COURSE_FILE_BYTES) {
      const sizeMb = (blob.size / (1024 * 1024)).toFixed(1);
      throw new Error(`"${fallbackTitle}" terlalu besar (${sizeMb} MB, maks. 28 MB).`);
    }

    const cdHeader = response.headers.get('content-disposition') || '';
    let rawFilename = globalThis.EldiruUtils.parseContentDispositionFilename(cdHeader);
    if (!rawFilename) {
      try {
        const lastSeg = new URL(finalUrl).pathname.split('/').pop() || '';
        const decoded = decodeURIComponent(lastSeg);
        if (decoded && decoded !== 'view.php' && decoded !== 'pluginfile.php') {
          rawFilename = decoded;
        }
      } catch (_) {
        rawFilename = '';
      }
    }

    const mimeType = String(blob.type || contentType.split(';')[0] || 'application/octet-stream').trim();
    const name = sanitizeDownloadedFilename(rawFilename, fallbackTitle, mimeType);
    const dataUrl = await blobToDataUrl(blob);
    const commaIdx = dataUrl.indexOf(',');
    const base64Data = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    return {
      name,
      mimeType,
      size: blob.size,
      kind: 'binary',
      base64Data,
      textContent: ''
    };
  }

  async function fetchEldiruCourseMaterial(item) {
    if (!item || !item.url) {
      throw new Error('Data materi tidak valid.');
    }
    if (globalThis.EldiruUtils.isForbiddenEldiruActivity(`${item.url} ${item.title || ''}`)) {
      throw new Error('Akses ditolak oleh Eldiru Safety Guard.');
    }

    if (item.kind === 'page') {
      const { html, finalUrl } = await fetchHtmlWithRetry(item.url);
      const parser = new DOMParser();
      const parsedDoc = parser.parseFromString(html, 'text/html');
      if (isLoginRedirect(finalUrl, parsedDoc)) {
        throw new Error('Sesi Eldiru habis saat membaca halaman materi.');
      }
      const extracted = globalThis.EldiruUtils.extractPageTextFromDocument(
        parsedDoc,
        finalUrl,
        item.title || 'Materi Eldiru'
      );
      if (!extracted.text) {
        throw new Error(`Halaman "${item.title}" tidak memiliki konten teks.`);
      }
      const name = sanitizeDownloadedFilename(`${extracted.title}.txt`, item.title, 'text/plain');
      const size = new Blob([extracted.text]).size;
      return [
        {
          name,
          mimeType: 'text/plain',
          size,
          kind: 'text',
          base64Data: '',
          textContent: extracted.text
        }
      ];
    }

    if (item.kind === 'folder') {
      const { html, finalUrl } = await fetchHtmlWithRetry(item.url);
      const parser = new DOMParser();
      const parsedDoc = parser.parseFromString(html, 'text/html');
      if (isLoginRedirect(finalUrl, parsedDoc)) {
        throw new Error('Sesi Eldiru habis saat membaca folder materi.');
      }
      const folderLinks = globalThis.EldiruUtils.extractFolderFilesFromDocument(parsedDoc, finalUrl);
      if (folderLinks.length === 0) {
        throw new Error(`Folder "${item.title}" kosong atau tidak memiliki berkas.`);
      }
      const out = [];
      for (const f of folderLinks.slice(0, MAX_FOLDER_FILES)) {
        const downloaded = await downloadEldiruFileObject(f.url, f.title);
        out.push(downloaded);
      }
      return out;
    }

    const downloaded = await downloadEldiruFileObject(item.url, item.title || 'Materi Eldiru');
    return [downloaded];
  }

  const onRuntimeMessage = (message, _sender, sendResponse) => {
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

    if (message.type === 'ELDIRU_LIST_COURSE_MATERIALS') {
      listEldiruCourseMaterials(message.courseUrl)
        .then((data) => sendResponse({ ok: true, data }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err?.message || 'Gagal mengambil daftar materi course dari Eldiru.'
          })
        );
      return true;
    }

    if (message.type === 'ELDIRU_FETCH_COURSE_MATERIAL') {
      fetchEldiruCourseMaterial(message.item)
        .then((files) => sendResponse({ ok: true, files }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err?.message || 'Gagal mengunduh materi course dari Eldiru.'
          })
        );
      return true;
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
  };

  globalThis.__ELDIRU_CONTENT_LISTENER__ = onRuntimeMessage;
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
})();
