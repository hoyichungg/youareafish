import type { InputState, Vec } from '../shared/types';

const TURN_SPEED = 1.8;
const DRAG_SENSITIVITY = .0045;
const PITCH_LIMIT = Math.PI / 3;
const JOYSTICK_DEADZONE = .16;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const joystickAxis = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  const amount = Math.abs(clamp(value, -1, 1));
  return amount <= JOYSTICK_DEADZONE ? 0 : Math.sign(value) * (amount - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
};
export type SwimInput = InputState & { heading: { x: number; y: number; depth: number } };
export type HuntIntent = { held: boolean; heldSeconds: number; cancelled: boolean };
const MANUAL_HUNT_KEYS = ['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];

/** Player-owned heading, independent of camera interpolation and server snapshot latency. */
export class SwimControls {
  private readonly keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private touch = { x: 0, y: 0, active: false };
  private joystick = { x: 0, y: 0, active: false };
  private bitePulse = 0;
  private unsentBite = false;
  private huntHeldSeconds = 0;
  private huntCancelled = false;
  private mouse: { x: number; y: number; startX: number; startY: number; dragged: boolean; elapsed: number } | null = null;

  press(code: string): void {
    if((code==='KeyF'||code==='TouchBite')&&!this.keys.has(code)) {
      this.unsentBite=true;
      if(!this.holdingBite()) {this.huntHeldSeconds=0;this.huntCancelled=false;}
    }
    this.keys.add(code);
    if(this.holdingBite()&&this.manualHuntInput())this.huntCancelled=true;
  }
  release(code: string): void {
    this.keys.delete(code);
    if(!this.holdingBite()) {this.huntHeldSeconds=0;this.huntCancelled=false;}
  }
  /** Cancel an action without turning an unsent press into a short-tap bite. */
  clearBite(code = 'TouchBite'): void {
    this.release(code);
    this.unsentBite = false;
    this.bitePulse = 0;
  }
  getHuntIntent(): HuntIntent {return {held:this.holdingBite(),heldSeconds:this.huntHeldSeconds,cancelled:this.huntCancelled};}
  cancelHunt(): void {if(this.holdingBite())this.huntCancelled=true;}
  enterAirborne(angle:number,pitch:number):void {
    const held=['KeyF','TouchBite'].filter(key=>this.keys.has(key));
    const heldSeconds=this.huntHeldSeconds;
    this.reset(angle,pitch);
    for(const key of held)this.press(key);
    if(held.length)this.huntHeldSeconds=heldSeconds;
    this.cancelHunt();
  }
  adoptHeading(heading: Vec): void {
    const scale=Math.max(Math.abs(heading.x),Math.abs(heading.y),Math.abs(heading.depth??0));
    if(!Number.isFinite(scale)||scale<=1e-8)return;
    const x=heading.x/scale,y=heading.y/scale,depth=(heading.depth??0)/scale,horizontal=Math.hypot(x,y);
    if(horizontal>1e-8)this.yaw=Math.atan2(y,x);
    this.pitch=clamp(-Math.atan2(depth,horizontal),-PITCH_LIMIT,PITCH_LIMIT);
  }
  reset(angle = 0, pitch = 0): void {
    this.keys.clear(); this.touch = { x: 0, y: 0, active: false };
    this.joystick = { x: 0, y: 0, active: false };
    this.bitePulse = 0; this.unsentBite = false; this.mouse = null;
    this.huntHeldSeconds=0;this.huntCancelled=false;
    this.yaw = Number.isFinite(angle) ? angle : 0;
    this.pitch = clamp(Number.isFinite(pitch) ? pitch : 0, -PITCH_LIMIT, PITCH_LIMIT);
  }
  drag(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if(dx!==0||dy!==0)this.cancelHunt();
    this.yaw += dx * DRAG_SENSITIVITY;
    this.pitch = clamp(this.pitch - dy * DRAG_SENSITIVITY, -PITCH_LIMIT, PITCH_LIMIT);
    this.wrapYaw();
  }
  setTouch(horizontal: number, vertical: number, active = true): void {
    this.touch = { x: Number.isFinite(horizontal) ? clamp(horizontal, -1, 1) : 0, y: Number.isFinite(vertical) ? clamp(vertical, -1, 1) : 0, active };
    if(active&&Math.hypot(this.touch.x,this.touch.y)>.12)this.cancelHunt();
  }
  /** Fixed mobile stick: left/right turns; up swims forward; down reverses slowly. */
  setJoystick(horizontal: number, vertical: number, active = true): void {
    this.joystick = { x: joystickAxis(horizontal), y: joystickAxis(vertical), active };
    if (active && (this.joystick.x !== 0 || this.joystick.y !== 0)) this.cancelHunt();
  }
  beginMouse(x: number, y: number): void { this.mouse = { x, y, startX: x, startY: y, dragged: false, elapsed: 0 }; }
  moveMouse(x: number, y: number): void {
    const mouse = this.mouse;
    if (!mouse || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const wasDragged = mouse.dragged;
    mouse.dragged ||= Math.hypot(x - mouse.startX, y - mouse.startY) > 6;
    if (mouse.dragged) this.drag(x - (wasDragged ? mouse.x : mouse.startX), y - (wasDragged ? mouse.y : mouse.startY));
    mouse.x = x; mouse.y = y;
  }
  endMouse(cancelled = false): void {
    if (!cancelled && this.mouse && !this.mouse.dragged && this.mouse.elapsed <= .35) this.bitePulse = .25;
    this.mouse = null;
  }
  step(dtSeconds: number, boostOverride = false): SwimInput {
    const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0, 0, .1);
    if (this.mouse) this.mouse.elapsed += dt;
    const holdingBite=this.holdingBite();
    if(holdingBite) {this.huntHeldSeconds+=dt;if(this.manualHuntInput())this.huntCancelled=true;}
    // A quick tap can begin and end between 20 Hz sends. Preserve that action long enough to reach a server tick.
    if(this.unsentBite&&!holdingBite)this.bitePulse=Math.max(this.bitePulse,.25);
    this.unsentBite=false;
    const bite = holdingBite || this.bitePulse > .000001;
    this.bitePulse = Math.max(0, this.bitePulse - dt);
    const forward = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const backward = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const turn = Number(this.keys.has('KeyD') || this.keys.has('ArrowRight')) - Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft'));
    const joystick = this.joystick.active ? this.joystick : { x: 0, y: 0 };
    this.yaw += (turn + joystick.x) * TURN_SPEED * dt;
    const touchLength = this.touch.active ? Math.hypot(this.touch.x, this.touch.y) : 0;
    if (touchLength > .12) {
      this.yaw += this.touch.x * TURN_SPEED * dt;
      this.pitch = clamp(this.pitch - this.touch.y * 1.25 * dt, -PITCH_LIMIT, PITCH_LIMIT);
    }
    this.wrapYaw();
    const boost = boostOverride || this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const heading = { x: Math.cos(this.yaw) * Math.cos(this.pitch), y: Math.sin(this.yaw) * Math.cos(this.pitch), depth: -Math.sin(this.pitch) };
    const braking = forward && backward;
    const joystickThrottle = joystick.y < 0 ? -joystick.y : -.35 * joystick.y;
    const speed = braking ? 0 : forward ? 1 : backward ? -.35 : joystickThrottle !== 0 ? joystickThrottle : touchLength > .12 ? Math.min(1, touchLength) : boost ? 1 : 0;
    return { x: heading.x * speed, y: heading.y * speed, dive: heading.depth * speed, boost: boost && !braking, bite, heading };
  }
  private wrapYaw(): void { this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)); }
  private holdingBite(): boolean {return this.keys.has('KeyF')||this.keys.has('TouchBite');}
  private manualHuntInput(): boolean {return MANUAL_HUNT_KEYS.some(code=>this.keys.has(code))||(this.touch.active&&Math.hypot(this.touch.x,this.touch.y)>.12)||(this.joystick.active&&(this.joystick.x!==0||this.joystick.y!==0));}
}
