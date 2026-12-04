import test from 'node:test';
import assert from 'node:assert/strict';
import { CHALLENGES, challengeProgress } from '../shared/challenges.ts';
import { advanceRunChallenges, createRunChallenges, recordChallengeMeal } from '../server/run-challenges.ts';
import type { MealEvent, Player } from '../shared/types.ts';

const swimming = { alive: true, depth: 260 };
const meal = (id: number, species?: string, extra: Partial<MealEvent> = {}): MealEvent => ({ id, at: 1, kind: 'meat', species, growth: 2, healed: 0, toxic: false, ...extra });
function fedRun() {
  const state = createRunChallenges('life-one');
  for (let id = 1; id <= 3; id++) recordChallengeMeal(state, meal(id, 'prawn'));
  advanceRunChallenges(state, swimming);
  return state;
}

test('challenges: actual safe meals count once per consumption even in the same frame, without requiring healing', () => {
  const state = createRunChallenges('life-one');
  recordChallengeMeal(state, meal(1, 'prawn'));
  recordChallengeMeal(state, meal(2, 'anchovy'));
  assert.deepEqual(advanceRunChallenges(state, swimming), []);
  recordChallengeMeal(state, meal(3, 'reef-fish'));
  assert.equal(state.safeMeals, 3);
  assert.deepEqual(advanceRunChallenges(state, swimming), ['first-meals', 'varied-diet']);
  assert.equal(state.bonusCoins, 16);
  for (let i = 0; i < 100; i++) assert.deepEqual(advanceRunChallenges(state, swimming), []);
  assert.equal(state.bonusCoins, 16, 'repeated simulation updates cannot grant the same prize twice');
});

test('challenges: toxic food, bait and invalid nutrition do not advance goals; species are deduplicated', () => {
  const state = createRunChallenges('life-one');
  recordChallengeMeal(state, meal(1, 'pufferfish', { toxic: true }));
  recordChallengeMeal(state, meal(2, undefined, { kind: 'bait' }));
  for (const growth of [0, -1, NaN, Infinity]) recordChallengeMeal(state, meal(3, 'prawn', { growth }));
  assert.equal(state.safeMeals, 0);
  assert.deepEqual(state.safeSpecies, []);
  recordChallengeMeal(state, meal(4, 'prawn'));
  recordChallengeMeal(state, meal(5, 'prawn'));
  recordChallengeMeal(state, meal(6));
  assert.equal(state.safeMeals, 3);
  assert.deepEqual(state.safeSpecies, ['prawn']);
  assert.deepEqual(advanceRunChallenges(state, swimming), ['first-meals']);
});

test('challenges: a deep visit before eating does not count; a prepared diver must return alive to shallow water', () => {
  const state = createRunChallenges('life-one');
  advanceRunChallenges(state, { alive: true, depth: 1800 });
  assert.equal(state.reachedTwilight, false);
  for (let id = 1; id <= 3; id++) recordChallengeMeal(state, meal(id, 'prawn'));
  advanceRunChallenges(state, swimming);
  assert.equal(challengeProgress(state, 'round-trip').current, 1);
  advanceRunChallenges(state, { alive: true, depth: 1199.9 });
  assert.equal(state.reachedTwilight, false);
  advanceRunChallenges(state, { alive: true, depth: 1200 });
  assert.equal(state.reachedTwilight, true);
  assert.equal(challengeProgress(state, 'round-trip').current, 2);
  assert.deepEqual(advanceRunChallenges(state, { alive: true, depth: 600.1 }), []);
  assert.deepEqual(advanceRunChallenges(state, { alive: false, depth: 260 }), []);
  assert.deepEqual(advanceRunChallenges(state, { alive: true, depth: 600 }), ['round-trip']);
  assert.equal(state.bonusCoins, 24);
  assert.deepEqual(challengeProgress(state, 'round-trip'), { current: 3, target: 3, detail: '已完成暮光帶往返' });
  assert.deepEqual(advanceRunChallenges(state, swimming), []);
});

