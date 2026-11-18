import test from 'node:test';
import assert from 'node:assert/strict';
import { ProfileClient } from '../src/profile-client.ts';
import type { ProfileView } from '../shared/types.ts';

const profile = (coins = 0, unlockedSpecies = ['sea-bass', 'mackerel'], lifetimeXp = coins, revision = 0): ProfileView => ({ id: 'qa-profile', coins, lifetimeXp, unlockedSpecies, revision });
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
function storage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}

test('QA profile UI: credentials are scoped by server address, websocket path and installation, and cached currency grants nothing', async () => {
  const saved = storage(); let serverId = 'installation-A', created = 0;
  const calls: { url: string; auth: string | null; method: string }[] = [];
  const request = async (url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ url, auth, method: init?.method ?? 'GET' });
    if (url.endsWith('/health')) return response({ serverId });
    if (init?.method === 'POST') return response({ profile: profile(), token: `token-${++created}` }, 201);
    return response({ profile: profile() });
  };
  const first = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await first.load();
  assert.equal(created, 1); assert.equal(first.select('reef-shark'), false); assert.equal(first.select('mackerel'), true);
  const resumed = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await resumed.load();
  assert.equal(created, 1); assert.equal(resumed.getState().selected, 'mackerel');
  assert.ok(calls.some(call => call.auth === 'Bearer token-1'));
  for (const address of ['ws://other.example/ws', 'ws://ocean.example/other-ws']) {
    const client = new ProfileClient(address, { fetch: request, storage: saved }); await client.load();
    assert.notEqual(client.getState().token, 'token-1');
  }
  serverId = 'installation-B';
  const replacement = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await replacement.load();
  assert.equal(replacement.getState().token, 'token-4');
  assert.ok(calls.filter(call => call.url.endsWith('/health')).every(call => call.auth === null));
  assert.ok([...saved.values.keys()].every(key => !/coins|lifetimeXp|unlockedSpecies/.test(key)));
  assert.equal(replacement.applyProfile({ ...profile(9999), id: 'other-profile' }), false);
  assert.equal(replacement.getState().profile!.coins, 0);
});

test('QA profile UI: concurrent purchase clicks send once and never optimistically deduct coins or unlock a fish', async () => {
  let release!: (value: Response) => void, posts = 0;
  const request = async (url: string, init?: RequestInit) => {
    if (url.endsWith('/health')) return response({ serverId: 'A' });
    if (url.endsWith('/unlock')) { posts++; return new Promise<Response>(resolve => { release = resolve; }); }
    return response({ profile: profile(60), token: 'token-A' }, 201);
  };
  const client = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: storage() }); await client.load();
  const pending = client.unlock('barracuda');
  assert.equal(await client.unlock('barracuda'), false); assert.equal(posts, 1);
  assert.equal(client.getState().profile!.coins, 60); assert.equal(client.select('barracuda'), false);
  assert.equal(client.getState().busySpecies, 'barracuda');
  release(response({ profile: profile(0, ['sea-bass', 'mackerel', 'barracuda'], 60, 1) }));
  assert.equal(await pending, true); assert.equal(client.getState().busySpecies, null);
  assert.equal(client.getState().profile!.coins, 0); assert.equal(client.select('barracuda'), true);
  assert.equal(await client.unlock('barracuda'), true); assert.equal(posts, 1);
});

test('QA profile UI: lost creation and purchase responses reconcile without a new identity or double charge', async () => {
  const saved = storage(), creationKeys: string[] = []; let lostCreate = true, current = profile(60), purchases = 0;
  const request = async (url: string, init?: RequestInit) => {
    if (url.endsWith('/health')) return response({ serverId: 'A' });
    if (url.endsWith('/unlock')) { purchases++; current = profile(0, ['sea-bass', 'mackerel', 'barracuda'], 60, 1); throw new Error('response lost after commit'); }
    if (init?.method === 'POST') {
      creationKeys.push(new Headers(init.headers).get('Idempotency-Key')!);
      if (lostCreate) { lostCreate = false; throw new Error('creation response lost'); }
      return response({ profile: current, token: 'stable-token' }, 201);
    }
    return response({ profile: current });
  };
  const first = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await first.load();
  assert.equal(first.getState().status, 'error');
  const retry = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await retry.load();
  assert.equal(retry.getState().status, 'ready'); assert.equal(creationKeys[0], creationKeys[1]); assert.ok(creationKeys[0]);
  assert.equal(await retry.unlock('barracuda'), true);
  assert.equal(retry.getState().profile!.coins, 0); assert.equal(retry.getState().profile!.lifetimeXp, 60);
  assert.equal(await retry.unlock('barracuda'), true); assert.equal(purchases, 1);
});

test('QA profile UI: failed purchases preserve ownership and an unreadable old identity does not silently create a new save', async () => {
  const saved = storage(); let rejectRead = false, creations = 0;
  const request = async (url: string, init?: RequestInit) => {
    if (url.endsWith('/health')) return response({ serverId: 'A' });
    if (url.endsWith('/unlock')) return response({ error: '金幣不足' }, 409);
    if (init?.method === 'POST') { creations++; return response({ profile: profile(), token: 'old-token' }, 201); }
    return rejectRead ? response({ error: '憑證無效' }, 401) : response({ profile: profile() });
  };
  const client = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await client.load();
  assert.equal(await client.unlock('barracuda'), false);
  assert.equal(client.getState().profile!.coins, 0); assert.equal(client.select('barracuda'), false);
  rejectRead = true;
  const resumed = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: saved }); await resumed.load();
  assert.equal(resumed.getState().status, 'error'); assert.equal(creations, 1);
  assert.equal(resumed.getState().token, 'old-token');
});

test('QA profile UI: a delayed purchase response cannot replace a newer confirmed reward snapshot', async () => {
  let release!: (value: Response) => void;
  const request = async (url: string) => {
    if (url.endsWith('/health')) return response({ serverId: 'A' });
    if (url.endsWith('/unlock')) return new Promise<Response>(resolve => { release = resolve; });
    return response({ profile: profile(60), token: 'token-A' }, 201);
  };
  const client = new ProfileClient('ws://ocean.example/ws', { fetch: request, storage: storage() }); await client.load();
  const pending = client.unlock('barracuda');
  client.applyProfile(profile(2, ['sea-bass', 'mackerel', 'barracuda'], 62, 2));
  release(response({ profile: profile(0, ['sea-bass', 'mackerel', 'barracuda'], 60, 1) }));
  assert.equal(await pending, true);
  assert.equal(client.getState().profile!.coins, 2);
  assert.equal(client.getState().profile!.lifetimeXp, 62);
});
