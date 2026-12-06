// 外の視点：一定の大きさの台座の上を、景色が流れていく。編成は必ず全部入る縮尺にする。

import { CAR_LEN, type Scenery } from './data.ts';
import { carsOnPlatform, loadOfCar, mulberry32, randomLook, slotsPerCar, type Game, type Look } from './game.ts';
import { C30, hash, INK, Iso, shade } from './iso.ts';
import { drawPerson } from './people.ts';
import { decksOf } from './seats.ts';
import { type Track } from './track.ts';

const W0 = -11;
const W1 = 11;
const AHEAD = 30;
const BEHIND = 8;
const DEPTH = 3.6;
const CELL = 8;

type Band = [number, number, number, string, string];
const FRONT: Band[] = [
  [2.0, 5.6, 0, '#C8DFA8', '#9CC07F'],
  [5.6, 6.4, 0, '#E6DCC8', '#C9BBA2'],
  [6.4, 9.0, 0, '#BDB4A6', '#9A9184'],
  [9.0, 11, 0, '#C8DFA8', '#9CC07F'],
];
const BANDS: Record<Scenery, Band[]> = {
  coast: [
    [-11, -6.0, -0.35, '#9CC7D6', '#7FB0C2'],
    [-6.0, -3.3, 0, '#EAD9B0', '#D9C493'],
    [-3.3, -2.0, 0, '#C8DFA8', '#9CC07F'],
    [-2.0, 2.0, 0, '#DCCFB6', '#B9AC93'],
    ...FRONT,
  ],
  town: [[-11, -2.0, 0, '#C8DFA8', '#9CC07F'], [-2.0, 2.0, 0, '#DCCFB6', '#B9AC93'], ...FRONT],
  // 地下：コンクリートの床とバラスト、手前はホーム側の通路
  tunnel: [
    [-11, -3.6, 0, '#6B655C', '#4F4A44'],
    [-3.6, -2.0, 0, '#8C857B', '#6B655C'],
    [-2.0, 2.0, 0, '#7A746C', '#5E5852'],
    [2.0, 6.4, 0, '#9A9184', '#7A746C'],
    [6.4, 11, 0, '#6B655C', '#4F4A44'],
  ],
  street: [
    [-11, -4.2, 0, '#C8DFA8', '#9CC07F'],
    [-4.2, -2.6, 0, '#E6DCC8', '#C9BBA2'],
    [-2.6, 2.0, 0, '#BDB4A6', '#9A9184'],
    ...FRONT,
  ],
};

const ROOFS = ['#E4553A', '#3F62CF', '#E9B23E', '#6B655C', '#4E9E7E', '#F08E78'];
const WALLS = ['#FFFDF6', '#F3D27F', '#F7CCC5', '#FFFDF6', '#CFE6EE', '#EDE6D8'];
const CAR_COLORS = ['#6FC3A0', '#F0A79C', '#E9B23E', '#8299E0', '#F08E78'];
/** 路線ごとの車両の色（先頭から順に） */
let palette = CAR_COLORS;
export function setCarPalette(p: string[] | null) {
  palette = p ?? CAR_COLORS;
}
export const carColor = (k: number) => palette[k % palette.length];

const lookCache = new Map<number, Look>();
function lookOf(seed: number): Look {
  let l = lookCache.get(seed);
  if (!l) {
    l = randomLook(mulberry32(seed * 7919 + 13));
    lookCache.set(seed, l);
  }
  return l;
}

export interface ExtResult {
  /** 電車の画面上の範囲（タップ判定用） */
  train: { x0: number; y0: number; x1: number; y1: number };
  /** この描画で使った投影（障害のタップ判定などに使う） */
  iso: Iso;
  /** 使ったコース（あれば） */
  track?: Track;
  /** 引きモードかどうか */
  overview?: boolean;
}

/** 試作などで、台座の上に物を足すための口 */
export interface ExtOpts {
  /** 先頭より先に見せる距離 [m] */
  ahead?: number;
  /** 物の描画キューに足す（奥・線路・手前の順で並べ替えられる） */
  extra?: (iso: Iso, put: (x: number, y: number, f: () => void) => void) => void;
  /** 拡大率（1 = ふだん。大きいほど寄る） */
  zoom?: number;
  /** 寄ったときに中心にしたい x [m] */
  focus?: number;
  /** すべての上に描く */
  after?: (iso: Iso) => void;
  /** 曲がるジオラマ用のコース */
  track?: Track;
  /** 引きモード（区間全体など viewRange を画面に収める） */
  overview?: boolean;
  /** 引きモードで見せる距離範囲 [startS, endS] */
  viewRange?: [number, number];
}

let smoothS = 0;

