import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, FISHING_RULES, ECOLOGY_RULES, COMBAT_RULES } from '../server/simulation.ts';
import { STAGES, HAZARD_RETRIEVE_SECONDS, PALETTE, WORLD, type Hazard } from '../shared/types.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { NET_RULES } from '../shared/net.ts';

function seeded(seed = 98) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }
function setup() {
  const sim = createSimulation('CASTS', false, seeded());
  sim.predators.length = 0;
  const player = sim.addPlayer('a', '小魚', PALETTE[0]);
  player.x = 1600; player.y = 1100; player.depth = 260; player.invulnerable = 0;
  sim.foods.length = 0;
  const hook: Hazard = { id: 'hook', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, castDuration: 3.2, activeDuration: 25, origin: { x: 1800, y: 1000, depth: -80 }, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null };
  return { sim, player, hook };
}

test('hooks cannot catch fish while casting or retrieving', () => {
  {
    const { sim, player, hook } = setup(); hook.state = 'casting';
    sim.hazards.push(hook);
    for (let i = 0; i < 60; i++) sim.step(0.05);
    assert.equal(hook.state, 'casting'); assert.equal(player.hp, 100); assert.equal(player.fishing, null); assert.equal(player.food, 0);
    for (let i = 0; i < 6; i++) sim.step(0.05);
    assert.equal(hook.state, 'active');
    assert.ok(player.fishing);
  }
  const { sim, player, hook } = setup(); hook.state = 'retrieving'; sim.hazards.push(hook);
  for (let i = 0; i < 40; i++) sim.step(0.05);
  assert.equal(player.fishing, null); assert.equal(player.food, 0); assert.equal(player.hp, 100);
  for (let i = 0; i < 12; i++) sim.step(0.05);
  assert.equal(sim.hazards.includes(hook), false);
});

test('random gear waves have bounded counts, positions, cast durations and complete lifecycles', () => {
  const sim = createSimulation('WAVES', false, seeded(19));
  sim.predators.length = 0;
  const player = sim.addPlayer('watcher', '觀察魚', PALETTE[0]); player.invulnerable = 1000;
  assert.equal(sim.hazards.length, 0);
  for (let i = 0; i < 18; i++) sim.step(0.05);
  assert.equal(sim.hazards.length, 0);
  for (let i = 0; i < 44; i++) sim.step(0.05);
  assert.equal(sim.hazards.length, 1);
  const first = sim.hazards[0];
  const initialDistance = Math.hypot(first.x - player.x, first.y - player.y);
  assert.ok(initialDistance >= 250 && initialDistance <= 650);
  assert.ok(first.state === 'casting' || first.kind === 'net');
  assert.ok(first.castDuration! >= (first.kind === 'net' ? NET_RULES.castSeconds : 3)); assert.equal(first.origin?.depth, -80);
  assert.ok(Math.hypot(first.origin!.x - first.x, first.origin!.y - first.y) >= 150);
  const positions = new Map<string, string>(), states = new Set<string>(), castTimes: number[] = [sim.time - first.age!];
  const seen = new Set([first.id]);
  for (let i = 0; i < 1600; i++) {
    sim.step(0.05);
    assert.ok(sim.hazards.length <= FISHING_RULES.maximumHazards);
    for (const hazard of sim.hazards) {
      states.add(hazard.state!);
      const position = JSON.stringify([hazard.x, hazard.y, hazard.kind === 'net' ? hazard.net!.targetDepth : hazard.depth]);
      if (positions.has(hazard.id)) assert.equal(positions.get(hazard.id), position);
      else positions.set(hazard.id, position);
      if (!seen.has(hazard.id)) { seen.add(hazard.id); castTimes.push(sim.time); }
      assert.ok(hazard.age! >= 0); assert.ok(hazard.castDuration! >= (hazard.kind === 'net' ? NET_RULES.castSeconds : 3));
      if (hazard.kind === 'net') assert.ok(hazard.net && hazard.net.bottomDepth >= hazard.net.topDepth);
      assert.ok(hazard.activeDuration! >= 12 && hazard.activeDuration! <= 35);
    }
  }
  assert.ok(states.has('casting') && states.has('active') && states.has('retrieving'));
  assert.ok(!sim.hazards.includes(first)); assert.ok(positions.size >= 5);
  assert.ok(castTimes[1] - castTimes[0] >= 8 && castTimes[1] - castTimes[0] <= 14.1);
  assert.ok(new Set(positions.values()).size > 3);
});

