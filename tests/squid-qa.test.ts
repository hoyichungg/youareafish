import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { getSpecies } from '../shared/ecology.ts';
import { SQUID_RULES } from '../shared/squid.ts';
import { getDeepPredatorDamage, getDeepPredatorProfile } from '../shared/deep-predators.ts';
import { STAGES, type Food, type Hazard } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05, neutral = { x: 0, y: 0, dive: 0, boost: false, bite: false };
function scenario(species = 'giant-squid', distance = species === 'giant-squid' ? 400 : 140) {
  const sim = createSimulation('SQUIDQA', false, () => .5), player = sim.addPlayer('squid-target', '閃避魚', '#8cdbcf');
  const entry = getSpecies(species)!, depth = Math.max(1700, entry.minDepth + 100), stage = depth > 2000 ? 2 : 1;
  Object.assign(player, { x: 15000, y: 10000, depth, stage, size: STAGES[stage].size, food: STAGES[stage].min, invulnerable: 0, angle: 0, pitch: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const squid: Food = { id: 'qa-squid', kind: entry.kind, species, x: player.x + distance, y: player.y, depth, size: entry.sizeRange[1], value: entry.value, angle: Math.PI, hp: 500, maxHp: 500 };
  sim.foods.push(squid);
  return { sim, player, squid };
}
function tick(sim: OceanSimulation, keep: string[] = []) {
  sim.hazards.splice(0, sim.hazards.length, ...sim.hazards.filter(hazard => keep.includes(hazard.id)));
  sim.step(dt);
}
function lock(sim: OceanSimulation, squid: Food) {
  for (let step = 0; squid.tentacleAttack?.phase !== 'extending' && step < 30; step++) tick(sim);
  assert.equal(squid.tentacleAttack?.phase, 'extending', 'a natural encounter must wind up and lock its actual target');
  return structuredClone(squid.tentacleAttack!);
}

test('QA squid: a held position is struck once, while real horizontal or vertical movement after the lock dodges each attacking squid', () => {
  for (const species of ['giant-squid', 'glass-squid', 'deep-squid']) for (const dodge of ['none', 'side', 'dive'] as const) {
    const { sim, player, squid } = scenario(species);
    const damage = species === 'giant-squid' ? getDeepPredatorDamage(squid, player) : 12;
    const locked = lock(sim, squid);
    assert.equal(player.hp, 100, 'aiming cannot damage the fish');
    assert.ok(sim.time >= SQUID_RULES.aimingSeconds);
    const beforeY = player.y, beforeDepth = player.depth!, phases = new Set<string>();
    for (let step = 0; step < 55; step++) {
      sim.setInput(player.id, dodge === 'dive' ? { ...neutral, x: .5, dive: Math.sqrt(3) / 2, boost: true, heading: { x: .5, y: 0, depth: Math.sqrt(3) / 2 } } : { ...neutral, y: dodge === 'side' ? 1 : 0, heading: { x: 0, y: 1, depth: 0 } }); tick(sim);
      const attack = squid.tentacleAttack!; phases.add(attack.phase);
      assert.equal(attack.targetId, player.id);
      assert.deepEqual(attack.target, locked.target, 'a shot must not home in after its warning ends');
      assert.ok(player.hp >= 100 - damage);
    }
    assert.equal(player.hp, dodge !== 'none' ? 100 : 100 - damage, `${species}, dodge=${dodge}`);
    assert.equal(squid.tentacleAttack?.hit, dodge === 'none');
    for (const phase of ['extending', 'cooldown']) assert.ok(phases.has(phase));
    if (player.alive) assert.ok(phases.has('retracting'));
    else assert.equal(damage, 100, 'a newly lethal hit clears a dead target instead of continuing an attack against it');
    if (dodge === 'side') assert.ok(player.y > beforeY + 300, 'the escape uses actual ordinary movement, not a forced outcome');
    if (dodge === 'dive') assert.ok(player.depth! > beforeDepth + 50, 'an attack cannot hit the old layer after the fish really dives away');
  }
});

test('QA squid: a locked attack cannot switch to a newcomer in the arm path or damage an observer in another layer', () => {
  const { sim, player, squid } = scenario();
  const locked = lock(sim, squid);
  const friend = sim.addPlayer('arm-bystander', '路徑上的魚', '#f6bf64');
  Object.assign(friend, { x: (locked.origin.x + player.x) / 2, y: player.y, depth: player.depth, stage: player.stage, size: player.size, food: player.food, invulnerable: 0 });
  const deep = sim.addPlayer('other-layer', '另一水層', '#7ccbe2');
  Object.assign(deep, { x: player.x, y: player.y, depth: player.depth! + 250, stage: 2, size: STAGES[2].size, food: STAGES[2].min, invulnerable: 0 });
  for (let step = 0; step < 30; step++) {
    tick(sim); assert.equal(friend.hp, 100); assert.equal(deep.hp, 100);
    assert.equal(squid.tentacleAttack?.targetId, player.id);
  }
  assert.equal(player.hp, 100 - getDeepPredatorDamage(squid, player)); assert.equal(squid.tentacleAttack?.hit, true);
});

test('QA squid: a real hook capture, lethal predator collision or disconnect cancels an ongoing windup without selecting another fish', () => {
  for (const ending of ['hook', 'death', 'disconnect'] as const) {
    const { sim, player, squid } = scenario();
    if (ending === 'death') {
      sim.foods.length = 0;
      player.hp = 1;
      const predator = { id: 'lethal-angler', kind: 'angler' as const, species: 'angler', x: player.x, y: player.y, depth: player.depth, size: 45, angle: 0 };
      sim.predators.push(predator);
      // Start this real ambush first, so its lawful strike finishes while the squid is still winding up.
      for (let step = 0; (!sim.predators[0].behavior || sim.predators[0].behavior!.remaining > .15) && step < 20; step++) tick(sim);
      assert.equal(sim.predators[0].behavior?.state, 'warning'); assert.equal(player.alive, true);
      sim.foods.push(squid);
    }
    tick(sim); assert.equal(squid.tentacleAttack?.phase, 'aiming');
    const keep: string[] = [];
    if (ending === 'hook') {
      const hook: Hazard = { id: 'squid-hook', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } };
      sim.hazards.push(hook); keep.push(hook.id); tick(sim, keep);
      assert.equal(player.fishing?.hookId, hook.id);
    } else if (ending === 'death') {
      for (let step = 0; player.alive && step < 10; step++) tick(sim);
      assert.equal(player.alive, false); sim.predators.length = 0;
    } else sim.removePlayer(player.id);
    const friend = sim.addPlayer('replacement-target', '附近另一魚', '#f6bf64');
    Object.assign(friend, { x: player.x + 20, y: player.y, depth: player.depth, stage: 1, size: 22, food: STAGES[1].min, invulnerable: 0 });
    for (let step = 0; step < 30; step++) { tick(sim, keep); assert.equal(friend.hp, 100); }
    assert.equal(squid.tentacleAttack?.phase, 'cooldown'); assert.equal(squid.tentacleAttack?.hit, false);
    if (ending === 'hook') { assert.equal(player.hp, 100); assert.ok(player.fishing); }
  }
});

test('QA squid: real bites emit one bounded escape cloud and cannot reset its jet through repeated hits', () => {
  for (const species of ['giant-squid', 'glass-squid', 'deep-squid']) {
    const { sim, player, squid } = scenario(species, 45);
    sim.setInput(player.id, aimAt(player, squid, false)); tick(sim);
    assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, squid.id);
    assert.equal(squid.behavior?.state, 'fleeing');
    const cloud = sim.inkClouds.find(cloud => cloud.sourceId === squid.id); assert.ok(cloud);
    const startedAt = sim.time, hits = new Set<number>([player.lastAttack!.id]);
    for (let step = 0; step < 145; step++) {
      const gap = Math.hypot(squid.x - player.x, squid.y - player.y, squid.depth! - player.depth!);
      sim.setInput(player.id, aimAt(player, squid, gap > squid.size + 20, hits.size < 3)); tick(sim);
      if (player.lastAttack?.kind === 'hit' && player.lastAttack.targetId === squid.id) hits.add(player.lastAttack.id);
      assert.ok(sim.inkClouds.filter(active => active.sourceId === squid.id).every(active => active.id === cloud.id), 'eight-second cooldown applies despite later bites');
      const elapsed = sim.time - startedAt;
      if (elapsed > 1.25 && elapsed < 4) assert.equal(squid.behavior?.state, 'recovering', 'hits cannot restart the jet or its recovery');
    }
    assert.ok(hits.size >= 2, `${species}: recovery was challenged by actual later damaging bites`);
    assert.equal(sim.inkClouds.some(active => active.id === cloud.id), false, 'the original cloud expires after five seconds');
  }
});

