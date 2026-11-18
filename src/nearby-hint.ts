import type { Player } from '../shared/types';
import { getSpecies } from '../shared/ecology';
import { INK_RULES, isInsideInk, isSightBlocked } from '../shared/visibility';
import { canHuntBirds } from '../shared/surface-hunt';
import { getInjuryResponseProfile } from '../shared/injury-response';
import { DEEP_PREDATOR_RULES,getDeepPredatorDamage,getDeepPredatorProfile } from '../shared/deep-predators';
import { getProactivePredatorProfile } from '../shared/proactive-predators';
import { terrainBlocksView } from './npc-hunt-visibility';
import { creatureAttackPhase, creatureTargetsPlayer, proactiveAttackAdvice } from './npc-attack-cues';
import { bloodSearchNotice } from './blood-scent-feedback';
import type { HuntView } from './hunt-assist';
import { availableHuntTargets, canBiteHuntTarget, type HuntOcean, type HuntTarget } from './hunt-targets';

export type NearbyHint = { name: string; advice: string; toxic: boolean; danger: boolean; ink: boolean; hunting?: boolean; targetId?: string; canBite?: boolean };
type Target = HuntTarget;
const names:Record<Target['kind'],string>={fish:'小魚',shrimp:'小蝦',starfish:'海星',squid:'魷魚',jellyfish:'水母',pufferfish:'河魨',crab:'螃蟹',octopus:'章魚',shark:'鯊魚',angler:'鮟鱇魚',whale:'鯨魚',ray:'鰩魚',turtle:'海龜',urchin:'海膽',cucumber:'海參',castaway:'落水船員',meat:'肉塊',bait:'魚鉤上的餌'};
const distance=(a:Player,b:{x:number;y:number;depth?:number})=>Math.hypot(b.x-a.x,b.y-a.y,(b.depth??260)-(a.depth??260));
function huntNotice(view?: HuntView): NearbyHint | null {
  if(!view||!['finished','lost','manual'].includes(view.phase))return null;
  const reason=view.reason;
  const advice=reason==='toxic'?'這份肉有毒，已停止收取；放開 F 再選目標。'
    :view.phase==='manual'?'你已手動接管；放開 F 再按住，才會重新追咬。'
      :view.phase==='finished'?'這次追咬已結束；放開 F 再選下一個目標。'
        :reason==='blocked'?'墨霧或海床擋住視線，追咬已停止；放開 F 再選。'
          :reason==='unreachable'?'目前碰不到目標，改變深度或位置；放開 F 再選。'
            :reason==='far'?'目標太遠，追咬已停止；放開 F 再選。'
              :reason==='no-target'?'前方沒有可追咬或收取的目標；轉向後放開 F 再按。'
                :'目標已離開，追咬已停止；放開 F 再選。';
  return {name:reason==='toxic'?'毒肉不自動收取':view.phase==='manual'?'手動接管':view.phase==='finished'?'追咬完成':'追咬已停止',advice,toxic:reason==='toxic',danger:false,ink:reason==='blocked'};
}

