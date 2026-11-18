import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createShark } from './shark-shapes';

export type PlayableFishRig = {
  group: THREE.Group; tail: THREE.Group; fins: THREE.Group[]; angle: number;
  mouth: THREE.Mesh; body: THREE.Mesh;
};

/** All silhouettes share the same nose and swimming envelope used by fishing and the seabed. */
export function createPlayableFish(species: string, accent: string): PlayableFishRig {
  if (species === 'reef-shark') return createShark(species, accent, { playable: true });
  const pike = species === 'barracuda';
  const mackerel = species === 'mackerel', grouper = species === 'grouper';
  const group = new THREE.Group(); group.name = `playable-${species}`;
  const natural = pike ? '#a6bdad' : mackerel ? '#478c9b' : grouper ? '#9f9475' : '#9cae91';
  const tone = new THREE.Color(natural).lerp(new THREE.Color(accent), .23);
  const material = (color: THREE.ColorRepresentation, roughness = .52) => new THREE.MeshStandardMaterial({ color, roughness, metalness: mackerel || pike ? .16 : .02 });
  const main = material(tone), pale = material(new THREE.Color(natural).lerp(new THREE.Color('#eff0d9'), .6));
  const dark = material(new THREE.Color(natural).multiplyScalar(.48)), trim = material(accent);
  const sphere = new THREE.SphereGeometry(1, 20, 12);
  const mesh = (geometry: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const node = new THREE.Mesh(geometry, mat); node.position.set(x, y, z); parent.add(node); return node;
  };
  const fin = (points: number[][], mat: THREE.Material, parent: THREE.Object3D, thickness = .055) => {
    const shape = new THREE.Shape(); points.forEach(([x,y], i) => i ? shape.lineTo(x,y) : shape.moveTo(x,y)); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false }).translate(0,0,-thickness/2);
    return mesh(geo,mat,parent);
  };
  const height = grouper ? .77 : pike ? .34 : mackerel ? .47 : .63;
  const width = grouper ? .59 : pike ? .32 : mackerel ? .37 : .48;
  const body = mesh(sphere,main,group);
  body.scale.set(1.12,height,width); body.userData.restScale = body.scale.clone();
  const belly = mesh(sphere,pale,group,.05,-height*.25,0); belly.scale.set(.94,height*.65,width*.93);
  if (pike) {
    const snout = mesh(sphere,main,group,.77,.01,0); snout.scale.set(.37,height*.53,width*.65);
  }
  if (grouper) {
    const forehead = mesh(sphere,main,group,.58,.24,0); forehead.scale.set(.47,.5,.48);
  }
  const tail = new THREE.Group(); tail.position.x = -1; group.add(tail);
  if (grouper) {
    fin([[.12,0],[-.71,.55],[-.91,.3],[-.96,-.15],[-.72,-.54]],dark,tail);
    fin([[0,0],[-.66,.42],[-.82,.15],[-.68,-.39]],trim,tail,.06);
  } else {
    fin([[.1,0],[-.81,.7],[-.55,.03],[-.81,-.67]],dark,tail);
    fin([[.05,0],[-.66,.49],[-.46,0],[-.66,-.45]],main,tail,.06);
  }
  if (pike || mackerel) {
    fin([[-.06,height*.7],[.2,height+.34],[.48,height*.62]],dark,group);
    fin([[-.86,height*.35],[-.62,height*.9],[-.34,height*.62]],trim,group);
  } else {
    fin([[-.82,height*.58],[-.62,height+.27],[-.48,height+.08],[-.31,height+.31],[-.15,height+.14],[.05,height+.29],[.38,height*.8]],dark,group);
  }
  const fins: THREE.Group[] = [];
  for (const side of [-1,1]) {
    const pivot = new THREE.Group(); pivot.position.set(.1,-height*.25,side*width*.85);
    const blade = fin([[.22,.08],[-.48,-.4],[-.41,.11]],pale,pivot);
    blade.rotation.y = side * .7; group.add(pivot); fins.push(pivot);
    const eyeX = pike ? .88 : .73, eyeY = height*.31, eyeZ = side * width*.79;
    const eye = mesh(sphere,material('#eee6b8'),group,eyeX,eyeY,eyeZ); eye.scale.set(.12,.13,.075);
    const iris = mesh(sphere,material('#142a2c',.17),group,eyeX+.022,eyeY,eyeZ+side*.054); iris.scale.set(.065,.078,.038);
  }
  // Decorative markings use one merged mesh rather than one draw call per spot.
  const marks: THREE.BufferGeometry[] = [];
  for (const side of [-1,1]) {
    if (mackerel) for (let i=0;i<9;i++) {
      const x = -.72+i*.16, taper = Math.sqrt(Math.max(.12,1-x*x));
      marks.push(new THREE.BoxGeometry(.034,.19,.018).rotateZ(-.28).translate(x,height*.46,side*width*taper*.87));
    }
    if (grouper) for (let i=0;i<18;i++) {
      const x = -.81+(i%6)*.28, y = -.27+Math.floor(i/6)*.27;
      const z = width*Math.sqrt(Math.max(.08,1-(x/1.12)**2-(y/height)**2));
      marks.push(new THREE.SphereGeometry(.055+(i%3)*.012,6,4).scale(1,1,.22).translate(x,y,side*z));
    }
    if (pike) for(let i=0;i<6;i++) marks.push(new THREE.BoxGeometry(.052,.19,.015).rotateZ(.25).translate(-.67+i*.24,.06,side*width*.95));
  }
  if(marks.length) { const merged=mergeGeometries(marks,false)!; marks.forEach(g=>g.dispose());mesh(merged,dark,group); }
  const mouth = mesh(new THREE.TorusGeometry(grouper?.15:pike?.058:.075,.018,6,16,Math.PI),dark,group,1.105,-height*.17,.01);
  mouth.rotation.set(0,Math.PI/2,Math.PI); mouth.userData.restX=1.105;
  return {group,tail,fins,angle:0,mouth,body};
}
