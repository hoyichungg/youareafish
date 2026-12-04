import test from 'node:test';
import assert from 'node:assert/strict';
import { SwimControls, type SwimInput } from '../src/swim-controls.ts';

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`);
const speed = (input: SwimInput) => Math.hypot(input.x, input.y, input.dive ?? 0);
const headingSpeed = (input: SwimInput) => input.x * input.heading.x + input.y * input.heading.y + (input.dive ?? 0) * input.heading.depth;

test('mobile stick: pushing forward follows the chosen head without accumulating pitch', () => {
  const controls = new SwimControls();
  controls.reset(Math.PI / 4, .2);
  const aimed = controls.step(0).heading;
  controls.setJoystick(0, -1);
  for (let i = 0; i < 100; i++) {
    const input = controls.step(.05);
    assert.deepEqual(input.heading, aimed);
    close(headingSpeed(input), 1);
  }
  controls.setJoystick(0, 0, false);
  const stopped = controls.step(.05);
  close(speed(stopped), 0);
  assert.deepEqual(stopped.heading, aimed);
});

test('mobile stick: sideways turns in place and diagonals combine steering with forward thrust', () => {
  const controls = new SwimControls();
  controls.reset(0, -.25);
  controls.setJoystick(1, 0);
  for (let i = 0; i < 10; i++) {
    const input = controls.step(.05);
    close(speed(input), 0);
    close(input.heading.depth, Math.sin(.25));
  }
  const turned = controls.step(0);
  assert.ok(turned.heading.y > 0);
  controls.setJoystick(-1, -1);
  for (let i = 0; i < 10; i++) close(headingSpeed(controls.step(.05)), 1);
  const returned = controls.step(0);
  close(returned.heading.y, 0);
  close(returned.heading.depth, Math.sin(.25));
});

test('mobile stick: backward motion is slower and keeps the facing direction', () => {
  const controls = new SwimControls();
  controls.reset(-.4, .3);
  const aimed = controls.step(0).heading;
  controls.setJoystick(0, 1);
  const backward = controls.step(.1);
  close(headingSpeed(backward), -.35);
  assert.deepEqual(backward.heading, aimed);
  controls.setJoystick(0, .58);
  close(headingSpeed(controls.step(.1)), -.175);
  controls.setJoystick(0, -.58);
  close(headingSpeed(controls.step(.1)), .5);
});

test('mobile stick: center deadzone cannot move, turn, or cancel an active hunt', () => {
  const controls = new SwimControls();
  controls.press('TouchBite');
  const aimed = controls.step(0).heading;
  for (const [x, y] of [[0, 0], [.16, -.16], [-.1, .1], [NaN, Infinity]]) {
    controls.setJoystick(x, y);
    for (let i = 0; i < 3; i++) {
      const input = controls.step(.05);
      close(speed(input), 0);
      assert.deepEqual(input.heading, aimed);
      assert.equal(controls.getHuntIntent().cancelled, false);
    }
  }
  controls.setJoystick(0, -.16001);
  const edge = controls.step(.05);
  assert.ok(speed(edge) > 0 && speed(edge) < .001, 'leaving the deadzone must not jump to a large throttle');
  assert.equal(controls.getHuntIntent().cancelled, true);
});

test('mobile stick: input bounds and turn speed stay stable across network frame rates', () => {
  const slow = new SwimControls(), fast = new SwimControls(), clamped = new SwimControls();
  slow.setJoystick(1, -1); fast.setJoystick(1, -1); clamped.setJoystick(100, -100);
  for (let i = 0; i < 20; i++) slow.step(.05);
  for (let i = 0; i < 60; i++) fast.step(1 / 60);
  for (let i = 0; i < 20; i++) clamped.step(.05);
  const a = slow.step(0), b = fast.step(0), c = clamped.step(0);
  close(a.heading.x, b.heading.x); close(a.heading.y, b.heading.y);
  assert.deepEqual(a, c);
  close(speed(a), 1);
  close(a.heading.depth, 0);
});

test('mobile stick: deactivation, reset, and airborne transitions clear manual thrust', () => {
  const controls = new SwimControls();
  controls.setJoystick(1, -1);
  controls.setJoystick(1, -1, false);
  const idle = controls.step(.1);
  close(speed(idle), 0); close(idle.heading.y, 0);
  controls.setJoystick(1, -1); controls.press('TouchBite');
  controls.reset(.7, -.1);
  const reset = controls.step(.1);
  close(speed(reset), 0); assert.equal(reset.bite, false);
  close(reset.heading.y, Math.sin(.7) * Math.cos(.1));
  controls.setJoystick(-1, -1); controls.press('TouchBite'); controls.step(.1);
  controls.enterAirborne(.3, .4);
  const air = controls.step(.05);
  close(speed(air), 0);
  close(air.heading.y, Math.sin(.3) * Math.cos(.4));
  assert.equal(air.bite, true);
  assert.equal(controls.getHuntIntent().cancelled, true);
  controls.clearBite();
  assert.equal(controls.step(0).bite, false);
});

test('mobile stick: a fresh handoff permits pursuit and later manual steering cancels it', () => {
  const controls = new SwimControls();
  controls.setJoystick(.4, -.7);
  controls.setJoystick(0, 0, false);
  controls.press('TouchBite');
  for (let i = 0; i < 4; i++) controls.step(.05);
  assert.equal(controls.getHuntIntent().cancelled, false);
  controls.setJoystick(.5, 0);
  assert.equal(controls.getHuntIntent().cancelled, true);
  controls.clearBite(); controls.setJoystick(0, 0, false);
  controls.press('TouchBite'); controls.step(.05);
  assert.deepEqual(controls.getHuntIntent(), { held: true, heldSeconds: .05, cancelled: false });
});

test('mobile bite cancellation: unsent presses and existing pulses never produce a late bite', () => {
  for (const alreadyPulsing of [false, true]) {
    const controls = new SwimControls();
    controls.press('TouchBite');
    if (alreadyPulsing) {
      controls.release('TouchBite');
      assert.equal(controls.step(.05).bite, true);
    }
    controls.clearBite();
    for (let i = 0; i < 8; i++) {
      const input = controls.step(.05);
      assert.equal(input.bite, false);
      close(speed(input), 0);
    }
    assert.deepEqual(controls.getHuntIntent(), { held: false, heldSeconds: 0, cancelled: false });
  }
});

test('mobile bite cancellation preserves a held keyboard attack and keyboard movement rules', () => {
  const controls = new SwimControls();
  controls.press('KeyF'); controls.step(.1); controls.press('TouchBite');
  controls.clearBite();
  assert.equal(controls.step(.05).bite, true);
  assert.equal(controls.getHuntIntent().held, true);
  close(controls.getHuntIntent().heldSeconds, .15);
  controls.release('KeyF'); assert.equal(controls.step(.05).bite, false);
  controls.press('KeyW'); controls.press('KeyD');
  const moving = controls.step(.1);
  close(headingSpeed(moving), 1);
  assert.ok(moving.heading.y > 0);
  controls.press('KeyS'); controls.press('Space');
  const braking = controls.step(.1, true);
  close(speed(braking), 0); assert.equal(braking.boost, false);
});