export function drawExterior(ctx: CanvasRenderingContext2D, g: Game, w: number, top: number, bottom: number, opts: ExtOpts = {}): ExtResult {
  if (opts.track) return drawCurvedDiorama(ctx, g, w, top, bottom, opts);
  const trainLen = g.stats.cars * CAR_LEN;
  const xb0 = g.x + (opts.ahead ?? AHEAD);
  const xa0 = g.x - trainLen - BEHIND;
  // ズーム：見える長さを 1/zoom に。寄るほど注目点（focus）へ中心を寄せる
  const zoom = Math.max(0.5, Math.min(3, opts.zoom ?? 1));
  const c0 = (xa0 + xb0) / 2;
  const pull = Math.max(0, Math.min(1, 1 - 1 / zoom));
  const cz = c0 + ((opts.focus ?? c0) - c0) * pull;
  const half = (xb0 - xa0) / 2 / zoom;
  const xa = cz - half;
  const xb = cz + half;
  const Lv = xb - xa;
  // 幅は編成と前後の余白が収まるように、高さは台座全体が収まるように
  const byW = (w - 40) / ((Lv + 6) * C30);
  const byH = (bottom - top - 30) / ((Lv + (W1 - W0)) * 0.5 + DEPTH + 7);
  // 寄るときは台座の奥・手前がはみ出してもいい（電車を大きく見せる）
  const target = Math.min((w < 600 ? 6.4 : 9) * zoom, byW, byH * Math.max(1, zoom));
  smoothS = smoothS === 0 ? target : smoothS + (target - smoothS) * 0.08;
  const s = smoothS;
  const cx = (xa + xb) / 2;
  const cy = (top + bottom) / 2 + 6 + Math.max(0, zoom - 1) * 14;
  const iso = new Iso(ctx, s, w / 2 - cx * C30 * s, cy - cx * 0.5 * s);
  iso.clipX0 = xa;
  iso.clipX1 = xb;
  iso.clipY0 = W0;
  iso.clipY1 = W1;
  const t = g.time;

  // 景色の区間
  const segs = segments(g, xa, xb);
  const kindAt = (x: number): Scenery => (segs.find((sg) => x >= sg[0] && x < sg[1]) ?? segs[segs.length - 1])[2];

  // 台座の影と側面
  const sa = iso.P(xa, W1, -DEPTH);
  const sb = iso.P(xb, W1, -DEPTH);
  const sc = iso.P(xb, W0, -DEPTH);
  ctx.fillStyle = 'rgba(31,27,22,0.12)';
  ctx.beginPath();
  ctx.moveTo(sa[0] + 6, sa[1] + 10);
  ctx.lineTo(sb[0] + 6, sb[1] + 10);
  ctx.lineTo(sc[0] + 6, sc[1] + 10);
  ctx.lineTo(sc[0], sc[1]);
  ctx.lineTo(sb[0], sb[1]);
  ctx.lineTo(sa[0], sa[1]);
  ctx.closePath();
  ctx.fill();
  const under = kindAt(xb - 0.01) === 'tunnel';
  iso.rectX(xb, W0, W1, -DEPTH, -2.8, under ? '#5E5852' : '#8E6640');
  iso.rectY(W1, xa, xb, -DEPTH, -2.8, under ? '#4F4A44' : '#7A5636');
  iso.rectX(xb, W0, W1, -2.8, 0, under ? '#8C857B' : '#B98A5E');
  iso.rectY(W1, xa, xb, -2.8, 0, under ? '#7A746C' : '#A57A50');
  for (const b of BANDS[kindAt(xb - 0.01)]) {
    iso.rectX(xb, b[0], b[1], b[2] - 0.55, b[2], b[4], 0);
    if (b[2] < 0) iso.rectX(xb, b[0], b[1], -1.4, b[2], '#6FA0B3', 0);
  }
  iso.rectY(W1, xa, xb, -0.55, 0, under ? '#5E5852' : '#9CC07F', iso.lw * 0.6);
  for (let i = Math.floor(xa / 6); i < xb / 6; i++) {
    const sx = i * 6 + hash(i, 9) * 4;
    const dz = hash(i, 8) * 0.6;
    iso.rectY(W1, sx, sx + 0.8, -2.2 - dz, -1.95 - dz, '#8E6640', 0);
  }

  // 上面
  for (const [a, b, kind] of segs) {
    const sub = new Iso(ctx, s, iso.ox, iso.oy);
    sub.clipX0 = a;
    sub.clipX1 = b;
    sub.clipY0 = W0;
    sub.clipY1 = W1;
    for (const band of BANDS[kind]) sub.rectZ(a, b, band[0], band[1], band[2], band[3], 0);
    if (kind === 'coast') {
      const shift = (t * 0.6) % 6;
      for (let i = Math.floor(a / 6) - 1; i < b / 6 + 1; i++) {
        const wx = i * 6 + hash(i, 21) * 5 - shift;
        const wy = -10.7 + hash(i, 22) * 4.4;
        sub.rectZ(wx, wx + 2.2, wy, wy + 0.22, -0.33, '#E6F2F5', 0);
      }
      sub.rectZ(a, b, -6.3, -6.0, -0.33, '#FFFDF6', 0);
    }
    if (kind !== 'street') {
      for (let x = Math.ceil(a / 1.2) * 1.2; x < b; x += 1.2) sub.rectZ(x, x + 0.42, -1.5, 1.5, 0.05, kind === 'tunnel' ? '#5E5852' : '#9A8064', 0);
    }
    if (kind === 'tunnel') {
      // 第三軌条（地下鉄は架線ではなく横のレールから電気をとる）
      sub.rectZ(a, b, -1.35, -1.15, 0.3, '#C9A04A', 0);
      // 反対方向の線路（駅のホームの前は通らない）
      const plat = (x: number) => g.pos.some((stop, i) => x > stop - g.line.stations[i].platformCars * CAR_LEN - 2 && x < stop + 6);
      for (let x = Math.ceil(a / 1.2) * 1.2; x < b; x += 1.2) if (!plat(x)) sub.rectZ(x, x + 0.42, 2.6, 5.6, 0.05, '#5E5852', 0);
      for (let x = Math.ceil(a / 2) * 2; x < b; x += 2) {
        if (plat(x) || plat(x + 2)) continue;
        sub.rectZ(x, x + 2, 3.38, 3.54, 0.18, '#3A3631', 0);
        sub.rectZ(x, x + 2, 4.66, 4.82, 0.18, '#3A3631', 0);
        sub.rectZ(x, x + 2, 5.75, 5.95, 0.3, '#C9A04A', 0);
      }
      // 床の点検通路の白線
      sub.rectZ(a, b, 6.3, 6.45, 0.01, '#E9B23E', 0);
    }
  }
  iso.poly([[xa, W0, 0], [xb, W0, 0], [xb, W1, 0], [xa, W1, 0]], null);
  iso.rectZ(xa, xb, -0.72, -0.56, 0.18, '#6B655C', 0);
  iso.rectZ(xa, xb, 0.56, 0.72, 0.18, '#6B655C', 0);
  for (let rd = Math.ceil(xa / 4) * 4; rd < xb; rd += 4) iso.rectZ(rd, rd + 2, 7.64, 7.76, 0.01, '#FFFDF6', 0);

  // ホーム（平たいので先に描く）
  g.pos.forEach((stop, i) => {
    const st = g.line.stations[i];
    const p0 = stop - st.platformCars * CAR_LEN - 0.5;
    const p1 = stop + 4;
    if (!iso.inX(p0, p1)) return;
    iso.box(p0, p1, 2.1, 5.3, 0, 1.05, '#E6DCC8');
    iso.rectZ(p0, p1, 2.35, 2.55, 1.06, '#E9B23E', 0);
  });

  // ここから物（奥・線路・手前の3層で描く順を決める）
  const put = (x: number, y: number, f: () => void) => {
    const layer = y < -1.6 ? 0 : y > 1.6 ? 2 : 1;
    iso.push(layer * 1e6 + x + y, f);
  };

  for (let i = Math.floor(xa / CELL); i <= Math.floor(xb / CELL); i++) {
    const x = i * CELL;
    const kind = kindAt(x + CELL / 2);
    if (kind === 'tunnel') {
      // 奥のトンネル壁（タイル）と照明
      put(x + 4, -9, () => tunnelWall(iso, x, x + CELL, i));
      // 手前：低い縁石と、ところどころの柱
      put(x + 4, 7.2, () => iso.box(x, x + CELL, 6.6, 7.0, 0, 0.45, '#8C857B'));
      if (i % 2 === 0) put(x + 1, 9.5, () => iso.box(x + 0.6, x + 1.4, 8.8, 9.6, 0, 2.2, '#9A9184', { top: '#B9B0A2' }));
      continue;
    }
    // 奥側
    if (kind === 'coast') {
      if (hash(i, 41) < 0.55) {
        const ux = x + hash(i, 42) * CELL;
        const uy = -5.6 + hash(i, 43) * 1.8;
        put(ux, uy, () => umbrella(iso, ux, uy, ['#E4553A', '#3F62CF', '#E9B23E'][i % 3]));
      }
      for (let k = 0; k < 2; k++) {
        if (hash(i, 50 + k) < 0.6) {
          const px = x + hash(i, 52 + k) * CELL;
          const py = -5.8 + hash(i, 54 + k) * 2.2;
          put(px, py, () => drawPerson(iso, px, py, 0, lookOf(i * 10 + k), { pose: 'stand', facing: 2 }));
        }
      }
      if (hash(i, 61) < 0.18) {
        const bx = x + hash(i, 62) * 4 - ((t * 0.8) % CELL);
        const by = -10.4 + hash(i, 63) * 2.4;
        put(bx, by, () => boat(iso, bx, by, i % 2 ? '#E4553A' : '#3F62CF'));
      }
    } else {
      const backY1 = kind === 'street' ? -4.6 : -5.5 - hash(i, 83) * 1.5;
      if (hash(i, 81) < 0.25) put(x + 4, -7, () => tree(iso, x + 4, -7, i));
      else {
        const hx1 = x + 7 + hash(i, 82);
        put(x + 4, -8, () => house(iso, x + 0.5, hx1, -11.5, backY1, 3 + hash(i, 84) * 3, WALLS[Math.floor(hash(i, 85) * 6)], ROOFS[Math.floor(hash(i, 86) * 6)]));
      }
    }
    // 手前
    const kindF = hash(i, 91);
    if (kindF < 0.35) {
      put(x + 3, 10.2, () => tree(iso, x + 3, 10.2, i + 7));
      if (kindF < 0.15) put(x + 6.5, 10.4, () => tree(iso, x + 6.5, 10.4, i + 9));
    } else if (kindF < 0.5) {
      put(x + 4, 9.8, () => iso.box(x + 0.5, x + 7.5, 9.4, 10.2, 0, 0.9, '#4E9E7E'));
    } else {
      const hx1 = x + 6.4 + hash(i, 92);
      put(x + 3, 10.5, () => house(iso, x + 0.6, hx1, 9.6, 11.9, 2.3 + hash(i, 93) * 1.6, WALLS[Math.floor(hash(i, 94) * 6)], ROOFS[Math.floor(hash(i, 95) * 6)]));
    }
  }

  // 架線柱とフェンス
  for (let px = Math.ceil(xa / 24) * 24 - 6; px < xb + 1; px += 24) if (kindAt(px) !== 'tunnel') put(px, -2.7, () => pole(iso, px));
  const onPlatformX = (x: number) =>
    g.pos.some((stop, i) => x > stop - g.line.stations[i].platformCars * CAR_LEN - 1 && x < stop + 5);
  for (let fx = Math.ceil(xa / 3) * 3; fx < xb; fx += 3) {
    if (onPlatformX(fx) || kindAt(fx) === 'street' || kindAt(fx) === 'tunnel') continue;
    put(fx, 2.5, () => iso.box(fx - 0.08, fx + 0.08, 2.42, 2.58, 0, 1.0, '#FFFDF6', { lw: iso.lw * 0.6 }));
  }

  // 駅の小物と待っている客
  g.pos.forEach((stop, i) => {
    const st = g.line.stations[i];
    const p0 = stop - st.platformCars * CAR_LEN - 0.5;
    if (!iso.inX(p0, stop + 6)) return;
    put(stop - 7, 4.95, () => {
      iso.box(stop - 9.2, stop - 9, 4.85, 5.05, 1.05, 3.0, '#3A3631');
      iso.box(stop - 5.0, stop - 4.8, 4.85, 5.05, 1.05, 3.0, '#3A3631');
      iso.box(stop - 9.4, stop - 4.6, 4.88, 5.02, 2.35, 3.25, '#FFFDF6');
      if (iso.inX(stop - 9, stop - 5)) iso.label(stop - 7, 5.0, 2.8, st.name, Math.max(9, Math.min(12, s * 2)));
    });
    put(stop - 15, 4.6, () => iso.box(stop - 16.5, stop - 13.5, 4.4, 4.9, 1.05, 1.5, '#8E6640'));
    put(stop - 1.6, 4.7, () => {
      iso.box(stop - 2.3, stop - 1.0, 4.2, 5.2, 1.05, 3.0, '#E4553A');
      iso.rectY(5.2, stop - 2.1, stop - 1.2, 2.0, 2.8, '#CFE6EE', iso.lw * 0.6);
    });
    put(stop, 2.6, () => {
      iso.box(stop - 0.08, stop + 0.08, 2.6, 2.76, 1.05, 2.4, '#3A3631');
      iso.box(stop - 0.08, stop + 0.08, 2.3, 3.06, 2.4, 3.0, i === g.target ? '#E4553A' : '#FFFDF6');
    });
    let n = 0;
    if (i === g.target) n = g.phase === 'running' ? Math.round(st.demand * 0.8) : g.waiting;
    else if (i > g.target) n = Math.round(st.demand * 0.5);
    else n = 3;
    for (let k = 0; k < Math.min(n, 60); k++) {
      const px = p0 + 1.5 + hash(i * 97 + k, 31) * (stop - p0 - 4);
      const py = 3.0 + hash(i * 97 + k, 32) * 2.0;
      if (!iso.inX(px - 0.3, px + 0.3)) continue;
      put(px, py, () => drawPerson(iso, px, py, 1.05, lookOf(i * 1000 + k), { pose: 'stand', facing: 3 }));
    }
  });

  // 道路の車（一定の速さで流れる）
  for (let lane = 0; lane < 2; lane++) {
    const speed = lane ? -9 : 11;
    const gap = 26;
    const off = (t * speed) % gap;
    for (let k = Math.floor((xa - off) / gap) - 1; k <= Math.ceil((xb - off) / gap); k++) {
      if (hash(k, 70 + lane) < 0.35) continue;
      const ax = k * gap + off + hash(k, 72) * 6;
      if (kindAt(ax) === 'tunnel') continue;
      const y0 = lane ? 7.85 : 6.55;
      put(ax + 2, y0 + 0.5, () => {
        iso.box(ax, ax + 4, y0, y0 + 1.05, 0.25, 1.05, ['#3F62CF', '#FFFDF6', '#E9B23E', '#E4553A', '#6FC3A0'][Math.floor(hash(k, 74 + lane) * 5)]);
        iso.box(ax + 0.9, ax + 2.8, y0 + 0.08, y0 + 0.97, 1.05, 1.6, '#CFE6EE');
      });
    }
  }

  // 電車
  const atStation = g.phase === 'dwell' || g.phase === 'adjust';
  const onPlat = atStation ? carsOnPlatform(g) : g.stats.cars;
  const decks = decksOf(g.stats);
  const lift = (g as unknown as { lift?: number }).lift ?? 0;
  const bob = (g.v > 0.5 && lift <= 0 ? Math.sin(t * 9) * 0.03 : 0) + lift;
  const per = slotsPerCar(g);
  let tx0 = Infinity;
  let ty0 = Infinity;
  let tx1 = -Infinity;
  let ty1 = -Infinity;
  for (let k = 0; k < g.stats.cars; k++) {
    const x1 = g.x - k * CAR_LEN - (k ? 0.3 : 0);
    const x0 = g.x - (k + 1) * CAR_LEN + 0.3;
    const load = per > 0 ? loadOfCar(g, k) / per : 0;
    // 宙に浮いているときは地面に影
    if (lift > 0.05) {
      put((x0 + x1) / 2, -0.2, () => {
        const k2 = Math.max(0.35, 1 - lift / 14);
        const [ax, ay] = iso.P((x0 + x1) / 2, 0, 0.32);
        iso.ell(ax, ay, ((x1 - x0) / 2) * iso.s * 0.95 * k2, 1.4 * iso.s * 0.5 * k2, `rgba(31,27,22,${0.22 * k2})`, 0);
      });
    }
    // 宙に浮いた電車は家より手前に描く
    put((x0 + x1) / 2, lift > 0.3 ? 1e7 : 0, () =>
      car(iso, x0, x1, bob, carColor(k), {
        lead: k === 0,
        decks,
        doors: g.stats.doorsPerCar,
        ac: Math.min(4, g.stats.levels['cooler'] ?? 0),
        panta: k % 2 === 0,
        load,
        open: atStation && k < onPlat ? g.doorAnim : 0,
        cut: atStation && k >= onPlat,
      }),
    );
    const top = 0.95 + 2.9 * decks + 0.8 + lift;
    for (const [px, py, pz] of [
      [x0, W0 * 0 - 1.3, 0],
      [x0, 1.3, 0],
      [x1, -1.3, top],
      [x1, 1.3, 0],
      [x0, -1.3, top],
    ] as [number, number, number][]) {
      const [sx, sy] = iso.P(px, py, pz);
      tx0 = Math.min(tx0, sx);
      tx1 = Math.max(tx1, sx);
      ty0 = Math.min(ty0, sy);
      ty1 = Math.max(ty1, sy);
    }
  }
  opts.extra?.(iso, put);
  iso.flush();

  // 架線
  const wz = Math.max(6.8, 0.95 + 2.9 * decks + 1.6);
  for (const [a, b, kind] of segs) if (kind !== 'tunnel') iso.line([Math.max(a, xa), 0, wz], [Math.min(b, xb), 0, wz], '#6B655C', Math.max(0.8, iso.lw * 0.8));
  opts.after?.(iso);
  return { train: { x0: tx0 - 6, y0: ty0 - 6, x1: tx1 + 6, y1: ty1 + 6 }, iso };
}

