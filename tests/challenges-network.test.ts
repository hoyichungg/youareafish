import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { ProfileStore } from '../server/profiles.ts';
import type { Food, Player, ProfileView, ServerMessage } from '../shared/types.ts';
import { defeatAndEat } from './qa-combat-support.ts';

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`), messages: ServerMessage[] = [];
  socket.on('message', raw => messages.push(JSON.parse(raw.toString()) as ServerMessage));
  await once(socket, 'open');
  return {
    send(message: unknown) { socket.send(JSON.stringify(message)); },
    async wait<T extends ServerMessage['type']>(type: T, condition: (packet: Extract<ServerMessage, { type: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { type: T }>> {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const index = messages.findIndex(packet => packet.type === type && condition(packet as Extract<ServerMessage, { type: T }>));
        if (index >= 0) return messages.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for challenge ${type}`);
    },
  };
}

function feedThreePrawns(room: OceanSimulation, player: Player) {
  room.predators.length = 0; room.hazards.length = 0; room.seagulls.length = 0;
  for (let meal = 0; meal < 3; meal++) {
    // Place real prey to isolate accounting; bites, death, meat and feeding all
    // run through the authoritative simulation rather than changing progress.
    Object.assign(player, { x: 1600, y: 1100, depth: 260, angle: 0, pitch: 0 });
    room.foods.length = 0;
    const prey: Food = { id: `challenge-prawn-${meal}`, kind: 'shrimp', species: 'prawn', x: player.x + 40, y: player.y, depth: player.depth, size: 6, value: 2 };
    room.foods.push(prey); defeatAndEat(room, player, prey);
  }
  room.foods.length = 0;
}

test('challenge simulation emits one sequenced bonus after real meals and never pays it on later ticks', async () => {
  const room = createSimulation('BONUS', false, () => 0.5), player = room.addPlayer('challenge-fish', '挑戰魚', '#f6bf64');
  const profiles = new ProfileStore(), identity = await profiles.create();
  feedThreePrawns(room, player);
  const rewards = room.drainRewards();
  assert.equal(rewards.length, 4);
  assert.deepEqual(rewards.map(reward => [reward.coins, reward.xp]), [[2, 2], [2, 2], [2, 2], [6, 0]]);
  assert.deepEqual(rewards.map(reward => reward.sequence), [1, 2, 3, 4]);
  assert.ok(rewards.every(reward => reward.playerId === player.id && reward.runId === player.challenges!.runId));
  assert.deepEqual(player.challenges!.completed, ['first-meals']);
  assert.equal(player.challenges!.bonusCoins, 6);
  assert.equal(player.food, 6); assert.equal(player.runCoins, 12);
  for (const reward of rewards) await profiles.award(identity.profile.id, reward);
  // Storage retries see the same shared reward sequence and cannot double-pay.
  for (const reward of rewards) await profiles.award(identity.profile.id, reward);
  const saved = await profiles.authenticate(identity.token);
  assert.equal(saved.coins, 12); assert.equal(saved.lifetimeXp, 6);
  for (let tick = 0; tick < 10; tick++) {
    room.setInput(player.id, { x: 0, y: 0, boost: false, bite: true }); room.step(0.05);
  }
  assert.deepEqual(room.drainRewards(), []);
  assert.equal(player.runCoins, 12);
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: false });
  player.hp = 1; player.invulnerable = 0;
  room.predators.push({ id: 'challenge-death', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
  room.step(0.05);
  assert.equal(player.alive, false);
  const next = room.respawn(player.id)!;
  assert.notEqual(next.challenges!.runId, player.challenges!.runId);
  assert.equal(next.challenges!.safeMeals, 0);
  assert.deepEqual(next.challenges!.completed, []);
  assert.equal(next.runCoins, 0);
  assert.deepEqual(await profiles.authenticate(identity.token), saved);
});

test('challenge bonuses reach authenticated profiles once, preserve food XP, and reset only the new life', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 });
  t.after(() => game.close());
  const port = await game.listen(), base = `http://127.0.0.1:${port}`;
  const created = await fetch(`${base}/api/profile`, { method: 'POST' });
  assert.equal(created.status, 201);
  const { token, profile } = await created.json() as { token: string; profile: ProfileView };
  const readProfile = async () => {
    const response = await fetch(`${base}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    return (await response.json() as { profile: ProfileView }).profile;
  };
  const client = await connect(port);
  client.send({ type: 'join', mode: 'create', name: '挑戰驗證魚', color: '#f6bf64', profileToken: token });
  const welcome = await client.wait('welcome');
  const room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  const firstRun = player.challenges!.runId;
  feedThreePrawns(room, player);
  const completed = await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && fish.challenges?.completed.includes('first-meals') === true));
  const observed = completed.snapshot.players.find(fish => fish.id === player.id)!;
  assert.equal(observed.challenges!.safeMeals, 3);
  assert.deepEqual(observed.challenges!.safeSpecies, ['prawn']);
  assert.deepEqual(observed.challenges!.completed, ['first-meals']);
  assert.equal(observed.challenges!.bonusCoins, 6);
  assert.equal(observed.food, 6);
  assert.equal(observed.runCoins, 12);
  const credited = await client.wait('profile', packet => packet.profile.id === profile.id && packet.profile.coins === 12);
  assert.equal(credited.profile.lifetimeXp, 6, 'the bonus adds coins but must not inflate meal XP');

  // Replayed controls and forged completion fields cannot pay the bonus again.
  const repeated = { type: 'input', input: { x: 0, y: 0, boost: false, bite: true }, challenges: { completed: ['first-meals', 'varied-diet', 'round-trip'], bonusCoins: 9999 } };
  for (let repeat = 0; repeat < 5; repeat++) client.send(repeated);
  client.send({ type: 'ping', at: 12345 });
  await client.wait('pong', packet => packet.at === 12345);
  room.foods.length = 0;
  for (let tick = 0; tick < 10; tick++) room.step(0.05);
  assert.deepEqual(player.challenges!.completed, ['first-meals']);
  assert.equal(player.runCoins, 12);
  const stable = await readProfile();
  assert.equal(stable.coins, 12); assert.equal(stable.lifetimeXp, 6);

  // Die through an actual predator collision, then request a normal respawn.
  room.setInput(player.id, { x: 0, y: 0, boost: false, bite: false });
  room.foods.length = 0; room.hazards.length = 0; player.hp = 1; player.invulnerable = 0;
  room.predators.push({ id: 'challenge-death', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
  room.step(0.05);
  assert.equal(player.alive, false);
  room.predators.length = 0;
  client.send({ type: 'respawn', species: 'sea-bass' });
  const respawned = await client.wait('snapshot', packet => packet.snapshot.players.some(fish => fish.id === player.id && fish.alive && fish.challenges?.runId !== firstRun));
  const next = respawned.snapshot.players.find(fish => fish.id === player.id)!;
  assert.notEqual(next.challenges!.runId, firstRun);
  assert.equal(next.challenges!.safeMeals, 0);
  assert.deepEqual(next.challenges!.safeSpecies, []);
  assert.deepEqual(next.challenges!.completed, []);
  assert.equal(next.challenges!.reachedTwilight, false);
  assert.equal(next.challenges!.bonusCoins, 0);
  assert.equal(next.runCoins, 0); assert.equal(next.food, 0);
  const afterRespawn = await readProfile();
  assert.equal(afterRespawn.coins, 12); assert.equal(afterRespawn.lifetimeXp, 6);
});
