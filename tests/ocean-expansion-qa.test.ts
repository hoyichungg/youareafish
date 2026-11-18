import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT_RULES, ECOLOGY_RULES, createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { SPECIES, OCEAN_MAX_DEPTH, depthToMeters, metersToDepth, getSpecies, playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { STAGES, WORLD, type Food, type Player, type Vec } from '../shared/types.ts';
import { harvestMeat } from './qa-combat-support.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';
import * as THREE from 'three';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';

const dt = .05;
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 260) - (b.depth ?? 260));
function seeded(seed: number) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}
function diver(sim: OceanSimulation, id: string, x: number, y: number, depth: number): Player {
  const player = sim.addPlayer(id, id, '#8cdbcf');
  Object.assign(player, { x, y, depth, stage: 4, food: STAGES[4].min, size: 46, invulnerable: 10000, angle: 0, pitch: 0 });
  player.depth = Math.min(depth, playerSeafloorLimit(x, y, player.size) - 10);
  return player;
}
function quietTick(sim: OceanSimulation, seconds = dt) {
  sim.hazards.length = 0; sim.seagulls.length = 0;
  sim.step(seconds);
}

test('QA expanded ocean: seventy distinct living taxa have reachable habitats, and trench life does not turn into deep-diving whales', () => {
  assert.deepEqual(WORLD, { width: 32000, height: 21000 });
  assert.equal(OCEAN_MAX_DEPTH, 9000); assert.equal(COMBAT_RULES.creatureBudget, 180);
  assert.equal(SPECIES.length, 70); assert.equal(new Set(SPECIES.map(species => species.id)).size, 70);
  const sites = [];
  for (let x = 100; x < WORLD.width; x += 200) for (let y = 100; y < WORLD.height; y += 300) sites.push(seafloorDepth(x, y));
  for (const species of SPECIES) {
    assert.ok(species.minDepth >= 0 && species.maxDepth <= OCEAN_MAX_DEPTH && species.minDepth < species.maxDepth, species.id);
    assert.ok(species.sizeRange[0] > 0 && species.sizeRange[1] >= species.sizeRange[0]);
    assert.ok(species.source.startsWith('https://') && species.fact.length > 10);
    assert.ok(sites.some(floor => floor - 8 >= species.minDepth && (!species.benthic || floor - 8 <= species.maxDepth)), `${species.id}: terrain must contain a real habitat`);
  }
  for (const [id, min, max] of [['giant-squid', 500, 1000], ['sperm-whale', 0, 1400], ['blue-whale', 0, 250], ['hadal-snailfish', 6500, 8000], ['hadal-amphipod', 6800, 8000]] as const) {
    const entry = getSpecies(id)!;
    assert.deepEqual([depthToMeters(entry.minDepth), depthToMeters(entry.maxDepth)], [min, max]);
  }
  const trench = SPECIES.filter(species => species.minDepth <= metersToDepth(7000) && species.maxDepth >= metersToDepth(7000));
  assert.deepEqual(trench.map(species => species.id).sort(), ['hadal-amphipod', 'hadal-snailfish']);
  assert.ok(trench.every(species => species.kind !== 'whale' && species.sizeRange[1] < 50));
  assert.ok(SPECIES.some(species => species.rarity && species.sizeRange[1] >= 200 && species.maxDepth < metersToDepth(6500)));
});

test('QA expanded ocean: six explorers in distinct layers share one bounded ecosystem without nearby spawn pops', () => {
  for (const seed of [17, 81, 311]) {
    const sim = createSimulation('SHARED-BIOMES', false, seeded(seed));
    const positions = [[4000, 4000, 800], [11000, 4000, 1800], [18000, 4000, 4000], [13000, 16000, 5000], [22000, 16000, 6000], [27200, 10800, 8200]];
    const players = positions.map(([x, y, depth], index) => diver(sim, `explorer-${index}`, x, y, depth));
    let known = new Set([...sim.foods, ...sim.predators].map(creature => creature.id));
    const spawnedByLayer = new Set<string>();
    for (let step = 0; step < 400; step++) {
      quietTick(sim);
      const creatures = [...sim.foods, ...sim.predators];
      assert.ok(creatures.length <= 180); assert.equal(new Set(creatures.map(creature => creature.id)).size, creatures.length);
      for (const creature of creatures.filter(creature => creature.kind !== 'meat' && !known.has(creature.id))) {
        for (const player of players) assert.ok(distance(creature, player) >= ECOLOGY_RULES.nearRadius + creature.size - 1e-6, `${creature.species}: new animals cannot pop up near another explorer`);
        const nearest = [...players].sort((a, b) => distance(creature, a) - distance(creature, b))[0];
        spawnedByLayer.add(nearest.id);
        const species = getSpecies(creature.species)!;
        assert.ok(creature.depth! >= species.minDepth && creature.depth! <= species.maxDepth);
      }
      const rare = sim.foods.filter(food => food.kind !== 'meat' && getSpecies(food.species)?.rarity);
      assert.ok(rare.length <= 8);
      for (const species of SPECIES.filter(species => species.rarity)) assert.ok(rare.filter(food => food.species === species.id).length <= 2);
      known = new Set(creatures.map(creature => creature.id));
    }
    assert.equal(spawnedByLayer.size, players.length, 'every active explorer, including the last room member, gets local habitat encounters');
    for (const player of players) assert.ok([...sim.foods, ...sim.predators].filter(creature => distance(creature, player) < 1950).length >= 6, `${player.id}: population budget must not starve a layer`);
  }
});

