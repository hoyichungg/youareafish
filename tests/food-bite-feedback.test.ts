import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createSimulation } from '../server/simulation.ts';

// Use the actual feedback classes; styles do not affect this event/DOM check.
if (typeof nodeModule.registerHooks === 'function') nodeModule.registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'export default {}',shortCircuit:true}:next(url,context);}});
else nodeModule.register('data:text/javascript,'+encodeURIComponent("export async function load(url,context,next){if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true};return next(url,context)}"),import.meta.url);

test('real food and bait bites replace an earlier miss with the authoritative meal feedback',async()=>{
 const { CombatFeedback }=await import('../src/combat-feedback.ts');
 const { FeedingFeedback }=await import('../src/feeding-feedback.ts');
 const feedbacks:InstanceType<typeof FeedingFeedback>[]=[];
 const originalDocument=Object.getOwnPropertyDescriptor(globalThis,'document'),originalMedia=Object.getOwnPropertyDescriptor(globalThis,'matchMedia');
 const classes=()=>({add(){},remove(){},toggle(){}});
 const elements=new Map<string,{hidden:boolean;textContent:string;classList:ReturnType<typeof classes>;style:Record<string,string>;setAttribute:(name:string,value:string)=>void}>();
 const element=(id:string)=>{let e=elements.get(id);if(!e){e={hidden:true,textContent:'',classList:classes(),style:{},setAttribute(){}};elements.set(id,e);}return e;};
 Object.defineProperty(globalThis,'document',{configurable:true,value:{getElementById:element,body:{classList:classes()}}});
 Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:()=>({matches:true})});
 try {
  for(const kind of ['meat','bait'] as const){
   const combat=new CombatFeedback(),feeding=new FeedingFeedback();feedbacks.push(feeding);
   const sim=createSimulation('FOODBITEFEEDBACK',false,()=>.5),player=sim.addPlayer('fish','魚','#f6bf64');
   sim.foods.length=sim.predators.length=sim.hazards.length=sim.seagulls.length=0;
   Object.assign(player,{x:1600,y:1100,depth:260,angle:0,pitch:0,hp:82,invulnerable:0});
   sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:'missing'});sim.step(.05);
   combat.update(player,sim.snapshot());assert.equal(element('combat-feedback').hidden,false);assert.equal(element('combat-result').textContent,'沒咬中');
   sim.setInput(player.id,{x:0,y:0,boost:false});for(let i=0;i<13;i++)sim.step(.05);
   const position={x:player.x+45,y:player.y,depth:player.depth};
   if(kind==='meat')sim.foods.push({id:'food',kind:'meat',species:'anchovy',sourceKind:'fish',sourceId:'defeated',size:6,value:2,expiresAt:sim.time+25,...position});
   else sim.hazards.push({id:'food',kind:'hook',radius:22,phase:0,state:'active',age:0,activeDuration:25,bait:{size:6,value:2,available:true},hookedPlayerId:null,...position});
   sim.setInput(player.id,{x:0,y:0,boost:false,bite:true,biteTargetId:'food',heading:{x:1,y:0,depth:0}});sim.step(.05);
   assert.equal(player.lastAttack?.kind,'eat');assert.equal(player.lastAttack?.targetKind,kind);
   combat.update(player,sim.snapshot());feeding.update(player,sim.snapshot());
   assert.equal(element('combat-feedback').hidden,true,'an old miss/health meter must not compete with successful food feedback');
   assert.equal(element('feeding-feedback').hidden,false);
   assert.match(element('feeding-title').textContent,kind==='bait'?/吃到魚餌.*咬鉤/:/吃到了.*鯷魚肉/);
   assert.match(element('feeding-gain').textContent,/\+2 成長/);
   assert.equal(player.food,2);assert.equal(player.recentMeals?.length,1);
   if(kind==='bait')assert.equal(player.fishing?.hookId,'food');
   feeding.reset();combat.reset();
  }
 } finally {
  for(const feedback of feedbacks)feedback.reset();
  if(originalDocument)Object.defineProperty(globalThis,'document',originalDocument);else Reflect.deleteProperty(globalThis,'document');
  if(originalMedia)Object.defineProperty(globalThis,'matchMedia',originalMedia);else Reflect.deleteProperty(globalThis,'matchMedia');
 }
});
