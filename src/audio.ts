export class OceanAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  enabled = false;
  async toggle(): Promise<boolean> {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain(); this.master.gain.value = 0.12; this.master.connect(this.context.destination);
    }
    await this.context.resume(); this.enabled = !this.enabled;
    return this.enabled;
  }
  note(kind: 'eat' | 'hurt' | 'grow' | 'hook' | 'snap' | 'splash' | 'gull' | 'escape'): void {
    if (!this.enabled || !this.context || !this.master) return;
    const context = this.context, t = context.currentTime;
    const osc = context.createOscillator(), gain = context.createGain();
    osc.type = kind === 'hurt' || kind === 'hook' || kind === 'snap' ? 'triangle' : 'sine';
    const frequencies = { eat: [680, 980], hurt: [140, 60], grow: [480, 960], hook: [310, 85], snap: [1450, 180], splash: [180, 65], gull: [1200, 1900], escape: [520, 1200] };
    osc.frequency.setValueAtTime(frequencies[kind][0], t);
    osc.frequency.exponentialRampToValueAtTime(frequencies[kind][1], t + .15);
    gain.gain.setValueAtTime(.001, t); gain.gain.exponentialRampToValueAtTime(.25, t + .015); gain.gain.exponentialRampToValueAtTime(.001, t + .3);
    osc.connect(gain); gain.connect(this.master); osc.start(t); osc.stop(t + .31);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  }
}
