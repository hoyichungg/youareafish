import type { Player, Vec } from './types';

export const BITE_GEOMETRY = { facingDot: 0.25, playerReachMultiplier: 1.2, extraReach: 34 } as const;
export const BITE_TARGET_ID_MAX_LENGTH = 80;
export function validBiteTargetId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= BITE_TARGET_ID_MAX_LENGTH && !/[\x00-\x1f\x7f]/.test(value);
}
type Biter = Pick<Player, 'x' | 'y' | 'depth' | 'angle' | 'pitch' | 'size'>;

/** Uses the fish's heading, independently of forward or backward movement. */
export function canBiteTarget(player: Biter, target: Vec & { size: number }): boolean {
  const dx = target.x - player.x, dy = target.y - player.y, dz = (target.depth ?? 260) - (player.depth ?? 260);
  const distance = Math.hypot(dx, dy, dz), pitch = player.pitch ?? 0;
  if (![distance, player.angle, pitch, player.size, target.size].every(Number.isFinite)) return false;
  const forward = distance > 0.001
    ? (dx * Math.cos(player.angle) * Math.cos(pitch) + dy * Math.sin(player.angle) * Math.cos(pitch) - dz * Math.sin(pitch)) / distance
    : 1;
  return forward >= BITE_GEOMETRY.facingDot && distance <= player.size * BITE_GEOMETRY.playerReachMultiplier + target.size + BITE_GEOMETRY.extraReach;
}
