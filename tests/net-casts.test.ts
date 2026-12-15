import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { NET_RULES } from '../shared/net.ts';
import { PALETTE } from '../shared/types.ts';

function sea(roll: number, depth = 260) {
  const sim = createSimulation('SHOAL', false, () => roll);
  const player = sim.addPlayer('swimmer', '海鱸', PALETTE[0]);
  Object.assign(player, { x: depth > 345 ? 17000 : 1600, y: 8000, depth });
  function step(x = 0, dive = 0) {
    // Isolate actual boat casts and currents from unrelated predation.
    sim.foods.length = sim.seagulls.length = sim.predators.length = 0;
    sim.setInput(player.id, { x, y: 0, dive, boost: false });
    sim.step(.05);
  }
  return { sim, player, step };
}

test('net casts: both lingering and swimming straight at the initial depth can be caught by a boat', () => {
  for (const speed of [0, 1]) {
    const { sim, player, step } = sea(.15);
    while (sim.time < 10) step(speed);
    assert.equal(player.netCapture, null);
    while (sim.time < 11) step(speed);
    const cast = sim.hazards.find(h => h.net && h.net.targetDepth > 260);
    assert.ok(cast?.net && cast.boatId && cast.state === 'casting');
    assert.ok(cast.net.targetDepth <= NET_RULES.maximumDepth);
    if (speed) assert.ok(cast.x - player.x > 800, 'the aim accounts for the cast and sinking time');
    else assert.ok(Math.hypot(cast.x - player.x, cast.y - player.y) < cast.radius);
    while (sim.time < 20 && !player.netCapture) step(speed);
    assert.equal(sim.players.get(player.id)?.netCapture?.netId, cast.id);
  }
});

test('net casts: changing course after launch or diving through the open skirt avoids the same net', () => {
  for (const dodge of ['stop', 'dive']) {
    const { sim, player, step } = sea(.15);
    while (sim.time < 11) step(1);
    const cast = sim.hazards.find(h => h.net && h.net.targetDepth > 260);
    assert.ok(cast?.net);
    const aim = [cast.x, cast.y, cast.net.targetDepth];
    while (sim.time < 20 && cast.net.phase === 'sinking') step(dodge === 'dive' ? 1 : 0);
    assert.equal(cast.net.phase, 'closing');
    assert.deepEqual([cast.x, cast.y, cast.net.targetDepth], aim, 'the cast never follows the swimmer');
    while (sim.time < 21 && cast.net.phase === 'closing') step(0, dodge === 'dive' ? 1 : 0);
    assert.equal(cast.net.phase, 'hauling');
    assert.equal(player.netCapture, null);
    assert.deepEqual(cast.net.capturedPlayerIds, []);
  }
});

test('net casts: spawn grace covers an actual boat net after ordinary invulnerability expires', () => {
  const { sim, player, step } = sea(.29);
  while (!sim.hazards.length && sim.time < 3) step();
  const cast = sim.hazards[0];
  assert.ok(cast.net);
  Object.assign(player, { x: cast.x, y: cast.y, depth: cast.net.targetDepth - 60 });
  while (sim.time < 8) step();
  assert.equal(player.invulnerable, 0);
  assert.equal(cast.net.phase, 'hauling');
  assert.equal(player.netCapture, null);
});

test('net casts: extra net chance is limited to the shallows and storms still stop casts', () => {
  for (const depth of [260, 1500]) {
    const { sim, step } = sea(.4, depth);
    while (sim.time < 14) step();
    assert.equal(sim.hazards.some(h => h.kind === 'net'), depth === 260);
  }
  const { sim, step } = sea(.15);
  sim.weather.kind = 'storm';
  while (sim.time < 20) step();
  assert.equal(sim.hazards.length, 0);
  assert.equal(sim.boats.length, 0);
});
