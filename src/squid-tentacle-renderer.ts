import * as THREE from 'three';
import { getSpecies } from '../shared/ecology';
import { getSquidTentaclePose, getSquidTentacleRoots, getSquidTentacleRadius, isTentacleSquid, SQUID_RULES } from '../shared/squid';
import { WORLD, type Food, type Vec } from '../shared/types';

type TentaclePose={root:Vec;tip:Vec;radius:number;curl:number;side:number;striking:boolean};
type DisplayPose={position:THREE.Vector3;angle:number;pitch?:number;phase?:number;matrix?:THREE.Matrix4};
const world=(point:Vec)=>new THREE.Vector3(point.x-WORLD.width/2,700-(point.depth??260),point.y-WORLD.height/2);
const blend=(a:Vec,b:Vec,t:number):Vec=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,depth:(a.depth??260)+((b.depth??260)-(a.depth??260))*t});
const smooth=(t:number)=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
function localPoint(food:Food,x:number,up:number,z:number):Vec {
  const angle=food.angle??0,pitch=food.pitch??0,forward=(x*Math.cos(pitch)-up*Math.sin(pitch))*food.size;
  return {x:food.x+forward*Math.cos(angle)-z*food.size*Math.sin(angle),y:food.y+forward*Math.sin(angle)+z*food.size*Math.cos(angle),depth:(food.depth??260)-(x*Math.sin(pitch)+up*Math.cos(pitch))*food.size};
}

/** During a damaging phase both club centres and radii are exactly the authoritative pose. */
export function tentacleRenderPose(food:Food,snapshotOffset=0):[TentaclePose,TentaclePose]|null {
  if(food.kind!=='squid'||!isTentacleSquid(food.species)||(food.hp!==undefined&&food.hp<=0))return null;
  const attack=food.tentacleAttack,elapsed=(attack?.elapsed??0)+Math.max(0,Math.min(.15,snapshotOffset));
  const state=attack?{...attack,elapsed}:undefined;
  const server=getSquidTentaclePose(food,state),idleRoots=getSquidTentacleRoots(food),radius=getSquidTentacleRadius(food);
  return server.map((pose,i)=>{
    const side=i===0?-1:1,giant=food.species==='giant-squid';
    const restingTip=localPoint(food,giant?2.7:2.35,-.23,side*.41);
    if(state?.phase==='extending'||state?.phase==='retracting')return {...pose,side,curl:state.phase==='extending'?.035:.18,striking:state.phase==='extending'};
    if(state?.phase==='aiming') {
      const t=smooth(elapsed/SQUID_RULES.aimingSeconds);
      return {root:pose.root,tip:blend(restingTip,pose.root,t),radius,side,curl:.2+t*.45,striking:false};
    }
    if(state?.phase==='cooldown'&&elapsed<.5) {
      const t=smooth(elapsed/.5);
      return {root:blend(pose.root,idleRoots[i],t),tip:blend(pose.root,restingTip,t),radius,side,curl:.65*(1-t)+.14*t,striking:false};
    }
    return {root:idleRoots[i],tip:restingTip,radius,side,curl:.14,striking:false};
  }) as [TentaclePose,TentaclePose];
}

type Arm={shaft:THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;club:THREE.Mesh<THREE.SphereGeometry,THREE.MeshStandardMaterial>};
type Model={group:THREE.Group;arms:[Arm,Arm];material:THREE.MeshStandardMaterial;clubMaterial:THREE.MeshStandardMaterial};
const SEGMENTS=24,RADIAL=7;
function tubeGeometry():THREE.BufferGeometry {
  const geometry=new THREE.BufferGeometry(),indices:number[]=[];
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array((SEGMENTS+1)*(RADIAL+1)*3),3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('normal',new THREE.BufferAttribute(new Float32Array((SEGMENTS+1)*(RADIAL+1)*3),3).setUsage(THREE.DynamicDrawUsage));
  for(let row=0;row<SEGMENTS;row++)for(let col=0;col<RADIAL;col++) {const a=row*(RADIAL+1)+col,b=a+RADIAL+1;indices.push(a,b,a+1,a+1,b,b+1);}
  geometry.setIndex(indices);return geometry;
}

/** Two deforming feeding tentacles. The mantle and eight short arms keep their own geometry. */
export class SquidTentacleRenderer {
  private readonly models=new Map<string,Model>();
  private readonly clubGeometry=new THREE.SphereGeometry(1,10,8);
  private readonly direction=new THREE.Vector3();
  private readonly normal=new THREE.Vector3();
  private readonly binormal=new THREE.Vector3();
  private readonly center=new THREE.Vector3();
  private readonly tangent=new THREE.Vector3();

  constructor(private readonly parent:THREE.Object3D) {}

