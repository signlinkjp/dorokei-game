// DOROKEI — UI / ゲームループ（Build 11）
// 音（Web Audio）・言語・ステージ選択・設定／あそびかた／プライバシーのモーダル、
// スタッド街と三人称オービットカメラ、近接コンテキストボタン、
// 過半数ルールと行動目撃型スパイの発覚バナー、牢屋・拘束中の俯瞰カメラをまとめて面倒みる。
import { Game, ROLE, MAP, CFG, splitTeams, treasureCountFor, treasureRequiredFor, spyNameKey, spyDescKey } from './core.js';
import { World } from './render.js';
import { Minimap } from './minimap.js';
import { AudioEngine, pickSfx } from './audio.js';
import {
  STAGES,
  DEFAULT_STAGE,
  isStagePlayable,
  isStagePro,
  canPlayStage,
  PRO_PRODUCT_ID,
  PRO_FALLBACK_PRICE,
} from './stages.js';
import * as iap from './iap.js';
import { LANGS, DEFAULT_LANG, t, applyI18n } from './i18n.js';
import { CONTROLS, MOVE_SIDE, stickToMove, cameraRelativeMove } from './camera.js';

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const world = new World(canvas);
const minimap = new Minimap($('minimap'));

// ---- Build 4: 長押しのコピー・文字選択・iOS のメニューを無効化 -------------
// ゲーム画面（タイトル・HUD・ジョイスティック・アクションボタン）で長押ししても
// 「コピー / 翻訳 / 共有」が出ないようにする。入力欄だけは例外。
const TEXT_ENTRY = 'input, textarea, select, option, [contenteditable="true"]';
const isTextEntry = (el) => !!(el && el.closest && el.closest(TEXT_ENTRY));
for (const type of ['contextmenu', 'selectstart', 'dragstart', 'dblclick']) {
  document.addEventListener(
    type,
    (e) => {
      if (isTextEntry(e.target)) return;
      e.preventDefault();
    },
    { capture: true },
  );
}
// Safari が長押しで選択を始めてしまった場合の後始末
function dropStraySelection() {
  const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (!sel || !sel.rangeCount || sel.isCollapsed) return;
  const node = sel.anchorNode;
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  if (isTextEntry(el)) return;
  sel.removeAllRanges();
}
document.addEventListener('selectionchange', dropStraySelection);
window.addEventListener('touchend', () => setTimeout(dropStraySelection, 30), { passive: true });

const ui = {
  hud: $('hud'),
  title: $('title'),
  result: $('result'),
  timer: $('timerValue'),
  copCount: $('copCount'),
  thiefCount: $('thiefCount'),
  jailCount: $('jailCount'),
  lootCount: $('lootCount'),
  viewBtn: $('viewBtn'),
  soundBtn: $('soundBtn'),
  menuBtn: $('menuBtn'),
  roleCard: $('roleCard'),
  roleTag: $('roleTag'),
  roleText: $('roleText'),
  roleChip: $('roleChip'),
  eventFeed: $('eventFeed'),
  gauge: $('gauge'),
  gaugeLabel: $('gaugeLabel'),
  gaugeFill: $('gaugeFill'),
  spyAlert: $('spyAlert'),
  hideGauge: $('hideGauge'),
  hideLabel: $('hideLabel'),
  hideFill: $('hideFill'),
  spyNote: $('spyNote'),
  hiddenNote: $('hiddenNote'),
  treasureNotice: $('treasureNotice'),
  stick: $('stick'),
  knob: $('stickKnob'),
  touchPad: $('touchPad'),
  touchKnob: $('touchKnob'),
  controlPick: $('controlPick'),
  pauseControl: $('pauseControl'),
  pauseControlLabel: $('pauseControlLabel'),
  actionBtn: $('actionBtn'),
  startBtn: $('startBtn'),
  againBtn: $('againBtn'),
  homeBtn: $('homeBtn'),
  resultTitle: $('resultTitle'),
  resultReason: $('resultReason'),
  resultKicker: $('resultKicker'),
  resultStats: $('resultStats'),
  stageGrid: $('stageGrid'),
  stageNote: $('stageNote'),
  proModal: $('proModal'),
  proClose: $('proClose'),
  proBuy: $('proBuy'),
  proRestore: $('proRestore'),
  proMsg: $('proMsg'),
  proPrice: $('proPrice'),
  proStageList: $('proStageList'),
  modal: $('modal'),
  modalClose: $('modalClose'),
  langSelect: $('langSelect'),
  timePick: $('timePick'),
  soundPick: $('soundPick'),
  hintPick: $('hintPick'),
  pauseHint: $('pauseHint'),
  howtoBtn: $('howtoBtn'),
  settingsBtn: $('settingsBtn'),
  privacyBtn: $('privacyBtn'),
  privacyBtn2: $('privacyBtn2'),
  pause: $('pause'),
  pauseClose: $('pauseClose'),
  pauseResume: $('pauseResume'),
  pauseHome: $('pauseHome'),
  pauseHomeYes: $('pauseHomeYes'),
  pauseHomeNo: $('pauseHomeNo'),
  pauseConfirm: $('pauseConfirm'),
  pauseSound: $('pauseSound'),
  pauseHowto: $('pauseHowto'),
  pauseSettings: $('pauseSettings'),
  pauseRoleTag: $('pauseRoleTag'),
  pauseRoleMission: $('pauseRoleMission'),
  banner: $('spyBanner'),
  rulePick: $('rulePick'),
};

// ---- Build 9: 起動時のオープニング ---------------------------------------
// パトカーが右から左へ横断し、DOROKEI ロゴを中央に置いていく（約2.2秒）。
// 画面のどこかをタップすればすぐ閉じる（待たせない）。
// デモ・スクリーンショット（?demo=1 / ?chars=1）と ?splash=0 では最初から出さない。
const splashEl = $('splash');
let splashTimer = null;

function dismissSplash() {
  if (!splashEl || splashEl.dataset.done === '1') return false;
  splashEl.dataset.done = '1';
  splashEl.classList.add('out');
  if (splashTimer) clearTimeout(splashTimer);
  setTimeout(() => {
    splashEl.classList.add('hidden');
    splashEl.classList.remove('out');
  }, 340);
  return true;
}

function startSplash() {
  if (!splashEl) return;
  const q = new URLSearchParams(location.search);
  const skip = !!q.get('demo') || !!q.get('chars') || q.get('splash') === '0';
  if (skip) {
    splashEl.dataset.done = '1';
    splashEl.classList.add('hidden');
    return;
  }
  splashEl.addEventListener('pointerdown', dismissSplash, { passive: true });
  window.addEventListener(
    'keydown',
    (e) => {
      if (splashEl.dataset.done !== '1' && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) {
        dismissSplash();
      }
    },
    { passive: true },
  );
  // 最初の1フレームが描かれてから始める（重い3D初期化の間にアニメが終わってしまわないように、
  // CSS 側は .play が付くまで止めてある）
  const arm = () => {
    splashEl.classList.add('play');
    splashTimer = setTimeout(dismissSplash, 2100);
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(arm));
  } else {
    arm();
  }
}

