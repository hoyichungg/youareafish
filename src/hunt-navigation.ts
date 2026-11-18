import type { Player } from '../shared/types';
import { WORLD } from '../shared/types';
import { BITE_GEOMETRY, canBiteTarget } from '../shared/combat';
import { OCEAN_MAX_DEPTH, getSpecies, playerSeafloorLimit, seafloorDepth } from '../shared/ecology';
import { getPlayableFish } from '../shared/playable-fish';
import type { HuntTarget } from './hunt-targets';

type Target = HuntTarget;
export type HuntNavigation = { yaw: number; pitch: number; throttle: number; progress: number; unreachable: boolean };
const depth = (point: { depth?: number }) => point.depth ?? 260;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Find a legal, level approach to bottom animals; all movement still goes through normal inputs. */
export function benthicNavigation(player: Player, target: Target, collecting = false): HuntNavigation | null {
  const targetDepth = depth(target), floor = seafloorDepth(target.x, target.y);
  const benthic = target.kind!=='meat'&&getSpecies(target.species)?.benthic === true;
  const nearBottom = targetDepth > floor - player.size * 2.8 - 36;
  if (!benthic && !(nearBottom && (collecting || target.kind==='meat' || target.kind==='bait' || player.depthLimited))) return null;
  if (collecting && !nearBottom) return null;
  const dx = target.x - player.x, dy = target.y - player.y, dz = targetDepth - depth(player);
  const targetDistance = Math.hypot(dx, dy, dz);
  const yawToTarget = Math.hypot(dx, dy) > 0.01 ? Math.atan2(dy, dx) : player.angle;
  const reach = collecting ? player.size + target.size + 3 : player.size * BITE_GEOMETRY.playerReachMultiplier + target.size + BITE_GEOMETRY.extraReach;
  const levelPlayer = { ...player, angle: yawToTarget, pitch: 0 };
  if ((collecting && targetDistance < reach - 2) || (!collecting && targetDistance < reach - 6 && canBiteTarget(levelPlayer, target))) {
    return { yaw: yawToTarget, pitch: 0, throttle: 0, progress: 0, unreachable: false };
  }

  let goal: { x: number; y: number; depth: number } | undefined, best = Infinity, bestScore = Infinity;
  // The body's floor envelope can require approaching from the deeper side of a slope.
  for (const fraction of [0, 0.22, 0.4, 0.58, 0.76, 0.94]) {
    const radius = reach * fraction;
    for (let i = 0; i < (radius === 0 ? 1 : 16); i++) {
      const angle = i * Math.PI / 8;
      const x = target.x + Math.cos(angle) * radius, y = target.y + Math.sin(angle) * radius;
      if (x < player.size + 10 || x > WORLD.width - player.size - 10 || y < player.size + 35 || y > WORLD.height - player.size - 25) continue;
      const limit = Math.min(OCEAN_MAX_DEPTH, playerSeafloorLimit(x, y, player.size, 0));
      const goalDepth = Math.min(targetDepth, limit - 1);
      const targetGap = Math.hypot(target.x - x, target.y - y, targetDepth - goalDepth);
      if (targetGap >= reach - 1) continue;
      if (!collecting && !canBiteTarget({ ...player, x, y, depth: goalDepth, angle: Math.atan2(target.y - y, target.x - x), pitch: 0 }, target)) continue;
      const travel = Math.hypot(x - player.x, y - player.y, goalDepth - depth(player));
      const score = targetGap + travel * 0.03;
      if (score < bestScore) { bestScore = score; best = travel; goal = { x, y, depth: goalDepth }; }
    }
  }
  if (!goal) return { yaw: yawToTarget, pitch: 0, throttle: 0, progress: targetDistance, unreachable: true };

  const gx = goal.x - player.x, gy = goal.y - player.y, gz = goal.depth - depth(player), horizontal = Math.hypot(gx, gy);
  // Do not orbit a point directly below the fish; descend toward available deeper water.
  const descendAhead = gz > 2 && horizontal < Math.max(25, player.size * 0.5);
  const slopeX = descendAhead ? playerSeafloorLimit(player.x + 15, player.y, player.size, 0) - playerSeafloorLimit(player.x - 15, player.y, player.size, 0) : 0;
  const slopeY = descendAhead ? playerSeafloorLimit(player.x, player.y + 15, player.size, 0) - playerSeafloorLimit(player.x, player.y - 15, player.size, 0) : 0;
  const descendingYaw = Math.hypot(slopeX, slopeY) > 4 ? Math.atan2(slopeY, slopeX) : yawToTarget;
  const yaw = descendAhead ? descendingYaw : horizontal > 0.5 ? Math.atan2(gy, gx) : yawToTarget;
  let pitch = clamp(-Math.atan2(gz, Math.max(descendAhead ? Math.hypot(dx, dy) : horizontal, 1)), -Math.PI / 3, Math.PI / 3);
  const speed = (190 - player.stage * 8) * (getPlayableFish(player.species)?.speedMultiplier ?? 1);
  if (pitch < 0) {
    // A steep nose-down pose increases the body's clearance. Flatten before the floor pushes us up.
    const safe = (down: number) => {
      const ahead = speed * 0.1 * Math.cos(down);
      const x = player.x + Math.cos(yaw) * ahead, y = player.y + Math.sin(yaw) * ahead;
      const limit = Math.min(OCEAN_MAX_DEPTH, playerSeafloorLimit(player.x, player.y, player.size, -down), playerSeafloorLimit(x, y, player.size, -down));
      return depth(player) + speed * 0.1 * Math.sin(down) <= limit;
    };
    let low = 0, high = -pitch;
    for (let i = 0; i < 12; i++) { const middle = (low + high) / 2; if (safe(middle)) low = middle; else high = middle; }
    pitch = -low;
  }
  return { yaw, pitch, throttle: clamp(best * 4 / speed, 0, 1), progress: best, unreachable: false };
}
