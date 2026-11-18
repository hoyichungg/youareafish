import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, creatureSeafloorLimit, type OceanSimulation } from '../server/simulation.ts';
import { SPECIES, OCEAN_MAX_DEPTH, getSpecies, playerSeafloorLimit, seafloorDepth, type Species } from '../shared/ecology.ts';
import { STAGES, WORLD, type Food, type Player, type Predator, type Vec } from '../shared/types.ts';
import { getEscapeSizeMultiplier, getInjuryResponseProfile } from '../shared/injury-response.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const neutral = { x: 0, y: 0, dive: 0, boost: false, bite: false };
const point = (value: Vec) => ({ x: value.x, y: value.y, depth: value.depth ?? 260 });
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 260) - (b.depth ?? 260));
const angleDifference = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const divePhase = (prey: Food) => prey.diveState?.phase;
const movementBound = (prey: Food | Predator) => {
  const profile = getInjuryResponseProfile(prey);
  const vertical = getSpecies(prey.species)?.locomotion === 'dive-cycle' ? 90 : profile.verticalSpeed;
  return Math.hypot(profile.escapeSpeed * getEscapeSizeMultiplier(prey), vertical);
};

function encounter(speciesId = 'whale-shark', options: { x?: number; y?: number; depth?: number; angle?: number; attackerAngle?: number; size?: number } = {}) {
  const sim = createSimulation('INJURYQA', false, () => .99);
  const player = sim.addPlayer('small-attacker', '幼魚', '#8cdbcf');
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  const species = getSpecies(speciesId)!, size = options.size ?? species.sizeRange[1];
  const angle = options.attackerAngle ?? Math.PI;
  const prey: Food = { id: `injured-${speciesId}`, species: species.id, kind: species.kind, value: species.value, size,
    x: options.x ?? 6300, y: options.y ?? 5000, depth: options.depth ?? 500, angle: options.angle ?? 0, pitch: 0 };
  Object.assign(player, { x: prey.x + Math.cos(angle) * (size + 30), y: prey.y + Math.sin(angle) * (size + 30), depth: prey.depth, invulnerable: 0 });
  sim.foods.push(prey);
  return { sim, player, prey, species };
}
function advance(sim: OceanSimulation) {
  sim.hazards.length = 0; sim.seagulls.length = 0;
  sim.step(dt);
}
function wound(sim: OceanSimulation, player: Player, prey: Food) {
  sim.setInput(player.id, { ...aimAt(player, prey, false), biteTargetId: prey.id }); advance(sim);
  assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, prey.id);
  assert.equal(player.lastAttack?.damage, 10, 'a real newborn-sized fish can provoke a much larger animal');
  assert.ok(prey.hp! > 0 && prey.hp! < prey.maxHp!);
  sim.setInput(player.id, neutral);
}

test('QA injury: a real small-fish bite produces distinct bounded whale-shark and sunfish escape bursts', () => {
  const peak = new Map<string, number>();
  for (const id of ['whale-shark', 'ocean-sunfish']) {
    const control = encounter(id), injured = encounter(id);
    wound(injured.sim, injured.player, injured.prey);
    advance(control.sim);
    const injuredStart = point(injured.prey), controlStart = point(control.prey);
    const hp = injured.prey.hp, speeds: number[] = [];
    for (let step = 0; step < 180; step++) {
      const before = point(injured.prey);
      advance(injured.sim); advance(control.sim);
      const speed = distance(before, injured.prey) / dt; speeds.push(speed);
      assert.ok(Number.isFinite(speed) && speed <= movementBound(injured.prey) + 1e-7, 'a size-scaled burst still has finite actual movement, not a teleport');
      assert.equal(injured.prey.hp, hp, 'one initial bite is the only damage in this encounter');
      assert.equal(injured.player.hp, 100, 'these two species escape rather than inventing contact retaliation');
      if (step === 29) {
        assert.equal(injured.prey.behavior?.state, 'fleeing', 'the wounded reaction survives the old 1.2-second reset');
        assert.ok(distance(injuredStart, injured.prey) > distance(controlStart, control.prey) + 30, `${id} really gains displacement over its unbitten counterpart`);
      }
    }
    peak.set(id, Math.max(...speeds));
    assert.ok(speeds[0] < Math.max(...speeds) * .9, 'the animal accelerates into its escape instead of instantly appearing at full speed');
    assert.ok(speeds.slice(-20).every(speed => speed < 80), 'the burst ends and does not remain a permanent speed buff');
    assert.notEqual(injured.prey.behavior?.state, 'attacking');
  }
  assert.ok(peak.get('whale-shark')! >= 250);
  assert.ok(peak.get('ocean-sunfish')! >= 85 && peak.get('ocean-sunfish')! <= 120);
  assert.ok(peak.get('whale-shark')! > peak.get('ocean-sunfish')! * 2);
});