// ---- 設定（端末内に保存） -------------------------------------------------
const STORE_KEY = 'dorokei.settings.v1';
const DEFAULTS = {
  sound: true,
  duration: 300,
  lang: DEFAULT_LANG,
  stage: DEFAULT_STAGE,
  players: 8,
  playerRole: 'auto',
  spyMode: 'both',
  playerSpy: 'random',
  // Build 6: スティック上の紫の説明バナー（役ヒント）を出すか。初期値は ON。
  spyHint: true,
  // Build 8: 操作方法（'stick' = 固定スティック / 'touch' = 画面タッチ）
  controlMode: 'stick',
  // Build 10: 泥棒の勝ち条件（'majority' = 過半数 / 'all' = 全部）
  treasureRule: 'majority',
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

const settings = loadSettings();
if (!CFG.durations.includes(Number(settings.duration))) settings.duration = DEFAULTS.duration;
if (!isStagePlayable(settings.stage)) settings.stage = DEFAULT_STAGE;
if (!LANGS.some((l) => l.id === settings.lang)) settings.lang = DEFAULT_LANG;
if (!CFG.playerOptions.includes(Number(settings.players))) settings.players = DEFAULTS.players;
if (settings.treasureRule !== 'all') settings.treasureRule = 'majority';

function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    /* 保存できない環境ではそのまま遊ぶ */
  }
}

const audio = new AudioEngine({ enabled: settings.sound !== false });

// ---- Build 5: 音が止まったまま戻らないバグの対策 -------------------------
// iOS は電話・Siri・画面収録・バックグラウンド復帰で AudioContext が
// suspended / interrupted のまま固まり、resume() を呼ばない限り二度と鳴らない。
// 操作のたび・前面に戻った時に必ず起こし、フレームごとに見張る。
// Build 12: 最初のタップで効果音の音源（assets/sfx）も読み込み始める。
// スプラッシュを飛ばすタップ→タイトルの START までに読み終わるので、
// 試合開始のゴングから音源で鳴る（読み終わる前は合成音が代わりに鳴る）。
let samplesRequested = false;
const wakeAudio = () => {
  audio.revive();
  if (!samplesRequested) {
    samplesRequested = true;
    audio.loadSamples();
  }
};
document.addEventListener('pointerdown', wakeAudio, { capture: true, passive: true });
document.addEventListener('touchend', wakeAudio, { capture: true, passive: true });
document.addEventListener('keydown', wakeAudio, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) wakeAudio();
});
window.addEventListener('pageshow', wakeAudio);
window.addEventListener('focus', wakeAudio);
window.addEventListener('resize', wakeAudio, { passive: true });

// Build 6: ホーム画面・他アプリから戻った時は、AudioContext の時計（currentTime）が
// 止まったままのことがある。running でも無音になるので、戻ったら測り直して
// 必要なら AudioContext ごと作り直す。
let hiddenSince = 0;
function onForeground() {
  if (document.hidden) return;
  const away = hiddenSince ? performance.now() - hiddenSince : 0;
  hiddenSince = 0;
  audio.resumeFromBackground();
  // 少し待ってもう一度見る（復帰直後は時計がまだ進んでいないことがある）
  if (away > 250) setTimeout(() => audio.resumeFromBackground(), 260);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenSince = performance.now();
  else onForeground();
});
window.addEventListener('pageshow', onForeground);
window.addEventListener('focus', onForeground);

let game = null;
// Build 8: DOROKEI PRO の権利（端末に保存した最後の答えから始める）
let proEntitled = iap.initialEntitlement();
let pendingStage = null;
let mode = 'title'; // title | playing | ended
let shownEvents = 0;
let eventTimer = 0;
let defectNotice = 0; // 寝返り直後のチップ表示（秒）
let treasureNoticeT = 0; // Build 7: 「お宝が移動した」案内の残り表示秒数
let paused = false; // MENU を開いている間はゲームを止める
let frozen = false; // ?chars=1 のキャラ撮影用に時計を止める

// ---- Build 7: まだ盗まれていないお宝の移動案内 -------------------------
// 30秒ごとに core がお宝を移し、'relocate' イベントを出す。
// 画面中央を塞がないよう、案内は左端の note-rail に金色の帯で出す（3.5秒で消える）。
function showTreasureNotice(e) {
  if (!ui.treasureNotice || !game) return;
  const spots = game.map.treasureSpots;
  const moved = (e.moves || [])[0];
  const spot = moved ? spots[moved.to] : null;
  const name = spot ? (lang() === 'ja' ? spot.name : spot.nameEn || spot.name) : '';
  const left = game.treasures.filter((t) => t.state === 'vault').length;
  const many = (e.count || 1) > 1;
  // 1個の時は移動先の地名を、まとめて動いた時は個数だけを出す（短く1行に収める）
  let text = many
    ? lang() === 'ja'
      ? `💎 お宝${e.count}個が移動（残り${left}個）`
      : `💎 ${e.count} treasures moved (${left} left)`
    : t('note.treasureMove', lang()).replace('{name}', name).replace('{n}', String(left));
  ui.treasureNotice.textContent = text;
  ui.treasureNotice.classList.remove('hidden');
  treasureNoticeT = 3.5;
}

function tickTreasureNotice(dt) {
  if (treasureNoticeT <= 0) return;
  treasureNoticeT = Math.max(0, treasureNoticeT - dt);
  if (treasureNoticeT === 0) ui.treasureNotice?.classList.add('hidden');
}

// ---- Build 10: スパイ発覚・寝返りの全体バナー -------------------------
let bannerT = 0;
function showBanner(text, kind = 'expose') {
  if (!ui.banner) return;
  ui.banner.textContent = text;
  ui.banner.className = `spy-banner ${kind}`;
  bannerT = 3.4;
}
function tickBanner(dt) {
  if (bannerT <= 0) return;
  bannerT = Math.max(0, bannerT - dt);
  if (bannerT === 0) ui.banner?.classList.add('hidden');
}

const showcase = new Game({ seed: 12, autoplay: true });
showcase.stepSeconds(24);
world.setGame(showcase);
world.setView('map');
world.snapCamera();

