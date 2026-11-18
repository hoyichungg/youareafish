import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, COMBAT_RULES, DIVE_RULES, ECOLOGY_RULES, creatureFloorClearance, creatureSeafloorLimit } from '../server/simulation.ts';
import { getSpecies, SPECIES, seafloorDepth, OCEAN_MAX_DEPTH } from '../shared/ecology.ts';
import { PALETTE, STAGES, WORLD, type Food } from '../shared/types.ts';

function seeded(seed = 725) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
function creature(id: string, x: number, y: number, depth: number): Food {
  const species = getSpecies(id)!;
  return { id, species: id, kind: species.kind, x, y, depth, size: species.sizeRange[0], value: species.value, angle: 0 };
}

test('the expanded catalogue generates legal creatures with a bounded atlas and population', () => {
  const sim = createSimulation('ATLAS', false, seeded());
  assert.equal(WORLD.width * WORLD.height, 3200 * 2100 * 100);
  assert.equal(SPECIES.length, 70); assert.equal(OCEAN_MAX_DEPTH, 9000);
  assert.equal(sim.foods.length, ECOLOGY_RULES.initialPrey);
  assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
  for (const animal of sim.foods) {
    const species = getSpecies(animal.species)!;
    assert.ok(animal.depth! >= species.minDepth && animal.depth! <= species.maxDepth);
    assert.ok(animal.depth! <= seafloorDepth(animal.x, animal.y) - creatureFloorClearance(species, animal.size) + 1e-8);
    assert.equal(species.rarity, undefined);
  }
});

test('runtime population replenishment starts in a distant legal layer and respects rare quotas', () => {
  const sim = createSimulation('STREAM', false, seeded(16));
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const player = sim.addPlayer('diver', '潛水魚', PALETTE[0]);
  Object.assign(player, { x: 15000, y: 10800, depth: 1800, stage: 4, food: STAGES[4].min, size: STAGES[4].size, invulnerable: 1000 });
  sim.foods.length = 0;
  for (let i = 0; i < 80; i++) {
    const oldIds = new Set([...sim.foods, ...sim.predators].map(animal => animal.id));
    sim.step(0.25);
    for (const animal of [...sim.foods, ...sim.predators].filter(animal => !oldIds.has(animal.id))) {
      const species = getSpecies(animal.species)!;
      const radius = Math.hypot(animal.x - player.x, animal.y - player.y);
      assert.ok(radius >= ECOLOGY_RULES.spawnMin - 1e-8 && radius <= ECOLOGY_RULES.spawnMax + 1e-8);
      assert.ok(animal.depth! >= species.minDepth && animal.depth! <= species.maxDepth);
      assert.ok(Math.hypot(animal.x - player.x, animal.y - player.y, animal.depth! - player.depth!) >= ECOLOGY_RULES.nearRadius + animal.size);
    }
    const rare = sim.foods.filter(animal => animal.kind !== 'meat' && getSpecies(animal.species)?.rarity);
    assert.ok(rare.length <= ECOLOGY_RULES.rareMaximum);
    for (const species of SPECIES.filter(species => species.rarity)) assert.ok(rare.filter(animal => animal.species === species.id).length <= ECOLOGY_RULES.rarePerSpecies);
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
  }
  assert.ok(sim.foods.length >= 10, 'a new depth layer receives a useful local population');
  assert.ok(sim.foods.some(food => getSpecies(food.species)?.rarity), 'seeded stream includes a real rare encounter');
});

test('all six new sharks can naturally enter their local layers even when distant old predators fill the room slots', () => {
  const expected = new Set(['blue-shark', 'scalloped-hammerhead', 'tiger-shark', 'shortfin-mako', 'goblin-shark', 'bluntnose-sixgill-shark']);
  const seen = new Set<string>();
  for (let seed=111; seed<171 && seen.size<expected.size; seed++) {
    const sim = createSimulation('SHARK-STREAM', false, seeded(seed));
    const player = sim.addPlayer('viewer', '魚', PALETTE[0]);
    Object.assign(player, {x: 14000, y: 10800, depth: (seed-111)%2 ? 1700 : 700, invulnerable: 1000});
    sim.foods.length = 0; sim.hazards.length = 0;
    assert.equal(sim.predators.length, 5, 'the existing global predator slots begin full');
    for (let i=0; i<64; i++) {
      const previous = new Set(sim.predators.map(predator => predator.id));
      sim.step(.25);
      assert.ok(sim.predators.length <= 5);
      assert.ok(sim.populationCount <= COMBAT_RULES.creatureBudget);
      for (const shark of sim.predators) if (!previous.has(shark.id) && expected.has(shark.species!)) {
        seen.add(shark.species!);
        const species = getSpecies(shark.species)!;
        assert.ok(shark.depth! >= species.minDepth && shark.depth! <= species.maxDepth);
        assert.ok(shark.depth! <= creatureSeafloorLimit(species, shark.size, shark.x, shark.y));
        assert.ok(Math.hypot(shark.x-player.x, shark.y-player.y, shark.depth!-player.depth!) >= ECOLOGY_RULES.nearRadius+shark.size);
      }
    }
  }
  assert.deepEqual(seen, expected);
});

