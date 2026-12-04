import type { InputState, Player } from '../shared/types';

/** Preserve a quick click for several input packets, without holding the skill forever. */
export class KaijuControls {
  private atomicPulse = 0;

  requestAtomic(player: Player, serverTime: number): boolean {
    if (!player.alive || !player.kaiju || serverTime < player.kaiju.atomicReadyAt || this.atomicPulse > 0) return false;
    this.atomicPulse = .25;
    return true;
  }

  apply(input: InputState, player: Player, dt: number, stale = false): InputState {
    if (stale || !player.alive || !player.kaiju) this.reset();
    const atomicBreath = this.atomicPulse > 0;
    this.atomicPulse = Math.max(0, this.atomicPulse - Math.max(0, Math.min(.1, Number.isFinite(dt) ? dt : 0)));
    return { ...input, atomicBreath };
  }

  reset(): void { this.atomicPulse = 0; }
}