test('QA expanded ocean: full-budget streaming preserves nearby animals, a genuinely wounded distant prey and earned meat', () => {
  const sim = createSimulation('PRESERVE-ENCOUNTERS', false, seeded(72));
  const explorer = diver(sim, 'explorer', 12000, 11000, 1800);
  const hunter = diver(sim, 'hunter', 30000, 18000, 1800);
  Object.assign(hunter, { stage: 1, food: STAGES[1].min, size: 22 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const meat = harvestMeat(sim, hunter, 'deep-shrimp', 'earned-meal', 8);
  const prey: Food = { id: 'real-wounded-prey', kind: 'squid', species: 'glass-squid', x: hunter.x + 40, y: hunter.y, depth: hunter.depth, size: 35, value: 8, angle: 0, hp: 80, maxHp: 80 };
  sim.foods.push(prey);
  sim.setInput(hunter.id, { x: 0, y: 0, dive: 0, boost: false, bite: true, biteTargetId: prey.id, heading: { x: 1, y: 0, depth: 0 } });
  for (let step = 0; prey.hp === 80 && step < 15; step++) quietTick(sim);
  assert.ok(prey.hp! < 80 && prey.hp! > 0); assert.ok(prey.lastHitAt !== undefined);
  const hp = prey.hp;
  sim.removePlayer(hunter.id);
  const nearby: Food = { id: 'existing-nearby', kind: 'squid', species: 'glass-squid', x: explorer.x + 400, y: explorer.y, depth: explorer.depth, size: 20, value: 8, angle: 0 };
  sim.foods.push(nearby);
  for (let index = sim.foods.length; index < COMBAT_RULES.creatureBudget; index++) sim.foods.push({ id: `recyclable-${index}`, kind: 'fish', species: 'sardine', x: 24000 + index, y: 19000, depth: 1000, size: 30, value: 5, angle: 0 });
  const initialIds = new Set(sim.foods.map(food => food.id));
  let generated = 0, previous = { ...nearby };
  for (let step = 0; step < 140; step++) {
    quietTick(sim);
    assert.ok(sim.foods.includes(prey) && sim.foods.includes(meat) && sim.foods.includes(nearby));
    assert.equal(prey.hp, hp, 'streaming cannot replace a damaged individual with a healed copy');
    assert.ok(distance(previous, nearby) <= 12 * dt + 1e-7, 'an existing nearby animal keeps its natural continuous movement');
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
    previous = { ...nearby };
    generated = [...sim.foods, ...sim.predators].filter(creature => !initialIds.has(creature.id)).length;
  }
  assert.ok(generated >= 4, 'the preservation checks ran while full-budget recycling actually created new encounters');
});

test('QA expanded ocean: deep eligible rare encounters are more frequent, while hadal encounters never spawn whales', t => {
  const totals = { surface: 0, twilight: 0, hadal: 0 };
  for (const [layer, depth] of [['surface', 260], ['twilight', 1800], ['hadal', 8200]] as const) {
    for (let seed = 1; seed <= 24; seed++) {
      const sim = createSimulation('RARE-LAYERS', false, seeded(seed));
      diver(sim, 'watcher', layer === 'hadal' ? 27200 : 15000, 10800, depth);
      sim.foods.length = sim.predators.length = 0;
      const observed = new Set<string>();
      for (let step = 0; step < 96; step++) {
        quietTick(sim, .25);
        for (const creature of [...sim.foods, ...sim.predators]) {
          const species = getSpecies(creature.species)!;
          if (species.rarity) observed.add(creature.id);
          if (layer === 'hadal') {
            assert.notEqual(creature.kind, 'whale');
            assert.ok(species.minDepth >= metersToDepth(6500), `${species.id}: no shallow animal should be generated at a hadal explorer`);
          }
        }
      }
      totals[layer] += observed.size;
      assert.ok(sim.foods.length + sim.predators.length > 0, `${layer}: the layer has actual living encounters`);
    }
  }
  assert.equal(totals.hadal, 0);
  assert.ok(totals.twilight > totals.surface * 1.25, `seeded encounter comparison: ${JSON.stringify(totals)}`);
  t.diagnostic(JSON.stringify({ seedsPerLayer: 24, secondsPerWorld: 24, rareEncounters: totals }));
});

test('QA expanded ocean: an actually bitten dumbo octopus escapes without inventing a reef-octopus ink sac', () => {
  const sim = createSimulation('DUMBO-NO-INK', false, seeded(151));
  const player = diver(sim, 'hunter', 15000, 10000, 4000);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const dumbo: Food = { id: 'dumbo', kind: 'octopus', species: 'dumbo-octopus', x: player.x + 45, y: player.y, depth: player.depth, size: 40, value: 12, hp: 80, maxHp: 80, angle: 0 };
  sim.foods.push(dumbo);
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: true, biteTargetId: dumbo.id, heading: { x: 1, y: 0, depth: 0 } });
  quietTick(sim); assert.equal(player.lastAttack?.targetId, dumbo.id); assert.ok(dumbo.hp! < 80);
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: false });
  const start = { ...dumbo };
  for (let step = 0; step < 100; step++) { quietTick(sim); assert.equal(sim.inkClouds.filter(cloud => cloud.sourceId === dumbo.id).length, 0); }
  assert.ok(distance(start, dumbo) > 10); assert.ok(sim.foods.includes(dumbo));
});

