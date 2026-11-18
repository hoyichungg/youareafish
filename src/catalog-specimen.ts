import * as THREE from 'three';
import type { Species } from '../shared/ecology';
import { WORLD, type Food } from '../shared/types';
import { getBioluminescenceProfile } from '../shared/bioluminescence';
import { MarineSpeciesRenderer } from './species-renderer';
import { createBasicFish } from './basic-fish-model';
import { createShark, type SharkRig } from './shark-shapes';
import { animateSharkRig, SharkMotionTracker } from './shark-motion';

/** Bounds of visible instances only; zero-count ocean batches are not specimens. */
export function specimenBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert(), bounds = new THREE.Box3();
  const instance = new THREE.Matrix4(), transform = new THREE.Matrix4();
  root.traverseVisible(node => {
    if (!(node instanceof THREE.Mesh)) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    if (!node.geometry.boundingBox) return;
    transform.multiplyMatrices(inverse, node.matrixWorld);
    if (node instanceof THREE.InstancedMesh) {
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, instance);
        bounds.union(node.geometry.boundingBox.clone().applyMatrix4(transform.clone().multiply(instance)));
      }
    } else bounds.union(node.geometry.boundingBox.clone().applyMatrix4(transform));
  });
  return bounds;
}

/** A detached display specimen. No live entity, room or profile is read or mutated. */
export class CatalogSpecimen {
  readonly group = new THREE.Group();
  private readonly normalized = new THREE.Group();
  private readonly raw = new THREE.Group();
  private marine?: MarineSpeciesRenderer;
  private shark?: SharkRig;
  private angler?: ReturnType<typeof createBasicFish>;
  private readonly motion = new SharkMotionTracker();
  private readonly food: Food;
  private scale = 0;
  private disposed = false;

  constructor(readonly species: Species) {
    this.group.name = `catalog:${species.id}`;
    this.group.add(this.normalized); this.normalized.add(this.raw);
    this.food = {id: `catalog-${species.id}`, kind: species.kind, species: species.id,
      x: WORLD.width / 2, y: WORLD.height / 2, depth: 700, angle: 0, size: 36, value: species.value};
    try {
      if (species.predator === 'shark') {
        this.shark = createShark(species.id, species.color);
        this.shark.group.scale.setScalar(36); this.raw.add(this.shark.group);
      } else if (species.predator === 'angler') {
        this.angler = createBasicFish(species.color, true, true);
        this.angler.group.scale.setScalar(36); this.raw.add(this.angler.group);
        const organ = getBioluminescenceProfile({species: species.id})?.organs[0];
        if (organ) {
          const bulb = new THREE.Mesh(new THREE.SphereGeometry(organ.radius, 12, 8), new THREE.MeshBasicMaterial({color:'#a6efff'}));
          bulb.position.set(organ.x, organ.y, organ.z); this.angler.group.add(bulb);
        }
      } else this.marine = new MarineSpeciesRenderer(this.raw);
      this.update(0, 0);
    } catch (error) { this.dispose(); throw error; }
  }

  update(time: number, dt: number): void {
    if (this.disposed) return;
    // A local display trajectory drives the same motion code without moving the specimen on screen.
    this.food.x = WORLD.width / 2 + time * 65;
    if (this.marine) this.marine.update([this.food], time, dt);
    if (this.shark) animateSharkRig(this.shark, this.motion.update(this.food as Food & {angle: number}, time, dt), .04);
    if (this.angler) {
      this.angler.tail.rotation.y = Math.sin(time * 2.2) * .15;
      this.angler.fins.forEach((fin, i) => { fin.rotation.x = Math.sin(time * 1.8 + i) * .12; });
    }
    const bounds = specimenBounds(this.raw);
    if (bounds.isEmpty()) throw new Error(`Missing catalog model: ${this.species.id}`);
    if (!this.scale) this.scale = 2.65 / bounds.getSize(new THREE.Vector3()).length();
    this.normalized.scale.setScalar(this.scale);
    this.normalized.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-this.scale);
    this.group.updateMatrixWorld(true);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // These owners remove and release their dynamic meshes first.
    this.marine?.dispose(); this.motion.clear();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.raw.traverse(node => { if (node instanceof THREE.Mesh) {
      geometries.add(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
      if (node instanceof THREE.InstancedMesh) node.dispose();
    }});
    geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose());
    this.raw.clear(); this.group.removeFromParent();
  }
}
