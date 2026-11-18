import test from 'node:test';
import assert from 'node:assert/strict';
import { HuntAssist } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { nearbyHint } from '../src/nearby-hint.ts';
import { availableHuntTargets, type HuntOcean } from '../src/hunt-targets.ts';
import { benthicNavigation } from '../src/hunt-navigation.ts';
import { seafloorDepth, playerSeafloorLimit } from '../shared/ecology.ts';
import type { Food, Hazard, Player } from '../shared/types.ts';

const player={id:'fish',species:'sea-bass',x:400,y:1100,depth:260,angle:0,pitch:0,size:16,stage:0,hp:100,alive:true,invulnerable:0} as Player;
const meat=(id='meat',x=520):Food=>({id,x,y:1100,depth:260,kind:'meat',species:'anchovy',size:6,value:3,expiresAt:25});
const hook=(state:Hazard['state']='active'):Hazard=>({id:'hook',kind:'hook',x:510,y:1100,depth:260,radius:22,phase:0,state,bait:{size:6,value:2,available:true}});
const ocean=(foods:Food[]=[],hazards:Hazard[]=[]):HuntOcean=>({time:1,foods,predators:[],hazards});
const amount=(input:{x:number;y:number;dive?:number})=>Math.hypot(input.x,input.y,input.dive??0);
function begin(state:HuntOcean,fish=player) {
  const controls=new SwimControls(),hunt=new HuntAssist();controls.reset(fish.angle,fish.pitch);controls.press('KeyF');
  const sample=(next=state,nextPlayer=fish)=>{const result=hunt.update(nextPlayer,next,controls.step(.05),controls.getHuntIntent(),.05);if(result.steering)controls.adoptHeading(result.input.heading);return result;};
  return {controls,hunt,sample};
}

test('a loose meat target uses a stationary preview then a stable directed pickup, ending if another fish takes it',()=>{
  const state=ocean([meat()]),{controls,sample}=begin(state);
  const preview=sample();assert.equal(preview.view.targetKind,'meat');assert.equal(preview.input.biteTargetId,'meat');assert.equal(amount(preview.input),0);
  sample();sample();const collecting=sample();assert.equal(collecting.view.phase,'collecting');assert.ok(amount(collecting.input)>0);assert.equal(collecting.input.bite,false);
  const closer={...meat('other',430),kind:'fish' as const,hp:10,maxHp:10};state.foods.push(closer);
  assert.equal(sample().view.targetId,'meat');
  state.foods=state.foods.filter(food=>food.id!=='meat');const finished=sample();assert.equal(finished.view.phase,'finished');assert.equal(finished.input.bite,false);assert.equal(amount(finished.input),0);
  controls.release('KeyF');assert.equal(sample().steering,false);controls.press('KeyF');assert.equal(sample().view.targetId,closer.id);
});

test('bait selection and the existing nearby hint appear only for usable underwater gear and disclose hooking',()=>{
  for(const state of ['casting','retrieving'] as const) {
    const snapshot=ocean([], [hook(state)]);assert.equal(availableHuntTargets(player,snapshot).length,0);assert.equal(nearbyHint(player,snapshot),null);assert.equal(begin(snapshot).sample().view.targetId,undefined);
  }
  const state=ocean([], [hook()]),{sample}=begin(state);const preview=sample();
  assert.equal(preview.view.targetKind,'bait');assert.equal(preview.input.biteTargetId,'hook');assert.equal(amount(preview.input),0);
  const hint=nearbyHint(player,state,preview.view);assert.equal(hint?.name,'魚鉤上的餌');assert.match(hint!.advice,/咬下會上鉤/);assert.equal(hint?.danger,true);
  sample();sample();assert.equal(sample().view.phase,'approaching');state.hazards![0].hookedPlayerId='friend';
  const lost=sample();assert.equal(lost.view.phase,'lost');assert.equal(lost.input.bite,false);assert.equal(lost.view.targetId,undefined);
});

test('held F never emits an unassigned early bite for poisonous meat, including before the pursuit delay',()=>{
  const toxic={...meat('toxic',440),species:'pufferfish',toxic:true},state=ocean([toxic]),{sample}=begin(state);
  for(let i=0;i<8;i++){const result=sample();assert.equal(result.input.bite,false);assert.equal(amount(result.input),0);assert.equal(result.view.reason,'toxic');}
  const live={...toxic,kind:'pufferfish' as const,hp:10,maxHp:10},fight=begin(ocean([live]));assert.equal(fight.sample().input.biteTargetId,live.id);
  const drop={...toxic,id:'drop',sourceId:live.id};let result=fight.sample(ocean([drop]));for(let i=0;i<3;i++)result=fight.sample(ocean([drop]));
  assert.equal(result.view.reason,'toxic');assert.equal(result.input.bite,false);
});

test('meat pickup uses bite reach near the floor instead of asking a large body to overlap the morsel',()=>{
  const fish={...player,species:'reef-shark',size:71.3,stage:4,x:400,y:1100};
  fish.depth=playerSeafloorLimit(fish.x,fish.y,fish.size,0);
  const target={...meat('bottom-meat',460),depth:seafloorDepth(460,1100)-8};
  const nav=benthicNavigation(fish,target);assert.ok(nav);assert.equal(nav.unreachable,false);assert.ok(Math.abs(nav.pitch)<1e-8);assert.equal(nav.throttle,0);
  const {sample}=begin(ocean([target]),fish);sample();sample();sample();const pickup=sample();
  assert.equal(pickup.input.bite,true);assert.equal(pickup.input.biteTargetId,target.id);assert.equal(pickup.view.phase,'collecting');
});

test('snapshot time expires loose meat and manual forward movement cancels the whole held collection',()=>{
  const expired=ocean([meat()]);expired.time=26;assert.equal(availableHuntTargets(player,expired).length,0);
  const {sample,controls}=begin(ocean([meat()]));sample();sample();sample();assert.equal(sample().steering,true);
  controls.press('KeyW');const manual=sample();assert.equal(manual.view.phase,'manual');assert.equal(manual.steering,false);assert.equal(amount(manual.input),1);
  controls.release('KeyW');assert.equal(sample().view.phase,'manual');
});
