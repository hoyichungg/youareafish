import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, PREY_RULES } from '../server/simulation.ts';
import { PALETTE, type Food } from '../shared/types.ts';
import { getSpecies, seafloorDepth } from '../shared/ecology.ts';

function setup() {
  const sim = createSimulation('CONTROL', false, () => 0.5);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('fish', '游泳魚', PALETTE[0]);
  player.x = 1600; player.y = 1100; player.depth = 260; player.invulnerable = 0;
  sim.foods.length = 0;
  return { sim, player };
}
function prey(speciesId: string, x: number, y: number, depth: number, size: number): Food {
  const species = getSpecies(speciesId)!;
  return { id: speciesId, species: speciesId, kind: species.kind, x, y, depth, size, value: species.value, angle: 0 };
}

test('heading permits turning in place and swimming backward without turning the fish around', () => {
  const { sim, player } = setup();
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: true, heading: { x: 0, y: 2, depth: 0 } }); sim.step(0.1);
  assert.equal(player.x, 1600); assert.equal(player.y, 1100); assert.equal(player.depth, 260); assert.equal(player.stamina, 100);
  assert.equal(player.angle, Math.PI / 2);
  sim.setInput(player.id, { x: -0.5, y: 0, dive: 0, boost: false, heading: { x: 50, y: 0, depth: 0 } }); sim.step(0.1);
  assert.ok(Math.abs(player.x - 1590.5) < 1e-8); assert.equal(player.angle, 0); assert.ok(Math.abs(player.pitch!) < 1e-8);
  sim.setInput(player.id, { x: -1, y: 0, dive: 0, boost: false, heading: { x: 0, y: 0, depth: 0 } }); sim.step(0.1);
  assert.equal(player.angle, 0, 'a zero heading is ignored without discarding backward movement');
  sim.setInput(player.id, { x: 0, y: 1, boost: false }); sim.step(0.1);
  assert.equal(player.angle, Math.PI / 2, 'legacy inputs keep their original movement-facing semantics');
});

test('heading normalization is finite and pitch-limited without granting movement or refreshing invalid input', () => {
  const { sim, player } = setup();
  sim.setInput(player.id, { x: 1, y: 0, boost: false, heading: { x: Number.MAX_VALUE, y: 0, depth: -Number.MAX_VALUE } }); sim.step(0.1);
  assert.ok(Math.abs(player.x - 1619) < 1e-8); assert.ok(Math.abs(player.pitch! - Math.PI / 4) < 1e-8);
  sim.setInput(player.id, { x: 0, y: 0, boost: false, heading: { x: 0, y: 0, depth: -1 } }); sim.step(0.1);
  assert.ok(Math.abs(player.pitch! - Math.PI / 3) < 1e-8); assert.equal(player.depth, 260);
  sim.setInput(player.id, { x: 1, y: 0, boost: false, heading: { x: 1, y: 0 } });
  for (let i = 0; i < 14; i++) { sim.setInput(player.id, { x: 1000, y: 0, boost: true, heading: { x: NaN, y: 0 } }); sim.step(0.05); }
  const stopped = player.x;
  sim.step(0.2); assert.equal(player.x, stopped); assert.equal(player.boosting, false);
});

test('ordinary fish flee even from smaller players and remain catchable without defensive bites', () => {
  const { sim, player } = setup();
  const fish = prey('sardine', player.x + 80, player.y, player.depth!, 25);
  sim.foods.push(fish); const originalX = fish.x;
  sim.step(0.1);
  assert.equal(fish.behavior?.state, 'fleeing'); assert.ok(fish.x > originalX);
  assert.ok(Math.abs(fish.x - originalX - PREY_RULES.fishFleeSpeed * 0.1) < 1e-8);
  assert.ok(PREY_RULES.fishFleeSpeed < 158, 'prey remain slower than even the largest fish');
  assert.equal(player.hp, 100);
});

test('larger pufferfish telegraph a single close bite and cannot repeat it during recovery', () => {
  const { sim, player } = setup();
  const puffer = prey('pufferfish', player.x + 35, player.y, player.depth!, 22); sim.foods.push(puffer);
  sim.step(0.05); assert.equal(puffer.behavior?.state, 'warning'); assert.equal(player.hp, 100);
  for (let i = 0; i < 10; i++) { sim.step(0.05); assert.equal(player.hp, 100, 'warning is non-damaging'); }
  for (let i = 0; i < 10 && player.hp === 100; i++) sim.step(0.05);
  assert.equal(player.hp, 88); assert.equal(player.poison, null, 'a defensive bite does not count as eating toxin');
  for (let i = 0; i < 30; i++) sim.step(0.05);
  assert.equal(player.hp, 88); assert.equal(puffer.behavior?.state, 'recovering'); assert.ok(puffer.behavior!.remaining > 0);
});

test('crabs sidestep and octopuses make short jets while staying attached to legal seabed', () => {
  const { sim, player } = setup();
  player.x = 1600; player.y = 1600;
  const crab = prey('rock-crab', 500, 1100, seafloorDepth(500, 1100) - 8, 20);
  const octopus = prey('reef-octopus', 500, 1200, seafloorDepth(500, 1200) - 8, 24);
  sim.foods.push(crab, octopus);
  sim.step(0.1);
  assert.ok(Math.abs(crab.x - 500) < 1e-8); assert.ok(crab.y > 1100);
  player.x = octopus.x - 90; player.y = octopus.y; player.depth = octopus.depth;
  sim.step(0.05); assert.equal(octopus.behavior?.state, 'fleeing');
  const jetX = octopus.x;
  for (let i = 0; i < 10; i++) sim.step(0.05);
  assert.ok(octopus.x > jetX + 50);
  for (let i = 0; i < 10; i++) sim.step(0.05);
  assert.equal(octopus.behavior?.state, 'recovering');
  for (const food of [crab, octopus]) {
    const species = getSpecies(food.species)!;
    assert.equal(food.depth, seafloorDepth(food.x, food.y) - 8);
    assert.ok(food.depth! >= species.minDepth && food.depth! <= species.maxDepth);
  }
});


test('repeated player bites cannot postpone an already telegraphed defensive attack', () => {
  const { sim, player } = setup();
  const puffer = prey('pufferfish', player.x + 35, player.y, player.depth!, 22);
  puffer.hp = puffer.maxHp = 100;
  sim.foods.push(puffer);
  for (let i = 0; i < 18 && player.hp === 100; i++) {
    sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, heading: { x: 1, y: 0 } });
    sim.step(0.05);
  }
  assert.equal(player.hp, 88, 'the original warning deadline survives a second bite');
  assert.equal(puffer.hp, 80, 'the player can deliver two legal bites during the telegraph');
  assert.equal(player.lastHitAt, sim.time);
  assert.equal(player.poison, null);
});
