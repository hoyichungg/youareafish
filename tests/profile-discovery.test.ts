import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProfileError, ProfileStore } from '../server/profiles.ts';
import { createGameServer } from '../server/index.ts';

test('discoveries merge atomically without modifying wallet, progression, unlocks or credentials', async () => {
  const store=new ProfileStore(),created=await store.create();
  assert.deepEqual(created.profile.discoveredSpecies,[]);
  const award={runId:'existing-run',sequence:1,coins:64,xp:64};
  await store.award(created.profile.id,award);
  const before=await store.unlock(created.profile.id,'barracuda');
  const [first,second]=await Promise.all([
    store.discover(created.profile.id,['anchovy','anchovy']),
    store.discover(created.profile.id,['anchovy','prawn']),
  ]);
  assert.deepEqual(first.discoveredSpecies,['anchovy']);assert.deepEqual(second.discoveredSpecies,['anchovy','prawn']);
  assert.equal(first.revision,before.revision+1);assert.equal(second.revision,before.revision+2);
  assert.equal(second.coins,before.coins);assert.equal(second.lifetimeXp,before.lifetimeXp);assert.deepEqual(second.unlockedSpecies,before.unlockedSpecies);
  assert.deepEqual(await store.award(created.profile.id,award),second,'discovery cannot erase the reward replay ledger');
  assert.deepEqual(await store.authenticate(created.token),second);
  second.discoveredSpecies!.push('shark');
  assert.deepEqual((await store.get(created.profile.id)).discoveredSpecies,['anchovy','prawn'],'public arrays cannot mutate durable ownership');
  const stable=await store.get(created.profile.id);
  for(const invalid of [['shark','invented-animal'],[3],null]) {
    await assert.rejects(store.discover(created.profile.id,invalid as unknown as string[]),error=>error instanceof ProfileError&&error.status===400);
    assert.deepEqual(await store.get(created.profile.id),stable);
  }
});

test('duplicate discoveries do not write and failed new discoveries safely retry once', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'fish-discovery-store-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const directory=path.join(root,'live'),backup=path.join(root,'backup');
  const store=new ProfileStore(directory),created=await store.create();
  const saved=await store.discover(created.profile.id,['lanternfish']);
  await rename(directory,backup);await writeFile(directory,'storage temporarily unavailable');
  assert.deepEqual(await store.discover(created.profile.id,['lanternfish','lanternfish']),saved);
  assert.deepEqual(await store.discover(created.profile.id,[]),saved);
  assert.equal(await readFile(directory,'utf8'),'storage temporarily unavailable','no-op discovery did not touch disk');
  await assert.rejects(store.discover(created.profile.id,['angler']),error=>error instanceof ProfileError&&error.status===503);
  assert.deepEqual(await store.authenticate(created.token),saved,'a failed save must not publish ownership or a newer revision');
  await rm(directory);await rename(backup,directory);
  const retried=await store.discover(created.profile.id,['angler']);
  assert.equal(retried.revision,saved.revision+1);assert.deepEqual(retried.discoveredSpecies,['lanternfish','angler']);
  assert.deepEqual(await store.discover(created.profile.id,['angler']),retried);
  const reopened=new ProfileStore(directory);await reopened.ready;
  assert.deepEqual(await reopened.authenticate(created.token),retried);
});

test('legacy version-one profiles normalize absent discoveries without rewriting existing identity or progress',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fish-discovery-legacy-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const store=new ProfileStore(directory),created=await store.create('legacy-key-0123456789');
  const reward={runId:'legacy-run',sequence:1,coins:75,xp:75};await store.award(created.profile.id,reward);
  const expected=await store.unlock(created.profile.id,'barracuda'),filename=path.join(directory,'profiles.json');
  const legacy=JSON.parse(await readFile(filename,'utf8'));delete legacy.profiles[0].discoveredSpecies;
  const original=JSON.stringify(legacy);await writeFile(filename,original);
  const reopened=new ProfileStore(directory);await reopened.ready;
  assert.deepEqual(await reopened.authenticate(created.token),expected);
  assert.equal(await readFile(filename,'utf8'),original,'merely loading an older schema is not a destructive migration');
  const upgraded=await reopened.discover(created.profile.id,['whale-shark']);
  assert.equal(upgraded.coins,expected.coins);assert.equal(upgraded.lifetimeXp,expected.lifetimeXp);assert.deepEqual(upgraded.unlockedSpecies,expected.unlockedSpecies);
  const roundtrip=new ProfileStore(directory);await roundtrip.ready;
  assert.deepEqual(await roundtrip.authenticate(created.token),upgraded);
  assert.deepEqual(await roundtrip.award(created.profile.id,reward),upgraded);
});

test('malformed discovery fields reject the stored profile instead of silently discarding its discoveries',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fish-discovery-invalid-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const store=new ProfileStore(directory);await store.create();const filename=path.join(directory,'profiles.json');
  const original=JSON.parse(await readFile(filename,'utf8'));
  for(const malformed of [null,{},'anchovy',[4],['missing-species'],['anchovy','anchovy']]) {
    const data=structuredClone(original);data.profiles[0].discoveredSpecies=malformed;
    const bytes=JSON.stringify(data);await writeFile(filename,bytes);
    await assert.rejects(new ProfileStore(directory).ready,/原檔案未變更/);
    assert.equal(await readFile(filename,'utf8'),bytes);
  }
});

test('HTTP accepts no claimed discoveries and only returns the authenticated public profile',async t=>{
  const game=createGameServer({port:0,host:'127.0.0.1'}),port=await game.listen();t.after(()=>game.close());
  const origin=`http://127.0.0.1:${port}`;
  const created=await(await fetch(`${origin}/api/profile`,{method:'POST'})).json();
  assert.deepEqual(created.profile.discoveredSpecies,[]);
  for(const route of ['/api/profile','/api/profile/unlock','/api/profile/discover']) {
    const response=await fetch(origin+route,{method:'POST',headers:{Authorization:`Bearer ${created.token}`,'Content-Type':'application/json'},body:JSON.stringify({discoveredSpecies:['giant-squid']})});
    assert.ok(response.status===400||response.status===404);
  }
  const read=await(await fetch(`${origin}/api/profile`,{headers:{Authorization:`Bearer ${created.token}`}})).json();
  assert.deepEqual(read.profile,created.profile);
  assert.equal(read.token,undefined);assert.equal(read.profile.tokenHash,undefined);
});
