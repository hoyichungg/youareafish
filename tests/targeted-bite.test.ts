import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, type Food, type InputState } from '../shared/types.ts';

function setup() {
  const sim = createSimulation('TARGET', false, () => 0.5);
  const player = sim.addPlayer('player', '魚', PALETTE[0]);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  player.x = 1600; player.y = 1100; player.depth = 260;
  const near: Food = { id: 'near', kind: 'starfish', x: 1610, y: 1100, depth: 260, size: 10, value: 4 };
  const chosen: Food = { id: 'chosen', kind: 'starfish', x: 1650, y: 1100, depth: 260, size: 20, value: 4 };
  sim.foods.push(near, chosen);
  return { sim, player, near, chosen };
}

test('an explicit bite target wins over the nearest NPC while legacy input keeps nearest-surface selection', () => {
  const locked = setup();
  locked.sim.setInput(locked.player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: 'chosen' }); locked.sim.step(0.05);
  assert.equal(locked.player.lastAttack?.targetId, 'chosen'); assert.equal(locked.player.lastAttack?.kind, 'hit');
  assert.equal(locked.chosen.hp, 2); assert.equal(locked.near.hp, 6); assert.equal(locked.player.food, 0);
  locked.sim.setInput(locked.player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: 'near' }); locked.sim.step(0.05);
  assert.equal(locked.player.lastAttack?.targetId, 'chosen', 'changing target does not bypass the shared attack cooldown');
  const legacy = setup();
  legacy.sim.setInput(legacy.player.id, { x: 0, y: 0, boost: false, bite: true }); legacy.sim.step(0.05);
  assert.equal(legacy.player.lastAttack?.targetId, 'near'); assert.equal(legacy.player.lastAttack?.kind, 'kill');
});

test('missing, dead, distant and forbidden explicit targets miss instead of redirecting to a nearby living animal', () => {
  for (const scenario of ['missing', 'dead', 'distant', 'behind', 'depth', 'player', 'expired-meat', 'hook'] as const) {
    const { sim, player, near, chosen } = setup();
    let targetId = chosen.id;
    if (scenario === 'missing') targetId = 'gone';
    if (scenario === 'dead') { chosen.hp = 0; chosen.maxHp = 12; }
    if (scenario === 'distant') chosen.x += 500;
    if (scenario === 'behind') chosen.x = player.x - 20;
    if (scenario === 'depth') chosen.depth = 500;
    if (scenario === 'player') targetId = player.id;
    if (scenario === 'expired-meat') { chosen.kind = 'meat'; chosen.size = 6; chosen.expiresAt = 0; }
    if (scenario === 'hook') { targetId = 'hook'; sim.hazards.push({ id: 'hook', kind: 'hook', x: player.x + 50, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'casting', age: 0, castDuration: 4, bait: { available: true, size: 6, value: 2 } }); }
    sim.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, biteTargetId: targetId }); sim.step(0.05);
    assert.equal(player.lastAttack?.kind, 'miss', scenario); assert.equal(player.lastAttack?.targetId, undefined);
    assert.equal(near.hp, 6); assert.equal(player.food, 0); assert.equal(player.hp, 100);
  }
});

test('invalid target ids reject the entire input without refreshing a previous bite or movement', () => {
  for (const targetId of ['', 'x'.repeat(81), 123, null, 'bad\nidentifier']) {
    const { sim, player } = setup();
    sim.setInput(player.id, { x: 1, y: 0, boost: false, bite: true, biteTargetId: 'chosen' }); sim.step(0.05);
    const firstAttack = player.lastAttack?.id;
    for (let i = 0; i < 20; i++) {
      sim.setInput(player.id, { x: 1, y: 0, boost: true, bite: true, biteTargetId: targetId } as InputState); sim.step(0.05);
    }
    const stopped = player.x; sim.step(0.1);
    assert.equal(player.x, stopped); assert.equal(player.lastAttack?.id, firstAttack);
  }
});
