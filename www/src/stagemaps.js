// DOROKEI — ステージごとの街データ（Build 8）
//
// Build 7 までは「昼の街」1つだけだった。Build 8 で PRO の4ステージ
// （夜の街・海辺のリゾート・雪の街・2階建て博物館）を足すにあたり、
// マップを1か所にまとめ、コア（core.js）は「いまのステージの map」だけを見る。
//
// map の形（どのステージも同じキーを持つ）:
//   bounds / roads / obstacles / jail / jailDoor / jailWalls / jailSlots / gate
//   spawn / treasureSpots / bushes / ponds / trees / landmarks / patrol
//   high    … 高所（歩道橋のデッキ・博物館の2F）。{x,z,w,d,y}
//   ramps   … 高所へ上がるスロープ。{x,z,w,d,y0,y1,axis,dir}
//   zones   … 足場の種類（砂・板張り・氷）。{x,z,w,d,kind}
//   lasers  … 博物館の赤外線。{x1,z1,x2,z2,period,on,phase}
//   props   … 見た目だけの飾り（街灯・ヤシ・雪だるま等）
//   theme   … 描画の色と飾りの種類
//   gimmick … 地形・演出のルール（停電・砂の速度・滑り・雪だるま・飛行機）

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rectHas(rect, x, z, pad = 0) {
  return Math.abs(x - rect.x) <= rect.w / 2 + pad && Math.abs(z - rect.z) <= rect.d / 2 + pad;
}

/** 牢屋の壁（入口は南の中央）。牢屋の四角から自動で作る */
export function jailWallsFor(j) {
  const { x, z, w, d } = j;
  return [
    { x: x - w / 2 - 0.4, z, w: 0.8, d: d + 0.8, h: 1.7 },
    { x: x + w / 2 + 0.4, z, w: 0.8, d: d + 0.8, h: 1.7 },
    { x, z: z + d / 2 + 0.4, w: w + 1.6, d: 0.8, h: 1.7 },
    // 入口（南の中央）は幅 5.5m あけて、壁を左右に分ける
    { x: x - (w / 2 + 2.75) / 2, z: z - d / 2 - 0.4, w: w / 2 - 2.75, d: 0.8, h: 1.7 },
    { x: x + (w / 2 + 2.75) / 2, z: z - d / 2 - 0.4, w: w / 2 - 2.75, d: 0.8, h: 1.7 },
  ];
}

/** 牢屋の収容スロット（牢屋の四角から自動で作る） */
export function jailSlotsFor(j) {
  const o = [-6, 0, 6];
  return [
    { x: j.x + o[0], z: j.z - 4 },
    { x: j.x + o[1], z: j.z - 4 },
    { x: j.x + o[2], z: j.z - 4 },
    { x: j.x + o[0], z: j.z + 3 },
    { x: j.x + o[1], z: j.z + 3 },
    { x: j.x + o[2], z: j.z + 3 },
    { x: j.x - 9, z: j.z - 0.5 },
    { x: j.x + 9, z: j.z - 0.5 },
  ];
}

const B = { minX: -75, maxX: 75, minZ: -75, maxZ: 75 };

// 道路（描画とミニマップ、木の自動配置の除外判定に使う）
const ROADS = [
  { x: 0, z: 0, w: 150, d: 11 },
  { x: 0, z: -45, w: 150, d: 10 },
  { x: 0, z: 45, w: 150, d: 10 },
  { x: 0, z: 0, w: 11, d: 150 },
  { x: -45, z: 0, w: 10, d: 150 },
  { x: 45, z: 0, w: 10, d: 150 },
];

