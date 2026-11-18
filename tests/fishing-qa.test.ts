import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { STAGES, type Hazard, type Player } from '../shared/types.ts';

// Independent acceptance fixtures place a real, baited hook near a real fish.
// Every struggle begins through collision; tests never set fishing or strain.
function scenario(depth = 260, stage = 0, stamina = 100) {
  const sim = createSimulation('QAFISH', false, () => 0.5);
  sim.predators.length = 0;
  const player = sim.addPlayer('qa-fish', '驗證魚', '#f6bf64');
  Object.assign(player, { x: 4000, y: 1100, depth, stage, food: STAGES[stage].min, size: STAGES[stage].size, stamina, invulnerable: 0 });
  sim.foods.length = 0;
  const hook: Hazard = {
    id: 'qa-hook', kind: 'hook', x: player.x + 8, y: player.y, depth,
    radius: 22, phase: 0, state: 'active', age: 0,
    castDuration: 3.5, activeDuration: 0.2,
    origin: { x: player.x + 100, y: player.y + 80, depth: -80 },
    hookedPlayerId: null, bait: { size: 6, value: 2, available: true },
  };
  sim.hazards.push(hook);
  return { sim, player, hook };
}

function bite(sim: OceanSimulation, player: Player, hook: Hazard) {
  const food = player.food;
  sim.step(0.05);
  assert.equal(player.fishing?.hookId, hook.id);
  assert.equal(hook.hookedPlayerId, player.id);
  assert.equal(hook.bait?.available, false);
  assert.equal(player.food, food + 2);
  assert.equal(player.hp, 100, 'a bait bite starts a struggle without immediate damage');
}

function bounded(player: Player) {
  for (const value of [player.x, player.y, player.depth, player.stamina]) assert.ok(Number.isFinite(value));
  assert.ok(player.stamina >= 0 && player.stamina <= 100);
  if (player.fishing) {
    for (const value of [player.fishing.strain, player.fishing.tension]) {
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 100);
    }
  }
}

function struggle(sim: OceanSimulation, player: Player, hook: Hazard, strategy: 'timed' | 'timed-neutral' | 'idle' | 'held') {
  let steps = 0;
  while (player.fishing && steps++ < 400) {
    const slack = player.fishing.phase === 'slack';
    const aiming = strategy !== 'idle' && (strategy !== 'timed-neutral' || slack);
    // The real steering UI permits at most 60 degrees downward: test that
    // reachable direction, not an inaccessible straight-down protocol input.
    sim.setInput(player.id, {
      x: aiming ? Math.cos(Math.PI / 3) : 0, y: 0,
      dive: aiming ? Math.sin(Math.PI / 3) : 0,
      boost: strategy === 'held' || ((strategy === 'timed' || strategy === 'timed-neutral') && slack),
    });
    sim.step(0.05);
    bounded(player);
    if (player.fishing) {
      assert.ok(sim.hazards.includes(hook), 'the occupied hook survives its nominal active duration');
      assert.equal(hook.state, 'active');
      assert.equal(hook.hookedPlayerId, player.id);
    }
  }
  assert.ok(!player.fishing, 'the struggle has a finite outcome');
  assert.equal(hook.state, 'retrieving');
  assert.equal(hook.hookedPlayerId, null);
  assert.deepEqual(hook.retrieveFrom, { x: player.x, y: player.y, depth: player.depth }, 'retrieval begins at the actual release position, including surface catches');
  return steps * 0.05;
}

test('QA: timed resistance succeeds at three depths and all five stages; idle and held boost fail', () => {
  for (const depth of [130, 260, 500]) {
    for (let stage = 0; stage < STAGES.length; stage++) {
      for (const strategy of ['timed', 'idle', 'held'] as const) {
        const { sim, player, hook } = scenario(depth, stage);
        bite(sim, player, hook);
        const seconds = struggle(sim, player, hook, strategy);
        const label = `depth=${depth}, stage=${stage}, strategy=${strategy}`;
        if (strategy === 'timed') {
          assert.equal(player.fishingResult?.kind, 'escaped', label);
          assert.equal(player.alive, true, label);
          assert.equal(player.hp, 100, label);
          assert.ok(seconds < 10, label);
        } else {
          assert.equal(player.fishingResult?.kind, 'caught', label);
          assert.equal(player.alive, false, label);
          assert.equal(player.depth, 0, label);
          assert.equal(player.deathReason, '被釣出水面', label);
          assert.ok(seconds > 5 && seconds <= 18.1, label);
        }
      }
    }
  }
});

test('QA: a fish with empty stamina can recover during reeling and escape with timed input', () => {
  for (const depth of [130, 500]) {
    const { sim, player, hook } = scenario(depth, 0, 0);
    bite(sim, player, hook);
    struggle(sim, player, hook, 'timed');
    assert.equal(player.fishingResult?.kind, 'escaped');
    assert.equal(player.alive, true);
  }
});

