import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { OCEAN_MAX_DEPTH, getSpecies, playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { WORLD, STAGES, type Player, type Predator, type Food, type Vec } from '../shared/types.ts';
import { getDeepPredatorDamage, getDeepPredatorProfile, DEEP_PREDATOR_RULES } from '../shared/deep-predators.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const neutral = { x: 0, y: 0, dive: 0, boost: false, bite: false };
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 260) - (b.depth ?? 260));
function ocean(stage = 0, depth = 1700) {
  const sim = createSimulation('DEEPDANGERQA', false, () => .99);
  const player = sim.addPlayer('deep-fish', '深潛魚', '#8cdbcf');
  Object.assign(player, { x: 15000, y: 10000, depth, stage, size: STAGES[stage].size, food: STAGES[stage].min, invulnerable: 0, angle: 0, pitch: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  sim.event.remaining = sim.weather.remaining = 10000;
  return { sim, player };
}
function quietStep(sim: OceanSimulation) {
  sim.hazards.length = 0; sim.seagulls.length = 0;
  sim.step(dt);
}

test('QA unlocked ocean: a newborn continuously swims through every former growth cap into deep water', () => {
  const { sim, player } = ocean(0, 500);
  Object.assign(player, { x: 23000, y: 8760 });
  const oldCaps = [620, 2000, 5000, 7500], crossed = new Set<number>();
  const start = { x: player.x, y: player.y, depth: player.depth! };
  for (let step = 0; player.depth! < 8200 && step < 1300; step++) {
    sim.foods.length = sim.predators.length = 0; // Isolate access physics from animal encounters, which are tested separately.
    const before = { x: player.x, y: player.y, depth: player.depth! };
    sim.setInput(player.id, { x: .5, y: 0, dive: Math.sqrt(3) / 2, boost: false }); quietStep(sim);
    for (const cap of oldCaps) if (before.depth <= cap && player.depth! > cap) crossed.add(cap);
    assert.ok(distance(before, player) <= 190 * dt + 1e-7, 'access is earned through normal continuous movement, not a teleport');
    assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-7);
    assert.ok(player.depth! <= OCEAN_MAX_DEPTH);
    assert.equal(player.stage, 0); assert.equal(player.food, 0); assert.equal(player.hp, 100);
  }
  assert.deepEqual([...crossed], oldCaps);
  assert.ok(player.depth! >= 8200 && player.x > start.x + 4000, 'the same small fish completes a real slanted descent into the trench');
  assert.equal(player.depthLimited, false, 'no growth warning should appear in clear deep water');
});

test('QA unlocked ocean: removing growth caps preserves the full seafloor envelope and horizontal map boundary', () => {
  for (let stage = 0; stage < STAGES.length; stage++) {
    const { sim, player } = ocean(stage, 8000);
    Object.assign(player, { x: 27200, y: 8760 });
    player.depth = playerSeafloorLimit(player.x, player.y, player.size, -Math.PI / 3) - 1;
    sim.setInput(player.id, { x: .5, y: 0, dive: Math.sqrt(3) / 2, boost: true }); quietStep(sim);
    assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-7);
    assert.equal(player.depthLimited, true);
    sim.setInput(player.id, neutral); quietStep(sim); assert.equal(player.depthLimited, false);
    Object.assign(player, { x: WORLD.width - player.size - 11, y: 10000, depth: 200 });
    for (let tick = 0; tick < 10; tick++) { sim.setInput(player.id, { x: 1, y: 0, dive: 0, boost: true }); quietStep(sim); }
    assert.ok(player.x <= WORLD.width - player.size - 10);
    assert.ok(player.depth! >= 20 && player.alive);
  }
});

