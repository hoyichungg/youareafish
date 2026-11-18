import test from 'node:test';
import assert from 'node:assert/strict';
import { SwimControls } from '../src/swim-controls.ts';

const length = (value: { x: number; y: number; depth?: number }) => Math.hypot(value.x, value.y, value.depth ?? 0);
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`);

test('QA controls: W follows the head, S reverses without turning it, and A/D alone turn in place', () => {
  const controls = new SwimControls();
  controls.reset(Math.PI / 4, Math.PI / 6);
  controls.press('KeyW');
  const forward = controls.step(0.05);
  close(forward.x, forward.heading.x); close(forward.y, forward.heading.y); close(forward.dive ?? 0, forward.heading.depth);
  close(length(forward.heading), 1);
  controls.release('KeyW'); controls.press('KeyS');
  const backward = controls.step(0.05);
  assert.deepEqual(backward.heading, forward.heading);
  close(backward.x, -0.35 * forward.heading.x); close(backward.y, -0.35 * forward.heading.y); close(backward.dive ?? 0, -0.35 * forward.heading.depth);
  controls.release('KeyS'); controls.press('KeyD');
  const turning = controls.step(0.1);
  close(Math.hypot(turning.x, turning.y, turning.dive ?? 0), 0);
  assert.notDeepEqual(turning.heading, backward.heading);
  controls.release('KeyD'); controls.press('KeyA');
  const turnedBack = controls.step(0.1);
  close(turnedBack.heading.x, forward.heading.x); close(turnedBack.heading.y, forward.heading.y); close(turnedBack.heading.depth, forward.heading.depth);
});

test('QA controls: dragging changes only aim and subsequent forward or boost uses that same aim', () => {
  const controls = new SwimControls();
  controls.drag(100, -60);
  const aimed = controls.step(0.05);
  close(Math.hypot(aimed.x, aimed.y, aimed.dive ?? 0), 0);
  assert.ok(aimed.heading.y > 0 && aimed.heading.depth < 0);
  controls.press('KeyW');
  const forward = controls.step(0.05);
  assert.deepEqual(forward.heading, aimed.heading); close(forward.x, aimed.heading.x); close(forward.dive ?? 0, aimed.heading.depth);
  controls.release('KeyW'); controls.press('Space');
  const boosted = controls.step(0.05);
  assert.equal(boosted.boost, true); assert.deepEqual(boosted.heading, aimed.heading);
  close(boosted.x, aimed.heading.x); close(boosted.y, aimed.heading.y); close(boosted.dive ?? 0, aimed.heading.depth);
});

test('QA controls: opposing forward/reverse keys brake even when the boost key or touch boost is held', () => {
  for (const boostOverride of [false, true]) {
    const controls = new SwimControls();
    controls.press('KeyW'); controls.press('KeyS'); controls.press('ShiftLeft');
    const braking = controls.step(0.05, boostOverride);
    close(Math.hypot(braking.x, braking.y, braking.dive ?? 0), 0);
    close(length(braking.heading), 1);
  }
});

test('QA controls: steering is stable across frame rates and pitch cannot exceed sixty degrees', () => {
  const slow = new SwimControls(), fast = new SwimControls();
  slow.press('KeyD'); fast.press('KeyD');
  for (let i = 0; i < 20; i++) slow.step(0.05);
  for (let i = 0; i < 60; i++) fast.step(1 / 60);
  const a = slow.step(0), b = fast.step(0);
  close(a.heading.x, b.heading.x); close(a.heading.y, b.heading.y);
  for (const drag of [-100000, 100000]) {
    slow.drag(0, drag);
    const limited = slow.step(0);
    close(Math.abs(limited.heading.depth), Math.sin(Math.PI / 3));
    close(length(limited.heading), 1);
    close(Math.hypot(limited.x, limited.y, limited.dive ?? 0), 0);
  }
});

test('QA controls: touch release and resetting on focus loss stop movement and discard held controls', () => {
  const controls = new SwimControls();
  controls.setTouch(0.5, -0.5, true);
  const touch = controls.step(0.1);
  assert.ok(Math.hypot(touch.x, touch.y, touch.dive ?? 0) > 0);
  controls.setTouch(0, 0, false);
  const released = controls.step(0.05);
  close(Math.hypot(released.x, released.y, released.dive ?? 0), 0);
  controls.press('KeyW'); controls.press('KeyD'); controls.press('Space'); controls.setTouch(1, 1, true);
  controls.reset(Math.PI / 2, 0);
  const reset = controls.step(0.1);
  close(Math.hypot(reset.x, reset.y, reset.dive ?? 0), 0);
  assert.equal(reset.boost, false); close(reset.heading.x, 0); close(reset.heading.y, 1); close(reset.heading.depth, 0);
});

test('QA raw controls: F and the touch attack button produce bite intent without movement before hunt assistance, and reset clears pending attacks', () => {
  for (const key of ['KeyF', 'TouchBite']) {
    const controls = new SwimControls(); controls.press(key);
    const attack = controls.step(0.05);
    assert.equal(attack.bite, true); close(Math.hypot(attack.x, attack.y, attack.dive ?? 0), 0);
    controls.release(key); assert.equal(controls.step(0.05).bite, false);
    controls.press(key); controls.beginMouse(10, 10); controls.endMouse(); controls.reset();
    assert.equal(controls.step(0.05).bite, false);
  }
});

test('QA controls: short clicks pulse once while dragging, cancellation and long presses never become accidental bites', () => {
  const clicked = new SwimControls(); clicked.beginMouse(100, 100); clicked.step(0.1); clicked.endMouse();
  assert.equal(clicked.step(0.05).bite, true);
  for (let i = 0; i < 8; i++) clicked.step(0.05);
  assert.equal(clicked.step(0.05).bite, false);
  for (const mode of ['drag', 'cancel', 'long'] as const) {
    const controls = new SwimControls(); controls.beginMouse(100, 100);
    if (mode === 'drag') { controls.moveMouse(120, 90); controls.moveMouse(100, 100); }
    if (mode === 'long') for (let i = 0; i < 10; i++) controls.step(0.05);
    controls.endMouse(mode === 'cancel');
    assert.equal(controls.step(0.05).bite, false, `${mode} must not become a short click`);
  }
});