  update(foods:Food[],displayPoses:ReadonlyMap<string,DisplayPose>,time:number,snapshotOffset=0):void {
    const alive=new Set<string>();
    for(const food of foods) {
      const display=displayPoses.get(food.id);
      if(!display||food.kind!=='squid'||!isTentacleSquid(food.species))continue;
      const active=!!food.tentacleAttack&&food.tentacleAttack.phase!=='cooldown';
      const visualFood=active?food:{...food,x:display.position.x+WORLD.width/2,y:display.position.z+WORLD.height/2,depth:700-(display.matrix?.elements[13]??display.position.y),angle:-display.angle,pitch:display.pitch??food.pitch};
      const poses=tentacleRenderPose(visualFood,snapshotOffset);if(!poses)continue;
      alive.add(food.id);let model=this.models.get(food.id);
      if(!model) {model=this.create(food);this.models.set(food.id,model);this.parent.add(model.group);}
      const targeting=food.tentacleAttack?.phase==='aiming';
      model.clubMaterial.emissive.set(targeting?'#713c29':'#000000');model.clubMaterial.emissiveIntensity=targeting?.28:0;
      for(let i=0;i<2;i++)this.updateArm(model.arms[i],poses[i],food.size,display.phase??time);
    }
    for(const[id,model]of this.models)if(!alive.has(id)){this.remove(model);this.models.delete(id);}
  }

  clear():void {for(const model of this.models.values())this.remove(model);this.models.clear();}
  dispose():void {this.clear();this.clubGeometry.dispose();}

  private create(food:Food):Model {
    const color=getSpecies(food.species)?.color??'#c992a2';
    const material=new THREE.MeshStandardMaterial({color,roughness:.47,metalness:.03});
    const clubMaterial=new THREE.MeshStandardMaterial({color:new THREE.Color(color).lerp(new THREE.Color('#efd4bb'),.32),roughness:.5});
    const group=new THREE.Group();group.name=`feeding-tentacles:${food.id}`;
    const arms=[0,1].map(i=>{
      const shaft=new THREE.Mesh(tubeGeometry(),material),club=new THREE.Mesh(this.clubGeometry,clubMaterial);
      shaft.frustumCulled=false;club.frustumCulled=false;club.name=`club-${i}`;group.add(shaft,club);return {shaft,club};
    }) as [Arm,Arm];
    return {group,arms,material,clubMaterial};
  }

  private updateArm(arm:Arm,pose:TentaclePose,size:number,time:number):void {
    const root=world(pose.root),tip=world(pose.tip),distance=root.distanceTo(tip);
    this.direction.copy(tip).sub(root);if(distance<.001)this.direction.set(1,0,0);else this.direction.divideScalar(distance);
    const side=new THREE.Vector3(-this.direction.z,0,this.direction.x);if(side.lengthSq()<.001)side.set(0,0,1);side.normalize();
    const bow=Math.max(size*.22,distance*.2)*pose.curl;
    const c1=root.clone().lerp(tip,.3).addScaledVector(side,pose.side*bow).add(new THREE.Vector3(0,-bow*.6,0));
    const c2=root.clone().lerp(tip,.73).addScaledVector(side,pose.side*bow).add(new THREE.Vector3(0,-bow*.8,0));
    // A travelling curve through the relaxed shaft keeps both endpoints fixed.
    const flex = pose.striking ? 0 : .14 * Math.min(distance, size);
    c1.y += flex * Math.sin(time + pose.side);
    c2.y += flex * Math.sin(time + pose.side - 1.3);
    const path=new THREE.CubicBezierCurve3(root,c1,c2,tip),positions=arm.shaft.geometry.getAttribute('position') as THREE.BufferAttribute;
    for(let row=0;row<=SEGMENTS;row++) {
      const t=row/SEGMENTS;path.getPoint(t,this.center);path.getTangent(t,this.tangent);
      if(this.tangent.lengthSq()<.01)this.tangent.copy(this.direction);
      this.normal.crossVectors(this.tangent,new THREE.Vector3(0,1,0));if(this.normal.lengthSq()<.001)this.normal.crossVectors(this.tangent,new THREE.Vector3(0,0,1));this.normal.normalize();
      this.binormal.crossVectors(this.tangent,this.normal).normalize();
      const radius=pose.radius*(.55-.12*t);
      for(let col=0;col<=RADIAL;col++) {
        const angle=col/RADIAL*Math.PI*2,index=row*(RADIAL+1)+col;
        positions.setXYZ(index,this.center.x+(this.normal.x*Math.cos(angle)+this.binormal.x*Math.sin(angle))*radius,this.center.y+(this.normal.y*Math.cos(angle)+this.binormal.y*Math.sin(angle))*radius,this.center.z+(this.normal.z*Math.cos(angle)+this.binormal.z*Math.sin(angle))*radius);
      }
    }
    positions.needsUpdate=true;arm.shaft.geometry.computeVertexNormals();
    arm.club.position.copy(tip);arm.club.scale.setScalar(pose.radius);
    arm.club.rotation.set(0,time*.2,0);
  }

  private remove(model:Model):void {this.parent.remove(model.group);for(const arm of model.arms)arm.shaft.geometry.dispose();model.material.dispose();model.clubMaterial.dispose();}
}
