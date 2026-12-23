export const BUILTIN_VISUALIZERS = [
  { id: 'viz-ray-equalizer', name: '3D Equalizer City (Raymarched)' },
  { id: 'viz-blackhole', name: 'Black Hole Accretion (Raymarched)' },
  { id: 'viz-cyber-canyon', name: '3D Audio Terrain Canyon (Raymarched)' },
  { id: 'viz-plasma-core', name: 'Volumetric Plasma Core (Raymarched)' },
  { id: 'viz-hex-matrix', name: '3D Hex Pulse Matrix (Raymarched)' },
  { id: 'viz-milkdrop', name: 'Milkdrop Liquid Warp (GLSL)' },
  { id: 'spectrum', name: 'OLED Spectrum Bars' },
  { id: 'monstercat', name: 'Studio Radial Pulse' },
  { id: 'oscilloscope-pro', name: 'Studio Phosphor Oscilloscope' },
  { id: 'particles-3d', name: '3D Gravity Particle Storm' },
  { id: 'shader-nebula', name: 'GPU Nebula Vortex (GLSL)' },
  { id: 'shader-tunnel', name: 'GPU Kaleidoscope Tunnel (GLSL)' },
  { id: 'shader-waves', name: 'GPU Plasma Ribbons (GLSL)' },
  { id: 'shader-cyber', name: 'GPU Synthwave Grid (GLSL)' }
];

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const SHADERS = {
  'shader-nebula': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  vec2 swirl = vec2(cos(a + r * (2.5 + u_bass * 2.0) - u_time * 0.5),
                    sin(a + r * (2.5 + u_bass * 2.0) - u_time * 0.5)) * r;
  float n1 = fbm(swirl * 3.2 + vec2(u_time * 0.25, -u_time * 0.18));
  float n2 = fbm(swirl * 5.4 - vec2(u_time * 0.3, n1 * 1.4));
  float core = smoothstep(0.55 + u_bass * 0.2, 0.0, r);
  vec3 col = mix(vec3(0.01, 0.01, 0.02), u_secondary, n1 * (0.7 + u_mid * 0.8));
  col = mix(col, u_accent, pow(n2, 1.6) * (0.85 + u_treble * 0.9));
  col += (u_accent + vec3(0.3)) * core * (0.45 + u_bass * 0.9);
  fragColor = vec4(col, 1.0);
}`,

  'shader-tunnel': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float r = max(0.04, length(uv));
  float a = atan(uv.y, uv.x);
  float folds = 6.0;
  a = abs(mod(a, 6.28318 / folds) - 3.14159 / folds);
  vec2 p = vec2(cos(a), sin(a)) * (0.55 / r + u_time * (0.8 + u_bass * 1.2));
  float grid = abs(sin(p.x * 4.0) * cos(p.y * 4.0));
  float rings = smoothstep(0.18, 0.0, abs(fract(0.6 / r - u_time * (0.7 + u_bass * 0.8)) - 0.5));
  vec3 col = vec3(0.01) + u_secondary * pow(grid, 2.2) * (0.6 + u_mid);
  col += u_accent * rings * (0.7 + u_treble * 1.2);
  col *= smoothstep(0.02, 0.25, r);
  fragColor = vec4(col, 1.0);
}`,

  'shader-waves': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

void main() {
  vec2 uv = (gl_FragCoord.xy / u_res) * 2.0 - 1.0;
  vec3 col = vec3(0.01, 0.01, 0.02);
  for (float i = 1.0; i <= 6.0; i++) {
    float freq = 2.0 + i * 0.9;
    float amp = (0.14 + u_bass * 0.26) / (0.6 + i * 0.25);
    float y = sin(uv.x * freq + u_time * (0.8 + i * 0.25) + u_mid * 2.0) * amp
            + cos(uv.x * (freq * 1.7) - u_time * 1.3) * (amp * 0.45);
    float d = abs(uv.y - y);
    float glow = (0.006 + u_treble * 0.008) / (d + 0.004);
    vec3 tint = mix(u_accent, u_secondary, i / 6.0);
    col += tint * glow * 0.35;
  }
  fragColor = vec4(col, 1.0);
}`,

  'shader-cyber': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  vec3 col = vec3(0.01, 0.01, 0.02);
  if (uv.y < 0.05) {
    float z = 0.22 / max(0.02, 0.08 - uv.y);
    float x = uv.x * z;
    float gz = fract(z - u_time * (2.2 + u_bass * 2.5));
    float gx = fract(x * 0.8);
    float line = smoothstep(0.06, 0.0, min(gx, 1.0 - gx)) + smoothstep(0.08, 0.0, min(gz, 1.0 - gz));
    col += mix(u_secondary, u_accent, u_bass) * line * exp(-z * 0.14);
  } else {
    float sun = smoothstep(0.28 + u_bass * 0.04, 0.26, length(uv - vec2(0.0, 0.18)));
    float stripes = step(0.22, fract((uv.y - 0.05) * 18.0));
    col += mix(u_secondary, u_accent, uv.y * 2.2) * sun * stripes;
    col += u_accent * (0.015 / (abs(uv.y - 0.05) + 0.01)) * (0.5 + u_treble);
  }
  fragColor = vec4(col, 1.0);
}`,

  'viz-ray-equalizer': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

