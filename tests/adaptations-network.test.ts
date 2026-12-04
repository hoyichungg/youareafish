import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import type { OceanSimulation } from '../server/simulation.ts';
import type { Food, Player, ProfileView, ServerMessage } from '../shared/types.ts';
import { defeatAndEat } from './qa-combat-support.ts';

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`), packets: ServerMessage[] = [];
  socket.on('message', raw => packets.push(JSON.parse(raw.toString()) as ServerMessage));
  await once(socket, 'open');
  return {
    send(message: unknown) { socket.send(JSON.stringify(message)); },
    async wait<T extends ServerMessage['type']>(type: T, condition: (packet: Extract<ServerMessage, { type: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { type: T }>> {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const index = packets.findIndex(packet => packet.type === type && condition(packet as Extract<ServerMessage, { type: T }>));
        if (index >= 0) return packets.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for adaptation ${type}`);
    },
  };
}

function earnThreeMeals(room: OceanSimulation, player: Player) {
  room.predators.length = 0; room.hazards.length = 0; room.seagulls.length = 0;
  for (let meal = 0; meal < 3; meal++) {
    // Only the encounter is controlled. Actual bites, drops and consumption
    // must unlock the server's specialization choice, not a forged counter.
    Object.assign(player, { x: 1600, y: 1100, depth: 260, angle: 0, pitch: 0 });
    room.foods.length = 0;
    const prey: Food = { id: `adaptation-prawn-${room.tick}-${meal}`, kind: 'shrimp', species: 'prawn', x: player.x + 40, y: player.y, depth: player.depth, size: 6, value: 2 };
    room.foods.push(prey); defeatAndEat(room, player, prey);
  }
  room.foods.length = 0;
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: false });
  assert.equal(player.challenges!.safeMeals, 3);
}

