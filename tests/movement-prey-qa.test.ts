import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { getSpecies, playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { STAGES, type Food } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = 0.05;
const stateOf = (food: Food) => food.behavior?.state;
function scenario(speciesId?: string) {
  const sim = createSimulation('PREYQA', false, () => 0.5);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('prey-fish', '互動驗證魚', '#f6bf64');
  Object.assign(player, { x: 500, y: 1100, depth: 260, invulnerable: 0 });
  sim.foods.length = 0;
  const entry = getSpecies(speciesId);
  if (entry?.benthic) player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0);
  const prey: Food | undefined = entry ? { id: `qa-${entry.id}`, species: entry.id, kind: entry.kind, value: entry.value, x: player.x + 12, y: player.y, depth: entry.benthic ? seafloorDepth(player.x + 12, player.y) - 8 : player.depth, size: Math.max(20, entry.sizeRange[0]), angle: 0 } : undefined;
  if (prey) sim.foods.push(prey);
  return { sim, player, prey: prey! };
}

test('QA movement: explicit heading can turn a stationary fish and reverse travel never turns its head', () => {
  const { sim, player } = scenario();
  const start = { x: player.x, y: player.y, depth: player.depth };
  const heading = { x: 0, y: 1, depth: 0 };
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, heading }); sim.step(dt);
  assert.deepEqual({ x: player.x, y: player.y, depth: player.depth }, start);
  assert.ok(Math.abs(player.angle - Math.PI / 2) < 1e-8);
  sim.setInput(player.id, { x: 0, y: -0.35, dive: 0, boost: false, heading }); sim.step(dt);
  assert.ok(player.y < start.y); assert.equal(player.x, start.x);
  assert.ok(Math.abs(player.angle - Math.PI / 2) < 1e-8);
  const afterReverse = player.y;
  sim.setInput(player.id, { x: 0, y: 1, dive: 0, boost: false, heading }); sim.step(dt);
  assert.ok(player.y > afterReverse); assert.ok(Math.abs(player.angle - Math.PI / 2) < 1e-8);
});

test('QA movement: invalid aim cannot refresh stale movement, while zero aim preserves heading and allows valid movement', () => {
  const { sim, player } = scenario();
  sim.setInput(player.id, { x: 1, y: 0, dive: 0, boost: false, heading: { x: 0, y: 1, depth: 0 } }); sim.step(dt);
  for (let i = 0; i < 25; i++) {
    sim.setInput(player.id, { x: 1, y: 0, dive: 0, boost: true, heading: { x: Number.NaN, y: 0, depth: Infinity } }); sim.step(dt);
  }
  const stoppedX = player.x;
  for (let i = 0; i < 10; i++) {
    sim.setInput(player.id, { x: 1, y: 0, dive: 0, boost: true, heading: { x: 0, y: Number.NaN, depth: 0 } }); sim.step(dt);
  }
  assert.equal(player.x, stoppedX);
  assert.ok(Math.abs(player.angle - Math.PI / 2) < 1e-8);
  sim.setInput(player.id, { x: 1, y: 0, dive: 0, boost: false, heading: { x: 0, y: 0, depth: 0 } }); sim.step(dt);
  assert.ok(player.x > stoppedX); assert.ok(Math.abs(player.angle - Math.PI / 2) < 1e-8);
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, heading: { x: Number.MAX_VALUE, y: Number.MAX_VALUE, depth: Number.MAX_VALUE } }); sim.step(dt);
  assert.ok(Number.isFinite(player.angle) && Number.isFinite(player.pitch));
  assert.ok(Math.abs(player.pitch!) <= Math.PI / 3 + 1e-8);
});

