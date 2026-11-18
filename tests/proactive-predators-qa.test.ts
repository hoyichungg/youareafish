import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, creatureSeafloorLimit, type OceanSimulation } from '../server/simulation.ts';
import { getSpecies, playerSeafloorLimit } from '../shared/ecology.ts';
import { getProactivePredatorProfile } from '../shared/proactive-predators.ts';
import { getFoodWebProfile } from '../shared/food-web.ts';
import { NET_RULES } from '../shared/net.ts';
import { STAGES, type Food, type Hazard, type Vec } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const neutral = { x: 0, y: 0, dive: 0, boost: false, bite: false };
const ids = ['swordfish', 'bluefin-tuna', 'mahi-mahi', 'moray-eel', 'red-lionfish', 'leopard-coral-grouper', 'great-barracuda', 'giant-trevally'] as const;
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 260) - (b.depth ?? 260));
const position = (a: Vec) => ({ x: a.x, y: a.y, depth: a.depth ?? 260 });
const phase = (a: Food) => a.huntState?.phase;

function scene(id: string = 'swordfish', gap = id === 'red-lionfish' ? 140 : 200, depth = 500, random = .99) {
  const sim = createSimulation('PROACTIVE-QA', false, () => random), player = sim.addPlayer('untouched-player', '幼魚', '#8cdbcf');
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  sim.event.remaining = sim.weather.remaining = 10000;
  Object.assign(player, { x: 15000, y: 10000, depth, invulnerable: 0, angle: 0 });
  const species = getSpecies(id)!;
  const hunter: Food = { id: 'natural-hunter', species: id, kind: species.kind, value: species.value, size: species.sizeRange[1], x: player.x + gap, y: player.y, depth, angle: Math.PI };
  assert.ok(depth >= species.minDepth && depth <= species.maxDepth);
  sim.foods.push(hunter);
  return { sim, player, hunter };
}
function tick(sim: OceanSimulation, keepHazards: string[] = [], keepGulls = false) {
  sim.hazards.splice(0, sim.hazards.length, ...sim.hazards.filter(hazard => keepHazards.includes(hazard.id)));
  if (!keepGulls) sim.seagulls.length = 0;
  sim.step(dt);
}
function segmentDistance(a: Vec, b: Vec, target: Vec) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.depth! - a.depth!;
  const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy + (target.depth! - a.depth!) * dz) / Math.max(1e-9, dx * dx + dy * dy + dz * dz)));
  return distance({ x: a.x + t * dx, y: a.y + t * dy, depth: a.depth! + t * dz }, target);
}

test('QA proactive: all eight carnivores choose an untouched small player, warn, and cause one real swept contact hit', () => {
  for (const id of ids) {
    const { sim, player, hunter } = scene(id), profile = getProactivePredatorProfile(hunter)!;
    const phases = new Set<string>(); let hits = 0, warnedAt: number | undefined;
    for (let step = 0; step < 80; step++) {
      const before = position(hunter), fishBefore = position(player), hp = player.hp; tick(sim);
      if (phase(hunter)) phases.add(phase(hunter)!);
      if (phase(hunter) === 'warning') warnedAt ??= sim.time;
      assert.equal(player.lastAttack, null, 'proactive hunting must not depend on the player first attacking');
      assert.equal(hunter.hp, hunter.maxHp);
      assert.ok(distance(before, hunter) <= Math.hypot(profile.strikeSpeed, profile.verticalSpeed) * dt + 1e-7);
      if (player.hp < hp) {
        hits++;
        assert.ok(warnedAt !== undefined && sim.time - warnedAt >= profile.warningSeconds - dt - 1e-7);
        assert.ok(segmentDistance(before, hunter, fishBefore) <= hunter.size * .65 + player.size * .8 + 1e-6, `${id}: only the physical swept body can damage the original fish`);
      }
    }
    assert.ok(phases.has('chasing') && phases.has('warning') && phases.has('striking') && phases.has('recovering'), `${id} has a complete bounded attack sequence`);
    assert.equal(hits, 1); assert.equal(player.hp, 100 - profile.damage); assert.equal(player.alive, true);
    assert.equal(player.food, 0); assert.deepEqual(sim.drainRewards(), []);
  }
});