test('adaptation network: real meals unlock one private choice, invalid requests cannot grant or change it, and no reward is minted', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), base = `http://127.0.0.1:${port}`;
  const createProfile = async () => {
    const response = await fetch(`${base}/api/profile`, { method: 'POST' });
    assert.equal(response.status, 201);
    return await response.json() as { token: string; profile: ProfileView };
  };
  const readProfile = async (token: string) => {
    const response = await fetch(`${base}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    return (await response.json() as { profile: ProfileView }).profile;
  };
  const identity = await createProfile(), otherIdentity = await createProfile();
  const client = await connect(port), other = await connect(port);
  client.send({ type: 'join', mode: 'create', name: '專長驗證魚', color: '#f6bf64', profileToken: identity.token, adaptation: 'sharp-bite' });
  const welcome = await client.wait('welcome');
  const room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  assert.equal(player.adaptation, null, 'join fields cannot choose a specialization');
  other.send({ type: 'join', mode: 'join', room: welcome.room, name: '另一條魚', color: '#8cdbcf', profileToken: otherIdentity.token });
  const otherWelcome = await other.wait('welcome'), observer = room.players.get(otherWelcome.id)!;
  observer.x = 3000; observer.y = 3000;
  const runId = player.challenges!.runId;

  client.send({ type: 'adapt', adaptation: 'sharp-bite', runId, safeMeals: 3, challenges: { safeMeals: 3, runId } });
  await client.wait('error');
  assert.equal(player.adaptation, null);
  assert.equal(player.challenges!.safeMeals, 0, 'client counters never unlock the choice');

  earnThreeMeals(room, player);
  const credited = await client.wait('profile', packet => packet.profile.coins === 12);
  assert.equal(credited.profile.lifetimeXp, 6);
  const before = { food: player.food, coins: player.runCoins, hp: player.hp };
  for (const request of [
    { adaptation: 'not-a-specialization', runId },
    { adaptation: null, runId },
    { adaptation: { id: 'sharp-bite' }, runId },
    { adaptation: 'sharp-bite', runId: observer.challenges!.runId },
    { adaptation: 'sharp-bite', runId: null },
    { adaptation: 'sharp-bite' },
  ]) {
    client.send({ type: 'adapt', ...request });
    await client.wait('error');
    assert.equal(player.adaptation, null);
  }
  other.send({ type: 'adapt', adaptation: 'sharp-bite', runId, playerId: player.id });
  await other.wait('error');
  assert.equal(observer.adaptation, null, 'another player cannot borrow earned meals or target an arbitrary player');

  client.send({ type: 'adapt', adaptation: 'sharp-bite', runId });
  const selected = await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && fish.adaptation === 'sharp-bite'));
  assert.equal(selected.snapshot.players.find(fish => fish.id === observer.id)!.adaptation, null);
  assert.deepEqual({ food: player.food, coins: player.runCoins, hp: player.hp }, before);
  client.send({ type: 'adapt', adaptation: 'good-digestion', runId });
  await client.wait('error');
  assert.equal(player.adaptation, 'sharp-bite', 'a living fish cannot switch its specialization');

  // Retrying the same command is harmless regardless of whether the server
  // acknowledges the already-selected choice or returns its normal error.
  for (let retry = 0; retry < 4; retry++) client.send({ type: 'adapt', adaptation: 'sharp-bite', runId });
  client.send({ type: 'ping', at: 901 });
  await client.wait('pong', packet => packet.at === 901);
  assert.equal(player.adaptation, 'sharp-bite');
  assert.deepEqual({ food: player.food, coins: player.runCoins, hp: player.hp }, before);
  const saved = await readProfile(identity.token), untouched = await readProfile(otherIdentity.token);
  assert.equal(saved.coins, 12); assert.equal(saved.lifetimeXp, 6);
  assert.equal(untouched.coins, 0); assert.equal(untouched.lifetimeXp, 0);
});

test('adaptation network: death and respawn reset the choice and reject a delayed command from the previous life', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), client = await connect(port);
  client.send({ type: 'join', mode: 'create', name: '重新成長魚', color: '#f6bf64' });
  const welcome = await client.wait('welcome'), room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  earnThreeMeals(room, player);
  const firstRun = player.challenges!.runId;
  client.send({ type: 'adapt', adaptation: 'efficient-tail', runId: firstRun });
  await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && fish.adaptation === 'efficient-tail'));

  // A genuine collision supplies the normal death path before the websocket
  // respawn request creates a new run identity and a fresh adaptation choice.
  room.foods.length = 0; room.hazards.length = 0; player.hp = 1; player.invulnerable = 0;
  room.predators.push({ id: 'adaptation-death', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
  room.step(0.05);
  assert.equal(player.alive, false);
  client.send({ type: 'adapt', adaptation: 'good-digestion', runId: firstRun });
  await client.wait('error');
  assert.equal(player.adaptation, 'efficient-tail');
  room.predators.length = 0;
  client.send({ type: 'respawn', species: 'sea-bass', adaptation: 'good-digestion' });
  const respawned = await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && fish.alive && fish.challenges?.runId !== firstRun));
  const freshView = respawned.snapshot.players.find(fish => fish.id === player.id)!;
  assert.equal(freshView.adaptation, null);
  assert.equal(freshView.challenges!.safeMeals, 0);
  const fresh = room.players.get(player.id)!;
  earnThreeMeals(room, fresh);
  client.send({ type: 'adapt', adaptation: 'good-digestion', runId: firstRun });
  await client.wait('error');
  assert.equal(fresh.adaptation, null, 'even a newly eligible life rejects the old life command');
  client.send({ type: 'adapt', adaptation: 'good-digestion', runId: fresh.challenges!.runId });
  await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === fresh.id && fish.challenges?.runId === fresh.challenges!.runId && fish.adaptation === 'good-digestion'));
  assert.equal(fresh.adaptation, 'good-digestion');
  assert.equal(fresh.food, 6); assert.equal(fresh.runCoins, 12);
});
