import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createShark } from './shark-shapes';
import { smooth } from './shark-geometry';

export type PlayableFishRig = {
  group: THREE.Group; tail: THREE.Group; fins: THREE.Group[]; angle: number;
  mouth: THREE.Mesh; body: THREE.Mesh;
};

type Point = [number, number, number];
const { PI, cos, sin, sqrt } = Math;
const shade = (color: THREE.Color, amount: number) => color.clone().multiplyScalar(amount);
const mix = (from: THREE.Color, to: THREE.Color, fraction: number) => from.clone().lerp(to, fraction);
const pearl = new THREE.Color('#fff2cd');

function pigments(species: string, accent: string) {
  const chosen = new THREE.Color(accent);
  const hsl = chosen.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  const paint = (shift: number, saturation: number, lightness: number) =>
    new THREE.Color().setHSL(hsl.h + shift, saturation, lightness, THREE.SRGBColorSpace);
  const cool = hsl.h > .25 && hsl.h < .8;
  const flank = paint(cool ? .01 : -.013, Math.min(1, hsl.s + .24), cool ? .59 : .55);
  const finBase = paint(cool ? .074 : -.076, .92, .48);
  switch (species) {
    case 'mackerel':
      return { back: new THREE.Color('#155081'), flank: mix(new THREE.Color('#2eb6bf'), chosen, .28),
        band: new THREE.Color('#103e62'), fin: new THREE.Color('#13829d'), edge: chosen };
    case 'barracuda':
      return { back: new THREE.Color('#266568'), flank: mix(new THREE.Color('#b7d8d9'), chosen, .24),
        band: new THREE.Color('#315558'), fin: new THREE.Color('#328688'), edge: chosen };
    case 'grouper':
      return { back: mix(new THREE.Color('#753e38'), finBase, .29), flank: mix(new THREE.Color('#de7950'), chosen, .54),
        band: new THREE.Color('#5c2c39'), fin: finBase, edge: chosen };
    default:
      return { back: new THREE.Color('#103048'), flank, band: new THREE.Color('#082133'),
        fin: new THREE.Color('#16435a'), edge: chosen };
  }
}
type Pigments = ReturnType<typeof pigments>;

// Profiles along the spine [x, vertical radius, lateral radius, centre height].
// The last few sections curve around the mouth anchor shared by all four rigs.
type Section = [x: number, height: number, width: number, centerY?: number];
function profile(species: string): Section[] {
  switch (species) {
    case 'mackerel': return [
      [-1.09,.016,.01],[-1,.083,.07],[-.8,.134,.12],[-.45,.28,.23],[.03,.426,.34],
      [.38,.408,.33],[.7,.305,.27],[.98,.143,.145,-.03],[1.085,.066,.068,-.054],[1.12,.002,.002,-.06],
    ];
    case 'barracuda': return [
      [-1.09,.016,.01],[-1,.075,.06],[-.8,.121,.095],[-.51,.21,.184],[.04,.29,.26],
      [.42,.283,.244],[.7,.228,.198],[.85,.145,.14,-.02],[1,.08,.095,-.048],[1.12,.002,.002,-.05],
    ];
    case 'grouper': return [
      [-1.09,.02,.02],[-1,.19,.127],[-.76,.302,.233],[-.45,.522,.414],[-.025,.706,.56],
      [.35,.752,.595,.022],[.62,.676,.534,.034],[.82,.505,.445],[.975,.316,.298,-.085],
      [1.066,.207,.183,-.114],[1.105,.106,.099,-.136],[1.12,.002,.002,-.14],
    ];
    default: return [
      [-1.09,.016,.01],[-1,.127,.095],[-.82,.202,.154],[-.53,.41,.31],[-.19,.571,.438],
      [.185,.645,.496],[.5,.611,.46],[.745,.5,.391,-.013],[.932,.342,.287,-.042],
      [1.053,.193,.176,-.072],[1.103,.097,.093,-.092],[1.12,.002,.002,-.101],
    ];
  }
}