function formatTime(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---- 言語 -----------------------------------------------------------------
function lang() {
  return settings.lang;
}

function stageName(s) {
  return lang() === 'ja' ? s.nameJa || s.name : s.nameEn || s.name;
}

// ---- 自分の役とやるべきこと（Build 3） ------------------------------------
// 役目が変わるゲームなので、左上のカードに「役」＋「1行ミッション」を常に出し、
// 拘束→寝返りの瞬間もそのまま切り替わる。
const MISSION_KEY = {
  [ROLE.COP]: 'mission.cop',
  [ROLE.THIEF]: 'mission.thief',
  [ROLE.COP_SPY]: 'mission.copSpy',
  [ROLE.THIEF_SPY]: 'mission.thiefSpy',
};

function roleClass(role) {
  if (role === ROLE.COP) return 'cop';
  if (role === ROLE.THIEF) return 'thief';
  if (role === ROLE.COP_SPY) return 'spy-cop';
  if (role === ROLE.THIEF_SPY) return 'spy-thief';
  return 'cop';
}

function roleTagKey(p) {
  if (p.isSpy) return spyNameKey(p.role, game?.spyMode || settings.spyMode) || 'role.cop';
  return p.role === ROLE.COP ? 'role.cop' : 'role.thief';
}

function missionKeyOf(role) {
  return MISSION_KEY[role] || 'mission.cop';
}

/**
 * カードの中身を組み立てる。
 * state: free | jailed | detained
 * sig が変わった時だけ DOM を書き換える（毎フレームのチラつきを防ぐ）
 */
function roleCardView(p) {
  if (!p) return null;
  const teamWord = (team) => t(team === 'cop' ? 'team.cop' : 'team.thief', lang());
  if (p.state === 'detained') {
    const toTeam = p.looks === 'cop' ? 'cop' : 'thief';
    const secs = Math.max(0, Math.ceil(p.detainLeft || 0));
    return {
      cls: 'detained',
      tag: t('role.detainedTag', lang()),
      mission: t('role.detainedMission', lang())
        .replace('{n}', String(secs))
        .replace('{team}', teamWord(toTeam)),
      chip: t('role.detainedHint', lang()),
      sig: `detained|${secs}|${toTeam}`,
    };
  }
  if (p.state === 'jailed') {
    return {
      cls: 'detained',
      tag: t('hud.jail', lang()),
      mission: t('role.jailedMission', lang()),
      chip: t('role.detainedHint', lang()),
      sig: 'jailed',
    };
  }
  const isSpy = !!p.isSpy;
  const tag = t(roleTagKey(p), lang());
  const mission = t(missionKeyOf(p.role), lang());
  let chip = '';
  if (defectNotice > 0) chip = t('role.defectedChip', lang()).replace('{team}', teamWord(p.team));
  return { cls: roleClass(p.role), tag, mission, chip, sig: `${p.role}|${isSpy}|${chip}` };
}

let roleSig = '';
function refreshRoleCard(force = false) {
  if (!game) return;
  const p = game.player;
  const view = roleCardView(p);
  if (!view) return;
  if (!force && view.sig === roleSig) return;
  roleSig = view.sig;
  ui.roleCard.className = `role-card ${view.cls}`;
  ui.roleTag.textContent = view.tag;
  ui.roleText.textContent = view.mission;
  ui.roleChip.textContent = view.chip || '';
  ui.roleChip.classList.toggle('hidden', !view.chip);
  if (ui.pauseRoleTag) ui.pauseRoleTag.textContent = view.tag;
  if (ui.pauseRoleMission) ui.pauseRoleMission.textContent = view.mission;
}

function spyNoteFor(p) {
  const mode = game?.spyMode || settings.spyMode;
  const key = spyDescKey(p.role, mode);
  return key ? t(key, lang()) : '';
}

function buildLangSelect() {
  ui.langSelect.innerHTML = '';
  for (const l of LANGS) {
    const o = document.createElement('option');
    o.value = l.id;
    o.textContent = l.label;
    ui.langSelect.appendChild(o);
  }
  ui.langSelect.value = settings.lang;
}

function renderStageCards() {
  ui.stageGrid.innerHTML = '';
  for (const s of STAGES) {
    const unlocked = canPlayStage(proEntitled, s.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `stage-card${s.available ? '' : ' coming'}${settings.stage === s.id ? ' active' : ''}${unlocked ? '' : ' locked'}${s.pro && proEntitled ? ' pro-open' : ''}`;
    b.dataset.stage = s.id;
    b.dataset.locked = unlocked ? '0' : '1';
    const sub = s.available
      ? lang() === 'ja'
        ? s.gimmick || s.tagline
        : s.gimmickEn || s.taglineEn
      : t('stage.comingSoon', lang());
    const emoji = document.createElement('span');
    emoji.className = 'stage-emoji';
    emoji.textContent = s.emoji;
    const bName = document.createElement('b');
    bName.textContent = stageName(s);
    const bSub = document.createElement('small');
    bSub.textContent = sub;
    b.append(emoji, bName, bSub);
    if (s.pro) {
      const badge = document.createElement('span');
      badge.className = 'lock-badge';
      badge.textContent = unlocked ? 'PRO' : '🔒 PRO';
      b.appendChild(badge);
    }
    b.title = lang() === 'ja' ? s.desc : s.descEn;
    ui.stageGrid.appendChild(b);
  }
  renderSizeNote();
}

/** Build 4: 選んだ人数と、そのときの警察・泥棒の内訳を表示する */
function renderSizeNote() {
  const note = $('sizeNote');
  if (!note) return;
  const n = Number(settings.players) || DEFAULTS.players;
  const s = splitTeams(n);
  const loot = treasureCountFor(n);
  note.classList.remove('hidden');
  note.textContent = t('players.note', lang())
    .replace('{n}', String(s.total))
    .replace('{cops}', String(s.cops))
    .replace('{thieves}', String(s.thieves))
    .replace('{loot}', String(loot));
  syncSeg('sizePick', 'size', n);
  // お宝の数に合わせて、ルール説明とあそびかたの表示も合わせる
  const rule = $('ruleThief');
  if (rule) rule.textContent = t('rule.thief', lang());
  const goal = $('lootGoal');
  if (goal) {
    const need = treasureRequiredFor(loot, settings.treasureRule === 'all' ? 'all' : 'majority');
    goal.textContent = `${need}/${loot}`;
  }
}

function setLang(id) {
  settings.lang = LANGS.some((l) => l.id === id) ? id : DEFAULT_LANG;
  saveSettings();
  applyI18n(document, settings.lang);
  if (ui.langSelect.value !== settings.lang) ui.langSelect.value = settings.lang;
  renderStageCards();
  syncDynamicLabels();
}

function syncDynamicLabels() {
  ui.viewBtn.textContent = world.view === 'follow' ? t('hud.map', lang()) : t('hud.follow', lang());
  ui.soundBtn.textContent = audio.enabled ? '🔊' : '🔇';
  ui.soundBtn.setAttribute('aria-pressed', String(audio.enabled));
  ui.hiddenNote.textContent =
    lang() === 'ja'
      ? '物陰に隠れている（動くと出る・最大5秒）'
      : 'Hidden — move to come out (up to 5s)';
  if (game) {
    roleSig = '';
    refreshRoleCard(true);
  }
  // ボタンの文言キャッシュを捨てて次のフレームで作り直す
  delete ui.actionBtn.dataset.label;
}

// ---- あそびかた／設定／プライバシーのモーダル -----------------------------
function openModal(name) {
  ui.modal.classList.remove('hidden');
  for (const panel of ui.modal.querySelectorAll('.panel')) {
    panel.classList.toggle('active', panel.dataset.panel === name);
  }
  applyI18n(ui.modal, settings.lang);
  audio.play('tap');
}

function closeModal() {
  ui.modal.classList.add('hidden');
  // Build 12: 閉じる音（効果音ラボのキャンセル音。読めない環境では合成音）
  audio.play('cancel');
}
// ---- Build 8: DOROKEI PRO（ステージの解放） -------------------------------
let proPriceLabel = PRO_FALLBACK_PRICE;

function proSetMsg(text, ok = false) {
  if (!ui.proMsg) return;
  ui.proMsg.textContent = text || '';
  ui.proMsg.className = `pro-msg${ok ? ' ok' : ''}`;
}

function fillProStageList() {
  if (!ui.proStageList) return;
  ui.proStageList.innerHTML = '';
  for (const st of STAGES.filter((x) => x.pro)) {
    const li = document.createElement('li');
    const em = document.createElement('span');
    em.textContent = st.emoji;
    const nm = document.createElement('b');
    nm.textContent = stageName(st);
    const tag = document.createElement('small');
    tag.textContent = lang() === 'ja' ? st.tagline : st.taglineEn;
    li.append(em, nm, tag);
    ui.proStageList.appendChild(li);
  }
}

function openProModal(stageId = null) {
  pendingStage = stageId || (isStagePro(settings.stage) ? settings.stage : null);
  fillProStageList();
  ui.proPrice.textContent = proPriceLabel;
  proSetMsg('');
  ui.proModal.classList.remove('hidden');
  applyI18n(ui.proModal, lang());
  audio.play('tap');
  // 価格は StoreKit の表示価格が正（取れなければ ¥300）
  iap.loadPrice().then((p) => {
    if (p && p.price) {
      proPriceLabel = p.price;
      ui.proPrice.textContent = p.price;
    }
  });
}

function closeProModal() {
  ui.proModal.classList.add('hidden');
  proSetMsg('');
}

/** 購入できたら、開こうとしていた街を選んでタイトルに戻す */
function unlockPro() {
  proEntitled = true;
  renderStageCards();
  if (pendingStage && canPlayStage(true, pendingStage)) {
    settings.stage = pendingStage;
    saveSettings();
    renderStageCards();
  }
}

async function doPurchase() {
  ui.proBuy.disabled = true;
  proSetMsg(t('pro.busy', lang()));
  const r = await iap.purchase();
  ui.proBuy.disabled = false;
  if (r.status === 'success') {
    unlockPro();
    proSetMsg(t('pro.success', lang()), true);
    audio.play('win');
    setTimeout(() => closeProModal(), 1400);
    return;
  }
  if (r.status === 'preview') {
    unlockPro();
    proSetMsg(t('pro.preview', lang()), true);
    audio.play('win');
    setTimeout(() => closeProModal(), 1400);
    return;
  }
  if (r.status === 'cancelled') {
    proSetMsg('');
    return;
  }
  if (r.status === 'pending') {
    proSetMsg(t('pro.pending', lang()));

    return;
  }
  if (r.status === 'unavailable') {
    proSetMsg(t('pro.unavailable', lang()));
    return;
  }
  proSetMsg(`${t('pro.failed', lang())} ${iap.diagnostic()}`.trim());
}

async function doRestore() {
  ui.proRestore.disabled = true;
  proSetMsg(t('pro.busy', lang()));
  const r = await iap.restore();
  ui.proRestore.disabled = false;
  if (r.status === 'restored') {
    unlockPro();
    proSetMsg(t('pro.restored', lang()), true);
    audio.play('win');
    setTimeout(() => closeProModal(), 1400);
  } else if (r.status === 'preview') {
    unlockPro();
    proSetMsg(t('pro.preview', lang()), true);
    setTimeout(() => closeProModal(), 1400);
  } else if (r.status === 'nothing') {
    proSetMsg(t('pro.nothing', lang()));
  } else if (r.status === 'unavailable') {
    proSetMsg(t('pro.unavailable', lang()));
  } else {
    proSetMsg(`${t('pro.failed', lang())} ${iap.diagnostic()}`.trim());
  }
}

if (ui.proClose) ui.proClose.addEventListener('click', closeProModal);
if (ui.proModal) {
  ui.proModal.addEventListener('click', (e) => {
    if (e.target === ui.proModal) closeProModal();
  });
}
if (ui.proBuy) ui.proBuy.addEventListener('click', doPurchase);
if (ui.proRestore) ui.proRestore.addEventListener('click', doRestore);

// ---- サウンド -------------------------------------------------------------
function setSound(on) {
  settings.sound = !!on;
  audio.setEnabled(settings.sound);
  saveSettings();
  syncSoundActive();
  syncDynamicLabels();
  if (settings.sound) {
    audio.unlock();
    audio.play('tap');
    if (mode === 'playing' && !frozen) audio.startMusic();
  }
}

function syncSoundActive() {
  for (const b of ui.soundPick.querySelectorAll('.seg-btn')) {
    b.classList.toggle('active', (b.dataset.sound === 'on') === !!settings.sound);
  }
}

// ---- Build 6: 役ヒント（紫の説明バナー）の表示 ON/OFF ----------------------
function spyHintOn() {
  return settings.spyHint !== false;
}

function applySpyHint() {
  syncSeg('hintPick', 'hint', spyHintOn() ? 'on' : 'off');
  if (ui.pauseHint) {
    const label = ui.pauseHint.querySelector('span');
    const text = t('menu.spyHint', lang());
    const state = spyHintOn() ? t('settings.soundOn', lang()) : t('settings.soundOff', lang());
    if (label) label.textContent = `${text} ${state}`;
  }
  if (!game) return;
  const p = game.player;
  if (p) ui.spyNote.classList.toggle('hidden', !(p.isSpy && spyHintOn()));
}

function setSpyHint(on) {
  settings.spyHint = !!on;
  saveSettings();
  applySpyHint();
  audio.play('tap');
}

// ---- 設定UI ---------------------------------------------------------------
function bindSeg(id, key, attr, after) {
  const box = $(id);
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    for (const b of box.querySelectorAll('.seg-btn')) b.classList.remove('active');
    btn.classList.add('active');
    settings[key] = btn.dataset[attr];
    saveSettings();
    audio.play('tap');
    after?.(settings[key]);
  });
}

