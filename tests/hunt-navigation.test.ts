import test from 'node:test';
import assert from 'node:assert/strict';
import { HuntAssist } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { benthicNavigation } from '../src/hunt-navigation.ts';
import { createSimulation } from '../server/simulation.ts';
import { PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { PALETTE, STAGES, type Food } from '../shared/types.ts';

test('all playable bodies and growth stages can hunt a shallow bottom starfish through the real controls and cached snapshots', () => {
  for (const fish of PLAYABLE_FISH) for (let stage = 0; stage < STAGES.length; stage++) {
    const sim = createSimulation('BOTTOM', false, () => 0.5), player = sim.addPlayer('fish', '魚', PALETTE[0], fish.id);
    sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
    player.x = 400; player.y = 1100; player.depth = seafloorDepth(500, 1100) - 108;
    player.stage = stage; player.food = STAGES[stage].min; player.size = STAGES[stage].size * fish.sizeMultiplier; player.invulnerable = 100;
    const foodBefore = player.food;
    sim.foods.push({ id: 'bottom-star', species: 'bat-star', kind: 'starfish', x: 500, y: 1100, depth: seafloorDepth(500, 1100) - 8, size: 11, value: 4 });
    const controls = new SwimControls(), hunt = new HuntAssist();
    controls.reset(0, -Math.PI / 4); controls.press('KeyF');
    let snapshot = structuredClone(sim.snapshot()), defeated=false;
    for (let frame = 0; frame < 600 && player.food === foodBefore; frame++) {
      const cachedPlayer = snapshot.players.find(entry => entry.id === player.id)!;
      const result = hunt.update(cachedPlayer, snapshot, controls.step(1 / 60), controls.getHuntIntent(), 1 / 60);
      if (result.steering) controls.adoptHeading(result.input.heading);
      if (frame % 3 === 2) {
        sim.setInput(player.id, result.input); sim.step(0.05);
        defeated ||= player.lastAttack?.kind==='kill'&&player.lastAttack.targetId==='bottom-star';
        assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-8);
      }
      if (frame % 6 === 5) snapshot = structuredClone(sim.snapshot());
      assert.notEqual(result.view.phase, 'lost', `${fish.id}, stage ${stage}: ${result.view.reason}`);
    }
    assert.equal(player.food, foodBefore + 4, `${fish.id}, stage ${stage} must bite, defeat and collect the real drop`);
    assert.equal(sim.foods.some(food => food.id === 'bottom-star' || food.sourceId === 'bottom-star'), false);
    assert.equal(defeated,true);
    assert.ok(player.lastAttack?.kind==='kill'||player.lastAttack?.kind==='eat');
  }
});

test('bottom navigation leaves open-water prey alone and safely declines an unreachable large-body slope target', () => {
  const sim = createSimulation('LIMIT', false, () => 0.5), player = sim.addPlayer('fish', '魚', PALETTE[0], 'reef-shark');
  player.x = 1000; player.y = 1100; player.depth = 260; player.stage = 4; player.size = STAGES[4].size * 1.55;
  const fish: Food = { id: 'free-fish', kind: 'fish', species: 'anchovy', x: 1100, y: 1100, depth: 260, size: 8, value: 3 };
  assert.equal(benthicNavigation(player, fish), null);
  player.x = 12650; player.y = 4000; player.depth = seafloorDepth(12750, 4000) - 308;
  const bottomAnimal: Food = { id: 'slope-animal', kind: 'cucumber', species: 'sea-pig', x: 12750, y: 4000, depth: seafloorDepth(12750, 4000) - 8, size: 12, value: 5 };
  const navigation = benthicNavigation(player, bottomAnimal)!;
  assert.equal(navigation.unreachable, true); assert.equal(navigation.throttle, 0);
  assert.ok(Number.isFinite(navigation.yaw) && Number.isFinite(navigation.pitch));
});
