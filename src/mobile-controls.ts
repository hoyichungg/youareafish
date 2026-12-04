export type MobileControlElements = {
  stick: HTMLElement;
  knob: HTMLElement;
  boostButtons: HTMLElement[];
};

export type MobileControlCallbacks = {
  enabled: () => boolean;
  steer: (horizontal: number, vertical: number, active: boolean) => void;
  manual: () => void;
  boost: (active: boolean) => void;
  /** Called after a release has updated all input state, so a stop packet can be sent. */
  stop: () => void;
};

type StickPointer = {
  id: number;
  x: number;
  y: number;
  centerX: number;
  centerY: number;
  radius: number;
  suspendedAt?: { x: number; y: number };
};

const DEAD_ZONE = .16;
const RESUME_DISTANCE = 10;
const finitePointer = (event: PointerEvent): boolean =>
  Number.isFinite(event.pointerId) && Number.isFinite(event.clientX) && Number.isFinite(event.clientY);

/** Owns each finger independently; steering never steals an action button's pointer. */
export class MobileControls {
  private pointer: StickPointer | null = null;
  private readonly boostOwners = new Map<HTMLElement, number>();
  private readonly cleanups: (() => void)[] = [];
  private destroyed = false;

  constructor(private readonly elements: MobileControlElements, private readonly callbacks: MobileControlCallbacks) {
    this.listen(elements.stick, 'pointerdown', this.beginStick);
    this.listen(elements.stick, 'pointermove', this.moveStick);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.listen(elements.stick, type, this.endStick);
    }
    for (const button of new Set(elements.boostButtons)) {
      this.listen(button, 'pointerdown', event => this.beginBoost(button, event));
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        this.listen(button, type, event => this.endBoost(button, event));
      }
    }
    this.centerKnob();
  }

  /** Let a tapped hunt take over without jitter from a thumb still resting on the stick. */
  suspendSteering(): void {
    if (this.pointer) this.pointer.suspendedAt = { x: this.pointer.x, y: this.pointer.y };
    this.centerKnob();
    this.callbacks.steer(0, 0, false);
  }

  reset(): void {
    const pointer = this.pointer;
    const boostOwners = [...this.boostOwners];
    // Clear ownership before releasing capture: lostpointercapture may fire synchronously.
    this.pointer = null;
    this.boostOwners.clear();
    this.centerKnob();
    this.elements.stick.classList.remove('held');
    for (const button of this.elements.boostButtons) button.classList.remove('held');
    this.callbacks.steer(0, 0, false);
    this.callbacks.boost(false);
    if (pointer) this.release(this.elements.stick, pointer.id);
    for (const [button, id] of boostOwners) this.release(button, id);
    this.callbacks.stop();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.reset();
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
  }

  private listen(element: HTMLElement, type: string, listener: (event: PointerEvent) => void): void {
    element.addEventListener(type, listener as EventListener, { passive: false });
    this.cleanups.push(() => element.removeEventListener(type, listener as EventListener));
  }

  private ownsPointer(id: number): boolean {
    return this.pointer?.id === id || [...this.boostOwners.values()].includes(id);
  }

  private readonly beginStick = (event: PointerEvent): void => {
    if (this.destroyed || !this.callbacks.enabled() || event.button !== 0 || this.pointer || !finitePointer(event) || this.ownsPointer(event.pointerId)) return;
    const bounds = this.elements.stick.getBoundingClientRect();
    if (![bounds.left, bounds.top, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return;
    event.preventDefault();
    const pointer: StickPointer = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      centerX: bounds.left + bounds.width / 2, centerY: bounds.top + bounds.height / 2,
      radius: Math.max(1, Math.min(bounds.width, bounds.height) * .36),
    };
    this.pointer = pointer;
    if (!this.capture(this.elements.stick, event.pointerId)) { this.pointer = null; return; }
    this.elements.stick.classList.add('held');
    this.applyStick(pointer);
  };

  private readonly moveStick = (event: PointerEvent): void => {
    const pointer = this.pointer;
    if (!pointer || pointer.id !== event.pointerId || !finitePointer(event)) return;
    event.preventDefault();
    if (!this.callbacks.enabled()) { this.reset(); return; }
    pointer.x = event.clientX; pointer.y = event.clientY;
    if (pointer.suspendedAt) {
      if (Math.hypot(pointer.x - pointer.suspendedAt.x, pointer.y - pointer.suspendedAt.y) <= RESUME_DISTANCE) return;
      pointer.suspendedAt = undefined;
    }
    this.applyStick(pointer);
  };

  private applyStick(pointer: StickPointer): void {
    const rawX = (pointer.x - pointer.centerX) / pointer.radius;
    const rawY = (pointer.y - pointer.centerY) / pointer.radius;
    const magnitude = Math.hypot(rawX, rawY);
    const scale = Math.max(1, magnitude);
    const x = rawX / scale, y = rawY / scale;
    // Match SwimControls' per-axis dead zone: diagonal jitter must not cancel a hunt
    // when neither axis would actually turn or propel the fish.
    const activeSteer = Math.abs(x) > DEAD_ZONE || Math.abs(y) > DEAD_ZONE;
    this.elements.knob.style.transform = `translate(${x * pointer.radius}px, ${y * pointer.radius}px)`;
    if (activeSteer) this.callbacks.manual();
    this.callbacks.steer(activeSteer ? x : 0, activeSteer ? y : 0, true);
  }

  private readonly endStick = (event: PointerEvent): void => {
    if (!this.pointer || this.pointer.id !== event.pointerId) return;
    event.preventDefault();
    const id = this.pointer.id;
    this.pointer = null;
    this.centerKnob();
    this.elements.stick.classList.remove('held');
    this.callbacks.steer(0, 0, false);
    this.release(this.elements.stick, id);
    this.callbacks.stop();
  };

  private beginBoost(button: HTMLElement, event: PointerEvent): void {
    if (this.destroyed || !this.callbacks.enabled() || event.button !== 0 || !finitePointer(event) || this.boostOwners.has(button) || this.ownsPointer(event.pointerId)) return;
    event.preventDefault();
    const alreadyBoosting = this.boostOwners.size > 0;
    this.boostOwners.set(button, event.pointerId);
    if (!this.capture(button, event.pointerId)) { this.boostOwners.delete(button); return; }
    button.classList.add('held');
    if (!alreadyBoosting) this.callbacks.boost(true);
  }

  private endBoost(button: HTMLElement, event: PointerEvent): void {
    if (this.boostOwners.get(button) !== event.pointerId) return;
    event.preventDefault();
    this.boostOwners.delete(button);
    button.classList.remove('held');
    this.release(button, event.pointerId);
    if (this.boostOwners.size === 0) this.callbacks.boost(false);
    this.callbacks.stop();
  }

  private centerKnob(): void { this.elements.knob.style.transform = 'translate(0px, 0px)'; }
  private capture(element: HTMLElement, id: number): boolean {
    try { element.setPointerCapture(id); return true; }
    catch { return false; }
  }
  private release(element: HTMLElement, id: number): void {
    try { if (element.hasPointerCapture(id)) element.releasePointerCapture(id); }
    catch { /* A detached element may have already lost its capture. */ }
  }
}
