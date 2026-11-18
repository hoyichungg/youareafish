import type { Vec } from './types';

export const DEEP_PREDATOR_RULES = { minimumDepth: 1200, warningSeconds: 0.75, attackSeconds: 1.2, recoverySeconds: 3, overwhelmingRatio: 2.2, dangerousRatio: 1.5 } as const;
export type DeepPredatorProfile = { attack: 'contact' | 'tentacles'; senseRange: number; depthRange: number; speed: number; turnRate: number; verticalSpeed: number; effectiveSize: number };
const PROFILES: Record<string, DeepPredatorProfile> = {
  angler: { attack: 'contact', senseRange: 175, depthRange: 70, speed: 115, turnRate: 2.8, verticalSpeed: 65, effectiveSize: 1 },
  viperfish: { attack: 'contact', senseRange: 220, depthRange: 100, speed: 175, turnRate: 3, verticalSpeed: 95, effectiveSize: 1 },
  dragonfish: { attack: 'contact', senseRange: 240, depthRange: 100, speed: 155, turnRate: 2.8, verticalSpeed: 90, effectiveSize: 1 },
  'gulper-eel': { attack: 'contact', senseRange: 260, depthRange: 130, speed: 145, turnRate: 2.6, verticalSpeed: 90, effectiveSize: 1 },
  fangtooth: { attack: 'contact', senseRange: 180, depthRange: 90, speed: 165, turnRate: 3.2, verticalSpeed: 80, effectiveSize: 1 },
  // The displayed squid length includes arms; this factor tunes gameplay, not biological body mass.
  'giant-squid': { attack: 'tentacles', senseRange: 620, depthRange: 620, speed: 0, turnRate: 0, verticalSpeed: 0, effectiveSize: 0.25 },
};
export function getDeepPredatorProfile(creature: { species?: string; kind?: string }): DeepPredatorProfile | undefined {
  return PROFILES[creature.species ?? ''] ?? (creature.kind === 'angler' ? PROFILES.angler : undefined);
}
export function getDeepPredatorDamage(attacker: Vec & { species?: string; kind?: string; size: number }, target: Vec & { size: number }): number {
  const profile = getDeepPredatorProfile(attacker);
  if (!profile || Math.min(attacker.depth ?? 260, target.depth ?? 260) < DEEP_PREDATOR_RULES.minimumDepth) return 34;
  const ratio = attacker.size * profile.effectiveSize / Math.max(1, target.size);
  return ratio >= DEEP_PREDATOR_RULES.overwhelmingRatio ? 100 : ratio >= DEEP_PREDATOR_RULES.dangerousRatio ? 60 : 34;
}
