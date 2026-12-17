import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createRunChallenges } from '../server/run-challenges.ts';
import type { Player } from '../shared/types.ts';

// Exercise the real DOM controller; Node does not need the browser stylesheet.
if (typeof nodeModule.registerHooks === 'function') nodeModule.registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: 'export default {}', shortCircuit: true } : next(url, context); } });
else nodeModule.register('data:text/javascript,' + encodeURIComponent("export async function load(url,context,next){if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true};return next(url,context)}"), import.meta.url);

function dom(t: TestContext, width = 390, height = 844) {
  const originals = new Map(['document', 'window', 'ResizeObserver'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  type FakeElement = { hidden: boolean; textContent: string; style: Record<string, string>; attributes: Map<string, string>; classes: Set<string>; classList: { toggle(name: string, enabled: boolean): void }; listeners: Map<string, (event: { code: string; stopPropagation(): void }) => void>; onclick: (() => void) | null; tabIndex: number; setAttribute(name: string, value: string): void; addEventListener(type: string, fn: (event: { code: string; stopPropagation(): void }) => void): void };
  const elements = new Map<string, FakeElement>();
  const el = (id: string): FakeElement => {
    let result = elements.get(id);
    if (!result) {
      const classes = new Set<string>(), attributes = new Map<string, string>(), listeners = new Map();
      result = { hidden: true, textContent: '', style: {}, attributes, classes, classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } }, listeners, onclick: null, tabIndex: -1, setAttribute(name, value) { attributes.set(name, value); }, addEventListener(type, fn) { listeners.set(type, fn); } };
      elements.set(id, result);
    }
    return result;
  };
  const room = { offsetTop: 75, offsetHeight: 230, style: { maxHeight: '', overflowY: '', pointerEvents: '' } };
  const windowListeners = new Map<string, () => void>();
  const window = { innerWidth: width, innerHeight: height, addEventListener(type: string, fn: () => void) { windowListeners.set(type, fn); }, removeEventListener(type: string) { windowListeners.delete(type); } };
  let onResize: (() => void) | undefined, disconnected = false;
  class Observer {
    constructor(fn: () => void) { onResize = fn; }
    observe() { /* The test explicitly delivers size changes. */ }
    disconnect() { disconnected = true; }
  }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { getElementById: el, querySelector: () => room } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: Observer });
  const cleanups: (() => void)[] = [];
  t.after(() => { for (const cleanup of cleanups) cleanup(); for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  return { el, room, window, windowListeners, cleanup: (fn: () => void) => cleanups.push(fn), resize: () => onResize?.(), disconnected: () => disconnected };
}

function fish(runId = 'run-1'): Player {
  return { id: 'fish', alive: true, challenges: createRunChallenges(runId) } as Player;
}

test('challenge HUD renders authoritative progress, stays compact on mobile and supports native keyboard controls', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t), hud = new ChallengesHud(), player = fish();
  view.cleanup(() => hud.destroy());
  hud.update(player);
  assert.equal(view.el('challenge-card').hidden, false);
  assert.equal(view.el('challenge-toggle').attributes.get('aria-expanded'), 'false');
  assert.equal(view.el('challenge-list').hidden, true);
  assert.equal(view.el('challenge-preview').hidden, false);
  player.challenges!.safeMeals = 2;
  hud.update(player);
  assert.equal(view.el('challenge-next-count').textContent, '2 / 3');
  assert.equal(view.el('challenge-first-meals-meter').attributes.get('aria-valuenow'), '2');
  view.el('challenge-toggle').onclick!();
  assert.equal(view.el('challenge-toggle').attributes.get('aria-expanded'), 'true');
  assert.equal(view.el('challenge-list').hidden, false);
  assert.equal(view.el('challenge-list').tabIndex, 0);
  let stopped = 0;
  const listener = view.el('challenge-card').listeners.get('keydown')!;
  listener({ code: 'Space', stopPropagation() { stopped++; } });
  listener({ code: 'ArrowDown', stopPropagation() { stopped++; } });
  listener({ code: 'KeyW', stopPropagation() { stopped++; } });
  assert.equal(stopped, 2, 'Space toggles the focused button and arrows scroll without becoming fish controls');
});

