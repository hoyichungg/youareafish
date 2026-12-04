import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, COMBAT_RULES, ECOLOGY_RULES, creatureSeafloorLimit } from '../server/simulation.ts';
import { getSpecies, seafloorDepth } from '../shared/ecology.ts';
import { FEEDING_EVENT_RULES, isFeedingShoalSpecies } from '../shared/feeding-event.ts';
import { PALETTE, type Food, type Player } from '../shared/types.ts';

function feast(x = 4000, y = 10000, depth = 260) {
  const sim = createSimulation('FEAST', false, () => .5);
  const player = sim.addPlayer('diner', '小魚', PALETTE[0]);
  Object.assign(player, { x, y, depth, invulnerable: 100 });
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  sim.event = { kind: 'feeding', title: '海洋盛宴', description: '', remaining: 30, direction: { x: 1, y: 0 } };
  return { sim, player };
}
const distance = (food: Food, player: Player) => Math.hypot(food.x-player.x, food.y-player.y, food.depth!-player.depth!);

test('a feast creates a compact shrimp group that a swimming player can reach, with normal nutrition', () => {
  const { sim, player } = feast();
  for (let i = 0; i < 8; i++) sim.step(.25);
  const shoal = [...sim.foods];
  assert.equal(shoal.length, FEEDING_EVENT_RULES.shoalSize);
  assert.ok(shoal.every(food => food.species === 'prawn' && food.value === getSpecies('prawn')!.value));
  for (const food of shoal) {
    assert.ok(distance(food, player) >= ECOLOGY_RULES.nearRadius + food.size);
    assert.ok(Math.hypot(food.x-player.x, food.y-player.y) <= ECOLOGY_RULES.spawnMax);
    assert.ok(Math.hypot(food.x-shoal[0].x, food.y-shoal[0].y, food.depth!-shoal[0].depth!) < 80);
  }
  for (let i = 0; i < 5 * 20; i++) {
    sim.setInput(player.id, { x: 1, y: 0, boost: false }); sim.step(.05);
  }
  assert.ok(shoal.some(food => sim.foods.includes(food) && distance(food, player) < 600), 'normal forward swimming reaches the gathering during the event');
  assert.equal(player.food, 0); assert.equal(player.runCoins, 0, 'an event does not award currency simply for spawning prey');
});

test('feeding groups honor each layer, the seabed and normal creature stats', () => {
  for (const [x, y, depth, expected] of [
    [14000, 10800, 1800, 'deep-shrimp'],
    [14000, 10800, 3500, 'dumbo-octopus'],
    [27000, 10800, seafloorDepth(27000, 10800)-100, 'hadal-amphipod'],
  ] as const) {
    const { sim, player } = feast(x, y, depth);
    for (let i = 0; i < 8; i++) sim.step(.25);
    assert.ok(sim.foods.length >= 2 && sim.foods.length <= FEEDING_EVENT_RULES.shoalSize);
    for (const food of sim.foods) {
      const species = getSpecies(food.species)!;
      assert.equal(food.species, expected);
      assert.ok(isFeedingShoalSpecies(species));
      assert.equal(food.value, species.value);
      assert.ok(food.size >= species.sizeRange[0] && food.size <= species.sizeRange[1]);
      assert.ok(food.depth! >= species.minDepth && food.depth! <= species.maxDepth);
      assert.ok(food.depth! <= creatureSeafloorLimit(species, food.size, food.x, food.y));
      assert.ok(distance(food, player) >= ECOLOGY_RULES.nearRadius + food.size);
      if (species.benthic) assert.equal(food.depth, seafloorDepth(food.x, food.y)-8);
    }
  }
});

test('a group has a cooldown instead of appearing on every ecology update', () => {
  const { sim } = feast();
  const bursts: number[] = [];
  for (let i = 0; i < 13 * 4; i++) {
    const oldIds = new Set(sim.foods.map(food => food.id));
    sim.step(.25);
    const added = sim.foods.filter(food => !oldIds.has(food.id));
    if (added.length > 2) bursts.push(sim.time);
    assert.ok(added.length <= FEEDING_EVENT_RULES.shoalSize);
  }
  assert.deepEqual(bursts, [2, 10]);
});

test('feast spawning respects all viewers, not only the player receiving the group', () => {
  const { sim, player } = feast();
  const friend = sim.addPlayer('friend', '朋友', PALETTE[1]);
  Object.assign(friend, { x: player.x+1400, y: player.y, depth: player.depth, invulnerable: 100 });
  sim.foods.length = 0;
  for (let i = 0; i < 8; i++) sim.step(.25);
  assert.ok(sim.foods.length >= 2);
  for (const food of sim.foods) for (const viewer of [player, friend]) {
    assert.ok(distance(food, viewer) >= ECOLOGY_RULES.nearRadius + food.size);
  }
});

test('a feast cannot exceed the shared creature budget or replace protected meals', () => {
  for (const freeSlots of [0, 2]) {
    const { sim } = feast();
    sim.weather.kind = 'storm'; // Prevent a fishing boat from reserving one of the controlled slots.
    const meals: Food[] = Array.from({ length: COMBAT_RULES.creatureBudget-freeSlots }, (_, i) => ({
      id: `protected-${i}`, kind: 'meat', x: 24000, y: 10000, depth: 1000, size: 6, value: 2,
    }));
    sim.foods.push(...meals);
    for (let i = 0; i < 8; i++) sim.step(.25);
    assert.equal(sim.populationCount, COMBAT_RULES.creatureBudget);
    for (const meal of meals) assert.ok(sim.foods.includes(meal), 'existing protected food retains its identity');
    const spawned = sim.foods.filter(food => !meals.includes(food));
    assert.equal(spawned.length, freeSlots);
    assert.ok(spawned.every(food => food.species === 'prawn'));
  }
});

test('calm ecology keeps its ordinary two-animal stream rather than feast groups', () => {
  const { sim } = feast();
  sim.event.kind = 'calm';
  for (let i = 0; i < 8; i++) sim.step(.25);
  assert.equal(sim.foods.length + sim.predators.length, 2);
});
