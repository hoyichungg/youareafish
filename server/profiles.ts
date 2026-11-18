import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { PLAYABLE_FISH, getPlayableFish } from '../shared/playable-fish.ts';
import { getSpecies } from '../shared/ecology.ts';
import type { ProfileView } from '../shared/types.ts';

type StoredProfile = ProfileView & { discoveredSpecies: string[]; tokenHash: string; createdAt: string; creditedRuns: Record<string, number> };
type ProfileData = { version: 1; serverId: string; creationSecret: string; profiles: StoredProfile[] };
export class ProfileError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const publicView = ({ id, revision, coins, lifetimeXp, unlockedSpecies, discoveredSpecies }: StoredProfile): ProfileView => ({ id, revision, coins, lifetimeXp, unlockedSpecies: [...unlockedSpecies], discoveredSpecies: [...discoveredSpecies] });
const validAmount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** One server process owns this store. Public views never include authentication material. */
export class ProfileStore {
  private data!: ProfileData;
  private queue: Promise<unknown> = Promise.resolve();
  readonly ready: Promise<void>;
  constructor(readonly directory?: string | null) { this.ready = this.initialize(); }
  get serverId(): string { return this.data.serverId; }

  private async initialize(): Promise<void> {
    if (this.directory) {
      try {
        const parsed: unknown = JSON.parse(await readFile(path.join(this.directory, 'profiles.json'), 'utf8'));
        if (!this.validData(parsed)) throw new Error('存檔內容無效');
        this.data = { ...parsed, profiles: parsed.profiles.map(profile => ({ ...profile, discoveredSpecies: profile.discoveredSpecies ?? [] })) };
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`無法載入魚兒存檔，原檔案未變更：${error instanceof Error ? error.message : error}`);
      }
    }
    this.data = { version: 1, serverId: randomUUID(), creationSecret: randomBytes(32).toString('hex'), profiles: [] };
    await this.persist(this.data);
  }

  private validData(value: unknown): value is ProfileData {
    if (!value || typeof value !== 'object') return false;
    const data = value as ProfileData;
    if (data.version !== 1 || typeof data.serverId !== 'string' || !/^[0-9a-f]{64}$/.test(data.creationSecret) || !Array.isArray(data.profiles)) return false;
    const ids = new Set<string>(), hashes = new Set<string>();
    return data.profiles.every(profile => {
      if (!profile || typeof profile.id !== 'string' || typeof profile.createdAt !== 'string' || !/^[0-9a-f]{64}$/.test(profile.tokenHash) || ids.has(profile.id) || hashes.has(profile.tokenHash)) return false;
      if (!validAmount(profile.revision) || !validAmount(profile.coins) || !validAmount(profile.lifetimeXp) || !Array.isArray(profile.unlockedSpecies) || profile.unlockedSpecies.some(id => typeof id !== 'string' || !getPlayableFish(id))) return false;
      if (profile.discoveredSpecies !== undefined && (!Array.isArray(profile.discoveredSpecies) || profile.discoveredSpecies.some(id => typeof id !== 'string' || !getSpecies(id)) || new Set(profile.discoveredSpecies).size !== profile.discoveredSpecies.length)) return false;
      if (!profile.creditedRuns || typeof profile.creditedRuns !== 'object' || Array.isArray(profile.creditedRuns) || Object.values(profile.creditedRuns).some(sequence => !validAmount(sequence))) return false;
      ids.add(profile.id); hashes.add(profile.tokenHash); return true;
    });
  }

  private async persist(data: ProfileData): Promise<void> {
    if (!this.directory) return;
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(this.directory, `.profiles-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(data)); await file.sync(); } finally { await file.close(); }
      await rename(temporary, path.join(this.directory, 'profiles.json'));
    } finally { await rm(temporary, { force: true }).catch(() => undefined); }
  }

  private transaction<T>(operation: (next: ProfileData) => T, changed: (before: ProfileData, after: ProfileData) => boolean = () => true): Promise<T> {
    const pending = this.queue.then(async () => {
      await this.ready;
      const next: ProfileData = structuredClone(this.data);
      const result = operation(next);
      if (!changed(this.data, next)) return result;
      try { await this.persist(next); } catch { throw new ProfileError(503, '進度暫時無法儲存，請保留遊戲並稍後重試。'); }
      this.data = next;
      return result;
    });
    this.queue = pending.catch(() => undefined);
    return pending;
  }

  async authenticate(token: unknown): Promise<ProfileView> {
    await this.ready;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new ProfileError(401, '魚兒存檔憑證無效，請重新連線。');
    const profile = this.data.profiles.find(entry => entry.tokenHash === hash(token));
    if (!profile) throw new ProfileError(401, '找不到這份魚兒存檔，請確認伺服器。');
    return publicView(profile);
  }

  async get(id: string): Promise<ProfileView> {
    await this.ready;
    const profile = this.data.profiles.find(entry => entry.id === id);
    if (!profile) throw new ProfileError(401, '找不到這份魚兒存檔。');
    return publicView(profile);
  }

  async create(idempotencyKey?: string): Promise<{ profile: ProfileView; token: string }> {
    if (idempotencyKey !== undefined && !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) throw new ProfileError(400, '建立存檔的識別碼無效。');
    await this.ready;
    const token = idempotencyKey ? createHmac('sha256', this.data.creationSecret).update(idempotencyKey).digest('base64url') : randomBytes(32).toString('base64url');
    const tokenHash = hash(token);
    return this.transaction(data => {
      const existing = data.profiles.find(profile => profile.tokenHash === tokenHash);
      if (existing) return { profile: publicView(existing), token };
      if (data.profiles.length >= 10000) throw new ProfileError(503, '這台伺服器的存檔空間已滿。');
      const profile: StoredProfile = { id: randomUUID(), revision: 0, coins: 0, lifetimeXp: 0, unlockedSpecies: PLAYABLE_FISH.filter(fish => fish.cost === 0).map(fish => fish.id), discoveredSpecies: [], tokenHash, createdAt: new Date().toISOString(), creditedRuns: {} };
      data.profiles.push(profile);
      return { profile: publicView(profile), token };
    });
  }

  unlock(id: string, speciesId: unknown): Promise<ProfileView> {
    const fish = typeof speciesId === 'string' ? getPlayableFish(speciesId) : undefined;
    if (!fish) return Promise.reject(new ProfileError(400, '沒有這種可操作的魚。'));
    return this.transaction(data => {
      const profile = data.profiles.find(entry => entry.id === id);
      if (!profile) throw new ProfileError(401, '找不到這份魚兒存檔。');
      if (profile.unlockedSpecies.includes(fish.id)) return publicView(profile);
      if (profile.coins < fish.cost) throw new ProfileError(409, '金幣不足，繼續覓食就能累積金幣。');
      profile.coins -= fish.cost; profile.unlockedSpecies.push(fish.id); profile.revision++;
      return publicView(profile);
    });
  }

  award(id: string, reward: { runId: string; sequence: number; coins: number; xp: number }): Promise<ProfileView> {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(reward.runId) || !validAmount(reward.sequence) || reward.sequence === 0 || !validAmount(reward.coins) || !validAmount(reward.xp)) return Promise.reject(new ProfileError(400, '獎勵資料無效。'));
    return this.transaction(data => {
      const profile = data.profiles.find(entry => entry.id === id);
      if (!profile) throw new ProfileError(401, '找不到這份魚兒存檔。');
      if ((profile.creditedRuns[reward.runId] ?? 0) >= reward.sequence) return publicView(profile);
      if (!validAmount(profile.coins + reward.coins) || !validAmount(profile.lifetimeXp + reward.xp)) throw new ProfileError(409, '存檔數值已達上限。');
      profile.coins += reward.coins; profile.lifetimeXp += reward.xp; profile.revision++;
      profile.creditedRuns[reward.runId] = reward.sequence;
      // Only the live server can issue rewards; old completed runs cannot be replayed by a client.
      const runs = Object.keys(profile.creditedRuns);
      if (runs.length > 256) delete profile.creditedRuns[runs[0]];
      return publicView(profile);
    });
  }

  /** Only authoritative sightings enter here; no HTTP request accepts discovery data. */
  discover(id: string, speciesIds: readonly string[]): Promise<ProfileView> {
    if (!Array.isArray(speciesIds) || speciesIds.some(speciesId => typeof speciesId !== 'string' || !getSpecies(speciesId))) return Promise.reject(new ProfileError(400, '物種發現資料無效。'));
    const discoveries = [...new Set(speciesIds)];
    return this.transaction(data => {
      const profile = data.profiles.find(entry => entry.id === id);
      if (!profile) throw new ProfileError(401, '找不到這份魚兒存檔。');
      const additions = discoveries.filter(speciesId => !profile.discoveredSpecies.includes(speciesId));
      if (additions.length) {
        if (!validAmount(profile.revision + 1)) throw new ProfileError(409, '存檔版本已達上限。');
        profile.discoveredSpecies.push(...additions); profile.revision++;
      }
      return publicView(profile);
    }, (before, after) => before.profiles.find(profile => profile.id === id)?.revision !== after.profiles.find(profile => profile.id === id)?.revision);
  }

  async flush(): Promise<void> { await this.ready; await this.queue; }
}