test('QA prey: ordinary fish and shrimp flee at bounded speeds rather than retaliating against smaller players', () => {
  for (const speciesId of ['anchovy', 'sardine', 'lanternfish', 'prawn', 'krill']) {
    const { sim, player, prey } = scenario(speciesId);
    sim.time = 120; // A shallow night-time lanternfish/krill encounter within their habitat.
    player.depth = 450; prey.depth = 450; prey.size = Math.max(player.size + 1, getSpecies(speciesId)!.sizeRange[0]);
    const initialX = prey.x;
    for (let i = 0; i < 30; i++) {
      const before = { x: prey.x, y: prey.y, depth: prey.depth! };
      sim.step(dt);
      assert.ok(Math.hypot(prey.x - before.x, prey.y - before.y) <= 58 * dt + 1e-8);
      assert.ok(Number.isFinite(prey.depth));
      assert.notEqual(prey.behavior?.state, 'warning'); assert.notEqual(prey.behavior?.state, 'attacking');
      assert.equal(player.hp, 100);
    }
    assert.ok(prey.x > initialX, `${speciesId} moves away from the approaching player`);
  }
});

test('QA prey: only larger pufferfish and crabs give a harmless warning before a contact strike with recovery', () => {
  for (const speciesId of ['pufferfish', 'rock-crab']) {
    const { sim, player, prey } = scenario(speciesId);
    sim.step(dt);
    assert.equal(prey.behavior?.state, 'warning'); assert.equal(player.hp, 100);
    const warnedAt = sim.time;
    for (let i = 0; player.hp === 100 && i < 30; i++) {
      sim.step(dt);
      if (sim.time - warnedAt < 0.7 - 1e-8) assert.equal(player.hp, 100);
    }
    assert.equal(player.hp, 88); assert.ok(sim.time - warnedAt >= 0.7 - 1e-8);
    for (let i = 0; stateOf(prey) !== 'recovering' && i < 10; i++) sim.step(dt);
    assert.equal(prey.behavior?.state, 'recovering');
    for (let i = 0; i < 50; i++) {
      sim.step(dt); assert.equal(prey.behavior?.state, 'recovering'); assert.equal(player.hp, 88);
    }
  }
});

test('QA prey: equal-sized or smaller defensive animals do not prepare a counterattack', () => {
  for (const speciesId of ['pufferfish', 'rock-crab']) for (const difference of [-1, 0]) {
    const { sim, player, prey } = scenario(speciesId);
    prey.size = player.size + difference; prey.x = player.x + 90;
    if (getSpecies(speciesId)!.benthic) prey.depth = seafloorDepth(prey.x, prey.y) - 8;
    for (let i = 0; i < 30; i++) {
      sim.step(dt);
      assert.notEqual(prey.behavior?.state, 'warning'); assert.notEqual(prey.behavior?.state, 'attacking');
      assert.equal(player.hp, 100);
    }
  }
});

test('QA prey: dead, airborne and seagull-carried fish are not new counterattack targets', () => {
  for (const mode of ['dead', 'airborne', 'carried'] as const) {
    const sim = createSimulation('PREYIMMUNE', false, () => 0);
    sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
    const player = sim.addPlayer('immune-fish', '狀態驗證', '#f6bf64');
    Object.assign(player, { x: 1600, y: 1100, depth: 20, invulnerable: 0 }); sim.foods.length = 0;
    if (mode === 'dead') { player.hp = 0; player.alive = false; }
    else {
      if (mode === 'carried') sim.seagulls.push({ id: 'immune-gull', x: player.x + 60, y: player.y, depth: -100, angle: 0, state: 'circling', targetId: null });
      sim.setInput(player.id, { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true }); sim.step(dt);
      assert.ok(player.airborne);
      if (mode === 'carried') {
        for (let i = 0; !player.seagullStruggle && i < 40; i++) sim.step(dt);
        assert.ok(player.seagullStruggle);
      }
      sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
    }
    const hp = player.hp;
    const prey: Food = { id: `defender-${mode}`, kind: 'pufferfish', species: 'pufferfish', x: player.x, y: player.y, depth: 50, size: 23, value: 2, angle: 0 };
    sim.foods.push(prey);
    for (let i = 0; i < 5; i++) {
      sim.step(dt);
      assert.equal(player.hp, hp); assert.equal(prey.behavior?.targetId, null);
      assert.notEqual(prey.behavior?.state, 'warning'); assert.notEqual(prey.behavior?.state, 'attacking');
    }
  }
});

