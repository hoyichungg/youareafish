import test from 'node:test';
import assert from 'node:assert/strict';
import { SwimControls } from '../src/swim-controls.ts';
import { HuntAssist } from '../src/hunt-assist.ts';
import type { Food, Player } from '../shared/types.ts';

test('a bite tapped entirely between network sends survives without adding movement',()=>{
  for(const key of ['KeyF','TouchBite']) {
    const controls=new SwimControls();controls.press(key);controls.release(key);
    const next=controls.step(.05);
    assert.equal(next.bite,true,`${key} must survive a tap shorter than the 50ms send interval`);
    assert.equal(Math.hypot(next.x,next.y,next.dive??0),0);
    for(let i=0;i<6;i++)controls.step(.05);
    assert.equal(controls.step(.05).bite,false,'a short tap cannot become a stuck attack');
  }
});

test('a held bite stops on release and focus or modal resets cancel unsent taps',()=>{
  const controls=new SwimControls();controls.press('KeyF');
  for(let i=0;i<20;i++)assert.equal(controls.step(.05).bite,true);
  controls.release('KeyF');assert.equal(controls.step(.05).bite,false);
  for(const key of ['KeyF','TouchBite']) {
    controls.press(key);controls.release(key);controls.reset(Math.PI/2,.2);
    assert.equal(controls.step(.05).bite,false,'reset must cancel the unsent action');
  }
});

test('a bite pulse never becomes a held hunt gesture',()=>{
  const controls=new SwimControls();controls.press('KeyF');controls.release('KeyF');
  assert.equal(controls.step(.05).bite,true);assert.deepEqual(controls.getHuntIntent(),{held:false,heldSeconds:0,cancelled:false});
  controls.reset();controls.beginMouse(40,40);controls.endMouse();
  assert.equal(controls.step(.05).bite,true);assert.equal(controls.getHuntIntent().held,false);
});

test('manual steering or stale-state cancellation owns the rest of a hunt hold',()=>{
  const takeovers=[
    (controls:SwimControls)=>{controls.press('KeyS');controls.release('KeyS');},
    (controls:SwimControls)=>{controls.press('KeyD');controls.release('KeyD');},
    (controls:SwimControls)=>controls.drag(20,-5),
    (controls:SwimControls)=>{controls.setTouch(.5,0);controls.setTouch(0,0,false);},
    (controls:SwimControls)=>controls.cancelHunt(),
  ];
  for(const takeover of takeovers) {
    const controls=new SwimControls();controls.press('KeyF');controls.step(.1);controls.step(.1);
    assert.ok(controls.getHuntIntent().heldSeconds>=.18);takeover(controls);
    controls.step(.1);assert.equal(controls.getHuntIntent().cancelled,true);
    controls.release('KeyF');controls.press('KeyF');controls.step(.05);
    assert.deepEqual(controls.getHuntIntent(),{held:true,heldSeconds:.05,cancelled:false});
    controls.reset();assert.equal(controls.getHuntIntent().held,false);
  }
});

test('releasing assisted steering keeps the adopted heading for manual movement',()=>{
  const controls=new SwimControls(),heading={x:0,y:Math.cos(Math.PI/6),depth:-.5};
  controls.press('KeyF');controls.step(.1);controls.adoptHeading(heading);controls.release('KeyF');
  controls.press('KeyW');const manual=controls.step(.05);
  assert.ok(Math.abs(manual.heading.x-heading.x)<1e-8);assert.ok(Math.abs(manual.heading.y-heading.y)<1e-8);assert.ok(Math.abs(manual.heading.depth-heading.depth)<1e-8);
  assert.equal(manual.x,manual.heading.x);assert.equal(manual.y,manual.heading.y);assert.equal(manual.dive,manual.heading.depth);
});

test('the immediate short-tap release packet names the preview target without starting a chase',()=>{
  const player={id:'player',x:0,y:0,depth:260,angle:0,pitch:0,size:16,stage:0,alive:true} as Player;
  const foods:Food[]=[
    {id:'near-side',kind:'fish',x:20,y:25,depth:260,size:30,value:2},
    {id:'aimed',kind:'fish',x:50,y:0,depth:260,size:10,value:2},
  ];
  for(const key of ['KeyF','TouchBite']) {
    const controls=new SwimControls(),hunt=new HuntAssist(),state={foods,predators:[]};
    const preview=hunt.update(player,state,controls.step(0),controls.getHuntIntent(),0);
    assert.equal(preview.view.targetId,'aimed');
    controls.press(key);controls.release(key);hunt.reset();
    const immediate=hunt.update(player,state,controls.step(0),controls.getHuntIntent(),0);
    assert.equal(immediate.input.bite,true);assert.equal(immediate.input.biteTargetId,'aimed');
    assert.equal(immediate.steering,false);assert.equal(Math.hypot(immediate.input.x,immediate.input.y,immediate.input.dive??0),0);
  }
});

test('a closed net cancels the current hunt while preserving head control and requires a fresh hold after release',()=>{
  const controls=new SwimControls(),hunt=new HuntAssist();
  const player={id:'fish',x:0,y:0,depth:260,angle:0,pitch:0,size:16,stage:0,alive:true} as Player;
  const state={foods:[{id:'target',kind:'fish',x:100,y:0,depth:260,size:10,value:2} as Food],predators:[]};
  controls.press('KeyF');controls.step(.1);
  const chase=hunt.update(player,state,controls.step(.1),controls.getHuntIntent(),.1);
  assert.equal(chase.steering,true);
  const captured={...player,netCapture:{netId:'net',elapsed:0}};
  controls.adoptHeading({x:Math.cos(.1),y:Math.sin(.1),depth:0});const input=controls.step(.05,true);
  const stopped=hunt.update(captured,state,input,controls.getHuntIntent(),.05);
  assert.equal(stopped.steering,false);assert.deepEqual(stopped.view,{phase:'idle'});
  assert.equal(stopped.input.bite,false);assert.equal(stopped.input.boost,false);assert.equal(stopped.input.biteTargetId,undefined);
  assert.equal(Math.hypot(stopped.input.x,stopped.input.y,stopped.input.dive??0),0);
  assert.deepEqual(stopped.input.heading,input.heading,'a captured fish can still turn to look around');
  assert.equal(hunt.update(player,state,controls.step(.05),controls.getHuntIntent(),.05).steering,false);
  controls.release('KeyF');hunt.update(player,state,controls.step(0),controls.getHuntIntent(),0);
  controls.press('KeyF');controls.step(.1);
  assert.equal(hunt.update(player,state,controls.step(.1),controls.getHuntIntent(),.1).steering,true);
});
