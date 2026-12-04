import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { depthToMeters, getSpecies, seafloorDepth } from '../shared/ecology';
import { createOceanTerrain, NURSERY_SCENE_ANCHOR } from './ocean-terrain';
import { MarineSpeciesRenderer } from './species-renderer';
import { createBasicFish } from './basic-fish-model';
import { WoundRenderer } from './wound-renderer';
import { InkRenderer } from './ink-renderer';
import { BioluminescenceRenderer } from './bioluminescence-renderer';
import { CastNetModel } from './cast-net-model';
import { createFishingBoat,type FishingBoatModel } from './surface-vessel-model';
import { SurfaceActorsRenderer } from './surface-actors-renderer';
import { createKaijuModel, animateKaiju, type KaijuAnimationRig } from './kaiju-model';
import { KaijuBattleRenderer } from './kaiju-renderer';
import { CreatureMotionTracker,creatureHitStrength } from './creature-motion';
import { NpcHuntRenderer } from './npc-hunt-renderer';
import { getDeepVisibility, localVisibilityLights } from './deep-visibility';
import { getNetRadiusAtDepth } from '../shared/net';
import { VegetationOcclusion } from './vegetation-occlusion';
import { oceanFieldOfView, oceanRenderProfile, type OceanRenderProfile } from './render-profile';
import { mobileControlInstruction } from './control-instructions';
import type { HuntView } from './hunt-assist';
import { availableHuntTargets, isHuntTargetObscured } from './hunt-targets';
import './hunt-reticle.css';
import { createPlayableFish } from './player-fish-models';
import { createShark } from './shark-shapes';
import { SharkMotionTracker, animateSharkRig, limitSharkOrientation, type SharkAnimationRig } from './shark-motion';
import { creatureAttackPhase } from './npc-attack-cues';
import { HOOK_BAIT_ANCHOR, HOOK_EYE, HOOK_TIP, HOOK_CURVE, HOOK_WIRE_RADIUS, createHookBaitGeometry, attachHookTip, hookEyeWorld } from './hook-geometry';
import { WORLD, HAZARD_RETRIEVE_SECONDS, FISHING_CAUGHT_ANIMATION_SECONDS, SEAGULL_CARRY_ANIMATION_SECONDS, NET_CAUGHT_ANIMATION_SECONDS, type Player, type RoomSnapshot, type Vec, type Hazard } from '../shared/types';