function ambusher(sim: OceanSimulation, player: Player, speciesId = 'angler', offset = 140, depthOffset = 0): Food | Predator {
  const species = getSpecies(speciesId)!;
  const base = { id: `ambush-${speciesId}`, species: speciesId, x: player.x + offset, y: player.y, depth: player.depth! + depthOffset, size: species.sizeRange[1], angle: Math.PI };
  if (species.predator) { const creature = { ...base, kind: species.predator }; sim.predators.push(creature); return creature; }
  const creature = { ...base, kind: species.kind, value: species.value }; sim.foods.push(creature); return creature;
}
function segmentDistance(a: Vec, b: Vec, target: Vec) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.depth! - a.depth!;
  const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy + (target.depth! - a.depth!) * dz) / Math.max(1e-9, dx * dx + dy * dy + dz * dz)));
  return distance({ x: a.x + t * dx, y: a.y + t * dy, depth: a.depth! + t * dz }, target);
}

test('QA deep danger: each contact hunter warns and physically reaches its prey; a bigger fish survives and can swim out', () => {
  for (const id of ['angler', 'viperfish', 'dragonfish', 'gulper-eel', 'fangtooth']) {
    const { sim, player } = ocean(); const creature = ambusher(sim, player, id);
    const expected = getDeepPredatorDamage(creature, player);
    let hits = 0, hitAt = 0;
    const initial = { ...creature };
    for (let tick = 0; tick < 65; tick++) {
      const before = { ...creature }, fishBefore = { ...player }, hp = player.hp;
      quietStep(sim);
      assert.ok(distance(before, creature) <= 200 * dt + 1e-6);
      if (sim.time < DEEP_PREDATOR_RULES.warningSeconds - 1e-8) assert.equal(player.hp, 100, 'warning and depth alone cannot damage the player');
      if (player.hp < hp) {
        hits++; hitAt = sim.time;
        assert.ok(segmentDistance(before, creature, fishBefore) <= creature.size * .65 + fishBefore.size * .8 + 1e-6, `${id} must sweep into the real pre-knockback fish position`);
      }
    }
    assert.equal(hits, 1); assert.ok(hitAt >= .75); assert.ok(distance(initial, creature) > 40);
    assert.equal(player.hp, 100 - expected); assert.equal(player.alive, expected < 100);
    assert.equal(player.food, 0); assert.deepEqual(player.recentMeals, []);
    if (id !== 'fangtooth') assert.equal(expected, 100, `${id} is large enough to defeat this newborn in one physical hit`);
  }
  const { sim, player } = ocean(4), creature = ambusher(sim, player);
  for (let tick = 0; player.hp === 100 && tick < 50; tick++) quietStep(sim);
  assert.equal(player.hp, 66); assert.equal(player.alive, true);
  const woundedY = player.y;
  for (let tick = 0; tick < 45; tick++) { sim.setInput(player.id, { ...neutral, y: 1, boost: true }); quietStep(sim); }
  assert.ok(player.y > woundedY + 300 && distance(creature, player) > 300);
  assert.equal(player.hp, 66, 'the larger fish has a real recovery window to leave after a hit');
});

test('QA deep danger: ordinary side swimming dodges the committed lunge, while remote and separated-layer fish are never hit', () => {
  for (const id of ['angler', 'viperfish', 'dragonfish', 'gulper-eel', 'fangtooth']) {
    const scene = ocean(), creature = ambusher(scene.sim, scene.player, id);
    for (let tick = 0; creature.behavior?.state !== 'attacking' && tick < 25; tick++) quietStep(scene.sim);
    assert.equal(creature.behavior?.state, 'attacking'); assert.equal(scene.player.hp, 100);
    const start = scene.player.y;
    for (let tick = 0; tick < 50; tick++) { scene.sim.setInput(scene.player.id, { ...neutral, y: 1 }); quietStep(scene.sim); }
    assert.ok(scene.player.y > start + 400); assert.equal(scene.player.hp, 100);
    for (const separatedDepth of [false, true]) {
      const remote = ocean(), hunter = ambusher(remote.sim, remote.player, id, separatedDepth ? 100 : 600, separatedDepth ? 250 : 0);
      for (let tick = 0; tick < 60; tick++) {
        quietStep(remote.sim); assert.equal(remote.player.hp, 100);
        assert.notEqual(hunter.behavior?.state, 'attacking'); assert.notEqual(hunter.behavior?.targetId, remote.player.id);
      }
    }
  }
});

