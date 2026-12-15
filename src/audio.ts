import { depthToMeters } from '../shared/ecology';

type Cue = 'eat' | 'hurt' | 'grow' | 'hook' | 'snap' | 'splash' | 'gull' | 'escape';

// A single stereo noise bed feeds the distant surf, the near wake and splash transients.
// Gentle swells line up across the loop seam. No downloads or wall-clock timers.
function waterNoise(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(2, 6 * 16000, 16000);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      const phase = 2 * Math.PI * i / samples.length;
      samples[i] = (2 * Math.random() - 1) * (.78 + .14 * Math.sin(phase) + .08 * Math.cos(phase * 3 + channel));
    }
  }
  return buffer;
}

function startWater(context: AudioContext, output: GainNode, noise: AudioBuffer) {
  const source = context.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  const surf = context.createBiquadFilter(), wake = context.createBiquadFilter();
  surf.type = 'lowpass';
  wake.type = 'bandpass';
  wake.frequency.value = 1050;
  const surfGain = context.createGain(), wakeGain = context.createGain();
  surfGain.gain.value = wakeGain.gain.value = 0;
  source.connect(surf).connect(surfGain).connect(output);
  source.connect(wake).connect(wakeGain).connect(output);
  source.start();
  source.onended = () => {
    for (const node of [source, surf, wake, surfGain, wakeGain]) node.disconnect();
  };

  let lastCutoff = -1, sprinting: boolean | undefined;
  let nextBubble = context.currentTime + 2 + Math.random() * 3;
  return {
    update(depth: number, boosting: boolean) {
      const now = context.currentTime;
      const meters = Math.max(0, depthToMeters(Number.isFinite(depth) ? depth : 0));
      const cutoff = 165 + 560 * Math.exp(-meters / 190);
      if (Math.abs(lastCutoff - cutoff) >= 5) {
        surf.frequency.setTargetAtTime(cutoff, now, .18);
        lastCutoff = cutoff;
      }
      if (sprinting !== boosting) {
        surfGain.gain.setTargetAtTime(boosting ? .2 : .42, now, .12);
        wakeGain.gain.setTargetAtTime(boosting ? .54 : 0, now, boosting ? .07 : .16);
        sprinting = boosting;
      }
      if (now < nextBubble) return false;
      nextBubble = now + 3 + Math.random() * 6;
      return !boosting;
    },
    stop() {
      const now = context.currentTime;
      surfGain.gain.setTargetAtTime(0, now, .04);
      wakeGain.gain.setTargetAtTime(0, now, .04);
      source.stop(now + .22);
    },
  };
}

export class OceanAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noise?: AudioBuffer;
  private water?: ReturnType<typeof startWater>;
  private playing = false;
  private depth = 0;
  private boosting = false;

  get enabled(): boolean { return !!this.master; }

  async toggle(): Promise<boolean> {
    // Only an explicit user gesture may create/resume the context. If denied,
    // leave the mix muted and let the caller display the device warning.
    const context = this.context ??= new AudioContext();
    if (!this.master) await context.resume();
    if (this.master) {
      // Fade scheduled tails too. A new bus on unmute prevents replaying old cues.
      this.master.gain.setTargetAtTime(0, context.currentTime, .008);
      this.master = undefined;
    } else {
      this.noise ??= waterNoise(context);
      const master = context.createGain();
      master.gain.value = .18;
      master.connect(context.destination);
      this.master = master;
    }
    this.update(this.playing, this.depth, this.boosting);
    return this.enabled;
  }

  update(playing: boolean, depth: number, boosting: boolean): void {
    this.playing = playing;
    this.depth = depth;
    this.boosting = boosting;
    if (!playing || !this.master || !this.context || !this.noise) {
      this.water?.stop();
      this.water = undefined;
      return;
    }
    this.water ??= startWater(this.context, this.master, this.noise);
    if (this.water.update(depth, boosting)) {
      const pitch = 270 + Math.random() * 180;
      this.tone(pitch, pitch * 1.7, .09, .038);
      this.tone(pitch * 1.3, pitch * 2, .065, .022, .11);
    }
  }

  private tone(from: number, to: number, seconds: number, level: number, delay = 0, type: OscillatorType = 'sine'): void {
    if (!this.context || !this.master) return;
    const context = this.context, time = context.currentTime + delay;
    const osc = context.createOscillator(), gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + seconds * .7);
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(level, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + seconds);
    osc.connect(gain).connect(this.master);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(time);
    osc.stop(time + seconds);
  }

  private splash(seconds: number, cutoff: number): void {
    if (!this.context || !this.master || !this.noise) return;
    const context = this.context, now = context.currentTime;
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    source.buffer = this.noise;
    filter.frequency.setValueAtTime(cutoff, now);
    filter.frequency.exponentialRampToValueAtTime(290, now + seconds);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(.95, now + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, now + seconds);
    source.connect(filter).connect(gain).connect(this.master);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
    source.start(now, Math.random() * (this.noise.duration - seconds), seconds);
  }

  note(kind: Cue): void {
    if (!this.master) return;
    switch (kind) {
      case 'eat':
        this.tone(410, 830, .14, .38);
        this.tone(710, 1040, .16, .17, .065);
        break;
      case 'grow':
      case 'escape': {
        const notes = kind === 'grow' ? [392, 493.88, 587.33, 784] : [440, 659.25, 880];
        notes.forEach((hz, i) => this.tone(hz, hz, .62, .26, i * .085));
        break;
      }
      case 'hurt':
        this.tone(195, 58, .27, .68, 0, 'triangle');
        this.tone(105, 49, .33, .26, .06);
        break;
      case 'hook':
        this.tone(492, 133, .25, .38, 0, 'triangle');
        this.tone(312, 80, .29, .36, .11, 'triangle');
        break;
      case 'snap':
        this.splash(.11, 4800);
        this.tone(1500, 200, .15, .34, 0, 'triangle');
        break;
      case 'splash':
        this.splash(.65, 2450);
        this.tone(165, 60, .32, .52);
        this.tone(282, 430, .18, .18, .12);
        break;
      case 'gull':
        this.tone(1240, 1730, .16, .2);
        this.tone(1650, 840, .33, .24, .11, 'triangle');
    }
  }
}
