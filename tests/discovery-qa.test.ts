import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.ts';
import { createSimulation, type OceanSimulation } from '../server/simulation.ts';
import { SpeciesDiscoveryTracker } from '../server/species-discovery.ts';
import { canObserveSpecies } from '../shared/discovery.ts';
import { playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import type { Food, ProfileView, ServerMessage } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';
import { CATALOG_ENTRIES } from '../shared/marine-catalog.ts';
import { discoveredCatalogEntry, projectCatalogDiscovery, type CatalogDiscoveryState } from '../src/catalog-discovery.ts';
import { ProfileClient } from '../src/profile-client.ts';

const dt = .05;
function empty(room: OceanSimulation) { room.foods.length = room.predators.length = room.hazards.length = room.seagulls.length = room.boats.length = 0; }
function scene() {
  const room = createSimulation('DISCOVERQA', false, () => .5), player = room.addPlayer('viewer', '觀察者', '#f6bf64');
  Object.assign(player, { x: 1200, y: 1100, depth: 260, invulnerable: 0 }); empty(room);
  const creature: Food = { id: 'visible-jelly', species: 'moon-jelly', kind: 'jellyfish', x: 1310, y: 1100, depth: 260, size: 20, value: 2, hp: 12, maxHp: 12, angle: 0 };
  room.foods.push(creature);
  return { room, player, creature, tracker: new SpeciesDiscoveryTracker() };
}
function advance(room: OceanSimulation, tracker: SpeciesDiscoveryTracker, steps: number) {
  const results = [];
  for (let i = 0; i < steps; i++) { room.step(dt); results.push(...tracker.scan(room)); }
  return results;
}

test('QA discovery: separate brief sightings cannot add up across ink, missing scans or an actual hook capture', () => {
  for (const interruption of ['ink', 'scan-gap', 'hook'] as const) {
    const { room, player, tracker } = scene();
    assert.deepEqual(tracker.scan(room), []); assert.deepEqual(advance(room, tracker, 4), []);
    if (interruption === 'ink') room.inkClouds.push({ id: 'opaque', sourceId: 'octopus', x: 1255, y: 1100, depth: 260, radius: 80, age: 0, lifetime: 5 });
    if (interruption === 'hook') room.hazards.push({ id: 'real-capture', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } });
    if (interruption === 'scan-gap') { room.step(.25); room.step(.25); assert.deepEqual(tracker.scan(room), []); }
    else assert.deepEqual(advance(room, tracker, 4), [], interruption);
    if (interruption === 'hook') {
      assert.ok(player.fishing, 'a real bait overlap must establish the captured state');
      assert.deepEqual(advance(room, tracker, 12), []);
      room.hazards.length = 0; room.step(dt); assert.equal(player.fishing, null);
    }
    room.inkClouds.length = 0;
    // No prior partial observation can make a single new clear scan sufficient.
    assert.deepEqual(advance(room, tracker, 4), []);
    const found = advance(room, tracker, 12).filter(result => result.playerId === player.id);
    assert.deepEqual(found.flatMap(result => result.speciesIds), ['moon-jelly']);
    assert.deepEqual(advance(room, tracker, 12), [], 'continuing to watch cannot repeatedly issue the same discovery');
  }
});

test('QA discovery: actual one-bite prey defeat is remembered but eating its species-labelled meat does not identify it for another player', () => {
  const { room, player, tracker } = scene(); room.foods.length = 0;
  const prey: Food = { id: 'tiny-prey', species: 'prawn', kind: 'shrimp', x: player.x+43, y: player.y, depth: player.depth, size: 6, value: 2, angle: 0 };
  room.foods.push(prey); tracker.scan(room);
  room.setInput(player.id, { ...aimAt(player, prey, false), biteTargetId: prey.id }); room.step(dt);
  assert.equal(player.lastAttack?.kind, 'kill'); assert.equal(player.food, 0);
  const meat = room.foods.find(food => food.sourceId === prey.id)!; assert.ok(meat);
  room.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: false });
  assert.deepEqual(advance(room, tracker, 3), [{ playerId: player.id, speciesIds: ['prawn'] }]);
  const eater = room.addPlayer('eater', '路過吃肉者', '#8cdbcf');
  Object.assign(eater, { x: meat.x-40, y: meat.y, depth: meat.depth, angle: 0, pitch: 0 });
  room.foods.splice(0, room.foods.length, meat);
  room.setInput(eater.id, { ...aimAt(eater, meat, false), biteTargetId: meat.id }); room.step(dt);
  assert.equal(eater.lastAttack?.kind, 'eat'); assert.equal(eater.food, 2);
  assert.equal(eater.recentMeals?.[0].species, 'prawn');
  assert.deepEqual(advance(room, tracker, 12), [], 'eat events and source-labelled meat do not stand in for a living encounter');
});

