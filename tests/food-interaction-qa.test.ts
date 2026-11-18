import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { getPlayableFish } from '../shared/playable-fish.ts';
import { NET_RULES } from '../shared/net.ts';
import { STAGES, type Food, type Hazard, type Player, type RoomSnapshot, type Vec } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const still = { x: 0, y: 0, dive: 0, boost: false, bite: false };
const length = (input: { x: number; y: number; dive?: number }) => Math.hypot(input.x, input.y, input.dive ?? 0);
const distance = (a: Vec, b: Vec) => Math.hypot(a.x-b.x, a.y-b.y, (a.depth ?? 260)-(b.depth ?? 260));

function ocean(species = 'sea-bass', stage = 0, bottom = false, random = () => .5) {
  const sim = createSimulation('FOODMOUTHQA', false, random);
  const player = sim.addPlayer('hunter', '咬取驗收魚', '#f6bf64', species);
  Object.assign(player, { x: bottom ? 500 : 1200, y: 1100, depth: 260, angle: 0, pitch: 0, stage, food: STAGES[stage].min, size: STAGES[stage].size * getPlayableFish(species)!.sizeMultiplier, invulnerable: 0 });
  if (bottom) player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  return { sim, player };
}

function hookAt(point: Vec, id = 'selected-hook'): Hazard {
  return { ...point, id, kind: 'hook', radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null };
}

/** Produce a real drop using another player's ordinary bite, without altering any feeding outcome. */
function killedMeat(sim: OceanSimulation, point: Vec, toxic = false): Food {
  const harvester = sim.addPlayer('harvester', '備餐魚', '#8cdbcf');
  sim.foods.length = 0;
  Object.assign(harvester, { x: point.x - 43, y: point.y, depth: point.depth, angle: 0, pitch: 0, invulnerable: 0 });
  harvester.depth = Math.min(harvester.depth!, playerSeafloorLimit(harvester.x, harvester.y, harvester.size, 0));
  const prey: Food = { ...point, id: 'real-food-source', kind: toxic ? 'pufferfish' : 'shrimp', species: toxic ? 'pufferfish' : 'prawn', size: toxic ? 20 : 6, value: 2, angle: 0 };
  sim.foods.push(prey);
  for (let i = 0; sim.foods.includes(prey) && i < 30; i++) {
    sim.setInput(harvester.id, { ...aimAt(harvester, prey, false), biteTargetId: prey.id }); sim.step(dt);
  }
  assert.equal(harvester.lastAttack?.kind, 'kill');
  const meat = sim.foods.find(food => food.kind === 'meat' && food.sourceId === prey.id);
  assert.ok(meat, 'setup must really kill the animal and leave its unique drop');
  assert.equal(harvester.food, 0); assert.deepEqual(sim.drainRewards(), []);
  sim.removePlayer(harvester.id);
  return meat;
}

function driver(sim: OceanSimulation, player: Player, keep: () => void = () => {}) {
  const controls = new SwimControls(), assist = new HuntAssist();
  controls.reset(player.angle, player.pitch ?? 0);
  let tick = 0, state: RoomSnapshot = structuredClone(sim.snapshot());
  return {
    controls, assist,
    step() {
      keep();
      if (tick++ % 2 === 0) state = structuredClone(sim.snapshot());
      const base = controls.step(dt);
      const output = assist.update(state.players.find(fish => fish.id === player.id)!, state, base, controls.getHuntIntent(), dt);
      if (output.steering) controls.adoptHeading(output.input.heading);
      assert.ok(length(output.input) <= 1 + 1e-8);
      sim.setInput(player.id, output.input); sim.step(dt);
      return output;
    },
  };
}

