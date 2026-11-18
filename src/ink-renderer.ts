import * as THREE from 'three';
import { WORLD, type InkCloud } from '../shared/types';
import { INK_RULES } from '../shared/visibility';

const PUFFS = 24, CAPACITY = INK_RULES.maxClouds * PUFFS;
const random = (seed: number) => { const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };

/** A single draw call for expanding, soft-edged ink; no opaque screen-sized sphere. */
export class InkRenderer {
  private readonly positions = new Float32Array(CAPACITY * 3);
  private readonly sizes = new Float32Array(CAPACITY);
  private readonly opacity = new Float32Array(CAPACITY);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uScale: { value: 1 }, uTime: { value: 0 } },
    vertexShader: `
      attribute float puffSize; attribute float puffOpacity;
      uniform float uScale; varying float vOpacity; varying float vSeed;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(puffSize * uScale / max(1.0, -view.z), 1.0, 1100.0);
        vOpacity = puffOpacity; vSeed = position.x * .013 + position.z * .017;
      }`,
    fragmentShader: `
      uniform float uTime; varying float vOpacity; varying float vSeed;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float angle = atan(p.y, p.x);
        float edge = length(p) + .06 * sin(angle * 5.0 + vSeed + uTime * .8) + .035 * sin(angle * 9.0 - uTime);
        float alpha = (1.0 - smoothstep(.2, .96, edge)) * vOpacity;
        if (alpha < .004) discard;
        gl_FragColor = vec4(mix(vec3(.025,.029,.045), vec3(.09,.07,.115), smoothstep(0.0,1.0,edge)), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  private readonly points = new THREE.Points(this.geometry, this.material);

  constructor(parent: THREE.Group) {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('puffSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('puffOpacity', new THREE.BufferAttribute(this.opacity, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0); this.points.frustumCulled = false; parent.add(this.points);
  }

  update(clouds: readonly InkCloud[], elapsed: number, time: number, camera: THREE.PerspectiveCamera, height: number, pixelRatio: number): void {
    let count = 0;
    for (const cloud of clouds.slice(0, INK_RULES.maxClouds)) {
      const age = cloud.age + elapsed, remaining = cloud.lifetime - age;
      if (remaining <= 0) continue;
      const fade = Math.min(1, remaining / INK_RULES.fadeSeconds), radius = cloud.radius;
      for (let j = 0; j < PUFFS; j++) {
        const angle = random(j + 20) * Math.PI * 2 + age * .12;
        const spread = Math.sqrt(random(j + 40)) * radius * .43;
        this.positions[count * 3] = cloud.x - WORLD.width / 2 + Math.cos(angle) * spread;
        this.positions[count * 3 + 1] = 700 - cloud.depth + (random(j + 60) - .5) * radius * .7 + Math.sin(age + j) * 3;
        this.positions[count * 3 + 2] = cloud.y - WORLD.height / 2 + Math.sin(angle) * spread;
        this.sizes[count] = radius * (1.05 + random(j + 80) * .35);
        this.opacity[count] = fade * (.18 + random(j + 100) * .13);
        count++;
      }
    }
    for (const attribute of Object.values(this.geometry.attributes)) attribute.needsUpdate = true;
    this.geometry.setDrawRange(0, count);
    this.material.uniforms.uScale.value = height * pixelRatio / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.material.uniforms.uTime.value = time;
  }

  clear(): void { this.geometry.setDrawRange(0, 0); }
}
