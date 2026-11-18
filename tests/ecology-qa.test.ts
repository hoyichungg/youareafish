import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT_RULES, createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { OCEAN_MAX_DEPTH, SPECIES, depthToMeters, metersToDepth, getMaxDepth, getSpecies, getZone, seafloorDepth, seafloorClearance, playerSeafloorLimit } from '../shared/ecology.ts';
import { STAGES, WORLD, type Food, type Player } from '../shared/types.ts';
import { aimAt, defeatAndEat } from './qa-combat-support.ts';

const dt = 0.05;
function seeded(seed: number) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}
function scenario() {
  const sim = createSimulation('ECOQA', false, seeded(711));
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('ecology-fish', '生態驗證魚', '#f6bf64');
  Object.assign(player, { x: 1600, y: 1100, depth: 260, invulnerable: 0 });
  sim.foods.length = 0;
  return { sim, player };
}
function meal(sim: OceanSimulation, player: Player, speciesId: string, size?: number) {
  const entry = getSpecies(speciesId)!;
  assert.ok(entry);
  const food: Food = { id: `qa-${speciesId}-${sim.tick}-${sim.foods.length}`, species: entry.id, kind: entry.kind, x: player.x, y: player.y, depth: player.depth, size: size ?? entry.sizeRange[0], value: entry.value, angle: 0 };
  sim.foods.push(food);
  return food;
}
function quietStep(sim: OceanSimulation, seconds = dt) {
  sim.foods.length = 0; // Isolate ongoing effects from unrelated replenished meals.
  sim.step(seconds);
}

test('QA: ecological depth conversion is continuous, ordered and reversible at both compressed boundaries', () => {
  const depths = [0, 20, 599.999, 600, 600.001, 620, 1199.999, 1200, 1200.001, 1700, 2000, 3000, 5000, 7000, 7500, 8960, 9000];
  let previousMeters = -1;
  for (const depth of depths) {
    const meters = depthToMeters(depth);
    assert.ok(Number.isFinite(meters) && meters > previousMeters);
    assert.ok(Math.abs(metersToDepth(meters) - depth) < 1e-8);
    previousMeters = meters;
  }
  assert.equal(depthToMeters(600), 60); assert.equal(depthToMeters(1200), 200);
  assert.equal(depthToMeters(2000), 1000); assert.equal(depthToMeters(3000), 2000);
  assert.equal(getZone(1199.99).id, 'shelf'); assert.equal(getZone(1200).id, 'twilight');
  assert.equal(getZone(1999.99).id, 'twilight'); assert.equal(getZone(2000).id, 'midnight');
  assert.equal(depthToMeters(OCEAN_MAX_DEPTH), 8000);
  assert.equal(getZone(5000).id, 'abyss'); assert.equal(getZone(7000).id, 'hadal');
  assert.deepEqual(STAGES.map((_, stage) => getMaxDepth(stage)), STAGES.map(() => OCEAN_MAX_DEPTH), 'every growth stage shares the same ocean boundary');
});

test('QA: shared seabed is deterministic and continuous across the shelf, slope and canyon', () => {
  let deepest = 0, shallowest = Infinity;
  for (let x = 0; x <= WORLD.width; x += 160) for (let y = 0; y <= WORLD.height; y += 160) {
    const depth = seafloorDepth(x, y);
    assert.ok(Number.isFinite(depth) && depth >= 440 && depth <= OCEAN_MAX_DEPTH - 10);
    assert.equal(seafloorDepth(x, y), depth);
    assert.ok(Math.abs(seafloorDepth(x + 1, y) - depth) < 3);
    assert.ok(Math.abs(seafloorDepth(x, y + 1) - depth) < 3);
    shallowest = Math.min(shallowest, depth); deepest = Math.max(deepest, depth);
  }
  assert.ok(shallowest < 550 && deepest > 8960, 'the playable floor includes both shallow habitat and a final deep destination');
});