// 建物・乗り物などの障害物（x,z=中心 / w,d=幅・奥行き / h=高さ）
const OBSTACLES = [
  // 銀行（北西）
  { x: -62, z: -62, w: 20, d: 14, h: 10.5, color: 0xe9e3d3, kind: 'bank', sign: 'BANK' },
  { x: -62, z: -47.5, w: 8, d: 1.2, h: 2.2, color: 0xcbbf9e, kind: 'wall' },
  // 宝石店（北東）
  { x: 62, z: -62, w: 18, d: 14, h: 9, color: 0xf3c9d4, kind: 'jewelry', sign: 'JEWELRY' },
  // 美術館（東）
  { x: 62, z: -16, w: 18, d: 14, h: 11, color: 0xdfe8f5, kind: 'museum', sign: 'MUSEUM' },
  // 駅（北中央）と駅前
  { x: -22, z: -30, w: 24, d: 14, h: 9, color: 0xc9d8e8, kind: 'station', sign: 'STATION' },
  { x: -22, z: -6.5, w: 5, d: 4, h: 3.6, color: 0xf5cf6a, kind: 'kiosk', sign: 'SHOP' },
  // 倉庫（北中央〜東）
  { x: 18, z: -62, w: 18, d: 12, h: 7.5, color: 0xc3ccd8, kind: 'warehouse', sign: 'DEPOT' },
  { x: 36, z: -62, w: 12, d: 10, h: 6.5, color: 0xe7b9a8, kind: 'house' },
  // 住宅街（西）
  { x: -66, z: -30, w: 12, d: 12, h: 8.5, color: 0x9fd8b6, kind: 'apartment' },
  { x: -66, z: -12, w: 12, d: 10, h: 8.5, color: 0xa9c8ea, kind: 'apartment' },
  { x: -66, z: 20, w: 12, d: 12, h: 6.5, color: 0xf0b183, kind: 'cafe', sign: 'CAFE' },
  { x: -66, z: 36, w: 12, d: 10, h: 6, color: 0xf5d78a, kind: 'shop', sign: 'BAKERY' },
  // 中央〜東の住宅・オフィス
  { x: 18, z: -30, w: 12, d: 12, h: 7.5, color: 0xe0a0a8, kind: 'house' },
  { x: 36, z: -16, w: 12, d: 10, h: 6.5, color: 0xb7a7d6, kind: 'house' },
  { x: 36, z: 20, w: 14, d: 14, h: 10, color: 0x8fb2d9, kind: 'office', sign: 'OFFICE' },
  // 公園のあずまや（中央南西＝公園内）
  { x: -22, z: 34, w: 6, d: 6, h: 4.2, color: 0xd9a86a, kind: 'pavilion' },
  // 商店街（南東）
  { x: 62, z: 16, w: 14, d: 12, h: 6.5, color: 0xf3b7c8, kind: 'shop', sign: 'SHOP' },
  { x: 62, z: 34, w: 14, d: 10, h: 6, color: 0xa8dcc0, kind: 'shop', sign: 'MARKET' },
  { x: 62, z: 62, w: 16, d: 12, h: 7, color: 0xcfc3ea, kind: 'shop', sign: 'ARCADE' },
  { x: 36, z: 62, w: 14, d: 10, h: 6.5, color: 0xf2cf8e, kind: 'shop', sign: 'DINER' },
  { x: -30, z: 62, w: 12, d: 10, h: 6, color: 0xbfe0c8, kind: 'shop', sign: 'CAFE' },
  // 警察署＋牢屋の建物（南西）。牢屋は警察署の中庭（Build 3）
  { x: -62, z: 72.8, w: 22, d: 4.0, h: 7.6, color: 0xeef3fb, kind: 'police', sign: 'POLICE' },
  // 駐車場の車（隠れられる物陰）
  { x: -30, z: -58, w: 3.4, d: 1.8, h: 1.5, color: 0xe0574f, kind: 'car' },
  { x: -30, z: -62, w: 3.4, d: 1.8, h: 1.5, color: 0x4f8ee0, kind: 'car' },
  { x: -30, z: -66, w: 3.4, d: 1.8, h: 1.5, color: 0xe8c34a, kind: 'car' },
  { x: -14, z: -58, w: 3.4, d: 1.8, h: 1.5, color: 0x5fc27e, kind: 'car' },
  { x: -14, z: -62, w: 3.4, d: 1.8, h: 1.5, color: 0xf0f2f7, kind: 'car' },
  { x: -14, z: -66, w: 3.4, d: 1.8, h: 1.5, color: 0x2a3242, kind: 'car' },
  { x: 3, z: 40, w: 3.4, d: 1.8, h: 1.5, color: 0xe0574f, kind: 'car' },
  { x: -52, z: 4, w: 1.8, d: 3.4, h: 1.5, color: 0x4f8ee0, kind: 'car' },
];

// 牢屋（警察署の中庭）
const JAIL = { x: -62, z: 62, w: 20, d: 16 };
const JAIL_DOOR = { x: -62, z: 53.6 };

// 脱出ゲート（南）
const GATE = { x: 0, z: 71, w: 14, d: 6 };

// お宝の候補スポット（この中から 5 箇所をランダムに選ぶ）
const TREASURE_SPOTS = [
  { x: -62, z: -53, name: '銀行前', nameEn: 'the Bank' },
  { x: -56, z: -72, name: '銀行裏口', nameEn: 'the Bank back door' },
  { x: 62, z: -53, name: '宝石店前', nameEn: 'the Jewelry shop' },
  { x: 52, z: -52, name: '宝石店西', nameEn: 'west of the Jewelry shop' },
  { x: -22, z: -14, name: '駅前広場', nameEn: 'the Station plaza' },
  { x: 62, z: -30, name: '美術館前', nameEn: 'the Museum' },
  { x: -62, z: -20, name: '住宅街の路地', nameEn: 'the residential alley' },
  { x: 22, z: 62, name: '商店街裏', nameEn: 'behind the Shopping street' },
  { x: -32, z: 22, name: '公園', nameEn: 'the Park' },
  { x: 10, z: -52, name: '倉庫前', nameEn: 'the Depot' },
];

// 茂み（隠れられる場所）
const BUSHES = [
  { x: -30, z: 10, r: 2.6 },
  { x: -14, z: 28, r: 2.4 },
  { x: -34, z: 34, r: 2.4 },
  { x: -8, z: 16, r: 2.2 },
  { x: -70, z: -44, r: 2.4 },
  { x: -58, z: -20, r: 2.2 },
  { x: 8, z: 52, r: 2.4 },
  { x: 52, z: 50, r: 2.4 },
  { x: 72, z: 20, r: 2.2 },
  { x: 30, z: -52, r: 2.4 },
  { x: -38, z: -16, r: 2.2 },
  { x: -72, z: 52, r: 2.2 },
  { x: -12, z: 66, r: 2.2 },
  { x: 12, z: 66, r: 2.2 },
];

// 公園の池（描画のみ）
const PONDS = [{ x: -22, z: 16, r: 4.2 }];

function onRoad(x, z, pad = 0) {
  return ROADS.some((r) => rectHas(r, x, z, pad));
}

