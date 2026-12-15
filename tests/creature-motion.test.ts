import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CreatureMotionTracker,creatureHitStrength } from '../src/creature-motion.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';
import { WORLD,type Food } from '../shared/types.ts';

test('fin propulsion follows measured 3D travel, not the fleeing label or render rate',()=>{
  const measure=(speed:number,frames:number)=>{
    const tracker=new CreatureMotionTracker(),food={id:'creature',x:1000,y:1000,depth:400,size:90};
    let motion=tracker.update(food,0,0);
    for(let snapshot=1;snapshot<=20;snapshot++) {
      food.depth+=speed*.1;
      for(let frame=0;frame<frames;frame++)motion=tracker.update(food,snapshot*.1,.1/frames);
    }
    return motion;
  };
  const slow=measure(45,6),fast=measure(240,6),fast20Hz=measure(240,2),still=measure(0,6);
  assert.ok(fast.speed>slow.speed*4);assert.ok(fast.phase>slow.phase);assert.ok(slow.phase>still.phase);
  assert.ok(Math.abs(fast.speed-fast20Hz.speed)<1e-8,'render frequency must not alter measured travel');
  assert.ok(Math.abs(fast.phase-fast20Hz.phase)<.12,'fin cadence remains similar across render rates');
});

test('motion phase stays continuous through speed changes, stale snapshots and teleports',()=>{
  const tracker=new CreatureMotionTracker(),food={id:'fish',x:1000,y:1000,depth:400,size:90};
  tracker.update(food,0,0);
  food.x+=24;const moving=tracker.update(food,.1,.1);
  food.x+=4;const changed=tracker.update(food,.2,0);
  assert.equal(changed.phase,moving.phase,'a newly received speed must not reset the fin stroke');
  let stopped=changed;for(let i=0;i<30;i++)stopped=tracker.update(food,.2,.05);
  assert.ok(stopped.speed<.05,'stale snapshots ease back to idle motion');
  food.x+=5000;const teleported=tracker.update(food,.3,.05);assert.ok(teleported.speed<.05);
  tracker.retain(new Set());assert.equal(tracker.update(food,.4,0).speed,0);
});

test('sunfish uses synchronized dorsal and anal strokes while its body and clavus stay stable',()=>{
  const group=new THREE.Group(),renderer=new MarineSpeciesRenderer(group);
  const food:Food={id:'sunfish',species:'ocean-sunfish',kind:'fish',x:WORLD.width/2,y:WORLD.height/2,depth:700,size:70,value:1,angle:0};
  renderer.update([food],1,.05,undefined,0,1);
  const visible=group.children.filter((node):node is THREE.InstancedMesh=>node instanceof THREE.InstancedMesh&&node.count>0);
  assert.equal(visible.length,5);
  const matrices=visible.map(mesh=>{const matrix=new THREE.Matrix4();mesh.getMatrixAt(0,matrix);return matrix;});
  const top=new THREE.Euler().setFromRotationMatrix(matrices[1].clone().scale(new THREE.Vector3(1/70,1/70,1/70)));
  const bottom=new THREE.Euler().setFromRotationMatrix(matrices[2].clone().scale(new THREE.Vector3(1/70,1/70,1/70)));
  assert.ok(Math.abs(top.x)>.01);assert.ok(Math.abs(top.x+bottom.x)<1e-7,'opposite fin roots move their tips in the same lateral stroke');
  for(const index of [0,3])assert.deepEqual(new THREE.Vector3(1,0,0).transformDirection(matrices[index]).toArray(),[1,0,0]);
  food.behavior={state:'fleeing',remaining:2,targetId:'player'};
  renderer.update([food],1,0,undefined,0,1);
  for(let i=0;i<visible.length;i++){const matrix=new THREE.Matrix4();visible[i].getMatrixAt(0,matrix);assert.ok(matrix.elements.every((value,index)=>Math.abs(value-matrices[i].elements[index])<1e-7),'a fleeing label alone cannot fake thrust or displacement');}
  renderer.clear();renderer.dispose();
  for(const node of group.children)if(node instanceof THREE.Mesh){node.geometry.dispose();for(const material of Array.isArray(node.material)?node.material:[node.material])material.dispose();}
});

test('hit feedback fades once from an authoritative hit, including time zero',()=>{
  assert.equal(creatureHitStrength(undefined,0),0);assert.equal(creatureHitStrength(2,1),0);
  assert.ok(creatureHitStrength(0,0)>creatureHitStrength(0,.12));assert.equal(creatureHitStrength(0,.24),0);
});

test('schoolmates beat independently even during a stationary snapshot, with a faster sweep during travel', () => {
  function strokes(speed: number) {
    const scene = new THREE.Group(), renderer = new MarineSpeciesRenderer(scene);
    const fish: Food[] = ['f12', 'f21'].map(id => ({
      id, kind: 'fish', species: 'anchovy', x: WORLD.width / 2, y: WORLD.height / 2, depth: 700, size: 12, value: 3,
    }));
    renderer.update(fish, 0, 0);
    const parts = scene.children.filter((p): p is THREE.InstancedMesh => p instanceof THREE.InstancedMesh && p.count > 0);
    assert.equal(parts.length, 5, 'same five shared meshes for both anchovies');
    const tip = new THREE.Vector3(), body = new THREE.Matrix4(), tail = new THREE.Matrix4();
    const offsets: number[] = [];
    let separated = 0;
    for (let frame = 0; frame < 120; frame++) {
      for (const f of fish) f.x += speed / 60;
      renderer.update(fish, frame / 60, 1 / 60);
      parts[0].getMatrixAt(0, body);
      parts[1].getMatrixAt(0, tail);
      const relative = body.invert().multiply(tail);
      offsets.push(tip.set(-1.66, .64, 0).applyMatrix4(relative).z);
      assert.ok(tip.set(-.8, 0, 0).applyMatrix4(relative).distanceTo(new THREE.Vector3(-.8, 0, 0)) < .00001, 'tail stays anchored');
      separated = Math.max(separated, Math.abs(renderer.getMatrix('f12')!.elements[13] - renderer.getMatrix('f21')!.elements[13]));
    }
    assert.ok(separated > .5, 'fish should not bob in sync');
    renderer.dispose();
    return Math.max(...offsets) - Math.min(...offsets);
  }
  const idle = strokes(0);
  assert.ok(idle > .35);
  assert.ok(strokes(125) > idle * 1.65);
});

test('prawn abdomen flexes independently of its head without adding a fourth mesh', () => {
  const scene = new THREE.Group(), renderer = new MarineSpeciesRenderer(scene);
  const prawn: Food = { id: 'p', kind: 'shrimp', species: 'prawn', x: WORLD.width / 2, y: WORLD.height / 2, depth: 700, size: 10, value: 2 };
  const heights: number[] = [];
  for (let i = 0; i < 50; i++) {
    renderer.update([prawn], i / 25, .04);
    const parts = scene.children.filter((p): p is THREE.InstancedMesh => p instanceof THREE.InstancedMesh && p.count > 0);
    assert.equal(parts.length, 3);
    const abdomen = new THREE.Matrix4();
    parts[1].getMatrixAt(0, abdomen);
    heights.push(new THREE.Vector3(-.95, .77, 0).applyMatrix4(abdomen).applyMatrix4(renderer.getMatrix('p')!.invert()).y);
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > .4);
  renderer.dispose();
});
