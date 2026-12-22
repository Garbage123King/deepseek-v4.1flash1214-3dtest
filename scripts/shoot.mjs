/**
 * Playwright capture harness for Verdant Echo.
 * Serves the standalone dist/index.html, launches headless Chrome with WebGPU enabled,
 * visits a set of camera shots and stores screenshots + renderer telemetry in ./shots.
 *
 * Usage: node scripts/shoot.mjs --prefix=v1 --shots=hero,vista,bank,underwater,canopy --quality=high --ui=0
 */
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

function arg(name, def) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
}
const prefix = arg('prefix', 'v1');
const shots = arg('shots', 'hero,vista,bank,underwater,canopy').split(',').filter(Boolean);
const quality = arg('quality', 'high');
const cleanUi = arg('ui', '0') === '0';
const width = parseInt(arg('w', '1600'), 10);
const height = parseInt(arg('h', '900'), 10);
const settle = parseInt(arg('settle', '1100'), 10);
const paramsJson = arg('params', '');
const port = parseInt(arg('port', '4173'), 10);
const extraPath = arg('path', '');
const outDir = resolve(root, 'shots');
mkdirSync(outDir, { recursive: true });

const chromePath = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => existsSync(p));

const html = readFileSync(resolve(root, 'dist/index.html'));
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/' || u.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  } else {
    res.writeHead(404);
    res.end('not found');
  }
});
await new Promise((r) => server.listen(port, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu', '--disable-dev-shm-usage'],
});

const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => {
  const t = m.type();
  if (t === 'error' || t === 'warning' || m.text().includes('[Verdant]')) {
    logs.push(`[${t}] ${m.text()}`);
  }
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack || ''}`));

const query = new URLSearchParams({ quality, shot: '1', auto: '0', ui: cleanUi ? '0' : '1', ...(extraPath ? Object.fromEntries(new URLSearchParams(extraPath)) : {}) });
const targetUrl = `http://127.0.0.1:${port}/?${query.toString()}`;
console.log('Opening', targetUrl);
const t0 = Date.now();
await page.goto(targetUrl, { waitUntil: 'load', timeout: 60000 });

let ready = false;
try {
  await page.waitForFunction(() => window.__forest && window.__forest.ready === true, null, { timeout: 180000 });
  ready = true;
} catch (e) {
  logs.push('[harness] ready timeout: ' + e.message.slice(0, 200));
}
console.log(`ready=${ready} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (!ready) {
  try {
    const fatal = await page.evaluate(() => document.getElementById('fatal-msg')?.textContent || document.body.innerText.slice(0, 800));
    logs.push('[fatal] ' + fatal);
  } catch {}
}

const results = [];
if (ready) {
  if (paramsJson) {
    try {
      const parsed = JSON.parse(paramsJson);
      await page.evaluate((p) => window.__forest.setParams(p), parsed);
    } catch (e) {
      logs.push('[harness] bad --params JSON: ' + e.message);
    }
  }
  // let the first frames settle & shader pipelines compile
  await page.waitForTimeout(900);
  for (const shot of shots) {
    const before = Date.now();
    await page.evaluate((id) => window.__forest.setPreset(id, true), shot);
    await page.waitForTimeout(settle);
    const state = await page.evaluate(() => window.__forest.state());
    const file = resolve(outDir, `${prefix}_${shot}.png`);
    await page.screenshot({ path: file, type: 'png' });
    results.push({ shot, file, state });
    console.log(`shot ${shot}: ${Date.now() - before}ms  fps=${state.fps} avg=${state.avgFps} tris=${(state.triangles / 1e6).toFixed(2)}M calls=${state.drawCalls} uw=${state.underwater}`);
  }
  // capture UI state separately if requested
  if (arg('uishot', '0') === '1') {
    await page.evaluate(() => {
      document.body.classList.remove('clean-ui', 'ui-hidden');
      document.getElementById('gui-panel')?.classList.remove('hidden');
    });
    await page.waitForTimeout(500);
    const file = resolve(outDir, `${prefix}_ui.png`);
    await page.screenshot({ path: file, type: 'png' });
    results.push({ shot: 'ui', file, state: await page.evaluate(() => window.__forest.state()) });
    console.log('shot ui saved');
  }
}

const summary = { when: new Date().toISOString(), targetUrl, ready, readySeconds: +((Date.now() - t0) / 1000).toFixed(2), results, logs };
writeFileSync(resolve(outDir, `${prefix}_report.json`), JSON.stringify(summary, null, 2));
if (logs.length) {
  console.log('--- logs ---');
  for (const l of logs.slice(0, 40)) console.log(l.slice(0, 1200));
}
await browser.close();
server.close();
process.exit(ready ? 0 : 2);
