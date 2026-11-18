import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import type { Hazard, InputState, Player, Seagull } from '../shared/types.ts';
import { NET_RULES } from '../shared/net.ts';

const dt = 0.05;
const upward: InputState = { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true };
const effort = (boost: boolean): InputState => ({ x: 0, y: 0, dive: 0, boost });

function addPair(sim: OceanSimulation, id: string, x: number) {
  const player = sim.addPlayer(id, id, '#f6bf64');
  Object.assign(player, { x, y: 1100, depth: 20, invulnerable: 0 });
  const gull: Seagull = { id: `gull-${id}`, x: x + 60, y: 1100, depth: -100, angle: 0, state: 'circling', targetId: null };
  sim.seagulls.push(gull);
  return { player, gull };
}

function ocean() {
  const sim = createSimulation('GULLQA', false, () => 0);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0; sim.foods.length = 0;
  return sim;
}

function launchAndCapture(sim: OceanSimulation, players: Player[]) {
  sim.foods.length = 0;
  for (const player of players) sim.setInput(player.id, upward);
  sim.step(dt);
  for (const player of players) assert.equal(player.airborne?.threatened, true);
  for (let i = 0; players.some(player => !player.seagullStruggle) && i < 40; i++) sim.step(dt);
  for (const player of players) {
    assert.ok(player.seagullStruggle, 'real pursuit and collision must begin the struggle');
    assert.equal(player.alive, true); assert.equal(player.hp, 100);
    assert.equal(player.airborne, null); assert.equal(player.fishing, null);
    assert.equal(player.airborneResult, null);
    sim.setInput(player.id, effort(false));
  }
}

function capturedFish() {
  const sim = ocean();
  const pair = addPair(sim, 'escape-fish', 1300);
  launchAndCapture(sim, [pair.player]);
  return { sim, ...pair };
}

function checkState(player: Player) {
  for (const value of [player.x, player.y, player.depth, player.pitch, player.stamina]) assert.ok(Number.isFinite(value));
  assert.ok(player.stamina >= 0 && player.stamina <= 100);
  const struggle = player.seagullStruggle;
  if (struggle) {
    assert.ok(struggle.progress >= 0 && struggle.progress <= 100);
    assert.ok(struggle.remaining >= 0 && struggle.remaining <= 8);
    assert.ok(struggle.elapsed >= 0 && struggle.elapsed <= 8 + 1e-8);
    assert.equal(player.airborne, null); assert.equal(player.fishing, null);
    assert.equal(player.alive, true);
  }
}

function struggleToFreedom(sim: OceanSimulation, player: Player) {
  const began = sim.time;
  let previousProgress = player.seagullStruggle!.progress;
  for (let i = 0; player.seagullStruggle && i < 160; i++) {
    const before = { x: player.x, y: player.y, depth: player.depth };
    sim.setInput(player.id, effort(!player.seagullStruggle.exhausted));
    sim.step(dt);
    checkState(player);
    if (player.seagullStruggle) {
      assert.ok(player.seagullStruggle.progress >= previousProgress, 'resting preserves earned escape progress');
      previousProgress = player.seagullStruggle.progress;
    } else if (player.seagullEscape) {
      assert.deepEqual({ x: player.x, y: player.y, depth: player.depth }, before, 'release starts from the carried fish position');
    }
  }
  assert.equal(player.alive, true);
  assert.ok(player.seagullEscape && player.airborne, 'fresh boost and necessary recovery must achieve a real escape');
  assert.ok(sim.time - began < 8);
  assert.equal(player.airborne.velocity.depth, 35, 'escape begins falling rather than initiating a new upward jump');
  assert.equal(player.airborne.threatened, false);
}