test('QA: observing or touching live animals cannot poison or feed the player without defeating them', () => {
  for (const speciesId of ['pufferfish', 'moon-jelly', 'vampire-squid'] as const) {
    const { sim, player } = scenario();
    if (speciesId !== 'pufferfish') Object.assign(player, { x: 12000, depth: Math.max(260, getSpecies(speciesId)!.minDepth + 20), stage: 4, food: STAGES[4].min, size: STAGES[4].size });
    const previousFood = player.food;
    const food = meal(sim, player, speciesId, speciesId === 'pufferfish' ? player.size : undefined);
    sim.step(dt);
    assert.equal(player.food, previousFood); assert.equal(player.hp, 100); assert.equal(player.poison, null);
    assert.ok(sim.foods.includes(food), 'observation does not consume a non-meal');
    assert.ok(!player.dietSpecies?.includes(speciesId));
  }
});

test('QA: all growth stages obey the full seabed envelope and healthy growth is independent of access below 620', () => {
  for (let stage = 0; stage < STAGES.length; stage++) {
    const { sim, player } = scenario();
    Object.assign(player, { x: 27200, y: 10800, stage, food: STAGES[stage].min, size: STAGES[stage].size });
    player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0) - 2;
    sim.setInput(player.id, { x: 0.5, y: 0, dive: Math.sqrt(3) / 2, boost: true }); sim.step(dt);
    assert.equal(player.depth, Math.min(OCEAN_MAX_DEPTH, playerSeafloorLimit(player.x, player.y, player.size, player.pitch)));
    assert.equal(player.depthLimited, true);
    sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false }); sim.step(dt);
    assert.equal(player.depthLimited, false);
  }
  const { sim, player } = scenario();
  Object.assign(player, { x: 6500, depth: 620, food: STAGES[1].min-1, hp: 50 });
  sim.setInput(player.id, { x: 0.5, y: 0, dive: Math.sqrt(3) / 2, boost: false }); sim.step(dt);
  assert.equal(player.stage, 0); assert.ok(player.depth! > 620, 'a newborn crosses the former cap before eating or growing');
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
  defeatAndEat(sim, player, meal(sim, player, 'anchovy', 8));
  assert.equal(player.stage, 1); assert.equal(player.food, STAGES[1].min+2); assert.equal(player.hp, 72);
  sim.foods.length = 0;
  sim.setInput(player.id, { x: 0.5, y: 0, dive: Math.sqrt(3) / 2, boost: false }); sim.step(dt);
  assert.ok(player.depth! > 620 && player.depth! <= OCEAN_MAX_DEPTH);
  assert.equal(player.depthLimited, false);
});

test('QA: swimming upslope and damage knockback respect the complete seabed and ocean bounds', () => {
  const { sim, player } = scenario();
  Object.assign(player, { x: 8000, y: 1100, stage: 4, food: STAGES[4].min, size: STAGES[4].size });
  player.depth = playerSeafloorLimit(player.x, player.y, player.size, player.pitch);
  for (let i = 0; i < 80; i++) {
    sim.setInput(player.id, { x: -1, y: 0, dive: 0, boost: false }); quietStep(sim);
    assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-8);
    assert.ok(player.depth! <= OCEAN_MAX_DEPTH);
  }
  for (const x of [500, 8000]) {
    const current = scenario();
    Object.assign(current.player, { x, y: 1100, depth: Math.min(620, playerSeafloorLimit(x, 1100, current.player.size, current.player.pitch)) });
    current.sim.predators.push({ id: `qa-bottom-shark-${x}`, kind: 'shark', species: 'shark', x, y: 1100, depth: current.player.depth! - 20, size: 58, angle: 0 });
    current.sim.step(dt);
    assert.equal(current.player.hp, 66);
    assert.ok(current.player.depth! <= Math.min(OCEAN_MAX_DEPTH, playerSeafloorLimit(current.player.x, current.player.y, current.player.size, current.player.pitch)) + 1e-8);
    assert.equal(current.player.alive, true);
  }
});