test('QA deep danger: an actual hook capture or freshly emitted squid ink cancels an existing ambush without invisible damage', () => {
  for (const mode of ['hook', 'ink'] as const) {
    const { sim, player } = ocean(), creature = ambusher(sim, player, 'angler', 150);
    quietStep(sim); assert.equal(creature.behavior?.state, 'warning');
    let keepHook = false;
    if (mode === 'hook') {
      // Controlled hook placement tests the capture guard; normal fishing casts still remain shallow.
      sim.hazards.push({ id: 'deep-guard-hook', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } });
      sim.step(dt); assert.ok(player.fishing); assert.equal(player.invulnerable, 0); keepHook = true;
    } else {
      const species = getSpecies('glass-squid')!;
      const squid: Food = { id: 'real-ink-source', species: species.id, kind: species.kind, x: player.x + 45, y: player.y, depth: player.depth, size: species.sizeRange[1], value: species.value, angle: 0 };
      sim.foods.push(squid);
      sim.setInput(player.id, { ...aimAt(player, squid, false), biteTargetId: squid.id }); quietStep(sim);
      assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, squid.id);
      assert.ok(sim.inkClouds.some(cloud => cloud.sourceId === squid.id));
      sim.setInput(player.id, neutral);
    }
    for (let tick = 0; tick < 20; tick++) {
      if (keepHook) sim.step(dt); else quietStep(sim);
      assert.equal(player.hp, 100); assert.equal(player.alive, true); assert.equal(creature.behavior?.targetId, null);
      assert.notEqual(creature.behavior?.state, 'attacking');
    }
    if (mode === 'ink') {
      for (let tick = 0; tick < 100; tick++) { sim.setInput(player.id, { ...neutral, y: 1 }); quietStep(sim); assert.equal(player.hp, 100); }
      assert.ok(distance(creature, player) > getDeepPredatorProfile(creature)!.senseRange * 2);
      assert.equal(sim.inkClouds.length, 0, 'the player really escaped before the temporary concealment expired');
    }
  }
});

test('QA deep danger: peaceful deep animals stay nonhostile when a newborn visits their legal habitat', () => {
  for (const id of ['vampire-squid', 'dumbo-octopus', 'bigfin-squid', 'giant-phantom-jelly', 'sea-pig', 'hadal-snailfish', 'hadal-amphipod']) {
    const species = getSpecies(id)!, scene = ocean();
    let x = 27200, y = 8760, depth = species.minDepth + 100;
    if (species.benthic) {
      let found = false;
      for (let sx = 1000; !found && sx < WORLD.width - 1000; sx += 500) for (let sy = 1000; !found && sy < WORLD.height - 1000; sy += 500) {
        const floor = seafloorDepth(sx, sy) - 8;
        if (floor >= species.minDepth + 20 && floor <= species.maxDepth - 20) { x = sx; y = sy; depth = floor; found = true; }
      }
      assert.ok(found, `${id} has an actual seabed habitat`);
    }
    Object.assign(scene.player, { x, y, depth: Math.min(depth, playerSeafloorLimit(x, y, scene.player.size)) });
    const animal: Food = { id: `peaceful-${id}`, species: id, kind: species.kind, x, y, depth, size: species.sizeRange[1], value: species.value, angle: 0 };
    scene.sim.foods.push(animal);
    for (let tick = 0; tick < 60; tick++) {
      quietStep(scene.sim); assert.equal(scene.player.hp, 100); assert.equal(scene.player.alive, true);
      assert.notEqual(animal.behavior?.state, 'warning'); assert.notEqual(animal.behavior?.state, 'attacking');
    }
    assert.equal(scene.player.food, 0); assert.ok(scene.sim.foods.includes(animal));
  }
});
