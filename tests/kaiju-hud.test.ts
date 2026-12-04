import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import type { Player, RoomSnapshot } from '../shared/types';

if (typeof nodeModule.registerHooks === 'function') nodeModule.registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: 'export default {}', shortCircuit: true } : next(url, context); } });
else nodeModule.register('data:text/javascript,' + encodeURIComponent("export async function load(url,context,next){if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true};return next(url,context)}"), import.meta.url);

const hudModule = () => import('../src/kaiju-hud.ts');
const fish = (overrides: Partial<Player> = {}): Player => ({ id: 'hero', x: 500, y: 500, depth: 50, size: 46, alive: true, ...overrides } as Player);
const monster = (overrides: Partial<Player> = {}): Player => fish({ size: 110, kaiju: { startedAt: 100, kills: 3, atomicReadyAt: 110, atomicUntil: 103 }, ...overrides });
const ocean = (overrides: Partial<RoomSnapshot> = {}): RoomSnapshot => ({ room: 'TESTS', public: false, tick: 1, time: 110, players: [], foods: [], predators: [], hazards: [], event: { kind: 'calm', title: '', description: '', remaining: 10, direction: { x: 0, y: 0 } }, ...overrides });
const emergency = (level = 1) => ({ startedAt: 100, level, nextEscalationAt: 145, activePlayerIds: ['hero'] });

test('ordinary play stays clear until a nearby human meal or ram opportunity exists', async () => {
  const { getKaijuHudView } = await hudModule();
  assert.equal(getKaijuHudView(fish(), ocean()).mode, 'hidden');
  const boat = { id: 'boat', x: 600, y: 500, state: 'floating' } as NonNullable<RoomSnapshot['boats']>[number];
  assert.equal(getKaijuHudView(fish({ size: 16 }), ocean({ boats: [boat] })).mode, 'hidden');
  const view = getKaijuHudView(fish(), ocean({ boats: [boat] }));
  assert.equal(view.mode, 'objective');
  assert.match(view.detail, /向上衝撞漁船/);
  assert.equal(getKaijuHudView(fish({ depth: 500 }), ocean({ boats: [boat] })).mode, 'hidden');
  assert.equal(getKaijuHudView(fish({ x: 8000 }), ocean({ boats: [boat] })).mode, 'hidden');
});

test('small fish can see the mutation objective when human meat is already nearby', async () => {
  const { getKaijuHudView } = await hudModule();
  const foods = [{ id: 'human-meat', x: 510, y: 500, kind: 'meat', sourceKind: 'castaway', value: 8, size: 18 }] as RoomSnapshot['foods'];
  const view = getKaijuHudView(fish({ size: 16 }), ocean({ foods }));
  assert.equal(view.mode, 'objective');
  assert.match(view.detail, /吃下肉塊/);
  assert.equal(view.atomicReady, false);
});

test('each military stage announces the following reinforcement, and later levels keep escalating', async () => {
  const { getKaijuHudView } = await hudModule();
  for (const [index, name] of ['直升機', '坦克車', '戰鬥機', '潛水艇', '火力再升級', '火力再升級'].entries()) {
    const view = getKaijuHudView(monster(), ocean({ emergency: emergency(index + 1) }));
    assert.match(view.detail, new RegExp(name));
    assert.match(view.detail, /35 秒後/);
    assert.match(view.title, new RegExp(`Lv.${index + 1}`));
  }
});

test('atomic readiness follows authoritative cooldown and firing duration', async () => {
  const { getKaijuHudView } = await hudModule();
  const p = monster();
  const cooling = getKaijuHudView(p, ocean({ time: 107.1, emergency: emergency() }));
  assert.equal(cooling.atomicReady, false);
  assert.match(cooling.atomicLabel, /3s/);
  assert.ok(cooling.cooldownFraction > 0 && cooling.cooldownFraction < 1);
  const ready = getKaijuHudView(p, ocean({ time: 110, emergency: emergency() }));
  assert.equal(ready.atomicReady, true);
  assert.equal(ready.cooldownFraction, 1);
  assert.match(ready.atomicDescription, /波及其他玩家/);
  const firing = getKaijuHudView(monster({ kaiju: { ...p.kaiju!, atomicUntil: 111 } }), ocean({ emergency: emergency() }));
  assert.equal(firing.atomicReady, false);
  assert.match(firing.atomicLabel, /釋放中/);
});

