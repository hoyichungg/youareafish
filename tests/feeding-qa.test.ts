import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { getSpecies } from '../shared/ecology.ts';
import { STAGES, type Food } from '../shared/types.ts';
import { aimAt, defeatAndEat, harvestMeat } from './qa-combat-support.ts';

function scenario() {
  const sim = createSimulation('MEALQA', false, () => 0.5);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('meal-fish', '吃魚驗證', '#f6bf64');
  Object.assign(player, { x: 1600, y: 1100, depth: 260, invulnerable: 0 });
  sim.foods.length = 0;
  return { sim, player };
}
function foodAt(player: { x: number; y: number; depth?: number }, speciesId: string, id: string, size?: number): Food {
  const species = getSpecies(speciesId)!;
  return { x: player.x, y: player.y, depth: player.depth, id, species: speciesId, kind: species.kind, value: species.value, size: size ?? species.sizeRange[0], angle: 0 };
}

test('QA meals: live animals do not emit feeding events before they are defeated, including small prey and toxic animals', () => {
  for (const speciesId of ['anchovy', 'pufferfish', 'moon-jelly']) {
    const { sim, player } = scenario();
    sim.foods.push(foodAt(player, speciesId, 'not-eaten', speciesId === 'moon-jelly' ? 8 : player.size));
    sim.step(0.05);
    assert.equal(player.food, 0); assert.equal(player.poison, null);
    assert.deepEqual(player.recentMeals, []);
    assert.ok(sim.foods.some(food => food.id === 'not-eaten'));
  }
});

test('QA meals: actual healing reports growth clamping, full health and toxic meals accurately', () => {
  const { sim, player } = scenario();
  player.food = STAGES[1].min - 1; player.hp = 79;
  const shrimp = foodAt(player, 'prawn', 'growth-shrimp', 6); sim.foods.push(shrimp); defeatAndEat(sim, player, shrimp);
  const growth = player.recentMeals!.at(-1)!;
  assert.equal(player.stage, 1); assert.equal(player.hp, 100);
  assert.equal(growth.kind, 'shrimp'); assert.equal(growth.species, 'prawn');
  assert.equal(growth.growth, 2); assert.equal(growth.healed, 21); assert.equal(growth.toxic, false);
  const anchovy = foodAt(player, 'anchovy', 'healthy-fish', 8); sim.foods.push(anchovy); defeatAndEat(sim, player, anchovy);
  const full = player.recentMeals!.find(meal => meal.kind === 'fish')!;
  assert.equal(full.kind, 'fish'); assert.equal(full.species, 'anchovy');
  assert.equal(full.growth, 3); assert.equal(full.healed, 0); assert.equal(full.toxic, false);
  const puffer = foodAt(player, 'pufferfish', 'toxic-fish', 12); sim.foods.push(puffer); defeatAndEat(sim, player, puffer);
  const toxic = player.recentMeals!.find(meal => meal.kind === 'pufferfish')!;
  assert.equal(toxic.kind, 'pufferfish'); assert.equal(toxic.species, 'pufferfish');
  assert.equal(toxic.growth, 2); assert.equal(toxic.healed, 0); assert.equal(toxic.toxic, true);
  assert.ok(player.poison); assert.equal(toxic.at, sim.time);
  assert.equal(new Set(player.recentMeals!.map(meal => meal.id)).size, 3);
});

test('QA meals: different animals eaten in one update retain distinct identities and are not re-emitted next tick', () => {
  const { sim, player } = scenario();
  const drops = [['shrimp', 'prawn'], ['fish', 'anchovy'], ['toxic', 'pufferfish']].map(([id, species]) => harvestMeat(sim, player, species, id));
  const center = { x: drops.reduce((total, food) => total + food.x, 0) / drops.length, y: player.y, depth: drops.reduce((total, food) => total + food.depth!, 0) / drops.length };
  for (let i = 0; !player.recentMeals?.length && i < 20; i++) { sim.setInput(player.id, aimAt(player, center, true, false)); sim.step(0.05); }
  const meals = player.recentMeals!;
  assert.equal(meals.length, 3);
  assert.equal(new Set(meals.map(meal => meal.id)).size, 3);
  assert.deepEqual(new Set(meals.map(meal => meal.kind)), new Set(['shrimp', 'fish', 'pufferfish']));
  assert.equal(meals.reduce((sum, meal) => sum + meal.growth, 0), player.food);
  assert.ok(meals.every(meal => meal.at === sim.time));
  const ids = meals.map(meal => meal.id);
  sim.step(0.05);
  assert.deepEqual(player.recentMeals!.map(meal => meal.id), ids);
});

