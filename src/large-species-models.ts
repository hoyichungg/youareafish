import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type LargeSpeciesMotion = 'whale-tail' | 'whale-left-flipper' | 'whale-right-flipper' | 'squid-arms' | 'squid-tentacle' | 'ray-left' | 'ray-right' | 'swim-tail' | 'jelly-streamer' | 'dumbo-ear' | 'sunfish-dorsal' | 'sunfish-anal' | 'predator-jaw' | 'walking-leg';
export type LargeSpeciesPart = {
  geometry: THREE.BufferGeometry; color: string; motion?: LargeSpeciesMotion;
  pivot?: THREE.Vector3; phase?: number; opacity?: number;
};
const sphere = (x:number,y:number,z:number,sx:number,sy:number,sz:number) => new THREE.SphereGeometry(1,16,10).scale(sx,sy,sz).translate(x,y,z);
const tube = (points:number[][],radius:number,segments=16) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(p[0],p[1],p[2]))),segments,radius,5,false);
function merge(parts:THREE.BufferGeometry[]):THREE.BufferGeometry {
  const normalized=parts.map(part=>part.index?part.toNonIndexed():part);
  const geometry=mergeGeometries(normalized,false)!;
  for(const part of new Set([...parts,...normalized]))part.dispose();
  return geometry;
}
function fin(points:number[][],thickness=.035):THREE.BufferGeometry {
  const shape=new THREE.Shape();points.forEach((point,i)=>i?shape.lineTo(point[0],point[1]):shape.moveTo(point[0],point[1]));shape.closePath();
  return new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:true,bevelSegments:1,bevelSize:.012,bevelThickness:.012,steps:1}).translate(0,0,-thickness/2);
}
/** Rings run along local X, the same forward axis as the authoritative heading. */
function body(rings:readonly (readonly [number,number,number,number])[]):THREE.BufferGeometry {
  const positions:number[]=[],indices:number[]=[],segments=24;
  for(const [x,ry,rz,offset] of rings)for(let i=0;i<=segments;i++) {
    const angle=i/segments*Math.PI*2;positions.push(x,offset+Math.cos(angle)*ry,Math.sin(angle)*rz);
  }
  for(let row=0;row<rings.length-1;row++)for(let col=0;col<segments;col++) {
    const a=row*(segments+1)+col,b=a+segments+1;indices.push(a,a+1,b,b,a+1,b+1);
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
}

/** Living whales use horizontal flukes, a distinct jaw and independently animated flippers. */
export function whaleParts(id:string,color:string):LargeSpeciesPart[] {
  const sperm=id==='sperm-whale',parts:LargeSpeciesPart[]=[];
  const rings:readonly (readonly [number,number,number,number])[]=sperm
    ? [[-1.35,.025,.035,-.03],[-1.06,.14,.19,-.015],[-.7,.27,.29,0],[-.25,.37,.36,.02],[.18,.46,.4,.07],[.58,.48,.43,.09],[1.02,.46,.43,.09],[1.16,.4,.39,.09],[1.19,.001,.001,.08]]
    : [[-1.38,.018,.025,0],[-1.1,.12,.16,0],[-.72,.23,.28,.01],[-.25,.32,.38,.015],[.2,.34,.4,.015],[.62,.26,.37,0],[.96,.16,.27,-.015],[1.14,.07,.15,-.03],[1.2,.001,.001,-.03]];
  parts.push({geometry:body(rings),color});
  parts.push({geometry:sphere(sperm?.48:.35,sperm?-.32:-.21,0,sperm?.67:.81,sperm?.075:.12,sperm?.17:.31),color:sperm?'#8c999c':'#b2c8cb'});
  // The notched tail is horizontal. It flexes up/down at the peduncle, never like a shark's vertical tail.
  const flukes=fin([[-1.28,0],[-1.5,.31],[-1.87,.73],[-1.78,.2],[-1.58,0],[-1.78,-.2],[-1.87,-.73],[-1.5,-.31]],.05).rotateX(Math.PI/2);
  parts.push({geometry:merge([sphere(-1.21,0,0,.29,.095,.13),flukes]),color,motion:'whale-tail',pivot:new THREE.Vector3(-1.03,0,0)});
  for(const side of [-1,1]) {
    const flipper=fin([[.25,.29],[-.01,.43],[-.46,.85],[-.27,.43],[.13,.25]],.045).rotateX(Math.PI/2).scale(1,1,side).translate(0,-.16,0);
    parts.push({geometry:flipper,color:sperm?'#74878d':'#809eac',motion:side<0?'whale-left-flipper':'whale-right-flipper',pivot:new THREE.Vector3(.16,-.15,side*.26)});
  }
  parts.push({geometry:sperm?sphere(-.65,.26,0,.23,.12,.12):fin([[-.83,.2],[-.78,.45],[-.58,.23]],.055),color});
  if(sperm) {
    const ridges=Array.from({length:4},(_,i)=>sphere(-.86-i*.095,.18-i*.024,0,.065,.055,.065));
    parts.push({geometry:merge(ridges),color:'#73858c'});
    const teeth:THREE.BufferGeometry[]=[];
    for(const side of [-1,1])for(let i=0;i<8;i++)teeth.push(new THREE.ConeGeometry(.013,.036,5).translate(.19+i*.085,-.25,side*.13));
    parts.push({geometry:merge(teeth),color:'#dfdfc8'});
    // A small offset blowhole sits on the left of the enormous squared head.
    parts.push({geometry:sphere(.93,.526,-.13,.055,.008,.027),color:'#31454d'});
  } else {
    const pleats:THREE.BufferGeometry[]=[];
    for(let i=-4;i<=4;i++) {
      const z=i*.048;pleats.push(tube([[1.02,-.09,z*.45],[.75,-.23,z*.85],[.3,-.31,z],[-.22,-.27,z*.8]],.007,12));
    }
    parts.push({geometry:merge(pleats),color:'#617f92'});
    const patches=Array.from({length:16},(_,i)=>{
      const x=-.75+(i%8)*.2,side=i<8?-1:1;
      return sphere(x,.08+Math.sin(i*2.1)*.08,side*(.27+Math.cos(x*2)*.08),.07,.05,.018);
    });
    parts.push({geometry:merge(patches),color:'#9bb4be'});
    parts.push({geometry:merge([-1,1].map(side=>sphere(.54,.32,side*.045,.065,.008,.022))),color:'#334e5d'});
  }
  parts.push({geometry:merge([-1,1].map(side=>sphere(sperm?.38:.74,sperm?-.1:-.035,side*(sperm?.386:.327),.035,.03,.012))),color:'#142c39'});
  return parts;
}

/** Architeuthis: eight arms and two much longer feeding tentacles, unlike an octopus. */
export function giantSquidParts(color:string):LargeSpeciesPart[] {
  const parts:LargeSpeciesPart[]=[
    {geometry:body([[-1.26,.001,.001,0],[-1.05,.17,.18,0],[-.7,.3,.28,0],[-.2,.34,.3,0],[.16,.29,.27,0],[.3,.15,.2,0]]),color},
    {geometry:sphere(.4,0,0,.3,.22,.25),color},
  ];
  for(const side of [-1,1]) {
    const wing=fin([[-1.2,0],[-.8,.48],[-.26,.26],[-.48,0]],.035).rotateX(Math.PI/2).scale(1,1,side);
    parts.push({geometry:wing,color});
    parts.push({geometry:sphere(.41,.02,side*.218,.16,.16,.075),color:'#d6b4aa'});
    parts.push({geometry:sphere(.46,.02,side*.275,.11,.12,.03),color:'#142d36'});
  }
  const arms:THREE.BufferGeometry[]=[];
  for(let i=0;i<8;i++) {
    const angle=i/8*Math.PI*2,c=Math.cos(angle),s=Math.sin(angle);
    arms.push(tube([[.57,c*.15,s*.15],[.91,c*.28,s*.28],[1.35,c*.38-.1,s*.38],[1.74,c*.22-.18,s*.27]],.038,18));
  }
  parts.push({geometry:merge(arms),color,motion:'squid-arms',pivot:new THREE.Vector3(.57,0,0)});
  // Two independent feeding tentacles are added by SquidTentacleRenderer, including at rest.
  parts.push({geometry:sphere(.6,-.13,0,.1,.09,.1),color:'#653e49'});
  return parts;
}
