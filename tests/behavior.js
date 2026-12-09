'use strict';
// 挙動の記録：サイトを決まった手順で操作し、画面・地図・保存データの様子を JSON に書き出す。
// リファクタリングの前後で出力が同じなら、見た目・動作・保存データは変わっていない。
//   node tests/behavior.js <サイトのフォルダ> <出力.json>
// 乱数は種を固定し、時計は Playwright の偽の時計で進めるので、毎回同じ結果になる。
// 外部（Google Fonts・Wikimedia の画像）への通信は止める（結果を通信状況に左右させないため）。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('playwright');

const root = path.resolve(process.argv[2] || '.');
const outFile = process.argv[3] || 'behavior.json';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ico': 'image/x-icon' };

function serve() {
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(p.endsWith(path.sep) ? path.join(p, 'index.html') : p, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// 種を固定した乱数と、最初に入れておく localStorage
const initScript = ({ seed, storage }) => {
  let s = seed >>> 0;
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  if (!sessionStorage.getItem('__seeded')) {
    sessionStorage.setItem('__seeded', '1');
    localStorage.clear();
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
  }
};

async function snapshot(page, label) {
  return page.evaluate((label) => {
    const $ = (id) => document.getElementById(id);
    const ls = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
    const card = document.querySelector('.explain-card');
    const hidden = (id) => $(id).hidden;
    return {
      label,
      map: $('map').toDataURL(),
      app: $('app').innerHTML,
      explainHidden: hidden('explain'),
      explain: $('explain').hidden ? null : {
        style: card.getAttribute('style'), cls: card.className,
        head: document.querySelector('.explain-head').innerHTML,
        body: document.querySelector('.explain-body').innerHTML,
        leader: $('leader').innerHTML,
      },
      labels: $('target-labels').innerHTML,
      rankup: { hidden: hidden('rankup'), html: $('rankup').innerHTML, cls: $('rankup').className },
      combo: { hidden: hidden('combo'), cls: $('combo').className, html: $('combo').innerHTML },
      flash: { hidden: hidden('combo-flash'), cls: $('combo-flash').className },
      bgm: typeof Sound !== 'undefined' && Sound.bgmInfo ? (({ song, target }) => ({ song, target }))(Sound.bgmInfo()) : null,
      ls,
    };
  }, label);
}

// 今の問題の正解（または不正解）の選択肢を押す
async function answer(page, correct) {
  await page.evaluate(async (correct) => {
    const qs = window.__qs || (window.__qs = await (await fetch('data/questions.json')).json());
    const text = document.getElementById('question').textContent;
    const q = qs.find((x) => x.question === text);
    if (!q) throw new Error('question not found: ' + text);
    const btns = [...document.querySelectorAll('#choices button')];
    const b = btns.find((x) => (x.dataset.value === q.answer) === correct);
    b.click();
  }, correct);
}

async function scenario(browser, server, name, { viewport, storage, steps }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await ctx.addInitScript(initScript, { seed: 12345, storage });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.clock.install({ time: new Date('2026-12-09T03:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-09T03:00:01Z'));   // 時計を止め、runFor でだけ進める
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.waitForFunction(() => document.querySelectorAll('#choices button').length > 0);
  const shots = [];
  const tick = (ms) => page.clock.runFor(ms);
  await tick(8000);   // 問題文のタイプを終わらせる
  shots.push(await snapshot(page, 'loaded'));
  for (const st of steps) {
    if (st === 'ok' || st === 'ng') {
      await answer(page, st === 'ok');
      await tick(300); shots.push(await snapshot(page, `${st}-300ms`));
      await tick(1200); shots.push(await snapshot(page, `${st}-1500ms`));
      await page.click('#next');
      await tick(8000);
    } else if (st === 'stats') { await page.click('#stats-toggle'); await tick(100); }
    else if (st === 'reset') { await page.click('#reset'); await tick(100); shots.push(await snapshot(page, 'reset-confirm')); await page.click('#reset-yes'); await tick(100); }
    else if (st === 'bgm') { await page.click('#bgm-toggle'); await tick(500); }
    else if (st === 'se') { await page.click('#se-toggle'); await tick(100); }
    else if (st === 'vol') {
      await page.click('#vol-toggle'); await tick(50);
      await page.fill('#bgm-vol', '8'); await page.fill('#se-vol', '2'); await tick(50);
      await page.keyboard.press('Escape'); await tick(50);
    } else if (st === 'keys') {
      await page.keyboard.press('1'); await tick(400); await page.keyboard.press('Enter'); await tick(200);
      shots.push(await snapshot(page, 'keys'));
      await page.keyboard.press('Enter'); await tick(8000);
    } else if (st === 'resize') { await page.setViewportSize({ width: viewport.height, height: viewport.width }); await tick(1000); }
    else if (st === 'reload') {
      await page.reload(); await page.waitForFunction(() => document.querySelectorAll('#choices button').length > 0); await tick(8000);
    } else if (st === 'bgmlong') { await tick(5 * 60 * 1000); }
    shots.push(await snapshot(page, `after-${st}`));
  }
  await ctx.close();
  // 地図の画像は長いのでハッシュにする
  for (const s of shots) s.map = sha(s.map);
  return { name, viewport, errors, shots };
}

const OLD = {
  // ポイント導入前の記録・音量導入前の音設定・連続正解のキー無し・壊れた値が混ざった点灯
  'geoq-jp-score': JSON.stringify({ correct: 3, answered: 5 }),
  'geoq-jp-lit': JSON.stringify([13, 1, 'x', 99, 27, 1.5]),
  'geoq-jp-sound': JSON.stringify({ bgm: false, se: true }),
};
const CURRENT = {
  'geoq-jp-score': JSON.stringify({ correct: 40, answered: 52, points: 4900 }),
  'geoq-jp-lit': JSON.stringify([1, 2, 13, 26, 47]),
  'geoq-jp-sound': JSON.stringify({ bgm: true, se: true, bgmVol: 3, seVol: 7 }),
  'geoq-jp-combo': JSON.stringify({ streak: 2, best: 6 }),
};
const BROKEN = {
  'geoq-jp-score': '{not json', 'geoq-jp-lit': '"oops"', 'geoq-jp-sound': 'null', 'geoq-jp-combo': JSON.stringify({ streak: -1, best: 'x' }),
};
const STREAK = Array(11).fill('ok');

(async () => {
  const server = await serve();
  const browser = await chromium.launch();
  const out = [];
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    const v = `${viewport.width}x${viewport.height}`;
    out.push(await scenario(browser, server, `fresh-${v}`, { viewport, storage: {}, steps: ['ok', 'ng', 'stats', 'keys', ...STREAK, 'resize', 'reset', 'reload'] }));
    out.push(await scenario(browser, server, `old-${v}`, { viewport, storage: OLD, steps: ['ok', 'reload', 'bgm', 'se', 'vol', 'reload'] }));
    out.push(await scenario(browser, server, `current-${v}`, { viewport, storage: CURRENT, steps: ['ok', 'ok', 'ng', 'bgm', 'bgmlong', 'reload'] }));
    out.push(await scenario(browser, server, `broken-${v}`, { viewport, storage: BROKEN, steps: ['ok', 'reload'] }));
  }
  await browser.close();
  server.close();
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  const errs = out.flatMap((s) => s.errors.map((e) => `${s.name}: ${e}`));
  console.log(`${out.length} scenarios, ${out.reduce((n, s) => n + s.shots.length, 0)} snapshots, ${errs.length} errors`);
  errs.forEach((e) => console.log('  ' + e));
})().catch((e) => { console.error(e); process.exit(1); });
