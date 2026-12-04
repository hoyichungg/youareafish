import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { KaijuEncounter } from '../server/kaiju.ts';
import { KAIJU_RULES, MILITARY_ORDER, atomicOrigin, isInsideAtomicBreath } from '../shared/kaiju.ts';
import type { MilitaryKind, MilitaryUnit } from '../shared/kaiju.ts';
import type { Player } from '../shared/types.ts';

function scene() {
  const room = createSimulation('KAIJU', false, () => .25);
  room.foods.length = room.predators.length = room.hazards.length = room.boats.length = room.castaways.length = room.seagulls.length = 0;
  const player = room.addPlayer('hero', 'Hero', '#f6bf64');
  player.x = 8000; player.y = 8000; player.depth = 40; player.angle = 0; player.invulnerable = 0;
  room.foods.length = 0;
  return { room, player };
}
function monster() {
  const state = scene();
  state.room.foods.push({ id: 'human-meal', kind: 'meat', sourceKind: 'castaway', x: state.player.x, y: state.player.y, depth: 40, size: 6, value: 8, expiresAt: 30 });
  state.room.step(.05);
  state.player.invulnerable = 0;
  return state;
}
function unit(kind: MilitaryKind, x: number, y: number, depth = 0, hp = 180): MilitaryUnit {
  return { id: `fixture-${kind}-${x}-${y}`, kind, x, y, depth, angle: Math.PI, size: 50, hp, maxHp: hp, targetId: 'hero', fireAt: 9999 };
}
const kill = (player: Player, reason: string) => { player.hp = 0; player.alive = false; player.deathReason = reason; };

test('kaiju: only consumed human meat triggers one mutation and a room emergency', () => {
  const { room, player } = scene();
  room.foods.push({ id: 'fish-meal', kind: 'meat', sourceKind: 'fish', x: player.x, y: player.y, depth: 40, size: 6, value: 8, expiresAt: 30 });
  room.step(.05); assert.equal(player.kaiju, undefined); assert.equal(room.snapshot().emergency, undefined);
  room.foods.push({ id: 'human-meal', kind: 'meat', sourceKind: 'castaway', x: player.x, y: player.y, depth: 40, size: 6, value: 8, expiresAt: 30 });
  room.step(.05);
  assert.equal(player.size, KAIJU_RULES.size); assert.equal(player.hp, KAIJU_RULES.maxHp);
  assert.equal(room.players.get(player.id)?.kaiju?.startedAt, room.time); assert.equal(player.recentMeals?.at(-1)?.kind, 'castaway');
  assert.deepEqual(room.snapshot().emergency?.activePlayerIds, ['hero']);
  assert.equal(room.kaiju.mutate(player, room.time + 5), false, 'cannot refill health or restart a monster life');
  assert.ok(room.snapshot().military?.every(value => value.kind === 'ship'));
});

test('kaiju: killing a human without consuming their drop does not mutate', () => {
  const { room, player } = scene();
  player.size = 46;
  room.castaways.push({ id: 'human', boatId: 'boat', kind: 'castaway', x: player.x + 92, y: player.y, depth: 10, angle: 0, phase: 'swimming', age: 0, velocity: { x: 0, y: 0 }, size: 18, hp: 1, maxHp: 18, value: 8, expiresAt: 30 });
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: 'human', heading: { x: 1, y: 0, depth: -.2 } });
  room.step(.05);
  assert.equal(room.castaways.length, 0);
  assert.equal(room.foods.filter(food => food.sourceKind === 'castaway').length, 1);
  assert.equal(player.kaiju, undefined);
});

test('kaiju: escalating military unlocks ships, helicopters, tanks, fighters, submarines in that order', () => {
  const { player } = scene(), encounter = new KaijuEncounter(() => .25), players = new Map([[player.id, player]]);
  encounter.mutate(player, 0); player.invulnerable = 1e9;
  for (let level = 1; level <= 5; level++) {
    const time = (level - 1) * KAIJU_RULES.escalationSeconds;
    encounter.update(players, time, .05, kill);
    assert.equal(encounter.emergency?.level, level);
    assert.ok(encounter.units.some(value => value.kind === MILITARY_ORDER[level - 1]));
    assert.ok(encounter.units.every(value => MILITARY_ORDER.indexOf(value.kind) < level));
    encounter.update(players, time + 44.999, .05, kill);
    assert.equal(encounter.emergency?.level, level);
  }
  encounter.update(players, 3600, .05, kill);
  assert.equal(encounter.emergency?.level, 81, 'difficulty keeps advancing after submarines arrive');
});

