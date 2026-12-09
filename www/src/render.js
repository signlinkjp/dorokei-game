// DOROKEI 3D renderer — 明るいポップな街・キャラ・牢屋・お宝・脱出ゲート
import * as THREE from '../vendor/three.module.js';
import {
  MAP,
  ROLE,
  looksLike,
  JAIL_SLOTS,
  laserActive,
  heightAt,
  airplaneState,
  mulberry32,
} from './core.js';
// Build 11: カメラと操作の数値は ICE WOLF と共通（camera.js のコメント参照）。
import { CAMERA, FOV, PORTRAIT_PULL, clamp } from './camera.js';

// Build 12: キャラを ICE WOLF と同じ見た目サイズまで小さくした（トモアキさん指定 12-09）。
// Build 7 では 1.16 に拡大していたが、街・歩道橋に対して大きすぎ、窮屈に見えていた。
// 当たり判定（cfg.radius 0.46）はゲーム側で別に持ち、ここは見た目だけを縮める。
export const CHAR_SCALE = 0.78;

// 頭上のタグはキャラの縮小に巻き込まず、読める大きさを保つ。
// 値はワールドのメートル。ローカル値は CHAR_SCALE で割って g に付ける。
export const TAG_WORLD = { you: [1.04, 0.52, 1.98], npc: [0.7, 0.35, 1.9] };

/** a から b への最短の向き（ラジアン・符号付き）。ICE WOLF と同じ。 */
function angleDelta(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const COL = {
  copBody: 0x2a55b8, // 紺に近い深い青のポリスユニフォーム
  copDark: 0x16264f, // 制帽・ズボンの濃紺
  thiefBody: 0x3b4157,
  thiefDark: 0x232634,
  bag: 0x34313c,
  skin: 0xf2c49c,
  mask: 0x14161d,
  gold: 0xffc63a,
  goldDark: 0xd89a12,
  red: 0xe8443f,
  beanie: 0xd8382f, // 泥棒の赤いニット帽
};

function makeSky(stops = ['#3f8fdc', '#74bdf2', '#b9e2fb', '#ffe9c4', '#ffd9a8']) {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  const at = [0, 0.34, 0.62, 0.82, 1];
  stops.forEach((col, i) => grad.addColorStop(at[i] ?? i / (stops.length - 1), col));
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabel(text, color = '#ffffff', bg = 'rgba(10,16,30,0.78)', px = 62) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  const r = 40;
  g.fillStyle = bg;
  g.beginPath();
  g.moveTo(r, 16);
  g.lineTo(512 - r, 16);
  g.quadraticCurveTo(496, 16, 496, 16 + r);
  g.lineTo(496, 240 - r);
  g.quadraticCurveTo(496, 240, 496 - r, 240);
  g.lineTo(r, 240);
  g.quadraticCurveTo(16, 240, 16, 240 - r);
  g.lineTo(16, 16 + r);
  g.quadraticCurveTo(16, 16, 16 + r, 16);
  g.fill();
  g.fillStyle = color;
  g.font = `bold ${px}px "Liberation Sans", "Helvetica Neue", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 130);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
}

/**
 * スタッド床（トイブロックの凸）テクスチャ。
 * 2.5m に1個の凸を描き、ブロックの継ぎ目と影を付けて「Roblox の床」らしくする。
 */
const STUD_TEX = new Map();
function studTexture(colorHex, repeatX = 40, repeatY = 40, studLight = 0.08, studDark = 0.1) {
  const key = `${colorHex}|${repeatX}|${repeatY}|${studLight}|${studDark}`;
  if (STUD_TEX.has(key)) return STUD_TEX.get(key);
  const base = new THREE.Color(colorHex);
  const stud = base.clone().lerp(new THREE.Color(0xffffff), studLight);
  const shade = base.clone().lerp(new THREE.Color(0x000000), studDark);
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = `#${base.getHexString()}`;
  g.fillRect(0, 0, S, S);
  // ブロックの継ぎ目
  g.strokeStyle = 'rgba(0,0,0,0.10)';
  g.lineWidth = 3;
  g.strokeRect(0, 0, S, S);
  // 凸（スタッド）
  const cx = S / 2;
  const cy = S / 2;
  const r = S * 0.27;
  g.fillStyle = `#${stud.getHexString()}`;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = `#${shade.getHexString()}`;
  g.lineWidth = 4;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.30)';
  g.beginPath();
  g.arc(cx - r * 0.3, cy - r * 0.34, r * 0.42, 0, Math.PI * 2);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  STUD_TEX.set(key, tex);
  return tex;
}

/** 泥棒の黒×白ボーダー（横縞）テクスチャ */
function stripeTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f3f5fa';
  g.fillRect(0, 0, 32, 128);
  g.fillStyle = '#1d1f28';
  const bands = 5;
  const unit = 128 / (bands * 2 - 1);
  for (let i = 0; i < bands; i++) g.fillRect(0, i * unit * 2, 32, unit);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 中心が明るい光のスプライト用テクスチャ */
function glowTexture(inner = 'rgba(255,240,180,0.95)', outer = 'rgba(255,200,60,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.45, 'rgba(255,215,110,0.35)');
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 背中の POLICE ロゴ（制服のワッペン風） */
function policePatchTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 96);
  g.fillStyle = 'rgba(12,22,46,0.92)';
  const r = 14;
  g.beginPath();
  g.moveTo(r, 4);
  g.lineTo(256 - r, 4);
  g.quadraticCurveTo(252, 4, 252, 4 + r);
  g.lineTo(252, 92 - r);
  g.quadraticCurveTo(252, 92, 252 - r, 92);
  g.lineTo(r, 92);
  g.quadraticCurveTo(4, 92, 4, 92 - r);
  g.lineTo(4, 4 + r);
  g.quadraticCurveTo(4, 4, 4 + r, 4);
  g.fill();
  g.strokeStyle = 'rgba(255,214,90,0.9)';
  g.lineWidth = 5;
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = 'bold 52px "Liberation Sans", "Helvetica Neue", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('POLICE', 128, 50);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * キャラの識別タグ（Build 4 → Build 5 で大型化）。
 * 頭上に「YOU」または A/B/C… を出し、寝返りで見た目が変わっても
 * 「誰が誰か」を見失わないようにする。文字色は現在の見た目（警官=青／泥棒=橙）。
 * Build 5: 極小で読めないと言われたので、縁取り＋影を付けて大きくした。
 */
