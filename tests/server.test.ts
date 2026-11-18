import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import { createSimulation } from '../server/simulation.ts';
import { PALETTE, STAGES, type ServerMessage } from '../shared/types.ts';
import { seafloorDepth } from '../shared/ecology.ts';
import { NET_RULES } from '../shared/net.ts';
import { SURFACE_HUNT_RULES } from '../shared/surface-hunt.ts';

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const messages: ServerMessage[] = [];
  socket.on('message', data => messages.push(JSON.parse(data.toString()) as ServerMessage));
  await once(socket, 'open');
  return {
    socket,
    send(message: unknown) { socket.send(JSON.stringify(message)); },
    async wait<T extends ServerMessage['type']>(type: T, condition: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { type: T }>> {
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const index = messages.findIndex(message => message.type === type && condition(message as Extract<ServerMessage, { type: T }>));
        if (index >= 0) return messages.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for ${type}`);
    },
  };
}

test('two real sockets share a private room and server-authoritative movement', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1' });
  t.after(() => game.close());
  const port = await game.listen();
  const first = await connect(port), second = await connect(port);
  first.send({ type: 'join', mode: 'create', name: 'A', color: PALETTE[0] });
  const welcomeA = await first.wait('welcome');
  second.send({ type: 'join', mode: 'join', room: welcomeA.room.toLowerCase(), name: 'B', color: PALETTE[1] });
  const welcomeB = await second.wait('welcome');
  assert.equal(welcomeB.room, welcomeA.room); assert.notEqual(welcomeA.id, welcomeB.id);
  const both = await first.wait('snapshot', m => m.snapshot.players.length === 2);
  const before = both.snapshot.players.find(p => p.id === welcomeA.id)!;
  first.send({ type: 'input', input: { x: 1, y: 0, boost: false }, x: 99999, hp: 999 });
  const moved = await second.wait('snapshot', m => m.snapshot.players.some(p => p.id === welcomeA.id && p.x > before.x + 4));
  const after = moved.snapshot.players.find(p => p.id === welcomeA.id)!;
  assert.ok(after.x < before.x + 100); assert.equal(after.hp, 100);
  assert.equal(moved.snapshot.public, false);
  first.send({ type: 'input', input: { x: 0, y: 0, dive: 1, boost: false }, depth: 99999 });
  const dived = await second.wait('snapshot', m => m.snapshot.players.some(p => p.id === welcomeA.id && p.depth! > before.depth! + 3));
  const deeper = dived.snapshot.players.find(p => p.id === welcomeA.id)!;
  assert.ok(deeper.depth! < before.depth! + 100);
  second.socket.close();
  await first.wait('snapshot', m => m.snapshot.players.length === 1);
  first.socket.close();
  await once(first.socket, 'close');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(game.rooms.size, 0);
});

test('quick join shares public ocean and never enters a private room', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1' }); t.after(() => game.close());
  const port = await game.listen();
  const privateClient = await connect(port), a = await connect(port), b = await connect(port);
  privateClient.send({ type: 'join', mode: 'create', name: 'Private', color: PALETTE[0] });
  const privateRoom = (await privateClient.wait('welcome')).room;
  a.send({ type: 'join', mode: 'quick', name: 'A', color: PALETTE[0] });
  const publicRoom = (await a.wait('welcome')).room;
  b.send({ type: 'join', mode: 'quick', name: 'B', color: PALETTE[0] });
  assert.equal((await b.wait('welcome')).room, publicRoom);
  assert.notEqual(privateRoom, publicRoom);
  assert.equal((await a.wait('snapshot')).snapshot.public, true);
});

test('invalid room, malformed input and duplicate joins return errors without disrupting valid state', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1' }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port);
  a.send({ type: 'join', mode: 'join', room: 'BAD', name: 'A', color: PALETTE[0] });
  assert.match((await a.wait('error')).message, /5/);
  a.send({ type: 'join', mode: 'join', room: 'XXXXX', name: 'A', color: PALETTE[0] });
  assert.match((await a.wait('error')).message, /找不到/);
  a.send({ type: 'join', mode: 'create', name: '<Fish>\u0000', color: 'url(evil)' });
  const welcome = await a.wait('welcome');
  const player = game.rooms.get(welcome.room)!.players.get(welcome.id)!;
  assert.equal(player.name, 'Fish'); assert.equal(player.color, PALETTE[0]);
  a.send({ type: 'input', input: { x: null, y: 0, boost: false } });
  assert.match((await a.wait('error')).message, /無效/);
  a.send({ type: 'input', input: { x: 0, y: 0, dive: 'deep', boost: false } });
  assert.match((await a.wait('error')).message, /無效/);
  a.send({ type: 'input', input: { x: 0, y: 0, boost: false, heading: { x: 1, y: null, depth: 0 } } });
  assert.match((await a.wait('error')).message, /朝向無效/);
  a.send({ type: 'input', input: { x: 0, y: 0, boost: false, bite: 'kill' } });
  assert.match((await a.wait('error')).message, /無效/);
  for (const biteTargetId of [42, '', 'x'.repeat(81)]) {
    a.send({ type: 'input', input: { x: 0, y: 0, boost: false, bite: true, biteTargetId } });
    assert.match((await a.wait('error')).message, /咬擊目標無效/);
  }
  a.send({ type: 'join', mode: 'quick', name: 'again', color: PALETTE[0] });
  assert.match((await a.wait('error')).message, /已經/);
  assert.equal(game.rooms.size, 1);
  a.send({ type: 'ping', at: 123 }); assert.equal((await a.wait('pong')).at, 123);
  const health = await fetch(`http://127.0.0.1:${port}/health`).then(response => response.json()) as { status: string; players: number };
  assert.equal(health.status, 'ok'); assert.equal(health.players, 1);
});

test('room capacity is enforced and message floods are disconnected', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1' }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port);
  a.send({ type: 'join', mode: 'create', name: 'Host', color: PALETTE[0] });
  const roomCode = (await a.wait('welcome')).room, room = game.rooms.get(roomCode)!;
  for (let i = 0; i < 11; i++) room.addPlayer(`test-${i}`, 'Other', PALETTE[0]);
  const b = await connect(port);
  b.send({ type: 'join', mode: 'join', room: roomCode, name: 'Overflow', color: PALETTE[0] });
  assert.match((await b.wait('error')).message, /12/);
  const closed = once(b.socket, 'close');
  for (let i = 0; i < 110; i++) b.send({ type: 'ping', at: i });
  const [code] = await closed; assert.equal(code, 1008);
});