function seedTrees(opts = {}) {
  const count = opts.count ?? 54;
  const roadPad = opts.roadPad ?? 2.5;
  const rng = mulberry32(opts.seed ?? 0x0d0e2026);
  const obstacles = opts.obstacles ?? OBSTACLES;
  const bushes = opts.bushes ?? BUSHES;
  const spots = opts.spots ?? TREASURE_SPOTS;
  const jail = opts.jail ?? JAIL;
  const walls = opts.jailWalls ?? jailWallsFor(jail);
  const gate = opts.gate ?? GATE;
  const bounds = opts.bounds ?? B;
  const roads = opts.roads ?? ROADS;
  const onRoadHere = (x, z, pad) => roads.some((r) => rectHas(r, x, z, pad));
  const trees = [];
  let guard = 0;
  while (trees.length < count && guard++ < 8000) {
    const x = bounds.minX + 4 + rng() * (bounds.maxX - bounds.minX - 8);
    const z = bounds.minZ + 4 + rng() * (bounds.maxZ - bounds.minZ - 8);
    if (onRoadHere(x, z, roadPad)) continue;
    if (obstacles.some((o) => rectHas(o, x, z, 3.4))) continue;
    if (walls.some((w) => rectHas(w, x, z, 3.0))) continue;
    if (Math.abs(x - gate.x) < gate.w / 2 + 3 && Math.abs(z - gate.z) < gate.d / 2 + 3) continue;
    if (spots.some((t) => Math.hypot(t.x - x, t.z - z) < 4)) continue;
    if (bushes.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + 2.2)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4.6)) continue;
    trees.push({ x: +x.toFixed(2), z: +z.toFixed(2), s: 0.85 + rng() * 0.5 });
  }
  return trees;
}

const CITY_PATROL = [
  { x: -62, z: -53 },
  { x: 62, z: -53 },
  { x: 62, z: -30 },
  { x: -22, z: -14 },
  { x: -22, z: 22 },
  { x: 62, z: 34 },
  { x: 0, z: 60 },
  { x: -62, z: 46 },
];

const CITY_LANDMARKS = [
  { id: 'bank', label: 'BANK', x: -62, z: -62 },
  { id: 'jewelry', label: 'JEWELRY', x: 62, z: -62 },
  { id: 'museum', label: 'MUSEUM', x: 62, z: -16 },
  { id: 'station', label: 'STATION', x: -22, z: -30 },
  { id: 'park', label: 'PARK', x: -22, z: 22 },
  { id: 'depot', label: 'DEPOT', x: 18, z: -62 },
  { id: 'shops', label: 'SHOPS', x: 62, z: 34 },
  { id: 'jail', label: 'POLICE', x: -62, z: 62 },
  { id: 'gate', label: 'EXIT', x: 0, z: 71 },
];

/** 昼の街（Build 2〜7 のまま。無料ステージ） */
export const MAP = Object.freeze({
  id: 'city',
  bounds: B,
  roads: ROADS,
  obstacles: OBSTACLES,
  jail: JAIL,
  jailDoor: JAIL_DOOR,
  jailWalls: jailWallsFor(JAIL),
  jailSlots: jailSlotsFor(JAIL),
  gate: GATE,
  spawn: {
    cop: { x: -58, z: 44, r: 4.5 },
    thief: { x: -22, z: -46, r: 5.5 },
  },
  treasureSpots: TREASURE_SPOTS,
  bushes: BUSHES,
  ponds: PONDS,
  trees: seedTrees(),
  landmarks: CITY_LANDMARKS,
  patrol: CITY_PATROL,
  high: [],
  ramps: [],
  zones: [],
  lasers: [],
  props: [],
  theme: {
    decor: 'city',
    sky: ['#3f8fdc', '#74bdf2', '#b9e2fb', '#ffe9c4', '#ffd9a8'],
    fog: 0xd9ecff,
    fogNear: 95,
    fogFar: 210,
    ground: 0x74c96a,
    road: 0xa7b6c8,
    curb: 0xc9d4e2,
    hedge: 0x3f8f4a,
    ambient: 0xffffff,
    sun: 0xfff4d6,
    sunIntensity: 1.55,
    hemi: 1.15,
    bodyMul: 1,
    platform: 0xc8d2e0,
    water: 0x2fa8c8,
  },
  gimmick: {},
});

/* -------------------------------------------------------------------------
   夜の街（PRO）
   昼と同じ街並みを夜にし、中央の大通りに「歩道橋」を架ける。
   歩道橋の上（高さ2.6m）と下（道路）は別の階として扱い、上下の相手は
   つかまえられない。45秒ごとに10秒の停電が起き、街灯と警官の目が鈍る。

   Build 12（トモアキさん指摘 12-09「夜の街はフィールド内の動く動線が難しい」）:
     - デッキを 68m → 56m に短くし、高架下の暗いトンネルを短くした。
     - スロープを道路の真ん中から西側へ移し、東側に 7.5m の素通りレーンを残した。
       （以前は南北に走ると 6m 幅のスロープに必ず乗ってしまい、地上の行き止まり感があった）
     - スロープの内側（デッキ側）の欄干を外して、上り口がデッキへ開くようにした。
     - スロープ入口に光る「BRIDGE」看板を立て、暗い中でも昇降口が分かるようにした。
   ------------------------------------------------------------------------- */