test('QA proactive: ordinary side swimming during the visible warning evades each new attack without forcing the hunter state', () => {
  for (const id of ids) {
    const { sim, player, hunter } = scene(id);
    for (let step = 0; phase(hunter) !== 'warning' && step < 70; step++) tick(sim);
    assert.equal(phase(hunter), 'warning'); assert.equal(player.hp, 100);
    const startY = player.y;
    for (let step = 0; step < 50; step++) {
      sim.setInput(player.id, { ...neutral, y: 1, heading: { x: 0, y: 1, depth: 0 } }); tick(sim);
      assert.equal(player.hp, 100); assert.equal(player.lastAttack, null);
    }
    assert.ok(player.y > startY + 450, 'escaping uses ordinary authoritative movement, not a positional edit');
    assert.ok(distance(player, hunter) > 250);
  }
});

test('QA proactive: sustained ordinary retreat times out a chase and boosted retreat leaves its bounded pursuit range', () => {
  for (const boost of [false, true]) {
    const { sim, player, hunter } = scene('swordfish', 320), profile = getProactivePredatorProfile(hunter)!;
    let firstChase: number | undefined, recoveredAt: number | undefined;
    const startX = player.x;
    for (let step = 0; step < 130; step++) {
      sim.setInput(player.id, { ...neutral, x: -1, boost, heading: { x: -1, y: 0, depth: 0 } }); tick(sim);
      if (phase(hunter) === 'chasing') firstChase ??= sim.time;
      if (firstChase !== undefined && phase(hunter) === 'recovering') recoveredAt ??= sim.time;
      assert.equal(player.hp, 100); assert.notEqual(phase(hunter), 'striking');
    }
    assert.ok(firstChase !== undefined && recoveredAt !== undefined, 'an actual active pursuit must end rather than follow forever');
    assert.ok(recoveredAt - firstChase <= profile.chaseSeconds + dt * 2);
    if (!boost) assert.ok(recoveredAt - firstChase >= profile.chaseSeconds - dt * 2, 'ordinary swimming exercises the time limit before the outer range limit');
    else assert.ok(recoveredAt - firstChase < profile.chaseSeconds - .4, 'faster retreat independently exercises the maximum pursuit distance');
    assert.ok(player.x < startX - 1000 && distance(player, hunter) > profile.senseRange * 1.5);
    assert.notEqual(hunter.huntState?.targetId, player.id);
  }
});

test('QA proactive: relative body size excludes equal or larger fish and retains a legal medium-sized prey opportunity', () => {
  // The moray's effective body excludes its long tail; these are normal playable stage sizes.
  for (const [stage, targeted] of [[0, true], [2, true], [3, false], [4, false]] as const) {
    const { sim, player, hunter } = scene('moray-eel', 150);
    Object.assign(player, { stage, size: STAGES[stage].size, food: STAGES[stage].min });
    let sawTarget = false;
    for (let step = 0; step < 70; step++) {
      tick(sim); sawTarget ||= hunter.huntState?.targetId === player.id;
      if (!targeted) { assert.equal(player.hp, 100); assert.equal(player.lastAttack, null); }
    }
    assert.equal(sawTarget, targeted, `moray versus stage ${stage} must follow its actual effective prey size`);
    if (targeted) assert.ok(player.hp < 100);
  }
  const equal = scene('mahi-mahi', 150);
  Object.assign(equal.player, { stage: 4, size: 46, food: STAGES[4].min }); equal.hunter.size = 46;
  for (let step = 0; step < 80; step++) { tick(equal.sim); assert.equal(equal.player.hp, 100); assert.notEqual(equal.hunter.huntState?.targetId, equal.player.id); }
});

