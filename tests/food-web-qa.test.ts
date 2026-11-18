import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createSimulation, creatureSeafloorLimit, type OceanSimulation } from '../server/simulation.ts';
import { createGameServer } from '../server/index.ts';
import { getSpecies, seafloorDepth } from '../shared/ecology.ts';
import { getEscapeSizeMultiplier, getInjuryResponseProfile } from '../shared/injury-response.ts';
import { PALETTE, WORLD, STAGES, type Food, type Predator, type Vec, type ServerMessage, type ClientMessage } from '../shared/types.ts';
import { getPlayableFish } from '../shared/playable-fish.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = .05;
const neutral = { x: 0, y: 0, dive: 0, boost: false, bite: false };
type Animal = Food | Predator;
const position = (value: Vec) => ({ x: value.x, y: value.y, depth: value.depth ?? 260 });
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 260) - (b.depth ?? 260));
const divePhase = (food: Food) => food.diveState?.phase;

function emptyOcean(seed = .99) {
  const sim = createSimulation('FOOD-WEB-QA', false, () => seed);
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = sim.boats.length = 0;
  sim.event.remaining = sim.weather.remaining = 10000;
  return sim;
}
function animal(sim: OceanSimulation, id: string, speciesId: string, x: number, y: number, depth: number, size?: number): Animal {
  const species = getSpecies(speciesId)!;
  const body = { id, species: speciesId, x, y, depth, size: size ?? species.sizeRange[1], angle: 0 };
  assert.ok(body.size >= species.sizeRange[0] && body.size <= species.sizeRange[1], `${id} uses a natural catalog size`);
  assert.ok(depth >= species.minDepth && depth <= species.maxDepth, `${id} begins within its real selected habitat`);
  assert.ok(depth <= creatureSeafloorLimit(species, body.size, x, y), `${id} begins above the full body seafloor limit`);
  if (species.predator) {
    const entity: Predator = { ...body, kind: species.predator }; sim.predators.push(entity); return entity;
  }
  const entity: Food = { ...body, kind: species.kind, value: species.value }; sim.foods.push(entity); return entity;
}
function tick(sim: OceanSimulation) {
  sim.hazards.length = 0; sim.seagulls.length = 0;
  sim.step(dt);
}
function isAlive(sim: OceanSimulation, value: Animal) {
  return sim.foods.some(food => food.id === value.id) || sim.predators.some(predator => predator.id === value.id);
}
function legalMotion(before: Vec, entity: Animal, maximumSpeed = 420) {
  assert.ok(distance(before, entity) <= maximumSpeed * dt + 1e-6, `${entity.species} cannot teleport while selecting its next action`);
  assert.ok(Number.isFinite(entity.angle) && Number.isFinite(entity.depth));
  assert.ok(entity.x >= 0 && entity.x <= WORLD.width && entity.y >= 0 && entity.y <= WORLD.height);
  assert.ok(entity.depth! <= creatureSeafloorLimit(getSpecies(entity.species)!, entity.size, entity.x, entity.y) + 1e-6);
}

test('QA food web: without any player, sharks, sperm whales and deep fish pursue and consume their own lawful prey', () => {
  for (const [hunterId, preyId, depth, hunterSize, preySize, gap] of [
    ['shark', 'sardine', 500, 58, 17, 110],
    ['sperm-whale', 'glass-squid', 1600, 300, 20, 390],
    ['viperfish', 'lanternfish', 1600, 36, 12, 90],
  ] as const) {
    const sim = emptyOcean(), hunter = animal(sim, 'hunter', hunterId, 15000, 10000, depth, hunterSize);
    const prey = animal(sim, 'prey', preyId, 15000 + gap, 10000, depth, preySize);
    const start = position(hunter), phases = new Set<string>(); let injured = false, priorHp: number | undefined;
    for (let step = 0; isAlive(sim, prey) && step < 600; step++) {
      const before = position(hunter), preyBefore = position(prey); tick(sim);
      if (hunter.huntState) phases.add(hunter.huntState.phase);
      legalMotion(before, hunter); legalMotion(preyBefore, prey);
      if (priorHp !== undefined && prey.hp! < priorHp) {
        injured = true;
        assert.ok(Math.min(distance(hunter, prey), distance(before, preyBefore)) <= hunter.size + prey.size + 15,
          'health can change only when the actual hunter has reached the animal, not at initial selection');
      }
      if (sim.time < .55) assert.equal(prey.hp, prey.maxHp, 'a warning is harmless');
      priorHp = prey.hp;
      assert.equal(sim.players.size, 0); assert.deepEqual(sim.drainRewards(), []);
    }
    assert.equal(isAlive(sim, prey), false, `${hunterId} must really catch and consume ${preyId}`);
    assert.ok(injured && distance(start, hunter) > 20, 'a live animal must be pursued and physically defeated');
    assert.ok(phases.has('warning') && (phases.has('chasing') || phases.has('striking')));
    assert.equal(hunter.huntState?.phase, 'sated');
    assert.equal(sim.foods.some(food => food.sourceId === prey.id), false, 'natural consumption cannot leave a second meal for players');
    assert.ok(isAlive(sim, hunter));
  }
});

