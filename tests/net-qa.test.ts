import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { NET_RULES, isInsideNet } from '../shared/net.ts';
import { NET_CAUGHT_ANIMATION_SECONDS, type Hazard } from '../shared/types.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { nearbyHint } from '../src/nearby-hint.ts';

const dt = .05;
const still = { x: 0, y: 0, dive: 0, boost: false };

function scenario() {
  const sim = createSimulation('NETQA', false, () => .5);
  const player = sim.addPlayer('net-fish', '驗網魚', '#f6bf64');
  Object.assign(player, { x: 1600, y: 1100, depth: 200, invulnerable: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const net: Hazard = {
    id: 'qa-cast-net', kind: 'net', x: 1600, y: 1100, depth: 260, radius: NET_RULES.radius, phase: 0,
    state: 'casting', age: 0, castDuration: NET_RULES.castSeconds,
    origin: { x: 1800, y: 1100, depth: -80 },
    net: { phase: 'sinking', age: 0, targetDepth: 260, topDepth: 0, bottomDepth: 0, mouthRadius: NET_RULES.radius, capturedPlayerIds: [] },
  };
  sim.hazards.push(net);
  return { sim, player, net };
}

function step(sim: OceanSimulation, keep: string[]) {
  // Isolate the explicitly placed cast; do not change its geometry, cohort or outcome.
  sim.hazards.splice(0, sim.hazards.length, ...sim.hazards.filter(hazard => keep.includes(hazard.id)));
  sim.step(dt);
}

function until(sim: OceanSimulation, net: Hazard, predicate: () => boolean, limit = 240) {
  for (let i = 0; !predicate() && i < limit; i++) step(sim, [net.id]);
  assert.ok(predicate(), 'the real net lifecycle must reach the requested phase within a bounded time');
}

function capture() {
  const result = scenario();
  until(result.sim, result.net, () => !!result.player.netCapture);
  assert.equal(result.player.hp, 100); assert.equal(result.player.alive, true);
  assert.equal(result.player.netCapture?.netId, result.net.id);
  assert.equal(result.net.net?.phase, 'hauling');
  return result;
}

test('QA net: a visible cast sinks harmlessly, closes around the remaining fish and hauls it before a surface catch', () => {
  const { sim, player, net } = scenario();
  let enteredWater = false, sawClosing = false, sawHauling = false, lastDepth = player.depth!, captureTime = 0;
  for (let tick = 0; player.alive && tick < 300; tick++) {
    const wasCaptured = !!player.netCapture;
    step(sim, [net.id]);
    if (net.state === 'casting') {
      assert.equal(player.netCapture, null); assert.equal(net.net!.capturedPlayerIds.length, 0);
    } else enteredWater = true;
    sawClosing ||= net.net?.phase === 'closing';
    if (player.netCapture) {
      sawHauling = true;
      if (!wasCaptured) captureTime = sim.time;
      assert.ok(isInsideNet(net, player, player.size), 'captured fish remains inside the authoritative bag');
      assert.ok(player.depth! <= lastDepth + 1e-8, 'hauling cannot pull the fish deeper');
      assert.ok(lastDepth - player.depth! <= NET_RULES.haulSpeed * dt + 1, 'closure must not teleport a fish upward');
    }
    if (player.alive) assert.equal(player.hp, 100, 'the net has no contact-damage tick');
    lastDepth = player.depth!;
  }
  assert.ok(enteredWater && sawClosing && sawHauling);
  assert.equal(player.alive, false); assert.ok(player.depth! <= 0);
  assert.equal(player.netCapture, null); assert.equal(player.netResult?.kind, 'caught');
  assert.ok(sim.time - captureTime > 1, 'closing alone does not kill before the real haul');
  const caughtAt = player.netResult!.at;
  assert.ok(net.net!.capturedPlayerIds.includes(player.id), 'the real captured body remains attached during the lift animation');
  const caughtDepth = player.depth!;
  for (let i = 0; sim.time - caughtAt < NET_CAUGHT_ANIMATION_SECONDS - dt * 2 && i < 40; i++) {
    step(sim, [net.id]);
    assert.ok(sim.hazards.includes(net));
    assert.ok(isInsideNet(net, player, player.size), 'the authoritative dead-fish position continues with the actual net');
  }
  assert.ok(player.depth! < caughtDepth, 'the lift continues in server coordinates rather than replaying a client-only ascent');
  for (let i = 0; sim.hazards.includes(net) && i < 10; i++) step(sim, [net.id]);
  assert.ok(!sim.hazards.includes(net));
});

test('QA net: ordinary swimming escapes during sinking or through the still-open bottom, while waiting is captured', () => {
  for (const escapePhase of ['sinking', 'closing'] as const) {
    const { sim, player, net } = scenario();
    until(sim, net, () => net.state === 'active' && net.net?.phase === escapePhase);
    if (escapePhase === 'closing') assert.ok(isInsideNet(net, player, player.size));
    const started = { x: player.x, depth: player.depth! };
    for (let i = 0; net.net?.phase !== 'hauling' && i < 150; i++) {
      sim.setInput(player.id, escapePhase === 'sinking'
        ? { x: 1, y: 0, dive: 0, boost: false }
        : { x: .5, y: 0, dive: Math.sqrt(3) / 2, boost: true });
      step(sim, [net.id]);
    }
    sim.setInput(player.id, still);
    assert.ok(player.x > started.x, 'escape uses real player movement');
    if (escapePhase === 'closing') assert.ok(player.depth! > net.net!.bottomDepth, 'the fish passes below the opening before it closes');
    assert.equal(player.netCapture, null); assert.equal(player.netResult?.kind === 'caught', false);
    assert.equal(player.hp, 100); assert.equal(player.alive, true);
    assert.ok(!net.net!.capturedPlayerIds.includes(player.id));
  }
  const waiting = capture();
  assert.equal(waiting.net.net!.capturedPlayerIds.includes(waiting.player.id), true);
});

test('QA net: overlapping nets capture multiple actual occupants once, excluding other depths and late entrants', () => {
  const { sim, player, net } = scenario();
  const friend = sim.addPlayer('net-friend', '同行魚', '#8cdbcf');
  Object.assign(friend, { x: 1620, y: 1100, depth: 200, invulnerable: 0 });
  const deep = sim.addPlayer('net-deep', '深層魚', '#8cdbcf');
  Object.assign(deep, { x: 1600, y: 1100, depth: 420, invulnerable: 0 });
  const late = sim.addPlayer('net-late', '網外魚', '#8cdbcf');
  Object.assign(late, { x: 1780, y: 1100, depth: 200, invulnerable: 0 });
  sim.foods.length = 0;
  const second = structuredClone(net); second.id = 'qa-overlapping-net'; sim.hazards.push(second);
  for (let i = 0; !player.netCapture && i < 240; i++) step(sim, [net.id, second.id]);
  assert.ok(player.netCapture && friend.netCapture);
  assert.equal(player.netCapture.netId, friend.netCapture.netId);
  const combined = [...net.net!.capturedPlayerIds, ...second.net!.capturedPlayerIds];
  assert.deepEqual(combined.slice().sort(), [player.id, friend.id].sort(), 'one fish cannot belong to both coincident nets');
  assert.equal(deep.netCapture, null); assert.equal(late.netCapture, null);
  for (let i = 0; i < 14; i++) {
    sim.setInput(late.id, { x: -1, y: 0, dive: -.3, boost: false }); step(sim, [net.id, second.id]);
    assert.equal(late.netCapture, null, 'approaching an already closed bag cannot add a new captive');
  }
  assert.ok(late.x < 1700); assert.equal(deep.hp, 100);
  const lateSnapshot = structuredClone(sim.snapshot());
  for (const hazard of lateSnapshot.hazards) if (hazard.net?.capturedPlayerIds.length) {
    assert.equal(hazard.net.phase, 'hauling'); assert.ok(hazard.net.age > 0);
    for (const id of hazard.net.capturedPlayerIds) assert.equal(lateSnapshot.players.find(fish => fish.id === id)?.netCapture?.netId, hazard.id);
  }
});

test('QA net: an actual captive cannot eat, bite, leap, latch a hook or keep assisted pursuit', () => {
  const { sim, player, net } = capture();
  const at = { x: player.x, y: player.y, depth: player.depth };
  const hook: Hazard = { ...at, id: 'net-other-hook', kind: 'hook', radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } };
  sim.hazards.push(hook);
  sim.foods.length = 0;
  sim.foods.push({ ...at, id: 'net-meat', kind: 'meat', size: 6, value: 3, sourceKind: 'fish', expiresAt: sim.time + 25 });
  sim.foods.push({ ...at, x: player.x + 12, id: 'net-live-prey', kind: 'shrimp', size: 6, value: 2, hp: 6, maxHp: 6 });
  const controls = new SwimControls(), hunt = new HuntAssist(); controls.press('KeyF');
  const nutrition = player.food;
  for (let i = 0; i < 10; i++) {
    const raw = controls.step(dt), state = structuredClone(sim.snapshot());
    const assisted = hunt.update(player, state, raw, controls.getHuntIntent(), dt);
    assert.equal(assisted.steering, false); assert.equal(assisted.input.bite, false);
    assert.equal(Math.hypot(assisted.input.x, assisted.input.y, assisted.input.dive ?? 0), 0);
    assert.equal(nearbyHint(player, state), null);
    // Also send direct valid actions: the server must protect the state without relying on the UI guard.
    sim.setInput(player.id, { x: .5, y: 0, dive: -Math.sqrt(3) / 2, heading: { x: 1, y: 0, depth: 0 }, boost: true, bite: true });
    step(sim, [net.id, hook.id]);
    assert.ok(player.netCapture); assert.equal(player.airborne, null); assert.equal(player.fishing, null); assert.equal(player.seagullStruggle, null);
    assert.equal(player.lastAttack, null); assert.equal(player.food, nutrition); assert.equal(player.hp, 100);
  }
  assert.equal(hook.bait?.available, true); assert.ok(sim.foods.some(food => food.id === 'net-meat'));
  assert.equal(sim.respawn(player.id), null, 'a living captive cannot skip the outcome via respawn');
});

test('QA net: a fish that actually bites a hook during closure is not simultaneously captured by the net', () => {
  const { sim, player, net } = scenario();
  until(sim, net, () => net.state === 'active' && net.net?.phase === 'closing');
  assert.ok(isInsideNet(net, player, player.size));
  const hook: Hazard = { id: 'closing-hook', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } };
  sim.hazards.push(hook); step(sim, [net.id, hook.id]);
  assert.equal(player.fishing?.hookId, hook.id);
  for (let i = 0; net.net?.phase !== 'hauling' && i < 50; i++) {
    sim.setInput(player.id, still); step(sim, [net.id, hook.id]);
  }
  assert.ok(player.fishing); assert.equal(player.netCapture, null);
  assert.ok(!net.net!.capturedPlayerIds.includes(player.id));
  assert.equal(player.food, 2); assert.equal(player.hp, 100);
});

