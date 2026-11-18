import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WORLD,type Food,type Player,type InkCloud,type RoomSnapshot } from '../shared/types.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { nearbyHint } from '../src/nearby-hint.ts';
import { visibleNpcHunts } from '../src/npc-hunt-visibility.ts';
import { NpcHuntRenderer } from '../src/npc-hunt-renderer.ts';
import { npcHitResponse } from '../src/npc-hit-response.ts';

const player:Player={id:'viewer',alive:true,x:14000,y:10500,depth:1700,size:16,stage:0,angle:0,pitch:0} as Player;
const fish=(extra:Partial<Food>={}):Food=>({id:'hunter',kind:'whale',species:'sperm-whale',x:14100,y:10500,depth:1700,size:260,value:10,hp:500,maxHp:500,angle:0,pitch:0,...extra});
const prey=fish({id:'squid',kind:'squid',species:'giant-squid',x:14300,size:180});
const hunted=(phase:'warning'|'chasing'|'striking'='chasing')=>fish({huntState:{phase,remaining:1,targetId:prey.id,targetKind:'food'},behavior:{state:phase==='warning'?'warning':'attacking',remaining:1,targetId:prey.id,targetKind:'food'}});

test('NPC-versus-NPC feeding names the prey without telling an uninvolved player to dodge',()=>{
  for(const phase of ['warning','chasing','striking'] as const) {
    const hunter=hunted(phase),hint=nearbyHint(player,{foods:[hunter,prey],predators:[]},{phase:'preview',targetId:hunter.id});
    assert.match(hint!.advice,/大王魷魚/);assert.doesNotMatch(hint!.advice,/快.*閃|側移|退開|防禦撞擊|正在追你/);
    if(phase==='chasing')assert.match(hint!.advice,/正在追捕/);
  }
  const defending=fish({huntState:{phase:'striking',remaining:1,targetId:player.id,targetKind:'player'},behavior:{state:'attacking',remaining:1,targetId:player.id,targetKind:'player'}});
  assert.match(nearbyHint(player,{foods:[defending],predators:[]})!.advice,/正朝你防禦撞擊/);
  const squid=fish({id:'squid-hunter',kind:'squid',species:'giant-squid',size:180,tentacleAttack:{phase:'aiming',elapsed:.2,targetId:prey.id,targetKind:'food',origin:fish(),roots:[fish(),fish()],target:prey,hit:false}});
  const hint=nearbyHint(player,{foods:[squid,prey],predators:[]},{phase:'preview',targetId:squid.id});
  assert.match(hint!.advice,/正朝大王魷魚收攏觸腕/);assert.doesNotMatch(hint!.advice,/快.*閃|側移/);
});

test('nearby hunt marks require both real endpoints, clear water and unblocked terrain',()=>{
  const hunter=hunted(),state={foods:[hunter,prey],predators:[]};
  assert.equal(visibleNpcHunts(state,player).length,1);
  assert.equal(visibleNpcHunts({...state,foods:[hunter]},player).length,0);
  assert.equal(visibleNpcHunts({...state,foods:[hunter,{...prey,hp:0}]},player).length,0);
  const cloud:InkCloud={id:'ink',sourceId:'octopus',x:14200,y:10500,depth:1700,radius:45,age:1,lifetime:5};
  assert.equal(visibleNpcHunts({...state,inkClouds:[cloud]},player).length,0);
  const buried={...prey,depth:seafloorDepth(prey.x,prey.y)+10};
  assert.equal(visibleNpcHunts({...state,foods:[hunter,buried]},player).length,0);
  assert.equal(visibleNpcHunts({...state,foods:[{...hunter,huntState:{phase:'warning',remaining:1,targetId:player.id,targetKind:'player'}},prey]},player).length,0);
});

test('NPC scene relations remain a bounded separate overlay and dispose cleanly',()=>{
  const parent=new THREE.Group(),renderer=new NpcHuntRenderer(parent),camera=new THREE.PerspectiveCamera(70,1,1,4000);
  camera.position.set(14000-WORLD.width/2,700-1200,10500-WORLD.height/2+600);camera.lookAt(14200-WORLD.width/2,700-1700,10500-WORLD.height/2);camera.updateMatrixWorld();
  const foods:Food[]=[];
  for(let i=0;i<6;i++){const target={...prey,id:`prey-${i}`,y:10500+i*20},hunter={...hunted(),id:`hunter-${i}`,y:10500+i*20,huntState:{phase:'chasing' as const,remaining:1,targetId:target.id,targetKind:'food' as const}};foods.push(hunter,target);}
  const state={foods,predators:[],time:0} as unknown as RoomSnapshot;
  renderer.update(state,camera,()=>undefined);
  const group=parent.children[0];assert.equal(group.children.filter(node=>node.visible&&node instanceof THREE.Line).length,3);
  assert.equal(group.children.filter(node=>node.visible&&node instanceof THREE.Mesh).length,3);
  renderer.clear();assert.ok(group.children.every(node=>!node.visible));renderer.dispose();assert.equal(parent.children.length,0);
});

test('combat response follows a whale defense or dive and preserves squid jet identity',()=>{
  const whale=fish({behavior:{state:'attacking',remaining:1,targetId:player.id,targetKind:'player'}});
  assert.match(npcHitResponse(whale,{kind:'whale',species:'sperm-whale'}),/正在防禦/);
  assert.doesNotMatch(npcHitResponse(whale,{kind:'whale',species:'sperm-whale'}),/正在逃離/);
  whale.behavior={state:'fleeing',remaining:2,targetId:player.id};whale.pitch=-.3;
  assert.match(npcHitResponse(whale,{kind:'whale',species:'sperm-whale'}),/向深處撤離/);
  const squid=fish({kind:'squid',species:'giant-squid',behavior:{state:'fleeing',remaining:1,targetId:player.id}});
  assert.match(npcHitResponse(squid,{kind:'squid',species:'giant-squid'}),/噴射撤離/);
  assert.match(npcHitResponse(undefined,{kind:'squid',species:'giant-squid'}),/噴射撤離/);
  assert.doesNotMatch(npcHitResponse(undefined,{kind:'squid',species:'vampire-squid'}),/噴射/);
});