test('QA: complete fish body, nose and tail remain above sloping terrain at every stage and level or sixty-degree pitch', () => {
  // Local model envelope points are independent of the server's floor-limit formula.
  const points = [[1.15, 0, 0], [0, -0.73, 0], [-1.9, -0.7, 0], [-1.9, 0.77, 0], [-0.24, 1.02, 0], [0, 0, -0.57], [0, 0, 0.57]];
  for (const x of [500, 5500, 9000, 15100, 25500]) for (let stage = 0; stage < STAGES.length; stage++) {
    for (const pitch of [-Math.PI / 3, 0, Math.PI / 3]) for (const heading of [0, Math.PI / 2, Math.PI]) {
      const { sim, player } = scenario();
      Object.assign(player, { x, y: 1100, stage, size: STAGES[stage].size, food: STAGES[stage].min, pitch, angle: heading, depth: OCEAN_MAX_DEPTH - 10 });
      sim.setInput(player.id, { x: Math.cos(heading) * Math.cos(pitch), y: Math.sin(heading) * Math.cos(pitch), dive: -Math.sin(pitch), boost: false });
      sim.step(dt);
      assert.ok(player.depth! <= OCEAN_MAX_DEPTH);
      for (const [localX, localY, localZ] of points) {
        const forward = (localX * Math.cos(pitch) - localY * Math.sin(pitch)) * player.size;
        const height = (localX * Math.sin(pitch) + localY * Math.cos(pitch)) * player.size;
        const px = player.x + Math.cos(heading) * forward - Math.sin(heading) * localZ * player.size;
        const py = player.y + Math.sin(heading) * forward + Math.cos(heading) * localZ * player.size;
        assert.ok(player.depth! - height <= seafloorDepth(px, py) + 1e-8, `stage ${stage}, x ${x}, pitch ${pitch}, heading ${heading}: fish envelope penetrates slope`);
      }
    }
  }
  assert.ok(seafloorClearance(46, Math.PI / 3) > seafloorClearance(46, 0));
});

test('QA: every growth stage can defeat and eat a seabed starfish while swimming level with full-body terrain clearance', () => {
  for (let stage = 0; stage < STAGES.length; stage++) {
    const { sim, player } = scenario();
    Object.assign(player, { x: 500, y: 1100, stage, size: STAGES[stage].size, food: STAGES[stage].min, pitch: 0 });
    player.depth = Math.min(OCEAN_MAX_DEPTH, playerSeafloorLimit(player.x, player.y, player.size, 0));
    const food = meal(sim, player, 'bat-star', 11);
    food.x += 60; food.depth = seafloorDepth(food.x, food.y) - 8;
    const before = player.food, startedX = player.x;
    for (let i = 0; player.food === before && i < 80; i++) {
      sim.setInput(player.id, { x: 1, y: 0, dive: 0, boost: false, bite: true }); sim.step(dt);
      assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-8);
    }
    assert.ok(!sim.foods.includes(food), `stage ${stage}: bottom feeding remains reachable after terrain correction`);
    assert.ok(player.x > startedX, 'the fish reaches the meal through actual level swimming');
    assert.equal(player.food, before + 4);
    assert.ok(player.dietSpecies?.includes('bat-star'));
  }
});

test('QA: generated species remain in real habitat bands and benthic animals stay attached to their seabed through a day', () => {
  const seen = new Set<string>();
  for (const seed of [3, 71, 491]) {
    const sim = createSimulation('HABITAT', false, seeded(seed));
    for (let step = 0; step <= 960; step++) {
      if (step % 20 === 0) {
        assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
        assert.equal(new Set(sim.foods.map(food => food.id)).size, sim.foods.length);
        for (const entity of [...sim.foods, ...sim.predators]) {
          const entry = getSpecies(entity.species);
          assert.ok(entry, `generated entity ${entity.id} has a catalog species`);
          assert.ok(Number.isFinite(entity.depth));
          assert.ok(entity.depth! <= seafloorDepth(entity.x, entity.y) + 1e-6, `${entry.id} is below the seabed`);
          if(entity.kind==='meat'){
            assert.ok(entity.sourceId&&entity.sourceId!==entity.id,'a real drop retains the defeated source');
            assert.equal(entity.sourceKind,entry.predator??entry.kind,'the source kind still matches the defeated species');
            assert.ok(Number.isFinite(entity.expiresAt)&&entity.expiresAt!>sim.time&&entity.expiresAt!<=sim.time+COMBAT_RULES.meatSeconds+1e-6,'floating meat has a finite remaining lifetime');
            assert.ok(entity.depth!>=20&&entity.depth!<=OCEAN_MAX_DEPTH);
            assert.ok(Number.isFinite(entity.x)&&Number.isFinite(entity.y)&&entity.x>=0&&entity.x<=WORLD.width&&entity.y>=0&&entity.y<=WORLD.height);
            continue; // Drops float independently of their former animal's habitat; they are not living diversity.
          }
          seen.add(entry.id);
          assert.ok(entity.depth! >= entry.minDepth - 1e-6 && entity.depth! <= entry.maxDepth + 1e-6, `${entry.id} is outside its habitat at ${entity.depth}`);
          if (entry.benthic) assert.ok(Math.abs(entity.depth! - seafloorDepth(entity.x, entity.y)) < 25, 'bottom dwellers follow their local floor');
        }
        const snapshot = sim.snapshot();
        assert.ok(snapshot.daylight! >= 0 && snapshot.daylight! <= 1);
        assert.ok(snapshot.weather && Number.isFinite(snapshot.weather.remaining));
        assert.ok(snapshot.weather.intensity >= 0 && snapshot.weather.intensity <= 1);
      }
      sim.step(0.25);
    }
  }
  // Rare encounters and additional predators stream around explorers; initial ordinary habitats remain diverse.
  for (const species of SPECIES.filter(entry => !entry.rarity && (!entry.predator || ['shark', 'angler'].includes(entry.id)))) assert.ok(seen.has(species.id), `${species.id} should occur in the populated world`);
});

