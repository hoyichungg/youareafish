import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { canBiteHookBait, canBiteMeat, canEatMeat, canTakeHookBait, getHookBaitTarget, isFoodInteractionPathClear } from '../shared/food-interaction.ts';
import { BITE_GEOMETRY } from '../shared/combat.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { PALETTE, type Food, type Hazard, type InkCloud } from '../shared/types.ts';

function ocean() {
  const sim=createSimulation('FOOD',false,()=>.5),player=sim.addPlayer('eater','魚',PALETTE[0]);
  sim.foods.length=0;sim.predators.length=0;sim.hazards.length=0;
  player.x=1600;player.y=1100;player.depth=260;player.angle=0;player.pitch=0;player.invulnerable=0;
  return {sim,player};
}

test('food mouth reach keeps the existing forward 3D bite cone and solid terrain boundary',()=>{
  const {player}=ocean();
  const meat:Food={id:'meat',kind:'meat',x:player.x+40,y:player.y,depth:player.depth,size:6,value:2,expiresAt:25};
  assert.ok(canEatMeat(player,meat,1));assert.ok(canBiteMeat(player,meat,1));
  const reach=player.size*BITE_GEOMETRY.playerReachMultiplier+meat.size+BITE_GEOMETRY.extraReach;
  assert.ok(canBiteMeat(player,{...meat,x:player.x+reach-1e-7},1));
  assert.equal(canBiteMeat(player,{...meat,x:player.x+reach+.01},1),false);
  assert.equal(canBiteMeat(player,{...meat,x:player.x-40},1),false);
  assert.equal(canBiteMeat(player,{...meat,depth:player.depth!+100},1),false);
  assert.equal(canEatMeat(player,meat,25),false);
  const buried={...meat,depth:seafloorDepth(meat.x,meat.y)+2};
  assert.equal(isFoodInteractionPathClear(player,buried),false);
  assert.equal(canBiteMeat({...player,depth:buried.depth-5},buried,1),false,'even a nearby mouth cannot eat through the bed');
  const ink:InkCloud={id:'ink',sourceId:'octopus',x:player.x+20,y:player.y,depth:player.depth!,radius:30,age:1,lifetime:5};
  assert.ok(canBiteMeat(player,meat,1,[ink]),'close-range sense remains usable inside ink');
  assert.equal(canBiteMeat({...player,size:71},{...meat,x:player.x+100},1,[ink]),false,'larger mouth reach does not give sight through distant ink');
});

test('a real killed prey can be bitten as meat before body contact, with one meal and one reward',()=>{
  const {sim,player}=ocean();
  const shrimp:Food={id:'dinner',kind:'shrimp',species:'prawn',x:player.x+43,y:player.y,depth:player.depth!+18,size:5,value:2};
  sim.foods.push(shrimp);
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:shrimp.id});sim.step(.05);
  assert.equal(player.lastAttack?.kind,'kill');assert.equal(player.food,0);
  const meat=sim.foods.find(food=>food.sourceId===shrimp.id)!;assert.ok(meat);
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:false});
  for(let i=0;i<12;i++)sim.step(.05);
  assert.ok(Math.hypot(meat.x-player.x,meat.y-player.y,meat.depth!-player.depth!)>player.size+meat.size+3);
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:meat.id});sim.step(.05);
  assert.equal(player.lastAttack?.kind,'eat');assert.equal(player.lastAttack?.targetKind,'meat');
  assert.equal(player.lastAttack?.targetId,meat.id);assert.equal(player.lastAttack?.damage,undefined);
  assert.equal(player.food,2);assert.equal(player.recentMeals?.length,1);assert.equal(player.recentMeals?.[0].kind,'shrimp');
  assert.equal(player.runCoins,2);assert.deepEqual(sim.drainRewards().map(reward=>[reward.coins,reward.xp]),[[2,2]]);
  assert.equal(sim.foods.includes(meat),false);
  for(let i=0;i<14;i++)sim.step(.05);
  assert.equal(player.food,2);assert.deepEqual(sim.drainRewards(),[]);
});

test('explicit active bait is reachable by the mouth while automatic hooking keeps its old small contact area',()=>{
  const {sim,player}=ocean();
  const hook:Hazard={id:'bait-target',kind:'hook',x:player.x+40,y:player.y,depth:player.depth,radius:22,phase:0,state:'active',age:0,activeDuration:25,bait:{size:6,value:2,available:true}};
  sim.hazards.push(hook);sim.step(.05);
  assert.equal(player.fishing,null);assert.equal(player.food,0,'proximity alone has not expanded to bite reach');
  assert.equal(getHookBaitTarget(hook)?.id,hook.id);assert.ok(canBiteHookBait(player,hook));
  assert.equal(canTakeHookBait({...player,invulnerable:1},hook),false);
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:hook.id});sim.step(.05);
  assert.equal(player.lastAttack?.kind,'eat');assert.equal(player.lastAttack?.targetKind,'bait');
  assert.equal(sim.players.get(player.id)?.fishing?.hookId,hook.id);assert.equal(hook.hookedPlayerId,player.id);assert.equal(hook.bait?.available,false);
  assert.equal(player.food,2);assert.equal(player.recentMeals?.length,1);assert.equal(player.recentMeals?.[0].kind,'bait');
  assert.equal(player.runCoins,0);assert.deepEqual(sim.drainRewards(),[]);
});

test('meat bites use the existing cooldown and an unavailable selected meal never redirects to its neighbour',()=>{
  const {sim,player}=ocean();
  const first:Food={id:'first',kind:'meat',x:player.x+40,y:player.y,depth:player.depth,size:6,value:2,expiresAt:25};
  const second:Food={...first,id:'second',x:player.x+42};sim.foods.push(first,second);
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:first.id});sim.step(.05);
  const event=player.lastAttack?.id;
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:second.id});sim.step(.05);
  assert.equal(player.lastAttack?.id,event);assert.equal(player.food,2);assert.ok(sim.foods.includes(second));
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:false});for(let i=0;i<12;i++)sim.step(.05);
  sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:first.id});sim.step(.05);
  assert.equal(player.lastAttack?.kind,'miss');assert.ok(sim.foods.includes(second));assert.equal(player.food,2);
});
