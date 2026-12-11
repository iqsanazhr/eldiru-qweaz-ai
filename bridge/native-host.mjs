#!/usr/bin/env node
/**
 * Chrome / Edge Native Messaging Host for Qweaz AGY CLI Bridge.
 * Protocol: 4-byte little-endian uint32 length header + UTF-8 JSON payload on stdin/stdout.
 * Allows the Qweaz popup to start, check, or stop bridge/agy-bridge.mjs in the background.
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = path.join(__dirname, 'agy-bridge.mjs');
const DEFAULT_PORT = 48321;

function sendNativeMessage(obj) {
  const jsonBuf = Buffer.from(JSON.stringify(obj), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(jsonBuf.length, 0);
  process.stdout.write(Buffer.concat([lenBuf, jsonBuf]));
}

function readSingleNativeMessage() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalLen = 0;
    let expectedLen = null;

    const onData = (chunk) => {
      chunks.push(chunk);
      totalLen += chunk.length;

      if (expectedLen === null && totalLen >= 4) {
        const header = Buffer.concat(chunks, totalLen);
        expectedLen = header.readUInt32LE(0);
        if (expectedLen > 1024 * 1024) {
          cleanup();
          reject(new Error('Pesan Native Messaging terlalu besar.'));
          return;
        }
      }

      if (expectedLen !== null && totalLen >= 4 + expectedLen) {
        const full = Buffer.concat(chunks, totalLen);
        const body = full.subarray(4, 4 + expectedLen).toString('utf8');
        cleanup();
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(new Error(`JSON Native Messaging tidak valid: ${err.message}`));
        }
      }
    };

    const onEnd = () => {
      cleanup();
      reject(new Error('Stream Native Messaging berakhir sebelum pesan lengkap.'));
    };

    const onError = (err) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      process.stdin.off('data', onData);
      process.stdin.off('end', onEnd);
      process.stdin.off('error', onError);
    };

    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizePort(rawPort) {
  const p = Number(rawPort);
  if (Number.isInteger(p) && p >= 1024 && p <= 65535) return p;
  return DEFAULT_PORT;
}

async function checkHealth(port, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(res.ok && data?.ok), status: res.status, data };
  } catch (_) {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function startBridge(port) {
  const existing = await checkHealth(port, 1200);
  if (existing.ok) {
    return {
      ok: true,
      running: true,
      alreadyRunning: true,
      port,
      health: existing.data
    };
  }

  const child = spawn(process.execPath, [BRIDGE_SCRIPT, '--port', String(port)], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore'
  });
  child.unref();

  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    await sleep(250);
    const probe = await checkHealth(port, 1500);
    if (probe.ok) {
      return {
        ok: true,
        running: true,
        started: true,
        pid: child.pid || null,
        port,
        health: probe.data
      };
    }
  }

  return {
    ok: false,
    running: false,
    port,
    error: `Bridge gagal merespons di 127.0.0.1:${port} dalam 9 detik.`
  };
}

async function stopBridge(port) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    await fetch(`http://127.0.0.1:${port}/shutdown`, {
      method: 'POST',
      signal: controller.signal
    });
  } catch (_) {
    // Bridge may already be stopped
  } finally {
    clearTimeout(timer);
  }

  await sleep(250);
  const after = await checkHealth(port, 1000);
  return {
    ok: !after.ok,
    running: after.ok,
    stopped: !after.ok,
    port,
    error: after.ok ? `Bridge di port ${port} masih berjalan.` : ''
  };
}

async function main() {
  try {
    const msg = await readSingleNativeMessage();
    const action = String(msg?.action || 'status').toLowerCase();
    const port = normalizePort(msg?.port);

    if (action === 'start') {
      sendNativeMessage(await startBridge(port));
    } else if (action === 'stop') {
      sendNativeMessage(await stopBridge(port));
    } else {
      const probe = await checkHealth(port, 1500);
      sendNativeMessage({
        ok: true,
        running: probe.ok,
        port,
        health: probe.data
      });
    }
  } catch (err) {
    sendNativeMessage({
      ok: false,
      error: err?.message || 'Native host gagal memproses permintaan.'
    });
  }
}

main();
