'use strict';
// ランク：累計ポイント（geoq-jp-score の points）だけから決める。
// ランク用の保存データは持たない。ポイントはリセット以外で減らないので、ランクも上がる一方になる。
// 既に遊んでいる人も、読み込んだ時点のポイントに見合ったランクで表示される。
// ※ 区切り（min）を後から引き上げると既存プレイヤーのランクが下がるので、引き上げないこと。
const Rank = (() => {
  // バッジは 16×16 ドットの絵。文字が色を表す（. = 透明）
  //  k 輪郭 / a 地の色 / b ハイライト / c 影 / s 刻印（星など） / r リボン / g 宝石 / w 白い光
  const MEDAL = [   // リボン付きメダル
    '..kkkk....kkkk..',
    '..krrk....krrk..',
    '...krrk..krrk...',
    '....krrkkrrk....',
    '.....krrrrk.....',
    '.....kkkkkk.....',
    '....kbbaaaak....',
    '...kbaaaaaaak...',
    '..kbaaaaaaaack..',
    '..kbaaaaaaaack..',
    '..kaaaaaaaaack..',
    '..kaaaaaaaaack..',
    '...kaaaaaacck...',
    '....kaaaccck....',
    '.....kkkkkk.....',
    '................',
  ];
  const ROOKIE = [  // リボンなしのメダルに若葉
    '................',
    '................',
    '................',
    '.....kkkkkk.....',
    '....kbbaaaak....',
    '...kbaaaaaaak...',
    '..kbagaaaagack..',
    '..kbaggaaggack..',
    '..kaaaggggaack..',
    '..kaaaaggaaack..',
    '..kaaaasaaaack..',
    '...kaaasaaacck..',
    '....kaaaccck....',
    '.....kkkkkk.....',
    '................',
    '................',
  ];
  const STAR_MEDAL = [   // メダルに星の刻印
    '..kkkk....kkkk..',
    '..krrk....krrk..',
    '...krrk..krrk...',
    '....krrkkrrk....',
    '.....krrrrk.....',
    '.....kkkkkk.....',
    '....kbbssaak....',
    '...kbaassaaak...',
    '..kbssssssssck..',
    '..kbassssssack..',
    '..kaaassssaack..',
    '..kaassaassack..',
    '...kasaaaasck...',
    '....kaaaccck....',
    '.....kkkkkk.....',
    '................',
  ];
  const GOLD = [   // 星のメダル＋きらめき
    'w.kkkk....kkkk.w',
    '..krrk....krrk..',
    '...krrk..krrk...',
    '....krrkkrrk....',
    '.....krrrrk.....',
    '.....kkkkkk.....',
    '....kbbssaak....',
    '.w.kbaassaaak...',
    'wwkbssssssssck..',
    '.wkbassssssack..',
    '..kaaassssaack.w',
    '..kaassaassackww',
    '...kasaaaasck..w',
    '....kaaaccck....',
    '.....kkkkkk.....',
    '................',
  ];
  const SHIELD = [  // 星の盾
    '................',
    '..kkkkkkkkkkkk..',
    '..kbbaaaaaaack..',
    '..kbaaassaaack..',
    '..kbaaassaaack..',
    '..kbssssssssck..',
    '..kbassssssack..',
    '..kbaassssaack..',
    '..kbassaassack..',
    '..kbasaaaasack..',
    '...kbaaaaaack...',
    '...kaaaaaaack...',
    '....kaaaaack....',
    '.....kaaack.....',
    '......kack......',
    '.......kk.......',
  ];
  const DIAMOND = [ // 宝石
    '................',
    '.......w........',
    '......www.......',
    '...kkkkwkkkkk...',
    '..kbwbbabbaaak..',
    '.kbwbbaabbaaack.',
    'kkkkkkkkkkkkkkkk',
    '.kbbaaaabaaacck.',
    '..kbaaaabaaack..',
    '...kbaaabaack...',
    '....kbaabacck...',
    '.....kbabaak....',
    '......kbacck....',
    '.......kack.....',
    '........kk......',
    '................',
  ];
  const WINGED = [  // 翼の盾
    '................',
    '................',
    '.....kkkkkk.....',
    'kkk..kbaack..kkk',
    'krrk.kbssck.krrk',
    'krgrrksssskrrgrk',
    '.krgrkbssckrgrk.',
    '.kgrrkbaackrrgk.',
    '..krgkbaackgrk..',
    '..kkkkbaackkkk..',
    '.....kbaack.....',
    '.....kbaack.....',
    '......kack......',
    '.......kk.......',
    '................',
    '................',
  ];
  const CROWN = [   // 王冠
    '................',
    'w......w.......w',
    '..k....kk....k..',
    '.kgk..kggk..kgk.',
    '.kak..kaak..kak.',
    '.kaak.kaak.kaak.',
    '.kaaakaaaakaaak.',
    '.kbaaaaaaaaaaak.',
    '.kbaaaaaaaaaack.',
    '.kkkkkkkkkkkkkk.',
    '.kbrbbbgbbbrbbk.',
    '.kbbbbbbbbbbbck.',
    '.kccccccccccccc.',
    '.kkkkkkkkkkkkkk.',
    '.w............w.',
    '................',
  ];

  const RANKS = [
    { id: 'rookie', name: 'ルーキー', min: 0, art: ROOKIE,
      pal: { k: '#142338', a: '#7fa3b8', b: '#b8d4e2', c: '#4f7088', g: '#8fe0a0', s: '#3f7a4a' } },
    { id: 'bronze', name: 'ブロンズ', min: 500, art: MEDAL,
      pal: { k: '#2a1608', a: '#c07a3a', b: '#e8a868', c: '#8a4f20', r: '#3f6488' } },
    { id: 'silver', name: 'シルバー', min: 2000, art: STAR_MEDAL,
      pal: { k: '#1c2630', a: '#b8c4cc', b: '#f0f6f8', c: '#7d8a94', s: '#7d8a94', r: '#2f5fa8' } },
    { id: 'gold', name: 'ゴールド', min: 5000, art: GOLD,
      pal: { k: '#3a2400', a: '#ffce54', b: '#fff0b8', c: '#c8902a', s: '#c8902a', r: '#c8302a', w: '#ffffff' } },
    { id: 'platinum', name: 'プラチナ', min: 12000, art: SHIELD,
      pal: { k: '#18303c', a: '#cfe6ee', b: '#ffffff', c: '#8fb0c0', s: '#4f9ec4' } },
    { id: 'diamond', name: 'ダイヤ', min: 25000, art: DIAMOND,
      pal: { k: '#0a2a3a', a: '#5fd8f0', b: '#c8f6ff', c: '#2a8ab0', w: '#ffffff' } },
    { id: 'elite', name: 'エリート', min: 50000, art: WINGED,
      pal: { k: '#1e0f38', a: '#9a6ad8', b: '#c8a8f0', c: '#5e3a98', s: '#ffce54', r: '#ffce54', g: '#c8902a' } },
    { id: 'master', name: 'マスター', min: 100000, art: CROWN,
      pal: { k: '#3a1000', a: '#ffce54', b: '#fff0b8', c: '#c8902a', g: '#ff4a5a', r: '#4ab0ff', w: '#ffffff' } },
  ];

  // ポイントからランクの番号（0〜7）を求める。数値でない値はルーキー扱い
  function indexOf(points) {
    const p = Number.isFinite(points) ? points : 0;
    let i = 0;
    while (i + 1 < RANKS.length && p >= RANKS[i + 1].min) i++;
    return i;
  }
  function of(points) { return RANKS[indexOf(points)]; }
  // 次のランクと、そこまでの残りポイント・進み具合（0〜1）。最高ランクなら null
  function progress(points) {
    const i = indexOf(points);
    const next = RANKS[i + 1];
    if (!next) return null;
    const cur = RANKS[i];
    return { next, remain: next.min - points, ratio: (points - cur.min) / (next.min - cur.min) };
  }

  // バッジの SVG を作る。横に続く同じ色のドットは1つの rect にまとめて要素数を減らす
  const NS = 'http://www.w3.org/2000/svg';
  function badge(rank, size = 32) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('class', `badge rank-${rank.id}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    rank.art.forEach((row, y) => {
      for (let x = 0; x < 16;) {
        const ch = row[x];
        let n = 1;
        while (x + n < 16 && row[x + n] === ch) n++;
        const fill = rank.pal[ch];
        if (fill) {
          const r = document.createElementNS(NS, 'rect');
          r.setAttribute('x', x); r.setAttribute('y', y);
          r.setAttribute('width', n); r.setAttribute('height', 1);
          r.setAttribute('fill', fill);
          svg.appendChild(r);
        }
        x += n;
      }
    });
    return svg;
  }

  return { RANKS, indexOf, of, progress, badge };
})();
