import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PALETTE } from '../shared/types.ts';
import { PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { createPlayableFish } from '../src/player-fish-models.ts';

const species = PLAYABLE_FISH.filter(fish => fish.id !== 'reef-shark');

test('the swimming rig and high-detail portrait use the same body, fin and bite anchors', () => {
  for (const { id } of species) {
    const swimming = createPlayableFish(id, PALETTE[0]);
    const portrait = createPlayableFish(id, PALETTE[0], 'preview');
    assert.deepEqual(swimming.tail.position, portrait.tail.position);
    assert.equal(swimming.fins.length, 2);
    swimming.fins.forEach((fin, i) => assert.ok(fin.position.distanceTo(portrait.fins[i].position) < .005));
    assert.deepEqual(swimming.mouth.position, portrait.mouth.position);
    assert.equal(swimming.mouth.position.x, 1.105);
    const a = new THREE.Box3().setFromBufferAttribute(swimming.body.geometry.getAttribute('position') as THREE.BufferAttribute);
    const b = new THREE.Box3().setFromBufferAttribute(portrait.body.geometry.getAttribute('position') as THREE.BufferAttribute);
    assert.ok(a.min.distanceTo(b.min) < .01 && a.max.distanceTo(b.max) < .01);
    for (const rig of [swimming, portrait]) {
      let draws = 0, triangles = 0;
      rig.group.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        draws++;
        const geometry = node.geometry as THREE.BufferGeometry;
        triangles += geometry.getIndex()!.count / 3;
        for (const attr of Object.values(geometry.attributes)) assert.ok(attr.array.every(Number.isFinite), id);
        if (node.material.vertexColors) {
          assert.equal(geometry.getAttribute('color').count, geometry.getAttribute('position').count);
        }
      });
      assert.ok(draws <= 10);
      assert.ok(triangles < (rig === swimming ? 3500 : 35000), id);
    }
  }
});

test('every selectable pigment changes the skin without changing the silhouette', () => {
  for (const { id } of species) {
    const bodies = PALETTE.map(accent => createPlayableFish(id, accent).body.geometry);
    const pigments = new Set<string>();
    for (const body of bodies) {
      assert.deepEqual(body.getAttribute('position').array, bodies[0].getAttribute('position').array);
      const tint = body.getAttribute('color');
      const points = body.getAttribute('position');
      let flank = 0;
      for (let i = 1; i < points.count; i++) if (points.getZ(i) > points.getZ(flank)) flank = i;
      pigments.add([tint.getX(flank), tint.getY(flank), tint.getZ(flank)].join(','));
    }
    assert.equal(pigments.size, PALETTE.length, id);
  }
});
