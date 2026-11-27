// clay.js: stop-motion plasticine look for three.js games (r155 or newer).
// Part of the clay-mode skill: https://github.com/Jasbenben/clay-mode
//
//   import { ClayMode } from './clay.js';
//   const clay = new ClayMode(renderer, scene, camera, { colorFor });
//   clay.enable();
//   clay.bindKey('KeyC');           // C toggles clay on and off
//   // in the game loop, instead of renderer.render(scene, camera):
//   clay.render(scene, camera);
//   // effects:
//   clay.burst(position);           // squishy clay explosion
//   clay.puff(position);            // one clay smoke puff
//
// What it does while enabled:
//   - swaps every mesh's material for a plasticine MeshPhysicalMaterial (roughness 0.55,
//     a little sheen, wrap lighting, saturated colour), patched with onBeforeCompile
//   - rounds and tessellates geometry, then adds low-frequency vertex noise so nothing is straight
//   - presses procedural fingerprints into surfaces as normal detail (triplanar, seeded)
//   - holds every moving object's pose for 1/12 s (stop-motion) while game logic runs at full rate
//   - "boils": nudges the noise seed on every 12 fps step so surfaces shimmer
//   - replaces sun/ambient lights with a warm key, a cool fill and soft shadows (tabletop set)
// Everything is restored by clay.disable().

import * as THREE from 'three';

// Rich, saturated plasticine colours (sRGB hex).
export const CLAY_PALETTE = {
  honey: 0xe6ba6d,
  tomato: 0xe5503a,
  terracotta: 0xcf6a3f,
  tangerine: 0xf28a2e,
  sunflower: 0xf6c433,
  leaf: 0x62b548,
  moss: 0x3e8c4c,
  mint: 0x72d3b8,
  teal: 0x23999a,
  sky: 0x5cb0ea,
  cobalt: 0x3c63cc,
  plum: 0x7e4fbb,
  bubblegum: 0xee7fb2,
  cream: 0xf4e6c8,
  cocoa: 0x7b4a33,
  slate: 0x5b6579,
  charcoal: 0x2f2a33,
  bone: 0xf7efe1,
};
const FALLBACK = [0xe5503a, 0x62b548, 0x5cb0ea, 0xf6c433, 0xee7fb2, 0x7e4fbb, 0xf28a2e, 0x23999a];

const DEFAULTS = {
  fps: 12, // visual pose updates per second
  stepCamera: false, // true = camera also moves in 12 fps steps
  boil: 1, // 0 = no shimmer between steps
  lumpiness: 1.4, // vertex noise amount (small parts are scaled down automatically)
  prints: 1.3, // fingerprint depth, 0 = none
  printSize: 1.15, // fingerprint size multiplier
  printDensity: 0.5, // chance that a 0.9 m cell holds a print
  wrap: 0.5, // wrap lighting: how far light bleeds past the terminator
  roughness: 0.55,
  sheen: 0.25,
  saturation: 1.35, // for colours taken from the game's own materials
  lights: true, // install the tabletop light rig
  backdrop: true, // painted gradient backdrop behind everything
  shadows: true,
  shadowSize: 2048,
  quality: 'auto', // 'auto' steps down if the frame rate drops below ~55 fps; or 'high' | 'medium' | 'low'
  shadowExtent: 26, // half-size of the shadow box, in world units
  colorFor: null, // (mesh, originalMaterial) => hex | null, pick clay colours by role
  skip: null, // (object) => true to leave an object untouched (UI, sky domes, debug)
  track: null, // array of roots that get stop-motion; null = the whole scene
  worldScale: 1, // metres per world unit, for games not built in metres
  ground: 0, // floor height for bursts
  clock: null, // optional () => seconds; use a fixed clock for replays or video capture (default: performance.now)
  worldAnchor: true, // static meshes get world-anchored lumps (stacked surfaces bump together); false = always local
};

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------

const GLSL_HASH = /* glsl */ `
float clayH13( vec3 p3 ) {
  p3 = fract( p3 * 0.1031 );
  p3 += dot( p3, p3.zyx + 31.32 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
float clayH12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}
`;

const VERT_HEAD = /* glsl */ `
uniform vec3 uClayBoil;
uniform float uClaySeed;
uniform float uClayStatic;
uniform float uClayFlat;
uniform float uClayAmpK;
uniform float uClayAmp;
uniform float uClayFreq;
uniform float uClayWorld;
varying vec3 vClayP;
varying vec3 vClayN;
${GLSL_HASH}
float clayVN( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
  float a = clayH13( i );
  float b = clayH13( i + vec3( 1.0, 0.0, 0.0 ) );
  float c = clayH13( i + vec3( 0.0, 1.0, 0.0 ) );
  float d = clayH13( i + vec3( 1.0, 1.0, 0.0 ) );
  float e = clayH13( i + vec3( 0.0, 0.0, 1.0 ) );
  float g = clayH13( i + vec3( 1.0, 0.0, 1.0 ) );
  float h = clayH13( i + vec3( 0.0, 1.0, 1.0 ) );
  float k = clayH13( i + vec3( 1.0, 1.0, 1.0 ) );
  return mix( mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y ), mix( mix( e, g, f.x ), mix( h, k, f.x ), f.y ), f.z );
}
vec3 clayDisp( vec3 p, float seed ) {
  vec3 q = p * uClayFreq + uClayBoil + vec3( seed * 7.31, seed * 3.17, seed * 5.41 );
  vec3 lo = vec3( clayVN( q ), clayVN( q + vec3( 19.1, 7.7, 3.3 ) ), clayVN( q + vec3( 5.2, 23.4, 11.9 ) ) ) * 2.0 - 1.0;
  return lo * uClayAmp * uClayAmpK;
}
`;