test('desktop challenges start compact and retain the chosen view until the next life', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t, 1440, 900), hud = new ChallengesHud(), player = fish();
  view.cleanup(() => hud.destroy());
  hud.update(player);
  assert.equal(view.el('challenge-list').hidden, true);
  view.el('challenge-toggle').onclick!();
  hud.update(player);
  assert.equal(view.el('challenge-list').hidden, false);
  hud.update(fish('run-2'));
  assert.equal(view.el('challenge-list').hidden, true);
  assert.equal(view.el('challenge-preview').hidden, false);
});

test('completion appears once; duplicate snapshots do not extend the notice and a later award gets its own full lifetime', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t), hud = new ChallengesHud(), player = fish();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  view.cleanup(() => hud.destroy());
  hud.update(player);
  Object.assign(player.challenges!, { safeMeals: 3, completed: ['first-meals'], bonusCoins: 6 });
  hud.update(player);
  assert.equal(view.el('challenge-notice').hidden, false);
  assert.match(view.el('challenge-notice').textContent, /先吃飽再出發完成.*\+6 金幣/);
  t.mock.timers.tick(4000);
  hud.update(structuredClone(player));
  t.mock.timers.tick(500);
  assert.equal(view.el('challenge-notice').hidden, true, 'the duplicate snapshot cannot restart the timer');
  Object.assign(player.challenges!, { safeSpecies: ['prawn', 'anchovy', 'sardine'], completed: ['first-meals', 'varied-diet'], bonusCoins: 16 });
  hud.update(player);
  assert.equal(view.el('challenge-notice').hidden, false);
  assert.match(view.el('challenge-notice').textContent, /海洋美食家完成.*\+10 金幣/);
  t.mock.timers.tick(4499);
  assert.equal(view.el('challenge-notice').hidden, false);
  t.mock.timers.tick(1);
  assert.equal(view.el('challenge-notice').hidden, true);
  assert.equal(view.el('end-challenge-count').textContent, '2 / 3');
  assert.equal(view.el('end-challenge-coins').textContent, '+16 ◈');
});

test('multiple completions combine; a new life clears stale timers and the same objective can celebrate again', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t), hud = new ChallengesHud();
  let player = fish();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  view.cleanup(() => hud.destroy());
  hud.update(player);
  Object.assign(player.challenges!, { safeMeals: 3, safeSpecies: ['prawn', 'anchovy', 'sardine'], completed: ['first-meals', 'varied-diet'], bonusCoins: 16 });
  hud.update(player);
  assert.match(view.el('challenge-notice').textContent, /先吃飽再出發、海洋美食家完成.*\+16 金幣/);
  t.mock.timers.tick(4000);
  player = fish('run-2');
  hud.update(player);
  assert.equal(view.el('challenge-notice').hidden, true);
  assert.equal(view.el('challenge-count').textContent, '0 / 3');
  assert.equal(view.el('end-challenge-coins').textContent, '+0 ◈');
  Object.assign(player.challenges!, { safeMeals: 3, completed: ['first-meals'], bonusCoins: 6 });
  hud.update(player);
  t.mock.timers.tick(501);
  assert.equal(view.el('challenge-notice').hidden, false, 'the old life timer cannot dismiss this life reward');
  t.mock.timers.tick(3999);
  assert.equal(view.el('challenge-notice').hidden, true);
  hud.reset();
  assert.equal(view.el('challenge-card').hidden, true);
  assert.equal(view.el('end-challenges').hidden, true);
});

