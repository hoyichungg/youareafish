import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Food, Player } from '../shared/types.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { nearbyHint } from '../src/nearby-hint.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';

const player={id:'viewer',alive:true,x:14000,y:10500,depth:700,angle:0,pitch:0,size:16} as Player;
const hunter=(species='swordfish',phase:'chasing'|'warning'|'striking'|'recovering'='chasing',x=player.x+420):Food=>({
  id:'hunter',kind:'fish',species,x,y:player.y,depth:player.depth,size:50,value:4,hp:80,maxHp:80,angle:Math.PI,
  huntState:{phase,targetId:player.id,targetKind:'player',remaining:phase==='warning'?.3:phase==='striking'?.4:2.8},
  behavior:{state:phase==='warning'?'warning':phase==='recovering'?'recovering':'attacking',targetId:player.id,targetKind:'player',remaining:1},
});
const prey:Food={id:'prey',kind:'fish',species:'anchovy',x:player.x+65,y:player.y,depth:player.depth,size:10,value:2};

test('a locked pursuit stays readable beyond the old nearby range and leads with evasion',()=>{
  const fish=hunter(),state={foods:[fish],predators:[]};
  let hint=nearbyHint(player,state);
  assert.equal(hint?.targetId,fish.id);assert.equal(hint?.danger,true);
  assert.match(hint!.advice,/^正在追你.*改變深度/);assert.doesNotMatch(hint!.advice,/靠近並對準|按住 F 追咬|反擊|直線突進/);
  fish.huntState!.phase='warning'; // The more precise hunt phase must beat the coarse attacking behavior.
  hint=nearbyHint(player,state);assert.match(hint!.advice,/蓄勢.*側面/);assert.doesNotMatch(hint!.advice,/反擊/);
  fish.huntState!.phase='striking';hint=nearbyHint(player,state);assert.match(hint!.advice,/直線突進.*側移/);
  fish.x=player.x+700;assert.equal(nearbyHint(player,state),null,'a stale far-away lock does not create unlimited threat radar');
});

test('all four attack styles distinguish a real player target from NPC feeding and other players',()=>{
  for(const species of ['swordfish','bluefin-tuna','mahi-mahi','moray-eel']) {
    const fish=hunter(species,'warning',player.x+120),state={foods:[fish,prey],predators:[]};
    const me=nearbyHint(player,state);
    assert.equal(me?.targetId,fish.id);assert.match(me!.advice,species==='moray-eel'?/短程撲咬.*側面/:/蓄勢.*側面/);
    fish.huntState!.targetId=prey.id;fish.huntState!.targetKind='food';
    // A stale broad behavior target cannot override the authoritative hunt target.
    const other=nearbyHint(player,state,{phase:'preview',targetId:fish.id});
    assert.match(other!.advice,/正朝鯷魚蓄勢/);assert.doesNotMatch(other!.advice,/側移|側面退開|正在追你|反擊/);
    fish.huntState!.targetId='teammate';fish.huntState!.targetKind='player';
    assert.match(nearbyHint(player,state,{phase:'preview',targetId:fish.id})!.advice,/正朝其他玩家蓄勢/);
    fish.huntState=null;fish.behavior={state:'idle',targetId:null,remaining:0};
    assert.doesNotMatch(nearbyHint(player,state,{phase:'preview',targetId:fish.id})!.advice,/蓄勢|側移|正在追你|主動捕獵/);
  }
});

