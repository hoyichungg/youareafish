import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WORLD, type Food } from '../shared/types.ts';
import { bioluminescenceStrength, getBioluminescenceProfile } from '../shared/bioluminescence.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';
import { BioluminescenceRenderer } from '../src/bioluminescence-renderer.ts';

function makeFood(species: string, kind: Food['kind'] = 'fish'): Food {
  return {id: species, species, kind, x: WORLD.width/2, y: WORLD.height/2, depth: 1500, size: 25, value: 3, angle: .7, pitch: .32, hp: 30, maxHp: 30};
}

test('photophores follow the interpolated fish body, rather than an independent snapshot pose', () => {
  const group = new THREE.Group(), marine = new MarineSpeciesRenderer(group), glow = new BioluminescenceRenderer(group);
  const food = makeFood('lanternfish'), camera = new THREE.PerspectiveCamera(60, 1, .1, 5000);
  camera.position.set(0, -700, 400);
  marine.update([food], 1, .05, camera.position);
  food.x += 50; food.depth! += 20; food.angle = 1.2;
  marine.update([food], 1.1, .05, camera.position);
  const body = marine.getMatrix(food.id)!;
  assert.ok(new THREE.Vector3().setFromMatrixPosition(body).x < 50, 'the rendered body is still interpolating');
  const saved = body.clone(); body.elements[12] = 999999;
  assert.deepEqual(marine.getMatrix(food.id)!.elements, saved.elements, 'callers cannot mutate the displayed pose');
  glow.update([food], camera, {time: 1.1, inkClouds: [], fogDensity: 0, viewportHeight: 800, pixelRatio: 1, resolveMatrix: (id, attachment) => marine.getMatrix(id, attachment)});
  const cores = group.getObjectByName('bioluminescent-organs') as THREE.InstancedMesh;
  const organs = getBioluminescenceProfile(food)!.organs;
  assert.equal(cores.count, organs.length);
  const actual = new THREE.Matrix4();
  organs.forEach((organ, i) => {
    cores.getMatrixAt(i, actual);
    const expected = new THREE.Vector3(organ.x, organ.y, organ.z).applyMatrix4(saved);
    assert.ok(new THREE.Vector3().setFromMatrixPosition(actual).distanceTo(expected) < .0001);
  });
  glow.dispose(); marine.dispose();
});

test('vampire arm tips only glow under threat and remain attached to the animated arms', () => {
  const group = new THREE.Group(), marine = new MarineSpeciesRenderer(group), glow = new BioluminescenceRenderer(group);
  const food = makeFood('vampire-squid', 'squid'), camera = new THREE.PerspectiveCamera(60, 1, .1, 5000);
  camera.position.set(0, -650, 350);
  assert.equal(bioluminescenceStrength(food, 10), 0);
  food.behavior = {state: 'fleeing', remaining: 2, targetId: 'threat'};
  marine.update([food], 10, .05, camera.position);
  const body = marine.getMatrix(food.id)!, arms = marine.getMatrix(food.id, 'arms')!;
  assert.notDeepEqual(body.elements, arms.elements, 'tips use the actual separate arm transform');
  glow.update([food], camera, {time: 10, inkClouds: [], fogDensity: 0, viewportHeight: 800, pixelRatio: 1, resolveMatrix: (id, attachment) => marine.getMatrix(id, attachment)});
  const cores = group.getObjectByName('bioluminescent-organs') as THREE.InstancedMesh;
  const organs = getBioluminescenceProfile(food)!.organs;
  assert.equal(cores.count, 8);
  const actual = new THREE.Matrix4();
  organs.forEach((organ, i) => {
    assert.equal(organ.attachment, 'arms');
    cores.getMatrixAt(i, actual);
    assert.ok(new THREE.Vector3().setFromMatrixPosition(actual).distanceTo(new THREE.Vector3(organ.x, organ.y, organ.z).applyMatrix4(arms)) < .0001);
  });
  food.behavior = {state: 'idle', remaining: 0, targetId: null};
  glow.update([food], camera, {time: 11, inkClouds: [], fogDensity: 0, viewportHeight: 800, pixelRatio: 1, resolveMatrix: id => marine.getMatrix(id)});
  assert.equal(cores.count, 0);
  assert.ok(bioluminescenceStrength({...food, lastHitAt: 0}, 1) > 0, 'a zero-time real hit still activates the display');
  assert.equal(bioluminescenceStrength({...food, lastHitAt: 0}, 4), 0);
  glow.dispose(); marine.dispose();
});

test('old luminous body materials cannot bypass the shared organ visibility path', () => {
  const group = new THREE.Group(), marine = new MarineSpeciesRenderer(group);
  const foods = [makeFood('lanternfish'), makeFood('deep-shrimp', 'shrimp'), makeFood('viperfish'), makeFood('dragonfish'), makeFood('vampire-squid', 'squid'), makeFood('moon-jelly', 'jellyfish')];
  marine.update(foods, 1, .05);
  group.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material instanceof THREE.MeshStandardMaterial) assert.equal(material.emissive.getHex(), 0);
    }
  });
  assert.equal(getBioluminescenceProfile({species: 'dumbo-octopus'}), undefined);
  assert.equal(getBioluminescenceProfile({species: 'giant-squid'}), undefined);
  assert.equal(getBioluminescenceProfile({species: '__proto__'}), undefined);
  marine.dispose();
});

test('glow pool uses no lights and releases its GPU resources exactly once', () => {
  const group = new THREE.Group(), glow = new BioluminescenceRenderer(group);
  let geometries = 0, materials = 0, meshes = 0;
  group.traverse(object => {
    assert.equal(object instanceof THREE.Light, false);
    if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
      object.geometry.addEventListener('dispose', () => geometries++);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.addEventListener('dispose', () => materials++);
      if (object instanceof THREE.InstancedMesh) object.addEventListener('dispose', () => meshes++);
    }
  });
  glow.dispose(); glow.dispose();
  assert.equal(group.children.length, 0);
  assert.equal(geometries, 2); assert.equal(materials, 2); assert.equal(meshes, 1);
});
