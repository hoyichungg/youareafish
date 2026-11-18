import * as THREE from 'three';

export type SharkSection = readonly [x:number, height:number, width:number, centerY?:number];
const clamp=(v:number,min=0,max=1)=>Math.max(min,Math.min(max,v));
export const smooth=(v:number)=>{const t=clamp(v);return t*t*(3-2*t);};
const cubic=(a:number,b:number,c:number,d:number,t:number)=>.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t);

export function sharkSectionAt(sections:readonly SharkSection[],x:number):{height:number;width:number;centerY:number} {
  let i=0;while(i<sections.length-2&&x>sections[i+1][0])i++;
  const t=clamp((x-sections[i][0])/(sections[i+1][0]-sections[i][0]));
  const value=(column:1|2|3)=>cubic(sections[Math.max(0,i-1)][column]??0,sections[i][column]??0,sections[i+1][column]??0,sections[Math.min(sections.length-1,i+2)][column]??0,t);
  return {height:Math.max(.002,value(1)),width:Math.max(.002,value(2)),centerY:value(3)};
}

export function sharkSkinColor(back:THREE.Color,vertical:number,x=0,tiger=false):THREE.Color {
  const flank=back.clone().lerp(new THREE.Color('#a4b4b5'),.17);
  const color=vertical<.05?flank.lerp(new THREE.Color('#e4e7de'),smooth((.05-vertical)/.7)):flank.lerp(back,smooth(vertical));
  if(tiger&&vertical>-.05&&x>-.95&&x<.7) {
    const stripe=Math.exp(-(Math.sin((x+vertical*vertical*.14)*17)**2)/.055);
    color.lerp(back.clone().multiplyScalar(.53),stripe*.52*smooth((vertical+.05)*4));
  }
  return color;
}

/** A closed, continuously tapered body. Every cross section joins its neighbours. */
export function sharkBodyGeometry(sections:readonly SharkSection[],back:THREE.Color,tiger=false):THREE.BufferGeometry {
  const longitudinal=60,radial=40,vertices:number[]=[],colors:number[]=[],indices:number[]=[];
  const start=sections[0][0],end=sections.at(-1)![0];
  for(let ring=0;ring<=longitudinal;ring++) {
    const x=start+(end-start)*ring/longitudinal,section=sharkSectionAt(sections,x);
    for(let j=0;j<=radial;j++) {
      const theta=j/radial*Math.PI*2,c=Math.cos(theta),s=Math.sin(theta);
      vertices.push(x,section.centerY+c*section.height,s*section.width);
      colors.push(...sharkSkinColor(back,c,x,tiger).toArray());
      if(ring<longitudinal&&j<radial){const a=ring*(radial+1)+j,b=a+radial+1;indices.push(a,a+1,b,b,a+1,b+1);}
    }
  }
  for(const [ring,normal] of [[0,-1],[longitudinal,1]] as const) {
    const x=ring===0?start:end,center=vertices.length/3,section=sharkSectionAt(sections,x);vertices.push(x,section.centerY,0);colors.push(...back.toArray());
    for(let j=0;j<radial;j++){const a=ring*(radial+1)+j;if(normal<0)indices.push(center,a+1,a);else indices.push(center,a,a+1);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
}

export type SharkFin = {x:number;y:number;z?:number;span:number;chord:number;sweep:number;side?:number;vertical?:boolean;round?:boolean;blackTip?:boolean;arc?:number};
/** A curved hydrofoil with rounded leading edge, thin trailing edge and a tapered tip. */
export function sharkFinGeometry(fin:SharkFin,back:THREE.Color):THREE.BufferGeometry {
  const spanSteps=14,chordSteps=10,vertices:number[]=[],colors:number[]=[],indices:number[]=[];
  const side=fin.side??1;
  for(let face=0;face<2;face++)for(let row=0;row<=spanSteps;row++)for(let col=0;col<=chordSteps;col++) {
    const t=row/spanSteps,u=col/chordSteps;
    const taper=fin.round?Math.sqrt(Math.max(0,1-t*t)):Math.pow(1-t,.78);
    const chord=fin.chord*taper,leading=fin.x+chord*.42-fin.sweep*t+(fin.arc??.085)*Math.sin(Math.PI*t);
    const x=leading-chord*u,thickness=Math.sin(Math.PI*u)*Math.sqrt(1-t)*.026*(face===0?1:-1);
    const camber=Math.sin(Math.PI*u)*Math.sin(Math.PI*t)*.018;
    if(fin.vertical)vertices.push(x,fin.y+fin.span*t,(fin.z??0)+thickness+camber);
    else vertices.push(x,fin.y+thickness+camber,(fin.z??0)+side*fin.span*t);
    const shade=fin.vertical?back.clone():sharkSkinColor(back,face===0?.5:-.85);
    if(fin.blackTip)shade.lerp(new THREE.Color('#14282e'),smooth((t-.55)/.3)*.97);
    colors.push(...shade.toArray());
    if(row<spanSteps&&col<chordSteps){const a=face*(spanSteps+1)*(chordSteps+1)+row*(chordSteps+1)+col,b=a+chordSteps+1;const positive=(fin.vertical?fin.span>0:side<0)===(face===0);if(positive)indices.push(a,b,a+1,a+1,b,b+1);else indices.push(a,a+1,b,a+1,b+1,b);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
}

/** Rounded cephalofoil with a curved front edge and shallow scallops, not a rectangular T. */
export function hammerheadGeometry(back:THREE.Color):THREE.BufferGeometry {
  const vertices:number[]=[],colors:number[]=[],indices:number[]=[],spanSteps=38,chordSteps=14;
  for(let face=0;face<2;face++)for(let row=0;row<=spanSteps;row++)for(let col=0;col<=chordSteps;col++) {
    const z=(row/spanSteps*2-1)*1.08,s=Math.abs(z)/1.08,u=col/chordSteps;
    const front=1.23+.15*Math.sin(s*Math.PI)-.065*Math.exp(-((s/.13)**2))-.045*Math.exp(-(((s-.68)/.1)**2));
    const rear=.78+.32*s*s,roundness=Math.sqrt(Math.max(0,1-s*s));
    const x=rear+(front-rear)*u,y=.015+Math.sin(Math.PI*u)*roundness*.095*(face===0?1:-1);
    vertices.push(x,y,z);colors.push(...sharkSkinColor(back,face===0?.4:-.7).toArray());
    if(row<spanSteps&&col<chordSteps){const a=face*(spanSteps+1)*(chordSteps+1)+row*(chordSteps+1)+col,b=a+chordSteps+1;if(face===0)indices.push(a,a+1,b,b,a+1,b+1);else indices.push(a,b,a+1,b,b+1,a+1);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.setIndex(indices);geometry.computeVertexNormals();return geometry;
}
