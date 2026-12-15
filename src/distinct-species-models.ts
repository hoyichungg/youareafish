import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LargeSpeciesPart } from './large-species-models';

const sphere=(x:number,y:number,z:number,sx:number,sy:number,sz:number)=>new THREE.SphereGeometry(1,14,10).scale(sx,sy,sz).translate(x,y,z);
const curve=(points:number[][],radius:number,segments=14)=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(p[0],p[1],p[2]))),segments,radius,5,false);
function merge(parts:THREE.BufferGeometry[]):THREE.BufferGeometry {
  const normalized=parts.map(p=>p.index?p.toNonIndexed():p),result=mergeGeometries(normalized,false)!;
  for(const part of new Set([...parts,...normalized]))part.dispose();return result;
}
function fin(points:number[][],thickness=.035):THREE.BufferGeometry {
  const shape=new THREE.Shape();points.forEach((p,i)=>i?shape.lineTo(p[0],p[1]):shape.moveTo(p[0],p[1]));shape.closePath();
  return new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false}).translate(0,0,-thickness/2);
}
const eyes=(x:number,y:number,z:number,r=.08):LargeSpeciesPart=>({geometry:merge([-1,1].map(s=>sphere(x,y,s*z,r,r,r*.45))),color:'#18313b'});
const part=(geometry:THREE.BufferGeometry,color:string,extra:Partial<LargeSpeciesPart>={}):LargeSpeciesPart=>({geometry,color,...extra});

