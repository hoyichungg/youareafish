import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type KaijuAnimationRig = {
  head: THREE.Group; jaw: THREE.Group; arms: THREE.Group[]; legs: THREE.Group[];
  plates: THREE.MeshStandardMaterial; tailSegments: THREE.Group[];
};
export type KaijuModel = {
  group: THREE.Group; tail: THREE.Group; fins: THREE.Group[]; angle: number;
  body: THREE.Mesh; mouth: THREE.Mesh; kaijuRig: KaijuAnimationRig;
};

/** A bipedal reptile, facing +X. At size 110 its mouth matches the server's breath origin. */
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
  return { group, tail, fins: arms, angle: 0, mouth, body, kaijuRig: { head, jaw, arms, legs, plates, tailSegments } };
}

export function animateKaiju(rig: KaijuAnimationRig, time: number, pitch: number, moving: boolean, attacking: number, atomic: boolean): void {
  rig.head.rotation.z = THREE.MathUtils.clamp(pitch, -.8, .8) * .5;
  rig.jaw.rotation.z = -(atomic ? .42 : attacking * .34);
  rig.plates.emissiveIntensity = atomic ? 3.4 + Math.sin(time * 34) * .65 : .65 + Math.sin(time * 2) * .15;
  rig.plates.color.set(atomic ? '#b9f7ff' : '#60d8e6');
  for (let index = 0; index < rig.arms.length; index++) {
    rig.arms[index].rotation.z = Math.sin(time * 2.5 + index * Math.PI) * (moving ? .14 : .035) + attacking * .78;
    rig.arms[index].rotation.y = (index ? -1 : 1) * attacking * .32;
    rig.legs[index].rotation.z = Math.sin(time * 3.2 + index * Math.PI) * (moving ? .22 : .025);
  }
  for (let index = 0; index < rig.tailSegments.length; index++) rig.tailSegments[index].rotation.y = Math.sin(time * 2.1 - index * .5) * .075;
}
