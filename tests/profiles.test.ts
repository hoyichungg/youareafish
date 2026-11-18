import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProfileError, ProfileStore } from '../server/profiles.ts';

test('profile creation retries and durable transactions preserve identity, revisions and private credentials', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-profile-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ProfileStore(directory);
  const created = await store.create('creation-key-01234567890123456789');
  const retry = await store.create('creation-key-01234567890123456789');
  assert.deepEqual(retry, created);
  assert.deepEqual(created.profile.unlockedSpecies, ['sea-bass', 'mackerel']);
  assert.equal(created.profile.revision, 0);
  const reward = { runId: 'a-live-run', sequence: 1, coins: 60, xp: 60 };
  const awarded = await store.award(created.profile.id, reward);
  assert.equal(awarded.revision, 1);
  assert.deepEqual(await store.award(created.profile.id, reward), awarded);
  const unlocks = await Promise.all([store.unlock(created.profile.id, 'barracuda'), store.unlock(created.profile.id, 'barracuda')]);
  assert.deepEqual(unlocks[0], unlocks[1]); assert.equal(unlocks[0].coins, 0); assert.equal(unlocks[0].revision, 2);
  const secondAward = await store.award(created.profile.id, { ...reward, sequence: 2, coins: 2, xp: 2 });
  assert.equal(secondAward.revision, 3); assert.equal(secondAward.lifetimeXp, 62);
  const disk = await readFile(path.join(directory, 'profiles.json'), 'utf8');
  assert.equal(disk.includes(created.token), false, 'bearer tokens are never stored in plaintext');
  const resumed = new ProfileStore(directory); await resumed.ready;
  assert.equal(resumed.serverId, store.serverId);
  assert.deepEqual(await resumed.authenticate(created.token), secondAward);
  assert.deepEqual((await resumed.create('creation-key-01234567890123456789')).profile, secondAward);
  assert.deepEqual(Object.keys(secondAward).sort(), ['coins', 'discoveredSpecies', 'id', 'lifetimeXp', 'revision', 'unlockedSpecies']);
});

test('a failed save does not acknowledge balance or revision and the same reward can safely retry', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'fish-profile-failure-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'live'), backup = path.join(root, 'backup');
  const store = new ProfileStore(directory), created = await store.create();
  await rename(directory, backup); await writeFile(directory, 'temporarily unavailable');
  const reward = { runId: 'pending-run', sequence: 1, coins: 2, xp: 2 };
  await assert.rejects(store.award(created.profile.id, reward), (error: unknown) => error instanceof ProfileError && error.status === 503);
  assert.deepEqual(await store.get(created.profile.id), created.profile);
  await rm(directory); await rename(backup, directory);
  const saved = await store.award(created.profile.id, reward);
  assert.equal(saved.coins, 2); assert.equal(saved.revision, 1);
  assert.deepEqual(await store.award(created.profile.id, reward), saved);
  const restored = new ProfileStore(directory); await restored.ready;
  assert.deepEqual(await restored.authenticate(created.token), saved);
});

test('invalid or corrupted profile files fail visibly and are never overwritten with an empty wallet', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fish-profile-corrupt-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'profiles.json');
  await writeFile(filename, '{broken');
  await assert.rejects(new ProfileStore(directory).ready, /原檔案未變更/);
  assert.equal(await readFile(filename, 'utf8'), '{broken');
  await rm(filename);
  const store = new ProfileStore(directory), created = await store.create();
  const contents = JSON.parse(await readFile(filename, 'utf8'));
  contents.profiles[0].revision = -1;
  await writeFile(filename, JSON.stringify(contents));
  await assert.rejects(new ProfileStore(directory).ready, /存檔內容無效/);
  assert.equal(JSON.parse(await readFile(filename, 'utf8')).profiles[0].id, created.profile.id);
});

test('profile transactions reject invalid rewards and unsupported unlocks without changing balances', async () => {
  const store = new ProfileStore(), created = await store.create();
  await assert.rejects(store.award(created.profile.id, { runId: 'valid-run', sequence: 1, coins: -1, xp: 10 }), (error: unknown) => error instanceof ProfileError && error.status === 400);
  await assert.rejects(store.unlock(created.profile.id, 'megalodon'), (error: unknown) => error instanceof ProfileError && error.status === 400);
  await assert.rejects(store.unlock(created.profile.id, 'reef-shark'), (error: unknown) => error instanceof ProfileError && error.status === 409);
  assert.deepEqual(await store.get(created.profile.id), created.profile);
  const independent = await store.create();
  await store.award(created.profile.id, { runId: 'valid-run', sequence: 1, coins: 2, xp: 2 });
  assert.equal((await store.authenticate(independent.token)).coins, 0);
});
