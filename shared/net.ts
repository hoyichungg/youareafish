import type { Hazard, NetState, Vec } from './types';

export const NET_RULES = {
  castSeconds: 1.1, radius: 130, height: 150,
  minimumDepth: 120, maximumDepth: 345, sinkSpeed: 60,
  spawnGrace: 10, shallowNetChance: .46, leadChance: .19,
  closingSeconds: 1.5, haulSpeed: 80, tightenSeconds: 1.2, tightenedScale: 0.78,
  bodyMargin: 0.25,
} as const;

export function getNetScale(net: NetState): number {
  return net.phase === 'hauling' ? 1 - (1 - NET_RULES.tightenedScale) * Math.min(1, Math.max(0, net.age) / NET_RULES.tightenSeconds) : 1;
}

/** The upper canopy opens into a wide skirt; the bottom opening closes into a bag. */
export function getNetRadiusAtDepth(net: NetState, maxRadius: number, depth: number): number {
  const height = net.bottomDepth - net.topDepth;
  if (depth < net.topDepth || depth > net.bottomDepth) return 0;
  if (height <= 0.000001) return maxRadius;
  const t = Math.max(0, Math.min(1, (depth - net.topDepth) / height));
  const shoulder = maxRadius * getNetScale(net);
  return t <= 0.6 ? shoulder * Math.sin(t / 0.6 * Math.PI / 2) : shoulder + (net.mouthRadius - shoulder) * (t - 0.6) / 0.4;
}

export function isInsideNet(netHazard: Pick<Hazard, 'x' | 'y' | 'radius' | 'net'>, point: Vec, size = 0): boolean {
  const net = netHazard.net;
  if (!net) return false;
  const depth = point.depth ?? 260, margin = Math.max(0, size * NET_RULES.bodyMargin);
  if (depth < net.topDepth + margin || depth > net.bottomDepth - margin) return false;
  // Projection onto the shrinking edge round-trips through world coordinates.
  // Ignore that tiny rounding error when testing whether a swimmer is inside.
  return Math.hypot(point.x - netHazard.x, point.y - netHazard.y) + margin <= getNetRadiusAtDepth(net, netHazard.radius, depth) + 1e-8;
}
