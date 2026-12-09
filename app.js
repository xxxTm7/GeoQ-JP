'use strict';

const QUESTIONS_URL = 'data/questions.json';
const STORAGE_KEY = 'geoq-jp-score';    // { correct, answered }（従来どおり）
const MAP_KEY = 'geoq-jp-lit';          // 点灯済み都道府県コードの配列
const TYPE_INTERVAL_MS = 60;            // 1文字あたりの表示間隔
const SVG_NS = 'http://www.w3.org/2000/svg';
const CELL = 44;                        // 地図の1マス（SVG座標）
const PAD = 3;                          // マス同士の隙間の半分

const el = {
  correct: document.getElementById('correct'),
  answered: document.getElementById('answered'),
  lit: document.getElementById('lit'),
  rate: document.getElementById('rate'),
  reset: document.getElementById('reset'),
  qno: document.getElementById('qno'),
  category: document.getElementById('category'),
  question: document.getElementById('question'),
  choices: document.getElementById('choices'),
  result: document.getElementById('result'),
  explanation: document.getElementById('explanation'),
  next: document.getElementById('next'),
  map: document.getElementById('map'),
  gauge: document.getElementById('gauge'),
  clock: document.getElementById('clock'),
};

let questions = [];
let deck = [];         // 出題順（全問出し切るまで重複しない）
let typingTimer = null;
let typingDone = null; // タイプ中断用のコールバック
let current = null;    // 表示中の問題
let answeredCurrent = false;
let shownCount = 0;

// ---- 記録（localStorage） ----
function loadScore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (s && Number.isInteger(s.correct) && Number.isInteger(s.answered)) return s;
  } catch (_) { /* 壊れたデータは無視 */ }
  return { correct: 0, answered: 0 };
}
function saveScore(s) { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); }

function loadLit() {
  try {
    const a = JSON.parse(localStorage.getItem(MAP_KEY));
    if (Array.isArray(a)) return new Set(a.filter((c) => Number.isInteger(c) && c >= 1 && c <= 47));
  } catch (_) { /* 壊れたデータは無視 */ }
  return new Set();
}
function saveLit(set) { localStorage.setItem(MAP_KEY, JSON.stringify([...set].sort((a, b) => a - b))); }

let score = loadScore();
let lit = loadLit();

