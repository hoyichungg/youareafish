import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import * as THREE from 'three';
import { metersToDepth, seafloorDepth } from '../shared/ecology.ts';
import { bioluminescenceVisibility } from '../shared/bioluminescence.ts';
import { WORLD,type Food,type InkCloud,type Player,type Predator,type RoomSnapshot } from '../shared/types.ts';
import { BioluminescenceRenderer } from '../src/bioluminescence-renderer.ts';
import { ReefLight, createReefParticles } from '../src/reef-light.ts';
import { MarineSpeciesRenderer } from '../src/species-renderer.ts';

// The production renderer imports its reticle stylesheet. CSS has no effect on
// this CPU-only lighting test; retain every TypeScript module and actual method.
if(typeof nodeModule.registerHooks==='function')nodeModule.registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'export default {}',shortCircuit:true}:next(url,context);}});
else nodeModule.register('data:text/javascript,' + encodeURIComponent("export async function load(url,context,next){if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true};return next(url,context)}"),import.meta.url);

test('the actual environment wiring survives daylight, storms, a trench trip, resurfacing and disconnect',async()=>{
  const { OceanRenderer }=await import('../src/renderer.ts');
  const shader=()=>new THREE.ShaderMaterial({uniforms:{uTime:{value:0},uAbove:{value:0},uStorm:{value:0},uDaylight:{value:0},uFogColor:{value:new THREE.Color()},uOpacity:{value:0}}});
  const scene=new THREE.Scene();scene.fog=new THREE.FogExp2('#000000',.001);
  const sky=new THREE.Group(),sun=new THREE.Mesh(new THREE.SphereGeometry(1),new THREE.MeshBasicMaterial());sun.name='sun-disk';sky.add(sun);
  const rainGeometry=new THREE.BufferGeometry();rainGeometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(420*6),3));
  const fish=new THREE.Group(),camera=new THREE.PerspectiveCamera();
  const particles=createReefParticles(32,700),reef=new ReefLight(new THREE.Group(),particles,700),beam=reef.beams;
  const harness=Object.assign(Object.create(OceanRenderer.prototype),{
    scene,sky,camera,snapshot:null as RoomSnapshot|null,playerId:'viewer',weatherStrength:0,chaseHeading:0,
    hemisphere:new THREE.HemisphereLight(),sunLight:new THREE.DirectionalLight(),fillLight:new THREE.DirectionalLight(),
    viewLight:new THREE.PointLight(),forwardViewLight:new THREE.PointLight(),fishModels:new Map([['viewer',{group:fish}]]),
    lookAt:fish.position.clone(),surface:new THREE.Mesh(new THREE.PlaneGeometry(),shader()),
    terrainTiles:[],plants:[],reef,particles,
    rain:new THREE.LineSegments(rainGeometry,new THREE.LineBasicMaterial()),
  }) as {
    snapshot:RoomSnapshot|null;weatherStrength:number;updateEnvironment(time:number,dt:number):void;
    hemisphere:THREE.HemisphereLight;sunLight:THREE.DirectionalLight;fillLight:THREE.DirectionalLight;
    viewLight:THREE.PointLight;forwardViewLight:THREE.PointLight;lookAt:THREE.Vector3;
    surface:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
    particles:THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
    rain:THREE.LineSegments<THREE.BufferGeometry,THREE.LineBasicMaterial>;
  };
  let time=0;
  const visit=(meters:number,daylight:number,weather:'clear'|'storm'='clear',above=false)=>{
    const depth=metersToDepth(meters),player={id:'viewer',x:27200,y:10800,depth} as Player;
    harness.snapshot={room:'visibility',public:false,tick:++time,time,players:[player],foods:[],predators:[],hazards:[],event:{kind:'calm',title:'平靜',description:'平靜海域',remaining:20,direction:{x:1,y:0}},daylight,
      weather:{kind:weather,remaining:30,intensity:weather==='storm'?1:0,direction:{x:1,y:.3}}} as RoomSnapshot;
    fish.position.set(11200,700-depth,300);harness.lookAt.copy(fish.position);
    camera.position.set(fish.position.x-590,above?710:Math.min(688,fish.position.y+255),fish.position.z+95);
    for(let i=0;i<100;i++)harness.updateEnvironment(time+i*.05,.05);
    assert.ok([harness.hemisphere.intensity,harness.sunLight.intensity,harness.fillLight.intensity,harness.viewLight.intensity,harness.forwardViewLight.intensity,(scene.fog as THREE.FogExp2).density].every(Number.isFinite));
    return {sun:harness.sunLight.intensity,ambient:harness.hemisphere.intensity,fill:harness.fillLight.intensity,near:harness.viewLight.intensity,forward:harness.forwardViewLight.intensity,fog:(scene.fog as THREE.FogExp2).density,color:(scene.fog as THREE.FogExp2).color.getHex()};
  };
  const day=visit(2,1),night=visit(2,0),storm=visit(2,1,'storm');
  assert.ok(day.sun>night.sun*10&&day.ambient>night.ambient,'shallow day/night must remain distinguishable');
  assert.ok(storm.sun<day.sun*.4,'storm clouds still attenuate actual surface sunlight');
  assert.equal(day.near,night.near,'local viewing assistance must not masquerade as sunlight');
  assert.equal(day.forward,0,'the deep forward aid is absent in shallow water');
  for(const meters of [200,700,1000,4000,7750]) {
    const light=visit(meters,1),dark=visit(meters,0,'storm');
    assert.ok(light.near>day.near&&light.forward>0,'deep readability cannot require a glowing species nearby');
    if(meters>=1000){assert.equal(light.sun,0);assert.deepEqual(dark,light,'deep adaptation is independent of surface daylight and storms');assert.equal(beam.visible,false);}
    assert.ok(harness.viewLight.distance<=1150&&harness.forwardViewLight.distance<=1000);
  }
  const returned=visit(2,1);
  assert.ok(returned.sun>day.sun*.99,'surfacing must shed the prior deep/storm state, allowing the normal weather fade');
  assert.equal(returned.forward,0);assert.equal(beam.visible,true);
  const skyView=visit(0,1,'clear',true),stormSky=visit(0,1,'storm',true);
  assert.equal(sky.visible,true);assert.ok(skyView.fog<day.fog);assert.ok(stormSky.fog>skyView.fog);assert.equal(harness.rain.visible,true);
  harness.snapshot=null;harness.updateEnvironment(++time,.05);
  assert.equal(harness.viewLight.intensity,0);assert.equal(harness.forwardViewLight.intensity,0,'disconnect cannot leave a trench light on the menu');
  assert.equal(harness.hemisphere.intensity,1.8);assert.equal(harness.sunLight.intensity,3.6);
  reef.dispose();
  for(const object of [sun,harness.surface,harness.particles,harness.rain]){object.geometry.dispose();object.material.dispose();}
});