test('QA food reach: small fish and a grown reef shark really hold F to eat meat or take bait across depth and seabed approaches', t => {
  const results: { fish: string; target: string; placement: string; seconds: number }[] = [];
  for (const [species, stage] of [['sea-bass', 0], ['reef-shark', 4]] as const) for (const kind of ['meat', 'bait'] as const) for (const placement of ['level', 'deeper', 'seabed'] as const) {
    const { sim, player } = ocean(species, stage, placement === 'seabed');
    const point = { x: player.x + 160, y: player.y, depth: placement === 'seabed' ? seafloorDepth(player.x+160, player.y)-12 : player.depth! + (placement === 'deeper' ? 70 : 0) };
    const target = kind === 'meat' ? killedMeat(sim, point) : hookAt(point);
    if (kind === 'bait') sim.hazards.push(target as Hazard);
    const before = player.food, started = sim.time;
    const drive = driver(sim, player, () => {
      sim.foods.splice(0, sim.foods.length, ...sim.foods.filter(food => food.id === target.id));
      sim.hazards.splice(0, sim.hazards.length, ...sim.hazards.filter(hook => hook.id === target.id));
    });
    drive.controls.press('KeyF');
    for (let i = 0; player.food === before && i < 240; i++) {
      const output = drive.step();
      if (output.input.biteTargetId) assert.equal(output.input.biteTargetId, target.id);
      assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-7);
    }
    const label = `${species}/${kind}/${placement}`;
    assert.equal(player.food, before+2, `${label}: ordinary held inputs must complete intake`);
    assert.equal(player.recentMeals?.length, 1, label);
    assert.equal(player.recentMeals?.[0].kind, kind === 'meat' ? 'shrimp' : 'bait', label);
    assert.equal(player.lastAttack?.kind, 'eat', `${label}: intake should be a real mouth bite before requiring a body overlap`);
    assert.equal(player.lastAttack?.targetId, target.id);
    if (kind === 'bait') {
      assert.equal(player.fishing?.hookId, target.id); assert.equal((target as Hazard).hookedPlayerId, player.id);
      assert.equal((target as Hazard).bait?.available, false); assert.equal(player.runCoins, 0); assert.deepEqual(sim.drainRewards(), []);
    } else {
      assert.ok(!sim.foods.includes(target as Food)); assert.equal(player.runCoins, 2);
      assert.deepEqual(sim.drainRewards().map(reward => [reward.coins, reward.xp]), [[2, 2]]);
    }
    results.push({ fish: species, target: kind, placement, seconds: Number((sim.time-started).toFixed(2)) });
    for (let i = 0; i < 16; i++) drive.step();
    assert.equal(player.food, before+2); assert.equal(player.recentMeals?.length, 1); assert.deepEqual(sim.drainRewards(), []);
  }
  t.diagnostic(JSON.stringify(results));
});

test('QA food reach: releasing keyboard or touch bite immediately stops an ongoing meat or bait approach', () => {
  for (const key of ['KeyF', 'TouchBite']) for (const kind of ['meat', 'bait'] as const) {
    const { sim, player } = ocean();
    const point = { x: player.x+225, y: player.y, depth: player.depth };
    const target = kind === 'meat' ? killedMeat(sim, point) : hookAt(point);
    if (kind === 'bait') sim.hazards.push(target as Hazard);
    const drive = driver(sim, player); drive.controls.press(key);
    let moving = false;
    for (let i = 0; i < 6; i++) { const output = drive.step(); moving ||= length(output.input) > 0; }
    assert.equal(moving, true); assert.equal(player.food, 0);
    drive.controls.release(key);
    const stopped = { x: player.x, y: player.y, depth: player.depth };
    for (let i = 0; i < 10; i++) {
      const output = drive.step(); assert.equal(output.steering, false); assert.equal(length(output.input), 0); assert.equal(output.input.bite, false);
    }
    assert.ok(distance(player, stopped) < 1e-8); assert.equal(player.food, 0); assert.equal(player.fishing, null);
  }
});