function syncSeg(id, attr, value) {
  const box = $(id);
  if (!box) return;
  for (const b of box.querySelectorAll('.seg-btn')) {
    b.classList.toggle('active', String(b.dataset[attr]) === String(value));
  }
}

bindSeg('rolePick', 'playerRole', 'role');
bindSeg('sizePick', 'players', 'size', (v) => {
  settings.players = Number(v) || DEFAULTS.players;
  saveSettings();
  renderSizeNote();
});
bindSeg('spyPick', 'spyMode', 'spy');
bindSeg('selfSpyPick', 'playerSpy', 'self');
bindSeg('timePick', 'duration', 'duration', (v) => {
  settings.duration = Number(v) || DEFAULTS.duration;
  saveSettings();
});
ui.timePick.addEventListener('click', () => {
  settings.duration = Number(settings.duration);
  saveSettings();
});

ui.soundPick.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  setSound(btn.dataset.sound === 'on');
});

// Build 6: タイトル設定の「役ヒント表示」
if (ui.hintPick) {
  ui.hintPick.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    setSpyHint(btn.dataset.hint === 'on');
  });
}

ui.langSelect.addEventListener('change', () => {
  setLang(ui.langSelect.value);
  audio.play('tap');
});

ui.stageGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.stage-card');
  if (!btn) return;
  const stage = STAGES.find((s) => s.id === btn.dataset.stage);
  if (!stage) return;
  audio.play('tap');
  if (!stage.available) {
    ui.stageNote.classList.remove('hidden');
    ui.stageNote.textContent = `🏛️ ${stageName(stage)} — ${t('stage.comingSoonNote', lang())}`;
    return;
  }
  // Build 8: PRO の街は、購入するまでロック。押すと PRO のシートを開く
  if (!canPlayStage(proEntitled, stage.id)) {
    openProModal(stage.id);
    return;
  }
  settings.stage = stage.id;
  saveSettings();
  ui.stageNote.classList.add('hidden');
  renderStageCards();
});

ui.howtoBtn.addEventListener('click', () => openModal('howto'));
ui.settingsBtn.addEventListener('click', () => openModal('settings'));
ui.privacyBtn.addEventListener('click', () => openModal('privacy'));
ui.privacyBtn2.addEventListener('click', () => openModal('privacy'));
ui.modalClose.addEventListener('click', closeModal);
ui.modal.addEventListener('click', (e) => {
  if (e.target === ui.modal) closeModal();
  if (e.target.closest('[data-close]')) closeModal();
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (!ui.pause.classList.contains('hidden')) closePause();
    else if (ui.proModal && !ui.proModal.classList.contains('hidden')) closeProModal();
    else if (!ui.modal.classList.contains('hidden')) closeModal();
  }
});