const NIGHT_BRIDGE_HIGH = [
  // デッキ（南北に長い歩道橋。東西の大通り z=0 の上をまたぐ）
  // columns: false = 支え柱はこの下の障害物（ピラー）で描くので二重に描かない
  { x: 0, z: 0, w: 8, d: 56, y: 2.6, columns: false },
];
const NIGHT_BRIDGE_RAMPS = [
  // 北側のスロープ（z=-40 の地面から z=-28 のデッキへ上がる）。西側に寄せて東の車線を空ける。
  { x: -4.4, z: -34, w: 4.8, d: 12, y0: 0, y1: 2.6, axis: 'z', dir: 1, railSide: -1 },
  // 南側のスロープ（z=40 の地面から z=28 のデッキへ上がる）
  { x: -4.4, z: 34, w: 4.8, d: 12, y0: 0, y1: 2.6, axis: 'z', dir: -1, railSide: -1 },
];
const NIGHT_BRIDGE_PILLARS = [
  { x: -3.4, z: -16, w: 0.9, d: 0.9, h: 2.6, color: 0x8d95a6, kind: 'pillar', levels: [0] },
  { x: 3.4, z: -16, w: 0.9, d: 0.9, h: 2.6, color: 0x8d95a6, kind: 'pillar', levels: [0] },
  { x: -3.4, z: 0, w: 0.9, d: 0.9, h: 2.6, color: 0x8d95a6, kind: 'pillar', levels: [0] },
  { x: 3.4, z: 0, w: 0.9, d: 0.9, h: 2.6, color: 0x8d95a6, kind: 'pillar', levels: [0] },
  { x: -3.4, z: 16, w: 0.9, d: 0.9, h: 2.6, color: 0x8d95a6, kind: 'pillar', levels: [0] },
  { x: 3.4, z: 16, w: 0.9, d: 0.9, h: 2.6, color: 0x8d95a6, kind: 'pillar', levels: [0] },
];

const NIGHT_SPOTS = TREASURE_SPOTS.map((s) =>
  // 公園のお宝を歩道橋の上へ（高い所にしかないお宝を作る）
  s.name === '公園'
    ? { x: 0, z: 8, y: 2.6, name: '歩道橋の上', nameEn: 'the footbridge' }
    : { ...s },
);

const NIGHT_LAMPS = [
  // Build 12: 道路の真上にあった街灯を歩道の外へ追い出し、通路をふさがない高さに下げた。
  { x: -7.8, z: -36, h: 4.8 },
  { x: 7.8, z: -36, h: 4.8 },
  { x: -7.8, z: -14, h: 4.8 },
  { x: 7.8, z: -14, h: 4.8 },
  { x: -7.8, z: 14, h: 4.8 },
  { x: 7.8, z: 14, h: 4.8 },
  { x: -7.8, z: 36, h: 4.8 },
  { x: 7.8, z: 36, h: 4.8 },
  { x: -30, z: -45, h: 4.8 },
  { x: 30, z: -45, h: 4.8 },
  { x: -30, z: 45, h: 4.8 },
  { x: 30, z: 45, h: 4.8 },
];

/** Build 12: 夜の茂みは少し小さく（見た目も隠れ判定も。大きすぎて通路をふさいでいた） */
const NIGHT_BUSHES = BUSHES.map((b) => ({ ...b, r: +(b.r * 0.85).toFixed(2) }));

const NIGHT_OBSTACLES = [...OBSTACLES, ...NIGHT_BRIDGE_PILLARS];

/** Build 12: スロープ入口の「BRIDGE」看板（光るので暗い中でも昇り口が分かる） */
const NIGHT_SIGNS = [
  { kind: 'bridgeSign', x: -7.7, z: -41.5, dir: 0, h: 3.2 },
  { kind: 'bridgeSign', x: -7.7, z: 41.5, dir: 0, h: 3.2 },
];

export const NIGHT = Object.freeze({
  id: 'night',
  bounds: B,
  roads: ROADS,
  obstacles: NIGHT_OBSTACLES,
  jail: JAIL,
  jailDoor: JAIL_DOOR,
  jailWalls: jailWallsFor(JAIL),
  jailSlots: jailSlotsFor(JAIL),
  gate: GATE,
  spawn: {
    cop: { x: -58, z: 44, r: 4.5 },
    thief: { x: -22, z: -46, r: 5.5 },
  },
  treasureSpots: NIGHT_SPOTS,
  bushes: NIGHT_BUSHES,
  ponds: PONDS,
  trees: seedTrees({ obstacles: NIGHT_OBSTACLES, spots: NIGHT_SPOTS, count: 44, roadPad: 4.2 }),
  landmarks: CITY_LANDMARKS,
  patrol: CITY_PATROL,
  high: NIGHT_BRIDGE_HIGH,
  ramps: NIGHT_BRIDGE_RAMPS,
  zones: [],
  lasers: [],
  props: [...NIGHT_LAMPS.map((l) => ({ kind: 'lamp', ...l })), ...NIGHT_SIGNS],
  theme: {
    decor: 'night',
    sky: ['#060b1c', '#0d1734', '#152449', '#1c2f58', '#0b142c'],
    fog: 0x1a2748,
    // Build 12: 見通しを少し良くした（55/165 → 72/200）。暗すぎて道が読めない指摘への対応。
    fogNear: 72,
    fogFar: 200,
    ground: 0x2c5a44,
    road: 0x424d66,
    curb: 0x5d6a86,
    hedge: 0x22463a,
    ambient: 0x94a7dc,
    sun: 0xb4c6f4,
    sunIntensity: 0.66,
    hemi: 0.58,
    bodyMul: 0.74,
    platform: 0x9aa6bd,
    water: 0x1a5f86,
  },
  gimmick: {
    // 停電タイム：45秒周期のうち最後の10秒は街灯が消え、警官の視界が狭くなる
    // Build 12: 0.55 → 0.68（急に何も見えなくなるのをやわらげた）
    blackout: { every: 45, duration: 10, vision: 0.68 },
    siren: true,
  },
});

