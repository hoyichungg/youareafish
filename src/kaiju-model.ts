import * as THREE from 'three';
import { seafloorDepth } from '../shared/ecology';
import { WORLD } from '../shared/types';
import { KAIJU_RULES } from '../shared/kaiju';
import type { GiantPose } from '../shared/giant-locomotion';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type KaijuAnimationRig = {
  head: THREE.Group; jaw: THREE.Group; arms: THREE.Group[]; legs: THREE.Group[];
  plates: THREE.MeshStandardMaterial; tailSegments: THREE.Group[];
  posePlates: () => void; soles: THREE.Vector3[][];
  phase: number; stride: number; contact?: number;
};
export type KaijuModel = {
  group: THREE.Group; tail: THREE.Group; fins: THREE.Group[]; angle: number;
  body: THREE.Mesh; mouth: THREE.Mesh; kaijuRig: KaijuAnimationRig;
};

/** Body forward is +X. The mouth and head pivots are shared with the locomotion transform. */
export function createKaijuModel(): KaijuModel {
  const group = new THREE.Group(); group.name = 'kaiju-godzilla';
  const skin = new THREE.MeshStandardMaterial({ color: '#253a3c', roughness: .86, metalness: .08 });
  const belly = new THREE.MeshStandardMaterial({ color: '#5d7776', roughness: .9 });
  const horn = new THREE.MeshStandardMaterial({ color: '#b2c7bd', roughness: .66 });
  const plates = new THREE.MeshStandardMaterial({ color: '#60d8e6', emissive: '#158edb', emissiveIntensity: .65, roughness: .35, metalness: .28 });
  const eyeMaterial = new THREE.MeshStandardMaterial({ color: '#e3fbff', emissive: '#43caff', emissiveIntensity: 2.3 });
  const dark = new THREE.MeshStandardMaterial({ color: '#0b1a20', roughness: .7 });
  const sphere = new THREE.SphereGeometry(1, 12, 9), box = new THREE.BoxGeometry(1, 1, 1);
  const ellipsoid = (parent: THREE.Object3D, material: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const mesh = new THREE.Mesh(sphere, material); mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); parent.add(mesh); return mesh;
  };
  const block = (parent: THREE.Object3D, material: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const mesh = new THREE.Mesh(box, material); mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); parent.add(mesh); return mesh;
  };
  const body = ellipsoid(group, skin, -.17, .15, 0, .65, 1.12, .66); body.userData.restScale = body.scale.clone();
  ellipsoid(group, belly, .28, .28, 0, .27, .8, .49);
  ellipsoid(group, skin, -.03, .89, 0, .51, .54, .55);
  const head = new THREE.Group(); head.position.set(.3, 1.1, 0); group.add(head);
  ellipsoid(head, skin, .12, .22, 0, .43, .34, .34);
  const muzzle = block(head, skin, .48, .12, 0, .59, .28, .49); muzzle.rotation.z = -.06;
  const jaw = new THREE.Group(); jaw.position.set(.18, -.015, 0); head.add(jaw);
  block(jaw, belly, .24, -.055, 0, .65, .15, .43);
  const mouth = block(head, dark, .62, .015, 0, .19, .09, .44); mouth.userData.restX = .62;
  for (const side of [-1, 1]) {
    ellipsoid(head, eyeMaterial, .25, .29, side * .285, .095, .056, .028);
    const brow = block(head, skin, .2, .365, side * .28, .35, .09, .12); brow.rotation.z = -.2;
    for (let index = 0; index < 5; index++) {
      const tooth = new THREE.Mesh(new THREE.ConeGeometry(.027, .08, 4), horn);
      tooth.position.set(.3 + index * .085, .02, side * .205); tooth.rotation.z = Math.PI; head.add(tooth);
    }
  }
  const arms: THREE.Group[] = [], legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(.02, .58, side * .55); group.add(arm); arms.push(arm);
    const upper = ellipsoid(arm, skin, .17, -.18, side * .065, .23, .39, .23); upper.rotation.z = .5;
    ellipsoid(arm, skin, .43, -.36, side * .12, .3, .19, .2);
    for (let index = 0; index < 3; index++) {
      const claw = new THREE.Mesh(new THREE.ConeGeometry(.047, .21, 5), horn);
      claw.rotation.z = -Math.PI / 2; claw.position.set(.73, -.38, side * .12 + (index - 1) * .115); arm.add(claw);
    }
    const leg = new THREE.Group(); leg.position.set(-.15, -.57, side * .43); group.add(leg); legs.push(leg);
    ellipsoid(leg, skin, .1, -.25, 0, .38, .49, .32);
    ellipsoid(leg, skin, .24, -.66, 0, .23, .35, .25);
    ellipsoid(leg, skin, .46, -.91, 0, .43, .16, .3);
    for (let index = 0; index < 3; index++) {
      const claw = new THREE.Mesh(new THREE.ConeGeometry(.065, .2, 5), horn);
      claw.rotation.z = -Math.PI / 2; claw.position.set(.85, -.9, (index - 1) * .16); leg.add(claw);
    }
  }
  const tail = new THREE.Group(); tail.position.set(-.54, -.47, 0); group.add(tail);
  const tailSegments: THREE.Group[] = [];
  let parent = tail;
  for (let index = 0; index < 7; index++) {
    const part = new THREE.Group(); part.position.set(index ? -.43 : 0, index < 3 ? -.035 : .045, 0); parent.add(part);
    const thickness = .32 * (1 - index / 8);
    ellipsoid(part, skin, -.24, 0, 0, .38, thickness, thickness);
    tailSegments.push(part); parent = part;
  }
  // Jagged plates are merged into one glowing draw call along the back and tail.
  const shards: THREE.BufferGeometry[] = [];
  const addPlate = (x: number, y: number, z: number, height: number, width: number, tilt = 0) => {
    const shape = new THREE.Shape();
    shape.moveTo(-width / 2, 0); shape.lineTo(-width * .7, height * .42);
    shape.lineTo(-width * .23, height * .35); shape.lineTo(0, height);
    shape.lineTo(width * .27, height * .52); shape.lineTo(width * .63, height * .61); shape.lineTo(width / 2, 0);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: .07, bevelEnabled: false, steps: 1 });
    geometry.translate(0, 0, -.035); geometry.rotateZ(tilt); geometry.translate(x, y, z); shards.push(geometry);
  };
  for (let index = 0; index < 7; index++) {
    const y = -.48 + index * .25, x = -.7 + Math.pow(Math.max(0, y - .35), 2) * .55;
    addPlate(x, y, 0, .53 + Math.sin(index / 6 * Math.PI) * .24, .28, Math.PI / 2 + .15);
    for (const side of [-1, 1]) addPlate(x + .1, y -.06, side * .31, .27 + Math.sin(index / 6 * Math.PI) * .15, .22, Math.PI / 2 + .25);
  }
  const tailOffset = shards.reduce((sum, shard) => sum + shard.getAttribute('position').count, 0);
  for (let index = 0; index < 6; index++) addPlate(-.9 - index * .42, -.28 + index * .02, 0, .35 - index * .045, .25);
  const plateGeometry = mergeGeometries(shards)!; shards.forEach(geometry => geometry.dispose());
  const spine = new THREE.Mesh(plateGeometry, plates); spine.name = 'atomic-dorsal-plates'; group.add(spine);
  // A few merged armor ridges read at a distance without hundreds of skin meshes.
  const armor: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) for (let row = 0; row < 5; row++) {
    armor.push(new THREE.BoxGeometry(.5, .065, .05).rotateZ(-.12).translate(-.05, -.35 + row * .22, side * .63));
  }
  const armorGeometry = mergeGeometries(armor)!; armor.forEach(geometry => geometry.dispose()); group.add(new THREE.Mesh(armorGeometry, belly));
  // Batch rigid details inside each animated joint; the joints themselves stay independent.
  const replaced = new Set<THREE.BufferGeometry>();
  group.traverse(parent => {
    if (!(parent instanceof THREE.Group)) return;
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    for (const child of [...parent.children]) {
      if (!(child instanceof THREE.Mesh) || child === body || child === mouth || Array.isArray(child.material)) continue;
      const batch = batches.get(child.material) ?? []; batch.push(child); batches.set(child.material, batch);
    }
    for (const [material, nodes] of batches) {
      if (nodes.length < 2) continue;
      const geometries = nodes.map(node => { node.updateMatrix(); return node.geometry.clone().applyMatrix4(node.matrix); });
      const geometry = mergeGeometries(geometries)!; geometries.forEach(item => item.dispose());
      for (const node of nodes) { parent.remove(node); replaced.add(node.geometry); }
      parent.add(new THREE.Mesh(geometry, material));
    }
  });
  const retained = new Set<THREE.BufferGeometry>(); group.traverse(node => { if (node instanceof THREE.Mesh) retained.add(node.geometry); });
  replaced.forEach(geometry => { if (!retained.has(geometry)) geometry.dispose(); });
  const posePlates = bindTailPlates(plateGeometry, tailOffset, tail, tailSegments);
  const soles = legs.map(leg => {
    const points: THREE.Vector3[] = [];
    for (const child of leg.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      child.updateMatrix();
      const positions = child.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(child.matrix);
        if (p.y < -.85) points.push(p);
      }
    }
    return points;
  });
  return { group, tail, fins: arms, angle: 0, mouth, body,
    kaijuRig: { head, jaw, arms, legs, plates, tailSegments, posePlates, soles, phase: 0, stride: 0 } };
}

