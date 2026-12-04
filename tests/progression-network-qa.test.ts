import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import type { OceanSimulation } from '../server/simulation.ts';
import type { Food, Player, ProfileView, ServerMessage } from '../shared/types.ts';
import { defeatAndEat } from './qa-combat-support.ts';

type Envelope = { profile: ProfileView; token?: string; error?: string; serverId?: string };
async function api(port: number, route: string, method = 'GET', token?: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  const result = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extraHeaders }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: result.status, data: await result.json() as Envelope };
}
async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`), packets: ServerMessage[] = [];
  socket.on('message', raw => packets.push(JSON.parse(raw.toString()) as ServerMessage)); await once(socket, 'open');
  return {
    socket, packets, send: (message: unknown) => socket.send(JSON.stringify(message)),
    async wait<T extends ServerMessage['type']>(type: T, condition: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const found = packets.find(packet => packet.type === type && condition(packet as Extract<ServerMessage, { type: T }>));
        if (found) return found as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`No ${type} packet satisfied the expected authoritative result`);
    },
    async close() { if (socket.readyState === WebSocket.CLOSED) return; const closed = once(socket, 'close'); socket.close(); await closed; },
  };
}
function earnFromRealMeat(room: OceanSimulation, player: Player, count: number) {
  room.predators.length = 0; room.hazards.length = 0; room.seagulls.length = 0;
  const before = player.food;
  for (let i = 0; i < count; i++) {
    // Controlled prey placement isolates accounting; attacks, death, drops and pickup are all simulated.
    Object.assign(player, { x: 1600, y: 1100, depth: 260, angle: 0, pitch: 0 });
    room.hazards.length = 0; room.foods.length = 0;
    const prey: Food = { id: `accounting-prawn-${room.tick}-${i}`, kind: 'shrimp', species: 'prawn', x: player.x + 40, y: player.y, depth: player.depth, size: 6, value: 2, angle: 0 };
    room.foods.push(prey); defeatAndEat(room, player, prey);
  }
  assert.equal(player.food, before + count * 2);
}

test('QA progression network: authentication, locked species and one-active-session rules cannot be bypassed by client fields', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1' }); t.after(() => game.close());
  const port = await game.listen();
  assert.equal((await api(port, '/api/profile')).status, 401);
  assert.equal((await api(port, '/api/profile', 'GET', 'forged-token')).status, 401);
  assert.equal((await api(port, '/api/profile', 'POST', undefined, { coins: 999999, lifetimeXp: 999999, unlockedSpecies: ['reef-shark'] })).status, 400);
  const created = await api(port, '/api/profile', 'POST');
  assert.equal(created.status, 201); assert.ok(created.data.token);
  const { token, profile } = created.data;
  assert.equal(profile.coins, 0); assert.equal(profile.lifetimeXp, 0);
  assert.deepEqual(new Set(profile.unlockedSpecies), new Set(['sea-bass', 'mackerel']));
  const modified = await api(port, '/api/profile', 'POST', token, { id: 'other-profile', coins: 999999, unlockedSpecies: ['reef-shark'] });
  assert.equal(modified.status, 400); assert.deepEqual((await api(port, '/api/profile', 'GET', token)).data.profile, profile);
  assert.equal((await api(port, '/api/profile/unlock', 'POST', token, { species: 'barracuda', cost: -999 })).status, 400);
  assert.equal((await api(port, '/api/profile/unlock', 'POST', token, { species: 'barracuda' })).status, 409);
  assert.equal((await api(port, '/api/profile/unlock', 'POST', token, { species: 'not-a-fish' })).status, 400);
  const a = await connect(port), b = await connect(port);
  a.send({ type: 'join', mode: 'create', name: '買不起的鯊魚', color: '#f6bf64', profileToken: token, species: 'reef-shark', unlockedSpecies: ['reef-shark'] });
  await a.wait('error'); assert.equal(game.rooms.size, 0);
  a.send({ type: 'join', mode: 'create', name: '鯖魚', color: '#f6bf64', profileToken: token, species: 'mackerel', coins: 9999, size: 999 });
  const welcome = await a.wait('welcome'), room = game.rooms.get(welcome.room)!, player = room.players.get(welcome.id)!;
  assert.equal(player.species, 'mackerel'); assert.equal(player.size, 16);
  b.send({ type: 'join', mode: 'quick', name: '重複登入', color: '#f6bf64', profileToken: token, species: 'sea-bass' });
  await b.wait('error'); assert.equal([...game.rooms.values()].reduce((sum, ocean) => sum + ocean.players.size, 0), 1);
  a.send({ type: 'profile', profile: { id: profile.id, coins: 9999, lifetimeXp: 9999, unlockedSpecies: ['reef-shark'] } });
  a.send({ type: 'ping', at: 771 }); await a.wait('pong', packet => packet.at === 771);
  assert.deepEqual((await api(port, '/api/profile', 'GET', token)).data.profile, profile);
  room.hazards.length = 0; room.predators.length = 0; player.hp = 1; player.invulnerable = 0;
  room.predators.push({ id: 'selection-death', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
  room.step(0.05); assert.equal(player.alive, false);
  const errors = a.packets.filter(packet => packet.type === 'error').length;
  a.send({ type: 'respawn', species: 'reef-shark' }); a.send({ type: 'ping', at: 772 }); await a.wait('pong', packet => packet.at === 772);
  assert.ok(a.packets.filter(packet => packet.type === 'error').length > errors); assert.equal(room.players.get(player.id)!.alive, false);
  await a.close();
  const releasedBy = Date.now() + 3000;
  while ([...game.clients.values()].some(client => client.id === welcome.id) && Date.now() < releasedBy) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(![...game.clients.values()].some(client => client.id === welcome.id), 'the server must observe the close and release the active profile');
  b.send({ type: 'join', mode: 'quick', name: '重新連線', color: '#f6bf64', profileToken: token, species: 'sea-bass' });
  await b.wait('welcome'); await b.close();
});

test('QA progression network: actual meat rewards are private, purchases charge once, and reconnecting after server restart preserves progress', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-profile-qa-'));
  let game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory });
  t.after(async () => { await game.close(); await rm(directory, { recursive: true, force: true }); });
  let port = await game.listen();
  const created = await api(port, '/api/profile', 'POST'), token = created.data.token!, profileId = created.data.profile.id;
  const other = await api(port, '/api/profile', 'POST'), a = await connect(port), observer = await connect(port);
  const serverId = (await api(port, '/health')).data.serverId; assert.ok(serverId);
  a.send({ type: 'join', mode: 'create', name: '賺金幣', color: '#f6bf64', profileToken: token, species: 'sea-bass' });
  const joined = await a.wait('welcome'), room = game.rooms.get(joined.room)!, player = room.players.get(joined.id)!;
  observer.send({ type: 'join', mode: 'join', room: joined.room, name: '另一個帳號', color: '#8cdbcf', profileToken: other.data.token, species: 'sea-bass' });
  const friend = await observer.wait('welcome'); room.players.get(friend.id)!.x = 3000;
  // Three safe meals also complete the once-per-life +6 coin challenge; XP stays meal-only.
  earnFromRealMeat(room, player, 60);
  const credited = await a.wait('profile', packet => packet.profile.coins === 126);
  assert.equal(credited.profile.lifetimeXp, 120); assert.equal(player.runCoins, 126);
  assert.equal((await api(port, '/api/profile', 'GET', other.data.token)).data.profile.coins, 0);
  assert.ok(observer.packets.filter(packet => packet.type === 'profile').every(packet => packet.profile.id === other.data.profile.id));
  assert.ok(!JSON.stringify(observer.packets).includes(token));
  // Bait still advances the run but does not award permanent coins or XP.
  room.foods.length = 0; room.hazards.length = 0; player.invulnerable = 0;
  room.hazards.push({ id: 'no-coin-bait', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } });
  const beforeBait = player.food; room.step(0.05); assert.ok(player.fishing); assert.equal(player.food, beforeBait + 2);
  assert.equal(player.runCoins, 126); assert.equal((await api(port, '/api/profile', 'GET', token)).data.profile.lifetimeXp, 120);
  assert.equal((await api(port, '/api/profile/unlock', 'POST', token, { species: 'barracuda', price: 0 })).status, 400);
  const purchases = await Promise.all(Array.from({ length: 4 }, () => api(port, '/api/profile/unlock', 'POST', token, { species: 'barracuda' })));
  assert.ok(purchases.every(result => result.status === 200));
  const bought = (await api(port, '/api/profile', 'GET', token)).data.profile;
  assert.equal(bought.coins, 66); assert.equal(bought.lifetimeXp, 120); assert.equal(bought.unlockedSpecies.filter(id => id === 'barracuda').length, 1);
  await a.close(); await observer.close(); await game.close();
  game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory }); port = await game.listen();
  assert.equal((await api(port, '/health')).data.serverId, serverId);
  const restored = (await api(port, '/api/profile', 'GET', token)).data.profile;
  assert.equal(restored.id, profileId); assert.deepEqual(restored, bought);
  const returning = await connect(port);
  returning.send({ type: 'join', mode: 'create', name: '已解鎖梭魚', color: '#f6bf64', profileToken: token, species: 'barracuda' });
  const welcome = await returning.wait('welcome');
  assert.equal(game.rooms.get(welcome.room)!.players.get(welcome.id)!.species, 'barracuda');
  assert.equal(game.rooms.get(welcome.room)!.players.get(welcome.id)!.runCoins, 0);
  assert.deepEqual((await api(port, '/api/profile', 'GET', token)).data.profile, bought);
});

test('QA progression network: failed writes never claim success and queued real rewards retry exactly once after storage recovers', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-profile-failure-')), backup = `${directory}-backup`;
  const game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory });
  let blocked = false;
  t.after(async () => { if (blocked) { await rm(directory, { force: true }); await rename(backup, directory); } await game.close(); await rm(directory, { recursive: true, force: true }); });
  const port = await game.listen(), created = await api(port, '/api/profile', 'POST'), token = created.data.token!;
  const client = await connect(port);
  client.send({ type: 'join', mode: 'create', name: '保存故障驗證', color: '#f6bf64', profileToken: token });
  const joined = await client.wait('welcome'), room = game.rooms.get(joined.room)!, player = room.players.get(joined.id)!;
  earnFromRealMeat(room, player, 30); await client.wait('profile', packet => packet.profile.coins === 66);
  await rename(directory, backup); await writeFile(directory, 'temporarily block profile directory'); blocked = true;
  earnFromRealMeat(room, player, 1);
  await client.wait('error', packet => /儲存|保存|進度|存妥/.test(packet.message));
  assert.equal((await api(port, '/api/profile', 'GET', token)).data.profile.coins, 66);
  const failed = await api(port, '/api/profile/unlock', 'POST', token, { species: 'barracuda' });
  assert.equal(failed.status, 503);
  const unchanged = (await api(port, '/api/profile', 'GET', token)).data.profile;
  assert.equal(unchanged.coins, 66); assert.equal(unchanged.unlockedSpecies.includes('barracuda'), false);
  await rm(directory, { force: true }); await rename(backup, directory); blocked = false;
  await client.wait('profile', packet => packet.profile.coins === 68);
  const recovered = (await api(port, '/api/profile', 'GET', token)).data.profile;
  assert.equal(recovered.coins, 68); assert.equal(recovered.lifetimeXp, 62);
  const bought = await api(port, '/api/profile/unlock', 'POST', token, { species: 'barracuda' });
  assert.equal(bought.status, 200); assert.equal(bought.data.profile.coins, 8);
  for (let i = 0; i < 100; i++) room.step(0.05);
  assert.equal((await api(port, '/api/profile', 'GET', token)).data.profile.coins, 8);
});