test('first snapshots never replay prior rewards; death keeps the summary and hides the live card', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t), hud = new ChallengesHud(), player = fish();
  view.cleanup(() => hud.destroy());
  Object.assign(player.challenges!, { safeMeals: 3, safeSpecies: ['prawn', 'anchovy', 'sardine'], reachedTwilight: true, completed: ['first-meals', 'varied-diet', 'round-trip'], bonusCoins: 34 });
  hud.update(player);
  assert.equal(view.el('challenge-notice').hidden, true);
  assert.equal(view.el('challenge-next-title').textContent, '這條命的挑戰全完成！');
  assert.equal(view.el('challenge-card').classes.has('all-complete'), true);
  player.alive = false;
  hud.update(player);
  assert.equal(view.el('challenge-card').hidden, true);
  assert.equal(view.el('end-challenges').hidden, false);
  assert.equal(view.el('end-challenge-count').textContent, '3 / 3');
  assert.equal(view.el('end-challenge-coins').textContent, '+34 ◈');
  delete player.challenges;
  hud.update(player);
  assert.equal(view.el('end-challenges').hidden, true, 'older snapshots do not leave another run summary on screen');
});

test('card follows multiplayer ranking height and reserves mobile action buttons; destroy releases layout observers', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t), hud = new ChallengesHud();
  hud.update(fish());
  assert.equal(view.el('challenge-card').style.top, '315px');
  assert.equal(view.el('challenge-card').style.maxHeight, '309px');
  assert.equal(view.el('challenge-list').style.maxHeight, '194px');
  view.room.offsetHeight = 280;
  view.resize();
  assert.equal(view.el('challenge-card').style.top, '365px');
  assert.ok(parseFloat(view.el('challenge-card').style.top) + parseFloat(view.el('challenge-card').style.maxHeight) <= view.window.innerHeight - 220);
  view.window.innerWidth = 1440;
  view.windowListeners.get('resize')!();
  assert.equal(view.el('challenge-card').style.maxHeight, '369px');
  hud.destroy();
  assert.equal(view.disconnected(), true);
  assert.equal(view.windowListeners.has('resize'), false);
});


test('short landscape keeps a tall ranking and challenge controls inside the usable column', async t => {
  const { ChallengesHud } = await import('../src/challenges.ts');
  const view = dom(t, 844, 390);
  view.room.offsetTop = 85;
  view.room.offsetHeight = 330;
  const hud = new ChallengesHud(); view.cleanup(() => hud.destroy()); hud.update(fish());
  const card = view.el('challenge-card');
  assert.equal(view.room.style.overflowY, 'auto');
  assert.equal(view.room.style.pointerEvents, 'auto');
  assert.ok(parseFloat(view.room.style.maxHeight) < view.room.offsetHeight);
  assert.ok(parseFloat(card.style.top) >= view.room.offsetTop + parseFloat(view.room.style.maxHeight));
  assert.ok(parseFloat(card.style.maxHeight) >= 45);
  assert.ok(parseFloat(card.style.top) + parseFloat(card.style.maxHeight) <= 280);
  view.el('challenge-toggle').onclick!();
  assert.equal(view.el('challenge-list').hidden, false);
  assert.ok(parseFloat(card.style.top) + parseFloat(card.style.maxHeight) <= 280);
  view.room.offsetHeight = 400; view.resize();
  assert.ok(parseFloat(card.style.top) + parseFloat(card.style.maxHeight) <= 280);
  // Landscape touch controls start 204 px above the bottom (74 px high,
  // bottom: 130 px). Keep this whole column clear of that action area.
  Object.assign(view.window, { matchMedia: () => ({ matches: true }) });
  view.windowListeners.get('resize')!();
  assert.ok(parseFloat(card.style.top) + parseFloat(card.style.maxHeight) <= 390 - 204);
  assert.ok(parseFloat(view.room.style.maxHeight) >= 40);
  assert.ok(parseFloat(card.style.maxHeight) >= 45);
  hud.reset();
  assert.equal(view.room.style.maxHeight, '');
  assert.equal(view.room.style.overflowY, '');
  assert.equal(view.room.style.pointerEvents, '');
});
