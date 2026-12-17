import * as THREE from 'three';

/**
 * Approximate refraction once at load time. Each point on a rippled surface
 * deposits the same light energy on the floor. Where rays fold over one
 * another they naturally create bright filaments. Integer wave frequencies
 * and wrapping both axes keep the resulting field seamless.
 */
function makeReefTexture(): THREE.DataTexture {
  const side = 256, samples = side * 2, wrap = samples - 1;
  const energy = new Float32Array(side * side);
  const pixels = new Uint8Array(energy.length * 4);
  const sine = Float32Array.from({ length: samples }, (_, i) => Math.sin(i * Math.PI * 2 / samples));
  const waves = [
    [5, 2, 0.65, 107], [3, -4, 0.71, 58], [1, 7, 0.52, 320],
    [8, -1, 0.48, 26], [5, 7, 0.40, 407], [-6, 8, 0.31, 235],
    [11, 5, 0.22, 18], [-4, 13, 0.17, 282],
  ].map(([kx, ky, strength, shift]) => {
    const amplitude = side * strength / (2 * Math.PI * (kx * kx + ky * ky));
    return { kx, ky, shift, ax: kx * amplitude, ay: ky * amplitude };
  });
  for (let y = 0; y < samples; y++) for (let x = 0; x < samples; x++) {
    let u = x / 2, v = y / 2;
    for (let i = 0; i < waves.length; i++) {
      const wave = waves[i];
      const slope = sine[(wave.kx * x + wave.ky * y + wave.shift) & wrap];
      u += slope * wave.ax;
      v += slope * wave.ay;
    }
    const left = Math.floor(u), top = Math.floor(v);
    const a = u - left, b = v - top;
    const x0 = left & (side - 1), x1 = (left + 1) & (side - 1);
    const y0 = (top & (side - 1)) * side, y1 = ((top + 1) & (side - 1)) * side;
    energy[y0 + x0] += (1 - a) * (1 - b);
    energy[y0 + x1] += a * (1 - b);
    energy[y1 + x0] += (1 - a) * b;
    energy[y1 + x1] += a * b;
  }
  // Pack a smooth two-dimensional flow field and sand grain into spare channels.
  let seed = 317;
  for (let i = 0; i < energy.length; i++) {
    const x = i % side * 2, y = Math.floor(i / side) * 2;
    pixels[i * 4] = Math.min(255, energy[i] * 13);
    pixels[i * 4 + 1] = 127 + 74 * sine[(x + 2 * y) & wrap] + 52 * sine[(3 * x - 4 * y) & wrap];
    pixels[i * 4 + 2] = 127 + 71 * sine[(2 * x - y) & wrap] + 55 * sine[(x + 4 * y) & wrap];
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    pixels[i * 4 + 3] = seed >>> 24;
  }
  const texture = new THREE.DataTexture(pixels, side, side);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const floorLight = /* glsl */ `
  if (reefSun > 0.0) {
    float depth = reefWaterTop - vReefWorld.y;
    vec2 p = (vReefWorld.xz + vec2(-0.25, 0.39) * depth) / 810.0;
    vec2 flow = texture2D(reefPattern, p * 0.76 + reefTime * vec2(0.018, -0.033)).gb - 0.5;
    vec2 q = mat2(0.95, 0.74, -0.74, 0.95) * p;
    float a = texture2D(reefPattern, p + 0.085 * flow + reefTime * vec2(0.008, 0.003)).r;
    float b = texture2D(reefPattern, q - 0.051 * flow.yx - reefTime * vec2(0.004, 0.009)).r;
    float grain = texture2D(reefPattern, vReefWorld.xz / 500.0).a - 0.5;
    float mask = reefSun * (1.0 - smoothstep(460.0, 1150.0, depth));
    float caustic = a * (0.85 + b) + 0.52 * b;
    float filaments = smoothstep(0.58, 1.12, caustic);
    vec3 filtered = vec3(0.65, 0.88, 0.98) + vec3(1.4, 1.32, 1.05) * caustic;
    #ifdef REEF_SAND
      // A wider, cooler shadow band separates the sandy shelf from the distant blue water.
      float bank = smoothstep(-0.37, 0.29, flow.y + 0.25 * flow.x);
      filtered *= mix(vec3(0.23, 0.60, 0.96), vec3(0.83, 1.04, 1.12), bank);
    #endif
    outgoingLight *= mix(vec3(1.0), filtered + flow.x * 0.15 + grain * 0.15, mask);
    outgoingLight += vec3(0.12, 0.32, 0.34) * filaments * mask * max(0.0, dot(normal, viewMatrix[1].xyz));
  }
`;

/** World-anchored particles drift past the camera; the box relays at zero alpha. */
export function createReefParticles(count: number, waterTop: number): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const geometry = new THREE.BufferGeometry();
  const positions = Float32Array.from({ length: count * 3 }, (_, i) => {
    const n = Math.sin((i + 50) * 127.1 + 311.7) * 43758.5453;
    return n - Math.floor(n);
  });
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uTime: { value: 0 }, uWaterTop: { value: waterTop },
      uFogColor: { value: new THREE.Color() }, uOpacity: { value: 0.2 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uWaterTop;
      varying float vSparkle;
      void main() {
        float t = uTime * (0.35 + position.z * 0.46) + position.x * 41.0;
        vec3 drift = vec3(6.0 * sin(t) + uTime * 6.5, uTime * (1.0 + 6.0 * position.y), 9.0 * cos(t));
        vec3 world = position * 1650.0 + drift;
        vec3 delta = mod(world - cameraPosition + 825.0, 1650.0) - 825.0;
        float distanceToEye = length(delta);
        float fade = smoothstep(50.0, 180.0, distanceToEye) * (1.0 - smoothstep(600.0, 820.0, distanceToEye));
        float submerged = smoothstep(2.0, 32.0, uWaterTop - cameraPosition.y - delta.y);
        vSparkle = fade * submerged * (0.7 + 0.3 * sin(t + position.y * 73.0));
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * delta, 1.0);
        gl_PointSize = clamp((810.0 + position.z * 1330.0) / max(90.0, distanceToEye), 1.0, 6.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uFogColor;
      varying float vSparkle;
      void main() {
        float radius = length(gl_PointCoord - 0.5);
        float a = 1.0 - smoothstep(0.12, 0.5, radius);
        vec3 c = mix(uFogColor, vec3(0.64, 0.96, 1.0), 0.72);
        gl_FragColor = vec4(c, a * vSparkle * uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const result = new THREE.Points(geometry, material);
  result.frustumCulled = false;
  return result;
}

/** One depth-tested batch of 3D shafts, anchored in the sea rather than the camera. */
function makeBeams(time: THREE.Uniform<number>, sun: THREE.Uniform<number>) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  geometry.setIndex([0, 2, 1, 1, 2, 3]);
  geometry.instanceCount = 81;
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { reefTime: time, reefSun: sun },
    vertexShader: /* glsl */ `
      uniform float reefTime;
      varying vec2 vBeam;
      varying float vWeight;
      void main() {
        vec2 index = vec2(float(gl_InstanceID % 9), float(gl_InstanceID / 9)) - 4.0;
        vec3 top = modelMatrix[3].xyz;
        vec2 cell = floor(top.xz / 480.0) + index;
        vec3 seed = fract(sin(vec3(dot(cell, vec2(17.1, 81.7)), dot(cell, vec2(64.3, 13.3)),
          dot(cell, vec2(31.4, 75.7)))) * 1743.36);
        vec2 anchor = (cell + 0.1 + seed.xy * 0.8) * 480.0;
        float phase = reefTime * 0.43 + seed.x * 25.0;
        float d = distance(anchor, cameraPosition.xz);
        float weight = smoothstep(280.0, 640.0, d) * (1.0 - smoothstep(1100.0, 1800.0, d));
        float depth = position.y * (690.0 + seed.y * 360.0);
        vec2 right = vec2(viewMatrix[0].x, viewMatrix[2].x);
        float width = (65.0 + seed.z * 118.0) * (0.72 + position.y * 1.15);
        vec2 p = anchor + depth * vec2(0.25, -0.39) + right * (position.x * width + sin(phase) * 15.0);
        vBeam = position.xy;
        vWeight = weight * (0.82 + 0.18 * cos(phase * 1.6));
        // Cull the whole quad, including empty shafts right in front of the lens.
        gl_Position = weight > 0.0 ? projectionMatrix * viewMatrix * vec4(p.x, top.y - depth, p.y, 1.0)
                                   : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float reefSun;
      varying vec2 vBeam;
      varying float vWeight;
      void main() {
        float edge = 1.0 - smoothstep(0.0, 1.0, abs(vBeam.x));
        float fade = smoothstep(0.0, 0.025, vBeam.y) * (1.0 - smoothstep(0.0, 1.0, vBeam.y));
        float streak = 0.48 + 0.23 * cos(vBeam.x * 9.5) + 0.12 * sin(vBeam.x * 25.0);
        streak += 0.42 * smoothstep(0.8, 1.0, cos(vBeam.x * 34.0 + vWeight));
        gl_FragColor = vec4(0.42, 0.92, 1.0, 0.24 * reefSun * vWeight * fade * edge * streak);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'reef-sunbeams';
  mesh.frustumCulled = false;
  return mesh;
}

export class ReefLight {
  private readonly clock = new THREE.Uniform(0);
  readonly sunlight = new THREE.Uniform(0);
  private readonly water = new THREE.Color('#006ce3');
  readonly pattern = new THREE.Uniform(makeReefTexture());
  readonly beams = makeBeams(this.clock, this.sunlight);
  private readonly horizon = new THREE.Mesh(new THREE.SphereGeometry(4200, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false,
    uniforms: { reefSun: this.sunlight },
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float reefSun;
      varying vec3 vRay;
      void main() {
        vec3 ray = normalize(vRay);
        float up = smoothstep(-0.28, 0.18, ray.y);
        float glow = max(dot(ray, normalize(vec3(-0.25, 0.6, 0.39))), 0.0);
        vec3 sky = mix(vec3(0.0, 0.19, 0.6), vec3(0.06, 0.88, 1.0), up);
        gl_FragColor = vec4(sky + glow * glow * 0.33, 0.86 * reefSun * up);
      }
    `,
  }));

  constructor(environment: THREE.Group, particles: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>, waterTop: number) {
    const materials = new Set<THREE.MeshStandardMaterial>();
    environment.traverse(object => {
      if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) materials.add(object.material);
    });
    const uniforms = { reefSun: this.sunlight, reefTime: this.clock, reefWaterTop: new THREE.Uniform(waterTop), reefPattern: this.pattern };
    for (const material of materials) {
      material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, uniforms);
        // Reconstruct from the final view-space vertex so the same projection
        // works across adjacent terrain tiles, instanced rocks and swaying plants.
        shader.vertexShader = `
          varying vec3 vReefWorld;
          #ifdef REEF_KELP
            uniform float reefTime;
            attribute float bladePhase;
          #endif
        ` + shader.vertexShader.replace(
          '#include <project_vertex>',
          `
            #ifdef REEF_KELP
              // Ripple along individual leaves while their roots stay on the bed.
              float sway = 8.0 * smoothstep(0.0, 240.0, transformed.y);
              transformed.xz += sway * vec2(sin(bladePhase - reefTime * 1.6), cos(bladePhase - reefTime));
            #endif
            #include <project_vertex>
            vReefWorld = cameraPosition + mvPosition.xyz * mat3(viewMatrix);
          `
        );
        shader.fragmentShader = `
          varying vec3 vReefWorld;
          uniform sampler2D reefPattern;
          uniform float reefTime, reefSun, reefWaterTop;
        ` + shader.fragmentShader.replace('#include <opaque_fragment>', floorLight + '\n#include <opaque_fragment>');
      };
    }
    particles.material.uniforms.uTime = this.clock;
    this.beams.position.y = waterTop;
    this.horizon.renderOrder = -2;
    this.horizon.name = 'reef-horizon';
    environment.add(this.horizon, this.beams);
  }

  update(time: number, camera: THREE.Camera, fog: THREE.FogExp2, daylight: number, clouds: number, meters: number, aboveWater: number): void {
    this.clock.value = time;
    const shallow = 1 - THREE.MathUtils.smoothstep(meters, 35, 200);
    const intensity = shallow * (1 - aboveWater) * daylight * (1 - clouds * 0.87);
    this.sunlight.value = THREE.MathUtils.clamp(intensity, 0, 1);
    this.horizon.visible = this.beams.visible = this.sunlight.value > 0.005;
    this.beams.position.x = camera.position.x;
    this.beams.position.z = camera.position.z;
    this.horizon.position.copy(camera.position);
    fog.color.lerp(this.water, this.sunlight.value * 0.85);
  }

  dispose(): void {
    this.pattern.value.dispose();
    for (const mesh of [this.horizon, this.beams]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