test('two sockets observe the same fishing phase, line ownership and resolved escape/catch', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: 'Angler test', color: PALETTE[0] });
  const welcomeA = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: welcomeA.room, name: 'Witness', color: PALETTE[1] });
  const welcomeB = await b.wait('welcome');
  const room = game.rooms.get(welcomeA.room)!, player = room.players.get(welcomeA.id)!, observer = room.players.get(welcomeB.id)!;
  room.predators.length = 0; room.foods.length = 0; player.invulnerable = 0; observer.x = player.x + 400;
  const hook = { id: 'network-hook', kind: 'hook' as const, x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active' as const, age: 0, activeDuration: 25, bait: { size: 6, value: 2, available: true } };
  room.hazards.push(hook);
  const latchedA = await a.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.fishing);
  const latchedB = await b.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.fishing);
  assert.equal(latchedA.snapshot.players.find(p => p.id === player.id)!.fishing!.hookId, 'network-hook');
  assert.equal(latchedB.snapshot.hazards.find(h => h.id === hook.id)!.hookedPlayerId, player.id);
  for (let i = 0; i < 50 && player.fishing?.phase !== 'slack'; i++) room.step(0.05);
  await b.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.fishing?.phase === 'slack');
  for (let i = 0; i < 300 && player.fishing; i++) {
    const fight = player.fishing.phase === 'slack';
    room.setInput(player.id, { x: 0, y: 0, dive: fight ? 1 : 0, boost: fight }); room.step(0.05);
  }
  const escaped = await b.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.fishingResult?.kind === 'escaped');
  assert.equal(escaped.snapshot.players.find(p => p.id === player.id)!.alive, true);
  assert.equal(escaped.snapshot.hazards.find(h => h.id === hook.id)?.state, 'retrieving');
  assert.equal(escaped.snapshot.hazards.find(h => h.id === hook.id)?.lineBroken, true);
  const late = await connect(port);
  late.send({ type: 'join', mode: 'join', room: welcomeA.room, name: 'Late witness', color: PALETTE[2] });
  await late.wait('welcome');
  const joinedAfterEscape = await late.wait('snapshot');
  const recoveredHook = joinedAfterEscape.snapshot.hazards.find(h => h.id === hook.id)!;
  assert.equal(recoveredHook.lineBroken, true);
  assert.equal(recoveredHook.state, 'retrieving'); assert.ok(recoveredHook.retrieveFrom);
  player.invulnerable = 0; player.depth = 260;
  room.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
  room.hazards.push({ ...hook, id: 'second-hook', x: player.x, y: player.y, depth: player.depth, state: 'active', age: 0, bait: { size: 6, value: 2, available: true }, hookedPlayerId: null });
  room.step(0.05);
  for (let i = 0; i < 250 && player.alive; i++) room.step(0.05);
  const caught = await a.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.fishingResult?.kind === 'caught');
  await b.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.fishingResult?.kind === 'caught');
  assert.equal(caught.snapshot.players.find(p => p.id === player.id)!.deathReason, '被釣出水面');
  assert.equal(caught.snapshot.hazards.find(h => h.id === 'second-hook')?.lineBroken, false);
});

