import { createSimulation, type OceanSimulation } from '../server/simulation';
import { SpeciesDiscoveryTracker } from '../server/species-discovery';
import { getPlayableFish, PLAYABLE_FISH } from '../shared/playable-fish';
import type { ClientMessage, ProfileView, ServerMessage } from '../shared/types';
import { ProfileClient, validProfile } from './profile-client';

const playerId = 'solo';
const slot = 'fish:solo:v1';
type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): StoragePort | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

/** A local save never contains the multiplayer identity or its credentials. */
class SoloSave {
  storageFailed = false;
  private current: ProfileView = {
    id: playerId, revision: 0, coins: 0, lifetimeXp: 0, discoveredSpecies: [],
    unlockedSpecies: PLAYABLE_FISH.filter(fish => !fish.cost).map(fish => fish.id),
  };
  constructor(private readonly storage?: StoragePort) {}

  read(): ProfileView {
    try {
      const raw = this.storage?.getItem(slot);
      if (raw) {
        const saved: unknown = JSON.parse(raw);
        if (validProfile(saved) && saved.id === playerId && saved.revision >= this.current.revision &&
            this.current.unlockedSpecies.every(id => saved.unlockedSpecies.includes(id)) &&
            saved.unlockedSpecies.every(id => getPlayableFish(id))) this.current = saved;
      }
    } catch { this.storageFailed = true; }
    return this.current;
  }

  private commit(changes: Partial<ProfileView>): ProfileView {
    const next = { ...this.current, ...changes, revision: this.current.revision + 1 };
    if (!validProfile(next)) return this.current;
    this.current = next;
    try { this.storage?.setItem(slot, JSON.stringify(next)); } catch { this.storageFailed = true; }
    return next;
  }

  unlock(species: string): ProfileView | undefined {
    const fish = getPlayableFish(species), profile = this.read();
    if (!fish) return;
    if (profile.unlockedSpecies.includes(fish.id)) return profile;
    if (fish.cost > profile.coins) return;
    return this.commit({ coins: profile.coins - fish.cost, unlockedSpecies: [...profile.unlockedSpecies, fish.id] });
  }

  collect(room: OceanSimulation, discoveries: SpeciesDiscoveryTracker): ProfileView | undefined {
    const rewards = room.drainRewards(), sightings = discoveries.scan(room);
    if (!rewards.length && !sightings.length) return;
    const current = this.read(), known = new Set(current.discoveredSpecies);
    for (const sighting of sightings) for (const id of sighting.speciesIds) known.add(id);
    if (!rewards.length && known.size === current.discoveredSpecies?.length) return;
    let { coins, lifetimeXp } = current;
    for (const reward of rewards) { coins += reward.coins; lifetimeXp += reward.xp; }
    return this.commit({ coins, lifetimeXp, discoveredSpecies: [...known] });
  }
}

class SoloProfile extends ProfileClient {
  readonly save: SoloSave;
  constructor(storage?: StoragePort) {
    const save = new SoloSave(storage);
    // Keep the picker and its validation. No real token, endpoint or online
    // storage key is used. The selection is the only other persistent value.
    const selection = `${slot}:selected`;
    super('ws://solo.invalid/game', {
      storage: {
        getItem: key => key.endsWith(':token') ? 'local-only' : key.endsWith(':selected') ? storage?.getItem(selection) ?? null : null,
        setItem: (key, value) => {
          // ProfileClient turns failed writes into an in-memory save warning.
          if (!storage || save.storageFailed) throw new Error('本機存檔無法寫入');
          if (key.endsWith(':selected')) storage.setItem(selection, value);
        },
        removeItem: key => { if (key.endsWith(':selected')) storage?.removeItem(selection); },
      },
      fetch: async (address, init) => {
        const path = new URL(address).pathname;
        if (path === '/health') return Response.json({ serverId: 'solo-v1' });
        if (path === '/api/profile') return Response.json({ profile: save.read() });
        if (path === '/api/profile/unlock') {
          const profile = save.unlock(JSON.parse(String(init?.body)).species);
          if (profile) return Response.json({ profile });
        }
        return Response.json({ error: '金幣不足，吃下獵物掉落的肉塊就能累積金幣。' }, { status: 409 });
      },
    });
    this.save = save;
  }
}

export function createSoloProfile(storage = browserStorage()): ProfileClient {
  return new SoloProfile(storage);
}

/** One private world, advanced at the same 20 Hz as a multiplayer room. */
export class SoloSession {
  private readonly profile: SoloProfile;
  private readonly discoveries = new SpeciesDiscoveryTracker();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private joined = false;
  private suspended = false;

  get paused(): boolean { return this.suspended; }

  setPaused(value: boolean): void {
    if (this.joined && !this.closed) this.suspended = value;
  }

  constructor(
    profile: ProfileClient,
    private readonly onMessage: (message: ServerMessage) => void,
    private readonly room = createSimulation('SOLO'),
  ) {
    if (!(profile instanceof SoloProfile)) throw new Error('單人海域需要本機存檔。');
    this.profile = profile;
  }

  send(message: ClientMessage): void {
    if (this.closed || this.paused) return;
    if (message.type === 'join') {
      if (this.joined) return;
      const state = this.profile.getState();
      if (state.status !== 'ready' || !state.profile?.unlockedSpecies.includes(state.selected)) {
        this.reply({ type: 'error', message: '請先讀取本機存檔。' });
        return;
      }
      this.joined = true;
      const name = [...message.name.replace(/[<>\x00-\x1f\x7f]/g, '').trim()].slice(0, 16).join('') || '小魚';
      this.room.addPlayer(playerId, name, message.color, state.selected);
      this.reply({ type: 'welcome', room: this.room.room, id: playerId });
      this.reply({ type: 'snapshot', snapshot: structuredClone(this.room.snapshot()) });
      this.timer = setInterval(() => this.tick(), 50);
    } else if (this.joined) {
      if (message.type === 'input') this.room.setInput(playerId, message.input);
      else if (message.type === 'respawn') this.room.respawn(playerId, this.profile.getState().selected);
      else if (message.type === 'adapt' && !this.room.chooseAdaptation(playerId, message.adaptation, message.runId))
        this.reply({ type: 'error', message: '請先吃滿三餐，在自由游動時選擇本命專長。' });
      else if (message.type === 'ping') this.reply({ type: 'pong', at: message.at });
    }
  }

  private reply(message: ServerMessage): void {
    queueMicrotask(() => { if (!this.closed) this.onMessage(message); });
  }

  private tick(): void {
    if (this.closed || this.paused || globalThis.document?.hidden) return;
    this.room.step(.05);
    const profile = this.profile.save.collect(this.room, this.discoveries);
    if (profile) this.reply({ type: 'profile', profile: structuredClone(profile) });
    // The simulator mutates its entities in place. HUD comparisons and rendering
    // need a stable previous frame, just as if the snapshot crossed a socket.
    this.reply({ type: 'snapshot', snapshot: structuredClone(this.room.snapshot()) });
  }

  close(): void {
    this.closed = true;
    clearInterval(this.timer);
    this.room.removePlayer(playerId);
  }
}