function segments(g: Game, xa: number, xb: number): [number, number, Scenery][] {
  const out: [number, number, Scenery][] = [];
  const n = g.line.sections.length;
  for (let i = -1; i <= n; i++) {
    const a = i < 0 ? -1e6 : g.pos[i];
    const b = i >= n ? 1e6 : g.pos[i + 1];
    const kind = g.line.scenery[Math.max(0, Math.min(n - 1, i))];
    const lo = Math.max(a, xa);
    const hi = Math.min(b, xb);
    if (hi > lo) out.push([lo, hi, kind]);
  }
  return out;
}

function tree(iso: Iso, x: number, y: number, seed: number): void {
  if (!iso.inX(x - 1.4, x + 1.4)) return;
  const c = hash(seed, 3) < 0.5 ? '#6FC3A0' : '#4E9E7E';
  iso.shadow(x, y, 0, 1.2, 0.15);
  iso.box(x - 0.22, x + 0.22, y - 0.22, y + 0.22, 0, 1.4, '#8E6640');
  iso.box(x - 1.2, x + 1.2, y - 1.2, y + 1.2, 1.4, 3.0, c);
  iso.box(x - 0.7, x + 0.7, y - 0.7, y + 0.7, 3.0, 4.0, shade(c, 1.08));
}

