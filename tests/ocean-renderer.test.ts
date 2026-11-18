import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SPECIES, seafloorDepth } from '../shared/ecology.ts';
import { WORLD, type Food, type Player } from '../shared/types.ts';
import { createOceanTerrain } from '../src/ocean-terrain.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import { nearbyHint } from '../src/nearby-hint.ts';

function dispose(group:THREE.Object3D):void {
  const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
  group.traverse(object=>{if(object instanceof THREE.Mesh){geometries.add(object.geometry);for(const material of Array.isArray(object.material)?object.material:[object.material])materials.add(material);if(object instanceof THREE.InstancedMesh)object.dispose();}});
  for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();
}

test('every living food species has finite visible geometry and distant instances are removed',()=>{
  const scene=new THREE.Group(),renderer=new MarineSpeciesRenderer(scene);
  const visibleMeshes=()=>{
    const meshes:THREE.Mesh[]=[];
    scene.updateMatrixWorld(true);
    scene.traverseVisible(object=>{if(object instanceof THREE.Mesh&&(!(object instanceof THREE.InstancedMesh)||object.count>0))meshes.push(object);});
    return meshes;
  };
  for(const species of SPECIES.filter(species=>!species.predator)) {
    const food:Food={id:species.id,species:species.id,kind:species.kind,x:WORLD.width/2,y:WORLD.height/2,depth:700,size:30,value:1,angle:.3,pitch:.2};
    renderer.update([food],1,.05);
    const visible=visibleMeshes();
    assert.ok(visible.length>0,`${species.id} needs its own rendered batch`);
    for(const object of visible) {
      const positions=object.geometry.getAttribute('position');assert.ok(positions.count>0);
      for(const coordinate of positions.array)assert.ok(Number.isFinite(coordinate),`${species.id} geometry must be finite`);
      if(object instanceof THREE.InstancedMesh) {
        for(let index=0;index<object.count;index++) {
          const matrix=new THREE.Matrix4();object.getMatrixAt(index,matrix);
          assert.ok(matrix.elements.every(Number.isFinite));
        }
      } else assert.ok(object.matrixWorld.elements.every(Number.isFinite),'continuous rigs use their actual world matrices');
    }
  }
  renderer.update([],1.05,.05);
  assert.equal(visibleMeshes().length,0,'neither instanced nor continuous rigs survive an empty snapshot');
  const whale:Food={id:'whale',species:'blue-whale',kind:'whale',x:WORLD.width-100,y:WORLD.height-100,depth:500,size:350,value:50};
  renderer.update([whale],2,.05,new THREE.Vector3(-WORLD.width/2,0,-WORLD.height/2));
  assert.equal(renderer.getPosition(whale.id),undefined,'far animals must not allocate visible poses');
  dispose(scene);
});

test('breathing animals retain the authoritative pitch in their main body transform',()=>{
  const group=new THREE.Group(),renderer=new MarineSpeciesRenderer(group);
  const whale:Food={id:'blue',species:'blue-whale',kind:'whale',x:WORLD.width/2,y:WORLD.height/2,depth:700,size:350,value:50,angle:0,pitch:.6};
  renderer.update([whale],1,.05);
  const body=group.children.find((object):object is THREE.InstancedMesh=>object instanceof THREE.InstancedMesh&&object.count>0)!;
  const matrix=new THREE.Matrix4();body.getMatrixAt(0,matrix);
  const forward=new THREE.Vector3(1,0,0).transformDirection(matrix);
  assert.ok(forward.y>.55,'an ascending whale must face upward rather than move vertically while horizontal');
  dispose(group);
});

test('bottom dwellers rest above their terrain anchor through their animated poses',()=>{
  const group=new THREE.Group(),renderer=new MarineSpeciesRenderer(group),point=new THREE.Vector3(),matrix=new THREE.Matrix4();
  const x=WORLD.width/2,y=WORLD.height/2,floor=700-seafloorDepth(x,y);
  for(const species of SPECIES.filter(species=>species.benthic&&!species.predator))for(const time of [0,.45,1.1,2.3]) {
    renderer.update([{id:species.id,species:species.id,kind:species.kind,x,y,depth:700-floor,size:30,value:1,angle:0}],time,.05);
    for(const object of group.children)if(object instanceof THREE.InstancedMesh&&object.count>0) {
      object.getMatrixAt(0,matrix);const positions=object.geometry.getAttribute('position');
      for(let i=0;i<positions.count;i++) {
        point.fromBufferAttribute(positions,i).applyMatrix4(matrix);
        assert.ok(point.y>=floor-.06,`${species.id} must not sink through its floor anchor (${point.y-floor})`);
      }
    }
  }
  dispose(group);
});

test('tiled terrain covers the expanded world and agrees with authoritative depths at its vertices',()=>{
  const tiles=createOceanTerrain(),bounds=new THREE.Box3(),point=new THREE.Vector3();
  for(const tile of tiles) {
    tile.updateMatrixWorld();bounds.expandByObject(tile);
    const positions=tile.geometry.getAttribute('position');
    for(let i=0;i<positions.count;i+=79) {
      point.fromBufferAttribute(positions,i).applyMatrix4(tile.matrixWorld);
      assert.ok(Math.abs(point.y-(700-seafloorDepth(point.x+WORLD.width/2,point.z+WORLD.height/2)))<.002);
    }
  }
  assert.ok(bounds.min.x<-WORLD.width/2&&bounds.max.x>WORLD.width/2);
  assert.ok(bounds.min.z<-WORLD.height/2&&bounds.max.z>WORLD.height/2);
  assert.ok(bounds.min.y<-8100,'the eastern trench must have rendered seafloor');
  const group=new THREE.Group();group.add(...tiles);dispose(group);
});

test('a whale whose surface is nearby can be selected without swimming inside its body',()=>{
  const player={id:'player',alive:true,x:15000,y:10500,depth:800,size:16,angle:0,pitch:0,stage:0,food:0} as Player;
  const whale:Food={id:'whale',kind:'whale',species:'blue-whale',x:player.x+420,y:player.y,depth:800,size:350,value:50,hp:1500,maxHp:1500};
  const state={foods:[whale],predators:[]},input={x:0,y:0,dive:0,boost:false,bite:false,heading:{x:1,y:0,depth:0}};
  const hunt=new HuntAssist().update(player,state,input,{held:false,heldSeconds:0,cancelled:false},.05);
  assert.equal(hunt.view.targetId,whale.id);
  assert.equal(nearbyHint(player,state)?.targetId,whale.id);
});
