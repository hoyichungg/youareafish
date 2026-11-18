import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WORLD,STAGES,type Boat,type Castaway,type Player,type RoomSnapshot,type Seagull,type Food } from '../shared/types.ts';
import { getBoatRoll,getBoatCrewPosition } from '../shared/surface-hunt.ts';
import { createFishingBoat } from '../src/surface-vessel-model.ts';
import { SurfaceActorsRenderer } from '../src/surface-actors-renderer.ts';
import { surfaceAbility } from '../src/surface-abilities.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { HuntAssist } from '../src/hunt-assist.ts';

const world=(position:{x:number;y:number;depth?:number})=>new THREE.Vector3(position.x-WORLD.width/2,700-(position.depth??0),position.y-WORLD.height/2);
const boat=(extra:Partial<Boat>={}):Boat=>({id:'boat',kind:'hook',x:600,y:1050,depth:0,angle:.7,state:'floating',age:0,crewReleased:false,...extra});
const player=(extra:Partial<Player>={}):Player=>({id:'fish',name:'魚',color:'#f6bf64',x:600,y:1050,depth:-60,size:28,stage:2,food:STAGES[extra.stage??2].min,hp:100,stamina:100,boosting:false,invulnerable:0,joinedAt:0,survived:0,deathReason:null,alive:true,angle:0,pitch:0,species:'sea-bass',airborne:{velocity:{x:160,y:0,depth:0},elapsed:.5,threatened:false},...extra});
const bird=(id='bird',x=650,state:Seagull['state']='circling'):Seagull=>({id,x,y:1050,depth:-60,angle:0,state,targetId:null,size:18,hp:12,maxHp:12});
const castaway=(extra:Partial<Castaway>={}):Castaway=>({id:'crew',kind:'castaway',boatId:'boat',x:680,y:1050,depth:10,angle:0,phase:'swimming',age:0,velocity:{x:0,y:0,depth:0},size:18,hp:18,maxHp:18,value:8,expiresAt:60,...extra});
const input={x:.2,y:0,dive:-.1,boost:false,bite:true,heading:{x:1,y:0,depth:0}};

test('surface unlock instructions use actual fish size and the selected species growth stages',()=>{
  for(const [species,birdStage,boatStage]of [['sea-bass',2,4],['reef-shark',1,3],['grouper',1,3]] as const) {
    const small=player({species,size:16,stage:0});
    assert.equal(surfaceAbility(small,'bird').firstStage,birdStage);assert.equal(surfaceAbility(small,'boat').firstStage,boatStage);
    assert.match(surfaceAbility(small,'bird').label,new RegExp(`再長大 ${birdStage} 階`));
  }
  assert.equal(surfaceAbility(player({stage:1,size:32.55,species:'reef-shark'}),'bird').unlocked,true);
  assert.equal(surfaceAbility(player({stage:4,size:45.99}),'boat').unlocked,false);
  assert.equal(surfaceAbility(player({stage:3,size:46}),'boat').unlocked,true);
});

test('a normal leap preserves only genuinely held bite controls, with movement cleared and no sticky attack after reset',()=>{
  for(const key of ['KeyF','TouchBite']) {
    const controls=new SwimControls();controls.press(key);controls.press('KeyW');controls.press('Space');controls.setTouch(.4,-.3);
    controls.enterAirborne(.3,.5);const airborne=controls.step(.05);
    assert.equal(airborne.bite,true);assert.equal(airborne.boost,false);assert.equal(Math.hypot(airborne.x,airborne.y,airborne.dive??0),0);
    assert.equal(controls.getHuntIntent().cancelled,true);
    controls.release(key);assert.equal(controls.step(.05).bite,false);
    controls.press(key);controls.reset();assert.equal(controls.step(.05).bite,false);
  }
  const click=new SwimControls();click.beginMouse(10,10);click.endMouse();click.enterAirborne(0,0);
  assert.equal(click.step(.05).bite,false,'an old click pulse must not become a held airborne attack');
});

test('airborne bites select only a nearby edible bird without changing input motion or ballistic velocity',()=>{
  const fish=player(),flight={...fish.airborne!.velocity},hunt=new HuntAssist();
  const state={foods:[] as Food[],predators:[],seagulls:[bird('carrying',630,'carrying'),bird('bird',650)]};
  const result=hunt.update(fish,state,input,{held:true,heldSeconds:.6,cancelled:true},.05);
  assert.equal(result.input.biteTargetId,'bird');assert.equal(result.steering,false);
  assert.equal(result.input.x,input.x);assert.equal(result.input.y,input.y);assert.equal(result.input.dive,input.dive);assert.deepEqual(result.input.heading,input.heading);
  assert.deepEqual(fish.airborne!.velocity,flight);
  const noChain=hunt.update(fish,{...state,seagulls:[bird('other',645)]},input,{held:true,heldSeconds:.7,cancelled:true},.05);
  assert.equal(noChain.input.bite,false);assert.equal(noChain.view.targetId,undefined);
  const shortTap=new HuntAssist().update(fish,state,input,{held:false,heldSeconds:0,cancelled:false},0);
  assert.equal(shortTap.input.biteTargetId,'bird');assert.equal(shortTap.steering,false);
  const small=new HuntAssist().update(player({size:27.9}),state,input,{held:true,heldSeconds:.6,cancelled:false},.05);
  assert.equal(small.input.biteTargetId,undefined);
});

