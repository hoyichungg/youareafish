import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WORLD, type Food, type TentacleAttack, type Vec, type Player } from '../shared/types.ts';
import { getSquidTentaclePose, getSquidTentacleRoots, SQUID_RULES } from '../shared/squid.ts';
import { SquidTentacleRenderer, tentacleRenderPose } from '../src/squid-tentacle-renderer.ts';
import { nearbyHint } from '../src/nearby-hint.ts';

const squid=(species='giant-squid'):Food=>({id:'squid',kind:'squid',species,x:15000,y:10500,depth:1700,size:species==='giant-squid'?185:25,value:10,hp:250,maxHp:250,angle:.3,pitch:0});
const attack=(food:Food,phase:TentacleAttack['phase'],elapsed=0):TentacleAttack=>{
  const roots=getSquidTentacleRoots(food);
  return {phase,elapsed,targetId:'player',origin:{x:(roots[0].x+roots[1].x)/2,y:(roots[0].y+roots[1].y)/2,depth:roots[0].depth},roots,target:{x:food.x+480,y:food.y+60,depth:food.depth!+70},hit:false};
};
const distance=(a:Vec,b:Vec)=>Math.hypot(a.x-b.x,a.y-b.y,(a.depth??260)-(b.depth??260));

test('damaging tentacle clubs follow both authoritative tips and radii throughout extension and recovery',()=>{
  for(const species of ['giant-squid','glass-squid','deep-squid'])for(const phase of ['extending','retracting'] as const)for(const fraction of [0,.13,.5,.9,1]) {
    const food=squid(species),duration=phase==='extending'?SQUID_RULES.extendingSeconds:SQUID_RULES.retractingSeconds;
    food.tentacleAttack=attack(food,phase,fraction*duration);
    const actual=tentacleRenderPose(food)!,expected=getSquidTentaclePose(food);
    for(let i=0;i<2;i++){assert.deepEqual(actual[i].root,expected[i].root);assert.deepEqual(actual[i].tip,expected[i].tip);assert.equal(actual[i].radius,expected[i].radius);}
    const moved={...food,x:food.x+800,y:food.y-400,angle:2,pitch:.8};
    assert.deepEqual(tentacleRenderPose(moved)!.map(arm=>arm.tip),actual.map(arm=>arm.tip),'the launched arms cannot chase a new body or target position');
  }
});

test('rest, wind-up, extension, retraction and relaxed cooldown join without club teleporting',()=>{
  for(const species of ['giant-squid','glass-squid','deep-squid']) {
    const food=squid(species),idle=tentacleRenderPose(food)!;
    const at=(phase:TentacleAttack['phase'],elapsed:number)=>tentacleRenderPose({...food,tentacleAttack:attack(food,phase,elapsed)})!;
    const transitions=[[idle,at('aiming',0)],[at('aiming',SQUID_RULES.aimingSeconds),at('extending',0)],[at('extending',SQUID_RULES.extendingSeconds),at('retracting',0)],[at('retracting',SQUID_RULES.retractingSeconds),at('cooldown',0)],[at('cooldown',.5),idle]];
    for(const [from,to]of transitions)for(let i=0;i<2;i++){assert.ok(distance(from[i].tip,to[i].tip)<1e-8);assert.ok(distance(from[i].root,to[i].root)<1e-8);}
  }
  for(const species of ['bigfin-squid','vampire-squid','dumbo-octopus'])assert.equal(tentacleRenderPose(squid(species)),null);
});

test('actual club meshes match world collision centres and dynamic shafts clean up when the squid leaves',()=>{
  const group=new THREE.Group(),renderer=new SquidTentacleRenderer(group),food=squid();food.tentacleAttack=attack(food,'extending',.16);
  const display=new Map([[food.id,{position:new THREE.Vector3(food.x-WORLD.width/2,700-food.depth!,food.y-WORLD.height/2),angle:-food.angle!}]]);
  renderer.update([food],display,0);
  const expected=getSquidTentaclePose(food),model=group.getObjectByName(`feeding-tentacles:${food.id}`)!;
  for(let i=0;i<2;i++) {
    const club=model.getObjectByName(`club-${i}`)!;
    assert.ok(club.position.distanceTo(new THREE.Vector3(expected[i].tip.x-WORLD.width/2,700-expected[i].tip.depth!,expected[i].tip.y-WORLD.height/2))<1e-8);
    assert.equal(club.scale.x,expected[i].radius);
  }
  let disposed=0;
  for(const object of model.children)if(object instanceof THREE.Mesh&&object.geometry.type==='BufferGeometry') {
    object.geometry.addEventListener('dispose',()=>disposed++);
    const positions=object.geometry.getAttribute('position');for(const coordinate of positions.array)assert.ok(Number.isFinite(coordinate));
  }
  renderer.update([],display,1);assert.equal(group.children.length,0);assert.equal(disposed,2);renderer.dispose();
});

test('a real distant tentacle wind-up warns its target, while cooldown and unrelated squid remain quiet',()=>{
  const food=squid(),player={id:'player',alive:true,x:food.x+440,y:food.y,depth:food.depth,angle:Math.PI,pitch:0,size:21,stage:1} as Player;
  food.tentacleAttack=attack(food,'aiming',.2);
  const hint=nearbyHint(player,{foods:[food],predators:[]});
  assert.equal(hint?.danger,true);assert.match(hint!.advice,/觸腕蓄勢/);assert.match(hint!.advice,/側面/);
  assert.equal(nearbyHint({...player,id:'spectator'},{foods:[food],predators:[]}),null);
  food.tentacleAttack=attack(food,'cooldown',1);assert.equal(nearbyHint(player,{foods:[food],predators:[]}),null);
});