test('kaiju: atomic breath destroys multiple military units and affects other players inside the same cone', () => {
  const { room, player } = monster();
  const origin = atomicOrigin(player);
  const ordinary = room.addPlayer('fish', 'Fish', '#f6bf64');
  ordinary.x = player.x + 700; ordinary.y = player.y; ordinary.depth = 20; ordinary.invulnerable = 0;
  const otherMonster = room.addPlayer('rival', 'Rival', '#f6bf64');
  room.kaiju.mutate(otherMonster, room.time);
  otherMonster.x = player.x + 850; otherMonster.y = player.y + 60; otherMonster.depth = 40; otherMonster.invulnerable = 0;
  const safe = room.addPlayer('safe', 'Safe', '#f6bf64');
  safe.x = player.x + 700; safe.y = player.y + 600; safe.depth = 40; safe.invulnerable = 0;
  room.kaiju.units.length = 0;
  const ship = unit('ship', player.x + 650, player.y), helicopter = unit('helicopter', player.x + 1100, player.y, -200), behind = unit('tank', player.x - 100, player.y);
  room.kaiju.units.push(ship, helicopter, behind);
  room.kaiju.attack(player, { x: 0, y: 0, boost: false, atomicBreath: true }, room.time, room.players, kill);
  assert.equal(player.kaiju?.kills, 2); assert.equal(room.kaiju.units.length, 1); assert.equal(room.kaiju.units[0].id, behind.id);
  assert.equal(ordinary.alive, false); assert.match(ordinary.deathReason!, /原子吐息/);
  assert.equal(otherMonster.hp, KAIJU_RULES.maxHp - KAIJU_RULES.atomicDamage);
  assert.equal(safe.hp, 100); assert.equal(player.hp, KAIJU_RULES.maxHp);
  assert.deepEqual(player.kaiju?.atomicOrigin, origin);
});

test('kaiju: breath cooldown is authoritative, stale inputs expire and normal fish cannot cast', () => {
  const { room, player } = monster();
  const target = unit('tank', player.x + 650, player.y, 0, 1000);
  room.kaiju.units.length = 0; room.kaiju.units.push(target);
  const request = { x: 0, y: 0, boost: false, atomicBreath: true };
  room.setInput(player.id, request); room.step(.05);
  const readyAt = player.kaiju!.atomicReadyAt;
  assert.equal(target.hp, 700);
  for (let index = 0; index < 5; index++) { room.setInput(player.id, request); room.step(.05); }
  assert.equal(target.hp, 700); assert.equal(player.kaiju!.atomicReadyAt, readyAt);
  room.time = readyAt + 1; room.step(.05);
  assert.equal(player.kaiju!.atomicReadyAt, readyAt, 'old held packets cannot auto-cast after cooldown');
  const ordinary = room.addPlayer('ordinary', 'Ordinary', '#f6bf64');
  room.setInput(ordinary.id, request); room.step(.05); assert.equal(ordinary.kaiju, undefined);
});

test('kaiju: military swept projectile collision and explosion collateral each damage a victim once', () => {
  const { room, player } = monster();
  player.x = 8000; player.y = 8000; player.depth = 40;
  const bystander = room.addPlayer('bystander', 'Bystander', '#f6bf64');
  bystander.x = 7900; bystander.y = 8000; bystander.depth = 40; bystander.invulnerable = 0;
  const otherMonster = room.addPlayer('rival', 'Rival', '#f6bf64');
  room.kaiju.mutate(otherMonster, room.time); otherMonster.x = 8030; otherMonster.y = 8000; otherMonster.depth = 40; otherMonster.invulnerable = 0;
  const safe = room.addPlayer('safe', 'Safe', '#f6bf64'); safe.x = 8500; safe.y = 8000; safe.depth = 40; safe.invulnerable = 0;
  room.kaiju.projectiles.push({ id: 'shell', kind: 'shell', sourceId: 'ship', targetId: player.id, x: 7800, y: 8000, depth: 40, velocity: { x: 1000, y: 0, depth: 0 }, damage: 55, radius: 10, expiresAt: 10 });
  room.kaiju.update(room.players, room.time + .25, .25, kill);
  assert.equal(bystander.hp, 45, 'direct collision does not also apply splash twice');
  assert.equal(player.hp, KAIJU_RULES.maxHp - 55); assert.equal(otherMonster.hp, KAIJU_RULES.maxHp - 55);
  assert.equal(safe.hp, 100); assert.equal(room.kaiju.projectiles.some(shot => shot.id === 'shell'), false);
});

