import * as THREE from 'three';

/** Flexible mesh and leaded skirt. The caller supplies the same profile used for capture. */
export class CastNetModel {
  readonly group = new THREE.Group();
  private readonly segments = 40;
  private readonly rows = 16;
  private readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly skirt: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly brails: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly weights: THREE.InstancedMesh;
  private readonly transform = new THREE.Object3D();

  constructor() {
    const dynamic = (vertices: number) => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.LineSegments(dynamic(this.rows * this.segments * 4), new THREE.LineBasicMaterial({ color: '#c5c7b0', transparent: true, opacity: .64, depthWrite: false }));
    this.skirt = new THREE.LineLoop(dynamic(this.segments), new THREE.LineBasicMaterial({ color: '#9aab9f', transparent: true, opacity: .9 }));
    this.brails = new THREE.LineSegments(dynamic(16), new THREE.LineBasicMaterial({ color: '#c6c4a8', transparent: true, opacity: .72, depthWrite: false }));
    this.weights = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.7, 1.7, 5, 6).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#737e7b', roughness: .65, metalness: .35 }), this.segments);
    this.weights.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (const object of [this.mesh, this.skirt, this.brails, this.weights]) object.frustumCulled = false;
    const eye = new THREE.Mesh(new THREE.TorusGeometry(2, .65, 5, 10), new THREE.MeshStandardMaterial({ color: '#acb9ac', roughness: .5 }));
    eye.rotation.x = Math.PI / 2; eye.name = 'net-eye';
    this.group.add(this.mesh, this.skirt, this.brails, this.weights, eye);
  }

  /** Y positions are relative to the net centre; radius is a function of depth fraction. */
  update(topY: number, bottomY: number, radiusAt: (fraction: number) => number): void {
    const positions = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const point = (row: number, column: number) => {
      const t = row / this.rows, angle = (column + (row % 2) * .5) / this.segments * Math.PI * 2;
      const radius = radiusAt(t);
      return [Math.cos(angle) * radius, THREE.MathUtils.lerp(topY, bottomY, t), Math.sin(angle) * radius] as const;
    };
    let index = 0;
    // Staggered rows form diamond mesh, without a rigid hoop or spherical cage.
    for (let row = 0; row < this.rows; row++) for (let col = 0; col < this.segments; col++) {
      const p = point(row, col);
      for (const nextCol of [col, col + (row % 2 ? 1 : -1)]) {
        positions.setXYZ(index++, ...p); positions.setXYZ(index++, ...point(row + 1, nextCol));
      }
    }
    positions.needsUpdate = true;
    const skirt = this.skirt.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let col = 0; col < this.segments; col++) {
      const p = point(this.rows, col); skirt.setXYZ(col, ...p);
      this.transform.position.set(...p); this.transform.rotation.y = -col / this.segments * Math.PI * 2 + Math.PI / 2;
      this.transform.updateMatrix(); this.weights.setMatrixAt(col, this.transform.matrix);
    }
    skirt.needsUpdate = true; this.weights.instanceMatrix.needsUpdate = true;
    const brails = this.brails.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < 8; i++) {
      brails.setXYZ(i * 2, 0, topY, 0);
      brails.setXYZ(i * 2 + 1, ...point(this.rows, i / 8 * this.segments));
    }
    brails.needsUpdate = true;
    this.group.getObjectByName('net-eye')!.position.y = topY;
  }
}
