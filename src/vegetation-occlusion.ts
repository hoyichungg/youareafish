import * as THREE from 'three';

/** Only foreground vegetation fades; the seabed and game visibility rules stay physical. */
export class VegetationOcclusion {
  private readonly entries: { group: THREE.Group; bounds: THREE.Box3; materials: { material: THREE.Material; opacity: number; transparent: boolean; depthWrite: boolean }[]; opacity: number }[] = [];
  private readonly ray = new THREE.Ray();
  private readonly box = new THREE.Box3();
  private readonly hit = new THREE.Vector3();

  register(group: THREE.Group): void {
    // The batched geometry is local to the plant, so wind rotation can be applied each frame.
    const bounds = new THREE.Box3(), unique = new Set<THREE.Material>();
    for (const child of group.children) if (child instanceof THREE.Mesh) {
      child.geometry.computeBoundingBox(); child.updateMatrix();
      if (child.geometry.boundingBox) bounds.union(child.geometry.boundingBox.clone().applyMatrix4(child.matrix));
      for (const material of Array.isArray(child.material) ? child.material : [child.material]) unique.add(material);
    }
    this.entries.push({ group, bounds, opacity: 1, materials: [...unique].map(material => ({ material, opacity: material.opacity, transparent: material.transparent, depthWrite: material.depthWrite })) });
  }

  update(camera: THREE.Vector3, target: THREE.Vector3 | undefined, size: number, dt: number): void {
    const distance = target ? camera.distanceTo(target) : 0;
    if (target && distance > 0) this.ray.set(camera, this.hit.copy(target).sub(camera).normalize());
    for (const entry of this.entries) {
      entry.group.updateWorldMatrix(true, false);
      this.box.copy(entry.bounds).applyMatrix4(entry.group.matrixWorld).expandByScalar(Math.max(8, size * .55));
      const intersects = target && distance > 0 && (this.box.containsPoint(camera) || (this.ray.intersectBox(this.box, this.hit) !== null && camera.distanceTo(this.hit) < distance));
      const desired = intersects ? .18 : 1;
      entry.opacity = THREE.MathUtils.lerp(entry.opacity, desired, 1 - Math.exp(-dt * (intersects ? 13 : 5)));
      if (entry.opacity > .995) entry.opacity = 1;
      const faded = entry.opacity < 1;
      for (const original of entry.materials) {
        original.material.opacity = original.opacity * entry.opacity;
        original.material.transparent = faded || original.transparent;
        original.material.depthWrite = faded ? false : original.depthWrite;
      }
    }
  }
}
