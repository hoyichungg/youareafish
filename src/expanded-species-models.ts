import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LargeSpeciesPart } from './large-species-models';

const sphere=(x:number,y:number,z:number,sx:number,sy:number,sz:number)=>new THREE.SphereGeometry(1,14,10).scale(sx,sy,sz).translate(x,y,z);
const tube=(points:number[][],radius:number,segments=18)=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(p[0],p[1],p[2]))),segments,radius,5,false);
const part=(geometry:THREE.BufferGeometry,color:string,extra:Partial<LargeSpeciesPart>={}):LargeSpeciesPart=>({geometry,color,...extra});
function merge(parts:THREE.BufferGeometry[]):THREE.BufferGeometry {
  const normalized=parts.map(g=>g.index?g.toNonIndexed():g),result=mergeGeometries(normalized,false)!;
  for(const g of new Set([...parts,...normalized]))g.dispose();return result;
}
function fin(points:number[][],thickness=.035):THREE.BufferGeometry {
  const shape=new THREE.Shape();points.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
  return new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false}).translate(0,0,-thickness/2);
}
const eyes=(x:number,y:number,z:number,r=.07):LargeSpeciesPart[]=>[
  part(merge([-1,1].map(s=>sphere(x,y,s*z,r*1.4,r*1.4,r*.6))),'#d6d9c7'),
  part(merge([-1,1].map(s=>sphere(x+.02,y,s*(z+r*.4),r,r,r*.35))),'#18323a'),
];
const forkTail=(color:string,root=-.8,spread=.58):LargeSpeciesPart=>part(fin([[root+.1,0],[root-.72,spread],[root-.48,0],[root-.72,-spread]]),color,{motion:'swim-tail',pivot:new THREE.Vector3(root,0,0)});