// ---- ゲームの開始・終了 ---------------------------------------------------
function startGame(opts = {}) {
  const params = new URLSearchParams(location.search);
  const stageId = opts.stage ?? settings.stage;
  // Build 8: ロックされた PRO の街では始めない（PRO のシートを出す）
  if (!canPlayStage(proEntitled, stageId)) {
    openProModal(stageId);
    return;
  }
  game = new Game({
    seed: opts.seed ?? Number(params.get('seed') || Math.floor(Math.random() * 99999)),
    players: opts.players ?? Number(settings.players) ?? DEFAULTS.players,
    playerRole: opts.playerRole ?? settings.playerRole,
    spyMode: opts.spyMode ?? settings.spyMode,
    playerSpy: opts.playerSpy ?? settings.playerSpy,
    stage: stageId,
    treasureRule: settings.treasureRule === 'all' ? 'all' : 'majority',
    cfg: { duration: opts.duration ?? Number(settings.duration) ?? CFG.duration },
    autoplay: opts.autoplay ?? false,
  });
  shownEvents = 0;
  ui.eventFeed.innerHTML = '';
  defectNotice = 0;
  // Build 7: 前の試合のお宝移動の案内を残さない
  treasureNoticeT = 0;
  ui.treasureNotice?.classList.add('hidden');
  bannerT = 0;
  ui.banner?.classList.add('hidden');
  frozen = false;

  const p = game.player;
  roleSig = '';
  refreshRoleCard(true);
  ui.spyNote.classList.toggle('hidden', !(p.isSpy && spyHintOn()));
  if (p.isSpy) ui.spyNote.textContent = spyNoteFor(p);
  ui.hiddenNote.classList.add('hidden');

  // Build 8: 選んだステージの地形・明かり・ミニマップに切り替える
  world.loadStage(game.map);
  minimap.setStage(game.map);
  world.setGame(game);
  world.setView(opts.view || 'follow');
  world.resetMatchCamera(game.player);

  if (opts.warp) game.stepSeconds(opts.warp);

  ui.title.classList.add('hidden');
  ui.result.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  mode = 'playing';
  ui.startBtn.blur();
  minimap.draw(game);

  // 最初のタップで音を解錠してから、開始音とBGM
  audio.unlock();
  audio.play('start');
  audio.startMusic();
  syncDynamicLabels();
}

function endGame() {
  mode = 'ended';
  audio.stopMusic();
  const copsWin = game.winner === 'cops';
  const playerTeam = game.player?.team;
  const youWin = playerTeam ? (copsWin ? 'cop' : 'thief') === playerTeam : copsWin;
  ui.resultTitle.textContent =
    lang() === 'ja'
      ? copsWin
        ? '警察陣営の勝利'
        : '泥棒陣営の勝利'
      : copsWin
        ? 'Cops win'
        : 'Thieves win';
  ui.resultTitle.className = `result-title ${copsWin ? 'cops' : 'thieves'}`;
  ui.resultKicker.textContent = game.reason.includes('時間切れ') ? 'TIME UP' : 'GAME SET';
  ui.resultReason.textContent = game.reason;
  const s = game.stats;
  const cells = [
    [s.arrests, t('stat.arrests', lang())],
    [`${game.securedCount}/${game.cfg.treasureRequired}`, t('stat.secured', lang())],
    [s.rescues + s.unlocks, t('stat.rescue', lang())],
    [s.returns, t('stat.returns', lang())],
    [s.exposures, t('stat.exposed', lang())],
    [s.hides, t('stat.hides', lang())],
    [s.searches, t('stat.searches', lang())],
  ];
  ui.resultStats.innerHTML = cells
    .map(([v, l]) => `<div class="stat"><b>${v}</b><small>${l}</small></div>`)
    .join('');
  ui.result.classList.remove('hidden');
  ui.result.dataset.youWin = String(youWin);
}

function returnToTitle() {
  mode = 'title';
  paused = false;
  audio.stopMusic();
  ui.pause.classList.add('hidden');
  ui.result.classList.add('hidden');
  ui.title.classList.remove('hidden');
  ui.hud.classList.add('hidden');
  world.setGame(showcase);
  world.setView('map');
  world.snapCamera();
}

// ---- プレイ中の MENU -------------------------------------------------------
function openPause() {
  if (mode !== 'playing') return;
  paused = true;
  resetTouch();
  ui.pauseConfirm.classList.add('hidden');
  applyI18n(ui.pause, settings.lang);
  ui.pauseSound.textContent = `${audio.enabled ? '🔊' : '🔇'} ${t('menu.sound', lang())}`;
  applySpyHint();
  refreshRoleCard(true);
  ui.pause.classList.remove('hidden');
  audio.play('tap');
}

function closePause() {
  paused = false;
  ui.pause.classList.add('hidden');
}

ui.menuBtn.addEventListener('click', openPause);
ui.pauseClose.addEventListener('click', closePause);
ui.pauseResume.addEventListener('click', () => {
  // Build 12: 「つづける」は決定音
  audio.play('decide');
  closePause();
});
ui.pause.addEventListener('click', (e) => {
  if (e.target === ui.pause) closePause();
});
ui.pauseHome.addEventListener('click', () => {
  audio.play('tap');
  ui.pauseConfirm.classList.remove('hidden');
});
ui.pauseHomeNo.addEventListener('click', () => {
  audio.play('tap');
  ui.pauseConfirm.classList.add('hidden');
});
ui.pauseHomeYes.addEventListener('click', () => {
  audio.play('tap');
  returnToTitle();
});
ui.pauseSound.addEventListener('click', () => {
  setSound(!settings.sound);
  ui.pauseSound.textContent = `${audio.enabled ? '🔊' : '🔇'} ${t('menu.sound', lang())}`;
});
// Build 6: プレイ中 MENU からも役ヒント（紫の説明バナー）を切り替えられる
if (ui.pauseHint) {
  ui.pauseHint.addEventListener('click', () => setSpyHint(!spyHintOn()));
}
ui.pauseHowto.addEventListener('click', () => openModal('howto'));
ui.pauseSettings.addEventListener('click', () => openModal('settings'));

ui.startBtn.addEventListener('click', () => {
  audio.unlock();
  audio.play('tap');
  startGame();
});
ui.againBtn.addEventListener('click', () => startGame());
ui.homeBtn.addEventListener('click', () => returnToTitle());

ui.viewBtn.addEventListener('click', () => {
  const v = world.toggleView();
  ui.viewBtn.textContent = v === 'follow' ? t('hud.map', lang()) : t('hud.follow', lang());
  audio.play('tap');
});

ui.soundBtn.addEventListener('click', () => setSound(!settings.sound));

// ---- 入力 -----------------------------------------------------------------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Space') game?.setAction(true);
  if (e.code === 'KeyV') ui.viewBtn.click();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Space') game?.setAction(false);
});

let stickPointer = null;
let stickVec = { x: 0, z: 0 };
// Build 11: スティックの遊び・倒し幅は ICE WOLF と同じ（camera.js の CONTROLS）
const STICK_MAX = CONTROLS.stickRadius;
const PAN_SPEED = 34; // 牢屋ビューのパン速度（m/秒）

/** 牢屋・拘束中はキャラを動かさず、スティックで俯瞰カメラだけを動かす */
function cameraOnlyMode() {
  const p = game?.player;
  return !!p && (p.state === 'jailed' || p.state === 'detained');
}

/**
 * Build 11: 画面の移動量（右が +x、下が +z）を、カメラ基準の世界方向にして渡す。
 * 「画面の上」はいつでも画面の奥へ歩く（ICE WOLF と同じ操作感）。
 */
function applyPlayerMove(mx, mz) {
  if (cameraOnlyMode()) return;
  if (!mx && !mz) {
    game?.setPlayerMove(0, 0);
    return;
  }
  const w = cameraRelativeMove(mx, mz, world.camYaw);
  game?.setPlayerMove(w.x, w.z);
}

function stickMove(e) {
  const rect = ui.stick.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const len = Math.hypot(dx, dy);
  if (len > STICK_MAX) {
    dx = (dx / len) * STICK_MAX;
    dy = (dy / len) * STICK_MAX;
  }
  ui.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  const m = stickToMove(dx, dy, STICK_MAX);
  stickVec = { x: m.x, z: m.y };
  applyPlayerMove(m.x, m.y);
}
function stickReset() {
  stickPointer = null;
  stickVec = { x: 0, z: 0 };
  ui.knob.style.transform = 'translate(0px, 0px)';
  applyPlayerMove(0, 0);
}
ui.stick.addEventListener('pointerdown', (e) => {
  audio.unlock();
  stickPointer = e.pointerId;
  ui.stick.setPointerCapture(e.pointerId);
  stickMove(e);
});
ui.stick.addEventListener('pointermove', (e) => {
  if (e.pointerId === stickPointer) stickMove(e);
});
ui.stick.addEventListener('pointerup', stickReset);
ui.stick.addEventListener('pointercancel', stickReset);