vec2 mapCity(vec3 p) {
  vec2 id = floor(p.xz * 0.5);
  vec3 q = p;
  q.xz = mod(p.xz, 2.0) - 1.0;
  float n = hash21(id);
  float band = mix(u_bass, mix(u_mid, u_treble, step(0.66, n)), step(0.33, n));
  float h = 0.35 + n * 1.4 + band * (2.6 + n * 1.8);
  float tower = sdBox(q - vec3(0.0, h * 0.5 - 1.5, 0.0), vec3(0.52, h * 0.5, 0.52)) - 0.04;
  float floorD = p.y + 1.5;
  return vec2(min(tower, floorD), n);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 1.4;
  vec3 ro = vec3(sin(t * 0.25) * 2.5, 2.6 + u_bass * 0.5, t * 2.8);
  vec3 ta = vec3(0.0, 0.6, ro.z + 5.0);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = normalize(cross(uu, ww));
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.35 * ww);

  float d = 0.0, matId = 0.0;
  int steps = 0;
  for (int i = 0; i < 64; i++) {
    steps = i;
    vec2 res = mapCity(ro + rd * d);
    matId = res.y;
    if (res.x < 0.004 || d > 36.0) break;
    d += res.x * 0.75;
  }

  float glow = float(steps) / 64.0;
  float fog = exp(-0.065 * d);
  vec3 p = ro + rd * d;
  float beatBand = smoothstep(0.08, 0.0, abs(fract(p.y * 1.5 - t * 0.8) - 0.5));
  vec3 base = mix(u_secondary, u_accent, matId);
  vec3 col = base * (0.2 + glow * (1.3 + u_bass * 0.9)) * fog;
  col += u_accent * beatBand * (0.4 + u_treble * 0.9) * fog;
  fragColor = vec4(col, 1.0);
}`,

  'viz-blackhole': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
                 mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                 mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.6;
  vec3 ro = vec3(0.0, 0.55 + sin(t * 0.4) * 0.25, -4.2 + u_bass * 0.35);
  vec3 rd = normalize(vec3(uv, 1.4));
  rd.yz *= rot(-0.14);
  ro.xz *= rot(t * 0.18);
  rd.xz *= rot(t * 0.18);

  vec3 p = ro;
  vec3 v = rd;
  vec3 acc = vec3(0.0);
  bool swallowed = false;
  float bhR = 0.55 + u_bass * 0.08;

  for (int i = 0; i < 64; i++) {
    float r = length(p);
    if (r < bhR) { swallowed = true; break; }
    if (r > 9.0) break;
    // Gravitational lensing bend
    v = normalize(v - p * (0.045 / max(r * r * r, 0.08)));
    float stepD = max(0.06, r * 0.12);
    p += v * stepD;

    // Accretion disk density near y = 0
    float diskMask = exp(-abs(p.y) * 9.0) * smoothstep(bhR * 1.15, bhR * 1.6, r) * smoothstep(3.8, 1.2, r);
    if (diskMask > 0.01) {
      float ang = atan(p.z, p.x) + (2.5 / max(r, 0.4)) - t * 2.2;
      float swirl = noise(vec3(cos(ang) * r * 1.6, p.y * 4.0, sin(ang) * r * 1.6));
      vec3 diskCol = mix(u_secondary, u_accent, clamp(swirl * 1.3 + u_mid * 0.4, 0.0, 1.0));
      acc += diskCol * diskMask * (0.35 + swirl * (1.2 + u_treble * 0.9)) * 0.14;
    }
  }

  vec3 stars = vec3(pow(hash(floor(v * 90.0)), 22.0)) * (0.7 + u_treble * 0.8);
  vec3 col = acc * (1.0 + u_bass * 0.9);
  if (!swallowed) col += stars;
  fragColor = vec4(col, 1.0);
}`,

  'viz-cyber-canyon': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float ridge(vec2 p) {
  float a = abs(sin(p.x * 0.7) * cos(p.y * 0.5)) * 1.2;
  float b = abs(sin(p.x * 1.9 + 1.2) * sin(p.y * 1.6)) * 0.45;
  return (a + b) * (1.0 + u_bass * 0.85);
}