test('QA expanded ocean: a newborn can hold bite near a whale body without needing to swim to its distant center', () => {
  const sim = createSimulation('LARGE-BODY-HUNT', false, seeded(117));
  const player = sim.addPlayer('body-hunter', '小魚', '#8cdbcf');
  Object.assign(player, { x: 12000, y: 10000, depth: 260, angle: 0, pitch: 0, invulnerable: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const whale: Food = { id: 'body-whale', kind: 'whale', species: 'blue-whale', x: player.x + 500, y: player.y, depth: player.depth, size: 320, value: 50, hp: 960, maxHp: 960, angle: 0 };
  sim.foods.push(whale);
  const controls = new SwimControls(), assist = new HuntAssist(); controls.press('KeyF');
  let state = structuredClone(sim.snapshot());
  for (let step = 0; whale.hp === 960 && step < 120; step++) {
    if (step % 2 === 0) state = structuredClone(sim.snapshot());
    const input = assist.update(state.players.find(fish => fish.id === player.id)!, state, controls.step(dt), controls.getHuntIntent(), dt);
    if (input.steering) controls.adoptHeading(input.input.heading);
    sim.setInput(player.id, input.input); quietTick(sim);
  }
  assert.equal(player.lastAttack?.targetId, whale.id); assert.equal(player.lastAttack?.kind, 'hit');
  assert.equal(player.lastAttack?.damage, 10); assert.equal(whale.hp, 950);
  assert.ok(distance(player, whale) > 240, 'the server approved a real body contact beyond the old center-based pursuit limit');
  assert.equal(player.food, 0); assert.deepEqual(player.recentMeals, []);
});

test('QA expanded ocean: a real whale dive cycle keeps its animated tail above sloping terrain without corrective teleports', () => {
  const sim = createSimulation('WHALE-SLOPE', false, () => .5);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const whale: Food = { id: 'sloping-whale', kind: 'whale', species: 'sperm-whale', x: 9000, y: 16000, depth: 2400, size: 300, value: 45, angle: Math.PI };
  sim.foods.push(whale);
  const group = new THREE.Group(), renderer = new MarineSpeciesRenderer(group), matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  const phases = new Set<string>();
  for (let step = 0; step <= 600; step++) {
    const before = { ...whale };
    if (step) quietTick(sim, .25);
    assert.ok(Math.abs(whale.depth! - before.depth!) <= 90 * .25 + 1e-7, 'terrain avoidance cannot snap a whale vertically');
    assert.ok(Math.hypot(whale.x - before.x, whale.y - before.y) <= 42 * .25 + 1e-7, 'terrain avoidance cannot relocate a whale horizontally');
    if (whale.diveState) phases.add(whale.diveState.phase);
    // Inspect the authoritative pose, without interpolation hiding a bad physics frame.
    renderer.clear(); renderer.update([whale], sim.time, .25);
    for (const mesh of group.children) {
      if (!(mesh instanceof THREE.InstancedMesh) || mesh.count === 0) continue;
      mesh.getMatrixAt(0, matrix);
      const vertices = mesh.geometry.getAttribute('position');
      for (let vertex = 0; vertex < vertices.count; vertex++) {
        point.fromBufferAttribute(vertices, vertex).applyMatrix4(matrix);
        const floorHeight = 700 - seafloorDepth(point.x + WORLD.width / 2, point.z + WORLD.height / 2);
        assert.ok(point.y >= floorHeight - 1e-5, `at ${sim.time}s (${whale.diveState?.phase}), the actual whale mesh penetrates the slope by ${floorHeight - point.y}`);
      }
    }
  }
  for (const phase of ['foraging', 'ascending', 'breathing', 'descending']) assert.ok(phases.has(phase));
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
  group.traverse(mesh => {
    if (mesh instanceof THREE.Mesh) { geometries.add(mesh.geometry); for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material); }
    if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
  });
  geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose());
});
