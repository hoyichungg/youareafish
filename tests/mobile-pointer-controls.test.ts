import test from 'node:test';
import assert from 'node:assert/strict';
import { MobileControls } from '../src/mobile-controls.ts';

type Pointer = { pointerId: number; clientX: number; clientY: number; button: number; defaultPrevented: boolean; preventDefault(): void };

class ElementFixture {
  readonly listeners = new Map<string, Set<(event: Pointer) => void>>();
  readonly captures = new Set<number>();
  readonly classes = new Set<string>();
  readonly style = { transform: '' };
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
  };
  failCapture = false;
  addEventListener(type: string, listener: (event: Pointer) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: Pointer) => void): void { this.listeners.get(type)?.delete(listener); }
  getBoundingClientRect() { return { left: 10, top: 20, width: 100, height: 100 }; }
  setPointerCapture(id: number): void { if (this.failCapture) throw new Error('detached'); this.captures.add(id); }
  hasPointerCapture(id: number): boolean { return this.captures.has(id); }
  releasePointerCapture(id: number): void {
    this.captures.delete(id);
    // Exercise real browser ordering, where release can notify lost capture immediately.
    this.dispatch('lostpointercapture', id);
  }
  dispatch(type: string, pointerId: number, clientX = 60, clientY = 70, button = 0): Pointer {
    const event: Pointer = { pointerId, clientX, clientY, button, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const callback of this.listeners.get(type) ?? []) callback(event);
    return event;
  }
  element(): HTMLElement { return this as unknown as HTMLElement; }
}

function fixture() {
  const stick = new ElementFixture(), knob = new ElementFixture(), boostA = new ElementFixture(), boostB = new ElementFixture();
  let enabled = true, steering: [number, number, boolean] = [0, 0, false], boosting = false, manualCount = 0;
  const stops: { steering: [number, number, boolean]; boosting: boolean }[] = [];
  const boosts: boolean[] = [], actions: string[] = [];
  const controls = new MobileControls({ stick: stick.element(), knob: knob.element(), boostButtons: [boostA.element(), boostB.element()] }, {
    enabled: () => enabled,
    steer: (x, y, active) => { steering = [x, y, active]; actions.push('steer'); },
    manual: () => { manualCount++; actions.push('manual'); },
    boost: active => { boosting = active; boosts.push(active); },
    stop: () => stops.push({ steering: [...steering], boosting }),
  });
  return { controls, stick, knob, boostA, boostB, stops, boosts, actions,
    state: () => ({ steering, boosting, manualCount }),
    enable: (value: boolean) => { enabled = value; },
  };
}

test('fixed joystick uses its center and a radial bound; center jitter never takes over a hunt', () => {
  const f = fixture();
  assert.equal(f.stick.dispatch('pointerdown', 1, 62, 71).defaultPrevented, true);
  assert.deepEqual(f.state().steering, [0, 0, true]);
  assert.equal(f.state().manualCount, 0);
  f.stick.dispatch('pointermove', 1, 200, -100);
  const [x, y] = f.state().steering;
  assert.ok(x > 0 && y < 0);
  assert.ok(Math.abs(Math.hypot(x, y) - 1) < 1e-12);
  assert.deepEqual(f.actions.slice(-2), ['manual', 'steer'], 'cancel the previous assistance before applying manual direction');
  f.stick.dispatch('pointerup', 1);
  assert.deepEqual(f.state().steering, [0, 0, false]);
  assert.deepEqual(f.stops, [{ steering: [0, 0, false], boosting: false }]);
  assert.equal(f.knob.style.transform, 'translate(0px, 0px)');
});

test('a second finger cannot replace a held joystick, and unrelated releases leave it moving', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  const before = f.state().steering;
  f.stick.dispatch('pointerdown', 2, 96, 70);
  f.stick.dispatch('pointermove', 2, 24, 70);
  f.stick.dispatch('pointerup', 2);
  f.stick.dispatch('pointercancel', 2);
  assert.deepEqual(f.state().steering, before);
  assert.deepEqual([...f.stick.captures], [1]);
  assert.equal(f.stops.length, 0);
  f.stick.dispatch('pointermove', 1, 96, 70);
  assert.deepEqual(f.state().steering, [1, 0, true]);
});

test('diagonal thumb jitter inside both axis dead zones never cancels pursuit', () => {
  const f = fixture();
  // Each axis is .12 of the radius, although their radial length exceeds .16.
  f.stick.dispatch('pointerdown', 1, 64.32, 74.32);
  assert.deepEqual(f.state().steering, [0, 0, true]);
  assert.equal(f.state().manualCount, 0);
  for (const [x, y] of [[55.68, 74.32], [64.32, 65.68], [55.68, 65.68]]) {
    f.stick.dispatch('pointermove', 1, x, y);
    assert.deepEqual(f.state().steering, [0, 0, true]);
    assert.equal(f.state().manualCount, 0);
  }
});

test('returning a suspended thumb into the center dead zone does not take back pursuit', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.controls.suspendSteering();
  const manualCount = f.state().manualCount;
  // More than 10px from the suspended position, but neither axis now requests movement.
  f.stick.dispatch('pointermove', 1, 64.32, 74.32);
  assert.deepEqual(f.state().steering, [0, 0, true]);
  assert.equal(f.state().manualCount, manualCount);
  f.stick.dispatch('pointermove', 1, 66, 70);
  assert.equal(f.state().manualCount, manualCount + 1);
  assert.ok(f.state().steering[0] > .16);
});