test('glow sight checks hide a real seamount ridge and use the complete three-dimensional ink path',()=>{
  const left={x:14650,y:5100,depth:4820},right={x:15550,y:5100,depth:4820};
  assert.ok(left.depth<seafloorDepth(left.x,left.y)-15&&right.depth<seafloorDepth(right.x,right.y)-15,'both endpoints are in open water');
  assert.ok(seafloorDepth(15100,5100)<left.depth-70,'the actual shared terrain rises between them');
  assert.equal(bioluminescenceVisibility(left,right),0,'legal endpoints do not make a through-ridge light visible');
  assert.ok(bioluminescenceVisibility({...left,depth:4600},{...right,depth:4600})>0,'the same horizontal trip above the ridge is visible');
  const camera={x:14000,y:10500,depth:1700},organ={x:14050,y:10500,depth:1700};
  const cloud:InkCloud={id:'ink',sourceId:'squid',x:14025,y:10500,depth:1700,radius:12,age:1,lifetime:5};
  const clear=bioluminescenceVisibility(camera,organ);
  assert.ok(clear>0);assert.equal(bioluminescenceVisibility(camera,organ,[cloud]),0,'a 50-unit sight line still has no close-sense glow exception');
  assert.equal(bioluminescenceVisibility(camera,organ,[{...cloud,depth:1800}]),clear,'ink in a different water layer does not blank this view');
  assert.equal(bioluminescenceVisibility(camera,organ,[{...cloud,age:5}]),clear,'an expired cloud cannot leave a permanent blackout');
  assert.equal(bioluminescenceVisibility(camera,{...organ,depth:3100}),0,'vertical distance alone can exceed glow visibility');
});

