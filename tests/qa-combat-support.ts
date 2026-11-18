import assert from 'node:assert/strict';
import type { OceanSimulation } from '../server/simulation.ts';
import { getSpecies } from '../shared/ecology.ts';
import type { Food, InputState, Player, Vec } from '../shared/types.ts';

export const QA_DT = 0.05;

/** Produce only normal facing/movement input; never alter health, drops, or feeding results. */
export function aimAt(player: Player, target: Vec, move = true, bite = true): InputState {
  const dx = target.x - player.x, dy = target.y - player.y, dz = (target.depth ?? 260) - (player.depth ?? 260);
  const yaw = Math.hypot(dx, dy) > 1e-8 ? Math.atan2(dy, dx) : player.angle;
  const pitch = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, Math.atan2(dz, Math.hypot(dx, dy))));
  const heading = { x: Math.cos(yaw) * Math.cos(pitch), y: Math.sin(yaw) * Math.cos(pitch), depth: Math.sin(pitch) };
  return { x: move ? heading.x : 0, y: move ? heading.y : 0, dive: move ? heading.depth : 0, heading, boost: false, bite };
}

export function defeatAndEat(sim: OceanSimulation, player: Player, prey: Food, maxSteps = 200): void {
  const before = player.food;
  for (let step = 0; player.alive && player.food === before && step < maxSteps; step++) {
    const target = sim.foods.find(food => food.id === prey.id || food.sourceId === prey.id);
    assert.ok(target, `living prey ${prey.id} must become a real meat drop before it is consumed`);
    const distance = Math.hypot(target.x - player.x, target.y - player.y, (target.depth ?? 260) - (player.depth ?? 260));
    sim.setInput(player.id, aimAt(player, target, target.kind === 'meat' || distance > 35)); sim.step(QA_DT);
  }
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: false });
  assert.equal(player.alive, true);
  assert.ok(!sim.foods.some(food => food.id === prey.id || food.sourceId === prey.id), 'the live animal was defeated and its resulting meat eaten');
  assert.equal(player.food, before + prey.value);
}

/** Prepare real drops for pickup/aggregation tests by biting small prey from beyond pickup range. */
export function harvestMeat(sim: OceanSimulation, player: Player, speciesId: string, id: string, size?: number): Food {
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: false });
  while (player.lastAttack && sim.time - player.lastAttack.at < 0.65) sim.step(QA_DT);
  const species = getSpecies(speciesId)!;
  const prey: Food = { id, x: player.x + 40, y: player.y, depth: player.depth, species: speciesId, kind: species.kind, size: size ?? species.sizeRange[0], value: species.value, angle: 0 };
  sim.foods.push(prey);
  const before = player.food;
  sim.setInput(player.id, aimAt(player, prey, false)); sim.step(QA_DT);
  const meat = sim.foods.find(food => food.sourceId === id);
  assert.equal(player.lastAttack?.kind, 'kill', 'the setup itself uses an actual successful bite');
  assert.equal(player.lastAttack?.targetId, id);
  assert.ok(meat && meat.kind === 'meat');
  assert.equal(player.food, before, 'the dropped meat has not been picked up yet');
  sim.setInput(player.id, { x: 0, y: 0, dive: 0, boost: false, bite: false });
  return meat;
}