function house(iso: Iso, x0: number, x1: number, y0: number, y1: number, h: number, wall: string, roof: string): void {
  const cx0 = Math.max(x0, iso.clipX0);
  const cx1 = Math.min(x1, iso.clipX1);
  const cy0 = Math.max(y0, iso.clipY0);
  const cy1 = Math.min(y1, iso.clipY1);
  if (cx1 - cx0 < 0.6 || cy1 - cy0 < 0.6) return;
  iso.box(cx0, cx1, cy0, cy1, 0, h, wall);
  const n = Math.max(1, Math.floor((x1 - x0) / 2.2));
  for (let i = 0; i < n; i++) {
    const wx = x0 + ((i + 0.5) * (x1 - x0)) / n;
    if (wx - 0.45 > cx0 && wx + 0.45 < cx1) iso.rectY(cy1, wx - 0.45, wx + 0.45, h * 0.42, h * 0.75, '#CFE6EE', iso.lw * 0.7);
  }
  if (cx1 === x1) iso.rectX(cx1, (cy0 + cy1) / 2 - 0.5, (cy0 + cy1) / 2 + 0.5, 0, Math.min(2.1, h * 0.6), shade(wall, 0.6), iso.lw * 0.7);
  const ym = (y0 + y1) / 2;
  const zr = h + (y1 - y0) * 0.38;
  const o = 0.35;
  if (ym > iso.clipY1) return;
  iso.poly([[cx0, y0 - o, h], [cx1, y0 - o, h], [cx1, ym, zr], [cx0, ym, zr]], shade(roof, 0.82));
  iso.poly([[cx1, y0, h], [cx1, y1, h], [cx1, ym, zr]], shade(wall, 0.8));
  iso.poly([[cx0, ym, zr], [cx1, ym, zr], [cx1, y1 + o, h], [cx0, y1 + o, h]], roof);
}

function umbrella(iso: Iso, x: number, y: number, color: string): void {
  if (!iso.inX(x - 1, x + 1)) return;
  iso.box(x - 0.05, x + 0.05, y - 0.05, y + 0.05, 0, 2.0, '#FFFDF6', { lw: iso.lw * 0.5 });
  const [sx, sy] = iso.P(x, y, 2.0);
  iso.ell(sx, sy, 1.25 * iso.s, 0.62 * iso.s, color, iso.lw * 0.7);
}

function boat(iso: Iso, x: number, y: number, color: string): void {
  if (!iso.inX(x, x + 4)) return;
  iso.box(x, x + 4, y, y + 1.5, -0.35, 0.25, '#FFFDF6');
  iso.box(x + 1, x + 2.6, y + 0.25, y + 1.25, 0.25, 1.1, color);
}

/** 地下トンネルの奥の壁：クリーム色のタイル、帯、照明 */
function tunnelWall(iso: Iso, x0: number, x1: number, i: number): void {
  const a = Math.max(x0, iso.clipX0);
  const b = Math.min(x1, iso.clipX1);
  if (b <= a) return;
  iso.box(a, b, -4.4, -3.7, 0, 6.8, '#E6DCC8', { top: '#B9B0A2' });
  // ラインカラーの帯（銀座線はオレンジ）
  iso.rectY(-3.7, a, b, 2.1, 2.55, '#F39800', 0);
  // タイルの目地
  for (let z = 0.9; z < 6.6; z += 0.9) if (z < 2.1 || z > 2.55) iso.rectY(-3.7, a, b, z, z + 0.04, 'rgba(31,27,22,0.12)', 0);
  for (let x = Math.ceil(a / 1.1) * 1.1; x < b; x += 1.1) iso.rectY(-3.7, x, x + 0.04, 0, 6.8, 'rgba(31,27,22,0.08)', 0);
  // 照明（ぼんやり光る）
  const lx = x0 + 4;
  if (lx > a && lx < b) {
    iso.box(lx - 0.9, lx + 0.9, -3.7, -3.4, 5.4, 5.7, '#FFFDF6');
    iso.rectY(-3.68, lx - 1.6, lx + 1.6, 3.6, 5.3, 'rgba(255,228,138,0.28)', 0);
  }
  // 番号の札
  if (i % 3 === 0 && x0 + 1 > a && x0 + 1.8 < b) iso.rectY(-3.68, x0 + 1, x0 + 1.8, 3.2, 3.8, '#3A3631', 0);
}

function pole(iso: Iso, x: number): void {
  if (!iso.inX(x - 0.3, x + 0.3)) return;
  iso.box(x - 0.18, x + 0.18, -2.88, -2.52, 0, 7.4, '#9A8064');
  iso.box(x - 0.1, x + 0.1, -2.7, 0.3, 6.9, 7.15, '#9A8064');
}

interface CarOpts {
  lead: boolean;
  decks: number;
  doors: number;
  ac: number;
  panta: boolean;
  load: number;
  open: number;
  cut: boolean;
}

function car(iso: Iso, x0: number, x1: number, bob: number, color: string, o: CarOpts): void {
  const top = 0.95 + 2.9 * o.decks + bob;
  const L = x1 - x0;
  const zb = 0.95 + bob;
  iso.box(x0 + 1.4, x0 + 3.8, -1.05, 1.05, 0.12 + bob, 0.72 + bob, '#24211D');
  iso.box(x1 - 3.8, x1 - 1.4, -1.05, 1.05, 0.12 + bob, 0.72 + bob, '#24211D');
  for (const wx of [x0 + 1.9, x0 + 3.3, x1 - 3.3, x1 - 1.9]) {
    if (!iso.inX(wx - 0.4, wx + 0.4)) continue;
    const [px, py] = iso.P(wx, 1.06, 0.45 + bob);
    iso.ell(px, py, 0.42 * iso.s, 0.42 * iso.s, '#3A3631', iso.lw * 0.6);
  }
  iso.box(x0 + 0.6, x1 - 0.6, -1.15, 1.15, zb - 0.35, zb, '#3A3631');
  iso.box(x0, x1, -1.3, 1.3, zb, top, color);
  iso.rectY(1.3, x0, x1, zb + 0.3, zb + 0.55, '#FFFDF6', 0);
  const dxs: number[] = [];
  for (let j = 0; j < o.doors; j++) dxs.push(x0 + ((j + 0.5) * L) / o.doors);
  const dw = Math.min(0.6, (L / o.doors) * 0.3);
  for (let d = 0; d < o.decks; d++) {
    const zf = zb + d * 2.9;
    const edges: number[] = [x0 + 0.5];
    if (d === 0) for (const dx of dxs) edges.push(dx - dw - 0.15, dx + dw + 0.15);
    edges.push(x1 - 0.5);
    for (let e = 0; e + 1 < edges.length; e += 2) {
      if (edges[e + 1] - edges[e] < 0.6) continue;
      iso.rectY(1.3, edges[e], edges[e + 1], zf + 1.55, zf + 2.45, '#CFE6EE', iso.lw * 0.7);
      const nh = Math.round(((edges[e + 1] - edges[e]) / 0.8) * o.load);
      for (let h = 0; h < nh; h++) {
        const hx = edges[e] + 0.4 + h * 0.8;
        if (hx > edges[e + 1] - 0.3 || !iso.inX(hx - 0.2, hx + 0.2)) continue;
        const [sx, sy] = iso.P(hx, 1.3, zf + 2.02);
        iso.ell(sx, sy, 0.22 * iso.s, 0.22 * iso.s, '#F3D9B8', iso.lw * 0.5);
      }
    }
  }
  for (const dx of dxs) {
    iso.rectY(1.3, dx - dw, dx + dw, zb + 0.1, zb + 2.35, shade(color, 0.8), iso.lw * 0.7);
    if (o.open > 0) iso.rectY(1.3, dx - dw * 0.85 * o.open, dx + dw * 0.85 * o.open, zb + 0.15, zb + 2.3, '#2B2F45', 0);
  }
  if (o.cut) for (let hx = x0 + 0.3; hx < x1 - 0.4; hx += 1.0) iso.rectY(1.31, hx, hx + 0.4, zb + 0.03, zb + 0.29, 'rgba(31,27,22,0.55)', 0);
  iso.box(x0 + 0.25, x1 - 0.25, -1.15, 1.15, top, top + 0.24, '#EDE6D8');
  for (let a = 0; a < o.ac; a++) {
    const ax = x0 + 1.2 + (a * (L - 3.2)) / Math.max(1, o.ac - 0.0001);
    iso.box(ax, ax + 1.5, -0.8, 0.8, top + 0.24, top + 0.75, '#CFE6EE');
  }
  if (o.panta) {
    const px = x0 + L * 0.3;
    iso.box(px - 0.6, px + 0.6, -0.5, 0.5, top + 0.24, top + 0.42, '#6B655C');
    if (iso.inX(px - 0.6, px + 0.6)) {
      iso.line([px - 0.5, 0, top + 0.42], [px, 0, top + 1.5]);
      iso.line([px + 0.5, 0, top + 0.42], [px, 0, top + 1.5]);
      iso.line([px, -0.9, top + 1.5], [px, 0.9, top + 1.5], INK, iso.lw * 1.2);
    }
  }
  if (o.lead) {
    iso.rectX(x1, -1.0, 1.0, zb + 1.6, zb + 2.6, '#CFE6EE', iso.lw * 0.7);
    iso.rectX(x1, -0.5, 0.5, zb + 2.67, zb + 2.89, '#3A3631', 0);
    if (iso.inX(x1 - 0.1, x1)) {
      for (const yy of [-0.85, 0.85]) {
        const [lx, ly] = iso.P(x1, yy, zb + 0.8);
        iso.ell(lx, ly, 0.2 * iso.s, 0.2 * iso.s, '#FFE48A', iso.lw * 0.6);
      }
    }
  } else iso.box(x1, x1 + 0.6, -0.65, 0.65, zb + 0.25, zb + 2.45, '#3A3631');
}