test('QA injury: an attacked whale shark opens distance from ordinary pursuit and reverses heading without a snap', () => {
  const pursuit = encounter(); wound(pursuit.sim, pursuit.player, pursuit.prey);
  const startDistance = distance(pursuit.player, pursuit.prey), initialHp = pursuit.prey.hp;
  for (let step = 0; step < 76; step++) {
    const before = point(pursuit.player);
    pursuit.sim.setInput(pursuit.player.id, aimAt(pursuit.player, pursuit.prey, true, false)); advance(pursuit.sim);
    assert.ok(distance(before, pursuit.player) <= 190 * dt + 1e-7, 'the comparison pursuer uses ordinary nonboosted movement');
  }
  assert.ok(distance(pursuit.player, pursuit.prey) > startDistance + 60, 'the burst can escape ordinary forward pursuit');
  assert.equal(pursuit.prey.hp, initialHp);
  const turning = encounter('whale-shark', { angle: Math.PI }); wound(turning.sim, turning.player, turning.prey);
  const beforeTurn = turning.prey.angle!;
  let totalTurn = 0;
  for (let step = 0; step < 70; step++) {
    const oldAngle = turning.prey.angle!;
    advance(turning.sim);
    const change = angleDifference(turning.prey.angle!, oldAngle); totalTurn += change;
    assert.ok(change <= .2, 'a long animal does not instantaneously turn 180 degrees after being bitten');
  }
  assert.ok(totalTurn > 1.5 && angleDifference(turning.prey.angle!, beforeTurn) > 1.5, 'bounded turning still produces an actual escape turn');
});

test('QA injury: repeated lawful bites at the original wall and all four corners do not pin a whale shark in clamp jitter', () => {
  const cornerSize = getSpecies('whale-shark')!.sizeRange[0], margin = cornerSize + 1;
  const sites = [
    { x: WORLD.width - 231, y: 5000, angle: 0, attackerAngle: Math.PI, size: 230 },
    { x: margin, y: margin, angle: -Math.PI * .75, attackerAngle: Math.PI * .25 },
    { x: WORLD.width - margin, y: margin, angle: -Math.PI * .25, attackerAngle: Math.PI * .75 },
    { x: margin, y: WORLD.height - margin, angle: Math.PI * .75, attackerAngle: -Math.PI * .25 },
    { x: WORLD.width - margin, y: WORLD.height - margin, angle: Math.PI * .25, attackerAngle: -Math.PI * .75 },
  ];
  for (const site of sites) {
    const size = 'size' in site ? site.size! : cornerSize;
    const scene = encounter('whale-shark', { ...site, size, depth: 105 });
    assert.ok(scene.prey.depth! <= creatureSeafloorLimit(scene.species, size, scene.prey.x, scene.prey.y), 'the edge encounter starts inside a habitat that fits the complete animal');
    wound(scene.sim, scene.player, scene.prey);
    const start = point(scene.prey); let longestStill = 0, stillTicks = 0, path = 0;
    for (let step = 0; step < 120; step++) {
      const before = point(scene.prey);
      scene.sim.setInput(scene.player.id, { ...aimAt(scene.player, scene.prey, false), biteTargetId: scene.prey.id }); advance(scene.sim);
      const travel = distance(before, scene.prey); path += travel;
      stillTicks = travel < 1e-5 ? stillTicks + 1 : 0; longestStill = Math.max(longestStill, stillTicks);
      assert.ok(travel <= movementBound(scene.prey) * dt + 1e-7);
      assert.ok(scene.prey.x >= size && scene.prey.x <= WORLD.width - size && scene.prey.y >= size && scene.prey.y <= WORLD.height - size);
      assert.ok(Number.isFinite(scene.prey.angle) && scene.prey.depth! <= creatureSeafloorLimit(scene.species, size, scene.prey.x, scene.prey.y) + 1e-7);
    }
    assert.ok(path > 200 && distance(start, scene.prey) > 150, `escape must make real progress at ${JSON.stringify(site)}`);
    assert.ok(longestStill < 30, 'the animal cannot stay motionless against a boundary for 1.5 seconds while still trying to flee');
    assert.ok(scene.prey.hp! > 0, 'this measures evasion, not replacement of the original animal after death');
  }
});

