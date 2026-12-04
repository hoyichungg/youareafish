/**
 * Isolated browser integration fixtures, never imported by the production server.
 * Run after building the client: node --import tsx scripts/kaiju-browser-server.ts
 * Both listeners bind only to loopback and all player progress stays in memory.
 * Mutations prepare scenarios; real simulation ticks, WebSocket messages, browser
 * input, rendering, collision, damage, cooldown and respawn remain unchanged.
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createGameServer } from '../server/index.ts';
import type { OceanSimulation } from '../server/simulation.ts';
import { KAIJU_RULES, type MilitaryKind, type MilitaryUnit } from '../shared/kaiju.ts';
import type { Player } from '../shared/types.ts';

type Selection = { actorId?: string; observerId?: string; room?: string; preserveObserverKaiju?: boolean };
type RecordedEvent = { time: number; type: string; [key: string]: unknown };
type RoomRecord = {
  scenario: string;
  note: string;
  events: RecordedEvent[];
  previousPlayers: Map<string, string>;
  seenKinds: Set<MilitaryKind>;
  stageHistory: { kind: MilitaryKind; time: number; elapsed: number }[];
  stagesStartedAt?: number;
};

const notes: Record<string, string> = {
  human: 'A normal fish and castaway meat are placed together. The real feeding simulation must trigger mutation.',
  melee: 'A stationary tank with 95 HP is placed within claw range. Only browser input can attack it.',
  breath: 'Three ships are placed within the forward beam. Only browser input can cast atomic breath.',
  showcase: 'All five military models are placed in view for visual inspection. The existing emergency clock and recorded natural stage history are preserved.',
  'collateral-breath': 'An ordinary player with no invulnerability is placed in the atomic cone; the caster stays protected.',
  'collateral-shell': 'A military shell is aimed through a vulnerable ordinary player toward the protected giant.',
  stages: 'The emergency clock starts at zero and advances through real server ticks. Players have temporary survival protection; no time fast-forward is used.',
  death: 'A lethal military shell is placed on the vulnerable giant. The normal collision and death path must run.',
  reset: 'All joined players are recreated as ordinary fish. Production respawn is verified separately through its browser button.',
};

export async function startKaijuBrowserServer(options: { gamePort?: number; controlPort?: number } = {}) {
  const game = createGameServer({ port: options.gamePort ?? 8790, host: '127.0.0.1', profileDirectory: null });
  const records = new Map<string, RoomRecord>();
  let fixtureSequence = 0;
  const recordFor = (room: OceanSimulation) => {
    let record = records.get(room.room);
    if (!record) {
      record = { scenario: 'ordinary', note: 'Unmodified game before fixture preparation.', events: [], previousPlayers: new Map(), seenKinds: new Set(), stageHistory: [] };
      records.set(room.room, record);
    }
    return record;
  };
  const event = (room: OceanSimulation, entry: Omit<RecordedEvent, 'time'>) => {
    const record = recordFor(room);
    record.events.push({ time: room.time, ...entry } as RecordedEvent);
    if (record.events.length > 400) record.events.splice(0, record.events.length - 400);
  };
  const observe = (room: OceanSimulation) => {
    const record = recordFor(room);
    for (const player of room.players.values()) {
      const state = { id: player.id, name: player.name, hp: player.hp, alive: player.alive, kaiju: !!player.kaiju,
        kills: player.kaiju?.kills, atomicReadyAt: player.kaiju?.atomicReadyAt, lastAttack: player.lastAttack, deathReason: player.deathReason };
      const serialized = JSON.stringify(state);
      if (record.previousPlayers.get(player.id) !== serialized) {
        record.previousPlayers.set(player.id, serialized);
        event(room, { type: 'player-state', ...state });
      }
    }
    for (const unit of room.kaiju.units) {
      if (unit.id.startsWith('browser-fixture-')) continue;
      if (record.seenKinds.has(unit.kind)) continue;
      record.seenKinds.add(unit.kind);
      const first = { kind: unit.kind, time: room.time, elapsed: room.time - (record.stagesStartedAt ?? room.kaiju.emergency?.startedAt ?? room.time) };
      record.stageHistory.push(first);
      event(room, { type: 'military-kind', ...first });
    }
  };
  const clearOrdinaryEntities = (room: OceanSimulation) => {
    room.foods.length = room.predators.length = room.hazards.length = room.seagulls.length = room.boats.length = room.castaways.length = room.inkClouds.length = 0;
  };
  const idle = (room: OceanSimulation, player: Player) => room.setInput(player.id, { x: 0, y: 0, boost: false, heading: { x: Math.cos(player.angle), y: Math.sin(player.angle), depth: 0 } });
  const ordinary = (room: OceanSimulation, previous: Player, offset = 0) => {
    const player = room.addPlayer(previous.id, previous.name, previous.color, previous.species);
    Object.assign(player, { x: 7200, y: 8500 + offset, depth: 40, angle: 0, pitch: 0, invulnerable: 300 });
    idle(room, player);
    return player;
  };
  const relative = (player: Player, forward: number, side = 0, depth = 0) => ({
    x: player.x + Math.cos(player.angle) * forward - Math.sin(player.angle) * side,
    y: player.y + Math.sin(player.angle) * forward + Math.cos(player.angle) * side,
    depth,
  });
  const unit = (room: OceanSimulation, player: Player, kind: MilitaryKind, forward: number, side = 0, hp = 190): MilitaryUnit => ({
    id: `browser-fixture-unit-${++fixtureSequence}`, kind, ...relative(player, forward, side),
    angle: player.angle + Math.PI, size: kind === 'tank' ? 48 : 65, hp, maxHp: hp,
    targetId: player.id, fireAt: room.time + 60,
  });
  const select = (selection: Selection) => {
    const room = selection.room ? game.rooms.get(selection.room) : [...game.rooms.values()][0];
    if (!room) throw new Error('Join a browser player before preparing a scenario.');
    const players = [...room.players.values()];
    const actor = selection.actorId ? room.players.get(selection.actorId) : players.find(player => player.name.includes('巨獸')) ?? players[0];
    if (!actor) throw new Error('Actor not found in selected room.');
    const observer = selection.observerId ? room.players.get(selection.observerId) : players.find(player => player.id !== actor.id);
    if (observer?.id === actor.id) throw new Error('Actor and observer must be different players.');
    return { room, actor, observer };
  };
  const snapshot = (room?: OceanSimulation) => {
    if (!room) return { rooms: [...game.rooms.keys()], players: [], scenario: 'not-joined' };
    observe(room);
    const record = recordFor(room);
    return { room: room.room, time: room.time, tick: room.tick, scenario: record.scenario, note: record.note,
      players: [...room.players.values()].map(player => ({ id: player.id, name: player.name, alive: player.alive, hp: player.hp,
        x: player.x, y: player.y, depth: player.depth, angle: player.angle, pitch: player.pitch, size: player.size,
        invulnerable: player.invulnerable, stamina: player.stamina, kaiju: player.kaiju, lastAttack: player.lastAttack,
        deathReason: player.deathReason, food: player.food })),
      emergency: room.kaiju.emergency, military: room.kaiju.units, projectiles: room.kaiju.projectiles, blasts: room.kaiju.blasts,
      foods: room.foods.filter(food => food.id.startsWith('browser-fixture-')), stageHistory: record.stageHistory,
      stagesStartedAt: record.stagesStartedAt, events: record.events };
  };
  const prepare = (action: string, selection: Selection) => {
    const selected = select(selection), room = selected.room;
    let actor = selected.actor;
    const record = recordFor(room);
    record.scenario = action; record.note = notes[action];
    if (!record.note) throw new Error('Unknown fixture action.');
    clearOrdinaryEntities(room);
    if (action === 'reset') {
      [...room.players.values()].forEach((player, index) => ordinary(room, player, index * 700));
      clearOrdinaryEntities(room);
      room.kaiju.sync(room.players, room.time);
    } else if (action === 'human') {
      actor = ordinary(room, actor);
      clearOrdinaryEntities(room);
      room.foods.push({ id: `browser-fixture-human-meal-${++fixtureSequence}`, kind: 'meat', sourceKind: 'castaway', sourceId: 'browser-fixture-human',
        ...relative(actor, 5, 0, 40), size: 8, value: 8, expiresAt: room.time + 60 });
    } else {
      if (!actor.alive || !actor.kaiju) throw new Error('Consume the human meal before preparing combat scenarios.');
      Object.assign(actor, { hp: KAIJU_RULES.maxHp, invulnerable: 300, x: 7200, y: 8500, depth: 40, pitch: 0, stamina: 100 });
      idle(room, actor);
      room.kaiju.units.length = room.kaiju.projectiles.length = room.kaiju.blasts.length = 0;
      // Combat-target checks must not accidentally select another joined giant
      // standing on the actor's fixture origin. Collateral scenarios position
      // their observer explicitly and deliberately keep this behavior enabled.
      if (action === 'melee' || action === 'breath' || action === 'showcase') {
        let index = 0;
        for (const other of room.players.values()) {
          if (other.id === actor.id) continue;
          Object.assign(other, relative(actor, -1200, 700 + index++ * 350, other.depth ?? 40));
          idle(room, other);
        }
      }
      if (action === 'melee') room.kaiju.units.push(unit(room, actor, 'tank', 180, 0, 95));
      if (action === 'breath') {
        actor.kaiju.atomicReadyAt = room.time;
        for (let i = 0; i < 3; i++) room.kaiju.units.push(unit(room, actor, 'ship', 550 + i * 140, (i - 1) * 45));
      }
      if (action === 'showcase') {
        const placements: { kind: MilitaryKind; forward: number; side: number; depth: number; hp: number; size: number }[] = [
          { kind: 'ship', forward: 560, side: -240, depth: 0, hp: 190, size: 65 },
          { kind: 'helicopter', forward: 650, side: 220, depth: -200, hp: 145, size: 45 },
          { kind: 'tank', forward: 760, side: 0, depth: -12, hp: 250, size: 48 },
          { kind: 'fighter', forward: 850, side: -200, depth: -320, hp: 150, size: 48 },
          { kind: 'submarine', forward: 620, side: 170, depth: 120, hp: 300, size: 65 },
        ];
        for (const placement of placements) room.kaiju.units.push({
          ...unit(room, actor, placement.kind, placement.forward, placement.side, placement.hp),
          depth: placement.depth, size: placement.size,
        });
      }
      if (action === 'collateral-breath' || action === 'collateral-shell') {
        if (!selected.observer) throw new Error('Join a second browser player before preparing collateral damage.');
        if (selection.preserveObserverKaiju && (!selected.observer.alive || !selected.observer.kaiju)) throw new Error('preserveObserverKaiju requires a living mutated observer.');
        const observer = selection.preserveObserverKaiju ? selected.observer : ordinary(room, selected.observer);
        clearOrdinaryEntities(room);
        Object.assign(observer, relative(actor, action === 'collateral-breath' ? 800 : 230, 0, 40), { invulnerable: 0, hp: observer.kaiju ? KAIJU_RULES.maxHp : 100 });
        if (observer.kaiju) record.note = 'A second living giant with 1600 HP and no invulnerability is placed in the atomic cone; real browser casting must reduce its HP to 1300.';
        idle(room, observer);
        if (action === 'collateral-breath') actor.kaiju.atomicReadyAt = room.time;
        else {
          const source = unit(room, actor, 'ship', 800);
          room.kaiju.units.push(source);
          room.kaiju.projectiles.push({ id: `browser-fixture-shell-${++fixtureSequence}`, kind: 'shell', sourceId: source.id, targetId: actor.id,
            ...relative(actor, 450, 0, 40), velocity: { x: -Math.cos(actor.angle) * 450, y: -Math.sin(actor.angle) * 450, depth: 0 },
            damage: 35, radius: 18, expiresAt: room.time + 10 });
        }
      }
      if (action === 'stages') {
        record.stagesStartedAt = room.time;
        record.seenKinds.clear(); record.stageHistory.length = 0;
        actor.kaiju.startedAt = room.time;
        room.kaiju.emergency = { startedAt: room.time, level: 0, nextEscalationAt: room.time + KAIJU_RULES.escalationSeconds,
          activePlayerIds: [...room.players.values()].filter(player => player.alive && player.kaiju).map(player => player.id) };
        for (const player of room.players.values()) player.invulnerable = 300;
      }
      if (action === 'death') {
        actor.hp = 1; actor.invulnerable = 0;
        room.kaiju.projectiles.push({ id: `browser-fixture-fatal-${++fixtureSequence}`, kind: 'shell', sourceId: 'browser-fixture-military', targetId: actor.id,
          x: actor.x, y: actor.y, depth: actor.depth, velocity: { x: 0, y: 0, depth: 0 }, damage: 2000, radius: 18, expiresAt: room.time + 10 });
      }
    }
    event(room, { type: 'fixture-prepared', action, actorId: actor.id, observerId: selected.observer?.id, note: record.note });
    return snapshot(room);
  };
  const readSelection = async (request: http.IncomingMessage): Promise<Selection> => {
    if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('Fixture mutations require application/json.');
    let body = '';
    for await (const chunk of request) { body += chunk.toString(); if (body.length > 2048) throw new Error('Fixture body is too large.'); }
    const value: unknown = JSON.parse(body || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'preserveObserverKaiju' ? typeof entry !== 'boolean' : !['actorId', 'observerId', 'room'].includes(key) || typeof entry !== 'string') throw new Error('Invalid fixture selection.');
    }
    return value as Selection;
  };
  const control = http.createServer(async (request, response) => {
    try {
      // Browser-origin requests cannot mutate fixtures; the Node test runner uses this listener.
      if (request.headers.origin) throw new Error('Fixture controls are for the local test runner only.');
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      let result: unknown;
      if (request.method === 'GET' && url.pathname === '/state') result = snapshot(url.searchParams.has('room') ? game.rooms.get(url.searchParams.get('room')!) : [...game.rooms.values()][0]);
      else if (request.method === 'POST') result = prepare(url.pathname.slice(1), await readSelection(request));
      else { response.writeHead(405); response.end('Use GET /state or POST /<fixture>.'); return; }
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(result));
    } catch (error) {
      response.writeHead(400, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: String(error) }));
    }
  });
  const gamePort = await game.listen();
  try {
    await new Promise<void>((resolve, reject) => { control.once('error', reject); control.listen(options.controlPort ?? 8791, '127.0.0.1', () => { control.off('error', reject); resolve(); }); });
  } catch (error) { await game.close(); throw error; }
  const observer = setInterval(() => { for (const room of game.rooms.values()) observe(room); }, 25);
  observer.unref();
  const address = control.address();
  return { gamePort, controlPort: typeof address === 'object' && address ? address.port : options.controlPort ?? 8791,
    async close() { clearInterval(observer); await new Promise<void>(resolve => control.close(() => resolve())); await game.close(); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = await startKaijuBrowserServer();
  console.log(JSON.stringify({ game: `http://127.0.0.1:${fixture.gamePort}`, control: `http://127.0.0.1:${fixture.controlPort}`, profiles: 'memory-only', clock: 'real-time', purpose: 'isolated browser integration fixtures' }));
  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
    if (closing) return; closing = true;
    void fixture.close().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
  });
}