test('QA prey: swimming away during a warning avoids remote damage and cancels the target', () => {
  for (const speciesId of ['pufferfish', 'rock-crab']) {
    const { sim, player, prey } = scenario(speciesId);
    sim.step(dt); assert.equal(prey.behavior?.state, 'warning');
    for (let i = 0; i < 35; i++) {
      sim.setInput(player.id, { x: -1, y: 0, dive: 0, boost: true, heading: { x: -1, y: 0, depth: 0 } }); sim.step(dt);
      assert.equal(player.hp, 100);
    }
    assert.equal(prey.behavior?.targetId, null);
  }
});

test('QA prey: starfish stay on the floor and octopus jets end without crossing its benthic habitat', () => {
  const stationary = scenario('bat-star');
  stationary.prey.size = 24;
  const initial = { x: stationary.prey.x, y: stationary.prey.y };
  for (let i = 0; i < 60; i++) stationary.sim.step(dt);
  assert.deepEqual({ x: stationary.prey.x, y: stationary.prey.y }, initial);
  assert.ok(Math.abs(stationary.prey.depth! - (seafloorDepth(initial.x, initial.y) - 8)) < 1e-8);
  const { sim, player, prey } = scenario('reef-octopus');
  prey.x = player.x + 90; prey.depth = seafloorDepth(prey.x, prey.y) - 8;
  const entry = getSpecies('reef-octopus')!;
  let sawJet = false, sawRecovery = false;
  for (let i = 0; i < 70; i++) {
    const before = { x: prey.x, y: prey.y };
    sim.step(dt);
    const move = Math.hypot(prey.x - before.x, prey.y - before.y);
    assert.ok(move <= 120 * dt + 1e-8);
    sawJet ||= move > 80 * dt; sawRecovery ||= sawJet && move < 30 * dt;
    assert.ok(prey.depth! >= entry.minDepth && prey.depth! <= entry.maxDepth);
    assert.ok(Math.abs(prey.depth! - (seafloorDepth(prey.x, prey.y) - 8)) < 1e-8);
    assert.equal(player.hp, 100);
  }
  assert.ok(sawJet && sawRecovery, 'a real short jet ends in slower benthic movement');
});

test('QA prey: ordinary pursuit and biting can defeat a fleeing octopus and eat its meat above the shallow seabed', () => {
  for (let stage = 1; stage < STAGES.length; stage++) {
    const { sim, player, prey } = scenario('reef-octopus');
    Object.assign(player, { x: 300, y: 1100, stage, size: STAGES[stage].size, food: STAGES[stage].min, angle: 0, pitch: 0 });
    player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0);
    Object.assign(prey, { x: player.x + 120, y: player.y, size: 18 });
    prey.depth = seafloorDepth(prey.x, prey.y) - 8;
    const initialFood = player.food, initialX = player.x, preyX = prey.x;
    let sawJet = false;
    for (let i = 0; player.food === initialFood && i < 160; i++) {
      const target = sim.foods.find(food => food.id === prey.id || food.sourceId === prey.id)!; assert.ok(target);
      const gap = Math.hypot(target.x - player.x, target.y - player.y, target.depth! - player.depth!);
      const input = target.kind === 'meat' ? aimAt(player, target, true, false) : { x: gap > 45 ? 1 : 0, y: 0, dive: 0, boost: false, bite: gap < 75, heading: { x: 1, y: 0, depth: 0 } };
      sim.setInput(player.id, input); sim.step(dt);
      sawJet ||= stateOf(prey) === 'fleeing' && prey.x > preyX;
      assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-8);
      assert.equal(player.hp, 100);
    }
    assert.ok(sawJet, `stage ${stage}: the prey actually starts an escape before being caught`);
    assert.ok(!sim.foods.includes(prey), `stage ${stage}: a legal small octopus is catchable without teleporting or changing its behavior`);
    assert.ok(player.x > initialX + 80, 'actual sustained forward input closes the distance');
    assert.equal(player.food, initialFood + 7);
    assert.ok(player.dietSpecies?.includes('reef-octopus'));
    assert.ok(player.recentMeals?.some(meal => meal.species === 'reef-octopus' && meal.kind === 'octopus' && meal.growth === 7));
  }
});