/** Silhouette-defining parts share geometry and materials across every member of a species. */
export function distinctSpeciesParts(id:string,color:string):LargeSpeciesPart[]|null {
  if(id==='stingray'||id==='manta-ray') {
    const manta=id==='manta-ray',parts=[part(sphere(0,0,0,.75,.15,manta?.49:.64),color)];
    for(const side of [-1,1]) {
      const wing=fin(manta?[[.65,.26],[.08,1.55],[-.45,1.2],[-.72,.32]]:[[.7,.22],[.02,1.04],[-.73,.3]],.05).rotateX(Math.PI/2).scale(1,1,side);
      parts.push(part(wing,color,{motion:side<0?'ray-left':'ray-right',pivot:new THREE.Vector3(0,0,side*.25)}));
      if(manta)parts.push(part(curve([[.57,0,side*.31],[.96,-.025,side*.35],[1.03,.06,side*.23]],.065),color));
    }
    parts.push(part(curve([[-.55,0,0],[-1.14,-.015,0],[manta?-1.65:-2.3,-.07,.1]],manta?.025:.018),color));
    parts.push(part(sphere(.15,-.07,0,.6,.07,manta?.36:.43),'#c4d5cf'));parts.push(eyes(.51,.12,manta?.37:.35,.065));return parts;
  }
  if(id==='green-turtle') {
    const parts=[part(sphere(-.1,.08,0,.83,.4,.58),color),part(sphere(-.02,-.17,0,.72,.15,.52),'#c2be82'),part(sphere(.91,.03,0,.3,.22,.21),'#91a87a')];
    const scutes:THREE.BufferGeometry[]=[];
    for(let i=0;i<3;i++)for(const side of [-1,0,1])scutes.push(sphere(-.53+i*.36,.35-Math.abs(side)*.07,side*.31,.2,.055,.17));
    parts.push(part(merge(scutes),'#627d55'));
    for(const side of [-1,1]) {
      parts.push(part(fin([[.5,.27],[.1,1.04],[-.15,1.1],[.04,.43]],.065).rotateX(Math.PI/2).scale(1,1,side), '#91a87a',{motion:side<0?'ray-left':'ray-right',pivot:new THREE.Vector3(.4,-.05,side*.35)}));
      parts.push(part(fin([[-.55,.3],[-1,.65],[-1.02,.38]],.06).rotateX(Math.PI/2).scale(1,1,side), '#81956b'));
    }
    parts.push(eyes(1.06,.09,.17,.045));return parts;
  }
  if(id==='sea-urchin') {
    const spines:THREE.BufferGeometry[]=[];
    for(let i=0;i<62;i++) {
      const y=1-(i+.5)/62*1.7,a=i*2.39996,r=Math.sqrt(1-y*y),normal=new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);
      const g=new THREE.ConeGeometry(.027,.62,4);g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),normal));g.translate(normal.x*.79,.57+normal.y*.64,normal.z*.79);spines.push(g);
    }
    return [part(sphere(0,.55,0,.57,.48,.57),color),part(merge(spines),'#725c9a')];
  }
  if(id==='sea-pig') {
    const limbs:THREE.BufferGeometry[]=[];
    for(const side of [-1,1])for(let i=0;i<5;i++)limbs.push(curve([[-.6+i*.28,.26,side*.25],[-.65+i*.28,.1,side*.48],[-.56+i*.28,.02,side*.56]],.06));
    for(const side of [-1,1])limbs.push(curve([[.43,.55,side*.2],[.58,.87,side*.23],[.63,.92,side*.39]],.045));
    return [part(sphere(0,.4,0,.86,.34,.42),color,{opacity:.9}),part(merge(limbs),'#d7b6c1')];
  }
  if(id==='giant-isopod'||id==='spiny-lobster') {
    const lobster=id==='spiny-lobster',shell:THREE.BufferGeometry[]=[],legs:THREE.BufferGeometry[]=[];
    for(let i=0;i<7;i++)shell.push(sphere(.53-i*.19,.3,0,.16,.28-i*.012,lobster?.27:.5-Math.abs(i-2)*.04));
    for(const side of [-1,1])for(let i=0;i<7;i++)legs.push(curve([[.49-i*.18,.25,side*.23],[.52-i*.19,.15,side*(lobster?.53:.6)],[.6-i*.21,.015,side*.69]],.033));
    for(const side of [-1,1])legs.push(curve([[.64,.35,side*.15],[1.06,.48,side*.35],[lobster?2.1:1.3,.55,side*(lobster?.55:.39)]],.024));
    if(lobster)shell.push(fin([[-.7,.18],[-1.12,.52],[-1.22,0],[-1.12,-.52],[-.7,-.18]],.07).rotateX(Math.PI/2).translate(0,.25,0));
    return [part(merge(shell),color),part(merge(legs),lobster?'#c69374':'#b8b1c2'),eyes(.68,.43,.21,.065)];
  }
  if(id==='seahorse') {
    const spine=curve([[.1,.64,0],[-.25,.42,0],[-.28,-.05,0],[.1,-.52,0],[.12,-.95,0],[-.24,-1.03,0],[-.32,-.8,0],[-.16,-.72,0]],.13,28);
    const bumps=Array.from({length:9},(_,i)=>sphere(-.23+Math.sin(i*.65)*.13,.39-i*.12,0,.13,.045,.17));
    return [part(merge([spine,sphere(.03,.62,0,.27,.2,.18),new THREE.CylinderGeometry(.07,.1,.43,8).rotateZ(-Math.PI/2).translate(.37,.57,0),...bumps]),color),part(fin([[-.32,.15],[-.61,-.03],[-.29,-.32]],.03),'#f1c89a',{opacity:.7,motion:'squid-arms'}),eyes(.13,.7,.15,.055)];
  }
  if(['moray-eel','oarfish','gulper-eel','hadal-snailfish'].includes(id)) {
    const gulper=id==='gulper-eel',oar=id==='oarfish',snail=id==='hadal-snailfish',parts:LargeSpeciesPart[]=[];
    const body=curve([[.52,0,0],[0,0,0],[-.65,-.05,.02],[-1.3,-.1,.09],[-1.9,-.05,.17],[-2.25,.03,.2]],oar?.11:snail?.13:.17,30);
    parts.push(part(body,color,{motion:'swim-tail',pivot:new THREE.Vector3(.4,0,0)}));
    if(gulper) {
      parts.push(part(sphere(.58,.16,0,.56,.13,.32),color),part(sphere(.57,-.24,0,.57,.08,.31),color));
      parts.push(part(new THREE.ConeGeometry(.35,.8,10,1,true).rotateZ(-Math.PI/2).translate(.38,-.04,0),'#482f4a'));
    } else parts.push(part(sphere(.53,0,0,snail?.6:.4,snail?.34:oar?.17:.23,snail?.31:.2),color,{opacity:snail?.86:1}));
    if(id==='moray-eel') {
      parts.push(part(sphere(.79,-.11,0,.18,.045,.15),'#28372f'));
      parts.push(part(sphere(.78,-.15,0,.21,.05,.17),color,{motion:'predator-jaw',pivot:new THREE.Vector3(.6,-.1,0)}));
    }
    if(oar) {
      const crest:THREE.BufferGeometry[]=[];
      for(let i=0;i<15;i++)crest.push(fin([[.59-i*.18,.1],[.59-i*.18,.32],[.48-i*.18,.12]],.02));
      crest.push(curve([[.61,.11,0],[.7,.65,0],[.35,.9,0]],.018));parts.push(part(merge(crest),'#d97d80',{motion:'swim-tail',pivot:new THREE.Vector3(.4,0,0)}));
    }
    if(snail)for(const side of [-1,1])parts.push(part(sphere(.22,-.08,side*.4,.25,.055,.19),'#e2bdcc',{opacity:.7}));
    parts.push(eyes(gulper?.94:.72,gulper?.23:.07,gulper?.26:snail?.26:.18,.06));return parts;
  }
  if(id==='barreleye') {
    return [part(sphere(-.23,-.06,0,.75,.28,.27),color),part(sphere(.47,.14,0,.5,.37,.34),'#addbcc',{opacity:.25}),part(merge([-1,1].map(s=>sphere(.46,.2,s*.14,.08,.2,.075))),'#a7d586'),part(fin([[-.76,0],[-1.19,.32],[-1.08,0],[-1.19,-.32]],.04),'#a1b6bf',{opacity:.65,motion:'swim-tail',pivot:new THREE.Vector3(-.76,0,0)}),eyes(.78,-.045,.15,.035)];
  }
  if(id==='giant-phantom-jelly') {
    const parts=[part(new THREE.SphereGeometry(1,20,12,0,Math.PI*2,0,Math.PI*.55).scale(.88,.55,.88),color,{opacity:.8})];
    for(let i=0;i<4;i++) {
      const a=i*Math.PI/2,vertices:number[]=[],indices:number[]=[];
      for(let j=0;j<=18;j++)for(const side of [-1,1]) {
        const t=j/18,w=.13*(1-t*.65),r=.25+Math.sin(t*6+i)*.13;
        vertices.push(Math.cos(a)*r+Math.sin(a)*side*w,-.1-t*3,Math.sin(a)*r-Math.cos(a)*side*w);
      }
      for(let j=0;j<18;j++){const p=j*2;indices.push(p,p+1,p+2,p+1,p+3,p+2);}
      const ribbon=new THREE.BufferGeometry();ribbon.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));ribbon.setIndex(indices);ribbon.computeVertexNormals();
      parts.push(part(ribbon,color,{motion:'jelly-streamer',phase:i,opacity:.84}));
    }return parts;
  }
  if(id==='dumbo-octopus') {
    const parts=[part(sphere(-.05,.23,0,.48,.64,.43),color)];
    for(const side of [-1,1])parts.push(part(sphere(-.15,.42,side*.59,.3,.09,.29),color,{motion:'dumbo-ear',phase:side,pivot:new THREE.Vector3(-.15,.42,side*.3)}));
    const arms:THREE.BufferGeometry[]=[];
    for(let i=0;i<8;i++){const a=i/8*Math.PI*2;arms.push(curve([[Math.cos(a)*.22,-.05,Math.sin(a)*.22],[Math.cos(a)*.54,-.43,Math.sin(a)*.54],[Math.cos(a+.15)*.64,-.64,Math.sin(a+.15)*.64]],.065));}
    parts.push(part(merge(arms),color,{motion:'squid-arms'}));parts.push(eyes(.33,.13,.28,.09));return parts;
  }
  if(id==='ocean-sunfish') {
    return [part(sphere(.08,0,0,.73,.9,.24),color),part(fin([[-.29,.55],[-.62,1.62],[.1,1.26],[.3,.55]],.06),color,{motion:'sunfish-dorsal',pivot:new THREE.Vector3(0,.55,0)}),part(fin([[-.3,-.55],[-.62,-1.5],[.14,-1.16],[.3,-.55]],.06),color,{motion:'sunfish-anal',pivot:new THREE.Vector3(0,-.55,0)}),part(sphere(-.61,0,0,.13,.63,.13),'#98a9a8'),eyes(.62,.21,.2,.07)];
  }
  if(id==='tripodfish') {
    const legs=merge([curve([[.08,-.16,-.08],[-.05,-.85,-.48],[-.08,-1.25,-.65]],.012),curve([[.08,-.16,.08],[-.05,-.85,.48],[-.08,-1.25,.65]],.012),curve([[-.62,-.08,0],[-1.1,-.72,0],[-1.44,-1.25,0]],.013)]);
    return [part(sphere(0,1.25,0,.74,.19,.16),color),part(legs.translate(0,1.25,0),'#c3b6ad'),part(fin([[-.6,1.25],[-1.1,1.53],[-.94,1.25],[-1.1,1.06]],.03),color),eyes(.49,1.31,.145,.035)];
  }
  return null;
}
