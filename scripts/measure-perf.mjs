#!/usr/bin/env node
/**
 * Measures timeline rendering in a real (headless) Chrome via the DevTools protocol.
 *
 *   npm run build && npm run preview          # in one terminal
 *   CHROME=/path/to/chrome node scripts/measure-perf.mjs [url] [runs]
 *
 * For each mode (virtualized / every row rendered) it loads `?perf=1`, which opens the longest run (5,000 steps),
 * then jumps to its last step, and records both timings (React commit through the next paint). It then scrolls the
 * timeline 120 frames and records frame times. Prints medians as JSON.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:4173/';
const runs = Number(process.argv[3] ?? 5);
const chromePath = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--window-size=1440,900',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'ari-perf-'))}`,
  'about:blank',
]);

async function cdp() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      if (res.ok) return (await res.json()).webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('Chrome DevTools endpoint did not come up');
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const n = ++id;
      pending.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  return new Promise((resolve) => (ws.onopen = () => resolve({ send, close: () => ws.close() })));
}

const SCROLL = `new Promise((resolve) => {
  const el = document.querySelector('.tl-body');
  const times = [];
  let last = performance.now();
  let frames = 0;
  const tick = (now) => {
    times.push(now - last);
    last = now;
    el.scrollTop += 600;
    if (++frames < 120) requestAnimationFrame(tick);
    else {
      times.sort((a, b) => a - b);
      resolve({ p50: times[Math.floor(times.length * 0.5)], p95: times[Math.floor(times.length * 0.95)] });
    }
  };
  requestAnimationFrame(tick);
})`;

async function measure(page, query) {
  await page.send('Page.navigate', { url: `${base}?${query}#/` });
  for (let i = 0; i < 300; i++) {
    const r = await page.send('Runtime.evaluate', { expression: 'document.documentElement.dataset.perf || ""', returnByValue: true });
    const raw = r.result?.result?.value;
    if (raw && raw.includes('jumpToLastStep')) {
      const perf = JSON.parse(raw);
      const scroll = await page.send('Runtime.evaluate', { expression: SCROLL, awaitPromise: true, returnByValue: true });
      return { ...perf, scroll: scroll.result?.result?.value };
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for perf results (${query})`);
}

try {
  const page = await connect(await cdp());
  await page.send('Runtime.enable');
  const out = {};
  for (const [label, query] of [
    ['virtualized', 'perf=1'],
    ['allRows', 'perf=1&novirt=1'],
  ]) {
    const samples = [];
    for (let i = 0; i < runs; i++) samples.push(await measure(page, `${query}&n=${i}`));
    out[label] = {
      domRows: samples[0].domRows,
      openLongestRunMs: median(samples.map((s) => s.openLongestRun)),
      jumpToLastStepMs: median(samples.map((s) => s.jumpToLastStep)),
      scrollFrameP50Ms: median(samples.map((s) => s.scroll.p50)),
      scrollFrameP95Ms: median(samples.map((s) => s.scroll.p95)),
      samples: samples.length,
    };
  }
  console.log(JSON.stringify(out, null, 2));
  page.close();
} finally {
  chrome.kill();
}