// A centripetal spline stays smooth across the tightly spaced snout sections.
// Use the same sampled surface to seat the eyes, scales and mouth.
function sampledProfile(species: string, preview: boolean) {
  const knots = profile(species);
  const curve = new THREE.CatmullRomCurve3(knots.map(([x, h, w]) => new THREE.Vector3(x, h, w)));
  const sections = curve.getPoints(preview ? 120 : 40);
  return sections.map(({ x, y: height, z: width }, i) => {
    const t = i * (knots.length - 1) / (sections.length - 1), j = Math.floor(t);
    const centerY = THREE.MathUtils.lerp(knots[j][3] ?? 0, knots[j + 1]?.[3] ?? 0, t - j);
    return { x, height, width, centerY };
  });
}
type Profile = ReturnType<typeof sampledProfile>;

function sectionAt(sections: Profile, x: number) {
  const i = sections.findIndex(section => section.x >= x);
  if (i < 0) return sections.at(-1)!;
  if (!i) return sections[0];
  const a = sections[i - 1], b = sections[i];
  const t = (x - a.x) / (b.x - a.x);
  return {
    height: THREE.MathUtils.lerp(a.height, b.height, t),
    width: THREE.MathUtils.lerp(a.width, b.width, t),
    centerY: THREE.MathUtils.lerp(a.centerY, b.centerY, t),
  };
}

function skin(species: string, sections: Profile, colors: Pigments, preview: boolean) {
  const points: number[] = [], tints: number[] = [], indices: number[] = [];
  const rings = sections.length - 1, radial = preview ? 72 : 20;
  const silver = new THREE.Color('#b0cddd');
  // Wrap the indices at the top of the back to avoid a visible lighting seam.
  for (let i = 0; i <= rings; i++) {
    const section = sections[i], x = section.x;
    for (let j = 0; j < radial; j++) {
      const a = j * PI * 2 / radial;
      const h = cos(a), y = h * section.height + section.centerY;
      points.push(x, y, sin(a) * section.width);
      const tint = mix(colors.flank, colors.back, smooth((h - .32) / .74));
      const trunk = smooth((.47 - x) * 8) * smooth((x + 1.05) * 6);
      const belly = smooth((-.075 - y / Math.max(.34, section.height) + x * .03) * 1.6);
      const bend = x + .16 * (h - .14) ** 2;
      if (species === 'mackerel') {
        const stripe = Math.max(0, cos(bend * 38 + sin(h * 9) + .35 * sin(x * 14)));
        tint.lerp(colors.band, stripe * smooth((h - .09) * 4) * trunk);
      } else if (species === 'grouper') {
        const spots = cos(bend * 24 + sin(y * 12)) * cos(y * 18 + x);
        tint.lerp(colors.band, smooth((spots - .2) * 1.8) * .9 * smooth((.71 - x) * 6));
      } else if (species === 'barracuda') {
        const bar = Math.max(0, cos((x - .12 * Math.abs(h - .14)) * 26));
        tint.lerp(colors.band, trunk * bar * smooth((.8 - Math.abs(h - .18)) * 3) * .89);
      } else {
        // The coloured lateral stripe follows the contour of the gill and tapers at the tail.
        const lateral = h - .09 - .17 * x;
        const width = .1 + .16 * smooth((x + 1.1) / 1.5);
        const bar = cos((x + .34 * h) * 16);
        tint.copy(silver).lerp(colors.back, smooth((lateral + .22) * 1.73));
        tint.lerp(colors.band, trunk * smooth((bar + .08) * 2.2) * smooth(lateral * 3.7) * .85);
        tint.lerp(colors.band, smooth((width + .17 - Math.abs(lateral)) * 8));
        tint.lerp(colors.flank, smooth((width + .02 - Math.abs(lateral)) * 10));
        tint.lerp(colors.edge, trunk * smooth((.12 - Math.abs(lateral + .025)) * 10));
      }
      tint.lerp(pearl, belly * .92);
      // A tapered shadow and a narrow pearl rim mark the operculum.
      const cut = x - .443 + .123 * Math.max(0, cos(2.63 * h));
      const cover = smooth((.65 - Math.abs(h)) * 4);
      tint.lerp(colors.band, cover * .66 * Math.exp(-((cut / .05) ** 2)));
      tint.lerp(pearl, cover * .32 * Math.exp(-(((cut - .055) / .033) ** 2)));
      tints.push(tint.r, tint.g, tint.b);
      if (i === rings) continue;
      const u = i * radial + j, v = i * radial + (j + 1) % radial;
      indices.push(u, v, u + radial, v, v + radial, u + radial);
    }
  }
  for (let j = 1; j < radial - 1; j++) {
    const end = rings * radial;
    indices.push(0, j + 1, j, end, end + j, end + j + 1);
  }
  return geometry(points, tints, indices);
}