test('two sockets synchronize airborne motion, live capture, struggle escape and failed escape', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '飛魚', color: PALETTE[0] });
  const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '觀察魚', color: PALETTE[1] });
  const second = await b.wait('welcome');
  const room = createSimulation(first.room, false, () => 0);
  room.predators.length = 0; room.hazards.length = 0; room.seagulls.length = 0;
  const player = room.addPlayer(first.id, '飛魚', PALETTE[0]);
  room.addPlayer(second.id, '觀察魚', PALETTE[1]); room.foods.length = 0;
  player.x = 1600; player.y = 1100; player.depth = 20;
  game.rooms.set(first.room, room);
  const input = { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true };
  a.send({ type: 'input', input });
  const ownFlight = await a.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.airborne);
  const observedFlight = await b.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.airborne);
  assert.equal(ownFlight.snapshot.players.find(p => p.id === player.id)!.airborne!.threatened, false);
  assert.ok(observedFlight.snapshot.players.find(p => p.id === player.id)!.airborne!.velocity.depth! < 0);
  room.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
  for (let i = 0; i < 40 && player.airborne; i++) room.step(0.05);
  await b.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.airborneResult?.kind === 'landed');
  for (let i = 0; i < 70 && player.leapCooldown! > 0; i++) room.step(0.05);
  room.seagulls.push({ id: 'network-gull', x: player.x + 140, y: player.y, depth: -100, angle: Math.PI, state: 'circling', targetId: null });
  a.send({ type: 'input', input });
  const warning = await b.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.airborne?.threatened);
  assert.equal(warning.snapshot.seagulls?.find(gull => gull.id === 'network-gull')?.state, 'diving');
  for (let i = 0; i < 40 && !player.seagullStruggle; i++) room.step(0.05);
  const liveCapture = await b.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.seagullStruggle);
  assert.equal(liveCapture.snapshot.players.find(p => p.id === player.id)!.alive, true);
  assert.equal(liveCapture.snapshot.seagulls?.find(gull => gull.id === 'network-gull')?.state, 'carrying');
  for (let i = 0; i < 150 && player.seagullStruggle; i++) {
    room.setInput(player.id, { x: 0, y: 0, dive: 0, boost: !player.seagullStruggle.exhausted }); room.step(0.05);
  }
  const escaped = await a.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.seagullEscape);
  await b.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.seagullEscape);
  const fallingFish = escaped.snapshot.players.find(p => p.id === player.id)!;
  assert.equal(fallingFish.alive, true); assert.ok(fallingFish.airborne); assert.equal(fallingFish.airborne.threatened, false);
  assert.equal(escaped.snapshot.seagulls?.find(gull => gull.id === 'network-gull')?.targetId, null);
  room.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
  for (let i = 0; i < 160 && (player.airborne || player.leapCooldown! > 0); i++) room.step(0.05);
  const bird = room.seagulls.find(gull => gull.id === 'network-gull')!;
  bird.x = player.x + 140; bird.y = player.y; bird.depth = -100;
  a.send({ type: 'input', input });
  await b.wait('snapshot', m => !!m.snapshot.players.find(p => p.id === player.id)?.airborne?.threatened);
  for (let i = 0; i < 40 && !player.seagullStruggle; i++) room.step(0.05);
  room.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false });
  for (let i = 0; i < 180 && player.alive; i++) room.step(0.05);
  const captured = await a.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.airborneResult?.kind === 'seagull');
  await b.wait('snapshot', m => m.snapshot.players.find(p => p.id === player.id)?.airborneResult?.kind === 'seagull');
  assert.equal(captured.snapshot.players.find(p => p.id === player.id)!.alive, false);
  assert.equal(captured.snapshot.seagulls?.find(gull => gull.id === 'network-gull')?.state, 'carrying');
  assert.equal(captured.snapshot.seagulls?.find(gull => gull.id === 'network-gull')?.targetId, player.id);
});