// ==================== 曲がる街ジオラマ ====================

let camS = 0;
let camWx = 0;
let camWy = 0;
let camWz = 0;
let camInit = false;

export function resetDioramaCam(): void {
  camInit = false;
}

function drawCurvedDiorama(
  ctx: CanvasRenderingContext2D,
  g: Game,
  w: number,
  top: number,
  bottom: number,
  opts: ExtOpts,
): ExtResult {
  const track = opts.track!;
  const trainLen = g.stats.cars * CAR_LEN;
  const overview = !!opts.overview;
  const zoom = Math.max(0.5, Math.min(3, opts.zoom ?? 1));

  let targetS: number;
  let targetWx: number;
  let targetWy: number;
  let targetWz: number;
  let xa: number;
  let xb: number;

  if (overview && opts.viewRange) {
    // 区間全体（前の駅〜次の駅）が画面にぴったり収まるようにスケールと中心を自動計算
    const [r0, r1] = opts.viewRange;
    xa = Math.max(-16, r0 - 28);
    xb = Math.min(track.total + 18, r1 + 18);
    let minIx = Infinity, maxIx = -Infinity, minIy = Infinity, maxIy = -Infinity;
    const step = 4;
    for (let s = xa; s <= xb; s += step) {
      for (const lat of [W0 - 1, W1 + 1]) {
        const [wx, wy, wz] = track.world(s, lat, 0);
        const ix = (wx - wy) * C30;
        const iy = (wx + wy) * 0.5 - wz;
        if (ix < minIx) minIx = ix;
        if (ix > maxIx) maxIx = ix;
        if (iy < minIy) minIy = iy;
        if (iy > maxIy) maxIy = iy;
      }
    }
    const spanIx = Math.max(20, maxIx - minIx);
    const spanIy = Math.max(20, maxIy - minIy + DEPTH + 10);
    const availW = Math.max(120, w - 40);
    const availH = Math.max(120, bottom - top - 44);
    targetS = Math.max(0.6, Math.min(8.5, availW / spanIx, availH / spanIy));
    const midIx = (minIx + maxIx) / 2;
    const midIy = (minIy + maxIy) / 2;
    // midIx = (wx - wy)*C30, midIy = (wx + wy)*0.5 => wx, wy を逆算
    const a = midIx / C30;
    const b = midIy / 0.5;
    targetWx = (a + b) / 2;
    targetWy = (b - a) / 2;
    targetWz = 0;
  } else {
    // 通常追従モード：電車＋前方の障害物がはっきり見える一定の縮尺を保つ
    const ahead = opts.ahead ?? 48;
    const xb0 = g.x + ahead;
    const xa0 = g.x - trainLen - BEHIND;
    const Lv = (xb0 - xa0) / zoom;
    const byW = (w - 40) / ((Lv + 6) * C30);
    const byH = (bottom - top - 30) / ((Lv + (W1 - W0)) * 0.5 + DEPTH + 7);
    targetS = Math.min((w < 600 ? 6.4 : 9) * zoom, byW, byH * Math.max(1, zoom));

    const focusS = opts.focus ?? (g.x + 6);
    const cp = track.at(focusS);
    targetWx = cp.x;
    targetWy = cp.y;
    targetWz = cp.z;
    const halfSpan = Math.max(55, (w / Math.max(1.5, targetS)) * 0.95);
    xa = focusS - halfSpan - trainLen;
    xb = focusS + halfSpan + 24;
  }

  if (!camInit) {
    camS = targetS;
    camWx = targetWx;
    camWy = targetWy;
    camWz = targetWz;
    camInit = true;
  } else {
    const k = overview ? 0.14 : 0.12;
    camS += (targetS - camS) * k;
    camWx += (targetWx - camWx) * 0.18;
    camWy += (targetWy - camWy) * 0.18;
    camWz += (targetWz - camWz) * 0.14;
  }

  const s = camS;
  const cy = (top + bottom) / 2 + 6 + (overview ? 0 : Math.max(0, zoom - 1) * 14);
  const iso = new Iso(
    ctx,
    s,
    w / 2 - (camWx - camWy) * C30 * s,
    cy - (camWx + camWy) * 0.5 * s + camWz * s,
  );
  const t = g.time;
  const lowDetail = s < 2.2;
  const segStep = lowDetail ? 6 : 4;

  // 景色の区間
  const segs = segments(g, xa, xb);
  const kindAt = (x: number): Scenery => (segs.find((sg) => x >= sg[0] && x < sg[1]) ?? segs[segs.length - 1])[2];

  // 台座の影・側面・上面をコースの帯に沿って描く
  const samples: { s: number; kind: Scenery }[] = [];
  for (let ss = xa; ss < xb; ss += segStep) {
    samples.push({ s: ss, kind: kindAt(ss + segStep * 0.5) });
  }
  samples.push({ s: xb, kind: kindAt(xb - 0.01) });

  // 台座の影（地面に落ちるドロップシャドウ）
  ctx.fillStyle = 'rgba(31,27,22,0.11)';
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const [wx, wy, wz] = track.world(samples[i].s, W1, -DEPTH);
    const [px, py] = iso.P(wx, wy, wz);
    if (i === 0) ctx.moveTo(px + 6, py + 10);
    else ctx.lineTo(px + 6, py + 10);
  }
  for (let i = samples.length - 1; i >= 0; i--) {
    const [wx, wy, wz] = track.world(samples[i].s, W0, -DEPTH);
    const [px, py] = iso.P(wx, wy, wz);
    ctx.lineTo(px + 6, py + 10);
  }
  ctx.closePath();
  ctx.fill();

  // 台座の土台側面（手前側 W1 と終端 xb）
  for (let i = 0; i < samples.length - 1; i++) {
    const s0 = samples[i].s;
    const s1 = samples[i + 1].s;
    const kind = samples[i].kind;
    const under = kind === 'tunnel';
    const p0b = track.world(s0, W1, -DEPTH);
    const p1b = track.world(s1, W1, -DEPTH);
    const p0m = track.world(s0, W1, -2.8);
    const p1m = track.world(s1, W1, -2.8);
    const p0t = track.world(s0, W1, 0);
    const p1t = track.world(s1, W1, 0);
    iso.poly([p0b, p1b, p1m, p0m], under ? '#4F4A44' : '#7A5636', 0);
    iso.poly([p0m, p1m, p1t, p0t], under ? '#7A746C' : '#A57A50', 0);
    const p0g = track.world(s0, W1, -0.55);
    const p1g = track.world(s1, W1, -0.55);
    iso.poly([p0g, p1g, p1t, p0t], under ? '#5E5852' : '#9CC07F', 0);
  }

  // 終端断面 xb
  {
    const endKind = kindAt(xb - 0.01);
    const under = endKind === 'tunnel';
    const e0b = track.world(xb, W0, -DEPTH);
    const e1b = track.world(xb, W1, -DEPTH);
    const e0m = track.world(xb, W0, -2.8);
    const e1m = track.world(xb, W1, -2.8);
    const e0t = track.world(xb, W0, 0);
    const e1t = track.world(xb, W1, 0);
    iso.poly([e0b, e1b, e1m, e0m], under ? '#5E5852' : '#8E6640', 0);
    iso.poly([e0m, e1m, e1t, e0t], under ? '#8C857B' : '#B98A5E', 0);
    for (const b of BANDS[endKind]) {
      iso.poly(
        [
          track.world(xb, b[0], b[2] - 0.55),
          track.world(xb, b[1], b[2] - 0.55),
          track.world(xb, b[1], b[2]),
          track.world(xb, b[0], b[2]),
        ],
        b[4],
        0,
      );
    }
  }

  // 台座の上面バンド（地形・海・砂浜・線路敷・道路）
  for (let i = 0; i < samples.length - 1; i++) {
    const s0 = samples[i].s;
    const s1 = samples[i + 1].s;
    const kind = samples[i].kind;
    for (const band of BANDS[kind]) {
      iso.poly(
        [
          track.world(s0, band[0], band[2]),
          track.world(s1, band[0], band[2]),
          track.world(s1, band[1], band[2]),
          track.world(s0, band[1], band[2]),
        ],
        band[3],
        0,
      );
    }
    if (kind === 'coast') {
      iso.poly(
        [
          track.world(s0, -6.3, -0.33),
          track.world(s1, -6.3, -0.33),
          track.world(s1, -6.0, -0.33),
          track.world(s0, -6.0, -0.33),
        ],
        '#FFFDF6',
        0,
      );
    }
    if (kind === 'tunnel') {
      iso.poly(
        [
          track.world(s0, -1.35, 0.3),
          track.world(s1, -1.35, 0.3),
          track.world(s1, -1.15, 0.3),
          track.world(s0, -1.15, 0.3),
        ],
        '#C9A04A',
        0,
      );
      iso.poly(
        [
          track.world(s0, 6.3, 0.01),
          track.world(s1, 6.3, 0.01),
          track.world(s1, 6.45, 0.01),
          track.world(s0, 6.45, 0.01),
        ],
        '#E9B23E',
        0,
      );
    }
  }

  // 台座の外周枠線
  {
    const c = ctx;
    c.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const [wx, wy, wz] = track.world(samples[i].s, W0, 0);
      const [px, py] = iso.P(wx, wy, wz);
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    for (let i = samples.length - 1; i >= 0; i--) {
      const [wx, wy, wz] = track.world(samples[i].s, W1, 0);
      const [px, py] = iso.P(wx, wy, wz);
      c.lineTo(px, py);
    }
    c.closePath();
    c.strokeStyle = INK;
    c.lineWidth = iso.lw;
    c.lineJoin = 'round';
    c.stroke();
  }

  // 枕木・道路の破線（通常追従時のみ細かく、引きモード時は粗く）
  if (!lowDetail) {
    for (let x = Math.ceil(xa / 1.5) * 1.5; x < xb; x += 1.5) {
      const kind = kindAt(x);
      if (kind === 'street') continue;
      const p = track.at(x);
      iso.rectZRot(p.x, p.y, 0.42, 3.0, p.angle, p.z + 0.05, kind === 'tunnel' ? '#5E5852' : '#9A8064', 0);
    }
  }
  const dashGap = lowDetail ? 8 : 4;
  for (let rd = Math.ceil(xa / dashGap) * dashGap; rd < xb; rd += dashGap) {
    if (kindAt(rd) === 'tunnel') continue;
    const [wx, wy, wz] = track.world(rd, 7.7, 0.01);
    const p = track.at(rd);
    iso.rectZRot(wx, wy, lowDetail ? 3.5 : 2.0, 0.14, p.angle, wz, '#FFFDF6', 0);
  }

  // レール2本（コースに沿って滑らかに曲がる）
  for (let i = 0; i < samples.length - 1; i++) {
    const s0 = samples[i].s;
    const s1 = samples[i + 1].s;
    for (const ry of [-0.64, 0.64]) {
      iso.poly(
        [
          track.world(s0, ry - 0.08, 0.18),
          track.world(s1, ry - 0.08, 0.18),
          track.world(s1, ry + 0.08, 0.18),
          track.world(s0, ry + 0.08, 0.18),
        ],
        '#6B655C',
        0,
      );
    }
  }

  // 駅のホーム（平たいので先に描く）
  g.pos.forEach((stop, i) => {
    const st = g.line.stations[i];
    const p0 = stop - st.platformCars * CAR_LEN - 0.5;
    const p1 = stop + 4;
    if (p1 < xa || p0 > xb) return;
    const mid = (p0 + p1) / 2;
    const len = p1 - p0;
    const pt = track.at(mid);
    const [hx, hy, hz] = track.world(mid, 3.7, 0);
    iso.boxRot(hx, hy, len, 3.2, pt.angle, hz, hz + 1.05, '#E6DCC8');
    const [yx, yy, yz] = track.world(mid, 2.45, 1.06);
    iso.rectZRot(yx, yy, len, 0.22, pt.angle, yz, '#E9B23E', 0);
  });

  // 立体物キュー（ワールド奥行き wx + wy でソート）
  const put = (wx: number, wy: number, f: () => void) => {
    iso.push(wx + wy, f);
  };

  // 沿線の建物・木・トンネル壁
  const cellStep = lowDetail ? 16 : CELL;
  for (let i = Math.floor(xa / cellStep); i <= Math.floor(xb / cellStep); i++) {
    const x = i * cellStep;
    const mid = x + cellStep * 0.5;
    const kind = kindAt(mid);
    const pt = track.at(mid);
    if (kind === 'tunnel') {
      const [twx, twy, twz] = track.world(mid, -4.05, 0);
      put(twx, twy, () => {
        iso.boxRot(twx, twy, cellStep, 0.7, pt.angle, twz, twz + 6.8, '#E6DCC8', { top: '#B9B0A2' });
      });
      if (!lowDetail && i % 2 === 0) {
        const [px, py, pz] = track.world(x + 1, 9.2, 0);
        put(px, py, () => iso.boxRot(px, py, 0.8, 0.8, pt.angle, pz, pz + 2.2, '#9A9184', { top: '#B9B0A2' }));
      }
      continue;
    }
    // 奥側
    if (kind === 'coast') {
      if (!lowDetail && hash(i, 41) < 0.55) {
        const ux = x + hash(i, 42) * cellStep;
        const uy = -5.6 + hash(i, 43) * 1.8;
        const [wx, wy, wz] = track.world(ux, uy, 0);
        put(wx, wy, () => umbrellaAt(iso, wx, wy, wz, ['#E4553A', '#3F62CF', '#E9B23E'][i % 3]));
      }
      if (hash(i, 61) < 0.22) {
        const bx = x + hash(i, 62) * 4 - ((t * 0.8) % cellStep);
        const by = -9.6 + hash(i, 63) * 2.4;
        const [wx, wy, wz] = track.world(bx, by, -0.35);
        const bp = track.at(bx);
        put(wx, wy, () => {
          iso.boxRot(wx, wy, 4, 1.5, bp.angle, wz, wz + 0.6, '#FFFDF6');
          iso.boxRot(wx, wy, 1.6, 1.0, bp.angle, wz + 0.6, wz + 1.45, i % 2 ? '#E4553A' : '#3F62CF');
        });
      }
    } else {
      if (hash(i, 81) < 0.28) {
        const [wx, wy, wz] = track.world(mid, -7, 0);
        put(wx, wy, () => treeAt(iso, wx, wy, wz, i));
      } else {
        const hLen = Math.min(cellStep - 1, 6.8 + hash(i, 82) * 1.2);
        const hWid = kind === 'street' ? 5.6 : 5.0 + hash(i, 83) * 1.4;
        const [wx, wy, wz] = track.world(mid, -8.2, 0);
        const h = 3 + hash(i, 84) * 3;
        const wall = WALLS[Math.floor(hash(i, 85) * 6)];
        const roof = ROOFS[Math.floor(hash(i, 86) * 6)];
        put(wx, wy, () => houseRot(iso, wx, wy, wz, hLen, hWid, pt.angle, h, wall, roof));
      }
    }
    // 手前側
    const kindF = hash(i, 91);
    if (kindF < 0.38) {
      const [wx, wy, wz] = track.world(x + 3, 10.0, 0);
      put(wx, wy, () => treeAt(iso, wx, wy, wz, i + 7));
    } else if (kindF < 0.52) {
      const [wx, wy, wz] = track.world(mid, 9.8, 0);
      put(wx, wy, () => iso.boxRot(wx, wy, cellStep - 1, 0.8, pt.angle, wz, wz + 0.9, '#4E9E7E'));
    } else {
      const hLen = Math.min(cellStep - 1, 5.8 + hash(i, 92) * 1.2);
      const [wx, wy, wz] = track.world(mid, 10.6, 0);
      const h = 2.3 + hash(i, 93) * 1.6;
      const wall = WALLS[Math.floor(hash(i, 94) * 6)];
      const roof = ROOFS[Math.floor(hash(i, 95) * 6)];
      put(wx, wy, () => houseRot(iso, wx, wy, wz, hLen, 2.3, pt.angle, h, wall, roof));
    }
  }

  // 架線柱
  const poleGap = lowDetail ? 48 : 24;
  for (let px = Math.ceil(xa / poleGap) * poleGap - 6; px < xb + 1; px += poleGap) {
    if (kindAt(px) === 'tunnel') continue;
    const pt = track.at(px);
    const [wx, wy, wz] = track.world(px, -2.7, 0);
    const [ax, ay, az] = track.world(px, -1.2, 0);
    put(wx, wy, () => {
      iso.boxRot(wx, wy, 0.36, 0.36, pt.angle, wz, wz + 7.4, '#9A8064');
      iso.boxRot(ax, ay, 0.2, 3.0, pt.angle, az + 6.9, az + 7.15, '#9A8064');
    });
  }

  // 駅の小物と待ち客
  g.pos.forEach((stop, i) => {
    const st = g.line.stations[i];
    const p0 = stop - st.platformCars * CAR_LEN - 0.5;
    if (stop + 6 < xa || p0 > xb) return;
    const pt = track.at(stop - 7);
    const [sx, sy, sz] = track.world(stop - 7, 4.95, 1.05);
    put(sx, sy, () => {
      const [p1x, p1y] = track.world(stop - 9.1, 4.95, 1.05);
      const [p2x, p2y] = track.world(stop - 4.9, 4.95, 1.05);
      iso.boxRot(p1x, p1y, 0.2, 0.2, pt.angle, sz, sz + 1.95, '#3A3631');
      iso.boxRot(p2x, p2y, 0.2, 0.2, pt.angle, sz, sz + 1.95, '#3A3631');
      iso.boxRot(sx, sy, 4.8, 0.16, pt.angle, sz + 1.3, sz + 2.2, '#FFFDF6');
      iso.label(sx, sy, sz + 1.75, st.name, Math.max(9, Math.min(12, s * 2)));
    });
    // 停止位置目標
    const stPt = track.at(stop);
    const [tx, ty, tz] = track.world(stop, 2.6, 1.05);
    put(tx, ty, () => {
      iso.boxRot(tx, ty, 0.16, 0.16, stPt.angle, tz, tz + 1.35, '#3A3631');
      iso.boxRot(tx, ty, 0.16, 0.76, stPt.angle, tz + 1.35, tz + 1.95, i === g.target ? '#E4553A' : '#FFFDF6');
    });
    if (!lowDetail) {
      let n = 0;
      if (i === g.target) n = g.phase === 'running' ? Math.round(st.demand * 0.8) : g.waiting;
      else if (i > g.target) n = Math.round(st.demand * 0.5);
      else n = 3;
      for (let k = 0; k < Math.min(n, 45); k++) {
        const px = p0 + 1.5 + hash(i * 97 + k, 31) * (stop - p0 - 4);
        const py = 3.0 + hash(i * 97 + k, 32) * 2.0;
        if (px < xa || px > xb) continue;
        const [wx, wy, wz] = track.world(px, py, 1.05);
        put(wx, wy, () => drawPerson(iso, wx, wy, wz, lookOf(i * 1000 + k), { pose: 'stand', facing: 3 }));
      }
    }
  });

  // 道路の車
  if (!lowDetail) {
    for (let lane = 0; lane < 2; lane++) {
      const speed = lane ? -9 : 11;
      const gap = 26;
      const off = (t * speed) % gap;
      for (let k = Math.floor((xa - off) / gap) - 1; k <= Math.ceil((xb - off) / gap); k++) {
        if (hash(k, 70 + lane) < 0.35) continue;
        const ax = k * gap + off + hash(k, 72) * 6;
        if (ax < xa || ax > xb || kindAt(ax) === 'tunnel') continue;
        const y0 = lane ? 8.35 : 7.05;
        const cp = track.at(ax + 2);
        const [wx, wy, wz] = track.world(ax + 2, y0, 0);
        const col = ['#3F62CF', '#FFFDF6', '#E9B23E', '#E4553A', '#6FC3A0'][Math.floor(hash(k, 74 + lane) * 5)];
        put(wx, wy, () => {
          iso.boxRot(wx, wy, 4, 1.05, cp.angle, wz + 0.25, wz + 1.05, col);
          iso.boxRot(wx, wy, 1.9, 0.89, cp.angle, wz + 1.05, wz + 1.6, '#CFE6EE');
        });
      }
    }
  }

  // 電車（各車両ごとにコースの位置・角度で描画）
  const atStation = g.phase === 'dwell' || g.phase === 'adjust';
  const onPlat = atStation ? carsOnPlatform(g) : g.stats.cars;
  const decks = decksOf(g.stats);
  const lift = (g as unknown as { lift?: number }).lift ?? 0;
  const bob = (g.v > 0.5 && lift <= 0 ? Math.sin(t * 9) * 0.03 : 0) + lift;
  const per = slotsPerCar(g);
  let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;

  for (let k = 0; k < g.stats.cars; k++) {
    const x1 = g.x - k * CAR_LEN - (k ? 0.3 : 0);
    const x0 = g.x - (k + 1) * CAR_LEN + 0.3;
    const midS = (x0 + x1) / 2;
    const len = x1 - x0;
    const pt = track.at(midS);
    const load = per > 0 ? loadOfCar(g, k) / per : 0;

    if (lift > 0.05) {
      put(pt.x, pt.y, () => {
        const k2 = Math.max(0.35, 1 - lift / 14);
        const [ax, ay] = iso.P(pt.x, pt.y, pt.z + 0.32);
        iso.ell(ax, ay, (len / 2) * iso.s * 0.95 * k2, 1.4 * iso.s * 0.5 * k2, `rgba(31,27,22,${0.22 * k2})`, 0);
      });
    }
    const depthBias = lift > 0.3 ? 1e7 : 0;
    iso.push(pt.x + pt.y + depthBias, () =>
      carRot(iso, pt.x, pt.y, pt.z + bob, pt.angle, len, carColor(k), {
        lead: k === 0,
        decks,
        doors: g.stats.doorsPerCar,
        ac: Math.min(4, g.stats.levels['cooler'] ?? 0),
        panta: k % 2 === 0,
        load,
        open: atStation && k < onPlat ? g.doorAnim : 0,
        cut: atStation && k >= onPlat,
        lowDetail,
      }),
    );

    const carTop = pt.z + 0.95 + 2.9 * decks + 0.8 + lift;
    for (const ds of [-len * 0.5, len * 0.5]) {
      for (const dl of [-1.3, 1.3]) {
        for (const dz of [pt.z, carTop]) {
          const wx = pt.x + ds * pt.cos - dl * pt.sin;
          const wy = pt.y + ds * pt.sin + dl * pt.cos;
          const [sx, sy] = iso.P(wx, wy, dz);
          tx0 = Math.min(tx0, sx);
          tx1 = Math.max(tx1, sx);
          ty0 = Math.min(ty0, sy);
          ty1 = Math.max(ty1, sy);
        }
      }
    }
  }

  opts.extra?.(iso, put);
  iso.flush();

  // 架線
  if (!lowDetail) {
    const wzOff = Math.max(6.8, 0.95 + 2.9 * decks + 1.6);
    for (let i = 0; i < samples.length - 1; i++) {
      if (samples[i].kind === 'tunnel') continue;
      const p0 = track.at(samples[i].s);
      const p1 = track.at(samples[i + 1].s);
      iso.line([p0.x, p0.y, p0.z + wzOff], [p1.x, p1.y, p1.z + wzOff], '#6B655C', Math.max(0.8, iso.lw * 0.8));
    }
  }

  opts.after?.(iso);
  return { train: { x0: tx0 - 6, y0: ty0 - 6, x1: tx1 + 6, y1: ty1 + 6 }, iso, track, overview };
}

