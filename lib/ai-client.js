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

  const MAX_CONTEXT_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_CONTEXT_TOTAL_BYTES = 25 * 1024 * 1024;
  const MAX_CONTEXT_TEXT_CHARS = 180000;

  const TEXT_FILE_EXTENSIONS = new Set([
    'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml',
    'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'java',
    'c', 'cpp', 'h', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'sql', 'sh', 'tex', 'log'
  ]);

  const BINARY_MIME_BY_EXT = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif'
  };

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
    if (typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compressedBytes);
      writer.close();
      const chunks = [];
      const reader = ds.readable.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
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

  async function extractOfficeTextFromZip(arrayBuffer, ext) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Find End of Central Directory signature (0x06054b50)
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
    const matchedEntries = [];

    let ptr = cdOffset;
    for (let i = 0; i < totalEntries && ptr + 46 <= bytes.length; i += 1) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      const wantDocx = ext === 'docx' && /^word\/(?:document|header\d*|footer\d*)\.xml$/i.test(entryName);
      const wantPptx = ext === 'pptx' && /^ppt\/slides\/slide(\d+)\.xml$/i.test(entryName);
      if (!wantDocx && !wantPptx) continue;

      const orderMatch = entryName.match(/(\d+)\.xml$/);
      matchedEntries.push({
        name: entryName,
        order: orderMatch ? Number(orderMatch[1]) : 0,
        method,
        compSize,
        localHeaderOffset
      });
    }

    if (matchedEntries.length === 0) {
      throw new Error(`Tidak ditemukan konten teks di dalam file .${ext}.`);
    }

    matchedEntries.sort((a, b) => {
      if (a.name === 'word/document.xml') return -1;
      if (b.name === 'word/document.xml') return 1;
      return a.order - b.order;
    });

    const parts = [];
    for (const entry of matchedEntries) {
      const lh = entry.localHeaderOffset;
      if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) continue;
      const lhNameLen = view.getUint16(lh + 26, true);
      const lhExtraLen = view.getUint16(lh + 28, true);
      const dataStart = lh + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + entry.compSize;
      if (dataEnd > bytes.length) continue;

      const slice = bytes.subarray(dataStart, dataEnd);
      let rawBytes;
      if (entry.method === 0) {
        rawBytes = slice;
      } else if (entry.method === 8) {
        rawBytes = await inflateRawBytes(slice);
      } else {
        continue;
      }

      const xmlStr = decoder.decode(rawBytes);
      const text = stripOfficeXmlToText(xmlStr);
      if (text) {
        if (ext === 'pptx' && entry.order > 0) {
          parts.push(`[Slide ${entry.order}]\n${text}`);
        } else {
          parts.push(text);
        }
      }
    }

    return parts.join('\n\n').trim();
  }

  function normalizeAiContext(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const files = Array.isArray(src.files)
      ? src.files
          .filter((f) => f && typeof f === 'object' && f.name)
          .map((f, idx) => ({
            id: String(f.id || `ctx_${idx}_${Date.now()}`),
            name: String(f.name).slice(0, 180),
            mimeType: String(f.mimeType || 'application/octet-stream'),
            size: Math.max(0, Number(f.size) || 0),
            kind: f.kind === 'binary' ? 'binary' : 'text',
            textContent: f.kind === 'binary' ? '' : String(f.textContent || '').slice(0, MAX_CONTEXT_TEXT_CHARS),
            base64Data: f.kind === 'binary' ? String(f.base64Data || '') : ''
          }))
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

  function getBinaryContextAttachments(contextData) {
    const ctx = normalizeAiContext(contextData);
    if (!ctx.enabled) return [];
    return ctx.files
      .filter((f) => f.kind === 'binary' && f.base64Data)
      .map((f) => ({
        name: f.name,
        mimeType: f.mimeType || 'application/pdf',
        size: f.size,
        base64Data: f.base64Data
      }));
  }

  function buildContextPromptSection(contextData) {
    const ctx = normalizeAiContext(contextData);
    if (!ctx.enabled) return '';

    const blocks = [];
    if (ctx.text.trim()) {
      blocks.push(`[Catatan / Materi Tambahan]\n${ctx.text.trim()}`);
    }

    const textFiles = ctx.files.filter((f) => f.kind === 'text' && f.textContent.trim());
    for (const f of textFiles) {
      blocks.push(`[Dokumen Materi: ${f.name}]\n${f.textContent.trim()}`);
    }

    const binaryFiles = ctx.files.filter((f) => f.kind === 'binary' && f.base64Data);
    if (binaryFiles.length > 0) {
      const names = binaryFiles.map((f) => `- ${f.name} (${f.mimeType})`).join('\n');
      blocks.push(`[File Lampiran Materi Terlampir]\n${names}`);
    }

    if (blocks.length === 0) return '';

    return [
      '=== KONTEKS / MATERI REFERENSI KULIAH ===',
      'Gunakan materi referensi di bawah ini (beserta file lampiran PDF/gambar jika ada) sebagai acuan utama saat menjawab soal kuis.',
      '',
      blocks.join('\n\n'),
      '=== AKHIR KONTEKS REFERENSI ==='
    ].join('\n');
  }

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
    geminiWebNewChat: true,
    geminiWebMinimizedPopup: true,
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
      geminiWebNewChat:
        typeof src.geminiWebNewChat === 'boolean'
          ? src.geminiWebNewChat
          : DEFAULT_AI_CONFIG.geminiWebNewChat,
      geminiWebMinimizedPopup:
        typeof src.geminiWebMinimizedPopup === 'boolean'
          ? src.geminiWebMinimizedPopup
          : DEFAULT_AI_CONFIG.geminiWebMinimizedPopup,
      geminiWebAutoClose:
        typeof src.geminiWebAutoClose === 'boolean'
          ? src.geminiWebAutoClose
          : DEFAULT_AI_CONFIG.geminiWebAutoClose,
      geminiWebTimeoutSec: Math.round(
        clampNumber(src.geminiWebTimeoutSec, 30, 600, DEFAULT_AI_CONFIG.geminiWebTimeoutSec)
      ),
      geminiWebFocusTab:
        typeof src.geminiWebFocusTab === 'boolean'
          ? src.geminiWebFocusTab
          : DEFAULT_AI_CONFIG.geminiWebFocusTab,
      autoFillAfterSolve:
        typeof src.autoFillAfterSolve === 'boolean'
          ? src.autoFillAfterSolve
          : DEFAULT_AI_CONFIG.autoFillAfterSolve
    };
  }

  function buildQuizSolvePrompt(scanData, parserUtils, contextData = null) {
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

    const contextSection = buildContextPromptSection(contextData);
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
    const contextAttachments = getBinaryContextAttachments(contextData);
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

  function formatPureJsonAnswers(parsedResult) {
    if (!parsedResult || !parsedResult.ok || !parsedResult.answers || parsedResult.count <= 0) {
      return '';
    }
    return JSON.stringify({ answers: parsedResult.answers }, null, 2);
  }

  const api = {
    PROVIDERS,
    PROVIDER_LABELS,
    DEFAULT_GEMINI_MODELS,
    DEFAULT_AGY_MODELS,
    DEFAULT_AI_CONFIG,
    DEFAULT_AI_CONTEXT,
    MAX_CONTEXT_FILE_BYTES,
    MAX_CONTEXT_TOTAL_BYTES,
    TEXT_FILE_EXTENSIONS,
    BINARY_MIME_BY_EXT,
    getFileExtension,
    extractOfficeTextFromZip,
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
    formatPureJsonAnswers
  };

  root.EldiruAiClient = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
