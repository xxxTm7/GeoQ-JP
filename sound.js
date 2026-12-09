'use strict';
// レトロ風（チップチューン）のBGMと効果音。Web Audio API で波形から直接作っているので、外部の音源ファイルは使っていない。
// 初期状態はBGM・SEともON。ただしブラウザの自動再生制限のため、実際に鳴り始めるのは最初のクリック・タップ・キー入力のあと。
const Sound = (() => {
  const KEY = 'geoq-jp-sound';   // { bgm: bool, se: bool, bgmVol: 0-10, seVol: 0-10 }
  const VOL_MAX = 10, VOL_DEFAULT = 5;
  const BUS_MAX = { bgm: 0.2, se: 0.35 };   // 音量10のときのゲイン
  const clampVol = (v) => Number.isFinite(v) ? Math.max(0, Math.min(VOL_MAX, Math.round(v))) : VOL_DEFAULT;
  let state = { bgm: true, se: true, bgmVol: VOL_DEFAULT, seVol: VOL_DEFAULT };   // 保存された設定が無いときの初期値
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) state = { bgm: !!s.bgm, se: !!s.se, bgmVol: clampVol(s.bgmVol), seVol: clampVol(s.seVol) };
  } catch (_) { /* 壊れた設定は無視 */ }
  // 耳の感じ方に近づけるため、目盛りに対して2乗でゲインを上げる
  const gainOf = (kind) => BUS_MAX[kind] * Math.pow(state[kind + 'Vol'] / VOL_MAX, 2);
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));

  let ac = null, master, bgmBus, seBus, noiseBuf;
  function ensure() {
    // ブラウザに閉じられていたら作り直す（BGMの予定時刻も新しい時計に合わせ直す）
    if (ac && ac.state === 'closed') { ac = null; if (seqTimer) { stopBgm(); needRestart = true; } }
    if (ac) { wake(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ac = new AC();
    master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination);
    bgmBus = ac.createGain(); bgmBus.gain.value = gainOf('bgm'); bgmBus.connect(master);
    seBus = ac.createGain(); seBus.gain.value = gainOf('se'); seBus.connect(master);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    if (needRestart) { needRestart = false; startBgm(); }
    return true;
  }
  let needRestart = false;
  // 止まっている（suspended / iOS の interrupted）AudioContext を動かす。
  // 操作の無いところで呼ぶとブラウザに断られることがあるので、操作のたびにも呼ぶ（下の bind 参照）
  function wake() {
    if (ac && ac.state !== 'running' && ac.state !== 'closed' && !document.hidden) ac.resume().catch(() => {});
  }
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // 1音：矩形波・三角波などを短いエンベロープで鳴らす
  function tone(bus, type, midi, t, dur, vol = 1, slideTo = null) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(hz(midi), t);
    if (slideTo !== null) o.frequency.exponentialRampToValueAtTime(hz(slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.setValueAtTime(vol, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(bus, t, dur, vol, hp) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(bus);
    s.start(t); s.stop(t + dur + 0.02);
  }
  function kick(bus, t) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    o.connect(g); g.connect(bus); o.start(t); o.stop(t + 0.16);
  }

  // ---- BGM：8小節のオリジナル曲（Am - F - C - G 進行）を8分音符単位で繰り返す ----
  const TEMPO = 132, STEP = 60 / TEMPO / 2;   // 8分音符の長さ（秒）
  const LEAD = [
    69, 72, 76, 72, 69, 0, 76, 74,   72, 0, 69, 72, 77, 76, 74, 72,
    72, 76, 79, 76, 72, 0, 79, 77,   74, 0, 71, 74, 79, 77, 76, 74,
    76, 0, 76, 77, 79, 0, 76, 72,    77, 0, 77, 76, 74, 72, 69, 72,
    74, 0, 74, 76, 77, 79, 77, 74,   76, 0, 71, 68, 71, 0, 0, 0,
  ];
  const ROOTS = [45, 41, 48, 43, 45, 41, 43, 40];   // 各小節のベース（A F C G A F G E）
  let seqTimer = null, nextT = 0, step = 0;
  function schedule() {
    // 止まっていた間に時計が進んでいたら、遅れた分をまとめて鳴らさず今から続ける
    if (nextT < ac.currentTime - 0.1) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 0.25) {
      const bar = Math.floor(step / 8) % 8, beat = step % 8;
      const m = LEAD[step % LEAD.length];
      if (m) tone(bgmBus, 'square', m, nextT, STEP * 0.85, 0.5);
      const root = ROOTS[bar];
      tone(bgmBus, 'triangle', beat % 2 ? root + 12 : root, nextT, STEP * 0.9, 0.9);
      if (beat === 0 || beat === 4) kick(bgmBus, nextT);
      if (beat === 2 || beat === 6) noise(bgmBus, nextT, 0.09, 0.35, 1800);
      else noise(bgmBus, nextT, 0.03, 0.12, 7000);
      nextT += STEP; step++;
    }
  }
  function startBgm() {
    if (seqTimer || !ensure()) return;
    nextT = ac.currentTime + 0.05; step = 0;
    schedule();
    seqTimer = setInterval(schedule, 60);
  }
  function stopBgm() { clearInterval(seqTimer); seqTimer = null; }

  // ---- 効果音 ----
  let lastType = 0;
  const SE = {
    type() {                       // 問題文の文字送り（鳴りすぎないよう間引く）
      const now = ac.currentTime;
      if (now - lastType < 0.1) return;
      lastType = now;
      tone(seBus, 'square', 84, now, 0.025, 0.25);
    },
    select() { tone(seBus, 'square', 76, ac.currentTime, 0.05, 0.5); },
    correct() {                    // 上がるアルペジオ
      const t = ac.currentTime;
      [72, 76, 79, 84].forEach((m, i) => tone(seBus, 'square', m, t + i * 0.07, 0.09, 0.6));
      tone(seBus, 'triangle', 88, t + 0.28, 0.3, 0.6);
    },
    wrong() {                      // 下がるブザー
      const t = ac.currentTime;
      tone(seBus, 'square', 52, t, 0.18, 0.6, 46);
      tone(seBus, 'square', 46, t + 0.2, 0.3, 0.6, 40);
    },
    open() { const t = ac.currentTime; tone(seBus, 'triangle', 67, t, 0.06, 0.6); tone(seBus, 'triangle', 74, t + 0.06, 0.08, 0.6); },
    next() { tone(seBus, 'square', 79, ac.currentTime, 0.04, 0.4, 84); },
    rankup() {                     // ランクアップのファンファーレ（正解音のあとに鳴る）
      const t = ac.currentTime + 0.5;
      [67, 72, 76].forEach((m, i) => tone(seBus, 'square', m, t + i * 0.09, 0.08, 0.55));
      tone(seBus, 'square', 79, t + 0.27, 0.16, 0.55);
      tone(seBus, 'square', 76, t + 0.45, 0.08, 0.55);
      tone(seBus, 'square', 84, t + 0.54, 0.5, 0.6);
      tone(seBus, 'triangle', 60, t + 0.54, 0.5, 0.8);
    },
    // 連続正解（正解音のあとに鳴る）。3 → 5 → 10連続で長く・高く・にぎやかにする
    combo1() {
      const t = ac.currentTime + 0.42;
      tone(seBus, 'square', 84, t, 0.07, 0.5);
      tone(seBus, 'square', 91, t + 0.08, 0.14, 0.5);
    },
    combo2() {
      const t = ac.currentTime + 0.42;
      [79, 84, 88].forEach((m, i) => tone(seBus, 'square', m, t + i * 0.06, 0.06, 0.5));
      tone(seBus, 'square', 91, t + 0.18, 0.22, 0.55);
      tone(seBus, 'triangle', 67, t + 0.18, 0.22, 0.7);
      noise(seBus, t + 0.18, 0.12, 0.15, 6000);
    },
    combo3() {
      const t = ac.currentTime + 0.42;
      [84, 88, 91, 96, 91, 96].forEach((m, i) => tone(seBus, 'square', m, t + i * 0.055, 0.05, 0.5));
      tone(seBus, 'square', 100, t + 0.33, 0.36, 0.55);
      tone(seBus, 'triangle', 72, t + 0.33, 0.36, 0.8);
      tone(seBus, 'triangle', 60, t + 0.33, 0.36, 0.6);
      [0, 0.1, 0.2].forEach((d) => noise(seBus, t + 0.33 + d, 0.06, 0.18, 8000));
    },
  };
  function se(name) {
    if (!state.se || !ac || !SE[name]) return;
    wake();
    SE[name]();
  }

  // ---- 音量 ----
  function setVolume(kind, v) {
    state[kind + 'Vol'] = clampVol(v); save();
    if (!ac) return;
    const bus = kind === 'bgm' ? bgmBus : seBus;
    bus.gain.setTargetAtTime(gainOf(kind), ac.currentTime, 0.02);
  }
  let lastPreview = 0;
  function bindVolume(toggle, panel, bgmRange, seRange) {
    const out = (r) => panel.querySelector(`output[for="${r.id}"]`);
    const render = (r, v) => { r.value = v; out(r).textContent = v; r.style.setProperty('--v', v / VOL_MAX); };
    render(bgmRange, state.bgmVol); render(seRange, state.seVol);
    bgmRange.addEventListener('input', () => { setVolume('bgm', +bgmRange.value); render(bgmRange, state.bgmVol); });
    seRange.addEventListener('input', () => {
      setVolume('se', +seRange.value); render(seRange, state.seVol);
      // 効果音の大きさが分かるよう、試しに1音鳴らす（連続操作では間引く）
      const now = performance.now();
      if (state.se && ac && now - lastPreview > 120) { lastPreview = now; se('select'); }
    });
    const open = (on) => { panel.hidden = !on; toggle.setAttribute('aria-expanded', on); };
    toggle.addEventListener('click', () => open(panel.hidden));
    document.addEventListener('pointerdown', (e) => {
      if (!panel.hidden && !panel.contains(e.target) && e.target !== toggle) open(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !panel.hidden) { open(false); toggle.focus(); }
    });
  }

  // ---- ON/OFF ボタン ----
  function bind(bgmBtn, seBtn) {
    const render = () => {
      bgmBtn.textContent = `BGM ${state.bgm ? 'ON' : 'OFF'}`;
      seBtn.textContent = `SE ${state.se ? 'ON' : 'OFF'}`;
      bgmBtn.setAttribute('aria-pressed', state.bgm);
      seBtn.setAttribute('aria-pressed', state.se);
    };
    bgmBtn.addEventListener('click', () => {
      state.bgm = !state.bgm; save(); render();
      if (state.bgm) startBgm(); else stopBgm();
    });
    seBtn.addEventListener('click', () => {
      state.se = !state.se; save(); render();
      if (state.se && ensure()) SE.select();
    });
    render();
    // 自動再生制限のため、最初の操作（クリック・タップ・キー入力）のときに音を準備して鳴らし始める。
    // 最小化やタブ切替から戻ったあとも、ブラウザによっては操作があるまで音を再開させてくれないので、
    // このリスナーは外さずに置いておき、操作のたびに止まっていないか確かめる（動いていれば何もしない）。
    const onGesture = () => {
      if (!state.bgm && !state.se) return;
      if (!ensure()) return;
      wake();
      if (state.bgm && !seqTimer) startBgm();
    };
    for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(ev, onGesture, { capture: true, passive: true });
    // タブを隠したら止め、戻ったら再開する（再開を断られた場合は次の操作で再開する）
    document.addEventListener('visibilitychange', () => {
      if (!ac) return;
      if (document.hidden) ac.suspend().catch(() => {});
      else if (state.bgm || state.se) wake();
    });
    // 一部のブラウザは bfcache から戻ると visibilitychange が来ないので pageshow でも再開する
    addEventListener('pageshow', () => { if (ac && (state.bgm || state.se)) wake(); });
  }
  return { bind, bindVolume, se };
})();
