import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation,creatureSeafloorLimit } from '../server/simulation.ts';
import { SPECIES,getSpecies,playerSeafloorLimit } from '../shared/ecology.ts';
import { getFoodWebProfile,canPreyOn } from '../shared/food-web.ts';
import { getInjuryResponseProfile } from '../shared/injury-response.ts';
import { getProactivePredatorProfile } from '../shared/proactive-predators.ts';
import { STAGES, WORLD,type Food,type Vec } from '../shared/types.ts';

const dt=.05;
const point=(v:Vec)=>({x:v.x,y:v.y,depth:v.depth??260});
const distance=(a:Vec,b:Vec)=>Math.hypot(a.x-b.x,a.y-b.y,(a.depth??260)-(b.depth??260));

test('QA catalog: every species has a resolved modeled diet and injury response, and noncarnivores gain no proactive player attacks',()=>{
  assert.equal(new Set(SPECIES.map(species=>species.id)).size,SPECIES.length);
  for(const species of SPECIES){
    const entity={id:species.id,species:species.id,kind:species.predator??species.kind,size:species.sizeRange[1],x:0,y:0,depth:species.minDepth};
    const diet=getFoodWebProfile(entity),injury=getInjuryResponseProfile(entity);
    assert.ok(diet,`${species.id} needs an explicit modeled diet instead of an accidental fallback`);
    for(const id of diet.preySpecies)assert.ok(getSpecies(id),`${species.id} references missing prey ${id}`);
    for(const value of [injury.cruiseSpeed,injury.escapeSpeed,injury.acceleration,injury.turnRate,injury.burstSeconds,injury.cooldownSeconds])assert.ok(Number.isFinite(value)&&value>=0,species.id);
    if(diet.diet!=='carnivore')assert.equal(getProactivePredatorProfile(entity),undefined,`${species.id}: herbivory/filtering does not grant a player attack`);
    if(['herbivore','passive'].includes(diet.diet))assert.deepEqual(diet.preySpecies,[],`${species.id} must not invent living prey to implement an unmodeled diet`);
    const self={...entity,id:`second-${species.id}`,size:species.sizeRange[0]};
    assert.equal(canPreyOn(entity,self),false,'same-species exclusion remains intact');
  }
});

test('QA sperm whale: lawful squid above and below are reached in continuous 3D pursuit, consumed once, then breathing still wins',()=>{
  for(const delta of [-350,350]){
    const sim=createSimulation(`VERTICAL-SQUID-${delta}`,false,()=>.99);
    sim.foods.length=sim.predators.length=sim.hazards.length=sim.seagulls.length=sim.boats.length=0;sim.event.remaining=sim.weather.remaining=10000;
    const whale:Food={id:'sperm-hunter',kind:'whale',species:'sperm-whale',x:15000,y:10000,depth:1600,size:260,value:45,angle:0,diveState:{phase:'foraging',remaining:25,targetDepth:1600}};
    const squid:Food={id:'squid-meal',kind:'squid',species:'glass-squid',x:15320,y:10000,depth:1600+delta,size:20,value:8,angle:0};
    for(const entity of [whale,squid]){const species=getSpecies(entity.species)!;assert.ok(entity.depth!>=species.minDepth&&entity.depth!<=species.maxDepth);assert.ok(entity.depth!<creatureSeafloorLimit(species,entity.size,entity.x,entity.y));}
    sim.foods.push(whale,squid);const phases=new Set<string>();let changedDepth=false,ate=false,breathing=0,descended=false;
    for(let i=0;i<1600&&!descended;i++){
      const before=point(whale),preyBefore=point(squid),preyHP=squid.hp,oldPhase=whale.diveState!.phase;
      sim.hazards.length=0;sim.seagulls.length=0;sim.step(dt);
      assert.ok(Math.abs(whale.depth!-before.depth)<=90*dt+1e-6,'hunting cannot teleport vertically to a different water layer');
      assert.ok(distance(before,whale)<=200*dt+1e-6);assert.ok(whale.depth!<=creatureSeafloorLimit(getSpecies(whale.species)!,whale.size,whale.x,whale.y)+1e-6);
      if(whale.huntState)phases.add(whale.huntState.phase);
      if(!ate)changedDepth ||= Math.sign(delta)*(whale.depth!-1600)>100;
      if(preyHP!==undefined&&squid.hp!<preyHP)assert.ok(Math.min(distance(before,preyBefore),distance(whale,preyBefore))<=whale.size+squid.size,'only a physically reached squid is harmed');
      if(!sim.foods.includes(squid)){ate=true;assert.equal(sim.foods.some(food=>food.sourceId===squid.id),false);}
      if(whale.diveState!.phase==='ascending'){assert.ok(whale.depth!<=before.depth);assert.notEqual(whale.huntState?.targetId,squid.id);}
      if(whale.diveState!.phase==='breathing'){breathing+=dt;assert.equal(whale.depth,8);}
      descended=oldPhase==='breathing'&&whale.diveState!.phase==='descending';
      assert.equal(sim.players.size,0);assert.deepEqual(sim.drainRewards(),[]);
    }
    assert.ok(ate&&changedDepth&&phases.has('warning')&&phases.has('sated'),`${delta}: the whale must genuinely close depth and consume its squid`);
    assert.ok(descended&&breathing>=7.9&&breathing<=8.1,'the original breathing interval completes after hunting, without timer resets');
  }
});

