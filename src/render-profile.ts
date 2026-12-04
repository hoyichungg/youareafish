/** Keep high-density touch screens from spending most of their GPU on extra pixels. */
export interface OceanRenderProfile {
  pixelRatio: number;
  antialias: boolean;
  surfaceSegments: number;
  particleCount: number;
  rainCount: number;
}

export function oceanRenderProfile(devicePixelRatio: number, coarsePointer: boolean): OceanRenderProfile {
  const density = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return {
    pixelRatio: Math.min(density, coarsePointer ? 1.25 : 1.8),
    antialias: !coarsePointer,
    surfaceSegments: coarsePointer ? 96 : 150,
    particleCount: coarsePointer ? 360 : 720,
    rainCount: coarsePointer ? 180 : 420,
  };
}

/**
 * A fixed vertical lens crops most nearby prey on portrait screens. Widen it
 * enough to retain a 36° horizontal view, without an extreme wide-angle lens.
 * The landing composition and landscape chase view retain their original lens.
 */
export function oceanFieldOfView(width: number, height: number, playing: boolean): number {
  if (!playing || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 48;
  const horizontalHalfAngle = 18 * Math.PI / 180;
  const vertical = 2 * Math.atan(Math.tan(horizontalHalfAngle) / (width / height)) * 180 / Math.PI;
  return Math.max(48, Math.min(72, vertical));
}
