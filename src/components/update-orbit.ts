// A3 · 银蚀. Adapted from the supplied Asteroid Belt Planet scene.
// Only the monochrome orbit and its camera run in the update dialog.
import * as THREE from "three"

const preset = {
  center: [.5,.39] as [number,number], size:1.89, beltInner:1.27, beltOuter:2.05, tilt:19.8, roll:-22,
  lightAngle:125, lightFront:-.22, ink:'#f7f8ff', light:.09, silver:1, background:'#000', flare:.25,
  craters:1.12, relief:1.18, maria:.6, spin:1.9, beltShadow:.80,
  rocks:3400, rockSize:.82, thickness:.104, dust:.79, haze:1.1,
  exposure:.94, speed:.79, stars:3, grain:.55, levels:6, seed:9
}
type BeltPlanetParams = typeof preset

/** "#rgb" / "#rrggbb" → [r, g, b] in 0..1. Anything unparseable is black. */
function hexToRgb(hex: string): [number, number, number] {
  let h = String(hex).trim().replace(/^#/, "")
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, (c) => c + c)
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0, 0, 0]
  const n = parseInt(h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** Frame-rate independent ease toward a target; never overshoots. */
function approach(current: number, target: number, dt: number, rate: number) {
  const k = 1 - Math.exp(-Math.max(dt, 0) * rate)
  return current + (target - current) * k
}

/** Seeded PRNG (mulberry32), so a seed always builds the same belt. */
function rng(seed: number) {
  let a = Math.floor(seed * 9973 + 0x9e3779b9) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Orbital rate in rad/s at radius r (planet radii): Kepler, so the inside laps the outside. */
const ORBIT_K = 0.24
/** Radial density of the belt, 0..1: soft edges and two faint gaps. The shader uses the same curve. */
function beltDensity(r: number, inner: number, outer: number) {
  const t = (r - inner) / Math.max(outer - inner, 1e-3)
  if (t < 0 || t > 1) return 0
  const ss = (a: number, b: number, x: number) => {
    const u = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return u * u * (3 - 2 * u)
  }
  let e = ss(0, 0.12, t) * (1 - ss(0.72, 1, t))
  e *= 1 - 0.45 * Math.exp(-(((t - 0.38) / 0.035) ** 2))
  e *= 1 - 0.3 * Math.exp(-(((t - 0.63) / 0.02) ** 2))
  return e
}

/** Truncated power law: many small rocks, a handful of big ones. u in [0, 1). */
function rockSize(u: number, min = 0.006, max = 0.13, slope = 1.55) {
  const k = 1 - Math.pow(max / min, -slope)
  return min * Math.pow(1 - u * k, -1 / slope)
}

/** Camera distance so the belt's diameter spans `size` of the shorter side. */
function cameraDistance(width: number, height: number, size: number, outer: number, fovDeg: number) {
  const w = Math.max(width, 1)
  const h = Math.max(height, 1)
  const tan = Math.tan((fovDeg * Math.PI) / 360)
  return (outer * h) / (tan * Math.max(size, 0.05) * Math.min(w, h))
}

/** One pointer-drag step: px moved → [fling, tiltOffset]. Fling is extra orbit seconds per second. */
const FLING_MAX = 60
const TILT_SWING = 16
function dragStep(dx: number, dy: number, fling: number, tiltOffset: number): [number, number] {
  const f = Number.isFinite(dx) ? fling + dx * 0.35 : fling
  const t = Number.isFinite(dy) ? tiltOffset + dy * 0.09 : tiltOffset
  return [Math.max(-FLING_MAX, Math.min(FLING_MAX, f)), Math.max(-TILT_SWING, Math.min(TILT_SWING, t))]
}
// Rock geometry: an indexed icosphere, displaced by seeded noise and chipped
// by random planes, so every base shape is an irregular rock.

function icosphere(detail: number) {
  const t = (1 + Math.sqrt(5)) / 2
  const verts: number[][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z)
    return [x / l, y / l, z / l]
  })
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>()
    const mid = (a: number, b: number) => {
      const key = a < b ? a + "_" + b : b + "_" + a
      const hit = cache.get(key)
      if (hit !== undefined) return hit
      const [x, y, z] = [0, 1, 2].map((i) => (verts[a][i] + verts[b][i]) / 2)
      const l = Math.hypot(x, y, z)
      verts.push([x / l, y / l, z / l])
      cache.set(key, verts.length - 1)
      return verts.length - 1
    }
    const next: number[][] = []
    for (const [a, b, c] of faces) {
      const ab = mid(a, b)
      const bc = mid(b, c)
      const ca = mid(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = next
  }
  return { verts, faces }
}

function valueNoise3(seed: number) {
  const h = (x: number, y: number, z: number) => {
    let n = (x * 374761393 + y * 668265263 + z * 1274126177 + seed * 69069) | 0
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296
  }
  const s = (u: number) => u * u * (3 - 2 * u)
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
    const u = s(x - X), v = s(y - Y), w = s(z - Z)
    const l = (a: number, b: number, k: number) => a + (b - a) * k
    return l(
      l(l(h(X, Y, Z), h(X + 1, Y, Z), u), l(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v),
      l(l(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), l(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v),
      w,
    )
  }
}

function rockGeometry(detail: number, shapeSeed: number) {
  const { verts, faces } = icosphere(detail)
  const noise = valueNoise3(shapeSeed * 131 + 17)
  const rand = rng(shapeSeed * 7.31 + 3)
  const planes: [number, number, number, number][] = []
  const chips = 4 + Math.floor(rand() * 4)
  for (let i = 0; i < chips; i++) {
    const z = rand() * 2 - 1
    const a = rand() * Math.PI * 2
    const r = Math.sqrt(1 - z * z)
    planes.push([r * Math.cos(a), r * Math.sin(a), z, 0.62 + rand() * 0.28])
  }
  const pos = new Float32Array(verts.length * 3)
  verts.forEach(([x, y, z], i) => {
    const f = (k: number, o: number) => noise(x * k + o, y * k + o * 1.7, z * k - o)
    let d = 1 + 0.42 * (f(1.1, 3) - 0.5) + 0.2 * (f(2.6, 9) - 0.5) + 0.08 * (f(6, 21) - 0.5)
    let px = x * d, py = y * d, pz = z * d
    for (const [nx, ny, nz, off] of planes) {
      const s = px * nx + py * ny + pz * nz
      if (s > off) {
        const k = (s - off) * 0.92
        px -= nx * k
        py -= ny * k
        pz -= nz * k
      }
    }
    pos[i * 3] = px
    pos[i * 3 + 1] = py
    pos[i * 3 + 2] = pz
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
  g.setIndex(faces.flat())
  g.computeVertexNormals()
  return g
}

// ---------------------------------------------------------------------------
// Shaders. Every number is in planet radii; the planet sits at the origin.

const COMMON = /* glsl */ `
uniform vec3 uLight;
uniform float uIn;
uniform float uOut;
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y);
  float b = mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
float beltDensity(float r) {
  float t = (r - uIn) / (uOut - uIn);
  if (t < 0.0 || t > 1.0) return 0.0;
  float e = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t));
  e *= 1.0 - 0.45 * exp(-pow((t - 0.38) / 0.035, 2.0));
  e *= 1.0 - 0.3 * exp(-pow((t - 0.63) / 0.02, 2.0));
  return e;
}
// 1 in sunlight, 0 in the planet's shadow (soft at the edge).
float planetShadow(vec3 p) {
  float b = dot(p, uLight);
  if (b > 0.0) return 1.0;
  float d = sqrt(max(dot(p, p) - b * b, 0.0));
  return smoothstep(0.96, 1.04, d);
}
`

const ROCK_VERT = /* glsl */ `
attribute vec4 aOrbit;
attribute vec4 aSpin;
attribute vec4 aShape;
uniform float uTime;
uniform float uOmega;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vTone;
varying float vSize;
mat3 axisAngle(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1.0 - c;
  return mat3(
    c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
    a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
    a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
}
void main() {
  float r = aOrbit.x;
  float ang = aOrbit.y + uTime * uOmega * pow(r, -1.5);
  vec3 c = vec3(cos(ang) * r, aOrbit.z, -sin(ang) * r);
  mat3 R = axisAngle(normalize(aSpin.xyz), aSpin.w * uTime + aOrbit.y * 7.0);
  vec3 lp = R * (position * aShape.xyz) * aOrbit.w;
  vec3 ln = normalize(R * (normal / aShape.xyz));
  vec4 world = modelMatrix * vec4(c + lp, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * ln);
  vLocal = position * aShape.xyz * 2.2 + aOrbit.y * 13.0;
  vTone = aShape.w;
  vSize = aOrbit.w;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const ROCK_FRAG = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vTone;
varying float vSize;
void main() {
  vec3 n = normalize(vNormal);
  // Grit: a bump from object-space noise, applied without tangents.
  float h = (noise3(vLocal * 3.0) * 0.6 + noise3(vLocal * 8.0) * 0.4) * vSize * 0.075;
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  n = normalize(abs(det) * n - grad);
  float ndl = dot(n, uLight);
  float sun = planetShadow(vWorld);
  float lit = max(ndl, 0.0) * sun;
  // Planetshine: the lit planet throws a little light back onto the rocks.
  vec3 toPlanet = normalize(-vWorld);
  float shine = max(dot(n, toPlanet), 0.0) * max(dot(-toPlanet, uLight), 0.0) * 0.06;
  float limb = 1. - max(dot(n,normalize(cameraPosition-vWorld)),0.);
  float lum = vTone * (1.68 * lit + .016 + shine + .13*limb*limb*sun);
  gl_FragColor = vec4(vec3(lum), 1.0);
}
`

const PLANET_VERT = /* glsl */ `
varying vec3 vObj;
varying vec3 vWorld;
void main() {
  vObj = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const PLANET_FRAG = /* glsl */ `
uniform sampler2D uSurf;
uniform vec3 uBeltN;
uniform float uRelief;
uniform float uBeltShadow;
uniform mat3 uRot;
varying vec3 vObj;
varying vec3 vWorld;
const float PI = 3.14159265;
vec4 surf(vec3 d) {
  vec2 uv = vec2(atan(d.z, d.x) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
  return texture2D(uSurf, uv);
}
void main() {
  vec3 d = normalize(vObj);
  vec3 a = abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t1 = normalize(cross(a, d));
  vec3 t2 = cross(d, t1);
  float e = 0.0024;
  vec4 s0 = surf(d);
  float h1 = surf(normalize(d + t1 * e)).r;
  float h2 = surf(normalize(d + t2 * e)).r;
  vec3 g = ((h1 - s0.r) * t1 + (h2 - s0.r) * t2) / e;
  mat3 M = uRot;
  vec3 n = normalize(M * normalize(d - uRelief * g));
  vec3 ng = normalize(M * d);
  vec3 V = normalize(cameraPosition - vWorld);
  float cosi = max(dot(n, uLight), 0.0);
  float cosg = dot(ng, uLight);
  // The geometric terminator wins, so relief never lights the night side.
  cosi *= smoothstep(-0.06, 0.16, cosg);
  float coso = max(dot(ng, V), 0.0);
  float ls = 2.0 * cosi / (cosi + coso + 0.05);
  float lit = mix(cosi, 0.5 * ls, 0.3);
  // Shadow band: where the ray to the light crosses the belt plane.
  float shade = 1.0;
  float den = dot(uLight, uBeltN);
  if (abs(den) > 1e-3) {
    float t = -dot(vWorld, uBeltN) / den;
    if (t > 0.0) {
      vec3 q = vWorld + uLight * t;
      float rr = length(q);
      float grit = 0.55 + 0.45 * noise3(q * 9.0);
      shade = 1.0 - uBeltShadow * beltDensity(rr) * grit;
    }
  }
  float albedo = s0.g;
  float lum = albedo * (1.45 * lit * shade + 0.012);
  gl_FragColor = vec4(vec3(lum), 1.0);
}
`

// Baked once: height (r) and albedo (g) over an equirectangular map.
const BAKE_FRAG = /* glsl */ `
uniform vec2 uSize;
uniform float uSeed;
uniform float uCraters;
uniform float uMaria;
const float PI = 3.14159265;
vec4 hash43(vec3 p) {
  vec4 p4 = fract(vec4(p.xyzx) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float craterLayer(vec3 p, float scale, float dens, float seed) {
  vec3 g = p * scale + seed;
  vec3 i = floor(g), f = g - i;
  float h = 0.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec4 rnd = hash43(i + o + seed * 1.37);
    if (rnd.w > dens) continue;
    float rad = 0.16 + 0.3 * fract(rnd.w * 91.7 + rnd.x * 3.1);
    vec3 c = o + 0.15 + rnd.xyz * 0.7;
    float q = length(f - c) / rad;
    if (q > 1.9) continue;
    float cav = q * q - 1.0;
    float rimX = min(q - 1.75, 0.0);
    float age = fract(rnd.x * 17.3 + rnd.y * 5.1);
    float rim = (0.18 + 0.3 * age) * rimX * rimX;
    float s = smax(cav, -0.3 - 0.2 * age, 0.3);
    s = smin(s, rim, 0.32);
    h += s * rad * (0.35 + 0.65 * age);
  }
  return h / scale;
}
float fbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * noise3(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float lon = (uv.x - 0.5) * 2.0 * PI;
  float lat = (uv.y - 0.5) * PI;
  vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  vec3 p = d + uSeed * 0.731;
  float mare = smoothstep(0.47, 0.6, fbm(p * 1.4 + 3.0)) * uMaria;
  float ridge = 1.0 - abs(fbm(p * 2.2 + 7.0) * 2.0 - 1.0);
  float terrain = (fbm(p * 4.0) - 0.5) * 0.07 + ridge * ridge * 0.035 + (fbm(p * 16.0) - 0.5) * 0.012;
  float k = uCraters;
  float cr = craterLayer(d, 2.6, 0.22 * k, uSeed) * 1.3
           + craterLayer(d, 6.0, 0.36 * k, uSeed + 7.0)
           + craterLayer(d, 13.0, 0.45 * k, uSeed + 13.0)
           + craterLayer(d, 29.0, 0.5 * k, uSeed + 29.0) * 0.9;
  float h = terrain * (1.0 - 0.7 * mare) + cr * (1.0 - 0.45 * mare) * 0.5;
  float albedo = 0.86 - 0.32 * mare + 0.1 * (fbm(p * 9.0) - 0.5) + 0.6 * clamp(-cr, 0.0, 0.05);
  gl_FragColor = vec4(h, clamp(albedo, 0.2, 1.0), 0.0, 1.0);
}
`

const DUST_VERT = /* glsl */ `
attribute vec4 aOrbit;
attribute float aTone;
uniform float uTime;
uniform float uOmega;
uniform float uPx;
varying float vLum;
void main() {
  float r = aOrbit.x;
  float ang = aOrbit.y + uTime * uOmega * pow(r, -1.5);
  vec4 world = modelMatrix * vec4(cos(ang) * r, aOrbit.z, -sin(ang) * r, 1.0);
  vec4 mv = viewMatrix * world;
  float px = aOrbit.w * uPx / -mv.z;
  // Sub-pixel grains fade by area instead of fattening to one pixel.
  vLum = .60*aTone * planetShadow(world.xyz) * min(px * px, 1.0);
  gl_PointSize = max(px, 1.0);
  gl_Position = projectionMatrix * mv;
}
`

const DUST_FRAG = /* glsl */ `
varying float vLum;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.2, length(c));
  gl_FragColor = vec4(vec3(vLum * a), 1.0);
}
`

const HAZE_VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vWorld;
void main() {
  vLocal = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const HAZE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOmega;
uniform float uHaze;
uniform float uLayer;
varying vec3 vLocal;
varying vec3 vWorld;
void main() {
  float r = length(vLocal.xz);
  float ang = atan(-vLocal.z, vLocal.x) - uTime * uOmega * 0.3;
  vec3 q = vec3(cos(ang) * r, sin(ang) * r, uLayer) * 2.2;
  float n = noise3(q) * 0.6 + noise3(q * 2.7 + 5.0) * 0.4;
  float d = beltDensity(r) * smoothstep(0.22, 0.85, n);
  float lum = d * uHaze * 0.13 * (0.12 + 0.88 * planetShadow(vWorld));
  gl_FragColor = vec4(vec3(lum), 1.0);
}
`
const STAR_VERT = /* glsl */ `
attribute vec2 aStar;
uniform float uDpr;
varying float vLum;
void main() {
  vLum = aStar.y;
  gl_PointSize = aStar.x * uDpr;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const STAR_FRAG = /* glsl */ `
varying float vLum;
void main() {
  float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(vec3(vLum * a), 1.0);
}
`

const POST_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const POST_FRAG = /* glsl */ `
uniform sampler2D uScene;
uniform vec2 uRes;
uniform float uCell;
uniform float uLevels;
uniform float uExposure;
uniform float uGrain;
uniform vec4 uLimb;
uniform vec3 uGrade;
uniform vec3 uInk;
uniform vec3 uBg;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float tone(vec2 uv) {
  float x = texture2D(uScene, uv).r;
  float l = 1.0 - exp(-x * uExposure * 2.6);
  return pow(clamp(l, 0.0, 1.0), 1.2);
}
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 cell = floor(fc / uCell);
  float L = tone((cell + 0.5) * uCell / uRes);
  L += uGrain * 0.012 * step(0.985, hash12(cell + 3.1));
  float thr = mix(ign(cell), hash12(cell), 0.45);
  float n = uLevels - 1.0;
  float v = clamp(floor(L * n + thr) / n, 0.0, 1.0);
  // Screen-space scattering at the projected limb, composited after the original print pass.
  vec2 pixel = (fc / uRes - vec2(.5,1. - uLimb.x))*vec2(416.,216.);
  float r = length(pixel);
  float dist = r - uLimb.y;
  vec2 key = uLimb.zw;
  float incidence = max(dot(pixel / max(1., r), key),0.);
  float sun = incidence*incidence;
  float unlit = 1.-smoothstep(-.5,.7,dist);
  float edge = abs(dist);
  float amb = (0.10+0.90*sun);
  float light = uGrade.x;
  float silver = uGrade.y;
  float flare = uGrade.z;
  vec3 ice = mix(vec3(.12,.40,1.),vec3(.65,.78,1.),silver);
  vec3 cerulean = mix(vec3(.39,.77,1.),vec3(.93,.95,1.),silver);
  vec3 col = mix(uBg,uInk,v);
  vec3 pale = mix(uInk,vec3(1.),v);
  vec3 duotone = mix(vec3(.035,.20,.58),pale,smoothstep(.05,.98,v));
  col = mix(col, duotone*v, light*.8);
  // Backlight falls across the atmosphere. Keep the logo's area in shadow.
  float rim = exp(-edge*.74)*.46 + exp(-edge*.15)*.28 + exp(-edge*.042)*.22;
  float blue = exp(-edge*.030)*.22 + exp(-edge*.07)*.30;
  col += ice*(blue*(.22+sun) + .11*exp(-edge*.009))*(.17+.83*light);
  col += ice*unlit*(.13+.21*sun)*light;
  col += cerulean*rim*(.18+.82*amb)*(.28+.72*light);
  col += vec3(.74,.91,1.)*exp(-edge*1.50)*(.36+.6*sun)*(.15+.85*light);
  vec2 sp = pixel - key*uLimb.y;
  float scatter = .53*exp(-length(sp)*.043)+.14*exp(-length(sp)*.01);
  float sparkle = exp(-length(sp*vec2(.063,1.2)))+.75*exp(-length(sp*vec2(1.3,.18)));
  col += (ice*scatter + vec3(.90,.97,1.)*sparkle)*(.6+flare)*(.05+.95*light);
  vec2 center = (fc/uRes-vec2(.5,.593))*vec2(416.,216.);
  col *= 1.-.74*exp(-dot(center,center)*.00049);
  // Roll the moon's highlights softly into white.
  vec3 knee=max(vec3(0.),col-.7);
  col = min(col,vec3(.7))+.32*(1.-exp(-knee*3.125));
  col += (hash12(fc)-.5)*.011;
  gl_FragColor = vec4(col,1.);
}
`
const FOV = 21
const BAKE_W = 1536
const BAKE_H = 768
type Scene = {
  render: (o: { time: number; width: number; height: number; dpr: number; par: [number, number]; quality: number; tiltOffset: number }) => void
  dispose: () => void
}
function buildScene(renderer: THREE.WebGLRenderer, P: BeltPlanetParams, paramsRef: { current: BeltPlanetParams }): Scene {
  const disposables: { dispose: () => void }[] = []
  const keep = <T extends { dispose: () => void }>(x: T) => {
    disposables.push(x)
    return x
  }
  const rand = rng(P.seed)
  const gauss = () => {
    const u = Math.max(rand(), 1e-6)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())
  }

  const shared = {
    uLight: { value: new THREE.Vector3(-0.6, 0.55, 0.6).normalize() },
    uIn: { value: P.beltInner },
    uOut: { value: P.beltOuter },
    uTime: { value: 0 },
    uOmega: { value: ORBIT_K },
  }
  const material = (vertexShader: string, fragmentShader: string, extra: Record<string, { value: unknown }>, opts: THREE.ShaderMaterialParameters = {}) =>
    keep(
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...extra },
        vertexShader: COMMON + vertexShader,
        fragmentShader: COMMON + fragmentShader,
        ...opts,
      }),
    )

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400)

  // ---- planet surface, baked once ------------------------------------------
  const bakeTarget = keep(
    new THREE.WebGLRenderTarget(BAKE_W, BAKE_H, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
    }),
  )
  const quadGeo = keep(new THREE.BufferGeometry())
  quadGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  {
    const bakeMat = new THREE.ShaderMaterial({
      uniforms: {
        uSize: { value: new THREE.Vector2(BAKE_W, BAKE_H) },
        uSeed: { value: (P.seed % 97) * 1.618 },
        uCraters: { value: P.craters },
        uMaria: { value: P.maria },
        uIn: { value: 0 },
        uOut: { value: 1 },
        uLight: { value: new THREE.Vector3() },
      },
      vertexShader: POST_VERT,
      fragmentShader: COMMON + BAKE_FRAG,
    })
    const bakeScene = new THREE.Scene()
    const tri = new THREE.Mesh(quadGeo, bakeMat)
    tri.frustumCulled = false
    bakeScene.add(tri)
    renderer.setRenderTarget(bakeTarget)
    renderer.render(bakeScene, orthoCam)
    renderer.setRenderTarget(null)
    bakeMat.dispose()
  }

  const planetMat = material(PLANET_VERT, PLANET_FRAG, {
    uSurf: { value: bakeTarget.texture },
    uBeltN: { value: new THREE.Vector3(0, 1, 0) },
    uRelief: { value: P.relief },
    uBeltShadow: { value: P.beltShadow },
    uRot: { value: new THREE.Matrix3() },
  })
  const planetGeo = keep(new THREE.SphereGeometry(1, 192, 128))
  const axis = new THREE.Group()
  axis.rotation.set(-0.25, 0, 0.38)
  const planet = new THREE.Mesh(planetGeo, planetMat)
  axis.add(planet)
  scene.add(axis)

  // ---- belt frame -------------------------------------------------------------
  const belt = new THREE.Group()
  scene.add(belt)

  // ---- rocks ------------------------------------------------------------------
  type Rock = { r: number; ph: number; y: number; s: number }
  const rocks: Rock[] = []
  const clumps = Array.from({ length: 26 }, () => {
    let r = 0
    for (let k = 0; k < 40; k++) {
      r = P.beltInner + rand() * (P.beltOuter - P.beltInner)
      if (rand() < beltDensity(r, P.beltInner, P.beltOuter)) break
    }
    return { r, ph: rand() * Math.PI * 2 }
  })
  for (let i = 0; i < P.rocks; i++) {
    let r = 0
    let ph = rand() * Math.PI * 2
    if (rand() < 0.3) {
      const c = clumps[Math.floor(rand() * clumps.length)]
      r = c.r + gauss() * 0.08
      ph = c.ph + gauss() * 0.22
    } else {
      for (let k = 0; k < 40; k++) {
        r = P.beltInner + rand() * (P.beltOuter - P.beltInner)
        if (rand() < beltDensity(r, P.beltInner, P.beltOuter)) break
      }
    }
    const t = (r - P.beltInner) / (P.beltOuter - P.beltInner)
    const s = rockSize(rand()) * P.rockSize
    const y = gauss() * P.thickness * (0.55 + 0.8 * t) * (s > 0.05 ? 0.5 : 1)
    rocks.push({ r, ph, y, s })
  }
  const SHAPES = 6
  const classes = [
    { detail: 1, test: (s: number) => s < 0.016 },
    { detail: 2, test: (s: number) => s >= 0.016 && s < 0.045 },
    { detail: 3, test: (s: number) => s >= 0.045 },
  ]
  const rockMat = material(ROCK_VERT, ROCK_FRAG, {})
  for (const cls of classes) {
    const members = rocks.filter((k) => cls.test(k.s))
    for (let shape = 0; shape < SHAPES; shape++) {
      const list = members.filter((_, i) => i % SHAPES === shape)
      if (!list.length) continue
      const base = keep(rockGeometry(cls.detail, P.seed * 10 + shape))
      const g = keep(new THREE.InstancedBufferGeometry())
      g.index = base.index
      g.setAttribute("position", base.getAttribute("position"))
      g.setAttribute("normal", base.getAttribute("normal"))
      const orbit = new Float32Array(list.length * 4)
      const spin = new Float32Array(list.length * 4)
      const form = new Float32Array(list.length * 4)
      list.forEach((k, i) => {
        orbit.set([k.r, k.ph, k.y, k.s], i * 4)
        const z = rand() * 2 - 1
        const a = rand() * Math.PI * 2
        const q = Math.sqrt(1 - z * z)
        const rate = (0.15 + rand() * 0.9) * (k.s > 0.05 ? 0.35 : 1) * (rand() < 0.5 ? -1 : 1)
        spin.set([q * Math.cos(a), q * Math.sin(a), z, rate], i * 4)
        const flat = 0.55 + rand() * 0.45
        form.set([1 + rand() * 0.6, flat, 0.75 + rand() * 0.35, 0.5 + rand() * 0.5], i * 4)
      })
      const orbitAttr = new THREE.InstancedBufferAttribute(orbit, 4)
      g.setAttribute("aOrbit", orbitAttr)
      g.setAttribute("aSpin", new THREE.InstancedBufferAttribute(spin, 4))
      g.setAttribute("aShape", new THREE.InstancedBufferAttribute(form, 4))
      g.instanceCount = list.length
      const mesh = new THREE.Mesh(g, rockMat)
      mesh.frustumCulled = false
      belt.add(mesh)
    }
  }

  const pxU = { value: 500 }

  // ---- dust -------------------------------------------------------------------
  const dustCount = Math.round(42000 * P.dust)
  if (dustCount > 0) {
    const orbit = new Float32Array(dustCount * 4)
    const toneArr = new Float32Array(dustCount)
    for (let i = 0; i < dustCount; i++) {
      let r = 0
      for (let k = 0; k < 40; k++) {
        r = P.beltInner * 0.97 + rand() * (P.beltOuter * 1.06 - P.beltInner * 0.97)
        if (rand() < Math.max(beltDensity(r, P.beltInner, P.beltOuter), 0.04)) break
      }
      const t = (r - P.beltInner) / (P.beltOuter - P.beltInner)
      orbit.set([r, rand() * Math.PI * 2, gauss() * P.thickness * (0.7 + 0.9 * t), (0.003 + rand() * rand() * 0.012) * Math.min(1, P.rockSize+.035)], i * 4)
      toneArr[i] = 0.35 + rand() * 0.65
    }
    const g = keep(new THREE.BufferGeometry())
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(dustCount * 3), 3))
    g.setAttribute("aOrbit", new THREE.BufferAttribute(orbit, 4))
    g.setAttribute("aTone", new THREE.BufferAttribute(toneArr, 1))
    const m = material(DUST_VERT, DUST_FRAG, { uPx: pxU }, {
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const pts = new THREE.Points(g, m)
    pts.frustumCulled = false
    belt.add(pts)
  }

  // ---- haze: three thin sheets through the belt ---------------------------------
  const hazeGeo = keep(new THREE.RingGeometry(P.beltInner * 0.95, P.beltOuter * 1.04, 256, 16))
  hazeGeo.rotateX(-Math.PI / 2)
  const hazeMats: THREE.ShaderMaterial[] = []
  ;[-0.55, 0, 0.55].forEach((k, i) => {
    const m = material(HAZE_VERT, HAZE_FRAG, { uHaze: { value: 1 }, uLayer: { value: i * 3.7 } }, {
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
    hazeMats.push(m)
    const mesh = new THREE.Mesh(hazeGeo, m)
    mesh.position.y = k * P.thickness
    belt.add(mesh)
  })

  // ---- stars --------------------------------------------------------------------
  const starCount = Math.round(700 * P.stars)
  let starMat: THREE.ShaderMaterial | null = null
  if (starCount > 0) {
    const pos = new Float32Array(starCount * 3)
    const st = new Float32Array(starCount * 2)
    for (let i = 0; i < starCount; i++) {
      const z = rand() * 2 - 1
      const a = rand() * Math.PI * 2
      const q = Math.sqrt(1 - z * z)
      pos.set([q * Math.cos(a) * 150, z * 150, q * Math.sin(a) * 150], i * 3)
      const b = Math.pow(rand(), 3)
      st.set([1 + b * 1.6, 0.12 + 0.75 * b], i * 2)
    }
    const g = keep(new THREE.BufferGeometry())
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
    g.setAttribute("aStar", new THREE.BufferAttribute(st, 2))
    starMat = material(STAR_VERT, STAR_FRAG, { uDpr: { value: 1 } }, {
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const pts = new THREE.Points(g, starMat)
    pts.frustumCulled = false
    scene.add(pts)
  }

  // ---- post ----------------------------------------------------------------------
  const sceneTarget = keep(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }))
  const postMat = keep(
    new THREE.ShaderMaterial({
      uniforms: {
        uScene: { value: sceneTarget.texture },
        uRes: { value: new THREE.Vector2(1, 1) },
        uCell: { value: 2 },
        uLevels: { value: 4 },
        uExposure: { value: 1 },
        uGrain: { value: 1 },
        uLimb: { value: new THREE.Vector4() },
        uGrade: { value: new THREE.Vector3() },
        uInk: { value: new THREE.Vector3() },
        uBg: { value: new THREE.Vector3() },
      },
      vertexShader: POST_VERT,
      fragmentShader: POST_FRAG,
      depthTest: false,
      depthWrite: false,
    }),
  )
  const postScene = new THREE.Scene()
  const postTri = new THREE.Mesh(quadGeo, postMat)
  postTri.frustumCulled = false
  postScene.add(postTri)

  const beltN = new THREE.Vector3()
  const tanHalf = Math.tan((FOV * Math.PI) / 360)
  const render: Scene["render"] = ({ time, width, height, dpr, par, quality, tiltOffset }) => {
    const p = paramsRef.current
    const sceneScale = (Math.min(dpr, 2.75) / dpr) * quality
    const sw = Math.max(1, Math.round(width * sceneScale))
    const sh = Math.max(1, Math.round(height * sceneScale))
    if (sceneTarget.width !== sw || sceneTarget.height !== sh) sceneTarget.setSize(sw, sh)

    // Light from lightAngle on screen, a little in front.
    const la = (p.lightAngle * Math.PI) / 180
    shared.uLight.value.set(Math.cos(la) * 0.9, Math.sin(la) * 0.9, p.lightFront).normalize()
    shared.uTime.value = time
    shared.uOmega.value = ORBIT_K

    const tilt = Math.max(2, Math.min(80, p.tilt + tiltOffset))
    belt.rotation.set((tilt * Math.PI) / 180, 0, (p.roll * Math.PI) / 180, "ZXY")
    belt.updateMatrixWorld()
    beltN.set(0, 1, 0).applyQuaternion(belt.quaternion)
    planetMat.uniforms.uBeltN.value.copy(beltN)
    planetMat.uniforms.uRelief.value = p.relief
    planetMat.uniforms.uBeltShadow.value = p.beltShadow
    planet.rotation.y = time * 0.018 * p.spin
    planet.updateMatrixWorld(true)
    planetMat.uniforms.uRot.value.setFromMatrix4(planet.matrixWorld)
    for (const m of hazeMats) m.uniforms.uHaze.value = p.haze
    if (starMat) starMat.uniforms.uDpr.value = dpr * sceneScale
    pxU.value = sh / (2 * Math.tan((FOV * Math.PI) / 360))
    // Camera: fit the belt, tilt with the pointer, shift the lens to place the planet.
    const dist = cameraDistance(width, height, p.size, P.beltOuter, FOV)
    const yaw = par[0] * 0.13
    const pitch = par[1] * 0.08
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist)
    camera.lookAt(0, 0, 0)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    const [cx, cy] = p.center
    camera.projectionMatrix.elements[8] = -(cx - 0.5) * 2
    camera.projectionMatrix.elements[9] = -(0.5 - cy) * 2
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()

    renderer.setRenderTarget(sceneTarget)
    renderer.setClearColor(0x000000, 1)
    renderer.clear()
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)

    const u = postMat.uniforms
    u.uRes.value.set(width, height)
    u.uCell.value = Math.max(1, Math.round(dpr))
    u.uLevels.value = p.levels
    u.uExposure.value = p.exposure
    u.uGrain.value = p.grain
    const [ir, ig, ib] = hexToRgb(p.ink)
    const [br, bg, bb] = hexToRgb(p.background)
    // The post shader writes display values directly, so the hex goes in as is.
    u.uLimb.value.set(cy,108/(tanHalf*Math.sqrt(dist*dist-1)),Math.cos(la),Math.sin(la))
    u.uGrade.value.set(p.light, p.silver, p.flare ?? .25)
    u.uInk.value.set(ir, ig, ib)
    u.uBg.value.set(br, bg, bb)
    renderer.render(postScene, orthoCam)
  }

  return {
    render,
    dispose() {
      for (const d of disposables) d.dispose()
    },
  }
}

// The dialog owns the entire scene, including its clock and pointer captures.
// A pre-rendered still remains underneath until the first successful draw.
export function mountOrbit(host: HTMLElement, started: number, sync: (angle:number,x:number,y:number)=>number) {
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("webgl2", { alpha:false, antialias:false })
  if (!context || !context.getExtension("EXT_color_buffer_float")) return
  const renderer = new THREE.WebGLRenderer({ canvas, context })
  const params = { current: { ...preset } }
  let scene: Scene | undefined
  let raf = 0, elapsed = 0, last = 0, quality = 1, slow = 0
  let x = 0, y = 0, dx = 0, dy = 0, fling = 0, extra = 0, tilt = 0
  let travel = 0, lighting = 0
  let drag: PointerEvent | null = null
  const events = new AbortController()
  const options = { signal: events.signal }
  function dispose() {
    if (events.signal.aborted) return
    events.abort()
    cancelAnimationFrame(raf)
    canvas.remove()
    scene?.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }

  const dpr = Math.min(2, Math.max(1.85, devicePixelRatio))
  const width = Math.round(416*dpr), height = Math.round(216*dpr)
  function frame(now: number) {
    if (!scene || events.signal.aborted) return
    const dt = last ? Math.min(Math.max(0,now-last)/1000, .08) : 0
    last = now
    elapsed = Math.max(0, now-started)/1000
    if (dt>.03 && ++slow>=30 && quality>.7) { quality *= .8; slow = 0 }
    const a = elapsed * 2*Math.PI/16.4
    x = approach(x, dx, dt, 9)
    y = approach(y, dy, dt, 9)
    extra += fling * dt
    fling = approach(fling, 0, dt, drag ? .45 : .72)
    if (!drag) tilt = approach(tilt, 0, dt, .8)
    const p = params.current
    p.tilt = preset.tilt + 1.35*Math.sin(a+.26) + 1.1*y
    p.roll = preset.roll + 2.25*Math.sin(a) + x*.65
    p.lightAngle = preset.lightAngle + 12*Math.sin(a-.23) + x*5.2
    const progress = sync(a,x,y)
    // Keep the extra rotation when a verified download leaves the UI.
    travel = approach(travel, Math.max(travel, progress), dt, 6)
    lighting = approach(lighting, progress > 0 ? 1 : 0, dt, 8)
    const k = Math.min(1,elapsed/1.12)
    const entry = 1-k*k*(3-2*k)
    p.size = preset.size * (1+.085*entry)
    p.flare = .4+.32*Math.sin(2*a-.46)+.24*lighting
    p.exposure = preset.exposure * (1+.05*lighting)
    const par: [number,number] = [.42*x+.18*Math.sin(a), .33*y+.13*Math.cos(2*a)]
    scene.render({ time:18+elapsed*p.speed+extra+2.2*entry+1.8*travel, width, height, dpr, par, quality, tiltOffset:tilt })
    raf = requestAnimationFrame(frame)
  }
  try {
    renderer.setSize(width, height, false)
    scene = buildScene(renderer, preset, params)
    canvas.addEventListener("webglcontextlost", dispose, options)
    canvas.addEventListener("pointerdown", e => {
      if (drag || e.button!==0) return
      canvas.setPointerCapture(e.pointerId)
      drag = e
    }, options)
    canvas.addEventListener("lostpointercapture", () => { drag=null }, options)
    canvas.addEventListener("pointermove", e => {
      const r = canvas.getBoundingClientRect()
      dx = Math.max(-1, Math.min(1, 2*(e.clientX-r.left)/r.width-1))
      dy = Math.max(-1, Math.min(1, 2*(e.clientY-r.top)/r.height-1))
      if (drag && drag.pointerId===e.pointerId) {
        ;[fling,tilt] = dragStep(e.clientX-drag.clientX,e.clientY-drag.clientY,fling,tilt)
        drag = e
      }
    }, options)
    canvas.addEventListener("pointerleave", () => { dx=dy=0 }, options)
    frame(performance.now())
    host.append(canvas)
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}
