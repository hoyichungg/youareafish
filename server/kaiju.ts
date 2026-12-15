import { seafloorDepth } from '../shared/ecology.ts';
import { GIANT_SOLE_HEIGHT, giantFloorDepth, idleGiant } from '../shared/giant-locomotion.ts';
import { WORLD, type Player, type Vec, type InputState } from '../shared/types.ts';
import { KAIJU_RULES, MILITARY_ORDER, MILITARY_LABELS, atomicOrigin, emergencyLevel, isInsideAtomicBreath,
  type EmergencyState, type MilitaryKind, type MilitaryUnit, type MilitaryProjectile, type KaijuBlast } from '../shared/kaiju.ts';

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const approach = (from: number, to: number, amount: number) => clamp(to, from - amount, from + amount);
const SURFACE_DEPTH = 20;
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, (a.depth ?? 0) - (b.depth ?? 0));
const UNIT_RULES: Record<MilitaryKind, { hp: number; size: number; depth: number; speed: number; interval: number; damage: number; projectileSpeed: number; weapon: MilitaryProjectile['kind'] }> = {
  ship: { hp: 190, size: 65, depth: 0, speed: 90, interval: 3.8, damage: 32, projectileSpeed: 430, weapon: 'shell' },
  helicopter: { hp: 145, size: 45, depth: -260, speed: 155, interval: 2.8, damage: 25, projectileSpeed: 480, weapon: 'missile' },
  tank: { hp: 250, size: 48, depth: -12, speed: 0, interval: 4.1, damage: 55, projectileSpeed: 550, weapon: 'shell' },
  fighter: { hp: 150, size: 48, depth: -400, speed: 300, interval: 2.5, damage: 36, projectileSpeed: 620, weapon: 'missile' },
  submarine: { hp: 300, size: 65, depth: 350, speed: 115, interval: 3.5, damage: 65, projectileSpeed: 290, weapon: 'torpedo' },
};

function segmentDistance(start: Vec, end: Vec, point: Vec): number {
  const dx = end.x - start.x, dy = end.y - start.y, dz = (end.depth ?? 0) - (start.depth ?? 0);
  const squared = dx * dx + dy * dy + dz * dz;
  const t = squared > 0 ? clamp(((point.x - start.x) * dx + (point.y - start.y) * dy + ((point.depth ?? 0) - (start.depth ?? 0)) * dz) / squared, 0, 1) : 0;
  return Math.hypot(start.x + dx * t - point.x, start.y + dy * t - point.y, (start.depth ?? 0) + dz * t - (point.depth ?? 0));
}

/** Room-local, server-owned military encounter. Client messages never create units or mutation. */
export class KaijuEncounter {
  readonly units: MilitaryUnit[] = [];
  readonly projectiles: MilitaryProjectile[] = [];
  readonly blasts: KaijuBlast[] = [];
  emergency: EmergencyState | undefined;
  private sequence = 0;
  private nextSpawnAt = 0;
  private spawnCursor = 0;
  private lastMeleeAt = new Map<string, number>();

  constructor(private readonly random: () => number = Math.random) {}

  mutate(player: Player, time: number): boolean {
    if (!player.alive || player.kaiju) return false;
    player.kaiju = { startedAt: time, kills: 0, atomicReadyAt: time, atomicUntil: 0, locomotion: idleGiant() };
    player.size = KAIJU_RULES.size; player.hp = KAIJU_RULES.maxHp;
    player.stamina = 100; player.invulnerable = 3; player.poison = null;
    const standingDepth = giantFloorDepth(player) - GIANT_SOLE_HEIGHT;
    player.depth = clamp(player.depth ?? 40, SURFACE_DEPTH, Math.min(KAIJU_RULES.maximumDepth, standingDepth));
    player.pitch = 0; player.boosting = false; player.boostExhausted = false;
    player.fishing = null; player.netCapture = null; player.airborne = null; player.seagullStruggle = null;
    this.blast(player, time, 220, 'impact');
    return true;
  }

