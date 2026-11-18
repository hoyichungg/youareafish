import type { OceanEvent, RoomSnapshot } from './types';

/** Gentle game currents; these values are not a physical ocean simulation. */
export const OCEAN_CURRENT_RULES = {
  eventSpeed: 40, windSpeed: 45, responseSeconds: 1.4, windDepthScale: 600,
  maximumForce: 42, maximumSwimFraction: .22,
  movingAlong: .55, movingAcross: .25, idleFraction: .3, boostFraction: .65,
} as const;
export type HorizontalCurrent = { x: number; y: number };
export type OceanCurrentField = { event: HorizontalCurrent; wind: HorizontalCurrent };
type Weather = Pick<NonNullable<RoomSnapshot['weather']>, 'intensity' | 'direction'>;
export type PlayerCurrentOptions = {
  depth: number; normalSwimSpeed: number; angle: number; moving: boolean; boosting: boolean;
  movementStrength?: number;
};
const finite = (value: number, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function advanceOceanCurrent(field: OceanCurrentField, event: Pick<OceanEvent, 'kind' | 'direction'>, weather: Weather, dt: number): OceanCurrentField {
  const blend = 1-Math.exp(-clamp(finite(dt), 0, .25)/OCEAN_CURRENT_RULES.responseSeconds);
  const advance = (previous: HorizontalCurrent, direction: HorizontalCurrent, strength: number): HorizontalCurrent => {
    const x = finite(direction.x), y = finite(direction.y), length = Math.hypot(x, y);
    const factor = length > 0 ? strength/length : 0;
    return { x: finite(previous.x)+(x*factor-finite(previous.x))*blend, y: finite(previous.y)+(y*factor-finite(previous.y))*blend };
  };
  return {
    event: advance(field.event, event.direction, event.kind === 'current' ? OCEAN_CURRENT_RULES.eventSpeed : 0),
    wind: advance(field.wind, weather.direction, clamp(finite(weather.intensity), 0, 1)*OCEAN_CURRENT_RULES.windSpeed),
  };
}

/** Only a bounded horizontal disturbance; movement, heading and capture permissions stay authoritative. */
export function getPlayerCurrent(field: OceanCurrentField, player: PlayerCurrentOptions): HorizontalCurrent {
  const windDepth = Math.exp(-Math.max(0, finite(player.depth))/OCEAN_CURRENT_RULES.windDepthScale);
  let x = finite(field.event.x)+finite(field.wind.x)*windDepth;
  let y = finite(field.event.y)+finite(field.wind.y)*windDepth;
  const magnitude = Math.hypot(x, y);
  if (magnitude === 0) return { x: 0, y: 0 };
  const cap = Math.min(OCEAN_CURRENT_RULES.maximumForce, Math.max(0, finite(player.normalSwimSpeed))*OCEAN_CURRENT_RULES.maximumSwimFraction);
  const scale = Math.min(1, cap/magnitude); x *= scale; y *= scale;
  const strength = player.moving ? clamp(finite(player.movementStrength ?? 1), 0, 1) : 0;
  const along = OCEAN_CURRENT_RULES.idleFraction+(OCEAN_CURRENT_RULES.movingAlong-OCEAN_CURRENT_RULES.idleFraction)*strength;
  const across = OCEAN_CURRENT_RULES.idleFraction+(OCEAN_CURRENT_RULES.movingAcross-OCEAN_CURRENT_RULES.idleFraction)*strength;
  const cosine = Math.cos(finite(player.angle)), sine = Math.sin(finite(player.angle));
  const forward = x*cosine+y*sine, sideways = -x*sine+y*cosine;
  const resistance = player.boosting && player.moving ? OCEAN_CURRENT_RULES.boostFraction : 1;
  return { x: (forward*cosine*along-sideways*sine*across)*resistance, y: (forward*sine*along+sideways*cosine*across)*resistance };
}
