import * as THREE from 'three';
import { BIOLUMINESCENCE_RULES, bioluminescenceStrength, bioluminescenceVisibility, getBioluminescenceProfile } from '../shared/bioluminescence';
import { WORLD, type Food, type InkCloud, type Predator, type Vec } from '../shared/types';

export type BioluminescenceRenderOptions = {
  time: number;
  inkClouds: readonly InkCloud[];
  fogDensity: number;
  viewportHeight: number;
  pixelRatio: number;
  resolveMatrix: (id: string, attachment?: 'arms') => THREE.Matrix4 | undefined;
};
const CAPACITY = BIOLUMINESCENCE_RULES.maxOrgans;
const toOcean = (position: THREE.Vector3): Vec => ({x: position.x + WORLD.width/2, y: position.z + WORLD.height/2, depth: 700-position.y});

/** Two bounded draw calls. These luminous organs do not illuminate the whole ocean. */
export class BioluminescenceRenderer {
  private readonly positions = new Float32Array(CAPACITY*3);
  private readonly colors = new Float32Array(CAPACITY*3);
  private readonly sizes = new Float32Array(CAPACITY);
  private readonly opacity = new Float32Array(CAPACITY);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: {uScale: {value: 1}},
    vertexShader: `
      attribute vec3 glowColor;
      attribute float glowSize;
      attribute float glowOpacity;
      uniform float uScale;
      varying vec3 vColor;
      varying float vOpacity;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = view.z < 0.0 ? clamp(glowSize * uScale / max(1.0, -view.z), 0.0, 96.0) : 0.0;
        vColor = glowColor;
        vOpacity = glowOpacity;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying float vOpacity;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float radius = length(p);
        float alpha = exp(-radius*radius*4.5) * (1.0-smoothstep(.65, 1.0, radius)) * vOpacity;
        if (alpha < .002) discard;
        gl_FragColor = vec4(vColor, alpha);
        #include <colorspace_fragment>
      }`,
  });
  private readonly halos = new THREE.Points(this.geometry, this.material);
  private readonly cores = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    new THREE.MeshBasicMaterial({color: '#ffffff', transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false}),
    CAPACITY,
  );
  private readonly point = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly transform = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly color = new THREE.Color();
  private disposed = false;

  constructor(private readonly parent: THREE.Object3D) {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('glowColor', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('glowSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('glowOpacity', new THREE.BufferAttribute(this.opacity, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    this.halos.name = 'bioluminescent-halos'; this.cores.name = 'bioluminescent-organs';
    this.halos.frustumCulled = false; this.cores.frustumCulled = false;
    this.cores.count = 0; this.cores.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.parent.add(this.cores, this.halos);
  }

  update(entities: readonly (Food | Predator)[], camera: THREE.PerspectiveCamera, options: BioluminescenceRenderOptions): void {
    if (this.disposed) return;
    let count = 0, creatures = 0;
    const viewer = toOcean(camera.getWorldPosition(new THREE.Vector3()));
    const candidates = entities.filter(entity => (entity.hp === undefined || entity.hp > 0) && !!getBioluminescenceProfile(entity))
      .map(entity => ({entity, distance: Math.hypot(entity.x-viewer.x, entity.y-viewer.y, (entity.depth??260)-(viewer.depth??260))}))
      .filter(candidate => candidate.distance <= BIOLUMINESCENCE_RULES.maxDistance + candidate.entity.size*3)
      .sort((a,b) => a.distance-b.distance || a.entity.id.localeCompare(b.entity.id));
    const seen = new Set<string>();
    for (const {entity} of candidates) {
      if (count >= CAPACITY || creatures >= BIOLUMINESCENCE_RULES.maxCreatures) break;
      if (seen.has(entity.id)) continue;
      seen.add(entity.id);
      const profile = getBioluminescenceProfile(entity)!, strength = bioluminescenceStrength(entity, options.time);
      if (strength <= 0) continue;
      const body = options.resolveMatrix(entity.id);
      if (!body || !body.elements.every(Number.isFinite)) continue;
      const size = body.getMaxScaleOnAxis(), startCount = count;
      if (!(size > 0) || !Number.isFinite(size)) continue;
      for (const organ of profile.organs) {
        if (count >= CAPACITY) break;
        const matrix = organ.attachment ? options.resolveMatrix(entity.id, organ.attachment) : body;
        if (!matrix || !matrix.elements.every(Number.isFinite)) continue;
        this.point.set(organ.x, organ.y, organ.z).applyMatrix4(matrix);
        const visible = bioluminescenceVisibility(viewer, toOcean(this.point), options.inkClouds, options.fogDensity);
        if (visible <= .005) continue;
        this.scale.setScalar(organ.radius*size);
        this.transform.compose(this.point, this.rotation, this.scale);
        this.cores.setMatrixAt(count, this.transform);
        this.color.set(profile.color).multiplyScalar(strength*visible*2.2);
        this.cores.setColorAt(count, this.color);
        this.positions.set(this.point.toArray(), count*3);
        this.color.set(profile.color); this.colors.set(this.color.toArray(), count*3);
        this.sizes[count] = organ.haloRadius*size*2;
        this.opacity[count] = strength*visible*.52;
        count++;
      }
      if (count > startCount) creatures++;
    }
    this.cores.count = count; this.cores.instanceMatrix.needsUpdate = true;
    if (this.cores.instanceColor) this.cores.instanceColor.needsUpdate = true;
    this.geometry.setDrawRange(0, count);
    for (const attribute of Object.values(this.geometry.attributes)) attribute.needsUpdate = true;
    this.material.uniforms.uScale.value = Math.max(1, options.viewportHeight*options.pixelRatio) / (2*Math.tan(THREE.MathUtils.degToRad(camera.fov)/2));
  }

  clear(): void { this.cores.count = 0; this.geometry.setDrawRange(0, 0); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.clear();
    this.parent.remove(this.cores, this.halos);
    this.cores.geometry.dispose(); this.cores.material.dispose(); this.cores.dispose();
    this.geometry.dispose(); this.material.dispose();
  }
}