  move(player: Player, input: InputState, dt: number): void {
    if (!player.kaiju || dt <= 0) return;
    const previous = player.kaiju.locomotion ?? idleGiant();
    const travel = KAIJU_RULES.speed * (player.boosting ? KAIJU_RULES.boostMultiplier : 1) * dt;
    const { x, y, depth = 40, angle, size } = player;
    player.x = clamp(x + input.x * travel, size + 10, WORLD.width - size - 10);
    player.y = clamp(y + input.y * travel, size + 35, WORLD.height - size - 25);

    // The head can break the surface in these shallows. Use a wider exit band
    // so small seabed ripples do not repeatedly interrupt a walking stride.
    const floor = giantFloorDepth(player), standingDepth = floor - GIANT_SOLE_HEIGHT;
    const dive = input.dive ?? 0;
    const wading = floor <= size * (previous.mode === 'grounded' ? 3.29 : 3.15) && dive >= -.12;
    let limit = Math.min(KAIJU_RULES.maximumDepth, standingDepth);
    if (!wading && (dive > 0 || previous.lift < 0)) {
      const reach = 1.8 * size;
      const ahead = seafloorDepth(player.x + Math.cos(angle) * reach, player.y + Math.sin(angle) * reach);
      limit = Math.min(limit, ahead - 1.2 * size);
    }
    const request = depth + dive * travel;
    player.depthLimited = dive > 0 && request > limit + .001;
    // Settle onto the bed gradually. Leaving the shelf never drags a swimmer
    // down with it, and surfacing input can lift both feet clear of the bed.
    player.depth = approach(depth, wading ? standingDepth : clamp(request, SURFACE_DEPTH, limit), travel);

    // Use measured displacement so blocked controls and automatic settling
    // cannot drive a walking cycle or tilt a motionless swimmer.
    const dx = (player.x - x) / travel, dy = (player.y - y) / travel;
    const lift = wading || !dive ? 0 : clamp((depth - player.depth) / travel, Math.min(0, -dive), Math.max(0, -dive));
    const speed = Math.min(1, Math.hypot(dx, dy, lift));
    const swimming = !wading && speed > .04;
    const swim = approach(previous.swim, swimming ? 1 : 0, dt * 2);
    const grounded = wading && swim === 0 && player.depth === standingDepth;
    player.kaiju.locomotion = {
      mode: grounded ? 'grounded' : swimming ? 'swimming' : 'treading',
      swim, speed: approach(previous.speed, speed, dt * 5),
      stride: approach(previous.stride, clamp(dx * Math.cos(angle) + dy * Math.sin(angle), -1, 1), dt * 5),
      lift: approach(previous.lift, lift, dt * 4),
    };
  }

  private blast(position: Vec, time: number, radius: number, kind: KaijuBlast['kind']): void {
    this.blasts.push({ id: `kaiju-blast-${++this.sequence}`, x: position.x, y: position.y, depth: position.depth ?? 0, at: time, radius, kind });
    if (this.blasts.length > KAIJU_RULES.maximumBlasts) this.blasts.splice(0, this.blasts.length - KAIJU_RULES.maximumBlasts);
  }

  sync(players: Map<string, Player>, time: number): Player[] {
    const active = [...players.values()].filter(player => player.alive && player.kaiju);
    const ids = new Set(active.map(player => player.id));
    for (const id of this.lastMeleeAt.keys()) if (!ids.has(id)) this.lastMeleeAt.delete(id);
    if (!active.length) {
      this.emergency = undefined; this.units.length = 0; this.projectiles.length = 0;
      this.blasts.length = 0; this.nextSpawnAt = 0; this.spawnCursor = 0;
      return active;
    }
    const startedAt = this.emergency?.startedAt ?? Math.min(...active.map(player => player.kaiju!.startedAt));
    const level = emergencyLevel(time - startedAt);
    this.emergency = { startedAt, level, nextEscalationAt: startedAt + level * KAIJU_RULES.escalationSeconds, activePlayerIds: [...ids] };
    for (let index = this.units.length - 1; index >= 0; index--) {
      const unit = this.units[index];
      if (!ids.has(unit.targetId)) unit.targetId = active[index % active.length].id;
    }
    for (let index = this.projectiles.length - 1; index >= 0; index--) {
      if (!ids.has(this.projectiles[index].targetId)) this.projectiles.splice(index, 1);
    }
    return active;
  }