function tagTexture(text, color = '#ffffff', ring = 'rgba(12,22,46,0.72)') {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 160;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 320, 160);
  // 太い白フチにして、明るい道路の上でも輪郭が残るようにする
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = 10;
  g.fillStyle = ring;
  g.beginPath();
  const r = 52;
  g.moveTo(r, 10);
  g.lineTo(320 - r, 10);
  g.quadraticCurveTo(310, 10, 310, 10 + r);
  g.lineTo(310, 150 - r);
  g.quadraticCurveTo(310, 150, 310 - r, 150);
  g.lineTo(r, 150);
  g.quadraticCurveTo(10, 150, 10, 150 - r);
  g.lineTo(10, 10 + r);
  g.quadraticCurveTo(10, 10, 10 + r, 10);
  g.closePath();
  g.fill();
  g.stroke();
  g.fillStyle = color;
  g.font = `bold ${text.length > 1 ? 96 : 112}px "Liberation Sans", "Helvetica Neue", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // 下に暗い影を敷いて、白文字が空や建物に紛れないようにする
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 6;
  g.shadowOffsetY = 3;
  g.fillText(text, 160, 86);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** グループ内のマテリアルを重複なく集める（隠れ中の半透明化に使う） */
function collectMats(group) {
  const set = new Set();
  group.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) set.add(m);
  });
  return [...set];
}

const TAG_TEX = new Map();

/** 線分と矩形（XZ）の重なり区間 t0..t1 を返す（Liang–Barsky） */
function segmentRectRange(ax, az, bx, bz, cx, cz, hw, hd) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const p = [-dx, dx, -dz, dz];
  const q = [ax - (cx - hw), cx + hw - ax, az - (cz - hd), cz + hd - az];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return null;
      continue;
    }
    const r = q[i] / p[i];
    if (p[i] < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return t1 > t0 ? [t0, t1] : null;
}

/** 名前の末尾の英字（ポリスA → A）を識別タグにする */
function tagLetter(name) {
  const m = /([A-Z])$/.exec(name || '');
  return m ? m[1] : (name || '?').slice(0, 1);
}

/** 識別タグのテクスチャ（色は今の見た目の陣営） */
function tagTexFor(text, look, isPlayer) {
  const key = `${text}|${look}|${isPlayer ? 1 : 0}`;
  if (TAG_TEX.has(key)) return TAG_TEX.get(key);
  const ring = isPlayer
    ? 'rgba(214,150,0,0.94)'
    : look === 'cop'
      ? 'rgba(18,44,100,0.9)'
      : 'rgba(112,50,8,0.9)';
  const color = isPlayer ? '#fff8d8' : '#ffffff';
  const tex = tagTexture(text, color, ring);
  TAG_TEX.set(key, tex);
  return tex;
}

const ROOF_TINT = {
  bank: 0xf2d491,
  jewelry: 0xff9fc0,
  museum: 0xa9c8f0,
  station: 0x86b0e6,
  warehouse: 0xaab6c6,
  apartment: 0x8fd0a8,
  house: 0xf0a48c,
  cafe: 0xf5b26a,
  shop: 0xf7cf7a,
  office: 0x7fa8e0,
  kiosk: 0xffd24d,
  pavilion: 0xc0392b,
  wall: 0xcbbf9e,
  police: 0x2f6fd8,
};

/**
 * 牢屋（警察署の中庭）の床テクスチャ。
 * 白いタイル＋青い目地で「警察署の中」らしく、中央に JAIL の文字を入れて
 * 上から見ても牢屋だとひと目で分かるようにする。
 */
function jailFloorTexture() {
  const W = 512;
  const H = 410;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  // 下地（明るい白青）
  const base = g.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, '#ffffff');
  base.addColorStop(1, '#e8f1fc');
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  // タイル目地
  g.strokeStyle = 'rgba(120,160,215,0.35)';
  g.lineWidth = 2;
  const tile = 64;
  for (let x = 0; x <= W; x += tile) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, H);
    g.stroke();
  }
  for (let y = 0; y <= H; y += tile) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  // 外周の青い帯
  g.strokeStyle = '#2f6fd8';
  g.lineWidth = 12;
  g.strokeRect(6, 6, W - 12, H - 12);
  // 中央の JAIL
  g.fillStyle = 'rgba(47,111,216,0.30)';
  g.font = 'bold 112px "Liberation Sans", "Helvetica Neue", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('JAIL', W / 2, H / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 雪だるま（雪の街の飾り＋「かくれる」の変装） */
function makeSnowman() {
  const g = new THREE.Group();
  const snow = new THREE.MeshLambertMaterial({ color: 0xfbfdff });
  const ball = (r, y) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), snow);
    m.position.y = y;
    return m;
  };
  g.add(ball(0.62, 0.6), ball(0.46, 1.28), ball(0.33, 1.78));
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x22242c });
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 5), eyeMat);
    eye.position.set(side * 0.12, 1.84, 0.3);
    g.add(eye);
  }
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.07, 0.32, 6),
    new THREE.MeshLambertMaterial({ color: 0xff8a2c }),
  );
  nose.position.set(0, 1.76, 0.36);
  nose.rotation.x = Math.PI / 2;
  g.add(nose);
  const scarf = new THREE.Mesh(
    new THREE.TorusGeometry(0.3, 0.08, 6, 14),
    new THREE.MeshLambertMaterial({ color: 0xd8382f }),
  );
  scarf.position.y = 1.52;
  scarf.rotation.x = Math.PI / 2;
  g.add(scarf);
  const hat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.2, 0.34, 10),
    new THREE.MeshLambertMaterial({ color: 0x22242c }),
  );
  hat.position.y = 2.08;
  const brim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.36, 0.06, 12),
    new THREE.MeshLambertMaterial({ color: 0x22242c }),
  );
  brim.position.y = 1.94;
  g.add(hat, brim);
  // 腕（木の枝）
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.8, 5),
      new THREE.MeshLambertMaterial({ color: 0x8a6240 }),
    );
    arm.position.set(side * 0.66, 1.3, 0);
    arm.rotation.z = side * 1.1;
    g.add(arm);
  }
  return g;
}

/** 海辺を横切るリゾート機（翼幅46m・低空） */
function buildAirplane() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(2.1, 1.7, 30, 12),
    new THREE.MeshLambertMaterial({ color: 0xf7fbff }),
  );
  body.rotation.z = Math.PI / 2;
  g.add(body);
  const nose = new THREE.Mesh(
    new THREE.SphereGeometry(2.1, 12, 10),
    new THREE.MeshLambertMaterial({ color: 0xf7fbff }),
  );
  nose.position.x = 15;
  g.add(nose);
  const tailCone = new THREE.Mesh(
    new THREE.ConeGeometry(1.7, 5, 10),
    new THREE.MeshLambertMaterial({ color: 0xf7fbff }),
  );
  tailCone.rotation.z = -Math.PI / 2;
  tailCone.position.x = -16.5;
  g.add(tailCone);
  const wing = new THREE.Mesh(
    new THREE.BoxGeometry(6.2, 0.5, 44),
    new THREE.MeshLambertMaterial({ color: 0xe8f2fb }),
  );
  wing.position.set(0.5, -0.4, 0);
  g.add(wing);
  const tailWing = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.4, 15),
    new THREE.MeshLambertMaterial({ color: 0xe8f2fb }),
  );
  tailWing.position.set(-13, 0.2, 0);
  g.add(tailWing);
  const fin = new THREE.Mesh(
    new THREE.BoxGeometry(3.6, 5.4, 0.5),
    new THREE.MeshLambertMaterial({ color: 0xe8443f }),
  );
  fin.position.set(-13.6, 2.6, 0);
  g.add(fin);
  for (const z of [-9, 9]) {
    const engine = new THREE.Mesh(
      new THREE.CylinderGeometry(1.05, 1.05, 3.2, 10),
      new THREE.MeshLambertMaterial({ color: 0xd9e6f2 }),
    );
    engine.rotation.z = Math.PI / 2;
    engine.position.set(1.4, -1.5, z);
    g.add(engine);
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(31, 0.5, 0.2),
      new THREE.MeshLambertMaterial({ color: 0x2f8fe0 }),
    );
    stripe.position.set(0, 0.4, 2.05);
    g.add(stripe);
  }
  // 窓
  for (let i = 0; i < 12; i++) {
    for (const z of [-1.9, 1.9]) {
      const w = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.45, 0.1),
        new THREE.MeshBasicMaterial({ color: 0x33455c }),
      );
      w.position.set(-10 + i * 1.8, 0.7, z);
      g.add(w);
    }
  }
  g.userData.span = 46;
  return g;
}

/** 高所の手すり。スロープが接する辺は、その区間だけ空ける */
function railingSegments(h, ramps) {
  const x0 = h.x - h.w / 2;
  const x1 = h.x + h.w / 2;
  const z0 = h.z - h.d / 2;
  const z1 = h.z + h.d / 2;
  const edges = [
    { kind: 'x', fixed: z0, a: x0, b: x1 },
    { kind: 'x', fixed: z1, a: x0, b: x1 },
    { kind: 'z', fixed: x0, a: z0, b: z1 },
    { kind: 'z', fixed: x1, a: z0, b: z1 },
  ];
  const out = [];
  for (const e of edges) {
    const gaps = [];
    for (const r of ramps || []) {
      const lo = e.kind === 'x' ? r.z - r.d / 2 : r.x - r.w / 2;
      const hi = e.kind === 'x' ? r.z + r.d / 2 : r.x + r.w / 2;
      const touches = Math.abs(e.fixed - lo) < 0.8 || Math.abs(e.fixed - hi) < 0.8;
      if (!touches) continue;
      const olo = e.kind === 'x' ? r.x - r.w / 2 : r.z - r.d / 2;
      const ohi = e.kind === 'x' ? r.x + r.w / 2 : r.z + r.d / 2;
      if (ohi < e.a || olo > e.b) continue;
      gaps.push([olo - 0.7, ohi + 0.7]);
    }
    let segs = [[e.a, e.b]];
    for (const [g0, g1] of gaps) {
      const next = [];
      for (const [s0, s1] of segs) {
        if (g1 <= s0 || g0 >= s1) {
          next.push([s0, s1]);
          continue;
        }
        if (g0 > s0) next.push([s0, Math.max(s0, g0)]);
        if (g1 < s1) next.push([Math.min(s1, g1), s1]);
      }
      segs = next;
    }
    for (const [s0, s1] of segs) {
      if (s1 - s0 < 1) continue;
      if (e.kind === 'x') out.push({ x0: s0, z0: e.fixed, x1: s1, z1: e.fixed });
      else out.push({ x0: e.fixed, z0: s0, x1: e.fixed, z1: s1 });
    }
  }
  return out;
}

export class World {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    // Build 8: ステージごとの空・フォグ・明かり（loadStage で差し替える）
    this.map = MAP;
    this.stageId = MAP.id || 'city';
    this.theme = MAP.theme;
    this.scene.background = makeSky(this.theme.sky);
    this.scene.fog = new THREE.Fog(this.theme.fog, this.theme.fogNear, this.theme.fogFar);

    this.camera = new THREE.PerspectiveCamera(FOV.portrait, 1, 0.1, 500);
    this.camera.position.set(-20, 26, 60);
    this.view = 'follow';
    this.camTarget = new THREE.Vector3(0, 0, 0);
    // ---- Build 11: 三人称チェイスカメラは ICE WOLF と同一 ----
    // camYaw は「キャラからカメラへの向き」。キャラの後ろ＝向き + PI。
    this.camYaw = Math.PI;
    this.camPitch = CAMERA.pitch;
    this.camDist = CAMERA.distance;
    this.camDistWanted = CAMERA.distance;
    this.wallPitch = CAMERA.pitch;
    this.manualAt = -1e9;
    this.distanceOverride = 0; // 0 = 調整済みの距離（撮影・テスト用に固定できる）
    this.t = 0;
    this.game = null;

    this.characterRoot = new THREE.Group();
    this.treasureRoot = new THREE.Group();
    this.pingRoot = new THREE.Group();
    this.fxRoot = new THREE.Group();
    this.scene.add(this.characterRoot, this.treasureRoot, this.pingRoot, this.fxRoot);

    this.chars = new Map();
    this.treasureMeshes = [];
    this.pingMeshes = [];
    this.searchMeshes = [];
    this.charFocus = { x: 0, z: 20 };
    this.playerRing = null;
    // 牢屋・拘束中の俯瞰カメラ（スティックで街を見渡せる）
    this.lookPan = { x: this.map.jail.x, z: this.map.jail.z };
    this._inJailView = false;

    this.buildLights();
    this.buildGround();
    this.buildBuildings();
    this.buildCars();
    this.buildJail();
    this.buildGate();
    this.buildTrees();
    this.buildBushes();
    this.buildProps();
    this.buildPlatforms();
    this.buildStageDecor();
    this.buildCarryGuide();
    this.buildPedestalNav();

    this.camLift = 0;
    this.occluded = 0;

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /**
   * Build 8: ステージのマップに合わせて世界を作り直す。
   * キャラクター・お宝・ピン・エフェクトの入れ物は残し、地形と飾りだけを建て替える。
   */
  loadStage(map) {
    if (!map || map.id === this.stageId) return false;
    this.clearStage();
    this.map = map;
    this.stageId = map.id;
    this.theme = map.theme || MAP.theme;
    this.scene.background = makeSky(this.theme.sky);
    this.scene.fog = new THREE.Fog(this.theme.fog, this.theme.fogNear, this.theme.fogFar);
    this.lookPan = { x: map.jail.x, z: map.jail.z };
    this.buildLights();
    this.buildGround();
    this.buildBuildings();
    this.buildCars();
    this.buildJail();
    this.buildGate();
    this.buildTrees();
    this.buildBushes();
    this.buildProps();
    this.buildPlatforms();
    this.buildStageDecor();
    this.buildCarryGuide();
    return true;
  }

  /** 地形・飾り・明かりだけを片付ける（キャラとエフェクトは残す） */
  clearStage() {
    const keep = new Set([this.characterRoot, this.treasureRoot, this.pingRoot, this.fxRoot, this.pedestalNav]);
    for (const child of [...this.scene.children]) {
      if (keep.has(child)) continue;
      this.scene.remove(child);
      child.traverse?.((o) => {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) m?.dispose?.();
        if (o.material?.map && o.material.map !== this.scene.background) o.material.map.dispose?.();
      });
    }
    this.buildings = [];
    this.bushMeshes = [];
    this.bushMats = [];
    this.laserMeshes = [];
    this.lampGlows = [];
    this.airplaneGroup = null;
    this.airplaneShadow = null;
    this.snowPoints = null;
    this.playerRing = null;
    this.sunLight = null;
    this.hemi = null;
    this.fillLight = null;
  }

  buildLights() {
    const t = this.theme;
    // Build 8: ステージの明かり（夜は弱い青、雪は白っぽい、博物館は暖色）
    this.hemi = new THREE.HemisphereLight(t.ambient ?? 0xffffff, 0x9fc6a8, t.hemi ?? 1.15);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(t.sun ?? 0xfff4d6, t.sunIntensity ?? 1.55);
    sun.position.set(38, 60, 24);
    this.sunLight = sun;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(t.decor === 'night' ? 0x6f88d8 : 0xbfd8ff, 0.55);
    fill.position.set(-40, 26, -30);
    this.fillLight = fill;
    this.scene.add(fill);

    // 太陽の光暈
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: (() => {
          const c = document.createElement('canvas');
          c.width = c.height = 128;
          const g = c.getContext('2d');
          const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
          grad.addColorStop(0, 'rgba(255,250,220,0.95)');
          grad.addColorStop(0.5, 'rgba(255,232,170,0.35)');
          grad.addColorStop(1, 'rgba(255,232,170,0)');
          g.fillStyle = grad;
          g.fillRect(0, 0, 128, 128);
          return new THREE.CanvasTexture(c);
        })(),
        transparent: true,
        depthWrite: false,
      }),
    );
    glow.scale.set(90, 90, 1);
    glow.position.set(90, 110, -120);
    this.scene.add(glow);
  }

  buildGround() {
    const b = this.map.bounds;
    const t = this.theme;
    const decor = t.decor;
    const W = 340;
    const D = 340;

    if (decor === 'beach') {
      // ---- 海辺のリゾート: 海・白い砂の島・波打ち際 ----
      const ocean = new THREE.Mesh(
        new THREE.BoxGeometry(W, 0.5, D),
        new THREE.MeshLambertMaterial({ color: t.water }),
      );
      ocean.position.y = -0.45;
      this.scene.add(ocean);
      const island = new THREE.Mesh(
        new THREE.CylinderGeometry(73, 76, 0.8, 64),
        new THREE.MeshLambertMaterial({
          map: studTexture(`#${new THREE.Color(t.ground).getHexString()}`, 58, 58),
        }),
      );
      island.position.y = -0.05;
      this.scene.add(island);
      const foam = new THREE.Mesh(
        new THREE.RingGeometry(72, 78, 64),
        new THREE.MeshLambertMaterial({ color: 0xf4ffff, transparent: true, opacity: 0.75 }),
      );
      foam.rotation.x = -Math.PI / 2;
      foam.position.y = 0.02;
      this.scene.add(foam);
      // 砂浜の濃淡（乾いた砂の帯）
      const dry = new THREE.Mesh(
        new THREE.CircleGeometry(69, 48),
        new THREE.MeshLambertMaterial({ color: 0xe6cf9c }),
      );
      dry.rotation.x = -Math.PI / 2;
      dry.position.y = 0.03;
      this.scene.add(dry);
      // 砂のきらめき
      const spark = new THREE.Mesh(
        new THREE.CircleGeometry(66, 48),
        new THREE.MeshBasicMaterial({ color: 0xfff3cf, transparent: true, opacity: 0.18 }),
      );
      spark.rotation.x = -Math.PI / 2;
      spark.position.y = 0.04;
      this.scene.add(spark);
    } else {
      const ground = new THREE.Mesh(
        new THREE.BoxGeometry(W, 0.6, D),
        // Build 10: スタッド床（トイブロックの凸）。道路は平らなまま残す
        new THREE.MeshLambertMaterial({
          map: studTexture(`#${new THREE.Color(t.ground).getHexString()}`, W / 1.9, D / 1.9),
        }),
      );
      ground.position.y = -0.3;
      this.scene.add(ground);

      // 外周（生け垣）。博物館は外壁を建物として描くので生け垣なし。
      if (decor !== 'museum') {
        const hedgeMat = new THREE.MeshLambertMaterial({ color: t.hedge });
        const edge = 2.6;
        for (const [x, z, w, d] of [
          [0, b.minZ - edge, b.maxX - b.minX + edge * 2, edge],
          [0, b.maxZ + edge, b.maxX - b.minX + edge * 2, edge],
          [b.minX - edge, 0, edge, b.maxZ - b.minZ],
          [b.maxX + edge, 0, edge, b.maxZ - b.minZ],
        ]) {
          const h = new THREE.Mesh(new THREE.BoxGeometry(w, 1.6, d), hedgeMat);
          h.position.set(x, 0.8, z);
          this.scene.add(h);
        }
      }
    }

    // 道路・床
    const roadMat = new THREE.MeshLambertMaterial({ color: t.road });
    const curbMat = new THREE.MeshLambertMaterial({ color: t.curb });
    for (const r of this.map.roads) {
      if (decor === 'beach') {
        // 板張りの遊歩道（木の板を1枚ずつ）
        const base = new THREE.Mesh(
          new THREE.BoxGeometry(r.w + 1.2, 0.28, r.d + 1.2),
          new THREE.MeshLambertMaterial({ color: 0xb98a55 }),
        );
        base.position.set(r.x, 0.14, r.z);
        this.scene.add(base);
        const plankMat = new THREE.MeshLambertMaterial({ color: t.road });
        const across = r.w >= r.d;
        const len = across ? r.w : r.d;
        const span = across ? r.d : r.w;
        const n = Math.max(3, Math.floor(len / 1.1));
        for (let i = 0; i < n; i++) {
          const p = new THREE.Mesh(
            new THREE.BoxGeometry(across ? len / n - 0.08 : span, 0.08, across ? span : len / n - 0.08),
            plankMat,
          );
          p.position.set(
            across ? r.x - len / 2 + (i + 0.5) * (len / n) : r.x,
            0.3,
            across ? r.z : r.z - len / 2 + (i + 0.5) * (len / n),
          );
          this.scene.add(p);
        }
      } else {
        const curb = new THREE.Mesh(new THREE.PlaneGeometry(r.w + 2.2, r.d + 2.2), curbMat);
        curb.rotation.x = -Math.PI / 2;
        curb.position.set(r.x, 0.015, r.z);
        const road = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.d), roadMat);
        road.rotation.x = -Math.PI / 2;
        road.position.set(r.x, 0.03, r.z);
        this.scene.add(curb, road);
      }
    }

    // 中央線・横断歩道（街らしいステージだけ）
    if (decor === 'city' || decor === 'night' || decor === 'snow') {
      const lineMat = new THREE.MeshBasicMaterial({
        color: 0xf7fbff,
        transparent: true,
        opacity: decor === 'snow' ? 0.5 : 0.75,
      });
      const flat = new THREE.Matrix4();
      const rotX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      const marks = [];
      for (let x = -74; x <= 74; x += 8) {
        for (const z of [0, -45, 45]) marks.push({ x: x + 2, z, w: 3.6, d: 0.45 });
      }
      for (let z = -74; z <= 74; z += 8) {
        for (const x of [0, -45, 45]) marks.push({ x, z: z + 2, w: 0.45, d: 3.6 });
      }
      for (const cx of [-45, 0, 45]) {
        for (const cz of [-45, 0, 45]) {
          for (let i = 0; i < 6; i++) {
            for (const side of [-1, 1]) {
              marks.push({ x: cx - 3 + i * 1.2, z: cz + side * 7.6, w: 0.7, d: 3.2 });
              marks.push({ x: cx + side * 7.6, z: cz - 3 + i * 1.2, w: 3.2, d: 0.7 });
            }
          }
        }
      }
      const markGeo = new THREE.PlaneGeometry(1, 1);
      const markMesh = new THREE.InstancedMesh(markGeo, lineMat, marks.length);
      marks.forEach((mk, i) => {
        flat.compose(
          new THREE.Vector3(mk.x, 0.04, mk.z),
          rotX,
          new THREE.Vector3(mk.w, mk.d, 1),
        );
        markMesh.setMatrixAt(i, flat);
      });
      markMesh.instanceMatrix.needsUpdate = true;
      this.scene.add(markMesh);
    }

    // 芝・公園・広場（街らしいステージ）
    if (decor === 'city' || decor === 'night' || decor === 'snow') {
      const patchMat = new THREE.MeshLambertMaterial({
        color: decor === 'snow' ? 0xdfeaf5 : decor === 'night' ? 0x1d4433 : 0x63bd5f,
      });
      for (const p of [
        { x: -22, z: 22, r: 17 },
        { x: -62, z: -46, r: 6 },
        { x: 62, z: -46, r: 6 },
        { x: 62, z: -30, r: 6 },
        { x: -22, z: -16, r: 8 },
        { x: 18, z: -50, r: 5 },
      ]) {
        const patch = new THREE.Mesh(new THREE.CircleGeometry(p.r, 26), patchMat);
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(p.x, 0.05, p.z);
        this.scene.add(patch);
      }
    }

    // 池（雪の街では凍って光る氷の広場）
    for (const p of this.map.ponds) {
      const frozen = decor === 'snow';
      const pond = new THREE.Mesh(
        new THREE.CircleGeometry(p.r, 30),
        new THREE.MeshLambertMaterial({
          color: frozen ? 0xbfe9ff : 0x6fc9e8,
          transparent: frozen,
          opacity: frozen ? 0.92 : 1,
        }),
      );
      pond.rotation.x = -Math.PI / 2;
      pond.position.set(p.x, 0.06, p.z);
      const rim = new THREE.Mesh(
        new THREE.RingGeometry(p.r, p.r + 0.7, 30),
        new THREE.MeshLambertMaterial({ color: frozen ? 0xe8f6ff : 0xd9c9a3 }),
      );
      rim.rotation.x = -Math.PI / 2;
      rim.position.set(p.x, 0.055, p.z);
      this.scene.add(pond, rim);
      if (frozen) {
        const shine = new THREE.Mesh(
          new THREE.RingGeometry(p.r * 0.25, p.r * 0.9, 24),
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22 }),
        );
        shine.rotation.x = -Math.PI / 2;
        shine.position.set(p.x, 0.07, p.z);
        this.scene.add(shine);
      }
    }

    // 駐車場の白線（街だけ）
    if (decor === 'city' || decor === 'night') {
      const pLine = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 });
      for (let i = 0; i < 7; i++) {
        const l = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 12), pLine);
        l.rotation.x = -Math.PI / 2;
        l.position.set(-40 + i * 4, 0.05, -62);
        this.scene.add(l);
      }
    }

    // 脱出ゲート前の広場
    const gzone = new THREE.Mesh(
      new THREE.PlaneGeometry(this.map.gate.w + 6, this.map.gate.d + 4),
      new THREE.MeshLambertMaterial({ color: decor === 'beach' ? 0xc79a63 : decor === 'museum' ? 0xded3bf : 0x9fb0c6 }),
    );
    gzone.rotation.x = -Math.PI / 2;
    gzone.position.set(this.map.gate.x, 0.05, this.map.gate.z);
    this.scene.add(gzone);

    // 博物館: 大理石の1F床（目地入り）と中央の丸い意匠
    if (decor === 'museum') {
      const marble = new THREE.Mesh(
        new THREE.PlaneGeometry(116, 116),
        new THREE.MeshLambertMaterial({ color: 0xf3ede0 }),
      );
      marble.rotation.x = -Math.PI / 2;
      marble.position.y = 0.02;
      this.scene.add(marble);
      const seamMat = new THREE.MeshBasicMaterial({
        color: 0xd9cfba,
        transparent: true,
        opacity: 0.55,
      });
      for (let p = -56; p <= 56; p += 8) {
        const sx = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 114), seamMat);
        sx.rotation.x = -Math.PI / 2;
        sx.position.set(p, 0.025, 0);
        const sz = new THREE.Mesh(new THREE.PlaneGeometry(114, 0.12), seamMat);
        sz.rotation.x = -Math.PI / 2;
        sz.position.set(0, 0.025, p);
        this.scene.add(sx, sz);
      }
      const medallion = new THREE.Mesh(
        new THREE.RingGeometry(9, 12, 48),
        new THREE.MeshLambertMaterial({ color: 0xe4d9c2 }),
      );
      medallion.rotation.x = -Math.PI / 2;
      medallion.position.y = 0.03;
      const inner = new THREE.Mesh(
        new THREE.CircleGeometry(8.6, 48),
        new THREE.MeshLambertMaterial({ color: 0xefe4cd }),
      );
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = 0.028;
      this.scene.add(medallion, inner);
    }
  }

  buildBuildings() {
    const windowMats = [];
    // Build 4: カメラとプレイヤーの間を遮る高い建物を透かすため、建物ごとに覚えておく
    this.buildings = [];
    const bodyMul = this.theme.bodyMul ?? 1;
    for (const o of this.map.obstacles) {
      if (o.kind === 'car') continue;
      // ケース・柱は専用の形で建てる（博物館・歩道橋）
      if (o.kind === 'case' || o.kind === 'pillar') {
        this.buildSpecialObstacle(o);
        continue;
      }
      const baseColor = new THREE.Color(o.color).multiplyScalar(bodyMul);
      const mat = new THREE.MeshLambertMaterial({ color: baseColor });
      const box = new THREE.Mesh(new THREE.BoxGeometry(o.w, o.h, o.d), mat);
      box.position.set(o.x, o.h / 2, o.z);
      this.scene.add(box);

      const roofColor = new THREE.Color(ROOF_TINT[o.kind] ?? o.color).multiplyScalar(bodyMul);
      // Build 10: 屋根もスタッド付きのブロック（街全体がブロック玩具に見える）
      const roofMat = new THREE.MeshLambertMaterial({
        map: studTexture(
          `#${roofColor.getHexString()}`,
          Math.max(2, Math.round(o.w / 1.9)),
          Math.max(2, Math.round(o.d / 1.9)),
          0.1,
          0.12,
        ),
      });
      const roof = new THREE.Mesh(new THREE.BoxGeometry(o.w + 0.8, 0.55, o.d + 0.8), roofMat);
      roof.position.set(o.x, o.h + 0.27, o.z);
      this.scene.add(roof);
      this.buildings.push({
        x: o.x,
        z: o.z,
        hw: o.w / 2 + 0.4,
        hd: o.d / 2 + 0.4,
        h: o.h + 0.6,
        mats: [mat, roofMat],
        fade: 1,
      });

      // 屋上の小物（ポップなアクセント）
      if (o.kind !== 'pavilion' && o.h > 4) {
        const acMat = new THREE.MeshLambertMaterial({ color: 0xdfe6ef });
        const ac = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.7, 1.3), acMat);
        ac.position.set(o.x + o.w / 4, o.h + 0.9, o.z - o.d / 4);
        this.scene.add(ac);
      }
      if (o.kind === 'pavilion') {
        // あずまやの屋根（赤い三角）
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(Math.max(o.w, o.d) * 0.78, 2.2, 4),
          new THREE.MeshLambertMaterial({ color: COL.red }),
        );
        cone.position.set(o.x, o.h + 1.3, o.z);
        cone.rotation.y = Math.PI / 4;
        this.scene.add(cone);
        continue;
      }
      if (o.kind === 'wall') continue;

      // 窓（インスタンスでまとめて描く）
      const cols = Math.max(2, Math.floor(o.w / 3));
      const rows = Math.max(1, Math.floor(o.h / 2.6));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = o.x - o.w / 2 + ((c + 0.5) * o.w) / cols;
          const y = 1.6 + r * 2.2;
          windowMats.push({ x, y, z: o.z + o.d / 2 + 0.03, ry: 0 });
          windowMats.push({ x, y, z: o.z - o.d / 2 - 0.03, ry: Math.PI });
          windowMats.push({ x: o.x + o.w / 2 + 0.03, y, z: o.z - o.d / 2 + ((c + 0.5) * o.d) / cols, ry: Math.PI / 2 });
          windowMats.push({ x: o.x - o.w / 2 - 0.03, y, z: o.z - o.d / 2 + ((c + 0.5) * o.d) / cols, ry: -Math.PI / 2 });
        }
      }

      if (o.sign && o.w >= 8) {
        // 街の景観に馴染ませた控えめなラベル（ステージ名との役割分担）
        const label = new THREE.Sprite(makeLabel(o.sign, '#f2f6ff', 'rgba(22,40,70,0.52)', 52));
        label.scale.set(Math.min(2.4, o.w * 0.2), Math.min(1.2, o.w * 0.1), 1);
        label.position.set(o.x, o.h + 0.75, o.z + o.d / 2 + 0.2);
        label.material.opacity = 0.82;
        this.scene.add(label);
      }
    }

    // 建物の接地影（ポップな見た目でも立体感が出る）
    const shadowRects = this.map.obstacles.filter((o) => o.kind !== 'car' && o.kind !== 'case' && o.h > 1.5);
    if (shadowRects.length) {
      const geo = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.MeshBasicMaterial({ color: 0x2c6b3c, transparent: true, opacity: 0.14 });
      const inst = new THREE.InstancedMesh(geo, mat, shadowRects.length);
      const m2 = new THREE.Matrix4();
      const q2 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      shadowRects.forEach((o, i) => {
        m2.compose(
          new THREE.Vector3(o.x + 2.2, 0.035, o.z + 2.6),
          q2,
          new THREE.Vector3(o.w + 2.4, o.d + 2.4, 1),
        );
        inst.setMatrixAt(i, m2);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
    }

    // 窓をひとつの InstancedMesh に
    if (windowMats.length) {
      const geo = new THREE.PlaneGeometry(1.15, 0.9);
      const mat = new THREE.MeshBasicMaterial({
        color: this.theme.decor === 'night' ? 0xffdf8a : this.theme.decor === 'snow' ? 0xeaf4ff : 0xfff3c8,
        transparent: this.theme.decor === 'night',
        opacity: this.theme.decor === 'night' ? 0.95 : 1,
      });
      const inst = new THREE.InstancedMesh(geo, mat, windowMats.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3(1, 1, 1);
      const v = new THREE.Vector3();
      windowMats.forEach((w, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.ry);
        v.set(w.x, w.y, w.z);
        m.compose(v, q, s);
        inst.setMatrixAt(i, m);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
    }
  }

  /** 展示ケース（ガラス＋台座）と歩道橋の柱（Build 8） */
  buildSpecialObstacle(o) {
    const ground = heightAt(this.map, o.x, o.z).y;
    const g = new THREE.Group();
    if (o.kind === 'case') {
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(o.w, 0.75, o.d),
        new THREE.MeshLambertMaterial({ color: 0xe4d9c2 }),
      );
      base.position.y = 0.37;
      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(o.w * 0.86, o.h - 0.75, o.d * 0.86),
        new THREE.MeshLambertMaterial({ color: 0xbfe3ef, transparent: true, opacity: 0.42 }),
      );
      glass.position.y = 0.75 + (o.h - 0.75) / 2;
      const loot = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.45, 0),
        new THREE.MeshLambertMaterial({ color: 0xffcf5a, emissive: 0x7a5a10 }),
      );
      loot.position.y = 1.15;
      g.add(base, glass, loot);
    } else {
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(o.w / 2, o.w / 2, o.h, 12),
        new THREE.MeshLambertMaterial({ color: o.color ?? 0x8d95a6 }),
      );
      col.position.y = o.h / 2;
      g.add(col);
    }
    g.position.set(o.x, ground, o.z);
    this.scene.add(g);
  }

  buildCars() {
    const wheelMat = new THREE.MeshLambertMaterial({ color: 0x22262f });
    const glassMat = new THREE.MeshLambertMaterial({ color: 0x2a3242 });
    for (const o of this.map.obstacles) {
      if (o.kind !== 'car') continue;
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(o.w, 0.8, o.d),
        new THREE.MeshLambertMaterial({ color: o.color }),
      );
      body.position.y = 0.62;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(o.w * 0.5, 0.55, o.d * 0.86), glassMat);
      cabin.position.set(0, 1.28, 0);
      for (const dx of [-1, 1]) {
        for (const dz of [-1, 1]) {
          const w = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 8), wheelMat);
          w.rotation.x = Math.PI / 2;
          w.position.set((dx * o.w) / 2.6, 0.28, (dz * o.d) / 2.5);
          g.add(w);
        }
      }
      g.add(body, cabin);
      if (o.color === 0xf0f2f7 || o.color === 0x2a3242) {
        // パトカー: 赤と青のランプ
        const lampR = new THREE.Mesh(
          new THREE.BoxGeometry(0.5, 0.22, 0.42),
          new THREE.MeshBasicMaterial({ color: COL.red }),
        );
        lampR.position.set(-0.35, 1.66, 0);
        const lampB = new THREE.Mesh(
          new THREE.BoxGeometry(0.5, 0.22, 0.42),
          new THREE.MeshBasicMaterial({ color: 0x2f6fd8 }),
        );
        lampB.position.set(0.35, 1.66, 0);
        g.add(lampR, lampB);
      }
      g.position.set(o.x, 0, o.z);
      this.scene.add(g);
    }
  }

  /**
   * 警察署＋牢屋（Build 3）
   * 牢屋は警察署の中庭として一体化：明るい白い床＋タイル目地、白壁＋青い帯、
   * ぐるりと囲む屋根（中央は吹き抜け）、投光照明、入口のゲートと看板。
   * 上から見ると「警察署の中の牢屋」がひと目で分かり、中の様子も明るく見える。
   */
  buildJail() {
    const jail = this.map.jail;

    // ---- 明るい牢屋の床（タイル＋JAILの文字） ----
    const floorTex = jailFloorTexture();
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(jail.w, 0.2, jail.d),
      new THREE.MeshLambertMaterial({
        map: floorTex,
        color: 0xffffff,
        emissive: 0x8fb6e0,
        emissiveIntensity: 0.22,
      }),
    );
    floor.position.set(jail.x, 0.1, jail.z);
    this.scene.add(floor);

    // 床の明かり（牢屋の中を明るく照らす）
    this.jailLight = new THREE.PointLight(0xfff6e2, 2.6, 40, 1.5);
    this.jailLight.position.set(jail.x, 8.5, jail.z);
    this.scene.add(this.jailLight);
    const jailFill = new THREE.PointLight(0xdff0ff, 1.4, 30, 1.6);
    jailFill.position.set(jail.x, 5.5, jail.z + 5);
    this.scene.add(jailFill);

    // ---- 壁（白い警察署の壁＋青い帯） ----
    const wallMat = new THREE.MeshLambertMaterial({ color: 0xf2f6fc });
    const stripeMat = new THREE.MeshLambertMaterial({ color: 0x2f6fd8 });
    for (const w of this.map.jailWalls) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, w.d), wallMat);
      m.position.set(w.x, w.h / 2, w.z);
      this.scene.add(m);
      // 外側に青い帯（警察署らしい見た目）
      const alongX = w.w > w.d;
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(alongX ? w.w + 0.06 : w.w + 0.12, 0.5, alongX ? w.d + 0.12 : w.d + 0.06),
        stripeMat,
      );
      stripe.position.set(w.x, w.h - 0.55, w.z);
      this.scene.add(stripe);
    }

    // ---- 屋根（Build 4: 中央を大きく吹き抜けにし、手前側は屋根を外して中を見通せるように） ----
    const roofMat = new THREE.MeshLambertMaterial({
      color: 0x3b5f9e,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const roofEdge = new THREE.MeshLambertMaterial({
      color: 0x27406f,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.jailRoofMats = [roofMat, roofEdge];
    const ring = 1.0;
    const roofY = 4.5;
    const pieces = [
      { x: jail.x, z: jail.z + jail.d / 2 - ring / 2, w: jail.w + 1.6, d: ring },
      { x: jail.x - jail.w / 2 + ring / 2, z: jail.z, w: ring, d: jail.d + 1.6 - ring * 2 },
      { x: jail.x + jail.w / 2 - ring / 2, z: jail.z, w: ring, d: jail.d + 1.6 - ring * 2 },
    ];
    for (const p of pieces) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.45, p.d), roofMat);
      slab.position.set(p.x, roofY, p.z);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(p.w + 0.3, 0.16, p.d + 0.3), roofEdge);
      lip.position.set(p.x, roofY + 0.3, p.z);
      this.scene.add(slab, lip);
    }
    // 屋上の小物（空調）
    for (const dx of [-6, 0, 6]) {
      const ac = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 0.8, 1.1),
        new THREE.MeshLambertMaterial({ color: 0xdde6f2 }),
      );
      ac.position.set(jail.x + dx, roofY + 0.75, jail.z + jail.d / 2 - ring / 2);
      this.scene.add(ac);
    }

    // ---- 鉄格子（壁の上に立ち上がる） ----
    const barMat = new THREE.MeshLambertMaterial({ color: 0x39414f });
    const barGeo = new THREE.BoxGeometry(0.16, 1.5, 0.16);
    const bars = [];
    const addBars = (x0, z0, x1, z1, count) => {
      for (let i = 0; i <= count; i++) {
        const k = i / count;
        bars.push({ x: x0 + (x1 - x0) * k, z: z0 + (z1 - z0) * k });
      }
    };
    addBars(jail.x - 9, jail.z + 7.6, jail.x + 9, jail.z + 7.6, 12);
    addBars(jail.x - 9.6, jail.z - 7.6, jail.x - 9.6, jail.z + 7.6, 10);
    addBars(jail.x + 9.6, jail.z - 7.6, jail.x + 9.6, jail.z + 7.6, 10);
    const inst = new THREE.InstancedMesh(barGeo, barMat, bars.length);
    const m = new THREE.Matrix4();
    bars.forEach((b, i) => {
      m.makeTranslation(b.x, 2.55, b.z);
      inst.setMatrixAt(i, m);
    });
    inst.instanceMatrix.needsUpdate = true;
    this.scene.add(inst);

    // ---- 入口（ゲート）と看板 ----
    const door = this.map.jailDoor;
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 4.2, 0.55),
        new THREE.MeshLambertMaterial({ color: 0x2f6fd8 }),
      );
      post.position.set(jail.x + side * 3.1, 2.1, door.z);
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xfff2b8 }),
      );
      lamp.position.set(jail.x + side * 3.1, 4.4, door.z);
      this.scene.add(post, lamp);
    }
    const hood = new THREE.Mesh(
      new THREE.BoxGeometry(7.4, 0.5, 1.6),
      new THREE.MeshLambertMaterial({ color: 0x27406f }),
    );
    hood.position.set(jail.x, 4.5, door.z);
    this.scene.add(hood);

    // 入口の看板は牢屋の中を隠さないよう、小さめ＆高い位置に（Build 4）
    const sign = new THREE.Sprite(makeLabel('POLICE', '#ffffff', 'rgba(28,74,160,0.92)', 68));
    sign.scale.set(5.4, 2.7, 1);
    sign.position.set(jail.x, 8.4, door.z - 1.4);
    sign.material.opacity = 0.92;
    this.scene.add(sign);
    const jailSign = new THREE.Sprite(makeLabel('JAIL', '#1b3f8f', 'rgba(255,255,255,0.95)', 74));
    jailSign.scale.set(3.4, 1.7, 1);
    jailSign.position.set(jail.x, 2.4, jail.z - 7.9);
    this.scene.add(jailSign);

    // ---- 遠くからでも一目で分かる牢屋の目印（Build 4） ----
    // 光の柱（スポットライト）＋宙に浮かぶ JAIL バッジで、街のどこからでも位置が分かる
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(5.0, 7.2, 30, 22, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x9ecbff,
        transparent: true,
        opacity: 0.13,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    beam.position.set(jail.x, 15, jail.z);
    this.scene.add(beam);
    this.jailBeam = beam;

    const badge = new THREE.Sprite(makeLabel('JAIL', '#0f2f66', 'rgba(224,240,255,0.97)', 78));
    badge.scale.set(7.4, 3.7, 1);
    badge.position.set(jail.x, 9.6, jail.z);
    this.scene.add(badge);
    this.jailBadge = badge;
    const badgeGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture('rgba(150,205,255,0.85)', 'rgba(120,180,255,0)'),
        transparent: true,
        depthWrite: false,
        opacity: 0.7,
      }),
    );
    badgeGlow.scale.set(13, 13, 1);
    badgeGlow.position.set(jail.x, 9.6, jail.z);
    this.scene.add(badgeGlow);
    this.jailBadgeGlow = badgeGlow;

    // ---- 投光照明（四隅）で牢屋の中を明るく ----
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x8f9db3 });
    for (const [dx, dz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const px = jail.x + dx * (jail.w / 2 + 1.4);
      const pz = jail.z + dz * (jail.d / 2 + 1.4);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 5.4, 8), poleMat);
      pole.position.set(px, 2.7, pz);
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.32, 0.6),
        new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
      );
      head.position.set(px - dx * 0.5, 5.45, pz - dz * 0.35);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture('rgba(255,250,225,0.85)', 'rgba(255,240,180,0)'),
          transparent: true,
          depthWrite: false,
          opacity: 0.6,
        }),
      );
      halo.scale.set(3.4, 3.4, 1);
      halo.position.set(px - dx * 0.5, 5.45, pz - dz * 0.35);
      this.scene.add(pole, head, halo);
    }

    // ---- 牢屋の中のベンチ（収容された泥棒の目印。人数分のスロットに合わせる） ----
    const benchMat = new THREE.MeshLambertMaterial({ color: 0xb98a5c });
    const seatGeo = new THREE.BoxGeometry(2.4, 0.18, 0.7);
    for (const s of JAIL_SLOTS) {
      const seat = new THREE.Mesh(seatGeo, benchMat);
      seat.position.set(s.x, 0.55, s.z);
      this.scene.add(seat);
    }
  }

  buildGate() {
    const g = this.map.gate;
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x2f6fd8 });
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 5.4, 1.1), frameMat);
      pillar.position.set(g.x + side * (g.w / 2 + 0.5), 2.7, g.z);
      this.scene.add(pillar);
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.62, 14, 10),
        new THREE.MeshBasicMaterial({ color: COL.gold }),
      );
      cap.position.set(g.x + side * (g.w / 2 + 0.5), 5.7, g.z);
      this.scene.add(cap);
    }
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(g.w + 3.2, 0.9, 1.2),
      new THREE.MeshLambertMaterial({ color: COL.red }),
    );
    beam.position.set(g.x, 5.6, g.z);
    this.scene.add(beam);

    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(g.w, 5),
      new THREE.MeshBasicMaterial({
        color: 0x9dffc8,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
      }),
    );
    glow.position.set(g.x, 2.7, g.z);
    this.scene.add(glow);
    this.gateGlow = glow;

    this.gateRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.9, 0.16, 8, 30),
      new THREE.MeshBasicMaterial({ color: 0xc9ffe2 }),
    );
    this.gateRing.position.set(g.x, 2.9, g.z);
    this.scene.add(this.gateRing);

    // ---- 上空からの光の柱（Build 4: 遠くからでもゲートと分かる） ----
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(g.w * 0.44, g.w * 0.62, 34, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xa8ffcf,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    pillar.position.set(g.x, 17, g.z);
    this.scene.add(pillar);
    this.gatePillar = pillar;

    // 宙に浮かぶゲートのしるし（回転するリング＋金のひし形）
    const beacon = new THREE.Group();
    const diamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.5),
      new THREE.MeshBasicMaterial({ color: 0xffe066 }),
    );
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture('rgba(190,255,215,0.9)', 'rgba(120,255,180,0)'),
        transparent: true,
        depthWrite: false,
        opacity: 0.8,
      }),
    );
    halo.scale.set(11, 11, 1);
    const beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.6, 0.12, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0xd9ffe9 }),
    );
    beaconRing.rotation.x = Math.PI / 2;
    beacon.add(diamond, halo, beaconRing);
    beacon.position.set(g.x, 11.5, g.z);
    this.scene.add(beacon);
    this.gateBeacon = beacon;
    this.gateBeaconRing = beaconRing;

    const sign = new THREE.Sprite(makeLabel('EXIT', '#d6ffe8', 'rgba(20,110,70,0.95)', 72));
    sign.scale.set(8.4, 4.2, 1);
    sign.position.set(g.x, 7.9, g.z);
    this.scene.add(sign);
    const sign2 = new THREE.Sprite(makeLabel('LOOT → EXIT', '#0c3d27', 'rgba(200,255,225,0.95)', 54));
    sign2.scale.set(6.6, 3.3, 1);
    sign2.position.set(g.x, 4.2, g.z - 3.2);
    this.scene.add(sign2);

    // ゲートへ向かう地面の矢印（近づいてきた時の道しるべ）
    const chevronMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85 });
    this.gateChevrons = [];
    for (let i = 0; i < 4; i++) {
      const chev = new THREE.Mesh(new THREE.ConeGeometry(1.05, 1.7, 3), chevronMat);
      chev.rotation.x = Math.PI / 2;
      chev.rotation.z = Math.PI;
      chev.position.set(g.x, 0.12, g.z - 10 - i * 4.2);
      chev.scale.set(1, 0.35, 1);
      this.scene.add(chev);
      this.gateChevrons.push(chev);
    }

    // ゴールドの地面サークル
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(g.w / 2 - 0.4, g.w / 2, 34),
      new THREE.MeshBasicMaterial({ color: COL.gold, transparent: true, opacity: 0.55 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(g.x, 0.07, g.z);
    this.scene.add(ring);
  }

  buildTrees() {
    const decor = this.theme.decor;
    if (decor === 'museum' || !this.map.trees.length) return;
    if (decor === 'beach') {
      // ヤシの木：曲がった幹＋6枚の葉
      for (const t of this.map.trees) {
        const g = new THREE.Group();
        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.2, 0.42, 5.4, 7),
          new THREE.MeshLambertMaterial({ color: 0xb98a55 }),
        );
        trunk.position.y = 2.7;
        trunk.rotation.z = 0.1;
        g.add(trunk);
        // 葉は「外へ伸びて先が垂れる」形（真上から見ても木らしく見えるように）
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          const frond = new THREE.Group();
          const leaf = new THREE.Mesh(
            new THREE.BoxGeometry(2.3, 0.12, 0.62),
            new THREE.MeshLambertMaterial({ color: i % 2 ? 0x3fae63 : 0x2f9455 }),
          );
          leaf.position.x = 1.1;
          leaf.rotation.z = -0.34;
          const tip = new THREE.Mesh(
            new THREE.BoxGeometry(1.0, 0.1, 0.4),
            new THREE.MeshLambertMaterial({ color: 0x59c47a }),
          );
          tip.position.set(2.05, -0.52, 0);
          tip.rotation.z = -0.62;
          frond.add(leaf, tip);
          frond.position.y = 5.35;
          frond.rotation.y = -a;
          g.add(frond);
        }
        for (const [nx, nz] of [[0.3, 0.2], [-0.25, 0.3], [0.05, -0.3]]) {
          const nut = new THREE.Mesh(
            new THREE.SphereGeometry(0.24, 8, 6),
            new THREE.MeshLambertMaterial({ color: 0x6b4a2a }),
          );
          nut.position.set(nx, 5.05, nz);
          g.add(nut);
        }
        g.position.set(t.x, 0, t.z);
        g.scale.setScalar((t.s ?? 1) * 0.8);
        this.scene.add(g);
      }
      return;
    }
    if (decor === 'snow') {
      // 雪の街：白をかぶった針葉樹
      const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b4a35 });
      const leafMat = new THREE.MeshLambertMaterial({ color: 0x2f6b4a });
      const snowMat = new THREE.MeshLambertMaterial({ color: 0xfbfdff });
      for (const t of this.map.trees) {
        const g = new THREE.Group();
        for (let i = 0; i < 3; i++) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(1.7 - i * 0.4, 1.9, 8), leafMat);
          cone.position.y = 1.9 + i * 1.15;
          const cap = new THREE.Mesh(new THREE.ConeGeometry(1.55 - i * 0.4, 1.0, 8), snowMat);
          cap.position.y = 2.35 + i * 1.15;
          g.add(cone, cap);
        }
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.5, 6), trunkMat);
        trunk.position.y = 0.75;
        g.add(trunk);
        g.position.set(t.x, 0, t.z);
        g.scale.setScalar((t.s ?? 1) * 0.8);
        this.scene.add(g);
      }
      return;
    }
    // 昼・夜の街：これまでの木（インスタンス）
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x8a6240 });
    const leafMat = new THREE.MeshLambertMaterial({ color: decor === 'night' ? 0x1f6b3d : 0x3f9e57 });
    const leafMat2 = new THREE.MeshLambertMaterial({ color: decor === 'night' ? 0x2a8450 : 0x63c46f });
    const n = this.map.trees.length;
    const trunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.26, 0.34, 1.8, 6),
      trunkMat,
      n,
    );
    const leaf1 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.7, 2.4, 8), leafMat, n);
    const leaf2 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.25, 2.0, 8), leafMat2, n);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sz = new THREE.Vector3();
    this.map.trees.forEach((t, i) => {
      // Build 12: キャラを小さくした分、木も少し控えめに（通路と視界をふさがない）
      const sc = (t.s ?? 1) * 0.8;
      sz.set(sc, sc, sc);
      q.identity();
      m.compose(new THREE.Vector3(t.x, 0.9 * sc, t.z), q, sz);
      trunk.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(t.x, 2.5 * sc, t.z), q, sz);
      leaf1.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(t.x, 3.7 * sc, t.z), q, sz);
      leaf2.setMatrixAt(i, m);
    });
    [trunk, leaf1, leaf2].forEach((mesh) => {
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
    });
  }

  /** Build 4: お宝を運んでいる間、足元にゲート方向を指すガイド矢印 */
  buildCarryGuide() {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.8, 4), mat);
    head.rotation.x = Math.PI / 2; // コーンの先を +z（進む向き）へ
    head.position.set(0, 0.1, 0.42);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.7), mat);
    tail.position.set(0, 0.1, -0.16);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture('rgba(255,240,160,0.9)', 'rgba(255,200,60,0)'),
        transparent: true,
        depthWrite: false,
        opacity: 0.7,
      }),
    );
    glow.scale.set(1.9, 1.9, 1);
    g.add(head, tail, glow);
    g.visible = false;
    this.scene.add(g);
    this.carryGuide = g;
  }

  /**
   * Build 4: カメラとプレイヤーの間に入った高い建物を半透明にする（オクルージョン透過）。
   * ビルの裏に入っても自キャラを見失わない。
   */
  updateOcclusion(player) {
    if (!this.buildings) return;
    // 俯瞰・牢屋・マップでは透かさない（建物は元の濃さへ戻す）
    const cam = this.camera.position;
    const dx = player ? player.x - cam.x : 0;
    const dy = player ? (player.y || 0) + 0.4 - cam.y : 0;
    const dz = player ? player.z - cam.z : 0;
    const segLen = Math.hypot(dx, dz) || 1;
    const pad = 0.9 / segLen;
    let any = 0;
    for (const b of this.buildings) {
      let block = false;
      if (player) {
        const r = segmentRectRange(cam.x, cam.z, player.x, player.z, b.x, b.z, b.hw, b.hd);
        if (r) {
          const t0 = Math.max(0, r[0] + pad);
          const t1 = Math.min(1, r[1] - pad);
          if (t1 > t0) block = cam.y + dy * t1 < b.h;
        }
      }
      if (block) any++;
      const want = block ? CAMERA.occludedOpacity : 1;
      b.fade += (want - b.fade) * 0.16;
      if (Math.abs(b.fade - want) < 0.004) b.fade = want;
      for (const m of b.mats) {
        const trans = b.fade < 0.995;
        if (m.transparent !== trans) {
          m.transparent = trans;
          m.needsUpdate = true;
        }
        m.opacity = b.fade;
        m.depthWrite = !trans;
      }
    }
    this.occluded = any;

    // 高い建物のそばでは、カメラを少し高い位置へ上げる（見下ろして建物を越す）
    let near = 0;
    if (player) {
      for (const b of this.buildings) {
        const ddx = Math.max(Math.abs(player.x - b.x) - b.hw, 0);
        const ddz = Math.max(Math.abs(player.z - b.z) - b.hd, 0);
        if (Math.hypot(ddx, ddz) < CAMERA.liftRange) near = Math.max(near, b.h);
      }
    }
    const wantLift = near > 6 ? CAMERA.lift : 0;
    this.camLift += (wantLift - this.camLift) * 0.1;
    if (Math.abs(this.camLift - wantLift) < 0.02) this.camLift = wantLift;
  }

  buildBushes() {
    // 茂み（隠れ場所）: 半透明になる緑の塊＋足元のリング
    this.bushMeshes = [];
    this.bushMats = [];
    for (const b of this.map.bushes) {
      const g = new THREE.Group();
      const bushCol =
        this.theme.decor === 'beach' ? 0x3fae63 : this.theme.decor === 'snow' ? 0x2f6b4a : this.theme.decor === 'night' ? 0x1f6b3d : 0x2f8f4a;
      const mat = new THREE.MeshLambertMaterial({ color: bushCol, transparent: true });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        // Build 12: 茂みの見た目を一回り小さく（0.72 → 0.6）。隠れ判定は b.r のまま。
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(b.r * 0.6, 0), mat);
        blob.position.set(Math.cos(a) * b.r * 0.4, b.r * 0.52, Math.sin(a) * b.r * 0.4);
        blob.scale.y = 0.8;
        g.add(blob);
      }
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(b.r * 0.92, b.r * 1.02, 24),
        new THREE.MeshBasicMaterial({ color: 0x9dfbb0, transparent: true, opacity: 0.35 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.08;
      g.add(ring);
      g.position.set(b.x, 0, b.z);
      this.scene.add(g);
      this.bushMeshes.push(g);
      this.bushMats.push({ mat, ring: ring.material });
    }
  }

  buildProps() {
    const decor = this.theme.decor;
    const propsAll = this.map.props || [];

    if (decor === 'city' || decor === 'night' || decor === 'snow') {
      // 街灯
      const pts = [];
      for (const z of [-45, 0, 45]) {
        for (let x = -70; x <= 70; x += 20) pts.push({ x: x + 3.5, z: z + (z === 0 ? 7.6 : 6.6) });
        for (let x = -70; x <= 70; x += 20) pts.push({ x: x + 3.5, z: z - (z === 0 ? 7.6 : 6.6) });
      }
      const poleMat = new THREE.MeshLambertMaterial({ color: decor === 'night' ? 0x3c465c : 0x54607a });
      const pole = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.12, 0.16, 5.2, 6),
        poleMat,
        pts.length,
      );
      const bulbMat = new THREE.MeshBasicMaterial({ color: decor === 'night' ? 0xffe9a0 : 0xfff4c8 });
      const bulb = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.3, 0.8), bulbMat, pts.length);
      const m = new THREE.Matrix4();
      pts.forEach((p, i) => {
        m.makeTranslation(p.x, 2.6, p.z);
        pole.setMatrixAt(i, m);
        m.makeTranslation(p.x, 5.3, p.z);
        bulb.setMatrixAt(i, m);
      });
      pole.instanceMatrix.needsUpdate = true;
      bulb.instanceMatrix.needsUpdate = true;
      this.scene.add(pole, bulb);

      // ベンチ
      const benchMat = new THREE.MeshLambertMaterial({ color: 0xa87448 });
      for (const p of [
        { x: -18, z: 26 }, { x: -26, z: 14 }, { x: -14, z: 20 },
        { x: 8, z: -30 }, { x: 62, z: -40 }, { x: -62, z: -40 },
      ]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.2, 0.7), benchMat);
        seat.position.set(p.x, 0.6, p.z);
        const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 0.16), benchMat);
        back.position.set(p.x, 0.95, p.z - 0.28);
        this.scene.add(seat, back);
      }

      // 街路樹のプランター
      const planterMat = new THREE.MeshLambertMaterial({ color: 0xe7d7b4 });
      for (const p of [
        { x: -62, z: -47 }, { x: 62, z: -47 }, { x: 0, z: 62 }, { x: -22, z: -18 },
      ]) {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 0.7, 10), planterMat);
        pot.position.set(p.x, 0.35, p.z);
        const flower = new THREE.Mesh(
          new THREE.SphereGeometry(0.9, 8, 6),
          new THREE.MeshLambertMaterial({ color: COL.red }),
        );
        flower.position.set(p.x, 1.15, p.z);
        pot.visible = flower.visible = decor !== 'snow';
        this.scene.add(pot, flower);
      }
    }

    // ステージ固有の飾り
    this.lampGlows = [];
    for (const p of propsAll) {
      if (p.kind === 'lamp') {
        // 夜の街灯（光の玉＋光暈）
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.1, 0.14, p.h, 8),
          new THREE.MeshLambertMaterial({ color: 0x3c465c }),
        );
        pole.position.set(p.x, p.h / 2, p.z);
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 10, 8),
          new THREE.MeshBasicMaterial({ color: 0xffe9a0 }),
        );
        bulb.position.set(p.x, p.h + 0.2, p.z);
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTexture('rgba(255,232,150,0.95)', 'rgba(255,232,150,0)'),
            transparent: true,
            depthWrite: false,
            opacity: 0.85,
          }),
        );
        halo.scale.set(5.2, 5.2, 1);
        halo.position.set(p.x, p.h + 0.3, p.z);
        this.scene.add(pole, bulb, halo);
        this.lampGlows.push(bulb, halo);
      } else if (p.kind === 'bridgeSign') {
        // Build 12: 歩道橋の昇り口サイン（暗い夜でも「ここから上がれる」と分かる）
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(0.09, 0.12, p.h ?? 3.2, 6),
          new THREE.MeshLambertMaterial({ color: 0x2f3850 }),
        );
        post.position.set(p.x, (p.h ?? 3.2) / 2, p.z);
        const board = new THREE.Sprite(makeLabel('▲ BRIDGE', '#2b2340', 'rgba(255,224,102,0.96)', 62));
        board.scale.set(3.0, 1.5, 1);
        board.position.set(p.x, (p.h ?? 3.2) + 0.55, p.z);
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTexture('rgba(255,224,102,0.75)', 'rgba(255,200,60,0)'),
            transparent: true,
            depthWrite: false,
            opacity: 0.8,
          }),
        );
        halo.scale.set(5, 5, 1);
        halo.position.set(p.x, (p.h ?? 3.2) + 0.55, p.z);
        this.scene.add(post, board, halo);
      } else if (p.kind === 'parasol') {
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6),
          new THREE.MeshLambertMaterial({ color: 0xf2f2f2 }),
        );
        pole.position.set(p.x, 1.3, p.z);
        const top = new THREE.Mesh(
          new THREE.ConeGeometry(2.1, 0.9, 12),
          new THREE.MeshLambertMaterial({ color: p.color ?? 0xff8a4c }),
        );
        top.position.set(p.x, 2.8, p.z);
        this.scene.add(pole, top);
      } else if (p.kind === 'buoy') {
        const b = new THREE.Mesh(
          new THREE.SphereGeometry(0.6, 10, 8),
          new THREE.MeshLambertMaterial({ color: 0xff6f4c }),
        );
        b.position.set(p.x, 0.5, p.z);
        this.scene.add(b);
      } else if (p.kind === 'snowman') {
        const sm = makeSnowman();
        sm.position.set(p.x, 0, p.z);
        this.scene.add(sm);
      } else if (p.kind === 'snowPile') {
        const pile = new THREE.Mesh(
          new THREE.SphereGeometry(p.r ?? 3, 12, 8),
          new THREE.MeshLambertMaterial({ color: 0xfbfdff }),
        );
        pile.scale.y = 0.32;
        pile.position.set(p.x, 0.35, p.z);
        this.scene.add(pile);
      }
    }

    // 雪の街：降る雪
    if (decor === 'snow') this.buildSnowfall();
  }

  /** 雪の粒子（上空から降り続ける） */
  buildSnowfall() {
    const N = 1400;
    const pos = new Float32Array(N * 3);
    const rng = Math.random;
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rng() - 0.5) * 170;
      pos[i * 3 + 1] = rng() * 46;
      pos[i * 3 + 2] = (rng() - 0.5) * 170;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.42,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.snowPoints = new THREE.Points(geo, mat);
    this.scene.add(this.snowPoints);
  }

  /** 歩道橋・2F（高所）とスロープ（Build 8） */
  buildPlatforms() {
    const highs = this.map.high || [];
    const ramps = this.map.ramps || [];
    if (!highs.length && !ramps.length) return;
    const t = this.theme;
    // Build 12: 夜の歩道橋は街灯が届かず真っ暗だった。床そのものを少し光らせて
    // 「ここが渡れる道」と分かるようにする（デッキもスロープも同じ材質）。
    const slabMat = new THREE.MeshLambertMaterial(
      t.decor === 'night'
        ? { color: t.platform ?? 0x9aa6bd, emissive: 0x2f3a5e, emissiveIntensity: 0.9 }
        : { color: t.platform ?? 0xc8d2e0 },
    );
    const railColor = t.decor === 'museum' ? 0xd8c48a : 0x9aa7b8;
    const railMat = new THREE.MeshLambertMaterial({ color: railColor });

    for (const h of highs) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(h.w, 0.45, h.d), slabMat);
      slab.position.set(h.x, h.y - 0.22, h.z);
      this.scene.add(slab);
      // 床の模様（博物館は大理石の目地）
      if (t.decor === 'museum') {
        for (let x = h.x - h.w / 2 + 4; x < h.x + h.w / 2; x += 8) {
          const seam = new THREE.Mesh(
            new THREE.PlaneGeometry(0.15, h.d - 1),
            new THREE.MeshBasicMaterial({ color: 0xd8cdb8 }),
          );
          seam.rotation.x = -Math.PI / 2;
          seam.position.set(x, h.y + 0.01, h.z);
          this.scene.add(seam);
        }
      }
      // 支え柱（Build 12: 夜の歩道橋は下のピラーが支えるので、二重の柱は描かない）
      if (h.columns !== false) {
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          for (const f of [0.34, 0.68]) {
            const px = h.x + dx * (h.w / 2 - 1.4);
            const pz = h.z + dz * (h.d / 2 - 1.4) * f;
            const col = new THREE.Mesh(
              new THREE.CylinderGeometry(0.32, 0.36, h.y - 0.4, 8),
              railMat,
            );
            col.position.set(px, (h.y - 0.4) / 2, pz);
            this.scene.add(col);
          }
        }
      }
      for (const seg of railingSegments(h, ramps)) {
        this.buildRailing(seg.x0, seg.z0, seg.x1, seg.z1, h.y, railMat);
      }
      // Build 12: 夜の歩道橋の高架下が真っ暗で「通れるのか」分からなかった。
      // デッキ裏のラインライトと足元の明かりで、下の通り抜けを見せる。
      if (t.decor === 'night') {
        const stripMat = new THREE.MeshBasicMaterial({ color: 0xffe4a0 });
        // デッキの縁に沿ったラインライト（下から見て「通り抜けられる」ことを示す）
        for (const side of [-1, 1]) {
          const strip = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, h.d - 3), stripMat);
          strip.position.set(h.x + side * (h.w / 2 - 0.5), h.y - 0.44, h.z);
          this.scene.add(strip);
        }
        // 天井の照明（高架下を歩いても足元が見える）+ 実際の明かり
        for (let i = 0; i < 6; i++) {
          const z = h.z - h.d / 2 + 6 + (i * (h.d - 12)) / 5;
          const panel = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.5), stripMat);
          panel.position.set(h.x, h.y - 0.46, z);
          this.scene.add(panel);
        }
        for (const zf of [-0.62, -0.2, 0.2, 0.62]) {
          const lamp = new THREE.PointLight(0xffe0b0, 1.1, 30, 2);
          lamp.position.set(h.x, h.y - 0.35, h.z + (h.d / 2) * zf);
          this.scene.add(lamp);
        }
      }
    }

    for (const r of ramps) this.buildRamp(r, slabMat, railMat);
  }

  buildRailing(x0, z0, x1, z1, y, mat) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.6) return;
    const n = Math.max(1, Math.round(len / 3));
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.05, 0.16), mat);
      post.position.set(x0 + (x1 - x0) * k, y + 0.52, z0 + (z1 - z0) * k);
      this.scene.add(post);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.12, 0.12), mat);
    bar.position.set((x0 + x1) / 2, y + 1.02, (z0 + z1) / 2);
    bar.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    this.scene.add(bar);
  }

  buildRamp(r, slabMat, railMat) {
    const along = r.axis === 'x' ? r.w : r.d;
    const across = r.axis === 'x' ? r.d : r.w;
    const angle = Math.atan2(r.y1 - r.y0, along);
    const dir = r.dir === -1 ? 1 : -1; // 回転の向き
    const g = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(along, 0.4, across), slabMat);
    g.add(slab);
    // 側面の手すり（板の上に沿わせる）
    // Build 12: railSide を指定したスロープは、デッキ側の欄干を外して上り口を開ける
    for (const side of [-1, 1]) {
      if (r.railSide != null && side !== r.railSide) continue;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(along, 0.12, 0.12), railMat);
      rail.position.set(0, 0.95, side * (across / 2 - 0.15));
      g.add(rail);
      for (let i = 0; i <= 4; i++) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.9, 0.14), railMat);
        post.position.set(-along / 2 + (i / 4) * along, 0.5, side * (across / 2 - 0.15));
        g.add(post);
      }
    }
    g.position.set(r.x, (r.y0 + r.y1) / 2, r.z);
    if (r.axis === 'x') g.rotation.z = angle * dir;
    else g.rotation.x = -(angle * dir);
    this.scene.add(g);
  }

  /** ステージ固有の大きな飾り（飛行機・レーザー・夜の星） */
  buildStageDecor() {
    const decor = this.theme.decor;
    this.laserMeshes = [];
    if (decor === 'night') {
      // 星
      const N = 420;
      const pos = new Float32Array(N * 3);
      const rng = mulberry32(0x51a5);
      for (let i = 0; i < N; i++) {
        const a = rng() * Math.PI * 2;
        const r = 120 + rng() * 120;
        pos[i * 3] = Math.cos(a) * r;
        pos[i * 3 + 1] = 40 + rng() * 90;
        pos[i * 3 + 2] = Math.sin(a) * r;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const stars = new THREE.Points(
        geo,
        new THREE.PointsMaterial({ color: 0xffffff, size: 1.1, transparent: true, opacity: 0.9 }),
      );
      this.scene.add(stars);
    }
    if (decor === 'beach') {
      this.airplaneGroup = buildAirplane();
      this.airplaneGroup.visible = false;
      this.scene.add(this.airplaneGroup);
      const sh = new THREE.Mesh(
        new THREE.CircleGeometry(1, 28),
        new THREE.MeshBasicMaterial({ color: 0x1a3a4a, transparent: true, opacity: 0.26 }),
      );
      sh.rotation.x = -Math.PI / 2;
      sh.scale.set(26, 12, 1);
      sh.position.y = 0.12;
      sh.visible = false;
      this.airplaneShadow = sh;
      this.scene.add(sh);
    }
    if (decor === 'museum') {
      for (const l of this.map.lasers || []) {
        const len = Math.hypot(l.x2 - l.x1, l.z2 - l.z1);
        const geo = new THREE.BoxGeometry(len, 0.09, 0.09);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xff2f3f,
          transparent: true,
          opacity: 0.9,
        });
        const beam = new THREE.Mesh(geo, mat);
        beam.position.set((l.x1 + l.x2) / 2, 1.05, (l.z1 + l.z2) / 2);
        beam.rotation.y = -Math.atan2(l.z2 - l.z1, l.x2 - l.x1);
        this.scene.add(beam);
        // 発光体（両端の小さな赤い玉）
        const a = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 8, 6),
          new THREE.MeshBasicMaterial({ color: 0xff5a66 }),
        );
        a.position.set(l.x1, 1.05, l.z1);
        const b = a.clone();
        b.position.set(l.x2, 1.05, l.z2);
        this.scene.add(a, b);
        this.laserMeshes.push({ beam, def: l, ends: [a, b] });
      }
    }
  }

  // ---- キャラクター -------------------------------------------------------
  setGame(game) {
    this.game = game;
    this.chars.clear();
    while (this.characterRoot.children.length) {
      const c = this.characterRoot.children.pop();
      c.traverse?.((o) => {
        if (o.geometry) o.geometry.dispose?.();
      });
    }
    this.treasureRoot.clear();
    this.pingRoot.clear();
    this.fxRoot.clear();
    this.pingMeshes = [];
    this.searchMeshes = [];
    this.treasureMeshes = [];

    for (const a of game.agents) this.chars.set(a.id, this.buildCharacter(a));
    for (const t of game.treasures) {
      const mesh = this.buildTreasure();
      mesh.userData.id = t.id;
      this.treasureRoot.add(mesh);
      this.treasureMeshes.push(mesh);
    }
  }

  /**
   * キャラクター（Build 10: ICE WOLF 水準の3頭身ブロックトイ）
   *  警察 = 青い制服・制帽・金バッジ、泥棒 = 黒白ボーダー・ニット帽・目出しマスク。
   *  スパイも「見た目どおり」の衣装で、外からは見分けられない（正体はHUDだけが知る）。
   *  頭・胴・手足を大きめのブロックで組み、遠目でも「人形」として読める形にしている。
   */
  buildCharacter(a) {
    const isCop = looksLike(a.role) === 'cop';
    const g = new THREE.Group();
    const mat = (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts });
    const flat = (color) => new THREE.MeshBasicMaterial({ color });
    /** 角を少し落としたブロック（トイブロックらしい柔らかさ） */
    const block = (w, h, d, material, bevel = 0.05) => {
      const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
      const pos = geo.attributes.position;
      const v = new THREE.Vector3();
      const kx = 1 - bevel / Math.max(w, 0.001);
      const ky = 1 - bevel / Math.max(h, 0.001);
      const kz = 1 - bevel / Math.max(d, 0.001);
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos, i);
        if (
          Math.abs(v.x) > w / 2 - 1e-4 &&
          Math.abs(v.y) > h / 2 - 1e-4 &&
          Math.abs(v.z) > d / 2 - 1e-4
        ) {
          pos.setXYZ(i, v.x * kx, v.y * ky, v.z * kz);
        }
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = true;
      return mesh;
    };
    const parts = {};

    const skinMat = mat(COL.skin);
    const shoeMat = mat(0x14161f);
    const stripeMat = new THREE.MeshLambertMaterial({ map: stripeTexture() });
    const bodyMat = isCop ? mat(COL.copBody) : stripeMat;
    const darkMat = mat(isCop ? COL.copDark : 0x1d2029);

    // ---- 脚（股関節を軸に振る）----
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.17, 0.7, 0);
      const leg = block(0.27, 0.54, 0.28, isCop ? mat(0x1d2f63) : mat(0x2b2f3d));
      leg.position.y = -0.27;
      const shoe = block(0.32, 0.16, 0.42, shoeMat);
      shoe.position.set(0, -0.58, 0.05);
      hip.add(leg, shoe);
      g.add(hip);
      parts[side < 0 ? 'legL' : 'legR'] = hip;
    }

    // ---- 胴体（大きめのブロック）----
    const torso = block(0.72, 0.64, 0.42, bodyMat, 0.06);
    torso.position.y = 1.03;
    const shoulder = block(0.8, 0.14, 0.46, darkMat, 0.05);
    shoulder.position.y = 1.34;
    const belt = block(0.74, 0.1, 0.44, mat(0x11131a), 0.02);
    belt.position.y = 0.74;
    g.add(torso, shoulder, belt);

    // ---- 頭（大きめの立方体＋読める顔）----
    const head = new THREE.Group();
    head.position.y = 1.7;
    const skull = block(0.64, 0.6, 0.6, skinMat, 0.07);
    head.add(skull);
    for (const side of [-1, 1]) {
      const ear = block(0.08, 0.16, 0.12, skinMat, 0.02);
      ear.position.set(side * 0.35, 0, 0);
      head.add(ear);
    }
    // 顔（白目＋黒目＋眉＋口）。正面から表情が読めるようにする
    const eyeWhite = flat(0xffffff);
    const pupilMat = flat(0x14161d);
    for (const side of [-1, 1]) {
      const white = block(0.16, 0.18, 0.03, eyeWhite, 0.01);
      white.position.set(side * 0.14, 0.05, 0.305);
      white.castShadow = false;
      const pupil = block(0.08, 0.11, 0.03, pupilMat, 0.01);
      pupil.position.set(side * 0.14, 0.04, 0.323);
      pupil.castShadow = false;
      const brow = block(0.17, 0.035, 0.03, mat(0x3a2a22), 0.005);
      brow.position.set(side * 0.14, 0.19, 0.31);
      brow.rotation.z = side * 0.05;
      brow.castShadow = false;
      head.add(white, pupil, brow);
    }
    const nose = block(0.1, 0.1, 0.08, skinMat, 0.02);
    nose.position.set(0, -0.08, 0.32);
    nose.castShadow = false;
    const mouth = block(0.14, 0.04, 0.03, mat(0x7d3a46), 0.005);
    mouth.position.set(0, -0.2, 0.31);
    mouth.castShadow = false;
    head.add(nose, mouth);

    if (isCop) {
      // 制帽：クラウン＋天板＋金帯＋つば＋帽章
      const cap = block(0.7, 0.22, 0.66, mat(COL.copDark), 0.05);
      cap.position.y = 0.36;
      const top = block(0.76, 0.08, 0.7, mat(COL.copDark), 0.03);
      top.position.y = 0.5;
      const band = block(0.72, 0.07, 0.68, flat(COL.gold), 0.01);
      band.position.y = 0.27;
      const visor = block(0.62, 0.07, 0.28, mat(0x0b1326), 0.02);
      visor.position.set(0, 0.28, 0.38);
      const badge = block(0.12, 0.12, 0.03, flat(COL.gold), 0.005);
      badge.position.set(0, 0.37, 0.345);
      badge.castShadow = false;
      head.add(cap, top, band, visor, badge);

      // パトランプ（赤・青）— 頭上で点滅する
      const lampR = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), flat(COL.red));
      lampR.position.set(-0.16, 0.6, 0);
      const lampB = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), flat(0x4cc2ff));
      lampB.position.set(0.16, 0.6, 0);
      head.add(lampR, lampB);
      parts.lampR = lampR;
      parts.lampB = lampB;
    } else {
      // 赤いニット帽（白い折り返し＋ポンポン）
      const beanie = block(0.68, 0.24, 0.64, mat(COL.beanie), 0.07);
      beanie.position.y = 0.35;
      const brim = block(0.71, 0.1, 0.66, mat(0xf1f3f8), 0.02);
      brim.position.y = 0.23;
      const pom = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), mat(0xf1f3f8));
      pom.position.y = 0.5;
      // 目出しマスク（黒）— 目の白はマスクの上に重ねる
      const mask = block(0.66, 0.2, 0.62, mat(COL.mask), 0.03);
      mask.position.y = 0.06;
      head.add(beanie, brim, pom, mask);
    }
    g.add(head);

    // ---- 腕（肩を軸に振る）----
    for (const side of [-1, 1]) {
      const sh = new THREE.Group();
      sh.position.set(side * 0.47, 1.3, 0);
      const arm = block(0.21, 0.54, 0.23, bodyMat, 0.04);
      arm.position.y = -0.26;
      const cuff = block(0.23, 0.1, 0.25, isCop ? flat(0xd8e8ff) : mat(0xf1f3f8), 0.01);
      cuff.position.y = -0.52;
      cuff.castShadow = false;
      const hand = block(0.19, 0.17, 0.21, skinMat, 0.04);
      hand.position.y = -0.63;
      sh.add(arm, cuff, hand);
      g.add(sh);
      parts[side < 0 ? 'armL' : 'armR'] = sh;
    }

    if (isCop) {
      // 胸のシャツ＋反射帯＋金バッジ＋肩章
      const shirt = block(0.34, 0.26, 0.03, mat(0x7fb0f0, { emissive: 0x0b1f4a, emissiveIntensity: 0.3 }), 0.01);
      shirt.position.set(0, 1.12, 0.215);
      shirt.castShadow = false;
      const band = block(0.74, 0.06, 0.44, flat(0xd8e8ff), 0.01);
      band.position.y = 1.24;
      band.castShadow = false;
      const buckle = block(0.14, 0.09, 0.04, flat(COL.gold), 0.005);
      buckle.position.set(0, 0.74, 0.23);
      buckle.castShadow = false;
      const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 6), flat(COL.gold));
      badge.rotation.x = Math.PI / 2;
      badge.position.set(-0.16, 1.12, 0.23);
      for (const side of [-1, 1]) {
        const ep = block(0.18, 0.05, 0.2, flat(COL.gold), 0.005);
        ep.position.set(side * 0.3, 1.43, 0);
        ep.castShadow = false;
        g.add(ep);
      }
      g.add(shirt, band, buckle, badge);

      // 背中に「POLICE」のロゴ（追いかけている側がひと目で分かる）
      const backPatch = new THREE.Mesh(
        new THREE.PlaneGeometry(0.5, 0.19),
        new THREE.MeshBasicMaterial({ map: policePatchTexture(), transparent: true }),
      );
      backPatch.position.set(0, 1.1, -0.216);
      backPatch.rotation.y = Math.PI;
      g.add(backPatch);
      parts.backPatch = backPatch;
    } else {
      // 泥棒：腰の袋、背中のお宝袋、金貨
      const pouch = block(0.2, 0.18, 0.12, mat(0x3a3742), 0.03);
      pouch.position.set(0.26, 0.72, 0.22);
      const sack = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), mat(0x34313c));
      sack.scale.set(1, 1.12, 0.9);
      sack.position.set(0, 1.0, -0.4);
      const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.1, 8), flat(COL.gold));
      tie.position.set(0, 1.29, -0.4);
      const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 8), flat(COL.gold));
      coin.rotation.x = Math.PI / 2;
      coin.position.set(0.18, 0.98, -0.56);
      g.add(pouch, sack, tie, coin);
    }

    // ---- お宝を運搬中は背中に光る宝箱 ----
    const carry = new THREE.Group();
    const chest = block(0.46, 0.38, 0.3, new THREE.MeshLambertMaterial({ color: COL.gold, emissive: 0x8a5200, emissiveIntensity: 0.7 }), 0.04);
    const lid = block(0.5, 0.1, 0.34, new THREE.MeshLambertMaterial({ color: COL.goldDark, emissive: 0x5a3500, emissiveIntensity: 0.6 }), 0.02);
    lid.position.y = 0.23;
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture('rgba(255,214,90,0.95)', 'rgba(255,190,40,0)'),
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      }),
    );
    glow.scale.set(1.2, 1.2, 1);
    glow.material.blending = THREE.AdditiveBlending;
    carry.add(chest, lid, glow);
    carry.position.set(0, 1.2, -0.52);
    carry.visible = false;
    g.add(carry);

    // ---- 頭上の識別タグ（自分は YOU、仲間は A / B / C …）----
    // Build 12: 世界サイズは TAG_WORLD、g が CHAR_SCALE で縮むのでローカル値に戻す
    const tagText = a.isPlayer ? 'YOU' : tagLetter(a.name);
    const tag = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tagTexFor(tagText, isCop ? 'cop' : 'thief', a.isPlayer),
        transparent: true,
        depthWrite: false,
        depthTest: !a.isPlayer,
      }),
    );
    const tagSize = a.isPlayer ? TAG_WORLD.you : TAG_WORLD.npc;
    tag.scale.set(tagSize[0] / CHAR_SCALE, tagSize[1] / CHAR_SCALE, 1);
    tag.position.set(0, tagSize[2] / CHAR_SCALE, 0);
    tag.renderOrder = 6;
    g.add(tag);

    // 足元の影
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.58, 18),
      new THREE.MeshBasicMaterial({ color: 0x0d1a10, transparent: true, opacity: 0.22 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.06;

    // 救出直後の保護リング（2.5秒の無敵＋ちょい加速の目印）
    const rescueRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.8, 0.09, 8, 26),
      new THREE.MeshBasicMaterial({ color: 0x8fffc0, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    rescueRing.rotation.x = -Math.PI / 2;
    rescueRing.position.y = 0.15;
    rescueRing.visible = false;
    g.add(rescueRing);

    // 正体発覚マーク
    const alert = new THREE.Sprite(makeLabel('!', '#ffffff', 'rgba(214,40,40,0.96)', 120));
    alert.scale.set(1.5, 1.5, 1);
    alert.position.set(0, 3.5, 0);
    alert.visible = false;

    g.add(shadow, alert);

    // 雪の街で「かくれる」と雪だるまに化ける（同じ位置に差し替え）
    const snowman = makeSnowman();
    snowman.scale.setScalar(0.82);
    snowman.visible = false;
    g.add(snowman);
    const dressParts = g.children.filter(
      (o) => o !== tag && o !== shadow && o !== alert && o !== rescueRing && o !== carry && o !== snowman,
    );

    g.userData = {
      parts,
      carry,
      alert,
      tag,
      tagText,
      rescueRing,
      snowman,
      dressParts,
      look: isCop ? 'cop' : 'thief',
      mats: collectMats(g),
    };
    g.position.set(a.x, 0, a.z);
    this.characterRoot.add(g);
    return g;
  }

  buildTreasure() {
    const g = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 0.8, 0.8),
      new THREE.MeshLambertMaterial({ color: COL.gold, emissive: 0x8a5c00, emissiveIntensity: 0.4 }),
    );
    box.position.y = 0.6;
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(0.86, 0.16, 0.86),
      new THREE.MeshLambertMaterial({ color: COL.goldDark }),
    );
    lid.position.y = 1.02;
    const spark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0 }),
    );
    spark.position.y = 1.6;
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.15, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe58a, transparent: true, opacity: 0.45 }),
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.08;
    g.add(box, lid, spark, halo);
    g.userData.spark = spark;
    return g;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Build 11: 広角レンズでないと街が「通路」に見える（ICE WOLF と同じ 76/72）。
    this.camera.fov = w / h < 1 ? FOV.portrait : FOV.landscape;
    this.camera.updateProjectionMatrix();
  }

  setView(v) {
    this.view = v;
  }

  toggleView() {
    this.view = this.view === 'follow' ? 'top' : 'follow';
    return this.view;
  }

  update(game, dt) {
    if (game.map && game.map.id !== this.stageId) this.loadStage(game.map);
    if (game !== this.game) this.setGame(game);
    this.t += dt;

    // 俯瞰（マップ全体）ではフォグを切って街の色をそのまま見せる
    const playerNow = game.player;
    const jailView =
      !!playerNow && (playerNow.state === 'jailed' || playerNow.state === 'detained');
    if (jailView && !this._inJailView) {
      // 牢屋に入った瞬間は牢屋の真上から見始める
      this.centerJailView();
      this.snapCamera();
    }
    this._inJailView = jailView;
    const fogNear = this.theme.fogNear ?? 95;
    const fogFar = this.theme.fogFar ?? 210;
    if (this.view === 'map') {
      this.scene.fog.near = 420;
      this.scene.fog.far = 900;
    } else if (jailView) {
      this.scene.fog.near = fogNear + 25;
      this.scene.fog.far = fogFar + 110;
    } else {
      this.scene.fog.near = fogNear;
      this.scene.fog.far = fogFar;
    }

    const player = game.player;
    for (const a of game.agents) {
      const g = this.chars.get(a.id);
      if (!g) continue;
      // Build 8: 歩道橋の上・2F ではその高さに立たせる
      g.position.set(a.x, a.y || 0, a.z);
      // Build 7: 進行方向の切り替わりを数フレームかけて回す。
      // （a.dir は瞬間的に 180° 反ることがあり、そのまま入れるとキャラが"バッ"と反転して見えていた）
      // Build 11: 回す速さは ICE WOLF と同じ 14（操作に対する向き直りの手触りを揃える）
      const wantDir = a.dir;
      let dAng = wantDir - g.rotation.y;
      dAng = Math.atan2(Math.sin(dAng), Math.cos(dAng));
      g.rotation.y += dAng * Math.min(1, dt * 14);
      const parts = g.userData.parts;
      const swing = a.moving ? Math.sin(this.t * 11 + a.id) * 0.62 : 0;
      const bob = a.moving
        ? Math.sin(this.t * 22 + a.id) * 0.05
        : Math.sin(this.t * 2.2 + a.id) * 0.012;
      // 牢屋の中は床が少し高いので、収容中（拘束中）は足元を床の上に乗せる
      const confined = a.state === 'jailed' || a.state === 'detained';
      g.position.y = (a.y || 0) + (confined ? 0.2 : 0) + Math.abs(bob);
      // 雪の街の「かくれる」＝雪だるまの姿
      const dressed = a.disguise === 'snowman';
      if (g.userData.snowman) g.userData.snowman.visible = dressed;
      if (g.userData.dressParts) for (const o of g.userData.dressParts) o.visible = !dressed;
      if (parts.legL) parts.legL.rotation.x = swing;
      if (parts.legR) parts.legR.rotation.x = -swing;
      if (parts.armL) parts.armL.rotation.x = -swing * 0.8;
      if (parts.armR) parts.armR.rotation.x = swing * 0.8;
      if (parts.lampR && parts.lampB) {
        const on = Math.sin(this.t * (a.isPlayer ? 7 : 5) + a.id) > 0;
        parts.lampR.material.color.setHex(on ? COL.red : 0x5c1b18);
        parts.lampB.material.color.setHex(on ? 0x16264f : 0x4cc2ff);
      }
      const jailed = confined;
      g.rotation.z = jailed ? 0.12 : 0;
      const carry = g.userData.carry;
      carry.visible = a.carrying != null;
      if (a.carrying != null) {
        carry.rotation.y += dt * 1.1;
        carry.position.y = 1.1 + Math.sin(this.t * 5 + a.id) * 0.04;
        const halo = carry.children[2];
        if (halo?.material) halo.material.opacity = 0.62 + Math.sin(this.t * 6 + a.id) * 0.22;
      }
      g.userData.alert.visible = !!a.exposed;
      // 救出直後の保護リング（無敵＋加速中）
      const rr = g.userData.rescueRing;
      if (rr) {
        const boosted = a.state === 'free' && (a.escapeT > 0 || a.immune > 0.2);
        rr.visible = boosted;
        if (boosted) {
          const k = Math.min(1, a.escapeT / Math.max(0.001, game.cfg.rescueBoostTime || 1.5));
          rr.scale.setScalar(1 + (1 - k) * 0.4);
          rr.material.opacity = 0.3 + 0.6 * k;
          rr.position.y = 0.15 + Math.sin(this.t * 8 + a.id) * 0.03;
        }
      }
      // 寝返りで見た目の陣営が変わったら、識別タグの色も合わせる
      if (g.userData.look !== a.looks) {
        g.userData.look = a.looks;
        const tg = g.userData.tag;
        if (tg) {
          tg.material.map = tagTexFor(g.userData.tagText, a.looks, a.isPlayer);
          tg.material.needsUpdate = true;
        }
      }
      g.scale.setScalar((jailed ? 0.92 : 1) * CHAR_SCALE);

      // 隠れている泥棒は、近くに来ないと見えない（プレイヤー自身は半透明）
      let opacity = 1;
      if (a.hidden) {
        const d = player ? Math.hypot(player.x - a.x, player.z - a.z) : 0;
        if (a !== player && d > game.cfg.hideReveal) {
          g.visible = false;
          continue;
        }
        opacity = 0.4;
      }
      g.visible = true;
      for (const m of g.userData.mats) {
        const wantTransparent = opacity < 1;
        if (m.transparent !== wantTransparent) {
          m.transparent = wantTransparent;
          m.needsUpdate = true;
        }
        m.opacity = opacity;
      }
    }

    // お宝
    for (const t of game.treasures) {
      const mesh = this.treasureMeshes[t.id];
      if (!mesh) continue;
      if (t.state === 'vault') {
        mesh.visible = true;
        mesh.position.set(t.x, t.y || 0, t.z);
      } else {
        mesh.visible = false;
      }
      if (mesh.userData.spark) {
        mesh.userData.spark.rotation.y += dt * 3;
        mesh.userData.spark.position.y = 1.6 + Math.sin(this.t * 3 + t.id) * 0.1;
      }
    }

    // 位置ピン（Build 4 以降はこのピンは使わないので通常は空）
    while (this.pingMeshes.length < game.pings.length) {
      const p = new THREE.Group();
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.6, 2.4, 12),
        new THREE.MeshBasicMaterial({ color: 0xff4d6d, transparent: true, opacity: 0.6 }),
      );
      cone.position.y = 2.6;
      cone.rotation.x = Math.PI;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.7, 1.0, 20),
        new THREE.MeshBasicMaterial({
          color: 0xff4d6d,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.09;
      p.add(cone, ring);
      this.pingRoot.add(p);
      this.pingMeshes.push(p);
    }
    this.pingMeshes.forEach((mesh, i) => {
      const ping = game.pings[i];
      mesh.visible = !!ping;
      if (ping) {
        mesh.position.set(ping.x, 0, ping.z);
        mesh.children[1].scale.setScalar(1 + Math.sin(this.t * 8) * 0.12);
      }
    });

    // 捜索の波紋（足元から広がるリング）
    const searches = (game.effects || []).filter((e) => e.type === 'search');
    while (this.searchMeshes.length < searches.length) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.78, 1, 48),
        new THREE.MeshBasicMaterial({
          color: 0xa8ecff,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.12;
      this.fxRoot.add(ring);
      this.searchMeshes.push(ring);
    }
    this.searchMeshes.forEach((mesh, i) => {
      const e = searches[i];
      mesh.visible = !!e;
      if (!e) return;
      const k = Math.min(1, e.age / e.ttl);
      const ease = 1 - Math.pow(1 - k, 3);
      mesh.position.set(e.x, 0.12, e.z);
      mesh.scale.setScalar(Math.max(0.25, e.radius * ease));
      mesh.material.opacity = 0.85 * (1 - k);
      mesh.rotation.z += dt * 0.5;
    });

    // プレイヤーが茂みに隠れている間は、その茂みを透かして自分の位置を見せる
    if (this.bushMats) {
      const p = game.player;
      for (let i = 0; i < this.bushMeshes.length; i++) {
        const b = this.map.bushes[i];
        const inside = p && p.hidden && Math.hypot(p.x - b.x, p.z - b.z) < b.r + 1.0;
        const opacity = inside ? 0.42 : 1;
        const entry = this.bushMats[i];
        if (entry.mat.opacity !== opacity) entry.mat.opacity = opacity;
        entry.mat.depthWrite = opacity >= 1;
      }
    }

    // プレイヤーリング
    if (player) {
      if (!this.playerRing) {
        this.playerRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.95, 0.07, 8, 28),
          new THREE.MeshBasicMaterial({ color: 0xffe066 }),
        );
        this.playerRing.rotation.x = -Math.PI / 2;
        this.scene.add(this.playerRing);
      }
      const inJail = player.state === 'jailed' || player.state === 'detained';
      this.playerRing.position.set(player.x, inJail ? 0.25 : 0.1, player.z);
      this.playerRing.scale.setScalar(1 + Math.sin(this.t * 4) * 0.05);
      this.playerRing.visible =
        player.state === 'free' || player.state === 'jailed' || player.state === 'detained';
    }

    // ゲート演出
    if (this.gateRing) {
      this.gateRing.rotation.z += dt * 0.8;
      this.gateGlow.material.opacity = 0.26 + Math.sin(this.t * 2.4) * 0.09;
    }
    if (this.gatePillar) {
      this.gatePillar.material.opacity = 0.15 + Math.sin(this.t * 1.5) * 0.05;
      this.gatePillar.rotation.y += dt * 0.15;
    }
    if (this.gateBeacon) {
      this.gateBeacon.position.y = 11.5 + Math.sin(this.t * 1.8) * 0.6;
      this.gateBeacon.rotation.y += dt * 1.1;
      this.gateBeacon.children[0].rotation.y += dt * 1.6;
      this.gateBeaconRing.rotation.z += dt * 0.9;
    }
    if (this.gateChevrons) {
      this.gateChevrons.forEach((c, i) => {
        c.material.opacity = 0.5 + Math.sin(this.t * 3 - i * 0.9) * 0.35;
      });
    }
    if (this.jailBadge) {
      this.jailBadge.position.y = 9.6 + Math.sin(this.t * 1.4) * 0.45;
      if (this.jailBadgeGlow) this.jailBadgeGlow.position.y = this.jailBadge.position.y;
      if (this.jailBeam) this.jailBeam.material.opacity = 0.09 + Math.sin(this.t * 1.2) * 0.03;
    }

    // Build 4: お宝を運んでいる間、足元にゲート方向のガイド矢印
    // Build 10: 泥棒の姿のスパイが戻している間は、光る台座（元の位置）へ案内する
    if (player && this.carryGuide) {
      const show = player.carrying != null && player.state === 'free' && this.view !== 'map';
      this.carryGuide.visible = show;
      if (show) {
        let goal = this.map.gate;
        if (player.role === ROLE.THIEF_SPY) {
          const t = game.treasures[player.carrying];
          if (t && t.state === 'returning') goal = t.home;
        }
        const gx = goal.x - player.x;
        const gz = goal.z - player.z;
        const d = Math.hypot(gx, gz) || 1;
        const ahead = Math.min(2.4, Math.max(1.3, d * 0.32));
        this.carryGuide.position.set(
          player.x + (gx / d) * ahead,
          0.42 + Math.sin(this.t * 6) * 0.07,
          player.z + (gz / d) * ahead,
        );
        this.carryGuide.rotation.y = Math.atan2(gx, gz);
        this.carryGuide.scale.setScalar(0.92 + Math.sin(this.t * 6) * 0.07);
      }
    }
    this.updatePedestalNav(game, player);

    this.updateStageFx(game, dt);

    // カメラ（内側で建物の遮蔽と壁越しの処理も行う）
    this.updateCamera(player, dt);
  }

  /** Build 8: ステージの動く演出（飛行機・レーザー・雪・停電の明かり） */
  updateStageFx(game, dt) {
    // 夜の停電：街灯を消し、明かりを落とす
    if (this.theme.decor === 'night') {
      const off = !!game.blackout;
      for (const mesh of this.lampGlows || []) {
        if (mesh.material && mesh.material.color && mesh.material.type === 'MeshBasicMaterial') {
          mesh.material.color.setHex(off ? 0x2a2a33 : 0xffe9a0);
        } else if (mesh.material) {
          mesh.material.opacity = off ? 0 : 0.85;
        }
      }
      if (this.sunLight) {
        const base = this.theme.sunIntensity ?? 1;
        this.sunLight.intensity = off ? base * 0.35 : base;
      }
      if (this.hemi) {
        const base = this.theme.hemi ?? 1;
        this.hemi.intensity = off ? base * 0.45 : base;
      }
    }

    // 海辺：大きなリゾート機と、地面を走る影
    if (this.airplaneGroup) {
      const st = game.airplane || airplaneState(game.t, (this.map.gimmick || {}).airplane);
      this.airplaneGroup.visible = !!st;
      if (st) {
        this.airplaneGroup.position.set(st.x, st.y + Math.sin(this.t * 1.6) * 0.5, st.z);
        this.airplaneGroup.rotation.z = Math.sin(this.t * 0.9) * 0.05;
        this.airplaneGroup.rotation.y = Math.PI;
      }
      if (this.airplaneShadow) {
        this.airplaneShadow.visible = !!st;
        if (st) this.airplaneShadow.position.set(st.shadowX, 0.12, st.shadowZ);
      }
    }

    // 博物館：赤外線の点滅
    for (const l of this.laserMeshes || []) {
      const on = laserActive(l.def, game.t);
      l.beam.visible = on;
      if (on) l.beam.material.opacity = 0.75 + Math.sin(this.t * 18) * 0.2;
      for (const e of l.ends) e.visible = true;
      for (const e of l.ends) e.material.color.setHex(on ? 0xff2f3f : 0x77202a);
    }

    // 雪：ゆっくり降らせる
    if (this.snowPoints) {
      const pos = this.snowPoints.geometry.attributes.position;
      const arr = pos.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] -= dt * (3.2 + ((i / 3) % 5) * 0.5);
        arr[i] += dt * 0.9;
        if (arr[i + 1] < 0) {
          arr[i + 1] = 44;
          arr[i] = (Math.random() - 0.5) * 170;
          arr[i + 2] = (Math.random() - 0.5) * 170;
        }
      }
      pos.needsUpdate = true;
    }
  }

  /**
   * Build 10: 泥棒の姿のスパイが「元の台座」へ戻す時の光るナビ。
   * 持っているお宝の home（元の場所）にリングと光の柱を立てる。
   */
  buildPedestalNav() {
    // ステージを替えた時に古いナビを残さない
    if (this.pedestalNav) {
      this.scene.remove(this.pedestalNav);
      this.pedestalNav.traverse?.((o) => {
        o.geometry?.dispose?.();
        o.material?.dispose?.();
      });
      this.pedestalNav = null;
      this.pedestalGem = null;
    }
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.98, 1.32, 36),
      new THREE.MeshBasicMaterial({
        color: 0x7dffb0,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.12;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.55, 5.5, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x9dffc4,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    beam.position.y = 2.8;
    // 台座の目印（ふわふわ浮くダイヤ）
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28),
      new THREE.MeshBasicMaterial({ color: 0xc8ffe0, transparent: true, opacity: 0.9 }),
    );
    gem.position.y = 4.6;
    g.add(ring, beam, gem);
    this.pedestalGem = gem;
    g.visible = false;
    this.pedestalNav = g;
    this.scene.add(g);
  }

  updatePedestalNav(game, player) {
    const nav = this.pedestalNav;
    if (!nav) return;
    let show = false;
    if (player && player.role === ROLE.THIEF_SPY && player.carrying != null) {
      const t = game.treasures[player.carrying];
      if (t && t.state === 'returning') {
        nav.position.set(t.home.x, 0, t.home.z);
        show = true;
      }
    }
    nav.visible = show;
    if (show) {
      const ring = nav.children[0];
      ring.rotation.z += 0.02;
      ring.scale.setScalar(1 + Math.sin(this.t * 4) * 0.06);
      nav.children[1].material.opacity = 0.09 + Math.sin(this.t * 3) * 0.04;
      if (this.pedestalGem) {
        this.pedestalGem.rotation.y += 0.03;
        this.pedestalGem.position.y = 4.6 + Math.sin(this.t * 2.2) * 0.18;
      }
    }
  }

  /** 牢屋ビューのパン（スティック入力 −1..1 をフレームごとに渡す） */
  panLookBy(dx, dz) {
    const b = this.map.bounds;
    const pad = 6;
    const clampV = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    this.lookPan.x = clampV(this.lookPan.x + dx, b.minX + pad, b.maxX - pad);
    this.lookPan.z = clampV(this.lookPan.z + dz, b.minZ + pad, b.maxZ - pad);
    return this.lookPan;
  }

  /** 牢屋ビューを牢屋の真上に戻す */
  centerJailView() {
    // 牢屋を画面の中央寄り（少し右）に置き、左側のHUDと重ならないようにする
    this.lookPan = { x: this.map.jail.x - 10, z: this.map.jail.z - 4 };
    this._inJailView = true; // 手動で合わせた位置を次のフレームで上書きしない
    return this.lookPan;
  }

  /**
   * Build 11: 右ドラッグでカメラを回す（ICE WOLF と同じ感度・同じ可動域）。
   * dx/dy は CSS ピクセル。右へドラッグ＝視点が右へ回り、下へドラッグ＝見下ろす。
   */
  orbit(dx, dy) {
    this.camYaw -= dx * CAMERA.orbitSensitivity;
    this.camPitch = clamp(
      this.camPitch + dy * CAMERA.pitchSensitivity,
      CAMERA.pitchMin,
      CAMERA.pitchMax,
    );
    this.manualAt = performance.now();
  }

  /** 試合開始時などに、キャラの真後ろへカメラを合わせる */
  resetMatchCamera(player, yawOffset = 0, pitch = CAMERA.pitch, dist = CAMERA.distance) {
    this.camYaw = (player && Number.isFinite(player.dir) ? player.dir : 0) + Math.PI + yawOffset;
    this.camPitch = clamp(pitch, CAMERA.pitchMin, CAMERA.pitchMax);
    this.wallPitch = this.camPitch;
    this.camDist = dist;
    this.camDistWanted = dist;
    this.manualAt = performance.now() - CAMERA.autoAlignMs - 1;
    this.camLift = 0;
    this.snapCamera();
  }

  /**
   * カメラのブームが建物に遮られる割合（1 = 何もない）。ICE WOLF と同じ判定：
   * 視線が建物の上を越えていれば遮らない。低い車・生け垣は無視する。
   */
  camFreeFraction(pivot, dir, dist) {
    const obstacles = this.map.obstacles || [];
    const ex = pivot.x + dir.x * dist;
    const ez = pivot.z + dir.z * dist;
    let best = 1;
    for (const o of obstacles) {
      const h = o.h ?? 4;
      if (!(h > 0.9)) continue;
      const r = segmentRectRange(pivot.x, pivot.z, ex, ez, o.x, o.z, o.w / 2, o.d / 2);
      if (!r) continue;
      const t0 = Math.max(0, r[0]);
      if (t0 >= best) continue;
      const y = pivot.y + dir.y * dist * t0;
      if (y > h + 0.3) continue; // 建物の上を越している
      best = Math.max(0, t0 - CAMERA.collisionPad / Math.max(0.001, dist));
    }
    return best;
  }

  cameraPose(player, dt = 0) {
    // キャラ図鑑用の固定カメラ（スクリーンショット用 ?chars=1）
    if (this.view === 'chars') {
      const f = this.charFocus || { x: 0, z: 20 };
      const focus = new THREE.Vector3(f.x, 1.05, f.z);
      const desired = focus.clone().add(new THREE.Vector3(0, 1.45, 7.0));
      return { focus, desired, look: focus, follow: false, overview: false };
    }
    // 牢屋・拘束中は俯瞰カメラ：スティックで街を見渡せる（自キャラは牢屋に残す）
    if (player && (player.state === 'jailed' || player.state === 'detained')) {
      const focus = new THREE.Vector3(this.lookPan.x, 0, this.lookPan.z);
      const offset = new THREE.Vector3(0, 46, 22);
      return {
        focus,
        desired: focus.clone().add(offset),
        look: focus,
        follow: false,
        overview: false,
        jail: true,
      };
    }
    const follow = this.view === 'follow';
    const overview = this.view === 'map';
    if (overview) {
      const tilt = this.overviewTilt ?? 0.42;
      const focus = new THREE.Vector3(0, 0, 14);
      const offset = new THREE.Vector3(0, this.overviewHeightFor(tilt), this.overviewHeightFor(tilt) * tilt);
      return { focus, desired: focus.clone().add(offset), look: focus, follow, overview };
    }
    if (this.view === 'top') {
      const focus = new THREE.Vector3(player.x, 0, player.z + 2);
      const offset = new THREE.Vector3(0, 70, 13);
      return { focus, desired: focus.clone().add(offset), look: focus, follow, overview };
    }

    // ---- Build 11: 三人称チェイスカメラ（ICE WOLF と同一の数値・挙動）----
    const pivot = new THREE.Vector3(player.x, (player.y || 0) + CAMERA.lookHeight, player.z);
    // 進む向きへ少しだけ先を見せる（画面の先＝これから進む場所）
    let leadX = 0;
    let leadZ = 0;
    if (player.moving) {
      leadX = Math.sin(player.dir || 0) * CAMERA.lead;
      leadZ = Math.cos(player.dir || 0) * CAMERA.lead;
    }
    // 手を離してしばらくしたら、走る背中へ自然に回り込む（横歩き中はそのまま）
    if (player.moving && dt > 0) {
      const idle = performance.now() - (this.manualAt || 0);
      if (idle > CAMERA.autoAlignMs) {
        const away = -Math.cos((player.dir || 0) - this.camYaw);
        if (away > 0.45) {
          const behind = (player.dir || 0) + Math.PI;
          this.camYaw += angleDelta(this.camYaw, behind) * Math.min(1, dt * CAMERA.autoAlignRate);
        }
      }
    }
    const portrait = (this.camera.aspect || 1.7) < 1;
    // 縦持ちの電話は景色が細く切れるので、少しだけ引いて立つ
    const baseDist =
      (this.distanceOverride || CAMERA.distance) * (portrait ? PORTRAIT_PULL.distance : 1);
    const minDist = Math.min(
      baseDist,
      CAMERA.minDistance * (portrait ? PORTRAIT_PULL.minDistance : 1),
    );
    const dirFor = (pitch) =>
      new THREE.Vector3(
        Math.sin(this.camYaw) * Math.cos(pitch),
        Math.sin(pitch),
        Math.cos(this.camYaw) * Math.cos(pitch),
      );
    // 壁際では距離を詰めるより、上から見越す（キャラが画面いっぱいにならない）
    let wantedPitch = this.camPitch;
    let bestFree = this.camFreeFraction(pivot, dirFor(this.camPitch), baseDist);
    for (
      let p = this.camPitch + 0.06;
      p <= CAMERA.wallPitchMax + 1e-6 && bestFree * baseDist < minDist;
      p += 0.06
    ) {
      const f = this.camFreeFraction(pivot, dirFor(p), baseDist);
      if (f * baseDist > bestFree * baseDist) {
        bestFree = f;
        wantedPitch = p;
      }
    }
    const targetPitch = Math.max(this.camPitch, wantedPitch);
    if (dt <= 0) this.wallPitch = targetPitch;
    else if (targetPitch <= this.camPitch + 1e-6) this.wallPitch = this.camPitch;
    else this.wallPitch += (targetPitch - this.wallPitch) * Math.min(1, dt * 4.5);
    const pitch = Math.max(this.camPitch, this.wallPitch);
    const dir = dirFor(pitch);
    const free = this.camFreeFraction(pivot, dir, baseDist);
    // 壁は「距離でなく高さで越す」：最低距離は守り、建物は透かす（updateOcclusion）
    const target = Math.max(minDist, baseDist * free);
    this.camDistWanted = target;
    // 壁に近づくときは即、離れるときはゆっくり
    if (dt <= 0) this.camDist = target;
    else {
      const rate = target < this.camDist ? 1 : Math.min(1, dt * 3.2);
      this.camDist += (target - this.camDist) * rate;
    }
    const desired = new THREE.Vector3(
      pivot.x + dir.x * this.camDist + leadX,
      pivot.y + dir.y * this.camDist + this.camLift,
      pivot.z + dir.z * this.camDist + leadZ,
    );
    // 会場の外へは出ない（外壁の外の何もない空を見せない）
    const b = this.map.bounds;
    const inset = CAMERA.wallInset;
    const clampX = (x) => clamp(x, b.minX + inset, b.maxX - inset);
    const clampZ = (z) => clamp(z, b.minZ + inset, b.maxZ - inset);
    desired.x = clampX(desired.x);
    desired.z = clampZ(desired.z);
    let horiz = Math.hypot(desired.x - pivot.x, desired.z - pivot.z);
    // 背中が壁なら、カメラは体の上に乗らず壁沿いへ回り込む
    if (horiz < minDist * 0.9) {
      let bestX = desired.x;
      let bestZ = desired.z;
      let bestH = horiz;
      for (const a of [0.4, -0.4, 0.7, -0.7, 1.0, -1.0]) {
        const dx = Math.sin(this.camYaw + a) * Math.cos(pitch);
        const dz = Math.cos(this.camYaw + a) * Math.cos(pitch);
        const cx = clampX(pivot.x + dx * this.camDist + leadX);
        const cz = clampZ(pivot.z + dz * this.camDist + leadZ);
        const h = Math.hypot(cx - pivot.x, cz - pivot.z);
        if (h > bestH + 0.3) {
          bestX = cx;
          bestZ = cz;
          bestH = h;
        }
      }
      desired.x = bestX;
      desired.z = bestZ;
      horiz = bestH;
    }
    // まだ足りない分は高さで買い戻す（壁際で体が画面を埋めない）
    if (horiz < minDist - 0.4) {
      const need = Math.sqrt(Math.max(0, minDist * minDist - horiz * horiz));
      desired.y = Math.max(desired.y, pivot.y + need);
    }
    this.camDist = Math.max(
      this.camDist,
      Math.hypot(desired.x - pivot.x, desired.y - pivot.y, desired.z - pivot.z),
    );
    // Build 12: 歩道橋の下（低い天井）では、カメラがデッキの上へ出てしまい、
    // デッキの床が画面いっぱいに映ってキャラが見えなくなっていた（実機動画 12-09）。
    // カメラの真上が高所なら、天井の下まで潜らせる（上から見下ろさない）。
    const ceil = this.ceilingAt(player);
    if (ceil != null && desired.y > ceil) desired.y = ceil;
    const look = new THREE.Vector3(
      pivot.x + leadX * 0.55,
      pivot.y - 0.1,
      pivot.z + leadZ * 0.55,
    );
    return { focus: pivot, desired, look, follow, overview };
  }

  /**
   * Build 12: プレイヤーの真上にある高所（歩道橋のデッキ・2Fの床）の下面の高さ。
   * プレイヤー自身がその高所の上にいるときは天井ではないので null。
   *
   * カメラの位置ではなく「プレイヤーの位置」で判定するのが大事：
   * カメラがデッキの外（通り過ぎた位置）にあっても、キャラがデッキの下にいれば
   * デッキ越しに見下ろすことになり、床が視界を塞いでしまう。
   */
  ceilingAt(player) {
    if (!player) return null;
    if ((player.level || 0) === 1) return null;
    let best = null;
    for (const h of this.map.high || []) {
      // 低い天井（歩道橋 2.6m）だけが対象。博物館の2F（4.2m）は
      // これまで通りカメラが上に出ても見えるので、操作感を変えない。
      if (h.y > 3.2) continue;
      if (Math.abs(player.x - h.x) > h.w / 2) continue;
      if (Math.abs(player.z - h.z) > h.d / 2) continue;
      if ((player.y || 0) > h.y - 0.6) continue; // もう上に立っている
      const under = h.y - 0.45;
      if (best == null || under < best) best = under;
    }
    return best;
  }

  /** 街全体が画面に収まる俯瞰カメラの高さ（アスペクトごとに一度だけ計算） */
  overviewHeightFor(tilt) {
    const aspect = +(this.camera.aspect || 1.7).toFixed(3);
    const key = `${aspect}:${tilt}`;
    if (this._fitKey === key) return this._fitHeight;
    const cam = new THREE.PerspectiveCamera(this.camera.fov, aspect, 0.5, 2000);
    const focus = new THREE.Vector3(0, 0, 14);
    const corners = [
      [this.map.bounds.minX - 1, this.map.bounds.minZ - 1],
      [this.map.bounds.maxX + 1, this.map.bounds.minZ - 1],
      [this.map.bounds.minX - 1, this.map.bounds.maxZ + 1],
      [this.map.bounds.maxX + 1, this.map.bounds.maxZ + 1],
    ];
    const v = new THREE.Vector3();
    let lo = 50;
    let hi = 900;
    for (let i = 0; i < 34; i++) {
      const h = (lo + hi) / 2;
      cam.position.set(0, h, h * tilt);
      cam.up.set(0, 1, 0);
      cam.lookAt(focus);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();
      const fits = corners.every(([x, z]) => {
        v.set(x, 0, z).project(cam);
        return Math.abs(v.x) <= 0.93 && Math.abs(v.y) <= 0.93;
      });
      if (fits) hi = h;
      else lo = h;
    }
    this._fitKey = key;
    this._fitHeight = hi;
    return hi;
  }

  snapCamera() {
    const player = this.game?.player;
    if (!player) return;
    const { focus, desired, look } = this.cameraPose(player, 0);
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(desired);
    this.camTarget.copy(look || focus);
    this.camera.lookAt(this.camTarget);
  }

  updateCamera(player, dt) {
    if (!player) return;
    const pose = this.cameraPose(player, dt);
    this.camera.up.set(0, 1, 0);
    const inJail = !!pose.jail;
    // Build 11: ICE WOLF と同じ「重い追従」（フレームレートに依存しない指数補間）
    const rate = inJail ? 4.2 : pose.follow ? CAMERA.followRate : 3.0;
    const k = 1 - Math.exp(-dt * rate);
    this.camera.position.lerp(pose.desired, k);
    const lookK = 1 - Math.exp(-dt * (inJail ? 5 : 12));
    this.camTarget.lerp(pose.look, lookK);
    this.camera.lookAt(this.camTarget);
    // カメラとキャラの間の高い建物を透かす（チェイスのときだけ）
    this.updateOcclusion(pose.follow && !inJail ? player : null);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