// ---- Build 11: 右ドラッグで三人称カメラを回す（ICE WOLF と同じ）----------
// 画面の右 55% が見回し、左 45% が移動。固定スティックでも左半分の空振りは
// 何もしない（ICE WOLF と同じ手触り）。3px 以上動いてから回り始める。
let camPointer = null;
let camLast = { x: 0, y: 0 };
let camMoved = 0;
window.addEventListener(
  'pointerdown',
  (e) => {
    if (mode !== 'playing' || paused) return;
    if (isControlTarget(e.target)) return;
    if (e.clientX < window.innerWidth * MOVE_SIDE) return;
    if (camPointer !== null) return;
    camPointer = e.pointerId;
    camLast = { x: e.clientX, y: e.clientY };
    camMoved = 0;
  },
  { passive: true },
);
window.addEventListener(
  'pointermove',
  (e) => {
    if (e.pointerId !== camPointer) return;
    const dx = e.clientX - camLast.x;
    const dy = e.clientY - camLast.y;
    camLast = { x: e.clientX, y: e.clientY };
    camMoved += Math.abs(dx) + Math.abs(dy);
    if (camMoved < CONTROLS.lookSlop) return;
    world.orbit(dx, dy);
  },
  { passive: true },
);
const camRelease = (e) => {
  if (e.pointerId === camPointer) camPointer = null;
};
window.addEventListener('pointerup', camRelease, { passive: true });
window.addEventListener('pointercancel', camRelease, { passive: true });

// ---- Build 8/11: 操作方法（画面タッチ／固定スティック） ------------------
// 「画面タッチ」では、画面の左 45% を押して、その場所を基準にドラッグした
// 方向へ移動する（ICE WOLF と同じ浮動スティック）。押した場所にスティックが出る。
let touchPointer = null;
let touchVec = { x: 0, z: 0 };

function touchIndicator(show, anchorX = 0, anchorY = 0, kx = 0, ky = 0) {
  if (!ui.touchPad) return;
  ui.touchPad.classList.toggle('hidden', !show);
  if (!show) return;
  ui.touchPad.style.left = `${anchorX}px`;
  ui.touchPad.style.top = `${anchorY}px`;
  ui.touchKnob.style.transform = `translate(${kx * STICK_MAX}px, ${ky * STICK_MAX}px)`;
}

function resetTouch() {
  touchPointer = null;
  touchVec = { x: 0, z: 0 };
  touchIndicator(false);
  if (mode === 'playing' && !cameraOnlyMode() && stickPointer === null) game?.setPlayerMove(0, 0);
}

function isControlTarget(el) {
  return !!(
    el &&
    el.closest &&
    el.closest(
      'button, a, select, option, input, textarea, [contenteditable="true"], .stick, .modal, .radar, .hud-card, .event-feed, .note-rail, .gauge, .hide-gauge, .role-card, .touch-pad, .pause',
    )
  );
}

function touchDrag(e) {
  if (e.pointerId !== touchPointer) return;
  const dx = e.clientX - touchAnchor.x;
  const dy = e.clientY - touchAnchor.y;
  // ICE WOLF と同じ 48px 半径・16% の遊び・立ち上がり付き
  const m = stickToMove(dx, dy, STICK_MAX);
  touchVec = { x: m.x, z: m.y };
  touchIndicator(true, touchAnchor.x, touchAnchor.y, m.nx, m.ny);
  applyPlayerMove(m.x, m.y);
}

let touchAnchor = { x: 0, y: 0 };

document.addEventListener(
  'pointerdown',
  (e) => {
    if (settings.controlMode !== 'touch') return;
    if (mode !== 'playing' || paused) return;
    if (isControlTarget(e.target)) return;
    // Build 11: 画面の右 55% はカメラ回転に譲る（左 45% が移動ドラッグ）
    if (e.clientX > window.innerWidth * MOVE_SIDE) return;
    audio.unlock();
    touchPointer = e.pointerId;
    touchAnchor = { x: e.clientX, y: e.clientY };
    touchVec = { x: 0, z: 0 };
    touchIndicator(true, e.clientX, e.clientY, 0, 0);
  },
  { capture: true },
);
window.addEventListener('pointermove', (e) => {
  if (touchPointer !== null) touchDrag(e);
}, { passive: true });
window.addEventListener('pointerup', (e) => {
  if (e.pointerId === touchPointer) resetTouch();
}, { passive: true });
window.addEventListener('pointercancel', (e) => {
  if (e.pointerId === touchPointer) resetTouch();
}, { passive: true });

function applyControlMode() {
  const touch = settings.controlMode === 'touch';
  ui.hud.classList.toggle('touch-mode', touch);
  if (ui.controlPick) syncSeg('controlPick', 'control', settings.controlMode);
  if (ui.pauseControlLabel) {
    const short = t(touch ? 'control.touchShort' : 'control.stickShort', lang());
    ui.pauseControlLabel.textContent = t('control.current', lang()).replace('{mode}', short);
  }
  if (ui.pauseControl) {
    ui.pauseControl.title = t('control.hint', lang());
  }
  if (!touch) resetTouch();
}

function setControlMode(mode) {
  settings.controlMode = mode === 'touch' ? 'touch' : 'stick';
  saveSettings();
  applyControlMode();
  audio.play('tap');
}

if (ui.controlPick) {
  ui.controlPick.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    setControlMode(btn.dataset.control);
  });
}
// Build 10: お宝の勝ち条件（標準＝過半数 / ハード＝全部）
if (ui.rulePick) {
  ui.rulePick.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    settings.treasureRule = btn.dataset.rule === 'all' ? 'all' : 'majority';
    saveSettings();
    syncSeg('rulePick', 'rule', settings.treasureRule);
    renderSizeNote();
    audio.play('tap');
  });
}
if (ui.pauseControl) {
  ui.pauseControl.addEventListener('click', () => {
    setControlMode(settings.controlMode === 'touch' ? 'stick' : 'touch');
  });
}

ui.actionBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.unlock();
  ui.actionBtn.classList.add('pressed');
  game?.setAction(true);
});
const release = () => {
  ui.actionBtn.classList.remove('pressed');
  game?.setAction(false);
};
ui.actionBtn.addEventListener('pointerup', release);
ui.actionBtn.addEventListener('pointerleave', release);
ui.actionBtn.addEventListener('pointercancel', release);

