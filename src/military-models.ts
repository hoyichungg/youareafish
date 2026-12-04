import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type MilitaryModel = {
  group: THREE.Group;
  /** Rotor pivots spin around their local Y axis. */
  rotors: THREE.Object3D[];
  turret?: THREE.Object3D;
  muzzle?: THREE.Object3D;
  /** Propeller pivots spin around their local X axis. */
  propellers: THREE.Object3D[];
};
export type MilitaryModelKind = 'ship' | 'helicopter' | 'tank' | 'fighter' | 'submarine';

type Paint = 'hull' | 'dark' | 'light' | 'glass' | 'trim' | 'glow' | 'rock' | 'sand';

/** Each vehicle owns its resources. Static detail is merged by paint to bound draw calls. */
export function createMilitaryModel(kind: MilitaryModelKind): MilitaryModel {
  const group = new THREE.Group();
  group.name = `military-${kind}`;
  const rig: MilitaryModel = { group, rotors: [], propellers: [] };
  const hullColor = kind === 'ship' ? '#526c7a' : kind === 'fighter' ? '#8da0a9' : kind === 'submarine' ? '#2a3d43' : '#4e6250';
  const materials: Record<Paint, THREE.MeshStandardMaterial> = {
    hull: new THREE.MeshStandardMaterial({ color: hullColor, roughness: .62, metalness: .32 }),
    dark: new THREE.MeshStandardMaterial({ color: '#1c2a30', roughness: .75, metalness: .22 }),
    light: new THREE.MeshStandardMaterial({ color: '#b9c5bf', roughness: .58, metalness: .3 }),
    glass: new THREE.MeshStandardMaterial({ color: '#75bdca', roughness: .12, metalness: .5, emissive: '#1c4f61', emissiveIntensity: .3 }),
    trim: new THREE.MeshStandardMaterial({ color: '#dba463', roughness: .65, metalness: .12 }),
    glow: new THREE.MeshStandardMaterial({ color: '#ffce83', roughness: .25, emissive: '#ff713b', emissiveIntensity: 2 }),
    rock: new THREE.MeshStandardMaterial({ color: '#566a66', roughness: .98 }),
    sand: new THREE.MeshStandardMaterial({ color: '#ada887', roughness: .95 }),
  };
  const buckets = new Map<THREE.Object3D, Map<Paint, THREE.BufferGeometry[]>>();
  const add = (geometry: THREE.BufferGeometry, paint: Paint, x = 0, y = 0, z = 0, parent: THREE.Object3D = group) => {
    if (geometry.index) { const source = geometry; geometry = source.toNonIndexed(); source.dispose(); }
    geometry.translate(x, y, z);
    let byPaint = buckets.get(parent);
    if (!byPaint) { byPaint = new Map(); buckets.set(parent, byPaint); }
    const entries = byPaint.get(paint) ?? []; entries.push(geometry); byPaint.set(paint, entries);
  };
  const box = (w: number, h: number, d: number, paint: Paint, x = 0, y = 0, z = 0, parent: THREE.Object3D = group) => add(new THREE.BoxGeometry(w, h, d), paint, x, y, z, parent);
  const ellipsoid = (xSize: number, ySize: number, zSize: number, paint: Paint, x = 0, y = 0, z = 0, parent: THREE.Object3D = group) => add(new THREE.SphereGeometry(1, 12, 8).scale(xSize, ySize, zSize), paint, x, y, z, parent);
  const cylinderX = (radius: number, length: number, paint: Paint, x = 0, y = 0, z = 0, parent: THREE.Object3D = group, endRadius = radius) => add(new THREE.CylinderGeometry(endRadius, radius, length, 10).rotateZ(-Math.PI / 2), paint, x, y, z, parent);
  const horizontalHull = (outline: number[][], depth: number, paint: Paint, y: number) => {
    const shape = new THREE.Shape();
    outline.forEach(([x, z], index) => index ? shape.lineTo(x, z) : shape.moveTo(x, z));
    shape.closePath();
    add(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1 }).rotateX(Math.PI / 2), paint, 0, y);
  };
  const makePropeller = (x: number, y: number, z: number, radius: number, parent: THREE.Object3D = group) => {
    const pivot = new THREE.Group(); pivot.position.set(x, y, z); parent.add(pivot);
    cylinderX(radius * .22, 5, 'trim', 0, 0, 0, pivot);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.BoxGeometry(2.5, radius, radius * .25).translate(0, radius * .48, 0).rotateX(i * Math.PI / 2 + .25);
      add(blade, 'light', 0, 0, 0, pivot);
    }
    rig.propellers.push(pivot);
    return pivot;
  };
  const makeTurret = (x: number, y: number, z: number, scale: number) => {
    const turret = new THREE.Group(); turret.name = `${kind}-turret`; turret.position.set(x, y, z); group.add(turret);
    add(new THREE.CylinderGeometry(11 * scale, 14 * scale, 10 * scale, 8), 'hull', 0, 0, 0, turret);
    box(21 * scale, 10 * scale, 18 * scale, 'hull', 2 * scale, 7 * scale, 0, turret);
    cylinderX(2.4 * scale, 36 * scale, 'dark', 24 * scale, 7 * scale, 0, turret);
    cylinderX(3.6 * scale, 5 * scale, 'light', 42 * scale, 7 * scale, 0, turret);
    const muzzle = new THREE.Object3D(); muzzle.position.set(45 * scale, 7 * scale, 0); turret.add(muzzle);
    rig.turret = turret; rig.muzzle = muzzle;
    return turret;
  };

  if (kind === 'ship') {
    horizontalHull([[-86, -18], [44, -22], [92, -7], [98, 0], [92, 7], [44, 22], [-86, 18]], 24, 'hull', 8);
    horizontalHull([[-82, -16], [44, -20], [91, 0], [44, 20], [-82, 16]], 3, 'light', 11);
    box(42, 18, 30, 'hull', -24, 22);
    box(29, 16, 24, 'light', -29, 39);
    box(30, 5, 25, 'glass', -27, 43);
    box(36, 3, 31, 'hull', -27, 49);
    box(5, 44, 5, 'dark', -39, 70);
    box(26, 3, 4, 'light', -39, 86);
    box(3, 15, 3, 'light', -39, 98);
    box(16, 15, 14, 'dark', -56, 27);
    box(18, 3, 16, 'trim', -56, 36);
    makeTurret(43, 21, 0, .9);
    for (const side of [-1, 1]) {
      box(75, 2, 2, 'light', -29, 16, side * 19);
      for (let i = 0; i < 6; i++) box(1.5, 8, 1.5, 'light', -64 + i * 14, 12, side * 19);
      box(21, 10, 8, 'dark', -63, 18, side * 13);
      for (let i = 0; i < 3; i++) cylinderX(2.5, 18, 'light', -63 + i * 5, 25, side * 13);
      makePropeller(-90, -12, side * 12, 9);
    }
  } else if (kind === 'helicopter') {
    ellipsoid(33, 18, 16, 'hull', 1, 0);
    ellipsoid(18, 14, 14.5, 'glass', 20, 2);
    box(3, 27, 31, 'hull', 15, 0);
    cylinderX(4, 66, 'hull', -46, 7, 0, group, 7);
    box(11, 28, 4, 'hull', -74, 16);
    box(18, 3, 29, 'light', -65, 10);
    add(new THREE.CylinderGeometry(3.5, 3.5, 18, 8), 'dark', 0, 23);
    const rotor = new THREE.Group(); rotor.name = 'main-rotor'; rotor.position.set(0, 32, 0); group.add(rotor);
    box(140, 1.6, 5, 'dark', 0, 0, 0, rotor); box(5, 1.6, 140, 'dark', 0, 0, 0, rotor);
    for (const direction of [-1, 1]) { box(12, 1.8, 5, 'trim', direction * 64, 0, 0, rotor); box(5, 1.8, 12, 'trim', 0, 0, direction * 64, rotor); }
    rig.rotors.push(rotor);
    const tailMount = new THREE.Group(); tailMount.position.set(-74, 17, 6); tailMount.rotation.y = Math.PI / 2; group.add(tailMount);
    makePropeller(0, 0, 0, 13, tailMount);
    for (const side of [-1, 1]) {
      cylinderX(2.3, 63, 'dark', 0, -24, side * 18);
      box(3, 15, 3, 'light', -14, -17, side * 16); box(3, 15, 3, 'light', 18, -17, side * 16);
      cylinderX(5, 25, 'dark', -7, -4, side * 22);
      cylinderX(2, 15, 'trim', 12, -4, side * 22);
    }
    const muzzle = new THREE.Object3D(); muzzle.position.set(30, -7, 0); group.add(muzzle); rig.muzzle = muzzle;
  } else if (kind === 'tank') {
    // The root floats 12 units above sea level; this rock is a visible coastal emplacement.
    add(new THREE.CylinderGeometry(64, 89, 50, 9), 'rock', 0, -21);
    add(new THREE.CylinderGeometry(62, 66, 5, 9), 'sand', 0, 6);
    box(88, 5, 65, 'light', 0, 10);
    for (const side of [-1, 1]) {
      box(76, 16, 15, 'dark', -1, 20, side * 25);
      for (let i = 0; i < 6; i++) {
        add(new THREE.CylinderGeometry(6, 6, 16, 8).rotateX(Math.PI / 2), 'hull', -29 + i * 11, 20, side * 25);
      }
      box(75, 3, 18, 'hull', -1, 29, side * 25);
    }
    box(68, 18, 37, 'hull', 0, 28);
    box(25, 5, 30, 'dark', -20, 40);
    const turret = makeTurret(5, 44, 0, 1.35);
    box(13, 5, 12, 'dark', -5, 11, -6, turret);
    add(new THREE.CylinderGeometry(.8, .8, 35, 5), 'dark', -12, 25, 10, turret);
    for (const side of [-1, 1]) {
      box(21, 4, 6, 'trim', 24, 36, side * 20);
      box(14, 8, 8, 'hull', -29, 38, side * 14);
    }
  } else if (kind === 'fighter') {
    ellipsoid(52, 7.5, 9, 'hull', -1, 0);
    add(new THREE.ConeGeometry(8, 32, 10).rotateZ(-Math.PI / 2), 'dark', 56, 0);
    ellipsoid(15, 6, 7, 'glass', 24, 7);
    horizontalHull([[24, -7], [-20, -72], [-38, -72], [-22, -8], [-22, 8], [-38, 72], [-20, 72], [24, 7]], 3, 'hull', 1);
    horizontalHull([[-27, -5], [-48, -32], [-60, -32], [-50, -5], [-50, 5], [-60, 32], [-48, 32], [-27, 5]], 2.5, 'dark', 4);
    for (const side of [-1, 1]) {
      const fin = new THREE.Shape(); fin.moveTo(-52, 0); fin.lineTo(-44, 26); fin.lineTo(-32, 27); fin.lineTo(-33, 0); fin.closePath();
      add(new THREE.ExtrudeGeometry(fin, { depth: 2, bevelEnabled: false }), 'hull', 0, 5, side * 9);
      cylinderX(5.7, 24, 'dark', -43, -2, side * 8);
      cylinderX(4.7, 3, 'glow', -56, -2, side * 8);
      cylinderX(2.6, 35, 'light', -8, -5, side * 35, group, 1);
      box(13, 1, 7, 'trim', -24, 2, side * 61);
    }
    const muzzle = new THREE.Object3D(); muzzle.position.set(60, -1, 0); group.add(muzzle); rig.muzzle = muzzle;
  } else {
    cylinderX(19, 108, 'hull', -2, 0);
    ellipsoid(27, 19, 19, 'hull', 52, 0);
    ellipsoid(21, 18, 18, 'hull', -56, 0);
    box(28, 23, 14, 'hull', -5, 26);
    ellipsoid(15, 4, 8, 'dark', -5, 39);
    add(new THREE.CylinderGeometry(1.5, 1.5, 24, 6), 'light', 0, 49);
    box(8, 3, 3, 'dark', 3, 61);
    box(20, 3, 57, 'hull', 21, 4);
    box(20, 3, 46, 'hull', -60, 0);
    box(20, 37, 3, 'hull', -60, 4);
    for (const side of [-1, 1]) cylinderX(4, 5, 'dark', 73, -1, side * 9);
    box(57, 2, 9, 'light', 4, 19);
    makePropeller(-82, 0, 0, 18);
    const muzzle = new THREE.Object3D(); muzzle.position.set(77, 0, 0); group.add(muzzle); rig.muzzle = muzzle;
  }

  const used = new Set<Paint>();
  for (const [parent, byPaint] of buckets) for (const [paint, geometries] of byPaint) {
    const geometry = mergeGeometries(geometries, false);
    if (!geometry) throw new Error(`Unable to construct ${kind} geometry`);
    geometries.forEach(source => source.dispose());
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, materials[paint]); mesh.name = `${kind}-${paint}`;
    parent.add(mesh); used.add(paint);
  }
  for (const paint of Object.keys(materials) as Paint[]) if (!used.has(paint)) materials[paint].dispose();
  return rig;
}
