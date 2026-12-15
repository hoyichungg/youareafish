import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { OceanAudio } from '../src/audio.ts';

class Parameter {
  value = 0;
  events: number[] = [];
  setValueAtTime(value: number) { this.events.push(value); }
  setTargetAtTime(value: number) { this.events.push(value); }
  linearRampToValueAtTime(value: number) { this.events.push(value); }
  exponentialRampToValueAtTime(value: number) {
    assert.ok(value > 0 && Number.isFinite(value));
    this.events.push(value);
  }
}

class Voice {
  gain = new Parameter();
  frequency = new Parameter();
  loop = false;
  disconnected = false;
  startAt?: number;
  stopAt?: number;
  onended?: () => void;
  start(time = 0) { this.startAt = time; }
  stop(time: number) { this.stopAt = time; }
  connect(other: Voice) { return other; }
  disconnect() { this.disconnected = true; }
}

function device(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const state = {
    currentTime: 0, deny: false, contexts: 0, buffers: 0, destination: new Voice(),
    filters: [] as Voice[], gains: [] as Voice[], sources: [] as Voice[], notes: [] as Voice[],
    async resume() { if (this.deny) throw new Error('Audio unavailable'); },
    createBuffer(numberOfChannels: number, length: number, rate: number) {
      this.buffers++;
      return { numberOfChannels, duration: length / rate, getChannelData: () => new Float32Array(length) };
    },
    createGain() { const node = new Voice(); this.gains.push(node); return node; },
    createBiquadFilter() { const node = new Voice(); this.filters.push(node); return node; },
    createBufferSource() { const node = new Voice(); this.sources.push(node); return node; },
    createOscillator() { const node = new Voice(); this.notes.push(node); return node; },
  };
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true, value: function () { state.contexts++; return state; },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'AudioContext', original);
    else Reflect.deleteProperty(globalThis, 'AudioContext');
  });
  return state;
}

test('muted snapshots are silent and a denied audio request can be retried', async t => {
  const output = device(t), audio = new OceanAudio();
  audio.update(true, 260, true);
  audio.note('splash');
  assert.equal(output.contexts, 0);
  output.deny = true;
  await assert.rejects(audio.toggle(), /unavailable/);
  assert.equal(audio.enabled, false);
  assert.equal(output.buffers, 0);
  output.deny = false;
  assert.equal(await audio.toggle(), true);
  assert.equal(output.sources.length, 1, 'restores the last swimming state');
  assert.equal(await audio.toggle(), false);
  assert.ok(output.sources[0].stopAt! > 0);
  assert.equal(output.gains[0].gain.events.at(-1), 0, 'fade even scheduled cues');
  audio.note('grow');
  assert.equal(output.notes.length, 0);
  await audio.toggle();
  assert.equal(output.contexts, 1);
  assert.equal(output.buffers, 1);
});

test('one water loop follows depth and sprint, bubbles on audio time, and releases on exit', async t => {
  const output = device(t), audio = new OceanAudio();
  await audio.toggle();
  assert.equal(output.sources.length, 0, 'no loop at the menu');
  for (let i = 0; i < 300; i++) audio.update(true, 260, false);
  assert.equal(output.sources.length, 1);
  const cutoff = output.filters[0].frequency.events;
  assert.equal(cutoff.length, 1);
  audio.update(true, 8000, true);
  assert.ok(cutoff[1] < cutoff[0]);
  const wake = output.gains[2].gain.events;
  assert.ok(wake[1] > wake[0]);
  output.currentTime = 11;
  audio.update(true, 0, false);
  assert.equal(wake.at(-1), 0);
  assert.equal(output.notes.length, 2);
  audio.update(false, 0, false);
  assert.ok(output.sources[0].stopAt! >= 11);
  output.sources[0].onended?.();
  for (const filter of output.filters) assert.ok(filter.disconnected);
});

test('event sounds use short-lived layered voices and release their nodes', async t => {
  const output = device(t), audio = new OceanAudio();
  await audio.toggle();
  for (const cue of ['eat', 'hurt', 'grow', 'hook', 'snap', 'splash', 'gull', 'escape'] as const) {
    const oldCount = output.notes.length + output.sources.length;
    audio.note(cue);
    assert.ok(output.notes.length + output.sources.length >= oldCount + 2, cue);
  }
  for (const note of output.notes) assert.ok(note.stopAt! > note.startAt!);
  for (const voice of [...output.notes, ...output.sources]) voice.onended?.();
  for (const gain of output.gains.slice(1)) assert.ok(gain.disconnected);
});