/* -------------------------------------------------------------------------
   海辺のリゾート（PRO）
   白い砂浜の島。砂の上は少し遅く、板張りの遊歩道と桟橋は普通の速さ。
   40秒ごとに大きなリゾート機が低空で頭上を横切り、影が砂浜を走る。
   ------------------------------------------------------------------------- */
const BEACH_BOUNDS = { minX: -62, maxX: 62, minZ: -62, maxZ: 62 };
const BEACH_JAIL = { x: -44, z: 44, w: 20, d: 16 };
const BEACH_JAIL_DOOR = { x: -44, z: 35.6 };
const BEACH_GATE = { x: 0, z: 56, w: 14, d: 6 };

const BEACH_ROADS = [
  // 板張りのメイン遊歩道（南北）と浜辺の道（東西）
  { x: 0, z: 0, w: 8, d: 120 },
  { x: 0, z: 0, w: 120, d: 8 },
  { x: 0, z: 52, w: 8, d: 20 }, // 桟橋（ゲートまで）
];

const BEACH_OBSTACLES = [
  { x: -40, z: -40, w: 24, d: 16, h: 12, color: 0xfdf6ea, kind: 'resort', sign: 'RESORT' },
  { x: 36, z: -42, w: 18, d: 12, h: 8, color: 0xf7e6c8, kind: 'villa', sign: 'VILLA' },
  { x: 42, z: 8, w: 14, d: 10, h: 6, color: 0xbfe4e0, kind: 'beachbar', sign: 'BAR' },
  { x: -42, z: 8, w: 12, d: 10, h: 6, color: 0xffe2b8, kind: 'shop', sign: 'DIVE' },
  { x: 24, z: 34, w: 5, d: 5, h: 7, color: 0xffd98a, kind: 'lifeguard', sign: 'LIFE' },
  { x: -24, z: -18, w: 4, d: 4, h: 3.4, color: 0xffc7a8, kind: 'hut' },
  { x: 20, z: -20, w: 4, d: 4, h: 3.4, color: 0xffc7a8, kind: 'hut' },
  // 岩場
  { x: 54, z: -18, w: 5, d: 5, h: 3.2, color: 0x9a9186, kind: 'rock' },
  { x: -54, z: -22, w: 4, d: 6, h: 2.6, color: 0x9a9186, kind: 'rock' },
  // 桟橋の支柱（歩く場所には置かない）
  { x: -4.4, z: 30, w: 0.6, d: 0.6, h: 1.4, color: 0xa97b4a, kind: 'post' },
  { x: 4.4, z: 30, w: 0.6, d: 0.6, h: 1.4, color: 0xa97b4a, kind: 'post' },
  { x: -4.4, z: 44, w: 0.6, d: 0.6, h: 1.4, color: 0xa97b4a, kind: 'post' },
  { x: 4.4, z: 44, w: 0.6, d: 0.6, h: 1.4, color: 0xa97b4a, kind: 'post' },
];

const BEACH_BUSHES = [
  { x: -12, z: -34, r: 2.4 },
  { x: 10, z: -34, r: 2.4 },
  { x: 30, z: -20, r: 2.6 },
  { x: -30, z: -10, r: 2.4 },
  { x: 12, z: 18, r: 2.6 },
  { x: -14, z: 22, r: 2.4 },
  { x: 34, z: 48, r: 2.4 },
  { x: -34, z: 26, r: 2.4 },
  { x: 46, z: -30, r: 2.4 },
  { x: -48, z: -34, r: 2.4 },
];

export const BEACH_SPOTS = [
  { x: -24, z: -30, name: 'リゾート前', nameEn: 'the Resort' },
  { x: -44, z: -22, name: '白い砂浜', nameEn: 'the white sand' },
  { x: 30, z: -28, name: 'ヴィラの庭', nameEn: 'the Villa garden' },
  { x: 44, z: 22, name: 'ビーチバー前', nameEn: 'the Beach Bar' },
  { x: 14, z: 6, name: '遊歩道', nameEn: 'the boardwalk' },
  { x: -26, z: 14, name: 'ヤシの木陰', nameEn: 'the palm shade' },
  { x: 0, z: 40, name: '桟橋の上', nameEn: 'the pier' },
  { x: 44, z: -4, name: '岩場', nameEn: 'the rocks' },
  { x: -8, z: -50, name: '海辺の北端', nameEn: 'the north shore' },
  { x: -46, z: 24, name: '東屋', nameEn: 'the cabana' },
];

