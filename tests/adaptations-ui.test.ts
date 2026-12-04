import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createRunChallenges } from '../server/run-challenges.ts';
import { ADAPTATIONS, type AdaptationId } from '../shared/adaptations.ts';
import type { Player } from '../shared/types.ts';

if (typeof nodeModule.registerHooks === 'function') nodeModule.registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: 'export default {}', shortCircuit: true } : next(url, context); } });
else nodeModule.register('data:text/javascript,' + encodeURIComponent("export async function load(url,context,next){if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true};return next(url,context)}"), import.meta.url);

function dom(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  type Key = { code: string; stopPropagation(): void; preventDefault(): void };
  type Fake = { hidden: boolean; disabled: boolean; textContent: string; attributes: Map<string, string>; classes: Set<string>; classList: { toggle(name: string, enabled: boolean): void }; onclick: (() => void) | null; listeners: Map<string, (event: Key) => void>; setAttribute(name: string, value: string): void; addEventListener(type: string, fn: (event: Key) => void): void; removeEventListener(type: string): void; focus(): void; focused: boolean };
  const elements = new Map<string, Fake>();
  const el = (id: string): Fake => {
    let found = elements.get(id);
    if (!found) {
      const classes = new Set<string>(), attributes = new Map<string, string>(), listeners = new Map<string, (event: Key) => void>();
      found = { hidden: false, disabled: false, textContent: '', attributes, classes, listeners, onclick: null, focused: false, classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } }, setAttribute(name, value) { attributes.set(name, value); }, addEventListener(type, fn) { listeners.set(type, fn); }, removeEventListener(type) { listeners.delete(type); }, focus() { this.focused = true; } };
      elements.set(id, found);
    }
    return found;
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { getElementById: el } });
  const cleanups: (() => void)[] = [];
  t.after(() => { for (const cleanup of cleanups) cleanup(); if (original) Object.defineProperty(globalThis, 'document', original); else Reflect.deleteProperty(globalThis, 'document'); });
  return { el, cleanup: (fn: () => void) => cleanups.push(fn) };
}

function fish(meals = 3, runId = 'life-1'): Player {
  const challenges = createRunChallenges(runId); challenges.safeMeals = meals;
  return { id: 'fish', alive: true, hp: 60, stamina: 80, food: 6, challenges, adaptation: null } as Player;
}

test('specialty becomes available from server meal progress and waits for a player to open it', async t => {
  const { AdaptationPicker } = await import('../src/adaptations.ts');
  const view = dom(t), sent: unknown[] = [], picker = new AdaptationPicker((...args) => sent.push(args));
  view.cleanup(() => picker.destroy());
  const player = fish(0); picker.update(player);
  assert.equal(view.el('adaptation-panel').hidden, false);
  assert.equal(view.el('adaptation-toggle').disabled, true);
  assert.match(view.el('adaptation-status').textContent, /再吃 3 餐/);
  view.el('adaptation-toggle').onclick!();
  view.el('adaptation-sharp-bite').onclick!();
  assert.equal(sent.length, 0);
  player.challenges!.safeMeals = 2; picker.update(player);
  assert.match(view.el('adaptation-status').textContent, /再吃 1 餐/);
  player.challenges!.safeMeals = 3; picker.update(player);
  assert.equal(view.el('adaptation-toggle').disabled, false);
  assert.equal(view.el('adaptation-options').hidden, true, 'unlocking never opens a disruptive choice automatically');
  view.el('adaptation-toggle').onclick!();
  assert.equal(view.el('adaptation-options').hidden, false);
  assert.equal(view.el('challenge-card').classes.has('choosing-adaptation'), true);
});

test('one pending request carries this life ID; stats and selection only change when acknowledged', async t => {
  const { AdaptationPicker } = await import('../src/adaptations.ts');
  const view = dom(t), sent: [AdaptationId, string][] = [], picker = new AdaptationPicker((...args) => sent.push(args));
  view.cleanup(() => picker.destroy());
  const player = fish(); picker.update(player);
  view.el('adaptation-toggle').onclick!(); view.el('adaptation-sharp-bite').onclick!();
  view.el('adaptation-good-digestion').onclick!();
  assert.deepEqual(sent, [['sharp-bite', 'life-1']]);
  assert.equal(player.adaptation, null);
  assert.equal(player.hp, 60);
  assert.equal(player.stamina, 80);
  assert.match(view.el('adaptation-status').textContent, /正在確認/);
  assert.equal(view.el('adaptation-title').textContent, '生存專長');
  picker.update(structuredClone(player));
  assert.ok(ADAPTATIONS.every(item => view.el(`adaptation-${item.id}`).disabled));
  player.adaptation = 'sharp-bite'; picker.update(player);
  assert.equal(view.el('adaptation-title').textContent, '銳利咬擊');
  assert.equal(view.el('end-adaptation-name').textContent, '銳利咬擊');
  assert.equal(view.el('adaptation-options').hidden, true);
  assert.equal(view.el('adaptation-toggle').disabled, true);
  view.el('adaptation-toggle').onclick!(); view.el('adaptation-good-digestion').onclick!();
  assert.equal(sent.length, 1, 'a confirmed specialty cannot be replaced through the picker');
});

