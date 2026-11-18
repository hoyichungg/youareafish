import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createShark,DISTINCT_SHARKS } from '../src/shark-shapes.ts';

const species=['shark',...DISTINCT_SHARKS,'reef-shark','whale-shark'];
const mesh=(rig:ReturnType<typeof createShark>,name:string)=>{const node=rig.group.getObjectByName(name);assert.ok(node instanceof THREE.Mesh,name);return node;};
const bounds=(node:THREE.Mesh)=>{node.geometry.computeBoundingBox();return node.geometry.boundingBox!;};
function dispose(rig:ReturnType<typeof createShark>):void {const geometry=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();rig.group.traverse(node=>{if(node instanceof THREE.Mesh){geometry.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:[node.material])materials.add(material);}});for(const item of geometry)item.dispose();for(const item of materials)item.dispose();}

test('all nine shark forms have a continuous tapered mesh and anatomically placed fins',()=>{
  for(const id of species) {
    const rig=createShark(id,'#78959e',{playable:id==='reef-shark'}),body=mesh(rig,'continuous-body');
    assert.equal(body.geometry.type,'BufferGeometry');assert.ok(body.geometry.index);assert.ok(body.geometry.getAttribute('position').count>2000);
    for(const fin of ['pectoral-left','pectoral-right','pelvic-left','pelvic-right','anal-fin','dorsal-first','caudal-upper'])assert.ok(mesh(rig,fin).geometry.getAttribute('position').count>100);
    assert.equal(!!rig.group.getObjectByName('dorsal-second'),id!=='bluntnose-sixgill-shark');
    assert.equal(!!rig.group.getObjectByName('caudal-lower'),id!=='goblin-shark');
    assert.ok(rig.mouth.position.y<0,'the mouth belongs below the snout');
    if(id==='reef-shark')assert.equal(rig.mouth.position.x,1.105);
    if(id==='blue-shark') {
      const dorsal=bounds(mesh(rig,'dorsal-first')).getCenter(new THREE.Vector3()).x;
      const pelvis=bounds(mesh(rig,'pelvic-left')).getCenter(new THREE.Vector3()).x;
      const pectoral=bounds(mesh(rig,'pectoral-left')).getCenter(new THREE.Vector3()).x;
      assert.ok(Math.abs(dorsal-pelvis)<Math.abs(dorsal-pectoral),'the blue shark first dorsal sits farther back');
    }
    dispose(rig);
  }
});

test('blunt snouts, a thin scalloped hammer and a crescent mako tail remain geometrically distinct',()=>{
  const widthAtNose=(id:string)=>{const rig=createShark(id,'#78959e'),p=rig.body.geometry.getAttribute('position');let width=0;for(let i=0;i<p.count;i++)if(p.getX(i)>1.15&&p.getX(i)<1.35)width=Math.max(width,Math.abs(p.getZ(i)));dispose(rig);return width;};
  assert.ok(widthAtNose('tiger-shark')>widthAtNose('blue-shark')*1.5);
  assert.ok(widthAtNose('bluntnose-sixgill-shark')>widthAtNose('blue-shark')*1.5);
  const hammer=createShark('scalloped-hammerhead','#78959e'),head=bounds(mesh(hammer,'scalloped-cephalofoil'));
  assert.ok(head.max.z-head.min.z>2);assert.ok(head.max.y-head.min.y<.2);assert.ok(head.max.x-head.min.x<.65);dispose(hammer);
  const mako=createShark('shortfin-mako','#78959e'),upper=mesh(mako,'caudal-upper'),p=upper.geometry.getAttribute('position');
  let rootBack=Infinity,middleBack=Infinity,tipBack=Infinity;
  for(let i=0;i<p.count;i++){const y=p.getY(i),x=p.getX(i);if(y<.001)rootBack=Math.min(rootBack,x);if(y>.42&&y<.46)middleBack=Math.min(middleBack,x);if(y>.879)tipBack=Math.min(tipBack,x);}
  assert.ok(middleBack>(rootBack+tipBack)/2+.1,'the trailing edge must curve forward into the crescent instead of remaining a triangle');
  const lower=bounds(mesh(mako,'caudal-lower'));assert.ok(-lower.min.y>.7);dispose(mako);
});

test('countershading is a smooth skin gradient, reef tips are dark, and whale ridges share the skin material',()=>{
  const rig=createShark('reef-shark','#8caeb5',{playable:true}),p=rig.body.geometry.getAttribute('position'),color=rig.body.geometry.getAttribute('color');
  let top=0,bottom=0,nt=0,nb=0;
  for(let i=0;i<p.count;i++){const light=color.getX(i)+color.getY(i)+color.getZ(i);if(Math.abs(p.getX(i))<.2){if(p.getY(i)>.2){top+=light;nt++;}if(p.getY(i)<-.2){bottom+=light;nb++;}}}
  assert.ok(bottom/nb>top/nt*1.8);
  const flank=Array.from({length:21},(_,i)=>color.getX(i)+color.getY(i)+color.getZ(i)),contrast=flank.at(-1)!-flank[0];
  for(let i=1;i<flank.length;i++)assert.ok(flank[i]>=flank[i-1]&&flank[i]-flank[i-1]<contrast*.35,'the continuous flank blends to its belly without a hard colour seam');
  const dorsal=mesh(rig,'dorsal-first'),dp=dorsal.geometry.getAttribute('position'),dc=dorsal.geometry.getAttribute('color');let tip=0,base=0,nTip=0,nBase=0;
  for(let i=0;i<dp.count;i++){const light=dc.getX(i)+dc.getY(i)+dc.getZ(i);if(dp.getY(i)>.68){tip+=light;nTip++;}if(dp.getY(i)<.4){base+=light;nBase++;}}
  assert.ok(tip/nTip<base/nBase*.3,'black fin tips remain substantial and visible');dispose(rig);
  const whale=createShark('whale-shark','#78959e'),ridge=mesh(whale,'longitudinal-skin-ridges');assert.equal(ridge.material,whale.body.material);assert.ok(ridge.geometry.getAttribute('color'));assert.ok(mesh(whale,'skin-spots'));dispose(whale);
});

test('unchanged jaw and swimming poses do not upload or deform the rig again',()=>{
  const rig=createShark('shark','#78959e'),p=rig.body.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pose={phase:1,bodyAmplitude:.08,tailAmplitude:.3,finAngle:.03,turn:.2};rig.deform(pose);
  const version=p.version;rig.deform({...pose});rig.setJawPose(0);assert.equal(p.version,version);
  rig.setJawPose(.4);const openVersion=p.version;assert.ok(openVersion>version);rig.setJawPose(.4);rig.deform(pose);assert.equal(p.version,openVersion);
  assert.deepEqual(rig.body.scale.toArray(),[1,1,1]);assert.deepEqual(rig.mouth.scale.toArray(),[1,1,1]);dispose(rig);
});
