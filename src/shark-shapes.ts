import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PlayableFishRig } from './player-fish-models';
import { sharkBodyGeometry,sharkFinGeometry,hammerheadGeometry,sharkSectionAt,sharkSkinColor,smooth,type SharkSection,type SharkFin } from './shark-geometry';

export const DISTINCT_SHARKS=['blue-shark','scalloped-hammerhead','tiger-shark','shortfin-mako','goblin-shark','bluntnose-sixgill-shark'] as const;
export const SHARK_MODEL_BOUNDS={npc:{min:[-2.25,-.9,-1.65],max:[2,1.3,1.65]},playable:{min:[-1.95,-1.05,-.8],max:[1.2,1.05,.8]}} as const;
export type SharkDeformationPose={phase:number;bodyAmplitude:number;tailAmplitude:number;finAngle:number;turn:number};
export type SharkRig=PlayableFishRig&{deform:(pose:SharkDeformationPose)=>void;resetDeformation:()=>void;setJawPose:(open:number)=>void};
type Skin={mesh:THREE.Mesh;positions:Float32Array;normals:Float32Array;fin?:{side:number;y:number;z:number};jaw?:boolean;mouth?:boolean;origin:THREE.Vector3};
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,Number.isFinite(v)?v:0));
const tube=(points:THREE.Vector3[],radius:number,segments=18)=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),segments,radius,6,false);
function merged(parts:THREE.BufferGeometry[]):THREE.BufferGeometry {const normalized=parts.every(p=>p.index)?parts:parts.map(p=>p.index?p.toNonIndexed():p),geometry=mergeGeometries(normalized,false)!;for(const part of new Set([...parts,...normalized]))part.dispose();return geometry;}

