import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { expandedSpeciesParts } from '../src/expanded-species-models.ts';
import { createShark,DISTINCT_SHARKS } from '../src/shark-shapes.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';
import { getSquidTentaclePose,getSquidTentacleRoots } from '../shared/squid.ts';
import { WORLD,type Food } from '../shared/types.ts';

const additions=['yellow-tang','moorish-idol','red-lionfish','clown-triggerfish','leopard-coral-grouper','great-barracuda','giant-trevally','reef-squid','humboldt-squid','chambered-nautilus','japanese-spider-crab','orange-roughy','sablefish','grenadier'];
function fingerprint(geometries:THREE.BufferGeometry[]):string {
  let signature=2166136261;
  for(const geometry of geometries)for(const coordinate of geometry.getAttribute('position').array){assert.ok(Number.isFinite(coordinate));signature=Math.imul(signature^Math.round(coordinate*10000),16777619);}
  return signature.toString(16);
}
function dispose(group:THREE.Object3D):void {
  const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
  group.traverse(node=>{if(node instanceof THREE.Mesh){geometries.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:[node.material])materials.add(material);}});
  for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();
}

test('fourteen new food species have distinct real geometry rather than a colour-only substitution',()=>{
  const signatures=new Set<string>(),bounds=new Map<string,THREE.Box3>();
  for(const id of additions) {
    const parts=expandedSpeciesParts(id,'#8dafa8');assert.ok(parts?.length,id);
    const geometries=parts.map(part=>part.geometry),signature=fingerprint(geometries);
    assert.equal(signatures.has(signature),false,`${id} needs a distinct shape`);signatures.add(signature);
    const box=new THREE.Box3();for(const geometry of geometries){geometry.computeBoundingBox();box.union(geometry.boundingBox!);}bounds.set(id,box);
    for(const geometry of geometries)geometry.dispose();
  }
  assert.ok(bounds.get('moorish-idol')!.max.y>bounds.get('yellow-tang')!.max.y+.5,'the idol needs its long dorsal streamer');
  assert.ok(bounds.get('red-lionfish')!.max.z>1.3,'lionfish need their broad fan of pectoral rays');
  assert.ok(bounds.get('japanese-spider-crab')!.max.z>1.6,'a small crab shell must stand over long walking legs');
  assert.ok(bounds.get('grenadier')!.min.x<-2,'a grenadier needs its tapering rattail');
});

test('new squid leave the two damaging feeding tentacles to the shared renderer, while nautilus has short arms',()=>{
  for(const id of ['reef-squid','humboldt-squid']) {
    const parts=expandedSpeciesParts(id,'#c29387')!;
    assert.equal(parts.filter(part=>part.motion==='squid-arms').length,1);
    assert.equal(parts.some(part=>part.motion==='squid-tentacle'),false);
    const arms=parts.find(part=>part.motion==='squid-arms')!;arms.geometry.computeBoundingBox();assert.ok(arms.geometry.boundingBox!.max.x<2.1);
    for(const part of parts)part.geometry.dispose();
  }
  const shell=expandedSpeciesParts('chambered-nautilus','#b5967c')!;
  const arms=shell.find(part=>part.motion==='squid-arms')!;arms.geometry.computeBoundingBox();assert.ok(arms.geometry.boundingBox!.max.x<1.5);
  for(const part of shell)part.geometry.dispose();
});

test('six shark rigs retain distinct anatomy inside the swimming envelope supplied to the server',()=>{
  const signatures=new Set<string>();
  for(const id of DISTINCT_SHARKS) {
    const rig=createShark(id,'#78969c'),geometries:THREE.BufferGeometry[]=[];
    rig.group.updateMatrixWorld(true);
    rig.group.traverse(node=>{if(node instanceof THREE.Mesh)geometries.push(node.geometry.clone().applyMatrix4(node.matrixWorld));});
    const signature=fingerprint(geometries);assert.equal(signatures.has(signature),false);signatures.add(signature);
    geometries.forEach(geometry=>geometry.dispose());
    assert.equal(rig.fins.length,2);assert.ok(rig.mouth.position.x>1);
    for(const phase of [0,.8,1.7,3.6]) {
      rig.deform({phase,bodyAmplitude:.12,tailAmplitude:.5,finAngle:.12,turn:Math.sin(phase)});
      rig.group.traverse(node=>{if(node instanceof THREE.Mesh)node.geometry.computeBoundingBox();});
      rig.group.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(rig.group);
      assert.ok(box.min.y>-.9&&box.max.y<1.3,`${id} vertical envelope`);
      assert.ok(box.min.x>-2.25&&box.max.x<2,`${id} longitudinal envelope`);
      assert.ok(box.min.z>-1.65&&box.max.z<1.65,`${id} lateral envelope`);
    }
    const gills:THREE.Mesh[]=[];rig.group.traverse(node=>{if(node instanceof THREE.Mesh&&node.name.startsWith('gill-'))gills.push(node);});
    assert.equal(gills.length,id==='bluntnose-sixgill-shark'?12:10,'the sixgill has six visible slits on each side');
    assert.ok(gills.every(mesh=>mesh.geometry.type!=='BoxGeometry'),'gill slits follow curved skin, rather than detached bars');
    dispose(rig.group);
  }
});

test('the two newly added squid attach exactly one pair of dynamic clubs at the authoritative attack tips',()=>{
  for(const species of ['reef-squid','humboldt-squid','chambered-nautilus']) {
    const group=new THREE.Group(),renderer=new MarineSpeciesRenderer(group);
    const food:Food={id:species,species,kind:'squid',x:14000,y:10500,depth:1700,size:45,value:10,angle:.4,pitch:0,hp:90,maxHp:90};
    if(species!=='chambered-nautilus') {
      const roots=getSquidTentacleRoots(food);
      food.tentacleAttack={phase:'extending',elapsed:.15,targetId:'fish',origin:roots[0],roots,target:{x:14280,y:10560,depth:1720},hit:false};
    }
    renderer.update([food],1,.05);
    const tentacles=group.getObjectByName(`feeding-tentacles:${food.id}`);
    if(species==='chambered-nautilus')assert.equal(tentacles,undefined,'a nautilus never inherits squid feeding tentacles');
    else {
      assert.ok(tentacles);assert.equal(tentacles.children.filter(node=>node.name.startsWith('club-')).length,2);
      const pose=getSquidTentaclePose(food);
      for(let i=0;i<2;i++) {
        const club=tentacles.getObjectByName(`club-${i}`)!;
        assert.ok(club.position.distanceTo(new THREE.Vector3(pose[i].tip.x-WORLD.width/2,700-pose[i].tip.depth!,pose[i].tip.y-WORLD.height/2))<1e-6);
      }
    }
    renderer.clear();renderer.dispose();dispose(group);
  }
});
