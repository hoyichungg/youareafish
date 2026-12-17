import * as THREE from 'three';

type Section = [height: number, radius: number, tint: number, dx?: number, dz?: number, ripple?: number];

/** One indexed mesh per outcrop. Keep the material local so nearby coral can fade independently. */
export function createCoralGarden(seed: number): THREE.Group {
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const color = new THREE.Color();

  // Stack rings from the base up, then fold inwards for plate rims and sponge openings.
  function grow(x: number, z: number, sides: number, aspect: number, sections: Section[]) {
    const phase = random() * Math.PI * 2;
    const start = positions.length / 3;
    for (const [height, radius, tint, dx = 0, dz = 0, ripple = 0] of sections) {
      const row = positions.length / 3;
      color.setHex(tint);
      for (let i = 0; i < sides; i++) {
        const angle = Math.PI * 2 * i / sides;
        const lobe = Math.sin(angle * 3 + phase) + 0.4 * Math.sin(angle * 5 - phase);
        const r = radius * (1 + 0.09 * lobe);
        positions.push(x + dx + r * Math.cos(angle), height + ripple * lobe, z + dz + r * aspect * Math.sin(angle));
        colors.push(color.r, color.g, color.b);
        if (row === start) continue;
        const a = row + i, b = row + (i + 1) % sides;
        indices.push(a - sides, a, b - sides, b - sides, a, b);
      }
    }
    const last = positions.length / 3 - sides;
    for (let i = 1; i < sides - 1; i++) {
      indices.push(start, start + i, start + i + 1, last, last + i + 1, last + i);
    }
  }

  const tall = random() > 0.5;
  const crown = tall ? 42 : 26;
  for (const [x, z, height, width] of [[0, 0, crown, 65], [-48, 18, 24, 36], [40, -22, 21, 41]]) {
    grow(x, z, 8, 0.8, [
      [-12, width, 0x122643], [height * 0.4, width * 0.94, 0x273768, 0, 0, 3],
      [height - 4, width * 0.75, 0x335189, 4, 0, 4], [height, width * 0.5, 0x227e8b],
    ]);
  }

  // Staghorn fans spread out from the top of the rock with new growth on the tips.
  const [base, branch, tip] = [
    [0x8e164e, 0xff404c, 0xffb280],
    [0x59219e, 0xcd42ef, 0xffb8ed],
    [0xb8344b, 0xff791e, 0xffdf72],
  ][Math.floor(random() * 3)];
  const arms = tall ? 4 : 6;
  for (let i = 0; i < arms; i++) {
    const offset = i / (arms - 1) - 0.5;
    const x = offset * 44, z = random() * 20 - 10;
    const reach = offset * (65 + 22 * random()), lean = random() * 46 - 23;
    const height = (tall ? 70 : 95) + random() * 35 - 28 * Math.abs(offset);
    grow(x, z, 6, 1, [
      [crown - 7, 9, base], [crown + height * 0.45, 6, branch, reach * 0.75, lean * 0.8],
      [crown + height - 9, 4, branch, reach, lean], [crown + height, 2, tip, reach, lean],
    ]);
    for (const side of [-1, 1]) {
      const fork = crown + height * (side < 0 ? 0.42 : 0.6);
      const dx = side * (11 + 13 * random()), dz = side * (10 + 9 * random());
      grow(x + reach * (side < 0 ? 0.7 : 0.84), z + lean * 0.84, 5, 1, [
        [fork - 2, 5, branch], [fork + 14, 3.8, branch, dx, dz],
        [fork + 25 + 14 * random(), 1.8, tip, dx, dz],
      ]);
    }
  }

  // Cabbage coral shelves curl up at the edge, exposing a bright scalloped lip.
  const [plate, rim] = branch === 0xff791e ? [0xdf377d, 0xffb1bc] : [0xf47022, 0xffdc64];
  const tiers = tall ? 5 : 3;
  for (let i = 0; i < tiers; i++) {
    const y = 16 + i * 14, width = 39 - i * 3;
    grow(-53 + (i % 2) * 13, 17 + random() * 10, 14, 0.84, [
      [y - 20, 8, 0x722054], [y, width, plate, -8, 0, 3],
      [y + 4, width, rim, -8, 0, 3], [y + 3, width * 0.85, plate, -8, 0, 2],
      [y, 6, 0xad2949],
    ]);
  }

  // Tube sponges have real recessed mouths, with the interior kept in shade.
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 0.4;
    const dx = Math.cos(angle) * 17, dz = Math.sin(angle) * 17;
    const h = 43 + random() * 40, r = 7 + random() * 6;
    grow(39 + dx, 12 + dz, 8, 1, [
      [3, r * 0.72, 0x461675], [h - 8, r, 0xad55fb, dx, dz],
      [h, r * 1.05, 0xffaddc, dx, dz, 1], [h, r * 0.68, 0xd28cfd, dx, dz, 1],
      [h - 9, r * 0.6, 0x310e59, dx, dz],
    ]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 })));
  group.rotation.y = random() * Math.PI * 2;
  group.scale.setScalar(0.9 + 0.2 * random());
  return group;
}