test('QA food reach: another player wins a meal or bait once and a delayed held lock never bites the neighbouring animal', () => {
  for (const kind of ['meat', 'bait'] as const) {
    const { sim, player } = ocean();
    const point = { x: player.x+220, y: player.y, depth: player.depth };
    const target = kind === 'meat' ? killedMeat(sim, point) : hookAt(point);
    if (kind === 'bait') sim.hazards.push(target as Hazard);
    const drive = driver(sim, player); drive.controls.press('KeyF');
    for (let i = 0; i < 5; i++) drive.step();
    const friend = sim.addPlayer('friend', '先到的魚', '#8cdbcf');
    Object.assign(friend, { x: target.x-40, y: target.y, depth: target.depth, angle: 0, pitch: 0, invulnerable: 0 });
    // Remove only the friend's arrival forage, preserving the actual selected drop.
    sim.foods.splice(0, sim.foods.length, ...sim.foods.filter(food => food.id === target.id));
    const neighbour: Food = { id: 'not-selected', kind: 'starfish', x: player.x+40, y: player.y, depth: player.depth, size: 26, value: 4, hp: 100, maxHp: 100 };
    sim.foods.push(neighbour);
    sim.setInput(friend.id, { ...aimAt(friend, target, false), biteTargetId: target.id });
    drive.step();
    assert.equal(friend.food, 2); assert.equal(player.food, 0);
    sim.setInput(friend.id, still);
    for (let i = 0; i < 20; i++) {
      const output = drive.step();
      assert.notEqual(output.input.biteTargetId, neighbour.id);
      if (i > 2) { assert.equal(output.steering, false); assert.equal(output.input.bite, false); }
    }
    assert.equal(neighbour.hp, 100); assert.equal(player.food, 0); assert.equal(friend.food, 2);
    assert.equal(player.fishing, null);
    if (kind === 'bait') { assert.equal(friend.fishing?.hookId, target.id); assert.deepEqual(sim.drainRewards(), []); }
    else assert.deepEqual(sim.drainRewards().map(reward => [reward.playerId, reward.coins, reward.xp]), [[friend.id, 2, 2]]);
  }
});

test('QA food reach: an initial held F never silently eats reachable toxic meat, while a deliberate released tap still can', () => {
  const { sim, player } = ocean();
  const meat = killedMeat(sim, { x: player.x+120, y: player.y, depth: player.depth }, true);
  // Position a genuine drop in mouth range but outside automatic body pickup.
  Object.assign(meat, { x: player.x+43, y: player.y, depth: player.depth });
  assert.equal(meat.toxic, true);
  const drive = driver(sim, player); drive.controls.press('KeyF');
  for (let i = 0; i < 20; i++) {
    const output = drive.step(); assert.equal(output.input.bite, false); assert.equal(length(output.input), 0);
    assert.equal(player.food, 0); assert.equal(player.poison, null); assert.ok(sim.foods.includes(meat));
  }
  drive.controls.release('KeyF'); drive.step();
  drive.controls.press('KeyF'); drive.controls.release('KeyF');
  drive.step();
  assert.equal(player.food, 2); assert.ok(sim.players.get(player.id)?.poison);
  assert.equal(sim.players.get(player.id)?.recentMeals?.[0].toxic, true);
});

test('QA food reach: casting, retrieving, bare and protected bait cannot be consumed or become a fallback attack', () => {
  for (const unavailable of ['casting', 'retrieving', 'bare', 'protected'] as const) {
    const { sim, player } = ocean();
    const hook = hookAt({ x: player.x+40, y: player.y, depth: player.depth });
    if (unavailable === 'casting') { hook.state = 'casting'; hook.castDuration = 10; }
    if (unavailable === 'retrieving') hook.state = 'retrieving';
    if (unavailable === 'bare') hook.bait!.available = false;
    if (unavailable === 'protected') player.invulnerable = 5;
    sim.hazards.push(hook);
    const other: Food = { id: 'not-the-hook', kind: 'starfish', x: player.x+42, y: player.y, depth: player.depth, size: 26, value: 4, hp: 100, maxHp: 100 };
    sim.foods.push(other);
    for (let i = 0; i < 15; i++) {
      sim.setInput(player.id, { ...aimAt(player, hook, false), biteTargetId: hook.id }); sim.step(dt);
    }
    assert.equal(player.food, 0, unavailable); assert.equal(player.fishing, null, unavailable); assert.equal(other.hp, 100, unavailable);
    assert.equal(hook.bait!.available, unavailable !== 'bare'); assert.deepEqual(sim.drainRewards(), []);
  }
});

