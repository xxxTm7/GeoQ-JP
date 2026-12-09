'use strict';

const QUESTIONS_URL = 'data/questions.json';
const STORAGE_KEY = 'geoq-jp-score';
const TYPE_INTERVAL_MS = 60; // 1文字あたりの表示間隔

const el = {
  correct: document.getElementById('correct'),
  answered: document.getElementById('answered'),
  reset: document.getElementById('reset'),
  category: document.getElementById('category'),
  question: document.getElementById('question'),
  choices: document.getElementById('choices'),
  result: document.getElementById('result'),
  explanation: document.getElementById('explanation'),
  next: document.getElementById('next'),
};

let questions = [];
let deck = [];        // 出題順（全問出し切るまで重複しない）
let typingTimer = null;
let typingDone = null; // タイプ中断用のコールバック

// ---- 記録（localStorage） ----
function loadScore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (s && Number.isInteger(s.correct) && Number.isInteger(s.answered)) return s;
  } catch (_) { /* 壊れたデータは無視 */ }
  return { correct: 0, answered: 0 };
}
function saveScore(s) { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); }
function renderScore(s) { el.correct.textContent = s.correct; el.answered.textContent = s.answered; }

let score = loadScore();
renderScore(score);

el.reset.addEventListener('click', () => {
  score = { correct: 0, answered: 0 };
  saveScore(score);
  renderScore(score);
});

// ---- ユーティリティ ----
function shuffle(arr) { // Fisher-Yates
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---- タイプライター表示 ----
function typeText(target, text) {
  return new Promise((resolve) => {
    const chars = Array.from(text); // サロゲートペア対策
    let i = 0;
    target.textContent = '';
    const finish = () => {
      clearInterval(typingTimer);
      typingTimer = null;
      typingDone = null;
      target.textContent = text;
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
  el.category.textContent = q.category || '';
  el.result.textContent = '';
  el.explanation.textContent = '';
  el.next.hidden = true;
  el.choices.innerHTML = '';

  await typeText(el.question, q.question);

  const options = shuffle([q.answer, ...q.choices]);
  for (const opt of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = opt;
    b.addEventListener('click', () => answer(q, opt));
    el.choices.appendChild(b);
  }
}

function answer(q, selected) {
  const isCorrect = selected === q.answer;
  for (const b of el.choices.querySelectorAll('button')) {
    b.disabled = true;
    if (b.textContent === q.answer) b.classList.add('correct');
    else if (b.textContent === selected) b.classList.add('wrong');
  }
  score.answered += 1;
  if (isCorrect) score.correct += 1;
  saveScore(score);
  renderScore(score);

  el.result.textContent = isCorrect ? '正解！' : `不正解… 正解は「${q.answer}」`;
  el.explanation.textContent = q.explanation || '';
  el.next.hidden = false;
  el.next.focus();
}

el.next.addEventListener('click', showQuestion);

// ---- 起動 ----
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