test('QA injury: attacker death or departure clears ownership while the animal completes finite escape movement', () => {
  for (const ending of ['death', 'disconnect'] as const) {
    const scene = encounter(); wound(scene.sim, scene.player, scene.prey);
    assert.equal(scene.prey.behavior?.targetId, scene.player.id);
    if (ending === 'disconnect') scene.sim.removePlayer(scene.player.id);
    else {
      scene.player.hp = 1;
      scene.sim.predators.push({ id: 'fatal-attacker', kind: 'shark', species: 'shark', x: scene.player.x + 1, y: scene.player.y, depth: scene.player.depth, size: 58, angle: Math.PI });
      advance(scene.sim); assert.equal(scene.player.alive, false);
    }
    const start = point(scene.prey);
    for (let step = 0; step < 180; step++) {
      const before = point(scene.prey); advance(scene.sim);
      if (step >= 1) assert.equal(scene.prey.behavior?.targetId, null);
      assert.ok(distance(before, scene.prey) <= movementBound(scene.prey) * dt + 1e-7);
      assert.ok(Number.isFinite(scene.prey.angle));
    }
    assert.ok(distance(start, scene.prey) > 100); assert.equal(scene.prey.behavior?.state, 'idle');
    assert.ok(scene.sim.foods.includes(scene.prey));
  }
});

test('QA injury: a real bite during a whale ascent preserves breathing, legal seabed clearance and continuous motion', () => {
  const scene = encounter('blue-whale', { x: 12000, y: 10000, depth: 300 });
  scene.prey.diveState = { phase: 'foraging', remaining: .1, targetDepth: 300 };
  for (let step = 0; divePhase(scene.prey) !== 'ascending' && step < 10; step++) advance(scene.sim);
  assert.equal(divePhase(scene.prey), 'ascending');
  wound(scene.sim, scene.player, scene.prey);
  const phases = new Set<string>();
  for (let step = 0; step < 650; step++) {
    const previous = point(scene.prey); advance(scene.sim);
    phases.add(scene.prey.diveState!.phase);
    assert.ok(Math.abs(scene.prey.depth! - previous.depth) <= 90 * dt + 1e-7);
    assert.ok(Math.hypot(scene.prey.x - previous.x, scene.prey.y - previous.y) <= movementBound(scene.prey) * dt + 1e-7);
    assert.ok(scene.prey.depth! <= creatureSeafloorLimit(scene.species, scene.prey.size, scene.prey.x, scene.prey.y) + 1e-7);
    assert.ok(Number.isFinite(scene.prey.pitch));
  }
  assert.ok(phases.has('breathing') && phases.has('descending') && phases.has('foraging'));
  assert.equal(scene.player.hp, 100); assert.ok(scene.prey.hp! > 0);
});

