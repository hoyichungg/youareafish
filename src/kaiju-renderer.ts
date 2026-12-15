import * as THREE from 'three';
import { giantMouth } from '../shared/giant-locomotion';
import { KAIJU_RULES, MILITARY_LABELS, type MilitaryUnit } from '../shared/kaiju';
import { WORLD, type Player, type RoomSnapshot, type Vec } from '../shared/types';
import { createMilitaryModel, type MilitaryModel } from './military-models';

const WATER_TOP = 700;
const world = (point: Vec) => new THREE.Vector3(point.x - WORLD.width / 2, WATER_TOP - (point.depth ?? 0), point.y - WORLD.height / 2);
const axis = new THREE.Vector3(1, 0, 0);
const dispose = (object: THREE.Object3D) => {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
  object.traverse(node => {
    if (!(node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Points)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose());
};

type Vehicle = { rig: MilitaryModel; label: HTMLDivElement; bar: HTMLDivElement; fireAt: number; flashAt: number; flash: THREE.Mesh };
type Burst = { group: THREE.Group; sphere: THREE.Mesh; ring: THREE.Mesh; at: number; radius: number; transform: boolean };
type Beam = { group: THREE.Group; materials: THREE.MeshBasicMaterial[]; align: (origin: THREE.Vector3) => void };

// Local X runs from the animated mouth to the fixed cast endpoint. Bring each
// cross-section onto the original line over the first fifth of the beam.
function bendBeam(geometry: THREE.CylinderGeometry) {
  const vertices = geometry.getAttribute('position') as THREE.BufferAttribute;
  vertices.setUsage(THREE.DynamicDrawUsage);
  const rest = vertices.clone(), length = KAIJU_RULES.atomicRange;
  const weight = Float32Array.from({ length: vertices.count }, (_, i) => {
    const x = rest.getX(i);
    return (length - x) * THREE.MathUtils.smoothstep(x, 0, length * .2);
  });
  return (origin: THREE.Vector3) => {
    const span = Math.max(1, length - origin.x);
    for (let i = 0; i < vertices.count; i++) {
      const amount = weight[i] / span;
      vertices.setY(i, rest.getY(i) + origin.y * amount);
      vertices.setZ(i, rest.getZ(i) + origin.z * amount);
    }
    vertices.needsUpdate = true;
    geometry.computeBoundingSphere();
  };
}

/** Military visuals are snapshot-only: clients never decide hits or damage. */
export class KaijuBattleRenderer {
  private readonly vehicles = new Map<string, Vehicle>();
  private readonly bursts = new Map<string, Burst>();
  private readonly beams = new Map<string, Beam>();
  private readonly projectileHeads: THREE.InstancedMesh;
  private readonly projectileTrails: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly projectileColor = new THREE.Color();
  private units: readonly MilitaryUnit[] = [];
  private time = 0;
  private readonly effectsLimit: number;

  constructor(private readonly parent: THREE.Object3D, private readonly labels: HTMLElement, coarsePointer = false) {
    this.effectsLimit = coarsePointer ? 10 : 18;
    this.projectileHeads = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), KAIJU_RULES.maximumProjectiles);
    this.projectileTrails = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 0, 1, 5).rotateZ(Math.PI / 2).translate(-.5, 0, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), KAIJU_RULES.maximumProjectiles);
    this.projectileHeads.name = 'military-projectiles'; this.projectileTrails.name = 'military-projectile-trails';
    for (const mesh of [this.projectileHeads, this.projectileTrails]) { mesh.count = 0; mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); parent.add(mesh); }
  }

  update(snapshot: RoomSnapshot, visualTime: number, dt: number, camera: THREE.Camera,
    mouthAt?: (id: string) => THREE.Vector3 | undefined): void {
    this.time = visualTime; this.units = snapshot.military ?? [];
    const ids = new Set<string>(), smoothing = 1 - Math.exp(-dt * 16);
    for (const unit of this.units) {
      ids.add(unit.id); let model = this.vehicles.get(unit.id);
      if (!model) {
        const rig = createMilitaryModel(unit.kind);
        const label = document.createElement('div'), name = document.createElement('span'), track = document.createElement('div'), bar = document.createElement('div');
        name.textContent = MILITARY_LABELS[unit.kind]; label.append(name, track); track.append(bar);
        Object.assign(label.style, { position: 'absolute', width: '54px', textAlign: 'center', color: '#ffd8bb', font: '9px sans-serif', textShadow: '0 1px 4px #000', pointerEvents: 'none', willChange: 'transform' });
        Object.assign(track.style, { height: '3px', marginTop: '3px', background: '#0c1828bd', border: '1px solid #ffb59a66', borderRadius: '3px', overflow: 'hidden' });
        Object.assign(bar.style, { height: '100%', background: '#ff9a71', transformOrigin: 'left' });
        this.labels.append(label);
        const flash = new THREE.Mesh(new THREE.SphereGeometry(9, 6, 4), new THREE.MeshBasicMaterial({ color: '#fff1b1', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        flash.visible = false; (rig.muzzle ?? rig.group).add(flash);
        rig.group.position.copy(world(unit)); this.parent.add(rig.group);
        model = { rig, label, bar, flash, fireAt: unit.fireAt, flashAt: -Infinity }; this.vehicles.set(unit.id, model);
      }
      const position = world(unit);
      if (unit.kind === 'ship') position.y += Math.sin(visualTime * 1.3 + unit.x) * 3;
      if (unit.kind === 'helicopter') position.y += Math.sin(visualTime * 2 + unit.y) * 5;
      if (model.rig.group.position.distanceToSquared(position) > 600 ** 2) model.rig.group.position.copy(position);
      else model.rig.group.position.lerp(position, smoothing);
      const angle = -unit.angle;
      model.rig.group.rotation.y += Math.atan2(Math.sin(angle - model.rig.group.rotation.y), Math.cos(angle - model.rig.group.rotation.y)) * smoothing;
      if (unit.kind === 'fighter') model.rig.group.rotation.x = Math.sin(visualTime * .6 + unit.x) * .1;
      for (const rotor of model.rig.rotors) rotor.rotation.y = visualTime * 36;
      for (const propeller of model.rig.propellers) propeller.rotation.x = visualTime * 28;
      if (unit.fireAt > model.fireAt + .01) model.flashAt = visualTime;
      model.fireAt = unit.fireAt;
      const flashAge = visualTime - model.flashAt;
      model.flash.visible = flashAge < .12;
      model.flash.scale.setScalar(1 + Math.max(0, .12 - flashAge) * 12);
      const hit = unit.lastHitAt !== undefined && visualTime - unit.lastHitAt < .16;
      model.rig.group.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) if (material instanceof THREE.MeshStandardMaterial) {
          material.userData.baseEmissive ??= material.emissive.clone(); material.userData.baseEmissiveIntensity ??= material.emissiveIntensity;
          material.emissive.copy(material.userData.baseEmissive as THREE.Color);
          if (hit) material.emissive.lerp(new THREE.Color('#f16c33'), .7);
          material.emissiveIntensity = hit ? 1.1 : material.userData.baseEmissiveIntensity as number;
        }
      });
      model.bar.style.transform = `scaleX(${Math.max(0, Math.min(1, unit.hp / unit.maxHp))})`;
    }
    for (const [id, model] of this.vehicles) if (!ids.has(id)) { this.parent.remove(model.rig.group); dispose(model.rig.group); model.label.remove(); this.vehicles.delete(id); }

    let projectileIndex = 0;
    for (const projectile of snapshot.projectiles ?? []) {
      if (projectileIndex >= KAIJU_RULES.maximumProjectiles || visualTime > projectile.expiresAt) continue;
      const extrapolation = Math.min(.15, Math.max(0, visualTime - snapshot.time));
      const direction = new THREE.Vector3(projectile.velocity.x, -(projectile.velocity.depth ?? 0), projectile.velocity.y).normalize();
      const position = world(projectile).addScaledVector(direction, Math.hypot(projectile.velocity.x, projectile.velocity.y, projectile.velocity.depth ?? 0) * extrapolation);
      const torpedo = projectile.kind === 'torpedo';
      this.dummy.position.copy(position); this.dummy.quaternion.setFromUnitVectors(axis, direction);
      this.dummy.scale.set(torpedo ? 16 : 9, torpedo ? 5 : 4, torpedo ? 5 : 4); this.dummy.updateMatrix(); this.projectileHeads.setMatrixAt(projectileIndex, this.dummy.matrix);
      this.projectileColor.set(torpedo ? '#a7e9e3' : projectile.kind === 'missile' ? '#fff2b2' : '#ffb069'); this.projectileHeads.setColorAt(projectileIndex, this.projectileColor);
      this.dummy.scale.set(torpedo ? 100 : 80, torpedo ? 5 : 4, torpedo ? 5 : 4); this.dummy.updateMatrix(); this.projectileTrails.setMatrixAt(projectileIndex, this.dummy.matrix); this.projectileTrails.setColorAt(projectileIndex, this.projectileColor);
      projectileIndex++;
    }
    for (const mesh of [this.projectileHeads, this.projectileTrails]) { mesh.count = projectileIndex; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }

    const beamIds = new Set<string>();
    for (const player of snapshot.players) {
      if (!player.alive || !player.kaiju) continue;
      const kaiju = player.kaiju;
      if (visualTime - kaiju.startedAt < 2) this.createBurst(`mutation-${player.id}-${kaiju.startedAt}`, player, kaiju.startedAt, 360, true);
      if (kaiju.atomicUntil <= visualTime || !kaiju.atomicHeading || !kaiju.atomicOrigin) continue;
      beamIds.add(player.id);
      let beam = this.beams.get(player.id);
      if (!beam) { beam = this.createBeam(); this.beams.set(player.id, beam); this.parent.add(beam.group); }
      // Keep the snapshot endpoint fixed as the animated head leaves its cast pose.
      const start = world(kaiju.atomicOrigin);
      const heading = new THREE.Vector3(kaiju.atomicHeading.x, -(kaiju.atomicHeading.depth ?? 0), kaiju.atomicHeading.y).normalize();
      beam.group.position.copy(mouthAt?.(player.id) ?? world(giantMouth(player)));
      const span = heading.multiplyScalar(KAIJU_RULES.atomicRange).add(start).sub(beam.group.position);
      const length = span.length();
      beam.group.quaternion.setFromUnitVectors(axis, span.normalize());
      const remaining = kaiju.atomicUntil - visualTime, elapsed = KAIJU_RULES.atomicDuration - remaining;
      const envelope = Math.min(1, elapsed / .08, remaining / .2);
      beam.materials[0].opacity = .12 * envelope; beam.materials[1].opacity = .85 * envelope;
      beam.materials[2].opacity = .6 * envelope; beam.materials[3].opacity = .22 * envelope;
      beam.group.scale.set(length / KAIJU_RULES.atomicRange, 1 + Math.sin(visualTime * 44) * .035, 1 + Math.cos(visualTime * 39) * .035);
      beam.align(beam.group.worldToLocal(start));
    }
    for (const [id, beam] of this.beams) if (!beamIds.has(id)) { this.parent.remove(beam.group); dispose(beam.group); this.beams.delete(id); }
    const visibleBlasts = (snapshot.kaijuBlasts ?? []).filter(blast => visualTime - blast.at < 1.2).sort((a, b) => world(a).distanceToSquared(camera.position) - world(b).distanceToSquared(camera.position)).slice(0, this.effectsLimit);
    for (const blast of visibleBlasts) this.createBurst(blast.id, blast, blast.at, blast.radius, false);
    for (const [id, burst] of this.bursts) {
      const duration = burst.transform ? 2 : 1.2, progress = (visualTime - burst.at) / duration;
      if (progress >= 1) { this.parent.remove(burst.group); dispose(burst.group); this.bursts.delete(id); continue; }
      const radius = Math.max(1, burst.radius * (.12 + Math.min(1, progress * 2.2)));
      burst.sphere.scale.setScalar(radius); burst.ring.scale.setScalar(radius * (1 + progress * .4));
      (burst.sphere.material as THREE.MeshBasicMaterial).opacity = (1 - progress) * (burst.transform ? .13 : .5);
      (burst.ring.material as THREE.MeshBasicMaterial).opacity = (1 - progress) * .8;
    }
  }

  updateLabels(camera: THREE.Camera, width: number, height: number, left: number, top: number, observer?: Player): void {
    const nearest = new Set(this.units.filter(unit => world(unit).distanceTo(camera.position) < 2100).sort((a, b) => world(a).distanceToSquared(camera.position) - world(b).distanceToSquared(camera.position)).slice(0, 6).map(unit => unit.id));
    for (const unit of this.units) {
      const model = this.vehicles.get(unit.id); if (!model) continue;
      const point = model.rig.group.position.clone(); point.y += unit.kind === 'tank' ? 82 : unit.kind === 'ship' ? 110 : 72;
      point.project(camera);
      const visible = observer?.alive && nearest.has(unit.id) && point.z > -1 && point.z < 1 && Math.abs(point.x) < .96 && Math.abs(point.y) < .92;
      model.label.hidden = !visible;
      if (visible) model.label.style.transform = `translate(${(point.x + 1) * width / 2 + left}px, ${(-point.y + 1) * height / 2 + top}px) translate(-50%, -100%)`;
    }
  }

  private createBeam(): Beam {
    const group = new THREE.Group(); group.name = 'atomic-breath';
    const material = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
    const materials = [material('#28bdf5', .12), material('#d3faff', .85), material('#8aefff', .6), material('#6bdaff', .22)];
    const length = KAIJU_RULES.atomicRange;
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(KAIJU_RULES.atomicBase + KAIJU_RULES.atomicRadius, KAIJU_RULES.atomicBase, length, 16, 15, true).rotateZ(-Math.PI / 2).translate(length / 2, 0, 0), materials[0]);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(36, 12, length, 12, 15, false).rotateZ(-Math.PI / 2).translate(length / 2, 0, 0), materials[1]);
    const flare = new THREE.Mesh(new THREE.SphereGeometry(35, 12, 8), materials[2]);
    const end = new THREE.Mesh(new THREE.RingGeometry(210, 245, 24).rotateY(Math.PI / 2).translate(length, 0, 0), materials[3]);
    group.add(glow, core, flare, end);
    const bendGlow = bendBeam(glow.geometry), bendCore = bendBeam(core.geometry);
    return { group, materials, align(origin) { bendGlow(origin); bendCore(origin); } };
  }

  private createBurst(id: string, point: Vec, at: number, radius: number, transform: boolean): void {
    if (this.bursts.has(id) || this.bursts.size >= this.effectsLimit + 12) return;
    const group = new THREE.Group(); group.position.copy(world(point)); group.name = transform ? 'mutation-shockwave' : 'military-explosion';
    const options = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false };
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ ...options, color: transform ? '#3bd3ff' : '#ffb56b', opacity: .4 }));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, .035, 4, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ ...options, color: transform ? '#b6faff' : '#ffe7b5', opacity: .8 }));
    group.add(sphere, ring); this.parent.add(group); this.bursts.set(id, { group, sphere, ring, at, radius, transform });
  }

  clear(): void {
    for (const model of this.vehicles.values()) { this.parent.remove(model.rig.group); dispose(model.rig.group); model.label.remove(); }
    for (const effect of [...this.bursts.values(), ...this.beams.values()]) { this.parent.remove(effect.group); dispose(effect.group); }
    this.vehicles.clear(); this.bursts.clear(); this.beams.clear(); this.units = [];
    this.projectileHeads.count = 0; this.projectileTrails.count = 0;
  }

  dispose(): void {
    this.clear();
    for (const mesh of [this.projectileHeads, this.projectileTrails]) { this.parent.remove(mesh); dispose(mesh); mesh.dispose(); }
  }
}
