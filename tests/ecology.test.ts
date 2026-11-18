import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, STAGES, type Food, type Predator } from '../shared/types.ts';
import { getSpecies, playerSeafloorLimit } from '../shared/ecology.ts';

function seeded(seed = 31) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
function ocean() {
  const sim = createSimulation('ECOLOGY', false, seeded());
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  return sim;
}
function animal(speciesId: string, x: number, y: number, depth: number, size?: number): Food {
  const species = getSpecies(speciesId)!;
  return { id: `test-${speciesId}`, species: species.id, kind: species.kind, x, y, depth, size: size ?? species.sizeRange[0], value: species.value, angle: 0 };
}

test('weather has a forecastable independent cycle and daylight repeats every four minutes', () => {
  const sim = ocean();
  assert.equal(sim.weather.kind, 'clear'); assert.equal(sim.snapshot().daylight, 1);
  for (const expected of ['overcast', 'storm', 'clear']) {
    const event = sim.event.kind;
    sim.weather.remaining = 0.01; sim.step(0.05);
    assert.equal(sim.weather.kind, expected); assert.equal(sim.event.kind, event);
  }
  assert.equal(sim.weather.remaining, 55);
  sim.time = 120; assert.ok(sim.snapshot().daylight! < 0.001);
  sim.time = 240; assert.ok(sim.snapshot().daylight! > 0.999);
});

test('storm currents fade with depth and storms suspend new fishing casts', () => {
  const sim = ocean();
  const shallow = sim.addPlayer('shallow', '淺水魚', PALETTE[0]);
  const deep = sim.addPlayer('deep', '深水魚', PALETTE[1]);
  for (const player of [shallow, deep]) { player.x = 12000; player.y = 1060; player.stage = 4; player.size = STAGES[4].size; player.food = STAGES[4].min; player.invulnerable = 1000; }
  shallow.depth = 100; deep.depth = 2300; sim.foods.length = 0;
  sim.weather = { kind: 'storm', remaining: 100, intensity: 1, direction: { x: 1, y: 0 } };
  sim.step(0.25);
  assert.ok(shallow.x - 12000 > (deep.x - 12000) * 10);
  for (let i = 0; i < 300; i++) sim.step(0.05);
  assert.equal(sim.hazards.length, 0);
  sim.weather = { kind: 'clear', remaining: 100, intensity: 0, direction: { x: 1, y: 0 } };
  let resumedCasting = false;
  for (let i = 0; i < 50; i++) { sim.step(0.05); resumedCasting ||= sim.hazards.some(hazard => hazard.state === 'casting'); }
  assert.ok(resumedCasting, 'the resumed wave must actually cast, even if a short net cast has already finished by the final sample');
});

test('lanternfish and krill migrate upward at night and back downward during daytime', () => {
  const sim = ocean();
  const lanternfish = animal('lanternfish', 8000, 1060, 1850);
  const krill = animal('krill', 8000, 1100, 1350);
  const anchored = animal('anchovy', 8000, 1000, 300);
  sim.foods.push(lanternfish, krill, anchored);
  sim.time = 120;
  for (let i = 0; i < 200; i++) sim.step(0.05);
  assert.ok(lanternfish.depth! < 1650); assert.ok(krill.depth! < 1150); assert.equal(anchored.depth, 300);
  const nightLanternDepth = lanternfish.depth!, nightKrillDepth = krill.depth!;
  sim.time = 240;
  for (let i = 0; i < 200; i++) sim.step(0.05);
  assert.ok(lanternfish.depth! > nightLanternDepth + 200); assert.ok(krill.depth! > nightKrillDepth + 200);
  for (const creature of [lanternfish, krill]) {
    const species = getSpecies(creature.species)!;
    assert.ok(creature.depth! >= species.minDepth && creature.depth! <= species.maxDepth);
  }
});

test('ocean zones and meals update regional and dietary records that survive respawn', () => {
  const sim = ocean();
  const player = sim.addPlayer('explorer', '探索魚', PALETTE[0]);
  player.x = 1600; player.y = 1100; player.depth = 260; sim.foods.length = 0;
  sim.foods.push(animal('moon-jelly', player.x + 80, player.y, 260), animal('bigfin-squid', 12000, 1060, 2750));
  sim.step(0.05);
  assert.equal(player.food, 0); assert.deepEqual(player.dietSpecies, []); assert.ok(player.visitedZones?.includes('coast'));
  player.x = 12000; player.y = 1060; player.depth = 2700; player.stage = 4; player.food = STAGES[4].min; player.size = STAGES[4].size;
  sim.step(0.05);
  assert.ok(player.visitedZones?.includes('midnight')); assert.equal(player.food, STAGES[4].min);
  player.depth = 260;
  sim.foods.push(animal('prawn', player.x, player.y, 260));
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true });
  sim.step(0.05);
  assert.deepEqual(player.dietSpecies, ['prawn']); assert.equal(player.food, STAGES[4].min + 2);
  const zones = [...player.visitedZones!];
  player.alive = false; player.hp = 0;
  const respawned = sim.respawn(player.id)!;
  assert.deepEqual(respawned.visitedZones, zones); assert.deepEqual(respawned.dietSpecies, ['prawn']);
});

test('deep anglerfish ambush only nearby prey in their own depth band', () => {
  const sim = ocean(), species = getSpecies('angler')!;
  const player = sim.addPlayer('visitor', '潛水魚', PALETTE[0]);
  player.x = 8000; player.y = 1060; player.depth = 1300; player.stage = 2; player.food = STAGES[2].min; player.size = STAGES[2].size; player.invulnerable = 0;
  sim.foods.length = 0;
  const angler: Predator = { id: 'ambusher', species: species.id, x: 8000, y: 1060, depth: 1500, angle: 0, size: 42, kind: 'angler' };
  sim.predators.push(angler);
  for (let i = 0; i < 20; i++) sim.step(0.05);
  assert.ok(Math.hypot(angler.x - 8000, angler.y - 1060) < 15); assert.equal(player.hp, 100);
  player.x = angler.x + 100; player.y = angler.y; player.depth = angler.depth;
  const before = { x: angler.x, y: angler.y };
  sim.step(0.05);
  assert.equal(angler.behavior?.state, 'warning');
  assert.equal(Math.hypot(angler.x - before.x, angler.y - before.y), 0, 'an ambusher first visibly prepares its lunge');
  for (let i = 0; i < 15; i++) sim.step(0.05);
  assert.ok(Math.hypot(angler.x - before.x, angler.y - before.y) > 3);
  assert.ok(angler.depth! >= species.minDepth && angler.depth! <= species.maxDepth);
});

test('growing beside the seabed immediately increases body clearance without passing through the floor', () => {
  const sim = ocean(), player = sim.addPlayer('bottom', '礁石魚', PALETTE[0]);
  player.x = 500; player.y = 1100; player.pitch = 0; player.food = STAGES[1].min - 1;
  player.depth = playerSeafloorLimit(player.x, player.y, player.size, player.pitch);
  sim.foods.length = 0; sim.foods.push(animal('prawn', player.x, player.y, player.depth));
  sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true });
  sim.step(0.05);
  assert.equal(player.stage, 1);
  assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-8);
});
