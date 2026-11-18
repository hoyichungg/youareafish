import test from 'node:test';
import assert from 'node:assert/strict';
import { ProfileClient, validProfile } from '../src/profile-client.ts';
import type { ProfileView } from '../shared/types.ts';

const base = (): ProfileView => ({ id: 'explorer', revision: 0, coins: 12, lifetimeXp: 12, unlockedSpecies: ['sea-bass', 'mackerel'] });
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
const requestFor = (profile: unknown) => async (url: string) => response(url.endsWith('/health') ? { serverId: 'ocean-A' } : { profile, token: 'token-A' });

test('discovery client loads legacy profiles and accepts only the confirmed legal species list', async () => {
  const legacy = base(); assert.ok(validProfile(legacy));
  const client = new ProfileClient('ws://ocean.example/ws', { storage: storage(), fetch: requestFor(legacy) });
  await client.load(); assert.equal(client.getState().status, 'ready'); assert.deepEqual(client.getState().profile, legacy);
  const updated = { ...legacy, revision: 1, discoveredSpecies: ['whale-shark', 'chambered-nautilus'] };
  assert.ok(validProfile(updated)); assert.equal(client.applyProfile(updated), true);
  assert.deepEqual(client.getState().profile?.discoveredSpecies, updated.discoveredSpecies);
  assert.equal(client.getState().profile?.coins, 12); assert.deepEqual(client.getState().profile?.unlockedSpecies, legacy.unlockedSpecies);
});

test('malformed discoveries fail both HTTP loading and private-profile updates without replacing a valid save', async () => {
  const current = { ...base(), revision: 1, discoveredSpecies: ['anchovy'] };
  const loaded = new ProfileClient('ws://ocean.example/ws', { storage: storage(), fetch: requestFor(current) });
  await loaded.load();
  for (const discoveredSpecies of [null, {}, 'anchovy', [4], ['unknown-species'], ['anchovy', 'anchovy']]) {
    const invalid = { ...current, revision: 2, discoveredSpecies };
    assert.equal(validProfile(invalid), false);
    assert.equal(loaded.applyProfile(invalid as unknown as ProfileView), false);
    assert.deepEqual(loaded.getState().profile, current);
    const unreadable = new ProfileClient('ws://ocean.example/ws', { storage: storage(), fetch: requestFor(invalid) });
    await unreadable.load(); assert.equal(unreadable.getState().status, 'error');
    assert.equal(unreadable.getState().profile, null); assert.equal(unreadable.getState().token, '');
  }
});

test('an older HTTP response and legacy private message cannot overwrite newer confirmed discoveries', async () => {
  const older = { ...base(), revision: 1, discoveredSpecies: ['anchovy'] };
  let release!: (value: Response) => void, started!: () => void;
  const requested = new Promise<void>(resolve => { started = resolve; });
  const client = new ProfileClient('ws://ocean.example/ws', { storage: storage(), fetch: async (url, init) => {
    if (url.endsWith('/health')) return response({ serverId: 'ocean-A' });
    if (init?.method === 'POST') return response({ profile: older, token: 'token-A' });
    started(); return new Promise<Response>(resolve => { release = resolve; });
  } });
  await client.load(); const pending = client.load(); await requested;
  const newer = { ...older, revision: 2, discoveredSpecies: ['anchovy', 'angler'] };
  assert.equal(client.applyProfile(newer), true); release(response({ profile: older })); await pending;
  assert.equal(client.getState().status, 'ready'); assert.deepEqual(client.getState().profile, newer);
  assert.equal(client.applyProfile(base()), false); assert.deepEqual(client.getState().profile, newer);
});

test('switching server installations keeps discovered species and credentials isolated, including returning to the old server', async () => {
  const saved = storage(), a = { ...base(), discoveredSpecies: ['giant-squid'], revision: 1 };
  const b = { ...base(), id: 'other-explorer', discoveredSpecies: [] };
  let installation = 'A'; const calls: { installation: string; path: string; auth: string | null; method: string }[] = [];
  const client = new ProfileClient('ws://ocean.example/ws', { storage: saved, fetch: async (url, init) => {
    const route = new URL(url).pathname, auth = new Headers(init?.headers).get('Authorization'), method = init?.method ?? 'GET';
    calls.push({ installation, path: route, auth, method });
    if (route === '/health') return response({ serverId: installation });
    return response({ profile: installation === 'A' ? a : b, ...(method === 'POST' ? { token: `token-${installation}` } : {}) });
  } });
  await client.load(); assert.deepEqual(client.getState().profile?.discoveredSpecies, ['giant-squid']);
  installation = 'B'; await client.load();
  assert.deepEqual(client.getState().profile?.discoveredSpecies, []); assert.equal(client.getState().token, 'token-B');
  assert.equal(client.applyProfile({ ...a, revision: 999 }), false);
  assert.ok(calls.filter(call => call.installation === 'B').every(call => call.auth === null), 'the old token is not sent to a replacement installation');
  installation = 'A'; await client.load();
  assert.deepEqual(client.getState().profile, a); assert.equal(client.getState().token, 'token-A');
  assert.equal(calls.at(-1)?.method, 'GET'); assert.equal(calls.at(-1)?.auth, 'Bearer token-A');
  assert.ok(calls.filter(call => call.path === '/health').every(call => call.auth === null));
});
