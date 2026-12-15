import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createReefParticles, ReefLight } from '../src/reef-light.ts';

function fixture() {
  const environment = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
  const stones = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 2);
  environment.add(floor, stones);
  const particles = createReefParticles(360, 700);
  const reef = new ReefLight(environment, particles, 700);
  const camera = new THREE.PerspectiveCamera();
  const fog = new THREE.FogExp2('#0a3d43', 0.0008);
  const shader = (material: THREE.MeshStandardMaterial) => {
    const standard = THREE.ShaderLib.standard;
    const source = {
      vertexShader: standard.vertexShader, fragmentShader: standard.fragmentShader, uniforms: {},
    } as Parameters<THREE.Material['onBeforeCompile']>[0];
    material.onBeforeCompile(source, {} as THREE.WebGLRenderer);
    return source;
  };
  const dispose = () => {
    reef.dispose();
    stones.dispose();
    for (const object of [floor, stones, particles]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  };
  return { environment, floor, stones, particles, reef, camera, fog, shader, dispose };
}

test('world lighting shares one seamless map and one clock across rocks, terrain and motes', () => {
  const view = fixture();
  try {
    const terrain = view.shader(view.floor.material);
    const rock = view.shader(view.stones.material);
    assert.match(terrain.vertexShader, /vReefWorld = cameraPosition \+ mvPosition/);
    assert.match(rock.fragmentShader, /outgoingLight \*= mix/);
    assert.ok(terrain.fragmentShader.indexOf('outgoingLight *= mix') < terrain.fragmentShader.indexOf('#include <fog_fragment>'));
    assert.equal(terrain.uniforms.reefPattern, rock.uniforms.reefPattern);
    assert.equal(terrain.uniforms.reefTime, view.particles.material.uniforms.uTime);
    assert.equal(view.particles.geometry.getAttribute('position').count, 360);
    const texture = terrain.uniforms.reefPattern.value as THREE.DataTexture;
    assert.equal(texture.wrapS, THREE.RepeatWrapping);
    assert.equal(texture.wrapT, THREE.RepeatWrapping);
    assert.ok(texture.generateMipmaps);
    const image = texture.image.data as Uint8Array;
    let peaks = 0;
    for (let i = 0; i < image.length; i += 4) if (image[i] > 230) peaks++;
    assert.ok(peaks > image.length * 0.002 && peaks < image.length * 0.025, 'light concentrates into narrow highlights');
    assert.equal(view.reef.beams.material.depthWrite, false);
    assert.equal(view.reef.beams.material.depthTest, true);
    assert.equal(view.reef.beams.geometry.instanceCount, 81);
  } finally {
    view.dispose();
  }
});

test('shallow shimmer retreats in storms and disappears at night, at depth and above water', () => {
  const view = fixture();
  const { environment, camera, fog, reef } = view;
  const base = fog.color.clone(), horizon = environment.getObjectByName('reef-horizon')!;
  const visit = (meters: number, day = 1, cloud = 0, above = 0) => {
    fog.color.copy(base);
    camera.position.set(-840, 700 - meters * 10, 1245);
    reef.update(12, camera, fog, day, cloud, meters, above);
    assert.ok(horizon.position.equals(camera.position));
    assert.equal(fog.density, 0.0008);
    assert.equal(horizon.visible, reef.beams.visible);
    return fog.color.g - base.g;
  };
  const map = view.shader(view.floor.material).uniforms.reefPattern.value as THREE.DataTexture;
  let released = false;
  map.addEventListener('dispose', () => { released = true; });
  try {
    const clear = visit(25);
    assert.ok(clear > 0 && reef.beams.visible);
    assert.ok(visit(25, 1, 1) < clear / 4);
    assert.ok(visit(140) < clear / 2);
    for (const delta of [visit(25, 0), visit(200), visit(8000), visit(0, 1, 0, 1)]) assert.equal(delta, 0);
    assert.equal(reef.beams.visible, false);
    assert.equal(visit(25), clear);
    assert.equal(reef.beams.visible, true);
    assert.equal(view.particles.material.uniforms.uTime.value, 12);
  } finally {
    view.dispose();
  }
  assert.ok(released);
  assert.equal(environment.getObjectByName('reef-sunbeams'), undefined);
  assert.equal(environment.getObjectByName('reef-horizon'), undefined);
});
