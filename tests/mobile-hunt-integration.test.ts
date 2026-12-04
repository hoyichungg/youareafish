import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { getSpecies } from '../shared/ecology.ts';
import type { Food } from '../shared/types.ts';
import { HuntAssist, type HuntResult } from '../src/hunt-assist.ts';
import { SwimControls } from '../src/swim-controls.ts';

const dt = .05;
const magnitude = (input: { x: number; y: number; dive?: number }) => Math.hypot(input.x, input.y, input.dive ?? 0);

function scenario(distance = 160) {
  const sim = createSimulation('MOBILE', false, () => .5);
  const player = sim.addPlayer('mobile-fish', '觸控小魚', '#f6bf64');
  Object.assign(player, { x: 1200, y: 1100, depth: 260, invulnerable: 0 });
  sim.foods.length = sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  const species = getSpecies('prawn')!;
  const prey: Food = { id: 'mobile-prey', kind: species.kind, species: species.id, size: 6, value: species.value, x: player.x + distance, y: player.y + 15, depth: player.depth! + 15, angle: 0 };
  sim.foods.push(prey);
  const controls = new SwimControls(), hunt = new HuntAssist();
  let state = structuredClone(sim.snapshot());
  let sampleNumber = 0;
  // Preserve actual prey health, escape, collision and meat-drop logic while
  // excluding unrelated automatic spawn groups from this interaction fixture.
  const isolate = (...extraIds: string[]) => {
    sim.foods.splice(0, sim.foods.length, ...sim.foods.filter(food => food.id === prey.id || food.sourceId === prey.id || extraIds.includes(food.id)));
    sim.predators.length = sim.hazards.length = sim.seagulls.length = 0;
  };
  const sample = (seconds = dt): HuntResult => {
    if (sampleNumber++ % 2 === 0) state = structuredClone(sim.snapshot());
    const me = state.players.find(fish => fish.id === player.id)!;
    const result = hunt.update(me, state, controls.step(seconds), controls.getHuntIntent(), seconds);
    if (result.steering) controls.adoptHeading(result.input.heading);
    return result;
  };
  const run = (result: HuntResult) => { sim.setInput(player.id, result.input); sim.step(dt); };
  const startMobileHunt = () => {
    controls.setJoystick(0, 0, false);
    hunt.reset(); controls.clearBite(); controls.press('TouchBite');
  };
  const stopMobileHunt = () => { controls.clearBite(); hunt.reset(); };
  return { sim, player, prey, controls, hunt, isolate, sample, run, startMobileHunt, stopMobileHunt };
}

test('mobile auto-hunt: one tap takes over a moving stick, kills real prey, collects its meat, and stops after the meal', () => {
  const game = scenario();
  const { sim, player, prey, controls } = game;
  controls.setJoystick(0, -.58);
  for (let i = 0; i < 3; i++) {
    game.isolate();
    const manual = game.sample();
    assert.equal(manual.steering, false);
    assert.ok(magnitude(manual.input) > 0);
    game.run(manual);
  }
  game.startMobileHunt();
  assert.equal(controls.getHuntIntent().cancelled, false);
  let approached = false, killed = false, collected = false, finished = false, meatSeen = false;
  const originalMealIds = new Set<string>([prey.id]);
  for (let i = 0; i < 160; i++) {
    game.isolate();
    const result = game.sample();
    approached ||= result.steering && magnitude(result.input) > 0;
    if (result.input.biteTargetId) {
      assert.ok(originalMealIds.has(result.input.biteTargetId), 'delayed snapshots may reference the original meat but cannot switch targets');
    }
    if (result.view.phase === 'finished') {
      finished = true;
      game.stopMobileHunt();
      const stopped = controls.step(0);
      assert.equal(stopped.bite, false);
      assert.equal(magnitude(stopped), 0);
      sim.setInput(player.id, stopped); sim.step(dt);
      break;
    }
    game.run(result);
    killed ||= player.lastAttack?.kind === 'kill' && player.lastAttack.targetId === prey.id;
    meatSeen ||= sim.foods.some(food => food.kind === 'meat' && food.sourceId === prey.id);
    for (const food of sim.foods) if (food.kind === 'meat' && food.sourceId === prey.id) originalMealIds.add(food.id);
    collected ||= player.food === prey.value;
  }
  assert.ok(approached && killed && meatSeen && collected && finished, JSON.stringify({ approached, killed, meatSeen, collected, finished }));
  assert.equal(player.food, prey.value);
  assert.equal(player.runCoins, prey.value);
  const rewards = sim.drainRewards();
  assert.equal(rewards.length, 1);
  assert.equal(rewards[0].playerId, player.id);
  assert.equal(rewards[0].coins, prey.value);
  assert.equal(rewards[0].xp, prey.value);
  const attackId = player.lastAttack?.id;
  const nextPrey: Food = { ...prey, id: 'next-prey', x: player.x + Math.cos(player.angle) * 30, y: player.y + Math.sin(player.angle) * 30, depth: player.depth };
  sim.foods.push(nextPrey);
  for (let i = 0; i < 15; i++) {
    game.isolate(nextPrey.id);
    const result = game.sample();
    assert.equal(result.steering, false);
    assert.equal(result.input.bite, false);
    assert.equal(magnitude(result.input), 0);
    game.run(result);
  }
  assert.equal(player.lastAttack?.id, attackId, 'completed auto-hunt must not spend another bite on a new target');
  assert.equal(player.food, prey.value, 'one tap earns only its actual original meal');
  assert.deepEqual(sim.drainRewards(), []);
  assert.ok(sim.foods.some(food => food.id === nextPrey.id));
});