test('QA proactive: distant, cross-layer and invulnerable players are excluded, while a near-floor strike stays inside legal terrain', () => {
  for (const id of ids) for (const mode of ['remote', 'layer', 'protected'] as const) {
    const { sim, player, hunter } = scene(id), profile = getProactivePredatorProfile(hunter)!;
    if (mode === 'remote') hunter.x = player.x + profile.senseRange + 600;
    if (mode === 'layer') player.depth = hunter.depth! + profile.depthRange + 80;
    if (mode === 'protected') player.invulnerable = 20;
    for (let step = 0; step < 70; step++) { tick(sim); assert.equal(player.hp, 100); assert.notEqual(hunter.huntState?.targetId, player.id); }
  }
  const { sim, player, hunter } = scene('swordfish');
  Object.assign(hunter, { x: 5000, y: 5000, angle: Math.PI });
  Object.assign(player, { x: 4780, y: 5000, stage: 4, food: STAGES[4].min, size: 46 });
  const depth = Math.min(creatureSeafloorLimit(getSpecies('swordfish')!, hunter.size, hunter.x, hunter.y), playerSeafloorLimit(player.x, player.y, player.size)) - 2;
  hunter.depth = player.depth = depth;
  let attacked = false;
  for (let step = 0; step < 100; step++) {
    const before = position(hunter); tick(sim); attacked ||= phase(hunter) === 'striking';
    assert.ok(distance(before, hunter) <= 320 * dt + 1e-6);
    assert.ok(hunter.depth! <= creatureSeafloorLimit(getSpecies('swordfish')!, hunter.size, hunter.x, hunter.y) + 1e-6);
    assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-6);
  }
  assert.ok(attacked, 'terrain checks run during a genuine committed attack rather than an idle scene');
});

test('QA proactive: fresh ink from a real bite cancels an active player hunt and permits a normal escape', () => {
  const { sim, player, hunter } = scene('swordfish', 250, 1400);
  for (let step = 0; phase(hunter) !== 'warning' && step < 80; step++) tick(sim);
  assert.equal(phase(hunter), 'warning'); assert.equal(hunter.huntState?.targetId, player.id);
  const species = getSpecies('glass-squid')!;
  const squid: Food = { id: 'real-obscuring-squid', species: species.id, kind: species.kind, x: player.x + 45, y: player.y, depth: player.depth, size: species.sizeRange[1], value: species.value, angle: 0 };
  sim.foods.push(squid);
  sim.setInput(player.id, { ...aimAt(player, squid, false), biteTargetId: squid.id }); tick(sim);
  assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, squid.id);
  const cloud = sim.inkClouds.find(cloud => cloud.sourceId === squid.id); assert.ok(cloud);
  const initialY = player.y;
  for (let step = 0; step < 90; step++) {
    sim.setInput(player.id, { ...neutral, y: 1, heading: { x: 0, y: 1, depth: 0 } }); tick(sim);
    assert.equal(player.hp, 100); assert.notEqual(hunter.huntState?.targetId, player.id);
  }
  assert.ok(player.y > initialY + 800 && distance(player, hunter) > 500);
  assert.equal(player.food, 0, 'escape must not rely on gaining growth or an invulnerability reward');
});