// ---- HUD ------------------------------------------------------------------
function actionLabel(p) {
  const map = game.map;
  const nearDoor = Math.hypot(p.x - map.jailDoor.x, p.z - map.jailDoor.z) < game.cfg.actionRange;
  const jailedCount = game.jailedTeammates(p).length;
  const L = (k, vars) => {
    let s = t(k, lang());
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.split(`{${a}}`).join(b);
    return s;
  };
  if (p.state === 'detained') {
    return { text: L('act.detained', { n: Math.max(0, Math.ceil(p.detainLeft)) }), cls: 'cooldown', primary: false };
  }
  if (p.state === 'jailed') return { text: L('act.jail'), cls: 'dim', primary: false };
  // ---- Build 10: 泥棒の姿のスパイ（拾う／戻す／通報の1ボタン）----
  if (p.role === ROLE.THIEF_SPY) {
    if (p.carrying != null) {
      const tr = game.treasures[p.carrying];
      const atHome = tr && Math.hypot(p.x - tr.home.x, p.z - tr.home.z) <= game.cfg.returnHomeRange;
      return atHome
        ? { text: L('act.putBack'), cls: 'spy', primary: true }
        : { text: L('act.toPedestal'), cls: 'spy dim', primary: false };
    }
    const loot = game.nearestSecured(p);
    if (loot) {
      if (p.ai.returnCd > 0) return { text: `${Math.ceil(p.ai.returnCd)}s`, cls: 'cooldown', primary: false };
      return { text: L('act.pickup'), cls: 'spy', primary: true };
    }
    return {
      text: p.whistleCd > 0 ? `${L('act.whistle')} ${Math.ceil(p.whistleCd)}s` : L('act.whistle'),
      cls: 'spy dim',
      primary: !!p.spyWhistleT,
    };
  }
  // ---- 警察の姿のスパイ（解錠・運搬）----
  if (p.role === ROLE.COP_SPY) {
    if (nearDoor && jailedCount > 0) return { text: L('act.unlock'), cls: 'spy', primary: true };
    if (p.carrying != null) return { text: L('act.run'), cls: '', primary: true };
    return { text: L('act.dash'), cls: 'spy dim', primary: false };
  }
  if (p.role === ROLE.COP) {
    if (game.canSearch(p)) return { text: L('act.search'), cls: 'search', primary: true };
    if (nearDoor) return { text: L('act.catch'), cls: 'cop', primary: true };
    return { text: L('act.dash'), cls: 'cop dim', primary: false };
  }
  // ---- 本物の泥棒 ----
  if (p.carrying != null) return { text: L('act.run'), cls: '', primary: true };
  if (game.nearJailedMate(p)) {
    return p.touchCd > 0
      ? { text: `${Math.ceil(p.touchCd)}s`, cls: 'cooldown', primary: false }
      : { text: L('act.touchRescue'), cls: 'hidden-mode', primary: true };
  }
  if (nearDoor && jailedCount > 0) {
    return p.touchCd > 0
      ? { text: `${Math.ceil(p.touchCd)}s`, cls: 'cooldown', primary: false }
      : { text: L('act.rescue'), cls: '', primary: true };
  }
  if (p.hidden) return { text: L('act.unhide'), cls: 'hidden-mode', primary: true };
  if (game.bushAt(p) >= 0) {
    return p.hideCd > 0
      ? { text: `${t('hide.wait', lang())} ${Math.ceil(p.hideCd)}s`, cls: 'cooldown', primary: false }
      : { text: L('act.hide'), cls: 'hidden-mode', primary: true };
  }
  return null; // 何もできない時はボタンを出さない（近接時のみコンテキスト表示）
}

function setActionBtn(p) {
  const label = actionLabel(p);
  if (!label) {
    ui.actionBtn.classList.add('idle');
    ui.actionBtn.dataset.label = '';
    return;
  }
  ui.actionBtn.classList.remove('idle');
  const { text, cls, primary } = label;
  if (ui.actionBtn.dataset.label !== text) {
    ui.actionBtn.textContent = text;
    ui.actionBtn.dataset.label = text;
  }
  const wanted = `action-btn${cls ? ` ${cls}` : ''}${primary ? ' primary' : ''}`;
  if (ui.actionBtn.className.replace(' pressed', '') !== wanted) {
    ui.actionBtn.className = wanted;
  }
}

function updateHideGauge(p) {
  if (p.hidden) {
    const ratio = Math.max(0, p.hideLeft / game.cfg.hideMax);
    ui.hideGauge.classList.remove('hidden');
    ui.hideLabel.textContent = `${t('hide.label', lang())} ${p.hideLeft.toFixed(1)}s`;
    ui.hideFill.style.width = `${ratio * 100}%`;
    ui.hideFill.className = ratio < 0.34 ? 'low' : '';
    return;
  }
  if (p.looks === 'thief' && p.hideCd > 0 && game.bushAt(p) >= 0) {
    const ratio = Math.max(0, p.hideCd / game.cfg.hideCooldown);
    ui.hideGauge.classList.remove('hidden');
    ui.hideLabel.textContent = `${t('hide.cooldown', lang())} ${p.hideCd.toFixed(1)}s`;
    ui.hideFill.style.width = `${ratio * 100}%`;
    ui.hideFill.className = 'cool';
    return;
  }
  ui.hideGauge.classList.add('hidden');
}

function updateHud(dt) {
  if (!game) return;
  const c = game.counts();
  ui.timer.textContent = formatTime(game.time);
  ui.copCount.textContent = c.copFree;
  ui.thiefCount.textContent = c.thiefFree;
  ui.jailCount.textContent = c.jailed;
  ui.lootCount.textContent = `${c.secured}/${c.required}`;

  const p = game.player;
  setActionBtn(p);
  updateHideGauge(p);

  // 長押しゲージ
  if (p.actionT > 0.01) {
    const ratio = Math.min(1, p.actionT / game.cfg.actionTime);
    ui.gauge.classList.remove('hidden');
    ui.gaugeFill.style.width = `${ratio * 100}%`;
    ui.gaugeLabel.textContent =
      p.role === ROLE.COP_SPY
        ? lang() === 'ja'
          ? '解錠中…'
          : 'Unlocking…'
        : lang() === 'ja'
          ? '救出中…'
          : 'Rescuing…';
  } else {
    ui.gauge.classList.add('hidden');
  }

  ui.hiddenNote.classList.toggle('hidden', !p.hidden);

  // 役・状態が変わった瞬間にカードを切り替える（拘束カウントダウンも毎秒更新）
  refreshRoleCard();
  if (defectNotice > 0) {
    defectNotice = Math.max(0, defectNotice - dt);
    if (defectNotice === 0) refreshRoleCard(true);
  }
  // スパイの案内（寝返り後は消す／Build 6: 設定で OFF にできる）
  ui.spyNote.classList.toggle('hidden', !(p.isSpy && spyHintOn()));
  if (p.isSpy) {
    const note = spyNoteFor(p);
    if (ui.spyNote.textContent !== note) ui.spyNote.textContent = note;
  }

  // Build 4: スパイ作業中、相手陣営が近づいたら「⚠ 接近！」
  const alert = p.isSpy && p.state === 'free' ? game.spyAlert(p) : null;
  if (alert && ui.spyAlert) {
    ui.spyAlert.classList.remove('hidden');
    ui.spyAlert.classList.toggle('danger', alert.danger);
    const txt =
      lang() === 'ja'
        ? `⚠ 接近! ${alert.dist.toFixed(1)}m`
        : `⚠ Close! ${alert.dist.toFixed(1)}m`;
    if (ui.spyAlert.dataset.label !== txt) {
      ui.spyAlert.textContent = txt;
      ui.spyAlert.dataset.label = txt;
    }
  } else if (ui.spyAlert) {
    ui.spyAlert.classList.add('hidden');
  }

  // イベントフィード（新しいイベントに効果音を付ける）
  if (game.events.length !== shownEvents) {
    const fresh = game.events.slice(shownEvents);
    shownEvents = game.events.length;
    for (const e of fresh) {
      const div = document.createElement('div');
      div.className = `ev ${e.type}`;
      div.textContent = e.label;
      ui.eventFeed.appendChild(div);
      // Build 7: お宝が移動したら、左端に短い案内を出す（画面中央は空けたまま）
      if (e.type === 'relocate') showTreasureNotice(e);
      // Build 12: タイムアップはゴング → 勝敗のメロディの順
      if (e.type === 'end') audio.play('timeup');
      const sfx = pickSfx(e, game.player?.team);
      if (sfx) audio.play(sfx);
      // Build 12: 効果音ラボのセリフ（自分の宝奪取・自分の確保）
      if (e.type === 'pickup' && game.player && e.by === game.player.id) audio.play('stealVoice');
      if (e.type === 'arrest' && game.player && e.target === game.player.id) audio.play('jailVoice');
      // 自分が発覚・寝返りしたらカードを即切り替える
      if (game.player && e.by === game.player.id) {
        if (e.type === 'betray') {
          defectNotice = 6;
          roleSig = '';
          refreshRoleCard(true);
        } else if (e.type === 'expose') {
          roleSig = '';
          refreshRoleCard(true);
        }
      }
      // Build 10: スパイ発覚・寝返りは全体バナーで知らせる
      if (e.type === 'expose' || e.type === 'betray') {
        const who = game.agents.find((a) => a.id === e.by);
        // Build 12: 正体（人狼警察／潜入捜査官）と寝返り先を添える
        const toName = e.to === 'cop' ? t('team.cop', lang()) : t('team.thief', lang());
        if (e.type === 'expose') {
          showBanner(
            t('banner.expose', lang())
              .replace('{name}', who?.name ?? '')
              .replace('{role}', e.roleName ?? '')
              .replace('{team}', toName),
            'expose',
          );
        } else {
          showBanner(
            t('banner.betray', lang())
              .replace('{name}', who?.name ?? '')
              .replace('{from}', e.fromName ?? '?')
              .replace('{to}', toName),
            'betray',
          );
        }
      }
    }
    while (ui.eventFeed.children.length > 4) ui.eventFeed.firstElementChild.remove();
  }
  eventTimer += dt;
  if (eventTimer > 0.6) eventTimer = 0;
  tickTreasureNotice(dt);
  tickBanner(dt);

  if (game.phase === 'ended' && mode === 'playing') endGame();
}

