#!/usr/bin/env node
/**
 * Local Loopback HTTP Bridge for Qweaz -> Antigravity CLI (agy).
 * Listens ONLY on 127.0.0.1 (default port 48321) with zero external dependencies.
 *
 * Endpoints:
 *   GET  /health  -> Verify bridge & agy CLI availability
 *   GET  /models  -> List available models from `agy models`
 *   POST /solve   -> Pipe prompt via stdin to `agy --disable-slash-commands --output-format json`
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AiClient = require(path.resolve(__dirname, '..', 'lib', 'ai-client.js'));

const HOST = '127.0.0.1';
const DEFAULT_PORT = Number(process.env.QWEAZ_BRIDGE_PORT || 48321);
const AGY_BIN = process.env.AGY_BIN || 'agy';
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MODEL_CACHE_TTL_MS = 60_000;

function sanitizeAttachmentName(rawName, idx) {
  const base = path.basename(String(rawName || `materi_${idx + 1}.bin`))
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || `materi_${idx + 1}.bin`;
}

function stageAttachmentsToTempDir(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return { tempDir: null, stagedPaths: [] };
  }
  const valid = attachments.filter((a) => a && typeof a.base64Data === 'string' && a.base64Data.trim());
  if (valid.length === 0) {
    return { tempDir: null, stagedPaths: [] };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qweaz-ctx-'));
  const stagedPaths = [];
  valid.forEach((att, idx) => {
    const safeName = `${idx + 1}_${sanitizeAttachmentName(att.name, idx)}`;
    const fullPath = path.join(tempDir, safeName);
    const cleanB64 = att.base64Data.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    fs.writeFileSync(fullPath, Buffer.from(cleanB64, 'base64'));
    stagedPaths.push(fullPath);
  });
  return { tempDir, stagedPaths };
}

let modelsCache = {
  fetchedAt: 0,
  models: []
};

function getCorsHeaders(req) {
  const origin = String(req.headers.origin || '');
  const allowed =
    !origin ||
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('moz-extension://') ||
    origin.startsWith('http://127.0.0.1') ||
    origin.startsWith('http://localhost');

  return {
    'Access-Control-Allow-Origin': allowed ? (origin || '*') : 'null',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  };
}

function sendJson(req, res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...getCorsHeaders(req)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload terlalu besar (maksimal 8 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw.trim() ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error(`Body JSON tidak valid: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function spawnAgy(args, { stdinText = '', timeoutMs = 180_000, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(AGY_BIN, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(result);
    };

    const killChild = () => {
      try {
        child.kill('SIGTERM');
      } catch (_) {
        // Ignore already exited child
      }
    };

    const onAbort = () => {
      killChild();
      finish(new Error('Permintaan ke AGY CLI dibatalkan.'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            killChild();
            finish(new Error(`AGY CLI melewati batas waktu (${Math.round(timeoutMs / 1000)} detik).`));
          }, timeoutMs)
        : null;

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (err.code === 'ENOENT') {
        finish(new Error(`Perintah "${AGY_BIN}" tidak ditemukan di PATH. Pastikan Antigravity CLI sudah terpasang.`));
        return;
      }
      finish(err);
    });

    child.on('close', (code) => {
      if (code !== 0) {
        const detail = (stderr || stdout || '').trim().slice(0, 500);
        finish(new Error(`AGY CLI keluar dengan kode ${code}${detail ? `: ${detail}` : ''}`));
        return;
      }
      finish(null, { stdout, stderr, code });
    });

    if (stdinText) {
      child.stdin.write(stdinText, 'utf8');
    }
    child.stdin.end();
  });
}

async function fetchAgyModels(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && modelsCache.models.length > 0 && now - modelsCache.fetchedAt < MODEL_CACHE_TTL_MS) {
    return modelsCache.models;
  }

  const res = await spawnAgy(['models'], { timeoutMs: 45_000 });
  const models = AiClient.parseAgyModelsOutput(res.stdout);
  modelsCache = { fetchedAt: Date.now(), models };
  return models;
}

export function createBridgeServer() {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${HOST}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, getCorsHeaders(req));
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      try {
        await spawnAgy(['--help'], { timeoutMs: 8000 });
        sendJson(req, res, 200, {
          ok: true,
          service: 'qweaz-agy-bridge',
          version: '1.1.0',
          streaming: true,
          agyBin: AGY_BIN,
          nodeVersion: process.version
        });
      } catch (err) {
        sendJson(req, res, 500, {
          ok: false,
          service: 'qweaz-agy-bridge',
          error: err?.message || 'AGY CLI tidak tersedia.'
        });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/models') {
      try {
        const forceRefresh = reqUrl.searchParams.get('refresh') === '1';
        const models = await fetchAgyModels(forceRefresh);
        sendJson(req, res, 200, { ok: true, models });
      } catch (err) {
        sendJson(req, res, 500, {
          ok: false,
          error: err?.message || 'Gagal mengambil daftar model dari AGY CLI.'
        });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/solve') {
      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      });

      let stagedTempDir = null;
      try {
        const body = await readJsonBody(req);
        let prompt = String(body?.prompt || '').trim();
        if (!prompt) {
          sendJson(req, res, 400, { ok: false, error: 'Prompt tidak boleh kosong.' });
          return;
        }

        const model = String(body?.model || '').trim();
        const timeoutSec = Math.min(600, Math.max(30, Number(body?.timeoutSec) || 180));
        const wantStream = Boolean(body?.stream);
        const args = [
          '--disable-slash-commands',
          '--output-format',
          wantStream ? 'stream-json' : 'json',
          '--print-timeout',
          `${timeoutSec}s`
        ];

        const { tempDir, stagedPaths } = stageAttachmentsToTempDir(body?.attachments);
        stagedTempDir = tempDir;
        if (tempDir && stagedPaths.length > 0) {
          args.push('--add-dir', tempDir);
          const fileList = stagedPaths.map((p) => `- ${p}`).join('\n');
          prompt = [
            'BACA TERLEBIH DAHULU FILE MATERI REFERENSI BERIKUT MENGGUNAKAN TOOL BACA FILE SEBELUM MENJAWAB SOAL:',
            fileList,
            '',
            prompt
          ].join('\n');
        }

        if (model) {
          args.push('--model', model);
        }

        const startedAt = Date.now();
        console.log(
          `[Qweaz AGY Bridge] /solve mulai (model=${model || 'default'}, stream=${wantStream}, attachments=${stagedPaths.length})`
        );

        if (!wantStream) {
          const runRes = await spawnAgy(args, {
            stdinText: prompt,
            timeoutMs: (timeoutSec + 20) * 1000,
            signal: controller.signal
          });

          const parsed = AiClient.parseAgyJsonOutput(runRes.stdout);
          console.log(
            `[Qweaz AGY Bridge] /solve selesai (${parsed.durationSeconds || ((Date.now() - startedAt) / 1000).toFixed(1)}d)`
          );
          sendJson(req, res, 200, {
            ok: true,
            text: parsed.text,
            model: model || 'default',
            conversationId: parsed.conversationId,
            durationSeconds: parsed.durationSeconds || Number(((Date.now() - startedAt) / 1000).toFixed(2)),
            usage: parsed.usage
          });
          return;
        }

        // Live NDJSON streaming response so the extension shows PID, session, stage, and elapsed timer
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Transfer-Encoding': 'chunked',
          Connection: 'keep-alive',
          ...getCorsHeaders(req)
        });

        const emit = (payload) => {
          if (!res.writableEnded) {
            try {
              res.write(`${JSON.stringify(payload)}\n`);
            } catch (_) {
              // ignore broken pipe
            }
          }
        };

        const elapsed = () => Number(((Date.now() - startedAt) / 1000).toFixed(1));
        emit({
          type: 'progress',
          stage: 'prepare',
          elapsedSeconds: elapsed(),
          statusText:
            stagedPaths.length > 0
              ? `Menyiapkan ${stagedPaths.length} file materi untuk AGY CLI...`
              : `Menjalankan AGY CLI (${model || 'default'})...`,
          log:
            stagedPaths.length > 0
              ? `Bridge siap (${stagedPaths.length} file materi terlampir)`
              : `Bridge memulai proses AGY CLI (${model || 'default'})`
        });

        await new Promise((resolveStream) => {
          let settled = false;
          let rawStdout = '';
          let rawStderr = '';
          let lineBuf = '';
          let finalResult = null;
          let streamedText = '';
          let conversationId = '';
          let currentStage = 'spawned';
          let currentStatus = `AGY CLI berjalan (${model || 'default'})...`;

          const child = spawn(AGY_BIN, args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true
          });

          const pid = child.pid || null;
          currentStatus = pid
            ? `AGY CLI aktif (PID ${pid}) — menghubungkan sesi...`
            : 'AGY CLI aktif — menghubungkan sesi...';
          emit({
            type: 'progress',
            stage: 'spawned',
            pid,
            elapsedSeconds: elapsed(),
            statusText: currentStatus,
            log: pid ? `Proses agy.exe berjalan (PID ${pid})` : 'Proses agy.exe dimulai'
          });

          const killChild = () => {
            try {
              child.kill('SIGTERM');
            } catch (_) {
              // ignore
            }
          };

          const heartbeat = setInterval(() => {
            emit({
              type: 'heartbeat',
              stage: currentStage,
              pid,
              conversationId,
              elapsedSeconds: elapsed(),
              statusText: currentStatus
            });
          }, 1000);

          const finishStream = (errObj = null, doneObj = null) => {
            if (settled) return;
            settled = true;
            clearInterval(heartbeat);
            clearTimeout(hardTimer);
            controller.signal.removeEventListener('abort', onAbort);
            if (doneObj) {
              emit({ type: 'done', ...doneObj });
            } else if (errObj) {
              emit({ type: 'error', ok: false, error: errObj.message || 'Gagal menjalankan AGY CLI.' });
            }
            if (!res.writableEnded) {
              res.end();
            }
            resolveStream();
          };

          const onAbort = () => {
            killChild();
            finishStream(new Error('Proses AGY CLI dibatalkan.'));
          };

          if (controller.signal.aborted) {
            onAbort();
            return;
          }
          controller.signal.addEventListener('abort', onAbort, { once: true });

          const hardTimer = setTimeout(() => {
            killChild();
            finishStream(new Error(`AGY CLI melewati batas waktu (${timeoutSec} detik).`));
          }, (timeoutSec + 20) * 1000);

          const handleNdjsonLine = (line) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            let ev = null;
            try {
              ev = JSON.parse(trimmed);
            } catch (_) {
              return;
            }
            if (!ev || typeof ev !== 'object') return;

            const evType = String(ev.event || ev.type || '').toLowerCase();
            if (ev.conversation_id && !conversationId) {
              conversationId = String(ev.conversation_id);
            }

            if (evType === 'init') {
              currentStage = 'thinking';
              const shortId = conversationId ? conversationId.slice(0, 8) : '';
              currentStatus = `Sesi AGY terhubung${shortId ? ` (${shortId})` : ''} — model menganalisis soal...`;
              emit({
                type: 'progress',
                stage: 'thinking',
                pid,
                conversationId,
                elapsedSeconds: elapsed(),
                statusText: currentStatus,
                log: `Sesi aktif${shortId ? ` #${shortId}` : ''} (${model || 'default'})`
              });
              return;
            }

            if (evType === 'result' && ev.result) {
              finalResult = ev.result;
              if (ev.result.conversation_id) {
                conversationId = String(ev.result.conversation_id);
              }
              return;
            }

            // Detect tool activity (reading staged course materials) or streamed assistant text
            const toolName =
              ev.tool_name ||
              ev.tool?.name ||
              ev.tool_call?.name ||
              ev.message?.tool_name ||
              '';
            if (toolName) {
              currentStage = 'tool';
              const friendly = /read|view/i.test(String(toolName))
                ? 'AGY CLI membaca file materi referensi...'
                : `AGY CLI menjalankan tool ${toolName}...`;
              currentStatus = friendly;
              emit({
                type: 'progress',
                stage: 'tool',
                pid,
                conversationId,
                elapsedSeconds: elapsed(),
                statusText: friendly,
                log: friendly
              });
              return;
            }

            const deltaText =
              (typeof ev.delta === 'string' ? ev.delta : ev.delta?.text) ||
              (typeof ev.text === 'string' ? ev.text : '') ||
              (typeof ev.content === 'string' ? ev.content : '') ||
              (typeof ev.message?.content === 'string' ? ev.message.content : '');
            if (deltaText) {
              streamedText += deltaText;
              currentStage = 'writing';
              currentStatus = `AGY CLI menulis jawaban JSON (${streamedText.length} kar)...`;
              emit({
                type: 'progress',
                stage: 'writing',
                pid,
                conversationId,
                elapsedSeconds: elapsed(),
                statusText: currentStatus
              });
            }
          };

          child.stdout.on('data', (chunk) => {
            const str = chunk.toString('utf8');
            rawStdout += str;
            lineBuf += str;
            let nl = lineBuf.indexOf('\n');
            while (nl !== -1) {
              handleNdjsonLine(lineBuf.slice(0, nl));
              lineBuf = lineBuf.slice(nl + 1);
              nl = lineBuf.indexOf('\n');
            }
          });

          child.stderr.on('data', (chunk) => {
            const str = chunk.toString('utf8');
            rawStderr += str;
            const firstLine = str.trim().split('\n')[0]?.slice(0, 140);
            if (firstLine && !firstLine.startsWith('AGY_ERROR:')) {
              console.log(`[Qweaz AGY Bridge stderr] ${firstLine}`);
            }
          });

          child.on('error', (err) => {
            if (err.code === 'ENOENT') {
              finishStream(
                new Error(`Perintah "${AGY_BIN}" tidak ditemukan di PATH. Pastikan Antigravity CLI sudah terpasang.`)
              );
              return;
            }
            finishStream(err);
          });

          child.on('close', (code) => {
            if (lineBuf.trim()) {
              handleNdjsonLine(lineBuf);
            }
            const durationSeconds =
              Number(finalResult?.duration_seconds) || elapsed();

            if (finalResult && String(finalResult.status || '').toUpperCase() === 'ERROR') {
              const errMsg = finalResult.error || rawStderr.trim() || `AGY CLI gagal (kode ${code}).`;
              finishStream(new Error(errMsg));
              return;
            }

            if (code !== 0 && !finalResult?.response && !streamedText.trim()) {
              const detail = (rawStderr || rawStdout || '').trim().slice(0, 500);
              finishStream(new Error(`AGY CLI keluar dengan kode ${code}${detail ? `: ${detail}` : ''}`));
              return;
            }

            let text = String(finalResult?.response || streamedText || '').trim();
            if (!text && rawStdout.trim()) {
              try {
                text = AiClient.parseAgyJsonOutput(rawStdout).text;
              } catch (_) {
                text = '';
              }
            }

            if (!text) {
              finishStream(new Error('AGY CLI selesai tetapi tidak mengembalikan teks jawaban.'));
              return;
            }

            console.log(`[Qweaz AGY Bridge] /solve stream selesai (${durationSeconds}d, ${text.length} kar)`);
            finishStream(null, {
              ok: true,
              text,
              model: model || 'default',
              conversationId: conversationId || finalResult?.conversation_id || '',
              pid,
              durationSeconds,
              usage: finalResult?.usage || null
            });
          });

          child.stdin.write(prompt, 'utf8');
          child.stdin.end();
        });
      } catch (err) {
        if (!res.writableEnded) {
          sendJson(req, res, 500, {
            ok: false,
            error: err?.message || 'Gagal menjalankan AGY CLI.'
          });
        }
      } finally {
        if (stagedTempDir) {
          fs.rmSync(stagedTempDir, { recursive: true, force: true });
        }
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/shutdown') {
      const origin = String(req.headers.origin || '');
      const isTrusted =
        !origin ||
        origin.startsWith('chrome-extension://') ||
        origin.startsWith('moz-extension://') ||
        origin.startsWith('http://127.0.0.1') ||
        origin.startsWith('http://localhost');
      if (!isTrusted) {
        sendJson(req, res, 403, { ok: false, error: 'Origin tidak diizinkan.' });
        return;
      }
      sendJson(req, res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => {
        server.close(() => {
          if (isDirectRun) process.exit(0);
        });
      }, 80);
      return;
    }

    sendJson(req, res, 404, { ok: false, error: 'Endpoint tidak ditemukan.' });
  });
  return server;
}

function parsePortArg() {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const p = Number(process.argv[idx + 1]);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  }
  return DEFAULT_PORT;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const port = parsePortArg();
  const server = createBridgeServer();
  server.listen(port, HOST, () => {
    console.log(`[Qweaz AGY Bridge] Aktif di http://${HOST}:${port}`);
    console.log(`[Qweaz AGY Bridge] Binary AGY: ${AGY_BIN}`);
    console.log('[Qweaz AGY Bridge] Biarkan jendela ini terbuka saat memakai mode AGY CLI di ekstensi Qweaz.');
  });
}
