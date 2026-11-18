import type { Player,RoomSnapshot } from '../shared/types';
import { depthToMeters,OCEAN_MAX_DEPTH,playerSeafloorLimit,seafloorDepth,ZONES } from '../shared/ecology';

/** Depth is free to explore. Only physical terrain and the edge of the ocean stop a dive. */
export function seafloorNotice(player:Player):{text:string;limited:boolean} {
  if(player.depthLimited) {
    const floorLimited=playerSeafloorLimit(player.x,player.y,player.size,player.pitch??0)<OCEAN_MAX_DEPTH-1;
    return {limited:true,text:floorLimited?'前方是海床，抬頭越過岩礁；向東尋找更深水域。':'已到海域最深處，抬頭或沿海床探索。'};
  }
  return {limited:false,text:`海床 ${Math.round(depthToMeters(seafloorDepth(player.x,player.y))).toLocaleString('zh-TW')} m · 所有體型都能下潛`};
}

/** Exploration goals depend on where the player has been, never growth requirements. */
export function expeditionGoal(player:Player,state:Pick<RoomSnapshot,'weather'>):{title:string;detail:string} {
  const depth=player.depth??260;
  const reached=(id:string)=>player.visitedZones?.includes(id)||depth>=(ZONES.find(zone=>zone.id===id)?.minDepth??Infinity);
  let title:string,detail:string;
  if(!reached('twilight')) {title='小魚也能探索深海';detail='往東越過大陸棚，低頭潛到 200 m 以下；留體力避開較大的掠食者。';}
  else if(!reached('midnight')) {title='潛入沒有陽光的海';detail='沿東側陸坡越過 1,000 m；敵對者會主動接近，提早留好退路。';}
  else if(!reached('abyss')) {title='尋找深淵平原';detail='往東越過 4,000 m；小魚容易被較大的掠食者盯上，別停在牠們面前。';}
  else if(!reached('hadal')) {title='進入超深淵海溝';detail='沿東方海溝穿越 6,000 m；注意實際追來的生物，必要時衝刺脫離。';}
  else if(depthToMeters(depth)<7000) {title='探索海溝深處';detail='往東方中央深槽尋找 7,000 m 以下的生命；體型差讓近身交戰更危險。';}
  else {title='在八千公尺海溝活下去';detail='先觀察掠食者的動向，再接近獵物；保留體力與返回淺處的路。';}
  if(player.poison) {title='中毒了，先保住生命';detail='毒素仍在作用，暫時避開捕食者；有毒肉塊不會回血。';}
  else if(state.weather?.kind==='storm'&&depth<600)detail='表層風浪增強；任何體型都能往深處避流，但要留意掠食者。';
  return {title,detail};
}