test('tapping hunt suspends a resting thumb until a deliberate movement resumes steering', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.controls.suspendSteering();
  const manualCount = f.state().manualCount;
  assert.deepEqual(f.state().steering, [0, 0, false]);
  f.stick.dispatch('pointermove', 1, 63, 35);
  f.stick.dispatch('pointermove', 1, 68, 34);
  assert.equal(f.state().manualCount, manualCount);
  assert.deepEqual(f.state().steering, [0, 0, false]);
  f.stick.dispatch('pointermove', 1, 72, 34);
  assert.equal(f.state().manualCount, manualCount + 1);
  assert.equal(f.state().steering[2], true);
  assert.ok(f.state().steering[0] > 0 && f.state().steering[1] < 0);
});

test('stick and boost fingers are independent and each release sends the remaining state', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.boostA.dispatch('pointerdown', 2);
  f.stick.dispatch('pointerup', 1);
  assert.equal(f.state().boosting, true);
  assert.deepEqual(f.stops.at(-1), { steering: [0, 0, false], boosting: true });
  f.boostA.dispatch('pointerup', 2);
  assert.deepEqual(f.stops.at(-1), { steering: [0, 0, false], boosting: false });

  f.stick.dispatch('pointerdown', 3, 60, 34);
  f.boostA.dispatch('pointerdown', 4);
  f.boostA.dispatch('pointerup', 4);
  assert.deepEqual(f.state().steering, [0, -1, true]);
  assert.deepEqual(f.stops.at(-1), { steering: [0, -1, true], boosting: false });
});

test('different boost sources remain held until their own final finger releases', () => {
  const f = fixture();
  f.boostA.dispatch('pointerdown', 1);
  f.boostA.dispatch('pointerdown', 2);
  f.boostB.dispatch('pointerdown', 3);
  f.boostA.dispatch('pointerup', 2);
  assert.equal(f.state().boosting, true);
  f.boostA.dispatch('pointerup', 1);
  assert.equal(f.state().boosting, true);
  assert.deepEqual(f.boosts, [true]);
  assert.equal(f.boostB.classes.has('held'), true);
  f.boostB.dispatch('pointercancel', 3);
  assert.equal(f.state().boosting, false);
  assert.deepEqual(f.boosts, [true, false]);
  assert.equal(f.boostB.classes.has('held'), false);
});

test('one pointer cannot hold two roles; lost capture clears only its owner', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.boostA.dispatch('pointerdown', 1);
  assert.equal(f.state().boosting, false);
  f.boostA.dispatch('pointerdown', 2);
  f.boostB.dispatch('pointerdown', 2);
  assert.equal(f.boostB.captures.size, 0);
  f.stick.dispatch('lostpointercapture', 1);
  assert.deepEqual(f.state().steering, [0, 0, false]);
  assert.equal(f.state().boosting, true);
  assert.equal(f.stops.length, 1);
});

test('reset clears ownership before capture callbacks and leaves no stale motion or held buttons', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.boostA.dispatch('pointerdown', 2);
  f.boostB.dispatch('pointerdown', 3);
  f.controls.reset();
  assert.deepEqual(f.state().steering, [0, 0, false]);
  assert.equal(f.state().boosting, false);
  assert.equal(f.stops.length, 1, 'lostpointercapture from reset must not produce duplicate stop callbacks');
  for (const element of [f.stick, f.boostA, f.boostB]) {
    assert.equal(element.captures.size, 0);
    assert.equal(element.classes.has('held'), false);
  }
  f.stick.dispatch('pointermove', 1, 96, 70);
  f.boostA.dispatch('pointerup', 2);
  assert.deepEqual(f.state().steering, [0, 0, false]);
  assert.equal(f.stops.length, 1);
});

test('disabled controls, invalid input, secondary clicks and capture failure never latch movement', () => {
  const f = fixture();
  f.enable(false);
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.boostA.dispatch('pointerdown', 2);
  f.enable(true);
  f.stick.dispatch('pointerdown', 3, NaN, 34);
  f.stick.dispatch('pointerdown', 4, 60, 34, 2);
  f.boostA.dispatch('pointerdown', 5, 60, 70, 2);
  f.stick.failCapture = true;
  f.boostA.failCapture = true;
  f.stick.dispatch('pointerdown', 6, 60, 34);
  f.boostA.dispatch('pointerdown', 7);
  assert.deepEqual(f.state(), { steering: [0, 0, false], boosting: false, manualCount: 0 });
  assert.equal(f.stick.classes.size, 0);
  assert.equal(f.boostA.classes.size, 0);
});

test('becoming disabled during a drag stops all controls and destroy removes every listener', () => {
  const f = fixture();
  f.stick.dispatch('pointerdown', 1, 60, 34);
  f.boostA.dispatch('pointerdown', 2);
  f.enable(false);
  f.stick.dispatch('pointermove', 1, 80, 34);
  assert.deepEqual(f.state().steering, [0, 0, false]);
  assert.equal(f.state().boosting, false);
  f.controls.destroy();
  f.enable(true);
  const before = f.state();
  f.stick.dispatch('pointerdown', 3, 60, 34);
  f.boostA.dispatch('pointerdown', 4);
  assert.deepEqual(f.state(), before);
  for (const element of [f.stick, f.boostA, f.boostB]) {
    assert.ok([...element.listeners.values()].every(listeners => listeners.size === 0));
  }
});
