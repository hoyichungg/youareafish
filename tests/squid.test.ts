import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { SQUID_RULES, getSquidTentacleRoots, getSquidTentaclePose, getSquidTentacleReach, isSquidTentaclePathClear } from '../shared/squid.ts';
import { getSpecies, seafloorDepth } from '../shared/ecology.ts';
import { getDeepPredatorDamage } from '../shared/deep-predators.ts';
import { PALETTE, STAGES, type Food, type TentacleAttack } from '../shared/types.ts';

function fixture() {
  const sim = createSimulation('SQUID', false, () => 0.5);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const player = sim.addPlayer('fish', '小魚', PALETTE[0]);
  Object.assign(player, { x: 14440, y: 10800, depth: 1800, stage: 1, size: STAGES[1].size, food: STAGES[1].min, invulnerable: 0 });
  sim.foods.length = 0;
  const species = getSpecies('giant-squid')!;
  const squid: Food = { id: 'squid', kind: 'squid', species: species.id, size: 180, value: species.value, x: 14000, y: 10800, depth: 1800, angle: 0 };
  sim.foods.push(squid);
  return { sim, player, squid };
}

test('the shared tentacle roots and extension/retraction tips agree in full 3D', () => {
  const squid: Food = { id: 'math', kind: 'squid', species: 'giant-squid', size: 100, value: 1, x: 0, y: 0, depth: 260, angle: 0, pitch: 0 };
  const roots = getSquidTentacleRoots(squid);
  for (let i = 0; i < roots.length; i++) {
    assert.ok(Math.abs(roots[i].x - 58) < 1e-8);
    assert.ok(Math.abs(roots[i].y - (i === 0 ? -14 : 14)) < 1e-8);
    assert.equal(roots[i].depth, 268);
  }
  const state: TentacleAttack = { phase: 'extending', elapsed: SQUID_RULES.extendingSeconds / 2, targetId: 'fish', origin: { x: 58, y: 0, depth: 268 }, roots, target: { x: 358, y: 0, depth: 368 }, hit: false };
  const halfway = getSquidTentaclePose(squid, state);
  assert.equal(halfway[0].tip.depth, 318); assert.equal(halfway[1].tip.depth, 318);
  assert.ok(Math.abs(halfway[0].tip.x - 208) < 1e-8); assert.equal(halfway[0].radius, 3);
  const returning = getSquidTentaclePose(squid, { ...state, phase: 'retracting', elapsed: SQUID_RULES.retractingSeconds / 2 });
  assert.deepEqual(returning, halfway);
  squid.angle = Math.PI / 2; squid.pitch = Math.PI / 2;
  const pitched = getSquidTentacleRoots(squid);
  assert.ok(Math.abs(pitched[0].depth! - 202) < 1e-8); assert.ok(Math.abs(pitched[0].y - 8) < 1e-8);
  assert.equal(getSquidTentacleReach({ size: 10000 }), SQUID_RULES.maximumReach);
});

test('a locked tentacle trajectory is rejected if either club would cross the seabed', () => {
  const squid: Food = { id: 'floor', kind: 'squid', species: 'glass-squid', size: 20, value: 1, x: 1000, y: 1000, depth: 260, angle: 0 };
  const roots = getSquidTentacleRoots(squid);
  const state: TentacleAttack = { phase: 'aiming', elapsed: 0, targetId: 'fish', roots, origin: roots[0], target: { x: 1200, y: 1000, depth: 260 }, hit: false };
  assert.equal(isSquidTentaclePathClear(squid, state), true);
  state.target.depth = seafloorDepth(state.target.x, state.target.y) + 20;
  assert.equal(isSquidTentaclePathClear(squid, state), false);
});

test('a natural tentacle strike locks its aim, deals one hit and has a real recovery and cooldown', () => {
  const { sim, player, squid } = fixture();
  const damage = getDeepPredatorDamage(squid, player);
  sim.step(0.05); assert.equal(squid.tentacleAttack?.phase, 'aiming');
  for (let i = 0; i < 14; i++) { sim.step(0.05); assert.equal(player.hp, 100); }
  assert.equal(squid.tentacleAttack?.phase, 'aiming');
  sim.step(0.05); assert.equal(squid.tentacleAttack?.phase, 'extending');
  const locked = structuredClone(squid.tentacleAttack!.target);
  for (let i = 0; i < 5; i++) sim.step(0.05);
  assert.equal(player.hp, 100 - damage); assert.equal(squid.tentacleAttack?.hit, true);
  assert.equal(squid.tentacleAttack?.phase, 'retracting'); assert.deepEqual(squid.tentacleAttack?.target, locked);
  player.invulnerable = 0;
  for (let i = 0; i < 8; i++) sim.step(0.05);
  assert.equal(squid.tentacleAttack?.phase, 'cooldown'); assert.equal(player.hp, 100 - damage);
  for (let i = 0; i < 90; i++) sim.step(0.05);
  assert.equal(squid.tentacleAttack?.phase, 'cooldown'); assert.equal(player.hp, 100 - damage);
});

test('a real bite interrupts another attack even while the earlier ink jet is still cooling down', () => {
  const { sim, player, squid } = fixture();
  player.x = squid.x - 200;
  const bite = () => { player.x = squid.x - 200; player.y = squid.y; player.depth = squid.depth; sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: squid.id, heading: { x: 1, y: 0 } }); sim.step(0.05); };
  bite(); assert.equal(squid.tentacleAttack?.phase, 'cooldown'); assert.equal(sim.inkClouds.length, 1);
  const originalInk = sim.inkClouds[0].id;
  sim.setInput(player.id, { x: 0, y: 0, boost: false });
  const phase = () => squid.tentacleAttack?.phase;
  for (let i = 0; i < 120 && phase() !== 'aiming'; i++) { player.x = squid.x - 200; player.y = squid.y; sim.step(0.05); }
  assert.equal(squid.tentacleAttack?.phase, 'aiming'); assert.ok(sim.time < 8);
  const hp = player.hp;
  bite(); assert.equal(squid.tentacleAttack?.phase, 'cooldown');
  assert.equal(sim.inkClouds.some(cloud => cloud.id !== originalInk), false, 'the second interruption must not bypass the ink cooldown');
  sim.setInput(player.id, { x: 0, y: 0, boost: false });
  for (let i = 0; i < 20; i++) sim.step(0.05);
  assert.equal(player.hp, hp); assert.ok(squid.tentacleAttack!.elapsed >= 1 - 1e-8);
});