test('QA food web: filter feeders consume real krill while nearby larger fish remain living and uninjured', () => {
  for (const id of ['blue-whale', 'whale-shark', 'manta-ray']) {
    const sim = emptyOcean(), hunter = animal(sim, 'filter', id, 15000, 10000, 300);
    const krill = animal(sim, 'krill-prey', 'krill', 15000 + hunter.size + 45, 10000, 300, 5);
    const fish = animal(sim, 'not-a-filter-meal', 'blue-tang', 15000 + hunter.size + 30, 10040, 300);
    let ate = false;
    for (let step = 0; step < 240; step++) {
      tick(sim);
      ate ||= hunter.huntState?.phase === 'sated';
      assert.notEqual(hunter.huntState?.targetId, fish.id);
      assert.equal(fish.hp, fish.maxHp); assert.ok(isAlive(sim, fish));
      assert.deepEqual(sim.drainRewards(), []);
    }
    assert.ok(ate && !isAlive(sim, krill), `${id} performs feeding rather than merely receiving a diet label`);
    assert.equal(sim.foods.some(food => food.sourceId === krill.id), false);
  }
});

test('QA food web: distant or separated-layer animals do not take remote damage or become hunting targets', () => {
  for (const crossLayer of [false, true]) {
    const sim = emptyOcean(), hunter = animal(sim, 'deep-hunter', 'viperfish', 15000, 10000, 1600, 36);
    const prey = animal(sim, 'separated-prey', 'lanternfish', 15000 + (crossLayer ? 60 : 1800), 10000, crossLayer ? 2000 : 1600, 12);
    for (let step = 0; step < 120; step++) {
      tick(sim); assert.equal(prey.hp, prey.maxHp);
      assert.notEqual(hunter.huntState?.targetId, prey.id);
      assert.ok(isAlive(sim, prey)); assert.deepEqual(sim.drainRewards(), []);
    }
  }
});

test('QA food web: a real nonlethal whale attack makes its squid prey ink and move away, interrupting the natural pursuit', () => {
  const sim = emptyOcean(), hunter = animal(sim, 'sperm-hunter', 'sperm-whale', 15000, 10000, 1800, 230);
  const prey = animal(sim, 'giant-prey', 'giant-squid', 15300, 10000, 1800, 150);
  for (let step = 0; sim.inkClouds.length === 0 && step < 200; step++) tick(sim);
  assert.ok(prey.hp! > 0 && prey.hp! < prey.maxHp!, 'the squid survives a real NPC bite rather than receiving a synthetic escape state');
  assert.equal(sim.inkClouds.length, 1); assert.equal(sim.inkClouds[0].sourceId, prey.id);
  assert.equal(prey.behavior?.targetKind, 'food'); assert.equal(prey.behavior?.targetId, hunter.id);
  const cloudId = sim.inkClouds[0].id, start = position(prey), initialDistance = distance(hunter, prey), hp = prey.hp;
  for (let step = 0; step < 50; step++) {
    const before = position(prey); tick(sim); legalMotion(before, prey, 200);
    assert.equal(prey.hp, hp, 'the obscured hunter cannot continue dealing invisible remote bites');
    assert.notEqual(hunter.huntState?.targetId, prey.id);
    assert.equal(sim.inkClouds.length, 1); assert.equal(sim.inkClouds[0].id, cloudId);
    assert.deepEqual(sim.drainRewards(), []);
  }
  assert.ok(distance(start, prey) > 90 && distance(hunter, prey) > initialDistance + 60, 'escape changes real position and separation');
  assert.ok(isAlive(sim, prey));
});