/** Additional living animals retain distinct geometry, rather than recolouring the generic fish. */
export function expandedSpeciesParts(id:string,color:string):LargeSpeciesPart[]|null {
  if(id==='yellow-tang'||id==='moorish-idol') {
    const idol=id==='moorish-idol',h=idol?.89:.8,w=.23;
    const parts=[part(sphere(0,0,0,.8,h,w),color),forkTail(idol?'#333c43':'#ecd447',-.7,.55)];
    parts.push(part(fin([[-.65,h*.35],[-.4,h+.13],[.28,h+.08],[.62,h*.35]]),color));
    parts.push(part(fin([[-.62,-h*.25],[-.5,-h-.1],[.25,-h-.09],[.55,-h*.3]]),color));
    parts.push(part(sphere(.76,-.05,0,.27,.11,.11),idol?'#efe9bd':'#eed63e'));
    if(idol) {
      const bands:THREE.BufferGeometry[]=[];
      for(const side of [-1,1])for(const x of [-.42,.32])bands.push(sphere(x,.02,side*.188,.14,h*.82,.055));
      parts.push(part(merge(bands),'#293a43'));
      parts.push(part(merge([-1,1].map(s=>sphere(.01,-.32,s*.22,.24,.22,.035))),'#f1ce54'));
      parts.push(part(tube([[.1,.7,0],[-.12,1.25,0],[-.65,1.65,0],[-1.3,1.85,.04],[-1.74,1.58,.07]],.035),'#eee9d3',{motion:'jelly-streamer',pivot:new THREE.Vector3(.1,.7,0)}));
    } else parts.push(part(merge([-1,1].map(s=>new THREE.ConeGeometry(.035,.25,5).rotateZ(Math.PI/2).translate(-.64,-.03,s*.18))),'#f1f1ce'));
    parts.push(...eyes(.55,.21,.17,.065));return parts;
  }
  if(id==='red-lionfish') {
    const parts=[part(sphere(0,0,0,.95,.48,.37),color),part(sphere(.65,.08,0,.46,.4,.37),'#ad6459'),forkTail('#b67c68',-.8,.5)];
    const bands:THREE.BufferGeometry[]=[],spines:THREE.BufferGeometry[]=[];
    for(const side of [-1,1])for(let i=0;i<7;i++)bands.push(sphere(-.65+i*.23,.015,side*(.29+Math.sin(i*.6)*.04),.045,.4,.05));
    for(let i=0;i<10;i++){const x=-.75+i*.16;spines.push(tube([[x,.3,0],[x-.13,.9+Math.sin(i*.35)*.25,0]],.021));}
    parts.push(part(merge(bands),'#eadcc9'),part(merge(spines),'#d7bda6'));
    for(const side of [-1,1]) {
      const rays:THREE.BufferGeometry[]=[];
      for(let i=0;i<8;i++){const t=i/7;rays.push(tube([[.25,-.1,side*.22],[.55-t*1.55,-.2,side*(.8+Math.sin(t*Math.PI)*.5)],[-.1-t*1.2,-.24,side*(1.05+Math.sin(t*Math.PI)*.5)]],.018));}
      const web=fin([[.38,.22],[.4,1.05],[-.55,1.55],[-1.31,1.05],[-.35,.3]],.018).rotateX(Math.PI/2).scale(1,1,side).translate(0,-.1,0);
      parts.push(part(web,'#b98b79',{opacity:.65,motion:side<0?'ray-left':'ray-right',pivot:new THREE.Vector3(.25,-.1,side*.22)}));
      parts.push(part(merge(rays),'#e6d4bd',{motion:side<0?'ray-left':'ray-right',pivot:new THREE.Vector3(.25,-.1,side*.22)}));
    }
    parts.push(...eyes(.82,.24,.3,.09));return parts;
  }
  if(id==='clown-triggerfish') {
    const parts=[part(sphere(0,.02,0,.96,.64,.3),color),forkTail('#dfd7b6',-.82,.45)];
    parts.push(part(fin([[-.3,.52],[-.08,1.08],[.08,.57]]),'#e7bd50'),part(fin([[-.62,.37],[-.48,.76],[-.1,.6]]),color),part(fin([[-.6,-.38],[-.36,-.76],[.12,-.55]]),color));
    const spots:THREE.BufferGeometry[]=[];
    for(const side of [-1,1])for(let i=0;i<12;i++){const x=-.56+(i%4)*.31,y=-.4+Math.floor(i/4)*.2;spots.push(sphere(x,y,side*.27,.105,.085,.04));}
    parts.push(part(merge(spots),'#ece8d7'),part(sphere(.84,-.06,0,.18,.15,.18),'#edbf44'),...eyes(.48,.3,.25,.075));return parts;
  }
  if(id==='leopard-coral-grouper') {
    const parts=[part(sphere(-.05,0,0,1.12,.59,.44),color),part(sphere(.66,.14,0,.5,.47,.43),color)];
    parts.push(part(fin([[-.85,.35],[-.62,.85],[-.43,.67],[-.22,.84],[.06,.62],[.47,.58]]),color));
    parts.push(part(fin([[-.91,.08],[-1.54,.48],[-1.68,.15],[-1.6,-.45],[-.91,-.12]]),'#b95f49',{motion:'swim-tail',pivot:new THREE.Vector3(-.9,0,0)}));
    const spots:THREE.BufferGeometry[]=[];
    for(const side of [-1,1])for(let i=0;i<30;i++){const x=-.85+(i%6)*.32,y=-.35+Math.floor(i/6)*.17,z=.44*Math.sqrt(Math.max(.1,1-(x/1.25)**2-(y/.65)**2));spots.push(sphere(x,y,side*z,.034,.036,.02));}
    parts.push(part(merge(spots),'#77b8d2'),part(new THREE.TorusGeometry(.2,.045,6,18,Math.PI).rotateY(Math.PI/2).translate(1.07,-.13,0),'#8d483d'),...eyes(.79,.27,.34,.075));return parts;
  }
  if(id==='great-barracuda'||id==='sablefish'||id==='grenadier') {
    const barracuda=id==='great-barracuda',grenadier=id==='grenadier',h=grenadier?.4:barracuda?.25:.34;
    const parts=[part(sphere(grenadier?.3:0,0,0,grenadier?.75:1.2,h,grenadier?.3:.27),color)];
    if(grenadier)parts.push(part(tube([[.1,0,0],[-.6,-.03,0],[-1.45,-.07,.03],[-2.3,-.13,.07]],.11,22),color,{motion:'swim-tail',pivot:new THREE.Vector3(.1,0,0)}));
    else parts.push(forkTail(barracuda?'#7a9299':'#6a7c82',-1.05,barracuda?.43:.4));
    parts.push(part(fin([[-.05,h*.6],[.12,h+.4],[.38,h*.6]]),color));
    parts.push(part(fin([[-1.0,h*.25],[-.76,h+.2],[-.3,h*.6]]),color));
    if(barracuda) {
      parts.push(part(sphere(1.05,-.09,0,.38,.09,.18),'#d9dfd6'));
      const teeth:THREE.BufferGeometry[]=[],marks:THREE.BufferGeometry[]=[];
      for(const side of [-1,1])for(let i=0;i<8;i++){teeth.push(new THREE.ConeGeometry(.018,.075,4).translate(.82+i*.07,-.06,side*.12));marks.push(sphere(-.83+i*.23,.015,side*.26,.035,.16,.02));}
      parts.push(part(merge(teeth),'#ece6d2'),part(merge(marks),'#536d78'));
    } else if(grenadier)parts.push(part(tube([[.65,-.2,0],[.7,-.46,0],[.57,-.56,0]],.014),'#b8aeb0'));
    else parts.push(part(merge([-1,1].map(s=>sphere(.1,-.1,s*.26,.9,.055,.025))),'#a8b5b4'));
    parts.push(...eyes(grenadier?.68:barracuda?.92:.78,.12,grenadier?.25:.22,grenadier?.14:.07));return parts;
  }
  if(id==='giant-trevally'||id==='orange-roughy') {
    const roughy=id==='orange-roughy',h=roughy?.72:.65,w=roughy?.36:.4;
    const parts=[part(sphere(0,0,0,.98,h,w),color),part(sphere(.63,.16,0,.37,h*.7,w*.8),color),forkTail(roughy?'#d58b67':'#7b939b',-.82,roughy?.5:.8)];
    parts.push(part(fin([[-.65,h*.5],[-.38,h+.37],[.15,h*.7],[.48,h*.5]]),color));
    parts.push(part(fin([[-.62,-h*.45],[-.3,-h-.22],[.3,-h*.6]]),color));
    for(const side of [-1,1])parts.push(part(fin([[.4,.15],[-.47,.93],[-.14,.32]],.03).rotateX(Math.PI/2).scale(1,1,side).translate(0,-.05,side*.2),roughy?'#e2a281':'#acbebc',{motion:side<0?'ray-left':'ray-right',pivot:new THREE.Vector3(.3,-.05,side*.3)}));
    parts.push(...eyes(.7,.22,w*.82,roughy?.14:.08));return parts;
  }
  if(id==='reef-squid'||id==='humboldt-squid') {
    const reef=id==='reef-squid',parts=[part(sphere(-.35,0,0,reef?1.22:1.3,reef?.38:.48,reef?.38:.43),color),part(sphere(.6,-.03,0,.36,.29,.34),color)];
    for(const side of [-1,1]) {
      const wing=fin(reef?[[-1.5,0],[-1.12,.7],[-.25,.73],[.55,.25],[.27,0]]:[[-1.6,0],[-1.04,.77],[-.38,.33],[-.57,0]],.035).rotateX(Math.PI/2).scale(1,1,side);
      parts.push(part(wing,reef?'#b9af82':'#ce8b81',{motion:side<0?'ray-left':'ray-right',pivot:new THREE.Vector3(-.5,0,side*.3)}));
    }
    parts.push(part(sphere(-.24,-.12,0,1.02,.29,.33),reef?'#c7c0a0':'#d8b7a4'),...eyes(.66,.04,.29,reef?.14:.17));
    const arms:THREE.BufferGeometry[]=[];
    for(let i=0;i<8;i++){const a=i/8*Math.PI*2;arms.push(tube([[.73,Math.cos(a)*.18,Math.sin(a)*.18],[1.15,Math.cos(a)*.3,Math.sin(a)*.3],[1.7,Math.cos(a)*.32-.1,Math.sin(a+.1)*.3],[1.95,Math.cos(a)*.18-.17,Math.sin(a+.15)*.2]],.033));}
    parts.push(part(merge(arms),color,{motion:'squid-arms',pivot:new THREE.Vector3(.73,0,0)}));
    return parts; // Two feeding tentacles come exclusively from the authoritative dynamic renderer.
  }
  if(id==='chambered-nautilus') {
    const parts=[part(sphere(-.25,.14,0,.73,.77,.37),'#e6ddc7'),part(sphere(.43,.18,0,.38,.34,.27),color)];
    const stripes:THREE.BufferGeometry[]=[],spirals:THREE.BufferGeometry[]=[];
    for(const side of [-1,1]) {
      for(let i=0;i<14;i++){const a=i/14*Math.PI*2;stripes.push(tube([[-.25+Math.cos(a)*.36,.14+Math.sin(a)*.4,side*.33],[-.25+Math.cos(a+.13)*.69,.14+Math.sin(a+.13)*.73,side*.15]],.035));}
      const points=Array.from({length:48},(_,i)=>{const t=i/47,a=t*Math.PI*4.8,r=.04+t*.5;return[-.25+Math.cos(a)*r,.14+Math.sin(a)*r,side*(.37-Math.min(.18,t*.12))];});
      spirals.push(tube(points,.017,48));
    }
    parts.push(part(merge(stripes),'#9c6349'),part(merge(spirals),'#b78c6c'));
    const arms:THREE.BufferGeometry[]=[];
    for(let i=0;i<24;i++){const a=i/24*Math.PI*2;arms.push(tube([[.64,.05+Math.cos(a)*.16,Math.sin(a)*.17],[.94,-.09+Math.cos(a)*.24,Math.sin(a)*.28],[1.15+(i%3)*.08,-.22+Math.cos(a)*.2,Math.sin(a+.13)*.22]],.012));}
    parts.push(part(merge(arms),'#ded2b8',{motion:'squid-arms',pivot:new THREE.Vector3(.64,0,0)}),...eyes(.56,.03,.24,.06));return parts;
  }
  if(id==='japanese-spider-crab') {
    const parts=[part(sphere(0,.4,0,.46,.28,.35),color),part(merge([sphere(.3,.5,.15,.07,.11,.07),sphere(.3,.5,-.15,.07,.11,.07)]),'#cfbca2')];
    for(const side of [-1,1]) {
      const legs:THREE.BufferGeometry[]=[],claws:THREE.BufferGeometry[]=[];
      for(let i=0;i<4;i++){const x=.24-i*.16;legs.push(tube([[x,.4,side*.23],[.65-i*.48,.72,side*.9],[1.13-i*.76,.4,side*1.45],[1.28-i*.86,.025,side*1.76]],.033,18));}
      claws.push(tube([[.29,.37,side*.2],[.8,.55,side*.55],[1.15,.35,side*.62],[1.35,.31,side*.38]],.05));
      claws.push(tube([[1.21,.33,side*.47],[1.48,.38,side*.5],[1.58,.32,side*.39]],.031),tube([[1.3,.31,side*.4],[1.5,.22,side*.35],[1.58,.32,side*.39]],.031));
      parts.push(part(merge(legs),'#d99b78',{motion:'walking-leg',phase:side<0?0:Math.PI,pivot:new THREE.Vector3(0,.3,side*.23)}),part(merge(claws),color));
    }
    parts.push(...eyes(.33,.59,.16,.035));return parts;
  }
  return null;
}