test('QA discovery: full 3D distance, solid terrain and close ink block identification; dead and dropped animals never qualify', () => {
  const { player, creature } = scene();
  assert.equal(canObserveSpecies(player, creature), true);
  assert.equal(canObserveSpecies(player, { ...creature, x: player.x, depth: player.depth!+400 }), false);
  assert.equal(canObserveSpecies(player, { ...creature, size: 100000, x: player.x+501 }), false, 'even huge visual size cannot reveal the entire room');
  assert.equal(canObserveSpecies(player, { ...creature, hp: 0 }), false);
  assert.equal(canObserveSpecies(player, { ...creature, kind: 'meat', sourceId: creature.id }), false);
  assert.equal(canObserveSpecies(player, { ...creature, species: 'invented-species' }), false);
  const near = { ...creature, x: player.x+40 };
  const cloud = { id: 'near-ink', sourceId: 'octopus', x: player.x+20, y: player.y, depth: player.depth!, radius: 12, age: 0, lifetime: 5 };
  assert.equal(canObserveSpecies(player, near, [cloud]), false, 'combat close-sense is not an ability to identify animals through ink');
  assert.equal(canObserveSpecies(player, near, [{ ...cloud, depth: cloud.depth+100 }]), true);
  const left = { ...player, x: 14850, y: 5100, depth: 4750 }, right = { ...creature, x: 15250, y: 5100, depth: 4750, size: 80 };
  assert.ok(left.depth < seafloorDepth(left.x, left.y)-2 && right.depth < seafloorDepth(right.x, right.y)-2, 'both observation points are in water');
  assert.equal(canObserveSpecies(left, right), false, 'the in-range segment still crosses the actual ridge');
  assert.equal(canObserveSpecies({ ...left, depth: 4650 }, { ...right, depth: 4650 }), true);
});

async function api(port: number, token?: string, method = 'GET') {
  const response = await fetch(`http://127.0.0.1:${port}/api/profile`, { method, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
  assert.ok(response.ok); return await response.json() as { profile: ProfileView; token?: string };
}
async function client(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`), packets: ServerMessage[] = [];
  socket.on('message', data => packets.push(JSON.parse(data.toString()))); await once(socket, 'open');
  return {
    socket, packets, send: (message: unknown) => socket.send(JSON.stringify(message)),
    async wait<T extends ServerMessage['type']>(type: T, condition: (packet: Extract<ServerMessage, { type: T }>) => boolean = () => true) {
      const deadline = Date.now()+5000;
      while (Date.now() < deadline) {
        const found = packets.find(packet => packet.type === type && condition(packet as Extract<ServerMessage, { type: T }>));
        if (found) return found as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Missing ${type} message for the real discovery result`);
    },
    async close() { if (socket.readyState === WebSocket.CLOSED) return; const closing = once(socket, 'close'); socket.close(); await closing; },
  };
}

