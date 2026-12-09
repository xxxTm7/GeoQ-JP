'use strict';
// 雲と波のテクスチャを起動時に生成する（外部画像を使わない）。
// 端がつながる（タイル可能な）バリューノイズを canvas に描き、CSS の背景として流す。

function makeTileableNoise(size, octaves, baseFreqX, baseFreqY, seed) {
  let s = seed;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const fx = baseFreqX << o, fy = baseFreqY << o;
    const lattice = new Float32Array(fx * fy);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * fy, y0 = Math.floor(gy), ty = gy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % fy) * fx, r1 = ((y0 + 1) % fy) * fx;
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * fx, x0 = Math.floor(gx), tx = gx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const c0 = x0 % fx, c1 = (x0 + 1) % fx;
        const a = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * sx;
        const b = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * sx;
        out[y * size + x] += (a + (b - a) * sy) * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function noiseToDataURL(size, noise, shade) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < noise.length; i++) {
    const [r, g, b, a] = shade(noise[i]);
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = a;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

function smooth(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function initEarthTextures() {
  const root = document.documentElement.style;
  // 雲：しきい値より濃いところだけ白く残す
  const cloud = makeTileableNoise(256, 6, 3, 3, 7);
  root.setProperty('--tex-cloud', `url(${noiseToDataURL(256, cloud, (n) => {
    const a = smooth(0.5, 0.78, n);
    return [255, 255, 255, Math.round(a * 235)];
  })})`);
  root.setProperty('--tex-cloud-shadow', `url(${noiseToDataURL(256, cloud, (n) => {
    const a = smooth(0.5, 0.78, n);
    return [0, 12, 30, Math.round(a * 120)];
  })})`);
  // 高層の薄い雲（別のパターン）
  const haze = makeTileableNoise(256, 5, 2, 4, 23);
  root.setProperty('--tex-haze', `url(${noiseToDataURL(256, haze, (n) => {
    const a = smooth(0.55, 0.85, n);
    return [235, 245, 255, Math.round(a * 140)];
  })})`);
  // 波：横に長いすじ模様。明るい筋だけを細く残す
  const wave = makeTileableNoise(256, 4, 3, 9, 91);
  root.setProperty('--tex-wave', `url(${noiseToDataURL(256, wave, (n) => {
    const a = smooth(0.6, 0.75, n) * (1 - smooth(0.78, 0.9, n));
    return [200, 235, 255, Math.round(a * 38)];
  })})`);
}

initEarthTextures();
