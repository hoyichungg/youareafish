import type { Player } from '../shared/types';
import { BITE_GEOMETRY, canBiteTarget } from '../shared/combat';
import { OCEAN_MAX_DEPTH } from '../shared/ecology';
import { getPlayableFish } from '../shared/playable-fish';
import type { HuntIntent, SwimInput } from './swim-controls';
import { benthicNavigation } from './hunt-navigation';
import { canHuntBirds,getAirborneBiteHeading,SURFACE_HUNT_RULES } from '../shared/surface-hunt';
import { availableHuntTargets, canBiteHuntTarget, huntTargetKind, isToxicHuntTarget, isHuntTargetObscured, type HuntOcean, type HuntTarget, type HuntTargetKind } from './hunt-targets';

export type HuntView = {
  phase: 'idle' | 'preview' | 'approaching' | 'biting' | 'collecting' | 'finished' | 'lost' | 'manual';
  targetId?: string;
  targetKind?: HuntTargetKind;
  reason?: 'toxic' | 'blocked' | 'far' | 'gone' | 'no-target' | 'unreachable';
};
export type HuntResult = { input: SwimInput; view: HuntView; steering: boolean };
type Target = HuntTarget;
type Ocean = HuntOcean;
const depth = (point: {depth?:number}) => point.depth ?? 260;
const distance = (a: Player, b: {x:number;y:number;depth?:number}) => Math.hypot(b.x-a.x, b.y-a.y, depth(b)-depth(a));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const turn = (from: number, to: number, limit: number) => from + clamp(Math.atan2(Math.sin(to-from), Math.cos(to-from)), -limit, limit);
const reach = (player:Player,target:Target) => player.size * BITE_GEOMETRY.playerReachMultiplier + target.size + BITE_GEOMETRY.extraReach;
const blocked = isHuntTargetObscured;

/** Produces ordinary inputs only. Health, range, collision, drops and rewards remain authoritative. */
export class HuntAssist {
  private sourceId: string | undefined;
  private pendingId: string | undefined;
  private sourceKind: HuntTargetKind | undefined;
  private pendingKind: HuntTargetKind | undefined;
  private spent = false;
  private collecting = false;
  private view: HuntView = {phase:'idle'};
  private progressAnchor = Infinity;
  private stalled = 0;

  reset(): void {
    this.sourceId=undefined;this.pendingId=undefined;this.sourceKind=undefined;this.pendingKind=undefined;this.spent=false;this.collecting=false;this.view={phase:'idle'};
    this.progressAnchor=Infinity;this.stalled=0;
  }

  private candidate(player:Player,state:Ocean,input:SwimInput,includeToxic=false):Target|undefined {
    let selected:Target|undefined, best=Infinity;
    for(const target of availableHuntTargets(player,state)) {
      if(!includeToxic&&target.kind==='meat'&&isToxicHuntTarget(target))continue;
      const d=distance(player,target);
      if(d-target.size>240||blocked(player,target,state)||depth(target)>OCEAN_MAX_DEPTH+reach(player,target))continue;
      const dot=d<.001?1:((target.x-player.x)*input.heading.x+(target.y-player.y)*input.heading.y+(depth(target)-depth(player))*(input.heading.depth??0))/d;
      if(dot<.25)continue;
      const score=(1-dot)*100+d*.25;
      if(score<best){best=score;selected=target;}
    }
    return selected;
  }

