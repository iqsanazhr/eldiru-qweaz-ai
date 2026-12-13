/**
 * Eldiru / Moodle Quiz parser, sanitizer, and export formatters.
 * Works in browser (globalThis.EldiruUtils) and Node.js (CommonJS exports).
 */
(function (root) {
  'use strict';

  const QTYPE_LABELS = {
    multichoice: 'Pilihan Ganda',
    oumultiresponse: 'Pilihan Ganda (Banyak Jawaban)',
    truefalse: 'Benar / Salah',
    shortanswer: 'Isian Singkat',
    numerical: 'Numerik',
    essay: 'Esai',
    match: 'Menjodohkan',
    randomsamatch: 'Menjodohkan Acak',
    gapselect: 'Pilih Kata',
    ddwtos: 'Seret Kata',
    ddimageortext: 'Seret ke Gambar',
    ddmarker: 'Penanda Gambar',
    calculated: 'Hitungan',
    calculatedmulti: 'Hitungan Pilihan Ganda',
    calculatedsimple: 'Hitungan Sederhana',
    multianswer: 'Cloze / Terpadu',
    ordering: 'Mengurutkan',
    coderunner: 'Kode / Pemrograman',
    description: 'Deskripsi / Info'
  };

  const DANGEROUS_TAGS = new Set([
    'SCRIPT',
    'NOSCRIPT',
    'STYLE',
    'IFRAME',
    'OBJECT',
    'EMBED',
    'LINK',
    'META',
    'BASE'
  ]);

  const NOISE_SELECTORS = [
    '.accesshide',
    '.sr-only',
    'mjx-assistive-mml',
    '.editquestion',
    '.questionflag',
    '.im-controls',
    '.commentlink',
    'input[type="hidden"]'
  ];

  const KNOWN_QTYPES = Object.keys(QTYPE_LABELS);

  function normalizePageNumber(urlString, dataQuizPage) {
    if (dataQuizPage !== null && dataQuizPage !== undefined && String(dataQuizPage).trim() !== '') {
      const parsed = Number(String(dataQuizPage).trim());
      if (Number.isInteger(parsed) && parsed >= 0) {
        return parsed;
      }
    }
    if (urlString) {
      try {
        const url = new URL(String(urlString), 'https://eldiru.local/');
        const pageParam = url.searchParams.get('page');
        if (pageParam !== null && pageParam.trim() !== '') {
          const parsed = Number(pageParam.trim());
          if (Number.isInteger(parsed) && parsed >= 0) {
            return parsed;
          }
        }
      } catch (_) {
        // Ignore malformed URLs and fall back to page 0.
      }
    }
    return 0;
  }

  function buildCleanPageUrl(rawHref, baseUrl) {
    if (!rawHref && !baseUrl) return '';
    try {
      const target = rawHref ? new URL(String(rawHref), baseUrl || 'https://eldiru.local/') : new URL(String(baseUrl));
      target.hash = '';
      return target.href;
    } catch (_) {
      return String(rawHref || baseUrl || '').split('#')[0];
    }
  }

  function cleanWhitespace(text) {
    if (!text) return '';
    return String(text)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function slugifyFilename(str) {
    const cleaned = String(str || 'eldiru-quiz')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 72);
    return cleaned || 'eldiru-quiz';
  }

  function getTopLevelQuestions(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    const all = Array.from(doc.querySelectorAll('.que'));
    return all.filter((el) => {
      const parent = el.parentElement;
      if (!parent || typeof parent.closest !== 'function') return true;
      return !parent.closest('.que');
    });
  }

  function detectQuizMode(doc, currentUrl) {
    const lowerUrl = String(currentUrl || '').toLowerCase();
    if (lowerUrl.includes('/mod/quiz/attempt.php') || lowerUrl.includes('attempt.php')) {
      return 'attempt';
    }
    if (lowerUrl.includes('/mod/quiz/review.php') || lowerUrl.includes('review.php')) {
      return 'review';
    }
    if (lowerUrl.includes('/mod/quiz/summary.php') || lowerUrl.includes('summary.php')) {
      return 'summary';
    }
    if (doc && (doc.querySelector('.que') || doc.querySelector('.qn_buttons'))) {
      return 'generic';
    }
    return 'none';
  }

  const FORBIDDEN_ELDIRU_ACTIVITY_RE =
    /(?:mod\/choicegroup|mod\/choice\b|mod\/groupselect|mod\/assign\b|mod\/quiz\b|mod\/attendance|choicegroup|groupselect|pemilihan\s+kelompok|pilih\s+kelompok|action=(?:delchoice|save|leave))/i;

  function isForbiddenEldiruActivity(textOrUrl) {
    return FORBIDDEN_ELDIRU_ACTIVITY_RE.test(String(textOrUrl || ''));
  }

  function cleanCourseTitleText(el) {
    if (!el) return '';
    if (typeof el.cloneNode === 'function') {
      const clone = el.cloneNode(true);
      clone.querySelectorAll?.('.accesshide, .sr-only, .visually-hidden').forEach((n) => n.remove());
      return cleanWhitespace(clone.textContent || '');
    }
    return cleanWhitespace(el.textContent || '');
  }

  function extractCourseInfo(doc, currentUrl) {
    let urlObj = null;
    try {
      urlObj = new URL(String(currentUrl || ''), 'https://eldiru.local/');
    } catch (_) {
      urlObj = null;
    }

    const origin = urlObj && urlObj.origin && urlObj.origin !== 'null' ? urlObj.origin : 'https://eldiru.local';
    let courseId = '';
    let courseName = '';
    let courseUrl = '';

    // 1. Direct /course/view.php?id=<CID>
    if (urlObj && /\/course\/view\.php$/i.test(urlObj.pathname)) {
      const id = urlObj.searchParams.get('id') || '';
      if (/^\d+$/.test(id) && id !== '1') {
        courseId = id;
        courseUrl = `${origin}/course/view.php?id=${id}`;
        const h1 =
          doc?.querySelector('.page-header-headings h1, #page-header h1, h1') || null;
        courseName = cleanCourseTitleText(h1);
      }
    }

    // 2. Breadcrumb & navigation links pointing to /course/view.php?id=<CID>
    if (!courseId && doc) {
      const linkSelectors = [
        '.breadcrumb a[href*="/course/view.php"]',
        '.breadcrumb-item a[href*="/course/view.php"]',
        'nav[aria-label*="breadcrumb" i] a[href*="/course/view.php"]',
        '#page-navbar a[href*="/course/view.php"]',
        '.secondary-navigation a[href*="/course/view.php"]',
        'a[href*="/course/view.php?id="]'
      ];
      for (const sel of linkSelectors) {
        const links = Array.from(doc.querySelectorAll(sel));
        for (const link of links) {
          const rawHref = link.getAttribute?.('href') || '';
          if (!rawHref) continue;
          try {
            const abs = new URL(rawHref, currentUrl || origin);
            const id = abs.searchParams.get('id') || '';
            if (/^\d+$/.test(id) && id !== '1') {
              courseId = id;
              courseUrl = `${abs.origin}/course/view.php?id=${id}`;
              const label = cleanCourseTitleText(link);
              if (label && !/^(?:home|beranda|dashboard|my courses|kursus saya)$/i.test(label)) {
                courseName = label;
              }
              break;
            }
          } catch (_) {
            // ignore malformed href
          }
        }
        if (courseId) break;
      }
    }

    // 3. Fallback: Moodle standard <body class="... course-<CID> ...">
    if (!courseId && doc) {
      const bodyEl = doc.body || doc.querySelector?.('body');
      const bodyClass = bodyEl?.className || bodyEl?.getAttribute?.('class') || '';
      const m = String(bodyClass).match(/\bcourse-(\d+)\b/);
      if (m && m[1] && m[1] !== '1') {
        courseId = m[1];
        courseUrl = `${origin}/course/view.php?id=${courseId}`;
      }
    }

    // 4. Fallback: inline Moodle M.cfg courseId in <script> tags
    if (!courseId && doc) {
      const scripts = Array.from(doc.querySelectorAll('script'));
      for (const sc of scripts) {
        const txt = String(sc.textContent || '');
        if (!txt.includes('courseId')) continue;
        const m = txt.match(/"courseId"\s*:\s*(\d+)/);
        if (m && m[1] && m[1] !== '1') {
          courseId = m[1];
          courseUrl = `${origin}/course/view.php?id=${courseId}`;
          break;
        }
      }
    }

    // Fallback course name from breadcrumb second item
    if (!courseName && doc) {
      const crumbs = Array.from(
        doc.querySelectorAll('.breadcrumb li, .breadcrumb-item, nav[aria-label="breadcrumb"] li')
      );
      for (const item of crumbs) {
        const link = item.querySelector?.('a');
        const href = link?.getAttribute?.('href') || '';
        if (href.includes('/course/view.php')) {
          courseName = cleanCourseTitleText(link);
          break;
        }
      }
      if (!courseName && crumbs.length >= 2) {
        courseName = cleanWhitespace(crumbs[1]?.textContent || '');
      }
    }

    return {
      courseId,
      courseName: courseName || (courseId ? `Course #${courseId}` : ''),
      courseUrl
    };
  }

  function inferMaterialBadge(kind, title, url, iconSrc, iconAlt) {
    if (kind === 'folder') return 'FLDR';
    if (kind === 'page') return 'PAGE';

    const probe = `${title || ''} ${url || ''} ${iconSrc || ''} ${iconAlt || ''}`.toLowerCase();
    if (/\.pptx\b|powerpoint|presentation/.test(probe)) return 'PPTX';
    if (/\.ppt\b/.test(probe)) return 'PPT';
    if (/\.pdf\b|\/pdf\b|\bpdf\b/.test(probe)) return 'PDF';
    if (/\.docx\b|\/document\b|\bword\b/.test(probe)) return 'DOCX';
    if (/\.xlsx\b|\.csv\b|spreadsheet/.test(probe)) return 'XLSX';
    if (/\.(?:png|jpe?g|webp|gif)\b|\/image\b|\/jpeg\b/.test(probe)) return 'IMG';
    if (/\.(?:txt|md|py|js|java|sql|c|cpp)\b|\/text\b|\/sourcecode\b/.test(probe)) return 'TXT';
    return 'FILE';
  }

  function extractCourseMaterialsFromDocument(doc, courseUrl) {
    const info = extractCourseInfo(doc, courseUrl);
    const baseUrl = info.courseUrl || String(courseUrl || 'https://eldiru.local/');
    const sections = [];
    const seenUrls = new Set();

    if (!doc) {
      return {
        ...info,
        sections,
        totalItems: 0
      };
    }

    let secElements = Array.from(doc.querySelectorAll('li.section'));
    if (secElements.length === 0) {
      secElements = Array.from(doc.querySelectorAll('div.section, [data-region="section"]'));
    }

    // Deduplicate nested section containers
    const topSections = secElements.filter((el) => {
      let p = el.parentElement;
      while (p) {
        if (secElements.includes(p)) return false;
        p = p.parentElement;
      }
      return true;
    });

    const seenSectionKeys = new Set();
    let globalItemIdx = 0;

    for (let sIdx = 0; sIdx < topSections.length; sIdx += 1) {
      const sec = topSections[sIdx];
      const secId = sec.getAttribute('id') || `section-${sIdx}`;
      const nameEl = sec.querySelector(
        'h3.sectionname, h4.sectionname, .sectionname, [data-for="section_title"], .section-title'
      );
      const secName = cleanCourseTitleText(nameEl) || (sIdx === 0 ? 'Materi Umum' : `Bagian ${sIdx}`);
      const secKey = `${secId}::${secName}`;
      if (seenSectionKeys.has(secKey)) continue;
      seenSectionKeys.add(secKey);

      const items = [];
      const activityEls = Array.from(sec.querySelectorAll('li.activity, .activity-item'));

      for (const act of activityEls) {
        const clsStr = String(act.className || '');
        const linkEl =
          act.querySelector('a.aalink[href], .activityname a[href], .activity-instance a[href], a[href*="/mod/"]') ||
          act.querySelector('a[href]');
        const rawHref = linkEl?.getAttribute('href') || '';
        if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;

        let absUrl = '';
        try {
          absUrl = new URL(rawHref, baseUrl).href;
        } catch (_) {
          continue;
        }

        const titleEl =
          act.querySelector('.instancename') ||
          act.querySelector('.activityname a') ||
          linkEl;
        const title = cleanCourseTitleText(titleEl);
        if (!title) continue;

        // Absolute Safety Guard: NEVER touch group selection, assignments, quizzes, or mutation links
        if (isForbiddenEldiruActivity(`${clsStr} ${absUrl} ${title}`)) {
          continue;
        }

        let kind = '';
        if (/\/mod\/resource\/view\.php/i.test(absUrl) || /\bmodtype_resource\b/i.test(clsStr)) {
          kind = 'resource';
        } else if (/\/mod\/folder\/view\.php/i.test(absUrl) || /\bmodtype_folder\b/i.test(clsStr)) {
          kind = 'folder';
        } else if (/\/mod\/page\/view\.php/i.test(absUrl) || /\bmodtype_page\b/i.test(clsStr)) {
          kind = 'page';
        } else if (/pluginfile\.php/i.test(absUrl)) {
          kind = 'file';
        } else {
          continue;
        }

        if (seenUrls.has(absUrl)) continue;
        seenUrls.add(absUrl);

        const iconEl = act.querySelector('img.activityicon, img.icon');
        const badge = inferMaterialBadge(
          kind,
          title,
          absUrl,
          iconEl?.getAttribute('src') || '',
          iconEl?.getAttribute('alt') || ''
        );

        globalItemIdx += 1;
        items.push({
          id: `mat_${globalItemIdx}`,
          title,
          kind,
          badge,
          url: absUrl,
          sectionName: secName
        });
      }

      // Also catch direct pluginfile.php links embedded in section summary/label text
      const inlineLinks = Array.from(sec.querySelectorAll('a[href*="pluginfile.php"]'));
      for (const a of inlineLinks) {
        const rawHref = a.getAttribute('href') || '';
        if (!rawHref) continue;
        let absUrl = '';
        try {
          absUrl = new URL(rawHref, baseUrl).href;
        } catch (_) {
          continue;
        }
        if (seenUrls.has(absUrl) || isForbiddenEldiruActivity(absUrl)) continue;
        // Skip tiny icons or image-only decorative thumbnails inside labels unless document file
        const isDocLike = /\.(?:pdf|pptx?|docx?|txt|md|csv|xlsx?|json|py|java|sql)(?:$|\?)/i.test(absUrl);
        const labelText = cleanCourseTitleText(a);
        if (!isDocLike && !labelText) continue;

        seenUrls.add(absUrl);
        let fallbackName = labelText;
        if (!fallbackName) {
          try {
            const p = decodeURIComponent(new URL(absUrl).pathname.split('/').pop() || 'Lampiran');
            fallbackName = p;
          } catch (_) {
            fallbackName = 'Lampiran Materi';
          }
        }

        globalItemIdx += 1;
        items.push({
          id: `mat_${globalItemIdx}`,
          title: fallbackName,
          kind: 'file',
          badge: inferMaterialBadge('file', fallbackName, absUrl, '', ''),
          url: absUrl,
          sectionName: secName
        });
      }

      if (items.length > 0) {
        sections.push({
          id: secId,
          name: secName,
          items
        });
      }
    }

    // Collect single-section-per-page links (Moodle coursedisplay=1 or Moodle 4.4+ course/section.php)
    const sectionLinks = [];
    const seenSecLinks = new Set();
    const secLinkEls = Array.from(
      doc.querySelectorAll('a[href*="/course/view.php"][href*="section="], a[href*="/course/section.php"]')
    );
    for (const a of secLinkEls) {
      const raw = a.getAttribute('href') || '';
      if (!raw) continue;
      try {
        const abs = new URL(raw, baseUrl);
        if (info.courseId && abs.pathname.includes('/course/view.php')) {
          const cid = abs.searchParams.get('id') || '';
          if (cid && cid !== info.courseId) continue;
        }
        const secParam = abs.searchParams.get('section');
        if (secParam === '0') continue;
        const cleanHref = `${abs.origin}${abs.pathname}${abs.search}`;
        if (seenSecLinks.has(cleanHref)) continue;
        seenSecLinks.add(cleanHref);
        sectionLinks.push({
          name: cleanCourseTitleText(a) || `Bagian ${sectionLinks.length + 1}`,
          url: cleanHref
        });
      } catch (_) {
        // ignore invalid section link
      }
    }

    return {
      ...info,
      sections,
      sectionLinks,
      totalItems: globalItemIdx
    };
  }

  function extractActivityNavMaterials(doc, currentUrl) {
    if (!doc) return [];
    const baseUrl = String(currentUrl || 'https://eldiru.local/');
    const items = [];
    const seen = new Set();

    const classifyNavUrl = (rawUrl, rawTitle, sectionLabel = 'Navigasi Course') => {
      if (!rawUrl || rawUrl.startsWith('#') || rawUrl.startsWith('javascript:')) return;
      let absUrl = '';
      try {
        absUrl = new URL(rawUrl, baseUrl).href;
      } catch (_) {
        return;
      }
      if (seen.has(absUrl)) return;
      const title = cleanWhitespace(rawTitle || '').replace(/^(?:Previous activity|Next activity|Aktivitas sebelumnya|Aktivitas berikutnya)\s*:?\s*/i, '');
      if (!title || isForbiddenEldiruActivity(`${absUrl} ${title}`)) return;

      let kind = '';
      if (/\/mod\/resource\/view\.php/i.test(absUrl)) kind = 'resource';
      else if (/\/mod\/folder\/view\.php/i.test(absUrl)) kind = 'folder';
      else if (/\/mod\/page\/view\.php/i.test(absUrl)) kind = 'page';
      else if (/pluginfile\.php/i.test(absUrl)) kind = 'file';
      else return;

      seen.add(absUrl);
      items.push({
        id: `nav_${items.length + 1}`,
        title,
        kind,
        badge: inferMaterialBadge(kind, title, absUrl, '', ''),
        url: absUrl,
        sectionName: sectionLabel
      });
    };

    // 1. Moodle "Jump to..." activity switcher dropdown (contains all course activities)
    const jumpOptions = Array.from(
      doc.querySelectorAll('select#jump-to-activity option, select[name="jump"] option, .activity-navigation select option')
    );
    for (const opt of jumpOptions) {
      const val = opt.getAttribute('value') || '';
      const txt = opt.textContent || '';
      if (!val || /^jump/i.test(cleanWhitespace(txt))) continue;
      classifyNavUrl(val, txt, 'Daftar Materi Course');
    }

    // 2. Previous / Next activity links (e.g., "Previous activity: materi KIP UNSOED")
    const navLinks = Array.from(
      doc.querySelectorAll('#prev-activity-link[href], #next-activity-link[href], .activity-navigation a[href]')
    );
    for (const a of navLinks) {
      classifyNavUrl(a.getAttribute('href') || '', cleanCourseTitleText(a), 'Materi Terkait Quiz');
    }

    return items;
  }

  function resolveResourcePluginfileUrlFromDocument(doc, baseUrl) {
    if (!doc) return '';
    const candidates = [
      doc.querySelector('.resourceworkaround a[href*="pluginfile.php"]')?.getAttribute('href'),
      doc.querySelector('#region-main a[href*="pluginfile.php"]')?.getAttribute('href'),
      doc.querySelector('object[data*="pluginfile.php"]')?.getAttribute('data'),
      doc.querySelector('iframe[src*="pluginfile.php"]')?.getAttribute('src'),
      doc.querySelector('embed[src*="pluginfile.php"]')?.getAttribute('src'),
      doc.querySelector('a[href*="pluginfile.php"]')?.getAttribute('href')
    ].filter(Boolean);

    for (const raw of candidates) {
      try {
        return new URL(raw, baseUrl || 'https://eldiru.local/').href;
      } catch (_) {
        // try next
      }
    }
    return '';
  }

  function extractFolderFilesFromDocument(doc, folderUrl) {
    if (!doc) return [];
    const baseUrl = String(folderUrl || 'https://eldiru.local/');
    const root = doc.querySelector('.foldertree, #folder_tree0, #region-main') || doc;
    const links = Array.from(root.querySelectorAll('a[href*="pluginfile.php"]'));
    const seen = new Set();
    const files = [];

    for (const a of links) {
      const raw = a.getAttribute('href') || '';
      if (!raw) continue;
      let absUrl = '';
      try {
        absUrl = new URL(raw, baseUrl).href;
      } catch (_) {
        continue;
      }
      if (seen.has(absUrl) || isForbiddenEldiruActivity(absUrl)) continue;
      seen.add(absUrl);

      let title = cleanCourseTitleText(a);
      if (!title) {
        try {
          title = decodeURIComponent(new URL(absUrl).pathname.split('/').pop() || 'file');
        } catch (_) {
          title = 'file';
        }
      }
      files.push({ title, url: absUrl });
    }
    return files;
  }

  function extractPageTextFromDocument(doc, _pageUrl, fallbackTitle = 'Materi Eldiru') {
    if (!doc) return { title: fallbackTitle, text: '' };
    const titleEl = doc.querySelector('.page-header-headings h1, #region-main h2, h1');
    const title = cleanCourseTitleText(titleEl) || fallbackTitle;
    const contentEl =
      doc.querySelector('#region-main .generalbox, #region-main [role="main"] .box, #region-main .no-overflow') ||
      doc.querySelector('#region-main');
    if (!contentEl) {
      return { title, text: '' };
    }

    const clone = contentEl.cloneNode(true);
    clone
      .querySelectorAll?.('script, style, nav, .activity-navigation, .modified, .breadcrumb, .sr-only, .accesshide')
      .forEach((n) => n.remove());
    const text = extractCleanText(clone).trim();
    return { title, text };
  }

  function parseContentDispositionFilename(headerValue) {
    const raw = String(headerValue || '');
    if (!raw) return '';
    // RFC 5987 filename*=UTF-8''...
    const starMatch = raw.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;]+)/i);
    if (starMatch && starMatch[1]) {
      try {
        return decodeURIComponent(starMatch[1].trim().replace(/^["']|["']$/g, ''));
      } catch (_) {
        return starMatch[1].trim().replace(/^["']|["']$/g, '');
      }
    }
    const quotedMatch = raw.match(/filename\s*=\s*"([^"]+)"/i);
    if (quotedMatch && quotedMatch[1]) {
      return quotedMatch[1].trim();
    }
    const plainMatch = raw.match(/filename\s*=\s*([^;]+)/i);
    if (plainMatch && plainMatch[1]) {
      return plainMatch[1].trim().replace(/^["']|["']$/g, '');
    }
    return '';
  }

  function extractQuizMeta(doc, currentUrl) {
    let urlObj = null;
    try {
      urlObj = new URL(String(currentUrl), 'https://eldiru.local/');
    } catch (_) {
      urlObj = null;
    }

    const attemptFromInput = doc?.querySelector('input[name="attempt"]')?.getAttribute?.('value') || '';
    const attemptId = urlObj?.searchParams.get('attempt') || attemptFromInput || '';
    const cmid = urlObj?.searchParams.get('cmid') || urlObj?.searchParams.get('id') || '';

    const titleSelectors = [
      '.page-header-headings h1',
      '#page-header h1',
      '#region-main h2',
      'h1'
    ];
    let quizTitle = '';
    for (const sel of titleSelectors) {
      const el = doc?.querySelector(sel);
      const txt = cleanWhitespace(el?.textContent || '');
      if (txt) {
        quizTitle = txt;
        break;
      }
    }
    if (!quizTitle && doc?.title) {
      quizTitle = cleanWhitespace(String(doc.title).split('|')[0]);
    }
    if (!quizTitle) {
      quizTitle = 'Quiz Eldiru';
    }

    const courseInfo = extractCourseInfo(doc, currentUrl);
    return {
      quizTitle,
      courseName: courseInfo.courseName,
      courseId: courseInfo.courseId,
      courseUrl: courseInfo.courseUrl,
      attemptId,
      cmid
    };
  }

  function discoverQuizPages(doc, currentUrl) {
    const mode = detectQuizMode(doc, currentUrl);
    const meta = extractQuizMeta(doc, currentUrl);
    const cleanCurrentUrl = buildCleanPageUrl(currentUrl, currentUrl);
    const currentQuestions = getTopLevelQuestions(doc);
    const currentPageQuestionCount = currentQuestions.length;

    if (mode === 'none') {
      return {
        isQuizPage: false,
        mode,
        ...meta,
        currentUrl: cleanCurrentUrl,
        showAllUrl: '',
        isSequential: false,
        lockedQuestionCount: 0,
        totalNavQuestions: 0,
        currentPageQuestionCount: 0,
        estimatedPerPage: 0,
        pages: []
      };
    }

    let showAllUrl = '';
    if (mode === 'review' && doc) {
      const showAllEl = doc.querySelector('a[href*="review.php"][href*="showall=1"]');
      if (showAllEl) {
        const href = showAllEl.getAttribute('href');
        if (href) {
          showAllUrl = buildCleanPageUrl(href, currentUrl);
        }
      }
    }

    const pageMap = new Map();
    const upsertPage = (pageIndex, url, isCurrent) => {
      if (!Number.isInteger(pageIndex) || pageIndex < 0) return;
      const existing = pageMap.get(pageIndex);
      if (!existing) {
        pageMap.set(pageIndex, {
          pageIndex,
          pageNumber: pageIndex + 1,
          url: url || '',
          isCurrent: Boolean(isCurrent)
        });
      } else {
        if (isCurrent) {
          existing.isCurrent = true;
          if (url) existing.url = url;
        } else if (!existing.url && url) {
          existing.url = url;
        }
      }
    };

    const navButtons = doc ? Array.from(doc.querySelectorAll('.qn_buttons .qnbutton')) : [];
    const totalNavQuestions = navButtons.length;
    let lockedQuestionCount = 0;
    let currentBtnDataPage = null;

    for (const btn of navButtons) {
      const classes = btn.classList;
      const isThisPage = classes?.contains('thispage') || false;
      const isBlocked = classes?.contains('blocked') || classes?.contains('disabled') || false;
      const anchor = btn.tagName === 'A' ? btn : btn.querySelector?.('a[href]');
      const rawHref = anchor?.getAttribute?.('href') || '';
      const dataQuizPage = btn.getAttribute?.('data-quiz-page') ?? anchor?.getAttribute?.('data-quiz-page');

      if (isThisPage && dataQuizPage !== null && dataQuizPage !== undefined) {
        currentBtnDataPage = dataQuizPage;
      }

      if (rawHref && !isBlocked) {
        const cleanUrl = buildCleanPageUrl(rawHref, currentUrl);
        const pageIdx = normalizePageNumber(cleanUrl, dataQuizPage);
        upsertPage(pageIdx, cleanUrl, isThisPage);
      } else if (!isThisPage) {
        lockedQuestionCount += 1;
      }
    }

    if (mode === 'attempt' || mode === 'review' || (mode === 'generic' && currentPageQuestionCount > 0)) {
      const currentIdx = normalizePageNumber(currentUrl, currentBtnDataPage);
      upsertPage(currentIdx, cleanCurrentUrl, true);
    }

    // Fallback for summary.php or layouts without .qn_buttons
    if (pageMap.size === 0 || mode === 'summary') {
      const fallbackLinks = doc
        ? Array.from(
            doc.querySelectorAll(
              'a[href*="attempt.php"], a[href*="review.php"], .submitbtns a[href*="page="]'
            )
          )
        : [];
      for (const link of fallbackLinks) {
        const rawHref = link.getAttribute('href');
        if (!rawHref || rawHref.includes('showall=1')) continue;
        const cleanUrl = buildCleanPageUrl(rawHref, currentUrl);
        try {
          const parsed = new URL(cleanUrl);
          const linkAttempt = parsed.searchParams.get('attempt') || '';
          if (meta.attemptId && linkAttempt && linkAttempt !== meta.attemptId) {
            continue;
          }
          if (!parsed.searchParams.has('page') && mode === 'summary') {
            // In summary.php, "Return to attempt" without page param usually points to page 0 or last visited.
            if (!cleanUrl.includes('attempt.php') && !cleanUrl.includes('review.php')) continue;
          }
          const pageIdx = normalizePageNumber(cleanUrl, link.getAttribute('data-quiz-page'));
          upsertPage(pageIdx, cleanUrl, false);
        } catch (_) {
          // Skip invalid URL
        }
      }
    }

    const pages = Array.from(pageMap.values()).sort((a, b) => a.pageIndex - b.pageIndex);
    const isSequential = mode === 'attempt' && lockedQuestionCount > 0;

    let estimatedPerPage = currentPageQuestionCount;
    if (pages.length > 0 && totalNavQuestions > 0) {
      if (mode === 'summary' || currentPageQuestionCount === 0) {
        estimatedPerPage = Math.ceil(totalNavQuestions / pages.length);
      } else {
        const lastPage = pages[pages.length - 1];
        const currentPage = pages.find((p) => p.isCurrent);
        if (
          pages.length > 1 &&
          currentPage &&
          currentPage.pageIndex === lastPage.pageIndex &&
          totalNavQuestions > currentPageQuestionCount
        ) {
          estimatedPerPage = Math.ceil((totalNavQuestions - currentPageQuestionCount) / (pages.length - 1));
        }
      }
    }

    return {
      isQuizPage: true,
      mode,
      ...meta,
      currentUrl: cleanCurrentUrl,
      showAllUrl,
      isSequential,
      lockedQuestionCount,
      totalNavQuestions,
      currentPageQuestionCount,
      estimatedPerPage,
      pages
    };
  }

  function syncFormState(origRoot, cloneRoot) {
    if (!origRoot || !cloneRoot || typeof origRoot.querySelectorAll !== 'function') return;
    const origControls = Array.from(origRoot.querySelectorAll('input, textarea, select, button'));
    const cloneControls = Array.from(cloneRoot.querySelectorAll('input, textarea, select, button'));
    const len = Math.min(origControls.length, cloneControls.length);

    for (let i = 0; i < len; i += 1) {
      const orig = origControls[i];
      const clone = cloneControls[i];
      const tag = orig.tagName;

      if (tag === 'INPUT') {
        const type = String(orig.getAttribute('type') || orig.type || 'text').toLowerCase();
        if (type === 'checkbox' || type === 'radio') {
          if (orig.checked) {
            clone.checked = true;
            clone.setAttribute('checked', 'checked');
          } else {
            clone.checked = false;
            clone.removeAttribute('checked');
          }
        } else if (type !== 'hidden') {
          const val = orig.value ?? orig.getAttribute('value') ?? '';
          clone.value = val;
          clone.setAttribute('value', val);
        }
      } else if (tag === 'TEXTAREA') {
        const val = orig.value ?? orig.textContent ?? '';
        clone.value = val;
        clone.textContent = val;
      } else if (tag === 'SELECT') {
        const origOpts = Array.from(orig.querySelectorAll('option'));
        const cloneOpts = Array.from(clone.querySelectorAll('option'));
        for (let j = 0; j < Math.min(origOpts.length, cloneOpts.length); j += 1) {
          if (origOpts[j].selected) {
            cloneOpts[j].selected = true;
            cloneOpts[j].setAttribute('selected', 'selected');
          } else {
            cloneOpts[j].selected = false;
            cloneOpts[j].removeAttribute('selected');
          }
        }
      }

      clone.disabled = true;
      clone.setAttribute('disabled', 'disabled');
    }
  }

  function sanitizeElementClone(element, baseUrl) {
    if (!element || typeof element.cloneNode !== 'function') return null;
    const clone = element.cloneNode(true);
    syncFormState(element, clone);

    const scripts = Array.from(clone.querySelectorAll('script'));
    for (const script of scripts) {
      const sType = String(script.getAttribute('type') || '').toLowerCase();
      if (sType.startsWith('math/tex')) {
        const parent = script.parentElement;
        const hasRenderedMath =
          parent &&
          Boolean(
            parent.querySelector('.MathJax, .MathJax_Display, mjx-container, .MathJax_SVG')
          );
        if (!hasRenderedMath) {
          const tex = cleanWhitespace(script.textContent || '');
          if (tex && script.ownerDocument && typeof script.ownerDocument.createElement === 'function') {
            const span = script.ownerDocument.createElement('span');
            span.className = 'eldiru-math-tex';
            const isDisplay = sType.includes('mode=display');
            span.textContent = isDisplay ? `$$${tex}$$` : `\\(${tex}\\)`;
            parent?.replaceChild(span, script);
            continue;
          }
        }
      }
      script.remove();
    }

    for (const selector of NOISE_SELECTORS) {
      const nodes = Array.from(clone.querySelectorAll(selector));
      for (const n of nodes) {
        n.remove();
      }
    }

    const allElements = [clone, ...Array.from(clone.querySelectorAll('*'))];
    for (const el of allElements) {
      if (DANGEROUS_TAGS.has(el.tagName)) {
        el.remove();
        continue;
      }

      const attrNames = el.getAttributeNames ? el.getAttributeNames() : [];
      for (const attr of attrNames) {
        const lowerAttr = attr.toLowerCase();
        if (lowerAttr.startsWith('on')) {
          el.removeAttribute(attr);
          continue;
        }
        if (
          lowerAttr === 'href' ||
          lowerAttr === 'src' ||
          lowerAttr === 'action' ||
          lowerAttr === 'formaction' ||
          lowerAttr === 'xlink:href'
        ) {
          const rawVal = String(el.getAttribute(attr) || '').trim();
          const normalizedScheme = rawVal.replace(/[\s\u0000-\u001F]+/g, '').toLowerCase();
          if (normalizedScheme.startsWith('javascript:') || normalizedScheme.startsWith('vbscript:')) {
            el.removeAttribute(attr);
          }
        }
      }

      if (el.tagName === 'A') {
        const href = el.getAttribute('href');
        if (href && baseUrl) {
          el.setAttribute('href', buildCleanPageUrl(href, baseUrl));
        }
        if (href) {
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
        }
      } else if (el.tagName === 'IMG') {
        const src = el.getAttribute('src');
        if (src && !src.startsWith('data:') && !src.startsWith('blob:') && baseUrl) {
          try {
            el.setAttribute('src', new URL(src, baseUrl).href);
          } catch (_) {
            // Keep original src if URL construction fails
          }
        }
      }
    }

    return clone;
  }

  function extractCleanText(element) {
    if (!element) return '';
    const clone = element.cloneNode(true);
    const removeSelectors = [
      ...NOISE_SELECTORS,
      'script',
      'style',
      'noscript'
    ];
    for (const sel of removeSelectors) {
      const items = Array.from(clone.querySelectorAll(sel));
      for (const item of items) {
        item.remove();
      }
    }
    return cleanWhitespace(clone.textContent || '');
  }

  function detectQuestionType(queEl) {
    const classList = queEl?.classList;
    if (classList) {
      for (const qt of KNOWN_QTYPES) {
        if (classList.contains(qt)) return qt;
      }
    }
    return 'unknown';
  }

  function getValidSelectOptions(selectEl) {
    if (!selectEl) return [];
    const opts = Array.from(selectEl.querySelectorAll('option'));
    const valid = [];
    for (const o of opts) {
      const val = String(o.getAttribute?.('value') ?? o.value ?? '').trim();
      const text = cleanWhitespace(o.textContent || '');
      if (!text) continue;
      if (val === '' || val === '0' && /^(?:choose|pilih|select|\.{3}|-+)$/i.test(text)) continue;
      if (/^(?:choose\.{0,3}|pilih\.{0,3}|-+)$/i.test(text)) continue;
      valid.push({
        value: val,
        text,
        selected: Boolean(o.selected || o.hasAttribute?.('selected'))
      });
    }
    return valid;
  }

  function replaceElementWithMarker(el, markerText) {
    const parent = el.parentElement;
    const doc = el.ownerDocument;
    if (!parent || !doc || typeof doc.createElement !== 'function') return;
    const span = doc.createElement('span');
    span.textContent = ` ${markerText} `;
    parent.replaceChild(span, el);
  }

  function extractQuestionTextForExport(qtextEl, qtype) {
    if (!qtextEl) return '';
    if (qtype === 'gapselect') {
      const clone = qtextEl.cloneNode(true);
      const selects = Array.from(clone.querySelectorAll('select'));
      selects.forEach((sel, idx) => replaceElementWithMarker(sel, `[Slot ${idx + 1}]`));
      return extractCleanText(clone);
    }

    if (qtype === 'ddwtos') {
      const clone = qtextEl.cloneNode(true);
      const pools = Array.from(clone.querySelectorAll('.drags, .draghomes, .dragitems'));
      pools.forEach((pool) => pool.remove());
      const drops = Array.from(clone.querySelectorAll('.drop, input.placeinput, span[class*="place"]')).filter(
        (el) => !el.classList?.contains('draghome') && !el.closest?.('.draghome')
      );
      drops.forEach((drop, idx) => replaceElementWithMarker(drop, `[Slot ${idx + 1}]`));
      return extractCleanText(clone);
    }

    if (qtype === 'multianswer') {
      const clone = qtextEl.cloneNode(true);
      const subs = Array.from(clone.querySelectorAll('.subquestion'));
      if (subs.length > 0) {
        subs.forEach((sub, idx) => replaceElementWithMarker(sub, `[Sub ${idx + 1}]`));
      } else {
        const controls = Array.from(clone.querySelectorAll('select, input[type="text"], input[type="number"]'));
        controls.forEach((ctrl, idx) => replaceElementWithMarker(ctrl, `[Sub ${idx + 1}]`));
      }
      return extractCleanText(clone);
    }

    return extractCleanText(qtextEl);
  }

  function extractDdwtosChoices(queEl) {
    const draghomes = Array.from(queEl.querySelectorAll('.draghome'));
    const choices = [];
    const seen = new Set();
    draghomes.forEach((el, idx) => {
      const text = extractCleanText(el);
      if (!text) return;
      let choiceNum = '';
      const cls = el.getAttribute?.('class') || el.className || '';
      const m = cls.match(/\bchoice(\d+)\b/);
      if (m) choiceNum = m[1];
      else choiceNum = String(idx + 1);
      const key = `${choiceNum}:${text}`;
      if (seen.has(key)) return;
      seen.add(key);
      choices.push({ choiceNum, text });
    });
    return choices;
  }

  function extractQuestionExtras(queEl, qtype) {
    const extras = {
      isMultiSelect: false,
      availableChoices: [],
      unitChoices: [],
      answerHint: '',
      isNonGraded: false,
      isManualOnly: false
    };

    const ablock = queEl.querySelector('.ablock');

    if (qtype === 'multichoice' || qtype === 'calculatedmulti' || qtype === 'oumultiresponse') {
      extras.isMultiSelect = Boolean(ablock?.querySelector('input[type="checkbox"]'));
    } else if (qtype === 'numerical' || qtype === 'calculated' || qtype === 'calculatedsimple') {
      const unitSelect = queEl.querySelector('select[name$="_unit"], select.unit');
      if (unitSelect) {
        extras.unitChoices = getValidSelectOptions(unitSelect).map((o) => o.text);
      } else {
        const unitRadios = Array.from(queEl.querySelectorAll('input[type="radio"][name*="_unit"]'));
        for (const r of unitRadios) {
          const row = r.parentElement;
          const txt = extractCleanText(row);
          if (txt) extras.unitChoices.push(txt);
        }
      }
    } else if (qtype === 'match' || qtype === 'randomsamatch') {
      const firstSelect = ablock?.querySelector('select');
      if (firstSelect) {
        extras.availableChoices = getValidSelectOptions(firstSelect).map((o) => o.text);
      }
    } else if (qtype === 'ddwtos') {
      extras.availableChoices = extractDdwtosChoices(queEl).map((c) => c.text);
      const hiddenSlots = Array.from(queEl.querySelectorAll('input.placeinput, input[type="hidden"][name*="_p"]'));
      const visualSlots = Array.from(queEl.querySelectorAll('.drop, span[class*="place"]')).filter(
        (el) => !el.classList?.contains('draghome') && !el.closest?.('.draghome')
      );
      const slotCount = hiddenSlots.length || visualSlots.length;
      if (slotCount > 0) {
        extras.answerHint = `Terdapat ${slotCount} slot kosong; isi array berurutan sesuai daftar kata tersedia.`;
      }
    } else if (qtype === 'ordering') {
      extras.answerHint = 'Susun ulang item di atas menjadi array string berurutan dari awal ke akhir.';
    } else if (qtype === 'coderunner') {
      extras.answerHint = 'Tulis kode program sebagai string JSON (gunakan \\n untuk baris baru).';
    } else if (qtype === 'description') {
      extras.isNonGraded = true;
      extras.answerHint = 'Hanya teks informasi atau bacaan, tidak perlu dijawab.';
    } else if (qtype === 'ddimageortext' || qtype === 'ddmarker') {
      extras.isManualOnly = true;
      extras.answerHint = 'Soal drag-and-drop berbasis gambar atau koordinat, kerjakan langsung di halaman Eldiru.';
    }

    return extras;
  }

  function extractOptions(queEl, qtype) {
    const options = [];
    const ablock = queEl.querySelector('.ablock');

    if (qtype === 'description' || qtype === 'ddimageortext' || qtype === 'ddmarker') {
      return options;
    }

    if (qtype === 'essay') {
      const textarea = ablock?.querySelector('textarea') || queEl.querySelector('textarea');
      const editorText = ablock?.querySelector('.qtype_essay_response, .editor_atto_content');
      let iframeText = '';
      const iframe = queEl.querySelector('iframe.tox-edit-area__iframe');
      if (iframe) {
        try {
          iframeText = iframe.contentDocument?.body?.textContent || '';
        } catch (_) {
          // Cross-origin or detached iframe
        }
      }
      const val = cleanWhitespace(textarea?.value ?? textarea?.textContent ?? editorText?.textContent ?? iframeText ?? '');
      if (val) {
        options.push({ label: 'Jawaban Esai', text: val, checked: true, correctness: '' });
      }
      return options;
    }

    if (qtype === 'coderunner') {
      const textarea =
        ablock?.querySelector('textarea[name*="_answer"], textarea.coderunner-answer, textarea') ||
        queEl.querySelector('textarea[name*="_answer"], textarea');
      if (textarea) {
        const val = String(textarea.value ?? textarea.textContent ?? '').trim();
        options.push({
          label: 'Kode',
          text: val || '(kosong)',
          checked: Boolean(val),
          correctness: ''
        });
      }
      return options;
    }

    if (qtype === 'ordering') {
      const items = Array.from(queEl.querySelectorAll('ul.sortablelist li, .ordering-list li, ul.ordering li'));
      items.forEach((li, idx) => {
        const text = extractCleanText(li);
        if (text) {
          options.push({
            label: `Item ${idx + 1}`,
            text,
            checked: false,
            correctness: ''
          });
        }
      });
      return options;
    }

    if (qtype === 'gapselect') {
      const selects = Array.from(queEl.querySelectorAll('.qtext select, .formulation select'));
      selects.forEach((sel, idx) => {
        const validOpts = getValidSelectOptions(sel);
        const selected = validOpts.find((o) => o.selected);
        const choices = validOpts.map((o) => o.text);
        options.push({
          label: `Slot ${idx + 1}`,
          text: selected ? `${selected.text} (Pilihan: ${choices.join(' | ')})` : `Pilihan: ${choices.join(' | ')}`,
          choices,
          checked: Boolean(selected),
          correctness: ''
        });
      });
      return options;
    }

    if (qtype === 'multianswer') {
      const subs = Array.from(queEl.querySelectorAll('.qtext .subquestion, .formulation .subquestion'));
      const targets = subs.length > 0
        ? subs
        : Array.from(queEl.querySelectorAll('.qtext select, .qtext input[type="text"], .qtext input[type="number"], .formulation select, .formulation input[type="text"], .formulation input[type="number"]'));

      targets.forEach((node, idx) => {
        const sel = node.tagName === 'SELECT' ? node : node.querySelector?.('select');
        if (sel) {
          const validOpts = getValidSelectOptions(sel);
          const selected = validOpts.find((o) => o.selected);
          const choices = validOpts.map((o) => o.text);
          options.push({
            label: `Sub ${idx + 1}`,
            text: selected ? `${selected.text} (Pilihan: ${choices.join(' | ')})` : `Pilihan: ${choices.join(' | ')}`,
            choices,
            checked: Boolean(selected),
            correctness: ''
          });
          return;
        }
        const radios = node.querySelectorAll ? Array.from(node.querySelectorAll('input[type="radio"]')) : [];
        if (radios.length > 0) {
          const labels = radios.map((r) => extractCleanText(r.parentElement)).filter(Boolean);
          const checkedRadio = radios.find((r) => r.checked || r.hasAttribute?.('checked'));
          const checkedText = checkedRadio ? extractCleanText(checkedRadio.parentElement) : '';
          options.push({
            label: `Sub ${idx + 1}`,
            text: checkedText ? `${checkedText} (Pilihan: ${labels.join(' | ')})` : `Pilihan: ${labels.join(' | ')}`,
            choices: labels,
            checked: Boolean(checkedText),
            correctness: ''
          });
          return;
        }
        const input = node.tagName === 'INPUT' ? node : node.querySelector?.('input[type="text"], input[type="number"], input:not([type])');
        if (input) {
          const val = cleanWhitespace(input.value ?? input.getAttribute?.('value') ?? '');
          options.push({
            label: `Sub ${idx + 1}`,
            text: val || '(isian teks atau angka)',
            checked: Boolean(val),
            correctness: ''
          });
        }
      });
      return options;
    }

    if (qtype === 'ddwtos') {
      const hiddenSlots = Array.from(queEl.querySelectorAll('input.placeinput, input[type="hidden"][name*="_p"]'));
      const choices = extractDdwtosChoices(queEl);
      const choiceMap = new Map(choices.map((c) => [c.choiceNum, c.text]));
      hiddenSlots.forEach((slot, idx) => {
        const val = String(slot.value ?? slot.getAttribute?.('value') ?? '').trim();
        const placedText = choiceMap.get(val) || '';
        options.push({
          label: `Slot ${idx + 1}`,
          text: placedText || '(belum diisi)',
          checked: Boolean(placedText),
          correctness: ''
        });
      });
      return options;
    }

    if (!ablock) return options;

    if (qtype === 'shortanswer' || qtype === 'numerical' || qtype === 'calculated' || qtype === 'calculatedsimple') {
      const input = ablock.querySelector('input[type="text"], input[type="number"], input:not([type])');
      if (input) {
        const val = cleanWhitespace(input.value ?? input.getAttribute('value') ?? '');
        options.push({
          label: 'Jawaban',
          text: val || '(belum diisi)',
          checked: Boolean(val),
          correctness: input.classList?.contains('correct')
            ? 'correct'
            : input.classList?.contains('incorrect')
              ? 'incorrect'
              : ''
        });
      }
      return options;
    }

    if (qtype === 'match' || qtype === 'randomsamatch') {
      const rows = Array.from(ablock.querySelectorAll('table.answer tr, .answer tr'));
      for (const row of rows) {
        const promptCell = row.querySelector('td.text');
        const selectEl = row.querySelector('select');
        const selectedOpt = selectEl
          ? Array.from(selectEl.querySelectorAll('option')).find((o) => o.selected || o.hasAttribute?.('selected'))
          : null;
        const prompt = extractCleanText(promptCell);
        const selectedText = cleanWhitespace(selectedOpt?.textContent || '');
        if (prompt) {
          options.push({
            label: prompt,
            text: selectedText || '(belum dipilih)',
            checked: Boolean(selectedText),
            correctness: row.classList?.contains('correct')
              ? 'correct'
              : row.classList?.contains('incorrect')
                ? 'incorrect'
                : ''
          });
        }
      }
      return options;
    }

    const rows = Array.from(ablock.querySelectorAll('.answer > div, .answer .r0, .answer .r1'));
    const seen = new Set();
    for (const row of rows) {
      if (seen.has(row)) continue;
      seen.add(row);
      const input = row.querySelector('input[type="radio"], input[type="checkbox"]');
      const labelNumEl = row.querySelector('.answernumber');
      const labelTextEl = row.querySelector('label, .d-flex, [data-region="answer-label"]');
      const rawLabelNum = cleanWhitespace(labelNumEl?.textContent || '');

      let text = '';
      if (labelTextEl) {
        text = extractCleanText(labelTextEl);
      } else {
        text = extractCleanText(row);
      }

      if (rawLabelNum && text.startsWith(rawLabelNum)) {
        text = cleanWhitespace(text.slice(rawLabelNum.length));
      }

      const checked = Boolean(input && (input.checked || input.hasAttribute?.('checked')));
      const correctness = row.classList?.contains('correct')
        ? 'correct'
        : row.classList?.contains('incorrect')
          ? 'incorrect'
          : '';

      if (text || rawLabelNum) {
        options.push({
          label: rawLabelNum.replace(/\.$/, ''),
          text,
          checked,
          correctness
        });
      }
    }

    return options;
  }

  function extractQuestionFromElement(queEl, pageUrl, pageIndex, fallbackIndex = 0) {
    if (!queEl) return null;
    const cleanUrl = buildCleanPageUrl(pageUrl, pageUrl);
    const qno = cleanWhitespace(queEl.querySelector('.info .qno')?.textContent || '') || String(fallbackIndex + 1);
    const state = cleanWhitespace(queEl.querySelector('.info .state')?.textContent || '');
    const grade = cleanWhitespace(queEl.querySelector('.info .grade')?.textContent || '');
    const qtype = detectQuestionType(queEl);
    const qtypeLabel = QTYPE_LABELS[qtype] || (qtype !== 'unknown' ? qtype : 'Soal');

    const rawId = queEl.getAttribute?.('id') || queEl.id || '';
    const id = rawId || `eldiru-p${pageIndex}-q${qno}-${fallbackIndex}`;

    const qtextEl = queEl.querySelector('.formulation .qtext, .qtext');
    const ablockEl = queEl.querySelector('.formulation .ablock, .ablock');
    const outcomeEl = queEl.querySelector('.outcome, .feedback');
    const rightAnswerEl = queEl.querySelector('.rightanswer');

    let questionTextHtml = '';
    let questionTextPlain = '';
    if (qtextEl) {
      const sanitizedQtext = sanitizeElementClone(qtextEl, cleanUrl);
      questionTextHtml = sanitizedQtext ? sanitizedQtext.innerHTML : '';
      questionTextPlain = extractQuestionTextForExport(qtextEl, qtype);
    } else {
      const formulationEl = queEl.querySelector('.formulation');
      if (formulationEl) {
        const sanitizedFormulation = sanitizeElementClone(formulationEl, cleanUrl);
        questionTextHtml = sanitizedFormulation ? sanitizedFormulation.innerHTML : '';
        questionTextPlain = extractQuestionTextForExport(formulationEl, qtype);
      }
    }

    let answerBlockHtml = '';
    if (ablockEl) {
      const sanitizedAblock = sanitizeElementClone(ablockEl, cleanUrl);
      answerBlockHtml = sanitizedAblock ? sanitizedAblock.innerHTML : '';
    }

    let feedbackHtml = '';
    let feedbackPlain = '';
    if (outcomeEl) {
      const sanitizedOutcome = sanitizeElementClone(outcomeEl, cleanUrl);
      feedbackHtml = sanitizedOutcome ? sanitizedOutcome.innerHTML : '';
      feedbackPlain = extractCleanText(outcomeEl);
    }

    const rightAnswerPlain = extractCleanText(rightAnswerEl);
    const options = extractOptions(queEl, qtype);
    const extras = extractQuestionExtras(queEl, qtype);

    return {
      id,
      qno,
      qtype,
      qtypeLabel,
      state,
      grade,
      pageIndex,
      sourceUrl: cleanUrl,
      questionTextHtml,
      questionTextPlain,
      answerBlockHtml,
      options,
      ...extras,
      feedbackHtml,
      feedbackPlain,
      rightAnswerPlain
    };
  }

  function extractQuestionsFromDocument(doc, pageUrl, pageIndex) {
    const questions = getTopLevelQuestions(doc);
    const results = [];
    for (let i = 0; i < questions.length; i += 1) {
      const item = extractQuestionFromElement(questions[i], pageUrl, pageIndex, i);
      if (item) results.push(item);
    }
    return results;
  }

  function buildAiInputPromptBlock(questions = [], opts = {}) {
    const qList = Array.isArray(questions) ? questions : [];
    const qtypes = new Set(qList.map((q) => q.qtype));
    const hasEssay = qtypes.has('essay') || opts.includeEssayHumanizeGuide === true;
    const hasAllDefault = qList.length === 0;

    const rules = [
      '<!-- INSTRUKSI UNTUK AI (FORMAT MODE INPUT ELDIRU - STRICT JSON ONLY) -->',
      '> **ATURAN WAJIB (STRICT JSON ONLY):**',
      '> 1. **DILARANG KERAS** menulis teks pembuka, salam, pembahasan, daftar nomor jawaban biasa, komentar, atau teks penutup apa pun di luar JSON.',
      '> 2. Seluruh balasan Anda **WAJIB HANYA** berupa satu objek JSON valid berformat `{"answers": { ... }}` tanpa teks apa pun sebelum atau sesudahnya.',
      '> 3. Format nilai per tipe soal di dalam objek `"answers"` (kunci adalah nomor soal persis seperti `"1"`, `"2"`, dst.):',
      '>',
      '> - **Pilihan Ganda (1 jawaban):** huruf opsi (`"a"`, `"b"`, `"c"`, dst.) atau teks opsi persis.',
      '> - **Pilihan Ganda (banyak jawaban / checkbox):** array huruf (`["a", "c"]`).',
      '> - **Benar / Salah:** `"True"` atau `"False"` (atau `"Benar"` / `"Salah"`).',
      '> - **Isian Singkat / Numerik / Hitungan:** string (`"42"`). Jika soal meminta satuan, gunakan objek `{"value": "42", "unit": "cm"}`.',
      '> - **Esai:** string jawaban (gunakan `\\n\\n` untuk pemisah paragraf).',
      '> - **Menjodohkan:** objek `{ "Pernyataan": "Pilihan" }`.',
      '> - **Pilih Kata / Seret Kata (Slot) / Cloze (Sub):** array berurutan sesuai urutan `[Slot 1]`, `[Slot 2]` atau `[Sub 1]`, `[Sub 2]` (`["kata 1", "kata 2"]`).',
      '> - **Mengurutkan (Ordering):** array teks item berurutan dari awal ke akhir.',
      '> - **Kode / CodeRunner:** string kode utuh (gunakan `\\n` untuk baris baru).'
    ];

    if (hasEssay) {
      rules.push('>');
      rules.push('> **Aturan Penulisan Jawaban Esai (Wajib Natural & Humanized):**');
      rules.push('> 1. Dilarang memakai tanda hubung panjang (em dash) atau tanda kutip berlebihan untuk penekanan semu. Gunakan koma, titik, titik dua, atau tanda kurung secara wajar.');
      rules.push('> 2. Dilarang memakai kosakata klise AI dan hiperbola (misalnya: revolusioner, lanskap, transformatif, mulus, perjalanan, pada intinya, di era digital yang serba cepat, mari kita telusuri, tidak hanya X tetapi juga Y, masa depan terlihat cerah).');
      rules.push('> 3. Langsung jawab inti pertanyaan tanpa kalimat pembuka basa-basi dan tanpa penutup gaya chatbot ("Semoga membantu", "Jika ada pertanyaan lain").');
      rules.push('> 4. Tulis seperti mahasiswa yang paham materi: variasikan panjang kalimat (campurkan kalimat pendek yang tegas dan kalimat penjelas yang utuh, hindari pola tiga hal berurutan yang dipaksakan), serta gunakan kalimat aktif dengan subjek jelas (hindari kalimat pasif tanpa pelaku dan jangan memberi kata kerja manusia pada benda abstrak seperti "data ini ingin menunjukkan").');
      rules.push('> 5. Tulis dalam paragraf yang mengalir logis tanpa daftar ber-bold mekanis (`- **Poin A:** ...`), kecuali soal memang meminta daftar bernomor.');
      rules.push('> 6. Jangan mengarang angka statistik, kutipan tokoh, atau sumber fiktif; fokus pada konsep, argumen, dan contoh yang relevan.');
    }

    const sampleEntries = [];
    if (hasAllDefault || qtypes.has('multichoice') || qtypes.has('calculatedmulti') || qtypes.has('oumultiresponse')) {
      sampleEntries.push('    "1": "a"');
      sampleEntries.push('    "2": ["a", "c"]');
    }
    if (hasAllDefault || qtypes.has('truefalse')) {
      sampleEntries.push('    "3": "True"');
    }
    if (hasAllDefault || qtypes.has('shortanswer') || qtypes.has('numerical') || qtypes.has('calculated') || qtypes.has('calculatedsimple')) {
      sampleEntries.push('    "4": "42"');
    }
    if (hasAllDefault || hasEssay) {
      sampleEntries.push('    "5": "Paragraf jawaban pertama.\\n\\nParagraf jawaban kedua."');
    }
    if (hasAllDefault || qtypes.has('match') || qtypes.has('randomsamatch')) {
      sampleEntries.push('    "6": { "Pernyataan A": "Pilihan 1", "Pernyataan B": "Pilihan 2" }');
    }
    if (hasAllDefault || qtypes.has('gapselect') || qtypes.has('ddwtos') || qtypes.has('multianswer')) {
      sampleEntries.push('    "7": ["pilihan slot 1", "pilihan slot 2"]');
    }
    if (hasAllDefault || qtypes.has('ordering')) {
      sampleEntries.push('    "8": ["Langkah pertama", "Langkah kedua", "Langkah ketiga"]');
    }
    if (hasAllDefault || qtypes.has('coderunner')) {
      sampleEntries.push('    "9": "def solve(x):\\n    return x * 2"');
    }

    return [
      ...rules,
      '',
      '```json',
      '{',
      '  "answers": {',
      sampleEntries.join(',\n'),
      '  }',
      '}',
      '```'
    ].join('\n');
  }

  function formatAsMarkdown(scanData, opts = {}) {
    const meta = scanData?.meta || {};
    const questions = Array.isArray(scanData?.questions) ? scanData.questions : [];
    const includeFeedback = opts.includeFeedback !== false;
    const includePageMarkers = opts.includePageMarkers !== false;
    const includeInputPrompt = opts.includeInputPrompt !== false;

    const lines = [];
    lines.push(`# ${meta.quizTitle || 'Daftar Soal Eldiru'}`);
    if (meta.courseName) lines.push(`- **Mata Kuliah:** ${meta.courseName}`);
    lines.push(`- **Total Soal:** ${questions.length}`);
    if (meta.mode) lines.push(`- **Mode:** ${meta.mode}`);
    if (scanData?.scannedAt) lines.push(`- **Waktu Scan:** ${scanData.scannedAt}`);
    lines.push('');

    if (includeInputPrompt) {
      lines.push(buildAiInputPromptBlock(questions, opts));
      lines.push('');
    }

    let lastPage = null;
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      if (includePageMarkers && q.pageIndex !== lastPage) {
        lastPage = q.pageIndex;
        lines.push(`---`);
        lines.push(`### Halaman ${Number(q.pageIndex) + 1}`);
        lines.push('');
      }

      const typeBadge = q.isMultiSelect ? `${q.qtypeLabel || 'Pilihan Ganda'} (Pilih banyak)` : q.qtypeLabel;
      const metaBadges = [typeBadge, q.state, q.grade].filter(Boolean).join(' • ');
      lines.push(`## Soal ${q.qno || i + 1}${metaBadges ? ` (${metaBadges})` : ''}`);
      lines.push('');
      lines.push(q.questionTextPlain || '*(Teks soal kosong / berupa gambar)*');
      lines.push('');

      if (Array.isArray(q.options) && q.options.length > 0) {
        for (const opt of q.options) {
          const mark = opt.checked ? '[x]' : '[ ]';
          const labelPart = opt.label ? `**${opt.label}.** ` : '';
          const corr = opt.correctness === 'correct' ? ' *(Benar)*' : opt.correctness === 'incorrect' ? ' *(Salah)*' : '';
          lines.push(`- ${mark} ${labelPart}${opt.text}${corr}`);
        }
        lines.push('');
      }

      if (Array.isArray(q.availableChoices) && q.availableChoices.length > 0) {
        lines.push(`**Pilihan jawaban tersedia:** ${q.availableChoices.join(' | ')}`);
        lines.push('');
      }

      if (Array.isArray(q.unitChoices) && q.unitChoices.length > 0) {
        lines.push(`**Pilihan satuan:** ${q.unitChoices.join(' | ')}`);
        lines.push('');
      }

      if (q.answerHint) {
        lines.push(`*Catatan format:* ${q.answerHint}`);
        lines.push('');
      }

      if (includeFeedback) {
        if (q.rightAnswerPlain) {
          lines.push(`> **Kunci / Jawaban Benar:** ${q.rightAnswerPlain}`);
          lines.push('');
        } else if (q.feedbackPlain) {
          lines.push(`> **Feedback:** ${q.feedbackPlain}`);
          lines.push('');
        }
      }
    }

    return lines.join('\n').trim() + '\n';
  }

  function formatAsPlainText(scanData, opts = {}) {
    const meta = scanData?.meta || {};
    const questions = Array.isArray(scanData?.questions) ? scanData.questions : [];
    const includeFeedback = opts.includeFeedback !== false;
    const includePageMarkers = opts.includePageMarkers !== false;

    const lines = [];
    lines.push(meta.quizTitle || 'Daftar Soal Eldiru');
    if (meta.courseName) lines.push(`Mata Kuliah: ${meta.courseName}`);
    lines.push(`Total Soal: ${questions.length}`);
    lines.push('==================================================');
    lines.push('');

    let lastPage = null;
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      if (includePageMarkers && q.pageIndex !== lastPage) {
        lastPage = q.pageIndex;
        lines.push(`[Halaman ${Number(q.pageIndex) + 1}]`);
        lines.push('');
      }

      const headerParts = [`Soal ${q.qno || i + 1}`];
      if (q.qtypeLabel) headerParts.push(q.qtypeLabel);
      if (q.grade) headerParts.push(q.grade);
      lines.push(headerParts.join(' | '));
      lines.push(q.questionTextPlain || '(Teks soal kosong / berupa gambar)');

      if (Array.isArray(q.options) && q.options.length > 0) {
        for (const opt of q.options) {
          const prefix = opt.checked ? '[*] ' : '    ';
          const labelPart = opt.label ? `${opt.label}. ` : '- ';
          lines.push(`${prefix}${labelPart}${opt.text}`);
        }
      }

      if (includeFeedback && (q.rightAnswerPlain || q.feedbackPlain)) {
        lines.push(`Catatan: ${q.rightAnswerPlain || q.feedbackPlain}`);
      }
      lines.push('');
      lines.push('--------------------------------------------------');
      lines.push('');
    }

    return lines.join('\n').trim() + '\n';
  }

  function formatAsStandaloneHtml(scanData, opts = {}) {
    const meta = scanData?.meta || {};
    const questions = Array.isArray(scanData?.questions) ? scanData.questions : [];
    const includeFeedback = opts.includeFeedback !== false;
    const includePageMarkers = opts.includePageMarkers !== false;

    const cardsHtml = [];
    let lastPage = null;

    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      if (includePageMarkers && q.pageIndex !== lastPage) {
        lastPage = q.pageIndex;
        cardsHtml.push(`<div class="page-divider">Halaman ${Number(q.pageIndex) + 1}</div>`);
      }

      const badges = [
        q.qtypeLabel ? `<span class="badge">${escapeHtml(q.qtypeLabel)}</span>` : '',
        q.state ? `<span class="badge">${escapeHtml(q.state)}</span>` : '',
        q.grade ? `<span class="badge">${escapeHtml(q.grade)}</span>` : ''
      ]
        .filter(Boolean)
        .join('');

      const feedbackBlock =
        includeFeedback && q.feedbackHtml
          ? `<div class="feedback-box">${q.feedbackHtml}</div>`
          : includeFeedback && q.rightAnswerPlain
            ? `<div class="feedback-box">${escapeHtml(q.rightAnswerPlain)}</div>`
            : '';

      cardsHtml.push(`
        <article class="question-card">
          <header class="q-header">
            <div class="q-title">Soal ${escapeHtml(q.qno || i + 1)}</div>
            <div class="q-badges">${badges}</div>
          </header>
          <div class="q-body">
            <div class="qtext">${q.questionTextHtml || ''}</div>
            <div class="ablock">${q.answerBlockHtml || ''}</div>
            ${feedbackBlock}
          </div>
        </article>
      `);
    }

    return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(meta.quizTitle || 'Eldiru Quiz Export')}</title>
  <style>
    body { font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif; background: linear-gradient(135deg, #e8eafa 0%, #def1ea 100%); color: #0b0d12; margin: 0; padding: 24px 16px; line-height: 1.55; }
    .container { max-width: 920px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; padding: 22px; }
    .doc-header { background: #f4f6fb; border: 1px solid #e2e8f0; border-radius: 16px; padding: 18px 22px; margin-bottom: 18px; }
    .doc-header h1 { margin: 0 0 6px; font-size: 22px; color: #0b0d12; }
    .doc-meta { font-size: 13px; color: #475569; }
    .page-divider { margin: 20px 0 10px; padding: 6px 14px; background: #e2e8f0; color: #0b0d12; font-weight: 700; font-size: 12px; border-radius: 10px; }
    .question-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; margin-bottom: 14px; overflow: hidden; break-inside: avoid; }
    .q-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 18px; background: #f4f6fb; border-bottom: 1px solid #e2e8f0; }
    .q-title { font-weight: 700; font-size: 15px; color: #0b0d12; }
    .q-badges { display: flex; flex-wrap: wrap; gap: 6px; }
    .badge { background: #475569; color: #ffffff; font-size: 11px; font-weight: 600; padding: 2px 9px; border-radius: 999px; }
    .q-body { padding: 16px 18px; }
    .qtext { margin-bottom: 12px; }
    .qtext img, .ablock img { max-width: 100%; height: auto; border-radius: 6px; }
    .answer > div, .answer .r0, .answer .r1 { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: 8px; margin-bottom: 4px; }
    .answer .correct { background: #dcfce7; }
    .answer .incorrect { background: #fee2e2; }
    .feedback-box { margin-top: 12px; padding: 10px 14px; background: #fef3c7; border: 1px solid #fcd34d; border-radius: 10px; font-size: 14px; }
    @media print { body { background: #ffffff; padding: 0; } .container { border: none; padding: 0; } .question-card { border-color: #94a3b8; } }
  </style>
</head>
<body>
  <div class="container">
    <header class="doc-header">
      <h1>${escapeHtml(meta.quizTitle || 'Daftar Soal Eldiru')}</h1>
      <div class="doc-meta">${meta.courseName ? `${escapeHtml(meta.courseName)}, ` : ''}${questions.length} Soal</div>
    </header>
    ${cardsHtml.join('\n')}
  </div>
</body>
</html>`;
  }

  function normalizeQnoKey(rawKey) {
    if (rawKey === null || rawKey === undefined) return '';
    return String(rawKey)
      .replace(/[*`]/g, '')
      .trim()
      .replace(/^(?:soal|no\.?|nomor|#)\s*/i, '')
      .replace(/[.:)\]]+$/, '')
      .trim();
  }

  function normalizeJsonAnswersPayload(parsed) {
    const answers = {};
    if (!parsed || typeof parsed !== 'object') return answers;

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rawKey = item.qno ?? item.no ?? item.number ?? item.soal ?? item.id;
        const rawVal = item.answer ?? item.jawaban ?? item.value ?? item.selected;
        const key = normalizeQnoKey(rawKey);
        if (key && rawVal !== undefined && rawVal !== null) {
          answers[key] = rawVal;
        }
      }
      return answers;
    }

    const sourceMap =
      parsed.answers && typeof parsed.answers === 'object' && !Array.isArray(parsed.answers)
        ? parsed.answers
        : parsed;

    for (const [rawKey, rawVal] of Object.entries(sourceMap)) {
      const key = normalizeQnoKey(rawKey);
      if (!key || rawVal === undefined || rawVal === null) continue;
      if (!parsed.answers && !/^\d+[a-zA-Z]?$/.test(key)) continue;
      answers[key] = rawVal;
    }
    return answers;
  }

  function parseAnswerInput(rawText) {
    const text = String(rawText || '').trim();
    if (!text) {
      return {
        ok: false,
        formatDetected: 'none',
        answers: {},
        count: 0,
        warnings: [],
        error: 'Teks jawaban masih kosong.'
      };
    }

    const warnings = [];

    // AI typically puts the final JSON summary at the end, so scan fenced blocks in reverse
    const fencedMatches = [];
    const fencedRe = /```(?:json|javascript|js|txt)?\s*\r?\n?([\s\S]*?)```/gi;
    let fm;
    while ((fm = fencedRe.exec(text)) !== null) {
      if (fm[1] && fm[1].trim()) {
        fencedMatches.push(fm[1].trim());
      }
    }

    for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
      try {
        const parsed = JSON.parse(fencedMatches[i]);
        const answers = normalizeJsonAnswersPayload(parsed);
        const count = Object.keys(answers).length;
        if (count > 0) {
          return { ok: true, formatDetected: 'JSON', answers, count, warnings, error: '' };
        }
      } catch (_) {
        // Continue checking earlier blocks
      }
    }

    const jsonCandidates = [text];
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      jsonCandidates.push(text.slice(firstBrace, lastBrace + 1));
    }
    const firstBracket = text.indexOf('[');
    const lastBracket = text.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      jsonCandidates.push(text.slice(firstBracket, lastBracket + 1));
    }

    for (const candidate of jsonCandidates) {
      try {
        const parsed = JSON.parse(candidate);
        const answers = normalizeJsonAnswersPayload(parsed);
        const count = Object.keys(answers).length;
        if (count > 0) {
          return { ok: true, formatDetected: 'JSON', answers, count, warnings, error: '' };
        }
      } catch (_) {
        // Fall through to line parser
      }
    }

    const lineAnswers = {};
    const lines = text.split(/\r?\n/);
    const lineRe = /^(?:[-*•]\s*)?(?:Soal|No\.?|Nomor|#)?\s*(\d+)\s*(?:[.):=\-]|\s+-\s+)\s*(.+)$/i;

    for (const rawLine of lines) {
      const cleanedLine = rawLine.replace(/[*`]/g, '').trim();
      if (!cleanedLine) continue;
      const m = cleanedLine.match(lineRe);
      if (!m) continue;

      const key = normalizeQnoKey(m[1]);
      let valStr = m[2].trim();
      if (!key || !valStr) continue;

      if (/^[a-zA-Z]\.$/.test(valStr)) {
        valStr = valStr.slice(0, 1);
      }

      if (/^[a-zA-Z](?:\s*,\s*[a-zA-Z])+$/.test(valStr)) {
        lineAnswers[key] = valStr.split(',').map((s) => s.trim());
      } else {
        lineAnswers[key] = valStr;
      }
    }

    const lineCount = Object.keys(lineAnswers).length;
    if (lineCount > 0) {
      return {
        ok: true,
        formatDetected: 'Teks Baris',
        answers: lineAnswers,
        count: lineCount,
        warnings,
        error: ''
      };
    }

    return {
      ok: false,
      formatDetected: 'unknown',
      answers: {},
      count: 0,
      warnings,
      error: 'Format jawaban belum dikenali. Gunakan blok JSON {"answers": {"1": "a"}} atau daftar baris "1. a".'
    };
  }

  function detectNextNavigation(doc) {
    if (!doc || typeof doc.querySelector !== 'function') {
      return { canAdvance: false, isLastPage: true, nextPageIndex: null, nextButton: null };
    }

    const nextPageInput = doc.querySelector('input[name="nextpage"]');
    const rawNextVal = nextPageInput?.getAttribute?.('value') ?? nextPageInput?.value ?? '';
    const parsedNext = String(rawNextVal).trim() !== '' ? Number(String(rawNextVal).trim()) : NaN;
    const nextButton = doc.querySelector('input[name="next"], button[name="next"], .mod_quiz-next-nav') || null;
    const btnLabel = cleanWhitespace(
      nextButton?.getAttribute?.('value') || nextButton?.value || nextButton?.textContent || ''
    ).toLowerCase();

    const finishPattern = /\b(finish|selesai|akhiri|submit|kirim)\b/i;
    const isLastPage =
      !nextButton ||
      !Number.isInteger(parsedNext) ||
      parsedNext < 0 ||
      finishPattern.test(btnLabel);

    return {
      canAdvance: Boolean(nextButton && !isLastPage),
      isLastPage,
      nextPageIndex: isLastPage ? null : parsedNext,
      nextButton: isLastPage ? null : nextButton
    };
  }

  function dispatchInputEvents(el) {
    if (!el || typeof el.dispatchEvent !== 'function' || typeof Event !== 'function') return;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  const TRUE_SYNONYMS = new Set(['true', 'benar', 'ya', 't', 'betul']);
  const FALSE_SYNONYMS = new Set(['false', 'salah', 'tidak', 'f']);

  function matchChoiceRow(targetStr, rowInfo, rowIdx) {
    let t = cleanWhitespace(String(targetStr ?? '')).toLowerCase();
    if (!t) return false;
    if (/^[a-z]\.$/.test(t)) t = t.slice(0, 1);

    if (rowInfo.letter && t === rowInfo.letter) {
      return true;
    }
    if (!rowInfo.letter && /^[a-z]$/.test(t) && t.charCodeAt(0) - 97 === rowIdx) {
      return true;
    }

    const rowLower = rowInfo.text.toLowerCase();
    if (TRUE_SYNONYMS.has(t)) {
      if (rowInfo.inputId.endsWith('answertrue') || TRUE_SYNONYMS.has(rowLower)) return true;
    }
    if (FALSE_SYNONYMS.has(t)) {
      if (rowInfo.inputId.endsWith('answerfalse') || FALSE_SYNONYMS.has(rowLower)) return true;
    }

    if (rowLower === t) return true;
    if (t.length >= 4 && (rowLower.includes(t) || t.includes(rowLower))) return true;
    return false;
  }

  function selectMatchingOption(selectEl, targetVal) {
    if (!selectEl || targetVal === null || targetVal === undefined) return false;
    const targetLower = cleanWhitespace(String(targetVal)).toLowerCase();
    if (!targetLower) return false;
    const opts = Array.from(selectEl.querySelectorAll('option'));
    const matchedOpt =
      opts.find((o) => cleanWhitespace(o.textContent).toLowerCase() === targetLower) ||
      opts.find((o) => String(o.getAttribute?.('value') ?? o.value ?? '').toLowerCase() === targetLower) ||
      opts.find((o) => targetLower.length >= 2 && cleanWhitespace(o.textContent).toLowerCase().includes(targetLower));

    if (!matchedOpt) return false;
    for (const o of opts) {
      o.selected = o === matchedOpt;
      if (o === matchedOpt) o.setAttribute?.('selected', 'selected');
      else o.removeAttribute?.('selected');
    }
    selectEl.value = matchedOpt.getAttribute?.('value') ?? matchedOpt.textContent;
    dispatchInputEvents(selectEl);
    return true;
  }

  function fillSingleQuestionElement(queEl, rawAnswer, qtype) {
    const ablock = queEl.querySelector('.ablock');

    if (qtype === 'description') {
      return { ok: true, skipped: true };
    }

    if (qtype === 'ddimageortext' || qtype === 'ddmarker') {
      return {
        ok: false,
        reason: 'Soal drag-and-drop gambar atau koordinat harus diisi manual di halaman Eldiru.'
      };
    }

    if (qtype === 'essay') {
      const answerStr = String(rawAnswer ?? '');
      const textarea = ablock?.querySelector('textarea') || queEl.querySelector('textarea');
      const editor = ablock?.querySelector('.editor_atto_content[contenteditable="true"]') ||
        queEl.querySelector('.editor_atto_content[contenteditable="true"]');
      const tinyIframe = queEl.querySelector('iframe.tox-edit-area__iframe');

      let tinyFilled = false;
      if (tinyIframe) {
        try {
          const tinyBody = tinyIframe.contentDocument?.body;
          if (tinyBody) {
            const paragraphs = answerStr.split(/\r?\n\r?\n/);
            tinyBody.innerHTML = paragraphs
              .map((p) => `<p>${escapeHtml(p).replace(/\r\n?|\n/g, '<br>')}</p>`)
              .join('');
            dispatchInputEvents(tinyBody);
            tinyFilled = true;
          }
        } catch (_) {
          // Ignore cross-origin TinyMCE frame
        }
      }

      if (!textarea && !editor && !tinyFilled) {
        return { ok: false, reason: 'Kolom esai tidak ditemukan.' };
      }
      if (textarea) {
        textarea.value = answerStr;
        textarea.textContent = answerStr;
        dispatchInputEvents(textarea);
      }
      if (editor) {
        try {
          const paragraphs = answerStr.split(/\r?\n\r?\n/);
          editor.innerHTML = paragraphs
            .map((p) => `<p>${escapeHtml(p).replace(/\r\n?|\n/g, '<br>')}</p>`)
            .join('');
        } catch (_) {
          editor.textContent = answerStr;
        }
        dispatchInputEvents(editor);
      }
      return { ok: true };
    }

    if (qtype === 'coderunner') {
      const answerStr = String(rawAnswer ?? '');
      const textarea =
        ablock?.querySelector('textarea[name*="_answer"], textarea.coderunner-answer, textarea') ||
        queEl.querySelector('textarea[name*="_answer"], textarea');
      if (!textarea) {
        return { ok: false, reason: 'Editor kode tidak ditemukan.' };
      }
      textarea.value = answerStr;
      textarea.textContent = answerStr;
      dispatchInputEvents(textarea);
      return { ok: true };
    }

    if (qtype === 'shortanswer' || qtype === 'numerical' || qtype === 'calculated' || qtype === 'calculatedsimple') {
      const input = ablock?.querySelector('input[type="text"], input[type="number"], input:not([type])') ||
        queEl.querySelector('.answer input[type="text"], .answer input[type="number"]');
      if (!input) {
        return { ok: false, reason: 'Kolom isian tidak ditemukan.' };
      }

      let valueStr = '';
      let unitStr = '';
      if (rawAnswer && typeof rawAnswer === 'object' && !Array.isArray(rawAnswer)) {
        valueStr = String(rawAnswer.value ?? rawAnswer.answer ?? rawAnswer.nilai ?? '');
        unitStr = String(rawAnswer.unit ?? rawAnswer.satuan ?? '');
      } else {
        valueStr = String(rawAnswer ?? '');
      }

      const unitSelect = queEl.querySelector('select[name$="_unit"], select.unit');
      const unitRadios = Array.from(queEl.querySelectorAll('input[type="radio"][name*="_unit"]'));
      const hasUnitControl = Boolean(unitSelect || unitRadios.length > 0);

      if (hasUnitControl && !unitStr) {
        const splitUnit = valueStr.trim().match(/^(-?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?)\s+(.+)$/i);
        if (splitUnit) {
          valueStr = splitUnit[1];
          unitStr = splitUnit[2].trim();
        }
      }

      input.value = valueStr;
      input.setAttribute?.('value', valueStr);
      dispatchInputEvents(input);

      if (unitStr) {
        if (unitSelect) {
          selectMatchingOption(unitSelect, unitStr);
        } else if (unitRadios.length > 0) {
          const targetUnit = unitStr.toLowerCase();
          for (const r of unitRadios) {
            const labelTxt = extractCleanText(r.parentElement).toLowerCase();
            if (labelTxt === targetUnit || labelTxt.includes(targetUnit)) {
              r.checked = true;
              r.setAttribute?.('checked', 'checked');
              dispatchInputEvents(r);
            } else {
              r.checked = false;
              r.removeAttribute?.('checked');
            }
          }
        }
      }

      return { ok: true };
    }

    if (qtype === 'match' || qtype === 'randomsamatch') {
      const rows = Array.from(ablock?.querySelectorAll('table.answer tr, .answer tr') || []);
      if (rows.length === 0) return { ok: false, reason: 'Tabel menjodohkan tidak ditemukan.' };
      let matchedCount = 0;

      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        const promptText = extractCleanText(row.querySelector('td.text')).toLowerCase();
        const selectEl = row.querySelector('select');
        if (!selectEl) continue;

        let targetVal = null;
        if (Array.isArray(rawAnswer)) {
          targetVal = rawAnswer[i];
        } else if (rawAnswer && typeof rawAnswer === 'object') {
          for (const [k, v] of Object.entries(rawAnswer)) {
            const kl = cleanWhitespace(k).toLowerCase();
            if (kl === promptText || (kl.length >= 3 && (promptText.includes(kl) || kl.includes(promptText)))) {
              targetVal = v;
              break;
            }
          }
        }
        if (selectMatchingOption(selectEl, targetVal)) {
          matchedCount += 1;
        }
      }

      return matchedCount > 0 ? { ok: true } : { ok: false, reason: 'Pasangan jawaban menjodohkan tidak cocok.' };
    }

    if (qtype === 'gapselect') {
      const selects = Array.from(queEl.querySelectorAll('.qtext select, .formulation select'));
      if (selects.length === 0) return { ok: false, reason: 'Dropdown pilih kata tidak ditemukan.' };
      let filledCount = 0;
      for (let i = 0; i < selects.length; i += 1) {
        const targetVal = Array.isArray(rawAnswer)
          ? rawAnswer[i]
          : rawAnswer && typeof rawAnswer === 'object'
            ? rawAnswer[String(i + 1)] ?? rawAnswer[`Slot ${i + 1}`]
            : i === 0
              ? rawAnswer
              : null;
        if (selectMatchingOption(selects[i], targetVal)) {
          filledCount += 1;
        }
      }
      return filledCount > 0 ? { ok: true } : { ok: false, reason: 'Opsi pilih kata tidak cocok.' };
    }

    if (qtype === 'ddwtos') {
      const hiddenSlots = Array.from(queEl.querySelectorAll('input.placeinput, input[type="hidden"][name*="_p"]'));
      if (hiddenSlots.length === 0) {
        return { ok: false, reason: 'Slot seret kata tidak ditemukan.' };
      }
      const choices = extractDdwtosChoices(queEl);
      if (choices.length === 0) {
        return { ok: false, reason: 'Daftar pilihan kata tidak ditemukan.' };
      }

      let filledCount = 0;
      for (let i = 0; i < hiddenSlots.length; i += 1) {
        const slot = hiddenSlots[i];
        const targetVal = Array.isArray(rawAnswer)
          ? rawAnswer[i]
          : rawAnswer && typeof rawAnswer === 'object'
            ? rawAnswer[String(i + 1)] ?? rawAnswer[`Slot ${i + 1}`]
            : i === 0
              ? rawAnswer
              : null;
        if (targetVal === null || targetVal === undefined) continue;

        const targetLower = cleanWhitespace(String(targetVal)).toLowerCase();
        const matchChoice =
          choices.find((c) => c.text.toLowerCase() === targetLower) ||
          choices.find((c) => targetLower.length >= 2 && c.text.toLowerCase().includes(targetLower));

        if (matchChoice) {
          slot.value = matchChoice.choiceNum;
          slot.setAttribute?.('value', matchChoice.choiceNum);
          dispatchInputEvents(slot);
          filledCount += 1;
        }
      }

      return filledCount > 0 ? { ok: true } : { ok: false, reason: 'Kata untuk slot seret kata tidak cocok.' };
    }

    if (qtype === 'multianswer') {
      const subs = Array.from(queEl.querySelectorAll('.qtext .subquestion, .formulation .subquestion'));
      const targets = subs.length > 0
        ? subs
        : Array.from(queEl.querySelectorAll('.qtext select, .qtext input[type="text"], .qtext input[type="number"], .formulation select, .formulation input[type="text"], .formulation input[type="number"]'));

      if (targets.length === 0) {
        return { ok: false, reason: 'Sub-soal Cloze tidak ditemukan.' };
      }

      let filledCount = 0;
      for (let i = 0; i < targets.length; i += 1) {
        const node = targets[i];
        const subAnswer = Array.isArray(rawAnswer)
          ? rawAnswer[i]
          : rawAnswer && typeof rawAnswer === 'object'
            ? rawAnswer[String(i + 1)] ?? rawAnswer[`Sub ${i + 1}`]
            : i === 0
              ? rawAnswer
              : null;
        if (subAnswer === null || subAnswer === undefined) continue;

        const sel = node.tagName === 'SELECT' ? node : node.querySelector?.('select');
        if (sel) {
          if (selectMatchingOption(sel, subAnswer)) filledCount += 1;
          continue;
        }

        const radios = node.querySelectorAll ? Array.from(node.querySelectorAll('input[type="radio"]')) : [];
        if (radios.length > 0) {
          const targetLower = cleanWhitespace(String(subAnswer)).toLowerCase();
          const matchedRadio = radios.find((r) => {
            const labelTxt = extractCleanText(r.parentElement).toLowerCase();
            return labelTxt === targetLower || (targetLower.length >= 2 && labelTxt.includes(targetLower));
          });
          if (matchedRadio) {
            for (const r of radios) {
              r.checked = r === matchedRadio;
              if (r === matchedRadio) {
                r.setAttribute?.('checked', 'checked');
                dispatchInputEvents(r);
              } else {
                r.removeAttribute?.('checked');
              }
            }
            filledCount += 1;
          }
          continue;
        }

        const input = node.tagName === 'INPUT' ? node : node.querySelector?.('input[type="text"], input[type="number"], input:not([type])');
        if (input) {
          const val = String(subAnswer);
          input.value = val;
          input.setAttribute?.('value', val);
          dispatchInputEvents(input);
          filledCount += 1;
        }
      }

      return filledCount > 0 ? { ok: true } : { ok: false, reason: 'Jawaban sub-soal Cloze tidak cocok.' };
    }

    if (qtype === 'ordering') {
      const listEl = queEl.querySelector('ul.sortablelist, ul.ordering-list, ul.ordering');
      const items = listEl ? Array.from(listEl.querySelectorAll('li')) : [];
      if (!listEl || items.length === 0) {
        return { ok: false, reason: 'Daftar urutan soal tidak ditemukan.' };
      }

      const desiredOrder = Array.isArray(rawAnswer) ? rawAnswer.map((v) => cleanWhitespace(String(v))) : [];
      if (desiredOrder.length === 0) {
        return { ok: false, reason: 'Format jawaban ordering harus berupa array urutan.' };
      }

      const remaining = items.slice();
      const orderedLis = [];

      for (const target of desiredOrder) {
        const tl = target.toLowerCase();
        let idx = remaining.findIndex((li) => extractCleanText(li).toLowerCase() === tl);
        if (idx === -1 && tl.length >= 3) {
          idx = remaining.findIndex((li) => extractCleanText(li).toLowerCase().includes(tl));
        }
        if (idx !== -1) {
          orderedLis.push(remaining.splice(idx, 1)[0]);
        }
      }

      if (orderedLis.length === 0) {
        return { ok: false, reason: 'Item urutan tidak cocok dengan daftar pada soal.' };
      }

      for (const restLi of remaining) {
        orderedLis.push(restLi);
      }

      for (const li of orderedLis) {
        listEl.appendChild(li);
      }

      const seqIds = orderedLis.map((li, idx) => {
        const attrId = li.getAttribute?.('data-answerid') || li.getAttribute?.('id') || li.id || '';
        return attrId.replace(/^[^0-9]+/, '') || attrId || String(idx + 1);
      });

      const seqInput = queEl.querySelector(
        'input[name*="_response_"], input[name*="_sequence"], input[type="hidden"][name*="ordering"]'
      );
      if (seqInput) {
        seqInput.value = seqIds.join(',');
        seqInput.setAttribute?.('value', seqIds.join(','));
        dispatchInputEvents(seqInput);
      }
      return { ok: true };
    }

    const rawRows = Array.from(ablock?.querySelectorAll('.answer > div, .answer .r0, .answer .r1') || []);
    const seenRows = new Set();
    const rowInfos = [];
    for (const row of rawRows) {
      if (seenRows.has(row)) continue;
      seenRows.add(row);
      const input = row.querySelector('input[type="radio"], input[type="checkbox"]');
      if (!input) continue;
      const rawLabelNum = cleanWhitespace(row.querySelector('.answernumber')?.textContent || '');
      const labelTextEl = row.querySelector('label, .d-flex, [data-region="answer-label"]');
      let text = labelTextEl ? extractCleanText(labelTextEl) : extractCleanText(row);
      if (rawLabelNum && text.startsWith(rawLabelNum)) {
        text = cleanWhitespace(text.slice(rawLabelNum.length));
      }
      rowInfos.push({
        row,
        input,
        inputType: String(input.getAttribute?.('type') || input.type || 'radio').toLowerCase(),
        inputId: String(input.getAttribute?.('id') || input.id || '').toLowerCase(),
        letter: rawLabelNum.replace(/\.$/, '').toLowerCase(),
        text
      });
    }

    if (rowInfos.length === 0) {
      return { ok: false, reason: 'Opsi pilihan ganda tidak ditemukan.' };
    }

    const isCheckbox = rowInfos.some((r) => r.inputType === 'checkbox');
    let targets = Array.isArray(rawAnswer) ? rawAnswer.map((v) => String(v)) : [String(rawAnswer ?? '')];
    if (isCheckbox && targets.length === 1 && /^[a-zA-Z](?:\s*,\s*[a-zA-Z])+$/.test(targets[0].trim())) {
      targets = targets[0].split(',').map((s) => s.trim());
    }

    if (isCheckbox) {
      let matchedAny = 0;
      for (let i = 0; i < rowInfos.length; i += 1) {
        const info = rowInfos[i];
        const shouldCheck = targets.some((t) => matchChoiceRow(t, info, i));
        const wasChecked = Boolean(info.input.checked);
        info.input.checked = shouldCheck;
        if (shouldCheck) {
          info.input.setAttribute?.('checked', 'checked');
          matchedAny += 1;
        } else {
          info.input.removeAttribute?.('checked');
        }
        if (shouldCheck !== wasChecked || shouldCheck) {
          dispatchInputEvents(info.input);
        }
      }
      return matchedAny > 0 ? { ok: true } : { ok: false, reason: 'Tidak ada opsi checkbox yang cocok.' };
    }

    const matchedIdx = rowInfos.findIndex((info, i) => targets.some((t) => matchChoiceRow(t, info, i)));
    if (matchedIdx === -1) {
      return { ok: false, reason: `Opsi "${targets.join(', ')}" tidak cocok.` };
    }

    for (let i = 0; i < rowInfos.length; i += 1) {
      const info = rowInfos[i];
      const isMatch = i === matchedIdx;
      info.input.checked = isMatch;
      if (isMatch) {
        info.input.setAttribute?.('checked', 'checked');
        dispatchInputEvents(info.input);
      } else {
        info.input.removeAttribute?.('checked');
      }
    }
    return { ok: true };
  }

  function fillQuestionsOnDocument(doc, answersMap) {
    const questions = getTopLevelQuestions(doc);
    const normalizedMap = new Map();
    for (const [k, v] of Object.entries(answersMap || {})) {
      const nk = normalizeQnoKey(k);
      if (nk) normalizedMap.set(nk, v);
    }

    const filled = [];
    const failed = [];
    const pageQnos = [];
    let matchedOnPageCount = 0;

    for (let i = 0; i < questions.length; i += 1) {
      const queEl = questions[i];
      const rawQno = cleanWhitespace(queEl.querySelector('.info .qno')?.textContent || '') || String(i + 1);
      const qno = normalizeQnoKey(rawQno) || rawQno;
      pageQnos.push(qno);

      if (!normalizedMap.has(qno)) continue;

      const qtype = detectQuestionType(queEl);
      const res = fillSingleQuestionElement(queEl, normalizedMap.get(qno), qtype);
      if (res.skipped) {
        continue;
      }
      matchedOnPageCount += 1;
      if (res.ok) {
        filled.push(qno);
      } else {
        failed.push({ qno, reason: res.reason || 'Gagal mengisi soal.' });
      }
    }

    return { filled, failed, pageQnos, matchedOnPageCount };
  }

  const api = {
    QTYPE_LABELS,
    normalizePageNumber,
    buildCleanPageUrl,
    cleanWhitespace,
    escapeHtml,
    slugifyFilename,
    getTopLevelQuestions,
    detectQuizMode,
    extractQuizMeta,
    discoverQuizPages,
    sanitizeElementClone,
    extractCleanText,
    extractQuestionTextForExport,
    detectQuestionType,
    extractOptions,
    extractQuestionExtras,
    extractQuestionFromElement,
    extractQuestionsFromDocument,
    buildAiInputPromptBlock,
    formatAsMarkdown,
    formatAsPlainText,
    formatAsStandaloneHtml,
    normalizeQnoKey,
    parseAnswerInput,
    detectNextNavigation,
    fillQuestionsOnDocument,
    isForbiddenEldiruActivity,
    extractCourseInfo,
    extractCourseMaterialsFromDocument,
    extractActivityNavMaterials,
    resolveResourcePluginfileUrlFromDocument,
    extractFolderFilesFromDocument,
    extractPageTextFromDocument,
    parseContentDispositionFilename
  };

  root.EldiruUtils = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
