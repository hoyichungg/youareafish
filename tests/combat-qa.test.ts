import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT_RULES, createSimulation } from '../server/simulation.ts';
import { SPECIES, playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { STAGES, WORLD, type Food, type Player } from '../shared/types.ts';
import { aimAt, harvestMeat } from './qa-combat-support.ts';

const dt = 0.05;
function scenario(random = () => 0.5) {
  const sim = createSimulation('COMBATQA', false, random);
  sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
  const player = sim.addPlayer('fighter', '咬擊驗證', '#f6bf64');
  Object.assign(player, { x: 1600, y: 1100, depth: 260, invulnerable: 0 });
  sim.foods.length = 0;
  return { sim, player };
}
const biteForward = { x: 0, y: 0, dive: 0, heading: { x: 1, y: 0, depth: 0 }, boost: false, bite: true };

test('QA combat: every marine species can be damaged, including larger animals and former observation-only species', () => {
  for (const species of SPECIES) {
    const { sim, player } = scenario();
    let site = { x: 27200, y: 10800 };
    if (species.benthic) {
      const candidates = [];
      for (let x = 200; x < WORLD.width; x += 200) for (let y = 200; y < WORLD.height; y += 400) {
        const floor = seafloorDepth(x, y) - 8;
        if (floor >= species.minDepth + 10 && floor <= species.maxDepth - 10) candidates.push({ x, y });
      }
      assert.ok(candidates.length, `${species.id} must have a real bottom habitat`);
      candidates.sort((a, b) => Math.abs(seafloorDepth(a.x + 40, a.y) - seafloorDepth(a.x, a.y)) - Math.abs(seafloorDepth(b.x + 40, b.y) - seafloorDepth(b.x, b.y)));
      site = candidates[0];
    }
    Object.assign(player, { ...site, stage: 4, food: STAGES[4].min, size: 46, depth: Math.max(260, species.minDepth + 20) });
    if (species.benthic) player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0);
    const creature = { id: `fight-${species.id}`, species: species.id, x: player.x + 40, y: player.y, depth: species.benthic ? seafloorDepth(player.x + 40, player.y) - 8 : player.depth, size: species.sizeRange[1], angle: 0 };
    if (species.predator) sim.predators.push({ ...creature, kind: species.predator });
    else sim.foods.push({ ...creature, kind: species.kind, value: species.value });
    sim.setInput(player.id, biteForward); sim.step(dt);
    assert.equal(player.lastAttack?.targetId, creature.id, `${species.id} must be a legitimate bite target`);
    assert.ok(player.lastAttack!.damage! > 0);
    assert.ok(player.lastAttack!.targetHp! < player.lastAttack!.targetMaxHp!);
  }
  const { sim, player } = scenario();
  sim.predators.push({ id: 'larger-shark', species: 'shark', kind: 'shark', x: player.x + 80, y: player.y, depth: player.depth, size: 62, angle: 0 });
  sim.setInput(player.id, biteForward); sim.step(dt);
  assert.equal(player.lastAttack?.targetId, 'larger-shark'); assert.equal(player.lastAttack?.damage, 10);
  assert.ok(sim.predators[0].hp! > 0); assert.equal(player.food, 0); assert.deepEqual(player.recentMeals, []);
});

