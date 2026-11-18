import * as THREE from 'three';
import { WORLD, type Food } from '../shared/types';
import { createShark, type SharkRig } from './shark-shapes';
import { SharkMotionTracker, animateSharkRig, limitSharkOrientation } from './shark-motion';
import { creatureHitStrength } from './creature-motion';

/** Rare filter-feeding sharks use the same continuous swimming rig as other sharks. */
export class WhaleSharkRenderer {
  private readonly rigs = new Map<string, SharkRig>();
  private readonly motion = new SharkMotionTracker();
  constructor(private readonly parent: THREE.Object3D) {}

  update(food: Food, position: THREE.Vector3, angle: number, snapshotTime: number, visualTime: number, dt: number): THREE.Matrix4 {
    let rig = this.rigs.get(food.id);
    if (!rig) {
      rig = createShark('whale-shark', '#7b9ba6');
      rig.group.name = `whale-shark:${food.id}`;
      this.rigs.set(food.id, rig); this.parent.add(rig.group);
    }
    const motion = this.motion.update({ ...food, angle: food.angle ?? 0 }, snapshotTime, dt);
    const orientation = limitSharkOrientation({ ...food, x:position.x+WORLD.width/2, y:position.z+WORLD.height/2, depth:700-position.y, angle:-angle }, { pitch:motion.pitch, bank:motion.bank });
    rig.group.position.copy(position);
    rig.group.rotation.set(orientation.bank, angle, orientation.pitch, 'YXZ');
    rig.group.scale.setScalar(food.size);
    // The filter feeder opens its broad mouth while feeding; this is not a bite attack.
    animateSharkRig(rig, motion, food.huntState?.phase === 'striking' ? .4 : .08);
    const hit = creatureHitStrength(food.lastHitAt, visualTime);
    const tint = new THREE.Color('#ffffff').lerp(new THREE.Color('#f68f83'), hit);
    rig.group.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        const base = (material.userData.restColor ??= material.color.clone()) as THREE.Color;
        material.color.copy(base).multiply(tint);
      }
    });
    rig.group.updateMatrixWorld(true);
    return rig.group.matrix.clone();
  }

  retain(ids: ReadonlySet<string>): void {
    for (const [id, rig] of this.rigs) if (!ids.has(id)) {
      rig.group.removeFromParent();
      const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
      rig.group.traverse(node => { if(node instanceof THREE.Mesh) {
        geometries.add(node.geometry);
        for(const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
      }});
      for(const geometry of geometries) geometry.dispose();
      for(const material of materials) material.dispose();
      this.rigs.delete(id);
    }
    this.motion.retain(ids);
  }
  clear(): void { this.retain(new Set()); this.motion.clear(); }
  dispose(): void { this.clear(); }
}
