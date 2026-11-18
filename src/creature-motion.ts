import type { Vec } from '../shared/types';

type Creature = Vec & { id:string;size:number };
type Sample = { x:number;y:number;depth:number;at:number;targetSpeed:number;speed:number;phase:number;staleSeconds:number };
export type CreatureMotion = { speed:number;phase:number;effort:number };
const clamp=(value:number,low:number,high:number)=>Math.max(low,Math.min(high,value));

/** Animation observes authoritative motion; it never displaces or turns a creature. */
export class CreatureMotionTracker {
  private readonly samples=new Map<string,Sample>();
  update(creature:Creature,snapshotTime:number,dtSeconds:number):CreatureMotion {
    const depth=creature.depth??260,dt=clamp(Number.isFinite(dtSeconds)?dtSeconds:0,0,.1);
    let sample=this.samples.get(creature.id);
    if(!sample) {
      const seed=[...creature.id].reduce((sum,character)=>sum+character.charCodeAt(0),0);
      sample={x:creature.x,y:creature.y,depth,at:snapshotTime,targetSpeed:0,speed:0,phase:seed*.37,staleSeconds:0};
      this.samples.set(creature.id,sample);
    } else if(snapshotTime!==sample.at) {
      const elapsed=snapshotTime-sample.at,distance=Math.hypot(creature.x-sample.x,creature.y-sample.y,depth-sample.depth);
      // A reconnect/teleport is not propulsion and must not make the fins thrash.
      sample.targetSpeed=elapsed>0&&elapsed<=1&&distance<=600?clamp(distance/elapsed,0,600):0;
      sample.x=creature.x;sample.y=creature.y;sample.depth=depth;sample.at=snapshotTime;
      sample.staleSeconds=0;
    }
    sample.staleSeconds+=dt;
    sample.speed+=((sample.staleSeconds>.35?0:sample.targetSpeed)-sample.speed)*(1-Math.exp(-dt*7));
    const effort=clamp(sample.speed/180,0,1);
    sample.phase+=dt*(1.8+Math.sqrt(sample.speed)*.28);
    return {speed:sample.speed,phase:sample.phase,effort};
  }
  retain(ids:ReadonlySet<string>):void {for(const id of this.samples.keys())if(!ids.has(id))this.samples.delete(id);}
  clear():void {this.samples.clear();}
}

/** A brief monotonic hit tint, not a flashing warning or a prediction of damage. */
export function creatureHitStrength(lastHitAt:number|undefined,now:number):number {
  if(lastHitAt===undefined)return 0;
  const age=now-lastHitAt;
  return age>=0&&age<.24?(1-age/.24)*.65:0;
}