function geometry(points: number[], tints: number[], indices: number[], channels = 3) {
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  result.setAttribute('color', new THREE.Float32BufferAttribute(tints, channels));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

// The edge spline describes the tips of the rays. Cross-fan ridges bend
// the membrane and make its translucent edge catch the light while swimming.
function finSurface(root: [Point, Point], tips: Point[], colors: Pigments, rays: number, preview: boolean) {
  const base = new THREE.Vector3(...root[0]), end = new THREE.Vector3(...root[1]);
  const edge = new THREE.CatmullRomCurve3(tips.map(point => new THREE.Vector3(...point)));
  const points: number[] = [], tints: number[] = [], indices: number[] = [];
  const steps = preview ? 10 : 4, across = rays * (preview ? 5 : 2);
  const line = shade(colors.fin, .5);
  const side = Math.sign(base.z) || 1;
  for (let i = 0; i <= across; i++) {
    const u = i / across, ray = .5 + .5 * cos(u * rays * 2 * PI);
    const tip = edge.getPoint(u);
    const origin = base.clone().lerp(end, u);
    for (let j = 0; j <= steps; j++) {
      const v = j / steps;
      const point = origin.clone().lerp(tip, v);
      point.x -= .052 * sin(v * PI) * sin(u * PI);
      point.z += side * (.038 * sin(u * PI) + .007 * ray) * sin(v * PI * .82);
      points.push(point.x, point.y, point.z);
      const tint = mix(colors.fin, colors.edge, .08 + .7 * v ** 2);
      tint.lerp(line, (1 - ray) * .35);
      tint.lerp(pearl, (ray ** 4 * v * .18) + (v === 1 ? .42 : 0));
      tints.push(tint.r, tint.g, tint.b, 1 - (.17 - .14 * ray) * v);
      if (i === across || j === steps) continue;
      const k = i * (steps + 1) + j;
      indices.push(k, k + 1, k + steps + 1, k + 1, k + steps + 2, k + steps + 1);
    }
  }
  return geometry(points, tints, indices, 4);
}

function merged(parts: THREE.BufferGeometry[]) {
  const result = mergeGeometries(parts, false)!;
  parts.forEach(part => part.dispose());
  return result;
}

function mesh(parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry, material: THREE.Material) {
  const node = new THREE.Mesh(geometry, material);
  node.name = name;
  parent.add(node);
  return node;
}

function painted(geometry: THREE.BufferGeometry, color: THREE.Color) {
  const count = geometry.getAttribute('position').count;
  const tints = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  for (let i = 0; i < count; i++) tints.setXYZ(i, color.r, color.g, color.b);
  geometry.setAttribute('color', tints);
  geometry.deleteAttribute('uv');
  return geometry;
}

function face(body: THREE.Mesh, group: THREE.Group, species: string, sections: Profile, colors: Pigments, preview: boolean) {
  const pike = species === 'barracuda', mackerel = species === 'mackerel', grouper = species === 'grouper';
  const surface = (x: number, y: number, side: number) => {
    const section = sectionAt(sections, x);
    const t = (y - section.centerY) / section.height;
    return new THREE.Vector3(x, y, side * section.width * sqrt(Math.max(0, 1 - t * t)));
  };
  const sockets: THREE.BufferGeometry[] = [], glints: THREE.BufferGeometry[] = [], details: THREE.BufferGeometry[] = [];
  const rim = shade(colors.band, .46), bronze = new THREE.Color('#a75c28'), ink = new THREE.Color('#0a1b32');
  const eyeX = pike ? .726 : mackerel ? .69 : .677;
  const eyeY = pike ? .058 : mackerel ? .084 : grouper ? .185 : .16;
  const r = pike ? .081 : mackerel ? .102 : grouper ? .145 : .116;
  for (const side of [-1, 1]) {
    const center = surface(eyeX, eyeY, side);
    const normal = new THREE.Vector3(.411, .219, side).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, side), normal);
    const lens = (radius: number, depth: number, lift: number, x = 0, y = 0) => {
      const point = new THREE.Vector3(x * r, y * r, side * r * lift).applyQuaternion(turn).add(center);
      const segments = preview && radius > .2 ? 28 : 10;
      return new THREE.SphereGeometry(1, segments, segments / 2).scale(r * radius, r * radius, r * depth)
        .applyQuaternion(turn).translate(point.x, point.y, point.z);
    };
    sockets.push(painted(lens(1, .344, -.028), pearl), painted(lens(.79, .244, .269, .067, .045), ink));
    glints.push(lens(.182, .074, .481, .341, .325));
    if (!preview) continue;
    sockets.push(painted(lens(1.108, .348, -.122), rim), painted(lens(.912, .292, .128, .03), bronze));
    glints.push(lens(.074, .045, .436, -.224, -.314));
    for (let i = 0; i < 3; i++) {
      const spot = surface(.556 + i * .064, -.088 + sin(i * 2) * .026, side);
      const radius = [.012, .016, .01][i];
      const scale = new THREE.SphereGeometry(radius, 7, 4).translate(spot.x, spot.y, spot.z);
      details.push(painted(scale, mix(colors.flank, pearl, .85)));
    }
    // Scattered scale crescents lie directly on the flank and deform with it.
    for (let row = 0; row < 3; row++) for (let i = 0; i < 6; i++) {
      const x = .221 - i * .147 - .072 * (row % 2);
      const section = sectionAt(sections, x);
      const y = (.64 - row * .19 + sin(x * 8) * .04) * section.height;
      const arc = Array.from({ length: 6 }, (_, j) => {
        const theta = (j / 5 - .5) * PI * .788;
        const span = .74 + .26 * cos(i * 7 + row * 1.27);
        const point = surface(x - span * .054 * cos(theta), y + span * .076 * sin(theta) * section.height, side);
        point.z += side * .003;
        return point;
      });
      const scale = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc), 5, .008, 3, false);
      details.push(painted(scale, mix(colors.flank, pearl, .31 + sin(row + i * 3) * .22)));
    }
  }
  mesh(body, 'eyes', merged(sockets), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .26 }));
  mesh(body, 'catchlights', merged(glints), new THREE.MeshBasicMaterial({ color: '#fffcf0' }));
  if (preview) mesh(body, 'flank-scales', merged(details), body.material as THREE.Material);

  // Follow the jawline without moving the bite and hook pivot at x=1.105.
  const y = sections.at(-1)!.centerY;
  const jaw = Array.from({ length: 31 }, (_, i) => {
    const t = i / 15 - 1;
    const point = surface(1.12 - .24 * t * t, y - .044 * t * t + .012 * t ** 4, Math.sign(t));
    point.x += .003;
    return point;
  });
  const radius = grouper ? .024 : .016;
  const curve = new THREE.CatmullRomCurve3(jaw);
  const lips = preview ? merged([
    new THREE.TubeGeometry(curve, 30, radius, 8, false),
    ...[jaw[0], jaw.at(-1)!].map(v => new THREE.SphereGeometry(radius * 1.19, 10, 6).translate(v.x, v.y, v.z)),
  ]) : new THREE.TubeGeometry(curve, 12, radius, 5, false);
  lips.translate(-1.105, -y, 0);
  const mouth = mesh(group, 'jaw', lips, new THREE.MeshStandardMaterial({ color: '#172334' }));
  mouth.position.set(1.105, y, 0);
  mouth.userData.restX = mouth.position.x;
  return mouth;
}