test('QA: real jump, living capture, fresh boost escape and natural protected landing form one continuous sequence', () => {
  const { sim, player, gull } = capturedFish();
  const capturedAt = sim.time;
  assert.equal(gull.state, 'carrying'); assert.equal(gull.targetId, player.id);
  assert.equal(player.seagullStruggle?.remaining, 8);
  struggleToFreedom(sim, player);
  assert.ok(sim.time - capturedAt < 8);
  assert.equal(player.seagullEscape?.seagullId, gull.id);
  assert.equal(gull.targetId, null); assert.equal(gull.state, 'circling');
  const escapedAt = player.seagullEscape!.at;
  let previousDepth = player.depth!;
  for (let i = 0; player.airborne && i < 100; i++) {
    // Even a continuing upward boost cannot relaunch or reroll the encounter during the fall.
    sim.setInput(player.id, upward); sim.step(dt);
    assert.equal(player.alive, true); assert.equal(player.seagullStruggle, null);
    assert.equal(gull.targetId, null);
    assert.ok(player.depth! > previousDepth); previousDepth = player.depth!;
    assert.equal(player.airborne?.threatened ?? false, false);
    assert.equal(player.seagullEscape?.at, escapedAt);
  }
  assert.equal(player.airborne, null); assert.equal(player.airborneResult?.kind, 'landed');
  assert.equal(player.depth, 20); assert.equal(player.hp, 100);
  assert.ok(player.invulnerable >= 3); assert.ok(player.leapCooldown! >= 3);
});

test('QA: exhausted holding cannot refill or pulse progress; releasing from zero stamina still allows escape within the window', () => {
  for (const start of ['natural', 'zero-boundary'] as const) {
    const { sim, player } = capturedFish();
    if (start === 'zero-boundary') {
      player.stamina = 0; // Boundary resource setup; capture, progress and outcome remain simulated.
    } else {
      for (let i = 0; player.seagullStruggle && !player.seagullStruggle.exhausted && i < 100; i++) {
        sim.setInput(player.id, effort(true)); sim.step(dt);
      }
      assert.ok(player.seagullStruggle?.exhausted, 'normal fresh boost drains actual post-jump stamina to exhaustion');
      assert.ok(player.seagullStruggle.progress > 0 && player.seagullStruggle.progress < 100);
    }
    const exhaustedProgress = player.seagullStruggle!.progress;
    for (let i = 0; i < 10; i++) {
      sim.setInput(player.id, effort(true)); sim.step(dt);
      assert.equal(player.stamina, 0); assert.equal(player.seagullStruggle?.progress, exhaustedProgress);
      assert.equal(player.seagullStruggle?.exhausted, true);
      assert.equal(player.seagullStruggle?.struggling, false);
    }
    sim.setInput(player.id, effort(false)); sim.step(dt);
    assert.ok(player.stamina > 0); assert.equal(player.seagullStruggle?.exhausted, true);
    struggleToFreedom(sim, player);
    assert.ok(sim.time - player.joinedAt < 8.5, 'zero-stamina recovery must fit the actual capture deadline');
  }
});

test('QA: one stale boost packet cannot complete escape and missing the full window is the only fatal transition', () => {
  const { sim, player, gull } = capturedFish();
  const capturedAt = sim.time;
  sim.setInput(player.id, effort(true));
  for (let i = 0; i < 20; i++) sim.step(dt);
  const progress = player.seagullStruggle!.progress;
  assert.ok(progress > 0 && progress <= 36 * 0.6 + 1e-8);
  for (let i = 0; i < 20; i++) sim.step(dt);
  assert.equal(player.seagullStruggle?.progress, progress);
  while (sim.time - capturedAt < 7.8) { sim.step(dt); assert.equal(player.alive, true); }
  for (let i = 0; player.alive && i < 10; i++) sim.step(dt);
  assert.equal(player.alive, false); assert.equal(player.hp, 0);
  assert.ok(sim.time - capturedAt >= 8 - 1e-8 && sim.time - capturedAt <= 8.05);
  assert.equal(player.seagullEscape, null); assert.equal(player.seagullStruggle, null);
  assert.equal(player.airborneResult?.kind, 'seagull'); assert.equal(gull.state, 'carrying');
});

