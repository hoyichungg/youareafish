import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { SPECIES, getSpecies, playerSeafloorLimit, getMaxDepth, OCEAN_MAX_DEPTH } from '../shared/ecology.ts';
import { PLAYABLE_FISH } from '../shared/playable-fish.ts';
import { canCapsizeBoats, canHuntBirds } from '../shared/surface-hunt.ts';
import { STAGES, getStage, type Food, type Player } from '../shared/types.ts';
import { aimAt, defeatAndEat } from './qa-combat-support.ts';

const dt=.05;
const neutral={x:0,y:0,dive:0,boost:false,bite:false};
function clear(sim:OceanSimulation) {sim.foods.length=sim.predators.length=sim.hazards.length=sim.seagulls.length=sim.boats.length=0;}
function shrimp(sim:OceanSimulation,player:Player,id:string) {
  const prey:Food={id,kind:'shrimp',species:'prawn',x:player.x,y:player.y,depth:player.depth,size:6,value:2,angle:0};
  sim.foods.push(prey);defeatAndEat(sim,player,prey);return prey;
}

test('QA growth pacing: real meals cross every new threshold precisely, preserve species size and pay each reward once',()=>{
  assert.deepEqual(STAGES.map(stage=>stage.min),[0,24,75,180,400]);
  for(const fish of PLAYABLE_FISH)for(let next=1;next<STAGES.length;next++)for(const exact of [false,true]) {
    const sim=createSimulation('GROWTH-EDGE',false,()=>.5),player=sim.addPlayer('growing-fish','成長邊界','#8cdbcf',fish.id);clear(sim);
    const threshold=STAGES[next].min,start=threshold-(exact?2:3);
    Object.assign(player,{x:1200,y:1100,depth:260,stage:next-1,food:start,size:STAGES[next-1].size*fish.sizeMultiplier,hp:50,invulnerable:0});
    const first=shrimp(sim,player,'first-real-shrimp');
    assert.equal(player.food,start+2);assert.equal(player.stage,exact?next:next-1);
    assert.equal(player.hp,exact?72:52);assert.equal(player.recentMeals?.at(-1)?.healed,exact?22:2);
    assert.equal(player.recentMeals?.at(-1)?.growth,2);
    let meals=1;
    if(!exact) {
      shrimp(sim,player,'second-real-shrimp');meals++;
      assert.equal(player.food,threshold+1);assert.equal(player.stage,next);assert.equal(player.hp,74);
      assert.equal(player.recentMeals?.at(-1)?.healed,22);
    }
    assert.equal(player.size,STAGES[next].size*fish.sizeMultiplier);
    assert.equal(canHuntBirds(player),player.size>=28);assert.equal(canCapsizeBoats(player),player.size>=46);
    assert.equal(getMaxDepth(player.stage),OCEAN_MAX_DEPTH,'the slower curve cannot reinstate stage-locked diving');
    assert.ok(player.depth!<=playerSeafloorLimit(player.x,player.y,player.size,player.pitch)+1e-8);
    assert.equal(player.runCoins,meals*2);
    assert.deepEqual(sim.drainRewards().map(reward=>[reward.coins,reward.xp]),Array.from({length:meals},()=>[2,2]));
    const earned=player.food,hp=player.hp;
    for(let i=0;i<20;i++) {sim.setInput(player.id,{...aimAt(player,first,false),biteTargetId:first.id});sim.step(dt);}
    assert.equal(player.food,earned);assert.equal(player.hp,hp);assert.equal(player.runCoins,meals*2);assert.deepEqual(sim.drainRewards(),[]);
    assert.equal(sim.foods.some(food=>food.sourceId===first.id),false,'repeated stale attack ids cannot create another meal');
  }
});

test('QA growth pacing: the largest natural meat really grants its full reward but no longer jumps a newborn across two stages',()=>{
  const largest=SPECIES.reduce((current,species)=>species.value>current.value?species:current);
  assert.equal(largest.id,'blue-whale');assert.equal(largest.value,50);
  const sim=createSimulation('GROWTH-LARGE',false,()=>.99),harvester=sim.addPlayer('harvester','備餐魚','#8cdbcf','reef-shark');clear(sim);
  sim.event.remaining=sim.weather.remaining=10000;
  const whale:Food={id:'natural-blue-whale',kind:largest.kind,species:largest.id,x:15000,y:10800,depth:1000,size:largest.sizeRange[0],value:largest.value,angle:0};
  Object.assign(harvester,{x:whale.x-whale.size-60,y:whale.y,depth:whale.depth,stage:4,food:STAGES[4].min,size:STAGES[4].size*1.55,invulnerable:10000});
  sim.foods.push(whale);
  for(let tick=0;sim.foods.includes(whale)&&tick<1200;tick++) {
    sim.hazards.length=0;
    const d=Math.hypot(whale.x-harvester.x,whale.y-harvester.y,whale.depth!-harvester.depth!);
    sim.setInput(harvester.id,{...aimAt(harvester,whale,d>harvester.size*1.2+whale.size+10),boost:d>harvester.size*1.2+whale.size+45,biteTargetId:whale.id});sim.step(dt);
  }
  assert.equal(whale.maxHp,Math.ceil(whale.size*.6*largest.healthMultiplier!),'the large animal retains its natural health');
  const meat=sim.foods.find(food=>food.kind==='meat'&&food.sourceId===whale.id);
  assert.ok(meat,'ordinary attacks must defeat the actual animal and produce one real drop');
  assert.equal(sim.foods.filter(food=>food.sourceId===whale.id).length,1);assert.equal(harvester.food,STAGES[4].min);assert.deepEqual(sim.drainRewards(),[]);
  sim.removePlayer(harvester.id);
  const player=sim.addPlayer('newborn','真正取肉者','#f6bf64');sim.foods.splice(0,sim.foods.length,meat);
  Object.assign(player,{x:meat.x-40,y:meat.y,depth:meat.depth,hp:50});
  for(let i=0;player.food===0&&i<30;i++){sim.setInput(player.id,{...aimAt(player,meat,false),biteTargetId:meat.id});sim.step(dt);}
  assert.equal(player.food,50);assert.equal(player.stage,1);assert.equal(player.size,STAGES[1].size);assert.equal(player.hp,72);
  assert.equal(player.recentMeals?.length,1);assert.equal(player.recentMeals?.[0].growth,50);assert.equal(player.recentMeals?.[0].healed,22);
  assert.equal(player.runCoins,50);assert.deepEqual(sim.drainRewards().map(reward=>[reward.coins,reward.xp]),[[50,50]]);
  for(let i=0;i<20;i++){sim.setInput(player.id,{...neutral,bite:true,biteTargetId:meat.id});sim.step(dt);}
  assert.equal(player.food,50);assert.equal(player.runCoins,50);assert.deepEqual(sim.drainRewards(),[]);
  // Check every legal starting total against every real catalog/drop value, not only a newborn at zero.
  const values=new Set(SPECIES.map(species=>species.predator?Math.max(8,Math.ceil(species.sizeRange[1]/6)):Math.max(2,species.value)));
  values.add(5);values.add(8); // airborne bird and castaway meals retain their distinct rewards.
  for(let food=0;food<=STAGES.at(-1)!.min;food++)for(const value of values)
    assert.ok(getStage(food+value)-getStage(food)<=1,`one legal ${value}-point meal at ${food} must not skip two stages`);
});