// Runs after <beginnormal_vertex>: computes the displacement and the displaced normal.
// Static objects use world space (so touching or stacked surfaces bump together and never
// z-fight); moving objects use their own local space (so the lumps travel with them).
const VERT_NORMAL = /* glsl */ `
vec3 clayDispObj;
{
  bool clayWorldSpace = uClayStatic > 0.5;
  mat3 clayM = mat3( modelMatrix );
  vec3 clayS = max( vec3( 1e-5 ), vec3( length( clayM[ 0 ] ), length( clayM[ 1 ] ), length( clayM[ 2 ] ) ) * uClayWorld );
  vec3 clayPm = clayWorldSpace ? ( modelMatrix * vec4( position, 1.0 ) ).xyz * uClayWorld : position * clayS;
  vec3 clayNm = clayWorldSpace ? normalize( transpose( inverse( clayM ) ) * objectNormal ) : normalize( objectNormal / clayS );
  float claySeedE = clayWorldSpace ? 0.0 : uClaySeed;
  vec3 clayT1 = normalize( cross( clayNm, abs( clayNm.y ) < 0.95 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
  vec3 clayT2 = cross( clayNm, clayT1 );
  // how much of the push goes along the surface normal: none for flat sheets (ground, decals),
  // a little for static things (so stacked surfaces never poke through), all of it for moving things
  float clayKeep = uClayFlat > 0.5 ? 0.0 : ( clayWorldSpace ? 0.45 : 1.0 );
  vec3 clayD0 = clayDisp( clayPm, claySeedE );
  vec3 clayD1 = clayDisp( clayPm + 0.05 * clayT1, claySeedE );
  vec3 clayD2 = clayDisp( clayPm + 0.05 * clayT2, claySeedE );
  clayD0 -= dot( clayD0, clayNm ) * clayNm * ( 1.0 - clayKeep );
  clayD1 -= dot( clayD1, clayNm ) * clayNm * ( 1.0 - clayKeep );
  clayD2 -= dot( clayD2, clayNm ) * clayNm * ( 1.0 - clayKeep );
  vec3 clayQ1 = 0.05 * clayT1 + clayD1 - clayD0;
  vec3 clayQ2 = 0.05 * clayT2 + clayD2 - clayD0;
  vec3 clayN2 = normalize( cross( clayQ1, clayQ2 ) );
  if ( clayWorldSpace ) {
    objectNormal = normalize( transpose( clayM ) * clayN2 );
    clayDispObj = inverse( clayM ) * ( clayD0 / uClayWorld );
  } else {
    objectNormal = normalize( clayN2 * clayS );
    clayDispObj = clayD0 / clayS;
  }
  vClayP = clayPm;
  vClayN = clayNm;
}
`;

// Shadow pass: same displacement, no normal work.
const VERT_DEPTH = /* glsl */ `
vec3 clayDispObj;
{
  bool clayWorldSpace = uClayStatic > 0.5;
  mat3 clayM = mat3( modelMatrix );
  vec3 clayS = max( vec3( 1e-5 ), vec3( length( clayM[ 0 ] ), length( clayM[ 1 ] ), length( clayM[ 2 ] ) ) * uClayWorld );
  vec3 clayPm = clayWorldSpace ? ( modelMatrix * vec4( position, 1.0 ) ).xyz * uClayWorld : position * clayS;
  vec3 clayNm = clayWorldSpace ? normalize( transpose( inverse( clayM ) ) * normal ) : normalize( normal / clayS );
  float clayKeep = uClayFlat > 0.5 ? 0.0 : ( clayWorldSpace ? 0.45 : 1.0 );
  vec3 clayD0 = clayDisp( clayPm, clayWorldSpace ? 0.0 : uClaySeed );
  clayD0 -= dot( clayD0, clayNm ) * clayNm * ( 1.0 - clayKeep );
  clayDispObj = clayWorldSpace ? inverse( clayM ) * ( clayD0 / uClayWorld ) : clayD0 / clayS;
}
`;

// Runs after <begin_vertex>.
const VERT_POS = /* glsl */ `
transformed += clayDispObj;
`;

const FRAG_HEAD = /* glsl */ `
uniform vec3 uClayBoil;
uniform float uClaySeed;
uniform float uClayStatic;
uniform float uClayPrint;
uniform float uClayPrintSize;
uniform float uClayDensity;
uniform float uClayWrap;
uniform float uClaySat;
uniform float uClayPrintFar;
varying vec3 vClayP;
varying vec3 vClayN;
${GLSL_HASH}
float clayVN2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = clayH12( i );
  float b = clayH12( i + vec2( 1.0, 0.0 ) );
  float c = clayH12( i + vec2( 0.0, 1.0 ) );
  float d = clayH12( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
// One fingerprint in a plane. Returns height in metres; cav = how deep in a groove (0..1).
// aaFoot = pixel footprint in metres (ridges fade out when they get smaller than a pixel).
float clayPrint2( vec2 q, float r, float ang, float seed, float aaFoot, out float cav ) {
  cav = 0.0;
  vec2 w = q / r;
  if ( dot( w, w ) > 1.6 ) return 0.0;
  float cs = cos( ang );
  float sn = sin( ang );
  w = vec2( cs * w.x - sn * w.y, sn * w.x + cs * w.y );
  w.y *= 0.8;
  float d = length( w );
  if ( d > 1.0 ) return 0.0;
  float warp = ( clayVN2( w * 2.1 + seed ) - 0.5 ) * 0.45 + ( clayVN2( w * 4.6 + seed * 1.3 + uClayBoil.xy * 3.0 ) - 0.5 ) * 0.12;
  vec2 lw = vec2( w.x * 1.1, w.y + 0.3 * ( 1.0 - min( 1.0, w.x * w.x * 2.2 ) ) - 0.15 );
  float phase = ( length( lw ) + warp ) * 8.0;
  float ridge = 0.5 + 0.5 * cos( phase * 6.2831853 );
  float aa = 1.0 - smoothstep( 0.3, 0.75, aaFoot * 8.0 / r );
  float mask = 1.0 - smoothstep( 0.72, 1.0, d );
  float bowl = max( 0.0, 1.0 - d * d );
  cav = mask * ( 0.55 * bowl + 0.6 * ( 1.0 - ridge ) * aa * mask );
  return mask * ridge * 0.0065 * aa - bowl * bowl * 0.022;
}
float clayPrints( vec3 p, vec3 n, out float cav ) {
  cav = 0.0;
  float aaFoot = length( fwidth( p ) );
  float C = 0.9 * uClayPrintSize;
  vec3 cell = floor( p / C );
  float seed = uClayStatic > 0.5 ? 0.0 : uClaySeed;
  vec3 sc = cell + vec3( seed * 1.37, seed * 2.11, seed * 0.73 );
  if ( clayH13( sc ) > uClayDensity ) return 0.0;
  float r = C * ( 0.24 + 0.1 * clayH13( sc + 2.7 ) );
  float m = r / C;
  vec3 jit = vec3( clayH13( sc + 11.1 ), clayH13( sc + 23.7 ), clayH13( sc + 31.3 ) );
  vec3 c = ( cell + m + jit * ( 1.0 - 2.0 * m ) ) * C;
  vec3 q = p - c;
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  w /= ( w.x + w.y + w.z + 1e-5 );
  float ang = clayH13( sc + 5.5 ) * 6.2831853;
  float s = clayH13( sc + 9.9 ) * 100.0;
  float h = 0.0;
  float cv;
  if ( w.x > 0.02 ) { h += w.x * clayPrint2( q.zy, r, ang, s, aaFoot, cv ); cav += w.x * cv; }
  if ( w.y > 0.02 ) { h += w.y * clayPrint2( q.xz, r, ang, s, aaFoot, cv ); cav += w.y * cv; }
  if ( w.z > 0.02 ) { h += w.z * clayPrint2( q.xy, r, ang, s, aaFoot, cv ); cav += w.z * cv; }
  return h;
}
// Self-shadowing would cut the wrap light off at the terminator, so ease shadows out there.
float clayShadowLift( vec3 n, vec3 l ) {
  return 1.0 - smoothstep( -0.05, 0.3, dot( n, l ) );
}
`;