test('QA proactive: actual hook, net and seagull captures exclude the fish without fabricated capture flags', () => {
  for (const kind of ['hook', 'net', 'gull'] as const) {
    const { sim, player, hunter } = scene('mahi-mahi', 180, 200, kind === 'gull' ? 0 : .99);
    sim.foods.length = 0;
    const keep: string[] = [];
    if (kind === 'hook') {
      sim.foods.push(hunter);
      for (let step = 0; phase(hunter) !== 'warning' && step < 60; step++) tick(sim);
      assert.equal(phase(hunter), 'warning'); assert.equal(hunter.huntState?.targetId, player.id);
      const hook: Hazard = { id: 'proactive-hook', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } };
      sim.hazards.push(hook); keep.push(hook.id); tick(sim, keep); assert.equal(player.fishing?.hookId, hook.id);
    } else if (kind === 'net') {
      const net: Hazard = { id: 'proactive-net', kind: 'net', x: player.x, y: player.y, depth: 260, radius: NET_RULES.radius, phase: 0, state: 'casting', age: 0, castDuration: NET_RULES.castSeconds,
        origin: { x: player.x + 200, y: player.y, depth: -80 }, net: { phase: 'sinking', age: 0, targetDepth: 260, topDepth: 0, bottomDepth: 0, mouthRadius: NET_RULES.radius, capturedPlayerIds: [] } };
      sim.hazards.push(net); keep.push(net.id);
      for (let step = 0; !player.netCapture && step < 200; step++) tick(sim, keep);
      assert.equal(player.netCapture?.netId, net.id); assert.equal(player.hp, 100);
    } else {
      player.depth = 20;
      sim.seagulls.push({ id: 'proactive-gull', x: player.x + 60, y: player.y, depth: -100, angle: 0, state: 'circling', targetId: null });
      sim.setInput(player.id, { ...neutral, x: .5, dive: -Math.sqrt(3) / 2, boost: true }); tick(sim, [], true);
      assert.ok(player.airborne);
      for (let step = 0; !player.seagullStruggle && step < 40; step++) tick(sim, [], true);
      assert.ok(player.seagullStruggle); sim.setInput(player.id, neutral);
    }
    if (kind !== 'hook') {
      Object.assign(hunter, { x: player.x + 100, y: player.y, depth: Math.max(getSpecies('mahi-mahi')!.minDepth, player.depth!) });
      sim.foods.push(hunter);
    }
    for (let step = 0; step < 16; step++) {
      tick(sim, keep, kind === 'gull'); assert.equal(player.hp, 100); assert.equal(player.alive, true);
      assert.notEqual(hunter.huntState?.targetId, player.id);
    }
    assert.equal(player.invulnerable, 0, 'capture exclusion is not an incidental spawn shield');
  }
});

test('QA proactive: a real NPC meal keeps the hunter sated while a player swims closer, and hunting resumes only after digestion', () => {
  const { sim, player, hunter } = scene('mahi-mahi', 550);
  hunter.angle = 0;
  const species = getSpecies('anchovy')!;
  const prey: Food = { id: 'closer-natural-meal', species: species.id, kind: species.kind, x: hunter.x + 60, y: hunter.y, depth: hunter.depth, size: species.sizeRange[1], value: species.value, angle: 0 };
  sim.foods.push(prey);
  for (let step = 0; phase(hunter) !== 'sated' && step < 200; step++) tick(sim);
  assert.equal(phase(hunter), 'sated'); assert.equal(sim.foods.some(food => food.id === prey.id || food.sourceId === prey.id), false);
  const ateAt = sim.time, digestSeconds = getFoodWebProfile(hunter)!.satietySeconds;
  let entered = false;
  for (let step = 0; sim.time < ateAt + digestSeconds - dt && step < 220; step++) {
    sim.setInput(player.id, distance(player, hunter) > 100 ? { ...aimAt(player, hunter, true, false), boost: true } : neutral); tick(sim);
    entered ||= distance(player, hunter) < 120;
    assert.equal(player.hp, 100); assert.equal(player.lastAttack, null);
    assert.notEqual(hunter.huntState?.targetId, player.id);
  }
  assert.ok(entered, 'the player actually approaches the digesting animal using movement input');
  sim.setInput(player.id, neutral);
  for (let step = 0; player.hp === 100 && step < 120; step++) tick(sim);
  assert.equal(player.hp, 100 - getProactivePredatorProfile(hunter)!.damage);
  assert.ok(sim.time >= ateAt + digestSeconds);
  assert.equal(player.food, 0); assert.deepEqual(player.recentMeals, []); assert.deepEqual(sim.drainRewards(), []);
});

test('QA proactive: filter feeders, herbivores and the jelly-eating sunfish remain nonhostile to an untouched player', () => {
  for (const id of ['whale-shark', 'blue-whale', 'manta-ray', 'green-turtle', 'parrotfish', 'blue-tang', 'ocean-sunfish']) {
    const { sim, player, hunter } = scene(id, 60, 300);
    for (let step = 0; step < 100; step++) {
      tick(sim); assert.equal(player.hp, 100); assert.equal(player.lastAttack, null);
      assert.notEqual(hunter.huntState?.targetId, player.id);
    }
  }
});
