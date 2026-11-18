import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import type { Food, Predator } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
function quietOcean(species = 'sea-bass') {
  const sim = createSimulation('ESCAPEQA', false, () => .5);
  const player = sim.addPlayer('escape-fish', '逃生魚', '#f6bf64', species);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  Object.assign(player, { x: 1600, y: 1100, depth: 260 });
  return { sim, player };
}

test('QA escape: exhausting a real sprint cannot pulse back on while held, but releasing and recovering permits another sprint', () => {
  for (const species of ['sea-bass', 'barracuda']) {
    const { sim, player } = quietOcean(species);
    let exhausted = false;
    for (let i = 0; i < 100; i++) {
      sim.hazards.length = 0;
      sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(dt);
      if (player.stamina <= 4) { exhausted = true; break; }
    }
    assert.equal(exhausted, true, 'ordinary sprinting must reach the exhaustion threshold');
    sim.setInput(player.id, { x: 1, y: 0, boost: false }); sim.step(dt);
    assert.ok(player.stamina < 20, 'releasing before enough stamina has recovered must not remove fatigue');
    for (let i = 0; i < 80; i++) {
      sim.hazards.length = 0;
      sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(dt);
      assert.equal(player.boosting, false, 'holding an exhausted sprint must not repeatedly restart it');
    }
    assert.ok(player.stamina >= 20, 'the fatigued fish can recover stamina while swimming');
    sim.setInput(player.id, { x: 1, y: 0, boost: false }); sim.step(dt);
    const recovered = player.stamina;
    sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(dt);
    assert.equal(player.boosting, true);
    assert.ok(player.stamina < recovered, 'the new sprint pays stamina normally');
  }
});

function octopusEncounter() {
  const { sim, player } = quietOcean();
  Object.assign(player, { x: 500, depth: playerSeafloorLimit(500, 1100, player.size), invulnerable: 0 });
  const octopus: Food = { id: 'escape-octopus', kind: 'octopus', species: 'reef-octopus', x: 560, y: 1100, depth: seafloorDepth(560, 1100) - 8, size: 36, value: 7, angle: 0 };
  sim.foods.push(octopus); sim.step(dt);
  assert.equal(octopus.behavior?.state, 'fleeing');
  assert.equal(sim.inkClouds.length, 1, 'ordinary proximity causes the real octopus to jet and emit ink');
  return { sim, player, octopus, cloud: sim.inkClouds[0] };
}

test('QA escape: a real octopus cloud breaks distant pursuit, expands, expires, and then permits pursuit again', () => {
  const { sim, player, cloud } = octopusEncounter();
  const initialRadius = cloud.radius;
  for (let i = 0; i < 14; i++) sim.step(dt);
  assert.ok(cloud.radius > initialRadius); assert.equal(cloud.radius, 120);
  sim.foods.length = 0; // The already-emitted cloud has its own lifetime, independent of the source animal.
  Object.assign(player, { x: cloud.x - 135, y: cloud.y, depth: Math.min(cloud.depth, playerSeafloorLimit(cloud.x - 135, cloud.y, player.size)) });
  const shark: Predator = { id: 'ink-shark', kind: 'shark', species: 'shark', x: cloud.x + 160, y: cloud.y, depth: cloud.depth, size: 58, angle: Math.PI };
  sim.predators.push(shark);
  const start = { x: shark.x, y: shark.y, depth: shark.depth };
  sim.step(dt);
  const concealedSpeed = Math.hypot(shark.x - start.x, shark.y - start.y) / dt;
  assert.ok(Math.abs(concealedSpeed - 75) < 1e-7, 'the distant shark patrols instead of continuing full-speed pursuit through ink');
  assert.equal(player.hp, 100);
  sim.predators.length = 0;
  while (sim.time < 5.15) { sim.hazards.length = 0; sim.step(dt); }
  assert.equal(sim.inkClouds.length, 0);
  Object.assign(shark, start); sim.predators.push(shark);
  sim.step(dt);
  assert.ok(Math.abs(Math.hypot(shark.x - start.x, shark.y - start.y) / dt - 161) < 1e-7, 'expired ink cannot leave permanent invisibility');
});

test('QA escape: ink at another depth does not hide a fish and ink at contact distance does not prevent damage', () => {
  for (const close of [false, true]) {
    const { sim, player, cloud } = octopusEncounter();
    for (let i = 0; i < 14; i++) sim.step(dt);
    sim.foods.length = 0;
    const depth = cloud.depth - (close ? 0 : 180);
    Object.assign(player, { x: cloud.x - (close ? 0 : 135), y: cloud.y, depth, invulnerable: 0 });
    const shark: Predator = { id: 'layer-shark', kind: 'shark', species: 'shark', x: close ? player.x + 40 : cloud.x + 160, y: player.y, depth, size: 58, angle: Math.PI };
    sim.predators.push(shark);
    const before = { x: shark.x, y: shark.y };
    sim.step(dt);
    assert.ok(Math.abs(Math.hypot(shark.x - before.x, shark.y - before.y) / dt - 161) < 1e-7);
    assert.equal(player.hp, close ? 66 : 100, 'a cloud is concealment, not immunity to a nearby predator');
    assert.ok(sim.inkClouds.length > 0);
  }
});

test('QA escape: actual bites cannot restart an octopus jet or recovery, and repeated escapes respect the ink cooldown', () => {
  const { sim, player, octopus, cloud } = octopusEncounter();
  const bornAt = sim.time, hitIds = new Set<number>();
  for (let i = 0; i < 155; i++) {
    sim.hazards.length = 0;
    const distance = Math.hypot(octopus.x - player.x, octopus.y - player.y, octopus.depth! - player.depth!);
    sim.setInput(player.id, aimAt(player, octopus, distance > 35, sim.time - bornAt >= .5 && hitIds.size < 2));
    sim.step(dt);
    if (player.lastAttack?.kind === 'hit' && player.lastAttack.targetId === octopus.id) hitIds.add(player.lastAttack.id);
    const age = sim.time - bornAt;
    if (age >= .9 && age < 3.7) assert.equal(octopus.behavior?.state, 'recovering', 'being hit during jet or recovery cannot reset the escape timer');
    assert.ok(sim.inkClouds.every(active => active.id === cloud.id), 'repeated close encounters before eight seconds cannot emit another cloud');
  }
  assert.equal(hitIds.size, 2, 'the test includes two real damaging bites at different phases');
  assert.ok((octopus.hp ?? 0) > 0);
  assert.equal(sim.inkClouds.length, 0, 'the original cloud expires even while the animal keeps escaping');
});

test('QA escape: real death and respawn clear the ordinary sprint fatigue state', () => {
  const { sim, player } = quietOcean();
  for (let i = 0; !player.boostExhausted && i < 100; i++) {
    sim.hazards.length = 0;
    sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(dt);
  }
  assert.equal(player.boostExhausted, true);
  player.hp = 1; player.invulnerable = 0;
  sim.hazards.length = 0;
  sim.predators.push({ id: 'fatigue-shark', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
  sim.step(dt); assert.equal(player.alive, false);
  const reborn = sim.respawn(player.id)!;
  assert.equal(reborn.boostExhausted, false); assert.equal(reborn.stamina, 100);
  sim.setInput(reborn.id, { x: 1, y: 0, boost: true }); sim.step(dt);
  assert.equal(reborn.boosting, true);
});
