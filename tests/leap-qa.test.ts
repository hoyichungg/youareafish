import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import type { Hazard, Player } from '../shared/types.ts';
import { NET_RULES } from '../shared/net.ts';

const upwardBoost = { x: Math.cos(Math.PI / 3), y: 0, dive: -Math.sin(Math.PI / 3), boost: true };

function surfaceScenario(random = () => 0.99) {
  const sim = createSimulation('LEAPQA', false, random);
  sim.predators.length = 0;
  sim.seagulls.length = 0;
  const player = sim.addPlayer('qa-jumper', '躍水魚', '#f6bf64');
  Object.assign(player, { x: 1600, y: 1100, depth: 20, invulnerable: 0 });
  sim.foods.length = 0;
  return { sim, player };
}

function baitAt(player: Player): Hazard {
  return {
    id: 'qa-surface-bait', kind: 'hook', x: player.x, y: player.y, depth: player.depth,
    radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30,
    bait: { size: 6, value: 2, available: true }, hookedPlayerId: null,
  };
}

test('QA: a hooked fish cannot start a leap even while boosting toward the surface', () => {
  const { sim, player } = surfaceScenario();
  const hook = baitAt(player); sim.hazards.push(hook);
  sim.step(0.05);
  assert.equal(player.fishing?.hookId, hook.id);
  for (let i = 0; player.alive && i < 400; i++) {
    sim.setInput(player.id, upwardBoost);
    sim.step(0.05);
    assert.equal(player.airborne, null);
    assert.equal(player.airborneResult, null);
    assert.equal(player.leapCooldown, 0, 'hooked resistance never starts a leap cooldown');
  }
  assert.equal(player.deathReason, '被釣出水面');
  assert.equal(player.fishingResult?.kind, 'caught');
});

test('QA: an airborne fish cannot also eat fishing bait or be captured by a submerged closing net', () => {
  const { sim, player } = surfaceScenario();
  sim.setInput(player.id, upwardBoost); sim.step(0.05);
  assert.ok(player.airborne);
  const hook = baitAt(player);
  const net: Hazard = { ...hook, id: 'qa-surface-net', kind: 'net', depth: 130, radius: NET_RULES.radius, bait: undefined,
    net: { phase: 'closing', age: NET_RULES.closingSeconds - .025, targetDepth: 260, topDepth: 0, bottomDepth: 260, mouthRadius: 3, capturedPlayerIds: [] } };
  sim.hazards.push(hook, net);
  const food = player.food, hp = player.hp;
  // The next real trajectory step is above the surface while the submerged bag closes.
  sim.step(0.05);
  assert.ok(player.airborne && player.depth! < 0);
  assert.equal(player.fishing, null);
  assert.equal(player.netCapture, null); assert.ok(!net.net!.capturedPlayerIds.includes(player.id));
  assert.equal(hook.hookedPlayerId, null);
  assert.equal(hook.bait?.available, true);
  assert.equal(player.food, food);
  assert.equal(player.hp, hp);
});

test('QA: a stale upward boost does not cause repeat jumps after landing or cooldown expiry', () => {
  const { sim, player } = surfaceScenario();
  sim.setInput(player.id, upwardBoost); sim.step(0.05);
  assert.ok(player.airborne);
  let launches = 1, previouslyAirborne = true, landedAt: number | undefined;
  for (let i = 0; i < 200; i++) {
    sim.step(0.05); // No fresh input after the initial key press.
    const airborne = !!player.airborne;
    if (!previouslyAirborne && airborne) launches++;
    previouslyAirborne = airborne;
    if (player.airborneResult?.kind === 'landed' && landedAt === undefined) landedAt = player.airborneResult.at;
    assert.ok(Number.isFinite(player.depth) && Number.isFinite(player.pitch) && Number.isFinite(player.leapCooldown));
    assert.ok(!(player.airborne && player.fishing));
  }
  assert.equal(launches, 1);
  assert.equal(player.alive, true);
  assert.equal(player.depth, 20);
  assert.equal(player.airborne, null);
  assert.equal(player.leapCooldown, 0);
  assert.equal(player.airborneResult?.at, landedAt);
});

test('QA: a diving seagull at contact distance cannot kill a fish that already landed', () => {
  const { sim, player } = surfaceScenario();
  sim.setInput(player.id, upwardBoost); sim.step(0.05);
  for (let i = 0; player.airborne && i < 100; i++) sim.step(0.05);
  assert.equal(player.airborneResult?.kind, 'landed');
  const gull = { id: 'qa-late-gull', x: player.x, y: player.y, depth: -1, angle: 0, state: 'diving' as const, targetId: player.id };
  sim.seagulls.push(gull);
  for (let i = 0; i < 20; i++) sim.step(0.05);
  assert.equal(player.alive, true);
  assert.equal(player.hp, 100);
  assert.equal(gull.targetId, null);
  assert.equal(gull.state, 'circling');
});

test('QA: actual seagull captures and mid-flight departures clear targets on respawn or leave', () => {
  for (const ending of ['respawn', 'disconnect'] as const) {
    const { sim, player } = surfaceScenario(() => 0);
    const gull = { id: 'qa-hunter', x: player.x + 60, y: player.y, depth: -100, angle: 0, state: 'circling' as const, targetId: null as string | null };
    sim.seagulls.push(gull);
    sim.setInput(player.id, upwardBoost); sim.step(0.05);
    assert.equal(player.airborne?.threatened, true);
    assert.equal(gull.targetId, player.id);
    if (ending === 'disconnect') {
      sim.removePlayer(player.id);
      assert.equal(player.airborne, null);
      assert.equal(sim.players.has(player.id), false);
    } else {
      for (let i = 0; !player.seagullStruggle && i < 40; i++) sim.step(0.05);
      assert.ok(player.seagullStruggle);
      assert.equal(player.alive, true, 'being caught begins an escape window, not an immediate death');
      assert.equal(sim.respawn(player.id), null, 'a living captive cannot bypass the struggle by respawning');
      sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
      for (let i = 0; player.alive && i < 170; i++) sim.step(0.05);
      assert.equal(player.alive, false);
      assert.equal(player.airborneResult?.kind, 'seagull');
      assert.equal(gull.state, 'carrying');
      const revived = sim.respawn(player.id);
      assert.ok(revived);
      assert.equal(revived.alive, true);
      assert.equal(revived.depth, 260);
      assert.equal(revived.airborne, null);
      assert.equal(revived.airborneResult, null);
      assert.equal(revived.fishing, null);
      assert.equal(revived.leapCooldown, 0);
      assert.equal(revived.seagullStruggle, null);
      assert.equal(revived.seagullEscape, null);
    }
    assert.equal(gull.targetId, null);
    assert.equal(gull.state, 'circling');
    for (let i = 0; i < 20; i++) sim.step(0.05);
    assert.equal(gull.targetId, null);
  }
});
