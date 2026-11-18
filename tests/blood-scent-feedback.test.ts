import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { lowHealthNotice } from '../src/blood-scent-feedback.ts';
import { nearbyHint } from '../src/nearby-hint.ts';
import { creatureAttackPhase } from '../src/npc-attack-cues.ts';
import { WoundRenderer } from '../src/wound-renderer.ts';
import type { Player,Predator,RoomSnapshot } from '../shared/types.ts';

const player={id:'player',alive:true,x:14000,y:10500,depth:1700,size:16,angle:0,pitch:0,hp:20,invulnerable:0,lastHitAt:0} as Player;

test('low health explains real timed bleeding but does not invent scent from poison or an old physical hit',()=>{
  assert.doesNotMatch(lowHealthNotice(player,2)!,/流血|引來/);
  assert.doesNotMatch(lowHealthNotice({...player,poison:{remaining:3,damagePerSecond:2}},2)!,/流血|引來/);
  const wounded={...player,bleedingUntil:10};assert.match(lowHealthNotice(wounded,2)!,/重傷流血.*可能引來附近鯊魚/);
  assert.doesNotMatch(lowHealthNotice(wounded,10)!,/流血|引來/);
  assert.doesNotMatch(lowHealthNotice({...wounded,netCapture:{netId:'net',elapsed:1}},2)!,/引來/);
  assert.equal(lowHealthNotice({...wounded,hp:31},2),null);assert.equal(lowHealthNotice({...wounded,alive:false},2),null);
});

test('a visible searching shark is not a lock, and searching cannot create a distant blood radar',()=>{
  const shark:Predator={id:'shark',kind:'shark',species:'tiger-shark',x:player.x+140,y:player.y,depth:player.depth,size:70,angle:0,hp:120,maxHp:120,huntState:{phase:'investigating',targetId:player.id,targetKind:'player',remaining:5},behavior:{state:'attacking',targetId:player.id,targetKind:'player',remaining:5}};
  const state={foods:[],predators:[shark]};
  assert.equal(creatureAttackPhase(shark),'idle');
  const search=nearbyHint(player,state);assert.match(search!.advice,/循血味搜尋.*尚未鎖定/);assert.doesNotMatch(search!.advice,/正在追你|反擊|側移/);
  shark.huntState!.phase='chasing';assert.match(nearbyHint(player,state)!.advice,/正在追你/);
  shark.huntState!.phase='investigating';shark.x=player.x+800;assert.equal(nearbyHint(player,state),null);
  shark.x=player.x+140;
  const hidden=nearbyHint(player,{...state,inkClouds:[{id:'ink',sourceId:'octopus',x:player.x+70,y:player.y,depth:player.depth!,radius:30,age:1,lifetime:5}]});
  assert.equal(hidden?.targetId,undefined);assert.doesNotMatch(hidden?.advice??'',/循血味搜尋/);
});

test('persistent blood particles stop with the authoritative wound, while a physical hit still has its short burst',()=>{
  const group=new THREE.Group(),renderer=new WoundRenderer(group),points=group.children[0] as THREE.Points;
  const state={players:[{...player}],foods:[],predators:[]} as unknown as RoomSnapshot;
  renderer.update(state,2);assert.equal(points.geometry.drawRange.count,0,'old hits and poison cannot invent sustained bleeding');
  state.players[0].bleedingUntil=10;renderer.update(state,2.1);assert.ok(points.geometry.drawRange.count>0);
  renderer.update(state,10.1);assert.equal(points.geometry.drawRange.count,0,'expired wounds cannot leak forever');
  state.players[0].lastHitAt=11;state.players[0].hp=80;renderer.update(state,11);assert.ok(points.geometry.drawRange.count>0,'fresh hits still have a short splash above the low-health threshold');
  renderer.update(state,13);assert.equal(points.geometry.drawRange.count,0);
  renderer.clear();points.geometry.dispose();(points.material as THREE.Material).dispose();
});