const BEACH_TREES = (() => {
  const rng = mulberry32(0x0beac4);
  const out = [];
  let guard = 0;
  while (out.length < 30 && guard++ < 4000) {
    const ang = rng() * Math.PI * 2;
    const rad = 44 + rng() * 14;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (Math.abs(x) < 6 && z > 14) continue; // 桟橋
    if (BEACH_OBSTACLES.some((o) => rectHas(o, x, z, 3.5))) continue;
    if (BEACH_SPOTS.some((s) => Math.hypot(s.x - x, s.z - z) < 3.4)) continue;
    if (Math.hypot(x - BEACH_JAIL.x, z - BEACH_JAIL.z) < 14) continue;
    if (BEACH_BUSHES.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + 2)) continue;
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 5)) continue;
    out.push({ x: +x.toFixed(2), z: +z.toFixed(2), s: 0.9 + rng() * 0.45, kind: 'palm' });
  }
  return out;
})();

export const BEACH = Object.freeze({
  id: 'beach',
  bounds: BEACH_BOUNDS,
  roads: BEACH_ROADS,
  obstacles: BEACH_OBSTACLES,
  jail: BEACH_JAIL,
  jailDoor: BEACH_JAIL_DOOR,
  jailWalls: jailWallsFor(BEACH_JAIL),
  jailSlots: jailSlotsFor(BEACH_JAIL),
  gate: BEACH_GATE,
  spawn: {
    cop: { x: -40, z: 28, r: 4.5 },
    thief: { x: 30, z: -34, r: 5.5 },
  },
  treasureSpots: BEACH_SPOTS,
  bushes: BEACH_BUSHES,
  ponds: [],
  trees: BEACH_TREES,
  landmarks: [
    { id: 'resort', label: 'RESORT', x: -40, z: -40 },
    { id: 'villa', label: 'VILLA', x: 36, z: -42 },
    { id: 'bar', label: 'BAR', x: 42, z: 8 },
    { id: 'pier', label: 'PIER', x: 0, z: 40 },
    { id: 'jail', label: 'POLICE', x: -44, z: 44 },
    { id: 'gate', label: 'EXIT', x: 0, z: 56 },
  ],
  patrol: [
    { x: -24, z: -30 },
    { x: 30, z: -28 },
    { x: 44, z: 22 },
    { x: 0, z: 20 },
    { x: -26, z: 14 },
    { x: 0, z: 46 },
    { x: -44, z: 30 },
    { x: 20, z: -2 },
  ],
  high: [],
  ramps: [],
  zones: [
    // 島全体が砂（0.78倍）。遊歩道と桟橋だけ普通の速さ。
    { x: 0, z: 0, w: 124, d: 124, kind: 'sand' },
    { x: 0, z: 0, w: 8, d: 124, kind: 'path' },
    { x: 0, z: 0, w: 124, d: 8, kind: 'path' },
    { x: 0, z: 52, w: 8, d: 20, kind: 'path' },
  ],
  lasers: [],
  props: [
    { kind: 'parasol', x: -20, z: 44, color: 0xff8a4c },
    { kind: 'parasol', x: 18, z: 44, color: 0x4cc2ff },
    { kind: 'parasol', x: -34, z: -4, color: 0xffd166 },
    { kind: 'parasol', x: 34, z: 26, color: 0xff6f91 },
    { kind: 'parasol', x: -6, z: -26, color: 0x7ad0a0 },
    { kind: 'buoy', x: 26, z: 30 },
    { kind: 'buoy', x: -28, z: 36 },
  ],
  theme: {
    decor: 'beach',
    sky: ['#2f8fe0', '#63b8f2', '#a8dcfb', '#ffe6bd', '#ffd6a0'],
    fog: 0xd9f2ff,
    fogNear: 110,
    fogFar: 240,
    ground: 0xf2deb0,
    road: 0xc79a63,
    curb: 0xe0c08c,
    hedge: 0x8fbf7a,
    ambient: 0xffffff,
    sun: 0xfff6dc,
    sunIntensity: 1.7,
    hemi: 1.2,
    bodyMul: 1,
    platform: 0xc79a63,
    water: 0x2fc6c9,
  },
  gimmick: {
    terrain: { sand: 0.78, path: 1, ground: 1 },
    // 40秒ごとに大きなリゾート機が低空で横切る（9秒で通過）
    airplane: { every: 40, duration: 9, height: 26, span: 46 },
  },
});

/* -------------------------------------------------------------------------
   雪の街（PRO）
   雪の積もった街並み。雪の上は少し滑り、凍った広場ではよく滑る。
   雪の街で「かくれる」と、可愛い雪だるまに化ける。
   ------------------------------------------------------------------------- */
const SNOW_JAIL = { x: -62, z: 62, w: 20, d: 16 };
const SNOW_GATE = { x: 0, z: 71, w: 14, d: 6 };
const SNOW_OBSTACLES = OBSTACLES.map((o) => ({ ...o }));