const lantern=(id:string,extra:Partial<Food>={}):Food=>({id,kind:'fish',species:'lanternfish',x:14050,y:10800,depth:1700,size:18,value:3,hp:12,maxHp:12,angle:0,...extra});
function glowScene(){
  const bodyGroup=new THREE.Group(),glowGroup=new THREE.Group(),bodies=new MarineSpeciesRenderer(bodyGroup),glow=new BioluminescenceRenderer(glowGroup),camera=new THREE.PerspectiveCamera(48,1,5,9000);
  const moveCamera=(x:number,y:number,depth:number)=>{camera.position.set(x-WORLD.width/2,700-depth,y-WORLD.height/2);camera.updateMatrixWorld();};
  moveCamera(14000,10800,1700);
  const organs=glowGroup.getObjectByName('bioluminescent-organs') as THREE.InstancedMesh;
  const halos=glowGroup.getObjectByName('bioluminescent-halos') as THREE.Points;
  const render=(foods:Food[],clouds:InkCloud[]=[],time=10)=>{
    bodies.update(foods,time,.05,camera.position);
    glow.update(foods,camera,{time,inkClouds:clouds,fogDensity:.00076,viewportHeight:720,pixelRatio:1.5,resolveMatrix:(id,attachment)=>bodies.getMatrix(id,attachment)});
    assert.equal(organs.count,halos.geometry.drawRange.count,'visible cores and halos must clear together');
    return organs.count;
  };
  const dispose=()=>{glow.dispose();bodies.dispose();const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();bodyGroup.traverse(object=>{if(object instanceof THREE.Mesh){geometries.add(object.geometry);for(const material of Array.isArray(object.material)?object.material:[object.material])materials.add(material);if(object instanceof THREE.InstancedMesh)object.dispose();}});for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();};
  return {bodyGroup,glowGroup,bodies,glow,camera,organs,halos,moveCamera,render,dispose};
}

test('only living approved organs glow; ordinary deep creatures, source-labelled meat and a calm vampire stay dark',()=>{
  const view=glowScene();
  try{
    const fish=lantern('lamp'),ordinary:Food[]=[
      lantern('giant',{species:'giant-squid',kind:'squid'}),lantern('dumbo',{species:'dumbo-octopus',kind:'octopus'}),
      lantern('whale',{species:'sperm-whale',kind:'whale'}),lantern('jelly',{species:'giant-phantom-jelly',kind:'jellyfish'}),
      lantern('unknown',{species:'unknown-deep-fish'}),lantern('meat',{kind:'meat',sourceKind:'fish'}),lantern('dead',{hp:0}),
    ];
    const count=view.render([fish]);assert.ok(count>0);
    assert.equal(view.render([fish,...ordinary]),count,'depth and a luminous source species cannot make unrelated objects emit');
    assert.equal(view.render(ordinary),0);
    const vampire=lantern('vampire',{species:'vampire-squid',kind:'squid'});
    assert.equal(view.render([vampire]),0);
    assert.ok(view.render([{...vampire,lastHitAt:10}])>0,'a real timestamped threat activates the defensive organs');
    assert.equal(view.render([vampire],[],14),0,'no stale defensive flash after the threat disappears');
    assert.equal(view.glowGroup.children.some(child=>child instanceof THREE.Light),false,'organ glow does not allocate scene lights');
  }finally{view.dispose();}
});

