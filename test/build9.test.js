// Build 9 の新機能テスト
//   起動時のオープニング（パトカーが右→左へ横断し、DOROKEI ロゴを中央に置いていく）
//   - パトカー：SVG・赤青のパトランプ・画面の中央を横切る
//   - ロゴ：アイコン（dorokei-icon-text3.png）と同じポップ3D文字
//     白い文字＋濃紺の太い輪郭＋黄色の外側リム
//   - タグラインは少し大きく・はっきり
//   - 約2.2秒・タップ／キーで即スキップ・?splash=0 / ?demo=1 / ?chars=1 では出ない
//   - 出荷準備（pbxproj 9・index.html・Capacitor 同梱・TestFlight ワークフロー）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// CSS のセレクタブロックを取り出す（同じセレクタが複数あるときは最後のもの）
function block(css, selector) {
  const at = css.lastIndexOf(selector + ' {');
  if (at < 0) return '';
  const start = at + selector.length + 2;
  const end = css.indexOf('}', start);
  return css.slice(start, end);
}

test('Build 9 以降：pbxproj のビルド番号が2箇所とも9以上で、index.html が最新ビルド', () => {
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  const versions = [...pbx.matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g)].map((m) => Number(m[1]));
  assert.equal(versions.length, 2, 'ビルド番号の指定が2箇所でない');
  assert.ok(versions.every((v) => v >= 9), 'ビルド番号が Build 9 より小さい');
  assert.equal(new Set(versions).size, 1, '2箇所のビルド番号が揃っていない');
  assert.match(pbx, /MARKETING_VERSION = 1\.0\.0;/);
  const html = read('www/index.html');
  assert.match(html, /1\.0\.0 · Build (9|1\d)/, 'index.html のビルド表記が古い');
});

test('オープニング：大きなパトカーが赤青ランプで画面の中央を横切る', () => {
  const html = read('www/index.html');
  assert.ok(html.includes('class="splash-car-svg"'), 'パトカーのSVGがある');
  assert.ok(html.includes('class="splash-car"'), 'パトカーの要素がある');
  assert.ok(html.includes('class="splash-carway"'), 'パトカーの通り道がある');
  assert.ok(html.includes('class="b9-lamp-r"') && html.includes('class="b9-lamp-b"'), '赤と青のパトランプ');
  assert.ok(html.includes('POLICE'), 'パトカーの POLICE 表記');
  const wheels = [...html.matchAll(/class="b9-wheel"/g)].length;
  assert.ok(wheels >= 2, `車輪が2つ以上ある (${wheels})`);
  const css = read('www/styles.css');
  assert.ok(/@keyframes splash-lamp-r/.test(css) && /@keyframes splash-lamp-b/.test(css), 'ランプの点滅');
  assert.ok(/@keyframes splash-drive/.test(css), '横断のアニメがある');
  // 右→左へ横切る（開始が右、終わりが左）
  const drive = /@keyframes splash-drive\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] || '';
  assert.ok(/0%\s*\{[^}]*\+\s*75vw/.test(drive), '右から入る');
  assert.ok(/100%\s*\{[^}]*-\s*150vw/.test(drive), '左へ抜ける');
  assert.ok(/@keyframes splash-tow/.test(css), 'ロゴを運ぶアニメがある');
  const tow = /@keyframes splash-tow\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] || '';
  assert.ok(/0%\s*\{[^}]*78vw/.test(tow), 'ロゴは画面の右の外から入る');
  assert.ok(/100%\s*\{[^}]*translate\(0, 0\) scale\(1\)/.test(tow), 'ロゴは中央で止まる');
  assert.ok(/2\.2s linear both/.test(css), 'オープニング全体は約2.2秒');
});