export const SNOW = Object.freeze({
  id: 'snow',
  bounds: B,
  roads: ROADS,
  obstacles: SNOW_OBSTACLES,
  jail: SNOW_JAIL,
  jailDoor: { x: -62, z: 53.6 },
  jailWalls: jailWallsFor(SNOW_JAIL),
  jailSlots: jailSlotsFor(SNOW_JAIL),
  gate: SNOW_GATE,
  spawn: {
    cop: { x: -58, z: 44, r: 4.5 },
    thief: { x: -22, z: -46, r: 5.5 },
  },
  treasureSpots: TREASURE_SPOTS,
  bushes: BUSHES,
  ponds: [{ x: -22, z: 16, r: 5.4 }],
  trees: seedTrees({ seed: 0x5e0a1e }),
  landmarks: CITY_LANDMARKS,
  patrol: CITY_PATROL,
  high: [],
  ramps: [],
  zones: [
    // 街全体が雪（少し滑る）。公園の池は凍って「氷の広場」になり、よく滑る。
    { x: 0, z: 0, w: 150, d: 150, kind: 'snow' },
    { x: -22, z: 16, w: 20, d: 16, kind: 'ice' },
    { x: -22, z: 22, w: 26, d: 18, kind: 'ice' },
  ],
  lasers: [],
  props: [
    { kind: 'snowman', x: -40, z: 30 },
    { kind: 'snowman', x: 20, z: 44 },
    { kind: 'snowman', x: 52, z: -34 },
    { kind: 'snowPile', x: -58, z: 8, r: 3 },
    { kind: 'snowPile', x: 26, z: 8, r: 3.4 },
  ],
  theme: {
    decor: 'snow',
    sky: ['#7f9fc4', '#a8c4e0', '#cfe3f4', '#eaf4ff', '#f6fbff'],
    fog: 0xe8f4ff,
    fogNear: 70,
    fogFar: 190,
    ground: 0xf4f9ff,
    road: 0xc8d6e6,
    curb: 0xdfe9f6,
    hedge: 0xb9cfdc,
    ambient: 0xeaf2ff,
    sun: 0xffffff,
    sunIntensity: 1.2,
    hemi: 1.3,
    bodyMul: 1,
    platform: 0xdce8f5,
    water: 0x9fd8e8,
  },
  gimmick: {
    terrain: { snow: 0.92, ice: 1.12, ground: 1 },
    // 雪の上の「やわらかい慣性」。氷の広場はもう少し滑るが、制御不能にはしない。
    slip: { snow: 0.10, ice: 0.22 },
    snowman: true,
  },
});

/* -------------------------------------------------------------------------
   2階建て博物館（PRO）
   大理石の1Fホールと、吹き抜けを見下ろす2Fの回廊。
   大階段で1F⇄2Fを行き来でき、上下の相手はつかまえられない。
   赤外線レーザーが点滅し、触れると警報が鳴って警官に位置が知れる。
   ------------------------------------------------------------------------- */
const MUSEUM_BOUNDS = { minX: -60, maxX: 60, minZ: -60, maxZ: 60 };
const MUSEUM_JAIL = { x: -46, z: 48, w: 20, d: 16 };
const MUSEUM_GATE = { x: 22, z: 54, w: 14, d: 6 };
const H2 = 4.2; // 2F の床の高さ

const MUSEUM_OBSTACLES = [
  // 外壁
  { x: 0, z: -59, w: 120, d: 2, h: 13, color: 0xf2ede2, kind: 'wall' },
  { x: 0, z: 59, w: 120, d: 2, h: 13, color: 0xf2ede2, kind: 'wall' },
  { x: -59, z: 0, w: 2, d: 120, h: 13, color: 0xf2ede2, kind: 'wall' },
  { x: 59, z: 0, w: 2, d: 120, h: 13, color: 0xf2ede2, kind: 'wall' },
  // 1F 展示ケース（大理石の台座）
  { x: -30, z: -8, w: 8, d: 3, h: 1.7, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: 24, z: -12, w: 8, d: 3, h: 1.7, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: -6, z: 18, w: 3, d: 9, h: 1.7, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: 34, z: 16, w: 3, d: 9, h: 1.7, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: -40, z: 20, w: 6, d: 6, h: 1.7, color: 0xf7f2e6, kind: 'case', levels: [0] },
  // 大階段の手すり台（1F 側の装飾）
  { x: -30, z: -26, w: 10, d: 1.2, h: 1.1, color: 0xe8dfcd, kind: 'ledge', levels: [0] },
  // 1F の追加展示（ひろいホールが寂しくならないように）
  { x: -18, z: -22, w: 6, d: 2.6, h: 1.5, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: 12, z: 6, w: 6, d: 2.6, h: 1.5, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: -46, z: 34, w: 2.6, d: 7, h: 1.5, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: 40, z: -34, w: 7, d: 2.6, h: 1.5, color: 0xf7f2e6, kind: 'case', levels: [0] },
  { x: 0, z: -30, w: 3.2, d: 3.2, h: 1.2, color: 0xe9e1cf, kind: 'ledge', levels: [0] },
  // 柱（1F〜2F を貫く）
  { x: 10, z: -30, w: 2, d: 2, h: 12, color: 0xf7f2e6, kind: 'column' },
  { x: -46, z: -6, w: 2, d: 2, h: 12, color: 0xf7f2e6, kind: 'column' },
  // 2F 展示ケース（回廊の上だけに置く）
  { x: 0, z: -48, w: 8, d: 3, h: 1.6, color: 0xfbf7ee, kind: 'case', levels: [1] },
  { x: -20, z: -48, w: 8, d: 3, h: 1.6, color: 0xfbf7ee, kind: 'case', levels: [1] },
  { x: 48, z: 8, w: 3, d: 8, h: 1.6, color: 0xfbf7ee, kind: 'case', levels: [1] },
  { x: 48, z: -20, w: 3, d: 8, h: 1.6, color: 0xfbf7ee, kind: 'case', levels: [1] },
];

