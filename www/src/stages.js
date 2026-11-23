// DOROKEI ステージ台帳（Build 8）
//
// 5つのステージを、無料（昼の街）と PRO（夜・海辺・雪・博物館）に分ける。
// マップの中身（建物・高所・仕掛け）は stagemaps.js が持ち、ここは
// タイトル画面に出す名前・説明・解放条件だけを持つ。
//
// ステージを増やすときは、ここに1件足し、stagemaps.js の STAGE_MAPS に
// 同じ id のマップを足す。Game({ stage: '<id>' }) がそのマップを読む。

export const FREE_STAGE = 'city';
export const PRO_PRODUCT_ID = 'jp.signlink.Dorokei.pro';
export const PRO_FALLBACK_PRICE = '¥300';

export const STAGES = Object.freeze([
  {
    id: 'city',
    name: 'Day City',
    nameJa: '昼の街',
    nameEn: 'Day City',
    emoji: '🏙️',
    pro: false,
    available: true,
    tagline: '基本の街',
    taglineEn: 'The classic city',
    desc: '150m×150mの広い街。銀行・宝石店・駅・公園・牢屋・脱出ゲート。',
    descEn: 'A wide 150m × 150m city: bank, jewelry, station, park, jail and the escape gate.',
    gimmick: 'まずはここから',
    gimmickEn: 'Start here',
  },
  {
    id: 'night',
    name: 'Night City',
    nameJa: '夜の街',
    nameEn: 'Night City',
    emoji: '🌃',
    pro: true,
    available: true,
    tagline: '歩道橋と停電',
    taglineEn: 'Footbridge & blackout',
    desc: '街灯とネオンの夜。歩道橋の上と下で追いかけっこ。45秒ごとに停電が起き、警官の目が鈍る。',
    descEn: 'Neon night. Chase each other over and under the footbridge. A blackout hits every 45 seconds.',
    gimmick: '歩道橋の上⇄下／停電タイム',
    gimmickEn: 'Footbridge up & down / blackout',
  },
  {
    id: 'beach',
    name: 'Beach Resort',
    nameJa: '海辺のリゾート',
    nameEn: 'Beach Resort',
    emoji: '🏖️',
    pro: true,
    available: true,
    tagline: '砂浜と桟橋',
    taglineEn: 'Sand & pier',
    desc: '白い砂浜の島。砂の上は足が遅く、板張りの遊歩道と桟橋は速い。大きなリゾート機が頭上を横切る。',
    descEn: 'A white-sand island. Sand slows you down; the boardwalk and pier are fast. A resort plane crosses overhead.',
    gimmick: '砂で減速／飛行機の影',
    gimmickEn: 'Sand slows you / plane shadow',
  },
  {
    id: 'snow',
    name: 'Snow Town',
    nameJa: '雪の街',
    nameEn: 'Snow Town',
    emoji: '❄️',
    pro: true,
    available: true,
    tagline: '雪だるまと氷',
    taglineEn: 'Snowman & ice',
    desc: '雪の降る街。雪の上は少し滑り、凍った広場はもっと滑る。雪の街で隠れると雪だるまに化ける。',
    descEn: 'A snowy town with gentle sliding and a frozen plaza. Hide here and you turn into a snowman.',
    gimmick: '雪だるま変装／つるつる滑る',
    gimmickEn: 'Snowman disguise / slippery',
  },
  {
    id: 'museum',
    name: 'Two-Story Museum',
    nameJa: '2階建て博物館',
    nameEn: 'Two-Story Museum',
    emoji: '🏛️',
    pro: true,
    available: true,
    tagline: '大階段とレーザー',
    taglineEn: 'Stairs & lasers',
    desc: '大理石の1Fホールと、吹き抜けを見下ろす2F回廊。赤外線レーザーに触れると警報が鳴り、警官に位置が知れる。',
    descEn: 'A marble 2-story museum with a mezzanine. Touch a laser and the alarm reveals you to the cops.',
    gimmick: '1F⇄2Fの大階段／赤外線',
    gimmickEn: 'Grand stairs 1F⇄2F / lasers',
  },
]);

export const DEFAULT_STAGE = FREE_STAGE;

export function stageById(id) {
  return STAGES.find((s) => s.id === id) || null;
}

export function isStagePlayable(id) {
  const s = stageById(id);
  return !!(s && s.available);
}

/** PRO のステージか（昼の街だけが無料） */
export function isStagePro(id) {
  const s = stageById(id);
  return !!(s && s.pro);
}

/** そのステージを遊べる権利があるか（無料ステージは常に true） */
export function canPlayStage(entitled, id) {
  const s = stageById(id);
  if (!s || !s.available) return false;
  return !s.pro || entitled === true;
}

/** 無料で遊べるステージ */
export function playableStages() {
  return STAGES.filter((s) => s.available && !s.pro);
}

/** 選択できるステージ（PRO 未購入でも一覧には並ぶ） */
export function allStages() {
  return STAGES.filter((s) => s.available);
}