test('QA food reach: taking bait atomically prevents the following body-contact loop from also swallowing meat', () => {
  const { sim, player } = ocean();
  const meat = killedMeat(sim, { x: player.x+120, y: player.y, depth: player.depth });
  Object.assign(meat, { x: player.x, y: player.y, depth: player.depth });
  const hook = hookAt({ x: player.x+40, y: player.y, depth: player.depth }); sim.hazards.push(hook);
  sim.setInput(player.id, { ...aimAt(player, hook, false), biteTargetId: hook.id }); sim.step(dt);
  assert.equal(player.fishing?.hookId, hook.id); assert.equal(player.food, 2);
  assert.deepEqual(player.recentMeals?.map(meal => meal.kind), ['bait']); assert.ok(sim.foods.includes(meat));
  assert.deepEqual(sim.drainRewards(), []);
});

test('QA food reach: real net capture, airborne motion and gull capture cannot gain a meat meal or a second hook capture', () => {
  for (const condition of ['net', 'airborne', 'gull'] as const) {
    const { sim, player } = ocean('sea-bass', 0, false, condition === 'gull' ? () => 0 : () => .99);
    const meat = killedMeat(sim, { x: player.x+200, y: player.y, depth: player.depth });
    if (condition === 'net') {
      player.depth = 200;
      const net: Hazard = { id: 'real-net', kind: 'net', x: player.x, y: player.y, depth: 260, radius: NET_RULES.radius, phase: 0, state: 'casting', age: 0, castDuration: NET_RULES.castSeconds,
        net: { phase: 'sinking', age: 0, targetDepth: 260, topDepth: 0, bottomDepth: 0, mouthRadius: NET_RULES.radius, capturedPlayerIds: [] } };
      sim.hazards.push(net);
      for (let i = 0; !player.netCapture && i < 240; i++) {
        sim.hazards.splice(0, sim.hazards.length, ...sim.hazards.filter(hazard => hazard.id === net.id)); sim.step(dt);
      }
      assert.ok(player.netCapture);
    } else {
      player.depth = 20;
      if (condition === 'gull') sim.seagulls.push({ id: 'real-gull', x: player.x+60, y: player.y, depth: -100, angle: 0, state: 'circling', targetId: null });
      sim.setInput(player.id, { x: .5, y: 0, dive: -Math.sqrt(3)/2, boost: true }); sim.step(dt);
      assert.ok(player.airborne);
      if (condition === 'gull') {
        for (let i = 0; !player.seagullStruggle && i < 40; i++) sim.step(dt);
        assert.ok(player.seagullStruggle);
      }
    }
    const hook = hookAt({ x: player.x+35, y: player.y, depth: Math.max(20, player.depth!) }); sim.hazards.push(hook);
    // Underwater captures have overlapping food; airborne cases use the actual water surface below them.
    Object.assign(meat, { x: player.x+35, y: player.y, depth: Math.max(20, player.depth!) });
    for (const target of [meat, hook]) {
      sim.setInput(player.id, { ...aimAt(player, target, false), biteTargetId: target.id }); sim.step(dt);
      assert.equal(player.food, 0, condition); assert.equal(player.fishing, null); assert.ok(sim.foods.includes(meat)); assert.equal(hook.bait?.available, true);
    }
    assert.deepEqual(sim.drainRewards(), []);
  }
});
