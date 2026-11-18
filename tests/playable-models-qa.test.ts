import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPlayableFish } from '../src/player-fish-models.ts';
import { PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { STAGES } from '../shared/types.ts';
import { playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';

test('QA playable models: all five fish and growth sizes stay above the existing seabed envelope while pitched and biting', () => {
  const point = new THREE.Vector3();
  for (const species of PLAYABLE_FISH) {
    const rig = createPlayableFish(species.id, '#f6bf64');
    const meshes: THREE.Mesh[] = [];
    rig.group.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
    assert.ok(meshes.length > 0);
    const rest = rig.body.scale.clone();
    for (const stage of STAGES) for (const pitch of [-Math.PI / 3, 0, Math.PI / 3]) {
      const size = stage.size * species.sizeMultiplier;
      for (const x of [500, 9000, 25500]) for (const yaw of [0, Math.PI / 2, Math.PI]) for (const motion of [-1, 1]) {
        // Match the renderer's normal swimming envelope, including breathing, tail sweep and maximum bite stretch.
        rig.group.position.set(x, 700 - playerSeafloorLimit(x, 1100, size, pitch), 1100);
        rig.group.rotation.set(0, yaw, pitch + motion * .025, 'YXZ');
        rig.group.scale.setScalar(size);
        rig.tail.rotation.y = motion * .65;
        rig.fins.forEach(fin => { fin.rotation.x = motion * .22; fin.rotation.y = motion * .12; });
        rig.body.scale.set(rest.x * 1.1, rest.y * 1.055, rest.z * 1.035);
        rig.mouth.scale.set(1, 5.6, 1.9); rig.mouth.position.x = 1.245;
        rig.group.updateMatrixWorld(true);
        let clearance = Infinity;
        for (const mesh of meshes) {
          const positions = mesh.geometry.getAttribute('position');
          for (let vertex = 0; vertex < positions.count; vertex++) {
            point.fromBufferAttribute(positions, vertex).applyMatrix4(mesh.matrixWorld);
            assert.ok(Number.isFinite(point.x + point.y + point.z));
            clearance = Math.min(clearance, point.y - (700 - seafloorDepth(point.x, point.z)));
          }
        }
        assert.ok(clearance >= -1e-6, `${species.id}, size ${size}, x ${x}, pitch ${pitch}, yaw ${yaw}: mesh penetrates floor by ${-clearance}`);
      }
    }
    const geometries = new Set(meshes.map(mesh => mesh.geometry));
    geometries.forEach(geometry => geometry.dispose());
    const materials = new Set(meshes.flatMap(mesh => Array.isArray(mesh.material) ? mesh.material : [mesh.material]));
    materials.forEach(material => material.dispose());
  }
});
