import test from 'node:test';
import assert from 'node:assert/strict';
import { HuntAssist } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';
import { createSimulation } from '../server/simulation.ts';
import { getSpecies, playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { getPlayableFish } from '../shared/playable-fish.ts';
import { STAGES, type Food, type RoomSnapshot } from '../shared/types.ts';

const dt = .05;
const magnitude = (input: { x: number; y: number; dive?: number }) => Math.hypot(input.x, input.y, input.dive ?? 0);
function scenario(species = 'anchovy', angle = 0, depthOffset = 0, distance = 160) {
  const sim = createSimulation('HUNTQA', false, () => .5), player = sim.addPlayer('hunter', '追咬魚', '#f6bf64');
  Object.assign(player, { x: 1200, y: 1100, depth: 260, invulnerable: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const entry = getSpecies(species)!;
  const prey: Food = { id: 'chosen-prey', kind: entry.kind, species, size: species === 'sardine' ? 26 : species === 'pufferfish' ? 22 : species === 'prawn' ? 6 : 12, value: entry.value, x: player.x + Math.cos(angle) * distance, y: player.y + Math.sin(angle) * distance, depth: player.depth! + depthOffset, angle: 0 };
  sim.foods.push(prey);
  const controls = new SwimControls(), assist = new HuntAssist();
  return { sim, player, prey, controls, assist };
}
function sample(controls: SwimControls, assist: HuntAssist, state: RoomSnapshot) {
  const base = controls.step(dt), player = state.players.find(fish => fish.id === 'hunter')!;
  const result = assist.update(player, state, base, controls.getHuntIntent(), dt);
  if (result.steering) controls.adoptHeading(result.input.heading);
  return { ...result, base };
}

test('QA hunt: short taps never move the fish, a held bite starts pursuit, and releasing immediately returns control', () => {
  for (const key of ['KeyF', 'TouchBite']) {
    const { sim, controls, assist } = scenario();
    controls.press(key); controls.release(key);
    for (let i = 0; i < 7; i++) assert.equal(magnitude(sample(controls, assist, sim.snapshot()).input), 0);
    controls.press(key);
    for (let i = 0; i < 3; i++) assert.equal(magnitude(sample(controls, assist, sim.snapshot()).input), 0);
    const hunting = sample(controls, assist, sim.snapshot());
    assert.equal(hunting.steering, true); assert.ok(magnitude(hunting.input) > 0);
    controls.release(key);
    const released = sample(controls, assist, sim.snapshot());
    assert.equal(released.steering, false); assert.equal(magnitude(released.input), 0);
    assert.equal(released.input.bite, false);
  }
});

test('QA hunt: manual steering cancels the entire held pursuit, and reset cancels both the lock and the held intent', () => {
  const actions = [
    (controls: SwimControls) => { controls.press('KeyS'); },
    (controls: SwimControls) => { controls.press('KeyA'); },
    (controls: SwimControls) => { controls.press('KeyD'); },
    (controls: SwimControls) => { controls.beginMouse(0, 0); controls.moveMouse(20, 0); controls.endMouse(); },
    (controls: SwimControls) => { controls.setTouch(.8, 0); },
  ];
  for (const action of actions) {
    const { sim, controls, assist } = scenario(); controls.press('KeyF');
    for (let i = 0; i < 5; i++) sample(controls, assist, sim.snapshot());
    action(controls);
    const manual = sample(controls, assist, sim.snapshot());
    assert.equal(manual.steering, false); assert.deepEqual(manual.input, manual.base);
    for (const key of ['KeyS', 'KeyA', 'KeyD']) controls.release(key);
    controls.setTouch(0, 0, false);
    for (let i = 0; i < 8; i++) assert.equal(sample(controls, assist, sim.snapshot()).steering, false, 'the same hold cannot silently steal control back');
    controls.release('KeyF'); sample(controls, assist, sim.snapshot()); controls.press('KeyF');
    for (let i = 0; i < 4; i++) sample(controls, assist, sim.snapshot());
    assert.equal(sample(controls, assist, sim.snapshot()).steering, true);
    controls.reset(); assist.reset();
    assert.equal(sample(controls, assist, sim.snapshot()).steering, false);
    assert.equal(controls.getHuntIntent().held, false);
  }
});

type Trial = { eaten: boolean; seconds: number; killed: boolean; attacks: number };
function trial(species: string, angle: number, depthOffset: number, assisted: boolean): Trial {
  const { sim, player, prey, controls, assist } = scenario(species, angle, depthOffset);
  controls.press('KeyF'); if (!assisted) controls.press('KeyW');
  let state = structuredClone(sim.snapshot()), killed = false, attacks = 0, lastAttackId: number | undefined, lastAttackAt = -Infinity;
  for (let tick = 0; tick < 240; tick++) {
    // Preserve real prey movement/health/drop physics, while isolating this hunt from unrelated spawned animals.
    sim.foods.splice(0, sim.foods.length, ...sim.foods.filter(food => food.id === prey.id || food.sourceId === prey.id)); sim.hazards.length = 0;
    if (tick % 2 === 0) state = structuredClone(sim.snapshot()); // Actual 100 ms snapshot cadence, no shared live object references.
    const input = assisted ? sample(controls, assist, state).input : controls.step(dt);
    assert.ok(magnitude(input) <= 1 + 1e-8); assert.equal(input.boost, false);
    assert.ok(Math.abs(Math.asin(input.heading.depth)) <= Math.PI / 3 + 1e-8);
    if (input.biteTargetId) {
      const selected = [...state.foods, ...sim.foods].find(food => food.id === input.biteTargetId);
      assert.ok(input.biteTargetId === prey.id || (selected?.kind === 'meat' && selected.sourceId === prey.id), 'a held hunt only bites its original animal or that exact animal\'s resulting meat');
    }
    sim.setInput(player.id, input); sim.step(dt);
    if (player.lastAttack && player.lastAttack.id !== lastAttackId) {
      assert.ok(player.lastAttack.at - lastAttackAt >= .6 - 1e-8);
      lastAttackId = player.lastAttack.id; lastAttackAt = player.lastAttack.at; attacks++;
      killed ||= player.lastAttack.kind === 'kill' && player.lastAttack.targetId === prey.id;
    }
    if (player.food === prey.value) return { eaten: true, seconds: sim.time, killed, attacks };
  }
  return { eaten: false, seconds: sim.time, killed, attacks };
}

test('QA hunt: one held F pursues fleeing prey, kills and eats with 20 Hz inputs and delayed snapshots', t => {
  const before: Trial[] = [], after: Trial[] = [];
  for (const species of ['prawn', 'anchovy', 'sardine']) for (const angle of [-Math.PI / 6, 0, Math.PI / 6]) for (const depth of [-45, 0, 45]) {
    before.push(trial(species, angle, depth, false));
    const result = trial(species, angle, depth, true); after.push(result);
    assert.ok(result.eaten && result.killed, `${species}, angle ${angle}, depth ${depth}: one hold must complete the actual kill and pickup`);
  }
  const summary = (trials: Trial[]) => ({ completed: trials.filter(result => result.eaten).length, killed: trials.filter(result => result.killed).length, total: trials.length, meanSuccessfulSeconds: Number((trials.filter(result => result.eaten).reduce((sum, result) => sum + result.seconds, 0) / Math.max(1, trials.filter(result => result.eaten).length)).toFixed(2)), slowestSuccessfulSeconds: Math.max(0, ...trials.filter(result => result.eaten).map(result => Number(result.seconds.toFixed(2)))) });
  t.diagnostic(JSON.stringify({ fixedHeadingWAndF: summary(before), heldFAssist: summary(after), deadlineSeconds: 12 }));
});

test('QA hunt: a prey killed before the hold threshold still leads to its own meat rather than being abandoned', () => {
  const { sim, player, prey, controls, assist } = scenario('prawn', 0, 0, 40);
  controls.press('KeyF');
  let state = structuredClone(sim.snapshot()), earlyKill = false;
  const newcomer: Food = { ...prey, id: 'second-early-prey', x: player.x + 50, y: player.y + 15 };
  for (let tick = 0; tick < 80 && player.food === 0; tick++) {
    if (tick % 2 === 0) state = structuredClone(sim.snapshot());
    const output = sample(controls, assist, state);
    if (controls.getHuntIntent().heldSeconds < .18) assert.equal(magnitude(output.input), 0, 'the preview period must remain a stationary manual bite');
    sim.setInput(player.id, output.input); sim.step(dt);
    earlyKill ||= player.lastAttack?.kind === 'kill' && player.lastAttack.targetId === prey.id && player.lastAttack.at < .18;
    if (earlyKill && !sim.foods.some(food => food.id === newcomer.id || food.sourceId === newcomer.id)) sim.foods.push(newcomer);
  }
  assert.equal(earlyKill, true, 'the animal was really killed during the initial press, before assisted swimming began');
  assert.equal(player.food, prey.value, 'continuing the same hold must collect the resulting meat');
  for (let tick = 0; tick < 20; tick++) {
    if (tick % 2 === 0) state = structuredClone(sim.snapshot());
    const output = sample(controls, assist, state);
    assert.equal(output.steering, false); assert.equal(magnitude(output.input), 0); assert.equal(output.input.bite, false);
    sim.setInput(player.id, output.input); sim.step(dt);
  }
  assert.ok(sim.foods.includes(newcomer), 'the same held key cannot switch to or kill a second animal after pickup');
  assert.equal(player.food, prey.value);
});

test('QA hunt: a closer newcomer cannot steal the lock and a missing target ends the hold without a fallback bite', () => {
  const { sim, player, prey, controls, assist } = scenario(); controls.press('KeyF');
  for (let i = 0; i < 4; i++) sample(controls, assist, sim.snapshot());
  const newcomer: Food = { ...prey, id: 'closer-newcomer', x: player.x + 35 };
  sim.foods.push(newcomer);
  for (let i = 0; i < 5; i++) {
    const result = sample(controls, assist, sim.snapshot());
    assert.equal(result.view.targetId, prey.id); assert.equal(result.input.biteTargetId, prey.id);
  }
  sim.foods.splice(sim.foods.indexOf(prey), 1);
  for (let i = 0; i < 5; i++) {
    const result = sample(controls, assist, sim.snapshot());
    assert.equal(result.steering, false); assert.equal(magnitude(result.input), 0);
    assert.equal(result.input.bite, false, 'a failed locked hunt cannot automatically attack the nearby replacement');
  }
});

test('QA hunt: a deliberately attacked pufferfish drops real toxic meat that the helper never automatically collects', () => {
  const { sim, player, prey, controls, assist } = scenario('pufferfish', 0, 0, 70); controls.press('KeyF');
  let state = structuredClone(sim.snapshot()), killed = false, stoppedForToxin = false;
  for (let tick = 0; tick < 60; tick++) {
    sim.hazards.length = 0;
    if (tick % 2 === 0) state = structuredClone(sim.snapshot());
    const output = sample(controls, assist, state);
    if (output.view.reason === 'toxic') {
      stoppedForToxin = true; assert.equal(output.steering, false); assert.equal(magnitude(output.input), 0); assert.equal(output.input.bite, false);
    }
    sim.setInput(player.id, output.input); sim.step(dt);
    killed ||= player.lastAttack?.kind === 'kill' && player.lastAttack.targetId === prey.id;
  }
  assert.ok(killed && stoppedForToxin);
  assert.ok(sim.foods.some(food => food.sourceId === prey.id && food.kind === 'meat' && food.toxic));
  assert.equal(player.food, 0); assert.equal(player.poison, null);
});

test('QA hunt: hidden targets, players and casting bait cannot attract automatic pursuit, while a visible large NPC remains attackable', () => {
  const hidden = scenario();
  hidden.sim.inkClouds.push({ id: 'sight-cover', sourceId: 'other-octopus', x: hidden.player.x + 80, y: hidden.player.y, depth: hidden.player.depth!, radius: 40, age: 1, lifetime: 5 });
  hidden.controls.press('KeyF');
  for (let i = 0; i < 5; i++) {
    const result = sample(hidden.controls, hidden.assist, hidden.sim.snapshot());
    assert.equal(result.steering, false); assert.equal(magnitude(result.input), 0); assert.equal(result.view.targetId, undefined);
  }
  const nonPrey = scenario(); nonPrey.sim.foods.length = 0;
  const friend = nonPrey.sim.addPlayer('friend', '同伴', '#8cdbcf'); nonPrey.sim.foods.length = 0;
  Object.assign(friend, { x: nonPrey.player.x + 40, y: nonPrey.player.y, depth: nonPrey.player.depth });
  nonPrey.sim.hazards.push({ id: 'tempting-hook', kind: 'hook', x: nonPrey.player.x + 50, y: nonPrey.player.y, depth: nonPrey.player.depth, radius: 22, phase: 0, state: 'casting', age: 0, castDuration: 10, activeDuration: 30, bait: { size: 6, value: 2, available: true } });
  nonPrey.controls.press('KeyF');
  for (let i = 0; i < 5; i++) {
    const result = sample(nonPrey.controls, nonPrey.assist, nonPrey.sim.snapshot());
    assert.equal(result.steering, false); assert.equal(magnitude(result.input), 0); assert.equal(result.view.targetId, undefined);
  }
  const large = scenario(); large.sim.foods.length = 0;
  large.sim.predators.push({ id: 'large-shark', kind: 'shark', species: 'shark', x: large.player.x + 150, y: large.player.y, depth: large.player.depth, size: 60, angle: 0 });
  large.controls.press('KeyF');
  for (let i = 0; i < 4; i++) sample(large.controls, large.assist, large.sim.snapshot());
  const result = sample(large.controls, large.assist, large.sim.snapshot());
  assert.equal(result.view.targetId, 'large-shark'); assert.equal(result.input.biteTargetId, 'large-shark');
  assert.equal(result.steering, true, 'the helper must not reintroduce a size-based attack prohibition');
});

test('QA hunt: a starter and a fully grown reef shark can hold F to eat a shallow seabed starfish without crossing the floor', () => {
  for (const [species, stage] of [['sea-bass', 0], ['reef-shark', 4]] as const) {
    const sim = createSimulation('BOTTOMHUNT', false, () => .5);
    const player = sim.addPlayer('hunter', '海底追咬魚', '#f6bf64', species), controls = new SwimControls(), assist = new HuntAssist();
    Object.assign(player, { x: 500, y: 1100, stage, food: STAGES[stage].min, size: STAGES[stage].size * getPlayableFish(species)!.sizeMultiplier, angle: 0, pitch: 0 });
    player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0);
    sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
    const prey: Food = { id: 'bottom-star', kind: 'starfish', species: 'bat-star', x: 580, y: 1100, depth: seafloorDepth(580, 1100) - 8, size: 11, value: 4 };
    sim.foods.push(prey); controls.press('KeyF');
    const initialFood = player.food;
    let state = structuredClone(sim.snapshot()), killed = false;
    for (let tick = 0; tick < 240 && player.food === initialFood; tick++) {
      sim.hazards.length = 0;
      if (tick % 2 === 0) state = structuredClone(sim.snapshot());
      const output = sample(controls, assist, state);
      sim.setInput(player.id, output.input); sim.step(dt);
      killed ||= player.lastAttack?.kind === 'kill' && player.lastAttack.targetId === prey.id;
      assert.ok(player.depth! <= playerSeafloorLimit(player.x, player.y, player.size, player.pitch) + 1e-8);
    }
    assert.equal(killed, true); assert.equal(player.food, initialFood + 4, `${species} must collect the meat through ordinary inputs above the floor`);
  }
});

test('QA hunt: ink appearing during a lock and an actual hook capture cancel pursuit without resuming the same hold', () => {
  for (const cause of ['ink', 'hook'] as const) {
    const { sim, player, controls, assist } = scenario(); controls.press('KeyF');
    for (let i = 0; i < 4; i++) sample(controls, assist, sim.snapshot());
    assert.equal(sample(controls, assist, sim.snapshot()).steering, true, 'the hunt must already be active before interruption');
    if (cause === 'ink') {
      sim.inkClouds.push({ id: 'new-cover', sourceId: 'other-octopus', x: player.x + 80, y: player.y, depth: player.depth!, radius: 40, age: 1, lifetime: 5 });
    } else {
      sim.hazards.push({ id: 'capture-during-hunt', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } });
      sim.step(dt); assert.ok(player.fishing, 'the server really caught the fish on active bait');
    }
    const interrupted = sample(controls, assist, sim.snapshot());
    assert.equal(interrupted.steering, false); assert.equal(magnitude(interrupted.input), 0);
    if (cause === 'ink') assert.equal(interrupted.view.reason, 'blocked');
    sim.inkClouds.length = sim.hazards.length = 0;
    sim.step(dt); assert.equal(player.fishing, null);
    for (let i = 0; i < 5; i++) {
      const stopped = sample(controls, assist, sim.snapshot());
      assert.equal(stopped.steering, false); assert.equal(magnitude(stopped.input), 0); assert.equal(stopped.input.bite, false);
    }
  }
});

test('QA hunt: closing a gap after a real injury escape keeps the hold alive through the kill and pickup', () => {
  for (const species of ['bluefin-tuna', 'mahi-mahi', 'swordfish']) {
    for (const fish of ['sea-bass', 'grouper', 'barracuda']) {
      const sim = createSimulation('ESCAPECHASE', false, () => .5);
      const player = sim.addPlayer('hunter', '追咬魚', '#f6bf64', fish), entry = getSpecies(species)!;
      Object.assign(player, { x: 4000, y: 3000, depth: 450, invulnerable: 1000 });
      sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
      const prey: Food = { id: 'escaping-prey', kind: entry.kind, species, size: entry.sizeRange[0], value: entry.value,
        x: player.x + 80 + entry.sizeRange[0], y: player.y, depth: player.depth, angle: 0 };
      sim.foods.push(prey);
      const controls = new SwimControls(), assist = new HuntAssist();
      controls.press('KeyF');
      let state = structuredClone(sim.snapshot()), escaped = false, killed = false;
      for (let tick = 0; tick < 240 && player.food === 0; tick++) {
        sim.foods.splice(0, sim.foods.length, ...sim.foods.filter(food => food.id === prey.id || food.sourceId === prey.id));
        sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
        if (tick % 2 === 0) state = structuredClone(sim.snapshot());
        const result = sample(controls, assist, state);
        assert.notEqual(result.view.phase, 'lost', `${fish} chasing ${species} must recognise renewed progress after the burst`);
        sim.setInput(player.id, result.input); sim.step(dt);
        escaped ||= prey.behavior?.state === 'fleeing';
        killed ||= player.lastAttack?.kind === 'kill' && player.lastAttack.targetId === prey.id;
      }
      assert.ok(escaped, 'exercise the actual injury escape, without substituting scripted prey positions');
      assert.ok(killed, `${fish} must defeat ${species} through ordinary bites`);
      assert.equal(player.food, entry.value, 'the same held action must finish collecting its own reward');
    }
  }
});

test('QA hunt: stationary or continuously receding prey still exhaust the no-progress budget', () => {
  for (const receding of [false, true]) {
    const { sim, prey, controls, assist } = scenario();
    controls.press('KeyF');
    let result = sample(controls, assist, sim.snapshot());
    for (let tick = 0; tick < 70 && result.view.phase !== 'lost'; tick++) {
      // A blocked player makes no physical progress; a fleeing target must not reset the timer by opening the gap.
      if (receding) prey.x += 2;
      result = sample(controls, assist, sim.snapshot());
    }
    assert.equal(result.view.phase, 'lost'); assert.equal(result.view.reason, 'unreachable');
    assert.equal(result.steering, false); assert.equal(result.input.bite, false);
    assert.equal(magnitude(result.input), 0);
  }
});