test('QA: carried fish cannot eat, latch another hook, suffer water threats or respawn while alive', () => {
  const { sim, player, gull } = capturedFish();
  player.hp = 1;
  const position = { x: player.x, y: player.y, depth: player.depth };
  const bait: Hazard = { ...position, id: 'carried-bait', kind: 'hook', radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null };
  const net: Hazard = { ...position, depth: 130, id: 'carried-net', kind: 'net', radius: NET_RULES.radius, phase: 0, state: 'active', age: 0,
    net: { phase: 'closing', age: NET_RULES.closingSeconds - .025, targetDepth: 260, topDepth: 0, bottomDepth: 260, mouthRadius: 3, capturedPlayerIds: [] } };
  sim.hazards.push(bait, net);
  sim.foods.push({ ...position, id: 'carried-food', kind: 'meat', sourceKind: 'starfish', size: 6, value: 3, expiresAt: sim.time + 25 });
  // Large contact envelope deliberately exercises the damage gate even after predator depth is clamped underwater.
  sim.predators.push({ ...position, id: 'carried-shark', kind: 'shark', size: 300, angle: 0 });
  assert.equal(sim.respawn(player.id), null);
  sim.step(dt);
  assert.equal(player.alive, true); assert.equal(player.hp, 1); assert.equal(player.food, 0);
  assert.equal(player.fishing, null); assert.equal(bait.hookedPlayerId, null); assert.equal(bait.bait?.available, true);
  assert.equal(player.netCapture, null); assert.ok(!net.net!.capturedPlayerIds.includes(player.id));
  assert.ok(sim.foods.some(food => food.id === 'carried-food'));
  assert.equal(player.seagullStruggle?.seagullId, gull.id); assert.equal(player.airborne, null);
});

test('QA: two captured players have independent stamina, progress, outcomes and gull ownership', () => {
  const sim = ocean();
  const first = addPair(sim, 'first-fish', 900), second = addPair(sim, 'second-fish', 2300);
  launchAndCapture(sim, [first.player, second.player]);
  const capturedAt = sim.time;
  assert.equal(first.gull.targetId, first.player.id); assert.equal(second.gull.targetId, second.player.id);
  struggleToFreedom(sim, first.player);
  assert.equal(second.player.seagullStruggle?.progress, 0);
  assert.equal(second.player.alive, true); assert.equal(second.gull.targetId, second.player.id);
  for (let i = 0; second.player.alive && i < 170; i++) sim.step(dt);
  assert.ok(sim.time - capturedAt >= 8 - 1e-8);
  assert.equal(second.player.alive, false); assert.equal(second.player.airborneResult?.seagullId, second.gull.id);
  assert.equal(first.player.alive, true); assert.equal(first.player.airborneResult?.kind, 'landed');
  assert.equal(first.gull.targetId, null); assert.equal(second.gull.targetId, second.player.id);
});

test('QA: leaving or replacing a living captive releases its gull and clears the old struggle', () => {
  for (const ending of ['leave', 'replace'] as const) {
    const { sim, player, gull } = capturedFish();
    if (ending === 'leave') {
      sim.removePlayer(player.id);
      assert.equal(sim.players.has(player.id), false);
    } else {
      const replacement = sim.addPlayer(player.id, player.name, player.color);
      assert.equal(replacement.alive, true); assert.equal(replacement.depth, 260);
      assert.equal(replacement.seagullStruggle, null); assert.equal(replacement.seagullEscape, null);
      assert.equal(replacement.airborne, null); assert.equal(replacement.airborneResult, null);
    }
    assert.equal(player.seagullStruggle, null); assert.equal(gull.targetId, null); assert.equal(gull.state, 'circling');
    for (let i = 0; i < 200; i++) sim.step(dt);
    assert.equal(gull.targetId, null);
  }
});
