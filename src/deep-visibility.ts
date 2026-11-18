import { depthToMeters } from '../shared/ecology';

type Point3 = { x: number; y: number; z: number };
export type DeepVisibility = {
  adaptation: number;
  transmission: number;
  hemisphere: number;
  sunlight: number;
  fill: number;
  nearIntensity: number;
  nearRange: number;
  forwardIntensity: number;
  forwardRange: number;
  fogDensity: number;
};
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const smooth=(from:number,to:number,value:number)=>{const t=clamp((value-from)/(to-from),0,1);return t*t*(3-2*t);};

/** A limited viewing aid, not sunlight or a biological trait of the player fish. */
export function getDeepVisibility({depth,daylight=1,cloudCover=0}:{depth:number;daylight?:number;cloudCover?:number}):DeepVisibility {
  const meters=depthToMeters(Math.max(0,Number.isFinite(depth)?depth:0));
  const day=clamp(Number.isFinite(daylight)?daylight:1,0,1),clouds=clamp(Number.isFinite(cloudCover)?cloudCover:0,0,1);
  const adaptation=smooth(80,850,meters);
  const abyssAdaptation=smooth(1000,8000,meters);
  // Taper the last daylight to zero continuously before the midnight boundary.
  const transmission=Math.exp(-meters/175)*(1-smooth(800,1000,meters));
  return {
    adaptation,transmission,
    hemisphere:.2+adaptation*.08+transmission*(.24+day*1.05),
    sunlight:transmission*(.09+day*3.6)*(1-clouds*.75),
    fill:.24+adaptation*.06+transmission*(.15+day*.7),
    nearIntensity:mix(16000,250000,adaptation)+abyssAdaptation*20000,
    nearRange:mix(1050,1150,adaptation),
    forwardIntensity:adaptation*(220000+abyssAdaptation*20000),
    forwardRange:1000,
    // Fog starts at the camera, already ~650 units behind the fish. Do not erase
    // the player's body before the useful 350–450 units in front of it begin.
    fogDensity:mix(.0008,.00076,adaptation),
  };
}

/** Both lights remain local to the fish, regardless of absolute trench depth. */
export function localVisibilityLights(camera:Point3,fish:Point3,heading:number):{near:Point3;forward:Point3} {
  const angle=Number.isFinite(heading)?heading:0;
  return {
    near:{x:mix(camera.x,fish.x,.72),y:mix(camera.y,fish.y,.72)+80,z:mix(camera.z,fish.z,.72)},
    forward:{x:fish.x+Math.cos(angle)*220,y:fish.y+170,z:fish.z+Math.sin(angle)*220},
  };
}

/** Same squared exponential used by Three's FogExp2, useful for visibility budgets. */
export function fogTransmittance(distance:number,density:number):number {
  return Math.exp(-(Math.max(0,distance)**2*Math.max(0,density)**2));
}