/** All silhouettes share the same nose and swimming envelope used by fishing and the seabed. */
export function createPlayableFish(species: string, accent: string, detail: 'swim' | 'preview' = 'swim'): PlayableFishRig {
  if (species === 'reef-shark') return createShark(species, accent, { playable: true });
  const pike = species === 'barracuda', mackerel = species === 'mackerel', grouper = species === 'grouper';
  const group = new THREE.Group(); group.name = `playable-${species}`;
  // Spend extra vertices on glints, scales and finer gradients only in the close-up.
  const preview = detail === 'preview';
  const colors = pigments(species, accent), sections = sampledProfile(species, preview);
  const fan = (root: [Point, Point], tips: Point[], rays: number) => finSurface(root, tips, colors, rays, preview);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .48, metalness: pike || mackerel ? .13 : .025 });
  const membrane = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .56, side: THREE.DoubleSide, transparent: true, forceSinglePass: true,
    emissive: colors.fin, emissiveIntensity: .12,
  });
  const body = mesh(group, 'continuous-body', skin(species, sections, colors, preview), material);
  body.userData.restScale = body.scale.clone();
  const tail = new THREE.Group(); tail.name = 'caudal-pivot'; tail.position.x = -1; group.add(tail);
  const tips: Point[] = grouper ? [
    [-.65,-.507,0],[-.818,-.452,0],[-.927,0,0],[-.82,.47,0],[-.646,.53,0],
  ] : pike || mackerel ? [
    [-.814,-.63,0],[-.752,-.48,0],[-.43,0,0],[-.751,.49,0],[-.814,.64,0],
  ] : [
    [-.619,-.587,0],[-.819,-.62,0],[-.795,-.403,0],[-.622,0,0],[-.822,.424,0],[-.846,.665,0],[-.601,.622,0],
  ];
  mesh(tail, 'caudal-fin', fan([[.092,-.086,0],[.092,.086,0]], tips, 15), membrane);
  const { height, width } = sectionAt(sections, .17);
  const dorsal = pike || mackerel ? [
    fan([[.43,height*.72,0],[-.12,height*.64,0]], [[.05,height+.302,0],[-.014,height+.31,0],[-.16,height+.11,0],[-.235,height-.021,0]], 7),
    fan([[-.324,height*.51,0],[-.82,height*.22,0]], [[-.73,height+.05,0],[-.79,height+.03,0],[-.81,height*.44,0]], 5),
  ] : [
    fan([[.522,height*.75,0],[-.812,height*.2,0]], [
      [.217,height+.23,0],[-.024,height+.29,0],[-.356,height+.251,0],[-.519,height+.094,0],
      [-.66,height+.003,0],[-.798,height-.07,0],[-.875,height*.39,0],
    ], 14),
  ];
  dorsal.push(fan([[-.136,-height*.68,0],[-.718,-height*.273,0]], [
    [-.514,-height-.098,0],[-.668,-height-.094,0],[-.849,-height*.531,0],
  ], 7));
  mesh(group, 'dorsal-and-anal-fins', merged(dorsal), membrane);
  const fins: THREE.Group[] = [];
  for (const side of [-1,1]) {
    const pivot = new THREE.Group();
    pivot.position.set(.242, -height * .157, side * width * .939);
    const spread = (pike || mackerel) ? .66 : 1;
    const blade = fan([[-.046,.067,side*.017],[.029,-.054,side*.017]], [
      [-.481,.04,side*.242],[-.616,-.047,side*.254],[-.555,-.195,side*.26],
      [-.392,-.313,side*.23],[-.225,-.323,side*.164],
    ], 9);
    blade.scale(spread, spread, spread);
    mesh(pivot, 'pectoral-fin', blade, membrane);
    group.add(pivot); fins.push(pivot);
  }
  const mouth = face(body, group, species, sections, colors, preview);
  return { group, tail, fins, angle: 0, mouth, body };
}
