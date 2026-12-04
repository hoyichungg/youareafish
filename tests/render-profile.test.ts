import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { oceanFieldOfView, oceanRenderProfile } from '../src/render-profile.ts';

test('portrait chase view includes nearby prey that the old fixed lens crops', () => {
  const project = (fov: number) => {
    const camera = new THREE.PerspectiveCamera(fov, 390 / 844, 5, 9000);
    camera.position.set(-590, 255, 95);
    camera.lookAt(125, 16, 0);
    camera.updateMatrixWorld();
    return new THREE.Vector3(250, 0, 220).project(camera);
  };
  assert.ok(project(48).x > 1, 'old portrait lens hides the nearby side target');
  const visible = project(oceanFieldOfView(390, 844, true));
  assert.ok(Math.abs(visible.x) < .9 && Math.abs(visible.y) < 1 && Math.abs(visible.z) < 1);
});

test('resizing and leaving a game keep a finite lens and preserve the desktop composition', () => {
  for (const [width, height] of [[390, 844], [844, 390], [1920, 1080], [1, 5000]]) {
    const fov = oceanFieldOfView(width, height, true);
    const camera = new THREE.PerspectiveCamera(fov, width / height, 5, 9000);
    assert.ok(camera.projectionMatrix.elements.every(Number.isFinite));
    assert.ok(fov >= 48 && fov <= 72, 'portrait compensation must not become a fisheye lens');
    assert.equal(oceanFieldOfView(width, height, false), 48, 'landing composition resets after leaving');
  }
  assert.equal(oceanFieldOfView(1920, 1080, true), 48);
  assert.equal(oceanFieldOfView(844, 390, true), 48);
  for (const [width, height] of [[0, 844], [390, 0], [NaN, 844], [390, Infinity]]) {
    assert.equal(oceanFieldOfView(width, height, true), 48);
  }
});

test('high-density touch screens render under half the previous pixel area without shrinking the canvas', () => {
  for (const density of [2, 3, 4]) {
    const touch = oceanRenderProfile(density, true);
    const desktop = oceanRenderProfile(density, false);
    const area = 390 * 844;
    assert.ok(area * touch.pixelRatio ** 2 < area * desktop.pixelRatio ** 2 / 2);
    assert.equal(touch.antialias, false, 'mobile render target does not add multisample work');
    assert.equal(desktop.antialias, true);
  }
  assert.equal(oceanRenderProfile(1, true).pixelRatio, 1, 'ordinary density is not supersampled');
  assert.equal(oceanRenderProfile(NaN, true).pixelRatio, 1);
});

test('mobile decoration geometry retains the same sea extent with a lower vertex budget', () => {
  const touch = oceanRenderProfile(3, true), desktop = oceanRenderProfile(2, false);
  const surface = (segments: number) => new THREE.PlaneGeometry(22000, 22000, segments, segments);
  const small = surface(touch.surfaceSegments), large = surface(desktop.surfaceSegments);
  try {
    small.computeBoundingBox(); large.computeBoundingBox();
    assert.deepEqual(small.boundingBox, large.boundingBox, 'both profiles must cover the same sea');
    assert.ok(small.getAttribute('position').count < large.getAttribute('position').count / 2);
    assert.ok(touch.particleCount <= desktop.particleCount / 2);
    assert.ok(touch.rainCount < desktop.rainCount / 2);
  } finally { small.dispose(); large.dispose(); }
});
