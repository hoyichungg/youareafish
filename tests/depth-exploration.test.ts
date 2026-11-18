import test from 'node:test';
import assert from 'node:assert/strict';
import { expeditionGoal,seafloorNotice } from '../src/exploration-guide.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import { benthicNavigation } from '../src/hunt-navigation.ts';
import { nearbyHint } from '../src/nearby-hint.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { STAGES,type Player,type Food } from '../shared/types.ts';

const player=(extra:Partial<Player>={}):Player=>({id:'small',alive:true,x:27200,y:10800,depth:260,stage:0,size:16,food:0,angle:0,pitch:0,visitedZones:[],...extra} as Player);
const input={x:0,y:0,dive:0,boost:false,bite:true,heading:{x:1,y:0,depth:0}};

test('exploration guidance follows visited water and terrain rather than growth requirements',()=>{
  for(const depth of [260,1500,3000,6000,8200]) {
    const small=player({depth}),expected=expeditionGoal(small,{});
    for(let stage=0;stage<STAGES.length;stage++) {
      const fish=player({depth,stage,size:STAGES[stage].size,food:STAGES[stage].min});
      assert.deepEqual(expeditionGoal(fish,{}),expected);
      assert.doesNotMatch(expected.title+expected.detail,/解鎖|成長點|先長大|可潛至/);
      assert.match(seafloorNotice(fish).text,/所有體型都能下潛/);
    }
  }
  const terrain=seafloorNotice(player({x:500,y:1100,depth:480,depthLimited:true}));
  assert.equal(terrain.limited,true);assert.match(terrain.text,/海床/);assert.doesNotMatch(terrain.text,/體型|成長/);
  assert.match(expeditionGoal(player({poison:{remaining:4,damagePerSecond:2}}),{}).title,/中毒/);
});

test('a stage-zero fish can acquire and approach prey in every deep zone',()=>{
  for(const depth of [1600,3000,6000,8500]) {
    const fish=player({depth}),prey:Food={id:'deep-prey',kind:'fish',species:'hadal-snailfish',x:fish.x+100,y:fish.y,depth:depth+20,size:10,value:2,hp:12,maxHp:12};
    const hunt=new HuntAssist(),state={foods:[prey],predators:[]};
    const preview=hunt.update(fish,state,{...input,bite:false},{held:false,heldSeconds:0,cancelled:false},0);
    assert.equal(preview.view.targetId,prey.id);
    const chase=hunt.update(fish,state,input,{held:true,heldSeconds:.3,cancelled:false},.05);
    assert.equal(chase.steering,true);assert.equal(chase.view.targetId,prey.id);assert.notEqual(chase.view.phase,'lost');assert.ok((chase.input.dive??0)>0);
  }
});

test('deep bottom pursuit retains body clearance without a growth-stage ceiling',()=>{
  const x=27200,y=10800,floor=seafloorDepth(x,y),fish=player({x:x-70,y,depth:floor-100});
  const prey:Food={id:'bottom',kind:'shrimp',species:'hadal-amphipod',x,y,depth:floor-8,size:10,value:2};
  const route=benthicNavigation(fish,prey);
  assert.ok(route);assert.equal(route.unreachable,false);assert.ok(route.throttle>0);assert.ok(route.pitch<=0);
});

test('visible deep hunters explain actual size danger without making peaceful deep animals hostile',()=>{
  const fish=player({depth:3000});
  const enemy:Food={id:'viper',species:'viperfish',kind:'fish',x:fish.x+65,y:fish.y,depth:3000,size:40,value:4,hp:80,maxHp:80,behavior:{state:'warning',remaining:.5,targetId:fish.id}};
  const threat=nearbyHint(fish,{foods:[enemy],predators:[]});
  assert.equal(threat?.danger,true);assert.match(threat!.advice,/蓄勢攻擊/);assert.match(threat!.advice,/一擊.*致命/);assert.doesNotMatch(threat!.advice,/反擊|解鎖/);
  const equal=nearbyHint(player({depth:3000,size:40}),{foods:[enemy],predators:[]});assert.doesNotMatch(equal!.advice,/一擊.*致命/);
  const peaceful:Food={...enemy,id:'dumbo',kind:'octopus',species:'dumbo-octopus',behavior:{state:'idle',remaining:0,targetId:null}};
  const quiet=nearbyHint(fish,{foods:[peaceful],predators:[]});assert.equal(quiet?.danger,false);assert.doesNotMatch(quiet!.advice,/主動捕獵|致命|攻擊/);
});