float mapTerrain(vec3 p) {
  float canyon = smoothstep(0.6, 3.2, abs(p.x - sin(p.z * 0.2) * 1.8));
  float h = ridge(p.xz) * canyon - 1.4;
  return p.y - h;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 1.5;
  vec3 ro = vec3(sin(t * 0.3) * 0.8, 0.8 + u_bass * 0.3, t * 3.0);
  vec3 ta = vec3(sin((t + 1.0) * 0.3) * 0.8, 0.2, ro.z + 4.0);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = normalize(cross(uu, ww));
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.3 * ww);

  float d = 0.0;
  int steps = 0;
  for (int i = 0; i < 64; i++) {
    steps = i;
    float h = mapTerrain(ro + rd * d);
    if (h < 0.005 || d > 36.0) break;
    d += h * 0.55;
  }

  vec3 p = ro + rd * d;
  float gridX = smoothstep(0.07, 0.0, abs(fract(p.x * 0.8) - 0.5));
  float gridZ = smoothstep(0.07, 0.0, abs(fract(p.z * 0.8) - 0.5));
  float wire = max(gridX, gridZ);
  float fog = exp(-0.06 * d);
  vec3 col = mix(u_secondary, u_accent, clamp(p.y * 0.4 + 0.5 + u_mid * 0.3, 0.0, 1.0));
  col = col * (0.18 + wire * (1.2 + u_treble * 0.9)) * fog;
  col += u_accent * (float(steps) / 64.0) * 0.35 * (1.0 - fog);
  fragColor = vec4(col, 1.0);
}`,

  'viz-plasma-core': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float mapCore(vec3 p, float t) {
  p.xz *= rot(t * 0.5);
  p.xy *= rot(t * 0.35);
  float disp = sin(p.x * 4.0 + t * 2.0) * sin(p.y * 4.0 - t * 1.5) * sin(p.z * 4.0 + t) * (0.16 + u_bass * 0.25);
  float core = length(p) - (0.85 + u_bass * 0.2) + disp;
  float ring1 = abs(length(p.xz) - (1.45 + u_mid * 0.25)) + abs(p.y) * 2.5 - 0.06;
  float ring2 = abs(length(p.yz) - (1.75 + u_treble * 0.25)) + abs(p.x) * 2.5 - 0.05;
  return min(core, min(ring1, ring2));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.8;
  vec3 ro = vec3(0.0, 0.0, -3.4);
  vec3 rd = normalize(vec3(uv, 1.35));

  float d = 0.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 56; i++) {
    vec3 p = ro + rd * d;
    float h = mapCore(p, t);
    float glow = 0.015 / (0.015 + abs(h));
    acc += mix(u_secondary, u_accent, 0.5 + 0.5 * sin(length(p) * 3.0 - t * 2.0)) * glow * 0.04;
    if (h < 0.002 || d > 8.0) break;
    d += max(0.02, h * 0.7);
  }
  vec3 col = acc * (0.9 + u_bass * 0.9 + u_treble * 0.5);
  fragColor = vec4(col, 1.0);
}`,

  'viz-hex-matrix': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

