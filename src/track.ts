// 1次元の距離 s [m] を、曲がりくねった街の2.5Dコース (x, y, z, angle) に変換する。
// 障害物（急カーブ・坂）や駅の配置から毎回動的にコースを生成する。

import { CAR_LEN, type Scenery } from './data.ts';
import type { Obstacle } from './game/state.ts';

export interface TrackPt {
  s: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  cos: number;
  sin: number;
  /** 曲率 [rad/m] */
  curv: number;
}

export interface TrackSample {
  s: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  cos: number;
  sin: number;
}

const STEP = 2; // サンプル間隔 [m]
const MAX_HEADING = (62 * Math.PI) / 180; // クォータービューで見やすい最大偏角（±62°）

export class Track {
  readonly pts: TrackPt[];
  readonly total: number;
  readonly step = STEP;

  constructor(pts: TrackPt[]) {
    this.pts = pts;
    this.total = pts[pts.length - 1]?.s ?? 0;
  }

  /** 距離 s [m] におけるコース上の位置と向き（範囲外は端の接線で延長） */
  at(s: number): TrackSample {
    const pts = this.pts;
    if (pts.length === 0) return { s, x: s, y: 0, z: 0, angle: 0, cos: 1, sin: 0 };
    if (s <= 0) {
      const p = pts[0];
      return { s, x: p.x + s * p.cos, y: p.y + s * p.sin, z: p.z, angle: p.angle, cos: p.cos, sin: p.sin };
    }
    if (s >= this.total) {
      const p = pts[pts.length - 1];
      const d = s - this.total;
      return { s, x: p.x + d * p.cos, y: p.y + d * p.sin, z: p.z, angle: p.angle, cos: p.cos, sin: p.sin };
    }
    const fi = s / STEP;
    const i = Math.min(pts.length - 2, Math.floor(fi));
    const t = fi - i;
    const a = pts[i];
    const b = pts[i + 1];
    const angle = a.angle + (b.angle - a.angle) * t;
    return {
      s,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      angle,
      cos: Math.cos(angle),
      sin: Math.sin(angle),
    };
  }

  /** コース距離 s、横オフセット lat (+が手前側)、高さ z からワールド座標 [wx, wy, wz] */
  world(s: number, lat: number, z = 0): [number, number, number] {
    const p = this.at(s);
    return [p.x - lat * p.sin, p.y + lat * p.cos, p.z + z];
  }

  /** 指定区間のバウンディングボックス（ワールド x, y, z） */
  bounds(s0: number, s1: number, padLat = 14): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } {
    const i0 = Math.max(0, Math.floor(s0 / STEP));
    const i1 = Math.min(this.pts.length - 1, Math.ceil(s1 / STEP));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = i0; i <= i1; i++) {
      const p = this.pts[i];
      if (p.x - padLat < minX) minX = p.x - padLat;
      if (p.x + padLat > maxX) maxX = p.x + padLat;
      if (p.y - padLat < minY) minY = p.y - padLat;
      if (p.y + padLat > maxY) maxY = p.y + padLat;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    if (!isFinite(minX)) return { minX: 0, maxX: 100, minY: -12, maxY: 12, minZ: 0, maxZ: 0 };
    return { minX, maxX, minY, maxY, minZ, maxZ };
  }
}

export interface TrackSpec {
  pos: number[];
  obstacles: Obstacle[][];
  scenery: Scenery[];
  platformCars?: number[];
}