test('QA streaming: moving explorers encounter all six new sharks without replacing visible animals or crossing habitat limits',t=>{
  const expected=['blue-shark','scalloped-hammerhead','tiger-shark','shortfin-mako','goblin-shark','bluntnose-sixgill-shark'],seen=new Set<string>();
  let created=0,preservedChecks=0;
  for(const seed of [11,37,81,149,263,401]){
    let randomState=seed;const random=()=>{randomState=(Math.imul(randomState,1664525)+1013904223)>>>0;return randomState/4294967296;};
    const sim=createSimulation(`SHARK-STREAM-${seed}`,false,random);sim.event.remaining=sim.weather.remaining=10000;
    const players=[[8500,3500,600],[12000,10500,1600],[17000,17000,2400]].map(([x,y,depth],i)=>{
      const player=sim.addPlayer(`explorer-${i}`,`探索${i}`,'#8cdbcf');Object.assign(player,{x,y,depth,stage:4,food:STAGES[4].min,size:46,invulnerable:10000,angle:0});
      player.depth=Math.min(depth,playerSeafloorLimit(x,y,player.size));return player;
    });
    let known=new Set(sim.predators.map(predator=>predator.id));
    for(let step=0;step<600;step++){
      const before=sim.predators.map(predator=>({entity:predator,position:point(predator),near:players.some(player=>distance(player,predator)<2200+predator.size)}));
      for(const player of players)sim.setInput(player.id,{x:1,y:0,dive:0,boost:false,bite:false,heading:{x:1,y:0,depth:0}});
      sim.hazards.length=0;sim.seagulls.length=0;sim.step(.15);
      assert.ok(sim.populationCount<=180);assert.ok(sim.predators.length<=6,'three explorers share the bounded predator population');
      for(const old of before)if(old.near&&players.some(player=>distance(player,old.entity)<2200+old.entity.size)){
        preservedChecks++;
        assert.ok(sim.predators.some(predator=>predator.id===old.entity.id)||(old.entity.hp??1)<=0,`streaming cannot remove a still-nearby live ${old.entity.species}; seed=${seed}, time=${sim.time}, nearest=${Math.min(...players.map(player=>distance(player,old.entity)))}`);
      }
      for(const predator of sim.predators){
        const species=getSpecies(predator.species)!;
        assert.ok(predator.depth!>=species.minDepth-1e-6&&predator.depth!<=species.maxDepth+1e-6,`${predator.species} must remain in its selected water layer`);
        assert.ok(predator.x>=0&&predator.x<=WORLD.width&&predator.y>=0&&predator.y<=WORLD.height);
        if(!known.has(predator.id)){
          created++;if(expected.includes(predator.species!))seen.add(predator.species!);
          assert.equal(predator.kind,species.predator);
          for(const player of players)assert.ok(distance(player,predator)>=900+predator.size-1e-6,'new sharks appear in the outer ecology ring, not on top of a player');
        }
      }
      known=new Set(sim.predators.map(predator=>predator.id));
    }
  }
  t.diagnostic(`natural streamed predators: ${created}; nearby survival checks: ${preservedChecks}; new sharks: ${[...seen].sort().join(', ')}`);
  assert.ok(created>12&&preservedChecks>100);assert.deepEqual([...seen].sort(),[...expected].sort());
});
