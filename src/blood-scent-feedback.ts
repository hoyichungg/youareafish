import { isBloodScentSource } from '../shared/blood-scent';
import { PLAYER_MAX_HP, type Player, type Food, type Predator } from '../shared/types';

/** Wound status uses the actual timed physical injury; low HP alone cannot smell of blood. */
export function lowHealthNotice(player:Player,now:number):string|null {
  if(!player.alive||player.hp>PLAYER_MAX_HP*.3)return null;
  if(isBloodScentSource(player,now))return player.poison
    ?'重傷流血，可能引來附近鯊魚；中毒時無法回血'
    :'重傷流血，可能引來附近鯊魚；拉開距離、吃肉回血';
  return player.poison?'重傷 · 毒素消退前無法回血，先避開危險':'重傷 · 拉開距離，吃肉恢復生命';
}

export function bloodSearchNotice(creature:Food|Predator):string|undefined {
  return creature.huntState?.phase==='investigating'?'循血味搜尋附近水域，尚未鎖定獵物':undefined;
}