test('QA discovery network: two players in one live room privately discover different species, preserve progress after restart and cannot forge a collection', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-discovery-qa-'));
  let game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory });
  t.after(async () => { await game.close(); await rm(directory, { recursive: true, force: true }); });
  let port = await game.listen();
  const first = await api(port, undefined, 'POST'), second = await api(port, undefined, 'POST');
  const a = await client(port), b = await client(port);
  a.send({ type: 'join', mode: 'create', name: '看海星', color: '#f6bf64', profileToken: first.token });
  const joined = await a.wait('welcome'), room = game.rooms.get(joined.room)!; empty(room);
  b.send({ type: 'join', mode: 'join', room: joined.room, name: '看海膽', color: '#8cdbcf', profileToken: second.token });
  const friend = await b.wait('welcome'); empty(room);
  const pa = room.players.get(joined.id)!, pb = room.players.get(friend.id)!;
  for (const [player, y] of [[pa, 700], [pb, 1800]] as const) {
    Object.assign(player, { x: 500, y, depth: playerSeafloorLimit(500, y, player.size, 0), angle: 0, pitch: 0 });
  }
  room.foods.push(
    { id: 'first-private-sighting', species: 'bat-star', kind: 'starfish', x: 580, y: pa.y, depth: seafloorDepth(580, pa.y)-8, size: 11, value: 4, hp: 8, maxHp: 8 },
    { id: 'second-private-sighting', species: 'sea-urchin', kind: 'urchin', x: 580, y: pb.y, depth: seafloorDepth(580, pb.y)-8, size: 16, value: 4, hp: 10, maxHp: 10 },
  );
  const foundA = await a.wait('profile', packet => packet.profile.discoveredSpecies?.includes('bat-star') === true);
  const foundB = await b.wait('profile', packet => packet.profile.discoveredSpecies?.includes('sea-urchin') === true);
  assert.deepEqual(foundA.profile.discoveredSpecies, ['bat-star']); assert.deepEqual(foundB.profile.discoveredSpecies, ['sea-urchin']);
  assert.ok(a.packets.filter(packet => packet.type === 'profile').every(packet => packet.profile.id === first.profile.id));
  assert.ok(b.packets.filter(packet => packet.type === 'profile').every(packet => packet.profile.id === second.profile.id));
  const shared = await a.wait('snapshot', packet => packet.snapshot.foods.some(food => food.id === 'second-private-sighting'));
  assert.ok(!JSON.stringify(shared.snapshot).includes('discoveredSpecies'), 'room-wide positions cannot broadcast individual collection ownership');
  assert.equal(pa.food+pb.food, 0); assert.equal(foundA.profile.coins+foundB.profile.coins, 0);
  assert.deepEqual(foundA.profile.unlockedSpecies, first.profile.unlockedSpecies);
  const repeatUntil = room.time + .8;
  await a.wait('snapshot', packet => packet.snapshot.time >= repeatUntil);
  assert.deepEqual((await api(port, first.token)).profile, foundA.profile, 'the same continuous encounter produces no second write/revision');
  a.send({ type: 'profile', profile: { ...foundA.profile, revision: 99999, discoveredSpecies: ['blue-whale', 'sperm-whale'] } });
  a.send({ type: 'discover', speciesIds: ['blue-whale', 'sperm-whale'] });
  a.send({ type: 'ping', at: 911 }); await a.wait('pong', packet => packet.at === 911);
  assert.deepEqual((await api(port, first.token)).profile, foundA.profile);
  const saved = JSON.parse(await readFile(path.join(directory, 'profiles.json'), 'utf8')) as { profiles: ProfileView[] };
  assert.deepEqual(saved.profiles.find(profile => profile.id === first.profile.id)?.discoveredSpecies, ['bat-star']);
  await a.close(); await b.close(); await game.close();
  game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory }); port = await game.listen();
  assert.deepEqual((await api(port, first.token)).profile, foundA.profile);
  assert.deepEqual((await api(port, second.token)).profile, foundB.profile);
});