test('QA: releasing steering completely during reeling still permits a timed escape', () => {
  for (const depth of [130, 260, 500]) {
    const { sim, player, hook } = scenario(depth);
    bite(sim, player, hook);
    struggle(sim, player, hook, 'timed-neutral');
    assert.equal(player.fishingResult?.kind, 'escaped');
    assert.equal(player.alive, true);
  }
});

test('QA: stale and invalid resistance cannot freeze the catch or corrupt tug values', () => {
  const { sim, player, hook } = scenario();
  bite(sim, player, hook);
  const initial = { x: player.x, depth: player.depth! };
  sim.setInput(player.id, { x: 0, y: 0, dive: 1, boost: true });
  for (let step = 0; player.fishing && step < 400; step++) {
    // Rejected inputs must not refresh the previous valid resistance command.
    sim.setInput(player.id, { x: Number.NaN, y: Infinity, dive: Number.NaN, boost: true });
    sim.step(0.05);
    bounded(player);
  }
  assert.equal(player.fishingResult?.kind, 'caught');
  assert.ok(player.x > initial.x, 'the tether physically draws the fish toward its horizontal anchor');
  assert.ok(player.depth! < initial.depth, 'the tether physically draws the fish to the surface');
});

test('QA: simultaneous fish share neither a bait reward nor an occupied hook', () => {
  const { sim, player, hook } = scenario();
  const friend = sim.addPlayer('qa-friend', '同行魚', '#8cdbcf');
  Object.assign(friend, { x: player.x, y: player.y, depth: player.depth, invulnerable: 0 });
  sim.foods.length = 0;
  sim.step(0.05);
  assert.equal(player.food + friend.food, 2);
  assert.equal(Number(!!player.fishing) + Number(!!friend.fishing), 1);
  assert.equal(hook.hookedPlayerId, player.id);

  const spare: Hazard = { ...hook, id: 'qa-spare', state: 'active', age: 0, activeDuration: 20, hookedPlayerId: null, bait: { size: 6, value: 2, available: true } };
  friend.x = 2400;
  sim.hazards.push(spare);
  sim.step(0.05);
  assert.equal(player.food, 2, 'an already hooked fish cannot eat another bait');
  assert.equal(spare.bait?.available, true);
  assert.equal(spare.hookedPlayerId, null);
  assert.equal(player.fishing?.hookId, hook.id);
});

test('QA: disconnect, replacement and non-fishing death preserve a usable retrieval snapshot', () => {
  for (const ending of ['disconnect', 'replacement', 'predator'] as const) {
    const { sim, player, hook } = scenario();
    bite(sim, player, hook);
    for (let i = 0; i < 20; i++) { sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false }); sim.step(0.05); }
    if (ending === 'disconnect') sim.removePlayer(player.id);
    else if (ending === 'replacement') sim.addPlayer(player.id, '新魚', '#f6bf64');
    else {
      player.hp = 1;
      sim.predators.push({ id: 'qa-ending-shark', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
      sim.step(0.05);
      assert.equal(player.alive, false);
      assert.equal(player.deathReason, '成了鯊魚的午餐');
      assert.notEqual(player.fishingResult?.kind, 'caught');
    }
    assert.equal(player.fishing, null);
    assert.equal(hook.hookedPlayerId, null);
    assert.equal(hook.state, 'retrieving');
    assert.deepEqual(hook.retrieveFrom, { x: player.x, y: player.y, depth: player.depth });
    for (let i = 0; i < 20; i++) sim.step(0.05);
    const lateSnapshot = JSON.parse(JSON.stringify(sim.snapshot()));
    const lateHook = lateSnapshot.hazards.find((hazard: Hazard) => hazard.id === hook.id);
    assert.ok(lateHook);
    assert.equal(lateHook.state, 'retrieving');
    assert.ok(lateHook.age >= 1 && lateHook.age < 1.1);
    assert.deepEqual(lateHook.retrieveFrom, hook.retrieveFrom);
    assert.ok(lateHook.origin, 'late join has the retrieval destination as well as its starting pose');
  }
});

test('QA: authoritative pitch is finite and follows upward and downward steering', () => {
  const { sim, player } = scenario();
  sim.hazards.length = 0;
  for (const dive of [-1, 1]) {
    const depth = player.depth!;
    sim.setInput(player.id, { x: 1, y: 1, dive, boost: false });
    sim.step(0.05);
    assert.ok(Number.isFinite(player.pitch));
    assert.equal(Math.sign(player.pitch!), -dive);
    assert.equal(Math.sign(player.depth! - depth), dive);
    assert.ok(Math.abs(player.pitch!) <= Math.PI / 2);
    assert.ok(Math.abs(player.angle - Math.PI / 4) < 1e-9);
  }
  sim.setInput(player.id, { x: Number.MAX_VALUE, y: Number.MAX_VALUE, dive: Number.MAX_VALUE, boost: true });
  sim.step(0.05);
  assert.ok(Number.isFinite(player.pitch));
  bounded(player);
});
