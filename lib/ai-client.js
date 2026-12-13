/**
 * AI provider helpers for Qweaz (Gemini Web, Gemini REST API Key, and AGY CLI Bridge).
 * Works in browser/service worker (globalThis.EldiruAiClient) and Node.js (CommonJS).
 */
(function (root) {
  'use strict';

  const PROVIDERS = {
    GEMINI_WEB: 'gemini_web',
    GEMINI_API: 'gemini_api',
    AGY_CLI: 'agy_cli'
  };

  const PROVIDER_LABELS = {
    gemini_web: 'Gemini Web',
    gemini_api: 'Gemini API',
    agy_cli: 'AGY CLI'
  };

  const DEFAULT_GEMINI_MODELS = [
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash (Cepat & Akurat)' },
    { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro (Penalaran Tinggi)' },
    { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash-Lite (Ringan)' },
    { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash' }
  ];

  const DEFAULT_AGY_MODELS = [
    { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' },
    { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
    { id: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' }
  ];

  const MAX_CONTEXT_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_OFFICE_RAW_BYTES = 100 * 1024 * 1024;
  const MAX_CONTEXT_TOTAL_BYTES = 35 * 1024 * 1024;
  const MAX_CONTEXT_TEXT_CHARS = 180000;

  const TEXT_FILE_EXTENSIONS = new Set([
    'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml',
    'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'java',
    'c', 'cpp', 'h', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'sql', 'sh', 'tex', 'log'
  ]);

  const BINARY_MIME_BY_EXT = {
    pdf: 'application/pdf',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ppt: 'application/vnd.ms-powerpoint',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif'
  };

  const GEMINI_API_NATIVE_MIMES = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif'
  ]);

  const DEFAULT_AI_CONTEXT = {
    enabled: true,
    text: '',
    files: []
  };

  function getFileExtension(filename) {
    const clean = String(filename || '').trim().toLowerCase();
    const idx = clean.lastIndexOf('.');
    return idx === -1 ? '' : clean.slice(idx + 1);
  }

  function decodeXmlEntities(str) {
    return String(str || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }

  function stripOfficeXmlToText(xmlString) {
    const withBreaks = String(xmlString || '')
      .replace(/<\/(?:w:p|a:p|w:tr|a:tr|p|tr)>/gi, '\n')
      .replace(/<(?:w:tab|a:tab|w:br|a:br)\b[^>]*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '');
    return decodeXmlEntities(withBreaks)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function inflateRawBytes(compressedBytes) {
    if (
      typeof DecompressionStream === 'function' &&
      typeof Blob === 'function' &&
      typeof Response === 'function'
    ) {
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
      const ab = await new Response(stream).arrayBuffer();
      return new Uint8Array(ab);
    }

    if (typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const readAll = (async () => {
        const chunks = [];
        const reader = ds.readable.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        return chunks;
      })();
      await writer.write(compressedBytes);
      await writer.close();
      const chunks = await readAll;
      const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
      }
      return out;
    }

    if (typeof require === 'function') {
      const zlib = require('node:zlib');
      return new Uint8Array(zlib.inflateRawSync(Buffer.from(compressedBytes)));
    }

    throw new Error('Dekompresi ZIP tidak didukung di lingkungan ini.');
  }

  function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function listZipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const minOffset = Math.max(0, bytes.length - 65557);
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error('Format berkas Office (ZIP) tidak valid.');
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const decoder = new TextDecoder('utf-8');
    const entries = [];

    let ptr = cdOffset;
    for (let i = 0; i < totalEntries && ptr + 46 <= bytes.length; i += 1) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const uncompSize = view.getUint32(ptr + 24, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;
      entries.push({ name, method, compSize, uncompSize, localHeaderOffset });
    }

    return { entries, view };
  }

  async function readZipEntryBytes(bytes, view, entry) {
    const lh = entry.localHeaderOffset;
    if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) return null;
    const lhNameLen = view.getUint16(lh + 26, true);
    const lhExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + entry.compSize;
    if (dataEnd > bytes.length) return null;

    const slice = bytes.subarray(dataStart, dataEnd);
    if (entry.method === 0) return slice;
    if (entry.method === 8) return inflateRawBytes(slice);
    return null;
  }

  async function extractOfficeTextFromZip(arrayBuffer, ext) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    const { entries, view } = listZipEntries(bytes);
    const decoder = new TextDecoder('utf-8');
    const matchedEntries = [];

    for (const entry of entries) {
      const entryName = entry.name;
      const wantDocx = ext === 'docx' && /^word\/(?:document|header\d*|footer\d*)\.xml$/i.test(entryName);
      const wantPptx =
        ext === 'pptx' &&
        (/^ppt\/slides\/slide(\d+)\.xml$/i.test(entryName) ||
          /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/i.test(entryName) ||
          /^ppt\/diagrams\/data(\d+)\.xml$/i.test(entryName));
      if (!wantDocx && !wantPptx) continue;

      const isNotes = /^ppt\/notesSlides\//i.test(entryName);
      const isDiagram = /^ppt\/diagrams\//i.test(entryName);
      const orderMatch = entryName.match(/(\d+)\.xml$/i);
      matchedEntries.push({
        ...entry,
        isNotes,
        isDiagram,
        order: orderMatch ? Number(orderMatch[1]) : 0
      });
    }

    if (matchedEntries.length === 0) {
      throw new Error(`Tidak ditemukan konten teks di dalam file .${ext}.`);
    }

    matchedEntries.sort((a, b) => {
      if (a.name.toLowerCase() === 'word/document.xml') return -1;
      if (b.name.toLowerCase() === 'word/document.xml') return 1;
      if (a.isDiagram !== b.isDiagram) return Number(a.isDiagram) - Number(b.isDiagram);
      if (a.order !== b.order) return a.order - b.order;
      return Number(a.isNotes) - Number(b.isNotes);
    });

    const parts = [];
    for (const entry of matchedEntries) {
      const rawBytes = await readZipEntryBytes(bytes, view, entry);
      if (!rawBytes) continue;
      const xmlStr = decoder.decode(rawBytes);
      const text = stripOfficeXmlToText(xmlStr);
      if (text) {
        if (ext === 'pptx' && entry.order > 0) {
          if (entry.isDiagram) parts.push(`[Diagram ${entry.order}]\n${text}`);
          else if (entry.isNotes) parts.push(`[Catatan Slide ${entry.order}]\n${text}`);
          else parts.push(`[Slide ${entry.order}]\n${text}`);
        } else {
          parts.push(text);
        }
      }
    }

    return parts.join('\n\n').trim();
  }

  /**
   * Fallback for image-only PPTX decks (e.g. Canva / scanned slides with 0 XML text).
   * Extracts embedded slide images (ppt/media/image*.png|jpg|webp) as base64 attachments.
   */
  async function extractPptxImagesFromZip(arrayBuffer, maxImages = 12, maxTotalBytes = 12 * 1024 * 1024) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    const { entries, view } = listZipEntries(bytes);
    const mediaEntries = entries
      .filter((e) => /^ppt\/media\/.+\.(?:png|jpe?g|webp)$/i.test(e.name))
      .map((e) => {
        const m = e.name.match(/(\d+)\.(?:png|jpe?g|webp)$/i);
        return { ...e, order: m ? Number(m[1]) : 9999 };
      })
      .sort((a, b) => a.order - b.order);

    const images = [];
    let accBytes = 0;
    for (const entry of mediaEntries) {
      if (images.length >= maxImages) break;
      const rawBytes = await readZipEntryBytes(bytes, view, entry);
      if (!rawBytes || rawBytes.byteLength === 0) continue;
      if (accBytes + rawBytes.byteLength > maxTotalBytes) break;

      const ext = getFileExtension(entry.name);
      const mimeType = BINARY_MIME_BY_EXT[ext] || 'image/png';
      images.push({
        name: entry.name.split('/').pop(),
        mimeType,
        size: rawBytes.byteLength,
        base64Data: bytesToBase64(rawBytes)
      });
      accBytes += rawBytes.byteLength;
    }

    return images;
  }

  /**
   * Extract slide text from legacy PowerPoint 97-2003 (.ppt) OLE2 binary.
   * Scans TextCharsAtom (0x0FA0, UTF-16LE) and TextBytesAtom (0x0FA8, Latin-1).
   */
  function extractLegacyPptText(arrayBuffer) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (bytes.length < 16) return '';
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const utf16Decoder = new TextDecoder('utf-16le', { fatal: false });
    const latin1Decoder = new TextDecoder('latin1', { fatal: false });

    const chunks = [];
    const seen = new Set();
    let offset = 0;

    while (offset + 8 <= bytes.length) {
      const verInst = view.getUint16(offset, true);
      const recType = view.getUint16(offset + 2, true);
      const recLen = view.getUint32(offset + 4, true);

      const isTextChars = recType === 0x0fa0 && verInst === 0x0000 && recLen >= 2 && recLen % 2 === 0;
      const isTextBytes = recType === 0x0fa8 && verInst === 0x0000 && recLen >= 1;

      if ((isTextChars || isTextBytes) && recLen <= 256 * 1024 && offset + 8 + recLen <= bytes.length) {
        const rawSlice = bytes.subarray(offset + 8, offset + 8 + recLen);
        let text = isTextChars ? utf16Decoder.decode(rawSlice) : latin1Decoder.decode(rawSlice);
        text = text
          .replace(/\r\n?/g, '\n')
          .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
          .replace(/[ \t]+\n/g, '\n')
          .trim();

        if (text.length >= 2) {
          const printableCount = (text.match(/[\p{L}\p{N}\p{P}\p{Zs}\n]/gu) || []).length;
          if (printableCount / text.length >= 0.75 && !seen.has(text)) {
            seen.add(text);
            chunks.push(text);
          }
        }
        offset += 8 + recLen;
        continue;
      }
      offset += 1;
    }

    return chunks.join('\n\n').trim();
  }

  function normalizeAiContext(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const files = Array.isArray(src.files)
      ? src.files
          .filter((f) => f && typeof f === 'object' && f.name)
          .map((f, idx) => {
            const hasBinary = typeof f.base64Data === 'string' && f.base64Data.length > 0;
            const textContent = String(f.textContent || '').slice(0, MAX_CONTEXT_TEXT_CHARS);
            return {
              id: String(f.id || `ctx_${idx}_${Date.now()}`),
              name: String(f.name).slice(0, 180),
              mimeType: String(f.mimeType || 'application/octet-stream'),
              size: Math.max(0, Number(f.size) || 0),
              kind: f.kind === 'binary' || hasBinary ? 'binary' : 'text',
              textContent,
              base64Data: hasBinary ? String(f.base64Data) : ''
            };
          })
      : [];

    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : true,
      text: String(src.text || '').slice(0, MAX_CONTEXT_TEXT_CHARS),
      files
    };
  }

  function hasActiveContext(contextData) {
    const ctx = normalizeAiContext(contextData);
    if (!ctx.enabled) return false;
    return Boolean(ctx.text.trim() || ctx.files.length > 0);
  }

  function getBinaryContextAttachments(contextData, provider = '') {
    const ctx = normalizeAiContext(contextData);
    if (!ctx.enabled) return [];
    const isGeminiApi = provider === PROVIDERS.GEMINI_API;
    return ctx.files
      .filter((f) => {
        if (!f.base64Data) return false;
        if (isGeminiApi) {
          return GEMINI_API_NATIVE_MIMES.has(String(f.mimeType || '').toLowerCase());
        }
        return true;
      })
      .map((f) => ({
        name: f.name,
        mimeType: f.mimeType || 'application/octet-stream',
        size: f.size,
        base64Data: f.base64Data
      }));
  }

  function buildContextPromptSection(contextData, provider = '') {
    const ctx = normalizeAiContext(contextData);
    if (!ctx.enabled) return '';

    const isGeminiApi = provider === PROVIDERS.GEMINI_API;
    const blocks = [];
    if (ctx.text.trim()) {
      blocks.push(`[Catatan / Materi Tambahan]\n${ctx.text.trim()}`);
    }

    const attachedNames = [];
    for (const f of ctx.files) {
      const willAttachRaw =
        Boolean(f.base64Data) &&
        (!isGeminiApi || GEMINI_API_NATIVE_MIMES.has(String(f.mimeType || '').toLowerCase()));

      if (willAttachRaw) {
        attachedNames.push(`- ${f.name}`);
      } else if (f.textContent && f.textContent.trim()) {
        blocks.push(`[Dokumen Materi: ${f.name}]\n${f.textContent.trim()}`);
      }
    }

    if (attachedNames.length > 0) {
      blocks.push(`[File Lampiran Materi Terlampir]\n${attachedNames.join('\n')}`);
    }

    if (blocks.length === 0) return '';

    return [
      '=== KONTEKS / MATERI REFERENSI KULIAH ===',
      'Gunakan materi referensi di bawah ini (beserta file lampiran PDF/PPTX/DOCX/gambar yang terlampir) sebagai acuan utama saat menjawab soal kuis.',
      '',
      blocks.join('\n\n'),
      '=== AKHIR KONTEKS REFERENSI ==='
    ].join('\n');
  }

  const GEMINI_WEB_MODES = {
    SAME_WINDOW_BG: 'same_window_bg',
    FOCUS_TAB: 'focus_tab',
    MINIMIZED_POPUP: 'minimized_popup'
  };

  const DEFAULT_AI_CONFIG = {
    provider: PROVIDERS.GEMINI_WEB,
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    geminiIncludeImages: true,
    geminiTemperature: 0.2,
    agyBridgeUrl: 'http://127.0.0.1:48321',
    agyModel: 'gemini-4-hydrogen-low',
    agyTimeoutSec: 180,
    geminiWebUrl: 'https://gemini.google.com/app',
    geminiWebWindowMode: GEMINI_WEB_MODES.SAME_WINDOW_BG,
    geminiWebNewChat: true,
    geminiWebMinimizedPopup: false,
    geminiWebAutoClose: true,
    geminiWebTimeoutSec: 240,
    geminiWebFocusTab: false,
    autoFillAfterSolve: false
  };

  function clampNumber(val, min, max, fallback) {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  function normalizeBridgeUrl(rawUrl) {
    const fallback = DEFAULT_AI_CONFIG.agyBridgeUrl;
    const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!trimmed) return fallback;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return fallback;
      return `${parsed.protocol}//${parsed.host}`;
    } catch (_) {
      return fallback;
    }
  }

  function normalizeGeminiWebUrl(rawUrl) {
    const fallback = DEFAULT_AI_CONFIG.geminiWebUrl;
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return fallback;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'gemini.google.com') {
        return fallback;
      }
      return parsed.href;
    } catch (_) {
      return fallback;
    }
  }

  function normalizeAiConfig(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const validProviders = new Set(Object.values(PROVIDERS));
    const provider = validProviders.has(src.provider) ? src.provider : DEFAULT_AI_CONFIG.provider;

    const validWebModes = new Set(Object.values(GEMINI_WEB_MODES));
    let geminiWebWindowMode = DEFAULT_AI_CONFIG.geminiWebWindowMode;
    if (validWebModes.has(src.geminiWebWindowMode)) {
      geminiWebWindowMode = src.geminiWebWindowMode;
    } else if (src.geminiWebFocusTab === true) {
      geminiWebWindowMode = GEMINI_WEB_MODES.FOCUS_TAB;
    } else if (src.geminiWebMinimizedPopup === true) {
      geminiWebWindowMode = GEMINI_WEB_MODES.MINIMIZED_POPUP;
    }

    return {
      provider,
      geminiApiKey: String(src.geminiApiKey ?? '').trim(),
      geminiModel: String(src.geminiModel || DEFAULT_AI_CONFIG.geminiModel).trim().replace(/^models\//, ''),
      geminiIncludeImages:
        typeof src.geminiIncludeImages === 'boolean'
          ? src.geminiIncludeImages
          : DEFAULT_AI_CONFIG.geminiIncludeImages,
      geminiTemperature: clampNumber(src.geminiTemperature, 0, 2, DEFAULT_AI_CONFIG.geminiTemperature),
      agyBridgeUrl: normalizeBridgeUrl(src.agyBridgeUrl),
      agyModel: String(src.agyModel || DEFAULT_AI_CONFIG.agyModel).trim(),
      agyTimeoutSec: Math.round(clampNumber(src.agyTimeoutSec, 30, 600, DEFAULT_AI_CONFIG.agyTimeoutSec)),
      geminiWebUrl: normalizeGeminiWebUrl(src.geminiWebUrl),
      geminiWebWindowMode,
      geminiWebNewChat:
        typeof src.geminiWebNewChat === 'boolean'
          ? src.geminiWebNewChat
          : DEFAULT_AI_CONFIG.geminiWebNewChat,
      geminiWebMinimizedPopup: geminiWebWindowMode === GEMINI_WEB_MODES.MINIMIZED_POPUP,
      geminiWebAutoClose:
        typeof src.geminiWebAutoClose === 'boolean'
          ? src.geminiWebAutoClose
          : DEFAULT_AI_CONFIG.geminiWebAutoClose,
      geminiWebTimeoutSec: Math.round(
        clampNumber(src.geminiWebTimeoutSec, 30, 600, DEFAULT_AI_CONFIG.geminiWebTimeoutSec)
      ),
      geminiWebFocusTab: geminiWebWindowMode === GEMINI_WEB_MODES.FOCUS_TAB,
      autoFillAfterSolve:
        typeof src.autoFillAfterSolve === 'boolean'
          ? src.autoFillAfterSolve
          : DEFAULT_AI_CONFIG.autoFillAfterSolve
    };
  }

  function buildQuizSolvePrompt(scanData, parserUtils, contextData = null, provider = '') {
    const utils = parserUtils || root.EldiruUtils;
    if (!utils || typeof utils.formatAsMarkdown !== 'function') {
      throw new Error('EldiruUtils.formatAsMarkdown tidak tersedia.');
    }
    if (!scanData || !Array.isArray(scanData.questions) || scanData.questions.length === 0) {
      throw new Error('Data soal belum tersedia. Jalankan Ambil Semua Soal terlebih dahulu.');
    }

    const md = utils.formatAsMarkdown(scanData, {
      includeInputPrompt: true,
      includeFeedback: false,
      includePageMarkers: true
    });

    const contextSection = buildContextPromptSection(contextData, provider);
    const sections = [
      'ATURAN MUTLAK OUTPUT:',
      '- DILARANG KERAS menjawab dengan teks biasa, daftar bernomor, penjelasan, salam, atau komentar apa pun.',
      '- Kembalikan HANYA SATU objek JSON valid berbentuk {"answers": {"1": "...", "2": "..."}} dan tidak ada karakter/teks lain di luar JSON tersebut.',
      '- Jawab seluruh soal secara akurat, pastikan setiap nomor soal ada di dalam objek "answers".'
    ];

    if (contextSection) {
      sections.push('', contextSection);
    }

    sections.push(
      '',
      md,
      '',
      'INGAT: Balas HANYA dengan JSON murni {"answers": {...}} tanpa penjelasan atau teks tambahan apa pun.'
    );

    return sections.join('\n');
  }

  function extractInlineImagesFromScan(scanData, maxImages = 12, maxBase64Chars = 4 * 1024 * 1024) {
    const images = [];
    const seen = new Set();
    const questions = Array.isArray(scanData?.questions) ? scanData.questions : [];
    const dataUrlRe = /src\s*=\s*["'](data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+))["']/gi;

    for (const q of questions) {
      if (images.length >= maxImages) break;
      const htmlCombined = `${q.questionTextHtml || ''}\n${q.answerBlockHtml || ''}`;
      if (!htmlCombined.includes('data:image/')) continue;

      let match;
      dataUrlRe.lastIndex = 0;
      while ((match = dataUrlRe.exec(htmlCombined)) !== null) {
        if (images.length >= maxImages) break;
        const mimeType = match[2].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[2].toLowerCase();
        const data = match[3].replace(/\s+/g, '');
        if (!data || data.length > maxBase64Chars) continue;
        const sig = `${mimeType}:${data.slice(0, 64)}:${data.length}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        images.push({
          qno: String(q.qno || ''),
          mimeType,
          data
        });
      }
    }

    return images;
  }

  function buildGeminiApiRequest(promptText, config, scanData = null, contextData = null) {
    const cfg = normalizeAiConfig(config);
    if (!cfg.geminiApiKey) {
      throw new Error('Gemini API Key belum diisi. Buka tab AI untuk memasukkan API Key.');
    }

    const modelId = cfg.geminiModel || DEFAULT_AI_CONFIG.geminiModel;
    const safeModel = encodeURIComponent(modelId);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent`;

    const parts = [];
    const contextAttachments = getBinaryContextAttachments(contextData, PROVIDERS.GEMINI_API);
    for (const att of contextAttachments) {
      parts.push({ text: `[File materi referensi: ${att.name}]` });
      parts.push({
        inlineData: {
          mimeType: att.mimeType,
          data: att.base64Data
        }
      });
    }

    parts.push({ text: String(promptText || '') });

    if (cfg.geminiIncludeImages && scanData) {
      const inlineImages = extractInlineImagesFromScan(scanData);
      for (const img of inlineImages) {
        if (img.qno) {
          parts.push({ text: `[Lampiran gambar untuk Soal ${img.qno}]` });
        }
        parts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.data
          }
        });
      }
    }

    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.geminiApiKey
      },
      body: {
        systemInstruction: {
          parts: [
            {
              text: 'Anda adalah mesin penjawab kuis strict JSON-only. Dilarang keras mengeluarkan teks, penjelasan, salam, markdown, atau komentar di luar objek JSON. Output harus selalu 100% JSON valid dengan struktur {"answers": { "<nomor_soal>": <jawaban> }}.'
            }
          ]
        },
        contents: [
          {
            role: 'user',
            parts
          }
        ],
        generationConfig: {
          temperature: cfg.geminiTemperature,
          responseMimeType: 'application/json'
        }
      }
    };
  }

  function extractGeminiApiText(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Respons Gemini API kosong atau tidak valid.');
    }

    if (payload.error?.message) {
      throw new Error(`Gemini API error: ${payload.error.message}`);
    }

    if (payload.promptFeedback?.blockReason) {
      throw new Error(`Prompt diblokir Gemini API (${payload.promptFeedback.blockReason}).`);
    }

    const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
    if (candidates.length === 0) {
      throw new Error('Gemini API tidak mengembalikan kandidat jawaban.');
    }

    const first = candidates[0];
    const parts = Array.isArray(first?.content?.parts) ? first.content.parts : [];
    const text = parts
      .filter((p) => typeof p?.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('\n')
      .trim();

    if (!text) {
      const finish = first?.finishReason || 'UNKNOWN';
      throw new Error(`Gemini API mengembalikan teks kosong (finishReason: ${finish}).`);
    }

    return {
      text,
      finishReason: first?.finishReason || 'STOP',
      usage: payload.usageMetadata || null
    };
  }

  function parseGeminiModelsList(payload) {
    const rawModels = Array.isArray(payload?.models) ? payload.models : [];
    const results = [];
    for (const m of rawModels) {
      const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      if (!methods.includes('generateContent')) continue;
      const id = String(m.name || '').replace(/^models\//, '').trim();
      if (!id || !id.toLowerCase().includes('gemini')) continue;
      if (/embedding|aqa|imagen|veo|tts|native-audio/i.test(id)) continue;
      results.push({
        id,
        name: String(m.displayName || id).trim()
      });
    }
    return results;
  }

  function parseAgyModelsOutput(stdout) {
    const lines = String(stdout || '').split(/\r?\n/);
    const models = [];
    const seen = new Set();

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^fetching\b/i.test(line)) continue;

      let id = '';
      let name = '';
      const tabParts = line.split('\t').map((s) => s.trim()).filter(Boolean);
      if (tabParts.length >= 2) {
        id = tabParts[0];
        name = tabParts.slice(1).join(' ');
      } else {
        const spaceMatch = line.match(/^([a-zA-Z0-9._-]+)\s{2,}(.+)$/);
        if (spaceMatch) {
          id = spaceMatch[1].trim();
          name = spaceMatch[2].trim();
        }
      }

      if (!id || !/^[a-zA-Z0-9._-]+$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      models.push({ id, name: name || id });
    }

    return models;
  }

  function parseAgyJsonOutput(stdout) {
    const raw = String(stdout || '').trim();
    if (!raw) {
      throw new Error('AGY CLI tidak mengembalikan output.');
    }

    const candidates = [raw];
    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidates.push(raw.slice(firstBrace, lastBrace + 1));
    }

    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === 'object') {
          if (parsed.status && parsed.status !== 'SUCCESS' && parsed.error) {
            throw new Error(`AGY CLI gagal (${parsed.status}): ${parsed.error}`);
          }
          const text = String(parsed.response ?? parsed.text ?? parsed.output ?? '').trim();
          if (text) {
            return {
              text,
              status: parsed.status || 'SUCCESS',
              conversationId: parsed.conversation_id || '',
              durationSeconds: Number(parsed.duration_seconds) || 0,
              usage: parsed.usage || null
            };
          }
        }
      } catch (err) {
        if (err && String(err.message || '').startsWith('AGY CLI gagal')) {
          throw err;
        }
      }
    }

    // Fallback when agy printed plain text instead of JSON envelope
    return {
      text: raw,
      status: 'TEXT',
      conversationId: '',
      durationSeconds: 0,
      usage: null
    };
  }

  const AGY_EFFORT_ORDER = {
    none: 0,
    minimal: 1,
    low: 2,
    medium: 3,
    high: 4,
    xhigh: 5,
    max: 6
  };

  function detectAgyVendor(id, familyName) {
    const probe = `${id || ''} ${familyName || ''}`.toLowerCase();
    if (probe.includes('orchestrator')) return 'orchestrator';
    if (probe.includes('claude')) return 'claude';
    if (probe.includes('gemini')) return 'gemini';
    return 'other';
  }

  function groupAgyModelsByFamily(models) {
    const list = Array.isArray(models) ? models.filter((m) => m && m.id) : [];
    const map = new Map();

    for (const item of list) {
      const id = String(item.id).trim();
      const rawName = String(item.name || id).trim();
      let familyName = rawName;
      let tierLabel = '';

      const parenMatch = rawName.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
      if (parenMatch) {
        familyName = parenMatch[1].trim();
        tierLabel = parenMatch[2].trim();
      } else {
        const slugMatch = id.match(/^(.+?)-(none|minimal|low|medium|high|xhigh|max)$/i);
        if (slugMatch) {
          tierLabel = slugMatch[2].replace(/^xhigh$/i, 'XHigh').replace(/^[a-z]/, (c) => c.toUpperCase());
          familyName = rawName.replace(/\s+(none|minimal|low|medium|high|xhigh|max)$/i, '').trim() || slugMatch[1];
        }
      }

      const key = familyName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          key,
          familyName,
          vendor: detectAgyVendor(id, familyName),
          isEffortFamily: false,
          tiers: []
        });
      }

      const group = map.get(key);
      if (!group.tiers.some((t) => t.id === id)) {
        group.tiers.push({
          id,
          label: tierLabel || 'Default',
          name: rawName,
          effortRank:
            Object.prototype.hasOwnProperty.call(AGY_EFFORT_ORDER, tierLabel.toLowerCase())
              ? AGY_EFFORT_ORDER[tierLabel.toLowerCase()]
              : 99
        });
      }
    }

    const groups = Array.from(map.values());
    for (const g of groups) {
      const effortCount = g.tiers.filter((t) => t.effortRank < 99).length;
      g.isEffortFamily = effortCount > 0 && effortCount === g.tiers.length;
      if (g.isEffortFamily) {
        g.tiers.sort((a, b) => a.effortRank - b.effortRank);
      }
      g.tiers = g.tiers.map(({ id, label, name }) => ({ id, label, name }));
    }
    return groups;
  }

  function formatPureJsonAnswers(parsedResult) {
    if (!parsedResult || !parsedResult.ok || !parsedResult.answers || parsedResult.count <= 0) {
      return '';
    }
    return JSON.stringify({ answers: parsedResult.answers }, null, 2);
  }

  const api = {
    PROVIDERS,
    PROVIDER_LABELS,
    GEMINI_WEB_MODES,
    DEFAULT_GEMINI_MODELS,
    DEFAULT_AGY_MODELS,
    DEFAULT_AI_CONFIG,
    DEFAULT_AI_CONTEXT,
    MAX_CONTEXT_FILE_BYTES,
    MAX_OFFICE_RAW_BYTES,
    MAX_CONTEXT_TOTAL_BYTES,
    TEXT_FILE_EXTENSIONS,
    BINARY_MIME_BY_EXT,
    getFileExtension,
    extractOfficeTextFromZip,
    extractPptxImagesFromZip,
    extractLegacyPptText,
    normalizeAiContext,
    hasActiveContext,
    getBinaryContextAttachments,
    buildContextPromptSection,
    normalizeBridgeUrl,
    normalizeGeminiWebUrl,
    normalizeAiConfig,
    buildQuizSolvePrompt,
    extractInlineImagesFromScan,
    buildGeminiApiRequest,
    extractGeminiApiText,
    parseGeminiModelsList,
    parseAgyModelsOutput,
    parseAgyJsonOutput,
    groupAgyModelsByFamily,
    formatPureJsonAnswers
  };

  root.EldiruAiClient = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