test('QA net: disconnect, replacement, other death and a missing net release ownership; caught respawns are clean', () => {
  for (const ending of ['disconnect', 'replacement', 'poison', 'missing', 'caught'] as const) {
    const { sim, player, net } = capture();
    if (ending === 'disconnect') sim.removePlayer(player.id);
    else if (ending === 'replacement') sim.addPlayer(player.id, '替換魚', '#f6bf64');
    else if (ending === 'poison') { player.hp = .1; player.poison = { remaining: 1, damagePerSecond: 4 }; step(sim, [net.id]); }
    else if (ending === 'missing') { sim.hazards.splice(sim.hazards.indexOf(net), 1); sim.step(dt); }
    else until(sim, net, () => !player.alive);
    assert.equal(player.netCapture, null, ending);
    if (ending !== 'missing' && ending !== 'caught') assert.ok(!net.net!.capturedPlayerIds.includes(player.id), ending);
    if (ending === 'missing') { assert.equal(player.alive, true); assert.equal(player.netResult?.kind, 'released'); assert.ok(player.depth! >= 20); }
    if (ending === 'poison' || ending === 'caught') {
      assert.equal(player.alive, false);
      assert.equal(player.netResult?.kind === 'caught', ending === 'caught');
      const revived = sim.respawn(player.id)!;
      assert.ok(revived.alive); assert.equal(revived.hp, 100); assert.equal(revived.netCapture, null); assert.equal(revived.netResult, null);
      assert.ok(!net.net!.capturedPlayerIds.includes(player.id), 'respawn removes the dead body from a still-visible hauling net');
    }
  }
});
