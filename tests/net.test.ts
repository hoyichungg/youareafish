import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, type Hazard, type NetState } from '../shared/types.ts';
import { NET_RULES, getNetRadiusAtDepth, isInsideNet } from '../shared/net.ts';

function shallowNet() {
  const sim = createSimulation('NETS', false, () => 0.99);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('fish', '網中魚', PALETTE[0]);
  sim.foods.length = 0;
  Object.assign(player, { x: 1600, y: 1100, depth: 72, invulnerable: 0 });
  const hazard: Hazard = { id: 'cast-net', kind: 'net', x: player.x, y: player.y, depth: 120, radius: NET_RULES.radius, phase: 0, state: 'casting', age: 0, castDuration: NET_RULES.castSeconds };
  sim.hazards.push(hazard);
  return { sim, player, hazard };
}

test('the shared net geometry has a closed canopy, an open skirt and a tightening bag', () => {
  const net: NetState = { phase: 'closing', age: 0, targetDepth: 260, topDepth: 110, bottomDepth: 260, mouthRadius: 130, capturedPlayerIds: [] };
  const hazard = { x: 1600, y: 1100, radius: 130, net };
  assert.equal(getNetRadiusAtDepth(net, 130, 110), 0);
  assert.equal(getNetRadiusAtDepth(net, 130, 200), 130);
  assert.equal(getNetRadiusAtDepth(net, 130, 260), 130);
  assert.equal(isInsideNet(hazard, { x: 1600, y: 1100, depth: 100 }, 16), false);
  assert.equal(isInsideNet(hazard, { x: 1600, y: 1100, depth: 270 }, 16), false);
  assert.equal(isInsideNet(hazard, { x: 1700, y: 1100, depth: 200 }, 16), true);
  net.mouthRadius = 0;
  assert.ok(Math.abs(getNetRadiusAtDepth(net, 130, 260)) < 1e-8);
  net.phase = 'hauling'; net.age = NET_RULES.tightenSeconds;
  assert.equal(getNetRadiusAtDepth(net, 130, 200), 130 * NET_RULES.tightenedScale);
});

test('a cast net unfolds continuously from the surface without contact damage', () => {
  const { sim, player, hazard } = shallowNet();
  sim.step(0.05);
  assert.equal(hazard.net!.topDepth, 0); assert.equal(hazard.net!.bottomDepth, 0);
  for (let i = 0; i < 100 && hazard.net!.phase !== 'closing'; i++) {
    const previousBottom = hazard.net!.bottomDepth;
    sim.step(0.05);
    assert.ok(hazard.net!.bottomDepth - previousBottom <= NET_RULES.sinkSpeed * 0.05 + 1e-8);
    assert.equal(player.hp, 100); assert.equal(player.netCapture, null);
  }
  assert.equal(hazard.net!.phase, 'closing');
  assert.equal(hazard.net!.topDepth, 0); assert.equal(hazard.net!.bottomDepth, 120);
});

test('closing net walls block sideways escape and its canopy blocks a boosted leap', () => {
  for (const direction of [{ x: 1, y: 0, dive: 0 }, { x: 0, y: 0, dive: -1 }]) {
    const { sim, player, hazard } = shallowNet();
    for (let i = 0; i < 100 && hazard.net?.phase !== 'closing'; i++) sim.step(0.05);
    assert.equal(hazard.net!.phase, 'closing');
    for (let i = 0; i < 20; i++) {
      sim.setInput(player.id, { ...direction, boost: true }); sim.step(0.05);
      assert.equal(player.airborne, null, 'the closed canopy cannot be bypassed by jumping');
      assert.ok(isInsideNet(hazard, player, player.size), 'the fish body must remain within the closing canopy');
      assert.equal(player.hp, 100);
    }
    if (direction.dive < 0) {
      assert.equal(player.depth, 20);
      sim.hazards.splice(sim.hazards.indexOf(hazard), 1);
      sim.setInput(player.id, { ...direction, boost: true }); sim.step(0.05);
      assert.ok(player.airborne, 'a missing net must release its enclosure and permit a later leap');
    }
  }
});
