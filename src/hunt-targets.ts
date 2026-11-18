import type { Castaway, Food, Hazard, Player, Predator, RoomSnapshot } from '../shared/types';
import { canBiteTarget } from '../shared/combat';
import { canBiteHookBait, canBiteMeat, canEatMeat, canTakeHookBait, getHookBaitTarget, isFoodInteractionPathClear } from '../shared/food-interaction';
import { getSpecies } from '../shared/ecology';
import { INK_RULES, isSightBlocked } from '../shared/visibility';
import { terrainBlocksView } from './npc-hunt-visibility';

export type HuntOcean = Pick<RoomSnapshot,'foods'|'predators'|'inkClouds'|'castaways'|'seagulls'> & Partial<Pick<RoomSnapshot,'hazards'|'time'>>;
export type BaitTarget = NonNullable<ReturnType<typeof getHookBaitTarget>> & { hook: Hazard; species?: undefined; hp?: undefined; maxHp?: undefined };
export type HuntTarget = Food | Predator | Castaway | BaitTarget;
export type HuntTargetKind = 'creature' | 'meat' | 'bait';

export const huntTargetKind = (target: HuntTarget): HuntTargetKind => target.kind==='meat'?'meat':target.kind==='bait'?'bait':'creature';
export const isToxicHuntTarget = (target: HuntTarget): boolean => ('toxic' in target&&target.toxic===true)||getSpecies(target.species)?.toxic===true;
export function isHuntTargetObscured(player: Player, target: HuntTarget, state: HuntOcean): boolean {
  const terrain=target.kind==='meat'||target.kind==='bait'?!isFoodInteractionPathClear(player,target):terrainBlocksView(player,target);
  const distance=Math.hypot(target.x-player.x,target.y-player.y,(target.depth??260)-(player.depth??260));
  return terrain||(distance>INK_RULES.closeSenseDistance&&isSightBlocked(player,target,state.inkClouds??[]));
}

/** This contains only present, usable targets. Casting gear never enters the aiming UI. */
export function availableHuntTargets(player: Player, state: HuntOcean): HuntTarget[] {
  const foods=state.foods.filter(food=>food.kind==='meat'?canEatMeat(player,food,state.time??0):food.hp===undefined||food.hp>0);
  const predators=state.predators.filter(predator=>predator.hp===undefined||predator.hp>0);
  const people=(state.castaways??[]).filter(person=>person.phase==='swimming'&&person.hp>0);
  const bait=(state.hazards??[]).flatMap(hook=>{
    if(!canTakeHookBait(player,hook))return [];
    const target=getHookBaitTarget(hook);
    return target?[{...target,hook}]:[];
  });
  return [...foods,...predators,...people,...bait];
}

export function canBiteHuntTarget(player: Player, target: HuntTarget, state: HuntOcean): boolean {
  if(target.kind==='bait')return canBiteHookBait(player,target.hook,state.inkClouds??[]);
  if(target.kind==='meat')return canBiteMeat(player,target,state.time??0,state.inkClouds??[]);
  return canBiteTarget(player,target);
}