test('server snapshots preserve independent heading and identify each simultaneous meal', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '魚', color: PALETTE[0] }); const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '朋友', color: PALETTE[1] }); await b.wait('welcome');
  const room = game.rooms.get(first.room)!, player = room.players.get(first.id)!;
  room.predators.length = 0; room.foods.length = 0; room.hazards.length = 0;
  player.x = 1600; player.y = 1100; player.depth = 260; player.angle = 0;
  a.send({ type: 'input', input: { x: -0.5, y: 0, dive: 0, boost: false, heading: { x: 1, y: 0, depth: 0 } } });
  const backed = await b.wait('snapshot', m => m.snapshot.players.some(p => p.id === player.id && p.x < 1596 && Math.abs(p.angle) < 1e-8));
  assert.equal(backed.snapshot.players.find(p => p.id === player.id)!.angle, 0);
  a.send({ type: 'input', input: { x: 0, y: 0, dive: 0, boost: false, heading: { x: 0, y: 1, depth: 0 } } });
  await b.wait('snapshot', m => m.snapshot.players.some(p => p.id === player.id && Math.abs(p.angle - Math.PI / 2) < 1e-8));
  player.hp = 90;
  player.angle = 0;
  const preyX = player.x + 40;
  room.foods.push({ id: 'meal-one', x: preyX, y: player.y, depth: 260, kind: 'shrimp', species: 'prawn', size: 5, value: 2 });
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, heading: { x: 1, y: 0 } }); room.step(0.05);
  assert.equal(player.lastAttack?.kind, 'kill'); assert.equal(player.food, 0);
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: false });
  for (let i = 0; i < 12; i++) room.step(0.05);
  room.foods.push({ id: 'meal-two', x: preyX, y: player.y, depth: 260, kind: 'fish', species: 'anchovy', size: 8, value: 3 });
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: true, heading: { x: 1, y: 0 } }); room.step(0.05);
  assert.equal(player.lastAttack?.kind, 'kill'); assert.equal(room.foods.filter(food => food.kind === 'meat').length, 2);
  player.x = preyX + 2; player.depth = 240;
  room.setInput(player.id, { x: 0, y: 0, boost: false }); room.step(0.05);
  const own = await a.wait('snapshot', m => (m.snapshot.players.find(p => p.id === player.id)?.recentMeals?.length ?? 0) >= 2);
  const witnessed = await b.wait('snapshot', m => (m.snapshot.players.find(p => p.id === player.id)?.recentMeals?.length ?? 0) >= 2);
  const attack = own.snapshot.players.find(p => p.id === player.id)!.lastAttack!;
  assert.equal(attack.kind, 'kill'); assert.equal(attack.targetId, 'meal-two');
  assert.equal(attack.damage, 6); assert.equal(attack.targetHp, 0); assert.equal(attack.targetMaxHp, 6);
  assert.deepEqual(witnessed.snapshot.players.find(p => p.id === player.id)!.lastAttack, attack);
  const meals = own.snapshot.players.find(p => p.id === player.id)!.recentMeals!;
  assert.equal(new Set(meals.map(meal => meal.id)).size, 2); assert.equal(meals[0].at, meals[1].at);
  assert.deepEqual(new Set(meals.map(meal => meal.kind)), new Set(['fish', 'shrimp']));
  assert.equal(meals.reduce((sum, meal) => sum + meal.growth, 0), 5); assert.equal(meals.reduce((sum, meal) => sum + meal.healed, 0), 4);
  assert.deepEqual(witnessed.snapshot.players.find(p => p.id === player.id)!.recentMeals, meals);
});

