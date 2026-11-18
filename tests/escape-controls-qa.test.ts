import test from 'node:test';
import assert from 'node:assert/strict';
import { SwimControls } from '../src/swim-controls.ts';
import { createSimulation } from '../server/simulation.ts';

test('QA escape controls: a short keyboard or touch bite between network samples is sent and then expires', () => {
  for (const key of ['KeyF', 'TouchBite']) {
    const controls = new SwimControls();
    assert.equal(controls.step(.05).bite, false);
    // The normal send loop samples every 50 ms; a complete tap can occur between two samples.
    controls.press(key); controls.release(key);
    const sampled = controls.step(.05);
    assert.equal(sampled.bite, true, `${key} short tap must survive until a network sample`);
    const sim = createSimulation('TAPQA', false, () => .5), player = sim.addPlayer('fish', '短按魚', '#f6bf64');
    sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
    Object.assign(player, { x: 1600, y: 1100, depth: 260 });
    sim.foods.push({ id: 'tap-prawn', kind: 'shrimp', species: 'prawn', x: player.x + 40, y: player.y, depth: player.depth, size: 6, value: 2 });
    sim.setInput(player.id, sampled); sim.step(.05);
    assert.equal(player.lastAttack?.kind, 'kill', 'the retained tap must cause a real server bite');
    assert.ok(sim.foods.some(food => food.kind === 'meat' && food.sourceId === 'tap-prawn'));
    for (let i = 0; i < 8; i++) controls.step(.05);
    assert.equal(controls.step(.05).bite, false, 'a tap must not leave the bite button held forever');
    controls.press(key); controls.release(key); controls.reset();
    assert.equal(controls.step(.05).bite, false, 'focus loss or departure discards queued attacks');
  }
});
