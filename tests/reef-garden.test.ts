import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCoralGarden } from '../src/reef-garden.ts';
import { createReefKelp } from '../src/reef-kelp.ts';
import { VegetationOcclusion } from '../src/vegetation-occlusion.ts';

test('each outcrop or kelp tuft is one indexed, vertex-painted mesh with independent occlusion', t => {
  for (const create of [createCoralGarden, createReefKelp]) {
    const occlusion = new VegetationOcclusion();
    const materials = [0, 17, 71].map((seed, i) => {
      const group = create(seed);
      assert.equal(group.children.length, 1);
      const mesh = group.children[0];
      assert.ok(mesh instanceof THREE.Mesh && mesh.material instanceof THREE.MeshStandardMaterial);
      const { geometry, material } = mesh;
      t.after(() => { geometry.dispose(); material.dispose(); });
      assert.ok(material.vertexColors);
      const count = geometry.getAttribute('position').count;
      for (const name of ['position', 'normal', 'color']) {
        const attribute = geometry.getAttribute(name);
        assert.equal(attribute.count, count);
        assert.ok(attribute.array.every(Number.isFinite));
      }
      const index = geometry.getIndex();
      assert.ok(index && index.count > 0 && index.count % 3 === 0);
      assert.ok(index.array.every((vertex: number) => vertex >= 0 && vertex < count));
      group.position.x = i * 500;
      occlusion.register(group);
      return material;
    });
    occlusion.update(new THREE.Vector3(0, 40, 300), new THREE.Vector3(0, 40, -300), 16, .2);
    assert.ok(materials[0].opacity < .5 && !materials[0].depthWrite);
    assert.ok(materials.slice(1).every(m => m.opacity === 1 && m.depthWrite));
  }
});

test('kelp has a finite, varying wave phase per vertex and shades both sides of each ribbon', t => {
  const mesh = createReefKelp(4).children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const { geometry, material } = mesh;
  t.after(() => { geometry.dispose(); material.dispose(); });
  assert.equal(material.side, THREE.DoubleSide);
  assert.ok(material.defines?.REEF_KELP);
  const phase = geometry.getAttribute('bladePhase');
  assert.equal(phase.itemSize, 1);
  assert.equal(phase.count, geometry.getAttribute('position').count);
  assert.ok(phase.array.every(Number.isFinite));
  assert.ok(new Set(phase.array).size > 1);
});
