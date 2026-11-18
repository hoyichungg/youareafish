import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { advanceOceanCurrent, getPlayerCurrent, type OceanCurrentField } from '../shared/ocean-current.ts';
import { PALETTE, STAGES, type Player } from '../shared/types.ts';

function ocean() {
  let seed = 17;
  const sim = createSimulation('FLOW', false, () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  sim.event.remaining = sim.weather.remaining = 1000;
  return sim;
}

// Keep these movement measurements independent of animal, gear and feeding collisions.
function step(sim: OceanSimulation, dt = .05) {
  sim.foods.length = sim.predators.length = sim.hazards.length = 0;
  sim.boats.length = sim.castaways.length = sim.seagulls.length = 0;
  sim.step(dt);
}

function fish(sim: OceanSimulation, id: string, species = 'grouper', stage = 4): Player {
  const player = sim.addPlayer(id, id, PALETTE[0], species);
  Object.assign(player, { x: 12000, y: 6000, depth: 260, stage, food: STAGES[stage].min, size: STAGES[stage].size * (species === 'grouper' ? 1.4 : 1), invulnerable: 1000 });
  return player;
}

test('calm water preserves exact normal and boost movement for a small fish and the slowest adult', () => {
  for (const [species, stage, speed] of [['sea-bass', 0, 190], ['grouper', 4, 129.56]] as const) {
    for (const boost of [false, true]) {
      const sim = ocean(), player = fish(sim, 'fish', species, stage);
      sim.setInput(player.id, { x: 1, y: 0, boost });
      step(sim, .2);
      assert.ok(Math.abs(player.x - 12000 - speed * (boost ? 1.85 : 1) * .2) < 1e-9);
      assert.equal(player.y, 6000);
      assert.equal(player.depth, 260);
    }
  }
});

test('combined current and storm permit normal upstream swimming, with small lateral and idle drift', () => {
  const sim = ocean();
  sim.event = { ...sim.event, kind: 'current', direction: { x: 1, y: 0 } };
  sim.weather = { kind: 'storm', remaining: 1000, intensity: 1, direction: { x: 1, y: 0 } };
  const upstream = fish(sim, 'upstream'), cross = fish(sim, 'cross'), idle = fish(sim, 'idle');
  // Exercise both near-surface and deeper water with the actual room-level field fully established.
  upstream.depth = idle.depth = 20;
  for (let i = 0; i < 120; i++) step(sim);
  for (const [index, player] of [upstream, cross, idle].entries()) { player.x = 12000; player.y = 6000 + index * 300; }
  for (let i = 0; i < 100; i++) {
    sim.setInput(upstream.id, { x: -1, y: 0, boost: false });
    sim.setInput(cross.id, { x: 0, y: 1, boost: false });
    sim.setInput(idle.id, { x: 0, y: 0, boost: false, heading: { x: Math.cos(i * .07), y: Math.sin(i * .07) } });
    step(sim);
  }
  const calmDistance = 129.56 * 5;
  assert.ok(12000 - upstream.x > calmDistance * .85, 'ordinary swimming must overcome the combined flow without boosting');
  assert.ok(Math.abs(cross.y - 6300 - calmDistance) < 1e-8);
  assert.ok(cross.x - 12000 > 0 && cross.x - 12000 < calmDistance * .08);
  assert.ok(idle.x - 12000 > 0 && idle.x - 12000 < calmDistance * .1);
  assert.ok(Math.abs(idle.y - 6600) < 1e-8, 'turning in place does not create directed swimming');
  for (const player of [upstream, cross, idle]) { assert.equal(player.stamina, 100); assert.equal(player.boosting, false); assert.equal(player.hp, 100); }
});

test('room flow starts, changes direction and stops smoothly at different simulation step sizes', () => {
  const empty = (): OceanCurrentField => ({ event: { x: 0, y: 0 }, wind: { x: 0, y: 0 } });
  const current = { kind: 'current' as const, direction: { x: 1, y: 0 } };
  const storm = { intensity: 1, direction: { x: 1, y: 0 } };
  const first = advanceOceanCurrent(empty(), current, storm, .05);
  assert.ok(first.event.x + first.wind.x > 0 && first.event.x + first.wind.x < 4, 'starting an event must not instantly apply its full force');
  let small = empty(), large = empty();
  for (let i = 0; i < 20; i++) small = advanceOceanCurrent(small, current, storm, .05);
  for (let i = 0; i < 4; i++) large = advanceOceanCurrent(large, current, storm, .25);
  assert.ok(Math.abs(small.event.x - large.event.x) < 1e-10);
  assert.ok(Math.abs(small.wind.x - large.wind.x) < 1e-10);
  let reversed = advanceOceanCurrent(small, { ...current, direction: { x: -1, y: 0 } }, { ...storm, direction: { x: -1, y: 0 } }, .05);
  assert.ok(reversed.event.x > 0 && reversed.wind.x > 0, 'changing direction must cross through zero instead of instantly reversing');
  for (let i = 0; i < 40; i++) reversed = advanceOceanCurrent(reversed, { ...current, direction: { x: -1, y: 0 } }, { ...storm, direction: { x: -1, y: 0 } }, .05);
  assert.ok(reversed.event.x < 0 && reversed.wind.x < 0);
  const calm = { ...current, kind: 'calm' as const }, clear = { ...storm, intensity: 0 };
  let stopped = advanceOceanCurrent(small, calm, clear, .05);
  assert.ok(stopped.event.x > 0 && stopped.event.x < small.event.x);
  for (let i = 0; i < 160; i++) stopped = advanceOceanCurrent(stopped, calm, clear, .05);
  assert.ok(stopped.event.x + stopped.wind.x < .2);
});

test('wind influence fades with depth and throttle or boost resistance stays bounded', () => {
  const field = { event: { x: 0, y: 0 }, wind: { x: 45, y: 0 } };
  const player = { depth: 20, normalSwimSpeed: 129.56, angle: 0, moving: false, boosting: false };
  const shallow = getPlayerCurrent(field, player);
  const deep = getPlayerCurrent(field, { ...player, depth: 3000 });
  assert.ok(shallow.x > deep.x * 50 && deep.x > 0);
  const idle = getPlayerCurrent(field, player);
  const creeping = getPlayerCurrent(field, { ...player, moving: true, movementStrength: .011 });
  assert.ok(Math.abs(creeping.x - idle.x) < .1, 'the first small movement input must not cause a force jump');
  const swimming = getPlayerCurrent(field, { ...player, moving: true });
  const boosting = getPlayerCurrent(field, { ...player, moving: true, boosting: true });
  assert.ok(boosting.x > 0 && boosting.x < swimming.x);
  assert.ok(swimming.x < player.normalSwimSpeed * .13);
});