// ---- ループ ---------------------------------------------------------------
function keyboardMove() {
  let x = 0;
  let z = 0;
  if (keys.has('ArrowUp') || keys.has('KeyW')) z -= 1;
  if (keys.has('ArrowDown') || keys.has('KeyS')) z += 1;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) x -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) x += 1;
  return { x, z };
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;

  if (mode === 'title') {
    if (!frozen) showcase.step(dt * 0.9);
    world.update(showcase, dt);
    world.render();
  } else if (game) {
    if (mode === 'playing' && !frozen && !paused) {
      const k = keyboardMove();
      // Build 10: Q / E でもカメラを回せる
      if (keys.has('KeyQ')) world.orbit(dt * 180, 0);
      if (keys.has('KeyE')) world.orbit(dt * -180, 0);
      if (cameraOnlyMode()) {
        // 牢屋・拘束中：スティック／画面タッチ／矢印キーで俯瞰カメラをパンする
        const sx = stickVec.x + touchVec.x + k.x;
        const sz = stickVec.z + touchVec.z + k.z;
        if (sx || sz) world.panLookBy(sx * PAN_SPEED * dt, sz * PAN_SPEED * dt);
      } else if (stickPointer === null && touchPointer === null) {
        applyPlayerMove(k.x, k.z);
      }
      game.step(dt);
    }
    // Build 5: BGM の予約と、止まった音の復帰（毎フレームの見張り）
    audio.tick(now);
    world.update(game, dt);
    minimap.draw(game);
    updateHud(dt);
    world.render();
  }
  requestAnimationFrame(frame);
}

// ---- キャラ図鑑（スクリーンショット用 ?chars=1） --------------------------
function showCharacters(params) {
  startGame({
    playerRole: 'cop',
    playerSpy: 'never',
    spyMode: 'none',
    autoplay: true,
    seed: 4,
    view: 'chars',
  });
  const p = game.player; // 警官役
  const thief = game.agents.find((a) => a.looks === 'thief');
  for (const a of game.agents) {
    if (a !== p && a !== thief) {
      a.x = 72;
      a.z = 72;
      a.state = 'free';
    }
  }
  p.x = -1.0;
  p.z = 20;
  p.dir = params.get('back') ? Math.PI : 0;
  if (thief) {
    thief.x = 1.1;
    thief.z = 20;
    thief.dir = params.get('back') ? Math.PI : 0;
    if (params.get('carry')) {
      const t0 = game.treasures[0];
      t0.state = 'carried';
      t0.carrier = thief.id;
      thief.carrying = t0.id;
    }
  }
  if (params.get('back')) world.charFocus = { x: 0.1, z: 20 };
  world.setView('chars');
  world.snapCamera();
  frozen = true;
  ui.hud.classList.add('hidden');
  ui.title.classList.add('hidden');
}

// ---- デモ / スクリーンショット用 -----------------------------------------
const params = new URLSearchParams(location.search);
// Build 8: ヘッドレス検証用の入口（?pro=1 で PRO を体験開放、?stage=night で街を指定）
const bootParams = new URLSearchParams(location.search);
if (bootParams.get('pro') === '1') proEntitled = iap.forceEntitled(true);
if (bootParams.get('stage') && isStagePlayable(bootParams.get('stage'))) {
  const wantStage = bootParams.get('stage');
  if (canPlayStage(proEntitled, wantStage)) settings.stage = wantStage;
}


if (params.get('chars')) {
  showCharacters(params);
} else if (params.get('demo')) {
  startGame({
    playerRole: params.get('team') || 'auto',
    spyMode: params.get('spy') || 'both',
    playerSpy: params.get('self') || 'random',
    autoplay: true,
    seed: Number(params.get('seed') || 7),
    warp: Number(params.get('warp') || 30),
    duration: Number(params.get('duration') || settings.duration),
    stage: params.get('stage') || settings.stage,
    view: ['top', 'map'].includes(params.get('view')) ? params.get('view') : 'follow',
  });
  if (['top', 'map'].includes(params.get('view'))) ui.viewBtn.textContent = t('hud.follow', lang());
  ui.hud.classList.toggle('hidden', params.get('hud') === '0');

  // 牢屋・拘束中のスクリーンショット用（?jail=1）
  if (params.get('jail') && game) {
    const p = game.player;
    const witness = game.agents.find((a) => a !== p && a.state === 'free' && a.team !== p.team);
    if (p.isSpy) game.expose(p, witness);
    const after = Number(params.get('detain') || 2);
    if (after > 0) game.stepSeconds(after);
    world.centerJailView();
    world.snapCamera();
  }
}

window.__dorokei = {
  get game() {
    return game;
  },
  world,
  minimap,
  audio,
  settings,
  startGame,
  showcase,
  openModal,
  closeModal,
  openPause,
  closePause,
  returnToTitle,
  setLang,
  setSound,
  get paused() {
    return paused;
  },
  freeze(on) {
    frozen = !!on;
  },
  dismissSplash,
  setControlMode,
  get controlMode() {
    return settings.controlMode;
  },
  get touchPointer() {
    return touchPointer;
  },
  get proEntitled() {
    return proEntitled;
  },
};

// ---- 初期表示 -------------------------------------------------------------
buildLangSelect();
applyI18n(document, settings.lang);
renderStageCards();
syncSeg('rolePick', 'role', settings.playerRole);
syncSeg('sizePick', 'size', settings.players);
syncSeg('spyPick', 'spy', settings.spyMode);
syncSeg('selfSpyPick', 'self', settings.playerSpy);
syncSeg('timePick', 'duration', settings.duration);
if (ui.rulePick) syncSeg('rulePick', 'rule', settings.treasureRule);
syncSoundActive();
applySpyHint();
applyControlMode();
renderStageCards();

// 起動時に Apple ID の権利を確認し、価格も取っておく（オフラインなら保存値のまま）
iap.refresh().then((entitled) => {
  if (entitled === true && !proEntitled) {
    proEntitled = true;
    renderStageCards();
  }
});
iap.loadPrice().then((p) => {
  if (p && p.price) proPriceLabel = p.price;
});

// 起動時のオープニングを始める（デモでは出さない）
startSplash();
syncDynamicLabels();

requestAnimationFrame(frame);