test('QA: a newborn can hunt small safe prey and eat their meat even when larger animals fill the food budget', () => {
  const sim = createSimulation('CROWDED', false, seeded(811));
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0; sim.foods.length = 0;
  for (let i = 0; i < COMBAT_RULES.creatureBudget; i++) sim.foods.push({ id: `qa-big-prey-${i}`, kind: 'fish', species: 'sardine', x: 10000 + (i % 15) * 30, y: 10400 + Math.floor(i / 15) * 120, depth: 1000, size: 30, value: 5, angle: 0 });
  const player = sim.addPlayer('newborn', '新生魚', '#f6bf64');
  const started = sim.time;
  for (let i = 0; player.stage === 0 && i < 1800; i++) {
    const edible = sim.foods.filter(food => {
      const entry = getSpecies(food.species);
      return !entry?.toxic && (food.kind === 'meat' || (entry?.edible && food.size < player.size));
    }).sort((a, b) => Math.hypot(a.x - player.x, a.y - player.y, a.depth! - player.depth!) - Math.hypot(b.x - player.x, b.y - player.y, b.depth! - player.depth!));
    const target = edible[0];
    if (target) {
      const distance = Math.hypot(target.x - player.x, target.y - player.y, target.depth! - player.depth!);
      sim.setInput(player.id, aimAt(player, target, target.kind === 'meat' || distance > 35));
    } else sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
    sim.hazards.length = 0; sim.step(dt);
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget, 'safe meal replacement must keep the global creature budget bounded');
    assert.equal(player.alive, true); assert.equal(player.poison, null);
  }
  assert.ok(player.stage >= 1 && player.food >= STAGES[1].min, `normal edible hunting failed to unlock stage 1 within ${sim.time - started}s`);
  assert.ok(player.dietSpecies!.length > 0);
  assert.equal(new Set(player.dietSpecies).size, player.dietSpecies!.length);
});

test('QA: eating toxic pufferfish applies a bounded six-second effect, while healthy meals restore bounded health', () => {
  const { sim, player } = scenario();
  player.hp = 90;
  const toxic = meal(sim, player, 'pufferfish', 12);
  defeatAndEat(sim, player, toxic);
  assert.ok(!sim.foods.includes(toxic)); assert.equal(player.food, 2);
  assert.equal(player.poison?.damagePerSecond, 4);
  assert.ok(player.poison!.remaining > 5.9 && player.poison!.remaining <= 6);
  assert.ok(player.dietSpecies?.includes('pufferfish'));
  for (let i = 0; i < 121; i++) quietStep(sim);
  assert.equal(player.poison, null);
  assert.ok(Math.abs(player.hp - 66) < 1e-6, `one toxic meal should cost exactly 24 HP, received ${90 - player.hp}`);
  const afterPoison = player.hp;
  defeatAndEat(sim, player, meal(sim, player, 'prawn', 6));
  assert.ok(player.hp > afterPoison && player.hp <= 100);
  player.hp = 99;
  defeatAndEat(sim, player, meal(sim, player, 'prawn', 6));
  assert.equal(player.hp, 100);
});

