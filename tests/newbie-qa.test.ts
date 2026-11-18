import test from 'node:test';
import assert from 'node:assert/strict';
import { COMBAT_RULES, createSimulation } from '../server/simulation.ts';
import { NURSERY_BOUNDS, getSpecies, playerSeafloorLimit, seafloorDepth } from '../shared/ecology.ts';
import { STAGES, type Food, type Player, type Vec } from '../shared/types.ts';
import { aimAt } from './qa-combat-support.ts';

const dt = 0.05;
function seeded(seed: number) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}

test('QA appetite: living animals cannot be swallowed just by touching them, regardless of their size', () => {
  const cases = [
    { species: 'anchovy', stage: 0, sizes: [8, 16, 17], x: 1600, depth: 260 },
    { species: 'sardine', stage: 1, sizes: [21, 28], x: 1600, depth: 350 },
    { species: 'glass-squid', stage: 2, sizes: [28, 35], x: 12000, depth: 1500 },
    { species: 'reef-octopus', stage: 3, sizes: [36], x: 500, depth: 490 },
  ];
  for (const entry of cases) for (const size of entry.sizes) {
    const sim = createSimulation('APPETITE', false, seeded(11));
    sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
    const player = sim.addPlayer('contact-fish', '體型驗證', '#f6bf64');
    Object.assign(player, { x: entry.x, y: 1100, depth: entry.depth, stage: entry.stage, size: STAGES[entry.stage].size, food: STAGES[entry.stage].min, invulnerable: 0 });
    sim.foods.length = 0;
    const species = getSpecies(entry.species)!;
    if (species.benthic) player.depth = playerSeafloorLimit(player.x, player.y, player.size, 0);
    const prey: Food = { id: 'touching-prey', x: player.x, y: player.y, depth: species.benthic ? seafloorDepth(player.x, player.y) - 8 : player.depth, species: species.id, kind: species.kind, size, value: species.value, angle: 0 };
    sim.foods.push(prey);
    const foodBefore = player.food;
    sim.step(dt);
    assert.ok(Math.hypot(prey.x - player.x, prey.y - player.y, prey.depth! - player.depth!) < prey.size + player.size + 3, 'the animal really overlaps the eating volume; absence of a meal is not caused by missing it');
    assert.ok(sim.foods.includes(prey), `${species.id} of size ${size} must remain`);
    assert.equal(player.food, foodBefore); assert.deepEqual(player.recentMeals, []);
    assert.equal(player.alive, true);
  }
});

const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 260) - (b.depth ?? 260));
function checkNewborn(player: Player) {
  assert.ok(player.x >= NURSERY_BOUNDS.minX && player.x <= NURSERY_BOUNDS.maxX);
  assert.ok(player.y >= NURSERY_BOUNDS.minY && player.y <= NURSERY_BOUNDS.maxY);
  assert.equal(player.depth, NURSERY_BOUNDS.depth);
  assert.equal(player.hp, 100); assert.equal(player.invulnerable, 5); assert.equal(player.stage, 0);
}

test('QA nursery: fifty new worlds begin with nearby small safe prey and keep large newly generated animals outside the shallows', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const sim = createSimulation('NEWBORN', false, seeded(seed));
    const player = sim.addPlayer('newborn', '新生魚', '#f6bf64');
    checkNewborn(player);
    const easy = sim.foods.filter(food => distance(food, player) < 240 && food.size < player.size && getSpecies(food.species)?.edible && !getSpecies(food.species)?.toxic);
    assert.ok(easy.length >= 4, `seed ${seed}: four reachable small animals should be nearby`);
    assert.ok(sim.foods.filter(food => food.size >= player.size || getSpecies(food.species)?.toxic).every(food => distance(food, player) >= 220));
    assert.ok(sim.predators.every(predator => distance(predator, player) >= 500));
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
  }
});

test('QA nursery: late joins and twelve-player rooms retain the food budget without teleporting existing creatures', () => {
  for (const seed of [1, 3, 12, 28, 71]) {
    const sim = createSimulation('LATEJOIN', false, seeded(seed));
    sim.addPlayer('host', '先到的魚', '#f6bf64');
    for (let i = 0; i < 480; i++) sim.step(0.25);
    for (let count = 1; count < 12; count++) {
      const positions = new Map([...sim.foods, ...sim.predators].map(animal => [animal.id, { x: animal.x, y: animal.y, depth: animal.depth }]));
      const player = sim.addPlayer(`late-${count}`, '中途加入', '#f6bf64');
      checkNewborn(player);
      assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget, 'starter prey keep the shared world budget bounded');
      for (const animal of [...sim.foods, ...sim.predators]) {
        const before = positions.get(animal.id);
        if (before) assert.deepEqual({ x: animal.x, y: animal.y, depth: animal.depth }, before, 'joining never relocates an existing creature');
      }
    }
    assert.equal(sim.players.size, 12);
  }
});