test('active bait awards nutrition once, grants one owner and never captures a protected fish', () => {
  const { sim, player, hook } = setup(); sim.hazards.push(hook);
  player.invulnerable = 1; sim.step(0.05);
  assert.equal(hook.bait!.available, true); assert.equal(player.food, 0); assert.equal(player.fishing, null);
  const friend = sim.addPlayer('b', '朋友', PALETTE[1]);
  friend.x = player.x; friend.y = player.y; friend.depth = player.depth; friend.invulnerable = 0;
  sim.foods.length = 0; player.invulnerable = 0; player.food = STAGES[1].min - 1;
  sim.step(0.05);
  assert.equal(player.food, STAGES[1].min + 1); assert.equal(player.stage, 1); assert.equal(player.hp, 100);
  assert.equal(friend.food, 0); assert.equal(friend.fishing, null);
  assert.equal(hook.hookedPlayerId, player.id); assert.equal(hook.bait!.available, false);
  for (let i = 0; i < 8; i++) sim.step(0.05);
  assert.equal(player.food, STAGES[1].min + 1); assert.equal(friend.food, 0);
  const attached = sim.players.get(player.id)!.fishing;
  assert.ok(attached); assert.equal(attached.anchor.depth, 0); assert.equal(attached.anchor.x, hook.x);
});

test('bare hooks, oversized bait and dead fish do not trigger a bite', () => {
  for (const mode of ['bare', 'large', 'dead'] as const) {
    const { sim, player, hook } = setup();
    if (mode === 'bare') delete hook.bait;
    if (mode === 'large') hook.bait!.size = player.size;
    if (mode === 'dead') { player.alive = false; player.hp = 0; }
    sim.hazards.push(hook); sim.step(0.05);
    assert.equal(player.fishing, null); assert.equal(player.food, 0);
  }
});

test('occupied hooks stay active and missing hooks, death and leave release the line safely', () => {
  const { sim, player, hook } = setup(); hook.activeDuration = 0.2; sim.hazards.push(hook); sim.step(0.05);
  for (let i = 0; i < 20; i++) sim.step(0.05);
  assert.equal(hook.state, 'active'); assert.ok(player.fishing);
  sim.hazards.splice(sim.hazards.indexOf(hook), 1); sim.step(0.05);
  assert.equal(player.fishing, null); assert.equal(player.alive, true); assert.ok(player.depth! >= 20);

  const disconnected = setup(); disconnected.sim.hazards.push(disconnected.hook); disconnected.sim.step(0.05);
  disconnected.sim.removePlayer(disconnected.player.id);
  assert.equal(disconnected.hook.state, 'retrieving'); assert.equal(disconnected.hook.age, 0); assert.equal(disconnected.hook.hookedPlayerId, null);
  assert.equal(disconnected.hook.retrieveFrom?.depth, disconnected.player.depth);
  for (let i = 0; i < Math.ceil(HAZARD_RETRIEVE_SECONDS / 0.05) + 1; i++) disconnected.sim.step(0.05);
  assert.equal(disconnected.sim.hazards.includes(disconnected.hook), false);

  const attacked = setup(); attacked.sim.hazards.push(attacked.hook); attacked.sim.step(0.05); attacked.player.hp = 1;
  attacked.sim.predators.push({ id: 'shark', x: attacked.player.x, y: attacked.player.y, depth: attacked.player.depth, angle: 0, kind: 'shark', size: 62 });
  attacked.sim.step(0.05);
  assert.equal(attacked.player.alive, false); assert.equal(attacked.player.fishing, null); assert.equal(attacked.hook.state, 'retrieving');
  const reset = attacked.sim.respawn(attacked.player.id)!;
  assert.equal(reset.fishing, null); assert.equal(reset.fishingResult, null); assert.equal(reset.pitch, 0);
});

test('prey stay within the room budget, swim where appropriate and refill gradually', () => {
  const sim = createSimulation('FOODS', false, seeded());
  assert.equal(sim.foods.length, ECOLOGY_RULES.initialPrey);
  const swimmer = sim.foods.find(food => food.kind === 'fish')!;
  const star = sim.foods.find(food => food.kind === 'starfish')!;
  const swimmerBefore = { x: swimmer.x, y: swimmer.y }, starBefore = { x: star.x, y: star.y, depth: star.depth };
  sim.step(0.25);
  assert.ok(Math.hypot(swimmer.x - swimmerBefore.x, swimmer.y - swimmerBefore.y) > 0);
  assert.deepEqual({ x: star.x, y: star.y, depth: star.depth }, starBefore);
  assert.equal(star.depth, seafloorDepth(star.x, star.y) - 8);
  for (let i = 0; i < 12; i++) sim.addPlayer(`p-${i}`, '小魚', PALETTE[0]);
  assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
  for (let i = 0; i < 300; i++) {
    sim.step(0.05);
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
    for (const food of sim.foods) { assert.ok(food.x >= 45 && food.x <= WORLD.width - 45); assert.ok(food.y >= 50 && food.y <= WORLD.height - 50); }
  }
  sim.foods.length = 0;
  for (const id of [...sim.players.keys()]) sim.removePlayer(id);
  for (let i = 0; i < 30; i++) sim.step(0.05);
  assert.ok(sim.foods.length <= 1, 'prey refill slowly instead of producing a particle field');
});
