import type { Food, Hazard, InkCloud, Player, Vec } from './types';
import { canBiteTarget } from './combat';
import { seafloorDepth } from './ecology';
import { INK_RULES, isSightBlocked } from './visibility';

export const FOOD_INTERACTION_RULES = { terrainStep: 8, terrainClearance: 1, maxPath: 512 } as const;
export type HookBaitTarget = Vec & { id: string; kind: 'bait'; size: number };
const depth = (point: Vec) => point.depth ?? 260;
const freeToEat = (player: Player) => player.alive && player.hp > 0 && !player.fishing && !player.airborne && !player.netCapture && !player.seagullStruggle;
const canSense = (from: Vec, to: Vec, clouds: readonly InkCloud[]) => Math.hypot(from.x-to.x, from.y-to.y, depth(from)-depth(to)) <= INK_RULES.closeSenseDistance || !isSightBlocked(from, to, clouds);

/** Eligibility alone does not grant a meal; the authoritative caller must claim the entity once. */
export function canEatMeat(player: Player, food: Food, now = 0): boolean {
  return freeToEat(player) && food.kind === 'meat' && Number.isFinite(now)
    && Number.isFinite(food.value) && food.value > 0 && Number.isFinite(food.size) && food.size > 0
    && (food.expiresAt === undefined || (Number.isFinite(food.expiresAt) && food.expiresAt > now));
}

export function getHookBaitTarget(hook: Hazard): HookBaitTarget | undefined {
  if (hook.kind !== 'hook' || !hook.bait || !Number.isFinite(hook.bait.size) || hook.bait.size <= 0) return;
  return { id: hook.id, kind: 'bait', x: hook.x, y: hook.y, depth: depth(hook), size: hook.bait.size };
}

export function canTakeHookBait(player: Player, hook: Hazard): boolean {
  return freeToEat(player) && player.invulnerable <= 0 && hook.kind === 'hook'
    && (hook.state === undefined || hook.state === 'active') && !hook.hookedPlayerId
    && hook.bait?.available === true && !!getHookBaitTarget(hook)
    && Number.isFinite(hook.bait.value) && hook.bait.value > 0 && hook.bait.size < player.size;
}

/** A short physical route to food. Neither an endpoint nor the route may pass through the seabed. */
export function isFoodInteractionPathClear(from: Vec, to: Vec): boolean {
  const a = depth(from), b = depth(to);
  if (![from.x, from.y, a, to.x, to.y, b].every(Number.isFinite) || a < 0 || b < 0) return false;
  const distance = Math.hypot(from.x-to.x, from.y-to.y, a-b);
  if (distance > FOOD_INTERACTION_RULES.maxPath) return false;
  const steps = Math.max(1, Math.ceil(distance / FOOD_INTERACTION_RULES.terrainStep));
  for (let i=0; i<=steps; i++) {
    const t = i / steps;
    if (a+(b-a)*t+FOOD_INTERACTION_RULES.terrainClearance >= seafloorDepth(from.x+(to.x-from.x)*t, from.y+(to.y-from.y)*t)) return false;
  }
  return true;
}

export function canBiteMeat(player: Player, food: Food, now = 0, clouds: readonly InkCloud[] = []): boolean {
  return canEatMeat(player, food, now) && canBiteTarget(player, food)
    && isFoodInteractionPathClear(player, food) && canSense(player, food, clouds);
}

export function canBiteHookBait(player: Player, hook: Hazard, clouds: readonly InkCloud[] = []): boolean {
  const target = getHookBaitTarget(hook);
  return !!target && canTakeHookBait(player, hook) && canBiteTarget(player, target)
    && isFoodInteractionPathClear(player, target) && canSense(player, target, clouds);
}
