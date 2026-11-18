import test from 'node:test';
import assert from 'node:assert/strict';
import { INK_RULES, inkRadiusAtAge, isInsideInk, isSightBlocked, segmentIntersectsSphere } from '../shared/visibility.ts';
import { BITE_GEOMETRY, canBiteTarget } from '../shared/combat.ts';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, type InkCloud } from '../shared/types.ts';
import { seafloorDepth } from '../shared/ecology.ts';

test('visibility uses a bounded 3D segment, including endpoints, tangency and zero-length sightlines', () => {
  const a = { x: 0, y: 0, depth: 100 }, b = { x: 100, y: 0, depth: 200 };
  assert.equal(segmentIntersectsSphere(a, b, { x: 50, y: 0, depth: 150 }, 10), true);
  assert.equal(segmentIntersectsSphere(a, b, { x: 50, y: 0, depth: 250 }, 10), false, 'same horizontal coordinates do not imply a 3D hit');
  assert.equal(segmentIntersectsSphere(a, b, { x: 150, y: 0, depth: 250 }, 10), false, 'the ray does not extend beyond its endpoints');
  assert.equal(segmentIntersectsSphere(a, b, { x: 50, y: 10, depth: 150 }, 10), true, 'tangency occludes');
  assert.equal(segmentIntersectsSphere(a, b, a, 1), true);
  assert.equal(segmentIntersectsSphere(a, a, a, 1), true);
  assert.equal(segmentIntersectsSphere(a, a, b, 1), false);
  assert.equal(segmentIntersectsSphere(a, b, a, -1), false);
  assert.equal(segmentIntersectsSphere({ ...a, depth: NaN }, b, a, 20), false);
});

test('ink expands consistently and remains opaque to tracking throughout its final visual fade', () => {
  assert.equal(inkRadiusAtAge(0), 32); assert.equal(inkRadiusAtAge(0.3), 76); assert.equal(inkRadiusAtAge(0.6), 120); assert.equal(inkRadiusAtAge(5), 120);
  const cloud: InkCloud = { id: 'ink', sourceId: 'octopus', x: 0, y: 0, depth: 100, radius: 120, age: 4.9, lifetime: 5 };
  assert.equal(isInsideInk({ x: 0, y: 0, depth: 100 }, [cloud]), true);
  assert.equal(isSightBlocked({ x: -200, y: 0, depth: 100 }, { x: 200, y: 0, depth: 100 }, [cloud]), true);
  cloud.age = 5;
  assert.equal(isInsideInk({ x: 0, y: 0, depth: 100 }, [cloud]), false);
});

test('shared bite eligibility preserves inclusive reach and the fish heading in three dimensions', () => {
  const player = { x: 0, y: 0, depth: 260, angle: 0, pitch: 0, size: 16 };
  const reach = player.size * BITE_GEOMETRY.playerReachMultiplier + 20 + BITE_GEOMETRY.extraReach;
  assert.equal(canBiteTarget(player, { x: reach, y: 0, depth: 260, size: 20 }), true);
  assert.equal(canBiteTarget(player, { x: reach + 0.001, y: 0, depth: 260, size: 20 }), false);
  assert.equal(canBiteTarget(player, { x: -10, y: 0, depth: 260, size: 20 }), false);
  assert.equal(canBiteTarget(player, { x: 0, y: 10, depth: 260, size: 20 }), false);
  assert.equal(canBiteTarget({ ...player, pitch: Math.PI / 3 }, { x: 10, y: 0, depth: 260 - 10 * Math.sqrt(3), size: 20 }), true);
  assert.equal(canBiteTarget(player, { x: 0, y: 0, depth: 260, size: 20 }), true);
});

test('simultaneous octopus escapes never replace an existing cloud to exceed the eight-cloud budget', () => {
  const sim = createSimulation('INKCAP', false, () => 0.5), player = sim.addPlayer('fish', '魚', PALETTE[0]);
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  player.x = 600; player.y = 1100; player.depth = seafloorDepth(player.x, player.y) - 24; player.invulnerable = 100;
  for (let i = 0; i < 9; i++) {
    const angle = i / 9 * Math.PI * 2, x = player.x + Math.cos(angle) * 70, y = player.y + Math.sin(angle) * 70;
    sim.foods.push({ id: `octopus-${i}`, species: 'reef-octopus', kind: 'octopus', x, y, depth: seafloorDepth(x, y) - 8, size: 24, value: 7 });
  }
  sim.step(0.05);
  assert.equal(sim.inkClouds.length, INK_RULES.maxClouds);
  assert.deepEqual(new Set(sim.inkClouds.map(cloud => cloud.sourceId)), new Set(Array.from({ length: 8 }, (_, i) => `octopus-${i}`)));
  assert.ok(sim.foods.every(food => food.behavior?.state === 'fleeing'), 'even the ninth octopus can escape without displacing somebody else’s cover');
  const ids = sim.inkClouds.map(cloud => cloud.id);
  sim.foods.length = 0;
  for (let i = 0; i < 12; i++) sim.step(0.05);
  assert.deepEqual(sim.inkClouds.map(cloud => cloud.id), ids, 'clouds outlive their source creature');
  assert.ok(sim.snapshot().inkClouds?.every(cloud => Math.abs(cloud.radius - 120) < 1e-8 && cloud.age > 0 && cloud.depth >= 20));
  for (let i = 0; i < 88; i++) sim.step(0.05);
  assert.equal(sim.inkClouds.length, 0);
});
