'use strict';

const QUESTIONS_URL = 'data/questions.json';
const TYPE_INTERVAL_MS = 60;            // 1文字あたりの表示間隔
const EXPLAIN_DELAY_MS = 900;           // 解答から解説ウィンドウを開くまで
// 難易度と、正解したときにもらえるポイント。問題データの difficulty に対応（省略時は normal）
const DIFFICULTY = {
  easy: { label: 'Easy', points: 50 },
  normal: { label: 'Normal', points: 100 },
  hard: { label: 'Hard', points: 150 },
  expert: { label: 'Expert', points: 300 },
};
function difficultyOf(q) { return DIFFICULTY[q.difficulty] ? q.difficulty : 'normal'; }
// 正解の都道府県コード。pref は1つ（数値）か、山や川など複数県にまたがるときは配列
function prefsOf(q) { return [].concat(q.pref ?? []).filter((c) => Number.isInteger(c) && PREF_NAMES[c]); }

const $ = (id) => document.getElementById(id);
const el = {
  correct: $('correct'),
  rate: $('rate'),
  ratio: $('ratio'),
  stats: $('stats'),
  statsToggle: $('stats-toggle'),
  points: $('points'),
  difficulty: $('difficulty'),
  reset: $('reset'),
  qno: $('qno'),
  category: $('category'),
  question: $('question'),
  choices: $('choices'),
  result: $('result'),
  explanation: $('explanation'),
  next: $('next'),
  map: $('map'),
  targetLabels: $('target-labels'),
  explain: $('explain'),
  answerLine: $('answer-line'),
  detail: $('detail'),
  figure: $('figure'),
  photo: $('photo'),
  caption: $('caption'),
  credit: $('credit'),
  clock: $('clock'),
  rank: $('rank'),
  rankName: $('rank-name'),
  rankNext: $('rank-next'),
  rankFill: $('rank-fill'),
  rankNote: $('rank-note'),
  rankup: $('rankup'),
  rankupBadge: $('rankup-badge'),
  rankupName: $('rankup-name'),
  combo: $('combo'),
  comboN: $('combo-n'),
  comboSub: $('combo-sub'),
  comboSparks: $('combo-sparks'),
  comboFlash: $('combo-flash'),
  best: $('best'),
  resetConfirm: $('reset-confirm'),
  resetYes: $('reset-yes'),
  resetNo: $('reset-no'),
  explainCard: document.querySelector('#explain .explain-card'),
  explainText: document.querySelector('#explain .explain-text'),
  explainBody: document.querySelector('#explain .explain-body'),
  leader: $('leader'),
};

let questions = [];
let deck = [];         // 出題順（全問出し切るまで重複しない）
let typingTimer = null;
let typingDone = null; // タイプ中断用のコールバック
let current = null;    // 表示中の問題
let answeredCurrent = false;
let shownCount = 0;
let explainTimer = null;

// ---- 記録（localStorage の読み書きは storage.js） ----
let score = Store.loadScore();
let lit = Store.loadLit();
let combo = Store.loadCombo();

