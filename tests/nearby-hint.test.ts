import test from 'node:test';
import assert from 'node:assert/strict';
import { nearbyHint } from '../src/nearby-hint.ts';
import type { Food, InkCloud, Player,Predator } from '../shared/types.ts';

const player={id:'fish',x:0,y:0,depth:260,angle:0,pitch:0,size:16,alive:true,hp:100,invulnerable:0} as Player;
const prey=(id:string,x:number,y=0):Food=>({id,x,y,depth:260,kind:'fish',species:'anchovy',size:10,value:2,hp:6,maxHp:6});
const cloud:InkCloud={id:'ink',sourceId:'octopus',x:50,y:0,depth:260,radius:25,age:1,lifetime:5};

test('nearby hints prioritize a reachable bite and explain when a visible target needs approach or aiming',()=>{
  const far=prey('far',130),side=prey('side',0,20),front=prey('front',45);
  const selected=nearbyHint(player,{foods:[side,far,front],predators:[]});
  assert.equal(selected?.targetId,'front');assert.equal(selected?.canBite,true);
  const farOnly=nearbyHint(player,{foods:[far],predators:[]});
  assert.equal(farOnly?.canBite,false);assert.match(farOnly!.advice,/靠近並對準/);
});

test('reachable targets use the same surface distance as the actual bite instead of their center distance',()=>{
  const small=prey('small',45),large={...prey('large',65),size:35};
  const hint=nearbyHint(player,{foods:[small,large],predators:[]});
  assert.equal(hint?.targetId,'large','the larger fish has the nearer body surface despite its farther center');
  assert.equal(hint?.canBite,true);
});

test('ink hides distant health hints, preserves close danger, and never advertises immunity',()=>{
  const hidden=nearbyHint(player,{foods:[prey('hidden',130)],predators:[],inkClouds:[cloud]});
  assert.equal(hidden?.targetId,undefined);assert.equal(hidden?.ink,true);assert.match(hidden!.advice,/近身仍危險/);
  const close=prey('close',65);close.kind='pufferfish';close.species='pufferfish';close.behavior={state:'warning',remaining:.5,targetId:player.id};
  const danger=nearbyHint(player,{foods:[close],predators:[],inkClouds:[{...cloud,radius:80}]});
  assert.equal(danger?.targetId,'close');assert.equal(danger?.toxic,true);assert.equal(danger?.danger,true);assert.match(danger!.advice,/有毒/);assert.match(danger!.advice,/反擊/);assert.doesNotMatch(danger!.advice,/墨霧/);
  const expired=nearbyHint(player,{foods:[prey('visible',130)],predators:[],inkClouds:[{...cloud,age:5}]});
  assert.equal(expired?.targetId,'visible');
});

test('a hunt hint follows its locked creature and then the same-source meat instead of relabelling a nearer fish',()=>{
  const locked=prey('locked',110),nearer=prey('nearer',35);
  const chasing=nearbyHint(player,{foods:[nearer,locked],predators:[]},{phase:'approaching',targetId:locked.id});
  assert.equal(chasing?.targetId,locked.id);assert.equal(chasing?.hunting,true);assert.match(chasing!.advice,/放開 F 停止/);
  const meat:Food={...locked,id:'drop',kind:'meat',sourceId:locked.id,size:6};
  const collecting=nearbyHint(player,{foods:[nearer,meat],predators:[]},{phase:'collecting',targetId:meat.id});
  assert.equal(collecting?.targetId,meat.id);assert.match(collecting!.advice,/收取這份肉/);
  const toxicStop=nearbyHint(player,{foods:[nearer],predators:[]},{phase:'finished',reason:'toxic'});
  assert.equal(toxicStop?.targetId,undefined);assert.equal(toxicStop?.toxic,true);assert.match(toxicStop!.advice,/停止收取/);
});

test('a stale locked hint cannot reveal a distant target through newly arrived ink',()=>{
  const hint=nearbyHint(player,{foods:[prey('locked',130),prey('other',35)],predators:[],inkClouds:[cloud]},{phase:'approaching',targetId:'locked'});
  assert.equal(hint?.targetId,undefined);assert.equal(hint?.ink,true);
});

test('a caught fish has no prey or hunt hint until the net releases it',()=>{
  const state={foods:[prey('target',45)],predators:[]};
  const caught={...player,netCapture:{netId:'net',elapsed:.4}};
  assert.equal(nearbyHint(caught,state,{phase:'biting',targetId:'target'}),null);
  assert.equal(nearbyHint(player,state)?.targetId,'target');
});

test('injury response uses the existing creature hint without changing danger or toxicity meaning',()=>{
  for(const[species,action]of [['whale-shark',/受驚擺尾逃離/],['ocean-sunfish',/背鰭與臀鰭逃離/]] as const) {
    const target:Food={...prey(species,80),species,size:60,hp:80,maxHp:100,behavior:{state:'fleeing',remaining:2,targetId:player.id}};
    const hint=nearbyHint(player,{foods:[target],predators:[]});
    assert.match(hint!.advice,action);assert.match(hint!.advice,/HP 80 \/ 100/);assert.equal(hint?.danger,false);
  }
  const counter:Food={...prey('puffer',45),kind:'pufferfish',species:'pufferfish',behavior:{state:'attacking',remaining:.2,targetId:player.id}};
  const hint=nearbyHint(player,{foods:[counter],predators:[]});
  assert.equal(hint?.toxic,true);assert.equal(hint?.danger,true);assert.match(hint!.advice,/反擊/);assert.match(hint!.advice,/有毒/);
  const shark:Predator={id:'shark',kind:'shark',x:80,y:0,depth:260,size:60,angle:0,behavior:{state:'warning',remaining:.4,targetId:player.id}};
  const threat=nearbyHint(player,{foods:[],predators:[shark]});
  assert.match(threat!.advice,/反擊/);assert.match(threat!.advice,/近身接觸仍會受傷/);
  for(const species of ['vampire-squid','bigfin-squid','dumbo-octopus']) {
    const drifting:Food={...prey(species,45),kind:species==='dumbo-octopus'?'octopus':'squid',species,behavior:{state:'fleeing',remaining:2,targetId:player.id}};
    const response=nearbyHint(player,{foods:[drifting],predators:[]});
    assert.match(response!.advice,/受驚逃離/);assert.doesNotMatch(response!.advice,/噴射|吐墨/);
  }
});
