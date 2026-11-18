import { getSpecies, seafloorDepth } from './ecology';
import { isSightBlocked } from './visibility';
import type { Food, InkCloud, Player, Predator, Vec } from './types';

/** Short, unobstructed encounters; room-wide snapshots are not discovery evidence. */
export const DISCOVERY_RULES = { scanSeconds: .2, observeSeconds: .4, maxGapSeconds: .3, range: 320, sizeAllowance: 180, terrainStep: 24 } as const;
export type DiscoverableCreature = Food | Predator;
const depth = (point: Vec) => point.depth ?? 260;

export function canObserveSpecies(player: Player, creature: DiscoverableCreature, clouds: readonly InkCloud[] = []): boolean {
  if (!player.alive || player.hp <= 0 || player.airborne || player.fishing || player.netCapture || player.seagullStruggle || depth(player) < 0) return false;
  if (creature.kind === 'meat' || (creature.hp !== undefined && creature.hp <= 0) || !getSpecies(creature.species)) return false;
  const a = depth(player), b = depth(creature);
  if (![player.x, player.y, a, creature.x, creature.y, b, creature.size].every(Number.isFinite) || b < 0 || creature.size <= 0) return false;
  const distance = Math.hypot(creature.x - player.x, creature.y - player.y, b - a);
  if (distance > DISCOVERY_RULES.range + Math.min(DISCOVERY_RULES.sizeAllowance, creature.size * 1.2)) return false;
  // Unlike combat's close-range sensing, discovery cannot identify an animal through ink.
  if (isSightBlocked(player, creature, clouds)) return false;
  const steps = Math.max(1, Math.ceil(distance / DISCOVERY_RULES.terrainStep));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (a + (b - a) * t >= seafloorDepth(player.x + (creature.x - player.x) * t, player.y + (creature.y - player.y) * t) - 2) return false;
  }
  return true;
}
