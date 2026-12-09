'use strict';

const QUESTIONS_URL = 'data/questions.json';
const STORAGE_KEY = 'geoq-jp-score';    // { correct, answered }（従来どおり）
const MAP_KEY = 'geoq-jp-lit';          // 点灯済み都道府県コードの配列
const TYPE_INTERVAL_MS = 60;            // 1文字あたりの表示間隔
const SVG_NS = 'http://www.w3.org/2000/svg';

const el = {
  correct: document.getElementById('correct'),
  answered: document.getElementById('answered'),
  lit: document.getElementById('lit'),
  reset: document.getElementById('reset'),
  qno: document.getElementById('qno'),
  category: document.getElementById('category'),
  question: document.getElementById('question'),
  choices: document.getElementById('choices'),
  result: document.getElementById('result'),
  explanation: document.getElementById('explanation'),
  next: document.getElementById('next'),
  map: document.getElementById('map'),
  detail: document.getElementById('detail'),
  figure: document.getElementById('figure'),
  photo: document.getElementById('photo'),
  caption: document.getElementById('caption'),
  credit: document.getElementById('credit'),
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

// ---- 地図 ----
const prefNodes = new Map(); // code -> <path>
let reticleLayer = null;
let litLayer = null;

function buildMap() {
  el.map.setAttribute('viewBox', MAP_VIEWBOX);
  el.map.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const defs = svg('defs', {}, el.map);

  // 点灯した県の光
  const f = svg('filter', { id: 'glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
  svg('feGaussianBlur', { stdDeviation: '5', result: 'b' }, f);
  const m = svg('feMerge', {}, f);
  svg('feMergeNode', { in: 'b' }, m);
  svg('feMergeNode', { in: 'SourceGraphic' }, m);

  // 沿岸の浅瀬：陸地をぼかして明るい青で敷く
  const sh = svg('filter', { id: 'shallow', x: '-10%', y: '-10%', width: '120%', height: '120%' }, defs);
  svg('feMorphology', { operator: 'dilate', radius: '3', result: 'd' }, sh);
  svg('feGaussianBlur', { in: 'd', stdDeviation: '7' }, sh);

  // 地表の起伏感：静的なノイズで陸地にムラを付ける（アニメーションしない）
  const t = svg('filter', { id: 'terrain', x: '0', y: '0', width: '100%', height: '100%' }, defs);
  svg('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.035', numOctaves: '4', seed: '3', result: 'n' }, t);
  svg('feColorMatrix', { in: 'n', type: 'matrix', values: '0 0 0 0 0.08  0 0 0 0 0.14  0 0 0 0 0.04  0 0 0 -1.1 0.78', result: 'shade' }, t);
  svg('feComposite', { in: 'shade', in2: 'SourceGraphic', operator: 'in', result: 'shadeIn' }, t);
  const tm = svg('feMerge', {}, t);
  svg('feMergeNode', { in: 'SourceGraphic' }, tm);
  svg('feMergeNode', { in: 'shadeIn' }, tm);

  // 北は寒色寄り、南は緑の濃いグラデーション
  const [vx, vy, vw, vh] = MAP_VIEWBOX.split(' ').map(Number);
  const g = svg('linearGradient', { id: 'landGrad', gradientUnits: 'userSpaceOnUse', x1: 0, y1: vy, x2: 0, y2: vy + vh }, defs);
  svg('stop', { offset: '0', 'stop-color': '#9aa888' }, g);
  svg('stop', { offset: '.35', 'stop-color': '#6f8d55' }, g);
  svg('stop', { offset: '1', 'stop-color': '#3f7a3e' }, g);

  // 奄美・沖縄のインセット枠
  const I = MAP_INSET;
  svg('rect', { class: 'inset-frame', x: I.x, y: I.y, width: I.w, height: I.h, rx: 6 }, el.map);
  svg('text', { class: 'inset-label', x: I.x + 10, y: I.y + 22 }, el.map).textContent = '奄美・沖縄（位置を移動して表示）';

  const all = Object.keys(PREF_PATHS).map(Number);
  const shallows = svg('g', { class: 'shallows', filter: 'url(#shallow)', 'aria-hidden': 'true' }, el.map);
  for (const code of all) svg('path', { d: PREF_PATHS[code] }, shallows);

  const land = svg('g', { class: 'land', filter: 'url(#terrain)' }, el.map);
  for (const code of all) {
    const path = svg('path', { class: 'pref', d: PREF_PATHS[code], 'data-code': code }, land);
    svg('title', {}, path).textContent = PREF_NAMES[code];
    prefNodes.set(code, path);
  }
  // 点灯した県は地形フィルタの外に重ねて描く（光をはっきり見せるため）
  litLayer = svg('g', { class: 'lit-layer', 'aria-hidden': 'true' }, el.map);
  reticleLayer = svg('g', { 'aria-hidden': 'true' }, el.map);
}

function renderLit() {
  litLayer.innerHTML = '';
  for (const code of [...lit].sort((x, y) => x - y)) {
    if (PREF_PATHS[code]) svg('path', { class: 'lit', d: PREF_PATHS[code] }, litLayer);
  }
  el.lit.textContent = lit.size;
}

// 解答した都道府県にロックオン表示を出す
function showReticle(code, ok) {
  reticleLayer.innerHTML = '';
  const node = prefNodes.get(code);
  if (!node) return;
  const bb = node.getBBox();
  // 小さい県でも照準が見えるよう最小サイズを確保
  const size = Math.max(bb.width, bb.height, 36);
  const cx = bb.x + bb.width / 2, cy = bb.y + bb.height / 2;
  const L = cx - size / 2 - 8, T = cy - size / 2 - 8, R = cx + size / 2 + 8, B = cy + size / 2 + 8, s = 12;
  const r = svg('g', { class: `reticle${ok ? '' : ' ng'}` }, reticleLayer);
  const inner = svg('g', { class: 'r-inner' }, r);
  svg('path', {
    d: `M${L},${T + s}V${T}H${L + s} M${R - s},${T}H${R}V${T + s} M${R},${B - s}V${B}H${R - s} M${L + s},${B}H${L}V${B - s}`,
  }, inner);
  const [vx, , vw] = MAP_VIEWBOX.split(' ').map(Number);
  const right = R + 140 < vx + vw;
  const tx = right ? R + 8 : L - 8, anchor = right ? 'start' : 'end';
  svg('text', { x: tx, y: T + 12, 'text-anchor': anchor }, r).textContent = ok ? 'LOCKED' : 'MISSED';
  svg('text', { x: tx, y: T + 32, 'text-anchor': anchor, class: 'r-name' }, r).textContent = PREF_NAMES[code];
  if (!ok && !lit.has(code)) node.classList.add('lost');
}
function clearReticle() {
  if (reticleLayer) reticleLayer.innerHTML = '';
  for (const n of prefNodes.values()) n.classList.remove('lost');
}

function renderScore() {
  el.correct.textContent = score.correct;
  el.answered.textContent = score.answered;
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
  el.detail.innerHTML = '';
  el.figure.hidden = true;
  el.photo.removeAttribute('src');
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

  el.result.textContent = isCorrect ? '正解！' : `不正解。正解は「${q.answer}」`;
  el.result.className = isCorrect ? 'ok' : 'ng';
  // 詳しい解説がある問題は、短い解説と内容が重なるのでそちらだけ表示する
  el.explanation.textContent = (q.detail && q.detail.length) ? '' : (q.explanation || '');
  renderDetail(q);
  el.next.hidden = false;
  el.next.focus({ preventScroll: true });
}

// 詳しい解説と画像（画像は出典・ライセンスを必ず表示）
function renderDetail(q) {
  for (const para of q.detail || []) {
    const p = document.createElement('p');
    p.textContent = para;
    el.detail.appendChild(p);
  }
  const img = q.image;
  if (img && img.src) {
    el.photo.src = img.src;
    el.photo.alt = img.alt || '';
    el.caption.textContent = img.caption || '';
    el.credit.textContent = '';
    const src = document.createElement('a');
    src.href = img.page; src.target = '_blank'; src.rel = 'noopener';
    src.textContent = `撮影：${img.author}`;
    const lic = document.createElement('a');
    lic.href = img.licenseUrl; lic.target = '_blank'; lic.rel = 'noopener license';
    lic.textContent = img.license;
    el.credit.append(src, ' / ', lic, '（Wikimedia Commons）');
    el.figure.hidden = false;
    // 画像が読めなかったときは枠ごと隠す
    el.photo.onerror = () => { el.figure.hidden = true; };
  }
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