test('QA combat: range, three-dimensional facing, cooldown and stale input prevent remote or automatic repeated bites', () => {
  for (const offset of [{ x: -40, y: 0, depth: 0 }, { x: 0, y: 40, depth: 0 }, { x: 0, y: 0, depth: 60 }, { x: 400, y: 0, depth: 0 }]) {
    const { sim, player } = scenario();
    const target: Food = { id: 'outside-bite', kind: 'starfish', x: player.x + offset.x, y: player.y + offset.y, depth: player.depth! + offset.depth, size: 50, value: 4 };
    sim.foods.push(target); sim.setInput(player.id, biteForward); sim.step(dt);
    assert.equal(player.lastAttack?.kind, 'miss'); assert.equal(target.hp, target.maxHp);
  }
  const { sim, player } = scenario();
  const target: Food = { id: 'cooldown-target', kind: 'starfish', x: player.x + 40, y: player.y, depth: player.depth, size: 50, value: 4 };
  sim.foods.push(target); sim.setInput(player.id, biteForward); sim.step(dt);
  const first = player.lastAttack!, health = target.hp;
  for (let i = 0; i < 10; i++) { sim.setInput(player.id, biteForward); sim.step(dt); assert.equal(target.hp, health); }
  while (sim.time - first.at < 0.65) { sim.setInput(player.id, biteForward); sim.step(dt); }
  assert.equal(target.hp, health! - 10);
  const afterSecond = target.hp, second = player.lastAttack!.id;
  // A fresh neutral packet cancels holding; a later single bite must not survive its stale window.
  sim.setInput(player.id, { ...biteForward, bite: false });
  for (let i = 0; i < 15; i++) sim.step(dt);
  assert.equal(target.hp, afterSecond);
  sim.setInput(player.id, { ...biteForward, heading: { x: Number.NaN, y: 0, depth: 0 } });
  for (let i = 0; i < 20; i++) sim.step(dt);
  assert.equal(player.lastAttack!.id, second);
  const isolated = scenario();
  const stale: Food = { ...target, id: 'stale-target', x: isolated.player.x + 40, hp: 30, maxHp: 30 };
  isolated.sim.foods.push(stale); isolated.sim.setInput(isolated.player.id, biteForward); isolated.sim.step(dt);
  for (let i = 0; i < 40; i++) isolated.sim.step(dt);
  assert.equal(stale.hp, 20, 'one unrefreshed input must produce one bite only');
});

test('QA combat: two players attacking one enemy create one drop and only one eater, without friendly fire', () => {
  const { sim, player } = scenario();
  const friend = sim.addPlayer('friend', '合作魚', '#8cdbcf');
  Object.assign(friend, { x: player.x, y: player.y, depth: player.depth, invulnerable: 0 }); sim.foods.length = 0;
  const prey: Food = { id: 'shared-prey', kind: 'shrimp', species: 'prawn', x: player.x + 40, y: player.y, depth: player.depth, size: 6, value: 2, angle: 0 };
  const selectedBite = { ...biteForward, biteTargetId: prey.id };
  sim.foods.push(prey); sim.setInput(player.id, selectedBite); sim.setInput(friend.id, selectedBite); sim.step(dt);
  const drops = sim.foods.filter(food => food.sourceId === prey.id);
  assert.equal(drops.length, 1);
  assert.equal(drops[0].kind, 'meat'); assert.equal(drops[0].value, prey.value);
  assert.equal(player.lastAttack?.kind, 'kill'); assert.equal(player.lastAttack?.targetId, prey.id);
  assert.equal(friend.lastAttack?.kind, 'miss', 'the second selected bite cannot redirect from the defeated animal to its new meat');
  assert.equal(sim.foods.some(food => food.id === prey.id), false);
  assert.equal(player.hp, 100); assert.equal(friend.hp, 100);
  assert.equal(player.food + friend.food, 0); assert.deepEqual(sim.drainRewards(), []);
  for (let i = 0; player.food + friend.food === 0 && i < 20; i++) {
    const meat = sim.foods.find(food => food.sourceId === prey.id)!; assert.ok(meat);
    for (const fish of [player, friend]) sim.setInput(fish.id, aimAt(fish, meat, true, false));
    sim.step(dt);
  }
  assert.equal(player.food + friend.food, 2);
  assert.equal(player.recentMeals!.length + friend.recentMeals!.length, 1);
  assert.equal(sim.foods.some(food => food.sourceId === prey.id), false);
  const eater = [player, friend].find(fish => fish.food === prey.value)!;
  assert.deepEqual(sim.drainRewards().map(reward => [reward.playerId, reward.coins, reward.xp]), [[eater.id, 2, 2]]);
  for (let i = 0; i < 16; i++) {
    for (const fish of [player, friend]) sim.setInput(fish.id, selectedBite);
    sim.step(dt);
  }
  assert.equal(player.food + friend.food, 2); assert.equal(player.hp, 100); assert.equal(friend.hp, 100);
  assert.deepEqual(sim.drainRewards(), [], 'repeated stale source IDs cannot recreate a drop or its reward');
});

