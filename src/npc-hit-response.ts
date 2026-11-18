import { getInjuryResponseProfile } from '../shared/injury-response';
import type { Food,Predator } from '../shared/types';

/** Feedback follows the current authoritative reaction before falling back to species tendencies. */
export function npcHitResponse(target:Food|Predator|undefined,fallback:{kind:string;species?:string}):string {
  const identity=target??fallback,behavior=target?.behavior,hunt=target?.huntState;
  const defending=behavior?.state==='warning'||behavior?.state==='attacking'||hunt?.phase==='warning'||hunt?.phase==='striking';
  if(identity.species==='sperm-whale') {
    if(defending)return '抹香鯨正在防禦；拉開距離，留意牠的撞擊。';
    if(behavior?.state==='fleeing'||hunt?.phase==='fleeing')return target&&'pitch' in target&&(target.pitch??0)<-.08?'抹香鯨正向深處撤離；先看清路線再追。':'抹香鯨正在轉身撤離；留意牠的方向。';
    if(target&&'diveState' in target&&(target.diveState?.phase==='ascending'||target.diveState?.phase==='breathing'))return '抹香鯨正在返回海面呼吸；留意牠的方向。';
    return '抹香鯨可能防禦或撤離；先觀察牠的反應。';
  }
  if(defending)return '牠會防禦反擊；注意距離，別只顧追咬。';
  const mode=getInjuryResponseProfile(identity).mode;
  return mode==='jet'?'牠會噴射撤離；先看清位置再追咬。':mode==='defend'?'牠會防禦反擊；注意距離，別只顧追咬。':'牠正在逃離；按住 F 追咬，必要時搭配衝刺。';
}