export const MUSEUM = Object.freeze({
  id: 'museum',
  bounds: MUSEUM_BOUNDS,
  roads: [
    // 大理石の床の飾り（通路）
    { x: 0, z: 0, w: 34, d: 120 },
    { x: 0, z: 0, w: 120, d: 30 },
  ],
  obstacles: MUSEUM_OBSTACLES,
  jail: MUSEUM_JAIL,
  jailDoor: { x: -46, z: 39.6 },
  jailWalls: jailWallsFor(MUSEUM_JAIL),
  jailSlots: jailSlotsFor(MUSEUM_JAIL),
  gate: MUSEUM_GATE,
  spawn: {
    cop: { x: -30, z: 30, r: 4.5 },
    thief: { x: 30, z: -24, r: 5.5 },
  },
  treasureSpots: [
    { x: -30, z: -18, name: '1F 大階段の下', nameEn: 'under the grand stairs' },
    { x: 6, z: -12, name: '1F 大理石ホール', nameEn: 'the marble hall' },
    { x: 20, z: 24, name: '1F 南ホール', nameEn: 'the south hall' },
    { x: -46, z: 12, name: '1F 西の展示室', nameEn: 'the west gallery (1F)' },
    { x: 40, z: 4, name: '1F 東の展示室', nameEn: 'the east gallery (1F)' },
    { x: 0, z: 38, name: '1F 入口ホール', nameEn: 'the entrance hall' },
    { x: -8, z: -48, name: '2F 北の回廊', nameEn: 'the north gallery (2F)', y: H2 },
    { x: 48, z: 0, name: '2F 東の回廊', nameEn: 'the east gallery (2F)', y: H2 },
    { x: 30, z: -44, name: '2F 北東の角', nameEn: 'the NE corner (2F)', y: H2 },
    { x: -30, z: 32, name: '1F 大階段の上り口', nameEn: 'the stair foot' },
  ],
  bushes: [
    { x: -18, z: 34, r: 2.2 },
    { x: 14, z: -34, r: 2.2 },
    { x: -52, z: -30, r: 2.2 },
    { x: 52, z: 30, r: 2.2 },
    { x: -6, z: 4, r: 2.2 },
    { x: 26, z: -32, r: 2.2 },
    { x: 4, z: 46, r: 2.2 },
    { x: -40, z: -46, r: 2.2 },
  ],
  ponds: [],
  trees: [],
  landmarks: [
    { id: 'stairs', label: 'STAIRS', x: -30, z: -34 },
    { id: 'gallery2f', label: '2F', x: 0, z: -48 },
    { id: 'jail', label: 'SECURITY', x: -46, z: 48 },
    { id: 'gate', label: 'EXIT', x: 22, z: 54 },
  ],
  patrol: [
    { x: 0, z: -20 },
    { x: 20, z: 0 },
    { x: -20, z: 0 },
    { x: 0, z: 20 },
    { x: -50, z: 0 },
    { x: 52, z: 0 },
    { x: 0, z: 44 },
    { x: -46, z: 30 },
  ],
  high: [
    // 2F 北の回廊
    { x: -8, z: -48, w: 96, d: 16, y: H2 },
    // 2F 東の回廊
    { x: 48, z: 0, w: 16, d: 80, y: H2 },
  ],
  ramps: [
    // 大階段（西：1F z=-26 から 2F 北回廊 z=-40 へ）
    { x: -30, z: -33, w: 10, d: 14, y0: 0, y1: H2, axis: 'z', dir: -1 },
    // 東の階段（1F x=30 から 2F 東回廊 x=40 へ）
    { x: 35, z: 30, w: 10, d: 8, y0: 0, y1: H2, axis: 'x', dir: 1 },
  ],
  zones: [],
  lasers: [
    { x1: -24, z1: -6, x2: 16, z2: -6, period: 4.5, on: 2.6, phase: 0 },
    { x1: -20, z1: 10, x2: 22, z2: 10, period: 4.5, on: 2.6, phase: 2.2 },
    { x1: -4, z1: -34, x2: -4, z2: 8, period: 5.0, on: 2.8, phase: 1.1 },
    { x1: 18, z1: 26, x2: 44, z2: 26, period: 5.0, on: 2.8, phase: 3.2 },
  ],
  props: [
    { kind: 'spotlight', x: -8, z: -48 },
    { kind: 'spotlight', x: 48, z: 0 },
  ],
  theme: {
    decor: 'museum',
    sky: ['#1d1a2a', '#26223a', '#2f2a48', '#3a3355', '#231f35'],
    fog: 0x2a2440,
    fogNear: 70,
    fogFar: 190,
    ground: 0xe9e2d4,
    road: 0xf7f2e6,
    curb: 0xd8cdb8,
    hedge: 0x6b7f6a,
    ambient: 0xffe9c8,
    sun: 0xfff2d8,
    sunIntensity: 1.0,
    hemi: 0.85,
    bodyMul: 1,
    platform: 0xf3ecdd,
    water: 0x6fa8b8,
  },
  gimmick: {
    lasers: true,
    twoStory: true,
  },
});

export const JAIL_SLOTS = MAP.jailSlots;

export const STAGE_MAPS = Object.freeze({
  city: MAP,
  night: NIGHT,
  beach: BEACH,
  snow: SNOW,
  museum: MUSEUM,
});

/** ステージIDからマップを返す（不明なら昼の街） */
export function mapFor(stageId) {
  return STAGE_MAPS[stageId] || MAP;
}