  private spawn(kind: MilitaryKind, player: Player, time: number): void {
    if (this.units.length >= KAIJU_RULES.maximumUnits) return;
    const rules = UNIT_RULES[kind], angle = this.random() * Math.PI * 2;
    const radius = KAIJU_RULES.spawnDistance + this.random() * 220;
    const x = clamp(player.x + Math.cos(angle) * radius, 180, WORLD.width - 180);
    const y = clamp(player.y + Math.sin(angle) * radius, 180, WORLD.height - 180);
    const depth = kind === 'submarine' ? Math.max(70, Math.min(rules.depth, seafloorDepth(x, y) - 90)) : rules.depth;
    const power = Math.min(3, 1 + Math.max(0, (this.emergency?.level ?? 1) - 5) * .08);
    const maxHp = Math.round(rules.hp * power);
    this.units.push({ id: `military-${++this.sequence}`, kind, x, y, depth, angle: angle + Math.PI,
      size: rules.size, hp: maxHp, maxHp, targetId: player.id, fireAt: time + 1.5 + this.random() });
  }

  private destroy(unit: MilitaryUnit, player: Player, time: number): void {
    const index = this.units.indexOf(unit);
    if (index < 0 || !player.kaiju) return;
    this.units.splice(index, 1); player.kaiju.kills++;
    player.hp = Math.min(KAIJU_RULES.maxHp, player.hp + KAIJU_RULES.killHealing);
    this.blast(unit, time, unit.size * 2, 'destroy');
  }

  private hurt(player: Player, damage: number, time: number, reason: string, kill: (player: Player, reason: string) => void): void {
    if (!player.alive || player.invulnerable > 0) return;
    player.hp = Math.max(0, player.hp - damage); player.lastHitAt = time; player.invulnerable = .12;
    if (player.hp <= 0) kill(player, reason);
  }

  attack(player: Player, input: InputState, time: number, players: Map<string, Player>, kill: (player: Player, reason: string) => void): void {
    if (!player.alive || !player.kaiju) return;
    if (input.atomicBreath && time + 1e-8 >= player.kaiju.atomicReadyAt) {
      const pitch = player.pitch ?? 0;
      const heading = { x: Math.cos(player.angle) * Math.cos(pitch), y: Math.sin(player.angle) * Math.cos(pitch), depth: -Math.sin(pitch) };
      const origin = atomicOrigin(player);
      player.kaiju.atomicReadyAt = time + KAIJU_RULES.atomicCooldown;
      player.kaiju.atomicUntil = time + KAIJU_RULES.atomicDuration;
      player.kaiju.atomicHeading = heading; player.kaiju.atomicOrigin = origin;
      for (const unit of [...this.units]) {
        if (!isInsideAtomicBreath(origin, heading, unit)) continue;
        unit.hp = Math.max(0, unit.hp - KAIJU_RULES.atomicDamage); unit.lastHitAt = time;
        this.blast(unit, time, unit.size * 1.1, 'impact');
        if (unit.hp <= 0) this.destroy(unit, player, time);
      }
      for (const victim of players.values()) {
        if (victim.id === player.id || !victim.alive || !isInsideAtomicBreath(origin, heading, victim)) continue;
        this.hurt(victim, KAIJU_RULES.atomicDamage, time, `被${player.name}的原子吐息波及`, kill);
        this.blast(victim, time, victim.size + 35, 'impact');
      }
    }
    if (!input.bite || time - (this.lastMeleeAt.get(player.id) ?? -Infinity) < KAIJU_RULES.meleeCooldown - 1e-8) return;
    this.lastMeleeAt.set(player.id, time);
    let target: MilitaryUnit | Player | undefined, nearest = Infinity;
    for (const unit of [...this.units, ...[...players.values()].filter(victim => victim.id !== player.id && victim.alive)]) {
      if (input.biteTargetId && input.biteTargetId !== unit.id) continue;
      const d = distance(player, unit), dx = unit.x - player.x, dy = unit.y - player.y;
      const facing = dx * Math.cos(player.angle) + dy * Math.sin(player.angle);
      if (d > KAIJU_RULES.meleeRange + unit.size || facing < -unit.size) continue;
      if (d < nearest) { nearest = d; target = unit; }
    }
    if (!target) { player.lastAttack = { id: ++this.sequence, at: time, kind: 'miss' }; return; }
    const damage = Math.min(target.hp, KAIJU_RULES.meleeDamage);
    if ('alive' in target) this.hurt(target, damage, time, `被${player.name}的巨獸爪擊擊倒`, kill);
    else { target.hp -= damage; target.lastHitAt = time; }
    player.lastAttack = { id: ++this.sequence, at: time, kind: target.hp <= 0 ? 'kill' : 'hit', targetId: target.id, damage, targetHp: target.hp, targetMaxHp: 'alive' in target ? target.kaiju ? KAIJU_RULES.maxHp : 100 : target.maxHp };
    this.blast(target, time, target.size * .8, 'impact');
    if (target.hp <= 0 && !('alive' in target)) this.destroy(target, player, time);
  }

