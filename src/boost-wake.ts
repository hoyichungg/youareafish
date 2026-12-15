import * as THREE from 'three';
import { WORLD, type Player } from '../shared/types';

const CAPACITY = 64;
const SPACING = 6.5;
const { smoothstep } = THREE.MathUtils;

/** A short wake shed from the local fish's tail, in the same space as the actors. */
export class BoostWake {
  private readonly positions = new THREE.BufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly bubbles = new THREE.BufferAttribute(new Float32Array(CAPACITY * 2), 2).setUsage(THREE.DynamicDrawUsage);
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pool = Array.from({ length: CAPACITY }, () => ({
    origin: new THREE.Vector3(), drift: new THREE.Vector3(), born: -Infinity, lifetime: 0, diameter: 0,
  }));
  private readonly previous = new THREE.Vector3();
  private readonly previousTail = new THREE.Vector3();
  private readonly tail = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private previousTime = -Infinity;
  private owner?: string;
  private life?: string | number;
  private next = 0;
  private remainder = 0;
  private seed = 93;

  constructor(
    parent: THREE.Group, private readonly waterTop: number,
    private readonly motion: Pick<MediaQueryList, 'matches'> | undefined =
      typeof window === 'undefined' ? undefined : window.matchMedia('(prefers-reduced-motion: reduce)'),
  ) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('bubble', this.bubbles);
    const material = new THREE.ShaderMaterial({
      depthWrite: false, transparent: true, toneMapped: false,
      uniforms: { pixelDensity: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float pixelDensity;
        attribute vec2 bubble;
        varying float vFade;
        void main() {
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = pixelDensity * clamp(bubble.x * 620.0 / max(-view.z, 1.0), 1.0, 13.0);
          vFade = bubble.y * smoothstep(75.0, 270.0, -view.z);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vFade;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float radius = length(p);
          float edge = 1.0 - smoothstep(0.68, 1.0, radius);
          float rim = smoothstep(0.25, 0.74, radius);
          float glint = 1.0 - smoothstep(0.0, 0.52, length(p + vec2(0.29, 0.42)));
          float alpha = (0.12 + 0.46 * rim + 0.73 * glint) * edge * vFade;
          gl_FragColor = vec4(mix(vec3(0.25, 0.86, 0.99), vec3(1.0), glint), alpha);
          #include <colorspace_fragment>
        }
      `,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.name = 'boost-wake';
    this.points.frustumCulled = false;
    parent.add(this.points);
    this.clear();
  }

  clear(): void {
    if (this.previousTime !== -Infinity) for (const bubble of this.pool) bubble.born = -Infinity;
    this.points.visible = false;
    this.points.geometry.setDrawRange(0, 0);
    this.previousTime = -Infinity;
    this.remainder = 0;
  }

  private random(): number {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  update(player: Player | undefined, model: THREE.Group | undefined, time: number, pixelRatio: number): void {
    if (!player?.alive || !model?.visible || this.motion?.matches || player.airborne || player.fishing ||
        player.netCapture || player.seagullStruggle || (player.depth ?? 260) <= 0) {
      this.clear();
      return;
    }
    const life = player.challenges?.runId ?? player.joinedAt;
    const dt = time - this.previousTime;
    const distance = model.position.distanceTo(this.previous);
    this.point.set(player.x - WORLD.width / 2, this.waterTop - (player.depth ?? 260), player.y - WORLD.height / 2);
    // Never join two lives, tab suspensions or network corrections with a trail.
    if (this.owner !== player.id || this.life !== life || dt > 0.3 || dt < 0 ||
        distance > 45 + dt * 600 || model.position.distanceTo(this.point) > 120) this.clear();
    this.owner = player.id;
    this.life = life;

    this.tail.set(-1.85 * player.size, 0, 0).applyQuaternion(model.quaternion).add(model.position);
    if (player.boosting && this.previousTime !== -Infinity && distance > 25 * dt) {
      // Space bubbles by distance along the interpolated path, even at low frame rates.
      for (let offset = SPACING - this.remainder; offset <= distance; offset += SPACING) {
        const fraction = offset / distance;
        const bubble = this.pool[this.next];
        this.next = (this.next + 1) % CAPACITY;
        const side = this.random() * 2 - 1;
        bubble.origin.lerpVectors(this.previousTail, this.tail, fraction);
        this.point.set(0, (this.random() - 0.5) * 0.73, side * 0.32).multiplyScalar(player.size);
        bubble.origin.add(this.point.applyQuaternion(model.quaternion));
        bubble.drift.set(-17, 0, side * 37).applyQuaternion(model.quaternion);
        bubble.drift.y += 8 + this.random() * 22;
        bubble.born = this.previousTime + dt * fraction;
        bubble.lifetime = 0.43 + this.random() * 0.34;
        bubble.diameter = (2.5 + 5.8 * this.random() ** 2) * Math.min(1.3, Math.sqrt(player.size / 16));
        this.points.visible = true;
      }
      this.remainder = (this.remainder + distance) % SPACING;
    } else if (!player.boosting) this.remainder = 0;
    this.previous.copy(model.position);
    this.previousTail.copy(this.tail);
    this.previousTime = time;
    if (!this.points.visible) return;

    let count = 0;
    for (const bubble of this.pool) {
      const age = time - bubble.born;
      if (age >= bubble.lifetime) continue;
      const t = age / bubble.lifetime;
      this.point.copy(bubble.origin).addScaledVector(bubble.drift, age);
      this.point.y += 17 * age * age;
      const depth = this.waterTop - this.point.y;
      if (depth <= 4) { bubble.born = -Infinity; continue; }
      const light = 1 - 0.65 * smoothstep(depth, 440, 2000);
      const alpha = (1 - smoothstep(t, 0.24, 1)) * light * smoothstep(depth, 4, 24);
      this.positions.setXYZ(count, this.point.x, this.point.y, this.point.z);
      this.bubbles.setXY(count++, bubble.diameter * (0.88 + t * 0.35), alpha);
    }
    this.points.visible = count > 0;
    this.points.geometry.setDrawRange(0, count);
    this.points.material.uniforms.pixelDensity.value = pixelRatio;
    this.positions.needsUpdate = this.bubbles.needsUpdate = true;
  }
}
