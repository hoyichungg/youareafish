import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import type { OceanSimulation } from '../server/simulation.ts';
import { KAIJU_RULES, type MilitaryUnit } from '../shared/kaiju.ts';
import type { Player, ServerMessage } from '../shared/types.ts';

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const packets: ServerMessage[] = [];
  socket.on('message', raw => packets.push(JSON.parse(raw.toString()) as ServerMessage));
  await once(socket, 'open');
  return {
    socket,
    send(message: unknown) { socket.send(JSON.stringify(message)); },
    async wait<T extends ServerMessage['type']>(type: T, condition: (packet: Extract<ServerMessage, { type: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { type: T }>> {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const index = packets.findIndex(packet => packet.type === type && condition(packet as Extract<ServerMessage, { type: T }>));
        if (index >= 0) return packets.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for kaiju ${type}`);
    },
  };
}

let barrierSequence = 0;
async function barrier(client: Awaited<ReturnType<typeof connect>>) {
  const at = ++barrierSequence;
  client.send({ type: 'ping', at });
  await client.wait('pong', packet => packet.at === at);
}

function clearEcology(room: OceanSimulation) {
  room.foods.length = room.predators.length = room.hazards.length = room.seagulls.length = 0;
}

function eatHumanMeal(room: OceanSimulation, player: Player, x = 1600, y = 1100) {
  clearEcology(room);
  Object.assign(player, { x, y, depth: 260, angle: 0, pitch: 0, invulnerable: 0 });
  const id = `human-meal-${player.id}-${room.tick}`;
  // Controlled encounter; the real simulation must claim and consume it.
  room.foods.push({ id, kind: 'meat', sourceKind: 'castaway', sourceId: `castaway-${player.id}`, x, y, depth: 260, size: 10, value: 8, expiresAt: room.time + 30 });
  room.setInput(player.id, { x: 0, y: 0, boost: false });
  room.step(.05);
  assert.ok(!room.foods.some(food => food.id === id), 'the meal was actually consumed');
  assert.ok(player.kaiju, 'the authoritative human meal triggers mutation');
  assert.equal(player.hp, KAIJU_RULES.maxHp);
  assert.equal(player.size, KAIJU_RULES.size);
}

function targetShip(room: OceanSimulation, player: Player): MilitaryUnit {
  const unit: MilitaryUnit = {
    id: `network-target-${room.tick}`, kind: 'ship', x: player.x + 700, y: player.y, depth: 0,
    angle: Math.PI, size: 60, hp: 1000, maxHp: 1000, targetId: player.id, fireAt: room.time + 100,
  };
  const units = room.snapshot().military!;
  units.splice(0, units.length, unit);
  room.snapshot().projectiles!.length = 0;
  return unit;
}

test('kaiju network: forged client state cannot mutate a fish; a real human meal broadcasts mutation and emergency to every player', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), client = await connect(port), observer = await connect(port);
  const forged = { startedAt: 0, kills: 999, atomicReadyAt: 0, atomicUntil: 999 };
  client.send({ type: 'join', mode: 'create', name: '突變驗證', color: '#f6bf64', kaiju: forged, hp: 99999, size: 110 });
  const welcome = await client.wait('welcome'), room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  observer.send({ type: 'join', mode: 'join', room: welcome.room, name: '旁觀小魚', color: '#8cdbcf' });
  const otherWelcome = await observer.wait('welcome'), other = room.players.get(otherWelcome.id)!;
  other.x = 6000; other.y = 6000;
  clearEcology(room);
  assert.ok(!player.kaiju);
  assert.equal(player.hp, 100);
  client.send({ type: 'input', input: { x: 0, y: 0, boost: false, atomicBreath: true, kaiju: forged, hp: 99999, size: 110 } });
  await barrier(client);
  room.step(.05);
  assert.ok(!player.kaiju, 'an ordinary fish cannot activate mutation by requesting atomic breath');
  assert.equal(player.hp, 100);
  assert.ok(!room.snapshot().emergency);

  for (const atomicBreath of ['true', 1, {}, null]) {
    client.send({ type: 'input', input: { x: 0, y: 0, boost: false, atomicBreath } });
    await client.wait('error');
    assert.ok(!player.kaiju);
  }
  eatHumanMeal(room, player);
  const isMutated = (packet: Extract<ServerMessage, { type: 'snapshot' }>) => !!packet.snapshot.players.find(fish => fish.id === player.id)?.kaiju;
  const [ownView, otherView] = await Promise.all([client.wait('snapshot', isMutated), observer.wait('snapshot', isMutated)]);
  for (const packet of [ownView, otherView]) {
    const giant = packet.snapshot.players.find(fish => fish.id === player.id)!;
    assert.equal(giant.size, KAIJU_RULES.size);
    assert.equal(giant.hp, KAIJU_RULES.maxHp);
    assert.deepEqual(packet.snapshot.emergency!.activePlayerIds, [player.id]);
    assert.equal(packet.snapshot.emergency!.level, 1);
    assert.ok(packet.snapshot.military!.some(unit => unit.kind === 'ship'));
    assert.ok(!packet.snapshot.players.find(fish => fish.id === other.id)!.kaiju);
  }
});

test('kaiju network: atomic input damages military and nearby players, respects cooldown, and does not hit its caster or fish outside the cone', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), client = await connect(port), victimClient = await connect(port), rivalClient = await connect(port), safeClient = await connect(port);
  client.send({ type: 'join', mode: 'create', name: '原子吐息', color: '#f6bf64' });
  const welcome = await client.wait('welcome'), room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  const companions: Player[] = [];
  for (const [index, connection] of [victimClient, rivalClient, safeClient].entries()) {
    connection.send({ type: 'join', mode: 'join', room: welcome.room, name: `波及測試${index}`, color: '#8cdbcf' });
    const joined = await connection.wait('welcome');
    companions.push(room.players.get(joined.id)!);
  }
  const [victim, rival, safe] = companions;
  eatHumanMeal(room, player);
  eatHumanMeal(room, rival, 5000, 5000);
  Object.assign(player, { x: 1600, y: 1100, depth: 40, angle: 0, pitch: 0, invulnerable: 0 });
  Object.assign(victim, { x: player.x + 700, y: player.y, depth: 40, invulnerable: 0 });
  Object.assign(rival, { x: player.x + 900, y: player.y + 50, depth: 40, invulnerable: 0 });
  Object.assign(safe, { x: player.x + 700, y: player.y + 850, depth: 40, invulnerable: 0 });
  const unit = targetShip(room, player);
  const ownHp = player.hp, rivalHp = rival.hp, safeHp = safe.hp, beforeFire = room.time;
  client.send({ type: 'input', input: { x: 0, y: 0, boost: false, heading: { x: 1, y: 0, depth: 0 }, atomicBreath: true } });
  const fired = await client.wait('snapshot', packet => (packet.snapshot.players.find(fish => fish.id === player.id)?.kaiju?.atomicReadyAt ?? 0) > beforeFire + 1);
  const readyAt = player.kaiju!.atomicReadyAt;
  assert.ok(unit.hp < unit.maxHp, 'real websocket atomic input damages the enemy vessel');
  assert.equal(player.hp, ownHp, 'the caster is excluded from its own breath');
  assert.ok(rival.hp < rivalHp, 'another transformed player is also affected');
  assert.equal(safe.hp, safeHp, 'a player outside the beam is not damaged');
  const victimView = await victimClient.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === victim.id && !fish.alive));
  assert.equal(victimView.snapshot.players.find(fish => fish.id === victim.id)!.hp, 0, 'the ordinary fish receives authoritative lethal collateral damage');
  assert.ok(fired.snapshot.players.find(fish => fish.id === rival.id)!.hp < rivalHp);

  for (let repeat = 0; repeat < 4; repeat++) client.send({ type: 'input', input: { x: 0, y: 0, boost: false, atomicBreath: true } });
  await barrier(client);
  room.step(.05);
  assert.equal(player.kaiju!.atomicReadyAt, readyAt, 'repeated network requests cannot bypass the cooldown');
  assert.equal(safe.hp, safeHp);
});

test('kaiju network: military death ends the encounter and respawn creates a normal fish without replaying atomic input', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), client = await connect(port);
  client.send({ type: 'join', mode: 'create', name: '巨獸重生', color: '#f6bf64' });
  const welcome = await client.wait('welcome'), room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  eatHumanMeal(room, player);
  const originalRun = player.challenges!.runId;
  targetShip(room, player);
  player.hp = 1; player.invulnerable = 0;
  room.snapshot().projectiles!.push({
    id: 'network-lethal-shell', kind: 'shell', sourceId: 'military-test', targetId: player.id,
    x: player.x - 20, y: player.y, depth: player.depth, velocity: { x: 400, y: 0, depth: 0 },
    damage: 100, radius: 20, expiresAt: room.time + 5,
  });
  room.step(.05);
  assert.equal(player.alive, false, 'the real projectile collision runs the death path');
  const death = await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && !fish.alive));
  assert.ok(!death.snapshot.emergency);
  assert.equal(death.snapshot.military!.length, 0);
  assert.equal(death.snapshot.projectiles!.length, 0);
  const endedReadyAt = player.kaiju!.atomicReadyAt;
  client.send({ type: 'input', input: { x: 0, y: 0, boost: false, atomicBreath: true } });
  await barrier(client); room.step(.05);
  assert.equal(player.kaiju!.atomicReadyAt, endedReadyAt, 'a dead monster cannot fire');

  client.send({ type: 'respawn', kaiju: player.kaiju, hp: KAIJU_RULES.maxHp, size: KAIJU_RULES.size });
  const respawn = await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && fish.alive && fish.challenges?.runId !== originalRun));
  const fresh = respawn.snapshot.players.find(fish => fish.id === player.id)!;
  assert.ok(!fresh.kaiju);
  assert.equal(fresh.hp, 100);
  assert.ok(fresh.size < KAIJU_RULES.size);
  assert.ok(!respawn.snapshot.emergency);
  assert.equal(respawn.snapshot.military!.length, 0);
});

test('kaiju network: a military shell aimed at one giant can strike a small fish and splash another giant', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), targetClient = await connect(port), bystanderClient = await connect(port), giantClient = await connect(port);
  targetClient.send({ type: 'join', mode: 'create', name: '軍方目標', color: '#f6bf64' });
  const targetWelcome = await targetClient.wait('welcome'), room = game.rooms.get(targetWelcome.room)!, target = room.players.get(targetWelcome.id)!;
  bystanderClient.send({ type: 'join', mode: 'join', room: targetWelcome.room, name: '炮火旁觀魚', color: '#8cdbcf' });
  const fishWelcome = await bystanderClient.wait('welcome'), bystander = room.players.get(fishWelcome.id)!;
  giantClient.send({ type: 'join', mode: 'join', room: targetWelcome.room, name: '另一隻巨獸', color: '#b8a3ed' });
  const giantWelcome = await giantClient.wait('welcome'), giant = room.players.get(giantWelcome.id)!;
  eatHumanMeal(room, target);
  eatHumanMeal(room, giant, 5000, 5000);
  Object.assign(target, { x: 2400, y: 1100, depth: 40, invulnerable: 0 });
  Object.assign(bystander, { x: 1900, y: 1100, depth: 40, hp: 25, invulnerable: 0 });
  Object.assign(giant, { x: 1970, y: 1150, depth: 40, invulnerable: 0 });
  const vessel = targetShip(room, target);
  vessel.x = 1700;
  const targetHp = target.hp, giantHp = giant.hp;
  room.snapshot().projectiles!.push({
    id: 'network-collateral-shell', kind: 'shell', sourceId: vessel.id, targetId: target.id,
    x: 1800, y: 1100, depth: 40, velocity: { x: 4000, y: 0, depth: 0 },
    damage: 60, radius: 5, expiresAt: room.time + 5,
  });
  room.step(.05);
  assert.equal(bystander.alive, false, 'a fish can intercept a shell assigned to a different target');
  assert.ok(giant.hp < giantHp, 'the same explosion can hurt a second monster');
  assert.equal(target.hp, targetHp, 'the distant intended target is not damaged by an intercepted shell');
  const view = await bystanderClient.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === bystander.id && !fish.alive));
  assert.equal(view.snapshot.players.find(fish => fish.id === bystander.id)!.hp, 0);
  assert.ok(view.snapshot.players.find(fish => fish.id === giant.id)!.hp < giantHp);
  assert.ok(view.snapshot.emergency, 'collateral fish death must not end either living giant encounter');
});

test('kaiju network: disconnecting one giant keeps the other battle active; disconnecting the last cleans the room', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), first = await connect(port), second = await connect(port), spectator = await connect(port);
  first.send({ type: 'join', mode: 'create', name: '巨獸甲', color: '#f6bf64' });
  const firstWelcome = await first.wait('welcome'), room = game.rooms.get(firstWelcome.room)!;
  second.send({ type: 'join', mode: 'join', room: firstWelcome.room, name: '巨獸乙', color: '#8cdbcf' });
  const secondWelcome = await second.wait('welcome');
  spectator.send({ type: 'join', mode: 'join', room: firstWelcome.room, name: '遠方觀察', color: '#b8a3ed' });
  const spectatorWelcome = await spectator.wait('welcome');
  Object.assign(room.players.get(spectatorWelcome.id)!, { x: 8000, y: 8000 });
  eatHumanMeal(room, room.players.get(firstWelcome.id)!);
  eatHumanMeal(room, room.players.get(secondWelcome.id)!, 5000, 5000);
  const beganAt = room.snapshot().emergency!.startedAt;
  assert.equal(room.snapshot().emergency!.activePlayerIds.length, 2);
  first.socket.close(); await once(first.socket, 'close');
  const remaining = await spectator.wait('snapshot', packet => packet.snapshot.emergency?.activePlayerIds.length === 1 && packet.snapshot.emergency.activePlayerIds[0] === secondWelcome.id);
  assert.equal(remaining.snapshot.emergency!.startedAt, beganAt, 'leaving must not reset the escalating battle');
  assert.ok(!remaining.snapshot.players.some(fish => fish.id === firstWelcome.id));
  assert.ok(remaining.snapshot.military!.every(unit => unit.targetId === secondWelcome.id));

  second.socket.close(); await once(second.socket, 'close');
  const ended = await spectator.wait('snapshot', packet => !packet.snapshot.emergency && !packet.snapshot.players.some(fish => fish.id === secondWelcome.id));
  assert.equal(ended.snapshot.military!.length, 0);
  assert.equal(ended.snapshot.projectiles!.length, 0);
  assert.equal(ended.snapshot.players.length, 1);
  assert.ok(ended.snapshot.players[0].alive);
});
