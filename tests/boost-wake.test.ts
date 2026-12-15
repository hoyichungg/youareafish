import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WORLD, type Player } from '../shared/types.ts';
import { BoostWake } from '../src/boost-wake.ts';

function scene(depth = 260) {
  const actors = new THREE.Group(), fish = new THREE.Group(), preference = { matches: false };
  const wake = new BoostWake(actors, 700, preference);
  const points = actors.getObjectByName('boost-wake') as THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  const player = {
    id: 'viewer', alive: true, boosting: true, size: 16, depth, joinedAt: 0,
    x: WORLD.width / 2, y: WORLD.height / 2,
  } as Player;
  const tick = (time: number, x: number, z = 0) => {
    player.x = x + WORLD.width / 2;
    player.y = z + WORLD.height / 2;
    fish.position.set(x, 700 - player.depth!, z);
    wake.update(player, fish, time, 1.25);
    return points.geometry.drawRange.count;
  };
  const dispose = () => { points.geometry.dispose(); points.material.dispose(); };
  return { actors, fish, wake, points, player, preference, tick, dispose };
}

test('sprinting leaves a bounded, frame-independent wake behind the actual tail and coasts to zero draws', () => {
  const view = scene();
  const { points, tick, player } = view;
  const positions = points.geometry.getAttribute('position');
  try {
    assert.equal(tick(0, 0), 0);
    assert.equal(tick(0.1, 0), 0);
    assert.equal(tick(0.2, 35), 5);
    assert.ok(positions.getX(4) < 35 - player.size);
    const highRate = scene();
    try {
      for (let frame = 0; frame <= 10; frame++) highRate.tick(frame / 100, frame * 3.5);
      assert.equal(highRate.points.geometry.drawRange.count, 5);
      assert.deepEqual(highRate.points.geometry.getAttribute('position').array, positions.array);
    } finally { highRate.dispose(); }
    assert.equal(points.material.depthWrite, false);
    assert.equal(points.material.uniforms.pixelDensity.value, 1.25);
    for (let i = 3; i < 50; i++) {
      assert.ok(tick(i / 10, (i - 1) * 35) <= positions.count);
      assert.equal(points.geometry.getAttribute('position'), positions);
    }
    assert.equal(view.actors.children.length, 1);
    player.boosting = false;
    assert.ok(tick(5, 1700) > 0);
    for (let i = 51; i <= 60; i++) tick(i / 10, 1700);
    assert.equal(points.visible, false);
    assert.equal(points.geometry.drawRange.count, 0);
  } finally { view.dispose(); }
});

test('turning, diving, surface clipping and deep fading use the rendered coordinates', () => {
  const normal = scene(), deep = scene(2900), surface = scene(1);
  try {
    for (const view of [normal, deep]) {
      view.fish.rotation.set(0, -Math.PI / 2, -0.25, 'YXZ');
      view.tick(0, 0);
      view.player.depth! += 8;
      assert.equal(view.tick(0.1, 0, 35), 5);
      const position = view.points.geometry.getAttribute('position');
      assert.ok(position.getZ(4) < 10);
      assert.ok(position.getY(4) > view.fish.position.y);
    }
    const alpha = (view: ReturnType<typeof scene>) => view.points.geometry.getAttribute('bubble').getY(0);
    assert.ok(alpha(deep) > 0 && alpha(deep) < alpha(normal) / 2);
    surface.tick(0, 0);
    assert.equal(surface.tick(0.1, 35), 0);
  } finally { normal.dispose(); deep.dispose(); surface.dispose(); }
});

test('a teleport, respawn, capture, death or motion preference clears all old bubbles', () => {
  const { player, preference, tick, wake, points, dispose } = scene();
  try {
    tick(0, 0);
    assert.ok(tick(0.1, 35) > 0);
    assert.equal(tick(0.2, 900), 0);
    assert.ok(tick(0.3, 935) > 0);
    player.joinedAt = 0.4;
    assert.equal(tick(0.4, 970), 0);
    assert.ok(tick(0.5, 1005) > 0);
    player.netCapture = { netId: 'net', elapsed: 0 };
    assert.equal(tick(0.6, 1040), 0);
    player.netCapture = null;
    tick(0.7, 1075);
    assert.ok(tick(0.8, 1110) > 0);
    preference.matches = true;
    assert.equal(tick(0.9, 1145), 0);
    assert.equal(tick(1, 1180), 0);
    preference.matches = false;
    tick(1.1, 1215);
    assert.ok(tick(1.2, 1250) > 0);
    player.alive = false;
    assert.equal(tick(1.3, 1285), 0);
    wake.clear();
    assert.equal(points.visible, false);
  } finally { dispose(); }
});
