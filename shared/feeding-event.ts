import type { Species } from './ecology';
import { getDeepPredatorProfile } from './deep-predators';
import { getProactivePredatorProfile } from './proactive-predators';
import { isTentacleSquid } from './squid';

export const FEEDING_EVENT_RULES = { shoalSize: 4, cooldownSeconds: 8, spread: 24, localLimit: 24 } as const;

/** Feast prey keep their normal habitat, nutrition and combat rules. */
export function isFeedingShoalSpecies(species: Species): boolean {
  const identity = { species: species.id, kind: species.kind };
  return species.edible && !species.toxic && !species.predator && !species.rarity
    && species.sizeRange[0] <= 24 && species.sizeRange[1] <= 42
    && !getDeepPredatorProfile(identity) && !getProactivePredatorProfile(identity)
    && !isTentacleSquid(species.id);
}