test('actual organ geometry vanishes behind close ink and a ridge, then returns only after the obstruction is gone',()=>{
  const view=glowScene();
  try{
    const food=lantern('near'),cloud:InkCloud={id:'cloud',sourceId:'squid',x:14025,y:10800,depth:1700,radius:12,age:1,lifetime:5};
    const clear=view.render([food]);assert.ok(clear>0);
    assert.equal(view.render([food],[cloud]),0,'close ink hides both bright cores and halos');
    assert.equal(view.render([food],[{...cloud,depth:1850}]),clear,'a different-depth cloud is not a 2D screen');
    assert.equal(view.render([food],[{...cloud,age:5}]),clear);
    view.moveCamera(14650,5100,4820);
    assert.equal(view.render([lantern('behind-ridge',{x:15550,y:5100,depth:4820})]),0,'the real seamount occludes legal open-water endpoints');
    view.moveCamera(14650,5100,4600);
    assert.ok(view.render([lantern('above-ridge',{x:15550,y:5100,depth:4600})])>0);
  }finally{view.dispose();}
});

test('glow range is three-dimensional and the real pool drops removed or unresolved poses without a ghost frame',()=>{
  const view=glowScene();
  try{
    const fish=lantern('moving',{x:14500});
    assert.ok(view.render([fish])>0);
    const near=(view.halos.geometry.getAttribute('glowOpacity') as THREE.BufferAttribute).getX(0);
    view.moveCamera(13350,10800,1700);assert.ok(view.render([fish])>0);
    const distant=(view.halos.geometry.getAttribute('glowOpacity') as THREE.BufferAttribute).getX(0);
    assert.ok(distant<near*.35,'distance fades actual rendered brightness rather than keeping an equally bright marker');
    view.moveCamera(12800,10800,1700);assert.equal(view.render([fish]),0);
    view.moveCamera(14500,10800,3200);assert.equal(view.render([fish]),0,'vertical separation is also out of range');
    view.moveCamera(14000,10800,1700);assert.ok(view.render([fish])>0);
    view.glow.update([fish],view.camera,{time:10,inkClouds:[],fogDensity:.00076,viewportHeight:720,pixelRatio:1,resolveMatrix:()=>undefined});
    assert.equal(view.organs.count,0);assert.equal(view.halos.geometry.drawRange.count,0,'missing interpolated pose cannot reuse an old glow');
    assert.ok(view.render([fish])>0);assert.equal(view.render([]),0,'empty snapshot is authoritative');
    assert.ok(view.render([fish])>0);view.glow.clear();assert.equal(view.organs.count,0);assert.equal(view.halos.geometry.drawRange.count,0);
  }finally{view.dispose();}
});

test('crowded glowing species obey both creature and organ budgets while reusing the same two scene objects',()=>{
  const view=glowScene();
  try{
    const children=[...view.glowGroup.children],anglers:Predator[]=Array.from({length:40},(_,i)=>({id:`angler-${i}`,kind:'angler',species:'angler',x:14100+i*8,y:10800,depth:1700,size:10,angle:0,hp:20,maxHp:20}));
    const matrices=new Map(anglers.map(fish=>[fish.id,new THREE.Matrix4().compose(new THREE.Vector3(fish.x-WORLD.width/2,700-fish.depth!,fish.y-WORLD.height/2),new THREE.Quaternion(),new THREE.Vector3(fish.size,fish.size,fish.size))]));
    const options={time:10,inkClouds:[],fogDensity:.00076,viewportHeight:720,pixelRatio:1,resolveMatrix:(id:string)=>matrices.get(id)};
    view.glow.update([...anglers].reverse(),view.camera,options);
    assert.equal(view.organs.count,24,'one-organ anglers exercise the creature budget separately');
    assert.equal(view.halos.geometry.drawRange.count,24);
    const first=new THREE.Matrix4(),last=new THREE.Matrix4();view.organs.getMatrixAt(0,first);view.organs.getMatrixAt(23,last);
    assert.ok(first.elements[12]<last.elements[12],'nearest candidates receive the limited rendering budget regardless of input order');
    const lamps=Array.from({length:40},(_,i)=>lantern(`lamp-${i}`,{x:14100+i*8}));
    assert.equal(view.render(lamps),192,'many multi-organ fish exercise the separate organ limit');
    assert.ok(view.render([lantern('replacement',{x:14200})])>0);assert.ok(view.organs.count<192);
    assert.deepEqual(view.glowGroup.children,children,'updates do not allocate extra objects or lights');
    view.glow.update([],view.camera,options);assert.equal(view.organs.count,0);assert.equal(view.halos.geometry.drawRange.count,0);
  }finally{view.dispose();}
});
