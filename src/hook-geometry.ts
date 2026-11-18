import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The bait-bearing hook bend is the hazard origin, matching the authoritative bite location.
export const HOOK_BAIT_ANCHOR = [0, 0, 0] as const;
export const HOOK_EYE = [-4.5, 8.5, 0] as const;
export const HOOK_TIP = [3.2, 4.5, 0] as const;
export const HOOK_CURVE = [HOOK_EYE, [-4.5, 3, 0], [-3.6, -1.5, 0], HOOK_BAIT_ANCHOR, [4.2, 1.8, 0], HOOK_TIP] as const;
export const HOOK_WIRE_RADIUS = .55;
export const BAIT_BODY_ATTACHMENT = [.65, -.1, 0] as const;

/** The shrimp's head is pierced at local zero, the authoritative bait position. */
export function createHookBaitGeometry(): THREE.BufferGeometry {
  const body = new THREE.TorusGeometry(.7, .28, 6, 11, Math.PI * 1.55).rotateZ(-.65);
  const tail = new THREE.ConeGeometry(.4, .48, 3).rotateZ(1.1).translate(-.6, -.55, 0);
  const head = new THREE.SphereGeometry(.31, 8, 6).translate(.65, -.1, 0);
  const antenna = new THREE.CatmullRomCurve3([new THREE.Vector3(.7, .05, 0), new THREE.Vector3(1.05, .45, 0), new THREE.Vector3(1.6, .55, .08)]);
  const parts = [body, tail, head, new THREE.TubeGeometry(antenna, 5, .035, 3, false)];
  const normalized = parts.map(geometry => geometry.index ? geometry.toNonIndexed() : geometry);
  const merged = mergeGeometries(normalized, false)!;
  for (const geometry of new Set([...parts, ...normalized])) geometry.dispose();
  return merged.translate(-BAIT_BODY_ATTACHMENT[0], -BAIT_BODY_ATTACHMENT[1], -BAIT_BODY_ATTACHMENT[2]);
}

export function hookEyeWorld(gear: THREE.Object3D): THREE.Vector3 {
  gear.updateWorldMatrix(true, false);
  return gear.localToWorld(new THREE.Vector3(...HOOK_EYE));
}

export function attachHookTip(gear: THREE.Object3D, mouthWorld: THREE.Vector3): void {
  gear.parent?.updateWorldMatrix(true, false);
  const mouth = gear.parent ? gear.parent.worldToLocal(mouthWorld.clone()) : mouthWorld.clone();
  const tip = new THREE.Vector3(...HOOK_TIP).multiply(gear.scale).applyQuaternion(gear.quaternion);
  gear.position.copy(mouth).sub(tip);
  gear.updateWorldMatrix(true, false);
}
