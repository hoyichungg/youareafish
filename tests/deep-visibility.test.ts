import test from 'node:test';
import assert from 'node:assert/strict';
import { getDeepVisibility,localVisibilityLights,fogTransmittance } from '../src/deep-visibility.ts';
import { metersToDepth } from '../shared/ecology.ts';

test('near visibility adapts continuously and stays bounded even at the bottom of the trench',()=>{
  let previous=getDeepVisibility({depth:0});
  for(let meters=1;meters<=8000;meters++) {
    const current=getDeepVisibility({depth:metersToDepth(meters)});
    assert.ok(Object.values(current).every(Number.isFinite));
    assert.ok(current.nearIntensity>=previous.nearIntensity);
    assert.ok(current.forwardIntensity>=previous.forwardIntensity);
    assert.ok(Math.abs(current.adaptation-previous.adaptation)<.003,'zone crossings must not switch a whole light on at once');
    assert.ok(Math.abs(current.nearIntensity-previous.nearIntensity)<500);
    assert.ok(current.hemisphere<1.5&&current.fill<1.1,'local adaptation must not become a global floodlight');
    assert.ok(current.nearRange<=1150&&current.forwardRange<=1000);
    assert.ok(current.nearIntensity<=270000&&current.forwardIntensity<=240000);
    previous=current;
  }
  assert.equal(previous.adaptation,1);assert.ok(previous.forwardIntensity>0,'near vision cannot depend on a glowing species being present');
  assert.deepEqual(getDeepVisibility({depth:Infinity}),getDeepVisibility({depth:0}));
});

test('fog keeps the chase fish and nearby creatures readable but still removes distant contrast',()=>{
  const view=getDeepVisibility({depth:metersToDepth(7750),daylight:0});
  const heroDistance=Math.hypot(590,255,95),forwardCreatureDistance=Math.hypot(590+400,255,95);
  assert.ok(fogTransmittance(heroDistance,view.fogDensity)>.75,'the third-person camera offset must not erase the player');
  assert.ok(fogTransmittance(forwardCreatureDistance,view.fogDensity)>.52,'a nearby creature in front needs usable contrast');
  assert.ok(fogTransmittance(2200,view.fogDensity)<.07,'remote water remains obscure');
  assert.ok(fogTransmittance(3000,view.fogDensity)<.01);
  assert.ok(fogTransmittance(forwardCreatureDistance,view.fogDensity)>fogTransmittance(forwardCreatureDistance,.00105)*1.6,'fix the previous camera-distance fog loss');
});

test('local fill follows the fish at every heading and depth without illuminating the whole water column',()=>{
  const distance=(a:{x:number;y:number;z:number},b:{x:number;y:number;z:number})=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
  for(const y of [440,-300,-8050])for(const heading of [0,Math.PI/2,Math.PI,Math.PI*1.5]) {
    const forward={x:Math.cos(heading),z:Math.sin(heading)},right={x:-forward.z,z:forward.x};
    const fish={x:1000,y,z:2200};
    const camera={x:fish.x-forward.x*590+right.x*95,y:y+255,z:fish.z-forward.z*590+right.z*95};
    const lights=localVisibilityLights(camera,fish,heading);
    assert.ok(distance(lights.near,fish)<250);
    assert.ok((lights.near.x-fish.x)*forward.x+(lights.near.z-fish.z)*forward.z<0,'back fill must illuminate the camera-facing side');
    assert.ok(lights.near.y>fish.y&&lights.forward.y>fish.y);
    const creature={x:fish.x+forward.x*450,y,z:fish.z+forward.z*450};
    const seabed={x:fish.x+forward.x*200,y:y-200,z:fish.z+forward.z*200};
    assert.ok(distance(lights.forward,creature)<300,'the front light must actually reach the useful nearby view');
    assert.ok(distance(lights.forward,seabed)<400,'nearby bottom texture receives local light');
  }
});

test('the last twilight fades into zero sunlight rather than introducing light at deep zone boundaries',()=>{
  const at=(meters:number)=>getDeepVisibility({depth:metersToDepth(meters),daylight:1});
  assert.ok(at(200).sunlight>at(800).sunlight);
  assert.ok(at(999).sunlight<.00001);
  for(const meters of [1000,4000,6000,8000])assert.equal(at(meters).sunlight,0);
  assert.ok(Math.abs(at(1000).fogDensity-at(999).fogDensity)<1e-6);
});