test('QA squid: biting vampire squid, bigfin squid or dumbo octopus never creates black ink or an invented tentacle strike', () => {
  for (const species of ['vampire-squid', 'bigfin-squid', 'dumbo-octopus']) {
    const { sim, player, squid } = scenario(species, 45);
    sim.setInput(player.id, aimAt(player, squid, false)); tick(sim);
    assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, squid.id);
    sim.setInput(player.id, neutral);
    for (let step = 0; step < 50; step++) {
      tick(sim); assert.equal(sim.inkClouds.filter(cloud => cloud.sourceId === squid.id).length, 0);
      assert.equal(squid.tentacleAttack, undefined);
    }
  }
});

test('QA squid: ink from an actual bite breaks a deep predator pursuit and permits a normal swimming escape', () => {
  const { sim, player, squid } = scenario('glass-squid', 45);
  sim.setInput(player.id, aimAt(player, squid, false)); tick(sim);
  const cloud = sim.inkClouds.find(cloud => cloud.sourceId === squid.id); assert.ok(cloud);
  for (let step = 0; step < 8; step++) { sim.setInput(player.id, { ...neutral, x: 1 }); tick(sim); }
  sim.setInput(player.id, neutral);
  for (let step = 0; step < 6; step++) tick(sim);
  assert.ok(player.x > cloud.x, 'the fish actually swims through the emitted cloud to the far side');
  const predator = { id: 'ink-ambusher', kind: 'angler' as const, species: 'angler', x: cloud.x - 100, y: player.y, depth: player.depth, size: 45, angle: 0 };
  assert.ok(Math.hypot(predator.x - player.x, predator.y - player.y) > 80 && Math.hypot(predator.x - player.x, predator.y - player.y) < 175);
  sim.predators.push(predator);
  const before = { ...predator }; tick(sim);
  const observed = sim.predators.find(creature => creature.id === predator.id)!;
  assert.notEqual(observed.behavior?.targetId, player.id, 'real squid ink prevents acquiring the obscured player');
  assert.notEqual(observed.huntState?.targetId, player.id);
  assert.ok(distanceMoved(before, predator) <= getDeepPredatorProfile(predator)!.speed * dt + 1e-7,
    'the angler may lawfully notice the visible fleeing squid, but cannot teleport or track the hidden player');
  for (let step = 0; step < 105; step++) { sim.setInput(player.id, { ...neutral, x: 1 }); tick(sim); assert.equal(player.hp, 100); }
  assert.equal(sim.inkClouds.some(active => active.id === cloud.id), false);
  assert.ok(player.x - predator.x > 500, 'ordinary movement gets the fish away while the predator has lost sight');
  const next = { id: 'clear-water-ambusher', kind: 'angler' as const, species: 'angler', size: 45, x: player.x + 120, y: player.y, depth: player.depth, angle: Math.PI };
  sim.predators.push(next); sim.setInput(player.id, neutral);
  tick(sim);
  assert.equal(sim.predators.find(creature => creature.id === next.id)?.behavior?.state, 'warning', 'leaving expired ink permits a fresh real ambush rather than permanent invisibility');
  assert.equal(sim.predators.find(creature => creature.id === next.id)?.behavior?.targetId, player.id);
  const nextBefore = { ...next };
  for (let step = 0; sim.predators.find(creature => creature.id === next.id)?.behavior?.state === 'warning' && step < 20; step++) tick(sim);
  tick(sim);
  assert.ok(distanceMoved(nextBefore, next) > 0 && distanceMoved(nextBefore, next) <= getDeepPredatorProfile(next)!.speed * dt * 2 + 1e-6, 'the new warning ends in an actual bounded strike');
});

function distanceMoved(a: { x: number; y: number }, b: { x: number; y: number }) { return Math.hypot(a.x - b.x, a.y - b.y); }