// The six tail plates share one mesh with the back plates. Animate only those
// vertex ranges from the bind pose so the tail can trail horizontally in water.
function bindTailPlates(geometry: THREE.BufferGeometry, start: number, tail: THREE.Group, joints: THREE.Group[]) {
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const rest = positions.array.slice(start * 3), directions = normals.array.slice(start * 3);
  const each = (positions.count - start) / (joints.length - 1);
  const pivot = tail.position.clone();
  const inverseBind = joints.map(joint => {
    pivot.add(joint.position);
    return new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z);
  });
  const chain = new THREE.Matrix4(), transform = new THREE.Matrix4(), scratch = new THREE.Vector3();
  return () => {
    tail.updateMatrix();
    chain.copy(tail.matrix);
    for (let i = 0; i < joints.length; i++) {
      joints[i].updateMatrix();
      chain.multiply(joints[i].matrix);
      if (!i) continue;
      transform.multiplyMatrices(chain, inverseBind[i]);
      for (let j = (i - 1) * each; j < i * each; j++) {
        scratch.fromArray(rest, j * 3).applyMatrix4(transform);
        positions.setXYZ(start + j, scratch.x, scratch.y, scratch.z);
        scratch.fromArray(directions, j * 3).transformDirection(transform);
        normals.setXYZ(start + j, scratch.x, scratch.y, scratch.z);
      }
    }
    positions.needsUpdate = normals.needsUpdate = true;
    geometry.computeBoundingSphere();
  };
}

