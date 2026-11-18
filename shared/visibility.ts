import type { InkCloud, Vec } from './types';

export const INK_RULES = {
  lifetime: 5, maxClouds: 8, initialRadius: 32, maxRadius: 120,
  expandSeconds: 0.6, cooldown: 8, closeSenseDistance: 80, fadeSeconds: 1,
} as const;

const depth = (point: Vec) => point.depth ?? 260;

export function inkRadiusAtAge(age: number): number {
  return INK_RULES.initialRadius + (INK_RULES.maxRadius - INK_RULES.initialRadius) * Math.max(0, Math.min(1, age / INK_RULES.expandSeconds));
}

/** Closed 3D segment, including endpoints and tangent contact. */
export function segmentIntersectsSphere(from: Vec, to: Vec, center: Vec, radius: number): boolean {
  const coordinates = [from.x, from.y, depth(from), to.x, to.y, depth(to), center.x, center.y, depth(center), radius];
  if (radius < 0 || coordinates.some(value => !Number.isFinite(value))) return false;
  const dx = to.x - from.x, dy = to.y - from.y, dz = depth(to) - depth(from);
  const cx = center.x - from.x, cy = center.y - from.y, cz = depth(center) - depth(from);
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, (cx * dx + cy * dy + cz * dz) / lengthSquared)) : 0;
  return Math.hypot(cx - dx * t, cy - dy * t, cz - dz * t) <= radius;
}

export function isSightBlocked(from: Vec, to: Vec, clouds: readonly InkCloud[]): boolean {
  return clouds.some(cloud => cloud.age >= 0 && cloud.age < cloud.lifetime && segmentIntersectsSphere(from, to, cloud, cloud.radius));
}

export function isInsideInk(point: Vec, clouds: readonly InkCloud[]): boolean {
  return isSightBlocked(point, point, clouds);
}
