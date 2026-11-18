import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SharkMotionTracker, animateSharkRig, getSharkSwimmingProfile, limitSharkOrientation } from '../src/shark-motion.ts';
import { seafloorDepth } from '../shared/ecology.ts';

function swim(species:string,speed:number,frames=6) {
  const tracker=new SharkMotionTracker(),entity={id:'shark',species,x:8000,y:7000,depth:600,size:70,angle:0};
  let pose=tracker.update(entity,0,0);
  for(let tick=1;tick<=30;tick++) {
    entity.x+=speed*.1;
    for(let frame=0;frame<frames;frame++)pose=tracker.update(entity,tick*.1,.1/frames);
  }
  return pose;
}

test('shark propulsion measures real travel and keeps cadence across rendering rates',()=>{
  const idle=swim('blue-shark',0),cruise=swim('blue-shark',60),burst=swim('blue-shark',240);
  const lowFrameRate=swim('blue-shark',240,2);
  assert.equal(idle.speed,0);assert.ok(burst.speed>cruise.speed*3.9);
  assert.ok(burst.effort>cruise.effort);assert.ok(burst.phase>cruise.phase&&cruise.phase>idle.phase);
  assert.ok(burst.bodyAmplitude>cruise.bodyAmplitude&&burst.tailAmplitude>cruise.tailAmplitude);
  assert.ok(Math.abs(burst.speed-lowFrameRate.speed)<1e-8);
  assert.ok(Math.abs(burst.phase-lowFrameRate.phase)<.18);
  const mako=swim('shortfin-mako',180),goblin=swim('goblin-shark',180),sixgill=swim('bluntnose-sixgill-shark',180);
  assert.ok(mako.phase>goblin.phase*1.1,'a rigid-bodied mako takes faster strokes at the same travel speed');
  assert.ok(mako.bodyAmplitude<goblin.bodyAmplitude*.4);
  assert.ok(sixgill.tailAmplitude>mako.tailAmplitude*1.5);
});

test('3D ascent and wrapped heading changes drive pitch and banking without pectoral flapping',()=>{
  const tracker=new SharkMotionTracker(),entity={id:'turn',species:'scalloped-hammerhead',x:7000,y:7000,depth:700,size:70,angle:Math.PI-.04};
  tracker.update(entity,0,0);
  let pose=tracker.update(entity,0,0);
  for(let i=1;i<=30;i++) {
    entity.x+=8;entity.depth-=4;entity.angle=Math.atan2(Math.sin(Math.PI-.04+i*.025),Math.cos(Math.PI-.04+i*.025));
    pose=tracker.update(entity,i*.1,.1);
  }
  assert.ok(Math.abs(pose.pitch-Math.atan2(4,8))<1e-8);
  assert.ok(pose.bank>0&&pose.bank<.1,'crossing ±π is a gentle turn, not a violent roll');
  assert.ok(pose.turn>0);assert.ok(Math.abs(pose.yawRate-.25)<.001);
  const finAngle=pose.finAngle;
  entity.x+=8;entity.depth-=4;entity.angle+=.025;
  const next=tracker.update(entity,3.1,.1);
  assert.notEqual(next.phase,pose.phase);
  assert.ok(Math.abs(next.finAngle-finAngle)<1e-8,'fin trim stays steady at constant travel instead of oscillating like wings');
  const received:{phase:number;finAngle:number;bodyAmplitude:number;tailAmplitude:number;turn:number}[]=[];
  let jaw=-1;
  animateSharkRig({deform(value){received.push(value);},setJawPose(value){jaw=value;}},next,2);
  assert.equal(received[0],next);assert.equal(jaw,1);
});

test('stroke phase survives speed changes while stale, teleported and replaced sharks stop supplying thrust',()=>{
  const tracker=new SharkMotionTracker(),entity={id:'shark',species:'blue-shark',x:7000,y:7000,depth:400,size:70,angle:0};
  tracker.update(entity,0,0);entity.x+=30;
  const moving=tracker.update(entity,.1,.1);entity.x+=5;
  const received=tracker.update(entity,.2,0);
  assert.equal(received.phase,moving.phase,'a received speed cannot restart a tail stroke');
  let settled=received;
  for(let i=0;i<40;i++)settled=tracker.update(entity,.2,.05);
  assert.ok(settled.speed<.01);
  entity.x+=10000;assert.ok(tracker.update(entity,.3,.05).speed<.01);
  entity.species='shortfin-mako';assert.equal(tracker.update(entity,.4,0).speed,0);
  entity.x+=20;tracker.update(entity,.5,.1);tracker.retain(new Set());
  assert.equal(tracker.update(entity,.6,0).speed,0);
  tracker.clear();assert.equal(tracker.update(entity,.7,0).speed,0);
  assert.equal(getSharkSwimmingProfile('unknown'),getSharkSwimmingProfile('shark'));
});

test('terrain limits only extra orientation and preserves player heading pitch',()=>{
  const entity={x:500,y:700,depth:0,size:60,angle:.4};
  // Sample the same physical model bounds using Three's actual YXZ transform.
  const minimumDepth=(pitch:number,bank:number)=>{
    const rotation=new THREE.Euler(bank,-entity.angle,pitch,'YXZ');
    let limit=Infinity;
    for(const x of [-2.25,0,2])for(const y of [-.9,1.3])for(const z of [-1.65,0,1.65]) {
      const point=new THREE.Vector3(x,y,z).multiplyScalar(entity.size).applyEuler(rotation);
      limit=Math.min(limit,seafloorDepth(entity.x+point.x,entity.y+point.z)+point.y-.5);
    }
    return limit;
  };
  entity.depth=minimumDepth(0,0)-3;
  const input={pitch:.7,bank:.25},limited=limitSharkOrientation(entity,input);
  assert.ok(limited.pitch<input.pitch&&Math.abs(limited.bank)<input.bank);
  assert.ok(entity.depth<=minimumDepth(limited.pitch,limited.bank)+1e-8,'the transformed model envelope remains above terrain');
  const centre={...entity};limitSharkOrientation(entity,input);assert.deepEqual(entity,centre);
  const openWater=limitSharkOrientation({...entity,depth:40},input);assert.deepEqual(openWater,input);
  const playable=limitSharkOrientation(entity,input,{playable:true,preservePitch:true});
  assert.equal(playable.pitch,input.pitch,'visual banking cannot override the player aiming direction');
  assert.ok(Math.abs(playable.bank)<=input.bank);
});