test('QA discovery network: an encounter is not announced as saved while storage fails, and its pending record survives disconnect', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-discovery-failure-')), backup = `${directory}-backup`;
  const game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory }); let blocked = false;
  t.after(async () => { if (blocked) { await rm(directory, { force: true }); await rename(backup, directory); } await game.close(); await rm(directory, { recursive: true, force: true }); });
  const port = await game.listen(), initial = await api(port, undefined, 'POST'), a = await client(port);
  a.send({ type: 'join', mode: 'create', name: '待存發現', color: '#f6bf64', profileToken: initial.token });
  const joined = await a.wait('welcome'), room = game.rooms.get(joined.room)!, player = room.players.get(joined.id)!; empty(room);
  Object.assign(player, { x: 1200, y: 1100, depth: 260 });
  await rename(directory, backup); await writeFile(directory, 'temporary unavailable save path'); blocked = true;
  room.foods.push({ id: 'pending-jelly', species: 'moon-jelly', kind: 'jellyfish', x: 1300, y: 1100, depth: 260, size: 20, value: 2, hp: 12, maxHp: 12 });
  await a.wait('error', packet => /物種發現.*存妥/.test(packet.message));
  assert.deepEqual((await api(port, initial.token)).profile.discoveredSpecies, []);
  assert.ok(a.packets.filter(packet => packet.type === 'profile').every(packet => !packet.profile.discoveredSpecies?.includes('moon-jelly')));
  await a.close();
  await rm(directory, { force: true }); await rename(backup, directory); blocked = false;
  const deadline = Date.now()+5000; let restored = (await api(port, initial.token)).profile;
  while (!restored.discoveredSpecies?.includes('moon-jelly') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 30)); restored = (await api(port, initial.token)).profile;
  }
  assert.deepEqual(restored.discoveredSpecies, ['moon-jelly']); assert.equal(restored.revision, initial.profile.revision+1);
  assert.equal(restored.coins, 0); assert.equal(restored.lifetimeXp, 0);
});

test('QA discovery network: a guest can encounter living creatures without creating a persistent profile or receiving another person’s collection', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-guest-discovery-'));
  const game = createGameServer({ port: 0, host: '127.0.0.1', profileDirectory: directory });
  t.after(async () => { await game.close(); await rm(directory, { recursive: true, force: true }); });
  const port = await game.listen(), guest = await client(port);
  guest.send({ type: 'join', mode: 'create', name: '未存檔的訪客', color: '#f6bf64' });
  const joined = await guest.wait('welcome'), room = game.rooms.get(joined.room)!, player = room.players.get(joined.id)!; empty(room);
  Object.assign(player, { x: 1200, y: 1100, depth: 260 });
  const jelly: Food = { id: 'guest-jelly', kind: 'jellyfish', species: 'moon-jelly', x: 1300, y: 1100, depth: 260, size: 20, value: 2, hp: 12, maxHp: 12 };
  room.foods.push(jelly); assert.equal(canObserveSpecies(player, jelly), true);
  const until = room.time+1;
  await guest.wait('snapshot', packet => packet.snapshot.time >= until);
  assert.ok(!guest.packets.some(packet => packet.type === 'profile'));
  const stored = JSON.parse(await readFile(path.join(directory, 'profiles.json'), 'utf8')) as { profiles: unknown[] };
  assert.deepEqual(stored.profiles, []);
  await guest.close();
});

