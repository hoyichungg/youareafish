import { canObserveSpecies, DISCOVERY_RULES } from '../shared/discovery.ts';
import { getSpecies } from '../shared/ecology.ts';
import type { Player } from '../shared/types.ts';
import type { OceanSimulation } from './simulation.ts';

type Observation = { known: Set<string>; pending: Map<string, number>; joinedAt: number; attackId?: number };
type RoomObservations = { room: OceanSimulation; at: number; players: Map<string, Observation> };
export type SpeciesDiscovery = { playerId: string; speciesIds: string[] };

/** Server-only encounter history. Durable ownership belongs to ProfileStore. */
export class SpeciesDiscoveryTracker {
  private readonly rooms = new Map<string, RoomObservations>();

  scan(room: OceanSimulation): SpeciesDiscovery[] {
    let state = this.rooms.get(room.room);
    if (!state || state.room !== room || room.time < state.at) {
      state = { room, at: -Infinity, players: new Map() }; this.rooms.set(room.room, state);
    }
    const elapsed = room.time - state.at;
    if (elapsed < DISCOVERY_RULES.scanSeconds - 1e-8) return [];
    state.at = room.time;
    const results: SpeciesDiscovery[] = [];
    const creatures = [...room.foods, ...room.predators];
    for (const player of room.players.values()) {
      let observation = state.players.get(player.id);
      if (!observation) {
        observation = {known: new Set(), pending: new Map(), joinedAt: player.joinedAt}; state.players.set(player.id, observation);
      }
      if (elapsed > DISCOVERY_RULES.maxGapSeconds || observation.joinedAt !== player.joinedAt) observation.pending.clear();
      observation.joinedAt = player.joinedAt;
      if (!this.canExplore(player)) { observation.pending.clear(); continue; }
      const visible = new Set<string>();
      for (const creature of creatures) {
        if (creature.species && !observation.known.has(creature.species) && canObserveSpecies(player, creature, room.inkClouds)) visible.add(creature.species);
      }
      for (const id of observation.pending.keys()) if (!visible.has(id)) observation.pending.delete(id);
      const newlyFound = new Set<string>();
      for (const id of visible) {
        const since = observation.pending.get(id);
        if (since === undefined) observation.pending.set(id, room.time);
        else if (room.time - since >= DISCOVERY_RULES.observeSeconds - 1e-8) newlyFound.add(id);
      }
      // A successful authoritative bite is also an encounter, even if a tiny prey dies immediately.
      // Eating a dropped piece of meat or a hook's bait never identifies a living species.
      const attack = player.lastAttack;
      if (attack && attack.id !== observation.attackId) {
        observation.attackId = attack.id;
        if ((attack.kind === 'hit' || attack.kind === 'kill') && attack.species && getSpecies(attack.species) && room.time >= attack.at && room.time - attack.at <= DISCOVERY_RULES.maxGapSeconds) newlyFound.add(attack.species);
      }
      const speciesIds = [...newlyFound].filter(id => !observation.known.has(id));
      for (const id of speciesIds) { observation.known.add(id); observation.pending.delete(id); }
      if (speciesIds.length) results.push({playerId: player.id, speciesIds});
    }
    for (const id of state.players.keys()) if (!room.players.has(id)) state.players.delete(id);
    return results;
  }

  forgetPlayer(id: string): void { for (const state of this.rooms.values()) state.players.delete(id); }
  forgetRoom(roomId: string): void { this.rooms.delete(roomId); }

  private canExplore(player: Player): boolean {
    return player.alive && player.hp > 0 && (player.depth ?? 260) >= 0 && !player.fishing && !player.netCapture && !player.airborne && !player.seagullStruggle;
  }
}