/** Continuous body, anatomy attached to its centreline, and deterministic whole-rig deformation. */
export function createShark(species:string,color:string,options:{playable?:boolean}={}):SharkRig {
  const blue=species==='blue-shark',hammer=species==='scalloped-hammerhead',tiger=species==='tiger-shark',mako=species==='shortfin-mako';
  const goblin=species==='goblin-shark',six=species==='bluntnose-sixgill-shark',whale=species==='whale-shark',reef=species==='reef-shark';
  const playable=!!options.playable,scale=new THREE.Vector3(playable?.81:1,playable?.85:1,playable?.66:1);
  const back=playable?new THREE.Color('#758f97').lerp(new THREE.Color(color),.16):new THREE.Color(color);
  const main=new THREE.MeshStandardMaterial({color:'#ffffff',vertexColors:true,roughness:.62,metalness:.02,side:THREE.DoubleSide});
  const crease=new THREE.MeshStandardMaterial({color:back.clone().multiplyScalar(.43),roughness:.72});
  const eyeMaterial=new THREE.MeshStandardMaterial({color:'#11272d',roughness:.2,metalness:.05});
  const pale=new THREE.MeshStandardMaterial({color:'#d8dfd5',roughness:.64,side:THREE.DoubleSide});
  const group=new THREE.Group();group.name=`predator-${species}`;
  const tail=new THREE.Group();tail.name='caudal-fin';group.add(tail);
  const fins:THREE.Group[]=[],skins:Skin[]=[];
  const h=blue?.31:tiger?.4:whale?.43:goblin?.34:six?.38:.39,w=blue?.29:tiger?.45:whale?.58:goblin?.33:six?.44:.36;
  const sections:SharkSection[]=[[-1.53,six?.075:.045,six?.09:.055,0],[-1.27,.105,.12,0],[-.88,h*.54,w*.55,0],[-.42,h*.87,w*.87,.01],[.08,h,w,.025],[.48,h*.91,w*.96,.02],[.8,h*.66,w*(hammer?.65:.82),.015]];
  if(goblin)sections.push([1.02,.13,.21,.06],[1.3,.035,.14,.13],[1.77,.013,.035,.13],[1.81,.002,.002,.13]);
  else if(whale)sections.push([1.08,.21,.52,-.015],[1.32,.105,.45,-.015],[1.38,.018,.28,-.015],[1.4,.002,.002,-.015]);
  else if(hammer)sections.push([1.0,.095,.14,0],[1.14,.002,.002,0]);
  else if(tiger||six) {
    sections[sections.length-1]=[.8,h*.75,w*.92,-.015];
    sections.push([1.05,h*.55,w*.8,-.035],[1.24,h*.34,w*.65,-.055],[1.34,h*.24,w*.49,-.06],[1.39,h*.08,w*.25,-.06],[1.4,.002,.002,-.06]);
  }
  else sections.push([1.09,h*.32,w*.49,0],[1.41,.025,.065,-.025],[1.47,.002,.002,-.025]);
  function mesh(geometry:THREE.BufferGeometry,material:THREE.Material,name:string,parent:THREE.Object3D=group,extra:{fin?:Skin['fin'];jaw?:boolean;origin?:THREE.Vector3;mouth?:boolean}={}):THREE.Mesh {
    geometry.scale(scale.x,scale.y,scale.z);
    const origin=extra.origin?.clone()??new THREE.Vector3();
    if(extra.origin)geometry.translate(-origin.x,-origin.y,-origin.z);
    geometry.computeVertexNormals();
    const node=new THREE.Mesh(geometry,material);node.name=name;node.position.copy(origin);parent.add(node);
    const positions=geometry.getAttribute('position') as THREE.BufferAttribute,normals=geometry.getAttribute('normal') as THREE.BufferAttribute;
    positions.setUsage(THREE.DynamicDrawUsage);normals.setUsage(THREE.DynamicDrawUsage);
    skins.push({mesh:node,positions:new Float32Array(positions.array),normals:new Float32Array(normals.array),origin,...extra});
    node.frustumCulled=false;return node;
  }
  const body=mesh(sharkBodyGeometry(sections,back,tiger),main,'continuous-body',group,{jaw:true});body.userData.restScale=new THREE.Vector3(1,1,1);
  if(hammer)mesh(hammerheadGeometry(back),main,'scalloped-cephalofoil');
  const addFin=(name:string,definition:SharkFin,parent:THREE.Object3D=group,pose=false)=>mesh(sharkFinGeometry(definition,back),main,name,parent,pose?{fin:{side:definition.side??1,y:definition.y*scale.y,z:(definition.z??0)*scale.z}}:{});
  for(const side of [-1,1]) {
    const name=side<0?'left':'right',pivot=new THREE.Group();pivot.name=`pectoral-pivot-${name}`;group.add(pivot);fins.push(pivot);
    addFin(`pectoral-${name}`,{x:.24,y:-h*.22,z:side*w*.8,span:blue?1.04:whale?.96:goblin?.52:hammer?.82:.71,chord:goblin?.64:whale?.85:.65,sweep:blue?.78:goblin?.22:.5,side,round:goblin,blackTip:reef},pivot,true);
    addFin(`pelvic-${name}`,{x:-.72,y:-h*.31,z:side*w*.4,span:goblin?.35:.27,chord:goblin?.48:.35,sweep:.16,side,round:goblin});
  }
  addFin('dorsal-first',{x:six?-.8:blue?-.57:goblin?-.28:-.08,y:six?.2:blue?.24:goblin?.3:h*.93,span:hammer?.72:blue?.46:goblin?.23:six?.43:.58,chord:goblin?.42:six?.58:.73,sweep:goblin?.12:.24,vertical:true,round:goblin,blackTip:reef});
  if(!six)addFin('dorsal-second',{x:-1.02,y:.11,span:goblin?.22:.17,chord:goblin?.4:.31,sweep:.1,vertical:true,round:goblin});
  addFin('anal-fin',{x:-.98,y:-.12,span:-(goblin?.27:.2),chord:goblin?.45:.3,sweep:.11,vertical:true,round:goblin});
  addFin('caudal-upper',{x:-1.5,y:0,span:goblin?.48:blue?.82:mako?.88:.86,chord:goblin?.64:mako?.35:.48,sweep:goblin?.68:mako?.61:.56,arc:mako?.19:goblin?.1:.14,vertical:true,round:goblin},tail);
  if(!goblin)addFin('caudal-lower',{x:-1.49,y:0,span:-(mako?.77:six?.25:whale?.43:.34),chord:mako?.33:.3,sweep:mako?.6:.37,arc:mako?.18:.08,vertical:true},tail);
  if(mako)for(const side of [-1,1])mesh(new THREE.SphereGeometry(1,12,8).scale(.26,.023,.085).translate(-1.25,0,side*.1),crease,`peduncle-keel-${side}`);
  const skinPoint=(x:number,y:number,side:number)=>{const section=sharkSectionAt(sections,x),ratio=clamp((y-section.centerY)/section.height,-.99,.99);return new THREE.Vector3(x,y,side*(section.width*Math.sqrt(1-ratio*ratio)+.005));};
  for(const side of [-1,1]) {
    const sideName=side<0?'left':'right',eyeX=hammer?1.23:goblin?.76:whale?1.15:blue?1.0:.93;
    const point=hammer?new THREE.Vector3(eyeX,.015,side*1.035):skinPoint(eyeX,.055,side);
    const eyeRadius=blue?.043:whale?.026:.032;
    mesh(new THREE.SphereGeometry(1,12,8).scale(eyeRadius,eyeRadius*.8,eyeRadius*.47).translate(point.x,point.y,point.z),eyeMaterial,`eye-${sideName}`);
    for(let i=0;i<(six?6:5);i++) {
      const x=(hammer?.48:whale?.5:.56)-i*(six?.105:.12),points:THREE.Vector3[]=[];
      for(let j=0;j<8;j++){const t=j/7,y=h*(.42-t*.87);points.push(skinPoint(x+.026*Math.sin(t*Math.PI),y,side));}
      mesh(tube(points,whale?.012:.0085),crease,`gill-${sideName}-${i}`);
    }
  }
  if(whale) {
    const spots:THREE.BufferGeometry[]=[],ridges:THREE.BufferGeometry[]=[];
    for(const side of [-1,1])for(let row=0;row<5;row++)for(let col=0;col<11;col++) {
      const x=-.94+col*.19,theta=.22+row*.32,section=sharkSectionAt(sections,x),point=new THREE.Vector3(x,section.centerY+Math.cos(theta)*section.height,side*Math.sin(theta)*section.width);
      const normal=new THREE.Vector3(0,Math.cos(theta),side*Math.sin(theta)).normalize();
      const spot=new THREE.CircleGeometry(.018+(col%3)*.002,8);spot.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal));spot.translate(point.x,point.y+normal.y*.006,point.z+normal.z*.006);spots.push(spot);
    }
    for(const side of [-1,1])for(const theta of [.8,1.2,1.55])ridges.push(tube(Array.from({length:16},(_,i)=>{const x=-1.1+i*.1,s=sharkSectionAt(sections,x);return new THREE.Vector3(x,s.centerY+Math.cos(theta)*s.height,side*Math.sin(theta)*s.width);}),.008));
    const ridgeGeometry=merged(ridges),ridgePositions=ridgeGeometry.getAttribute('position'),ridgeColors:number[]=[];
    for(let i=0;i<ridgePositions.count;i++){const s=sharkSectionAt(sections,ridgePositions.getX(i));ridgeColors.push(...sharkSkinColor(back,(ridgePositions.getY(i)-s.centerY)/s.height).toArray());}
    ridgeGeometry.setAttribute('color',new THREE.Float32BufferAttribute(ridgeColors,3));
    mesh(merged(spots),pale,'skin-spots');mesh(ridgeGeometry,main,'longitudinal-skin-ridges');
  }
  // A ventral U-shaped slit. The front edge is also the visual fishing/bite anchor.
  const mouthX=playable?1.105/scale.x:whale?1.37:goblin?1.07:hammer?1.12:1.13;
  const mouthWidth=playable?.13:whale?.37:hammer?.24:tiger?.25:goblin?.16:.2;
  const mouthPoints=Array.from({length:25},(_,i)=>{
    const a=i/24*Math.PI,x=mouthX-(whale?.045:.22)*(1-Math.sin(a)),z=Math.cos(a)*mouthWidth,s=sharkSectionAt(sections,x);
    let y=s.centerY-s.height*Math.sqrt(Math.max(.06,1-(z/s.width)**2));
    if(hammer){const q=Math.abs(z)/1.08,front=1.23+.15*Math.sin(q*Math.PI)-.065*Math.exp(-((q/.13)**2))-.045*Math.exp(-(((q-.68)/.1)**2)),rear=.78+.32*q*q,u=clamp((x-rear)/(front-rear),0,1);y=Math.min(y,.015-Math.sin(Math.PI*u)*Math.sqrt(1-q*q)*.095);}
    return new THREE.Vector3(x,y-.006,z);
  });
  const center=mouthPoints[12].clone().multiply(scale);
  const mouth=mesh(tube(mouthPoints,.009),crease,'mouth-slit',group,{origin:center,mouth:true});mouth.userData.restX=center.x;
  let jaw=0,lastPose:SharkDeformationPose={phase:0,bodyAmplitude:0,tailAmplitude:0,finAngle:0,turn:0};
  const offset=(x:number,pose:SharkDeformationPose)=>{const u=x/scale.x,w=smooth((.62-u)/2.1),tail=smooth((-u-.82)/1.35);return scale.z*(pose.bodyAmplitude*w*w*Math.sin(pose.phase+u*1.75)+pose.turn*.12*w*w+pose.tailAmplitude*.7*tail*tail*Math.sin(pose.phase-2.35));};
  const apply=()=>{
    for(const skin of skins) {
      const positions=skin.mesh.geometry.getAttribute('position'),normals=skin.mesh.geometry.getAttribute('normal');
      const origin=skin.origin,originOffset=offset(origin.x,lastPose);skin.mesh.position.set(origin.x,origin.y,origin.z+originOffset);
      for(let i=0;i<positions.count;i++) {
        let x=skin.positions[i*3]+origin.x,y=skin.positions[i*3+1]+origin.y,z=skin.positions[i*3+2]+origin.z;
        let nx=skin.normals[i*3],ny=skin.normals[i*3+1],nz=skin.normals[i*3+2];
        if(skin.fin) {const a=lastPose.finAngle*skin.fin.side,c=Math.cos(a),s=Math.sin(a),ry=y-skin.fin.y,rz=z-skin.fin.z;y=skin.fin.y+ry*c-rz*s;z=skin.fin.z+ry*s+rz*c;const oldNy=ny;ny=oldNy*c-nz*s;nz=oldNy*s+nz*c;}
        const rawX=x/scale.x;
        const jawWeight=skin.jaw&&jaw>0?smooth((rawX-.62)/.52)*smooth((sharkSectionAt(sections,rawX).centerY-y/scale.y+.035)/.16):0;
        if(jaw>0&&jawWeight>0) {const angle=-jaw*.2*jawWeight,rx=x-.62*scale.x,ry=y+.11*scale.y,c=Math.cos(angle),s=Math.sin(angle);x=.62*scale.x+rx*c-ry*s;y=-.11*scale.y+rx*s+ry*c;const oldNx=nx;nx=oldNx*c-ny*s;ny=oldNx*s+ny*c;}
        if(skin.mouth)y-=jaw*.06*scale.y;
        const slope=(offset(x+.001,lastPose)-offset(x-.001,lastPose))/.002;
        z+=offset(x,lastPose);nx-=slope*nz;const length=Math.hypot(nx,ny,nz)||1;
        positions.setXYZ(i,x-origin.x,y-origin.y,z-origin.z-originOffset);normals.setXYZ(i,nx/length,ny/length,nz/length);
      }
      positions.needsUpdate=true;normals.needsUpdate=true;
    }
  };
  const rig:SharkRig={group,tail,fins,angle:0,body,mouth,
    deform(pose){const next={phase:Number.isFinite(pose.phase)?pose.phase:0,bodyAmplitude:clamp(pose.bodyAmplitude,0,.12),tailAmplitude:clamp(pose.tailAmplitude,0,.5),finAngle:clamp(pose.finAngle,-.12,.12),turn:clamp(pose.turn,-1,1)};if(next.phase===lastPose.phase&&next.bodyAmplitude===lastPose.bodyAmplitude&&next.tailAmplitude===lastPose.tailAmplitude&&next.finAngle===lastPose.finAngle&&next.turn===lastPose.turn)return;lastPose=next;apply();},
    setJawPose(open){const next=clamp(open,0,1);if(next===jaw)return;jaw=next;apply();},
    resetDeformation(){jaw=0;lastPose={phase:0,bodyAmplitude:0,tailAmplitude:0,finAngle:0,turn:0};apply();},
  };
  rig.resetDeformation();return rig;
}
