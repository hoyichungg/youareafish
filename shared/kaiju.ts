import type { Player, Vec } from './types';
import { GIANT_SIZE, type GiantLocomotion } from './giant-locomotion';

export const MILITARY_ORDER = ['ship', 'helicopter', 'tank', 'fighter', 'submarine'] as const;
export type MilitaryKind = typeof MILITARY_ORDER[number];
export const MILITARY_LABELS: Readonly<Record<MilitaryKind, string>> = {
  ship: '船艦', helicopter: '直升機', tank: '坦克車', fighter: '戰鬥機', submarine: '潛水艇',
};
export const KAIJU_RULES = {
  size: GIANT_SIZE, maxHp: 1600, speed: 230, boostMultiplier: 1.55, maximumDepth: 650,
  escalationSeconds: 45, maximumUnits: 32, maximumProjectiles: 100, maximumBlasts: 48,
  atomicCooldown: 8, atomicDuration: 1, atomicRange: 1500, atomicBase: 45, atomicRadius: 200, atomicDamage: 300,
  meleeRange: 290, meleeDamage: 95, meleeCooldown: .65, killHealing: 24,
  spawnSeconds: 4, spawnDistance: 850, projectileLifetime: 10, militaryBlastRadius: 160,
} as const;

export type KaijuState = {
  startedAt: number; kills: number; atomicReadyAt: number; atomicUntil: number;
  atomicHeading?: Vec; atomicOrigin?: Vec;
  locomotion?: GiantLocomotion;
};
export type EmergencyState = {
  startedAt: number; level: number; nextEscalationAt: number; activePlayerIds: string[];
};
export type MilitaryUnit = Vec & {
  id: string; kind: MilitaryKind; angle: number; size: number; hp: number; maxHp: number;
  targetId: string; fireAt: number; lastHitAt?: number;
};
export type MilitaryProjectile = Vec & {
  id: string; kind: 'shell' | 'missile' | 'torpedo'; sourceId: string; targetId: string;
  velocity: Vec; damage: number; radius: number; expiresAt: number;
};
export type KaijuBlast = Vec & { id: string; at: number; radius: number; kind: 'impact' | 'destroy' };

export function getPlayerMaxHp(player: Pick<Player, 'kaiju'>): number {
  return player.kaiju ? KAIJU_RULES.maxHp : 100;
}

/** Difficulty continues increasing after all five military branches have joined. */
export function emergencyLevel(elapsed: number): number {
  return 1 + Math.floor(Math.max(0, elapsed) / KAIJU_RULES.escalationSeconds);
}

/** Gameplay uses the original cast point regardless of model size and animation. */
export function atomicOrigin(player: Pick<Player, 'x' | 'y' | 'depth' | 'angle'>): Vec {
  return { x: player.x + Math.cos(player.angle) * 100, y: player.y + Math.sin(player.angle) * 100, depth: (player.depth ?? 40) - 130 };
}

/** Swept, forward-only capsule shared by authoritative damage and visual reach. */
export function isInsideAtomicBreath(origin: Vec, heading: Vec, target: Vec & { size: number }): boolean {
  const dx = target.x - origin.x, dy = target.y - origin.y, dz = (target.depth ?? 0) - (origin.depth ?? 0);
  const length = Math.hypot(heading.x, heading.y, heading.depth ?? 0);
  if (!Number.isFinite(length) || length < .001) return false;
  const x = heading.x / length, y = heading.y / length, z = (heading.depth ?? 0) / length;
  const along = dx * x + dy * y + dz * z;
  if (along < 0 || along > KAIJU_RULES.atomicRange + target.size) return false;
  const perpendicular = Math.hypot(dx - x * along, dy - y * along, dz - z * along);
  const radius = KAIJU_RULES.atomicBase + Math.min(along / KAIJU_RULES.atomicRange, 1) * KAIJU_RULES.atomicRadius;
  return perpendicular <= radius + target.size;
}