test('mobile auto-hunt: tapping off before the first send neither bites nor starts a chase', () => {
  const game = scenario(35);
  game.startMobileHunt();
  game.stopMobileHunt();
  for (let i = 0; i < 12; i++) {
    game.isolate();
    const result = game.sample();
    assert.equal(result.steering, false);
    assert.equal(result.input.bite, false);
    assert.equal(magnitude(result.input), 0);
    game.run(result);
  }
  assert.equal(game.player.food, 0);
  assert.equal(game.player.lastAttack, null);
  assert.ok(game.sim.foods.some(food => food.id === game.prey.id));
});

test('mobile auto-hunt: turning the stick takes control immediately and does not resume after release', () => {
  const game = scenario(200);
  game.startMobileHunt();
  let approaching = false;
  for (let i = 0; i < 8; i++) {
    game.isolate();
    const result = game.sample();
    game.run(result);
    if (result.steering && magnitude(result.input) > 0) { approaching = true; break; }
  }
  assert.equal(approaching, true);
  game.controls.setJoystick(1, 0);
  assert.equal(game.controls.getHuntIntent().cancelled, true);
  game.stopMobileHunt();
  const immediate = game.sample(0);
  assert.equal(immediate.steering, false);
  assert.equal(immediate.input.bite, false);
  assert.equal(magnitude(immediate.input), 0, 'sideways stick owns heading while cancelling pursuit thrust');
  game.run(immediate);
  const oldAngle = Math.atan2(immediate.input.heading.y, immediate.input.heading.x);
  const turned = game.sample();
  assert.ok(Math.atan2(turned.input.heading.y, turned.input.heading.x) > oldAngle);
  game.run(turned);
  game.controls.setJoystick(0, 0, false);
  for (let i = 0; i < 12; i++) {
    game.isolate();
    const result = game.sample();
    assert.equal(result.steering, false);
    assert.equal(result.input.bite, false);
    assert.equal(magnitude(result.input), 0);
    game.run(result);
  }
  assert.equal(game.player.food, 0);
  assert.ok(game.sim.foods.some(food => food.id === game.prey.id));
});

test('mobile auto-hunt: reset during approach clears the toggle intent and can start a fresh successful hunt', () => {
  const game = scenario();
  game.startMobileHunt();
  for (let i = 0; i < 5; i++) { game.isolate(); game.run(game.sample()); }
  game.controls.reset(game.player.angle, game.player.pitch);
  game.hunt.reset();
  for (let i = 0; i < 6; i++) {
    const result = game.sample();
    assert.equal(result.steering, false);
    assert.equal(result.input.bite, false);
    assert.equal(magnitude(result.input), 0);
    game.run(result);
  }
  game.startMobileHunt();
  for (let i = 0; i < 160 && game.player.food === 0; i++) { game.isolate(); game.run(game.sample()); }
  assert.equal(game.player.food, game.prey.value);
});
