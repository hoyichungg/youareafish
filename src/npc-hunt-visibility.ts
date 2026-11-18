import { seafloorDepth } from '../shared/ecology';
import { isSightBlocked } from '../shared/visibility';
import type { Food,Predator,RoomSnapshot,Vec,NPCHuntState } from '../shared/types';

export type VisibleNpcHunt={hunter:Food|Predator;prey:Food|Predator;phase:NPCHuntState['phase']};
export function terrainBlocksView(from:Vec,to:Vec):boolean {
  const steps=Math.min(64,Math.max(2,Math.ceil(Math.hypot(to.x-from.x,to.y-from.y)/35)));
  for(let i=0;i<=steps;i++) {
    const t=i/steps,x=from.x+(to.x-from.x)*t,y=from.y+(to.y-from.y)*t,depth=(from.depth??260)+((to.depth??260)-(from.depth??260))*t;
    if(depth>=seafloorDepth(x,y)-2)return true;
  }
  return false;
}

/** Only actual nearby NPC-versus-NPC hunts. This never predicts a target or bypasses hidden water. */
export function visibleNpcHunts(state:Pick<RoomSnapshot,'foods'|'predators'|'inkClouds'>,viewer:Vec,limit=3):VisibleNpcHunt[] {
  const creatures=[...state.foods,...state.predators],clouds=state.inkClouds??[];
  const distance=(target:Vec)=>Math.hypot(target.x-viewer.x,target.y-viewer.y,(target.depth??260)-(viewer.depth??260));
  const visible=(creature:Food|Predator)=>creature.kind!=='meat'&&(creature.hp===undefined||creature.hp>0)&&distance(creature)<=750+creature.size&&!isSightBlocked(viewer,creature,clouds)&&!terrainBlocksView(viewer,creature);
  return creatures.flatMap(hunter=>{
    const hunt=hunter.huntState;
    if(!hunt?.targetId||!['warning','chasing','striking'].includes(hunt.phase)||(hunt.targetKind!=='food'&&hunt.targetKind!=='predator')||!visible(hunter))return [];
    const prey=(hunt.targetKind==='food'?state.foods:state.predators).find(candidate=>candidate.id===hunt.targetId);
    if(!prey||prey.id===hunter.id||!visible(prey)||isSightBlocked(hunter,prey,clouds)||terrainBlocksView(hunter,prey))return [];
    return [{hunter,prey,phase:hunt.phase}];
  }).sort((a,b)=>Math.max(distance(a.hunter),distance(a.prey))-Math.max(distance(b.hunter),distance(b.prey))||a.hunter.id.localeCompare(b.hunter.id)).slice(0,limit);
}