test('a late-joining socket receives the same live ink volumes and authoritative ages as the room', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '魚', color: PALETTE[0] }); const first = await a.wait('welcome');
  const room = game.rooms.get(first.room)!, player = room.players.get(first.id)!;
  room.foods.length = 0; room.predators.length = 0; room.hazards.length = 0;
  player.x = 600; player.y = 1100; player.depth = seafloorDepth(player.x, player.y) - 24;
  room.foods.push({ id: 'network-octopus', kind: 'octopus', species: 'reef-octopus', x: 660, y: 1100, depth: seafloorDepth(660, 1100) - 8, size: 24, value: 7 });
  await a.wait('snapshot', message => message.snapshot.inkClouds?.some(cloud => cloud.sourceId === 'network-octopus' && cloud.age > 0) ?? false);
  const b = await connect(port);
  b.send({ type: 'join', mode: 'join', room: first.room, name: '朋友', color: PALETTE[1] }); await b.wait('welcome');
  const late = await b.wait('snapshot', message => message.snapshot.players.length === 2 && (message.snapshot.inkClouds?.length ?? 0) > 0);
  const cloud = late.snapshot.inkClouds![0];
  assert.equal(cloud.sourceId, 'network-octopus'); assert.ok(cloud.age > 0); assert.equal(cloud.lifetime, 5);
  assert.ok(cloud.radius >= 32 && cloud.radius <= 120); assert.ok(Number.isFinite(cloud.depth));
  const original = await a.wait('snapshot', message => message.snapshot.tick >= late.snapshot.tick && message.snapshot.players.length === 2);
  const shared = await b.wait('snapshot', message => message.snapshot.tick === original.snapshot.tick);
  assert.deepEqual(shared.snapshot.inkClouds, original.snapshot.inkClouds);
});

