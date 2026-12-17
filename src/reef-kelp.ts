import * as THREE from 'three';

/** A whole swaying tuft in one draw call. Curled ribbons catch light on their midribs. */
export function createReefKelp(seed: number): THREE.Group {
  const vertices: number[] = [], colors: number[] = [], phases: number[] = [], indices: number[] = [];
  const root = new THREE.Color('#083464');
  const leaf = new THREE.Color(['#0de2ac', '#62da75', '#0cc2be'][seed % 3]);
  const tip = new THREE.Color('#efff91'), tint = new THREE.Color();
  const steps = 12;
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const height = 142 + random() * 85, heading = random() * Math.PI * 2;
  for (let blade = 0; blade < 9; blade++) {
    const start = vertices.length / 3;
    const angle = heading + blade * 2.4, width = 6 + random() * 8;
    const heightRatio = 1.16 - blade * .071;
    const spread = 8 + blade * 6 + 16 * random();
    const phase = random() * Math.PI * 2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const twist = angle + t * 2.3 + .66 * Math.sin(phase + t * 6);
      const r = 7 + spread * t + t * 11 * Math.sin(phase + t * 9);
      const w = width * (.02 + .23 * (1 - t) + Math.sin(Math.PI * t) ** .63) * (1 + .16 * Math.cos(phase + i * 2.6));
      const x = r * Math.cos(angle) + 14 * t * Math.sin(phase + 10 * t);
      const z = r * Math.sin(angle) + 8 * t * Math.sin(phase + 7 * t);
      // Sink the roots a little so even the outer leaves meet sloping ground.
      const y = height * heightRatio * t - 9;
      for (let side = -1; side <= 1; side++) {
        const rib = side === 0 ? w * .45 : 0;
        vertices.push(x + Math.cos(twist) * w * side - Math.sin(twist) * rib, y,
          z + Math.sin(twist) * w * side + Math.cos(twist) * rib);
        phases.push(phase + 4 * t);
        tint.copy(root).lerp(leaf, t * t).lerp(tip, t ** 5 * .55).multiplyScalar(side === 0 ? 1.2 : .72);
        colors.push(tint.r, tint.g, tint.b);
      }
      if (i) for (let j = 0; j < 2; j++) {
        const a = start + 3 * (i - 1) + j;
        indices.push(a, a + 1, a + 3, a + 3, a + 1, a + 4);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('bladePhase', new THREE.Float32BufferAttribute(phases, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .79, side: THREE.DoubleSide });
  material.defines = { ...material.defines, REEF_KELP: 1 };
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, material));
  return group;
}
