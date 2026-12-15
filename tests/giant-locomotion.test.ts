import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createSimulation } from '../server/simulation.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { GIANT_SOLE_HEIGHT, giantFloorDepth, giantMouth, giantPose } from '../shared/giant-locomotion.ts';
import { KAIJU_RULES, isInsideAtomicBreath } from '../shared/kaiju.ts';
import { WORLD, type InputState, type Player } from '../shared/types.ts';

const dt = .05;
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} ≈ ${expected}`);

function scene(x: number, depth = 40) {
  const room = createSimulation('GIANT', false, () => .25);
  const player = room.addPlayer('hero', 'Hero', '#f6bf64');
  Object.assign(player, { x, y: 1100, angle: 0, depth });
  room.kaiju.mutate(player, 0);
  player.invulnerable = 1000;
  const advance = (count: number, input: Partial<InputState> = {}) => {
    for (let tick = 0; tick < count; tick++) {
      const depthBefore = player.depth!, poseBefore = giantPose(player);
      room.setInput(player.id, { x: 0, y: 0, boost: false, ...input });
      room.step(dt);
      const travel = KAIJU_RULES.speed * (player.boosting ? KAIJU_RULES.boostMultiplier : 1) * dt;
      assert.ok(Math.abs(player.depth! - depthBefore) <= travel + 1e-7, 'no vertical snap');
      assert.ok(Math.abs(giantPose(player).swim - poseBefore.swim) <= 2 * dt + 1e-7, 'blend stays continuous');
    }
    return giantPose(player);
  };
  return { room, player, advance };
}

test('a shallow giant settles before planting its feet, then follows the bed forward and backward', () => {
  const { player, advance } = scene(600);
  assert.equal(advance(1).mode, 'treading');
  assert.ok(player.depth! > 40);
  assert.equal(advance(20).mode, 'grounded');
  near(player.depth! + GIANT_SOLE_HEIGHT, seafloorDepth(player.x + .31 * player.size, player.y));
  for (let tick = 0; tick < 35; tick++) {
    const pose = advance(1, { x: 1 });
    assert.equal(pose.mode, 'grounded');
    near(pose.bodyPitch, 0);
    near(player.depth! + GIANT_SOLE_HEIGHT, giantFloorDepth(player));
  }
  const reverse = advance(10, { x: -.35, heading: { x: 1, y: 0 } });
  assert.equal(reverse.mode, 'grounded');
  near(reverse.stride, -.35);
  near(reverse.speed, .35);
  assert.equal(advance(8, { dive: 1 }).speed, 0, 'pushing against the bed does not cause stepping');
  assert.equal(player.depthLimited, true);
});

test('crossing the shelf blends into a prone swim without following the falling seabed', () => {
  const { player, advance } = scene(2000, 200);
  assert.equal(advance(15).mode, 'grounded');
  const leaving = advance(30, { x: 1 });
  assert.equal(leaving.mode, 'swimming');
  near(leaving.swim, 1);
  near(leaving.bodyPitch, -1.17);
  const start = player.depth!;
  advance(110, { x: 1 });
  near(player.depth!, start);
  assert.ok(giantFloorDepth(player) > start + GIANT_SOLE_HEIGHT + 250);
  const returning = advance(150, { x: -1 });
  assert.equal(returning.mode, 'grounded');
  near(player.depth! + GIANT_SOLE_HEIGHT, seafloorDepth(player.x - .31 * player.size, player.y));
});

test('a giant can push off the shallows and return to the bed after releasing ascent', () => {
  const { player, advance } = scene(600, 260);
  assert.equal(advance(1).mode, 'grounded');
  const pushing = advance(12, { dive: -1 });
  assert.equal(pushing.mode, 'swimming');
  assert.ok(pushing.lift > .9 && pushing.bodyPitch > -1);
  const atSurface = advance(20, { dive: -1 });
  near(player.depth!, 20);
  assert.equal(atSurface.mode, 'treading');
  assert.equal(advance(25).mode, 'grounded');
  near(player.depth! + GIANT_SOLE_HEIGHT, giantFloorDepth(player));
});

test('deep mutation keeps depth, diving and surfacing tilt the body, and limits restore a quiet tread', () => {
  const { player, advance } = scene(8000, 260);
  assert.equal(advance(10).mode, 'treading');
  near(player.depth!, 260);
  const diving = advance(14, { dive: 1 });
  assert.ok(diving.bodyPitch < -1.6 && diving.lift < -.9);
  const resting = advance(36, { dive: 1 });
  near(player.depth!, KAIJU_RULES.maximumDepth);
  assert.equal(player.depthLimited, true);
  assert.equal(resting.mode, 'treading');
  near(resting.speed, 0);
  near(resting.bodyPitch, 0);
  assert.ok(advance(14, { dive: -1, boost: true }).lift > .9);
  assert.equal(advance(55, { dive: -1 }).mode, 'treading');
  near(player.depth!, 20);
});

test('world boundaries and stale input cannot keep an idle swimmer stroking', () => {
  const { player, advance, room } = scene(WORLD.width - KAIJU_RULES.size - 20);
  assert.equal(advance(15, { x: 1 }).mode, 'treading');
  near(giantPose(player).speed, 0);
  assert.equal(advance(12, { y: 1 }).mode, 'swimming');
  for (let tick = 0; tick < 28; tick++) room.step(dt);
  assert.equal(giantPose(player).mode, 'treading');
  near(giantPose(player).swim, 0);
});

test('a turning dive moves the visual jaw but keeps the original cast origin and aim', () => {
  const { room, player, advance } = scene(8000);
  const turn = { x: -.6, y: .6, dive: .5 };
  advance(12, turn);
  advance(1, { ...turn, atomicBreath: true });
  const copy: Player = JSON.parse(JSON.stringify(room.snapshot().players.find(p => p.id === player.id)));
  const pose = giantPose(copy);
  assert.equal(pose.mode, 'swimming');
  assert.ok(pose.bodyPitch < -1.17);
  const z = new THREE.Vector3(0, 0, 1);
  const point = new THREE.Vector3(.62, .015, 0).applyAxisAngle(z, pose.headPitch)
    .add(new THREE.Vector3(.3, 1.1, 0)).applyAxisAngle(z, pose.bodyPitch)
    .multiplyScalar(copy.size).applyAxisAngle(new THREE.Vector3(0, 1, 0), -copy.angle);
  const mouth = giantMouth(copy);
  near(mouth.x, copy.x + point.x);
  near(mouth.y, copy.y + point.z);
  near(mouth.depth!, copy.depth! - point.y);
  const origin = copy.kaiju!.atomicOrigin!, aim = copy.kaiju!.atomicHeading!;
  near(origin.x, copy.x + 100 * Math.cos(copy.angle));
  near(origin.y, copy.y + 100 * Math.sin(copy.angle));
  near(origin.depth!, copy.depth! - 130);
  const length = Math.hypot(turn.x, turn.y, turn.dive);
  near(aim.x, turn.x / length);
  near(aim.y, turn.y / length);
  near(aim.depth!, turn.dive / length);
});

test('the larger model preserves the original breath radius at every distance and stops at 1500', () => {
  const origin = { x: 0, y: 0, depth: 0 }, heading = { x: 1, y: 0, depth: 0 };
  const inside = (x: number, y: number) => isInsideAtomicBreath(origin, heading, { x, y, depth: 0, size: 0 });
  for (const [x, radius] of [[0, 45], [750, 145], [1500, 245]]) {
    assert.equal(inside(x, radius), true);
    assert.equal(inside(x, radius + .01), false);
  }
  assert.equal(inside(-.01, 0), false);
  assert.equal(inside(1500.01, 0), false);
});
