import test from 'node:test';
import assert from 'node:assert/strict';
import { ProfileClient } from '../src/profile-client.ts';

function clientFor(fetchHealth: () => Promise<Response>) {
  const requests: string[] = [], values = new Map<string, string>();
  const client = new ProfileClient('wss://ocean.example/ws', {
    storage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: key => { values.delete(key); },
    },
    fetch: async (url, init) => {
      requests.push(url);
      if (url.endsWith('/health')) {
        assert.equal(new Headers(init?.headers).get('Authorization'), null);
        assert.equal(init?.cache, 'no-store');
        return fetchHealth();
      }
      return Response.json({ profile: {
        id: 'test', revision: 1, coins: 7, lifetimeXp: 12, unlockedSpecies: ['sea-bass', 'mackerel'],
      }, token: 'online-only' });
    },
  });
  return { client, requests, values };
}

test('population: use initial health, preserve an actual zero and publish only changed counts', async () => {
  let players: unknown = 0;
  const { client, requests } = clientFor(async () => Response.json({ serverId: 'one', players }));
  const displayed: (number | undefined)[] = [];
  client.subscribe(state => displayed.push(state.population));
  await client.load();
  assert.equal(client.getState().population, 0);
  assert.deepEqual(requests, ['https://ocean.example/health', 'https://ocean.example/api/profile']);
  displayed.length = 0;
  await client.refreshPopulation();
  players = 36;
  await client.refreshPopulation();
  assert.equal(client.getState().population, 36);
  for (players of [-1, .5, '42', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    await client.refreshPopulation();
    assert.equal(client.getState().population, undefined);
  }
  assert.deepEqual(displayed, [36, undefined]);
  assert.ok(requests.slice(2).every(url => url === 'https://ocean.example/health'));
});

test('population: transient errors and different installations remove only the count', async () => {
  let mode = 'ok';
  const { client, values } = clientFor(async () => {
    if (mode === 'offline') throw new Error('offline');
    return Response.json({ serverId: mode, players: 42 }, { status: mode === 'failed' ? 503 : 200 });
  });
  await client.load();
  assert.equal(client.select('mackerel'), true);
  const state = structuredClone(client.getState()), saved = new Map(values);
  for (const issue of ['offline', 'two', 'failed']) {
    mode = issue;
    await client.refreshPopulation();
    assert.deepEqual(client.getState(), { ...state, population: undefined });
    mode = 'ok';
    await client.refreshPopulation();
    assert.deepEqual(client.getState(), state);
    assert.deepEqual(values, saved);
  }
});

test('population: older replies cannot overwrite a later refresh, profile reward or new installation', async () => {
  let fetchHealth = async () => Response.json({ serverId: 'one', players: 1 });
  const { client, requests } = clientFor(() => fetchHealth());
  await client.refreshPopulation();
  assert.equal(requests.length, 0);
  await client.load();
  let resolveOld!: (response: Response) => void;
  fetchHealth = () => new Promise<Response>(resolve => { resolveOld = resolve; });
  const stale = client.refreshPopulation();
  fetchHealth = async () => Response.json({ serverId: 'one', players: 22 });
  await client.refreshPopulation();
  assert.ok(client.applyProfile({ ...client.getState().profile!, revision: 2, coins: 77 }));
  resolveOld(Response.json({ serverId: 'one', players: 5 }));
  await stale;
  assert.equal(client.getState().population, 22);
  assert.equal(client.getState().profile!.coins, 77);

  fetchHealth = () => new Promise<Response>(resolve => { resolveOld = resolve; });
  const previous = client.refreshPopulation();
  fetchHealth = async () => Response.json({ serverId: 'two', players: 12 });
  const reload = client.load();
  const requestsBefore = requests.length;
  const overlapping = client.refreshPopulation();
  assert.equal(requests.length, requestsBefore, 'full profile loads already request health');
  await Promise.all([reload, overlapping]);
  resolveOld(Response.json({ serverId: 'one', players: 99 }));
  await previous;
  assert.equal(client.getState().serverId, 'two');
  assert.equal(client.getState().population, 12);
});