test('monster stats use mutation start time and reset on a new life', async () => {
  const { getKaijuHudView } = await hudModule();
  const view = getKaijuHudView(monster(), ocean({ time: 172, emergency: emergency(2) }));
  assert.equal(view.stats, '存活 01:12 · 擊破 3');
  const dead = getKaijuHudView(monster({ alive: false }), ocean({ emergency: emergency(2) }));
  assert.equal(dead.mode, 'hidden');
  assert.equal(dead.atomicReady, false);
  const respawned = getKaijuHudView(fish({ size: 16 }), ocean());
  assert.equal(respawned.mode, 'hidden');
  assert.equal(respawned.stats, '');
});

test('ordinary players receive a stage countdown and explicit collateral warning without atomic controls', async () => {
  const { getKaijuHudView } = await hudModule();
  const view = getKaijuHudView(fish(), ocean({ emergency: emergency(2) }));
  assert.equal(view.mode, 'observer');
  assert.match(view.title, /坦克車/);
  assert.match(view.title, /35 秒後/);
  assert.equal(view.detail, '砲火與原子吐息會波及所有玩家');
  assert.equal(view.atomicReady, false);
});

function fakeDom(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const classes = () => {
    const values = new Set<string>();
    return { values, toggle(name: string, active: boolean) { if (active) values.add(name); else values.delete(name); }, remove(name: string) { values.delete(name); } };
  };
  const document = { body: { classList: classes() }, createElement: (_tag: string) => makeElement() };
  const makeElement = () => {
    const queries = new Map<string, ReturnType<typeof makeLeaf>>();
    const element = { ...makeLeaf(), ownerDocument: document, dataset: {} as Record<string, string>, innerHTML: '', id: '', removed: false, querySelector(selector: string) { if (!queries.has(selector)) queries.set(selector, makeLeaf()); return queries.get(selector)!; }, remove() { element.removed = true; } };
    return element;
  };
  function makeLeaf() {
    const listeners = new Map<string, () => void>();
    return { hidden: false, disabled: false, textContent: '', classList: classes(), attributes: new Map<string, string>(), listeners, style: { setProperty() {} }, setAttribute(name: string, value: string) { this.attributes.set(name, value); }, addEventListener(type: string, fn: () => void) { listeners.set(type, fn); }, removeEventListener(type: string) { listeners.delete(type); } };
  }
  let root: ReturnType<typeof makeElement>;
  const container = { append(element: typeof root) { root = element; } };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'document', original); else Reflect.deleteProperty(globalThis, 'document'); });
  return { container: container as unknown as HTMLElement, root: () => root!, classes: document.body.classList.values };
}

test('atomic button rejects cooldown and stale reset clicks, and destroy removes its listener', async t => {
  const { KaijuHud } = await hudModule();
  const dom = fakeDom(t);
  let sent = 0;
  const hud = new KaijuHud(dom.container, () => sent++);
  const button = dom.root().querySelector('#kaiju-atomic');
  hud.update(monster(), ocean({ emergency: emergency() }));
  assert.equal(button.disabled, false);
  assert.ok(dom.classes.has('kaiju-active'));
  button.listeners.get('click')!();
  assert.equal(sent, 1);
  hud.update(monster(), ocean({ time: 105, emergency: emergency() }));
  assert.equal(button.disabled, true);
  button.listeners.get('click')!();
  assert.equal(sent, 1);
  hud.reset();
  assert.equal(dom.root().hidden, true);
  assert.equal(dom.classes.size, 0);
  button.listeners.get('click')!();
  assert.equal(sent, 1);
  hud.destroy();
  assert.equal(button.listeners.has('click'), false);
  assert.equal(dom.root().removed, true);
});