test('QA: repeated toxic meals never stack damage rate, and a shared pufferfish affects only its actual eater', () => {
  const { sim, player } = scenario();
  const friend = sim.addPlayer('ecology-friend', '同行魚', '#8cdbcf');
  Object.assign(friend, { x: player.x, y: player.y, depth: player.depth, invulnerable: 0 });
  sim.foods.length = 0;
  defeatAndEat(sim, player, meal(sim, player, 'pufferfish', 12));
  assert.equal(player.food + friend.food, 2);
  assert.equal(Number(!!player.poison) + Number(!!friend.poison), 1);
  assert.ok(player.poison); assert.equal(friend.poison, null);
  friend.x = 2800;
  defeatAndEat(sim, player, meal(sim, player, 'pufferfish', 12));
  defeatAndEat(sim, player, meal(sim, player, 'pufferfish', 12));
  assert.equal(player.poison?.damagePerSecond, 4); assert.ok(player.poison!.remaining <= 6);
  assert.equal(player.dietSpecies?.filter(id => id === 'pufferfish').length, 1);
  assert.ok(!friend.dietSpecies?.includes('pufferfish'));
  assert.equal(friend.hp, 100);
});

test('QA: healthy eating during poisoning cannot cancel the active toxin, including a growth threshold', () => {
  const { sim, player } = scenario();
  player.food = STAGES[1].min-3; player.hp = 50;
  defeatAndEat(sim, player, meal(sim, player, 'pufferfish', 12));
  assert.equal(player.food, STAGES[1].min-1); assert.equal(player.stage, 0);
  const poisonedHealth = player.hp;
  sim.foods.length = 0; defeatAndEat(sim, player, meal(sim, player, 'prawn', 6));
  assert.equal(player.stage, 1); assert.equal(player.food, STAGES[1].min+1);
  assert.ok(player.hp <= poisonedHealth && player.poison);
});

test('QA: poisoning during an actual hook struggle causes ordinary death and releases the occupied line', () => {
  const { sim, player } = scenario();
  player.hp = 10;
  defeatAndEat(sim, player, meal(sim, player, 'pufferfish', 12));
  const hook = { id: 'poison-hook', kind: 'hook' as const, x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active' as const, age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null as string | null };
  sim.hazards.push(hook); sim.step(dt);
  assert.equal(player.fishing?.hookId, hook.id);
  for (let i = 0; player.alive && i < 150; i++) quietStep(sim);
  assert.equal(player.alive, false); assert.equal(player.hp, 0);
  assert.equal(player.fishing, null); assert.equal(hook.hookedPlayerId, null);
  assert.equal(hook.state, 'retrieving'); assert.notEqual(player.fishingResult?.kind, 'caught');
  const revived = sim.respawn(player.id)!;
  assert.ok(revived.alive); assert.equal(revived.hp, 100); assert.equal(revived.poison, null);
});

test('QA: poison continues through a real leap and living seagull capture, then releases the bird on poison death', () => {
  const sim = createSimulation('POISONGULL', false, () => 0);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('toxic-jumper', '中毒飛魚', '#f6bf64');
  Object.assign(player, { x: 1600, y: 1100, depth: 50, invulnerable: 0, hp: 5 });
  sim.foods.length = 0; defeatAndEat(sim, player, meal(sim, player, 'pufferfish', 12));
  assert.ok(player.poison);
  const gull = { id: 'qa-toxic-gull', x: player.x + 60, y: player.y, depth: -100, angle: 0, state: 'circling' as const, targetId: null as string | null };
  sim.seagulls.push(gull);
  let launched = false;
  for (let i = 0; player.alive && !player.seagullStruggle && i < 40; i++) {
    sim.setInput(player.id, { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true }); quietStep(sim);
    launched ||= !!player.airborne;
  }
  assert.equal(launched, true); assert.ok(player.seagullStruggle, 'the test must reach an actual living capture before toxin death');
  for (let i = 0; player.alive && i < 100; i++) quietStep(sim);
  assert.equal(player.alive, false); assert.equal(player.hp, 0);
  assert.equal(player.seagullStruggle, null); assert.equal(player.airborne, null);
  assert.notEqual(player.airborneResult?.kind, 'seagull');
  assert.equal(gull.targetId, null); assert.equal(gull.state, 'circling');
});
