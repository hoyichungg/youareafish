import { STAGES,type Player } from '../shared/types';
import { getPlayableFish } from '../shared/playable-fish';
import { SURFACE_HUNT_RULES } from '../shared/surface-hunt';

export type SurfaceAbility={unlocked:boolean;remainingStages:number;firstStage:number;label:string};
export function surfaceAbility(player:Pick<Player,'species'|'stage'|'size'>,kind:'bird'|'boat'):SurfaceAbility {
  const threshold=kind==='bird'?SURFACE_HUNT_RULES.birdMinSize:SURFACE_HUNT_RULES.boatMinSize;
  const multiplier=getPlayableFish(player.species)?.sizeMultiplier??1;
  const firstStage=STAGES.findIndex(stage=>stage.size*multiplier>=threshold);
  const remainingStages=Math.max(0,(firstStage<0?STAGES.length:firstStage)-player.stage),unlocked=player.size>=threshold;
  const action=kind==='bird'?'空中捕鳥':'撞翻漁船';
  return {unlocked,remainingStages,firstStage,label:unlocked?`${action}已解鎖`:remainingStages>0?`再長大 ${remainingStages} 階可${kind==='bird'?'捕鳥':'翻船'}`:`繼續長大可${kind==='bird'?'捕鳥':'翻船'}`};
}