test('QA meals: only the player who actually takes a shared prey receives its event', () => {
  const { sim, player } = scenario();
  const friend = sim.addPlayer('meal-friend', '同伴', '#8cdbcf');
  Object.assign(friend, { x: player.x, y: player.y, depth: player.depth, invulnerable: 0 });
  sim.foods.length = 0;
  const shrimp = foodAt(player, 'prawn', 'shared-shrimp', 6); sim.foods.push(shrimp);
  sim.setInput(player.id, aimAt(player, shrimp, false)); sim.step(0.05);
  for (let i = 0; player.food + friend.food === 0 && i < 20; i++) {
    const meat = sim.foods.find(food => food.sourceId === shrimp.id)!; assert.ok(meat);
    sim.setInput(player.id, aimAt(player, meat, true, false));
    sim.setInput(friend.id, aimAt(friend, meat, true, false)); sim.step(0.05);
  }
  assert.equal(player.food + friend.food, 2);
  assert.equal(player.recentMeals!.length + friend.recentMeals!.length, 1);
  const eater = player.food ? player : friend, other = player.food ? friend : player;
  assert.equal(eater.recentMeals![0].growth, 2); assert.equal(eater.recentMeals![0].species, 'prawn');
  assert.deepEqual(other.recentMeals, []);
});

test('QA meals: real hook bait emits one bait event for its owner and none for another fish', () => {
  const { sim, player } = scenario();
  const friend = sim.addPlayer('bait-friend', '同伴', '#8cdbcf');
  Object.assign(friend, { x: player.x, y: player.y, depth: player.depth, invulnerable: 0 });
  sim.foods.length = 0;
  const hook = { id: 'meal-hook', kind: 'hook' as const, x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active' as const, age: 0, activeDuration: 20, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null as string | null };
  sim.hazards.push(hook); sim.step(0.05);
  assert.equal(hook.bait.available, false);
  const owner = sim.players.get(hook.hookedPlayerId!)!, other = owner === player ? friend : player;
  const original = owner.recentMeals![0];
  assert.equal(original.kind, 'bait'); assert.equal(original.species, undefined);
  assert.equal(original.growth, 2); assert.equal(original.healed, 0); assert.equal(original.toxic, false);
  assert.deepEqual(other.recentMeals, []);
  for (let i = 0; i < 10; i++) { sim.foods.length = 0; sim.step(0.05); }
  assert.deepEqual(owner.recentMeals!.map(meal => meal.id), [original.id]);
  assert.deepEqual(other.recentMeals, []);
});

test('QA meals: event history stays bounded, expires while alive or dead, and resets after actual death and respawn', () => {
  for (const die of [false, true]) {
    const { sim, player } = scenario();
    const drops = Array.from({ length: 9 }, (_, i) => harvestMeat(sim, player, 'prawn', `meal-${i}`, 6));
    for (let i = 0; player.food < 18 && i < 35; i++) {
      const remaining = drops.filter(drop => sim.foods.includes(drop));
      const target = { x: remaining.reduce((sum, food) => sum + food.x, 0) / remaining.length, y: player.y, depth: remaining.reduce((sum, food) => sum + food.depth!, 0) / remaining.length };
      sim.setInput(player.id, aimAt(player, target, true, false)); sim.step(0.05);
    }
    assert.equal(player.food, 18); assert.equal(player.recentMeals!.length, 6);
    assert.equal(new Set(player.recentMeals!.map(meal => meal.id)).size, 6);
    if (die) {
      player.hp = 1;
      sim.predators.push({ id: 'meal-end-shark', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
      sim.step(0.05); assert.equal(player.alive, false);
    }
    for (let i = 0; i < 42; i++) { sim.foods.length = 0; sim.step(0.05); }
    assert.deepEqual(player.recentMeals, []);
    if (die) {
      const revived = sim.respawn(player.id)!;
      assert.ok(revived.alive); assert.deepEqual(revived.recentMeals, []);
    }
  }
});
