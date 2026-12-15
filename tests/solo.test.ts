import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, type ClientMessage, type ServerMessage } from '../shared/types.ts';
import { ProfileClient } from '../src/profile-client.ts';
import { runHistory } from '../src/progress.ts';
import { createSoloProfile, SoloSession } from '../src/solo.ts';

function memoryStorage() {
  const rows = new Map<string, string>();
  return {
    rows,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value); },
    removeItem: (key: string) => { rows.delete(key); },
  };
}

const join: ClientMessage = { type: 'join', mode: 'quick', name: '小魚', color: PALETTE[0], species: 'reef-shark' };

test('solo: no fetch, independent progress, local fish selection and unlocks survive reopening', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('no network'); });
  const storage = memoryStorage();
  storage.rows.set('fish:profile:wss%3A%2F%2Focean.example%2Fws:other:token', 'online-only');
  const profile = createSoloProfile(storage);
  await profile.load();
  assert.equal(profile.getState().status, 'ready');
  assert.equal(await profile.unlock('barracuda'), false);
  assert.equal(profile.select('reef-shark'), false);
  assert.equal(profile.select('mackerel'), true);

  t.mock.timers.enable({ apis: ['setInterval'] });
  const room = createSimulation('SOLO', false, () => .5);
  const replies: ServerMessage[] = [];
  const session = new SoloSession(profile, message => {
    replies.push(message);
    if (message.type === 'profile') assert.ok(profile.applyProfile(message.profile));
  }, room);
  t.after(() => session.close());
  session.send(join);
  assert.equal(replies.length, 0, 'a join cannot re-enter the input handler');
  await Promise.resolve();
  assert.deepEqual(replies.map(m => m.type), ['welcome', 'snapshot']);
  const first = replies[1];
  assert.ok(first.type === 'snapshot');
  const me = first.snapshot.players[0];
  assert.equal(me.species, 'mackerel', 'only the selected, owned species can enter');
  assert.ok(me.challenges, 'a new life starts the original survival challenges');
  const player = room.players.get(me.id)!;
  room.foods.length = room.predators.length = 0;
  const { x, y, depth } = player;
  for (let i = 0; i < 3; i++) {
    room.foods.push({ id: 'meal' + i, x, y, depth, kind: 'meat', size: 10, value: 20, species: 'prawn', sourceKind: 'shrimp' });
  }
  room.foods.push({ id: 'view', x: x + 100, y, depth, kind: 'shrimp', size: 10, value: 2, species: 'prawn' });
  session.send({ type: 'input', input: { x: 1, y: 0, boost: false } });
  t.mock.timers.tick(500);
  await Promise.resolve();
  assert.equal(room.tick, 10);
  assert.equal(first.snapshot.tick, 0);
  assert.equal(me.food, 0);
  assert.equal(me.x, x);
  assert.ok(player.x > x);
  assert.equal(profile.getState().profile?.lifetimeXp, 60);
  assert.equal(profile.getState().profile?.coins, 66, 'three safe meals add six bonus coins');
  assert.ok(profile.getState().profile?.discoveredSpecies?.includes('prawn'));
  session.send({ type: 'adapt', adaptation: 'sharp-bite', runId: me.challenges!.runId });
  assert.equal(player.adaptation, 'sharp-bite');
  player.alive = false;
  assert.ok(await profile.unlock('barracuda'));
  assert.ok(await profile.unlock('barracuda'));
  assert.ok(profile.select('barracuda'));
  session.send({ type: 'respawn' });
  const reborn = room.players.get(me.id)!;
  assert.equal(reborn.species, 'barracuda');
  assert.equal(reborn.food, 0);
  assert.equal(reborn.adaptation, null);
  session.close();

  const restored = createSoloProfile(storage);
  await restored.load();
  assert.equal(restored.getState().selected, 'barracuda');
  assert.equal(restored.getState().profile?.coins, 6);
  assert.equal(restored.getState().profile?.lifetimeXp, 60);
  assert.ok(restored.getState().profile?.discoveredSpecies?.includes('prawn'));
  assert.equal(storage.rows.get('fish:profile:wss%3A%2F%2Focean.example%2Fws:other:token'), 'online-only');
  assert.equal(network.mock.callCount(), 0);
  assert.throws(() => new SoloSession(new ProfileClient('wss://ocean.example/ws', { storage }), () => {}), /本機存檔/);
});

test('solo: a background tab pauses, and closing cancels queued replies and future simulation steps', async t => {
  const blocked = () => { throw new Error('private browsing'); };
  const profile = createSoloProfile({ getItem: blocked, setItem: blocked, removeItem: blocked });
  await profile.load();
  assert.equal(profile.getState().status, 'ready');
  assert.equal(profile.getState().storageWarning, true);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const document = { hidden: true };
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'document', prior);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  const room = createSimulation('SOLO');
  const replies: ServerMessage[] = [];
  const session = new SoloSession(profile, m => replies.push(m), room);
  session.send(join);
  session.send(join);
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.equal(room.time, 0);
  assert.equal(replies.length, 2);
  session.setPaused(true);
  document.hidden = false;
  t.mock.timers.tick(40000);
  assert.equal(session.paused, true);
  assert.equal(room.time, 0, 'a long pause does not advance the ocean');
  session.setPaused(false);
  t.mock.timers.tick(50);
  assert.equal(room.tick, 1);
  session.close();
  session.close();
  session.send(join);
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.equal(room.tick, 1);
  assert.equal(replies.length, 2);
  assert.equal(room.players.size, 0);
});

test('solo: local high scores stay independent of the existing online record', t => {
  const storage = memoryStorage();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const solo = runHistory(true), online = runHistory(false);
  storage.setItem('fish:personal-best:v1', JSON.stringify({ food: 12, survived: 120, runs: 2 }));
  assert.equal(solo.readBest().runs, 0);
  solo.saveRun(42, 22);
  assert.deepEqual(online.readBest(), { food: 12, survived: 120, runs: 2 });
  online.saveRun(10, 151);
  assert.deepEqual(online.readBest(), { food: 12, survived: 151, runs: 3 });
  assert.deepEqual(runHistory(true).readBest(), { food: 42, survived: 22, runs: 1 });
});