// ---- ユーティリティ ----
function shuffle(arr) { // Fisher-Yates
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// CSS アニメーション（クラス cls）を最初から再生し直す
function replay(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;   // いったんレイアウトさせて、アニメーションの状態を捨てる
  node.classList.add(cls);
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
let labelState = null;   // { codes, ok }
function placeLabel() {
  const labels = el.targetLabels.children;
  // 県ごとのラベルなら各県の位置、まとめたラベルなら全県を囲む範囲に置く
  const as = !labelState ? [] : labelState.merged ? [PixelEarth.targetAnchor()] : PixelEarth.targetAnchors();
  const placed = [];   // 置いたラベルの矩形（隣の県のラベルと重ならないよう下へずらす）
  for (let i = 0; i < labels.length; i++) {
    const lab = labels[i], a = as[i];
    if (!a) { lab.hidden = true; continue; }
    lab.hidden = false;
    const w = lab.offsetWidth, h = lab.offsetHeight;
    const x = a.right + w + 12 > a.viewW ? a.left - w - 12 : a.right;
    let y = a.top;
    for (let moved = true; moved;) {
      moved = false;
      for (const r of placed) {
        if (x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y) { y = r.y + r.h + 4; moved = true; }
      }
    }
    y = Math.max(0, Math.min(y, innerHeight - h));   // 画面外にはみ出さない
    placed.push({ x, y, w, h });
    lab.style.left = `${x}px`;
    lab.style.top = `${y}px`;
  }
}
// 2県までは県ごとにラベルを出す。3県以上（長い川や山脈）はラベルが地図を埋めてしまうので1枚にまとめる
const MAX_SEPARATE_LABELS = 2;
function showReticle(codes, ok) {
  const merged = codes.length > MAX_SEPARATE_LABELS;
  labelState = { codes, ok, merged };
  const groups = merged ? [codes] : codes.map((c) => [c]);
  el.targetLabels.replaceChildren(...groups.map((group) => {
    const lab = document.createElement('p');
    lab.className = `target-label ${ok ? 'ok' : 'ng'}`;
    const s = document.createElement('span');
    s.textContent = ok ? 'LOCK ON' : 'MISS';
    const n = document.createElement('strong');
    n.textContent = group.map((c) => PREF_NAMES[c]).join('・');
    lab.append(s, n);
    return lab;
  }));
  PixelEarth.setTarget(codes, ok);
  placeLabel();
}
function clearReticle() {
  labelState = null;
  el.targetLabels.replaceChildren();
  PixelEarth.setTarget(null);
}

function renderScore() {
  el.correct.textContent = score.correct;
  el.points.textContent = score.points.toLocaleString('ja-JP');
  // 正解率 = 正解数 ÷ 解答した問題数（まだ1問も答えていないときは「--」）
  el.rate.textContent = score.answered ? `${(score.correct / score.answered * 100).toFixed(1)}%` : '--';
  el.ratio.textContent = `${score.correct} / ${score.answered}`;
  el.best.textContent = combo.best;
  renderRank();
}

// ---- ランク（rank.js）。累計ポイントから毎回求めるので、ランク用の保存データは無い ----
const fmtP = (n) => `${n.toLocaleString('ja-JP')}p`;
function nextRankText(points) {
  const pr = Rank.progress(points);
  return pr ? `次の${pr.next.name}まで あと ${fmtP(pr.remain)}` : '最高ランクに到達';
}
let shownRankId = null;
function renderRank() {
  const r = Rank.of(score.points);
  const pr = Rank.progress(score.points);
  const text = nextRankText(score.points);
  if (shownRankId !== r.id) {   // バッジはランクが変わったときだけ作り直す
    shownRankId = r.id;
    const name = document.createElement('span');
    name.className = 'rank-name';
    name.textContent = r.name;
    el.rank.replaceChildren(Rank.badge(r, 32), name);
    el.rank.className = `rank rank-${r.id}`;
    el.rankName.textContent = r.name;
  }
  el.rank.title = `ランク：${r.name}（${text}）`;
  el.rankNext.textContent = text;
  el.rankFill.style.width = `${Math.floor((pr ? pr.ratio : 1) * 100)}%`;
}
let rankupTimer = null;
function showRankUp(r) {
  el.rankupBadge.replaceChildren(Rank.badge(r, 96));
  el.rankupName.textContent = `${r.name} になりました`;
  el.rankup.hidden = false;
  replay(el.rankup, 'pop');
  clearTimeout(rankupTimer);
  rankupTimer = setTimeout(() => { el.rankup.hidden = true; }, 2600);
}

// ---- 連続正解（コンボ） ----
// 3・5・10連続で、段階ごとに演出を豪華にする。11連続以降は毎回10連続と同じ（最上位の）演出。
// 4・6〜9連続は、解説ウィンドウの「正解！」の横に「○連続」と出すだけ。
// お知らせは画面下に出す（RANK UP! は画面上なので、同時に出ても重ならない）。
// アニメーションは transform / opacity / visibility を steps() で切り替えるだけ（ぼかし・影の動きは使わない）
function comboTier(n) {
  if (n >= 10) return 3;
  if (n === 5) return 2;
  if (n === 3) return 1;
  return 0;
}
// 到達済みの段階（解説の「○連続」チップの色）。4連続は3連続の色、6〜9連続は5連続の色
function comboLevel(n) { return n >= 10 ? 3 : n >= 5 ? 2 : n >= 3 ? 1 : 0; }
const COMBO_SHOW_MS = [0, 1400, 1800, 2400];
// 連続正解ボーナス（演出の段階と同じ回数でもらえる）：3連続 +50p、5連続 +100p、10連続以降は毎回 +150p
const COMBO_BONUS = [0, 50, 100, 150];
// 火花：お知らせの左右の縁から外へ飛ぶ小さな四角（文字に重ならないよう縁から出す）。
// 10連続は8つ、5連続はそのうち上下端の4つ。左右交互に並べ、上下に散らす
const SPARK_DY = [-34, -34, -12, -12, 12, 12, 34, 34];
SPARK_DY.forEach((dy, i) => {
  const sp = document.createElement('i');
  sp.className = i % 2 ? 'l' : 'r';
  sp.style.setProperty('--dx', `${(i % 2 ? -1 : 1) * (36 + (i % 4 < 2 ? 22 : 0))}px`);
  sp.style.setProperty('--dy', `${dy}px`);
  el.comboSparks.appendChild(sp);
});
let comboTimer = null;
function showCombo(n, tier) {
  el.comboN.textContent = n;
  el.comboSub.textContent = `${n}問連続正解${tier === 3 ? '！' : ''} ボーナス +${COMBO_BONUS[tier]}p`;
  el.combo.className = `combo tier${tier}`;
  el.combo.hidden = false;
  replay(el.combo, 'pop');
  el.comboFlash.hidden = tier < 3;   // 10連続以上は画面の縁を金色に点滅させる
  if (tier >= 3) replay(el.comboFlash, 'pop');
  clearTimeout(comboTimer);
  comboTimer = setTimeout(hideCombo, COMBO_SHOW_MS[tier]);
}
function hideCombo() {
  clearTimeout(comboTimer);
  el.combo.hidden = true;
  el.comboFlash.hidden = true;
}

// 成績（正解率など）は初期状態では閉じておき、「成績」ボタンで開閉する
el.statsToggle.addEventListener('click', () => {
  const open = el.stats.hidden;
  el.stats.hidden = !open;
  el.statsToggle.setAttribute('aria-expanded', open);
  if (!open) { el.resetConfirm.hidden = true; el.reset.hidden = false; }   // 閉じたら確認も取り消す
});

// リセットは「成績」を開いた中にあり、押すと確認を出す（「リセットする」を押したときだけ消す）
const showResetConfirm = (on) => {
  el.resetConfirm.hidden = !on;
  el.reset.hidden = on;
  if (on) el.resetNo.focus(); else el.reset.focus({ preventScroll: true });
};
el.reset.addEventListener('click', () => showResetConfirm(true));
el.resetNo.addEventListener('click', () => showResetConfirm(false));
el.resetYes.addEventListener('click', () => {
  showResetConfirm(false);
  score = { correct: 0, answered: 0, points: 0 };
  lit = new Set();
  combo = { streak: 0, best: 0 };
  Store.saveScore(score);
  Store.saveLit(lit);
  Store.saveCombo(combo);
  renderScore();
  renderLit();
  clearReticle();
  el.rankup.hidden = true;
  hideCombo();
});

// ---- タイプライター表示 ----
// 全文を最初から配置し、未表示の部分は visibility:hidden で隠す。
// こうすると問題文の高さ（行数）が最初から確定し、タイプ中に下の選択肢やカードがズレない。
function typeText(target, text) {
  if (typingDone) typingDone();   // 前のタイプが途中なら終わらせる（タイマーが二重に動かないように）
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
      Sound.se('type');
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
  const diff = difficultyOf(q);
  el.difficulty.className = `diff ${diff}`;
  el.difficulty.textContent = `${DIFFICULTY[diff].label} ${DIFFICULTY[diff].points}p`;
  el.result.textContent = '';
  el.result.className = '';
  el.explanation.textContent = '';
  el.detail.replaceChildren();
  el.figure.hidden = true;
  el.photo.removeAttribute('src');
  clearTimeout(explainTimer);
  el.explain.hidden = true;
  el.choices.replaceChildren();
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
  Sound.se(isCorrect ? 'correct' : 'wrong');
  for (const b of el.choices.querySelectorAll('button')) {
    b.disabled = true;
    if (b.dataset.value === q.answer) b.classList.add('correct');
    else if (b.dataset.value === selected) b.classList.add('wrong');
  }
  score.answered += 1;
  const gain = isCorrect ? DIFFICULTY[difficultyOf(q)].points : 0;
  const rankBefore = Rank.indexOf(score.points);
  combo.streak = isCorrect ? combo.streak + 1 : 0;
  combo.best = Math.max(combo.best, combo.streak);
  const tier = isCorrect ? comboTier(combo.streak) : 0;
  const bonus = COMBO_BONUS[tier];
  if (isCorrect) { score.correct += 1; score.points += gain + bonus; }
  Store.saveScore(score);
  Store.saveCombo(combo);
  renderScore();
  const rankAfter = Rank.indexOf(score.points);
  const rankedUp = rankAfter > rankBefore;
  renderRankNote(isCorrect, rankedUp ? Rank.RANKS[rankAfter] : null);
  if (rankedUp) { Sound.se('rankup'); showRankUp(Rank.RANKS[rankAfter]); }
  if (tier) {
    showCombo(combo.streak, tier);
    // ランクアップのファンファーレと同時に鳴らすと聞き取りにくいので、そのときはコンボの音は鳴らさない
    if (!rankedUp) Sound.se(`combo${tier}`);
  } else hideCombo();

  const prefs = prefsOf(q);
  if (prefs.length) {
    const fresh = isCorrect ? prefs.filter((c) => !lit.has(c)) : [];
    if (fresh.length) {
      fresh.forEach((c) => lit.add(c));
      Store.saveLit(lit);
      renderLit();
    }
    showReticle(prefs, isCorrect);
  }

  if (isCorrect) {
    const g = document.createElement('span');
    g.className = 'gain';
    g.textContent = `+${gain}p`;
    el.result.replaceChildren('正解！', g);
    if (combo.streak >= 2) {
      const c = document.createElement('span');
      // チップの色は、到達した段階（3・5・10）に合わせる
      c.className = `combo-chip tier${comboLevel(combo.streak)}`;
      c.textContent = bonus ? `${combo.streak}連続ボーナス +${bonus}p` : `${combo.streak}連続`;
      el.result.append(c);
    }
  }
  else el.result.replaceChildren('不正解。正解は「', placeName(q.answer), '」');
  el.result.className = isCorrect ? 'ok' : 'ng';
  // 詳しい解説がある問題は、短い解説と内容が重なるのでそちらだけ表示する
  el.explanation.textContent = (q.detail && q.detail.length) ? '' : (q.explanation || '');
  const prefNames = prefs.map((c) => PREF_NAMES[c]).filter((n) => n !== q.answer);
  el.answerLine.replaceChildren('答え：', placeName(q.answer));
  if (prefNames.length) {
    el.answerLine.append('（');
    prefNames.forEach((n, i) => el.answerLine.append(...(i ? ['・'] : []), placeName(n)));
    el.answerLine.append('）');
  }
  renderDetail(q);
  // 地図の照準を少し見せてから、解説ウィンドウを開く
  explainTimer = setTimeout(openExplain, EXPLAIN_DELAY_MS);
}

// 解説ウィンドウの見出しに、ランクアップしたことか、次のランクまでの残りを出す（正解したときだけ）
function renderRankNote(isCorrect, upTo) {
  el.rankNote.className = upTo ? 'up' : '';
  if (upTo) {
    const name = document.createElement('strong');
    name.textContent = upTo.name;
    el.rankNote.replaceChildren('RANK UP! ', Rank.badge(upTo, 32), name, ' になりました');
  } else el.rankNote.textContent = nextRankText(score.points);
  el.rankNote.hidden = !isCorrect;
}
function openExplain() {
  if (el.explain.hidden) Sound.se('open');
  el.explain.hidden = false;
  el.explainText.scrollTop = 0;
  el.explainBody.scrollTop = 0;
  placeExplain();
  el.next.focus({ preventScroll: true });
}

// 解説パネルを、解答地点が隠れない位置に大きく置き、地点からパネルの見出しへ引き出し線を引く
function placeExplain() {
  if (el.explain.hidden) return;
  const card = el.explainCard, leader = el.leader;
  const vw = innerWidth, vh = innerHeight;
  const a = labelState ? PixelEarth.targetAnchor() : null;
  const M = vw <= 860 ? 10 : Math.round(vw * 0.03);
  card.style.left = card.style.top = card.style.width = card.style.maxHeight = '';
  leader.replaceChildren();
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
  // 引き出し線：各県の地点 → パネルの一番近い辺（はみ出す場合は折れ線）。複数県の問題は県の数だけ引く
  leader.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  const ns = 'http://www.w3.org/2000/svg';
  const cls = labelState.ok ? 'ok' : 'ng';
  for (const p of PixelEarth.targetAnchors()) {
    if (!p) continue;
    let pts;
    if (best.side === 'left' || best.side === 'right') {
      const ex = best.side === 'left' ? x + cw : x;
      const ly = clamp(p.cy, y + 24, y + ch - 24);
      const elbow = best.side === 'left' ? ex + 24 : ex - 24;
      pts = ly === p.cy ? [[p.cx, p.cy], [ex, ly]] : [[p.cx, p.cy], [elbow, p.cy], [elbow, ly], [ex, ly]];
    } else {
      const ey = best.side === 'above' ? y + ch : y;
      const lx = clamp(p.cx, x + 24, x + cw - 24);
      const elbow = best.side === 'above' ? ey + 18 : ey - 18;
      pts = lx === p.cx ? [[p.cx, p.cy], [lx, ey]] : [[p.cx, p.cy], [p.cx, elbow], [lx, elbow], [lx, ey]];
    }
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('points', pts.map((q) => q.map(Math.round).join(',')).join(' '));
    line.setAttribute('class', cls);
    leader.appendChild(line);
    const dot = document.createElementNS(ns, 'rect');
    dot.setAttribute('x', Math.round(p.cx) - 6); dot.setAttribute('y', Math.round(p.cy) - 6);
    dot.setAttribute('width', 12); dot.setAttribute('height', 12);
    dot.setAttribute('class', cls);
    leader.appendChild(dot);
  }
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

el.next.addEventListener('click', () => { Sound.se('next'); showQuestion(); });
Sound.bind($('bgm-toggle'), $('se-toggle'));
Sound.bindVolume($('vol-toggle'), $('vol-panel'), $('bgm-vol'), $('se-vol'));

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
    // 問題を追加したとき古いキャッシュを使わないよう、毎回サーバーに確認する
    const res = await fetch(QUESTIONS_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    questions = await res.json();
    if (!Array.isArray(questions) || questions.length === 0) throw new Error('問題データが空です');
    showQuestion();
  } catch (e) {
    el.question.textContent = `問題の読み込みに失敗しました（${e.message}）。ローカルで開く場合はHTTPサーバー経由で開いてください。`;
  }
}
init();