test('QA combat: a kill at the full creature budget preserves one meat drop until its actual twenty-five-second expiry', () => {
  const { sim, player } = scenario();
  for (let i = 0; i < COMBAT_RULES.creatureBudget - 1; i++) sim.foods.push({ id: `budget-${i}`, kind: 'starfish', x: 2600 + i % 10, y: 1000 + Math.floor(i / 10), depth: 700, size: 20, value: 4 });
  const meat = harvestMeat(sim, player, 'prawn', 'budget-victim', 6);
  assert.equal(sim.foods.length + sim.predators.length, COMBAT_RULES.creatureBudget);
  const killedAt = sim.time;
  assert.equal(meat.expiresAt, killedAt + 25);
  for (let i = 0; i < 99; i++) {
    sim.step(0.25);
    assert.ok(sim.foods.includes(meat), 'replenishment cannot discard earned loot to maintain its budget');
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
  }
  sim.step(0.25); assert.ok(!sim.foods.includes(meat));
});

test('QA combat: killing a poisonous animal does not poison the attacker until its meat is actually consumed', () => {
  const { sim, player } = scenario();
  const meat = harvestMeat(sim, player, 'pufferfish', 'toxic-victim', 12);
  assert.equal(meat.toxic, true); assert.equal(meat.sourceKind, 'pufferfish');
  assert.equal(player.poison, null); assert.equal(player.food, 0); assert.deepEqual(player.recentMeals, []);
  for (let i = 0; !player.poison && i < 20; i++) { sim.setInput(player.id, aimAt(player, meat, true, false)); sim.step(dt); }
  const fed = sim.players.get(player.id)!;
  assert.equal(fed.poison?.damagePerSecond, 4); assert.equal(fed.food, 2);
  assert.equal(fed.recentMeals![0].toxic, true); assert.equal(fed.recentMeals![0].healed, 0);
});

test('QA combat: actual hook, airborne and seagull captures suppress biting; death and respawn discard attack state', () => {
  for (const mode of ['hook', 'airborne', 'carried'] as const) {
    const { sim, player } = scenario(() => 0); player.depth = 20;
    if (mode === 'hook') {
      sim.hazards.push({ id: 'fight-hook', kind: 'hook', x: player.x, y: player.y, depth: player.depth, radius: 22, phase: 0, state: 'active', age: 0, activeDuration: 30, bait: { size: 6, value: 2, available: true } });
      sim.step(dt); assert.ok(player.fishing);
    } else {
      if (mode === 'carried') sim.seagulls.push({ id: 'fight-gull', x: player.x + 60, y: player.y, depth: -100, angle: 0, state: 'circling', targetId: null });
      sim.setInput(player.id, { x: 0.5, y: 0, dive: -Math.sqrt(3) / 2, boost: true }); sim.step(dt); assert.ok(player.airborne);
      if (mode === 'carried') { for (let i = 0; !player.seagullStruggle && i < 40; i++) sim.step(dt); assert.ok(player.seagullStruggle); }
    }
    const target: Food = { id: `locked-${mode}`, kind: 'starfish', x: player.x + 20, y: player.y, depth: player.depth, size: 50, value: 4, hp: 30, maxHp: 30 };
    sim.foods.push(target); sim.setInput(player.id, biteForward); sim.step(dt);
    assert.equal(target.hp, 30); assert.equal(player.lastAttack, null);
  }
  const { sim, player } = scenario();
  sim.setInput(player.id, biteForward); sim.step(dt); assert.ok(player.lastAttack);
  player.hp = 1;
  sim.predators.push({ id: 'fight-fatal-shark', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
  sim.step(dt); assert.equal(player.alive, false);
  const revived: Player = sim.respawn(player.id)!;
  assert.equal(revived.lastAttack, null); assert.equal(revived.lastHitAt, undefined);
  sim.step(dt); assert.equal(revived.lastAttack, null);
});
