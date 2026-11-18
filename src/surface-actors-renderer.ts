import * as THREE from 'three';
import { getBoatRoll, SURFACE_HUNT_RULES } from '../shared/surface-hunt';
import { WORLD,type Boat,type Castaway,type RoomSnapshot,type Vec } from '../shared/types';
import { createFishingBoat,createFishingPerson,type FishingBoatModel,type SurfacePersonModel } from './surface-vessel-model';

type Vessel={rig:FishingBoatModel;state:Boat['state'];lastCrewPosition?:THREE.Vector3;lastCrewRotation?:THREE.Quaternion};
type Swimmer={person:SurfacePersonModel;phase:Castaway['phase']};
const world=(point:Vec)=>new THREE.Vector3(point.x-WORLD.width/2,700-(point.depth??0),point.y-WORLD.height/2);
const dispose=(object:THREE.Object3D)=>{const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();object.traverse(node=>{if(node instanceof THREE.Mesh){geometries.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:[node.material])materials.add(material);}});for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();};
const opacity=(object:THREE.Object3D,value:number)=>object.traverse(node=>{if(node instanceof THREE.Mesh)for(const material of Array.isArray(node.material)?node.material:[node.material]){material.transparent=value<1;material.opacity=value;}});

/** Boats persist independently of individual casts; released crew keep the same chest anchor. */
export class SurfaceActorsRenderer {
  private readonly boats=new Map<string,Vessel>();
  private readonly castaways=new Map<string,Swimmer>();
  constructor(private readonly parent:THREE.Object3D) {}
  getBoatRig(id:string):FishingBoatModel|undefined{return this.boats.get(id)?.rig;}
  getCastawayPosition(id:string):THREE.Vector3|undefined{return this.castaways.get(id)?.person.group.position.clone();}

  update(snapshot:RoomSnapshot,time:number,visualTime:number,dt:number,wave:(x:number,z:number,time:number)=>number,splash:(id:string,position:THREE.Vector3,at:number,strength:number)=>void):void {
    const offset=Math.max(0,Math.min(.15,visualTime-snapshot.time)),boats=new Set<string>(),people=new Set<string>();
    for(const boat of snapshot.boats??[]) {
      boats.add(boat.id);let model=this.boats.get(boat.id);
      if(!model){model={rig:createFishingBoat(boat.kind),state:boat.state};this.boats.set(boat.id,model);this.parent.add(model.rig.group);}
      const position=world(boat),phase={...boat,age:boat.age+offset};
      if(boat.state==='floating')position.y+=wave(position.x,position.z,time)*.4;
      model.rig.group.position.copy(position);
      model.rig.group.rotation.set(getBoatRoll(phase),-boat.angle,0,'YXZ');
      model.rig.person.visible=!boat.crewReleased;
      model.rig.rod.visible=!boat.crewReleased;
      if(boat.state!=='floating') {
        model.rig.person.rotation.z=0;
        model.rig.arms[0].rotation.z=.2+Math.sin(time*9)*.17;
        model.rig.arms[1].rotation.z=.2-Math.sin(time*9)*.17;
      }
      const fade=boat.state==='capsized'?Math.min(1,Math.max(0,(SURFACE_HUNT_RULES.capsizedSeconds-phase.age)/1.5)):1;
      opacity(model.rig.group,fade);
      model.rig.group.updateMatrixWorld(true);
      if(model.rig.person.visible){model.lastCrewPosition=model.rig.person.getWorldPosition(new THREE.Vector3());model.lastCrewRotation=model.rig.person.getWorldQuaternion(new THREE.Quaternion());}
      if(model.state!==boat.state&&boat.age<.4&&(boat.state==='rocking'||boat.state==='capsized'))splash(`boat-${boat.id}-${boat.state}`,position,visualTime-boat.age,boat.state==='capsized'?1.8:1.1);
      model.state=boat.state;
    }
    for(const person of snapshot.castaways??[]) {
      if(person.hp<=0)continue;people.add(person.id);let model=this.castaways.get(person.id);
      const target=world(person);
      if(person.phase==='falling'){target.x+=person.velocity.x*offset;target.z+=person.velocity.y*offset;target.y-=(person.velocity.depth??0)*offset+.5*SURFACE_HUNT_RULES.castawayGravity*offset*offset;}
      if(!model) {
        const vessel=this.boats.get(person.boatId),kind=snapshot.boats?.find(boat=>boat.id===person.boatId)?.kind??'hook';
        model={person:createFishingPerson(kind),phase:person.phase};this.castaways.set(person.id,model);this.parent.add(model.person.group);
        model.person.group.position.copy(person.phase==='falling'&&person.age<.25&&vessel?.lastCrewPosition?vessel.lastCrewPosition:target);
        if(person.phase==='falling'&&person.age<.25&&vessel?.lastCrewRotation)model.person.group.quaternion.copy(vessel.lastCrewRotation);
      }
      const smooth=1-Math.exp(-dt*15);model.person.group.position.lerp(target,smooth);
      const falling=person.phase==='falling',age=person.age+offset;
      const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(falling?Math.sin(age*4)*.32:Math.sin(time*2)*.06,-person.angle,falling?Math.sin(age*3)*.45:.16,'YXZ'));
      model.person.group.quaternion.slerp(rotation,smooth);
      for(let i=0;i<model.person.arms.length;i++) {
        model.person.arms[i].rotation.z=falling?-.45+Math.sin(time*8+i*Math.PI)*.45:-1.0+Math.sin(time*4+i*Math.PI)*.5;
        model.person.arms[i].rotation.y=falling?0:Math.sin(time*4+i*Math.PI)*.35;
      }
      for(let i=0;i<model.person.legs.length;i++)model.person.legs[i].rotation.x=Math.sin(time*(falling?7:4)+i*Math.PI)*(falling?.2:.35);
      const hurt=person.lastHitAt!==undefined&&visualTime-person.lastHitAt<.22;
      model.person.group.traverse(node=>{if(node instanceof THREE.Mesh){const material=node.material as THREE.MeshStandardMaterial;material.emissive.set(hurt?'#936c46':'#000000');material.emissiveIntensity=hurt?.3:0;}});
      if(model.phase==='falling'&&person.phase==='swimming')splash(`castaway-${person.id}`,target,visualTime-person.age,.8);
      model.phase=person.phase;
      opacity(model.person.group,Math.min(1,Math.max(0,(person.expiresAt-visualTime)/2)));
    }
    for(const[id,model]of this.castaways)if(!people.has(id)){this.parent.remove(model.person.group);dispose(model.person.group);this.castaways.delete(id);}
    for(const[id,model]of this.boats)if(!boats.has(id)){this.parent.remove(model.rig.group);dispose(model.rig.group);this.boats.delete(id);}
  }
  clear():void {for(const model of this.boats.values()){this.parent.remove(model.rig.group);dispose(model.rig.group);}for(const model of this.castaways.values()){this.parent.remove(model.person.group);dispose(model.person.group);}this.boats.clear();this.castaways.clear();}
}