test('QA injury: an injured large fish near an uphill seabed escapes without being clamped upward or stuck', () => {
  for (const id of ['whale-shark', 'ocean-sunfish']) {
    const scene = encounter(id, { x: 3000, y: 5000, angle: Math.PI, attackerAngle: 0 });
    const limit = creatureSeafloorLimit(scene.species, scene.prey.size, scene.prey.x, scene.prey.y);
    scene.prey.depth = Math.min(600, limit - 12); scene.player.depth = scene.prey.depth;
    wound(scene.sim, scene.player, scene.prey);
    const start = point(scene.prey); let path = 0;
    for (let step = 0; step < 140; step++) {
      const previous = point(scene.prey); advance(scene.sim);
      const travel = distance(previous, scene.prey); path += travel;
      assert.ok(travel <= movementBound(scene.prey) * dt + 1e-7, 'terrain handling cannot move the fish beyond its size-scaled maximum burst');
      assert.ok(Math.abs(scene.prey.depth! - previous.depth) <= 70 * dt + 1e-7, 'terrain clearance must not be repaired by an instantaneous vertical clamp');
      assert.ok(scene.prey.depth! <= creatureSeafloorLimit(scene.species, scene.prey.size, scene.prey.x, scene.prey.y) + 1e-7);
      assert.ok(scene.prey.depth! >= scene.species.minDepth && scene.prey.depth! <= scene.species.maxDepth);
    }
    assert.ok(path > 150 && distance(start, scene.prey) > 100, `${id} must choose a usable route instead of remaining at the obstructed point; path=${path}, displacement=${distance(start, scene.prey)}, final=${JSON.stringify(point(scene.prey))}`);
  }
});

function legalReactionSite(species: Species) {
  const size = species.sizeRange[1], candidates: Array<Vec & { depth: number; flatness: number }> = [];
  for (let x = 600; x < WORLD.width - 600; x += 600) for (let y = 600; y < WORLD.height - 600; y += 600) {
    const floor = creatureSeafloorLimit(species, size, x, y);
    const depth = species.benthic ? seafloorDepth(x, y) - 8 : Math.max(40, species.minDepth + Math.min(100, (species.maxDepth - species.minDepth) / 5));
    if (depth < species.minDepth || depth > species.maxDepth || depth > Math.min(floor, OCEAN_MAX_DEPTH - 50)) continue;
    const flatness = Math.abs(seafloorDepth(x - 50, y) - seafloorDepth(x + 50, y)) + Math.abs(seafloorDepth(x, y - 50) - seafloorDepth(x, y + 50));
    candidates.push({ x, y, depth, flatness });
  }
  candidates.sort((a, b) => a.depth - b.depth || a.flatness - b.flatness);
  assert.ok(candidates.length, `${species.id} needs a lawful reachable encounter site`);
  // Use a flat reachable seafloor rather than trying to force a large player down a steep habitat boundary.
  return species.benthic ? candidates.sort((a, b) => a.flatness - b.flatness)[0] : candidates[0];
}