/** One nearby hint: physical threats and toxic food take precedence over the ink explanation. */
export function nearbyHint(player: Player, state: HuntOcean, hunt?: HuntView): NearbyHint | null {
  if(!player.alive||player.fishing||player.netCapture||player.seagullStruggle)return null;
  if(player.airborne) {
    const bird=canHuntBirds(player)?state.seagulls?.find(bird=>bird.id===hunt?.targetId&&bird.state!=='carrying'&&(bird.hp??1)>0):undefined;
    return bird?{name:'海鷗',advice:'F 咬面前的海鷗 · 空中不會自動追飛',toxic:false,danger:false,ink:false,hunting:true,targetId:bird.id,canBite:true}:null;
  }
  const clouds=state.inkClouds??[],inside=isInsideInk(player,clouds);
  const nearInk=clouds.some(cloud=>cloud.age>=0&&cloud.age<cloud.lifetime&&distance(player,cloud)<=cloud.radius+INK_RULES.closeSenseDistance);
  const tentacleThreat=(target:Target)=>'tentacleAttack' in target&&target.tentacleAttack?.targetId===player.id&&(target.tentacleAttack.targetKind??'player')==='player'&&(target.tentacleAttack.phase==='aiming'||target.tentacleAttack.phase==='extending');
  const threat=(target:Target)=>tentacleThreat(target)||(target.kind!=='castaway'&&target.kind!=='bait'&&creatureTargetsPlayer(target,player.id)&&['warning','chasing','striking'].includes(creatureAttackPhase(target)));
  const pitch=player.pitch??0,forward={x:Math.cos(player.angle)*Math.cos(pitch),y:Math.sin(player.angle)*Math.cos(pitch),depth:-Math.sin(pitch)};
  const targets=availableHuntTargets(player,state);
  const candidates=targets.map(target=>({target,d:distance(player,target),bite:canBiteHuntTarget(player,target,state)})).filter(({target,d,bite})=>{
    const pursuingRange=threat(target)?(getProactivePredatorProfile(target)?.senseRange??0)*1.5:0;
    if((d-target.size>=190&&d>pursuingRange&&!tentacleThreat(target))||(target.kind!=='meat'&&target.hp!==undefined&&target.hp<=0))return false;
    if(d>INK_RULES.closeSenseDistance&&isSightBlocked(player,target,clouds))return false;
    if(terrainBlocksView(player,target))return false;
    return threat(target)||bite||(target.x-player.x)*forward.x+(target.y-player.y)*forward.y+((target.depth??260)-(player.depth??260))*forward.depth>-20;
  }).sort((a,b)=>Number(threat(b.target))-Number(threat(a.target))||Number(b.bite)-Number(a.bite)||(a.bite&&b.bite?(a.d-a.target.size)-(b.d-b.target.size):a.d-b.d));
  const notice=huntNotice(hunt),nearThreat=candidates.find(candidate=>threat(candidate.target));
  if(notice&&!nearThreat)return notice;
  let following=!!hunt?.targetId&&['preview','approaching','biting','collecting'].includes(hunt.phase);
  let locked=following?targets.find(target=>target.id===hunt!.targetId):undefined;
  // The hint follows the same visible target ring; never relabel a neighbouring fish as the locked target.
  if(following&&(!locked||terrainBlocksView(player,locked)||(distance(player,locked)>INK_RULES.closeSenseDistance&&isSightBlocked(player,locked,clouds)))) {
    if(!nearThreat)return nearInk?{name:'墨霧擋住視線',advice:'遠距目標已看不清；近身仍有危險。',toxic:false,danger:false,ink:true}:null;
    following=false;locked=undefined;
  }
  const nearest=locked?{target:locked,d:distance(player,locked),bite:canBiteHuntTarget(player,locked,state)}:notice?nearThreat:candidates[0];
  if(!nearest)return nearInk?{name:inside?'身在墨霧中':'章魚的墨霧',advice:'墨霧干擾遠距追蹤，近身仍危險。',toxic:false,danger:false,ink:true}:null;
  if(nearest.target.kind==='bait') {
    const action=following&&hunt?.phase!=='preview'?'正靠近鉤餌 · 放開 F 停止':nearest.bite?'短按 F 咬餌；長按 F 幫你靠近':'按住 F 對準並靠近鉤餌';
    return {name:'魚鉤上的餌',advice:`${action} · 咬下會上鉤！${nearThreat?' · 附近有生物正在攻擊，先閃避':''}`,toxic:false,danger:true,ink:false,hunting:following,targetId:nearest.target.id,canBite:nearest.bite};
  }
  const target=nearest.target,species=getSpecies(target.species),behavior='behavior' in target?target.behavior:undefined,meat=target.kind==='meat';
  const name=species?.name??(target.kind==='meat'&&target.sourceKind==='castaway'?'船員':names[target.kind]),toxic=!!(species?.toxic||('toxic' in target&&target.toxic));
  const tentacle='tentacleAttack' in target?target.tentacleAttack:undefined;
  const npcHunt='huntState' in target?target.huntState:undefined;
  const attackPhase=target.kind==='castaway'?'idle':creatureAttackPhase(target);
  const pursuitAdvice=target.kind==='castaway'?undefined:proactiveAttackAdvice(target,player.id);
  const attackTargetId=tentacle&&tentacle.phase!=='cooldown'?tentacle.targetId:npcHunt?.targetId??behavior?.targetId;
  const attackTargetKind=tentacle&&tentacle.phase!=='cooldown'?tentacle.targetKind??'player':npcHunt?.targetKind??behavior?.targetKind??'player';
  const attacksMe=attackTargetId===player.id&&attackTargetKind==='player';
  const otherNpc=attackTargetKind==='food'||attackTargetKind==='predator';
  const prey=otherNpc?targets.find(creature=>creature.id===attackTargetId):undefined;
  const preyVisible=prey&&distance(player,prey)<=750+prey.size&&!isSightBlocked(player,prey,clouds)&&!terrainBlocksView(player,prey);
  const preyName=preyVisible?getSpecies(prey.species)?.name??names[prey.kind]:otherNpc?'其他生物':'其他玩家';
  const deepHunter=!meat&&!!getDeepPredatorProfile(target)&&Math.min(player.depth??260,target.depth??260)>=DEEP_PREDATOR_RULES.minimumDepth;
  const danger=deepHunter||tentacle?.phase==='aiming'||tentacle?.phase==='extending'||['warning','chasing','striking'].includes(attackPhase)||target.kind==='shark'||target.kind==='angler';
  const hp=target.hp,maxHp=target.maxHp;
  const activePursuit=following&&hunt?.phase!=='preview';
  const nearbyPursuit=nearThreat&&nearThreat.target.kind!=='castaway'&&nearThreat.target.kind!=='bait'?proactiveAttackAdvice(nearThreat.target,player.id):undefined;
  const primaryThreatAdvice=!activePursuit&&!notice?pursuitAdvice??(nearbyPursuit?'先側移躲避追擊，安全後再咬食':undefined):undefined;
  const action=primaryThreatAdvice??(notice?notice.advice:following?hunt!.phase==='collecting'?'正在收取這份肉 · 放開 F 停止':hunt!.phase==='approaching'?'對準並靠近中 · 放開 F 停止':hunt!.phase==='biting'?'正在咬住 · 放開 F 停止':meat?'短按 F 吃肉 · 按住 F 靠近收取':'短按 F 咬一口 · 按住 F 追咬':meat?toxic?'這份肉有毒，不會自動追收':nearest.bite?'F 吃肉 · 按住 F 靠近收取':'按住 F 靠近收肉 · 也能直接碰到吃掉':nearest.bite?'F 咬一口 · 按住 F 追咬':'靠近並對準，或按住 F 追咬');
  const advice=[`${action}${!meat&&hp!==undefined&&maxHp!==undefined?` · HP ${Math.ceil(Math.max(0,hp))} / ${Math.ceil(maxHp)}`:''}`];
  if(toxic)advice.push(meat?'有毒！不要吃':'肉有毒，打敗後也別吃');
  if(!meat&&tentacle?.phase==='aiming')advice.push(attacksMe?'觸腕蓄勢！往側面移動、拉開距離':`正朝${preyName}收攏觸腕`);
  else if(!meat&&tentacle?.phase==='extending')advice.push(attacksMe?'觸腕伸擊中！快往側面閃開':`正伸出觸腕捕捉${preyName}`);
  else if(!meat&&tentacle?.phase==='retracting')advice.push('正在收回觸腕');
  else if(!meat&&behavior?.state==='fleeing')advice.push(target.species==='sperm-whale'?'pitch' in target&&(target.pitch??0)<-.08?'正在向深處撤離':'正在轉身撤離':getInjuryResponseProfile(target).mode==='jet'?clouds.some(cloud=>cloud.sourceId===target.id&&cloud.age<cloud.lifetime)?'吐墨後正在噴射逃走':'正在噴射逃走':target.species==='ocean-sunfish'?'擺動背鰭與臀鰭逃離':target.species==='whale-shark'?'受驚擺尾逃離':'受驚逃離');
  else if(!meat&&target.kind!=='castaway'&&bloodSearchNotice(target))advice.push(bloodSearchNotice(target)!);
  else if(!meat&&pursuitAdvice) { if(!primaryThreatAdvice)advice.push(pursuitAdvice); }
  else if(!meat&&attackPhase==='warning')advice.push(attacksMe?target.species==='sperm-whale'?'抹香鯨正轉身防禦！拉開距離':deepHunter?'正在蓄勢攻擊！側移、拉開距離':`準備反擊！退開 ${Math.max(0,npcHunt?.remaining??behavior?.remaining??0).toFixed(1)}s`:`正朝${preyName}蓄勢`);
  else if(!meat&&attackPhase==='chasing')advice.push(attacksMe?'正在追你！留好退路':`正在追捕${preyName}`);
  else if(!meat&&attackPhase==='striking')advice.push(attacksMe?target.species==='sperm-whale'?'抹香鯨正朝你防禦撞擊！':deepHunter?'正在突進攻擊！快往側面閃開':'正在反擊！快拉開距離':`正在捕食${preyName}`);
  else if(!meat&&npcHunt?.phase==='sated')advice.push('剛進食，暫停追獵');
  else if(!meat&&attackPhase==='recovering')advice.push(`恢復中 · ${Math.max(0,npcHunt?.remaining??behavior?.remaining??0).toFixed(1)}s`);
  if(target.kind==='shark'||target.kind==='angler')advice.push('近身接觸仍會受傷');
  if(deepHunter) {
    const damage=getDeepPredatorDamage(target,player);
    advice.push(damage>=100?'體型差懸殊，一擊就可能致命':damage>=60?'體型較大，命中會重傷':'會主動捕獵，留意牠的動向');
  }
  if(following&&nearThreat&&nearThreat.target.id!==target.id) {
    const hunter=nearThreat.target,cue=hunter.kind==='castaway'||hunter.kind==='bait'?undefined:proactiveAttackAdvice(hunter,player.id);
    advice.push(cue?`${getSpecies(hunter.species)?.name??names[hunter.kind]}：${cue}`:tentacleThreat(hunter)?'附近魷魚觸腕蓄勢，側移閃避！':'附近有生物準備攻擊！');
  }
  if(inside&&!toxic&&!danger)advice.push('墨霧干擾遠距追蹤，近身仍危險');
  return {name:meat?`${name==='肉塊'?'':name}肉塊`:name,advice:advice.join(' · '),toxic,danger:danger||!!(following&&nearThreat),ink:inside&&!toxic&&!danger,hunting:following,targetId:target.id,canBite:nearest.bite};
}
