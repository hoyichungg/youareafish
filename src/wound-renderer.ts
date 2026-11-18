import * as THREE from 'three';
import { WORLD, type RoomSnapshot, type Vec } from '../shared/types';
import { hasBleedingWound } from '../shared/blood-scent';

type WoundedEntity = Vec & { id: string; size: number; angle?: number; hp?: number; maxHp?: number; lastHitAt?: number; bleedingUntil?:number; alive?: boolean };
type Trace = { entity: WoundedEntity; lastHit?: number; leakAt: number; seenAt: number };
type Droplet = { origin: THREE.Vector3; velocity: THREE.Vector3; at: number; life: number; size: number; opacity: number };
const CAPACITY = 1500;
export const isBleeding = (hp: number, maximum: number, lastHitAt?: number): boolean => maximum > 0 && hp > 0 && hp / maximum <= .3 && lastHitAt !== undefined;

/** Local, short-lived waterborne wounds. No simulation or health changes occur here. */
export class WoundRenderer {
  private readonly traces = new Map<string, Trace>();
  private readonly attacks = new Map<string, number>();
  private droplets: Droplet[] = [];
  private readonly positions = new Float32Array(CAPACITY * 3);
  private readonly sizes = new Float32Array(CAPACITY);
  private readonly opacity = new Float32Array(CAPACITY);
  private readonly view = new THREE.Vector3();
  private hasView = false;
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(parent: THREE.Object3D) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(this.positions,3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aSize',new THREE.BufferAttribute(this.sizes,1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aOpacity',new THREE.BufferAttribute(this.opacity,1).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0,0);
    const material = new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{uPixelRatio:{value:1}},
      vertexShader:`attribute float aSize; attribute float aOpacity; uniform float uPixelRatio; varying float vOpacity;
        void main(){vec4 p=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*p;gl_PointSize=clamp(aSize*1000.0/max(8.0,-p.z),1.0,36.0)*uPixelRatio;vOpacity=aOpacity;}`,
      fragmentShader:`varying float vOpacity;void main(){float d=length(gl_PointCoord-vec2(.5));float a=(1.0-smoothstep(.05,.5,d))*vOpacity;if(a<.006)discard;gl_FragColor=vec4(.88,.14,.17,a);}`,
    });
    this.points=new THREE.Points(geometry,material);this.points.frustumCulled=false;this.points.renderOrder=2;parent.add(this.points);
  }
  clear(): void { this.traces.clear();this.attacks.clear();this.droplets=[];this.points.geometry.setDrawRange(0,0); }
  private emit(entity: WoundedEntity, now: number, burst: boolean): void {
    const count=burst?22:5, angle=entity.angle??0;
    const center=new THREE.Vector3(entity.x-WORLD.width/2,700-(entity.depth??260),entity.y-WORLD.height/2);
    const outward=this.hasView?this.view.clone().sub(center).normalize():new THREE.Vector3(-Math.cos(angle),.45,-Math.sin(angle)).normalize();
    // Spawn on the visible body surface, so the fish's opaque mesh cannot bury the whole plume.
    const surface=center.clone().addScaledVector(outward,entity.size*1.22);
    const tangent=new THREE.Vector3(-outward.z,0,outward.x).normalize();
    for(let i=0;i<count&&this.droplets.length<CAPACITY;i++) {
      const phase=(i*2.399963+now*4), side=Math.sin(phase), radius=entity.size*(burst?.35:.3);
      const origin=surface.clone().addScaledVector(tangent,radius*side);origin.y+=Math.cos(phase*1.4)*radius*.45;
      const strength=burst?20:8;
      this.droplets.push({origin,velocity:new THREE.Vector3(Math.cos(phase)*strength-Math.cos(angle)*8,8+Math.sin(phase*1.7)*strength*.35,Math.sin(phase)*strength-Math.sin(angle)*8).addScaledVector(outward,5),at:now,life:burst?1.25:1.6,size:(burst?3.5:3)+entity.size*(burst?.1:.08),opacity:burst?.55:.44});
    }
  }
  update(snapshot: RoomSnapshot, now: number, view?: THREE.Vector3, pixelRatio = 1): void {
    this.hasView=!!view;if(view)this.view.copy(view);
    this.points.material.uniforms.uPixelRatio.value=Math.max(1,Math.min(2,pixelRatio));
    const entities: WoundedEntity[]=[...snapshot.players,...snapshot.predators,...snapshot.foods.filter(food=>food.kind!=='meat')];
    const ids=new Set(entities.map(entity=>entity.id));
    for(const entity of entities) {
      let trace=this.traces.get(entity.id);
      if(!trace) {trace={entity,lastHit:undefined,leakAt:now,seenAt:now};this.traces.set(entity.id,trace);}
      const hit=entity.lastHitAt;
      if(hit!==undefined && hit!==trace.lastHit && now-hit>=0 && now-hit<.5) this.emit(entity,now,true);
      trace.entity=entity;trace.lastHit=hit;trace.seenAt=now;
      if(hasBleedingWound(entity,now) && now>=trace.leakAt) {this.emit(entity,now,false);trace.leakAt=now+.18;}
    }
    for(const player of snapshot.players) {
      const attack=player.lastAttack;
      if(attack && this.attacks.get(player.id)!==attack.id) {
        this.attacks.set(player.id,attack.id);
        // A lethal target has already left the authoritative living list in this snapshot.
        const prior=attack.targetId?this.traces.get(attack.targetId):undefined;
        if(attack.kind==='kill' && prior && now-attack.at<.4) this.emit(prior.entity,now,true);
      }
    }
    for(const [id,trace] of this.traces)if(!ids.has(id)&&now-trace.seenAt>1)this.traces.delete(id);
    for(const id of this.attacks.keys())if(!snapshot.players.some(player=>player.id===id))this.attacks.delete(id);
    this.droplets=this.droplets.filter(drop=>now-drop.at<drop.life && now>=drop.at);
    let index=0;
    for(const drop of this.droplets) {
      const age=now-drop.at, fraction=age/drop.life, spread=1+fraction*1.8;
      this.positions[index*3]=drop.origin.x+drop.velocity.x*age;
      this.positions[index*3+1]=drop.origin.y+drop.velocity.y*age;
      this.positions[index*3+2]=drop.origin.z+drop.velocity.z*age;
      this.sizes[index]=drop.size*spread;
      this.opacity[index]=drop.opacity*Math.pow(1-fraction,1.25);index++;
    }
    this.points.geometry.setDrawRange(0,index);
    for(const name of ['position','aSize','aOpacity'])this.points.geometry.getAttribute(name).needsUpdate=true;
  }
}