test('QA injury: every catalog taxon receives a real legal bite, with surviving animals reacting and natural one-hit prey yielding unique meat', t => {
  const reacted: string[] = [], defeated: string[] = [], failures: string[] = [];
  for (const species of SPECIES) {
    try {
      const site = legalReactionSite(species), sim = createSimulation(`ALL-${species.id}`, false, () => .99);
      const player = sim.addPlayer('catalog-attacker', '反應驗證', '#8cdbcf', 'mackerel');
      sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
      const stage = 0; // Small fish may now reach every lawful habitat without a growth prerequisite.
      Object.assign(player, { x: site.x - species.sizeRange[1] - 30, y: site.y, depth: site.depth, stage, food: STAGES[stage].min, size: STAGES[stage].size, invulnerable: 100 });
      player.depth = Math.min(player.depth!, playerSeafloorLimit(player.x, player.y, player.size));
      const base = { id: `live-${species.id}`, species: species.id, x: site.x, y: site.y, depth: site.depth, size: species.sizeRange[1], angle: 0 };
      const creature: Food | Predator = species.predator ? { ...base, kind: species.predator } : { ...base, kind: species.kind, value: species.value };
      if (species.predator) sim.predators.push(creature as Predator); else sim.foods.push(creature as Food);
      assert.ok(site.depth <= creatureSeafloorLimit(species, creature.size, site.x, site.y));
      const initialFood = player.food;
      sim.setInput(player.id, { ...aimAt(player, creature, false), ...(species.benthic ? { heading: { x: 1, y: 0, depth: 0 } } : {}), biteTargetId: creature.id }); advance(sim);
      assert.equal(player.lastAttack?.targetId, creature.id, `${species.id} must be reached by a normal bite from a legal player depth: fish=${JSON.stringify(point(player))}, stage=${stage}, prey=${JSON.stringify(point(creature))}, pitch=${player.pitch}`);
      assert.ok(player.lastAttack!.damage! > 0);
      sim.setInput(player.id, neutral);
      if (player.lastAttack!.kind === 'kill') {
        defeated.push(species.id);
        assert.ok(!sim.foods.some(food => food.id === creature.id) && !sim.predators.some(predator => predator.id === creature.id));
        const meat = sim.foods.filter(food => food.sourceId === creature.id);
        assert.equal(meat.length + (player.food > initialFood ? 1 : 0), 1, `${species.id} gives exactly one genuine meat drop or its already-collected meal`);
        continue;
      }
      reacted.push(species.id);
      const states = new Set<string>(), start = point(creature), hp = creature.hp;
      let path = 0;
      for (let step = 0; step < 60; step++) {
        const before = point(creature); advance(sim);
        if (creature.behavior) states.add(creature.behavior.state);
        path += distance(before, creature);
        assert.ok(distance(before, creature) <= movementBound(creature) * dt + 1e-6, `${species.id} moves continuously within its actual size-scaled speed and vertical limit`);
        assert.equal(creature.hp, hp, `${species.id} received only the initial actual bite`);
        assert.ok(Number.isFinite(creature.angle) && Number.isFinite(creature.depth));
        assert.ok(creature.depth! >= species.minDepth - 1e-6 && creature.depth! <= species.maxDepth + 1e-6);
        assert.ok(creature.depth! <= creatureSeafloorLimit(species, creature.size, creature.x, creature.y) + 1e-6, `${species.id} retains lawful floor clearance`);
      }
      assert.ok(states.has('fleeing') || states.has('warning') || states.has('attacking') || states.has('recovering'), `${species.id} must not reset immediately to idle after its real injury`);
      assert.ok(path > .5 && distance(start, creature) > .1, `${species.id} must actually flee, crawl, pulse or defend rather than merely change a status label`);
      if (['bat-star', 'sea-urchin', 'sea-cucumber', 'sea-pig'].includes(species.id)) assert.ok(path < 20, `${species.id} remains a slow bottom animal`);
      if (['vampire-squid', 'dumbo-octopus', 'bigfin-squid', 'chambered-nautilus'].includes(species.id)) assert.equal(sim.inkClouds.some(cloud => cloud.sourceId === creature.id), false);
      if(species.id==='chambered-nautilus')assert.equal('tentacleAttack' in creature&&!!creature.tentacleAttack,false,'a nautilus does not acquire squid feeding tentacles');
    } catch (error) { failures.push(`${species.id}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  t.diagnostic(`real surviving injury responses: ${reacted.length}; natural one-hit defeats: ${defeated.length} (${defeated.join(', ')})`);
  assert.deepEqual(failures, []);
  assert.equal(reacted.length + defeated.length, SPECIES.length);
});