function treeAt(iso: Iso, wx: number, wy: number, wz: number, seed: number): void {
  const c = hash(seed, 3) < 0.5 ? '#6FC3A0' : '#4E9E7E';
  iso.shadow(wx, wy, wz, 1.2, 0.15);
  iso.box(wx - 0.22, wx + 0.22, wy - 0.22, wy + 0.22, wz, wz + 1.4, '#8E6640');
  iso.box(wx - 1.2, wx + 1.2, wy - 1.2, wy + 1.2, wz + 1.4, wz + 3.0, c);
  iso.box(wx - 0.7, wx + 0.7, wy - 0.7, wy + 0.7, wz + 3.0, wz + 4.0, shade(c, 1.08));
}

function umbrellaAt(iso: Iso, wx: number, wy: number, wz: number, color: string): void {
  iso.box(wx - 0.05, wx + 0.05, wy - 0.05, wy + 0.05, wz, wz + 2.0, '#FFFDF6', { lw: iso.lw * 0.5 });
  const [sx, sy] = iso.P(wx, wy, wz + 2.0);
  iso.ell(sx, sy, 1.25 * iso.s, 0.62 * iso.s, color, iso.lw * 0.7);
}

function houseRot(
  iso: Iso,
  wx: number,
  wy: number,
  wz: number,
  len: number,
  wid: number,
  angle: number,
  h: number,
  wall: string,
  roof: string,
): void {
  iso.boxRot(wx, wy, len, wid, angle, wz, wz + h, wall);
  // 寄棟風の屋根（少し上をすぼめた2段目で表現）
  iso.boxRot(wx, wy, len + 0.5, wid + 0.5, angle, wz + h, wz + h + 0.35, roof);
  iso.boxRot(wx, wy, len * 0.7, wid * 0.55, angle, wz + h + 0.35, wz + h + 0.85, shade(roof, 1.08));
}

