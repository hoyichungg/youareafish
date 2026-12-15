import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { KAIJU_RULES, MILITARY_ORDER } from '../shared/kaiju.ts';
import { giantMouth } from '../shared/giant-locomotion.ts';
import { createKaijuModel, animateKaiju } from '../src/kaiju-model.ts';
import { createMilitaryModel } from '../src/military-models.ts';

test('kaiju silhouette stays upright and its mouth meets the visual flare', () => {
  const model = createKaijuModel(); model.group.scale.setScalar(KAIJU_RULES.size);
  const origin = giantMouth({ x: 0, y: 0, depth: 0, angle: 0 });
  const flare = new THREE.Vector3(origin.x, -origin.depth!, origin.y);
  for (const pitch of [-Math.PI / 3, 0, Math.PI / 3]) {
    animateKaiju(model.kaijuRig, 2, pitch, true, .6, true); model.group.updateMatrixWorld(true);
    const mouth = model.mouth.getWorldPosition(new THREE.Vector3());
    assert.ok(mouth.distanceTo(flare) < 45, 'mouth remains inside atomic muzzle flare');
    assert.equal(model.group.rotation.z, 0, 'aim only moves the head, not the upright body');
  }
  const bounds = new THREE.Box3().setFromObject(model.group), size = bounds.getSize(new THREE.Vector3());
  assert.ok(size.x > 400 && size.y > 300, 'long tail and tall biped silhouette');
  assert.ok(bounds.max.y > 140 && bounds.min.y < -100, 'head above and legs below body center');
  assert.ok(model.kaijuRig.plates.emissiveIntensity > 2);
  animateKaiju(model.kaijuRig, 2, 0, false, 0, false);
  assert.ok(model.kaijuRig.plates.emissiveIntensity < 1);
});

test('all five military models are finite, bounded and animate the proper parts', () => {
  for (const kind of MILITARY_ORDER) {
    const model = createMilitaryModel(kind); model.group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(model.group), size = bounds.getSize(new THREE.Vector3());
    assert.ok([...bounds.min, ...bounds.max].every(Number.isFinite), `${kind} finite bounds`);
    assert.ok(size.x > 60 && size.x < 250 && size.y < 160 && size.z < 200, `${kind} readable world scale`);
    let meshes = 0;
    model.group.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      meshes++;
      const positions = node.geometry.attributes.position;
      assert.ok(Array.from(positions.array).every(Number.isFinite), `${kind} finite vertices`);
    });
    assert.ok(meshes <= 14, `${kind} draw-call budget`);
    if (kind === 'helicopter') assert.ok(model.rotors.length > 0, 'helicopter has a moving rotor');
    if (kind === 'submarine') assert.ok(model.propellers.length > 0, 'submarine has a moving propeller');
    if (kind === 'tank') assert.ok(bounds.min.y < -30, 'tank sits on a submerged island foundation');
  }
});
