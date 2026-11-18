import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOOD_SCENT_RULES, canSmellBlood, hasBleedingWound, isBloodScentHunter, isBloodScentSource, type BloodScent } from '../shared/blood-scent.ts';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, type Food } from '../shared/types.ts';

test('blood sensing has finite wound, range and depth boundaries and respects the hunter diet', () => {
  const source = {id: 'fish', alive: true, hp: 30, size: 16, bleedingUntil: 10, x: 14000, y: 10800, depth: 700};
  const mark: BloodScent = {sourceId: source.id, sourceKind: 'player', createdAt: 0, expiresAt: 10, x: source.x, y: source.y, depth: source.depth};
  const shark = {id: 'shark', kind: 'shark', species: 'shark', size: 64, x: 14900, y: 10800, depth: 700};
  assert.equal(isBloodScentSource(source, 0), true);
  assert.equal(isBloodScentSource({...source, hp: 30.01}, 0), false);
  const oldHit = {...source, bleedingUntil: undefined, lastHitAt: 0};
  assert.equal(isBloodScentSource(oldHit, 0), false);
  assert.equal(isBloodScentSource(source, 10), false);
  assert.equal(canSmellBlood(shark, source, mark, 1), true);
  assert.equal(canSmellBlood({...shark, x: shark.x+.01}, source, mark, 1), false);
  assert.equal(canSmellBlood({...shark, x: source.x+300, depth: source.depth+BLOOD_SCENT_RULES.depthRange+.01}, source, mark, 1), false);
  assert.equal(canSmellBlood({...shark, x: source.x+300}, source, {...mark, createdAt: 2}, 1), false);
  assert.equal(canSmellBlood(shark, {...source, size: 100}, mark, 1), false);
  for (const species of ['whale-shark', 'blue-whale', 'manta-ray', 'angler']) assert.equal(isBloodScentHunter({species, kind: species === 'angler' ? 'angler' : 'fish'}), false);
});

test('the authoritative wound survives a damage grace period without making protected fish smell targets', () => {
  const source = {id: 'fish', alive: true, hp: 20, size: 16, bleedingUntil: 10, invulnerable: 2.2, x: 14000, y: 10800, depth: 700};
  assert.equal(hasBleedingWound(source, 1), true);
  assert.equal(isBloodScentSource(source, 1), false);
  assert.equal(isBloodScentSource({...source, invulnerable: 0}, 2.3), true);
  for (const captured of [{fishing: {}}, {netCapture: {}}, {seagullStruggle: {}}, {airborne: {}}]) assert.equal(isBloodScentSource({...source, invulnerable: 0, ...captured}, 2.3), false);
  assert.equal(isBloodScentSource({...source, alive: false, invulnerable: 0}, 2.3), false);
});

test('a real bite records its fixed wound position once, without following swimming or extending its lifetime', () => {
  const sim = createSimulation('WOUND', false, () => .5);
  const player = sim.addPlayer('biter', '魚', PALETTE[0]);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  Object.assign(player, {x: 14000, y: 10800, depth: 500, invulnerable: 1000});
  const prey: Food = {id: 'tuna', species: 'bluefin-tuna', kind: 'fish', x: 14070, y: 10800, depth: 500, size: 55, value: 9, angle: 0, hp: 35, maxHp: 100};
  sim.foods.push(prey);
  sim.setInput(player.id, {x: 0, y: 0, boost: false, bite: true, biteTargetId: prey.id, heading: {x: 1, y: 0}});
  sim.step(.05);
  assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(prey.hp, 25);
  const expires = prey.bleedingUntil!;
  assert.equal(expires, sim.time + BLOOD_SCENT_RULES.lifetime);
  const scents = (sim as unknown as {bloodScents: Map<string, BloodScent>}).bloodScents;
  const wound = {...scents.get(prey.id)!};
  assert.equal(wound.createdAt, sim.time);
  sim.setInput(player.id, {x: 0, y: 0, boost: false}); player.x -= 2000;
  for (let i=0; i<50; i++) sim.step(.05);
  assert.ok(Math.hypot(prey.x-wound.x, prey.y-wound.y) > 10, 'the surviving prey actually swims away');
  assert.deepEqual(scents.get(prey.id), wound);
  assert.equal(prey.bleedingUntil, expires);
  while (sim.time <= expires+.1) sim.step(.05);
  assert.equal(scents.has(prey.id), false);
  assert.equal(isBloodScentSource(prey, sim.time), false);
});

test('a previously injured fish crossing the low-health threshold from poison does not create a fresh wound', () => {
  const sim = createSimulation('POISON', false, () => .5), player = sim.addPlayer('fish', '魚', PALETTE[0]);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  // Poison has its own existing damage path. An old physical timestamp alone is insufficient.
  Object.assign(player, {hp: 35, lastHitAt: 0, poison: {remaining: 6, damagePerSecond: 4}, invulnerable: 0});
  for (let i=0; i<40; i++) sim.step(.05);
  assert.ok(player.hp < 30); assert.equal(player.bleedingUntil, undefined);
  assert.equal(isBloodScentSource(player, sim.time), false);
});