function carRot(
  iso: Iso,
  wx: number,
  wy: number,
  zBase: number,
  angle: number,
  len: number,
  color: string,
  o: CarOpts & { lowDetail?: boolean },
): void {
  const zb = zBase + 0.95;
  const top = zb + 2.9 * o.decks;
  // 台車・床下
  iso.boxRot(wx, wy, len - 1.2, 2.3, angle, zb - 0.35, zb, '#3A3631');
  // 車体
  iso.boxRot(wx, wy, len, 2.6, angle, zb, top, color);
  // 側面の白い帯
  iso.rectSideRot(wx, wy, angle, 'v+', 1.31, -len * 0.48, len * 0.48, zb + 0.3, zb + 0.55, '#FFFDF6', 0);

  if (!o.lowDetail) {
    const dxs: number[] = [];
    for (let j = 0; j < o.doors; j++) dxs.push(-len * 0.5 + ((j + 0.5) * len) / o.doors);
    const dw = Math.min(0.6, (len / o.doors) * 0.3);
    for (let d = 0; d < o.decks; d++) {
      const zf = zb + d * 2.9;
      const edges: number[] = [-len * 0.5 + 0.5];
      if (d === 0) for (const dx of dxs) edges.push(dx - dw - 0.15, dx + dw + 0.15);
      edges.push(len * 0.5 - 0.5);
      for (let e = 0; e + 1 < edges.length; e += 2) {
        if (edges[e + 1] - edges[e] < 0.6) continue;
        iso.rectSideRot(wx, wy, angle, 'v+', 1.31, edges[e], edges[e + 1], zf + 1.55, zf + 2.45, '#CFE6EE', iso.lw * 0.7);
      }
    }
    for (const dx of dxs) {
      iso.rectSideRot(wx, wy, angle, 'v+', 1.31, dx - dw, dx + dw, zb + 0.1, zb + 2.35, shade(color, 0.8), iso.lw * 0.7);
      if (o.open > 0) {
        iso.rectSideRot(wx, wy, angle, 'v+', 1.32, dx - dw * 0.85 * o.open, dx + dw * 0.85 * o.open, zb + 0.15, zb + 2.3, '#2B2F45', 0);
      }
    }
  }

  // 屋根とクーラー
  iso.boxRot(wx, wy, len - 0.5, 2.3, angle, top, top + 0.24, '#EDE6D8');
  if (!o.lowDetail) {
    for (let a = 0; a < o.ac; a++) {
      const u = -len * 0.5 + 1.9 + (a * (len - 3.2)) / Math.max(1, o.ac - 0.0001);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      iso.boxRot(wx + u * c, wy + u * s, 1.5, 1.6, angle, top + 0.24, top + 0.75, '#CFE6EE');
    }
    if (o.panta) {
      const u = -len * 0.2;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const px = wx + u * c;
      const py = wy + u * s;
      iso.boxRot(px, py, 1.2, 1.0, angle, top + 0.24, top + 0.42, '#6B655C');
      iso.line([px - 0.5 * c, py - 0.5 * s, top + 0.42], [px, py, top + 1.5]);
      iso.line([px + 0.5 * c, py + 0.5 * s, top + 0.42], [px, py, top + 1.5]);
      iso.line([px + 0.9 * s, py - 0.9 * c, top + 1.5], [px - 0.9 * s, py + 0.9 * c, top + 1.5], INK, iso.lw * 1.2);
    }
  }
  if (o.lead) {
    iso.rectSideRot(wx, wy, angle, 'u+', len * 0.5 + 0.01, -1.0, 1.0, zb + 1.6, zb + 2.6, '#CFE6EE', iso.lw * 0.7);
    iso.rectSideRot(wx, wy, angle, 'u+', len * 0.5 + 0.01, -0.5, 0.5, zb + 2.67, zb + 2.89, '#3A3631', 0);
  }
}

