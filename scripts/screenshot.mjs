#!/usr/bin/env node
/**
 * Captures a screenshot at an exact viewport through the DevTools protocol (headless Chrome enforces a minimum
 * window width, so phone-sized captures need device emulation).
 *
 *   CHROME=/path/to/chrome node scripts/screenshot.mjs <url> <out.png> [width] [height] [light|dark]
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out, width = '390', height = '844', scheme = 'light'] = process.argv.slice(2);
if (!url || !out) throw new Error('usage: screenshot.mjs <url> <out.png> [width] [height] [light|dark]');
const chromePath = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9334;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ari-shot-'))}`,
  'about:blank',
]);

try {
  let wsUrl;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      if (res.ok) wsUrl = (await res.json()).webSocketDebuggerUrl;
    } catch {
      await sleep(200);
    }
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) pending.get(m.id)?.(m);
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      pending.set(++id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const w = Number(width);
  const h = Number(height);
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 600 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await send('Page.navigate', { url });
  await sleep(1500);
  const overflow = await send('Runtime.evaluate', {
    expression: 'document.documentElement.scrollWidth - document.documentElement.clientWidth',
    returnByValue: true,
  });
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log(JSON.stringify({ out, horizontalOverflowPx: overflow.result.result.value }));
  ws.close();
} finally {
  chrome.kill();
}
