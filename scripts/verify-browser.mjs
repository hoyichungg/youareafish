/** Real Chromium/WebGL integration checks against an isolated, built game. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startKaijuBrowserServer } from './kaiju-browser-server.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const output = resolve(process.env.BROWSER_ARTIFACTS ?? 'artifacts/browser-verification');
await mkdir(output, { recursive: true });
const report = {
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  startedAt: new Date().toISOString(),
  scope: 'Real built client, Chromium WebGL, keyboard/touch inputs, WebSocket, real server simulation in an isolated loopback room.',
  limitations: [
    'Controlled fixtures place castaway meat and combat targets; normal growth and boat capsizing are not replayed.',
    'The timed escalation scenario protects players from death; it does not verify survival balance.',
    'Mobile checks emulate touch/viewports in Chromium; they are not physical iOS/Android device or performance tests.',
  ],
  checks: [], screenshots: [], pageErrors: [], consoleErrors: [], requestFailures: [], profileRecoveries: [],
};
const server = await startKaijuBrowserServer({ gamePort: 0, controlPort: 0 });
const base = `http://127.0.0.1:${server.gamePort}`;
const fixtureBase = `http://127.0.0.1:${server.controlPort}`;
let browser;
async function waitFor(read, predicate, label, timeout = 12000) {
  const end = Date.now() + timeout;
  let value;
  while (Date.now() < end) {
    value = await read();
    if (predicate(value)) return value;
    await delay(100);
  }
  throw new Error(`Timed out: ${label}. Last value: ${JSON.stringify(value)?.slice(0,700)}`);
}
async function state() {
  const response = await fetch(`${fixtureBase}/state`);
  assert.equal(response.status, 200);
  return response.json();
}
async function prepare(action, selection = {}) {
  const response = await fetch(`${fixtureBase}/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(selection),
  });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}
const player = (snapshot, id) => snapshot.players.find(p => p.id === id);
async function check(name, run) {
  const started = Date.now();
  console.log(`RUN ${name}`);
  try {
    const detail = await run();
    report.checks.push({ name, passed: true, durationMs: Date.now() - started, detail });
    console.log(`PASS ${name}${detail ? ` ${JSON.stringify(detail)}` : ''}`);
  } catch (error) {
    report.checks.push({ name, passed: false, durationMs: Date.now() - started, error: String(error) });
    throw error;
  }
}
async function screenshot(page, name) {
  const filename = `${name}.png`;
  await page.screenshot({ path: resolve(output, filename) });
  report.screenshots.push(filename);
}
async function openPlayer(context, name, room) {
  console.log(`OPEN ${name}`);
  const page = await context.newPage();
  const network = { id: undefined, room: undefined, snapshot: undefined, received: 0 };
  page.on('pageerror', error => report.pageErrors.push({ player: name, message: error.message }));
  page.on('console', message => {
    if (message.type() === 'error') report.consoleErrors.push({ player: name, message: message.text(), url: message.location().url });
  });
  page.on('requestfailed', request => {
    const failure = { player: name, url: request.url(), error: request.failure()?.errorText };
    report.requestFailures.push(failure);
    console.log(`REQUEST FAILED ${JSON.stringify(failure)}`);
  });
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    let message; try { message = JSON.parse(String(payload)); } catch { return; }
    if (message.type === 'welcome') { network.id = message.id; network.room = message.room; }
    if (message.type === 'snapshot') { network.snapshot = message.snapshot; network.received++; }
  }));
  await page.goto(base, { waitUntil: 'networkidle' });
  console.log(`LOADED ${name} ${await page.locator('#profile-status-text').textContent()}`);
  await screenshot(page, `landing-${name === '驗證巨獸' ? 'desktop' : 'mobile'}`);
  await page.locator('#player-name').fill(name);
  // Exercise the visible recovery UI once if software rendering delayed startup.
  await waitFor(() => page.evaluate(() => ({ ready: !document.getElementById('create-room').disabled, retry: !document.getElementById('profile-retry').hidden })), s => s.ready || s.retry, 'profile ready or recoverable error', 20000);
  if (await page.locator('#profile-retry').isVisible()) {
    report.profileRecoveries.push({ player: name, message: await page.locator('#profile-status-text').innerText() });
    await page.locator('#profile-retry').click();
  }
  if (room) {
    await page.locator('#join-room').click();
    await page.locator('#room-input').fill(room);
    await page.locator('#room-form button[type=submit]').click();
  } else await page.locator('#create-room').click();
  await page.locator('#hud').waitFor({ state: 'visible' });
  await waitFor(() => network, n => n.id && n.snapshot?.players.some(p => p.id === n.id), `${name} WebSocket snapshot`);
  return { page, network, get id() { return network.id; } };
}
async function respawn(client) {
  await client.page.locator('#death-dialog').waitFor({ state: 'visible' });
  await client.page.locator('#respawn-button').click();
  await waitFor(state, s => player(s, client.id)?.alive && !player(s, client.id)?.kaiju, 'ordinary respawn');
  await client.page.locator('#death-dialog').waitFor({ state: 'hidden' });
}
async function mutate(client) {
  await prepare('human', { actorId: client.id });
  await waitFor(state, s => !!player(s, client.id)?.kaiju, 'castaway meal mutation');
  await client.page.locator('#kaiju-hud[data-mode=kaiju]').waitFor({ state: 'visible' });
}
async function tap(client, selector) {
  const box = await client.page.locator(selector).boundingBox();
  assert.ok(box, `Visible touch target ${selector}`);
  await client.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}
async function mobileLayout(page, name) {
  const result = await page.evaluate(() => {
    const ids = ['touch-move', 'touch-bite', 'touch-boost', 'kaiju-atomic'];
    return ids.map(id => {
      const element = document.getElementById(id), rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { id, x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        hit: top?.closest('button')?.id, viewport: { width: innerWidth, height: innerHeight } };
    });
  });
  for (const rect of result) {
    assert.ok(rect.width >= 44 && rect.height >= 44, `${rect.id} touch size`);
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= rect.viewport.width + 1 && rect.y + rect.height <= rect.viewport.height + 1, `${rect.id} inside viewport`);
    assert.equal(rect.hit, rect.id, `${rect.id} not covered`);
  }
  for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
    const a = result[i], b = result[j];
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.id}/${b.id} overlap`);
  }
  await screenshot(page, name);
  return result;
}

let desktop, mobile;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  report.browser = browser.version();
  const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-TW' });
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, locale: 'zh-TW' });
  await check('Desktop WebGL rendering and real multiplayer connection', async () => {
    desktop = await openPlayer(desktopContext, '驗證巨獸');
    mobile = await openPlayer(mobileContext, '驗證小魚', desktop.network.room);
    await waitFor(state, s => s.players.length === 2, 'two players');
    const gl = await desktop.page.evaluate(() => {
      const context = document.getElementById('ocean').getContext('webgl2');
      if (!context) return null;
      const extension = context.getExtension('WEBGL_debug_renderer_info');
      return { version: context.getParameter(context.VERSION), renderer: extension ? context.getParameter(extension.UNMASKED_RENDERER_WEBGL) : context.getParameter(context.RENDERER), lost: context.isContextLost(), width: context.drawingBufferWidth, height: context.drawingBufferHeight };
    });
    assert.ok(gl && !gl.lost && gl.width > 0);
    report.webgl = gl;
    await screenshot(desktop.page, '01-desktop-ocean');
    return gl;
  });
  await check('Keyboard movement reaches authoritative server', async () => {
    const before = player(await state(), desktop.id);
    await desktop.page.locator('#ocean').focus();
    await desktop.page.keyboard.down('w');
    await delay(750);
    await desktop.page.keyboard.up('w');
    const after = player(await state(), desktop.id);
    const distance = Math.hypot(after.x-before.x, after.y-before.y, after.depth-before.depth);
    assert.ok(distance > 10, `Movement distance ${distance}`);
    return { distance };
  });
  await check('Castaway meal triggers giant model, 1600 HP and observer emergency', async () => {
    await mutate(desktop);
    const s = await state();
    assert.equal(player(s, desktop.id).hp, 1600);
    await mobile.page.locator('#kaiju-hud[data-mode=observer]').waitFor({ state: 'visible' });
    assert.match(await mobile.page.locator('.kaiju-detail').innerText(), /波及所有玩家/);
    assert.equal(await mobile.page.locator('#kaiju-atomic').isVisible(), false);
    await screenshot(desktop.page, '02-godzilla-mutation');
    await screenshot(mobile.page, '03-mobile-observer');
    return { hp: 1600, emergency: s.emergency.level };
  });
  await check('Keyboard F destroys military target with melee', async () => {
    const s = await prepare('melee', { actorId: desktop.id });
    const target = s.military.find(u => u.id.startsWith('browser-fixture-unit'));
    const kills = player(s, desktop.id).kaiju.kills;
    await desktop.page.locator('#ocean').focus();
    await desktop.page.keyboard.down('f');
    await delay(250);
    await desktop.page.keyboard.up('f');
    const result = await waitFor(state, s => !s.military.some(u => u.id === target.id) && player(s, desktop.id).kaiju.kills > kills, 'military melee kill');
    await screenshot(desktop.page, '04-melee-hit');
    return { attack: player(result, desktop.id).lastAttack };
  });
  await check('Keyboard E damages multiple targets and enforces 8-second cooldown', async () => {
    const before = await prepare('breath', { actorId: desktop.id });
    const ids = before.military.filter(u => u.id.startsWith('browser-fixture-unit')).map(u => u.id);
    await waitFor(() => desktop.page.locator('#kaiju-atomic').isEnabled(), Boolean, 'atomic ready');
    await desktop.page.keyboard.press('e');
    const after = await waitFor(state, s => player(s, desktop.id).kaiju.atomicUntil > s.time, 'atomic activation');
    await screenshot(desktop.page, '05-atomic-breath');
    assert.ok(ids.every(id => !after.military.some(u => u.id === id)), 'All three targets hit');
    const readyAt = player(after, desktop.id).kaiju.atomicReadyAt;
    assert.ok(readyAt - after.time > 6.5);
    await desktop.page.keyboard.press('e'); await delay(250);
    assert.equal(player(await state(), desktop.id).kaiju.atomicReadyAt, readyAt);
    assert.equal(await desktop.page.locator('#kaiju-atomic').isEnabled(), false);
    await waitFor(() => desktop.page.locator('#kaiju-atomic').isEnabled(), Boolean, 'cooldown completion', 16000);
    return { destroyedTargets: ids.length, cooldownSeconds: 8 };
  });
  await check('Atomic breath kills ordinary second player and UI respawns them', async () => {
    await prepare('collateral-breath', { actorId: desktop.id, observerId: mobile.id });
    await waitFor(() => desktop.page.locator('#kaiju-atomic').isEnabled(), Boolean, 'collateral ready');
    await desktop.page.keyboard.press('e');
    const s = await waitFor(state, s => !player(s, mobile.id).alive, 'ordinary collateral death');
    assert.match(player(s, mobile.id).deathReason, /原子吐息/);
    await mobile.page.locator('#death-dialog').waitFor({ state: 'visible' });
    await screenshot(mobile.page, '06-ordinary-player-collateral');
    await respawn(mobile);
    return { deathReason: player(s, mobile.id).deathReason };
  });
  await check('Military projectile strikes ordinary second player', async () => {
    await prepare('collateral-shell', { actorId: desktop.id, observerId: mobile.id });
    const s = await waitFor(state, s => player(s, mobile.id).hp < 100, 'shell collateral');
    assert.equal(player(s, mobile.id).hp, 65);
    await screenshot(mobile.page, '07-shell-collateral');
    return { hpBefore: 100, hpAfter: 65 };
  });
  await check('Atomic breath also damages another Godzilla', async () => {
    await mutate(mobile);
    await prepare('collateral-breath', { actorId: desktop.id, observerId: mobile.id, preserveObserverKaiju: true });
    await waitFor(() => desktop.page.locator('#kaiju-atomic').isEnabled(), Boolean, 'giant collateral ready');
    await desktop.page.keyboard.press('e');
    const s = await waitFor(state, s => player(s, mobile.id).hp < 1600, 'giant collateral');
    assert.equal(player(s, mobile.id).hp, 1300);
    assert.ok(player(s, mobile.id).kaiju);
    return { hpBefore: 1600, hpAfter: 1300 };
  });
  await check('Mobile portrait controls fit and receive taps', () => mobileLayout(mobile.page, '08-mobile-portrait'));
  await check('Mobile tap melee and atomic attacks reach server', async () => {
    const before = await prepare('melee', { actorId: mobile.id });
    const kills = player(before, mobile.id).kaiju.kills;
    await tap(mobile, '#touch-bite');
    await waitFor(state, s => player(s, mobile.id).kaiju.kills > kills, 'touch melee');
    const breath = await prepare('breath', { actorId: mobile.id });
    const targetIds = breath.military.map(u => u.id);
    await waitFor(() => mobile.page.locator('#kaiju-atomic').isEnabled(), Boolean, 'touch atomic ready');
    await tap(mobile, '#kaiju-atomic');
    const s = await waitFor(state, s => player(s, mobile.id).kaiju.atomicUntil > s.time, 'touch atomic');
    assert.ok(targetIds.every(id => !s.military.some(u => u.id === id)));
    await screenshot(mobile.page, '09-mobile-atomic-breath');
    return { touchMelee: true, touchAtomic: true, destroyedTargets: targetIds.length };
  });
  await check('Two-finger mobile movement and boost stop when released', async () => {
    const session = await mobileContext.newCDPSession(mobile.page);
    const stick = await mobile.page.locator('#touch-move').boundingBox();
    const boost = await mobile.page.locator('#touch-boost').boundingBox();
    const p1 = { x: stick.x+stick.width/2, y: stick.y+stick.height/2-35, id: 1 };
    const p2 = { x: boost.x+boost.width/2, y: boost.y+boost.height/2, id: 2 };
    const before = player(await state(), mobile.id);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p1] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p2] });
    await delay(900);
    const moving = player(await state(), mobile.id);
    // Chromium's native multi-touch path ends the listed pointers, not the
    // pointers that remain pressed. End id2 while id1 continues steering.
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [p2] });
    await delay(250);
    assert.equal(await mobile.page.locator('#touch-boost').evaluate(e => e.classList.contains('held')), false);
    assert.equal(await mobile.page.locator('#touch-move').evaluate(e => e.classList.contains('held')), true);
    const oneFinger = player(await state(), mobile.id);
    assert.ok(Math.hypot(oneFinger.x-moving.x, oneFinger.y-moving.y) > 5, 'Joystick continues after boost finger release');
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await delay(300);
    const stopped = player(await state(), mobile.id);
    await delay(400);
    const still = player(await state(), mobile.id);
    const distance = Math.hypot(moving.x-before.x, moving.y-before.y);
    const drift = Math.hypot(still.x-stopped.x, still.y-stopped.y);
    assert.ok(distance > 20, `Touch movement ${distance}`);
    assert.ok(moving.stamina < before.stamina, 'Boost consumes stamina');
    assert.ok(drift < 5, `Release stops movement ${drift}`);
    await session.detach();
    return { distance, drift, staminaBefore: before.stamina, staminaDuringBoost: moving.stamina };
  });
  await check('Mobile landscape rotation preserves usable controls', async () => {
    await mobile.page.setViewportSize({ width: 844, height: 390 });
    await delay(300);
    return mobileLayout(mobile.page, '10-mobile-landscape');
  });
  await check('Mobile details panel suspends and restores attack controls', async () => {
    await mobile.page.locator('#mobile-info-toggle').click();
    assert.equal(await mobile.page.locator('#kaiju-atomic').isVisible(), false);
    assert.equal(await mobile.page.locator('#touch-controls').isVisible(), false);
    await mobile.page.locator('#mobile-info-close').click();
    assert.equal(await mobile.page.locator('#kaiju-atomic').isVisible(), true);
  });
  await check('One giant death leaves emergency active for the other', async () => {
    await prepare('death', { actorId: mobile.id });
    await waitFor(state, s => !player(s, mobile.id).alive && !!s.emergency, 'one giant death');
    await respawn(mobile);
    assert.match(await mobile.page.locator('#touch-bite').innerText(), /追咬/);
  });
  await check('Real-time five-stage military escalation', async () => {
    await prepare('stages', { actorId: desktop.id });
    let lastCount = 0;
    const s = await waitFor(state, s => {
      if (s.stageHistory.length !== lastCount) {
        lastCount = s.stageHistory.length;
        console.log(`STAGE ${JSON.stringify(s.stageHistory.at(-1))}`);
      }
      return s.stageHistory.length === 5;
    }, 'ship/helicopter/tank/fighter/submarine', 360000);
    assert.deepEqual(s.stageHistory.map(s => s.kind), ['ship','helicopter','tank','fighter','submarine']);
    s.stageHistory.forEach((entry,index) => assert.ok(Math.abs(entry.elapsed-index*45) < 1, `${entry.kind} at ${entry.elapsed}`));
    report.stageHistory = s.stageHistory;
    await screenshot(desktop.page, '11-five-military-stages');
    return s.stageHistory;
  });
  await check('Last giant death ends emergency; browser respawns normal fish', async () => {
    await prepare('death', { actorId: desktop.id });
    const s = await waitFor(state, s => !player(s, desktop.id).alive && !s.emergency, 'last giant death cleanup');
    assert.equal(s.military.length, 0); assert.equal(s.projectiles.length, 0);
    await desktop.page.locator('#death-dialog').waitFor({ state: 'visible' });
    await screenshot(desktop.page, '12-survival-results');
    await respawn(desktop);
    assert.equal(await desktop.page.locator('#kaiju-hud').isVisible(), false);
    await screenshot(desktop.page, '13-normal-fish-respawn');
    return { deathReason: player(s, desktop.id).deathReason, military: 0, projectiles: 0 };
  });
  await check('No browser runtime or WebGL rendering errors', async () => {
    assert.deepEqual(report.pageErrors, []);
    // Optional remote font CSS can be unavailable in an offline test host.
    // Keep those failures in the report; never exempt application resources.
    const optionalFont = url => /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url ?? '');
    assert.deepEqual(report.consoleErrors.filter(error => !optionalFont(error.url)), []);
    assert.deepEqual(report.requestFailures.filter(error => !optionalFont(error.url)), []);
    return { snapshots: { desktop: desktop.network.received, mobile: mobile.network.received } };
  });
} catch (error) {
  report.failure = String(error);
  console.error(error);
  for (const [name, client] of [['desktop', desktop], ['mobile', mobile]]) {
    if (client) await screenshot(client.page, `failure-${name}`).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  report.finalState = await state().catch(() => undefined);
  report.finishedAt = new Date().toISOString();
  report.passed = !report.failure && report.checks.every(check => check.passed);
  await writeFile(resolve(output, 'results.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  await server.close();
  console.log(`REPORT ${resolve(output, 'results.json')} ${report.passed ? 'PASS' : 'FAIL'}`);
}