  update(players: Map<string, Player>, time: number, dt: number, kill: (player: Player, reason: string) => void): void {
    const previousLevel = this.emergency?.level ?? 0;
    const active = this.sync(players, time);
    if (!active.length || !this.emergency) return;
    const level = this.emergency.level;
    const available = MILITARY_ORDER.slice(0, Math.min(level, MILITARY_ORDER.length));
    if (level !== previousLevel && level <= MILITARY_ORDER.length) this.spawn(available[available.length - 1], active[0], time);
    if (time >= this.nextSpawnAt) {
      const desired = Math.min(KAIJU_RULES.maximumUnits, 3 + level * 2 + active.length * 2);
      if (this.units.length < desired) {
        this.spawn(available[this.spawnCursor % available.length], active[this.spawnCursor % active.length], time);
        this.spawnCursor++;
      }
      this.nextSpawnAt = time + Math.max(.65, KAIJU_RULES.spawnSeconds / (1 + (level - 1) * .17));
    }
    for (let index = this.blasts.length - 1; index >= 0; index--) if (time - this.blasts[index].at > 1.3) this.blasts.splice(index, 1);
    for (const unit of [...this.units]) {
      const player = players.get(unit.targetId);
      if (!player?.alive || !player.kaiju) continue;
      const rules = UNIT_RULES[unit.kind], dx = player.x - unit.x, dy = player.y - unit.y;
      const horizontal = Math.hypot(dx, dy) || 1;
      if (horizontal > 2500) { this.units.splice(this.units.indexOf(unit), 1); continue; }
      const chaseAngle = Math.atan2(dy, dx);
      const desired = unit.kind === 'fighter' ? chaseAngle + (horizontal < 600 ? Math.PI / 2 : .2)
        : horizontal > 560 ? chaseAngle : horizontal < 330 ? chaseAngle + Math.PI : chaseAngle + Math.PI / 2;
      const turn = Math.atan2(Math.sin(desired - unit.angle), Math.cos(desired - unit.angle));
      unit.angle += clamp(turn, -dt * 1.7, dt * 1.7);
      unit.x = clamp(unit.x + Math.cos(unit.angle) * rules.speed * dt, 120, WORLD.width - 120);
      unit.y = clamp(unit.y + Math.sin(unit.angle) * rules.speed * dt, 120, WORLD.height - 120);
      if (unit.kind === 'submarine') unit.depth = clamp((unit.depth ?? 350) + clamp((player.depth ?? 40) + 100 - (unit.depth ?? 350), -dt * 55, dt * 55), 65, Math.max(65, seafloorDepth(unit.x, unit.y) - 80));
      if (unit.kind === 'tank') unit.angle = chaseAngle;
      if (time < unit.fireAt || horizontal > 1650 || this.projectiles.length >= KAIJU_RULES.maximumProjectiles) continue;
      const targetDepth = (player.depth ?? 40) - (unit.kind === 'submarine' ? -30 : 40);
      const dz = targetDepth - (unit.depth ?? 0), length = Math.hypot(dx, dy, dz) || 1;
      const power = Math.min(3.5, 1 + (level - 1) * .1);
      this.projectiles.push({ id: `military-projectile-${++this.sequence}`, kind: rules.weapon, sourceId: unit.id, targetId: player.id,
        x: unit.x, y: unit.y, depth: unit.depth ?? 0, velocity: { x: dx / length * rules.projectileSpeed, y: dy / length * rules.projectileSpeed, depth: dz / length * rules.projectileSpeed },
        damage: Math.round(rules.damage * power), radius: unit.kind === 'tank' ? 26 : 17, expiresAt: time + KAIJU_RULES.projectileLifetime });
      unit.fireAt = time + Math.max(.8, rules.interval / (1 + (level - 1) * .06));
    }
    for (let index = this.projectiles.length - 1; index >= 0; index--) {
      const projectile = this.projectiles[index], player = players.get(projectile.targetId);
      if (projectile.expiresAt <= time || !player?.alive || !player.kaiju) { this.projectiles.splice(index, 1); continue; }
      const before = { x: projectile.x, y: projectile.y, depth: projectile.depth ?? 0 };
      if (projectile.kind === 'torpedo') {
        const dx = player.x - projectile.x, dy = player.y - projectile.y, dz = Math.max(30, player.depth ?? 40) - (projectile.depth ?? 0);
        const length = Math.hypot(dx, dy, dz) || 1, blend = Math.min(1, dt * .7), speed = 290;
        projectile.velocity.x += (dx / length * speed - projectile.velocity.x) * blend;
        projectile.velocity.y += (dy / length * speed - projectile.velocity.y) * blend;
        projectile.velocity.depth = (projectile.velocity.depth ?? 0) + (dz / length * speed - (projectile.velocity.depth ?? 0)) * blend;
      }
      projectile.x += projectile.velocity.x * dt; projectile.y += projectile.velocity.y * dt;
      projectile.depth = (projectile.depth ?? 0) + (projectile.velocity.depth ?? 0) * dt;
      let struck: Player | undefined, firstDistance = Infinity;
      for (const candidate of players.values()) {
        if (!candidate.alive) continue;
        const upperBody = { x: candidate.x, y: candidate.y, depth: (candidate.depth ?? 40) - 100 };
        const hitDistance = candidate.kaiju ? Math.min(segmentDistance(before, projectile, candidate), segmentDistance(before, projectile, upperBody)) : segmentDistance(before, projectile, candidate);
        if (hitDistance > candidate.size * .78 + projectile.radius) continue;
        const fromDistance = distance(before, candidate);
        if (fromDistance < firstDistance) { firstDistance = fromDistance; struck = candidate; }
      }
      if (!struck) continue;
      this.projectiles.splice(index, 1);
      const impact = { x: struck.x, y: struck.y, depth: struck.depth ?? 40 };
      this.blast(impact, time, KAIJU_RULES.militaryBlastRadius, 'impact');
      const source = this.units.find(unit => unit.id === projectile.sourceId);
      for (const victim of players.values()) {
        if (!victim.alive || (victim !== struck && distance(victim, impact) > KAIJU_RULES.militaryBlastRadius + victim.size)) continue;
        this.hurt(victim, projectile.damage, time, victim.kaiju ? `哥吉拉遭${source ? MILITARY_LABELS[source.kind] : '軍方'}擊倒` : '遭軍方砲火波及', kill);
      }
    }
    this.sync(players, time);
  }
}