test('whales and turtles complete continuous dive, surface breathing and return-to-depth cycles', () => {
  for (const id of ['sperm-whale', 'blue-whale', 'green-turtle']) {
    const sim = createSimulation('BREATH', false, seeded());
    sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
    const food = creature(id, 14000, 10800, id === 'sperm-whale' ? 2000 : 800);
    sim.foods.push(food);
    const phases = new Set<string>(); let previous = food.depth!, breathSamples = 0;
    for (let i = 0; i < 600; i++) {
      sim.step(0.25); phases.add(food.diveState!.phase);
      const maximumSpeed = food.kind === 'whale' ? DIVE_RULES.whaleVerticalSpeed : DIVE_RULES.turtleVerticalSpeed;
      assert.ok(Math.abs(food.depth! - previous) <= maximumSpeed * 0.25 + 1e-8, 'surfacing never teleports');
      if (food.diveState!.phase === 'breathing') { assert.equal(food.depth, DIVE_RULES.surfaceDepth); breathSamples++; }
      assert.ok(Number.isFinite(food.pitch)); assert.equal(food.behavior!.targetId, null);
      previous = food.depth!;
    }
    assert.deepEqual(phases, new Set(['foraging', 'ascending', 'breathing', 'descending']));
    assert.ok(breathSamples >= DIVE_RULES.breathingSeconds / 0.25 - 1);
  }
});

test('a bitten giant squid inks and jets briefly without repeated bites restarting its recovery', () => {
  const sim = createSimulation('JET', false, seeded());
  const player = sim.addPlayer('fish', '魚', PALETTE[0]);
  Object.assign(player, { x: 14000, y: 10800, depth: 1800, stage: 4, size: STAGES[4].size, invulnerable: 100 });
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const squid = creature('giant-squid', player.x + 100, player.y, player.depth!); sim.foods.push(squid);
  let recoveringAt: number | undefined;
  for (let i = 0; i < 80; i++) {
    player.x = squid.x - 100; player.y = squid.y; player.depth = squid.depth;
    sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: squid.id, heading: { x: 1, y: 0 } });
    sim.step(0.05);
    if (i === 0) { assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(squid.behavior?.state, 'fleeing'); }
    if (squid.behavior?.state === 'recovering') recoveringAt ??= sim.time;
  }
  assert.ok(recoveringAt !== undefined && recoveringAt <= DIVE_RULES.jetSeconds + 0.1);
  assert.ok(squid.hp! < squid.maxHp!); assert.equal(sim.inkClouds.length, 1); assert.equal(sim.inkClouds[0].sourceId, squid.id);
});

test('a natural whale dive cycle turns before crossing a slope without teleporting vertically', () => {
  const sim = createSimulation('SLOPE', false, () => 0.5);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const whale = creature('sperm-whale', 9000, 16000, 2400);
  whale.size = 300; whale.angle = Math.PI; sim.foods.push(whale);
  const species = getSpecies(whale.species)!;
  assert.ok(whale.depth! <= creatureSeafloorLimit(species, whale.size, whale.x, whale.y));
  const phases = new Set<string>(); let turned = false;
  for (let i = 0; i < 600; i++) {
    const previous = { x: whale.x, y: whale.y, depth: whale.depth! };
    sim.step(0.25);
    assert.ok(Math.hypot(whale.x - previous.x, whale.y - previous.y) <= 42 * 0.25 + 1e-8);
    assert.ok(Math.abs(whale.depth! - previous.depth) <= DIVE_RULES.whaleVerticalSpeed * 0.25 + 1e-8);
    assert.ok(whale.depth! <= creatureSeafloorLimit(species, whale.size, whale.x, whale.y) + 1e-8);
    phases.add(whale.diveState!.phase); turned ||= whale.angle !== Math.PI;
  }
  assert.ok(turned, 'the whale must turn away from the rising seabed');
  assert.ok(phases.has('ascending') && phases.has('breathing') && phases.has('descending'));
});