// Runs after <color_fragment>: saturates textured / vertex-coloured surfaces.
const FRAG_SAT = /* glsl */ `
#ifdef CLAY_SATURATE
{
  float clayL = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  diffuseColor.rgb = max( vec3( 0.0 ), mix( vec3( clayL ), diffuseColor.rgb, uClaySat ) );
}
#endif
`;

// Runs after <normal_fragment_maps>: fingerprint bump (Mikkelsen's surface gradient) + groove darkening.
const FRAG_PRINTS = /* glsl */ `
#ifndef CLAY_NO_PRINTS
{
  float clayCav = 0.0;
  float clayH = 0.0;
  if ( length( vViewPosition ) < uClayPrintFar ) clayH = clayPrints( vClayP, normalize( vClayN ), clayCav ) * uClayPrint;
  vec3 claySurf = - vViewPosition;
  vec3 claySx = dFdx( claySurf );
  vec3 claySy = dFdy( claySurf );
  vec3 clayR1 = cross( claySy, normal );
  vec3 clayR2 = cross( normal, claySx );
  float clayDet = dot( claySx, clayR1 ) * faceDirection;
  vec2 clayDh = vec2( dFdx( clayH ), dFdy( clayH ) );
  vec3 clayGrad = sign( clayDet ) * ( clayDh.x * clayR1 + clayDh.y * clayR2 );
  normal = normalize( abs( clayDet ) * normal - clayGrad );
  diffuseColor.rgb *= 1.0 - 0.22 * clamp( clayCav * uClayPrint, 0.0, 1.0 );
}
#endif
`;

function patchedChunks() {
  const warn = [];
  let pars = THREE.ShaderChunk.lights_physical_pars_fragment;
  const wrapRe = /reflectedLight\.directDiffuse\s*\+=\s*irradiance\s*\*/;
  if (wrapRe.test(pars)) {
    pars = pars.replace(
      wrapRe,
      'reflectedLight.directDiffuse += ( saturate( ( dot( geometryNormal, directLight.direction ) + uClayWrap ) / ( 1.0 + uClayWrap ) ) * directLight.color ) *'
    );
  } else warn.push('wrap lighting');
  let begin = THREE.ShaderChunk.lights_fragment_begin;
  const shadowStr = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';
  if (begin.includes(shadowStr)) {
    begin = begin.replace(
      shadowStr,
      'directLight.color *= ( directLight.visible && receiveShadow ) ? clayShadowLift( geometryNormal, directLight.direction ) + ( 1.0 - clayShadowLift( geometryNormal, directLight.direction ) ) * getShadow( directionalShadowMap[ i ]'
    );
  } else warn.push('soft terminator shadows');
  return { pars, begin, warn };
}

// ---------------------------------------------------------------------------
// Geometry: round, tessellate, smooth
// ---------------------------------------------------------------------------