test('kaiju: every military type can be destroyed by close combat and kills heal only up to maximum', () => {
  const { room, player } = monster();
  room.kaiju.units.length = 0;
  player.hp = KAIJU_RULES.maxHp - 5;
  for (const [index, kind] of MILITARY_ORDER.entries()) {
    const target = unit(kind, player.x + 160, player.y, player.depth, 90);
    room.kaiju.units.push(target);
    room.kaiju.attack(player, { x: 0, y: 0, boost: false, bite: true }, 1 + index, room.players, kill);
    assert.equal(room.kaiju.units.includes(target), false);
  }
  assert.equal(player.kaiju?.kills, 5); assert.equal(player.hp, KAIJU_RULES.maxHp);
});

test('kaiju: melee can hit nearby players but cannot reach behind or across the map', () => {
  const { room, player } = monster(); room.kaiju.units.length = 0;
  const victim = room.addPlayer('victim', 'Victim', '#f6bf64'); victim.x = player.x + 170; victim.y = player.y; victim.depth = 40; victim.invulnerable = 0;
  room.kaiju.attack(player, { x: 0, y: 0, boost: false, bite: true }, 1, room.players, kill);
  assert.equal(victim.hp, 5);
  victim.invulnerable = 0; victim.x = player.x - 170;
  room.kaiju.attack(player, { x: 0, y: 0, boost: false, bite: true }, 2, room.players, kill);
  assert.equal(victim.hp, 5);
});

test('kaiju: death, respawn and disconnect clean military ownership without ending another monster encounter', () => {
  const { room, player } = monster();
  const rival = room.addPlayer('rival', 'Rival', '#f6bf64'); room.kaiju.mutate(rival, room.time);
  room.kaiju.sync(room.players, room.time);
  const startedAt = room.snapshot().emergency!.startedAt;
  kill(player, 'test'); room.step(.05);
  assert.deepEqual(room.snapshot().emergency?.activePlayerIds, [rival.id]);
  assert.equal(room.snapshot().emergency?.startedAt, startedAt);
  const reborn = room.respawn(player.id)!;
  assert.equal(reborn.kaiju, undefined); assert.equal(reborn.hp, 100);
  room.removePlayer(rival.id);
  assert.equal(room.snapshot().emergency, undefined); assert.equal(room.kaiju.units.length, 0); assert.equal(room.kaiju.projectiles.length, 0);
});

test('kaiju: military units and projectiles stay bounded through prolonged escalation', () => {
  const { player } = scene(), encounter = new KaijuEncounter(() => .25), players = new Map([[player.id, player]]);
  encounter.mutate(player, 0); player.invulnerable = 1e9;
  for (let index = 0; index < 1000; index++) encounter.update(players, index * 2, .25, kill);
  assert.ok(encounter.units.length <= KAIJU_RULES.maximumUnits);
  assert.ok(encounter.projectiles.length <= KAIJU_RULES.maximumProjectiles);
  assert.ok(encounter.blasts.length <= KAIJU_RULES.maximumBlasts);
});

test('kaiju: atomic volume respects depth, finite heading and the forward range', () => {
  const origin = { x: 0, y: 0, depth: 0 }, heading = { x: 1, y: 0, depth: 0 };
  assert.equal(isInsideAtomicBreath(origin, heading, { x: 700, y: 0, depth: 90, size: 30 }), true);
  for (const target of [{ x: -1, y: 0, depth: 0, size: 30 }, { x: 1700, y: 0, depth: 0, size: 30 }, { x: 700, y: 0, depth: 500, size: 30 }]) assert.equal(isInsideAtomicBreath(origin, heading, target), false);
  assert.equal(isInsideAtomicBreath(origin, { x: NaN, y: 0 }, { x: 1, y: 0, size: 30 }), false);
});