test('ink and terrain hide distant predators, but a visible attacker still interrupts a hidden prey hint',()=>{
  const fish=hunter(),cloud={id:'ink',sourceId:'octopus',x:player.x+210,y:player.y,depth:player.depth!,radius:45,age:1,lifetime:5};
  assert.equal(nearbyHint(player,{foods:[fish],predators:[],inkClouds:[cloud]})?.targetId,undefined);
  const floor=seafloorDepth(player.x,player.y),bottomPlayer={...player,depth:floor-70};
  const buried=hunter('moray-eel','warning',player.x+20);buried.depth=seafloorDepth(buried.x,buried.y)+10;
  assert.equal(nearbyHint(bottomPlayer,{foods:[buried],predators:[]}),null);
  const hiddenPrey={...prey,x:player.x+180};
  const safeVisibleHunter=hunter('swordfish','chasing',player.x+200);safeVisibleHunter.y+=250;
  const hint=nearbyHint(player,{foods:[safeVisibleHunter,hiddenPrey],predators:[],inkClouds:[{...cloud,x:player.x+120,radius:20}]},{phase:'approaching',targetId:hiddenPrey.id});
  assert.equal(hint?.targetId,safeVisibleHunter.id);assert.equal(hint?.hunting,false);assert.match(hint!.advice,/正在追你/);
});

test('manual pursuit keeps its own target label while adding the visible predator evasion cue',()=>{
  const fish=hunter(),hint=nearbyHint(player,{foods:[fish,prey],predators:[]},{phase:'approaching',targetId:prey.id});
  assert.equal(hint?.targetId,prey.id);assert.equal(hint?.name,'鯷魚');
  assert.match(hint!.advice,/對準並靠近中.*放開 F 停止/);assert.match(hint!.advice,/劍旗魚：正在追你/);
  assert.equal(hint?.danger,true);
  const preview=nearbyHint(player,{foods:[fish,prey],predators:[]},{phase:'preview',targetId:prey.id});
  assert.equal(preview?.targetId,prey.id);assert.match(preview!.advice,/^先側移躲避追擊/);assert.doesNotMatch(preview!.advice,/按住 F 追咬|靠近並對準/);
  const attackerPreview=nearbyHint(player,{foods:[fish],predators:[]},{phase:'preview',targetId:fish.id});
  assert.match(attackerPreview!.advice,/^正在追你/);assert.doesNotMatch(attackerPreview!.advice,/按住 F 追咬/);
});

test('approach, windup and strike animate the jaw without moving the body, bill or tail',()=>{
  for(const species of ['swordfish','bluefin-tuna','mahi-mahi','moray-eel']) {
    const group=new THREE.Group(),renderer=new MarineSpeciesRenderer(group),fish=hunter(species);
    renderer.update([fish],5,0);
    const models=group.children.filter((node):node is THREE.InstancedMesh=>node instanceof THREE.InstancedMesh&&node.count>0);
    const read=()=>models.map(mesh=>{const m=new THREE.Matrix4();mesh.getMatrixAt(0,m);return m;});
    const before=read(),ring=group.children.find((node):node is THREE.InstancedMesh=>node instanceof THREE.InstancedMesh&&node.geometry instanceof THREE.TorusGeometry)!;
    assert.equal(ring.count,0,'chasing must not look like an active collision attack');
    fish.huntState!.phase='warning';fish.huntState!.remaining=.3;
    renderer.update([fish],5,0);
    assert.equal(ring.count,1);const warm=new THREE.Color();ring.getColorAt(0,warm);
    const warning=read(),movingParts=warning.filter((matrix,i)=>matrix.elements.some((value,j)=>Math.abs(value-before[i].elements[j])>1e-6));
    assert.equal(movingParts.length,1,'only the independently pivoting lower jaw moves on a stationary snapshot');
    fish.huntState!.phase='striking';fish.huntState!.remaining=.35;renderer.update([fish],5,0);
    const strike=new THREE.Color();ring.getColorAt(0,strike);assert.ok(strike.g<warm.g,'strike has a distinct redder cue');
    assert.equal(read().filter((matrix,i)=>matrix.elements.some((value,j)=>Math.abs(value-before[i].elements[j])>1e-6)).length,1);
    fish.huntState!.phase='recovering';fish.huntState!.remaining=1;renderer.update([fish],5,0);assert.equal(ring.count,0);
    renderer.clear();renderer.dispose();
    for(const node of group.children)if(node instanceof THREE.Mesh){node.geometry.dispose();for(const material of Array.isArray(node.material)?node.material:[node.material])material.dispose();}
  }
});
