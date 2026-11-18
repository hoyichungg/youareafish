import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { createGameServer } from '../server/index.ts';
import { getSpecies } from '../shared/ecology.ts';
import { STAGES, type Food,type Player,type Predator,type Vec,type ClientMessage,type ServerMessage } from '../shared/types.ts';
import { aimAt,defeatAndEat } from './qa-combat-support.ts';

const dt=.05,neutral={x:0,y:0,dive:0,boost:false,bite:false};
const point=(v:Vec)=>({x:v.x,y:v.y,depth:v.depth??260});
const distance=(a:Vec,b:Vec)=>Math.hypot(a.x-b.x,a.y-b.y,(a.depth??260)-(b.depth??260));
const phase=(animal:Food|Predator):string|undefined=>animal.huntState?.phase;
function empty(){
  const sim=createSimulation('BLOOD-QA',false,()=>.99);
  sim.foods.length=sim.predators.length=sim.hazards.length=sim.seagulls.length=sim.boats.length=0;
  sim.event.remaining=sim.weather.remaining=10000;return sim;
}
function quiet(sim:OceanSimulation){sim.hazards.length=0;sim.seagulls.length=0;sim.step(dt);}
function playerAt(sim:OceanSimulation,id='injured'){
  const player=sim.addPlayer(id,id,'#8cdbcf');
  Object.assign(player,{x:15000,y:10000,depth:500,invulnerable:0});sim.foods.length=0;return player;
}
function realWound(sim:OceanSimulation,player:Player){
  const species=getSpecies('swordfish')!;
  const attacker:Food={id:`wounding-${player.id}`,kind:'fish',species:species.id,x:player.x+200,y:player.y,depth:player.depth,size:species.sizeRange[1],angle:Math.PI,value:species.value};
  sim.foods.push(attacker);let hits=0;
  for(let i=0;player.hp>30&&i<240;i++){const hp=player.hp;quiet(sim);if(player.hp<hp)hits++;}
  assert.equal(hits,2);assert.equal(player.hp,20);assert.equal(player.alive,true);assert.equal(player.lastAttack,null);
  assert.ok(player.lastHitAt!==undefined,'the wound comes from actual physical attacks');
  sim.foods.splice(sim.foods.indexOf(attacker),1);
  return point(player);
}
function sharkAt(sim:OceanSimulation,source:Vec,gap=720,id='blood-shark'){
  const shark:Predator={id,kind:'shark',species:'shark',x:source.x-gap,y:source.y,depth:source.depth,angle:0,size:66};
  sim.predators.push(shark);return shark;
}

test('QA blood: real severe wounds draw an existing distant shark closer, and only true contact can finish the fish',()=>{
  const sim=empty(),player=playerAt(sim),mark=realWound(sim,player),shark=sharkAt(sim,mark);
  const start=point(shark);let searched=false,firstContact=false;
  for(let i=0;player.alive&&i<220;i++){
    const before=point(shark),fishBefore=point(player),hp=player.hp;quiet(sim);
    searched ||= phase(shark)==='investigating';
    if(phase(shark)==='investigating'){assert.equal(shark.huntState?.targetId,player.id);assert.equal(shark.huntState?.targetKind,'player');}
    assert.ok(distance(before,shark)<=200*dt+1e-6,'scent moves an existing animal continuously rather than spawning or teleporting one');
    if(player.hp<hp){firstContact=true;assert.ok(Math.min(distance(before,fishBefore),distance(shark,fishBefore))<=shark.size+player.size+10,'blood cannot damage a distant source');}
  }
  assert.ok(searched&&distance(start,shark)>400);assert.ok(firstContact);assert.equal(player.alive,false);
  assert.equal(sim.predators.filter(value=>value.id===shark.id).length,1);assert.deepEqual(sim.drainRewards(),[]);
  sim.respawn(player.id);const respawned=sim.players.get(player.id)!;
  assert.equal(respawned.hp,100);assert.equal(respawned.bleedingUntil,undefined);
  for(let i=0;i<20;i++){quiet(sim);assert.notEqual(shark.huntState?.targetId,respawned.id,'old blood cannot rebind to the healthy respawn');}
});

test('QA blood: three real poison meals can lower health below thirty without creating a physical blood lure',()=>{
  const sim=empty(),player=playerAt(sim);Object.assign(player,{stage:4,food:STAGES[4].min,size:46});
  for(let meal=0;meal<3;meal++){
    const puffer=getSpecies('pufferfish')!;
    const prey:Food={id:`poison-${meal}`,kind:'pufferfish',species:puffer.id,x:player.x+25,y:player.y,depth:player.depth,size:puffer.sizeRange[0],value:puffer.value,angle:0};
    sim.foods.push(prey);defeatAndEat(sim,player,prey);
    for(let i=0;i<121;i++)quiet(sim);
  }
  assert.ok(player.hp<=30&&player.hp>0);assert.equal(player.lastHitAt,undefined);assert.equal(player.bleedingUntil,undefined);
  const shark=sharkAt(sim,player,850);
  for(let i=0;i<80;i++){quiet(sim);assert.notEqual(phase(shark),'investigating');assert.notEqual(shark.huntState?.targetId,player.id);}
});