test('QA food web: competing hunters consume one prey once at full capacity, then satiety leaves the remaining ecosystem intact', () => {
  const sim = emptyOcean();
  const hunters = [animal(sim, 'hunter-a', 'shark', 15000, 10000, 500, 58), animal(sim, 'hunter-b', 'shark', 15000, 10070, 500, 58)];
  const prey = animal(sim, 'shared-prey', 'sardine', 15100, 10035, 500, 17);
  for (let i = 3; i < 180; i++) animal(sim, `peaceful-${i}`, 'blue-tang', 24000 + i * 2, 15000, 300);
  assert.equal(sim.populationCount, 180);
  for (let step = 0; isAlive(sim, prey) && step < 200; step++) {
    tick(sim); assert.ok(sim.populationCount <= 180); assert.deepEqual(sim.drainRewards(), []);
  }
  assert.equal(isAlive(sim, prey), false); assert.equal(sim.populationCount, 179);
  assert.equal(hunters.filter(hunter => hunter.huntState?.phase === 'sated').length, 1, 'only the actual consuming hunter receives the meal');
  assert.equal(sim.foods.some(food => food.sourceId === prey.id), false);
  const survivors = sim.foods.map(food => food.id).sort();
  for (let step = 0; step < 160; step++) { tick(sim); assert.equal(sim.populationCount, 179); }
  assert.deepEqual(sim.foods.map(food => food.id).sort(), survivors);
  assert.deepEqual(sim.drainRewards(), []);
});

test('QA food web: a mixed player-free ecosystem feeds over time without exhausting its species or exceeding the shared population budget', t => {
  const sim = emptyOcean();
  for (let i = 0; i < 3; i++) animal(sim, `shark-${i}`, 'shark', 14000 + i * 450, 10000, 500, 58);
  for (let i = 0; i < 30; i++) animal(sim, `sardine-${i}`, 'sardine', 14090 + (i % 10) * 120, 9950 + Math.floor(i / 10) * 75, 500, 17);
  for (let i = 0; i < 10; i++) animal(sim, `anchovy-${i}`, 'anchovy', 14100 + i * 100, 10200, 500);
  for (let i = 0; i < 10; i++) animal(sim, `krill-${i}`, 'krill', 14200 + i * 75, 10240, 500, 5);
  for (let i = 0; i < 3; i++) animal(sim, `tang-${i}`, 'blue-tang', 14200 + i * 100, 10000, 300);
  animal(sim, 'filter-giant', 'whale-shark', 14300, 10240, 500);
  animal(sim, 'sperm-giant', 'sperm-whale', 15500, 10000, 1600);
  for (let i = 0; i < 12; i++) animal(sim, `lantern-${i}`, 'lanternfish', 15090 + (i % 6) * 100, 9950 + Math.floor(i / 6) * 100, 1600, 12);
  for (let i = 0; i < 2; i++) animal(sim, `viper-${i}`, 'viperfish', 15000 + i * 450, 10000, 1600, 36);
  for (let i = 0; i < 3; i++) animal(sim, `squid-${i}`, 'glass-squid', 15600 + i * 75, 10000, 1600, 20);
  const initial = [...sim.foods, ...sim.predators], initialCount = initial.length, fed = new Set<string>();
  for (let step = 0; step < 600; step++) {
    tick(sim);
    for (const entity of [...sim.foods, ...sim.predators]) if (entity.huntState?.phase === 'sated') fed.add(entity.id);
    assert.ok(sim.populationCount <= 180); assert.deepEqual(sim.drainRewards(), []);
    assert.equal(new Set([...sim.foods, ...sim.predators].map(entity => entity.id)).size, sim.foods.length + sim.predators.length);
  }
  const alive = [...sim.foods.filter(food => food.kind !== 'meat'), ...sim.predators];
  const taxa = new Set(alive.map(entity => entity.species));
  const initialIds = new Set(initial.map(entity => entity.id)), originalSurvivors = alive.filter(entity => initialIds.has(entity.id)).length;
  t.diagnostic(`30 seconds without players: ${initialCount} initial animals, ${originalSurvivors} original survivors, ${alive.length - originalSurvivors} replenished animals, ${taxa.size} taxa, ${fed.size} distinct fed hunters`);
  assert.ok(fed.size >= 3, 'the time progression contains multiple real natural meals');
  assert.ok(originalSurvivors < initialCount && originalSurvivors >= initialCount * .6, 'short-term feeding must not erase most of the original mixed ecosystem even when replacements are available');
  assert.ok(taxa.size >= 6, 'several feeding groups remain after real predation');
  assert.equal(sim.players.size, 0);
});