// ---- ユーティリティ ----
function shuffle(arr) { // Fisher-Yates
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function svg(tag, attrs = {}, parent) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
// 角を1つ落とした四角形（HUDのタイル）
function chamfer(x, y, w, h, c = 7) {
  return `${x},${y} ${x + w - c},${y} ${x + w},${y + c} ${x + w},${y + h} ${x},${y + h}`;
}

// ---- 地図 ----
const prefNodes = new Map(); // code -> <g>
let reticleLayer = null;

function buildMap() {
  const cols = 14, rows = 13.6;
  const W = cols * CELL, H = rows * CELL;
  el.map.setAttribute('viewBox', `-6 -6 ${W + 12} ${H + 12}`);

  const defs = svg('defs', {}, el.map);
  const f = svg('filter', { id: 'glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
  svg('feGaussianBlur', { stdDeviation: '3', result: 'b' }, f);
  const m = svg('feMerge', {}, f);
  svg('feMergeNode', { in: 'b' }, m);
  svg('feMergeNode', { in: 'SourceGraphic' }, m);

  // 背景の方眼
  const grid = svg('g', { 'aria-hidden': 'true' }, el.map);
  for (let i = 0; i <= cols; i++) svg('line', { class: 'grid-line', x1: i * CELL, y1: 0, x2: i * CELL, y2: H }, grid);
  for (let j = 0; j <= Math.floor(rows); j++) svg('line', { class: 'grid-line', x1: 0, y1: j * CELL, x2: W, y2: j * CELL }, grid);

  // 沖縄の囲み（離れた位置に置いていることを示す）
  const oki = PREFECTURES.find((p) => p.code === 47);
  svg('rect', { class: 'okinawa-frame', x: oki.x * CELL - 4, y: oki.y * CELL - 4, width: CELL + 8, height: CELL + 8 }, el.map);

  for (const p of PREFECTURES) {
    const x = p.x * CELL + PAD, y = p.y * CELL + PAD;
    const w = (p.w || 1) * CELL - PAD * 2, h = (p.h || 1) * CELL - PAD * 2;
    const g = svg('g', { class: 'pref', 'data-code': p.code }, el.map);
    svg('title', {}, g).textContent = p.name;
    svg('polygon', { points: chamfer(x, y, w, h) }, g);
    const t = svg('text', { x: x + w / 2, y: y + h / 2 + 3 }, g);
    t.textContent = p.short;
    if (p.short.length >= 3 && !p.w) t.setAttribute('font-size', '9.5');
    const c = svg('text', { class: 'code', x: x + 3, y: y + 7 }, g);
    c.textContent = String(p.code).padStart(2, '0');
    prefNodes.set(p.code, g);
  }
  reticleLayer = svg('g', { 'aria-hidden': 'true' }, el.map);
}

function renderLit() {
  for (const [code, g] of prefNodes) g.classList.toggle('lit', lit.has(code));
  el.lit.textContent = lit.size;
}

// 解答した都道府県にロックオン表示を出す
function showReticle(code, ok) {
  reticleLayer.innerHTML = '';
  const p = PREFECTURES.find((q) => q.code === code);
  if (!p) return;
  const w = (p.w || 1) * CELL, h = (p.h || 1) * CELL;
  const x = p.x * CELL, y = p.y * CELL, s = 10, o = 5;
  const r = svg('g', { class: `reticle${ok ? '' : ' ng'}` }, reticleLayer);
  const inner = svg('g', { class: 'r-inner' }, r);
  const L = x - o, T = y - o, R = x + w + o, B = y + h + o;
  svg('path', {
    d: `M${L},${T + s}V${T}H${L + s} M${R - s},${T}H${R}V${T + s} M${R},${B - s}V${B}H${R - s} M${L + s},${B}H${L}V${B - s}`,
  }, inner);
  // 地図の右端に近いときはラベルを左側に出す
  const right = R + 6 + 60 < 14 * CELL;
  const label = svg('text', { x: right ? R + 6 : L - 6, y: T + 8, 'text-anchor': right ? 'start' : 'end' }, r);
  label.textContent = ok ? 'LOCKED' : 'MISSED';
  const name = svg('text', { x: right ? R + 6 : L - 6, y: T + 20, 'text-anchor': right ? 'start' : 'end' }, r);
  name.textContent = p.name;

  const g = prefNodes.get(code);
  if (!ok && g && !lit.has(code)) {
    g.classList.add('lost');
  }
}
function clearReticle() {
  if (reticleLayer) reticleLayer.innerHTML = '';
  for (const g of prefNodes.values()) g.classList.remove('lost');
}

// ---- 解析率ゲージ（正解数 / 解答数） ----
const G = { cx: 60, cy: 60, r: 50, start: 135, sweep: 270 };
let gaugeVal = null;
function polar(deg, r) {
  const a = (deg * Math.PI) / 180;
  return [G.cx + r * Math.cos(a), G.cy + r * Math.sin(a)];
}
function buildGauge() {
  const [sx, sy] = polar(G.start, G.r);
  const [ex, ey] = polar(G.start + G.sweep, G.r);
  const d = `M${sx},${sy} A${G.r},${G.r} 0 1 1 ${ex},${ey}`;
  svg('path', { class: 'g-track', d }, el.gauge);
  gaugeVal = svg('path', { class: 'g-val', d }, el.gauge);
  const len = gaugeVal.getTotalLength();
  gaugeVal.style.strokeDasharray = len;
  gaugeVal.style.strokeDashoffset = len;
  gaugeVal.dataset.len = len;
  for (let i = 0; i <= 20; i++) {
    const deg = G.start + (G.sweep * i) / 20;
    const major = i % 5 === 0;
    const [x1, y1] = polar(deg, G.r + 5);
    const [x2, y2] = polar(deg, G.r + (major ? 11 : 8));
    svg('line', { class: `g-tick${major ? ' major' : ''}`, x1, y1, x2, y2 }, el.gauge);
  }
}

function renderScore() {
  el.correct.textContent = score.correct;
  el.answered.textContent = score.answered;
  const rate = score.answered ? Math.round((score.correct / score.answered) * 100) : null;
  el.rate.textContent = rate === null ? '--' : rate;
  const len = Number(gaugeVal.dataset.len);
  gaugeVal.style.strokeDashoffset = len * (1 - (rate || 0) / 100);
}

el.reset.addEventListener('click', () => {
  score = { correct: 0, answered: 0 };
  lit = new Set();
  saveScore(score);
  saveLit(lit);
  renderScore();
  renderLit();
  clearReticle();
});

// ---- タイプライター表示 ----
function typeText(target, text) {
  return new Promise((resolve) => {
    const chars = Array.from(text); // サロゲートペア対策
    let i = 0;
    target.textContent = '';
    target.classList.add('typing');
    const finish = () => {
      clearInterval(typingTimer);
      typingTimer = null;
      typingDone = null;
      target.textContent = text;
      target.classList.remove('typing');
      resolve();
    };
    typingDone = finish;
    typingTimer = setInterval(() => {
      target.textContent += chars[i++];
      if (i >= chars.length) finish();
    }, TYPE_INTERVAL_MS);
  });
}
// 問題文クリックで残りを一括表示
el.question.addEventListener('click', () => { if (typingDone) typingDone(); });

// ---- 出題 ----
function nextQuestion() {
  if (deck.length === 0) deck = shuffle(questions);
  return deck.pop();
}

async function showQuestion() {
  const q = nextQuestion();
  current = q;
  answeredCurrent = false;
  shownCount += 1;
  el.qno.textContent = `受信 #${String(shownCount).padStart(3, '0')}`;
  el.category.textContent = q.category || '';
  el.result.textContent = '';
  el.result.className = '';
  el.explanation.textContent = '';
  el.next.hidden = true;
  el.choices.innerHTML = '';
  clearReticle();

  await typeText(el.question, q.question);
  if (current !== q) return;

  const options = shuffle([q.answer, ...q.choices]);
  options.forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.value = opt;
    const k = document.createElement('span');
    k.className = 'key';
    k.textContent = i + 1;
    k.setAttribute('aria-hidden', 'true');
    b.append(k, document.createTextNode(opt));
    b.addEventListener('click', () => answer(q, opt));
    el.choices.appendChild(b);
  });
}

function answer(q, selected) {
  if (answeredCurrent) return;
  answeredCurrent = true;
  const isCorrect = selected === q.answer;
  for (const b of el.choices.querySelectorAll('button')) {
    b.disabled = true;
    if (b.dataset.value === q.answer) b.classList.add('correct');
    else if (b.dataset.value === selected) b.classList.add('wrong');
  }
  score.answered += 1;
  if (isCorrect) score.correct += 1;
  saveScore(score);
  renderScore();

  if (Number.isInteger(q.pref)) {
    if (isCorrect && !lit.has(q.pref)) {
      lit.add(q.pref);
      saveLit(lit);
      renderLit();
    }
    showReticle(q.pref, isCorrect);
  }

  el.result.textContent = isCorrect ? '正解。解析完了' : `不正解。正解は「${q.answer}」`;
  el.result.className = isCorrect ? 'ok' : 'ng';
  el.explanation.textContent = q.explanation || '';
  el.next.hidden = false;
  el.next.focus();
}

el.next.addEventListener('click', showQuestion);

// キーボード操作：1〜4で選択、Enter/Spaceはボタン既定動作
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const n = Number(e.key);
  if (n >= 1 && n <= 4) {
    const b = el.choices.querySelectorAll('button')[n - 1];
    if (b && !b.disabled) b.click();
  }
});

// ---- 時計（日本時間） ----
const clockFmt = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function tick() { el.clock.textContent = clockFmt.format(new Date()); }
tick();
setInterval(tick, 1000);

// ---- 起動 ----
buildMap();
buildGauge();
renderLit();
renderScore();

async function init() {
  try {
    const res = await fetch(QUESTIONS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    questions = await res.json();
    if (!Array.isArray(questions) || questions.length === 0) throw new Error('問題データが空です');
    showQuestion();
  } catch (e) {
    el.question.textContent = `問題の読み込みに失敗しました（${e.message}）。ローカルで開く場合はHTTPサーバー経由で開いてください。`;
  }
}
init();