test('challenges: being caught or airborne cannot record a dive, complete a return, or award meals', () => {
  const blocked: Partial<Player>[] = [
    { fishing: { hookId: 'hook', anchor: { x: 0, y: 0 }, tension: 0, strain: 0, phase: 'slack', phaseRemaining: 1, elapsed: 0 } },
    { netCapture: { netId: 'net', elapsed: 0 } },
    { seagullStruggle: { seagullId: 'gull', elapsed: 0, remaining: 1, progress: 0, struggling: false, exhausted: false } },
    { airborne: { velocity: { x: 0, y: 0 }, elapsed: 0, threatened: false } },
  ];
  for (const obstruction of blocked) {
    const state = createRunChallenges('life-one');
    for (let id = 1; id <= 3; id++) recordChallengeMeal(state, meal(id, 'prawn'));
    assert.deepEqual(advanceRunChallenges(state, { alive: true, depth: 1200, ...obstruction }), []);
    assert.equal(state.reachedTwilight, false);
    assert.equal(state.bonusCoins, 0);
    assert.deepEqual(advanceRunChallenges(state, { alive: true, depth: 1200 }), ['first-meals']);
    assert.equal(state.reachedTwilight, true);
    assert.deepEqual(advanceRunChallenges(state, { ...swimming, ...obstruction }), []);
    assert.equal(state.bonusCoins, 6);
    if (!obstruction.airborne) {
      assert.equal(state.reachedTwilight, false, 'capture interrupts an unfinished return swim');
      assert.deepEqual(advanceRunChallenges(state, swimming), [], 'release in shallow water cannot finish a journey by towing');
      advanceRunChallenges(state, { alive: true, depth: 1200 });
    }
    assert.deepEqual(advanceRunChallenges(state, swimming), ['round-trip']);
  }
});

test('challenges: capture never retracts a completed reward, and ordinary leaps preserve an unfinished journey', () => {
  const state = fedRun();
  advanceRunChallenges(state, { alive: true, depth: 1200 });
  assert.deepEqual(advanceRunChallenges(state, { alive: true, depth: -10, airborne: { velocity: { x: 0, y: 0 }, elapsed: 0, threatened: false } }), []);
  assert.equal(state.reachedTwilight, true, 'a voluntary leap is not capture');
  assert.deepEqual(advanceRunChallenges(state, swimming), ['round-trip']);
  assert.equal(state.bonusCoins, 24);
  advanceRunChallenges(state, { ...swimming, netCapture: { netId: 'late-net', elapsed: 0 } });
  assert.equal(state.reachedTwilight, true);
  assert.ok(state.completed.includes('round-trip'));
  assert.equal(state.bonusCoins, 24);
  assert.deepEqual(advanceRunChallenges(state, swimming), []);
});

test('challenges: absent, non-finite and airborne depths cannot complete the round trip', () => {
  const state = fedRun();
  for (const depth of [undefined, NaN, Infinity, -10]) advanceRunChallenges(state, { alive: true, depth });
  assert.equal(state.reachedTwilight, false);
  advanceRunChallenges(state, { alive: true, depth: 1200 });
  for (const depth of [undefined, NaN, Infinity, -10]) assert.deepEqual(advanceRunChallenges(state, { alive: true, depth }), []);
  assert.equal(state.bonusCoins, 6);
});

test('challenges: a new life and another player receive independent progress and fresh one-time rewards', () => {
  const oldLife = fedRun();
  advanceRunChallenges(oldLife, { alive: true, depth: 1200 });
  const newLife = createRunChallenges('life-two');
  const otherPlayer = createRunChallenges('other-player');
  for (const state of [newLife, otherPlayer]) {
    assert.deepEqual(advanceRunChallenges(state, swimming), []);
    assert.equal(state.safeMeals, 0);
    assert.equal(state.reachedTwilight, false);
    assert.deepEqual(state.safeSpecies, []);
    assert.deepEqual(state.completed, []);
    assert.equal(state.bonusCoins, 0);
  }
  recordChallengeMeal(newLife, meal(1, 'anchovy'));
  assert.deepEqual(oldLife.safeSpecies, ['prawn']);
  assert.deepEqual(otherPlayer.safeSpecies, []);
  assert.notEqual(oldLife.runId, newLife.runId);
});

test('challenges: progress remains bounded after further meals and all challenges award the declared total', () => {
  const state = createRunChallenges('life-one');
  for (let id = 1; id <= 10; id++) recordChallengeMeal(state, meal(id, `species-${id}`));
  assert.deepEqual(challengeProgress(state, 'first-meals'), { current: 3, target: 3, detail: '3 / 3 餐無毒戰利品' });
  assert.deepEqual(challengeProgress(state, 'varied-diet'), { current: 3, target: 3, detail: '3 / 3 種不同物種' });
  advanceRunChallenges(state, { alive: true, depth: 1200 });
  advanceRunChallenges(state, swimming);
  assert.equal(state.completed.length, CHALLENGES.length);
  assert.equal(state.bonusCoins, CHALLENGES.reduce((total, challenge) => total + challenge.rewardCoins, 0));
  assert.equal(state.bonusCoins, 34);
});