  update(player:Player,state:Ocean,input:SwimInput,intent:HuntIntent,dtSeconds:number):HuntResult {
    const dt=clamp(Number.isFinite(dtSeconds)?dtSeconds:0,0,.1);
    const result=(view:HuntView, next=input, steering=false):HuntResult=>{this.view=view;return {input:next,view,steering};};
    const stop=(phase:'finished'|'lost',reason?:HuntView['reason']):HuntResult=>{
      this.spent=true;this.sourceId=undefined;
      return result({phase,...(reason?{reason}:{})},{...input,bite:false,biteTargetId:undefined});
    };
    if(!intent.held)this.reset();
    if(player.netCapture) {
      this.sourceId=undefined;this.pendingId=undefined;this.spent=intent.held;
      return result({phase:'idle'},{...input,x:0,y:0,dive:0,boost:false,bite:false,biteTargetId:undefined});
    }
    if(!player.alive||player.fishing||player.seagullStruggle) {
      if(intent.held)this.spent=true;
      return result({phase:'idle'});
    }
    if(player.airborne) {
      if(intent.held)this.spent=true;
      const inputOnly={...input,biteTargetId:undefined};
      if(!canHuntBirds(player)||(player.depth??0)>=0)return result({phase:'idle'},inputOnly);
      const facing=getAirborneBiteHeading(player.airborne.velocity,input.heading);
      const biter={...player,angle:Math.atan2(facing.y,facing.x),pitch:-Math.atan2(facing.depth??0,Math.hypot(facing.x,facing.y))};
      const birds=(state.seagulls??[]).filter(bird=>bird.state!=='carrying'&&(bird.hp??1)>0).map(bird=>({...bird,size:bird.size??SURFACE_HUNT_RULES.birdSize}));
      const target=this.pendingId?birds.find(bird=>bird.id===this.pendingId):birds.filter(bird=>canBiteTarget(biter,bird)).sort((a,b)=>distance(player,a)-distance(player,b))[0];
      // A held airborne bite waits for real contact instead of spending its cooldown in empty air.
      // A released tap/click remains an immediate stationary bite and can truthfully miss.
      if(!target)return result(this.pendingId?{phase:'finished'}:{phase:'idle'},{...inputOnly,bite:this.pendingId||intent.held?false:input.bite});
      if(intent.held&&input.bite)this.pendingId=target.id;
      const reachable=canBiteTarget(biter,target);
      const bite=input.bite&&(!intent.held||reachable);
      return result(reachable?{phase:bite?'biting':'preview',targetId:target.id}:{phase:'idle'},input.bite?{...inputOnly,bite,biteTargetId:target.id}:inputOnly);
    }
    if(intent.cancelled) {
      this.spent=true;this.sourceId=undefined;
      return result({phase:'manual'});
    }
    if(this.spent)return result(this.view,{...input,bite:false,biteTargetId:undefined});
    if(!this.sourceId) {
      const candidate=this.pendingId?availableHuntTargets(player,state).find(target=>target.id===this.pendingId):this.candidate(player,state,input);
      // A held key starts with a stationary bite. Never let its unassigned packet fall
      // through to automatic server selection of the poisonous meat we just declined.
      if(intent.held&&!candidate&&!this.pendingId) {
        const unsafe=this.candidate(player,state,input,true);
        if(unsafe?.kind==='meat'&&isToxicHuntTarget(unsafe))return stop('finished','toxic');
      }
      // The initial stationary bite can already kill a small prey before the hold threshold.
      // Remember its identity now, so continuing to hold collects its meat instead of switching fish.
      if(intent.held&&input.bite&&candidate&&!this.pendingId){this.pendingId=candidate.id;this.pendingKind=huntTargetKind(candidate);}
      if(!intent.held||intent.heldSeconds<.18) {
        return result(candidate?{phase:'preview',targetId:candidate.id,targetKind:huntTargetKind(candidate)}:{phase:'idle'},
          input.bite&&(this.pendingId||candidate)?{...input,biteTargetId:this.pendingId??candidate!.id}:input);
      }
      if(!this.pendingId&&!candidate)return stop('lost','no-target');
      this.sourceId=this.pendingId??candidate!.id;
      this.sourceKind=this.pendingKind??huntTargetKind(candidate!);
      this.collecting=this.sourceKind==='meat';
    }
    let target:Target|undefined=availableHuntTargets(player,state).find(target=>target.id===this.sourceId);
    if(!target) {
      if(this.sourceKind!=='creature')return stop(this.sourceKind==='meat'?'finished':'lost',this.sourceKind==='bait'?'gone':undefined);
      target=availableHuntTargets(player,state).find(food=>food.kind==='meat'&&food.sourceId===this.sourceId);
      if(!target)return stop(this.collecting?'finished':'lost',this.collecting?undefined:'gone');
      if(!this.collecting){this.collecting=true;this.progressAnchor=Infinity;this.stalled=0;}
    }
    if(target.kind==='meat'&&isToxicHuntTarget(target))return stop('finished','toxic');
    const d=distance(player,target);
    if(d-target.size>350)return stop('lost','far');
    if(blocked(player,target,state))return stop('lost','blocked');
    if(depth(target)>OCEAN_MAX_DEPTH+reach(player,target))return stop('lost','unreachable');

    const dx=target.x-player.x,dy=target.y-player.y,dz=depth(target)-depth(player),horizontal=Math.hypot(dx,dy);
    const navigation=benthicNavigation(player,target);
    if(navigation?.unreachable)return stop('lost','unreachable');
    const yaw=Math.atan2(input.heading.y,input.heading.x),pitch=-Math.atan2(input.heading.depth??0,Math.hypot(input.heading.x,input.heading.y));
    const desiredYaw=navigation?.yaw??(horizontal>.001?Math.atan2(dy,dx):yaw);
    const desiredPitch=navigation?.pitch??clamp(-Math.atan2(dz,horizontal),-Math.PI/3,Math.PI/3);
    const nextYaw=turn(yaw,desiredYaw,3.2*dt);
    const nextPitch=pitch+clamp(desiredPitch-pitch,-2.6*dt,2.6*dt);
    const heading={x:Math.cos(nextYaw)*Math.cos(nextPitch),y:Math.sin(nextYaw)*Math.cos(nextPitch),depth:-Math.sin(nextPitch)};
    const aligned=d<.001?1:(dx*heading.x+dy*heading.y+dz*heading.depth)/d;
    const canBite=canBiteHuntTarget({...player,angle:nextYaw,pitch:nextPitch},target,state);
    const stopDistance=Math.max(8,reach(player,target)-24);
    const normalSpeed=(190-player.stage*8)*(getPlayableFish(player.species)?.speedMultiplier??1);
    const boost=!navigation&&input.boost&&d>reach(player,target)+100;
    const speed=normalSpeed*(boost?1.85:1);
    // Slow down before contact; while turning sharply, turn in place instead of orbiting the prey.
    const navigationAlignment=navigation?heading.x*Math.cos(desiredYaw)*Math.cos(desiredPitch)+heading.y*Math.sin(desiredYaw)*Math.cos(desiredPitch)-heading.depth*Math.sin(desiredPitch):aligned;
    const throttle=(navigation?.throttle??clamp((d-stopDistance)*4/speed,0,1))*clamp((navigationAlignment-.5)/.4,0,1);
    const progress=navigation?.progress??d;
    if(progress<this.progressAnchor-2||canBite){this.progressAnchor=progress;this.stalled=0;}
    else {
      // A fleeing animal can open a gap before slowing down. Measure renewed
      // approach from that gap, not the closest point of the whole pursuit.
      // Moving away still consumes the stall budget; only closing it resets it.
      if(progress>this.progressAnchor+2)this.progressAnchor=progress;
      this.stalled+=dt;
    }
    if(this.stalled>3)return stop('lost','unreachable');
    return result({phase:this.collecting?'collecting':canBite?'biting':'approaching',targetId:target.id,targetKind:huntTargetKind(target)},{
      x:heading.x*throttle,y:heading.y*throttle,dive:heading.depth*throttle,heading,boost,
      bite:canBite,biteTargetId:target.id,
    },true);
  }
}