test('QA body scaling: a real bite makes larger conspecifics escape faster while species differences and slow crawling remain intact', () => {
  const peaks = new Map<string, number>();
  for (const id of ['whale-shark', 'ocean-sunfish']) for (const size of getSpecies(id)!.sizeRange) {
    const sim = emptyOcean(), player = sim.addPlayer('biter', '小魚', PALETTE[0]);
    sim.foods.length = 0;
    const prey = animal(sim, `escape-${id}-${size}`, id, 15000, 10000, 500, size);
    Object.assign(player, { x: prey.x - size - 30, y: prey.y, depth: prey.depth, invulnerable: 0 });
    sim.setInput(player.id, { ...aimAt(player, prey, false), biteTargetId: prey.id }); tick(sim);
    assert.equal(player.lastAttack?.kind, 'hit'); assert.equal(player.lastAttack?.targetId, prey.id);
    sim.setInput(player.id, neutral);
    const profile = getInjuryResponseProfile(prey), limit = Math.hypot(profile.escapeSpeed * getEscapeSizeMultiplier(prey), profile.verticalSpeed);
    let peak = 0;
    for (let step = 0; step < 120; step++) {
      const before = position(prey); tick(sim);
      const speed = distance(before, prey) / dt; peak = Math.max(peak, speed);
      legalMotion(before, prey, limit); assert.equal(player.hp, 100);
    }
    peaks.set(`${id}-${size}`, peak);
  }
  for (const id of ['whale-shark', 'ocean-sunfish']) {
    const [small, large] = getSpecies(id)!.sizeRange;
    assert.ok(peaks.get(`${id}-${large}`)! > peaks.get(`${id}-${small}`)! * 1.1, `${id}: size changes actual speed, not only metadata`);
  }
  assert.ok(peaks.get('whale-shark-170')! > peaks.get('ocean-sunfish-85')! * 1.7, 'the slower species does not become the faster one merely by using its maximum size');
  const sim = emptyOcean(), player = sim.addPlayer('bottom-biter', '小魚', PALETTE[0]); sim.foods.length = 0;
  const x = 300, y = 1100, depth = seafloorDepth(x, y) - 8;
  const crawler = animal(sim, 'slow-urchin', 'sea-urchin', x, y, depth);
  Object.assign(player, { x: x - 35, y, depth: depth - 20, invulnerable: 100 });
  sim.setInput(player.id, { ...aimAt(player, crawler, false), heading: { x: 1, y: 0, depth: 0 }, biteTargetId: crawler.id }); tick(sim);
  assert.equal(player.lastAttack?.kind, 'hit'); sim.setInput(player.id, neutral);
  let path = 0;
  for (let step = 0; step < 60; step++) {
    const before = position(crawler); tick(sim); const movement = distance(before, crawler); path += movement;
    assert.ok(movement <= 6 * dt + 1e-7, 'the largest sea urchin still crawls slowly instead of receiving fish swimming speed');
  }
  assert.ok(path > .5 && path < 18);
});