test('QA nursery: actual death and respawn return the player to the shallows with the same five-second protection', () => {
  for (const seed of [3, 12, 29, 71]) {
    const sim = createSimulation('REBORN', false, seeded(seed));
    const player = sim.addPlayer('reborn', '重生魚', '#f6bf64');
    Object.assign(player, { x: 2400, y: 1100, depth: 260, hp: 1, invulnerable: 0 });
    sim.predators.push({ id: 'fatal-shark', kind: 'shark', species: 'shark', x: player.x + 1, y: player.y, depth: player.depth, size: 58, angle: Math.PI });
    sim.step(dt); assert.equal(player.alive, false);
    const revived = sim.respawn(player.id)!;
    checkNewborn(revived); assert.equal(revived.alive, true); assert.equal(revived.food, 0);
    assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
  }
});

test('QA nursery: thirty intact worlds let a newborn defeat an easy first prey and grow through actual meat pickup', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const sim = createSimulation('FIRST-HUNT', false, seeded(seed));
    const player = sim.addPlayer('new-hunter', '初次覓食', '#f6bf64');
    let firstSuccessfulAttack: string | undefined;
    for (let step = 0; player.alive && player.stage === 0 && step < 1200; step++) {
      const target = sim.foods.filter(food => !getSpecies(food.species)?.toxic && (food.kind === 'meat' || ((food.hp ?? Infinity) <= 10 && getSpecies(food.species)?.edible)))
        .sort((a, b) => distance(a, player) - distance(b, player))[0];
      sim.setInput(player.id, target ? aimAt(player, target, target.kind === 'meat' || distance(target, player) > 35) : { x: 0, y: 0, dive: 0, boost: false, bite: false });
      sim.step(dt);
      if (!firstSuccessfulAttack && player.lastAttack && player.lastAttack.kind !== 'miss') firstSuccessfulAttack = player.lastAttack.kind;
      assert.ok(sim.foods.length + sim.predators.length <= COMBAT_RULES.creatureBudget);
      assert.equal(player.poison, null);
    }
    assert.equal(firstSuccessfulAttack, 'kill', `seed ${seed}: an easy first prey can be defeated with one real bite`);
    assert.equal(player.alive, true, `seed ${seed}: keep natural predators, hazards and weather active during the opening hunt`);
    assert.ok(player.stage >= 1 && player.food >= STAGES[1].min, `seed ${seed}: real combat and eating should reach the next stage within sixty seconds`);
    assert.ok(player.dietSpecies!.length > 0);
  }
});

test('QA appetite: ordinary shark contact wounds, while a smaller deep angler does not automatically eat or feed a larger fish', () => {
  for (const kind of ['shark', 'angler'] as const) {
    const sim = createSimulation('PREDATOR-MEAL', false, seeded(27));
    sim.predators.length = 0; sim.hazards.length = 0; sim.seagulls.length = 0;
    const player = sim.addPlayer('predator-contact', '捕食者驗證', '#f6bf64');
    Object.assign(player, { x: kind === 'angler' ? 12000 : 2400, y: 1100, depth: kind === 'angler' ? 1500 : 260, stage: 4, size: STAGES[4].size, food: STAGES[4].min, invulnerable: 0 });
    sim.foods.length = 0;
    const predator = { id: `touching-${kind}`, kind, species: kind, x: player.x, y: player.y, depth: player.depth, size: kind === 'angler' ? 37 : 62, angle: 0 };
    sim.predators.push(predator); sim.step(dt);
    assert.equal(player.hp, kind === 'shark' ? 66 : 100, 'coastal contact damage remains, while a smaller deep ambusher does not bypass its target-selection and attack phases');
    assert.equal(player.food, STAGES[4].min); assert.deepEqual(player.recentMeals, []);
    assert.ok(sim.predators.includes(predator)); assert.equal(player.alive, true);
  }
});
