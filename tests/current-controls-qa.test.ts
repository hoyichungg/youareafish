import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import { playerSeafloorLimit } from '../shared/ecology.ts';
import { canBiteMeat } from '../shared/food-interaction.ts';
import { getPlayableFish } from '../shared/playable-fish.ts';
import { STAGES, type Food, type Hazard, type Player, type RoomSnapshot, type Vec } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const neutral = { x: 0, y: 0, dive: 0, boost: false, bite: false };
const distance = (a: Vec, b: Vec) => Math.hypot(a.x-b.x, a.y-b.y, (a.depth??260)-(b.depth??260));
function ocean(species = 'sea-bass', stage = 0) {
  const sim = createSimulation('CURRENTQA', false, () => .5);
  const player = sim.addPlayer('hunter', '洋流驗收魚', '#8cdbcf', species);
  Object.assign(player, { x: 14000, y: 10800, depth: 100, angle: Math.PI, pitch: 0, stage, food: STAGES[stage].min,
    size: STAGES[stage].size * getPlayableFish(species)!.sizeMultiplier, invulnerable: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  sim.event = { ...sim.event, kind: 'current', remaining: 1000, direction: { x: 1, y: 0, depth: 0 } };
  sim.weather = { ...sim.weather, kind: 'storm', intensity: 1, remaining: 1000, direction: { x: 1, y: 0, depth: 0 } };
  // Let the real weather/current settle before judging a target approach.
  for (let i=0;i<100;i++) { sim.setInput(player.id, neutral); sim.step(dt); }
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  return { sim, player };
}
function bait(point: Vec): Hazard {
  return { ...point, id: 'selected-hook', kind: 'hook', radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30,
    hookedPlayerId: null, bait: { size: 6, value: 2, available: true } };
}
function realMeat(sim: OceanSimulation, point: Vec, toxic = false) {
  const harvester = sim.addPlayer('harvester', '備餐魚', '#ddd'); sim.foods.length = 0;
  Object.assign(harvester, { x: point.x-43, y: point.y, depth: point.depth, angle: 0, pitch: 0, invulnerable: 0 });
  const prey: Food = { ...point, id: 'real-prey', kind: toxic ? 'pufferfish' : 'shrimp', species: toxic ? 'pufferfish' : 'prawn', size: toxic ? 20 : 6, value: 2, angle: 0 };
  sim.foods.push(prey);
  for (let i=0;sim.foods.includes(prey)&&i<60;i++) {
    sim.setInput(harvester.id, { ...aimAt(harvester,prey,false), biteTargetId: prey.id }); sim.step(dt);
  }
  assert.equal(harvester.lastAttack?.kind, 'kill');
  const meat = sim.foods.find(food => food.kind==='meat'&&food.sourceId===prey.id);
  assert.ok(meat, 'food must come from a real attack, not an injected meal outcome');
  assert.equal(harvester.food, 0); assert.deepEqual(sim.drainRewards(), []); sim.removePlayer(harvester.id);
  return meat;
}
function driver(sim: OceanSimulation, player: Player, keep: () => void = () => {}) {
  const controls = new SwimControls(), assist = new HuntAssist(); controls.reset(player.angle,player.pitch??0);
  let tick = 0, snapshot: RoomSnapshot = structuredClone(sim.snapshot());
  return { controls, step() {
    keep(); if(tick++%2===0)snapshot=structuredClone(sim.snapshot());
    const output=assist.update(snapshot.players.find(fish=>fish.id===player.id)!,snapshot,controls.step(dt),controls.getHuntIntent(),dt);
    if(output.steering)controls.adoptHeading(output.input.heading);
    assert.ok(Math.hypot(output.input.x,output.input.y,output.input.dive??0)<=1+1e-8);
    sim.setInput(player.id,output.input);sim.step(dt);
    assert.ok(player.depth!<=playerSeafloorLimit(player.x,player.y,player.size,player.pitch)+1e-7);
    assert.equal(player.airborne,null);assert.equal(player.netCapture,null);assert.equal(player.seagullStruggle,null);
    return output;
  } };
}

test('QA current controls: normal held F actually collects meat, takes bait and defeats fleeing prawns against combined current and storm', t => {
  const results: Array<{fish:string;target:string;direction:string;seconds:number}> = [];
  for(const [species,stage] of [['sea-bass',0],['grouper',4]] as const) for(const kind of ['meat','bait','prawn'] as const) for(const direction of ['upstream','across'] as const) {
    const {sim,player}=ocean(species,stage);
    const point={x:player.x+(direction==='upstream'?-220:0),y:player.y+(direction==='across'?220:0),depth:player.depth};
    player.angle=direction==='upstream'?Math.PI:Math.PI/2;
    const target: Food|Hazard = kind==='meat'?realMeat(sim,point):kind==='bait'?bait(point):{...point,id:'fleeing-prawn',kind:'shrimp',species:'prawn',size:6,value:2,angle:player.angle};
    if(kind==='bait')sim.hazards.push(target as Hazard); else if(kind==='prawn')sim.foods.push(target as Food);
    const sourceId=target.id,allowedIds=new Set([sourceId]);
    const keep=()=>{sim.foods.splice(0,sim.foods.length,...sim.foods.filter(food=>food.id===sourceId||food.sourceId===sourceId));};
    const drive=driver(sim,player,keep),before=player.food,start=sim.time; let killed=false;
    drive.controls.press('KeyF');
    for(let i=0;player.food===before&&i<160;i++) {
      for(const food of sim.foods)if(food.kind==='meat'&&food.sourceId===sourceId)allowedIds.add(food.id);
      const output=drive.step();
      if(output.input.biteTargetId)assert.ok(allowedIds.has(output.input.biteTargetId), 'a held lock never redirects to another creature or unrelated meat');
      if(player.lastAttack?.kind==='kill'&&player.lastAttack.targetId===sourceId)killed=true;
    }
    const label=`${species}/${kind}/${direction}`;
    assert.equal(player.food,before+2,`${label}: ordinary controls must complete the actual meal`);
    assert.equal(player.recentMeals?.length,1,label);assert.equal(player.hp,100,label);assert.equal(player.poison,null,label);
    if(kind==='prawn')assert.equal(killed,true,`${label}: living prey must be defeated first`);
    if(kind==='bait') {
      assert.equal(player.fishing?.hookId,sourceId);assert.equal((target as Hazard).hookedPlayerId,player.id);
      assert.equal((target as Hazard).bait?.available,false);assert.equal(player.runCoins,0);assert.deepEqual(sim.drainRewards(),[]);
    } else {
      assert.equal(player.fishing,null);assert.equal(player.runCoins,2);
      assert.deepEqual(sim.drainRewards().map(reward=>[reward.coins,reward.xp]),[[2,2]]);
    }
    results.push({fish:species,target:kind,direction,seconds:Number((sim.time-start).toFixed(2))});
    drive.controls.release('KeyF');for(let i=0;i<12;i++)drive.step();
    assert.equal(player.food,before+2);assert.deepEqual(sim.drainRewards(),[]);
  }
  t.diagnostic(JSON.stringify(results));
});

test('QA current controls: releasing an approach cancels thrust and bite while allowing only modest environmental drift', () => {
  for(const key of ['KeyF','TouchBite']) {
    const {sim,player}=ocean('grouper',4),hook=bait({x:player.x-235,y:player.y,depth:player.depth});sim.hazards.push(hook);
    const drive=driver(sim,player);drive.controls.press(key);
    for(let i=0;i<5;i++)drive.step();assert.equal(player.food,STAGES[4].min);assert.equal(player.fishing,null);
    drive.controls.release(key);const stopped={x:player.x,y:player.y,depth:player.depth};
    for(let i=0;i<20;i++) {
      const output=drive.step();assert.equal(output.steering,false);assert.equal(output.input.bite,false);
      assert.equal(Math.hypot(output.input.x,output.input.y,output.input.dive??0),0);
    }
    assert.ok(distance(player,stopped)>0,'the ocean still has a gentle drift');
    assert.ok(distance(player,stopped)<20,'one second of release does not sweep the slow fish away');
    assert.equal(player.food,STAGES[4].min);assert.equal(player.fishing,null);assert.equal(hook.bait?.available,true);
  }
});

test('QA current controls: a reachable toxic drop never becomes an automatic held meal or a new target through environmental drift', () => {
  const {sim,player}=ocean();
  const meat=realMeat(sim,{x:player.x-43,y:player.y,depth:player.depth},true);
  player.angle=Math.atan2(meat.y-player.y,meat.x-player.x);
  assert.equal(meat.toxic,true);
  assert.equal(canBiteMeat(player,meat,sim.time,sim.inkClouds),true,'the poisonous meal must really be reachable at the first held input');
  const drive=driver(sim,player);drive.controls.press('KeyF');
  for(let i=0;i<20;i++) {
    const output=drive.step();assert.equal(output.input.bite,false);assert.equal(output.steering,false);
    assert.ok(sim.foods.includes(meat));assert.equal(player.food,0);assert.equal(player.poison,null);
  }
  assert.deepEqual(sim.drainRewards(),[]);
});