test('two sockets and a late join synchronize a shared net capture and its caught animation', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '網中魚 A', color: PALETTE[0] }); const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '網中魚 B', color: PALETTE[1] }); const second = await b.wait('welcome');
  const room = game.rooms.get(first.room)!;
  room.predators.length = 0; room.foods.length = 0; room.hazards.length = 0;
  const fish = [room.players.get(first.id)!, room.players.get(second.id)!];
  fish.forEach((player, index) => Object.assign(player, { x: 1600 + index * 12, y: 1100, depth: 200, invulnerable: 0 }));
  room.hazards.push({ id: 'network-net', kind: 'net', x: 1600, y: 1100, depth: 260, radius: NET_RULES.radius, phase: 0, state: 'casting', age: 0, castDuration: NET_RULES.castSeconds });
  for (let i = 0; i < 180 && !fish.every(player => player.netCapture); i++) room.step(0.05);
  assert.ok(fish.every(player => player.netCapture?.netId === 'network-net'));
  const capturedA = await a.wait('snapshot', m => m.snapshot.players.filter(p => p.netCapture?.netId === 'network-net').length === 2);
  const capturedB = await b.wait('snapshot', m => m.snapshot.tick === capturedA.snapshot.tick);
  assert.deepEqual(capturedB.snapshot.hazards, capturedA.snapshot.hazards);
  assert.deepEqual(capturedB.snapshot.players, capturedA.snapshot.players);
  for (const player of capturedA.snapshot.players) { assert.equal(player.hp, 100); assert.equal(player.alive, true); }
  const late = await connect(port);
  late.send({ type: 'join', mode: 'join', room: first.room, name: '後到觀察魚', color: PALETTE[2] }); await late.wait('welcome');
  const lateCapture = await late.wait('snapshot', m => m.snapshot.hazards.some(h => h.id === 'network-net' && h.net?.capturedPlayerIds.length === 2));
  assert.equal(lateCapture.snapshot.hazards.find(h => h.id === 'network-net')!.net!.phase, 'hauling');
  for (let i = 0; i < 100 && fish.some(player => player.alive); i++) room.step(0.05);
  const caughtA = await a.wait('snapshot', m => m.snapshot.players.filter(p => p.netResult?.kind === 'caught').length === 2);
  const caughtB = await b.wait('snapshot', m => m.snapshot.tick === caughtA.snapshot.tick);
  assert.deepEqual(caughtB.snapshot.players, caughtA.snapshot.players);
  const net = caughtA.snapshot.hazards.find(h => h.id === 'network-net')!.net!;
  assert.ok(net.bottomDepth <= 0); assert.equal(net.capturedPlayerIds.length, 2);
  for (const player of caughtA.snapshot.players.filter(p => p.netResult?.kind === 'caught')) {
    assert.equal(player.alive, false); assert.equal(player.hp, 0); assert.equal(player.netCapture, null);
    assert.equal(player.netResult!.at, net.caughtAt); assert.ok(player.depth! < 0);
  }
});