/** 駅位置と障害物リストから動的にコースを生成する */
export function buildTrack(spec: TrackSpec): Track {
  const { pos, obstacles } = spec;
  const total = pos[pos.length - 1] ?? 400;
  const n = Math.ceil(total / STEP) + 1;

  // 各カーブ障害物の曲がり方向と目標角度を決める（偏角が ±MAX_HEADING に収まるように）
  const curves: { a: number; b: number; dir: number; targetDeg: number }[] = [];
  let estAngle = 0;
  for (let sec = 0; sec < obstacles.length; sec++) {
    for (const o of obstacles[sec] ?? []) {
      if (o.kind !== 'curve') continue;
      // 現在の向きがプラス寄りならマイナスへ、マイナス寄りならプラスへ曲げてS字を作る
      const dir = estAngle > 0.12 ? -1 : estAngle < -0.12 ? 1 : (curves.length % 2 === 0 ? 1 : -1);
      const turn = ((55 + ((Math.round(o.x) * 17) % 22)) * Math.PI) / 180;
      const clampedTurn = dir > 0 ? Math.min(turn, MAX_HEADING - estAngle) : Math.min(turn, estAngle + MAX_HEADING);
      const actualTurn = Math.max((35 * Math.PI) / 180, clampedTurn);
      estAngle = Math.max(-MAX_HEADING, Math.min(MAX_HEADING, estAngle + dir * actualTurn));
      curves.push({ a: o.x, b: o.x + o.len, dir, targetDeg: actualTurn });
    }
  }

  // 駅付近かどうか（ホーム周辺は直線・水平にして停車と射出を見やすくする）
  const isNearStation = (s: number) => {
    for (let i = 0; i < pos.length; i++) {
      const p = pos[i];
      const platLen = (spec.platformCars?.[i] ?? 2) * CAR_LEN;
      if (s >= p - platLen - 16 && s <= p + 12) return true;
    }
    return false;
  };

  // 坂の起伏 z(s) を作る
  const slopes: { a: number; b: number; dir: number }[] = [];
  for (let sec = 0; sec < obstacles.length; sec++) {
    for (const o of obstacles[sec] ?? []) {
      if (o.kind === 'slope') slopes.push({ a: o.x, b: o.x + o.len, dir: o.dir ?? 1 });
    }
  }

  // 各サンプル点の目標角度と高さを計算
  const pts: TrackPt[] = [];
  let x = 0;
  let y = 0;
  let z = 0;
  let angle = 0;

  for (let i = 0; i < n; i++) {
    const s = i * STEP;
    let curv = 0;

    // 1. 急カーブ障害物による曲率
    let inCurve = false;
    for (const c of curves) {
      if (s >= c.a && s <= c.b) {
        inCurve = true;
        const len = Math.max(1, c.b - c.a);
        const u = (s - c.a) / len;
        // 滑らかなベル型曲率（出入りがスムーズ）
        const bell = Math.sin(u * Math.PI);
        curv += c.dir * (c.targetDeg / len) * (Math.PI / 2) * bell;
      }
    }

    // 2. 平常区間のゆるやかな街のうねり（駅周辺と急カーブ中は除く）
    if (!inCurve && !isNearStation(s)) {
      const wave = Math.sin(s * 0.013) * 0.0028 + Math.cos(s * 0.0055) * 0.0018;
      // 偏角が大きくなりすぎないように中心へ戻すバイアス
      const restore = -angle * 0.004;
      curv += wave + restore;
    } else if (isNearStation(s)) {
      // 駅ホームは極端な角度のままにならないよう少しだけ水平寄りへ馴染ませる（急激には曲げない）
      curv += -angle * 0.0015;
    }

    // 角度の更新とクランプ
    const nextAngle = Math.max(-MAX_HEADING, Math.min(MAX_HEADING, angle + curv * STEP));
    const midAngle = (angle + nextAngle) / 2;
    const cos = Math.cos(midAngle);
    const sin = Math.sin(midAngle);

    // 高さの更新（坂障害物）
    let dz = 0;
    let inSlope = false;
    for (const sl of slopes) {
      if (s >= sl.a && s <= sl.b) {
        inSlope = true;
        const u = (s - sl.a) / Math.max(1, sl.b - sl.a);
        dz += sl.dir * 0.08 * Math.sin(u * Math.PI);
      }
    }
    if (!inSlope) {
      // 坂以外の区間ではゆっくり z=0 へ戻す
      dz += -z * 0.012;
    }

    pts.push({ s, x, y, z, angle: nextAngle, cos: Math.cos(nextAngle), sin: Math.sin(nextAngle), curv });

    x += cos * STEP;
    y += sin * STEP;
    z = Math.max(-5, Math.min(7, z + dz * STEP));
    angle = nextAngle;
  }

  return new Track(pts);
}
