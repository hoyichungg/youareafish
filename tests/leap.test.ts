import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, LEAP_RULES } from '../server/simulation.ts';
import { PALETTE, SEAGULL_CARRY_ANIMATION_SECONDS, WORLD, type InputState, type Seagull } from '../shared/types.ts';

const upward: InputState = { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true };
function setup() {
  const random = { value: 0.99, calls: 0 };
  const sim = createSimulation('LEAPS', false, () => { random.calls++; return random.value; });
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('fish', '飛魚', PALETTE[0]);
  player.x = 1600; player.y = 1100; player.depth = 20; player.invulnerable = 0;
  sim.foods.length = 0;
  const gull: Seagull = { id: 'test-gull', x: player.x + 160, y: player.y, depth: -110, angle: Math.PI, state: 'circling', targetId: null };
  sim.seagulls.push(gull); random.calls = 0;
  return { sim, player, gull, random };
}

test('60-degree upward sprint breaches into a ballistic jump, pays its cost and lands with cooldown', () => {
  const { sim, player, random } = setup();
  sim.setInput(player.id, upward); sim.step(0.05);
  assert.ok(player.airborne); assert.equal(player.depth, 0); assert.equal(player.leapCooldown, LEAP_RULES.cooldown);
  assert.ok(Math.abs(player.stamina - (100 - 32 * 0.05 - LEAP_RULES.cost)) < 1e-8);
  assert.equal(player.airborne.threatened, false); assert.equal(random.calls, 1);
  const initialX = player.x, launchedAt = sim.time;
  let minimumDepth = 0;
  while (player.airborne && sim.time - launchedAt < 3) {
    sim.step(0.05); minimumDepth = Math.min(minimumDepth, player.depth!);
    if (player.airborne) assert.ok(Math.abs(player.pitch! + Math.atan2(player.airborne.velocity.depth!, Math.hypot(player.airborne.velocity.x, player.airborne.velocity.y))) < 1e-8);
  }
  assert.equal(player.alive, true); assert.equal(player.airborne, null); assert.equal(player.airborneResult?.kind, 'landed');
  assert.equal(player.depth, 20); assert.ok(player.x > initialX + 200);
  assert.ok(minimumDepth < -65 && minimumDepth > -85);
  assert.ok(sim.time - launchedAt >= 1.4 && sim.time - launchedAt <= 1.7);
  assert.ok(player.leapCooldown! > 1); assert.equal(random.calls, 1, 'encounter chance is rolled once for the whole jump');
  for (let i = 0; i < 10; i++) { sim.setInput(player.id, upward); sim.step(0.05); assert.equal(player.airborne, null); }
});

test('normal swimming, horizontal sprint, low stamina and dead fish never breach', () => {
  for (const scenario of ['normal', 'horizontal', 'tired', 'dead'] as const) {
    const { sim, player, random } = setup();
    if (scenario === 'tired') player.stamina = 15;
    if (scenario === 'dead') { player.alive = false; player.hp = 0; }
    const input = scenario === 'normal' ? { ...upward, boost: false } : scenario === 'horizontal' ? { x: 1, y: 0, dive: 0, boost: true } : upward;
    sim.setInput(player.id, input); sim.step(0.05);
    assert.equal(player.airborne, null); assert.ok(player.depth! >= 20); assert.equal(random.calls, 0);
  }
});

test('a gull catches fish alive above water and only a missed eight-second escape window is fatal', () => {
  const { sim, player, gull, random } = setup(); random.value = 0;
  sim.setInput(player.id, upward); sim.step(0.05);
  assert.equal(player.airborne?.threatened, true); assert.equal(gull.state, 'diving'); assert.equal(gull.targetId, player.id);
  assert.equal(player.alive, true); assert.equal(random.calls, 1);
  for (let i = 0; i < 40 && !player.seagullStruggle; i++) sim.step(0.05);
  assert.equal(player.alive, true); assert.equal(player.hp, 100); assert.ok(player.depth! < 0);
  assert.equal(player.seagullStruggle?.remaining, 8); assert.equal(player.airborneResult, null);
  assert.equal(gull.state, 'carrying');
  assert.equal(random.calls, 1); assert.equal(player.airborne, null);
  const depthAtCatch = player.depth!;
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
  sim.step(0.25); assert.ok(player.depth! < depthAtCatch);
  for (let i = 0; i < 145; i++) sim.step(0.05);
  assert.equal(player.alive, true, 'being carried is survivable throughout the escape window');
  for (let i = 0; i < 15 && player.alive; i++) sim.step(0.05);
  assert.equal(player.alive, false); assert.equal(player.hp, 0); assert.equal(player.seagullStruggle, null);
  assert.equal(player.deathReason, '躍出海面時被海鷗叼走');
  const result = sim.players.get(player.id)!.airborneResult;
  assert.equal(result?.kind, 'seagull'); assert.equal(result?.seagullId, gull.id);
  assert.equal(gull.state, 'carrying');
  for (let i = 0; i < Math.ceil(SEAGULL_CARRY_ANIMATION_SECONDS / 0.05); i++) sim.step(0.05);
  assert.equal(gull.state, 'circling'); assert.equal(gull.targetId, null);
});