test('QA blood: true hook capture, disconnection and recovery cancel the severe-wound search source',()=>{
  for(const ending of ['hook','disconnect','recover'] as const){
    const sim=empty(),player=playerAt(sim);realWound(sim,player);
    while(player.invulnerable>0)quiet(sim);
    if(ending==='hook'){
      sim.hazards.push({id:'real-hook',kind:'hook',x:player.x,y:player.y,depth:player.depth,radius:28,phase:0,state:'active',age:0,activeDuration:30,bait:{size:6,value:2,available:true}});
      sim.step(dt);assert.ok(player.fishing,'actual bait contact captures the injured source');
    }else if(ending==='disconnect')sim.removePlayer(player.id);
    else {
      for(let meal=0;player.hp<=30&&meal<8;meal++){
        const prey:Food={id:`healing-${meal}`,kind:'shrimp',species:'prawn',x:player.x+25,y:player.y,depth:player.depth,size:6,value:2,angle:0};
        sim.foods.push(prey);defeatAndEat(sim,player,prey);
      }
      assert.ok(player.hp>30,'normal meals, including genuine growth healing, remove the severe-wound condition');
    }
    const shark=sharkAt(sim,player,700);
    for(let i=0;i<25;i++){sim.seagulls.length=0;sim.step(dt);assert.notEqual(phase(shark),'investigating',ending);assert.notEqual(shark.huntState?.targetId,player.id,ending);}
  }
});

test('QA blood: a genuinely wounded NPC can attract a shark without rewarding the departed attacker twice',()=>{
  const sim=empty(),player=playerAt(sim),species=getSpecies('ocean-sunfish')!;
  const prey:Food={id:'wounded-sunfish',kind:'fish',species:species.id,x:player.x+90,y:player.y,depth:player.depth,size:species.sizeRange[0],value:species.value,angle:0};
  sim.foods.push(prey);
  for(let i=0;(prey.hp===undefined||prey.hp>prey.maxHp!*.3)&&i<200;i++){
    sim.setInput(player.id,{...aimAt(player,prey,distance(player,prey)>70),biteTargetId:prey.id});quiet(sim);
  }
  assert.ok(prey.hp!>0&&prey.hp!<=prey.maxHp!*.3);assert.ok(prey.lastHitAt!==undefined);assert.ok(prey.bleedingUntil!>sim.time);
  const mark=point(prey);sim.removePlayer(player.id);const shark=sharkAt(sim,mark,680);let searched=false,hit=false;
  for(let i=0;sim.foods.includes(prey)&&i<240;i++){
    const hp=prey.hp,before=point(shark),preyBefore=point(prey);quiet(sim);
    searched ||= phase(shark)==='investigating'&&shark.huntState?.targetId===prey.id&&shark.huntState.targetKind==='food';
    if(prey.hp!<hp!){hit=true;assert.ok(Math.min(distance(before,preyBefore),distance(shark,preyBefore))<=shark.size+prey.size+10);}
    assert.deepEqual(sim.drainRewards(),[]);
  }
  assert.ok(searched&&hit);assert.equal(sim.foods.includes(prey),false);assert.equal(shark.huntState?.phase,'sated');
  assert.equal(sim.foods.some(food=>food.sourceId===prey.id),false,'natural consumption leaves no duplicate player meat');
});

test('QA blood: ink permits a bounded search of the old wound, not remote damage or perpetual tracking of an escaping fish',()=>{
  const sim=empty(),player=playerAt(sim),wound=realWound(sim,player),shark=sharkAt(sim,wound,720);
  sim.inkClouds.push({id:'existing-ink-screen',sourceId:'nearby-octopus',x:player.x-170,y:player.y,depth:player.depth!,radius:120,age:0,lifetime:5});
  let began:number|undefined,ended:number|undefined;const initial=point(player),start=point(shark);
  for(let i=0;i<250;i++){
    sim.setInput(player.id,{...neutral,y:1,heading:{x:0,y:1,depth:0}});quiet(sim);
    if(phase(shark)==='investigating')began??=sim.time;
    else if(began!==undefined)ended??=sim.time;
    assert.equal(player.hp,20);assert.equal(player.alive,true);
    if(i>210)assert.notEqual(phase(shark),'investigating','an expired wound does not restart the same search');
  }
  assert.ok(began!==undefined&&ended!==undefined,'a real scent search begins and finishes');
  assert.ok(ended-began<=6+dt*2);assert.ok(distance(start,shark)>150);
  assert.ok(player.y-initial.y>1500&&distance(shark,player)>1000,'ordinary swimming actually leaves the old wound behind');
  assert.notEqual(shark.huntState?.targetId,player.id);assert.equal(sim.inkClouds.length,0);
});

