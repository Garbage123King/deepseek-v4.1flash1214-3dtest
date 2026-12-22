const { chromium } = require('playwright-core');
const http = require('http'); const fs = require('fs');
(async () => {
  const html = fs.readFileSync('dist/index.html');
  const srv = http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);});
  await new Promise(r=>srv.listen(4183,'127.0.0.1',r));
  const b = await chromium.launch({ executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe', headless:true, args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--enable-gpu'] });
  const p = await b.newPage({ viewport:{width:1600,height:900}, deviceScaleFactor:1 });
  const logs = []; let errs = 0;
  p.on('console', m => { if (m.type()==='error') { errs++; logs.push('[error] ' + m.text().slice(0,300)); } });
  p.on('pageerror', e => { errs++; logs.push('[pageerror] ' + e.message.slice(0,300)); });
  const url = 'http://127.0.0.1:4183/?shot=1&auto=0&quality=high&resolution=1';
  await p.goto(url, { waitUntil:'load' });
  await p.waitForFunction(() => window.__forest && window.__forest.ready === true, null, { timeout: 180000 });
  await p.waitForTimeout(800);
  const res = {};
  const st = () => p.evaluate(() => { const s = window.__forest.state(); return { preset: s.preset, cam: s.camera.map(v=>+v.toFixed(2)), tgt: s.target.map(v=>+v.toFixed(2)), uw: +s.underwater.toFixed(2), fps: s.fps }; });
  res.initial = await st();

  // 1. click bank preset
  await p.click('.preset-btn[data-preset="bank"]');
  await p.waitForTimeout(2900);
  res.bank = await st();
  res.bankActive = await p.evaluate(() => document.querySelector('.preset-btn.active')?.dataset.preset);
  res.modeTitle = await p.textContent('#mode-title');

  // 2. drag to orbit
  await p.mouse.move(700, 420); await p.mouse.down(); await p.mouse.move(820, 400, { steps: 8 }); await p.mouse.up();
  await p.waitForTimeout(500);
  res.afterDrag = await st();

  // 3. U toggles underwater preset
  await p.keyboard.press('u');
  await p.waitForTimeout(3600);
  res.underwater = await st();
  res.diveBadge = await p.evaluate(() => document.getElementById('dive-badge').classList.contains('show'));
  await p.waitForTimeout(600);
  await p.screenshot({ path: 'shots/final_ui_underwater.png' });
  await p.keyboard.press('u');
  await p.waitForTimeout(3200);
  res.backFromUnderwater = await st();
  res.diveBadgeOff = await p.evaluate(() => !document.getElementById('dive-badge').classList.contains('show'));

  // 4. hero + UI screenshot
  await p.evaluate(() => window.__forest.setPreset('hero', true));
  await p.waitForTimeout(900);
  await p.screenshot({ path: 'shots/final_ui_hero.png' });
  res.guiTitle = await p.evaluate(() => { const t = document.querySelector('.tp-rotv_t'); const b = document.querySelector('.tp-rotv_b'); return { text: t.textContent, tRect: t.getBoundingClientRect().toJSON(), bRect: b.getBoundingClientRect().toJSON(), overflow: getComputedStyle(b).overflow }; });

  // 5. cinema & panel toggles
  await p.keyboard.press('h'); await p.waitForTimeout(200);
  res.cinemaHidden = await p.evaluate(() => document.body.classList.contains('ui-hidden'));
  await p.keyboard.press('h');
  await p.keyboard.press('g'); await p.waitForTimeout(200);
  res.panelHidden = await p.evaluate(() => document.getElementById('gui-panel').classList.contains('hidden'));
  await p.keyboard.press('g');

  // 6. params API
  await p.evaluate(() => window.__forest.setParams({ sunIntensity: 8, rain: 1.1, exposure: 0.75, waveHeight: 1.4 }));
  await p.waitForTimeout(500);
  res.params = await p.evaluate(() => { const q = window.__forest.getParams(); return { sunIntensity: q.sunIntensity, rain: q.rain, exposure: q.exposure, waveHeight: q.waveHeight }; });
  await p.screenshot({ path: 'shots/final_ui_params.png' });

  // 7. reset via pane button (click last buttons)
  const btnTexts = await p.evaluate(() => Array.from(document.querySelectorAll('#gui-panel button')).map(b=>b.textContent.trim()).filter(Boolean));
  res.buttons = btnTexts.slice(0,12);

  // 8. tour
  await p.evaluate(() => window.__forest.setParams({ sunIntensity: 4.6, rain: 0.45, exposure: 0.95, waveHeight: 0.55 }));
  await p.evaluate(() => window.__forest.setPreset('bank', true));
  await p.click('#btn-tour');
  await p.waitForTimeout(500);
  res.tourPlaying = await p.evaluate(() => document.getElementById('btn-tour').classList.contains('playing'));
  res.tourStart = await st();
  await p.waitForTimeout(10500);
  res.tourAfter = await st();
  await p.click('#btn-tour');

  res.errors = errs; res.logs = logs.slice(0,10);
  fs.writeFileSync('shots/verify_report.json', JSON.stringify(res,null,2));
  console.log(JSON.stringify(res,null,2));
  await b.close(); srv.close();
})();
