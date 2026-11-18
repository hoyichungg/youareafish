import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../server/simulation.ts';
import { SPECIES, getSpecies } from '../shared/ecology.ts';
import { getFoodWebProfile, getEffectiveFoodWebSize } from '../shared/food-web.ts';
import { getProactivePredatorProfile, canProactivelyHuntPlayer } from '../shared/proactive-predators.ts';
import { PALETTE, type Food } from '../shared/types.ts';

function encounter(playerIsCloser = false) {
  const sim = createSimulation('PROACTIVE', false, () => 0.5), player = sim.addPlayer('player', '小魚', PALETTE[0]);
  Object.assign(player, { x: playerIsCloser ? 14120 : 14300, y: 10800, depth: 600, invulnerable: 0 });
  sim.foods.length = 0; sim.predators.length = 0; sim.hazards.length = 0;
  const hunter: Food = { id: 'swordfish', species: 'swordfish', kind: 'fish', x: 14000, y: 10800, depth: 600, angle: 0, size: 60, value: 14 };
  const prey: Food = { id: 'anchovy', species: 'anchovy', kind: 'fish', x: playerIsCloser ? 14300 : 14120, y: 10800, depth: 600, angle: 0, size: 12, value: 3 };
  sim.foods.push(hunter, prey);
  return { sim, player, hunter, prey };
}

test('only the selected fish hunters gain player predation and their diets bound eligible body sizes', () => {
  const hunters = ['bluefin-tuna', 'giant-trevally', 'great-barracuda', 'leopard-coral-grouper', 'mahi-mahi', 'moray-eel', 'red-lionfish', 'swordfish'];
  assert.deepEqual(SPECIES.filter(species => getProactivePredatorProfile({ species: species.id })).map(species => species.id).sort(), hunters);
  for (const id of hunters) {
    const species = getSpecies(id)!, hunter = { kind: species.kind, species: id, size: species.sizeRange[1] };
    const limit = getEffectiveFoodWebSize(hunter) * getFoodWebProfile(hunter)!.maxPreyRatio;
    assert.equal(canProactivelyHuntPlayer(hunter, { size: limit }), true);
    assert.equal(canProactivelyHuntPlayer(hunter, { size: limit + 0.01 }), false);
    assert.equal(canProactivelyHuntPlayer(hunter, { size: hunter.size }), false);
    assert.equal(canProactivelyHuntPlayer(hunter, { size: Number.NaN }), false);
  }
  for (const species of ['whale-shark', 'blue-whale', 'manta-ray', 'parrotfish', 'ocean-sunfish']) assert.equal(canProactivelyHuntPlayer({ species, size: 400 }, { size: 16 }), false);
});

test('a nearer legal NPC or player wins the initial hunt without granting players unconditional priority', () => {
  for (const closerPlayer of [false, true]) {
    const { sim, player, hunter, prey } = encounter(closerPlayer);
    sim.step(0.05);
    assert.equal(hunter.huntState?.targetKind, closerPlayer ? 'player' : 'food');
    assert.equal(hunter.huntState?.targetId, closerPlayer ? player.id : prey.id);
    assert.equal(hunter.huntState?.phase, 'warning');
    assert.equal(player.hp, 100); assert.equal(prey.hp, prey.maxHp);
  }
});

test('a swordfish that naturally eats an NPC stays satiated before hunting a nearby small player', () => {
  const { sim, player, hunter, prey } = encounter();
  for (let i = 0; i < 150 && sim.foods.includes(prey); i++) sim.step(0.05);
  assert.equal(sim.foods.includes(prey), false); assert.equal(hunter.huntState?.phase, 'sated');
  assert.equal(player.hp, 100); assert.equal(player.runCoins, 0);
  const until = sim.time + getFoodWebProfile(hunter)!.satietySeconds;
  while (sim.time < until - 0.1) { sim.step(0.05); assert.equal(player.hp, 100); assert.equal(hunter.huntState?.phase, 'sated'); }
  for (let i = 0; i < 70 && player.hp === 100; i++) sim.step(0.05);
  assert.equal(player.hp, 100 - getProactivePredatorProfile(hunter)!.damage);
  assert.equal(hunter.huntState?.phase, 'recovering'); assert.deepEqual(sim.drainRewards(), []);
});
