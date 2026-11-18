import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { SPECIES, OCEAN_MAX_DEPTH, getMaxDepth, playerSeafloorLimit } from '../shared/ecology.ts';
import { DEEP_PREDATOR_RULES, getDeepPredatorDamage, getDeepPredatorProfile } from '../shared/deep-predators.ts';
import { PALETTE, type Food, type Predator } from '../shared/types.ts';

test('deep predation is an explicit ecological whitelist and overwhelming damage uses actual relative size', () => {
  const hostile = SPECIES.filter(species => getDeepPredatorProfile({ species: species.id })).map(species => species.id).sort();
  assert.deepEqual(hostile, ['angler', 'dragonfish', 'fangtooth', 'giant-squid', 'gulper-eel', 'viperfish']);
  const attacker = { species: 'angler', size: 44, x: 0, y: 0, depth: 1700 };
  assert.equal(getDeepPredatorDamage(attacker, { x: 0, y: 0, depth: 1700, size: 20 }), 100);
  assert.equal(getDeepPredatorDamage(attacker, { x: 0, y: 0, depth: 1700, size: 20.01 }), 60);
  assert.equal(getDeepPredatorDamage(attacker, { x: 0, y: 0, depth: 1700, size: 40 }), 34);
  assert.equal(getDeepPredatorDamage({ ...attacker, depth: 260 }, { x: 0, y: 0, depth: 260, size: 16 }), 34);
  for (const id of ['dumbo-octopus', 'vampire-squid', 'giant-phantom-jelly', 'sea-pig', 'whale-shark']) assert.equal(getDeepPredatorProfile({ species: id }), undefined);
});

test('the youngest fish crosses every former unlock boundary and stops only at its physical seabed envelope', () => {
  const sim = createSimulation('UNLOCKED', false, () => 0.5), player = sim.addPlayer('small', '幼魚', PALETTE[0]);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  Object.assign(player, { x: 27200, y: 10800, invulnerable: 1000 });
  for (const boundary of [620, 2000, 5000, 7500]) {
    player.depth = boundary - 1;
    sim.setInput(player.id, { x: 0, y: 0, dive: 1, boost: false }); sim.step(0.05);
    assert.ok(player.depth > boundary); assert.equal(player.depthLimited, false); assert.equal(player.hp, 100);
  }
  player.depth = 8890;
  for (let i = 0; i < 30; i++) { sim.setInput(player.id, { x: 0, y: 0, dive: 1, boost: false }); sim.step(0.05); }
  assert.equal(player.depth, playerSeafloorLimit(player.x, player.y, player.size, player.pitch));
  assert.equal(player.depthLimited, true); assert.equal(player.stage, 0); assert.equal(player.hp, 100);
  for (let stage = 0; stage < 5; stage++) assert.equal(getMaxDepth(stage), OCEAN_MAX_DEPTH);
});

test('a natural ambush warns before contact, kills an outmatched juvenile and leaves a grown fish an escape window', () => {
  for (const [size, stage, expectedHp] of [[16, 0, 0], [28, 2, 40]] as const) {
    const sim = createSimulation('AMBUSH', false, () => 0.5), player = sim.addPlayer('prey', '魚', PALETTE[0]);
    Object.assign(player, { x: 14000, y: 10800, depth: 1700, size, stage, invulnerable: 0 });
    sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
    const angler: Predator = { id: 'ambusher', species: 'angler', kind: 'angler', size: 47, angle: Math.PI, x: 14100, y: 10800, depth: 1700 };
    sim.predators.push(angler);
    for (let i = 0; i < 14; i++) { sim.step(0.05); assert.equal(player.hp, 100); assert.equal(angler.behavior?.state, 'warning'); }
    for (let i = 0; i < 35; i++) sim.step(0.05);
    assert.equal(player.hp, expectedHp); assert.equal(player.alive, expectedHp > 0);
    assert.equal(angler.behavior?.state, 'recovering'); assert.ok(angler.behavior.remaining < DEEP_PREDATOR_RULES.recoverySeconds);
  }
});

test('a giant squid can defeat a juvenile only when a real extended club crosses that fish', () => {
  const sim = createSimulation('DEEP-SQUID', false, () => 0.5), player = sim.addPlayer('small', '幼魚', PALETTE[0]);
  Object.assign(player, { x: 14440, y: 10800, depth: 1800, invulnerable: 0 });
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const squid: Food = { id: 'giant', species: 'giant-squid', kind: 'squid', size: 180, value: 32, angle: 0, x: 14000, y: 10800, depth: 1800 };
  sim.foods.push(squid);
  for (let i = 0; i < 15; i++) { sim.step(0.05); assert.equal(player.hp, 100); }
  for (let i = 0; i < 6; i++) sim.step(0.05);
  assert.equal(squid.tentacleAttack?.hit, true); assert.equal(player.hp, 0); assert.equal(player.alive, false);
});