test('two sockets share the squid aim, locked tentacle sweep and real ink escape', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '魷魚前的小魚', color: PALETTE[0] }); const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '旁觀魚', color: PALETTE[1] }); const second = await b.wait('welcome');
  const room = game.rooms.get(first.room)!, player = room.players.get(first.id)!, observer = room.players.get(second.id)!;
  room.foods.length = 0; room.predators.length = 0; room.hazards.length = 0;
  Object.assign(player, { x: 14440, y: 10800, depth: 1800, stage: 1, size: STAGES[1].size, food: STAGES[1].min, invulnerable: 0 });
  Object.assign(observer, { x: 15440, y: 10800, depth: 1800, stage: 1, size: STAGES[1].size, food: STAGES[1].min, invulnerable: 100 });
  room.foods.push({ id: 'network-squid', kind: 'squid', species: 'giant-squid', x: 14000, y: 10800, depth: 1800, size: 180, value: 32, angle: 0 });
  room.step(0.05);
  const aimedA = await a.wait('snapshot', m => m.snapshot.foods.some(food => food.id === 'network-squid' && food.tentacleAttack?.phase === 'aiming'));
  const aimedB = await b.wait('snapshot', m => m.snapshot.tick === aimedA.snapshot.tick);
  assert.deepEqual(aimedB.snapshot.foods, aimedA.snapshot.foods);
  const squid = room.foods.find(food => food.id === 'network-squid')!;
  for (let i = 0; i < 20 && squid.tentacleAttack?.phase === 'aiming'; i++) room.step(0.05);
  const extending = await b.wait('snapshot', m => m.snapshot.foods.some(food => food.id === squid.id && food.tentacleAttack?.phase === 'extending'));
  const locked = extending.snapshot.foods.find(food => food.id === squid.id)!.tentacleAttack!;
  assert.equal(locked.targetId, player.id); assert.equal(locked.roots.length, 2);
  for (let i = 0; i < 8 && squid.tentacleAttack?.phase === 'extending'; i++) room.step(0.05);
  const hitA = await a.wait('snapshot', m => m.snapshot.foods.some(food => food.id === squid.id && food.tentacleAttack?.hit));
  const hitB = await b.wait('snapshot', m => m.snapshot.tick === hitA.snapshot.tick);
  assert.deepEqual(hitB.snapshot.foods, hitA.snapshot.foods);
  assert.equal(hitA.snapshot.players.find(fish => fish.id === player.id)!.hp, 40);
  assert.equal(hitA.snapshot.players.find(fish => fish.id === observer.id)!.hp, 100);
  assert.deepEqual(hitA.snapshot.foods.find(food => food.id === squid.id)!.tentacleAttack!.target, locked.target);
  player.x = squid.x - 200; player.y = squid.y; player.depth = squid.depth;
  a.send({ type: 'input', input: { x: 0, y: 0, boost: false, bite: true, biteTargetId: squid.id, heading: { x: 1, y: 0 } } });
  const inkB = await b.wait('snapshot', m => m.snapshot.inkClouds?.some(cloud => cloud.sourceId === squid.id) ?? false);
  const inkA = await a.wait('snapshot', m => m.snapshot.tick === inkB.snapshot.tick);
  assert.deepEqual(inkA.snapshot.inkClouds, inkB.snapshot.inkClouds);
  const escaping = inkB.snapshot.foods.find(food => food.id === squid.id)!;
  assert.equal(escaping.tentacleAttack?.phase, 'cooldown'); assert.equal(escaping.behavior?.state, 'fleeing');
});

test('two sockets share a real boat ram, falling crew and one castaway meat reward', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '大魚', color: PALETTE[0] }); const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '觀察魚', color: PALETTE[1] }); const second = await b.wait('welcome');
  const room = game.rooms.get(first.room)!, player = room.players.get(first.id)!, observer = room.players.get(second.id)!;
  room.foods.length = 0; room.predators.length = 0; room.hazards.length = 0; room.boats.length = 0;
  Object.assign(player, { x: 1550, y: 1100, depth: 100, stage: 4, size: STAGES[4].size, food: STAGES[4].min, stamina: 100 });
  Object.assign(observer, { x: 2300, y: 1100, depth: 260 });
  room.boats.push({ id: 'network-boat', x: 1600, y: 1100, depth: 0, angle: 0, kind: 'hook', state: 'floating', age: 0, crewReleased: false, rollDirection: 1 });
  a.send({ type: 'input', input: { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true } });
  const rammedA = await a.wait('snapshot', m => m.snapshot.boats?.some(boat => boat.id === 'network-boat' && boat.state === 'rocking') ?? false);
  const rammedB = await b.wait('snapshot', m => m.snapshot.tick === rammedA.snapshot.tick);
  assert.deepEqual(rammedB.snapshot.boats, rammedA.snapshot.boats);
  assert.equal(rammedA.snapshot.boats![0].rammedBy, player.id);
  a.send({ type: 'input', input: { x: 0, y: 0, boost: false } });
  for (let i = 0; i < 40 && room.castaways.length === 0; i++) room.step(0.05);
  const thrownA = await a.wait('snapshot', m => m.snapshot.castaways?.some(crew => crew.boatId === 'network-boat' && crew.phase === 'falling') ?? false);
  const thrownB = await b.wait('snapshot', m => m.snapshot.tick === thrownA.snapshot.tick);
  assert.deepEqual(thrownB.snapshot.castaways, thrownA.snapshot.castaways);
  const crew = room.castaways.find(crew => crew.boatId === 'network-boat')!;
  for (let i = 0; i < 60 && crew.phase === 'falling'; i++) room.step(0.05);
  assert.equal(crew.phase, 'swimming');
  const swimming = await b.wait('snapshot', m => m.snapshot.castaways?.some(castaway => castaway.id === crew.id && castaway.phase === 'swimming') ?? false);
  assert.equal(swimming.snapshot.castaways!.filter(castaway => castaway.boatId === 'network-boat').length, 1);
  player.x = crew.x - 60; player.y = crew.y; player.depth = 20;
  a.send({ type: 'input', input: { x: 1, y: 0, boost: false, bite: true, biteTargetId: crew.id, heading: { x: 1, y: 0, depth: -0.1 } } });
  const mealA = await a.wait('snapshot', m => m.snapshot.players.find(fish => fish.id === player.id)?.recentMeals?.some(meal => meal.kind === 'castaway') ?? false);
  const mealB = await b.wait('snapshot', m => m.snapshot.tick === mealA.snapshot.tick);
  assert.deepEqual(mealB.snapshot.players, mealA.snapshot.players);
  const eater = mealA.snapshot.players.find(fish => fish.id === player.id)!;
  assert.equal(eater.runCoins, SURFACE_HUNT_RULES.castawayValue); assert.equal(eater.food, STAGES[4].min + SURFACE_HUNT_RULES.castawayValue);
  assert.equal(eater.recentMeals!.filter(meal => meal.kind === 'castaway').length, 1);
  assert.equal(mealA.snapshot.castaways!.some(castaway => castaway.id === crew.id), false);
  assert.equal(mealA.snapshot.players.find(fish => fish.id === observer.id)!.runCoins, 0);
});

