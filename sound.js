'use strict';
// レトロ風（チップチューン）のBGM（オリジナル3曲を2〜4分ごとにランダムで切り替え）と効果音。Web Audio API で波形から直接作っているので、外部の音源ファイルは使っていない。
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

  let ac = null, master, bgmBus, seBus, noiseBuf, waves = {};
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
    // 幅の狭いパルス波（ファミコン風の細い音色）。最初に1回だけ作る
    waves = { pulse25: pulseWave(0.25), pulse12: pulseWave(0.125) };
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
  // デューティ比 duty のパルス波をフーリエ級数（32倍音）で作る
  function pulseWave(duty) {
    const N = 32, re = new Float32Array(N), im = new Float32Array(N);
    for (let n = 1; n < N; n++) {
      re[n] = 2 / (n * Math.PI) * Math.sin(2 * Math.PI * n * duty);
      im[n] = 2 / (n * Math.PI) * (1 - Math.cos(2 * Math.PI * n * duty));
    }
    return ac.createPeriodicWave(re, im);
  }

  // 1音：矩形波・三角波などを短いエンベロープで鳴らす
  function tone(bus, type, midi, t, dur, vol = 1, slideTo = null) {
    const o = ac.createOscillator(), g = ac.createGain();
    if (waves[type]) o.setPeriodicWave(waves[type]); else o.type = type;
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

  // ---- BGM：オリジナル曲3曲。どれも8小節を8分音符単位で繰り返す ----
  // lead / bass の数値はMIDIノート番号（bass は小節の根音からの差）。0 は休み、H は直前の音をのばす。
  // drums は1小節分（8分音符×8）の文字列で、x の位置で鳴らす。
  const H = -1;
  const SONGS = [
    { // 1曲目：Am - F - C - G（もとからある曲。音は変えていない）
      id: 'tabidachi', tempo: 132,
      lead: [
        69, 72, 76, 72, 69, 0, 76, 74,   72, 0, 69, 72, 77, 76, 74, 72,
        72, 76, 79, 76, 72, 0, 79, 77,   74, 0, 71, 74, 79, 77, 76, 74,
        76, 0, 76, 77, 79, 0, 76, 72,    77, 0, 77, 76, 74, 72, 69, 72,
        74, 0, 74, 76, 77, 79, 77, 74,   76, 0, 71, 68, 71, 0, 0, 0,
      ],
      leadWave: 'square', leadVol: 0.5,
      roots: [45, 41, 48, 43, 45, 41, 43, 40],          // A F C G A F G E
      bassPat: [0, 12, 0, 12, 0, 12, 0, 12], bassVol: 0.9,
      drums: { kick: 'x...x...', snare: '..x...x.', hat: 'xx.xxx.x' }, snareVol: 0.35, hatVol: 0.12,
    },
    { // 2曲目：D - Bm - G - A - D - F#m - G - A。明るく弾む旅の曲（25%パルス波）
      id: 'hareru', tempo: 144,
      lead: [
        81, 0, 78, 81, 86, 0, 85, 86,    83, 0, 78, 74, 71, 74, 78, 0,
        79, 0, 83, 86, 83, 0, 79, 83,    81, H, H, 76, 73, 76, 81, 0,
        78, 0, 81, 78, 74, 0, 78, 81,    85, 0, 81, 78, 73, 0, 78, 81,
        83, 81, 79, 83, 86, 0, 83, 79,   81, H, 76, 0, 73, 76, 79, 0,
      ],
      leadWave: 'pulse25', leadVol: 0.5,
      roots: [50, 47, 43, 45, 50, 42, 43, 45],          // D B G A D F# G A
      bassPat: [0, 12, 7, 12, 0, 12, 7, 12], bassVol: 0.85,
      drums: { kick: 'x...x..x', snare: '..x...x.', hat: '.x.x.x..' }, snareVol: 0.3, hatVol: 0.1,
    },
    { // 3曲目：Em - C - G - D - Em - C - Am - B。ゆったりした凪の曲（三角波の主旋律＋細い分散和音）
      id: 'nagi', tempo: 100,
      lead: [
        83, H, H, 81, 79, H, 78, 79,     76, H, H, H, 0, 72, 76, 79,
        79, H, 74, 79, 83, H, 81, 79,    78, H, H, H, 0, 0, 74, 76,
        79, H, H, 78, 76, H, 71, 76,     79, H, 76, 79, 84, H, 83, 81,
        81, H, H, 79, 76, H, 72, 76,     75, H, H, H, 78, H, 71, H,
      ],
      leadWave: 'triangle', leadVol: 0.75,
      roots: [40, 48, 43, 50, 40, 48, 45, 47],          // E C G D E C A B
      bassPat: [0, H, H, 7, 12, H, 7, H], bassVol: 0.8,
      arp: {
        chords: [[64, 67, 71], [64, 67, 72], [62, 67, 71], [62, 66, 69],
                 [64, 67, 71], [64, 67, 72], [64, 69, 72], [63, 66, 71]],
        pat: [0, 1, 2, 1, 0, 1, 2, 1], wave: 'pulse12', vol: 0.2,
      },
      drums: { kick: 'x.....x.', snare: '....x...', hat: '..x...x.' }, snareVol: 0.18, hatVol: 0.08,
    },
  ];
  const SWITCH_MIN = 120, SWITCH_MAX = 240;   // 曲を替えるまでの演奏時間（秒）。この範囲でランダム
  const FADE_OUT = 3, FADE_IN = 2.5, GAP = 0.4;   // つなぎ目：フェードアウト → 少し間 → フェードイン
  const pickTarget = () => SWITCH_MIN + Math.random() * (SWITCH_MAX - SWITCH_MIN);
  // 今と違う曲をランダムに選ぶ（同じ曲が続かない）
  const pickOther = (i) => (i + 1 + Math.floor(Math.random() * (SONGS.length - 1))) % SONGS.length;
  let cur = Math.floor(Math.random() * SONGS.length);   // サイトを開いた最初の曲からランダム
  let target = pickTarget(), played = 0;                // played は今の曲を実際に鳴らした秒数（止まっていた時間は数えない）

  // 長さを H（のばし）の数から求める
  function heldSteps(arr, i, len) {
    let n = 1;
    while (n < len && arr[(i + n) % len] === H) n++;
    return n;
  }
  let seqTimer = null, nextT = 0, step = 0, voice = null, fadeEnd = null;
  // 曲ごとの音量つまみ（フェードに使う）。BGM全体の音量 bgmBus の手前に入れる
  function newVoice(t, fadeIn) {
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + fadeIn);
    g.connect(bgmBus);
    return g;
  }
  function dropVoice(g, delay) {
    // 鳴り終わってから外す（すぐ外すと予約済みの音がブツッと切れる）
    setTimeout(() => { try { g.disconnect(); } catch (_) {} }, delay * 1000);
  }
  function playStep(song, t, stp) {
    const S = 60 / song.tempo / 2;   // 8分音符の長さ（秒）
    const len = song.lead.length, i = stp % len;
    const bar = Math.floor(stp / 8) % song.roots.length, beat = stp % 8;
    const m = song.lead[i];
    if (m > 0) {
      const n = heldSteps(song.lead, i, len);
      tone(voice, song.leadWave, m, t, n === 1 ? S * 0.85 : S * (n - 0.15), song.leadVol);
    }
    const b = song.bassPat[beat];
    if (b !== null && b !== H) {
      const n = heldSteps(song.bassPat, beat, 8);
      tone(voice, 'triangle', song.roots[bar] + b, t, n === 1 ? S * 0.9 : S * (n - 0.1), song.bassVol);
    }
    if (song.arp) tone(voice, song.arp.wave, song.arp.chords[bar][song.arp.pat[beat]], t, S * 0.6, song.arp.vol);
    const d = song.drums;
    if (d.kick[beat] === 'x') kick(voice, t);
    if (d.snare[beat] === 'x') noise(voice, t, 0.09, song.snareVol, 1800);
    if (d.hat[beat] === 'x') noise(voice, t, 0.03, song.hatVol, 7000);
    return S;
  }
  function schedule() {
    // 止まっていた間に時計が進んでいたら、遅れた分をまとめて鳴らさず今から続ける
    if (nextT < ac.currentTime - 0.1) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 0.25) {
      if (fadeEnd !== null && nextT >= fadeEnd) {
        // フェードアウトが終わったので次の曲へ。少し間をあけてフェードイン
        dropVoice(voice, 1);
        nextT = Math.max(nextT, fadeEnd + GAP);
        cur = pickOther(cur); target = pickTarget(); played = 0; step = 0; fadeEnd = null;
        voice = newVoice(nextT, FADE_IN);
        continue;
      }
      if (fadeEnd === null && played >= target && step % 8 === 0) {
        // 決めた時間を過ぎたら、小節の頭からフェードアウトを始める（その間も今の曲は流れ続ける）
        voice.gain.cancelScheduledValues(nextT);
        voice.gain.setValueAtTime(1, nextT);
        voice.gain.linearRampToValueAtTime(0, nextT + FADE_OUT);
        fadeEnd = nextT + FADE_OUT;
      }
      const S = playStep(SONGS[cur], nextT, step);
      nextT += S; step++; played += S;
    }
  }
  function startBgm() {
    if (seqTimer || !ensure()) return;
    // フェードアウトの途中で止めていたら、そのまま次の曲から始める
    if (fadeEnd !== null) { cur = pickOther(cur); target = pickTarget(); played = 0; fadeEnd = null; }
    nextT = ac.currentTime + 0.05; step = 0;
    voice = newVoice(nextT, 0.6);
    schedule();
    seqTimer = setInterval(schedule, 60);
  }
  function stopBgm() {
    clearInterval(seqTimer); seqTimer = null;
    if (voice) {
      // 予約済みの音を短く絞ってから外す
      if (ac && ac.state !== 'closed') {
        const t = ac.currentTime;
        voice.gain.cancelScheduledValues(t);
        voice.gain.setValueAtTime(voice.gain.value, t);
        voice.gain.linearRampToValueAtTime(0, t + 0.05);
      }
      dropVoice(voice, 0.3);
      voice = null;
    }
  }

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
  // 確認用：今の曲と切り替えまでの残り（画面には出さない）
  const bgmInfo = () => ({ song: SONGS[cur].id, played, target, fading: fadeEnd !== null });
  return { bind, bindVolume, se, bgmInfo };
})();
