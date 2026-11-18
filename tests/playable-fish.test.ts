import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { DEFAULT_FISH_ID, PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { PALETTE, STAGES, type Food } from '../shared/types.ts';
import { playerSeafloorLimit } from '../shared/ecology.ts';
import { getInjuryResponseProfile } from '../shared/injury-response.ts';

function setup(species = DEFAULT_FISH_ID) {
  const sim = createSimulation('SPECIES', false, () => 0.5);
  const player = sim.addPlayer('fish', '魚', PALETTE[0], species);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  player.x = 1600; player.y = 1100; player.depth = 260;
  return { sim, player };
}

test('each playable fish applies server-owned speed, bite, stamina and body multipliers', () => {
  for (const fish of PLAYABLE_FISH) {
    const { sim, player } = setup(fish.id);
    assert.equal(player.species, fish.id); assert.equal(player.size, STAGES[0].size * fish.sizeMultiplier); assert.equal(player.hp, 100);
    sim.setInput(player.id, { x: 1, y: 0, boost: false }); sim.step(0.1);
    assert.ok(Math.abs(player.x - 1600 - 19 * fish.speedMultiplier) < 1e-8);
    sim.setInput(player.id, { x: 1, y: 0, boost: true }); sim.step(0.1);
    assert.ok(Math.abs(player.stamina - (100 - 3.2 * fish.boostCostMultiplier)) < 1e-8);
    const prey: Food = { id: 'resistant-prey', kind: 'starfish', x: player.x + 10, y: player.y, depth: player.depth, size: 20, value: 4, hp: 100, maxHp: 100 };
    sim.foods.push(prey);
    sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, heading: { x: 1, y: 0 } }); sim.step(0.05);
    assert.equal(player.lastAttack?.damage, 10 * fish.attackMultiplier);
    assert.equal(prey.hp, 100 - 10 * fish.attackMultiplier);
  }
});

test('growth scales the selected body, keeps floor clearance and creates one run reward per real meat meal', () => {
  for (const fish of PLAYABLE_FISH) {
    const { sim, player } = setup(fish.id);
    player.x = 500; player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0); player.food = STAGES[1].min - 2;
    sim.foods.push({ id: 'growth-prey', kind: 'starfish', x: player.x + 1, y: player.y, depth: player.depth, size: 8, value: 2 });
    sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true }); sim.step(0.05);
    assert.equal(player.stage, 1); assert.equal(player.size, STAGES[1].size * fish.sizeMultiplier);
    assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch));
    assert.equal(player.runCoins, 2);
    const rewards = sim.drainRewards(); assert.equal(rewards.length, 1); assert.equal(rewards[0].coins, 2); assert.equal(rewards[0].xp, 2);
    assert.deepEqual(sim.drainRewards(), []);
    player.alive = false;
    const respawn = sim.respawn(player.id)!;
    assert.equal(respawn.species, fish.id); assert.equal(respawn.runCoins, 0); assert.equal(respawn.food, 0);
    assert.ok(respawn.depth! <= playerSeafloorLimit(respawn.x, respawn.y, respawn.size, respawn.pitch));
  }
});

test('a predator retreats from a player more than 15 percent larger but remains dangerous on contact', () => {
  const { sim, player } = setup('reef-shark');
  player.stage = 4; player.food = STAGES[4].min; player.size = STAGES[4].size * 1.55; player.invulnerable = 0;
  const shark = { id: 'small-shark', kind: 'shark' as const, x: player.x + 120, y: player.y, depth: player.depth, size: 58, angle: Math.PI };
  sim.predators.push(shark);
  const before = shark.x - player.x, turnRate = getInjuryResponseProfile(shark).turnRate;
  let turningFrames = 0;
  for (let step = 0; step < 40; step++) {
    const old = { x: shark.x, y: shark.y, angle: shark.angle };
    const awayAngle = Math.atan2(shark.y - player.y, shark.x - player.x);
    sim.step(0.05);
    const turn = Math.abs(Math.atan2(Math.sin(shark.angle - old.angle), Math.cos(shark.angle - old.angle)));
    assert.ok(turn <= turnRate * 0.05 + 1e-8, 'a threatened shark turns continuously rather than snapping 180 degrees');
    if (Math.cos(old.angle - awayAngle) < 0) {
      turningFrames++;
      assert.ok(Math.hypot(shark.x - old.x, shark.y - old.y) / 0.05 < 20, 'facing a threat permits only a small glide, not a full-speed ram');
    }
    assert.equal(player.hp, 100, 'the gradual escape turn must not cause an unintended collision with this initially separated larger fish');
  }
  assert.ok(turningFrames > 5, 'the initially reversed heading actually exercises the turn');
  assert.ok(Math.hypot(shark.x - player.x, shark.y - player.y, shark.depth! - player.depth!) > before + 100, 'after completing the turn, the same shark genuinely opens distance');
  shark.x = player.x + 1; shark.y = player.y; shark.depth = player.depth;
  sim.step(0.05);
  assert.equal(player.hp, 66, 'being larger does not disable collision damage');
});
