import test from 'node:test';
import assert from 'node:assert/strict';
import { KaijuControls } from '../src/kaiju-controls.ts';
import { createSimulation } from '../server/simulation.ts';

const input = { x: .3, y: .4, boost: false, bite: true, heading: { x: 1, y: 0, depth: 0 } };
function setup() {
  const player = createSimulation('CONTROLS', false, () => .5).addPlayer('test', '測試', '#f6bf64');
  player.kaiju = { startedAt: 0, kills: 0, atomicReadyAt: 8, atomicUntil: 0 };
  return { player, controls: new KaijuControls() };
}

test('atomic tap survives multiple packets without retriggering after the pulse', () => {
  const { player, controls } = setup();
  assert.equal(controls.requestAtomic(player, 7.99), false);
  assert.equal(controls.requestAtomic(player, 8), true);
  assert.equal(controls.requestAtomic(player, 8), false);
  for (let i = 0; i < 3; i++) {
    const output = controls.apply(input, player, .1);
    assert.equal(output.atomicBreath, true);
    assert.equal(output.bite, true);
    assert.deepEqual(output.heading, input.heading);
    assert.equal(output.x, input.x);
  }
  assert.equal(controls.apply(input, player, .05).atomicBreath, false);
});

test('stale snapshots, death, respawn and reset discard queued atomic attacks', () => {
  for (const scenario of ['stale', 'death', 'fish', 'reset']) {
    const { player, controls } = setup();
    controls.requestAtomic(player, 9);
    if (scenario === 'death') player.alive = false;
    if (scenario === 'fish') delete player.kaiju;
    if (scenario === 'reset') controls.reset();
    assert.equal(controls.apply(input, player, .05, scenario === 'stale').atomicBreath, false, scenario);
    if (!player.alive || !player.kaiju) assert.equal(controls.requestAtomic(player, 10), false);
  }
});
