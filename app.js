'use strict';

const QUESTIONS_URL = 'data/questions.json';
const STORAGE_KEY = 'geoq-jp-score';    // { correct, answered }（従来どおり）
const MAP_KEY = 'geoq-jp-lit';          // 点灯済み都道府県コードの配列
const TYPE_INTERVAL_MS = 60;            // 1文字あたりの表示間隔
const EXPLAIN_DELAY_MS = 900;           // 解答から解説ウィンドウを開くまで

const el = {
  correct: document.getElementById('correct'),
  reset: document.getElementById('reset'),
  qno: document.getElementById('qno'),
  category: document.getElementById('category'),
  question: document.getElementById('question'),
  choices: document.getElementById('choices'),
  result: document.getElementById('result'),
  explanation: document.getElementById('explanation'),
  next: document.getElementById('next'),
  map: document.getElementById('map'),
  targetLabel: document.getElementById('target-label'),
  explain: document.getElementById('explain'),
  answerLine: document.getElementById('answer-line'),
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
let explainTimer = null;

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

// 地名にふりがな（<ruby>）を付けたノードを返す。読みが未登録なら文字だけ
function placeName(name) {
  const yomi = typeof READINGS !== 'undefined' && READINGS[name];
  if (!yomi) return document.createTextNode(name);
  const r = document.createElement('ruby');
  const rt = document.createElement('rt');
  rt.textContent = yomi;
  r.append(name, rt);
  return r;
}

// ---- 地図（ドット絵の描画は pixel-earth.js） ----
function renderLit() {
  PixelEarth.setLit(lit);
}

// 照準の横に都道府県名のラベルを出す（文字だけは DOM で描く）
let labelState = null;
function placeLabel() {
  const a = PixelEarth.targetAnchor();
  if (!labelState || !a) { el.targetLabel.hidden = true; return; }
  const toLeft = a.right + 160 > a.viewW;
  el.targetLabel.style.left = toLeft ? 'auto' : `${a.right}px`;
  el.targetLabel.style.right = toLeft ? `${a.viewW - a.left + 12}px` : 'auto';
  el.targetLabel.style.top = `${a.top}px`;
  el.targetLabel.hidden = false;
}
function showReticle(code, ok) {
  labelState = { code, ok };
  el.targetLabel.className = ok ? 'ok' : 'ng';
  el.targetLabel.innerHTML = '';
  const s = document.createElement('span');
  s.textContent = ok ? 'LOCK ON' : 'MISS';
  const n = document.createElement('strong');
  n.textContent = PREF_NAMES[code];
  el.targetLabel.append(s, n);
  PixelEarth.setTarget(code, ok);
  placeLabel();
}
function clearReticle() {
  labelState = null;
  PixelEarth.setTarget(null);
  placeLabel();
}

function renderScore() {
  el.correct.textContent = score.correct;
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
// 全文を最初から配置し、未表示の部分は visibility:hidden で隠す。
// こうすると問題文の高さ（行数）が最初から確定し、タイプ中に下の選択肢やカードがズレない。
function typeText(target, text) {
  return new Promise((resolve) => {
    const chars = Array.from(text); // サロゲートペア対策
    let i = 0;
    const typed = document.createElement('span');
    typed.className = 'typed';
    const rest = document.createElement('span');
    rest.className = 'rest';
    rest.setAttribute('aria-hidden', 'true');
    rest.textContent = text;
    target.replaceChildren(typed, rest);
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
      typed.textContent += chars[i++];
      rest.textContent = chars.slice(i).join('');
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
  clearTimeout(explainTimer);
  el.explain.hidden = true;
  el.choices.innerHTML = '';
  clearReticle();

  // 選択肢を先に出してから問題文をタイプする（後から選択肢が出てレイアウトがズレるのを防ぐ）
  const options = shuffle([q.answer, ...q.choices]);
  options.forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.value = opt;
    const k = document.createElement('span');
    k.className = 'key';
    k.textContent = i + 1;
    k.setAttribute('aria-hidden', 'true');
    b.append(k, placeName(opt));
    b.addEventListener('click', () => answer(q, opt));
    el.choices.appendChild(b);
  });

  await typeText(el.question, q.question);
}

function answer(q, selected) {
  if (answeredCurrent) return;
  answeredCurrent = true;
  if (typingDone) typingDone(); // タイプ途中で答えたら全文を表示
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

  if (isCorrect) el.result.textContent = '正解！';
  else el.result.replaceChildren('不正解。正解は「', placeName(q.answer), '」');
  el.result.className = isCorrect ? 'ok' : 'ng';
  // 詳しい解説がある問題は、短い解説と内容が重なるのでそちらだけ表示する
  el.explanation.textContent = (q.detail && q.detail.length) ? '' : (q.explanation || '');
  const prefName = Number.isInteger(q.pref) && PREF_NAMES[q.pref];
  el.answerLine.replaceChildren('答え：', placeName(q.answer));
  if (prefName && prefName !== q.answer) el.answerLine.append('（', placeName(prefName), '）');
  renderDetail(q);
  // 地図の照準を少し見せてから、解説ウィンドウを開く
  explainTimer = setTimeout(openExplain, EXPLAIN_DELAY_MS);
}

function openExplain() {
  el.explain.hidden = false;
  el.explain.querySelector('.explain-text').scrollTop = 0;
  el.explain.querySelector('.explain-body').scrollTop = 0;
  placeExplain();
  el.next.focus({ preventScroll: true });
}

// 解説パネルを、解答地点が隠れない位置に大きく置き、地点からパネルの見出しへ引き出し線を引く
function placeExplain() {
  if (el.explain.hidden) return;
  const card = el.explain.querySelector('.explain-card');
  const leader = document.getElementById('leader');
  const vw = innerWidth, vh = innerHeight;
  const a = labelState ? PixelEarth.targetAnchor() : null;
  const M = vw <= 860 ? 10 : Math.round(vw * 0.03);
  card.style.left = card.style.top = card.style.width = card.style.maxHeight = '';
  leader.innerHTML = '';
  if (!a) {                       // 地点がない問題は中央に置く
    card.style.width = `${Math.min(1080, vw - M * 2)}px`;
    card.style.left = `${(vw - card.offsetWidth) / 2}px`;
    card.style.top = `${Math.max(M, (vh - card.offsetHeight) / 2)}px`;
    return;
  }
  // 候補：地点の左・右・上・下。いちばん広く取れる場所にパネルを置く
  const gap = vw <= 860 ? 26 : 60;
  const fullW = Math.min(1080, vw - M * 2), fullH = vh - M * 2;
  const cands = [
    { side: 'left', w: Math.min(1080, a.left - gap - M), h: fullH },
    { side: 'right', w: Math.min(1080, vw - a.right - gap - M), h: fullH },
    { side: 'above', w: fullW, h: a.top - gap - M },
    { side: 'below', w: fullW, h: vh - a.bottom - gap - M },
  ].filter((c) => c.w >= 340 && c.h >= 240);
  // 横長すぎ・縦長すぎを避けるため、面積に縦横比の補正をかけて比べる
  const scoreOf = vw <= 860 ? (c) => c.h + (c.side === 'below' ? 60 : 0) : (c) => Math.min(c.w, c.h * 1.9) * Math.min(c.h, c.w / 1.2);
  // 各候補の幅で実際の高さを測り、本文がスクロールせずに収まる候補を優先する
  for (const c of cands) {
    card.classList.toggle('narrow', c.w < 720);
    card.style.width = `${c.w}px`;
    card.style.maxHeight = 'none';
    c.fits = card.offsetHeight <= c.h;
  }
  const best = cands.sort((x, y) => (y.fits - x.fits) || (scoreOf(y) - scoreOf(x)))[0] || { side: 'below', w: fullW, h: Math.max(240, vh - a.bottom - gap - M) };
  // スマホでは地点の上下に十分な高さが取れないことが多いので、最低でも画面の55%の高さを確保する
  // （そのぶん地点側へ寄せる。地点に少しかかることがある）
  if (vw <= 860) best.h = Math.min(fullH, Math.max(best.h, Math.round(vh * 0.55)));
  card.classList.toggle('narrow', best.w < 720);
  card.style.width = `${best.w}px`;
  card.style.maxHeight = `${best.h}px`;
  const cw = card.offsetWidth, ch = card.offsetHeight;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  let x, y;
  if (best.side === 'left') { x = a.left - gap - cw; y = clamp(a.cy - 44, M, vh - ch - M); }
  else if (best.side === 'right') { x = a.right + gap; y = clamp(a.cy - 44, M, vh - ch - M); }
  else if (best.side === 'above') { x = clamp(a.cx - cw / 2, M, vw - cw - M); y = Math.max(M, a.top - gap - ch); }
  else { x = clamp(a.cx - cw / 2, M, vw - cw - M); y = Math.min(a.bottom + gap, vh - ch - M); }
  card.style.left = `${x}px`;
  card.style.top = `${y}px`;
  // 引き出し線：地点 → パネルの一番近い辺（はみ出す場合は折れ線）
  let pts;
  if (best.side === 'left' || best.side === 'right') {
    const ex = best.side === 'left' ? x + cw : x;
    const ly = clamp(a.cy, y + 24, y + ch - 24);
    const elbow = best.side === 'left' ? ex + 24 : ex - 24;
    pts = ly === a.cy ? [[a.cx, a.cy], [ex, ly]] : [[a.cx, a.cy], [elbow, a.cy], [elbow, ly], [ex, ly]];
  } else {
    const ey = best.side === 'above' ? y + ch : y;
    const lx = clamp(a.cx, x + 24, x + cw - 24);
    const elbow = best.side === 'above' ? ey + 18 : ey - 18;
    pts = lx === a.cx ? [[a.cx, a.cy], [lx, ey]] : [[a.cx, a.cy], [a.cx, elbow], [lx, elbow], [lx, ey]];
  }
  leader.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  const ns = 'http://www.w3.org/2000/svg';
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', pts.map((p) => p.map(Math.round).join(',')).join(' '));
  line.setAttribute('class', labelState.ok ? 'ok' : 'ng');
  leader.appendChild(line);
  const dot = document.createElementNS(ns, 'rect');
  dot.setAttribute('x', Math.round(a.cx) - 6); dot.setAttribute('y', Math.round(a.cy) - 6);
  dot.setAttribute('width', 12); dot.setAttribute('height', 12);
  dot.setAttribute('class', labelState.ok ? 'ok' : 'ng');
  leader.appendChild(dot);
}
addEventListener('resize', () => setTimeout(placeExplain, 200));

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
  if (e.key === 'Enter' && answeredCurrent && el.explain.hidden) { clearTimeout(explainTimer); openExplain(); e.preventDefault(); return; }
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
PixelEarth.init(el.map, { onFrame: () => { if (labelState) placeLabel(); } });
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
