import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import { PALETTE,STAGES,type ClientMessage,type Food,type ServerMessage } from '../shared/types.ts';
import { getInjuryResponseProfile } from '../shared/injury-response.ts';

async function connect(port:number) {
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws`),messages:ServerMessage[]=[];
  socket.on('message',data=>messages.push(JSON.parse(data.toString()) as ServerMessage));
  await once(socket,'open');
  return {
    send(message:ClientMessage){socket.send(JSON.stringify(message));},
    async wait<T extends ServerMessage['type']>(type:T,condition:(message:Extract<ServerMessage,{type:T}>)=>boolean=()=>true):Promise<Extract<ServerMessage,{type:T}>> {
      const deadline=Date.now()+5000;
      while(Date.now()<deadline) {
        const index=messages.findIndex(message=>message.type===type&&condition(message as Extract<ServerMessage,{type:T}>));
        if(index>=0)return messages.splice(index,1)[0] as Extract<ServerMessage,{type:T}>;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      throw new Error(`No authoritative ${type} packet matched the injury response`);
    },
  };
}

test('two real sockets observe the same bite injury and moving escape for whale shark and sunfish',async t=>{
  const game=createGameServer({port:0,host:'127.0.0.1',tickMs:25});t.after(()=>game.close());
  const port=await game.listen(),attacker=await connect(port),observer=await connect(port);
  attacker.send({type:'join',mode:'create',name:'咬擊者',color:PALETTE[0]});const first=await attacker.wait('welcome');
  observer.send({type:'join',mode:'join',room:first.room,name:'觀察者',color:PALETTE[1]});const second=await observer.wait('welcome');
  const room=game.rooms.get(first.room)!,player=room.players.get(first.id)!,other=room.players.get(second.id)!;
  Object.assign(other,{x:6500,y:5600,depth:800,stage:2,size:STAGES[2].size,food:STAGES[2].min});
  for(const[species,size,gap]of [['whale-shark',200,230],['ocean-sunfish',70,90]] as const) {
    // Only initial placement is controlled. Damage and fleeing must come from a normal socket input.
    room.foods.length=0;room.predators.length=0;room.hazards.length=0;
    Object.assign(player,{x:6500-gap,y:5000,depth:800,angle:0,pitch:0,stage:2,size:STAGES[2].size,food:STAGES[2].min,lastAttack:null});
    const creature:Food={id:`network-${species}`,kind:'fish',species,x:6500,y:5000,depth:800,angle:0,pitch:0,size,value:14,hp:500,maxHp:500,behavior:{state:'idle',remaining:0,targetId:null}};
    room.foods.push(creature);
    const start=await observer.wait('snapshot',packet=>packet.snapshot.foods.some(food=>food.id===creature.id&&food.hp===500));
    assert.equal(start.snapshot.foods.find(food=>food.id===creature.id)!.lastHitAt,undefined,'approach alone must not fabricate an injury');
    attacker.send({type:'input',input:{x:0,y:0,dive:0,boost:false,bite:true,biteTargetId:creature.id,heading:{x:1,y:0,depth:0}}});
    const struckB=await observer.wait('snapshot',packet=>packet.snapshot.players.find(fish=>fish.id===player.id)?.lastAttack?.targetId===creature.id&&packet.snapshot.foods.some(food=>food.id===creature.id&&(food.hp??500)<500));
    attacker.send({type:'input',input:{x:0,y:0,dive:0,boost:false,bite:false,heading:{x:1,y:0,depth:0}}});
    const struckA=await attacker.wait('snapshot',packet=>packet.snapshot.tick===struckB.snapshot.tick);
    const woundA=struckA.snapshot.foods.find(food=>food.id===creature.id)!,woundB=struckB.snapshot.foods.find(food=>food.id===creature.id)!;
    assert.deepEqual(woundA,woundB,'both clients receive the same authoritative creature state');
    const attack=struckB.snapshot.players.find(fish=>fish.id===player.id)!.lastAttack!;
    assert.equal(attack.kind,'hit');assert.ok((attack.damage??0)>0);assert.equal(woundB.hp,500-attack.damage!);
    assert.equal(woundB.behavior?.state,'fleeing');assert.equal(woundB.behavior?.targetId,player.id);assert.equal(woundB.lastHitAt,attack.at);
    assert.ok(woundB.behavior!.remaining>getInjuryResponseProfile(creature).burstSeconds-.3,'the actual hit must start the species injury burst rather than leave only its old proximity flight');
    const escapingB=await observer.wait('snapshot',packet=>packet.snapshot.time>=struckB.snapshot.time+.65&&packet.snapshot.foods.some(food=>food.id===creature.id&&food.behavior?.state==='fleeing'));
    const escapingA=await attacker.wait('snapshot',packet=>packet.snapshot.tick===escapingB.snapshot.tick);
    const moved=escapingB.snapshot.foods.find(food=>food.id===creature.id)!;
    assert.deepEqual(escapingA.snapshot.foods.find(food=>food.id===creature.id),moved);
    assert.ok(Math.hypot(moved.x-woundB.x,moved.y-woundB.y,(moved.depth??0)-(woundB.depth??0))>20,'escape must move the real body, not merely change its behavior label');
    assert.equal(moved.hp,woundB.hp,'releasing bite must not keep applying damage');
    assert.equal(escapingB.snapshot.players.find(fish=>fish.id===other.id)!.lastAttack,null,'the observer never supplied an attack or a forged reaction');
  }
});
