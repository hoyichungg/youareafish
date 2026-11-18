import { PLAYER_MAX_HP, type NPCTargetKind, type Vec } from './types';
import { getSpecies, seafloorDepth } from './ecology';
import { canPreyOn, getEffectiveFoodWebSize, getFoodWebProfile } from './food-web';

/** Bounded gameplay smell, not a model of real chemical dispersion or shark acuity. */
export const BLOOD_SCENT_RULES = {
  healthFraction: .3, lifetime: 10, senseRange: 900, depthRange: 260,
  searchSeconds: 6, searchSpeed: 110, arrivalDistance: 75, arrivalSeconds: 1.2,
  maxSources: 64, terrainStep: 35,
} as const;
export type BloodScent = Vec & { sourceId: string; sourceKind: NPCTargetKind; createdAt: number; expiresAt: number };
export type BloodScentSource = Vec & {
  id: string; kind?: string; species?: string; size: number; hp?: number; maxHp?: number;
  bleedingUntil?: number; alive?: boolean; invulnerable?: number;
  airborne?: unknown; fishing?: unknown; netCapture?: unknown; seagullStruggle?: unknown; toxic?: boolean;
};
type Hunter = Vec & { id: string; kind: string; species?: string; size: number; hp?: number };

export function hasBleedingWound(source: BloodScentSource, now: number): boolean {
  const maximum = source.maxHp ?? (source.alive !== undefined ? PLAYER_MAX_HP : 0);
  return Number.isFinite(now) && Number.isFinite(source.bleedingUntil) && source.bleedingUntil! > now
    && source.bleedingUntil! <= now + BLOOD_SCENT_RULES.lifetime + 1e-6
    && Number.isFinite(source.hp) && source.hp! > 0 && Number.isFinite(maximum) && maximum > 0
    && source.hp! <= maximum * BLOOD_SCENT_RULES.healthFraction && source.alive !== false && source.kind !== 'meat';
}

/** Poison and old hit timestamps cannot create or refresh this explicit physical wound. */
export function isBloodScentSource(source: BloodScentSource, now: number): boolean {
  return hasBleedingWound(source, now) && (source.depth ?? 260) >= 0 && !(source.invulnerable! > 0)
    && !source.airborne && !source.fishing && !source.netCapture && !source.seagullStruggle;
}

export function isBloodScentHunter(hunter: {kind?: string; species?: string}): boolean {
  return hunter.kind === 'shark' && getFoodWebProfile(hunter)?.diet === 'carnivore';
}

/** Smell may lead through ink to a previous position, but never through solid seabed. */
export function isBloodScentPathClear(from: Vec, to: Vec): boolean {
  const a = from.depth ?? 260, b = to.depth ?? 260;
  if (![from.x, from.y, a, to.x, to.y, b].every(Number.isFinite)) return false;
  const distance = Math.hypot(from.x-to.x, from.y-to.y, a-b);
  const steps = Math.max(1, Math.ceil(distance / BLOOD_SCENT_RULES.terrainStep));
  for (let i=0; i<=steps; i++) {
    const t = i / steps;
    if (a+(b-a)*t+5 >= seafloorDepth(from.x+(to.x-from.x)*t, from.y+(to.y-from.y)*t)) return false;
  }
  return true;
}

export function canSmellBlood(hunter: Hunter, source: BloodScentSource, mark: BloodScent, now: number): boolean {
  if (!isBloodScentHunter(hunter) || hunter.id === source.id || mark.sourceId !== source.id || !isBloodScentSource(source, now)) return false;
  if (!Number.isFinite(mark.createdAt) || !Number.isFinite(mark.expiresAt) || mark.createdAt > now || mark.expiresAt <= now || now-mark.createdAt >= BLOOD_SCENT_RULES.lifetime) return false;
  if ((hunter.hp ?? 1) <= 0) return false;
  const diet = getFoodWebProfile(hunter)!;
  if (source.alive !== undefined) {
    if (!(source.size > 0) || source.size > getEffectiveFoodWebSize(hunter) * diet.maxPreyRatio) return false;
  } else if (!source.kind || !canPreyOn(hunter, {...source, kind: source.kind})) return false;
  const depth = mark.depth ?? 260, species = getSpecies(hunter.species);
  if (species && (depth < species.minDepth || depth > species.maxDepth)) return false;
  return Math.abs((hunter.depth??260)-depth) <= Math.max(BLOOD_SCENT_RULES.depthRange, diet.depthRange)
    && Math.hypot(hunter.x-mark.x, hunter.y-mark.y, (hunter.depth??260)-depth) <= BLOOD_SCENT_RULES.senseRange
    && isBloodScentPathClear(hunter, mark);
}
