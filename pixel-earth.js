'use strict';
// 上空から見た日本をドット絵で描く。
// 画面を PX ピクセル四方のドットに区切った低解像度キャンバスに描き、CSS で拡大表示する。
// 海・雲のアニメーションは FPS 回/秒だけ再描画する（重いフィルタや合成は使わない）。
const PixelEarth = (() => {
  const PX = 3;          // 1ドットの大きさ（CSS px）
  const FPS = 6;         // アニメーションの更新回数/秒

  // パレット（ドット絵らしく色数を絞る）
  const C = {
    deep: [12, 34, 66], sea: [20, 56, 98], sea2: [26, 70, 116], glint: [120, 186, 230],
    shallow: [46, 120, 160], shallow2: [70, 150, 180], foam: [190, 228, 240],
    land: [[150, 160, 118], [118, 146, 86], [92, 130, 70], [70, 112, 58]], // 北→南
    other: [92, 104, 96], otherDark: [78, 90, 84],   // 周辺国の陸地（クイズの対象外なので彩度を落とす）
    landDark: [[128, 138, 98], [98, 124, 70], [74, 108, 56], [54, 92, 46]],
    border: [44, 64, 38],
    gold: [255, 206, 84], gold2: [255, 236, 160], goldEdge: [196, 132, 30],
    coral: [255, 120, 104], coral2: [190, 70, 60],
    cloud: [244, 248, 252], cloud2: [200, 214, 228], shadow: [0, 0, 0],
    frame: [120, 160, 190],
  };

  let canvas, ctx, W = 0, H = 0, img = null;
  let code = null;        // 各ドットの都道府県コード（0=海）
  let other = null;       // 日本以外の陸地（1=陸）
  let coast = null;       // 海のうち陸に接するドット（1=接する, 2=2ドット以内）
  let edge = null;        // 都道府県の境目のドット（1=境目。上か左が別の県）
  let base = null;        // 動かない部分の色（地表・周辺国・浅瀬・外洋の濃淡）。毎フレーム計算し直さないよう layout で作る
  let noise = null;       // 地表・波・雲に使うノイズ（タイル可能）
  const NS = 128;         // ノイズの一辺（2の累乗。座標の折り返しをビット演算で行う）
  let lit = new Set();
  let target = null;      // { codes: [JISコード…], ok, boxes: [[x0,y0,x1,y1]…] }（山や川など複数県にまたがる正解は複数）
  let frame = 0, timer = null;
  let map = null;         // 地図の配置 { s, ox, oy }
  let insetBox = null;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- タイル可能なバリューノイズ ----
  function makeNoise(size, octaves, fx0, fy0, seed) {
    let s = seed;
    const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const out = new Float32Array(size * size);
    let amp = 1, total = 0;
    for (let o = 0; o < octaves; o++) {
      const fx = fx0 << o, fy = fy0 << o;
      const L = new Float32Array(fx * fy);
      for (let i = 0; i < L.length; i++) L[i] = rand();
      for (let y = 0; y < size; y++) {
        const gy = (y / size) * fy, y0 = Math.floor(gy), t = gy - y0, sy = t * t * (3 - 2 * t);
        const r0 = (y0 % fy) * fx, r1 = ((y0 + 1) % fy) * fx;
        for (let x = 0; x < size; x++) {
          const gx = (x / size) * fx, x0 = Math.floor(gx), u = gx - x0, sx = u * u * (3 - 2 * u);
          const c0 = x0 % fx, c1 = (x0 + 1) % fx;
          const a = L[r0 + c0] + (L[r0 + c1] - L[r0 + c0]) * sx;
          const b = L[r1 + c0] + (L[r1 + c1] - L[r1 + c0]) * sx;
          out[y * size + x] += (a + (b - a) * sy) * amp;
        }
      }
      total += amp; amp *= 0.5;
    }
    for (let i = 0; i < out.length; i++) out[i] /= total;
    return out;
  }
  const cloudNoise = makeNoise(NS, 5, 3, 3, 7);
  const waveNoise = makeNoise(NS, 3, 4, 12, 91);
  const landNoise = makeNoise(NS, 4, 8, 8, 3);
  // 整数座標 (x, y) のノイズ値。負の座標も NS で折り返す（& (NS-1) は NS が2の累乗のときの剰余と同じ）
  const nz = (n, x, y) => n[(y & (NS - 1)) * NS + (x & (NS - 1))];
  // 4x4 ベイヤー行列（ディザ用）
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
  const dither = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];

  // ---- 地図をドットに焼き込む ----
  function layout() {
    const vw = innerWidth, vh = innerHeight;
    W = Math.ceil(vw / PX); H = Math.ceil(vh / PX);
    canvas.width = W; canvas.height = H;
    img = ctx.createImageData(W, H);

    // 地図を置く領域（CSS の配置に合わせる）
    const mobile = vw <= 860;
    const rx = mobile ? 0 : W * 0.38, ry = mobile ? 50 / PX : 0;
    const rw = W - rx, rh = mobile ? H * 0.58 - ry : H;
    const pad = mobile ? 2 : 1;   // スマホは端の北海道東部が画面の縁に付かないよう少し余白を残す
    // viewBox の余白（各辺7）を除いた、陸地ぎりぎりの範囲で拡大率を決める
    const [vx, vy, vwB, vhB] = MAP_VIEWBOX.split(' ').map(Number).map((v, i) => v + (i < 2 ? 7 : -14));
    const s = Math.min((rw - pad * 2) / vwB, (rh - pad * 2) / vhB);
    map = { s, ox: rx + (rw - vwB * s) / 2 - vx * s, oy: ry + (rh - vhB * s) / 2 - vy * s };

    const I = MAP_INSET;
    insetBox = [Math.round(I.x * s + map.ox), Math.round(I.y * s + map.oy), Math.round((I.x + I.w) * s + map.ox), Math.round((I.y + I.h) * s + map.oy)];

    // 都道府県ごとに塗って、半分以上覆われたドットにそのコードを割り当てる
    code = new Uint8Array(W * H);
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const o = off.getContext('2d', { willReadFrequently: true });
    o.setTransform(s, 0, 0, s, map.ox, map.oy);
    // 周辺国の陸地（実際の位置関係のまま）。沖縄の枠（インセット）の中は海にする
    other = new Uint8Array(W * H);
    if (typeof FOREIGN_PATH !== 'undefined') {
      o.fill(new Path2D(FOREIGN_PATH));
      const d = o.getImageData(0, 0, W, H).data;
      const [ix0, iy0, ix1, iy1] = insetBox;
      for (let i = 0; i < other.length; i++) {
        if (d[i * 4 + 3] < 110) continue;
        const x = i % W, y = (i / W) | 0;
        if (x >= ix0 && x <= ix1 && y >= iy0 && y <= iy1) continue;
        other[i] = 1;
      }
    }
    for (const k of Object.keys(PREF_PATHS)) {
      o.save(); o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, W, H); o.restore();
      o.fill(new Path2D(PREF_PATHS[k]));
      const d = o.getImageData(0, 0, W, H).data;
      const c = Number(k);
      for (let i = 0; i < code.length; i++) if (d[i * 4 + 3] >= 110 && !code[i]) code[i] = c;
    }
    // 1ドットも割り当てられなかった小さな県は、中心の1ドットを必ず確保する
    for (const k of Object.keys(PREF_PATHS)) {
      const c = Number(k);
      if (code.includes(c)) continue;
      o.save(); o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, W, H); o.restore();
      o.fill(new Path2D(PREF_PATHS[k]));
      const d = o.getImageData(0, 0, W, H).data;
      let best = -1, bi = -1;
      for (let i = 0; i < code.length; i++) if (d[i * 4 + 3] > best) { best = d[i * 4 + 3]; bi = i; }
      if (bi >= 0) code[bi] = c;
    }
    // 海岸からの距離（2ドットまで）
    coast = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (code[i] || other[i]) continue;
      let near = 0;
      for (let dy = -2; dy <= 2 && near !== 1; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H || !(code[yy * W + xx] || other[yy * W + xx])) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (dist === 1) { near = 1; break; }
        near = 2;
      }
      coast[i] = near;
    }
    // 動かない部分の色を先に決めておく（draw は波・泡・雲・点灯など動く部分だけを計算する）
    edge = new Uint8Array(W * H);
    base = new Array(W * H).fill(null);
    for (let y = 0; y < H; y++) {
      const band = Math.min(3, Math.max(0, Math.floor((y / H) * 4.2 - 0.3)));   // 地表の色：北→南
      for (let x = 0; x < W; x++) {
        const i = y * W + x, c = code[i], dv = dither(x, y);
        if (c) {
          edge[i] = isBorder(x, y, c) ? 1 : 0;
          base[i] = edge[i] ? C.border
            : nz(landNoise, x, y) + (dv - 0.5) * 0.12 > 0.52 ? C.landDark[band] : C.land[band];
        } else if (other[i]) {
          base[i] = nz(landNoise, x, y) + (dv - 0.5) * 0.12 > 0.52 ? C.otherDark : C.other;
        } else if (coast[i] === 2) {
          base[i] = dv > 0.5 ? C.shallow : C.sea2;
        } else if (coast[i] === 0) {
          // 外洋：濃淡をディザで混ぜる
          const g = (x / W) * 0.6 + (y / H) * 0.4;
          base[i] = g + (dv - 0.5) * 0.35 > 0.55 ? C.deep : C.sea;
        }
      }
    }
    if (target) target.boxes = target.codes.map(bbox);
    draw();
  }

  function bbox(c) {
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (code[y * W + x] !== c) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : [x0, y0, x1, y1];
  }

  // ---- 1フレーム描画 ----
  function draw() {
    const d = img.data;
    const t = frame;
    const cloudDX = Math.floor(t / 2);     // 雲は2フレームで1ドット、西から東へ
    const blink = (t >> 1) & 1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const c = code[i];
        const dv = dither(x, y);
        let col;
        if (c) {
          if (target && !target.ok && target.codes.includes(c) && !lit.has(c)) {
            col = blink ? C.coral : C.coral2;
          } else if (lit.has(c)) {
            col = edge[i] ? C.goldEdge : ((x * 5 + y * 3 + t) % 17 === 0 ? C.gold2 : C.gold);
          } else {
            col = base[i];   // 境目か地表
          }
        } else if (coast[i] === 1) {
          // 波打ち際：泡がゆっくり明滅
          col = ((x * 7 + y * 3 + t) % 11 === 0) ? C.foam : C.shallow2;
        } else {
          col = base[i];   // 周辺国の陸地・浅瀬・外洋（周辺国の陸地は coast が 0）
          if (coast[i] === 0 && !other[i]) {
            // 外洋：波のきらめきを横に流す
            const w = nz(waveNoise, x - t, y + (t >> 2));
            if (w > 0.66 && w < 0.69 && (y & 1) === 0) col = C.glint;
            else if (w > 0.6 && w < 0.66 && dv > 0.7) col = C.sea2;
          }
        }
        let r = col[0], gg = col[1], b = col[2];
        // 雲の影（右下にずらした雲で暗くする）
        const sh = nz(cloudNoise, x - 4 - cloudDX, y - 5);
        if (sh + (dv - 0.5) * 0.08 > 0.68) { r *= 0.62; gg *= 0.66; b *= 0.72; }
        // 雲
        const cv = nz(cloudNoise, x - cloudDX, y) + (dv - 0.5) * 0.06;
        if (cv > 0.76) { r = C.cloud[0]; gg = C.cloud[1]; b = C.cloud[2]; }
        else if (cv > 0.71) { r = C.cloud2[0]; gg = C.cloud2[1]; b = C.cloud2[2]; }
        else if (cv > 0.68 && dv > 0.5) { r = (r + C.cloud2[0]) / 2; gg = (gg + C.cloud2[1]) / 2; b = (b + C.cloud2[2]) / 2; }
        d[i * 4] = r; d[i * 4 + 1] = gg; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
      }
    }
    drawInsetFrame(d);
    if (target) for (const box of target.boxes) if (box) drawReticle(d, box, target.ok ? C.gold : C.coral, blink);
    ctx.putImageData(img, 0, 0);
    if (onFrame) onFrame();
  }

  function isBorder(x, y, c) {
    return (x > 0 && code[y * W + x - 1] !== c && code[y * W + x - 1] !== 0) ||
           (y > 0 && code[(y - 1) * W + x] !== c && code[(y - 1) * W + x] !== 0);
  }
  function put(d, x, y, col) {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2];
  }
  function drawInsetFrame(d) {
    const [x0, y0, x1, y1] = insetBox;
    for (let x = x0; x <= x1; x++) if ((x >> 1) & 1) { put(d, x, y0, C.frame); put(d, x, y1, C.frame); }
    for (let y = y0; y <= y1; y++) if ((y >> 1) & 1) { put(d, x0, y, C.frame); put(d, x1, y, C.frame); }
  }
  function drawReticle(d, box, col, blink) {
    const m = 2 + blink;   // 点滅に合わせて照準が1ドット広がる
    const x0 = box[0] - m - 1, y0 = box[1] - m - 1, x1 = box[2] + m + 1, y1 = box[3] + m + 1;
    const L = 3;
    for (let k = 0; k < L; k++) {
      put(d, x0 + k, y0, col); put(d, x0, y0 + k, col);
      put(d, x1 - k, y0, col); put(d, x1, y0 + k, col);
      put(d, x0 + k, y1, col); put(d, x0, y1 - k, col);
      put(d, x1 - k, y1, col); put(d, x1, y1 - k, col);
    }
  }

  // ---- 公開API ----
  let onFrame = null;
  function init(el, opts = {}) {
    canvas = el;
    ctx = canvas.getContext('2d');
    onFrame = opts.onFrame || null;
    layout();
    let rt = null;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(layout, 150); });
    start();
    document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  }
  function start() {
    if (reduceMotion || timer) return;
    timer = setInterval(() => { frame++; draw(); }, 1000 / FPS);
  }
  function stop() { clearInterval(timer); timer = null; }
  function setLit(set) { lit = new Set(set); if (code) draw(); }
  // codes：JISコード1つ、またはその配列。null で照準を消す
  function setTarget(codes, ok) {
    const list = codes == null ? [] : [].concat(codes);
    target = list.length ? { codes: list, ok, boxes: list.map(bbox) } : null;
    draw();
  }
  // 照準の位置を CSS px で返す（名前ラベルや引き出し線を重ねるため）
  function anchorOf(box) {
    const [x0, y0, x1, y1] = box;
    return { left: x0 * PX, right: (x1 + 4) * PX, top: (y0 - 4) * PX, viewW: W * PX,
      cx: ((x0 + x1 + 1) / 2) * PX, cy: ((y0 + y1 + 1) / 2) * PX, bottom: (y1 + 4) * PX };
  }
  // 県ごとの位置（targetsと同じ順。地図外の県は null）
  function targetAnchors() {
    return target ? target.boxes.map((b) => (b ? anchorOf(b) : null)) : [];
  }
  // すべての照準を囲む範囲（解説パネルを置くときに避ける領域）
  function targetAnchor() {
    const bs = target ? target.boxes.filter(Boolean) : [];
    if (!bs.length) return null;
    return anchorOf([Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])),
      Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))]);
  }
  return { init, setLit, setTarget, targetAnchor, targetAnchors };
})();