vec4 hexCoords(vec2 uv) {
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(uv, r) - h;
  vec2 b = mod(uv - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  float d = max(abs(gv.x), dot(abs(gv), normalize(r)));
  vec2 id = uv - gv;
  return vec4(gv.x, gv.y, d, fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 1.1;
  vec3 ro = vec3(0.0, 1.8, t * 2.2);
  vec3 rd = normalize(vec3(uv, 1.25));
  rd.yz *= mat2(cos(-0.42), sin(-0.42), -sin(-0.42), cos(-0.42));

  float d = 0.0;
  vec3 col = vec3(0.0);
  if (rd.y < -0.02) {
    float planeT = (-1.2 - ro.y) / rd.y;
    vec3 p = ro + rd * planeT;
    vec4 hc = hexCoords(p.xz * 1.1);
    float pulse = sin(hc.w * 6.28 + t * 2.5 + length(p.xz - ro.xz) * 0.4) * 0.5 + 0.5;
    float edge = smoothstep(0.42, 0.49, hc.z);
    float beat = mix(u_bass, u_treble, hc.w);
    float fog = exp(-0.045 * planeT);
    col = mix(u_secondary, u_accent, pulse * (0.6 + u_mid * 0.6)) * (0.12 + edge * (1.2 + beat * 1.8)) * fog;
  }
  fragColor = vec4(col, 1.0);
}`,

  'viz-milkdrop': `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec3 u_accent;
uniform vec3 u_secondary;

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.7;
  vec2 p = uv;
  for (int i = 0; i < 4; i++) {
    float r = length(p);
    float a = atan(p.y, p.x) + sin(r * 4.0 - t) * (0.5 + u_bass * 0.8);
    p = vec2(cos(a), sin(a)) * r;
    p = abs(p) / max(dot(p, p), 0.15) - vec2(0.85 + u_mid * 0.25, 0.75);
  }
  float wave = smoothstep(0.18, 0.0, abs(sin(length(p) * 5.0 - t * 3.0)));
  float plasma = 0.5 + 0.5 * sin(p.x * 3.0 + p.y * 3.0 + t);
  vec3 col = mix(u_secondary, u_accent, plasma) * (0.35 + wave * (1.4 + u_treble * 1.1));
  col += u_accent * smoothstep(0.4 + u_bass * 0.25, 0.0, length(uv)) * 0.55;
  fragColor = vec4(col, 1.0);
}`
};

function hexToRgbNorm(hex) {
  const clean = (hex || '#ff2a4b').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [1, 0.16, 0.29];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function shiftRgbHue(rgb, deg) {
  if (!deg) return rgb;
  const rad = (deg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const k = 1 / 3;
  const sq = Math.sqrt(k);
  const [r, g, b] = rgb;
  const nr = r * (cosA + (1 - cosA) * k) + g * (k * (1 - cosA) - sq * sinA) + b * (k * (1 - cosA) + sq * sinA);
  const ng = r * (k * (1 - cosA) + sq * sinA) + g * (cosA + (1 - cosA) * k) + b * (k * (1 - cosA) - sq * sinA);
  const nb = r * (k * (1 - cosA) - sq * sinA) + g * (k * (1 - cosA) + sq * sinA) + b * (cosA + (1 - cosA) * k);
  return [Math.max(0, Math.min(1, nr)), Math.max(0, Math.min(1, ng)), Math.max(0, Math.min(1, nb))];
}

function rgbNormToHex([r, g, b]) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

const DEFAULT_VIZ_MODE_CONFIG = {
  sensitivity: 1.0,
  speed: 1.0,
  trailFade: 0.25,
  brightness: 1.0,
  hueShift: 0,
  bassGain: 1.0,
  midGain: 1.0,
  trebleGain: 1.0,
  colorSource: 'theme',
  color1: '#ff2a4b',
  color2: '#7c3aed'
};

export class Visualizer {
  constructor(canvas2d, canvasGl, audioEngine) {
    this.canvas = canvas2d;
    this.ctx = canvas2d ? canvas2d.getContext('2d') : null;
    this.canvasGl = canvasGl;
    this.gl = null;
    this.currentGlMode = null;
    this.currentGlProg = null;
    this.glBuffer = null;

    this.audio = audioEngine;
    this.mode = 'viz-ray-equalizer';
    this.phase = 0;
    this.perModeConfig = this.loadPerModeConfig();
    this.activeCfg = this.getModeConfig(this.mode);
    this.cachedThemeColors = null;
    this.cachedThemeAt = 0;
    this.albumColors = null;
    this.customPlugins = new Map();
    this.peaks = new Float32Array(64);
    this.timeData = new Uint8Array(1024);

    this.particles = Array.from({ length: 320 }, () => ({
      x: (Math.random() - 0.5) * 2.4,
      y: (Math.random() - 0.5) * 2.4,
      z: Math.random(),
      size: 1.0 + Math.random() * 2.4
    }));
  }

  loadPerModeConfig() {
    try {
      const raw = localStorage.getItem('gobify-viz-per-mode-cfg');
      if (raw) return JSON.parse(raw) || {};
    } catch {
      // ignore
    }
    return {};
  }

  savePerModeConfig() {
    try {
      localStorage.setItem('gobify-viz-per-mode-cfg', JSON.stringify(this.perModeConfig));
    } catch {
      // ignore
    }
  }

  getModeConfig(mode = this.mode) {
    return { ...DEFAULT_VIZ_MODE_CONFIG, ...(this.perModeConfig[mode] || {}) };
  }

  updateModeConfig(patch, mode = this.mode) {
    this.perModeConfig[mode] = { ...this.getModeConfig(mode), ...patch };
    if (mode === this.mode) this.activeCfg = this.perModeConfig[mode];
    this.savePerModeConfig();
  }

  resetModeConfig(mode = this.mode) {
    this.perModeConfig[mode] = { ...DEFAULT_VIZ_MODE_CONFIG };
    if (mode === this.mode) this.activeCfg = this.perModeConfig[mode];
    this.savePerModeConfig();
    return this.getModeConfig(mode);
  }

  setAlbumColors(colors) {
    this.albumColors = colors || null;
  }

  isShaderMode(mode = this.mode) {
    return Boolean(SHADERS[mode]);
  }

  release() {
    if (this.gl) {
      if (this.currentGlProg?.prog) this.gl.deleteProgram(this.currentGlProg.prog);
      if (this.glBuffer) this.gl.deleteBuffer(this.glBuffer);
    }
    this.currentGlProg = null;
    this.currentGlMode = null;
    this.glBuffer = null;
    this.gl = null;
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
    if (this.canvasGl) {
      this.canvasGl.width = 0;
      this.canvasGl.height = 0;
    }
  }

  initGlIfNeeded() {
    if (this.gl || !this.canvasGl) return;
    const gl = this.canvasGl.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) return;
    this.gl = gl;

    const verts = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.glBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  }

  getShaderProgram(mode) {
    if (!this.gl) this.initGlIfNeeded();
    if (!this.gl) return null;
    if (this.currentGlMode === mode && this.currentGlProg) return this.currentGlProg;

    const gl = this.gl;
    if (this.currentGlProg?.prog) {
      gl.deleteProgram(this.currentGlProg.prog);
      this.currentGlProg = null;
      this.currentGlMode = null;
    }
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, SHADERS[mode]);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.currentGlMode = mode;
    this.currentGlProg = {
      prog,
      aPos: gl.getAttribLocation(prog, 'a_pos'),
      uRes: gl.getUniformLocation(prog, 'u_res'),
      uTime: gl.getUniformLocation(prog, 'u_time'),
      uBass: gl.getUniformLocation(prog, 'u_bass'),
      uMid: gl.getUniformLocation(prog, 'u_mid'),
      uTreble: gl.getUniformLocation(prog, 'u_treble'),
      uAccent: gl.getUniformLocation(prog, 'u_accent'),
      uSecondary: gl.getUniformLocation(prog, 'u_secondary')
    };
    return this.currentGlProg;
  }

  async loadCustomVisualizers() {
    try {
      const list = await window.gobifyAPI.visualizers.listCustom();
      for (const item of list) {
        const mod = await import(item.url);
        const plugin = mod.default || mod;
        if (plugin && plugin.id && typeof plugin.draw === 'function') {
          this.customPlugins.set(plugin.id, plugin);
        }
      }
      return [...this.customPlugins.values()].map((p) => ({ id: p.id, name: `${p.name || p.id} (Custom)` }));
    } catch {
      return [];
    }
  }

  setMode(mode) {
    this.mode = mode;
    this.activeCfg = this.getModeConfig(mode);
    const useGl = this.isShaderMode(mode);
    if (this.canvas) this.canvas.style.display = useGl ? 'none' : 'block';
    if (this.canvasGl) this.canvasGl.style.display = useGl ? 'block' : 'none';
    this.resize();
  }

  setOptions(patch = {}) {
    this.updateModeConfig(patch);
  }

  resize() {
    const target = this.isShaderMode() ? this.canvasGl : this.canvas;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const dpr = this.isShaderMode() ? Math.min(window.devicePixelRatio || 1, 0.7) : Math.min(window.devicePixelRatio || 1, 1.25);
      target.width = rect.width * dpr;
      target.height = rect.height * dpr;
    }
  }

  getActiveColors(cfg) {
    let c1, c2;
    if (cfg.colorSource === 'album' && this.albumColors?.c1) {
      c1 = this.albumColors.c1;
      c2 = this.albumColors.c2 || c1;
    } else if (cfg.colorSource === 'custom') {
      c1 = hexToRgbNorm(cfg.color1 || '#ff2a4b');
      c2 = hexToRgbNorm(cfg.color2 || '#7c3aed');
    } else {
      const now = performance.now();
      if (!this.cachedThemeColors || now - this.cachedThemeAt > 1000) {
        const style = getComputedStyle(document.documentElement);
        this.cachedThemeColors = [
          hexToRgbNorm(style.getPropertyValue('--accent').trim() || '#ff2a4b'),
          hexToRgbNorm(style.getPropertyValue('--accent-secondary').trim() || '#7c3aed')
        ];
        this.cachedThemeAt = now;
      }
      c1 = this.cachedThemeColors[0];
      c2 = this.cachedThemeColors[1];
    }
    const hue = cfg.hueShift || 0;
    const sc1 = shiftRgbHue(c1, hue);
    const sc2 = shiftRgbHue(c2, hue);
    const bright = cfg.brightness ?? 1.0;
    const applyB = ([r, g, b]) => [Math.min(1.6, r * bright), Math.min(1.6, g * bright), Math.min(1.6, b * bright)];
    return {
      aRgb: applyB(sc1),
      sRgb: applyB(sc2),
      accent: rgbNormToHex(sc1),
      secondary: rgbNormToHex(sc2)
    };
  }

  draw(sample) {
    const useGl = this.isShaderMode();
    const activeCanvas = useGl ? this.canvasGl : this.canvas;
    if (!activeCanvas || activeCanvas.offsetParent === null) return;
    if (activeCanvas.width === 0) this.resize();

    const cfg = this.activeCfg || this.getModeConfig();
    this.sensitivity = cfg.sensitivity;
    this.speed = cfg.speed;
    this.trailFade = cfg.trailFade;

    const { freqData, energy } = sample || this.audio.sampleAudio();
    const sEnergy = {
      bass: Math.min(1.8, energy.bass * cfg.sensitivity * (cfg.bassGain ?? 1.0)),
      mid: Math.min(1.8, energy.mid * cfg.sensitivity * (cfg.midGain ?? 1.0)),
      treble: Math.min(1.8, energy.treble * cfg.sensitivity * (cfg.trebleGain ?? 1.0))
    };

    const { aRgb, sRgb, accent, secondary } = this.getActiveColors(cfg);
    this.phase += (0.016 + sEnergy.bass * 0.025) * cfg.speed;

    if (useGl) {
      this.drawGlShader(sEnergy, aRgb, sRgb);
      return;
    }

    const { width: w, height: h } = this.canvas;
    const ctx = this.ctx;
    ctx.fillStyle = `rgba(0, 0, 0, ${cfg.trailFade})`;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = Math.max(0.2, Math.min(1.0, cfg.brightness));

    const custom = this.customPlugins.get(this.mode);
    if (custom) {
      custom.draw(ctx, w, h, freqData, sEnergy, { accent, secondary });
      ctx.restore();
      return;
    }

    if (this.mode === 'monstercat') this.drawRadialPulse(ctx, w, h, freqData, sEnergy, accent, secondary);
    else if (this.mode === 'oscilloscope-pro') this.drawOscilloscope(ctx, w, h, sEnergy, accent, secondary);
    else if (this.mode === 'particles-3d') this.drawParticles(ctx, w, h, sEnergy, accent, secondary);
    else this.drawSpectrum(ctx, w, h, freqData, accent, secondary);
    ctx.restore();
  }

  drawGlShader(energy, aRgb, sRgb) {
    const entry = this.getShaderProgram(this.mode);
    if (!entry || !this.gl) return;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvasGl.width, this.canvasGl.height);
    gl.useProgram(entry.prog);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.glBuffer);
    gl.enableVertexAttribArray(entry.aPos);
    gl.vertexAttribPointer(entry.aPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform2f(entry.uRes, this.canvasGl.width, this.canvasGl.height);
    gl.uniform1f(entry.uTime, this.phase);
    gl.uniform1f(entry.uBass, energy.bass);
    gl.uniform1f(entry.uMid, energy.mid);
    gl.uniform1f(entry.uTreble, energy.treble);
    gl.uniform3f(entry.uAccent, aRgb[0], aRgb[1], aRgb[2]);
    gl.uniform3f(entry.uSecondary, sRgb[0], sRgb[1], sRgb[2]);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  drawSpectrum(ctx, w, h, freq, accent, secondary) {
    const bars = 64;
    const barW = w / bars;
    const grad = ctx.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, accent);
    grad.addColorStop(1, secondary);

    const bassG = this.activeCfg?.bassGain ?? 1.0;
    const midG = this.activeCfg?.midGain ?? 1.0;
    const trebG = this.activeCfg?.trebleGain ?? 1.0;
    for (let i = 0; i < bars; i++) {
      const bandGain = i < 16 ? bassG : i < 42 ? midG : trebG;
      const val = freq ? Math.min(1, (freq[i * 3] / 255) * this.sensitivity * bandGain) : 0.04;
      const barH = Math.max(4, val * h * 0.82);
      if (barH > this.peaks[i]) this.peaks[i] = barH;
      else this.peaks[i] = Math.max(4, this.peaks[i] - 2.2);

      ctx.fillStyle = grad;
      ctx.fillRect(i * barW + 2, h - barH, barW - 4, barH);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(i * barW + 2, h - this.peaks[i] - 3, barW - 4, 2);
    }
  }

  drawRadialPulse(ctx, w, h, freq, energy, accent, secondary) {
    const cx = w / 2;
    const cy = h / 2;
    const bars = 96;
    const baseR = Math.min(w, h) * (0.2 + energy.bass * 0.09);

    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < bars; i++) {
      const angle = (i / bars) * Math.PI * 2 + this.phase * 0.25;
      const val = freq ? Math.min(1, (freq[(i * 2) % 240] / 255) * this.sensitivity) : 0.08;
      const len = 8 + val * (Math.min(w, h) * 0.24);
      ctx.strokeStyle = i % 2 === 0 ? accent : secondary;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * baseR, Math.sin(angle) * baseR);
      ctx.lineTo(Math.cos(angle) * (baseR + len), Math.sin(angle) * (baseR + len));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.88, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  drawOscilloscope(ctx, w, h, energy, accent, secondary) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += w / 8) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y < h; y += h / 6) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    if (this.audio.analyser) {
      this.audio.analyser.getByteTimeDomainData(this.timeData);
    }

    ctx.save();
    ctx.shadowBlur = 16;
    ctx.shadowColor = accent;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    const len = this.timeData.length;
    for (let i = 0; i < len; i++) {
      const x = (i / (len - 1)) * w;
      const v = (this.timeData[i] - 128) / 128;
      const y = h / 2 + v * (h * 0.42 * this.sensitivity);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.shadowColor = secondary;
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < len; i += 2) {
      const x = (i / (len - 1)) * w;
      const v = (this.timeData[i] - 128) / 128;
      const y = h / 2 - v * (h * 0.25 * (0.7 + energy.mid));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawParticles(ctx, w, h, energy, accent, secondary) {
    const cx = w / 2;
    const cy = h / 2;
    const speed = (0.008 + energy.bass * 0.035) * this.speed;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const pz = p.z;
      p.z -= speed;
      if (p.z <= 0.02) {
        p.x = (Math.random() - 0.5) * 2.4;
        p.y = (Math.random() - 0.5) * 2.4;
        p.z = 1;
        continue;
      }
      const x1 = cx + (p.x / pz) * (w * 0.36);
      const y1 = cy + (p.y / pz) * (h * 0.36);
      const x2 = cx + (p.x / p.z) * (w * 0.36);
      const y2 = cy + (p.y / p.z) * (h * 0.36);

      ctx.strokeStyle = i % 2 === 0 ? accent : secondary;
      ctx.lineWidth = Math.max(1, (1 - p.z) * p.size * (1.2 + energy.mid * 1.5));
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }
}