test('QA blood: oversized wounded fish and a shark still digesting a genuine meal do not start a blood hunt',()=>{
  const large=empty(),big=playerAt(large);
  Object.assign(big,{species:'grouper',stage:4,food:STAGES[4].min,size:46*1.4});realWound(large,big);
  while(big.invulnerable>0)quiet(large);
  const smallHunter=sharkAt(large,big,850);
  for(let i=0;i<75;i++){quiet(large);assert.ok(big.bleedingUntil!>large.time);assert.notEqual(phase(smallHunter),'investigating');assert.equal(big.hp,20);}

  const sim=empty(),player=playerAt(sim),hunter=sharkAt(sim,player,1000);
  const sardine:Food={id:'real-satiety',kind:'fish',species:'sardine',x:hunter.x+110,y:hunter.y,depth:hunter.depth,size:17,value:5,angle:0};sim.foods.push(sardine);
  for(let i=0;sim.foods.includes(sardine)&&i<200;i++)quiet(sim);
  assert.equal(sim.foods.includes(sardine),false);assert.equal(phase(hunter),'sated');
  realWound(sim,player);assert.equal(phase(hunter),'sated');let vulnerableTicks=0;
  for(let i=0;i<75;i++){
    quiet(sim);assert.equal(phase(hunter),'sated','a scent cannot reset or replace the existing digestive interval');
    assert.notEqual(hunter.huntState?.targetId,player.id);assert.equal(player.hp,20);
    if(player.invulnerable<=0){vulnerableTicks++;assert.ok(player.bleedingUntil!>sim.time&&distance(hunter,player)<900);}
  }
  assert.ok(vulnerableTicks>10,'satiety protection is tested after injury invulnerability has expired');
});

async function connect(port:number){
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws`),messages:ServerMessage[]=[];
  socket.on('message',data=>messages.push(JSON.parse(data.toString()) as ServerMessage));await once(socket,'open');
  return {socket,send(message:ClientMessage){socket.send(JSON.stringify(message));},
    async wait<T extends ServerMessage['type']>(type:T,matches:(message:Extract<ServerMessage,{type:T}>)=>boolean=()=>true):Promise<Extract<ServerMessage,{type:T}>>{
      const deadline=Date.now()+8000;
      while(Date.now()<deadline){const i=messages.findIndex(message=>message.type===type&&matches(message as Extract<ServerMessage,{type:T}>));if(i>=0)return messages.splice(i,1)[0] as Extract<ServerMessage,{type:T}>;await new Promise(resolve=>setTimeout(resolve,10));}
      throw new Error(`Missing ${type} in blood-scent synchronization`);
    }};
}

test('QA blood network: two real clients share the same severe wound, investigating shark and eventual contact result',async t=>{
  const game=createGameServer({port:0,host:'127.0.0.1',tickMs:25});t.after(()=>game.close());
  const port=await game.listen(),a=await connect(port),b=await connect(port);
  a.send({type:'join',mode:'create',name:'傷魚',color:'#8cdbcf'});const first=await a.wait('welcome');
  b.send({type:'join',mode:'join',room:first.room,name:'旁觀',color:'#f6bf64'});const second=await b.wait('welcome');
  const sim=game.rooms.get(first.room)!,player=sim.players.get(first.id)!,observer=sim.players.get(second.id)!;
  sim.foods.length=sim.predators.length=sim.hazards.length=sim.seagulls.length=sim.boats.length=0;sim.event.remaining=sim.weather.remaining=10000;
  Object.assign(player,{x:15000,y:10000,depth:500,invulnerable:0});Object.assign(observer,{x:600,y:800,depth:260});
  realWound(sim,player);while(player.invulnerable>0)quiet(sim);const shark=sharkAt(sim,player,650);
  const searchB=await b.wait('snapshot',message=>message.snapshot.predators.some(entity=>entity.id===shark.id&&phase(entity)==='investigating'));
  const searchA=await a.wait('snapshot',message=>message.snapshot.tick===searchB.snapshot.tick);
  assert.deepEqual(searchA.snapshot.predators,searchB.snapshot.predators);assert.deepEqual(searchA.snapshot.players,searchB.snapshot.players);
  const wounded=searchA.snapshot.players.find(value=>value.id===player.id)!;
  assert.equal(wounded.hp,20);assert.ok(wounded.bleedingUntil!>searchA.snapshot.time);
  assert.equal(searchA.snapshot.predators.find(value=>value.id===shark.id)!.huntState?.targetId,player.id);
  const deadB=await b.wait('snapshot',message=>message.snapshot.players.some(value=>value.id===player.id&&!value.alive));
  const deadA=await a.wait('snapshot',message=>message.snapshot.tick===deadB.snapshot.tick);
  assert.deepEqual(deadA.snapshot.players,deadB.snapshot.players);assert.deepEqual(deadA.snapshot.predators,deadB.snapshot.predators);
  assert.equal(deadA.snapshot.players.find(value=>value.id===observer.id)!.hp,100);
  for(const fish of deadA.snapshot.players){assert.equal(fish.food,0);assert.equal(fish.runCoins,0);}
});