// Merge vertices that share a position (keeps only the position attribute). Returns indexed geometry.
function mergeByPosition(src, tolerance = 1e-4) {
  const g = src.index ? src.toNonIndexed() : src;
  const pos = g.attributes.position.array;
  const map = new Map();
  const verts = [];
  const index = [];
  const q = 1 / tolerance;
  for (let i = 0; i < pos.length; i += 3) {
    const key = `${Math.round(pos[i] * q)}_${Math.round(pos[i + 1] * q)}_${Math.round(pos[i + 2] * q)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      verts.push(pos[i], pos[i + 1], pos[i + 2]);
      map.set(key, id);
    }
    index.push(id);
  }
  // drop triangles that collapsed to a line or point
  const clean = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (a !== b && b !== c && a !== c) clean.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  out.setIndex(clean);
  return out;
}

// A box with rounded edges and corners (same idea as three's RoundedBoxGeometry, no addon import).
function roundedBox(w, h, d, radius, seg = 4) {
  const n = seg * 2 + 1;
  const box = new THREE.BoxGeometry(w, h, d, n, n, n);
  const pos = box.attributes.position;
  const half = new THREE.Vector3(w / 2, h / 2, d / 2);
  const inner = half.clone().subScalar(radius);
  const p = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    c.set(
      Math.max(-inner.x, Math.min(inner.x, p.x)),
      Math.max(-inner.y, Math.min(inner.y, p.y)),
      Math.max(-inner.z, Math.min(inner.z, p.z))
    );
    const dir = p.sub(c);
    if (dir.lengthSq() > 1e-12) dir.normalize().multiplyScalar(radius);
    pos.setXYZ(i, c.x + dir.x, c.y + dir.y, c.z + dir.z);
  }
  const g = mergeByPosition(box, 1e-5);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function subdivide(g) {
  const pos = g.attributes.position.array;
  const idx = g.index.array;
  const verts = Array.from(pos);
  const mids = new Map();
  const out = [];
  const mid = (a, b) => {
    const key = a < b ? a * 4194304 + b : b * 4194304 + a;
    let m = mids.get(key);
    if (m === undefined) {
      m = verts.length / 3;
      verts.push((verts[a * 3] + verts[b * 3]) / 2, (verts[a * 3 + 1] + verts[b * 3 + 1]) / 2, (verts[a * 3 + 2] + verts[b * 3 + 2]) / 2);
      mids.set(key, m);
    }
    return m;
  };
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  ng.setIndex(out);
  return ng;
}

function maxEdge(g) {
  const p = g.attributes.position.array;
  const idx = g.index.array;
  let m = 0;
  const d = (a, b) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  for (let i = 0; i < idx.length; i += 3) m = Math.max(m, d(idx[i], idx[i + 1]), d(idx[i + 1], idx[i + 2]), d(idx[i + 2], idx[i]));
  return m;
}

// Taubin smoothing (lambda/mu) rounds corners without shrinking the shape. Open borders stay put.
function taubin(g, iterations, lambda = 0.5, mu = -0.53) {
  const pos = g.attributes.position.array;
  const idx = g.index.array;
  const n = pos.length / 3;
  const nb = Array.from({ length: n }, () => new Set());
  const edges = new Map();
  for (let i = 0; i < idx.length; i += 3) {
    for (const [a, b] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) {
      nb[a].add(b);
      nb[b].add(a);
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  const fixed = new Uint8Array(n);
  for (const [key, count] of edges) {
    if (count !== 2) {
      fixed[Math.floor(key / 4194304)] = 1;
      fixed[key % 4194304] = 1;
    }
  }
  const lists = nb.map((s) => Int32Array.from(s));
  const tmp = new Float32Array(pos.length);
  for (let it = 0; it < iterations * 2; it++) {
    const f = it % 2 === 0 ? lambda : mu;
    for (let v = 0; v < n; v++) {
      const l = lists[v];
      if (fixed[v] || l.length === 0) {
        tmp[v * 3] = pos[v * 3];
        tmp[v * 3 + 1] = pos[v * 3 + 1];
        tmp[v * 3 + 2] = pos[v * 3 + 2];
        continue;
      }
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < l.length; j++) {
        x += pos[l[j] * 3];
        y += pos[l[j] * 3 + 1];
        z += pos[l[j] * 3 + 2];
      }
      const k = 1 / l.length;
      tmp[v * 3] = pos[v * 3] + f * (x * k - pos[v * 3]);
      tmp[v * 3 + 1] = pos[v * 3 + 1] + f * (y * k - pos[v * 3 + 1]);
      tmp[v * 3 + 2] = pos[v * 3 + 2] + f * (z * k - pos[v * 3 + 2]);
    }
    pos.set(tmp);
  }
}

// Turn any geometry into a soft, rounded, evenly tessellated lump. Keeps only positions.
export function clayGeometry(src, worldScale = 1) {
  const p = src.parameters || {};
  if (src.type === 'BoxGeometry') {
    const r = Math.min(p.width, p.height, p.depth) * 0.24;
    return roundedBox(p.width, p.height, p.depth, r, 4);
  }
  if (src.type === 'PlaneGeometry') {
    // flat sheets only get sideways (invisible) lumps, so a coarse grid is enough
    const seg = (len) => Math.max(1, Math.min(48, Math.ceil(len / (4 * worldScale))));
    return new THREE.PlaneGeometry(p.width, p.height, seg(p.width), seg(p.height));
  }
  let g = src.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  g.morphAttributes = {};
  g.clearGroups();
  g = mergeByPosition(g, 1e-4 * worldScale);
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(new THREE.Vector3());
  const dims = [size.x, size.y, size.z].filter((v) => v > 1e-4 * worldScale);
  const minDim = dims.length ? Math.min(...dims) : 1;
  const target = Math.max(0.06 * worldScale, Math.min(0.3 * worldScale, minDim * 0.35));
  let levels = 0;
  while (levels < 4 && g.index.count * 4 <= 7200 && maxEdge(g) > target) {
    g = subdivide(g);
    levels++;
  }
  taubin(g, 5);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------
// ClayMode
// ---------------------------------------------------------------------------

// Left alone unless you clay them yourself: custom shaders (sky, water), additive glows,
// and see-through effect meshes (handle those with clay.burst / clay.puff instead).
function defaultSkip(o) {
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  return mats.some((m) => !m || m.isShaderMaterial || m.blending === THREE.AdditiveBlending || (m.transparent && m.opacity < 0.99 && !m.map));
}

// A stable key for an object: its names and sibling positions from the root. Used for seeds, so
// the same scene always gets the same look, whatever order things were converted in.
function pathKey(o) {
  const parts = [];
  for (let n = o; n; n = n.parent) {
    // index among same-named siblings only, so unrelated objects added elsewhere don't reshuffle seeds
    const same = n.parent ? n.parent.children.filter((c) => c.name === n.name) : [n];
    parts.push(`${n.name}#${same.indexOf(n)}`);
  }
  return parts.join('/');
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rand01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class ClayMode {
  constructor(renderer, scene, camera, options = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.opts = { ...DEFAULTS, ...options };
    const o = this.opts;
    this.enabled = false;
    this.uniforms = {
      uClayBoil: { value: new THREE.Vector3() },
      uClayAmp: { value: 0.03 * o.lumpiness * o.worldScale },
      uClayFreq: { value: 1.3 },
      uClayWorld: { value: 1 / o.worldScale },
      uClayPrint: { value: o.prints },
      uClayPrintSize: { value: o.printSize },
      uClayDensity: { value: o.printDensity },
      uClayWrap: { value: o.wrap },
      uClaySat: { value: o.saturation },
      uClayPrintFar: { value: 1e6 },
    };
    this.qualityLevel = 0; // 0 high, 1 medium, 2 low, 3 lowest
    this._slow = 0;
    this._chunks = patchedChunks();
    if (this._chunks.warn.length) console.warn('[clay] could not patch: ' + this._chunks.warn.join(', ') + ' (three.js version changed the shader chunk)');
    this._meshes = new Map(); // mesh -> original { material, geometry, castShadow, receiveShadow }
    this._geoCache = new Map();
    this._seed = 0;
    this._held = new Map(); // object -> held pose
    this._hidden = [];
    this._swapped = [];
    this._clock = 0;
    this._tick = -1;
    this._last = null;
    this.bursts = [];
    this.fps = 60;
    this.focus = new THREE.Vector3();
    this._blobGeo = null;
  }

  // ---- public API ---------------------------------------------------------

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    this.scene.updateMatrixWorld(true);
    this._clayifyAll();
    if (this.opts.lights) this._installLights();
    if (this.opts.backdrop) this._installBackdrop();
    const r = this.renderer;
    this._rendererState = { shadows: r.shadowMap.enabled, type: r.shadowMap.type, tone: r.toneMapping, exposure: r.toneMappingExposure };
    if (this.opts.shadows) {
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFShadowMap;
    }
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    const startLevel = { high: 0, auto: 0, medium: 1, low: 2 }[this.opts.quality] ?? 0;
    this.setQuality(startLevel);
    this._tick = -1;
    this._held.clear();
    this._dirtyMaterials();
  }

  disable() {
    if (!this.enabled) return;
    this.enabled = false;
    // clay explosions still playing don't belong in the un-clayed game
    for (const b of this.bursts) this.scene.remove(b.group);
    this.bursts = [];
    for (const [mesh, orig] of this._meshes) {
      mesh.material = orig.material;
      mesh.geometry = orig.geometry;
      mesh.castShadow = orig.castShadow;
      mesh.receiveShadow = orig.receiveShadow;
      if ('depth' in orig) mesh.customDepthMaterial = orig.depth;
    }
    this._meshes.clear();
    this._removeLights();
    this._removeBackdrop();
    const r = this.renderer;
    const s = this._rendererState;
    if (s) {
      r.shadowMap.enabled = s.shadows;
      r.shadowMap.type = s.type;
      r.toneMapping = s.tone;
      r.toneMappingExposure = s.exposure;
    }
    if (this._origPixelRatio !== undefined) {
      r.setPixelRatio(this._origPixelRatio);
      this._origPixelRatio = undefined;
    }
    this._held.clear();
    this._dirtyMaterials();
  }

  toggle() {
    if (this.enabled) this.disable();
    else this.enable();
    return this.enabled;
  }

  bindKey(code = 'KeyC') {
    addEventListener('keydown', (e) => {
      if (e.code !== code || e.repeat) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      this.toggle();
    });
    return this;
  }

  // Drop-in replacement for renderer.render(scene, camera).
  render(scene = this.scene, camera = this.camera) {
    this.beginFrame(scene, camera);
    this.renderer.render(scene, camera);
    this.endFrame();
  }

  // For games that draw through an EffectComposer or several passes:
  //   clay.beginFrame(scene, camera); composer.render(); clay.endFrame();
  beginFrame(scene = this.scene, camera = this.camera) {
    const now = this.opts.clock ? this.opts.clock() : performance.now() / 1000;
    const dt = this._last === null ? 0 : Math.min(0.1, Math.max(0, now - this._last));
    this._last = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
    this._autoQuality(dt);
    this._updateBursts(dt);
    this._inFrame = false;
    if (!this.enabled) return;
    this._clock += dt;
    const tick = Math.floor(this._clock * this.opts.fps);
    if (tick !== this._tick) {
      this._tick = tick;
      this._clayifyAll(); // picks up meshes spawned since the last step
      this._checkStatic();
      this._snapshot(scene, camera);
      const b = this.opts.boil * 0.35;
      this.uniforms.uClayBoil.value.set((rand01(tick) - 0.5) * b, (rand01(tick + 0.37) - 0.5) * b, (rand01(tick + 0.71) - 0.5) * b);
    }
    this._updateLights(camera);
    this._swapIn(scene, camera);
    this._inFrame = true;
  }

  endFrame() {
    if (this._inFrame) this._swapOut();
    this._inFrame = false;
  }

  // 0 = high (2048 shadows, prints everywhere), 1 = medium (1024 shadows, prints within 25 m),
  // 2 = low (prints within 12 m, pixel ratio capped at 1.25), 3 = lowest (no shadows, no prints)
  setQuality(level) {
    this.qualityLevel = Math.max(0, Math.min(3, level));
    const L = this.qualityLevel;
    const ws = this.opts.worldScale;
    this.uniforms.uClayPrintFar.value = [1e6, 25 * ws, 12 * ws, 0][L];
    if (this.key) {
      const size = L === 0 ? this.opts.shadowSize : Math.min(this.opts.shadowSize, 1024);
      if (this.key.shadow.mapSize.x !== size) {
        this.key.shadow.mapSize.set(size, size);
        this.key.shadow.map?.dispose();
        this.key.shadow.map = null;
      }
      this.key.shadow.radius = L === 0 ? 2.5 : 1.5;
      const shadows = this.opts.shadows && L < 3;
      if (this.renderer.shadowMap.enabled !== shadows) {
        this.renderer.shadowMap.enabled = shadows;
        this._dirtyMaterials();
      }
    }
    if (L >= 2) {
      if (this._origPixelRatio === undefined) this._origPixelRatio = this.renderer.getPixelRatio();
      this.renderer.setPixelRatio(Math.min(this._origPixelRatio, 1.25));
    } else if (this._origPixelRatio !== undefined) {
      this.renderer.setPixelRatio(this._origPixelRatio);
    }
  }

  _autoQuality(dt) {
    if (this.opts.quality !== 'auto' || !this.enabled || dt <= 0) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    // only judge after a couple of seconds of steady play, and only when clearly slow
    this._slow = 1 / dt < 52 ? this._slow + dt : Math.max(0, this._slow - dt * 2);
    if (this._slow > 2.5 && this.qualityLevel < 3) {
      this._slow = 0;
      this.setQuality(this.qualityLevel + 1);
      console.info(`[clay] frame rate low, quality stepped down to level ${this.qualityLevel}`);
    }
  }

  // Clay material for something you build yourself (e.g. a new effect).
  material(color, seed = Math.random() * 1000) {
    return this._makeMaterial(new THREE.Color(color), null, seed);
  }

  // A squishy clay explosion: a big blob that pops and squashes, chunks that splat, puffs that rise.
  burst(position, { size = 1, count = 18, power = 1, colors } = {}) {
    const pal = colors || [CLAY_PALETTE.tangerine, CLAY_PALETTE.sunflower, CLAY_PALETTE.tomato, 0xff6f3c, 0xffe08a];
    const smoke = [CLAY_PALETTE.cream, 0xd8c8e8, 0xf1d9c4];
    const group = new THREE.Group();
    group.name = 'clay-burst';
    group.position.copy(position);
    this.scene.add(group);
    const items = [];
    let s = hashString(`${position.x.toFixed(2)},${position.z.toFixed(2)},${this.bursts.length}`);
    const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 4294967296;
    const blob = (color, r) => {
      const m = new THREE.Mesh(this._blob(), this.material(color, rnd() * 1000));
      m.scale.setScalar(0.001);
      m.castShadow = m.receiveShadow = true;
      m.userData.clayDone = true;
      group.add(m);
      return m;
    };
    items.push({ kind: 'core', m: blob(pal[0]), r: 1.6 * size, t: 0, delay: 0 });
    items.push({ kind: 'core', m: blob(pal[1]), r: 1.1 * size, t: 0, delay: 0.08, off: new THREE.Vector3(0.9, 0.7, 0.4).multiplyScalar(size) });
    items.push({ kind: 'core', m: blob(pal[2]), r: 0.9 * size, t: 0, delay: 0.16, off: new THREE.Vector3(-0.9, 0.4, 0.5).multiplyScalar(size) });
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2;
      const up = 0.45 + rnd() * 0.9;
      const v = new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize().multiplyScalar((5 + rnd() * 6) * power * Math.sqrt(size));
      items.push({ kind: 'chunk', m: blob(pal[i % pal.length]), r: (0.25 + rnd() * 0.35) * size, v, t: 0, delay: 0.05 + rnd() * 0.1, landed: -1 });
    }
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2;
      const v = new THREE.Vector3(Math.cos(a) * 0.9, 1.8 + rnd(), Math.sin(a) * 0.9).multiplyScalar(size);
      items.push({ kind: 'puff', m: blob(smoke[i % smoke.length]), r: (0.55 + rnd() * 0.35) * size, v, t: 0, delay: 0.15 + rnd() * 0.25 });
    }
    this.bursts.push({ group, items, t: 0 });
    return group;
  }

  // One clay smoke puff (use for dust, smoke trails, footstep poofs).
  puff(position, { size = 0.5, color = CLAY_PALETTE.cream, rise = 1.2, life = 1.2 } = {}) {
    const group = new THREE.Group();
    group.position.copy(position);
    this.scene.add(group);
    const m = new THREE.Mesh(this._blob(), this.material(color));
    m.scale.setScalar(0.001);
    m.userData.clayDone = true;
    group.add(m);
    this.bursts.push({ group, items: [{ kind: 'puff', m, r: size, v: new THREE.Vector3(0, rise, 0), t: 0, delay: 0, life }], t: 0 });
    return group;
  }

  // The clay material currently on a mesh (to mirror runtime changes like hit flashes).
  materialOf(mesh) {
    return this._meshes.has(mesh) ? mesh.material : null;
  }

  showFps() {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;right:8px;top:8px;font:12px monospace;background:#0008;color:#fff;padding:2px 6px;z-index:9999';
    document.body.appendChild(el);
    setInterval(() => (el.textContent = `${this.enabled ? 'clay' : 'off'} ${this.fps.toFixed(0)} fps`), 500);
  }

  // ---- materials ----------------------------------------------------------

  _clayifyAll() {
    const root = this.scene;
    root.traverse((o) => {
      if (!o.isMesh || o.isPoints || o.isLine || o.isSprite) return;
      if (this._meshes.has(o) || o.userData.clayRig) return;
      if (o.userData.clayDone) {
        this._meshes.set(o, { material: o.material, geometry: o.geometry, castShadow: o.castShadow, receiveShadow: o.receiveShadow });
        return;
      }
      if (this.opts.skip && this.opts.skip(o)) return;
      if (defaultSkip(o)) return;
      this._clayify(o);
    });
  }

  _clayify(mesh) {
    const orig = { material: mesh.material, geometry: mesh.geometry, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow };
    this._meshes.set(mesh, orig);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const textured = mats.some((m) => m && (m.map || m.vertexColors));
    const multi = Array.isArray(mesh.material) && mesh.geometry.groups.length > 1;
    const keepGeo = mesh.isSkinnedMesh || !!mesh.geometry.morphAttributes?.position || multi || textured;
    if (!keepGeo) {
      let g = this._geoCache.get(mesh.geometry);
      if (!g) {
        g = clayGeometry(mesh.geometry, this.opts.worldScale);
        this._geoCache.set(mesh.geometry, g);
      }
      mesh.geometry = g;
    }
    const seed = (hashString(pathKey(mesh)) % 9973) * 0.1;
    const make = (m) => this._makeMaterial(this._pickColor(mesh, m), m, seed);
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(make) : make(mesh.material);
    orig.depth = mesh.customDepthMaterial;
    const first = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    mesh.customDepthMaterial = this._makeDepthMaterial(first.userData.clayOwn);
    // assume static until it moves; static meshes get world-anchored lumps
    mesh.updateWorldMatrix(true, false);
    orig.mw = mesh.matrixWorld.clone();
    orig.static = this.opts.worldAnchor && !mesh.isSkinnedMesh && !mesh.isInstancedMesh;
    this._setStatic(mesh, orig.static);
    const bb = (mesh.geometry.boundingBox || (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox)).getSize(new THREE.Vector3());
    const flat = Math.min(bb.x, bb.y, bb.z) < 1e-3 * this.opts.worldScale;
    // small parts (pupils, buttons) get smaller lumps so they don't drift off their base
    const ws = new THREE.Vector3();
    mesh.getWorldScale(ws);
    const radius = (mesh.geometry.boundingSphere || (mesh.geometry.computeBoundingSphere(), mesh.geometry.boundingSphere)).radius * Math.max(ws.x, ws.y, ws.z) / this.opts.worldScale;
    const ampK = Math.max(0.15, Math.min(1, radius / 0.45));
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!m?.userData.clayOwn) continue;
      m.userData.clayOwn.uClayFlat.value = flat ? 1 : 0;
      m.userData.clayOwn.uClayAmpK.value = ampK;
    }
    if (this.opts.shadows) mesh.castShadow = mesh.receiveShadow = true;
  }

  _setStatic(mesh, on) {
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m?.userData.clayOwn) m.userData.clayOwn.uClayStatic.value = on ? 1 : 0;
    }
  }

  _checkStatic() {
    for (const [mesh, orig] of this._meshes) {
      if (orig.static && !mesh.matrixWorld.equals(orig.mw)) {
        orig.static = false;
        this._setStatic(mesh, false);
      }
    }
  }

  _pickColor(mesh, m) {
    const c = this.opts.colorFor ? this.opts.colorFor(mesh, m) : null;
    if (c !== null && c !== undefined) return new THREE.Color(c);
    if (!m || !m.color) return new THREE.Color(CLAY_PALETTE.cream);
    if (m.map || m.vertexColors) return m.color.clone();
    const hsl = {};
    m.color.getHSL(hsl, THREE.SRGBColorSpace);
    if (hsl.s < 0.08) return new THREE.Color(FALLBACK[hashString(mesh.name || mesh.uuid) % FALLBACK.length]);
    return new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s * this.opts.saturation + 0.08), Math.min(0.72, Math.max(0.28, hsl.l)), THREE.SRGBColorSpace);
  }

  _makeMaterial(color, orig, seed) {
    const o = this.opts;
    const sheenColor = color.clone().lerp(new THREE.Color(0xffffff), 0.4);
    const mat = new THREE.MeshPhysicalMaterial({
      color,
      roughness: o.roughness,
      metalness: 0,
      sheen: o.sheen,
      sheenRoughness: 0.75,
      sheenColor,
      map: orig?.map || null,
      vertexColors: !!orig?.vertexColors,
      side: orig?.side ?? THREE.FrontSide,
      alphaTest: orig?.alphaTest || 0,
    });
    mat.name = 'clay';
    if (orig?.map || orig?.vertexColors) mat.defines = { CLAY_SATURATE: '' };
    const own = { uClaySeed: { value: seed }, uClayStatic: { value: 0 }, uClayFlat: { value: 0 }, uClayAmpK: { value: 1 } };
    mat.userData.clayOwn = own;
    const shared = this.uniforms;
    const chunks = this._chunks;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, own);
      const v = shader.vertexShader;
      shader.vertexShader = v
        .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + VERT_NORMAL)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_POS);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
        .replace('#include <lights_physical_pars_fragment>', chunks.pars)
        .replace('#include <lights_fragment_begin>', chunks.begin)
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_SAT)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_PRINTS);
    };
    mat.customProgramCacheKey = () => 'clay-mode-v1';
    return mat;
  }

  // Shadow-pass material with the same lumps, so shadows match the displaced surface.
  _makeDepthMaterial(own) {
    const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    const shared = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, own);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
        .replace(
          '#include <begin_vertex>',
          VERT_DEPTH + '#include <begin_vertex>\n' + VERT_POS
        );
    };
    mat.customProgramCacheKey = () => 'clay-mode-depth-v2';
    return mat;
  }

  _dirtyMaterials() {
    this.scene.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true;
    });
  }

  // ---- lights and backdrop -----------------------------------------------

  _installLights() {
    this._origLights = [];
    this.scene.traverse((o) => {
      if (!o.isLight || o.userData.clayRig) return;
      this._origLights.push([o, o.visible, o.intensity]);
      if (o.isDirectionalLight || o.isAmbientLight || o.isHemisphereLight) o.visible = false;
      else o.intensity *= 0.6;
    });
    const ws = this.opts.worldScale;
    const key = new THREE.DirectionalLight(0xffd2a0, 3.0);
    key.castShadow = this.opts.shadows;
    key.shadow.mapSize.set(this.opts.shadowSize, this.opts.shadowSize);
    const e = this.opts.shadowExtent;
    Object.assign(key.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 0.5 * ws, far: 160 * ws });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.04 * ws;
    key.shadow.radius = 2.5;
    key.shadow.blurSamples = 12;
    const fill = new THREE.DirectionalLight(0x8fb1ff, 0.9);
    const hemi = new THREE.HemisphereLight(0xd3e4ff, 0xc39a74, 0.75);
    this.rig = new THREE.Group();
    this.rig.name = 'clay-light-rig';
    for (const l of [key, fill, hemi, key.target, fill.target]) {
      l.userData.clayRig = true;
      this.rig.add(l);
    }
    this.rig.userData.clayRig = true;
    this.scene.add(this.rig);
    this.key = key;
    this.fill = fill;
  }

  _updateLights(camera) {
    if (!this.key) return;
    const ws = this.opts.worldScale;
    // focus: a point on the ground about 12 m in front of the camera
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    this.focus.copy(camPos).addScaledVector(dir, 12 * ws);
    this.focus.y = this.opts.ground;
    this.key.position.copy(this.focus).add(new THREE.Vector3(-22, 34, 20).multiplyScalar(ws));
    this.key.target.position.copy(this.focus);
    this.fill.position.copy(this.focus).add(new THREE.Vector3(26, 9, 16).multiplyScalar(ws));
    this.fill.target.position.copy(this.focus);
  }

  _removeLights() {
    if (this.rig) {
      this.scene.remove(this.rig);
      this.key.shadow.map?.dispose();
      this.rig = this.key = this.fill = null;
    }
    for (const [l, vis, intensity] of this._origLights || []) {
      l.visible = vis;
      l.intensity = intensity;
    }
    this._origLights = [];
  }

  _installBackdrop() {
    this._origBg = { bg: this.scene.background, fog: this.scene.fog ? this.scene.fog.color.clone() : null };
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#6fb9e8');
    grad.addColorStop(0.55, '#b9def0');
    grad.addColorStop(1, '#fbe2c0');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = tex;
    if (this.scene.fog) this.scene.fog.color.set(0xf3dcc0);
    this._bgTex = tex;
  }

  _removeBackdrop() {
    if (!this._origBg) return;
    this.scene.background = this._origBg.bg;
    if (this.scene.fog && this._origBg.fog) this.scene.fog.color.copy(this._origBg.fog);
    this._bgTex?.dispose();
    this._origBg = null;
  }

  // ---- stop-motion --------------------------------------------------------

  _roots() {
    return this.opts.track || [this.scene];
  }

  _snapshot(scene, camera) {
    this._held.clear();
    const save = (o) => {
      const h = { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), v: o.visible };
      if (o.isInstancedMesh) h.im = o.instanceMatrix.array.slice();
      if (o.morphTargetInfluences) h.mt = o.morphTargetInfluences.slice();
      this._held.set(o, h);
    };
    for (const root of this._roots()) root.traverse((o) => { if (!o.userData.clayRig && o !== camera) save(o); });
    if (this.opts.stepCamera) save(camera);
  }

  _swapIn(scene, camera) {
    this._swapped.length = 0;
    this._hidden.length = 0;
    const apply = (o, h) => {
      const now = { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), v: o.visible };
      o.position.copy(h.p);
      o.quaternion.copy(h.q);
      o.scale.copy(h.s);
      o.visible = h.v && o.visible;
      if (h.im && h.im.length === o.instanceMatrix.array.length) {
        now.im = o.instanceMatrix.array.slice();
        o.instanceMatrix.array.set(h.im);
        o.instanceMatrix.needsUpdate = true;
      }
      if (h.mt && o.morphTargetInfluences) {
        now.mt = o.morphTargetInfluences.slice();
        for (let i = 0; i < h.mt.length; i++) o.morphTargetInfluences[i] = h.mt[i];
      }
      this._swapped.push([o, now]);
    };
    for (const root of this._roots()) {
      root.traverse((o) => {
        if (o.userData.clayRig || o === camera) return;
        const h = this._held.get(o);
        if (h) apply(o, h);
        else if (o.visible) {
          // spawned between steps: it pops in on the next step, like a new clay piece
          o.visible = false;
          this._hidden.push(o);
        }
      });
    }
    if (this.opts.stepCamera && this._held.has(camera)) {
      apply(camera, this._held.get(camera));
      camera.updateMatrixWorld(true);
    }
  }

  _swapOut() {
    for (const [o, now] of this._swapped) {
      o.position.copy(now.p);
      o.quaternion.copy(now.q);
      o.scale.copy(now.s);
      o.visible = now.v;
      if (now.im) {
        o.instanceMatrix.array.set(now.im);
        o.instanceMatrix.needsUpdate = true;
      }
      if (now.mt) for (let i = 0; i < now.mt.length; i++) o.morphTargetInfluences[i] = now.mt[i];
      if (o.isCamera) o.updateMatrixWorld(true);
    }
    for (const o of this._hidden) o.visible = true;
    this._swapped.length = 0;
    this._hidden.length = 0;
  }

  // ---- bursts -------------------------------------------------------------

  _blob() {
    if (!this._blobGeo) {
      const g = mergeByPosition(new THREE.IcosahedronGeometry(1, 4));
      g.computeVertexNormals();
      this._blobGeo = g;
    }
    return this._blobGeo;
  }

  _updateBursts(dt) {
    if (!this.bursts.length) return;
    const g = 22 * this.opts.worldScale;
    const floor = this.opts.ground;
    for (const b of this.bursts) {
      b.t += dt;
      for (const it of b.items) {
        const t = b.t - it.delay;
        const m = it.m;
        if (t < 0) continue;
        if (it.kind === 'core') {
          // pop in big with overshoot, wobble, then squash flat and shrink away
          if (it.off) m.position.copy(it.off);
          let sx = 0, sy = 0;
          if (t < 0.18) sx = sy = (t / 0.18) * 1.25;
          else if (t < 0.35) sx = sy = 1.25 - ((t - 0.18) / 0.17) * 0.25;
          else if (t < 0.7) { const k = (t - 0.35) / 0.35; sx = 1 + 0.25 * k; sy = 1 - 0.45 * k; }
          else if (t < 1.0) { const k = (t - 0.7) / 0.3; sx = 1.25 * (1 - k); sy = 0.55 * (1 - k); }
          m.scale.set(sx * it.r, sy * it.r, sx * it.r);
          m.position.y = (it.off ? it.off.y : 0) + sy * it.r * 0.7 + (floor - b.group.position.y) * 0;
        } else if (it.kind === 'chunk') {
          if (it.landed < 0) {
            it.v.y -= g * dt;
            m.position.addScaledVector(it.v, dt);
            const wy = b.group.position.y + m.position.y;
            const stretch = Math.min(0.35, it.v.length() * 0.025);
            const pop = Math.min(1, t / 0.12) * (t < 0.12 ? 1.2 : 1);
            m.scale.set(it.r * (1 - stretch * 0.5) * pop, it.r * (1 + stretch) * pop, it.r * (1 - stretch * 0.5) * pop);
            if (wy <= floor + it.r * 0.5 && it.v.y < 0) {
              it.landed = t;
              m.position.y = floor - b.group.position.y + it.r * 0.45;
            }
          } else {
            // splat: squash flat, hold, then pop out
            const k = t - it.landed;
            let sq = 1;
            if (k < 0.08) sq = 1 + k / 0.08;
            else if (k < 0.9) sq = 2;
            else sq = Math.max(0, 2 - (k - 0.9) / 0.25 * 2);
            const live = k < 0.9 ? 1 : Math.max(0, 1 - (k - 0.9) / 0.25);
            m.scale.set(it.r * (1 + 0.35 * sq / 2) * live, it.r * (1 - 0.5 * sq / 2) * live, it.r * (1 + 0.35 * sq / 2) * live);
          }
        } else if (it.kind === 'puff') {
          const life = it.life || 1.6;
          m.position.addScaledVector(it.v, dt);
          it.v.multiplyScalar(Math.max(0, 1 - dt * 1.5));
          let s;
          if (t < 0.15) s = (t / 0.15) * 1.15;
          else if (t < life - 0.3) s = 1.15 + (t - 0.15) * 0.5;
          else s = Math.max(0, (1.15 + (life - 0.45) * 0.5) * (1 - (t - (life - 0.3)) / 0.3));
          m.scale.set(it.r * s * 1.1, it.r * s * 0.9, it.r * s * 1.1);
        }
      }
    }
    this.bursts = this.bursts.filter((b) => {
      if (b.t > 2.4) {
        this.scene.remove(b.group);
        b.group.traverse((o) => {
          if (o.material) o.material.dispose();
          this._meshes.delete(o);
        });
        return false;
      }
      return true;
    });
  }
}
