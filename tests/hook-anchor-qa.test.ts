import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HOOK_BAIT_ANCHOR, HOOK_EYE, HOOK_TIP, HOOK_CURVE, HOOK_WIRE_RADIUS, createHookBaitGeometry, attachHookTip, hookEyeWorld } from '../src/hook-geometry.ts';

test('QA hook: the bait stays at the server bite origin while hook tip and line eye are distinct points', () => {
  assert.deepEqual(HOOK_BAIT_ANCHOR, [0, 0, 0]);
  const bait = new THREE.Vector3(...HOOK_BAIT_ANCHOR), tip = new THREE.Vector3(...HOOK_TIP), eye = new THREE.Vector3(...HOOK_EYE);
  assert.ok(tip.distanceTo(bait) > HOOK_WIRE_RADIUS * 6, 'bait attachment and sharp point remain visually separate');
  assert.ok(eye.distanceTo(tip) > HOOK_WIRE_RADIUS * 12, 'the line eye is distinct from the mouth attachment');
  const gear = new THREE.Group(); gear.position.set(140, 90, -30); gear.rotation.set(0.3, -0.4, 0.2);
  assert.ok(gear.localToWorld(bait).distanceTo(gear.position) < 1e-8);
});

test('QA hook: rotated and scaled gear attaches its actual tip to the mouth and keeps the line on its eye', () => {
  for (const parented of [false, true]) for (const rotation of [0, 0.45, -1.1]) for (const scale of [0.65, 1, 1.8]) {
    const parent = new THREE.Group(); parent.position.set(100, -70, 35); parent.rotation.set(0.2, -0.5, 0.3); parent.scale.set(1.2, 0.8, 1.6);
    const gear = new THREE.Group(); gear.position.set(-10, 20, -30); gear.rotation.set(rotation, rotation * 0.7, -rotation * 0.4); gear.scale.set(scale, scale * 0.9, scale * 1.1);
    if (parented) parent.add(gear);
    const mouth = new THREE.Vector3(-85, 224, 316);
    attachHookTip(gear, mouth);
    const actualTip = gear.localToWorld(new THREE.Vector3(...HOOK_TIP));
    assert.ok(actualTip.distanceTo(mouth) < 1e-8, 'attachment accounts for ancestor transforms and gear scale');
    const expectedEye = new THREE.Vector3(...HOOK_EYE).applyMatrix4(gear.matrixWorld);
    assert.ok(hookEyeWorld(gear).distanceTo(expectedEye) < 1e-8);
    const minimumScale = scale * .9 * (parented ? .8 : 1);
    assert.ok(hookEyeWorld(gear).distanceTo(mouth) >= new THREE.Vector3(...HOOK_EYE).distanceTo(new THREE.Vector3(...HOOK_TIP)) * minimumScale - 1e-8, 'scaled eye-to-tip separation cannot collapse into the mouth');
  }
});

test('QA hook: actual metal geometry is thin and no longer than the visible size-six shrimp bait', () => {
  const bait = createHookBaitGeometry().scale(6, 6, 6).rotateZ(.4);
  bait.computeBoundingBox();
  const baitSize = bait.boundingBox!.getSize(new THREE.Vector3());
  const baitLength = Math.max(baitSize.x, baitSize.y, baitSize.z);
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(HOOK_CURVE.map(point => new THREE.Vector3(...point))), 24, HOOK_WIRE_RADIUS, 7, false);
  const eye = new THREE.TorusGeometry(1.25, .35, 6, 12).translate(...HOOK_EYE);
  const tip = new THREE.ConeGeometry(.8, 3, 5).rotateZ(.3);
  const tipPosition = new THREE.Vector3(...HOOK_TIP).sub(new THREE.Vector3(0, 1.5, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), .3));
  tip.translate(tipPosition.x, tipPosition.y, tipPosition.z);
  const hookBounds = new THREE.Box3();
  for (const geometry of [tube, eye, tip]) { geometry.computeBoundingBox(); hookBounds.union(geometry.boundingBox!); }
  const hookSize = hookBounds.getSize(new THREE.Vector3());
  assert.ok(baitLength >= 13, 'the bait retains its recognizable, physical size-six shrimp model');
  assert.ok(Math.max(hookSize.x, hookSize.y, hookSize.z) <= baitLength, 'the hook does not exceed the length of its bait, including the eye and point');
  assert.ok(HOOK_WIRE_RADIUS * 2 <= baitSize.z * .3, 'metal remains substantially thinner than the bait body');
  for (const geometry of [bait, tube, eye, tip]) geometry.dispose();
});