test('a missing or rejected reply allows retry without treating the request as active', async t => {
  const { AdaptationPicker } = await import('../src/adaptations.ts');
  const view = dom(t), sent: unknown[] = [], picker = new AdaptationPicker((...args) => sent.push(args));
  t.mock.timers.enable({ apis: ['setTimeout'] }); view.cleanup(() => picker.destroy());
  picker.update(fish()); view.el('adaptation-toggle').onclick!(); view.el('adaptation-efficient-tail').onclick!();
  t.mock.timers.tick(2999);
  assert.equal(view.el('adaptation-efficient-tail').disabled, true);
  t.mock.timers.tick(1);
  assert.equal(view.el('adaptation-efficient-tail').disabled, false);
  assert.match(view.el('adaptation-status').textContent, /尚未確認/);
  view.el('adaptation-efficient-tail').onclick!();
  assert.equal(sent.length, 2);
  picker.reject();
  assert.equal(view.el('adaptation-efficient-tail').disabled, false);
  picker.update({ ...fish(), adaptation: 'efficient-tail' });
  t.mock.timers.tick(3000);
  assert.equal(view.el('adaptation-title').textContent, '省力尾鰭');
  assert.doesNotMatch(view.el('adaptation-status').textContent, /尚未確認/);
});

test('capture and airborne states close choices; returning safely restores availability', async t => {
  const { AdaptationPicker } = await import('../src/adaptations.ts');
  const view = dom(t), sent: unknown[] = [], picker = new AdaptationPicker((...args) => sent.push(args));
  view.cleanup(() => picker.destroy());
  for (const restriction of ['fishing', 'netCapture', 'seagullStruggle', 'airborne'] as const) {
    const player = fish(); picker.update(player); view.el('adaptation-toggle').onclick!();
    Object.assign(player, { [restriction]: {} }); picker.update(player);
    assert.equal(view.el('adaptation-options').hidden, true);
    assert.equal(view.el('adaptation-toggle').disabled, true);
    assert.match(view.el('adaptation-status').textContent, restriction === 'airborne' ? /回到水中/ : /先脫困/);
    view.el('adaptation-sharp-bite').onclick!();
    assert.equal(sent.length, 0);
    delete player[restriction]; picker.update(player);
    assert.equal(view.el('adaptation-toggle').disabled, false);
  }
});

test('new lives clear pending requests and summaries; death keeps the acknowledged specialty only', async t => {
  const { AdaptationPicker } = await import('../src/adaptations.ts');
  const view = dom(t), sent: unknown[] = [], picker = new AdaptationPicker((...args) => sent.push(args));
  t.mock.timers.enable({ apis: ['setTimeout'] }); view.cleanup(() => picker.destroy());
  picker.update(fish()); view.el('adaptation-toggle').onclick!(); view.el('adaptation-good-digestion').onclick!();
  t.mock.timers.tick(2500);
  picker.update(fish(0, 'life-2'));
  t.mock.timers.tick(500);
  assert.match(view.el('adaptation-status').textContent, /再吃 3 餐/);
  assert.equal(view.el('end-adaptation-name').textContent, '尚未選擇');
  const dead = { ...fish(3, 'life-2'), alive: false, adaptation: 'good-digestion' as const };
  picker.update(dead);
  assert.equal(view.el('adaptation-panel').hidden, true);
  assert.equal(view.el('end-adaptation').hidden, false);
  assert.equal(view.el('end-adaptation-name').textContent, '高效消化');
  view.el('adaptation-good-digestion').onclick!();
  assert.equal(sent.length, 1);
  picker.reset();
  assert.equal(view.el('end-adaptation').hidden, true);
  assert.equal(view.el('challenge-card').classes.has('choosing-adaptation'), false);
  picker.update({ ...fish(), challenges: undefined });
  assert.equal(view.el('adaptation-panel').hidden, true);
});

test('focused specialty controls keep native keys local and Escape closes without opening help', async t => {
  const { AdaptationPicker } = await import('../src/adaptations.ts');
  const view = dom(t), picker = new AdaptationPicker(() => {});
  view.cleanup(() => picker.destroy()); picker.update(fish()); view.el('adaptation-toggle').onclick!();
  const listener = view.el('adaptation-panel').listeners.get('keydown')!;
  let stopped = 0, prevented = 0;
  for (const code of ['KeyW', 'KeyF', 'Space', 'ArrowDown']) listener({ code, stopPropagation() { stopped++; }, preventDefault() { prevented++; } });
  assert.equal(stopped, 4); assert.equal(prevented, 0, 'Space still activates buttons and arrows still scroll');
  assert.equal(view.el('adaptation-panel').listeners.has('keyup'), false, 'keyup must release fish controls held before entering the picker');
  listener({ code: 'Escape', stopPropagation() { stopped++; }, preventDefault() { prevented++; } });
  assert.equal(stopped, 5); assert.equal(prevented, 1);
  assert.equal(view.el('adaptation-options').hidden, true);
  assert.equal(view.el('adaptation-toggle').focused, true);
  picker.destroy();
  assert.equal(view.el('adaptation-panel').listeners.size, 0);
  assert.equal(view.el('adaptation-toggle').onclick, null);
});
