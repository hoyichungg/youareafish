import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { getInjuryResponseProfile } from '../shared/injury-response.ts';
import { SPECIES } from '../shared/ecology.ts';
import { STAGES, PALETTE, type Food, type Predator } from '../shared/types.ts';

test('every living catalogue entry has a finite locomotion response independent of its size', () => {
  for (const species of SPECIES) {
    const profile = getInjuryResponseProfile({ kind: species.predator ?? species.kind, species: species.id });
    for (const value of Object.values(profile)) if (typeof value === 'number') assert.ok(Number.isFinite(value) && value > 0, species.id);
    assert.ok(profile.escapeSpeed > profile.cruiseSpeed, species.id);
  }
  assert.ok(getInjuryResponseProfile({ kind: 'fish', species: 'whale-shark' }).escapeSpeed > getInjuryResponseProfile({ kind: 'fish', species: 'ocean-sunfish' }).escapeSpeed);
  assert.equal(getInjuryResponseProfile({ kind: 'octopus', species: 'dumbo-octopus' }).mode, 'flee');
});

test('successive real bites preserve burst recovery and can start a new burst only after its cooldown', () => {
  const sim = createSimulation('REACTION', false, () => 0.5);
  const player = sim.addPlayer('biter', '魚', PALETTE[0]);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const prey: Food = { id: 'whale-shark', species: 'whale-shark', kind: 'fish', size: 230, value: 32, x: 8000, y: 6000, depth: 500, angle: 0 };
  sim.foods.push(prey);
  let hits = 0, lastAttack = -1, restarted = false;
  for (let i = 0; i < 180; i++) {
    Object.assign(player, { x: prey.x - prey.size - 20, y: prey.y, depth: prey.depth, stage: 1, food: STAGES[1].min, invulnerable: 1000 });
    sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: prey.id, heading: { x: 1, y: 0 } });
    sim.hazards.length = 0; sim.step(0.05);
    if (player.lastAttack?.id !== lastAttack && player.lastAttack?.kind === 'hit') { hits++; lastAttack = player.lastAttack.id; }
    if (sim.time > 4.1 && sim.time < 8.05) assert.equal(prey.behavior?.state, 'recovering');
    if (sim.time > 8.1 && prey.behavior?.state === 'fleeing') restarted = true;
  }
  assert.ok(hits >= 10); assert.ok(restarted); assert.ok(prey.hp! > 0);
});

test('a bitten predator defends against its actual larger assailant outside its usual targeting rules', () => {
  const sim = createSimulation('DEFEND', false, () => 0.5);
  const player = sim.addPlayer('large', '大魚', PALETTE[0]);
  Object.assign(player, { x: 14000, y: 6000, depth: 1800, size: 70, stage: 4, food: STAGES[4].min, invulnerable: 1000 });
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const predator: Predator = { id: 'angler', species: 'angler', kind: 'angler', size: 42, x: 14100, y: 6000, depth: 1800, angle: 0 };
  sim.predators.push(predator);
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: predator.id, heading: { x: 1, y: 0 } });
  sim.step(0.05); assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(predator.behavior?.state, 'warning');
  sim.setInput(player.id, { x: 0, y: 0, boost: false });
  for (let i = 0; i < 15; i++) sim.step(0.05);
  assert.equal(predator.behavior?.state, 'attacking'); assert.equal(predator.behavior?.targetId, player.id);
  const before = predator.x;
  for (let i = 0; i < 10; i++) sim.step(0.05);
  assert.ok(predator.x < before, 'the wounded ambusher must move towards its assailant, even though ordinary AI would flee this larger fish');
  assert.equal(player.hp, 100, 'spawn protection remains authoritative during defensive pursuit');
});

test('real squid ink interrupts an injured predator tracking its assailant beyond close sensing range', () => {
  const sim = createSimulation('INK-DEFENSE', false, () => 0.5);
  const player = sim.addPlayer('large', '大魚', PALETTE[0]);
  Object.assign(player, { x: 14000, y: 6000, depth: 1800, size: 70, stage: 4, food: STAGES[4].min, invulnerable: 1000 });
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const predator: Predator = { id: 'angler', species: 'angler', kind: 'angler', size: 42, x: 14100, y: 6000, depth: 1800, angle: 0 };
  const squid: Food = { id: 'squid', species: 'giant-squid', kind: 'squid', size: 180, value: 32, x: 13930, y: 6000, depth: 1800, angle: 0 };
  sim.predators.push(predator); sim.foods.push(squid);
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: predator.id, heading: { x: 1, y: 0 } });
  sim.step(0.05); assert.equal(player.lastAttack?.targetId, predator.id); assert.equal(predator.behavior?.state, 'warning');
  sim.setInput(player.id, { x: 0, y: 0, boost: false });
  for (let i = 0; i < 12; i++) sim.step(0.05);
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: squid.id, heading: { x: -1, y: 0 } });
  sim.step(0.05); assert.equal(player.lastAttack?.targetId, squid.id); assert.equal(sim.inkClouds.length, 1);
  sim.setInput(player.id, { x: 0, y: 0, boost: false });
  for (let i = 0; i < 8; i++) sim.step(0.05);
  assert.equal(predator.behavior?.state, 'recovering'); assert.equal(predator.behavior?.targetId, null);
  assert.equal(player.hp, 100);
});
