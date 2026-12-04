import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { MAX_PLAYERS, PALETTE, type ProfileView, type ServerMessage } from '../shared/types.ts';
import { DEFAULT_FISH_ID, getPlayableFish } from '../shared/playable-fish.ts';
import { validBiteTargetId } from '../shared/combat.ts';
import { createSimulation, type OceanSimulation, type ProgressReward } from './simulation.ts';
import { ProfileError, ProfileStore } from './profiles.ts';
import { SpeciesDiscoveryTracker } from './species-discovery.ts';

type Client = { id: string; room: string | null; socket: WebSocket; connected: number; lastSeen: number; window: number; messages: number; lastRespawn: number; profileId: string | null; processing: Promise<void> };
type GameServerOptions = { port?: number; host?: string; staticDirectory?: string; tickMs?: number; profileDirectory?: string | null };
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webp': 'image/webp' };

export function createGameServer(options: GameServerOptions = {}) {
  const rooms = new Map<string, OceanSimulation>();
  const clients = new Map<WebSocket, Client>();
  const profiles = new ProfileStore(options.profileDirectory);
  profiles.ready.catch(() => undefined); // listen() reports startup errors to its caller.
  const activeProfiles = new Map<string, string>();
  const httpRates = new Map<string, { start: number; requests: number }>();
  type PendingReward = ProgressReward & { profileId: string; warned: boolean };
  const pendingRewards: PendingReward[] = [];
  let rewardFlush: Promise<void> | null = null, nextRewardRetry = 0, closing = false;
  const discoveries = new SpeciesDiscoveryTracker();
  const pendingDiscoveries = new Map<string, { speciesIds: Set<string>; warned: boolean }>();
  let discoveryFlush: Promise<void> | null = null, nextDiscoveryRetry = 0;
  const staticDirectory = path.resolve(options.staticDirectory ?? fileURLToPath(new URL('../dist/', import.meta.url)));
  const started = Date.now();
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  const readJson = (req: http.IncomingMessage) => new Promise<Record<string, unknown>>((resolve, reject) => {
    let body = '', size = 0, rejected = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 2048) { if (!rejected) reject(new ProfileError(413, '請求內容太大。')); rejected = true; return; }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (rejected) return;
      try {
        if (body && !req.headers['content-type']?.startsWith('application/json')) throw new ProfileError(415, '請使用 JSON 格式。');
        const value: unknown = body ? JSON.parse(body) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid object');
        resolve(value as Record<string, unknown>);
      } catch (error) { reject(error instanceof ProfileError ? error : new ProfileError(400, '請求格式不正確。')); }
    });
    req.on('error', reject);
  });
  const bearer = (req: http.IncomingMessage): string | undefined => {
    if (req.headers.authorization === undefined) return undefined;
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization);
    if (!match) throw new ProfileError(401, '魚兒存檔憑證無效。');
    return match[1];
  };
  const profileHttp = async (req: http.IncomingMessage, res: http.ServerResponse, pathname: string) => {
    try {
      await profiles.ready;
      if (req.method === 'OPTIONS') { json(res, 200, {}); return; }
      const address = req.socket.remoteAddress ?? 'unknown', now = Date.now();
      let rate = httpRates.get(address);
      if (!rate || now - rate.start > 60000) { rate = { start: now, requests: 0 }; httpRates.set(address, rate); }
      if (++rate.requests > 120) throw new ProfileError(429, '操作太頻繁，請稍後再試。');
      if (httpRates.size > 1000) for (const [key, value] of httpRates) if (now - value.start > 60000) httpRates.delete(key);
      if (pathname !== '/api/profile' && pathname !== '/api/profile/unlock') throw new ProfileError(404, '找不到這個存檔功能。');
      const token = bearer(req);
      if (pathname === '/api/profile' && req.method === 'POST') {
        const body = await readJson(req);
        if (Object.keys(body).length) throw new ProfileError(400, '建立或續用存檔不接受金幣或角色資料。');
        if (token) json(res, 200, { profile: await profiles.authenticate(token) });
        else {
          const key = req.headers['idempotency-key'];
          if (key !== undefined && typeof key !== 'string') throw new ProfileError(400, '建立存檔的識別碼無效。');
          json(res, 201, await profiles.create(key));
        }
        return;
      }
      if (pathname === '/api/profile' && req.method === 'GET') { json(res, 200, { profile: await profiles.authenticate(token) }); return; }
      if (pathname === '/api/profile/unlock' && req.method === 'POST') {
        const profile = await profiles.authenticate(token), body = await readJson(req);
        if (Object.keys(body).some(key => key !== 'species')) throw new ProfileError(400, '解鎖只接受魚種，不接受價格或餘額。');
        const unlocked = await profiles.unlock(profile.id, body.species);
        publishProfile(unlocked);
        json(res, 200, { profile: unlocked }); return;
      }
      throw new ProfileError(405, '這個存檔功能不支援此操作。');
    } catch (error) { json(res, error instanceof ProfileError ? error.status : 503, { error: error instanceof ProfileError ? error.message : '存檔服務暫時無法使用。' }); }
  };
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (pathname.startsWith('/api/')) { await profileHttp(req, res, pathname); return; }
      if (pathname === '/health') {
        await profiles.ready;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ status: 'ok', version: '0.2.0', commit: process.env.RENDER_GIT_COMMIT ?? null, serverId: profiles.serverId, players: [...rooms.values()].reduce((sum, r) => sum + r.players.size, 0), rooms: rooms.size, maxPlayersPerRoom: MAX_PLAYERS, uptime: Math.floor((Date.now() - started) / 1000) }));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
      const decoded = decodeURIComponent(pathname);
      if (decoded.includes('\0') || decoded.split(/[\\/]/).includes('..')) { res.writeHead(400); res.end(); return; }
      let filename = path.resolve(staticDirectory, `.${decoded === '/' ? '/index.html' : decoded}`);
      if (!filename.startsWith(staticDirectory + path.sep)) { res.writeHead(403); res.end(); return; }
      try { if (!(await stat(filename)).isFile()) throw new Error('not a file'); }
      catch { if (path.extname(decoded)) { res.writeHead(404); res.end('Not found'); return; } filename = path.join(staticDirectory, 'index.html'); }
      const body = await readFile(filename);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filename)] ?? 'application/octet-stream', 'Content-Length': body.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': path.extname(filename) === '.html' ? 'no-cache' : 'public, max-age=3600' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Game client has not been built. Run pnpm build, or use pnpm dev.'); }
  });
  const websocket = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
  const send = (client: Client, message: ServerMessage) => { if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(message)); };
  const error = (client: Client, message: string) => send(client, { type: 'error', message });
  const publishProfile = (profile: ProfileView) => { for (const client of clients.values()) if (client.profileId === profile.id) send(client, { type: 'profile', profile }); };
  const collectRewards = (room: OceanSimulation) => {
    for (const reward of room.drainRewards()) {
      const client = [...clients.values()].find(entry => entry.room === room.room && entry.id === reward.playerId);
      if (client?.profileId) pendingRewards.push({ ...reward, profileId: client.profileId, warned: false });
    }
  };
  const flushRewards = async () => {
    if (rewardFlush) return rewardFlush;
    rewardFlush = (async () => {
      while (pendingRewards.length) {
        const reward = pendingRewards[0];
        try { const profile = await profiles.award(reward.profileId, reward); pendingRewards.shift(); publishProfile(profile); }
        catch (cause) {
          if (!reward.warned) {
            for (const client of clients.values()) if (client.profileId === reward.profileId) error(client, '金幣與經驗尚未存妥，伺服器會自動重試，請暫時保持連線。');
            reward.warned = true;
          }
          nextRewardRetry = Date.now() + 1000;
          throw cause;
        }
      }
    })();
    try { await rewardFlush; } finally { rewardFlush = null; }
  };
  const collectDiscoveries = (room: OceanSimulation) => {
    for (const discovery of discoveries.scan(room)) {
      const client = [...clients.values()].find(entry => entry.room === room.room && entry.id === discovery.playerId);
      if (!client?.profileId) continue;
      let pending = pendingDiscoveries.get(client.profileId);
      if (!pending) { pending = { speciesIds: new Set(), warned: false }; pendingDiscoveries.set(client.profileId, pending); }
      for (const speciesId of discovery.speciesIds) pending.speciesIds.add(speciesId);
    }
  };
  const flushDiscoveries = async () => {
    if (discoveryFlush) return discoveryFlush;
    discoveryFlush = (async () => {
      while (pendingDiscoveries.size) {
        const [profileId, pending] = pendingDiscoveries.entries().next().value!;
        const batch = [...pending.speciesIds];
        try {
          const profile = await profiles.discover(profileId, batch);
          // More sightings can arrive during a disk write; only clear the saved batch.
          for (const speciesId of batch) pending.speciesIds.delete(speciesId);
          if (!pending.speciesIds.size) pendingDiscoveries.delete(profileId);
          publishProfile(profile);
        } catch (cause) {
          if (!pending.warned) {
            for (const client of clients.values()) if (client.profileId === profileId) error(client, '物種發現尚未存妥，伺服器會保留紀錄並自動重試。');
            pending.warned = true;
          }
          nextDiscoveryRetry = Date.now() + 1000;
          throw cause;
        }
      }
    })();
    try { await discoveryFlush; } finally { discoveryFlush = null; }
  };
  const permittedSpecies = (profile: ProfileView | null, requested: unknown, fallback = DEFAULT_FISH_ID): string => {
    const id = requested === undefined ? fallback : requested;
    const fish = typeof id === 'string' ? getPlayableFish(id) : undefined;
    if (!fish) throw new ProfileError(400, '沒有這種可操作的魚。');
    if (profile ? !profile.unlockedSpecies.includes(fish.id) : fish.cost !== 0) throw new ProfileError(403, '這種魚尚未解鎖，請先到選魚畫面解鎖。');
    return fish.id;
  };
  const createRoom = (isPublic: boolean) => {
    let code = '';
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    do { code = Array.from(randomBytes(5), n => alphabet[n % alphabet.length]).join(''); } while (rooms.has(code));
    const room = createSimulation(code, isPublic); rooms.set(code, room); return room;
  };

  websocket.on('connection', socket => {
    if (closing || clients.size >= 240) { socket.close(1013, 'Server full'); return; }
    const now = Date.now();
    const client: Client = { id: randomUUID().slice(0, 12), room: null, socket, connected: now, lastSeen: now, window: now, messages: 0, lastRespawn: 0, profileId: null, processing: Promise.resolve() };
    clients.set(socket, client);
    socket.on('pong', () => { client.lastSeen = Date.now(); });
    socket.on('error', () => { /* close handles cleanup; malformed clients must not crash the server */ });
    socket.on('message', raw => {
      const receivedAt = Date.now(); client.lastSeen = receivedAt;
      if (receivedAt - client.window >= 1000) { client.window = receivedAt; client.messages = 0; }
      if (++client.messages > 100) { socket.close(1008, 'Too many messages'); return; }
      let message: Record<string, unknown>;
      try { const parsed: unknown = JSON.parse(raw.toString()); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid'); message = parsed as Record<string, unknown>; }
      catch { error(client, '訊息格式不正確。'); return; }
      client.processing = client.processing.then(async () => {
      if (closing || !clients.has(socket)) return;
      if (message.type === 'ping') { if (typeof message.at === 'number' && Number.isFinite(message.at)) send(client, { type: 'pong', at: message.at }); return; }
      if (message.type === 'join') {
        if (client.room) { error(client, '你已經在海域裡了。'); return; }
        if (!['quick', 'create', 'join'].includes(String(message.mode)) || typeof message.name !== 'string') { error(client, '請填寫魚兒的名字與加入方式。'); return; }
        const name = [...message.name.replace(/[<>\x00-\x1f\x7f]/g, '').trim()].slice(0, 16).join('') || '小魚';
        const color = typeof message.color === 'string' && PALETTE.includes(message.color as typeof PALETTE[number]) ? message.color : PALETTE[0];
        const profile = message.profileToken === undefined ? null : await profiles.authenticate(message.profileToken);
        const species = permittedSpecies(profile, message.species);
        if (closing || !clients.has(socket)) return;
        if (profile && activeProfiles.has(profile.id)) { error(client, '這份魚兒存檔已在另一個遊戲連線中，請先離開原海域。'); return; }
        let room: OceanSimulation | undefined;
        if (message.mode === 'join') {
          const code = typeof message.room === 'string' ? message.room.trim().toUpperCase() : '';
          if (!/^[A-Z2-9]{5}$/.test(code)) { error(client, '請輸入 5 碼海域代碼。'); return; }
          room = rooms.get(code);
          if (!room) { error(client, '找不到這片海域，請確認代碼，或請朋友重新建立。'); return; }
        } else {
          if (message.mode === 'quick') room = [...rooms.values()].find(r => r.publicRoom && r.players.size < MAX_PLAYERS);
          if (!room) { if (rooms.size >= 50) { error(client, '海域暫時額滿，請稍後再試。'); return; } room = createRoom(message.mode === 'quick'); }
        }
        if (room.players.size >= MAX_PLAYERS) { error(client, '這片海域已有 12 條魚，請換一片海域。'); return; }
        room.addPlayer(client.id, name, color, species); client.room = room.room;
        if (profile) { client.profileId = profile.id; activeProfiles.set(profile.id, client.id); }
        send(client, { type: 'welcome', id: client.id, room: room.room });
        if (profile) send(client, { type: 'profile', profile });
        send(client, { type: 'snapshot', snapshot: room.snapshot() });
        return;
      }
      const room = client.room ? rooms.get(client.room) : undefined;
      if (!room) { error(client, '請先加入海域。'); return; }
      if (message.type === 'input') {
        const input = message.input as Record<string, unknown> | undefined;
        if (!input || typeof input !== 'object' || typeof input.x !== 'number' || typeof input.y !== 'number' || !Number.isFinite(input.x) || !Number.isFinite(input.y) || typeof input.boost !== 'boolean' || (input.dive !== undefined && (typeof input.dive !== 'number' || !Number.isFinite(input.dive))) || (input.bite !== undefined && typeof input.bite !== 'boolean') || (input.atomicBreath !== undefined && typeof input.atomicBreath !== 'boolean')) { error(client, '游動方向無效。'); return; }
        if (input.biteTargetId !== undefined && !validBiteTargetId(input.biteTargetId)) { error(client, '咬擊目標無效。'); return; }
        const heading = input.heading as Record<string, unknown> | undefined;
        if (input.heading !== undefined && (!heading || typeof heading !== 'object' || typeof heading.x !== 'number' || typeof heading.y !== 'number' || !Number.isFinite(heading.x) || !Number.isFinite(heading.y) || (heading.depth !== undefined && (typeof heading.depth !== 'number' || !Number.isFinite(heading.depth))))) { error(client, '魚兒朝向無效。'); return; }
        room.setInput(client.id, { x: input.x, y: input.y, dive: typeof input.dive === 'number' ? input.dive : 0, boost: input.boost, bite: input.bite === true, atomicBreath: input.atomicBreath === true, ...(input.biteTargetId !== undefined ? { biteTargetId: input.biteTargetId as string } : {}), ...(heading ? { heading: { x: heading.x as number, y: heading.y as number, depth: typeof heading.depth === 'number' ? heading.depth : 0 } } : {}) });
      } else if (message.type === 'adapt') {
        if (!room.chooseAdaptation(client.id, message.adaptation, message.runId)) error(client, '現在無法選擇生存專長；請確認已吃滿 3 餐、自由游動中，且這條命尚未選擇。');
      } else if (message.type === 'respawn' && receivedAt - client.lastRespawn > 1000) {
        const profile = client.profileId ? await profiles.get(client.profileId) : null;
        const species = permittedSpecies(profile, message.species, room.players.get(client.id)?.species);
        if (closing || !clients.has(socket)) return;
        collectRewards(room);
        client.lastRespawn = receivedAt; room.respawn(client.id, species);
      }
      }).catch(cause => error(client, cause instanceof ProfileError ? cause.message : '暫時無法完成這個操作，請稍後再試。'));
    });
    socket.on('close', () => {
      if (client.room) { const room = rooms.get(client.room); if (room) { collectRewards(room); collectDiscoveries(room); } }
      clients.delete(socket);
      discoveries.forgetPlayer(client.id);
      if (client.profileId && activeProfiles.get(client.profileId) === client.id) activeProfiles.delete(client.profileId);
      if (client.room) { const room = rooms.get(client.room); room?.removePlayer(client.id); if (room?.players.size === 0) { rooms.delete(client.room); discoveries.forgetRoom(client.room); } }
      if (!closing && pendingRewards.length && Date.now() >= nextRewardRetry) void flushRewards().catch(() => undefined);
      if (!closing && pendingDiscoveries.size && Date.now() >= nextDiscoveryRetry) void flushDiscoveries().catch(() => undefined);
    });
  });

  const tickMs = options.tickMs ?? 50;
  const tick = setInterval(() => {
    for (const room of rooms.values()) { room.step(tickMs / 1000); collectRewards(room); collectDiscoveries(room); }
    if (pendingRewards.length && Date.now() >= nextRewardRetry) void flushRewards().catch(() => undefined);
    if (pendingDiscoveries.size && Date.now() >= nextDiscoveryRetry) void flushDiscoveries().catch(() => undefined);
    for (const room of rooms.values()) {
      const packet = JSON.stringify({ type: 'snapshot', snapshot: room.snapshot() });
      for (const client of clients.values()) if (client.room === room.room && client.socket.readyState === WebSocket.OPEN && client.socket.bufferedAmount < 256 * 1024) client.socket.send(packet);
    }
  }, tickMs);
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const client of clients.values()) {
      if (now - client.lastSeen > 45000 || (!client.room && now - client.connected > 20000)) { client.socket.terminate(); continue; }
      client.socket.ping();
    }
  }, 15000);
  tick.unref(); heartbeat.unref();

  return {
    server, rooms, clients, profiles,
    async listen() {
      await profiles.ready;
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(options.port ?? Number(process.env.PORT ?? 8787), options.host ?? process.env.HOST ?? '0.0.0.0', () => { server.off('error', reject); resolve(); }); });
      const address = server.address();
      return typeof address === 'object' && address ? address.port : 8787;
    },
    async close() {
      closing = true;
      clearInterval(tick); clearInterval(heartbeat);
      for (const room of rooms.values()) { collectRewards(room); collectDiscoveries(room); }
      for (const socket of clients.keys()) socket.terminate();
      await new Promise<void>(resolve => websocket.close(() => resolve()));
      if (server.listening) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
      await Promise.allSettled([...clients.values()].map(client => client.processing));
      for (const roomId of rooms.keys()) discoveries.forgetRoom(roomId);
      rooms.clear(); clients.clear(); activeProfiles.clear();
      const writes = await Promise.allSettled([flushRewards(), flushDiscoveries()]);
      await profiles.flush();
      for (const write of writes) if (write.status === 'rejected') throw write.reason;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const game = createGameServer({ profileDirectory: process.env.FISH_PROFILE_DIRECTORY ?? path.resolve('.data/profiles') });
  game.listen().then(port => console.log(`Ocean server ready: http://localhost:${port}`)).catch(err => { console.error('Could not start ocean server:', err.message); process.exitCode = 1; });
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { if (stopping) return; stopping = true; void game.close().then(() => process.exit(0)).catch(error => { console.error('Could not save progress:', error); process.exit(1); }); });
}