test('QA sperm whale: a real healthy bite permits one warned physical retaliation, while repeated genuine wounds cause a bounded deeper escape', () => {
  const sim = emptyOcean(), player = sim.addPlayer('provoker', '幼魚', PALETTE[0]); sim.foods.length = 0;
  const whale = animal(sim, 'healthy-sperm', 'sperm-whale', 15000, 10000, 1600, 230) as Food;
  Object.assign(player, { x: whale.x + whale.size + 20, y: whale.y, depth: whale.depth, invulnerable: 0 });
  sim.setInput(player.id, { ...aimAt(player, whale, false), biteTargetId: whale.id }); tick(sim);
  assert.equal(player.lastAttack?.kind, 'hit'); sim.setInput(player.id, neutral);
  let hits = 0;
  for (let step = 0; step < 80; step++) {
    const before = position(whale), hp = player.hp; tick(sim); legalMotion(before, whale, 200);
    if (sim.time < .7) assert.equal(player.hp, 100, 'retaliation cannot hurt during its warning');
    if (player.hp < hp) {
      hits++;
      assert.ok(distance(whale, player) <= whale.size + player.size + 35, 'retaliation needs real close contact even after knockback');
    }
  }
  assert.equal(hits, 1); assert.equal(player.hp, 55); assert.equal(player.alive, true);

  const weak = emptyOcean(), attacker = weak.addPlayer('persistent-biter', '礁鯊', PALETTE[0], 'reef-shark'); weak.foods.length = 0;
  const wounded = animal(weak, 'naturally-wounded-sperm', 'sperm-whale', 15000, 10000, 1600, 230) as Food;
  Object.assign(attacker, { x: wounded.x + wounded.size + 20, y: wounded.y, depth: wounded.depth, stage: 4, food: STAGES[4].min,
    size: STAGES[4].size * getPlayableFish('reef-shark')!.sizeMultiplier, invulnerable: 100 });
  let trueBites = 0, previousAttack = -1;
  for (let step = 0; step < 240 && (wounded.hp === undefined || wounded.hp > wounded.maxHp! * .45); step++) {
    const before = position(wounded);
    weak.setInput(attacker.id, { ...aimAt(attacker, wounded, distance(attacker, wounded) > wounded.size + 5), biteTargetId: wounded.id }); tick(weak);
    legalMotion(before, wounded, 200);
    if (attacker.lastAttack && attacker.lastAttack.id !== previousAttack) { previousAttack = attacker.lastAttack.id; if (attacker.lastAttack.kind === 'hit') trueBites++; }
  }
  assert.ok(trueBites >= 7 && wounded.hp! > 0 && wounded.hp! <= wounded.maxHp! * .45, 'the low-health branch is reached by actual legal attacks, not a forced result');
  weak.setInput(attacker.id, neutral);
  const deepStart = wounded.depth!, hp = wounded.hp;
  for (let step = 0; step < 80; step++) {
    const before = position(wounded); tick(weak); legalMotion(before, wounded, 200);
    assert.ok(Math.abs(wounded.depth! - before.depth) <= 90 * dt + 1e-7);
    assert.equal(wounded.hp, hp);
  }
  assert.ok(wounded.depth! > deepStart + 150, 'the injured whale actually reaches deeper water');
  assert.ok(wounded.depth! <= getSpecies('sperm-whale')!.maxDepth);
  assert.notEqual(wounded.behavior?.state, 'attacking');
});

