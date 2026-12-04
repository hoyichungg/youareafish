import test from 'node:test';
import assert from 'node:assert/strict';
import { canChooseAdaptation, getAdaptation, type AdaptationId } from '../shared/adaptations.ts';
import { createSimulation, COMBAT_RULES, FISHING_RULES, LEAP_RULES } from '../server/simulation.ts';
import { PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { STAGES, type Food, type Player } from '../shared/types.ts';
import { defeatAndEat } from './qa-combat-support.ts';

const still = { x: 0, y: 0, dive: 0, boost: false, bite: false };
function setup(species = 'sea-bass') {
  const sim = createSimulation('ADAPT', false, () => 0.99);
  const player = sim.addPlayer('fish', '專長驗證魚', '#f6bf64', species);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  Object.assign(player, { x: 1600, y: 1100, depth: 260, angle: 0, pitch: 0 });
  return { sim, player };
}
function feed(sim: ReturnType<typeof createSimulation>, player: Player, id: string) {
  sim.foods.length = sim.predators.length = sim.hazards.length = 0;
  const prey: Food = { id, kind: 'shrimp', species: 'prawn', x: player.x + 40, y: player.y, depth: player.depth, size: 6, value: 2 };
  sim.foods.push(prey); defeatAndEat(sim, player, prey);
  sim.foods.length = 0;
}
function ready(species = 'sea-bass') {
  const trial = setup(species);
  for (let meal = 0; meal < 3; meal++) feed(trial.sim, trial.player, `unlock-${meal}`);
  trial.sim.drainRewards();
  return trial;
}
function selected(adaptation: AdaptationId, species = 'sea-bass') {
  const trial = ready(species);
  assert.equal(trial.sim.chooseAdaptation(trial.player.id, adaptation, trial.player.challenges!.runId), true);
  return trial;
}

test('adaptation selection unlocks after three real safe meals and never credits extra nutrition or rewards', () => {
  const { sim, player } = setup(), runId = player.challenges!.runId;
  assert.equal(player.adaptation, null);
  for (let meal = 0; meal < 3; meal++) {
    assert.equal(canChooseAdaptation(player), false);
    assert.equal(sim.chooseAdaptation(player.id, 'sharp-bite', runId), false);
    if (meal === 2) player.hp = 50;
    feed(sim, player, `meal-${meal}`);
  }
  assert.equal(canChooseAdaptation(player), true);
  assert.equal(player.challenges!.safeMeals, 3);
  assert.equal(player.food, 6); assert.equal(player.runCoins, 12);
  assert.equal(player.hp, 52, 'the unlocking meal uses ordinary healing before any choice');
  sim.drainRewards();
  const before = { hp: player.hp, food: player.food, coins: player.runCoins, stamina: player.stamina };
  assert.equal(sim.chooseAdaptation(player.id, 'sharp-bite', runId), true);
  assert.equal(sim.chooseAdaptation(player.id, 'sharp-bite', runId), true, 'a delivery retry is idempotent');
  assert.equal(sim.chooseAdaptation(player.id, 'good-digestion', runId), false, 'the choice is fixed for this life');
  assert.equal(canChooseAdaptation(player), false);
  assert.deepEqual({ hp: player.hp, food: player.food, coins: player.runCoins, stamina: player.stamina }, before);
  assert.deepEqual(sim.drainRewards(), []);
});

test('adaptation selection rejects malformed IDs, wrong lives, dead fish and every captured or airborne state', () => {
  const { sim, player } = ready(), runId = player.challenges!.runId;
  for (const invalid of [undefined, null, {}, [], 0, '', 'toString', 'sharp-bite ', 'unknown']) {
    assert.equal(getAdaptation(invalid), undefined);
    assert.equal(sim.chooseAdaptation(player.id, invalid, runId), false);
  }
  for (const invalidRun of [undefined, null, {}, 0, '', `${runId} `]) assert.equal(sim.chooseAdaptation(player.id, 'sharp-bite', invalidRun), false);
  assert.equal(sim.chooseAdaptation('missing', 'sharp-bite', runId), false);
  const blocked: Partial<Player>[] = [
    { alive: false },
    { fishing: { hookId: 'hook', anchor: { x: 0, y: 0 }, tension: 0, strain: 0, phase: 'slack', phaseRemaining: 1, elapsed: 0 } },
    { netCapture: { netId: 'net', elapsed: 0 } },
    { seagullStruggle: { seagullId: 'gull', elapsed: 0, remaining: 1, progress: 0, struggling: false, exhausted: false } },
    { airborne: { velocity: { x: 0, y: 0 }, elapsed: 0, threatened: false } },
  ];
  for (const obstruction of blocked) {
    Object.assign(player, obstruction);
    assert.equal(canChooseAdaptation(player), false);
    assert.equal(sim.chooseAdaptation(player.id, 'efficient-tail', runId), false);
    Object.assign(player, { alive: true, fishing: null, netCapture: null, seagullStruggle: null, airborne: null });
  }
  assert.equal(sim.chooseAdaptation(player.id, 'efficient-tail', runId), true);
});

test('adaptation belongs to one fish and one life, and a stale command cannot select after respawning', () => {
  const { sim, player } = selected('sharp-bite'), oldRun = player.challenges!.runId;
  const friend = sim.addPlayer('friend', '另一條魚', '#8cdbcf');
  assert.equal(friend.adaptation, null);
  assert.equal(sim.chooseAdaptation(friend.id, 'sharp-bite', oldRun), false);
  player.alive = false;
  const next = sim.respawn(player.id)!;
  assert.equal(next.adaptation, null); assert.equal(next.challenges!.safeMeals, 0);
  assert.notEqual(next.challenges!.runId, oldRun);
  for (let meal = 0; meal < 3; meal++) feed(sim, next, `next-${meal}`);
  assert.equal(sim.chooseAdaptation(next.id, 'sharp-bite', oldRun), false);
  assert.equal(sim.chooseAdaptation(next.id, 'good-digestion', next.challenges!.runId), true);
  assert.equal(player.adaptation, 'sharp-bite'); assert.equal(friend.adaptation, null);
});

test('efficient tail preserves every species speed and reduces only ordinary sprint stamina drain by one quarter', () => {
  for (const fish of PLAYABLE_FISH) {
    const { sim, player } = selected('efficient-tail', fish.id);
    player.stamina = 100; player.angle = 0; player.pitch = 0;
    const before = player.x;
    sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(0.1);
    assert.ok(Math.abs(player.x - before - 190 * fish.speedMultiplier * 1.85 * 0.1) < 1e-8);
    assert.ok(Math.abs(player.stamina - (100 - 3.2 * fish.boostCostMultiplier * 0.75)) < 1e-8);
    player.stamina = 0; player.boostExhausted = true;
    for (let step = 0; step < 10; step++) { sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(0.1); }
    assert.equal(player.boosting, false, 'holding boost after exhaustion still requires a release');
    player.stamina = 30; sim.setInput(player.id, { x: 1, y: 0, boost: false }); sim.step(0.1);
    assert.equal(player.boostExhausted, false);
    assert.ok(Math.abs(player.stamina - 31.7) < 1e-8, 'ordinary recovery does not receive a multiplier');
  }
});

test('efficient tail leaves the fixed leap cost and fishing struggle cost unchanged', () => {
  const jump = selected('efficient-tail');
  jump.player.stamina = 100; jump.player.depth = 20;
  jump.sim.setInput(jump.player.id, { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true }); jump.sim.step(0.05);
  assert.ok(jump.player.airborne);
  assert.ok(Math.abs(jump.player.stamina - (100 - 32 * 0.75 * 0.05 - LEAP_RULES.cost)) < 1e-8);

  const hook = selected('efficient-tail');
  hook.player.invulnerable = 0;
  hook.sim.hazards.push({ id: 'hook', kind: 'hook', x: hook.player.x, y: hook.player.y, depth: hook.player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { available: true, size: 6, value: 2 } });
  hook.sim.setInput(hook.player.id, still); hook.sim.step(0.05);
  assert.ok(hook.player.fishing);
  hook.player.stamina = 100;
  hook.sim.setInput(hook.player.id, { x: 1, y: 0, boost: true }); hook.sim.step(0.05);
  assert.ok(Math.abs(hook.player.stamina - (100 - FISHING_RULES.reelingStaminaPerSecond * 0.05)) < 1e-8);
});

test('sharp bite applies to ordinary creatures, predators and swimming crew without changing cooldown or rewards', () => {
  for (const targetKind of ['food', 'predator', 'castaway'] as const) {
    const { sim, player } = selected('sharp-bite', 'barracuda');
    Object.assign(player, { lastAttack: null, angle: 0, pitch: 0 });
    if (targetKind === 'castaway') player.depth = 30;
    const common = { id: 'target', x: player.x + 40, y: player.y, depth: player.depth, size: 20, angle: 0, hp: 100, maxHp: 100 };
    if (targetKind === 'food') sim.foods.push({ ...common, kind: 'starfish', value: 4 });
    else if (targetKind === 'predator') sim.predators.push({ ...common, kind: 'shark' });
    else sim.castaways.push({ ...common, boatId: 'boat', kind: 'castaway', phase: 'swimming', age: 0, velocity: { x: 0, y: 0, depth: 0 }, value: 8, expiresAt: sim.time + 30 });
    sim.setInput(player.id, { ...still, bite: true, biteTargetId: 'target' }); sim.step(0.05);
    assert.equal(player.lastAttack?.targetId, 'target');
    assert.equal(player.lastAttack?.damage, 15, targetKind);
    const attackId = player.lastAttack!.id;
    sim.setInput(player.id, { ...still, bite: true, biteTargetId: 'target' }); sim.step(COMBAT_RULES.cooldown / 2);
    assert.equal(player.lastAttack?.id, attackId);
    assert.deepEqual(sim.drainRewards(), [], 'a nonlethal hit is not an edible meal');
  }
});

test('sharp bite also increases real airborne bird hits while preserving flight and meal accounting', () => {
  const { sim, player } = selected('sharp-bite');
  Object.assign(player, { x: 6000, y: 5000, depth: 20, stage: 2, food: STAGES[2].min, size: STAGES[2].size, lastAttack: null, stamina: 100 });
  const bird = { id: 'bird', x: player.x + 120, y: player.y, depth: -125, angle: 0, state: 'circling' as const, targetId: null, size: 12, hp: 100, maxHp: 100 };
  sim.seagulls.push(bird);
  sim.setInput(player.id, { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true }); sim.step(0.05);
  assert.ok(player.airborne);
  for (let step = 0; bird.hp === 100 && player.airborne && step < 60; step++) {
    sim.setInput(player.id, { ...still, bite: true, biteTargetId: bird.id }); sim.step(0.05);
  }
  assert.equal(player.lastAttack?.targetId, bird.id);
  assert.ok(Math.abs(player.lastAttack!.damage! - 21.6) < 1e-8);
  assert.ok(Math.abs(bird.hp - 78.4) < 1e-8);
  assert.ok(player.airborne); assert.deepEqual(sim.drainRewards(), []);
});

test('good digestion improves real meal healing, preserves stage-up healing and caps at normal maximum health', () => {
  const { sim, player } = selected('good-digestion');
  player.hp = 50; feed(sim, player, 'healthy');
  assert.equal(player.hp, 55); assert.equal(player.recentMeals!.at(-1)!.healed, 5);
  assert.deepEqual(sim.drainRewards().map(reward => [reward.coins, reward.xp]), [[2, 2]]);
  player.food = STAGES[1].min - 2; player.hp = 50; feed(sim, player, 'grow');
  assert.equal(player.stage, 1); assert.equal(player.hp, 75); assert.equal(player.recentMeals!.at(-1)!.healed, 25);
  player.hp = 98; feed(sim, player, 'cap');
  assert.equal(player.hp, 100); assert.equal(player.recentMeals!.at(-1)!.healed, 2);
});

test('good digestion never heals toxic meals or ongoing poison and never upgrades hook bait', () => {
  const poison = selected('good-digestion');
  poison.player.hp = 50; poison.player.poison = { remaining: 6, damagePerSecond: 4 };
  feed(poison.sim, poison.player, 'while-poisoned');
  assert.ok(poison.player.hp < 50); assert.equal(poison.player.recentMeals!.at(-1)!.healed, 0);

  const toxic = selected('good-digestion'); toxic.player.hp = 50;
  toxic.sim.foods.push({ id: 'toxic-drop', kind: 'meat', species: 'pufferfish', toxic: true, x: toxic.player.x, y: toxic.player.y, depth: toxic.player.depth, size: 6, value: 2, expiresAt: toxic.sim.time + 10 });
  toxic.sim.step(0.05);
  assert.equal(toxic.player.hp, 50); assert.ok(toxic.player.poison);
  assert.equal(toxic.player.recentMeals!.at(-1)!.healed, 0);
  assert.equal(toxic.player.challenges!.safeMeals, 3);

  const bait = selected('good-digestion'); bait.player.hp = 50; bait.player.invulnerable = 0;
  bait.sim.hazards.push({ id: 'bait', kind: 'hook', x: bait.player.x, y: bait.player.y, depth: bait.player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { available: true, size: 6, value: 2 } });
  bait.sim.step(0.05);
  assert.equal(bait.player.hp, 52); assert.ok(bait.player.fishing);
  assert.equal(bait.player.challenges!.safeMeals, 3); assert.deepEqual(bait.sim.drainRewards(), []);
});