test('ロゴ：アイコン風のポップ3D文字（白＋濃紺の輪郭＋黄色のリム）', () => {
  const html = read('www/index.html');
  assert.ok(html.includes('class="splash-logo" data-text="DOROKEI"'), 'ロゴは DOROKEI');
  assert.ok(html.includes('class="splash-logo-top">DOROKEI<'), '白い前面のレイヤー');
  const css = read('www/styles.css');
  // 黄色の外側リム（::after は塗りを紺にして、文字の内側に黄色が出ないようにする）
  const after = block(css, '.splash-logo::after');
  assert.ok(/-webkit-text-stroke:[^;]*#ffcf1f/.test(after), '黄色のリム');
  assert.ok(/#1a2a86/.test(after), '文字の内側は濃紺で埋める');
  // 濃紺の太い輪郭と3Dの厚み
  const before = block(css, '.splash-logo::before');
  assert.ok(/-webkit-text-stroke:[^;]*#1a2a86/.test(before), '濃紺の輪郭');
  assert.ok(/text-shadow:[\s\S]*0 0\.19em 0/.test(before), '下方向の3Dの厚み');
  // 白い前面はグラデーション＋細い紺の縁
  const top = block(css, '.splash-logo-top');
  assert.ok(/background: linear-gradient\(180deg, #ffffff/.test(top), '白いグラデーション');
  assert.ok(/-webkit-background-clip: text/.test(top));
  assert.ok(/-webkit-text-stroke:[^;]*#1a2a86/.test(top), '白文字の細い縁');
});

test('タグライン：少し大きく・はっきり（14px以上・影つき）', () => {
  const html = read('www/index.html');
  assert.ok(html.includes('class="splash-tag" data-i18n="splash.tagline"'), 'タグラインがある');
  assert.ok(html.includes('追うか、盗むか、欺くか。'), '日本語のタグライン');
  const css = read('www/styles.css');
  const tag = block(css, '.splash-tag');
  assert.ok(/font-size: clamp\(14px/.test(tag), '14px以上（Build 8 は12.5px）');
  assert.ok(/font-weight: 800/.test(tag), '太字');
  assert.ok(/text-shadow:/.test(tag), '暗い背景でも読める影');
  const i18n = read('www/src/i18n.js');
  assert.ok(i18n.includes("'splash.tagline'"), 'i18n のキー');
  assert.ok(/en:\s*'[^']*(chase|steal|deceive)/i.test(i18n), '英語のタグラインもある');
});

test('オープニング：約2.1秒で閉じ、タップ／キーで即スキップ、?splash=0 などでは出ない', () => {
  const main = read('www/src/main.js');
  const timer = Number(/setTimeout\(dismissSplash, (\d+)\)/.exec(main)?.[1]);
  assert.ok(timer >= 2000 && timer <= 2400, `自動で閉じる時間 (${timer}ms)`);
  assert.ok(main.includes("splashEl.addEventListener('pointerdown', dismissSplash"), 'タップでスキップ');
  assert.ok(main.includes("e.code === 'Space'") && main.includes("e.code === 'Escape'"), 'キーでスキップ');
  assert.ok(main.includes("splashEl.classList.add('play')"), '3D初期化のあとにアニメを始める');
  assert.ok(/setTimeout\(dismissSplash, 2100\)/.test(main), '約2.1秒で閉じるタイマー');
  assert.ok(main.includes("q.get('splash') === '0'"), '?splash=0');
  assert.ok(main.includes("!!q.get('demo')") && main.includes("!!q.get('chars')"), '?demo=1 / ?chars=1');
  assert.ok(existsSync(new URL('../tools/b9-splash.mjs', import.meta.url)), 'ヘッドレス検証スクリプトがある');
});

test('Capacitor 同梱：ios/App/App/public のオープニングが www と同じ', () => {
  const pubPath = new URL('../ios/App/App/public/index.html', import.meta.url);
  if (!existsSync(pubPath)) return; // クリーンなチェックアウトでは cap copy 前なので無い
  assert.equal(read('ios/App/App/public/index.html'), read('www/index.html'));
  assert.equal(read('ios/App/App/public/styles.css'), read('www/styles.css'));
  assert.equal(read('ios/App/App/public/src/main.js'), read('www/src/main.js'));
});

test('Build 9 の TestFlight ワークフローがドキュメントにあり、番号は pbxproj から読む', () => {
  const path = new URL('../docs/ios-testflight-build9.yml', import.meta.url);
  assert.ok(existsSync(path), 'docs/ios-testflight-build9.yml がない');
  const yml = readFileSync(path, 'utf8');
  assert.ok(yml.includes('Build 9'), 'Build 9 の表記');
  assert.ok(yml.includes('CURRENT_PROJECT_VERSION'), 'pbxproj からビルド番号を読む');
  assert.ok(!/console\.log\(['"]BUILD_NUMBER=9/.test(yml), 'ビルド番号は固定値にしない');
});