test('two sockets observe a ballistic bird bite and immediate meal without an underwater meat teleport', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '躍水魚', color: PALETTE[0] }); const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '旁觀魚', color: PALETTE[1] }); const second = await b.wait('welcome');
  const room = game.rooms.get(first.room)!, player = room.players.get(first.id)!, observer = room.players.get(second.id)!;
  room.foods.length = 0; room.predators.length = 0; room.hazards.length = 0; room.seagulls.length = 0;
  Object.assign(player, { x: 5000, y: 5000, depth: 20, stage: 2, size: STAGES[2].size, food: STAGES[2].min, stamina: 100 });
  Object.assign(observer, { x: 5500, y: 5500, depth: 260 });
  room.seagulls.push({ id: 'network-prey-bird', x: 5150, y: 5000, depth: -100, angle: Math.PI, state: 'circling', targetId: null });
  a.send({ type: 'input', input: { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true } });
  await a.wait('snapshot', m => !!m.snapshot.players.find(fish => fish.id === player.id)?.airborne);
  const biting = { type: 'input', input: { x: 0, y: 0, boost: false, bite: true, biteTargetId: 'network-prey-bird', heading: { x: 1, y: 0, depth: 0 } } };
  a.send(biting);
  const heldBite = setInterval(() => a.send(biting), 50); t.after(() => clearInterval(heldBite));
  const eatenA = await a.wait('snapshot', m => m.snapshot.players.find(fish => fish.id === player.id)?.recentMeals?.some(meal => meal.kind === 'seagull') ?? false);
  clearInterval(heldBite);
  const eatenB = await b.wait('snapshot', m => m.snapshot.tick === eatenA.snapshot.tick);
  assert.deepEqual(eatenB.snapshot.players, eatenA.snapshot.players);
  const eater = eatenA.snapshot.players.find(fish => fish.id === player.id)!;
  assert.ok(eater.airborne); assert.equal(eater.lastAttack?.targetKind, 'seagull'); assert.equal(eater.lastAttack?.kind, 'kill');
  assert.equal(eater.runCoins, SURFACE_HUNT_RULES.birdValue); assert.equal(eater.food, STAGES[2].min + SURFACE_HUNT_RULES.birdValue);
  assert.equal(eatenA.snapshot.seagulls!.some(gull => gull.id === 'network-prey-bird'), false);
  assert.equal(eatenA.snapshot.foods.some(food => food.sourceId === 'network-prey-bird'), false);
});
