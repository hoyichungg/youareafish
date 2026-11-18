import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { STAGES, type Player, type Boat, type Hazard } from '../shared/types.ts';
import { getPlayableFish } from '../shared/playable-fish.ts';
import { canBiteTarget } from '../shared/combat.ts';
import { SURFACE_HUNT_RULES, getBoatCrewPosition } from '../shared/surface-hunt.ts';
import { COMBAT_RULES } from '../server/simulation.ts';
import { NET_RULES } from '../shared/net.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const still = { x: 0, y: 0, dive: 0, boost: false, bite: false };
const launch = { x: .5, y: 0, dive: -Math.sqrt(3) / 2, boost: true };
function ocean(stage = 2, species = 'sea-bass', size?: number) {
  const sim = createSimulation('SURFACEQA', false, () => .99);
  const player = sim.addPlayer('surface-hunter', '水面驗證魚', '#8cdbcf', species);
  Object.assign(player, { x: 6000, y: 5000, depth: 20, invulnerable: 0, stage, food: STAGES[stage].min, size: size ?? STAGES[stage].size * getPlayableFish(species)!.sizeMultiplier, angle: 0, pitch: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = sim.castaways.length = 0;
  return { sim, player };
}
function birdAt(player: Player, id = 'qa-air-bird', offset = 120) {
  return { id, x: player.x + offset, y: player.y, depth: -125, angle: 0, state: 'circling' as const, targetId: null, size: 12, hp: 12, maxHp: 12 };
}
function tick(sim: OceanSimulation) {
  sim.hazards.length = 0;
  sim.step(dt);
}

test('QA surface hunt: actual size unlocks airborne bird bites, and a reachable living bird is never eaten just by jumping', () => {
  for (const trial of [
    { stage: 2, species: 'sea-bass', size: 27.99, bite: true, success: false },
    { stage: 2, species: 'sea-bass', size: 28, bite: true, success: true },
    { stage: 1, species: 'grouper', size: undefined, bite: true, success: true },
    { stage: 2, species: 'sea-bass', size: 28, bite: false, success: false },
  ]) {
    const { sim, player } = ocean(trial.stage, trial.species, trial.size);
    const bird = birdAt(player); sim.seagulls.push(bird);
    const initialFood = player.food;
    sim.setInput(player.id, { ...launch, bite: trial.bite }); tick(sim);
    assert.ok(player.airborne, 'the encounter must begin with a real upward sprint and jump');
    let reachable = false, consumedInAir = false;
    for (let step = 0; player.airborne && step < 70; step++) {
      reachable ||= canBiteTarget(player, bird);
      sim.setInput(player.id, { ...still, bite: trial.bite }); tick(sim);
      if (player.food > initialFood) consumedInAir ||= !!player.airborne && player.depth! < 0;
    }
    assert.equal(player.food - initialFood, trial.success ? 5 : 0, JSON.stringify(trial));
    assert.equal(sim.seagulls.includes(bird), !trial.success);
    assert.equal(player.runCoins, trial.success ? 5 : 0);
    if (trial.success) assert.equal(consumedInAir, true, 'a successful airborne bite consumes the defeated bird in the air');
    else assert.ok(reachable, 'the negative case really reaches the ordinary bite volume, rather than merely missing the bird');
    assert.equal(player.alive, true); assert.equal(player.seagullStruggle, null);
  }
});

function boatAt(player: Player, id = 'qa-boat'): Boat {
  return { id, x: player.x, y: player.y, depth: 0, angle: 0, kind: 'hook', state: 'floating', age: 0, crewReleased: false, rollDirection: 1 };
}

test('QA surface hunt: only a sufficiently large powered upward crossing capsizes a stable boat', () => {
  for (const trial of [
    { stage: 4, species: 'sea-bass', size: 45.99, boost: true, dive: launch.dive, exhausted: false, success: false },
    { stage: 4, species: 'sea-bass', size: 46, boost: true, dive: launch.dive, exhausted: false, success: true },
    { stage: 3, species: 'reef-shark', size: undefined, boost: true, dive: launch.dive, exhausted: false, success: true },
    { stage: 4, species: 'sea-bass', size: 46, boost: false, dive: launch.dive, exhausted: false, success: false },
    { stage: 4, species: 'sea-bass', size: 46, boost: true, dive: 0, exhausted: false, success: false },
    { stage: 4, species: 'sea-bass', size: 46, boost: true, dive: launch.dive, exhausted: true, success: false },
  ]) {
    const { sim, player } = ocean(trial.stage, trial.species, trial.size);
    player.depth = 110; player.boostExhausted = trial.exhausted;
    const boat = boatAt(player); sim.boats.push(boat);
    for (let step = 0; boat.state === 'floating' && step < 20; step++) {
      sim.setInput(player.id, { x: .5, y: 0, dive: trial.dive, boost: trial.boost }); tick(sim);
    }
    assert.equal(boat.state, trial.success ? 'rocking' : 'floating', JSON.stringify(trial));
    assert.equal(boat.rammedBy, trial.success ? player.id : undefined);
    assert.ok(sim.boats.includes(boat)); assert.equal(sim.castaways.length, 0);
    if (trial.success) {
      assert.equal(player.airborne, null, 'the hull collision resolves before a leap can pass through it');
      assert.equal(player.depth, SURFACE_HUNT_RULES.hullBottomDepth + player.size * .55);
    }
  }
});

test('QA surface hunt: a full population keeps one continuous crew launch, one real meat drop and one meal across two attackers', () => {
  const { sim, player } = ocean(4);
  player.depth = 110;
  const friend = sim.addPlayer('ram-friend', '撞船同伴', '#f6bf64');
  Object.assign(friend, { x: player.x, y: player.y, depth: player.depth, stage: 4, size: player.size, food: player.food, invulnerable: 0 });
  sim.foods.length = 0;
  const boat = boatAt(player); sim.boats.push(boat);
  for (let i = 0; i < COMBAT_RULES.creatureBudget - 1; i++) sim.foods.push({ id: `protected-far-${i}`, kind: 'starfish', x: 20000 + i, y: 15000, depth: 260, size: 6, value: 1, hp: 6, maxHp: 6, lastHitAt: sim.time });
  assert.equal(sim.populationCount, COMBAT_RULES.creatureBudget, 'the unlaunched occupant already occupies a reserved slot');
  for (let step = 0; boat.state === 'floating' && step < 20; step++) {
    for (const fish of [player, friend]) sim.setInput(fish.id, launch); tick(sim);
  }
  assert.equal(boat.state, 'rocking');
  const population = sim.populationCount, initialFood = player.food + friend.food;
  for (const fish of [player, friend]) sim.setInput(fish.id, still);
  for (let step = 0; !sim.castaways.length && step < 40; step++) tick(sim);
  assert.equal(sim.castaways.length, 1); assert.equal(sim.populationCount, population);
  const crew = sim.castaways[0], chest = getBoatCrewPosition(boat);
  assert.equal(crew.boatId, boat.id); assert.equal(crew.age, 0); assert.equal(crew.phase, 'falling');
  assert.ok(Math.hypot(crew.x - chest.x, crew.y - chest.y, crew.depth! - chest.depth!) < 1e-8);
  assert.ok(crew.depth! < 0, 'the person starts at the rolled boat chest, not instantly in the water');
  let reachableWhileFalling = false;
  for (let step = 0; crew.phase === 'falling' && step < 60; step++) {
    const before = structuredClone(crew);
    const predictedDepth = before.depth! + before.velocity.depth! * dt + .5 * SURFACE_HUNT_RULES.castawayGravity * dt * dt;
    for (const fish of [player, friend]) sim.setInput(fish.id, { ...aimAt(fish, crew, step < 4, predictedDepth < SURFACE_HUNT_RULES.castawayFloatDepth), biteTargetId: crew.id });
    tick(sim);
    reachableWhileFalling ||= canBiteTarget(player, crew);
    assert.equal(crew.hp, 18, 'a still-falling passenger cannot be eaten or attacked from underwater');
    assert.ok(Math.abs(crew.x - before.x - before.velocity.x * dt) < 1e-8);
    assert.ok(Math.abs(crew.y - before.y - before.velocity.y * dt) < 1e-8);
    assert.ok(Math.abs(crew.depth! - Math.min(SURFACE_HUNT_RULES.castawayFloatDepth, predictedDepth)) < 1e-8);
    assert.equal(sim.populationCount, population);
  }
  assert.ok(reachableWhileFalling); assert.equal(crew.phase, 'swimming');
  assert.equal(player.food + friend.food, initialFood); assert.deepEqual(sim.drainRewards(), []);
  for (let step = 0; sim.castaways.includes(crew) && step < 80; step++) {
    for (const fish of [player, friend]) {
      const distance = Math.hypot(crew.x - fish.x, crew.y - fish.y, crew.depth! - fish.depth!);
      sim.setInput(fish.id, { ...aimAt(fish, crew, distance > 90), biteTargetId: crew.id });
    }
    tick(sim);
    assert.equal(sim.populationCount, population);
  }
  assert.ok(!sim.castaways.includes(crew));
  const drops = sim.foods.filter(food => food.sourceId === crew.id);
  assert.equal(drops.length, 1); assert.equal(drops[0].sourceKind, 'castaway'); assert.equal(drops[0].value, 8);
  assert.equal(player.food + friend.food, initialFood, 'killing still requires collecting the actual waterborne meat');
  for (let step = 0; player.food + friend.food === initialFood && step < 80; step++) {
    for (const fish of [player, friend]) sim.setInput(fish.id, aimAt(fish, drops[0])); tick(sim);
  }
  assert.equal(player.food + friend.food - initialFood, 8);
  assert.equal(player.runCoins! + friend.runCoins!, 8);
  assert.equal(sim.foods.some(food => food.sourceId === crew.id), false);
  assert.equal(sim.castaways.filter(value => value.boatId === boat.id).length, 0);
  assert.equal(sim.populationCount, population - 1);
  const rewards = sim.drainRewards(); assert.equal(rewards.length, 1); assert.equal(rewards[0].coins, 8); assert.equal(rewards[0].xp, 8);
  assert.deepEqual(sim.drainRewards(), []);
});

test('QA surface hunt: capsizing releases only that boat’s actual hook and net occupants', () => {
  const { sim, player } = ocean(4); player.depth = 110;
  const boat = boatAt(player), otherBoat = { ...boatAt(player, 'unstruck-boat'), x: player.x + 1300 };
  sim.boats.push(boat, otherBoat);
  const captives = ['own-hook', 'other-hook', 'own-net', 'other-net'].map((id, index) => {
    const fish = sim.addPlayer(id, id, '#8cdbcf');
    Object.assign(fish, { x: player.x + 400 + index * 400, y: player.y, depth: 200, invulnerable: 0 });
    return fish;
  });
  sim.foods.length = 0;
  const hooks: Hazard[] = captives.slice(0, 2).map((fish, i) => ({ id: `hook-${i}`, boatId: i ? otherBoat.id : boat.id, kind: 'hook', x: fish.x, y: fish.y, depth: fish.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null }));
  const nets: Hazard[] = captives.slice(2).map((fish, i) => ({ id: `net-${i}`, boatId: i ? otherBoat.id : boat.id, kind: 'net', x: fish.x, y: fish.y, depth: 260, radius: NET_RULES.radius, phase: 0, state: 'active', age: 0, net: { phase: 'closing', age: 0, targetDepth: 260, topDepth: 110, bottomDepth: 260, mouthRadius: NET_RULES.radius, capturedPlayerIds: [] } }));
  sim.hazards.push(...hooks, ...nets);
  const allowed = new Set([...hooks, ...nets].map(hazard => hazard.id));
  const advance = () => { sim.hazards.splice(0, sim.hazards.length, ...sim.hazards.filter(hazard => allowed.has(hazard.id))); sim.step(dt); };
  for (let step = 0; !captives[2].netCapture && step < 50; step++) advance();
  assert.equal(captives[0].fishing?.hookId, hooks[0].id); assert.equal(captives[1].fishing?.hookId, hooks[1].id);
  assert.equal(captives[2].netCapture?.netId, nets[0].id); assert.equal(captives[3].netCapture?.netId, nets[1].id);
  for (let step = 0; boat.state === 'floating' && step < 20; step++) { sim.setInput(player.id, launch); advance(); }
  assert.equal(boat.state, 'rocking'); assert.equal(otherBoat.state, 'floating');
  assert.equal(captives[0].fishing, null); assert.equal(captives[2].netCapture, null);
  assert.equal(captives[2].netResult?.kind, 'released');
  assert.equal(captives[1].fishing?.hookId, hooks[1].id); assert.equal(captives[3].netCapture?.netId, nets[1].id);
  assert.equal(sim.hazards.some(hazard => hazard.boatId === boat.id), false);
  assert.equal(sim.hazards.filter(hazard => hazard.boatId === otherBoat.id).length, 2);
  assert.ok(captives.every(fish => fish.alive && fish.hp === 100));
});

test('QA surface hunt: distant and rear birds remain alive, and airborne bites cannot hit an otherwise reachable underwater animal', () => {
  for (const offset of [-250, 1200]) {
    const { sim, player } = ocean();
    const bird = birdAt(player, `out-of-range-${offset}`, offset); sim.seagulls.push(bird);
    sim.setInput(player.id, { ...launch, bite: true }); tick(sim);
    for (let step = 0; player.airborne && step < 70; step++) { sim.setInput(player.id, { ...still, bite: true }); tick(sim); }
    assert.ok(sim.seagulls.includes(bird)); assert.equal(bird.hp, 12); assert.equal(player.runCoins, 0);
    assert.deepEqual(sim.drainRewards(), []);
  }
  const { sim, player } = ocean();
  const prey = { id: 'water-only-prey', kind: 'starfish' as const, x: player.x + 335, y: player.y, depth: 50, size: 24, value: 4, hp: 14, maxHp: 14 };
  sim.foods.push(prey);
  sim.setInput(player.id, { ...launch, bite: true }); tick(sim);
  let waterTargetWasReachable = false;
  for (let step = 0; player.airborne && step < 70; step++) {
    waterTargetWasReachable ||= canBiteTarget(player, prey);
    sim.setInput(player.id, { ...still, bite: true }); tick(sim);
    assert.equal(prey.hp, 14, 'the new air-bite path must remain restricted to birds');
  }
  assert.equal(waterTargetWasReachable, true, 'the descending fish really passes within a legal bite direction and distance of the submerged animal');
  assert.ok(sim.foods.includes(prey)); assert.equal(player.food, STAGES[2].min);
});

test('QA surface hunt: two airborne fish holding bite consume one bird and enqueue one reward only', () => {
  const { sim, player } = ocean();
  const friend = sim.addPlayer('surface-friend', '另一條魚', '#f6bf64');
  Object.assign(friend, { x: player.x, y: player.y, depth: 20, stage: player.stage, food: player.food, size: player.size, invulnerable: 0, angle: 0, pitch: 0 });
  sim.foods.length = 0;
  const bird = birdAt(player); sim.seagulls.push(bird);
  const initial = player.food + friend.food;
  for (const fish of [player, friend]) sim.setInput(fish.id, { ...launch, bite: true }); tick(sim);
  assert.ok(player.airborne && friend.airborne);
  const meals = new Set<string>(), kills = new Set<number>();
  for (let step = 0; step < 120; step++) {
    for (const fish of [player, friend]) sim.setInput(fish.id, { ...still, bite: true }); tick(sim);
    for (const fish of [player, friend]) {
      if (fish.lastAttack?.kind === 'kill' && fish.lastAttack.targetId === bird.id) kills.add(fish.lastAttack.id);
      for (const meal of fish.recentMeals ?? []) if (String(meal.kind) === 'seagull') meals.add(`${fish.id}:${meal.id}`);
    }
  }
  assert.equal(player.food + friend.food - initial, 5); assert.equal(player.runCoins! + friend.runCoins!, 5);
  assert.equal(kills.size, 1); assert.equal(meals.size, 1); assert.equal(sim.seagulls.includes(bird), false);
  const rewards = sim.drainRewards(); assert.equal(rewards.length, 1);
  assert.equal(rewards[0].coins, 5); assert.equal(rewards[0].xp, 5);
  assert.deepEqual(sim.drainRewards(), []);
  assert.equal(sim.foods.some(food => food.sourceId === bird.id), false, 'direct bird consumption must not also leave a second edible drop');
});

test('QA surface hunt: a real nonlethal air bite gives no meal, coin or XP until the bird is actually defeated', () => {
  const { sim, player } = ocean();
  const bird = birdAt(player); bird.hp = bird.maxHp = 30; sim.seagulls.push(bird);
  const initialFood = player.food;
  sim.setInput(player.id, { ...launch, bite: true }); tick(sim);
  for (let step = 0; bird.hp === 30 && player.airborne && step < 60; step++) {
    sim.setInput(player.id, { ...still, bite: true }); tick(sim);
  }
  assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, bird.id);
  assert.equal(bird.hp, 12); assert.ok(sim.seagulls.includes(bird));
  assert.equal(player.food, initialFood); assert.equal(player.runCoins, 0); assert.deepEqual(sim.drainRewards(), []);
  for (let step = 0; step < 50; step++) { sim.setInput(player.id, still); tick(sim); }
  assert.equal(bird.hp, 12); assert.ok(sim.seagulls.includes(bird));
  assert.equal(player.food, initialFood); assert.deepEqual(sim.drainRewards(), []);
});

test('QA surface hunt: size 28 changes gull prey eligibility, and a bird carrying a real captive cannot be eaten', () => {
  for (const size of [27.99, 28]) {
    const sim = createSimulation(`GULLBOUNDARY${size}`, false, () => 0);
    const fish = sim.addPlayer('boundary-fish', '界線魚', '#8cdbcf');
    Object.assign(fish, { x: 6000, y: 5000, depth: 20, size, invulnerable: 0 });
    sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
    const bird = { ...birdAt(fish, 'boundary-gull', 60), depth: -100 }; sim.seagulls.push(bird);
    sim.setInput(fish.id, launch); tick(sim);
    assert.equal(fish.airborne?.threatened, size < 28, 'the new hunt threshold takes precedence over the old inclusive prey limit');
    for (let step = 0; !fish.seagullStruggle && step < 50; step++) { sim.setInput(fish.id, still); tick(sim); }
    assert.equal(!!fish.seagullStruggle, size < 28);
    assert.equal(fish.alive, true); assert.equal(fish.hp, 100);
  }
  const sim = createSimulation('CARRYINGEXCLUSION', false, () => 0);
  const captive = sim.addPlayer('carried-fish', '小魚', '#8cdbcf');
  Object.assign(captive, { x: 6000, y: 5000, depth: 20, invulnerable: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const bird = { ...birdAt(captive, 'carrying-gull', 60), depth: -100 }; sim.seagulls.push(bird);
  sim.setInput(captive.id, launch); tick(sim);
  for (let step = 0; !captive.seagullStruggle && step < 40; step++) tick(sim);
  assert.ok(captive.seagullStruggle); assert.equal(bird.state, 'carrying');
  const hunter = sim.addPlayer('large-jumper', '大魚', '#f6bf64');
  Object.assign(hunter, { x: captive.x, y: captive.y, depth: 20, stage: 4, food: STAGES[4].min, size: STAGES[4].size, invulnerable: 0 });
  sim.foods.length = 0;
  sim.setInput(captive.id, still); sim.setInput(hunter.id, { ...launch, bite: true }); tick(sim);
  assert.ok(hunter.airborne);
  let closeEnough = false;
  for (let step = 0; hunter.airborne && step < 60; step++) {
    closeEnough ||= canBiteTarget(hunter, bird);
    sim.setInput(hunter.id, { ...still, bite: true }); tick(sim);
  }
  assert.ok(closeEnough, 'the protected carrying bird actually crosses the new airborne bite volume');
  assert.equal(bird.hp, 12); assert.equal(bird.state, 'carrying'); assert.equal(bird.targetId, captive.id);
  assert.ok(captive.alive && captive.seagullStruggle);
  assert.equal(hunter.food, STAGES[4].min); assert.equal(hunter.runCoins, 0); assert.deepEqual(sim.drainRewards(), []);
});