type FishModel = Partial<SharkAnimationRig> & {
  group: THREE.Group; tail: THREE.Group; fins: THREE.Group[]; ring?: THREE.Mesh;
  species?: string;
  kaijuRig?: KaijuAnimationRig;
  name?: HTMLDivElement; angle: number; mouth?: THREE.Mesh; body?: THREE.Mesh; lastMealId?: number; biteAt?: number; lastAttackId?: number; attackAt?: number; lastCarryOffset?: THREE.Vector3; wasAirborne?: boolean; waterTrail?: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>; lastAnchor?: THREE.Vector3; lastMouth?: THREE.Vector3; lastHookId?: string;
};
type BirdModel = { group: THREE.Group; wings: THREE.Group[]; angle: number };
type WaterEffect = { group: THREE.Group; droplets: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>; origin: THREE.Vector3; at: number; strength: number };
type FishermanRig = FishingBoatModel;
type HazardModel = {
  group: THREE.Group; gear: THREE.Group; line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  splash: THREE.Group; buoy: THREE.Group; fisherman: FishermanRig; ownsFisherman: boolean; upperLine: THREE.Line<THREE.BufferGeometry,THREE.LineBasicMaterial>; net?: CastNetModel;
  previousState?: Hazard['state']; retrieveFrom?: THREE.Vector3; lastAttachedId?: string; broken: boolean;
};
type FishingEffect = {
  group: THREE.Group; line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  particles: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  origin: THREE.Vector3; anchor: THREE.Vector3; at: number; kind: 'escaped' | 'caught';
};
const WATER_TOP = 700;
const rnd = (seed: number) => { const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
const lerpAngle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const toWorld = (v: Vec) => new THREE.Vector3(v.x - WORLD.width / 2, WATER_TOP - (v.depth ?? 260), v.y - WORLD.height / 2);

/** Genuine WebGL 3D rendering. Simulation axes x/y/depth map to scene x/z/-y. */
export class OceanRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly renderProfile: OceanRenderProfile;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(48, 1, 5, 9000);
  private readonly environment = new THREE.Group();
  private readonly sky = new THREE.Group();
  private readonly surface: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly actors = new THREE.Group();
  private readonly attractGroup = new THREE.Group();
  private readonly fishModels = new Map<string, FishModel>();
  private readonly birdModels = new Map<string, BirdModel>();
  private readonly waterEffects = new Map<string, WaterEffect>();
  private readonly lastAirborneResults = new Map<string, number>();
  private readonly hazardModels = new Map<string, HazardModel>();
  private readonly fishingEffects = new Map<string, FishingEffect>();
  private readonly lastFishingResults = new Map<string, number>();
  private readonly demoFish: FishModel[] = [];
  private readonly plants: THREE.Group[] = [];
  private readonly vegetation = new VegetationOcclusion();
  private readonly lookAt = new THREE.Vector3(NURSERY_SCENE_ANCHOR.x, 270, NURSERY_SCENE_ANCHOR.z);
  private readonly temp = new THREE.Object3D();
  private readonly labels = document.createElement('div');
  private readonly huntReticle = document.createElement('div');
  private huntView: HuntView = { phase: 'idle' };
  private readonly marineLife: MarineSpeciesRenderer;
  private readonly wounds: WoundRenderer;
  private readonly ink: InkRenderer;
  private readonly bioluminescence: BioluminescenceRenderer;
  private readonly surfaceActors: SurfaceActorsRenderer;
  private readonly kaijuBattle: KaijuBattleRenderer;
  private readonly predatorMotion = new CreatureMotionTracker();
  private readonly sharkMotion = new SharkMotionTracker();
  private readonly npcHunts: NpcHuntRenderer;
  private surfaceViewBlend=0;
  private readonly surfaceViewTarget=new THREE.Vector3();
  private readonly hemisphere = new THREE.HemisphereLight('#c6efdf', '#19414c', 2.1);
  private readonly sunLight = new THREE.DirectionalLight('#ffefd0', 3.6);
  private readonly fillLight = new THREE.DirectionalLight('#5fceda', 1.6);
  private readonly viewLight = new THREE.PointLight('#a9c4d1', 22000, 1400, 2);
  private readonly forwardViewLight = new THREE.PointLight('#98becb', 0, 1000, 2);
  private readonly rain: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly sunBeams: THREE.Mesh[] = [];
  private readonly terrainTiles: THREE.Mesh[] = [];
  private weatherStrength = 0;
  private readonly observer: ResizeObserver;
  private readonly particles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private snapshot: RoomSnapshot | null = null;
  private playerId: string | null = null;
  private width = 1;
  private height = 1;
  private lastTime = 0;
  private snapshotReceivedAt = 0;
  private visualTime = 0;
  private snapCamera = false;
  private chaseHeading = 0;
  private damageUntil = 0;
  private readonly baseFog = new THREE.Color('#07353e');

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderProfile = oceanRenderProfile(window.devicePixelRatio, window.matchMedia('(pointer: coarse)').matches);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.renderProfile.antialias, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.renderProfile.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.scene.background = this.baseFog.clone();
    this.scene.fog = new THREE.FogExp2(this.baseFog, .00076);
    this.scene.add(this.environment, this.actors, this.attractGroup);
    this.sunLight.position.set(-350, 1400, 550); this.fillLight.position.set(600, 440, -600);
    this.scene.add(this.hemisphere, this.sunLight, this.fillLight, this.viewLight, this.forwardViewLight);
    const warm = new THREE.PointLight('#ffd78e', 160000, 900, 2); warm.position.set(NURSERY_SCENE_ANCHOR.x + 330, 490, NURSERY_SCENE_ANCHOR.z + 250); this.attractGroup.add(warm);
    this.createEnvironment();
    this.surface = this.createSeaSurface(); this.scene.add(this.surface, this.sky);
    this.createSky();
    this.particles = this.createParticles();
    this.scene.add(this.particles);
    this.marineLife = new MarineSpeciesRenderer(this.actors);
    this.wounds = new WoundRenderer(this.actors);
    this.ink = new InkRenderer(this.actors);
    this.bioluminescence = new BioluminescenceRenderer(this.actors);
    this.surfaceActors=new SurfaceActorsRenderer(this.actors);
    this.kaijuBattle=new KaijuBattleRenderer(this.actors,this.labels,window.matchMedia('(pointer: coarse)').matches);
    this.npcHunts=new NpcHuntRenderer(this.actors);
    this.rain = this.createRain(); this.scene.add(this.rain);
    this.camera.position.set(NURSERY_SCENE_ANCHOR.x, 530, NURSERY_SCENE_ANCHOR.z + 1130);
    this.camera.lookAt(this.lookAt);
    this.createAttractFish();
    Object.assign(this.labels.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '1', overflow: 'hidden' });
    this.labels.setAttribute('aria-hidden', 'true');
    this.huntReticle.className = 'hunt-reticle'; this.huntReticle.hidden = true;
    this.huntReticle.append(document.createElement('span')); this.labels.append(this.huntReticle);
    this.canvas.parentElement?.append(this.labels);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width); this.height = Math.max(1, rect.height);
    this.renderer.setSize(this.width, this.height, false);
    this.updateProjection();
  }

  private updateProjection(): void {
    this.camera.aspect = this.width / this.height;
    this.camera.fov = oceanFieldOfView(this.width, this.height, !!this.snapshot);
    this.camera.updateProjectionMatrix();
  }

  setState(snapshot: RoomSnapshot | null, playerId: string | null): void {
    const previous = this.snapshot?.players.find(p => p.id === this.playerId);
    const next = snapshot?.players.find(p => p.id === playerId);
    if (previous && next && next.hp < previous.hp) this.damageUntil = performance.now() + 600;
    if ((!this.snapshot && snapshot) || !!previous?.kaiju !== !!next?.kaiju) this.snapCamera = true;
    const modeChanged = !!this.snapshot !== !!snapshot;
    this.snapshot = snapshot; this.playerId = playerId; this.snapshotReceivedAt = performance.now();
    if (modeChanged) this.updateProjection();
    this.actors.visible = !!snapshot;
    this.attractGroup.visible = !snapshot;
    this.labels.style.display = snapshot ? '' : 'none';
    if (!snapshot) {
      for (const model of this.fishModels.values()) this.removeModel(model);
      this.fishModels.clear();
      for (const model of this.birdModels.values()) { this.actors.remove(model.group); this.disposeObject(model.group); }
      this.birdModels.clear();
      for (const effect of this.waterEffects.values()) { this.actors.remove(effect.group); this.disposeObject(effect.group); }
      this.waterEffects.clear(); this.lastAirborneResults.clear();
      for (const model of this.hazardModels.values()) this.removeHazard(model);
      this.hazardModels.clear();
      for (const effect of this.fishingEffects.values()) { this.actors.remove(effect.group); this.disposeObject(effect.group); }
      this.fishingEffects.clear(); this.lastFishingResults.clear();
      this.marineLife.clear();
      this.predatorMotion.clear();
      this.sharkMotion.clear();
      this.npcHunts.clear();
      this.wounds.clear();
      this.bioluminescence.clear();
      this.ink.clear();this.surfaceActors.clear();this.kaijuBattle.clear();this.surfaceViewBlend=0;
    }
  }

  getCamera(): Vec & { scale: number } {
    return { x: this.lookAt.x + WORLD.width / 2, y: this.lookAt.z + WORLD.height / 2, depth: WATER_TOP - this.lookAt.y, scale: this.height / 850 };
  }

  setHuntView(view: HuntView): void {
    this.huntView = view;
    if (!view.targetId) this.huntReticle.hidden = true;
  }

  render(now: number): void {
    const dt = Math.min((now - (this.lastTime || now - 16)) / 1000, .08);
    this.lastTime = now;
    const time = now / 1000;
    if (this.snapshot) { this.visualTime = this.snapshot.time + Math.min(.15, Math.max(0, (now - this.snapshotReceivedAt) / 1000)); this.updateWorld(time, dt); }
    else this.updateAttract(time, dt);
    this.updateEnvironment(time, dt);
    const playerModel = this.playerId ? this.fishModels.get(this.playerId) : undefined;
    const visibleHero=this.snapshot?playerModel:this.demoFish[0];
    this.vegetation.update(this.camera.position,visibleHero?.group.position,visibleHero?.group.scale.x??16,dt);
    const fog = this.scene.fog as THREE.FogExp2;
    if (this.damageUntil > now) fog.color.lerp(new THREE.Color('#934e4a'), (this.damageUntil - now) / 600 * .45);
    (this.scene.background as THREE.Color).copy(fog.color);
    if(this.snapshot)this.bioluminescence.update([...this.snapshot.foods,...this.snapshot.predators],this.camera,{
      time:this.visualTime,inkClouds:this.snapshot.inkClouds??[],fogDensity:fog.density,
      viewportHeight:this.height,pixelRatio:this.renderer.getPixelRatio(),
      resolveMatrix:(id,attachment)=>{
        const marine=this.marineLife.getMatrix(id,attachment);
        if(marine)return marine;
        const model=this.fishModels.get(id);
        if(!model?.group.visible)return undefined;
        model.group.updateMatrixWorld(true);
        return model.group.matrixWorld;
      },
    });
    this.renderer.render(this.scene, this.camera);
    if (this.snapshot) this.updateLabels();
  }

  destroy(): void {
    this.observer.disconnect(); this.labels.remove();
    this.wounds.clear();
    this.sharkMotion.clear(); this.predatorMotion.clear();
    this.marineLife.dispose();this.bioluminescence.dispose();this.surfaceActors.clear();this.kaijuBattle.dispose();this.npcHunts.dispose();
    this.disposeObject(this.scene);
    this.renderer.dispose();
  }

  private material(color: string | number, roughness = .68, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness: .03, ...extra });
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh {
    const result = new THREE.Mesh(geometry, material);
    result.position.set(x, y, z); parent.add(result); return result;
  }

  private fin(points: [number, number][], thickness: number, material: THREE.Material): THREE.Mesh {
    const shape = new THREE.Shape(); shape.moveTo(...points[0]);
    for (const point of points.slice(1)) shape.lineTo(...point);
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: .035, bevelThickness: .025 });
    geometry.translate(0, 0, -thickness / 2);
    return new THREE.Mesh(geometry, material);
  }

  private createFish(color: string, predator = false, angler = false): FishModel {
    return createBasicFish(color, predator, angler);
  }

  private createAttractFish(): void {
    const definitions: [string, number, number, number, number, number][] = [
      ['#f7bc5d', 305, 355, 60, 84, -.27],
      ['#7ed6cc', 620, 190, -100, 35, 2.9],
      ['#ed9c91', 130, 180, 100, 24, -.4],
      ['#b7a3dd', 490, 470, -240, 23, 3.4],
    ];
    for (const [color, x, y, z, size, angle] of definitions) {
      const model = this.createFish(color); model.group.position.set(x + NURSERY_SCENE_ANCHOR.x, y, z + NURSERY_SCENE_ANCHOR.z); model.group.scale.setScalar(size);
      model.group.userData = { x: x + NURSERY_SCENE_ANCHOR.x, y, z: z + NURSERY_SCENE_ANCHOR.z, angle }; this.attractGroup.add(model.group); this.demoFish.push(model);
    }
    const shark: FishModel = createShark('shark', '#376976'); shark.species='shark'; shark.group.scale.setScalar(57); shark.group.position.set(NURSERY_SCENE_ANCHOR.x + 800, 480, NURSERY_SCENE_ANCHOR.z - 600);
    shark.group.userData = { x: NURSERY_SCENE_ANCHOR.x + 800, y: 480, z: NURSERY_SCENE_ANCHOR.z - 600, angle: 3.4 }; this.attractGroup.add(shark.group); this.demoFish.push(shark);
  }

  setPreviewFish(species: string, color: string): void {
    const previous = this.demoFish[0];
    if (!previous || (previous.species === species && previous.group.userData.color === color)) return;
    const model: FishModel = { ...createPlayableFish(species, color), species };
    model.group.userData = { ...previous.group.userData, color };
    model.group.position.copy(previous.group.position); model.group.rotation.copy(previous.group.rotation); model.group.scale.copy(previous.group.scale);
    this.attractGroup.remove(previous.group); this.disposeObject(previous.group);
    this.attractGroup.add(model.group); this.demoFish[0] = model;
  }

  private createEnvironment(): void {
    this.terrainTiles.push(...createOceanTerrain());
    this.environment.add(...this.terrainTiles);
    const rockGeometry = new THREE.IcosahedronGeometry(1, 1), rockMaterial = this.material('#49665e', .96);
    const stones = new THREE.InstancedMesh(rockGeometry, rockMaterial, 420);
    const transform = new THREE.Object3D();
    for (let i = 0; i < 420; i++) {
      const x = rnd(i + 20) * (i < 70 ? 3200 : WORLD.width), y = rnd(i + 40) * (i < 70 ? 2100 : WORLD.height), depth = seafloorDepth(x, y);
      const radius = 14 + rnd(i + 100) * 42;
      // Low outcrops are permanent terrain decoration, independent of edible objects.
      transform.position.set(x - WORLD.width / 2, WATER_TOP - depth - 4, y - WORLD.height / 2);
      transform.scale.set(radius, 6 + rnd(i + 120) * 6, radius * .8); transform.rotation.set(0, rnd(i) * Math.PI, 0); transform.updateMatrix(); stones.setMatrixAt(i, transform.matrix);
      if (depthToMeters(depth) < 60 && i % 2 === 0) this.createCoral(x - WORLD.width / 2 + 8, WATER_TOP - seafloorDepth(x + 8, y), y - WORLD.height / 2, i);
    }
    this.environment.add(stones);
    for (let i = 0; i < 120; i++) {
      const x = 70 + rnd(i + 220) * (i < 36 ? 1010 : 1900), y = 50 + rnd(i + 250) * (i < 36 ? 2000 : WORLD.height - 100), depth = seafloorDepth(x, y);
      if (depthToMeters(depth) < 60) this.createKelp(x - WORLD.width / 2, WATER_TOP - depth, y - WORLD.height / 2, i);
    }
    const beamMaterial = new THREE.MeshBasicMaterial({ color: '#b8e9cf', transparent: true, opacity: .022, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < 7; i++) {
      const x = NURSERY_SCENE_ANCHOR.x - 450 + i * 165, z = NURSERY_SCENE_ANCHOR.z - 600 + i % 3 * 370, depth = seafloorDepth(x + WORLD.width / 2, z + WORLD.height / 2);
      const height = Math.min(590, depth), beam = this.mesh(new THREE.ConeGeometry(70, height, 12, 1, true), beamMaterial, this.environment, x, WATER_TOP - height / 2 - 3, z);
      this.sunBeams.push(beam);
    }
  }

  private createSeaSurface(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const segments = this.renderProfile.surfaceSegments;
    const geometry = new THREE.PlaneGeometry(22000, 22000, segments, segments); geometry.rotateX(-Math.PI / 2);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uAbove: { value: 0 }, uStorm: { value: 0 }, uDaylight: { value: 1 }, uFogColor: { value: this.baseFog.clone() } },
      vertexShader: `
        uniform float uTime; uniform float uStorm;
        varying vec3 vWorld; varying vec3 vNormal; varying float vWave;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          float a = world.x * 0.012 + uTime * 0.75;
          float b = world.z * 0.016 + uTime * 0.5;
          float c = (world.x + world.z) * 0.025 - uTime;
          vWave = (sin(a) * 1.8 + sin(b) * 1.1 + sin(c) * 0.4) * (1.0 + uStorm * 3.0);
          world.y += vWave;
          float dx = (cos(a) * 0.0216 + cos(c) * 0.01) * (1.0 + uStorm * 3.0);
          float dz = (cos(b) * 0.0176 + cos(c) * 0.01) * (1.0 + uStorm * 3.0);
          vNormal = normalize(vec3(-dx, 1.0, -dz)); vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform float uTime; uniform float uAbove; uniform float uStorm; uniform float uDaylight; uniform vec3 uFogColor;
        varying vec3 vWorld; varying vec3 vNormal; varying float vWave;
        void main() {
          vec3 view = normalize(cameraPosition - vWorld);
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), view)), 3.0);
          float ripple = sin(vWorld.x * 0.05 + vWorld.z * 0.019 + uTime * 1.4) * 0.5 + 0.5;
          float crest = smoothstep(1.9, 2.8, vWave) * smoothstep(0.55, 0.95, ripple);
          vec3 light = normalize(vec3(-0.35, 0.85, 0.4));
          float glitter = pow(max(dot(reflect(-light, normalize(vNormal)), view), 0.0), 95.0);
          vec3 water = mix(vec3(0.018, 0.16, 0.21), vec3(0.11, 0.39, 0.43), fresnel * 0.7 + ripple * 0.08);
          water = mix(water, vec3(0.82, 0.94, 0.86), crest * 0.65);
          water += vec3(0.9, 0.84, 0.63) * glitter * 0.55 * uAbove * uDaylight * (1.0 - uStorm * 0.8);
          water *= mix(0.25, 1.0, uDaylight) * (1.0 - uStorm * 0.2);
          float fog = 1.0 - exp(-length(vWorld - cameraPosition) * mix(0.00045, 0.00016, uAbove));
          water = mix(water, uFogColor, clamp(fog, 0.0, 0.92));
          float alpha = mix(0.14, 0.58, uAbove) + fresnel * 0.23 + crest * 0.15;
          gl_FragColor = vec4(water, clamp(alpha, 0.1, 0.85));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const surface = new THREE.Mesh(geometry, material); surface.position.y = WATER_TOP;
    surface.frustumCulled = false; surface.renderOrder = 1;
    return surface;
  }

  private waveHeight(x: number, z: number, time: number): number {
    return (Math.sin(x * .012 + time * .75) * 1.8 + Math.sin(z * .016 + time * .5) * 1.1 + Math.sin((x + z) * .025 - time) * .4) * (1 + this.weatherStrength * 3);
  }

  private createSky(): void {
    const sun = this.mesh(new THREE.SphereGeometry(135, 20, 14), new THREE.MeshBasicMaterial({ color: '#ffedba', fog: false }), this.sky, -2400, 2400, -3300);
    sun.renderOrder = -1; sun.name = 'sun-disk';
    const cloudMaterial = new THREE.MeshBasicMaterial({ color: '#e7f1e8', transparent: true, opacity: .26, depthWrite: false, fog: false });
    for (let i = 0; i < 8; i++) {
      const angle = i / 8 * Math.PI * 2, distance = 4200 + rnd(i + 700) * 1100;
      const cloud = new THREE.Group(); cloud.position.set(Math.cos(angle) * distance, 1550 + rnd(i + 710) * 550, Math.sin(angle) * distance);
      for (let j = 0; j < 3; j++) { const part = this.mesh(new THREE.SphereGeometry(1, 9, 7), cloudMaterial, cloud, (j - 1) * 230, Math.sin(j) * 50, 0); part.scale.set(310, 75, 160); }
      cloud.name = 'cloud'; this.sky.add(cloud);
    }
  }

  private createKelp(x: number, y: number, z: number, seed: number): void {
    const group = new THREE.Group(); group.position.set(x, y, z); this.environment.add(group); this.plants.push(group);
    const mat = this.material(seed % 2 ? '#3c927b' : '#246e66', .8);
    for (let j = 0; j < 3; j++) {
      const h = 90 + rnd(seed * 8 + j) * 160;
      const dx = (j - 1) * 22;
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(dx, 0, 0), new THREE.Vector3(dx - 10, h * .4, 5), new THREE.Vector3(dx + 14, h * .8, -4), new THREE.Vector3(dx + 9, h, 0)]);
      this.mesh(new THREE.TubeGeometry(curve, 9, 2.3, 4, false), mat, group);
      for (let k = 1; k < 6; k++) {
        const direction = k % 2 ? 1 : -1;
        const leaf = this.mesh(new THREE.SphereGeometry(1, 7, 5), mat, group, dx + direction * 11, h * k / 6, 0);
        leaf.scale.set(11, 30, 3); leaf.rotation.z = direction * -.7; leaf.rotation.y = rnd(seed + k) * .6;
      }
    }
    this.batchStaticMeshes(group);
    this.vegetation.register(group);
  }

  private createCoral(x: number, y: number, z: number, seed: number): void {
    const group = new THREE.Group(); group.position.set(x, y, z); this.environment.add(group);
    const color = ['#db9b84', '#be7d89', '#caab8e', '#a69cc6'][seed % 4];
    const material = this.material(color, .85);
    const tipMaterial = this.material(new THREE.Color(color).lerp(new THREE.Color('#f6d6b5'), .25).getHex(), .8);
    const branch = (a: THREE.Vector3, b: THREE.Vector3, radius: number) => {
      const delta = b.clone().sub(a);
      const node = this.mesh(new THREE.CylinderGeometry(radius * .65, radius, delta.length(), 6), material, group);
      node.position.copy(a).add(b).multiplyScalar(.5); node.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
      this.mesh(new THREE.SphereGeometry(radius * .7, 6, 5), tipMaterial, group, b.x, b.y, b.z);
    };
    const size = 50 + rnd(seed * 11) * 80;
    for (let j = 0; j < 4; j++) {
      const mid = new THREE.Vector3((j - 1.5) * size * .23, size * (.3 + rnd(seed + j) * .2), Math.sin(j * 2) * size * .17);
      const tip = new THREE.Vector3(mid.x * 1.5, size * (.6 + rnd(seed * 4 + j) * .4), mid.z * 1.5);
      branch(new THREE.Vector3(0, 0, 0), mid, 7); branch(mid, tip, 5);
      branch(mid, new THREE.Vector3(mid.x + (j % 2 ? 1 : -1) * size * .26, mid.y + size * .24, mid.z + 8), 3.5);
    }
    this.batchStaticMeshes(group);
    this.vegetation.register(group);
  }

  private createParticles(): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const positions = new Float32Array(this.renderProfile.particleCount * 3);
    for (let i = 0; i < this.renderProfile.particleCount; i++) { positions[i * 3] = (rnd(i + 100) - .5) * 1500; positions[i * 3 + 1] = (rnd(i + 800) - .5) * 1200; positions[i * 3 + 2] = (rnd(i + 1500) - .5) * 1500; }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
      uniforms: { uColor: { value: new THREE.Color('#afc9cc') }, uFogColor: { value: this.baseFog.clone() }, uOpacity: { value: .3 } },
      vertexShader: `varying float vY; varying float vDistance; void main(){vec4 world=modelMatrix*vec4(position,1.0);vec4 view=viewMatrix*world;vY=world.y;vDistance=length(view.xyz);gl_Position=projectionMatrix*view;gl_PointSize=clamp(1500.0/max(100.0,-view.z),1.0,3.6);}`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform vec3 uFogColor;
        uniform float uOpacity;
        varying float vY;
        varying float vDistance;
        void main() {
          if (vY > 696.0) discard;
          float a = 1.0 - smoothstep(0.15, 0.5, length(gl_PointCoord - 0.5));
          vec3 c = mix(uColor, uFogColor, 1.0 - exp(-vDistance * 0.0015));
          gl_FragColor = vec4(c, a * uOpacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const particles = new THREE.Points(geometry, material); particles.frustumCulled = false; return particles;
  }

  private createRain(): THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> {
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.renderProfile.rainCount * 6), 3).setUsage(THREE.DynamicDrawUsage));
    const rain = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#b4cbd6', transparent: true, opacity: 0, depthWrite: false })); rain.frustumCulled = false; rain.visible = false; return rain;
  }

  private updateEnvironment(time: number, dt: number): void {
    const me = this.snapshot?.players.find(player => player.id === this.playerId);
    const depth = Math.max(0, me?.depth ?? 260), meters = depthToMeters(depth);
    const darkOcean = meters >= 1000;
    const daylight = THREE.MathUtils.clamp(this.snapshot?.daylight ?? .95, 0, 1);
    const weather = this.snapshot?.weather;
    const storm = weather?.kind === 'storm' ? THREE.MathUtils.clamp(weather.intensity, 0, 1) : 0;
    this.weatherStrength += (storm - this.weatherStrength) * (1 - Math.exp(-dt * 1.4));
    const clouds = weather?.kind === 'overcast' ? .65 : this.weatherStrength;
    const visibility=getDeepVisibility({depth,daylight,cloudCover:clouds}),transmission=visibility.transmission;
    this.hemisphere.intensity = this.snapshot ? visibility.hemisphere : 1.8;
    this.sunLight.intensity = this.snapshot ? visibility.sunlight : 3.6;
    this.fillLight.intensity = this.snapshot ? visibility.fill : 1.2;
    this.viewLight.intensity = this.snapshot ? visibility.nearIntensity : 0;
    this.viewLight.distance=visibility.nearRange;
    this.forwardViewLight.intensity=this.snapshot?visibility.forwardIntensity:0;
    this.forwardViewLight.distance=visibility.forwardRange;
    // Rear fill reads the fish's camera-facing side; a second bounded light reads
    // nearby creatures and terrain ahead. Neither changes ink or target visibility.
    const focus=this.playerId?this.fishModels.get(this.playerId)?.group.position:undefined;
    const lights=localVisibilityLights(this.camera.position,focus??this.lookAt,this.chaseHeading);
    this.viewLight.position.set(lights.near.x,lights.near.y,lights.near.z);
    this.forwardViewLight.position.set(lights.forward.x,lights.forward.y,lights.forward.z);
    for(const light of [this.viewLight,this.forwardViewLight])light.position.y=Math.max(light.position.y,WATER_TOP-seafloorDepth(light.position.x+WORLD.width/2,light.position.z+WORLD.height/2)+60);
    this.viewLight.color.set('#b1d0d1').lerp(new THREE.Color('#b6cad8'),visibility.adaptation);
    const fog = this.scene.fog as THREE.FogExp2;
    const waterColor = new THREE.Color('#0a3d43').lerp(new THREE.Color('#092b40'), Math.min(1, meters / 200));
    if (meters > 200) waterColor.lerp(new THREE.Color('#061321'), Math.min(1, (meters - 200) / 950));
    waterColor.lerp(new THREE.Color('#071323'), (1 - daylight) * transmission * .82);
    const skyColor = new THREE.Color('#091522').lerp(new THREE.Color('#91bdc9'), daylight).lerp(new THREE.Color('#617986'), clouds * daylight * .75);
    if (this.snapshot?.emergency) skyColor.lerp(new THREE.Color('#a37772'), .2);
    const aboveWater = THREE.MathUtils.smoothstep(this.camera.position.y, WATER_TOP - 2, WATER_TOP + 6);
    fog.color.copy(waterColor).lerp(skyColor, aboveWater);
    // The chase camera is already ~600 units behind the fish. Keep its own body and
    // the next 450 units readable; the squared falloff still hides the distant sea.
    fog.density = THREE.MathUtils.lerp(visibility.fogDensity, .00019 + this.weatherStrength * .00018, aboveWater);
    this.sky.position.set(this.camera.position.x, WATER_TOP, this.camera.position.z);
    this.surface.position.x = this.camera.position.x; this.surface.position.z = this.camera.position.z;
    this.sky.visible = aboveWater > .005; this.setOpacity(this.sky, aboveWater);
    for (const tile of this.terrainTiles) {
      const center = tile.geometry.boundingSphere!.center;
      const dx = tile.position.x + center.x - this.camera.position.x, dy = center.y - this.camera.position.y, dz = tile.position.z + center.z - this.camera.position.z;
      tile.visible = dx * dx + dy * dy + dz * dz < (3700 + tile.geometry.boundingSphere!.radius) ** 2;
    }
    const sun = this.sky.getObjectByName('sun-disk') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    sun.visible = clouds < .85; sun.material.color.set(daylight < .22 ? '#c5d9dc' : '#ffedba');
    for (const cloud of this.sky.children) if (cloud.name === 'cloud') cloud.traverse(node => { if (node instanceof THREE.Mesh) { const material = node.material as THREE.MeshBasicMaterial; material.color.set(daylight < .2 ? '#354557' : clouds > .5 ? '#7f94a1' : '#e7f1e8'); material.opacity = aboveWater * (.18 + clouds * .46); } });
    this.surface.material.uniforms.uTime.value = time; this.surface.material.uniforms.uAbove.value = aboveWater;
    this.surface.material.uniforms.uStorm.value = this.weatherStrength; this.surface.material.uniforms.uDaylight.value = daylight;
    this.surface.material.uniforms.uFogColor.value.copy(fog.color);
    for (const beam of this.sunBeams) { beam.visible = !darkOcean && daylight > .1; (beam.material as THREE.MeshBasicMaterial).opacity = .022 * daylight * (1 - clouds * .8); }
    for (let i = 0; i < this.plants.length; i++) this.plants[i].rotation.z = Math.sin(time * (.7 + this.weatherStrength * .5) + i * 2.3) * (.065 + this.weatherStrength * .045);
    this.particles.position.copy(this.lookAt); this.particles.position.y += Math.sin(time * .08) * 35; this.particles.rotation.y = Math.sin(time * .015) * .025;
    this.particles.material.uniforms.uFogColor.value.copy(fog.color); this.particles.material.uniforms.uOpacity.value = darkOcean ? .31 : .2;
    this.rain.visible = this.weatherStrength > .03 && aboveWater > .01;
    if (this.rain.visible) {
      const positions = this.rain.geometry.getAttribute('position'), wind = weather?.direction ?? { x: 1, y: .3 };
      for (let i = 0; i < positions.count / 2; i++) {
        const h = ((rnd(i + 3000) * 760 - time * (320 + rnd(i + 3100) * 160)) % 760 + 760) % 760;
        const x = this.camera.position.x + (rnd(i + 3200) - .5) * 1700 + wind.x * h * .15;
        const z = this.camera.position.z + (rnd(i + 3300) - .5) * 1700 + wind.y * h * .15;
        positions.setXYZ(i * 2, x, WATER_TOP + h + 2, z); positions.setXYZ(i * 2 + 1, x - wind.x * 5, WATER_TOP + h + 22, z - wind.y * 5);
      }
      positions.needsUpdate = true; this.rain.material.opacity = this.weatherStrength * .35 * aboveWater;
    }
  }

  private updateAttract(time: number, dt: number): void {
    this.camera.position.lerp(new THREE.Vector3(NURSERY_SCENE_ANCHOR.x, 530, NURSERY_SCENE_ANCHOR.z + 1130), 1 - Math.exp(-dt * 3));
    this.lookAt.lerp(new THREE.Vector3(NURSERY_SCENE_ANCHOR.x, 270, NURSERY_SCENE_ANCHOR.z), 1 - Math.exp(-dt * 3));
    // Portrait screens keep the hero near the available right-hand viewing area.
    const portrait = this.width / this.height < .85;
    for (let i = 0; i < this.demoFish.length; i++) {
      const model = this.demoFish[i], data = model.group.userData;
      model.group.position.set(data.x + Math.sin(time * .38 + i) * 23 - (portrait ? 170 : 0), data.y + Math.sin(time * .8 + i) * 13, data.z + Math.cos(time * .3 + i) * 12);
      model.group.rotation.set(Math.sin(time * .7 + i) * .05, data.angle + Math.sin(time * .3 + i) * .08, Math.sin(time * .7 + i) * .025);
      if (model.deform && model.setJawPose) {
        const pose=this.sharkMotion.update({id:`demo-${i}`,species:model.species,size:model.group.scale.x,x:model.group.position.x+WORLD.width/2,y:model.group.position.z+WORLD.height/2,depth:WATER_TOP-model.group.position.y,angle:-model.group.rotation.y},time,dt);
        animateSharkRig(model as FishModel & SharkAnimationRig,pose);
      } else this.animateFish(model, time, false);
    }
    this.camera.lookAt(this.lookAt);
  }

  private updateWorld(time: number, dt: number): void {
    const snapshot = this.snapshot!;
    const liveIds = new Set<string>();
    const liveSharks = new Set<string>();
    const smoothing = 1 - Math.exp(-dt * 14);
    this.updateBirds(time, dt);
    this.surfaceActors.update(snapshot,time,this.visualTime,dt,(x,z,t)=>this.waveHeight(x,z,t),(id,position,at,strength)=>this.createWaterEffect(id,position,at,strength));
    for (const entity of [...snapshot.players, ...snapshot.predators]) {
      liveIds.add(entity.id);
      const isPlayer = 'alive' in entity;
      const isKaiju = isPlayer && !!entity.kaiju;
      let model = this.fishModels.get(entity.id);
      const playableSpecies = isPlayer ? isKaiju ? 'kaiju' : entity.species ?? 'sea-bass' : entity.species??entity.kind;
      if (model && model.species !== playableSpecies) { this.removeModel(model); this.fishModels.delete(entity.id); model = undefined; }
      if (!model) {
        model = isPlayer ? isKaiju ? createKaijuModel() : createPlayableFish(playableSpecies!,entity.color) : entity.kind==='shark'?createShark(playableSpecies,getSpecies(entity.species)?.color??'#789a9c'):this.createFish(getSpecies(entity.species)?.color??'#88769d',true,true);
        model.species=playableSpecies;
        model.group.position.copy(toWorld(entity)); this.fishModels.set(entity.id, model); this.actors.add(model.group);
        if (isPlayer) {
          const label = document.createElement('div'); label.textContent = entity.name + (entity.id === this.playerId ? ' · 你' : '');
          Object.assign(label.style, { position: 'absolute', left: '0', top: '0', color: entity.id === this.playerId ? '#eef1df' : '#bbd8cf', fontSize: '11px', fontFamily: 'sans-serif', fontWeight: entity.id === this.playerId ? '600' : '400', textShadow: '0 2px 5px #062c34', whiteSpace: 'nowrap', willChange: 'transform' });
          this.labels.append(label); model.name = label;
          const ring = new THREE.Mesh(new THREE.TorusGeometry(1.55, .022, 5, 48), new THREE.MeshBasicMaterial({ color: '#bde6d1', transparent: true, opacity: .48, depthWrite: false }));
          ring.rotation.y = Math.PI / 2; model.group.add(ring); model.ring = ring;
        }
      }
      const sharkRig=model.deform&&model.setJawPose?model as FishModel & SharkAnimationRig:undefined;
      const swimming=sharkRig?this.sharkMotion.update(entity,snapshot.time,dt):undefined;
      if(sharkRig)liveSharks.add(entity.id);
      const target = toWorld(entity);
      const resultAge = isPlayer && entity.fishingResult ? this.visualTime - entity.fishingResult.at : Infinity;
      const beingLifted = isPlayer && !entity.alive && entity.fishingResult?.kind === 'caught' && resultAge < FISHING_CAUGHT_ANIMATION_SECONDS;
      const netResultAge = isPlayer && entity.netResult ? this.visualTime - entity.netResult.at : Infinity;
      const netLift = isPlayer && !entity.alive && entity.netResult?.kind === 'caught' && netResultAge < NET_CAUGHT_ANIMATION_SECONDS;
      const inNet = isPlayer && (!!entity.netCapture || netLift);
      if (beingLifted) target.y = WATER_TOP + 12 + Math.max(0, resultAge) * 155;
      const birdResultAge = isPlayer && entity.airborneResult ? this.visualTime - entity.airborneResult.at : Infinity;
      const failedCarry = isPlayer && !entity.alive && entity.airborneResult?.kind === 'seagull' && birdResultAge < SEAGULL_CARRY_ANIMATION_SECONDS;
      const birdStruggle = isPlayer ? entity.seagullStruggle : null;
      const beingCarried = failedCarry || !!birdStruggle;
      const carryingBirdId = birdStruggle?.seagullId ?? (failedCarry ? entity.airborneResult?.seagullId : undefined);
      const carryingBird = carryingBirdId ? this.birdModels.get(carryingBirdId) : undefined;
      if (carryingBird) {
        carryingBird.group.updateMatrixWorld(true);
        target.copy(carryingBird.group.localToWorld(new THREE.Vector3(4, -22 - entity.size * .73, 0)));
        model.lastCarryOffset = target.clone().sub(toWorld(entity));
      } else if (isPlayer && entity.airborne && entity.seagullEscape && model.lastCarryOffset) {
        // Preserve the actual grip point at release, then gently converge on the authoritative fall.
        const escapeAge = Math.max(0, this.visualTime - entity.seagullEscape.at);
        if (escapeAge < 2.5) {
          const offset = model.lastCarryOffset.clone();
          offset.x *= Math.exp(-escapeAge * 7); offset.z *= Math.exp(-escapeAge * 7);
          // A slower vertical blend avoids an upward visual jerk as a released fish begins falling.
          offset.y *= Math.exp(-escapeAge * 2); target.add(offset);
        }
      }
      if (carryingBird || model.group.position.distanceTo(target) > 400) model.group.position.copy(target);
      else model.group.position.lerp(target, smoothing);
      model.angle = lerpAngle(model.angle, carryingBird ? carryingBird.angle : -entity.angle, smoothing);
      model.group.rotation.y = model.angle;
      const struggling = isPlayer && entity.fishing;
      const movementPitch = isPlayer && entity.airborne ? entity.pitch ?? -Math.atan2(entity.airborne.velocity.depth ?? 0, Math.hypot(entity.airborne.velocity.x, entity.airborne.velocity.y)) : isPlayer ? entity.pitch ?? 0 : swimming?.pitch ?? 0;
      const effort = birdStruggle?.struggling ? 1 : birdStruggle?.exhausted ? .13 : .24;
      let pitch = beingCarried ? -.12 + (birdStruggle ? Math.sin(time * 21) * .28 * effort : 0) : beingLifted ? 1.05 : inNet ? Math.sin(time * 7) * .14 : struggling ? movementPitch * .65 + .16 + struggling.tension / 100 * .4 + Math.sin(time * 17) * .035 : movementPitch + (sharkRig?0:Math.sin(time * 3 + entity.x) * .025);
      let bank=birdStruggle?Math.sin(time*18)*.34*effort:0;
      if(swimming&&!beingCarried&&!beingLifted&&!inNet&&!struggling&&!(isPlayer&&entity.airborne)) {
        const safe=limitSharkOrientation({x:model.group.position.x+WORLD.width/2,y:model.group.position.z+WORLD.height/2,depth:WATER_TOP-model.group.position.y,size:entity.size,angle:-model.angle},{pitch,bank:swimming.bank},{playable:isPlayer,preservePitch:isPlayer});
        pitch=safe.pitch;bank=safe.bank;
      }
      model.group.rotation.set(isKaiju ? 0 : bank, model.angle + (birdStruggle ? Math.sin(time * 17) * .13 * effort : 0), isKaiju ? 0 : pitch, 'YXZ');
      model.group.scale.setScalar(entity.size);
      model.group.visible = !isPlayer || entity.alive || beingLifted || beingCarried || netLift;
      const outcomeRemaining = netLift ? NET_CAUGHT_ANIMATION_SECONDS - netResultAge : beingLifted ? FISHING_CAUGHT_ANIMATION_SECONDS - resultAge : failedCarry ? SEAGULL_CARRY_ANIMATION_SECONDS - birdResultAge : 1;
      this.setOpacity(model.group, Math.min(1, Math.max(0, outcomeRemaining / .45)));
      if (model.ring) model.ring.visible = isPlayer && entity.invulnerable > 0;
      if(sharkRig&&swimming) {
        const pose=isPlayer&&!entity.alive?{...swimming,bodyAmplitude:0,tailAmplitude:0,finAngle:0,turn:0}:swimming;
        animateSharkRig(sharkRig,pose);
      } else if (!isKaiju) this.animateFish(model, time + entity.x * .04, isPlayer && (entity.boosting || !!entity.fishing || !!birdStruggle?.struggling || inNet));
      if(!isPlayer) {
        const hit=creatureHitStrength(entity.lastHitAt,this.visualTime);
        const state=creatureAttackPhase(entity),tint=new THREE.Color(state==='warning'?'#ffe6c2':state==='striking'?'#ffb3a1':'#ffffff').lerp(new THREE.Color('#f68f83'),hit);
        if(sharkRig)sharkRig.setJawPose(state==='striking'?.85:state==='warning'?.25:.04);
        else {
          const motion=this.predatorMotion.update(entity,snapshot.time,dt);
          model.tail.rotation.y=Math.sin(motion.phase)*(.12+motion.effort*.25);
          model.fins.forEach((fin,index)=>{fin.rotation.x=Math.sin(motion.phase*.7+index)*(.12+motion.effort*.12);fin.rotation.y=Math.sin(motion.phase*.7+index)*.1;});
          if(model.mouth)model.mouth.scale.set(1,state==='striking'?2:state==='warning'?1.3:1,1);
        }
        model.group.traverse(node=>{if(node instanceof THREE.Mesh)for(const material of Array.isArray(node.material)?node.material:[node.material])if(material instanceof THREE.MeshStandardMaterial){const base=(material.userData.restColor??=material.color.clone()) as THREE.Color;material.color.copy(base).multiply(tint);}});
      }
      if (birdStruggle && !sharkRig) {
        model.tail.rotation.y = Math.sin(time * (birdStruggle.struggling ? 26 : 5)) * (birdStruggle.struggling ? .72 : .16);
        model.fins.forEach((fin, index) => { fin.rotation.x = Math.sin(time * (birdStruggle.struggling ? 19 : 4) + index) * (birdStruggle.struggling ? .48 : .12); });
      }
      if (isPlayer) {
        const meal=entity.recentMeals?.at(-1);
        if(meal && meal.id!==model.lastMealId) { model.lastMealId=meal.id; if(this.visualTime-meal.at<.8) model.biteAt=meal.at; }
        const biteAge=model.biteAt===undefined?Infinity:this.visualTime-model.biteAt;
        const bite= biteAge>=0 && biteAge<.65 ? Math.sin(biteAge/.65*Math.PI) : 0;
        if(entity.lastAttack && entity.lastAttack.id!==model.lastAttackId) {model.lastAttackId=entity.lastAttack.id;if(this.visualTime-entity.lastAttack.at<.5)model.attackAt=entity.lastAttack.at;}
        const attackAge=model.attackAt===undefined?Infinity:this.visualTime-model.attackAt;
        const attack=attackAge>=0&&attackAge<.38?Math.sin(attackAge/.38*Math.PI):0;
        if(model.kaijuRig)animateKaiju(model.kaijuRig,time,entity.pitch??0,entity.boosting||target.distanceToSquared(model.group.position)>1,attack,!!entity.kaiju&&entity.kaiju.atomicUntil>this.visualTime);
        else if(sharkRig)sharkRig.setJawPose(Math.min(1,bite*.45+attack*.85));
        else {
          if(model.mouth) {model.mouth.scale.set(1,1+bite*1.8+attack*2.8,1+bite*.3+attack*.6);model.mouth.position.x=(model.mouth.userData.restX??1.105)+attack*.14;}
          if(model.body) { const rest=model.body.userData.restScale as THREE.Vector3|undefined; model.body.scale.set((rest?.x??1.15)*(1+bite*.025+attack*.075),(rest?.y??.73)*(1+bite*.055),(rest?.z??.57)*(1+bite*.035)); }
          if(attack>0)model.tail.rotation.y+=Math.sin(attackAge*24)*attack*.2;
        }
        this.updateBreachEffects(entity, model, time);
        if (model.name) model.name.textContent = entity.name + (entity.id === this.playerId ? ' · 你' : '') + (isKaiju ? ' · 哥吉拉' : birdStruggle ? birdStruggle.exhausted ? ' · 正在恢復力氣' : birdStruggle.struggling ? ' · 努力掙扎中！' : ' · 被海鷗叼住了！' : entity.netCapture ? ' · 被網住了' : entity.fishing ? ' · 上鉤了！' : '');
        if (entity.fishing) {
          model.lastAnchor = toWorld(entity.fishing.anchor);
          model.lastMouth = this.fishMouth(model);
          model.lastHookId = entity.fishing.hookId;
        }
        const result = entity.fishingResult;
        if (result && resultAge >= 0 && resultAge < FISHING_CAUGHT_ANIMATION_SECONDS && this.lastFishingResults.get(entity.id) !== result.at) {
          this.lastFishingResults.set(entity.id, result.at);
          this.createFishingEffect(entity, model);
        }
      }
    }
    for (const [id, model] of this.fishModels) if (!liveIds.has(id)) { this.removeModel(model); this.fishModels.delete(id); this.lastFishingResults.delete(id); this.lastAirborneResults.delete(id); }
    this.predatorMotion.retain(new Set(snapshot.predators.map(predator=>predator.id)));
    this.sharkMotion.retain(liveSharks);
    const playerModel = this.playerId ? this.fishModels.get(this.playerId) : null;
    if (playerModel) {
      const target = playerModel.group.position;
      const heading = -playerModel.angle;
      this.chaseHeading = this.snapCamera ? heading : lerpAngle(this.chaseHeading, heading, 1 - Math.exp(-dt * 3.8));
      const forward = new THREE.Vector3(Math.cos(this.chaseHeading), 0, Math.sin(this.chaseHeading));
      const right = new THREE.Vector3(-forward.z, 0, forward.x);
      const me = snapshot.players.find(player => player.id === this.playerId);
      const monster = !!me?.kaiju;
      const escaping = me?.airborne && me.seagullEscape && this.visualTime - me.seagullEscape.at < 1.2;
      const failed = me?.airborneResult?.kind === 'seagull' && !me.alive && this.visualTime - me.airborneResult.at < SEAGULL_CARRY_ANIMATION_SECONDS;
      const showGrip = !!me?.seagullStruggle || !!escaping || !!failed;
      const monsterDistance = this.width / this.height < .8 ? 1300 : 1000;
      const desiredCamera = target.clone().addScaledVector(forward, monster ? -monsterDistance : showGrip ? -350 : -590).addScaledVector(right, monster ? 200 : showGrip ? 155 : 95).add(new THREE.Vector3(0, monster ? 430 : showGrip ? 160 : 255, 0));
      const desiredLook = target.clone().addScaledVector(forward, monster ? 320 : showGrip ? 22 : 125).add(new THREE.Vector3(0, monster ? 110 : showGrip ? 25 : 16, 0));
      const fishingLift = me?.fishingResult?.kind === 'caught' && !me.alive && this.visualTime - me.fishingResult.at < FISHING_CAUGHT_ANIMATION_SECONDS;
      const netLift = me?.netResult?.kind === 'caught' && !me.alive;
      const naturallyAbove = monster || !!me?.airborne || !!me?.seagullStruggle || !!failed || !!fishingLift || !!netLift || (!!me?.netCapture && (me.depth ?? 260) < 30);
      const rammedBoat=me?.alive&&(me.depth??260)<140&&!me.fishing&&!me.netCapture&&!me.seagullStruggle?snapshot.boats?.find(boat=>boat.rammedBy===me.id&&(boat.state==='rocking'||boat.state==='capsizing'||boat.state==='capsized'&&boat.age<1.1)):undefined;
      if(rammedBoat)this.surfaceViewTarget.copy(toWorld(rammedBoat)).add(new THREE.Vector3(0,42,0));
      this.surfaceViewBlend+=(Number(!!rammedBoat)-this.surfaceViewBlend)*(1-Math.exp(-dt*(rammedBoat?6:3)));
      if (!naturallyAbove) desiredCamera.y = Math.min(desiredCamera.y, WATER_TOP - 12);
      if(this.surfaceViewBlend>.005) {
        desiredCamera.y=THREE.MathUtils.lerp(desiredCamera.y,WATER_TOP+250,this.surfaceViewBlend);
        desiredLook.lerp(this.surfaceViewTarget,this.surfaceViewBlend*.8);
      }
      const allowAboveWater=naturallyAbove||this.surfaceViewBlend>.01;
      // Shorten the chase distance beside the continental slope instead of moving the camera inside it.
      for (let attempt = 0; attempt < 3; attempt++) {
        const floor = WATER_TOP - seafloorDepth(desiredCamera.x + WORLD.width / 2, desiredCamera.z + WORLD.height / 2);
        if (desiredCamera.y >= floor + 24) break;
        desiredCamera.lerp(target, .36); desiredCamera.y = Math.max(desiredCamera.y, target.y + 80);
      }
      const cameraFloor = WATER_TOP - seafloorDepth(desiredCamera.x + WORLD.width / 2, desiredCamera.z + WORLD.height / 2);
      desiredCamera.y = Math.max(desiredCamera.y, cameraFloor + 24);
      // Chase the horizontal facing direction and depth without tying pointer pitch to camera tilt.
      if (this.snapCamera) { this.lookAt.copy(desiredLook); this.camera.position.copy(desiredCamera); this.snapCamera = false; }
      else { this.lookAt.lerp(desiredLook, 1 - Math.exp(-dt * 6)); this.camera.position.lerp(desiredCamera, 1 - Math.exp(-dt * 6)); }
      this.camera.position.y = Math.max(this.camera.position.y, WATER_TOP - seafloorDepth(this.camera.position.x + WORLD.width / 2, this.camera.position.z + WORLD.height / 2) + 24);
      if (!allowAboveWater) this.camera.position.y = Math.min(this.camera.position.y, WATER_TOP - 12);
      this.camera.lookAt(this.lookAt);
    }
    this.marineLife.update(snapshot.foods, time, dt, this.camera.position,this.visualTime-snapshot.time,snapshot.time);
    this.camera.updateMatrixWorld();
    this.kaijuBattle.update(snapshot,this.visualTime,dt,this.camera);
    this.npcHunts.update(snapshot,this.camera,id=>this.marineLife.getPosition(id)??this.fishModels.get(id)?.group.position.clone());
    this.wounds.update(snapshot,this.visualTime,this.camera.position,this.renderer.getPixelRatio());
    this.ink.update(snapshot.inkClouds ?? [], this.visualTime - snapshot.time, this.visualTime, this.camera, this.height, this.renderer.getPixelRatio());
    this.updateHazards(time, dt);
    this.updateFishingEffects();
    this.updateWaterEffects();
  }

  private createSeagull(): BirdModel {
    const group = new THREE.Group(), white = this.material('#e7ece4', .72), wingTip = this.material('#4e6470', .75);
    const body = this.mesh(new THREE.SphereGeometry(1, 14, 10), white, group); body.scale.set(27, 12, 12);
    this.mesh(new THREE.SphereGeometry(11, 12, 10), white, group, 22, 6, 0);
    const beak = this.mesh(new THREE.ConeGeometry(4, 17, 6), this.material('#efbb67'), group, 38, 4, 0); beak.rotation.z = -Math.PI / 2;
    for (const side of [-1, 1]) {
      this.mesh(new THREE.SphereGeometry(1.5, 7, 6), this.material('#1c3440'), group, 27, 9, side * 8);
      const leg = this.mesh(new THREE.CylinderGeometry(1.4, 1.4, 13, 5), this.material('#d9995d'), group, 4, -15, side * 5); leg.rotation.z = -.15;
      const foot = this.mesh(new THREE.BoxGeometry(10, 1.4, 6), this.material('#e4ae6b'), group, 7, -22, side * 5); foot.rotation.y = side * .2;
    }
    const tail = this.fin([[-21, 0], [-42, 8], [-38, -8]], 1.5, white); tail.rotation.x = Math.PI / 2; group.add(tail);
    const wings: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const wing = new THREE.Group(); wing.position.set(-3, 0, side * 8); group.add(wing); wings.push(wing);
      const surface = this.fin([[13, 0], [7, 28], [-11, 64], [-31, 70], [-23, 31], [-23, 0]], 1.4, white); surface.rotation.x = Math.PI / 2; surface.scale.y = side; wing.add(surface);
      const tip = this.fin([[-11, 48], [-11, 64], [-31, 70], [-23, 48]], 1.6, wingTip); tip.rotation.x = Math.PI / 2; tip.scale.y = side; wing.add(tip);
    }
    return { group, wings, angle: 0 };
  }

  private updateBirds(time: number, dt: number): void {
    const ids = new Set<string>(), smoothing = 1 - Math.exp(-dt * 15);
    for (const bird of this.snapshot!.seagulls ?? []) {
      ids.add(bird.id);
      let model = this.birdModels.get(bird.id);
      if (!model) { model = this.createSeagull(); model.group.position.copy(toWorld(bird)); this.actors.add(model.group); this.birdModels.set(bird.id, model); }
      const target = toWorld(bird);
      if (model.group.position.distanceTo(target) > 450) model.group.position.copy(target); else model.group.position.lerp(target, smoothing);
      model.angle = lerpAngle(model.angle, -bird.angle, smoothing);
      const prey = bird.targetId ? this.snapshot!.players.find(player => player.id === bird.targetId) : undefined;
      const pitch = bird.state === 'diving' && prey ? Math.atan2(toWorld(prey).y - target.y, Math.max(1, Math.hypot(prey.x - bird.x, prey.y - bird.y))) : bird.state === 'carrying' ? .25 : .015;
      model.group.rotation.set(0, model.angle, pitch, 'YXZ');
      const flap = Math.sin(time * (bird.state === 'circling' ? 3.8 : 10)) * (bird.state === 'diving' ? .6 : prey?.seagullStruggle?.struggling ? .49 : .36);
      model.wings[0].rotation.x = -flap; model.wings[1].rotation.x = flap;
    }
    for (const [id, model] of this.birdModels) if (!ids.has(id)) { this.actors.remove(model.group); this.disposeObject(model.group); this.birdModels.delete(id); }
  }

  private updateBreachEffects(player: Player, model: FishModel, time: number): void {
    if (player.airborne && !player.seagullEscape && !model.wasAirborne && player.airborne.elapsed < .7) this.createWaterEffect(`${player.id}-takeoff`, toWorld(player), this.visualTime - player.airborne.elapsed, .8);
    model.wasAirborne = !!player.airborne;
    const result = player.airborneResult;
    if (result?.kind === 'landed' && this.visualTime - result.at < 1.2 && this.lastAirborneResults.get(player.id) !== result.at) {
      this.lastAirborneResults.set(player.id, result.at); this.createWaterEffect(`${player.id}-landing`, toWorld(player), result.at, 1.1);
    }
    if (player.airborne && !player.seagullEscape && !model.waterTrail) {
      const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(18 * 3), 3).setUsage(THREE.DynamicDrawUsage));
      model.waterTrail = new THREE.Points(geometry, new THREE.PointsMaterial({ color: '#d8ede5', size: 3.3, transparent: true, opacity: .6, depthWrite: false })); model.waterTrail.frustumCulled = false; this.actors.add(model.waterTrail);
    }
    if (model.waterTrail) {
      model.waterTrail.visible = !!player.airborne && !player.seagullEscape && player.airborne.elapsed < 1.05;
      if (player.airborne) {
        const positions = model.waterTrail.geometry.getAttribute('position');
        const velocity = player.airborne.velocity;
        for (let i = 0; i < positions.count; i++) {
          const age = Math.min(player.airborne.elapsed, i / positions.count * .32), spread = age * 20;
          positions.setXYZ(i, model.group.position.x - velocity.x * age + Math.sin(i * 2.3 + time) * spread, model.group.position.y + (velocity.depth ?? 0) * age - age * age * 80, model.group.position.z - velocity.y * age + Math.cos(i * 2.7 + time) * spread);
        }
        positions.needsUpdate = true; model.waterTrail.material.opacity = Math.max(0, 1 - player.airborne.elapsed / 1.05) * .65;
      }
    }
  }

  private createWaterEffect(id: string, position: THREE.Vector3, at: number, strength: number): void {
    const old = this.waterEffects.get(id); if (old) { this.actors.remove(old.group); this.disposeObject(old.group); }
    const group = this.createSplash(); position.y = WATER_TOP + 3; group.position.copy(position);
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(28 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const droplets = new THREE.Points(geometry, new THREE.PointsMaterial({ color: '#e3f0e6', size: 3.5, transparent: true, opacity: .85, depthWrite: false })); droplets.frustumCulled = false; group.add(droplets);
    this.actors.add(group); this.waterEffects.set(id, { group, droplets, origin: position.clone(), at, strength });
  }

  private updateWaterEffects(): void {
    for (const [id, effect] of this.waterEffects) {
      const age = Math.max(0, this.visualTime - effect.at), t = age / 1.2;
      if (t >= 1) { this.actors.remove(effect.group); this.disposeObject(effect.group); this.waterEffects.delete(id); continue; }
      const positions = effect.droplets.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        const angle = rnd(i * 9) * Math.PI * 2, speed = 24 + rnd(i * 13) * 45;
        positions.setXYZ(i, Math.cos(angle) * age * speed * effect.strength, Math.max(-8, age * (35 + rnd(i * 17) * 60) - age * age * 110), Math.sin(angle) * age * speed * effect.strength);
      }
      positions.needsUpdate = true;
      for (const child of effect.group.children) if (child !== effect.droplets) child.scale.setScalar(1 + t * 3.8 * effect.strength);
      this.setOpacity(effect.group, 1 - t);
    }
  }

  private animateFish(model: FishModel, time: number, boost: boolean): void {
    if(model.deform)return;
    model.tail.rotation.y = Math.sin(time * (boost ? 20 : 6.5)) * (boost ? .45 : .22);
    model.fins.forEach((fin, i) => { fin.rotation.x = Math.sin(time * 5 + i) * .22; fin.rotation.y = Math.sin(time * 5 + i) * .12; });
  }

  private updateHazards(time: number, dt: number): void {
    const ids = new Set<string>();
    for (const hazard of this.snapshot!.hazards) {
      ids.add(hazard.id);
      let model = this.hazardModels.get(hazard.id);
      if (!model) { model = this.createHazard(hazard); this.hazardModels.set(hazard.id, model); this.actors.add(model.group); }
      if (hazard.kind === 'net') { this.updateNetHazard(model, hazard, time, dt); continue; }
      const state = hazard.state ?? 'active';
      const target = toWorld(hazard);
      const surface = target.clone().setY(WATER_TOP + this.waveHeight(target.x, target.z, time));
      const origin = this.updateFisherman(model.fisherman, hazard, time);
      model.broken = hazard.lineBroken === true;
      const age = Math.max(0, (hazard.age ?? 0) + this.visualTime - this.snapshot!.time);
      const progress = Math.min(1, age / (hazard.castDuration ?? 3.6));
      const position = target.clone();
      let opacity = 1;
      if (state === 'casting') {
        if (progress < .4) {
          const flight = progress / .4;
          position.lerpVectors(origin, surface, flight);
          position.y += Math.sin(flight * Math.PI) * 190;
        } else {
          const sinking = (progress - .4) / .6;
          position.lerpVectors(surface, target, sinking * sinking * (3 - 2 * sinking));
        }
      }
      if (state === 'retrieving') {
        if (hazard.retrieveFrom) model.retrieveFrom = toWorld(hazard.retrieveFrom);
        else if (model.previousState !== 'retrieving') model.retrieveFrom = model.previousState ? model.gear.position.clone() : target.clone();
        const retrieval = Math.min(1, age / HAZARD_RETRIEVE_SECONDS);
        const from = model.retrieveFrom ?? target;
        if (model.broken) { position.copy(from); position.y -= retrieval * 65; }
        else position.lerpVectors(from, origin, 1 - (1 - retrieval) ** 2);
        opacity = Math.min(1, (1 - retrieval) / .38);
      }
      if (hazard.hookedPlayerId) model.lastAttachedId = hazard.hookedPlayerId;
      const attachedPlayer = this.snapshot!.players.find(p => p.id === (hazard.hookedPlayerId ?? model.lastAttachedId));
      const caughtAge = attachedPlayer?.fishingResult?.kind === 'caught' ? this.visualTime - attachedPlayer.fishingResult.at : Infinity;
      const lifting = caughtAge < FISHING_CAUGHT_ANIMATION_SECONDS && state === 'retrieving';
      const attachedFish = attachedPlayer ? this.fishModels.get(attachedPlayer.id) : undefined;
      let anchor = surface.clone();
      const attached = !!attachedFish && !!(attachedPlayer?.fishing || lifting);
      if (attached && attachedFish) {
        anchor = attachedPlayer?.fishing ? toWorld(attachedPlayer.fishing.anchor) : attachedFish.lastAnchor?.clone() ?? surface.clone();
        model.gear.rotation.set(0, attachedFish.angle, 0);
      } else model.gear.rotation.set(0, Math.sin(time * .4 + hazard.phase) * .1, 0);
      model.gear.position.copy(position);
      model.gear.visible = !(caughtAge >= FISHING_CAUGHT_ANIMATION_SECONDS && caughtAge < Infinity && state === 'retrieving');
      const bait = model.gear.getObjectByName('edible-bait'); if (bait) bait.visible = hazard.bait?.available === true;
      model.gear.scale.setScalar(1);
      if(attached && attachedFish && hazard.kind==='hook') attachHookTip(model.gear,this.fishMouth(attachedFish));
      model.gear.updateWorldMatrix(true,false);
      const endpoint=hookEyeWorld(model.gear);
      this.setOpacity(model.gear, opacity);
      model.line.visible = !model.broken && model.gear.visible;
      if (state === 'casting' && progress < .4) anchor = origin;
      const tension = attachedPlayer?.fishing?.tension ?? (state === 'retrieving' ? 85 : 22);
      this.updateFishingLine(model.line, anchor, endpoint, tension, time);
      const strain = attachedPlayer?.fishing?.strain ?? 0;
      model.line.material.color.set('#b9d5c8').lerp(new THREE.Color('#ff795b'), Math.max(strain / 100, (tension - 55) / 70));
      model.line.material.opacity = opacity * (attachedPlayer ? .94 : .54);
      const upperLine = model.upperLine;
      upperLine.visible = !(state === 'casting' && progress < .4) && model.gear.visible;
      this.updateFishingLine(upperLine, origin, anchor, attachedPlayer?.fishing?.tension ?? 65, time);
      upperLine.material.color.copy(model.line.material.color);
      upperLine.material.opacity = opacity * .78 * (state === 'casting' ? Math.min(1, age / .6) : 1);
      model.buoy.visible = state !== 'casting' || progress > .36;
      model.buoy.position.copy(surface); model.buoy.position.y += Math.sin(time * 3 + hazard.phase) * 3;
      this.setOpacity(model.buoy, opacity);
      const splashProgress = (progress - .4) / .24;
      model.splash.visible = state === 'casting' && splashProgress >= 0 && splashProgress < 1;
      model.splash.position.copy(surface).add(new THREE.Vector3(0, 2, 0));
      model.splash.scale.setScalar(1 + Math.max(0, splashProgress) * 3.5);
      this.setOpacity(model.splash, Math.max(0, 1 - splashProgress));
      model.previousState = state;
    }
    for (const [id, model] of this.hazardModels) if (!ids.has(id)) { this.removeHazard(model); this.hazardModels.delete(id); }
  }

  private updateNetHazard(model: HazardModel, hazard: Hazard, time: number, dt: number): void {
    const net = model.net!;
    const state = hazard.state ?? 'active';
    const age = Math.max(0, (hazard.age ?? 0) + this.visualTime - this.snapshot!.time);
    const origin = this.updateFisherman(model.fisherman, hazard, time);
    const surface = toWorld({ ...hazard, depth: 0 });
    surface.y += this.waveHeight(surface.x, surface.z, time);
    const position = toWorld(hazard);
    let topY = 0, bottomY = -8, opacity = 1;
    model.gear.scale.setScalar(1); model.gear.rotation.set(0, 0, 0);
    if (state === 'casting') {
      const t = Math.min(1, age / (hazard.castDuration ?? 1.1));
      position.lerpVectors(origin, surface, t);
      position.y += Math.sin(t * Math.PI) * 130;
      // The skirt spreads during the throw, before touching the sea.
      const spread = .08 + .92 * Math.sin(Math.min(1, t * 1.35) * Math.PI / 2);
      bottomY = -5 - Math.sin(t * Math.PI) * 12;
      net.update(topY, bottomY, fraction => Math.max(1.5, fraction * hazard.radius * spread));
      model.gear.rotation.z = Math.sin(t * Math.PI * 2) * .12;
    } else if (hazard.net) {
      const pose = hazard.net;
      const center = hazard.depth ?? (pose.topDepth + pose.bottomDepth) / 2;
      topY = center - pose.topDepth; bottomY = center - pose.bottomDepth;
      net.update(topY, bottomY, fraction => getNetRadiusAtDepth(pose, hazard.radius, pose.topDepth + (pose.bottomDepth - pose.topDepth) * fraction));
      if (pose.caughtAt !== undefined) {
        opacity = Math.min(1, Math.max(0, (NET_CAUGHT_ANIMATION_SECONDS - (this.visualTime - pose.caughtAt)) / .4));
        if(model.ownsFisherman)this.setOpacity(model.fisherman.group, opacity);
      }
      if (state === 'retrieving') {
        const t = Math.min(1, age / HAZARD_RETRIEVE_SECONDS);
        position.lerp(origin.clone().add(new THREE.Vector3(0, -24, 0)), 1 - (1 - t) ** 2);
        opacity = Math.min(1, (1 - t) / .3);
      }
    } else {
      net.update(topY, bottomY, fraction => fraction * hazard.radius);
    }
    if (model.previousState === undefined) model.gear.position.copy(position);
    else model.gear.position.lerp(position, 1 - Math.exp(-dt * 14));
    model.gear.visible = true;
    this.setOpacity(model.gear, opacity);
    model.gear.updateWorldMatrix(true, false);
    const endpoint = model.gear.localToWorld(new THREE.Vector3(0, topY, 0));
    model.line.visible = true;
    this.updateFishingLine(model.line, origin, endpoint, state === 'casting' ? 28 : hazard.net?.phase === 'sinking' ? 45 : 92, time);
    model.line.material.color.set('#c7c7ab'); model.line.material.opacity = opacity * .8;
    model.upperLine.visible = false;
    model.buoy.visible = false;
    // Water disturbance starts only when the skirt has actually landed.
    const splashAge = state === 'active' ? age : Infinity;
    model.splash.visible = splashAge < .7;
    model.splash.position.copy(surface).add(new THREE.Vector3(0, 2, 0));
    model.splash.scale.setScalar(hazard.radius / 24 * (1 + Math.min(1, splashAge / .7) * .2));
    this.setOpacity(model.splash, Math.max(0, 1 - splashAge / .7));
    model.previousState = state;
  }

  private createFisherman(kind: Hazard['kind']): FishermanRig {
    return createFishingBoat(kind);
  }

  private updateFisherman(rig: FishermanRig, hazard: Hazard, time: number): THREE.Vector3 {
    const state = hazard.state ?? 'active';
    const age = Math.max(0, (hazard.age ?? 0) + this.visualTime - this.snapshot!.time);
    const source = hazard.origin ?? { x: hazard.x - 240, y: hazard.y - 70, depth: -80 };
    const boat=hazard.boatId?this.snapshot!.boats?.find(boat=>boat.id===hazard.boatId):undefined;
    if(boat) {
      if(boat.state==='floating'&&!boat.crewReleased) {
        const cast=Math.min(1,age/((hazard.castDuration??3.6)*(hazard.kind==='net'?.8:.4)));
        const swing=state==='casting'?1.45-1.65*(cast*cast*(3-2*cast)):-.12;
        const reeling=!!hazard.hookedPlayerId||state==='retrieving'||hazard.net?.phase==='closing'||hazard.net?.phase==='hauling';
        rig.arms[0].rotation.z=swing+(reeling?Math.sin(time*7)*.08:0);
        rig.arms[1].rotation.z=state==='casting'?swing+.08:-.22+(reeling?Math.sin(time*7+Math.PI)*.14:0);
        rig.person.rotation.set(0,-(Math.atan2(hazard.y-boat.y,hazard.x-boat.x)-boat.angle),reeling?-.08:0);
      }
      rig.group.updateMatrixWorld(true);return rig.tip.getWorldPosition(new THREE.Vector3());
    }
    const boatPosition = toWorld({ ...source, depth: 0 });
    const heading = Math.atan2(hazard.y - source.y, hazard.x - source.x);
    const retrieval = state === 'retrieving' ? Math.min(1, age / HAZARD_RETRIEVE_SECONDS) : 0;
    const departing = Math.max(0, (retrieval - .65) / .35);
    boatPosition.x -= Math.cos(heading) * departing * 100;
    boatPosition.z -= Math.sin(heading) * departing * 100;
    boatPosition.y = WATER_TOP + this.waveHeight(boatPosition.x, boatPosition.z, time);
    rig.group.position.copy(boatPosition); rig.group.rotation.set(Math.sin(time * 1.1 + hazard.phase) * (.018 + this.weatherStrength * .045), -heading, Math.sin(time * .9 + hazard.phase) * (.024 + this.weatherStrength * .05), 'YXZ');
    const cast = Math.min(1, age / ((hazard.castDuration ?? 3.6) * (hazard.kind === 'net' ? .8 : .4)));
    const swing = state === 'casting' ? 1.45 - 1.65 * (cast * cast * (3 - 2 * cast)) : -.12;
    const reeling = !!hazard.hookedPlayerId || state === 'retrieving' || hazard.net?.phase === 'closing' || hazard.net?.phase === 'hauling';
    rig.arms[0].rotation.z = swing + (reeling ? Math.sin(time * 7) * .08 : Math.sin(time * 2) * .025);
    rig.arms[1].rotation.z = state === 'casting' ? swing + .08 : -.22 + (reeling ? Math.sin(time * 7 + Math.PI) * .14 : 0);
    rig.arms[1].rotation.y = -.25;
    rig.person.rotation.z = reeling ? -.08 + Math.sin(time * 3) * .025 : -.025;
    const fadeIn = state === 'casting' ? Math.min(1, age / .6) : 1;
    const fadeOut = state === 'retrieving' ? Math.min(1, (1 - retrieval) / .3) : 1;
    this.setOpacity(rig.group, fadeIn * fadeOut);
    rig.group.updateMatrixWorld(true);
    return rig.tip.getWorldPosition(new THREE.Vector3());
  }

  private createHazard(hazard: Hazard): HazardModel {
    const group = new THREE.Group(), gear = new THREE.Group(); group.add(gear);
    const sharedRig=hazard.boatId?this.surfaceActors.getBoatRig(hazard.boatId):undefined;
    const fisherman=sharedRig??this.createFisherman(hazard.kind),ownsFisherman=!sharedRig,upperLine=this.makeFishingLine();
    upperLine.renderOrder=2;group.add(upperLine);if(ownsFisherman){group.add(fisherman.group);fisherman.group.visible=!hazard.boatId;}
    const line = this.makeFishingLine(); group.add(line);
    let net: CastNetModel | undefined;
    if (hazard.kind === 'hook') {
      const curve = new THREE.CatmullRomCurve3(HOOK_CURVE.map(point=>new THREE.Vector3(...point)));
      const metal=this.material('#b4c7c3',.2,{metalness:.7});
      this.mesh(new THREE.TubeGeometry(curve,24,HOOK_WIRE_RADIUS,7,false),metal,gear);
      this.mesh(new THREE.TorusGeometry(1.25,.35,6,12),metal,gear,...HOOK_EYE);
      const baitGeometry=createHookBaitGeometry();
      const bait=this.mesh(baitGeometry,this.material('#f0ad95'),gear,...HOOK_BAIT_ANCHOR);
      bait.scale.setScalar(hazard.bait?.size??6);bait.rotation.z=.4;bait.name='edible-bait';
      const tip=this.mesh(new THREE.ConeGeometry(.8,3,5),metal,gear);tip.rotation.z=.3;
      tip.position.copy(new THREE.Vector3(...HOOK_TIP).sub(new THREE.Vector3(0,1.5,0).applyAxisAngle(new THREE.Vector3(0,0,1),.3)));
    } else {
      net = new CastNetModel(); gear.add(net.group);
    }
    const splash = this.createSplash(); group.add(splash);
    const buoy = new THREE.Group(); group.add(buoy);
    this.mesh(new THREE.SphereGeometry(7, 10, 8), this.material('#efae75', .4), buoy);
    this.mesh(new THREE.CylinderGeometry(2, 2, 19, 6), this.material('#f3e3be'), buoy, 0, 8, 0);
    return { group, gear, line, splash, buoy, fisherman, ownsFisherman, upperLine, net, broken: hazard.lineBroken === true };
  }

  private fishMouth(model: FishModel): THREE.Vector3 {
    model.group.updateMatrixWorld(true);
    if (model.mouth) return model.mouth.getWorldPosition(new THREE.Vector3());
    return model.group.localToWorld(new THREE.Vector3(1.11, -.08, 0));
  }

  private makeFishingLine(): THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial> {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(25 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: '#c4d6c7', transparent: true, opacity: .7, depthWrite: false }));
    line.frustumCulled = false;
    return line;
  }

  private updateFishingLine(line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>, anchor: THREE.Vector3, end: THREE.Vector3, tension: number, time: number): void {
    const positions = line.geometry.getAttribute('position');
    const slack = 1 - Math.max(0, Math.min(100, tension)) / 100;
    const sag = Math.min(80, anchor.distanceTo(end) * .19) * slack;
    for (let i = 0; i < positions.count; i++) {
      const t = i / (positions.count - 1), curve = Math.sin(t * Math.PI);
      positions.setXYZ(i, THREE.MathUtils.lerp(anchor.x, end.x, t) + curve * (slack * 23 + Math.sin(time * 12 + t * 7) * (1 - slack) * 1.7), THREE.MathUtils.lerp(anchor.y, end.y, t) - curve * sag, THREE.MathUtils.lerp(anchor.z, end.z, t) + curve * slack * 12);
    }
    positions.needsUpdate = true;
  }

  private createSplash(): THREE.Group {
    const group = new THREE.Group();
    for (let i = 0; i < 2; i++) {
      const ring = this.mesh(new THREE.TorusGeometry(15 + i * 9, 1.2, 5, 36), new THREE.MeshBasicMaterial({ color: '#d6eee0', transparent: true, opacity: .65 - i * .15, depthWrite: false }), group);
      ring.rotation.x = Math.PI / 2;
    }
    return group;
  }

  private createFishingEffect(player: Player, model: FishModel): void {
    const old = this.fishingEffects.get(player.id);
    if (old) { this.actors.remove(old.group); this.disposeObject(old.group); }
    const result = player.fishingResult!;
    const origin = model.lastMouth?.clone() ?? this.fishMouth(model);
    const anchor = model.lastAnchor?.clone() ?? origin.clone().setY(WATER_TOP);
    const group = new THREE.Group();
    const line = this.makeFishingLine(); group.add(line);
    const positions = new Float32Array(28 * 3);
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    const particles = new THREE.Points(geometry, new THREE.PointsMaterial({ color: result.kind === 'escaped' ? '#ffe0a4' : '#d3efdf', size: 4, transparent: true, opacity: .9, depthWrite: false })); particles.frustumCulled = false; group.add(particles);
    const splash = this.createSplash(); splash.position.copy(origin).setY(WATER_TOP + 3); splash.name = 'result-splash'; group.add(splash);
    this.actors.add(group); this.fishingEffects.set(player.id, { group, line, particles, origin, anchor, at: result.at, kind: result.kind });
    if (result.kind === 'escaped' && model.lastHookId) { const hazard = this.hazardModels.get(model.lastHookId); if (hazard) hazard.broken = true; }
  }

  private updateFishingEffects(): void {
    for (const [id, effect] of this.fishingEffects) {
      const age = Math.max(0, this.visualTime - effect.at), duration = FISHING_CAUGHT_ANIMATION_SECONDS;
      if (age >= duration) { this.actors.remove(effect.group); this.disposeObject(effect.group); this.fishingEffects.delete(id); continue; }
      const t = age / duration;
      const endpoint = effect.origin.clone().lerp(effect.anchor, Math.min(1, t * 1.8));
      effect.line.visible = effect.kind === 'escaped';
      this.updateFishingLine(effect.line, effect.anchor, endpoint, 15, this.lastTime / 1000);
      effect.line.material.opacity = (1 - t) * .8;
      const positions = effect.particles.geometry.getAttribute('position');
      const center = effect.kind === 'caught' ? effect.origin.clone().setY(WATER_TOP) : effect.origin;
      for (let i = 0; i < positions.count; i++) {
        const a = rnd(i * 8) * Math.PI * 2, speed = 24 + rnd(i * 9) * 65;
        positions.setXYZ(i, center.x + Math.cos(a) * age * speed, center.y + (rnd(i * 11) - .35) * age * 100 - age * age * 14, center.z + Math.sin(a) * age * speed);
      }
      positions.needsUpdate = true; effect.particles.material.opacity = (1 - t) * .9;
      const splash = effect.group.getObjectByName('result-splash')!;
      splash.visible = effect.kind === 'caught'; splash.scale.setScalar(1 + t * 4); this.setOpacity(splash, 1 - t);
    }
  }

  private setOpacity(object: THREE.Object3D, opacity: number): void {
    object.traverse(node => {
      const mesh = node as THREE.Mesh;
      if (!mesh.material) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!material.userData.originalOpacity) material.userData.originalOpacity = { opacity: material.opacity, transparent: material.transparent };
        const original = material.userData.originalOpacity;
        const transparent = original.transparent || opacity < .999;
        if (material.transparent !== transparent) { material.transparent = transparent; material.needsUpdate = true; }
        material.opacity = original.opacity * Math.max(0, opacity);
      }
    });
  }

  private removeHazard(model: HazardModel): void {
    this.actors.remove(model.group); this.disposeObject(model.group);
  }

  private updateLabels(): void {
    const rect = this.canvas.getBoundingClientRect();
    const me=this.snapshot!.players.find(player=>player.id===this.playerId);
    this.kaijuBattle.updateLabels(this.camera,this.width,this.height,rect.left,rect.top,me);
    const target=me?availableHuntTargets(me,this.snapshot!).find(target=>target.id===this.huntView.targetId):undefined;
    const hunted=target&&me&&!isHuntTargetObscured(me,target,this.snapshot!)?target:this.snapshot!.seagulls?.find(bird=>bird.id===this.huntView.targetId);
    this.huntReticle.hidden = !hunted;
    if (hunted) {
      const kind='kind' in hunted?hunted.kind:'seagull';
      const baitMesh=kind==='bait'?this.hazardModels.get(hunted.id)?.gear.getObjectByName('edible-bait'):undefined;
      const position = baitMesh?.getWorldPosition(new THREE.Vector3()) ?? this.marineLife.getPosition(hunted.id) ?? this.fishModels.get(hunted.id)?.group.position.clone() ?? this.birdModels.get(hunted.id)?.group.position.clone() ?? this.surfaceActors.getCastawayPosition(hunted.id) ?? toWorld(hunted);
      const point = position.clone().project(this.camera);
      this.huntReticle.hidden = point.z < -1 || point.z > 1 || Math.abs(point.x) > .98 || Math.abs(point.y) > .95;
      const diameter = THREE.MathUtils.clamp((hunted.size??18) * 3.6 * this.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * this.camera.position.distanceTo(position)), 32, 160);
      this.huntReticle.style.width = `${diameter}px`; this.huntReticle.style.height = `${diameter}px`;
      this.huntReticle.style.transform = `translate(${(point.x + 1) * this.width / 2 + rect.left}px, ${(-point.y + 1) * this.height / 2 + rect.top}px) translate(-50%, -50%)`;
      this.huntReticle.dataset.phase = this.huntView.phase;
      this.huntReticle.dataset.kind=kind==='bait'?'bait':kind==='meat'?'meat':'creature';
      this.huntReticle.firstElementChild!.textContent = mobileControlInstruction(kind==='seagull'?'F 咬海鷗':kind==='bait'?'鉤餌 · 咬下會上鉤':kind==='meat'?this.huntView.phase==='preview'?'F 收肉':'收肉中':this.huntView.phase === 'preview' ? 'F 追咬' : this.huntView.phase === 'collecting' ? '吃肉' : this.huntView.phase === 'biting' ? '咬擊中' : '追咬');
    }
    for (const model of this.fishModels.values()) {
      if (!model.name) continue;
      const point = model.group.position.clone(); point.y += model.kaijuRig ? model.group.scale.x * 1.9 : -(model.group.scale.x * .95 + 14);
      point.project(this.camera);
      const visible = model.group.visible && point.z < 1 && Math.abs(point.x) < 1.1 && Math.abs(point.y) < 1.1;
      model.name.style.display = visible ? '' : 'none';
      model.name.style.transform = `translate(${(point.x + 1) * this.width / 2 + rect.left}px, ${(-point.y + 1) * this.height / 2 + rect.top}px) translate(-50%, 0)`;
    }
  }

  private removeModel(model: FishModel): void {
    this.actors.remove(model.group); model.name?.remove(); this.disposeObject(model.group);
    if (model.waterTrail) { this.actors.remove(model.waterTrail); this.disposeObject(model.waterTrail); }
  }

  private batchStaticMeshes(group: THREE.Group): void {
    // One draw call per material keeps dense procedural vegetation inexpensive.
    const batches = new Map<THREE.Material, { meshes: THREE.Mesh[]; geometries: THREE.BufferGeometry[] }>();
    for (const child of [...group.children]) {
      if (!(child instanceof THREE.Mesh) || Array.isArray(child.material)) continue;
      child.updateMatrix();
      let batch = batches.get(child.material);
      if (!batch) { batch = { meshes: [], geometries: [] }; batches.set(child.material, batch); }
      batch.meshes.push(child);
      batch.geometries.push(child.geometry.clone().applyMatrix4(child.matrix));
    }
    for (const [material, batch] of batches) {
      const merged = mergeGeometries(batch.geometries, false);
      if (merged) {
        for (const mesh of batch.meshes) { group.remove(mesh); mesh.geometry.dispose(); }
        group.add(new THREE.Mesh(merged, material));
      }
      for (const geometry of batch.geometries) geometry.dispose();
    }
  }

  private disposeObject(object: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    object.traverse(node => {
      if (node instanceof THREE.InstancedMesh) node.dispose();
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }
}