test('QA discovery UI: unknown cards expose only numbered question marks and cannot reveal a name through search or direct selection', () => {
  const ready: CatalogDiscoveryState = { status: 'ready', discoveredSpecies: ['prawn', 'prawn', 'not-a-species'] };
  const view = projectCatalogDiscovery(CATALOG_ENTRIES, ready);
  assert.equal(view.total, 70); assert.equal(view.discoveredCount, 1); assert.equal(view.cards.length, 70);
  const known = view.cards.filter(card => card.discovered), locked = view.cards.filter(card => !card.discovered);
  assert.equal(known.length, 1); assert.equal(known[0].entry.species.id, 'prawn');
  assert.equal(locked.length, 69);
  for (const card of locked) {
    assert.deepEqual(Object.keys(card).sort(), ['discovered', 'index']);
    assert.ok(Number.isInteger(card.index)); assert.equal(card.discovered, false);
  }
  assert.deepEqual(projectCatalogDiscovery(CATALOG_ENTRIES, ready, { query: 'sperm-whale' }).cards, []);
  assert.deepEqual(projectCatalogDiscovery(CATALOG_ENTRIES, ready, { query: '不存在的海洋生物' }).cards, []);
  const searched = projectCatalogDiscovery(CATALOG_ENTRIES, ready, { query: ' ＰＲＡＷＮ ' });
  assert.equal(searched.cards.length, 1); assert.equal(searched.cards[0].discovered, true);
  assert.equal(projectCatalogDiscovery(CATALOG_ENTRIES, ready, { filter: 'undiscovered' }).cards.length, 69);
  assert.deepEqual(projectCatalogDiscovery(CATALOG_ENTRIES, ready, { filter: 'undiscovered', query: 'sperm-whale' }).cards, []);
  assert.equal(discoveredCatalogEntry(CATALOG_ENTRIES, ready, 'sperm-whale'), undefined);
  assert.equal(discoveredCatalogEntry(CATALOG_ENTRIES, ready, 'prawn')?.species.id, 'prawn');
  for (const status of ['loading', 'error'] as const) {
    const stale = { ...ready, status }, hidden = projectCatalogDiscovery(CATALOG_ENTRIES, stale);
    assert.deepEqual(hidden.cards, []); assert.equal(hidden.discoveredCount, null);
    assert.equal(discoveredCatalogEntry(CATALOG_ENTRIES, stale, 'prawn'), undefined);
  }
});

test('QA discovery UI: real profile reload, installation changes and errors never project the old collection while identity is unresolved', async () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); }, removeItem: (key: string) => { saved.delete(key); } };
  const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const profile = (id: string, species: string): ProfileView => ({ id, revision: 1, coins: 0, lifetimeXp: 0, unlockedSpecies: ['sea-bass', 'mackerel'], discoveredSpecies: [species] });
  let phase: 'first' | 'waiting' | 'second' | 'error' = 'first', release!: (value: Response) => void;
  const client = new ProfileClient('ws://catalog.example/ws', { storage, fetch: async url => {
    if (phase === 'error') throw new Error('temporarily unavailable');
    if (url.endsWith('/health')) {
      if (phase === 'waiting') return new Promise<Response>(resolve => { release = resolve; });
      return response({ serverId: phase === 'first' ? 'original-installation' : 'new-installation' });
    }
    return response({ token: `token-${phase}`, profile: phase === 'first' ? profile('first-profile', 'moon-jelly') : profile('second-profile', 'prawn') });
  } });
  const currentProjection = () => {
    const state = client.getState();
    return projectCatalogDiscovery(CATALOG_ENTRIES, { status: state.status === 'ready' ? 'ready' : state.status === 'error' ? 'error' : 'loading', discoveredSpecies: state.profile?.discoveredSpecies ?? [] });
  };
  await client.load();
  assert.equal(currentProjection().cards.filter(card => card.discovered).length, 1);
  phase = 'waiting'; const loading = client.load();
  assert.equal(client.getState().status, 'loading'); assert.deepEqual(currentProjection().cards, []);
  phase = 'second'; release(response({ serverId: 'new-installation' })); await loading;
  assert.equal(client.getState().profile?.id, 'second-profile');
  const discovered = currentProjection().cards.filter(card => card.discovered);
  assert.deepEqual(discovered.map(card => card.entry.species.id), ['prawn']);
  assert.equal(client.applyProfile({ ...profile('first-profile', 'moon-jelly'), revision: 999 }), false);
  assert.equal(client.applyProfile({ ...profile('second-profile', 'moon-jelly'), revision: 0 }), false);
  phase = 'error'; await client.load();
  assert.equal(client.getState().status, 'error'); assert.deepEqual(currentProjection().cards, []); assert.equal(currentProjection().discoveredCount, null);
  const otherServer = new ProfileClient('ws://other-catalog.example/ws', { storage, fetch: async () => { throw new Error('offline'); } });
  assert.equal(otherServer.getState().profile, null); await otherServer.load();
  assert.equal(otherServer.getState().status, 'error'); assert.equal(otherServer.getState().profile, null);
});