test('encounter rolls need an available nearby gull and one gull cannot own two jumping fish', () => {
  const distant = setup(); distant.random.value = 0; distant.gull.x = distant.player.x + 800;
  distant.sim.setInput(distant.player.id, upward); distant.sim.step(0.05);
  assert.equal(distant.player.airborne?.threatened, false); assert.equal(distant.random.calls, 0);

  const { sim, player, gull, random } = setup(); random.value = 0;
  const other = sim.addPlayer('other', '另一條飛魚', PALETTE[1]);
  other.x = player.x; other.y = player.y; other.depth = 20; sim.foods.length = 0; random.calls = 0;
  sim.setInput(player.id, upward); sim.setInput(other.id, upward); sim.step(0.05);
  assert.equal(player.airborne?.threatened, true); assert.equal(other.airborne?.threatened, false);
  assert.equal(gull.targetId, player.id); assert.equal(random.calls, 1);
});

test('a threatened fish can outrun a distant diving gull and escape by landing', () => {
  const { sim, player, gull, random } = setup();
  gull.x = player.x - 580; gull.y = player.y; gull.depth = -80; random.value = 0;
  sim.setInput(player.id, upward); sim.step(0.05);
  assert.equal(player.airborne?.threatened, true); assert.equal(gull.state, 'diving');
  for (let i = 0; i < 40 && player.airborne; i++) sim.step(0.05);
  assert.equal(player.alive, true); assert.equal(player.airborneResult?.kind, 'landed');
  assert.equal(player.depth, 20); assert.equal(gull.state, 'circling'); assert.equal(gull.targetId, null);
});

test('generated seagulls are finite and circle inside the ocean sky', () => {
  const sim = createSimulation('SKIES', false, () => 0.5);
  assert.equal(sim.seagulls.length, 4);
  for (let i = 0; i < 300; i++) {
    sim.step(0.05);
    for (const gull of sim.seagulls) {
      assert.ok(Number.isFinite(gull.x) && Number.isFinite(gull.y) && Number.isFinite(gull.depth));
      assert.ok(gull.x >= 50 && gull.x <= WORLD.width - 50); assert.ok(gull.y >= 50 && gull.y <= WORLD.height - 50);
      assert.ok(gull.depth! >= -180 && gull.depth! <= -80);
    }
  }
  assert.equal(sim.snapshot().seagulls, sim.seagulls);
});


test('fish larger than the gull prey limit can leap without being selected or captured', () => {
  const { sim, player, gull, random } = setup(); random.value = 0;
  player.size = LEAP_RULES.gullMaxPreySize + 1;
  sim.setInput(player.id, upward); sim.step(0.05);
  assert.ok(player.airborne); assert.equal(player.airborne.threatened, false); assert.equal(random.calls, 0);
  assert.equal(gull.state, 'circling'); assert.equal(gull.targetId, null);
  // A stale target from an earlier snapshot cannot bypass the size check at capture time.
  gull.state = 'diving'; gull.targetId = player.id; gull.x = player.x; gull.y = player.y; gull.depth = -1;
  sim.step(0.05); assert.equal(gull.state, 'circling'); assert.equal(gull.targetId, null);
  for (let i = 0; i < 40 && player.airborne; i++) sim.step(0.05);
  assert.equal(player.alive, true); assert.equal(player.seagullStruggle, null); assert.equal(player.airborneResult?.kind, 'landed');
});