test('held airborne attacks wait for actual bite range while a short released tap can still miss',()=>{
  for(const key of ['KeyF','TouchBite']) {
    const controls=new SwimControls(),hunt=new HuntAssist(),fish=player();
    controls.press(key);controls.step(.1);controls.step(.1);controls.enterAirborne(0,0);
    assert.equal(controls.getHuntIntent().heldSeconds,.2);
    const state={foods:[] as Food[],predators:[],seagulls:[bird('bird',850)]};
    const waiting=hunt.update(fish,state,controls.step(0),controls.getHuntIntent(),0);
    assert.equal(waiting.input.bite,false,'the immediate leap packet must not waste the bite cooldown');
    const contact=hunt.update(fish,{...state,seagulls:[bird('bird',650)]},controls.step(.05),controls.getHuntIntent(),.05);
    assert.equal(contact.input.bite,true);assert.equal(contact.input.biteTargetId,'bird');assert.equal(contact.steering,false);
    const outOfRange=hunt.update(fish,state,controls.step(.05),controls.getHuntIntent(),.05);
    assert.equal(outOfRange.input.bite,false);assert.deepEqual(outOfRange.input.heading,contact.input.heading);
    const tap=new SwimControls();tap.press(key);tap.release(key);
    const missed=new HuntAssist().update(fish,state,tap.step(0),tap.getHuntIntent(),0);
    assert.equal(missed.input.bite,true);assert.equal(missed.input.biteTargetId,undefined);assert.equal(missed.steering,false);
    controls.reset();assert.equal(controls.step(0).bite,false);
  }
});

test('underwater pursuit waits for a castaway to land, then follows that person and their own meat',()=>{
  const fish=player({airborne:null,depth:30}),person=castaway(),hunt=new HuntAssist(),intent={held:true,heldSeconds:.5,cancelled:false};
  const falling=hunt.update(fish,{foods:[],predators:[],castaways:[{...person,phase:'falling'}]},input,{held:false,heldSeconds:0,cancelled:false},.05);
  assert.equal(falling.view.targetId,undefined);
  const chase=hunt.update(fish,{foods:[],predators:[],castaways:[person]},input,intent,.05);
  assert.equal(chase.view.targetId,person.id);assert.equal(chase.steering,true);
  const drop:Food={id:'meat',kind:'meat',x:person.x,y:person.y,depth:20,size:6,value:8,sourceId:person.id,sourceKind:'castaway',expiresAt:25};
  const other:Food={...drop,id:'other-meat',sourceId:'other-person',x:fish.x+40};
  const collect=hunt.update(fish,{foods:[other,drop],predators:[],castaways:[],time:1},input,intent,.05);
  assert.equal(collect.view.phase,'collecting');assert.equal(collect.view.targetId,drop.id);
  assert.equal(collect.input.biteTargetId,drop.id,'the closer unrelated meal cannot replace the original castaway source');
  const finished=hunt.update(fish,{foods:[other],predators:[],castaways:[],time:1.1},input,intent,.05);
  assert.equal(finished.view.phase,'finished');assert.equal(finished.input.bite,false);assert.equal(finished.steering,false);
});

test('the model chest follows the same rotating boat anchor used for crew ejection',()=>{
  for(const kind of ['hook','net'] as const) {
    const rig=createFishingBoat(kind);
    for(const angle of [0,.7,2.4])for(const rollDirection of [-1,1] as const)for(const age of [0,.35,.7,1.2]) {
      const state=boat({kind,state:'capsizing',age,angle,rollDirection});rig.group.position.copy(world(state));rig.group.rotation.set(getBoatRoll(state),-angle,0,'YXZ');rig.group.updateMatrixWorld(true);
      assert.ok(rig.person.getWorldPosition(new THREE.Vector3()).distanceTo(world(getBoatCrewPosition(state)))<1e-8);
    }
  }
});

test('a stable boat survives gear changes and its single visible crew continues into a castaway',()=>{
  const parent=new THREE.Group(),renderer=new SurfaceActorsRenderer(parent),initial=boat({state:'capsizing',age:.35});
  const state={time:1,boats:[initial],castaways:[],hazards:[]} as unknown as RoomSnapshot;
  const splashes:string[]=[];const update=(next:RoomSnapshot)=>renderer.update(next,1,next.time,.05,()=>0,(id)=>splashes.push(id));
  update(state);const rig=renderer.getBoatRig(initial.id)!;const launch=world(getBoatCrewPosition(initial));
  update({...state,hazards:[]});assert.equal(renderer.getBoatRig(initial.id),rig);
  const person=castaway({...getBoatCrewPosition(initial),phase:'falling',velocity:{x:10,y:50,depth:-70}});
  update({...state,boats:[{...initial,crewReleased:true}],castaways:[person]});
  assert.equal(rig.person.visible,false);assert.ok(renderer.getCastawayPosition(person.id)!.distanceTo(launch)<1e-8);
  update({...state,boats:[{...initial,crewReleased:true}],castaways:[{...person,phase:'swimming',depth:10,age:0}]});
  assert.equal(splashes.filter(id=>id===`castaway-${person.id}`).length,1);
  renderer.clear();assert.equal(parent.children.length,0);
});
