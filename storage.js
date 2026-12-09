'use strict';
// ブラウザに保存するデータ（localStorage）の読み書きを、ここ1か所にまとめる。
// 利用者の記録を更新後も読めるよう、キーと形式は変えない（README「ブラウザに保存するデータ」参照）。
// 変える必要があるときは、ここに旧形式からの移行処理を入れ、tests/behavior.js の旧形式データで確かめる。
// 壊れた値・型の違う値は無視して初期値で読む（その場合も他のキーには触らない）。
const Store = (() => {
  const KEYS = {
    score: 'geoq-jp-score',   // { correct, answered, points }（points はポイント導入前の記録には無い）
    lit: 'geoq-jp-lit',       // 点灯済み都道府県コードの配列
    combo: 'geoq-jp-combo',   // { streak: 今の連続正解数, best: 最高記録 }（連続正解の導入時に追加した新しいキー）
    sound: 'geoq-jp-sound',   // { bgm: bool, se: bool, bgmVol: 0-10, seVol: 0-10 }（音量は後から追加）
  };
  const read = (key) => {
    try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return undefined; }   // 壊れたデータは無視
  };
  const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  const isCount = (v) => Number.isInteger(v) && v >= 0;

  function loadScore() {
    const s = read(KEYS.score);
    if (s && Number.isInteger(s.correct) && Number.isInteger(s.answered)) {
      // ポイント導入前の記録には points が無いので 0 から数える
      return { correct: s.correct, answered: s.answered, points: Number.isInteger(s.points) ? s.points : 0 };
    }
    return { correct: 0, answered: 0, points: 0 };
  }
  function loadLit() {
    const a = read(KEYS.lit);
    return Array.isArray(a) ? new Set(a.filter((c) => Number.isInteger(c) && c >= 1 && c <= 47)) : new Set();
  }
  // 連続正解。キーが無い（導入前から遊んでいる人）・壊れているときは 0 から数える
  function loadCombo() {
    const c = read(KEYS.combo);
    if (c && isCount(c.streak)) return { streak: c.streak, best: Math.max(isCount(c.best) ? c.best : 0, c.streak) };
    return { streak: 0, best: 0 };
  }
  // 音の設定。保存が無ければ null（初期値は sound.js が決める）。音量の無い古い設定は clampVol が初期値にする
  function loadSound(clampVol) {
    const s = read(KEYS.sound);
    return s ? { bgm: !!s.bgm, se: !!s.se, bgmVol: clampVol(s.bgmVol), seVol: clampVol(s.seVol) } : null;
  }

  return {
    loadScore, loadLit, loadCombo, loadSound,
    saveScore: (s) => write(KEYS.score, s),
    saveLit: (set) => write(KEYS.lit, [...set].sort((a, b) => a - b)),
    saveCombo: (c) => write(KEYS.combo, c),
    saveSound: (s) => write(KEYS.sound, s),
  };
})();