test('QA sperm whale: injury during ascent preserves continuous breathing and clears a departed attacker instead of restarting the air cycle', () => {
  const sim = emptyOcean(), player = sim.addPlayer('departing-biter', '小魚', PALETTE[0]); sim.foods.length = 0;
  const whale = animal(sim, 'breathing-sperm', 'sperm-whale', 15000, 10000, 170, 230) as Food;
  whale.diveState = { phase: 'foraging', remaining: .05, targetDepth: 170 };
  tick(sim); assert.equal(divePhase(whale), 'ascending');
  Object.assign(player, { x: whale.x - whale.size - 25, y: whale.y, depth: whale.depth, invulnerable: 0 });
  sim.setInput(player.id, { ...aimAt(player, whale, false), biteTargetId: whale.id }); tick(sim);
  assert.equal(player.lastAttack?.kind, 'hit'); sim.removePlayer(player.id);
  let breathingTime = 0, sawDescending = false;
  for (let step = 0; step < 250; step++) {
    const before = position(whale); tick(sim); legalMotion(before, whale, 200);
    assert.ok(Math.abs(whale.depth! - before.depth) <= 90 * dt + 1e-7);
    assert.notEqual(whale.behavior?.targetId, player.id);
    if (divePhase(whale) === 'ascending') assert.ok(whale.depth! <= before.depth, 'injury cannot reverse an animal that needs air');
    if (divePhase(whale) === 'breathing') { breathingTime += dt; assert.equal(whale.depth, 8); }
    sawDescending ||= divePhase(whale) === 'descending';
  }
  assert.ok(breathingTime >= 7.9 && breathingTime <= 8.1);
  assert.ok(sawDescending && whale.depth! > 100, 'the normal cycle resumes after one complete breathing interval');
});

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`), messages: ServerMessage[] = [];
  socket.on('message', data => messages.push(JSON.parse(data.toString()) as ServerMessage));
  await once(socket, 'open');
  return {
    socket,
    send(message: ClientMessage) { socket.send(JSON.stringify(message)); },
    async wait<T extends ServerMessage['type']>(type: T, matches: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true): Promise<Extract<ServerMessage, { type: T }>> {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        const index = messages.findIndex(message => message.type === type && matches(message as Extract<ServerMessage, { type: T }>));
        if (index >= 0) return messages.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`No matching ${type} for the natural NPC feeding sequence`);
    },
  };
}

test('QA food web network: two real clients see the same autonomous feeding and neither receives unearned permanent progress', async t => {
  const game = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 25 }); t.after(() => game.close());
  const port = await game.listen(), a = await connect(port), b = await connect(port);
  const firstProfile = await game.profiles.create(), secondProfile = await game.profiles.create();
  a.send({ type: 'join', mode: 'create', name: '旁觀甲', color: PALETTE[0], profileToken: firstProfile.token });
  const first = await a.wait('welcome');
  b.send({ type: 'join', mode: 'join', room: first.room, name: '旁觀乙', color: PALETTE[1], profileToken: secondProfile.token });
  const second = await b.wait('welcome'), room = game.rooms.get(first.room)!;
  for (const [index, player] of [...room.players.values()].entries()) Object.assign(player, { x: 600 + index * 100, y: 700, depth: 260, invulnerable: 100 });
  room.foods.length = room.predators.length = room.hazards.length = room.boats.length = 0;
  room.event.remaining = room.weather.remaining = 10000;
  const hunter = animal(room, 'network-hunter', 'shark', 15000, 10000, 500, 58);
  const prey = animal(room, 'network-prey', 'sardine', 15110, 10000, 500, 17);
  const warningB = await b.wait('snapshot', message => message.snapshot.predators.some(entity => entity.id === hunter.id && entity.huntState?.phase === 'warning'));
  const warningA = await a.wait('snapshot', message => message.snapshot.tick === warningB.snapshot.tick);
  assert.deepEqual(warningA.snapshot.predators.find(entity => entity.id === hunter.id), warningB.snapshot.predators.find(entity => entity.id === hunter.id));
  assert.equal(warningB.snapshot.predators.find(entity => entity.id === hunter.id)!.huntState?.targetKind, 'food');
  assert.equal(warningB.snapshot.predators.find(entity => entity.id === hunter.id)!.huntState?.targetId, prey.id);
  const mealB = await b.wait('snapshot', message => message.snapshot.predators.some(entity => entity.id === hunter.id && entity.huntState?.phase === 'sated') && !message.snapshot.foods.some(entity => entity.id === prey.id));
  const mealA = await a.wait('snapshot', message => message.snapshot.tick === mealB.snapshot.tick);
  assert.deepEqual(mealA.snapshot.predators, mealB.snapshot.predators);
  assert.deepEqual(mealA.snapshot.foods, mealB.snapshot.foods);
  assert.equal(mealB.snapshot.foods.some(food => food.sourceId === prey.id), false);
  for (const id of [first.id, second.id]) {
    const player = mealB.snapshot.players.find(player => player.id === id)!;
    assert.equal(player.lastAttack, null); assert.equal(player.food, 0); assert.equal(player.runCoins, 0); assert.deepEqual(player.recentMeals, []);
  }
  assert.deepEqual(await game.profiles.get(firstProfile.profile.id), firstProfile.profile);
  assert.deepEqual(await game.profiles.get(secondProfile.profile.id), secondProfile.profile);
});