// Use the lowest transformed sole sample above its own patch of terrain. A
// single center depth would leave one foot buried and the other hovering.
function soleCorrection(root: THREE.Object3D, leg: THREE.Group, samples: THREE.Vector3[]) {
  root.updateMatrix();
  leg.updateMatrix();
  const transform = new THREE.Matrix4().multiplyMatrices(root.matrix, leg.matrix);
  const p = new THREE.Vector3();
  let gap = Infinity;
  for (const local of samples) {
    p.copy(local).applyMatrix4(transform);
    const seabed = seafloorDepth(p.x + WORLD.width / 2, p.z + WORLD.height / 2);
    gap = Math.min(gap, p.y - (700 - seabed));
  }
  return THREE.MathUtils.clamp(-gap / root.scale.y, -.32, .32);
}

export function animateKaiju(rig: KaijuAnimationRig, time: number, pitch: number, moving: boolean,
  attacking: number, atomic: boolean, pose?: GiantPose, dt = 0): void {
  const root = rig.head.parent!, tail = rig.tailSegments[0].parent!;
  const swim = pose?.swim ?? 0;
  const speed = pose?.speed ?? Number(moving);
  const planted = pose?.mode === 'grounded';
  const direction = (pose?.stride ?? 1) < -.04 ? -1 : 1;
  const delta = THREE.MathUtils.clamp(dt, 0, .1);
  const targetStride = planted ? THREE.MathUtils.smoothstep(speed, .015, .31) : 0;
  rig.stride = THREE.MathUtils.damp(rig.stride, targetStride, 14, delta);
  rig.contact = THREE.MathUtils.damp(rig.contact ?? Number(planted), Number(planted), 15, delta);
  // Integrate travel, not wall time. A giant held against an obstacle stops stepping.
  if (planted) rig.phase += delta * direction * speed * KAIJU_RULES.speed / (KAIJU_RULES.size * 1.16);
  const tread = pose ? (1 - rig.contact) * (1 - swim) : 0;
  rig.head.rotation.z = pose?.headPitch ?? THREE.MathUtils.clamp(pitch, -.8, .8) * .5;
  rig.jaw.rotation.z = -(atomic ? .42 : attacking * .34);
  rig.plates.emissiveIntensity = atomic ? 3.4 + Math.sin(time * 34) * .65 : .65 + Math.sin(time * 2) * .15;
  rig.plates.color.set(atomic ? '#b9f7ff' : '#60d8e6');
  for (let i = 0; i < rig.arms.length; i++) {
    const side = i ? 1 : -1;
    const phase = THREE.MathUtils.euclideanModulo(rig.phase + i * .5, 1);
    const sweep = (1 - 4 * Math.min(phase, 1 - phase)) * rig.stride;
    const lift = phase > .5 ? Math.sin(phase * Math.PI * 2) ** 2 * .126 * rig.stride : 0;
    const stroke = Math.sin(time * 3.35 + i * Math.PI) * swim * speed;
    const scull = Math.sin(time * 1.61 + side * 1.12) * tread;
    const arm = rig.arms[i], leg = rig.legs[i];
    arm.rotation.z = -.23*sweep - .94*swim + stroke*.24 - .1*scull + Math.sin(time*1.7)*.035 + attacking*.85;
    arm.rotation.y = -side * (.34*swim + .27*attacking + .19*tread + .09*scull);
    leg.rotation.z = .135 * sweep - .44 * swim + stroke * .093 + .18*tread + .068*scull;
    leg.position.x = -.15 + .162 * sweep;
    leg.position.y = -.57 + .045*tread;
    if (rig.contact > .001 || planted) {
      const correction = soleCorrection(root, leg, rig.soles[i]);
      const offset = correction * (correction > 0 ? 1 : rig.contact) + lift;
      leg.position.x += Math.sin(root.rotation.z) * offset;
      leg.position.y += Math.cos(root.rotation.z) * offset;
    }
  }
  tail.rotation.z = -root.rotation.z + .086 * swim;
  for (let i = 0; i < rig.tailSegments.length; i++) {
    rig.tailSegments[i].rotation.y = Math.sin(time * 2.1 - i * .57) * (.038 + swim * (.046 + speed * .067));
  }
  rig.posePlates();
}
