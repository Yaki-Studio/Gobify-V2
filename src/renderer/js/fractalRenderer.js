export const NP_FRACTAL_SHADERS = [
  { id: 'menger', name: 'Menger Sponge Flythrough' },
  { id: 'britneys-spaceship', name: "Britney's Spaceship (Kali)" },
  { id: 'ancient-temple', name: 'Ancient Temple (Kali)' },
  { id: 'abstract-corridor', name: 'Abstract Corridor (Nimitz)' },
  { id: 'folded-tunnel', name: 'Folded Cyber Tunnel' },
  { id: 'kali-flythrough', name: 'Kali Fractal Flythrough' },
  { id: 'torus-corridor', name: 'Infinite Torus Tunnel' },
  { id: 'apollonian', name: 'Apollonian Tunnel' },
  { id: 'gyroid-sdf', name: 'Gyroid SDF Tunnel' },
  { id: 'hyperbolic-julia', name: 'Hyperbolic Julia (FF5591)' },
  { id: 'tree-tower', name: 'Fractal Tree & Tower' },
  { id: 'mandelbulb', name: 'Mandelbulb 3D' },
  { id: 'kaleido-ifs', name: 'Kaleidoscopic IFS' },
  { id: 'off', name: 'OLED Black (Off)' }
];

const SHADER_DEFAULT_COLORS = {
  menger: { hex1: '#ff2a2a', hex2: '#ff7b00' },
  'britneys-spaceship': { hex1: '#ffd27d', hex2: '#4ea8de' },
  'ancient-temple': { hex1: '#f5c26b', hex2: '#8ecae6' },
  'abstract-corridor': { hex1: '#cbd5e1', hex2: '#38bdf8' },
  'folded-tunnel': { hex1: '#00f5d4', hex2: '#9b5de5' },
  'kali-flythrough': { hex1: '#f72585', hex2: '#4cc9f0' },
  'torus-corridor': { hex1: '#3a86ff', hex2: '#ff006e' },
  apollonian: { hex1: '#e0fbfc', hex2: '#3d5a80' },
  'gyroid-sdf': { hex1: '#06d6a0', hex2: '#118ab2' },
  'hyperbolic-julia': { hex1: '#ff9f1c', hex2: '#2ec4b6' },
  'tree-tower': { hex1: '#80ed99', hex2: '#38b000' },
  mandelbulb: { hex1: '#ff4d6d', hex2: '#7209b7' },
  'kaleido-ifs': { hex1: '#f72585', hex2: '#4361ee' }
};

const DEFAULT_SHADER_CONFIG = {
  reactivity: 1.0,
  speed: 1.0,
  scale: 1.0,
  brightness: 0.78,
  colorSource: 'album',
  colorFractals: true,
  colorBars: true,
  color1: '#ff2a2a',
  color2: '#3b82f6'
};

const VERT_SRC = `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SHADERS = {
  'hyperbolic-julia': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float deHyperbolic(vec3 pos, float scaleVal, vec3 juliaC) {
  vec3 z = pos;
  float dr = 1.0;
  float signFactor = scaleVal < 0.0 ? 0.95 : 1.0;
  float de = 1e20;
  for (int i = 0; i < 10; i++) {
    float sx = sin(z.x), cx = cos(z.x);
    float sz = sin(z.z), cz = cos(z.z);
    float shy = sinh(clamp(z.y, -4.0, 4.0));
    float chy = cosh(clamp(z.y, -4.0, 4.0));
    z = vec3(sx * chy, cx * cz * shy, sz * chy) * scaleVal + juliaC;
    float stretch = max(0.9, 0.75 * sqrt(chy * chy + shy * shy));
    dr = abs(scaleVal) * signFactor * stretch * dr;
    de = min(de, 2.0 / max(dr, 1e-5));
  }
  return -0.3 * de;
}

vec3 calcNormalHJ(vec3 p, float scaleVal, vec3 juliaC) {
  vec2 e = vec2(0.0005, -0.0005);
  return normalize(
    e.xyy * deHyperbolic(p + e.xyy, scaleVal, juliaC) +
    e.yyx * deHyperbolic(p + e.yyx, scaleVal, juliaC) +
    e.yxy * deHyperbolic(p + e.yxy, scaleVal, juliaC) +
    e.xxx * deHyperbolic(p + e.xxx, scaleVal, juliaC)
  );
}

void main() {
  float t = u_time;
  float scaleVal = (0.63 * u_scale) + sin(t * 0.5) * 0.11 + u_bass * 0.08;
  vec3 juliaC = vec3(
    -1.0 + sin(t * 0.23) * 0.12 * (0.5 + u_mid),
    1.0 + cos(t * 0.31) * 0.12,
    1.0 + sin(t * 0.4) * 0.2 + u_treble * 0.15
  );

  vec3 qCamera = vec3(sin(t * 0.3) * 0.1, sin(t * 0.35) * 0.1, -3.0 + sin(t * 0.4) * 0.1 + u_bass * 0.22);
  vec3 qAim = vec3(-0.0226 + sin(t * 0.1) * 1.5, 5.0 + sin(t * 0.15) * 1.5, -0.1 + sin(t * 0.2) * 1.5);
  vec3 viewVector = normalize(qCamera - qAim);
  vec3 sideVector = normalize(cross(vec3(0.0, 1.0, 0.0), viewVector));
  vec3 topVector = cross(viewVector, sideVector);

  vec2 vPos = (gl_FragCoord.xy - u_res * 0.5) / u_res.y;
  vec3 rd = normalize(viewVector + vPos.x * sideVector + vPos.y * topVector);

  vec3 p = qCamera;
  float depth = 0.01;
  int iter = 0;
  for (int i = 0; i < 80; i++) {
    float dist = deHyperbolic(p, scaleVal, juliaC);
    if (abs(dist) < 0.0008 || depth > 6.0) break;
    iter++;
    depth += dist;
    p += rd * dist;
  }

  vec3 col = vec3(0.008, 0.008, 0.014);
  if (depth < 6.0) {
    vec3 n = calcNormalHJ(p, scaleVal, juliaC);
    vec3 lightPos = vec3(1.0, -1.0, 1.0);
    vec3 L = normalize(lightPos - p);
    float dotLN = max(dot(L, n), 0.0);
    vec3 V = normalize(qCamera - p);
    vec3 R = normalize(reflect(-L, n));
    float spec = pow(max(dot(R, V), 0.0), 8.0);
    vec3 lightCol = mix(u_secondary, u_accent, 0.5 + 0.5 * sin(t * 0.5 + float(iter) * 0.12));

    float shade = clamp(0.1 + (1.0 - sqrt(float(iter) * 0.02)), 0.0, 1.0);
    col = vec3(shade * 0.45) + lightCol * (1.35 * dotLN + 0.55 * spec + u_bass * 0.25);
  }
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  apollonian: `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float fractalApollonian(vec3 p) {
  float w = 1.5;
  p -= 1.5;
  for (int i = 0; i < 5; i++) {
    p = sin(p);
    float l = (3.1 / max(dot(p, p), 1e-4)) * (0.92 + 0.12 * u_scale);
    p *= l;
    w *= l;
  }
  return length(p) / max(w, 1e-4);
}

void main() {
  float t = u_time;
  vec2 uv = (gl_FragCoord.xy - u_res * 0.5) / u_res.y;
  uv += vec2(cos(t * 0.3) * 0.2, sin(t * 0.2) * 0.15);

  float dither = 0.2 * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float d = dither;
  float acc = 0.0;
  float f = 0.0;
  float s = 0.0;
  bool hit = false;

  for (int i = 0; i < 72; i++) {
    vec3 p = vec3(uv * d, d + t);
    float a = 0.02 * t + p.z * 0.2;
    float ca = cos(a), sa = sin(a);
    p.xy = mat2(ca, -sa, sa, ca) * p.xy;
    s = max(1.5 - length(p.xy), sin(p.x + p.y));
    float n = 16.0;
    for (int j = 0; j < 4; j++) {
      s += abs(dot(cos(p * n), vec3(1.0))) / n;
      n *= 1.41;
    }
    f = fractalApollonian(p);
    float stepD = 0.001 + abs(min(f, s)) * 0.8;
    d += stepD;
    hit = f <= s;
    acc += 1.0 / max(stepD, 1e-4);
  }

  float raw = acc / (1.8e5 * pow(max(0.02, (0.5 + 0.1 * cos(t)) * dot(uv, uv)), 0.6));
  float val = tanh(raw * (0.9 + u_bass * 0.9));
  vec3 col = mix(u_secondary, u_accent, clamp(val * 1.1 + u_mid * 0.3, 0.0, 1.0)) * val;
  if (hit) col += u_accent * (0.08 + u_treble * 0.25);
  fragColor = vec4(col * u_brightness * 1.2, 1.0);
}`,

  'tree-tower': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rotate2D(float r) {
  float c = cos(r), s = sin(r);
  return mat2(c, s, -s, c);
}

void main() {
  vec3 pos = vec3(0.0, 0.5, -1.2 / max(0.4, u_scale));
  vec3 outColor = vec3(0.0);
  float dist = 0.0;
  vec3 rd = normalize(vec3((gl_FragCoord.xy * 2.0 - u_res) / u_res.y, 1.7));

  for (int i = 0; i < 72; i++) {
    pos += rd * dist;
    vec3 treePos = pos;
    treePos.xz *= rotate2D(u_time / 8.0);
    vec3 towerPos = treePos / 5.0;
    towerPos.y += 3.38;

    float treeScaleAcc = 5.0;
    float towerScaleAcc = 0.7;
    float treeScale = 1.0;
    float towerScale = 1.0;
    dist = 1e9;

    for (int j = 0; j < 11; j++) {
      treeScale = max(dot(treePos, treePos), 1e-4);
      treeScaleAcc /= treeScale;
      treePos /= treeScale + 0.01;
      treePos.y = 1.73 - treePos.y;

      float fakeWind = sin(u_time + pos.x + pos.y + pos.z + treeScale + sin(towerScale * towerPos.y + u_time * 2.0)) * (0.05 + u_bass * 0.04);
      treePos.xz = abs(treePos.xz * rotate2D(1.0 + fakeWind)) - 0.6;

      towerScale = min(dot(towerPos, towerPos), 0.5) + 0.03;
      towerScaleAcc /= towerScale;
      towerPos = abs(towerPos) / towerScale - 0.35;
      towerPos.y -= 4.0;

      dist = min(dist, max(length(treePos.xz) - 0.02 / treeScale, treePos.y) / max(treeScaleAcc, 1e-4));
    }

    dist = min(dist, (towerPos.x + towerPos.z) / max(towerScaleAcc, 1e-4));
    vec3 pal = sin(vec3(2.0, 4.0, 5.0) - log(max(towerScaleAcc * treeScaleAcc, 1e-4)) * 0.2);
    vec3 tint = mix(u_secondary, u_accent, 0.5 + 0.5 * pal.x);
    outColor += 0.012 / exp(clamp(dist * 5000.0 + pal / max(towerScaleAcc * treeScaleAcc, 1e-4) * 0.3, -10.0, 40.0)) * (0.55 + 0.7 * tint);
  }

  outColor *= (0.9 + u_bass * 0.8 + u_treble * 0.4) * u_brightness;
  fragColor = vec4(clamp(outColor, 0.0, 1.5), 1.0);
}`,

  mandelbulb: `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

vec2 mandelbulbDE(vec3 pos, float power) {
  vec3 z = pos;
  float dr = 1.0;
  float r = 0.0;
  float trap = 1e9;
  for (int i = 0; i < 8; i++) {
    r = length(z);
    if (r > 2.2) break;
    trap = min(trap, r);
    float theta = acos(clamp(z.z / max(r, 1e-5), -1.0, 1.0));
    float phi = atan(z.y, z.x);
    dr = pow(r, power - 1.0) * power * dr + 1.0;
    float zr = pow(r, power);
    theta *= power;
    phi *= power;
    z = zr * vec3(sin(theta) * cos(phi), sin(phi) * sin(theta), cos(theta)) + pos;
  }
  return vec2(0.5 * log(max(r, 1e-5)) * r / max(dr, 1e-5), trap);
}

vec3 calcNormal(vec3 p, float power) {
  vec2 e = vec2(0.0025, 0.0);
  return normalize(vec3(
    mandelbulbDE(p + e.xyy, power).x - mandelbulbDE(p - e.xyy, power).x,
    mandelbulbDE(p + e.yxy, power).x - mandelbulbDE(p - e.yxy, power).x,
    mandelbulbDE(p + e.yyx, power).x - mandelbulbDE(p - e.yyx, power).x
  ));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.22;
  float power = (7.5 * u_scale) + sin(t * 0.7) * 0.8 + u_bass * 1.4;

  vec3 ro = vec3(0.0, 0.0, -2.55 + u_bass * 0.25);
  vec3 rd = normalize(vec3(uv, 1.45));
  ro.xz *= rot(t * 0.65);
  rd.xz *= rot(t * 0.65);
  ro.yz *= rot(sin(t * 0.4) * 0.45);
  rd.yz *= rot(sin(t * 0.4) * 0.45);

  float d = 0.0;
  float trap = 0.0;
  bool hit = false;
  int steps = 0;
  for (int i = 0; i < 64; i++) {
    steps = i;
    vec3 p = ro + rd * d;
    vec2 res = mandelbulbDE(p, power);
    if (res.x < 0.002) {
      trap = res.y;
      hit = true;
      break;
    }
    if (d > 5.0) break;
    d += res.x * 0.85;
  }

  vec3 col = vec3(0.01, 0.01, 0.018);
  float glow = float(steps) / 64.0;
  if (hit) {
    vec3 p = ro + rd * d;
    vec3 n = calcNormal(p, power);
    vec3 l = normalize(vec3(0.8, 0.9, -0.6));
    float diff = max(dot(n, l), 0.0);
    float spec = pow(max(dot(reflect(-l, n), -rd), 0.0), 18.0);
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    vec3 base = mix(u_secondary, u_accent, clamp(trap * 1.4, 0.0, 1.0));
    col = base * (0.18 + diff * 0.9) + u_accent * fres * (0.6 + u_treble * 0.7) + vec3(1.0) * spec * 0.35;
    col *= 1.0 - glow * 0.45;
  } else {
    col += mix(u_secondary, u_accent, 0.5) * pow(glow, 1.8) * (0.55 + u_bass * 0.8);
  }
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  menger: `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float mengerDE(vec3 p) {
  p = mod(p * u_scale + 1.5, 3.0) - 1.5;
  float d = sdBox(p, vec3(1.0));
  float s = 1.0;
  for (int m = 0; m < 4; m++) {
    vec3 a = mod(p * s, 2.0) - 1.0;
    s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    float da = max(r.x, r.y);
    float db = max(r.y, r.z);
    float dc = max(r.z, r.x);
    float c = (min(da, min(db, dc)) - 1.0) / s;
    d = max(d, c);
  }
  return d / max(u_scale, 0.4);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.38;
  vec3 ro = vec3(0.0, 0.0, t * 1.4);
  vec3 rd = normalize(vec3(uv, 1.25));
  rd.xy *= rot(t * 0.25);
  rd.xz *= rot(sin(t * 0.3) * 0.35);

  float d = 0.0;
  int steps = 0;
  for (int i = 0; i < 64; i++) {
    steps = i;
    float h = mengerDE(ro + rd * d);
    if (h < 0.002 || d > 14.0) break;
    d += h * 0.9;
  }

  float fog = exp(-0.16 * d);
  float edge = float(steps) / 64.0;
  vec3 col = mix(u_secondary, u_accent, clamp(edge * 1.5, 0.0, 1.0));
  col = col * edge * (1.2 + u_bass * 1.1 + u_treble * 0.5) * fog;
  col += u_accent * pow(edge, 2.6) * (0.35 + u_mid * 0.6);
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  'kaleido-ifs': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

vec2 kaleidoDE(vec3 p, float t) {
  float scale = (1.85 * clamp(u_scale, 0.7, 1.4)) + u_bass * 0.14;
  float trap = 1e9;
  vec3 offset = vec3(1.0, 0.95 + sin(t * 0.4) * 0.12, 0.9);
  for (int i = 0; i < 10; i++) {
    p = abs(p);
    if (p.x < p.y) p.xy = p.yx;
    if (p.x < p.z) p.xz = p.zx;
    if (p.y < p.z) p.yz = p.zy;
    p.xz *= rot(0.18 * sin(t * 0.5));
    p = p * scale - offset * (scale - 1.0);
    trap = min(trap, length(p));
  }
  return vec2((length(p) - 0.5) * pow(scale, -10.0), trap);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.3;
  vec3 ro = vec3(0.0, 0.0, -2.4 + sin(t * 0.5) * 0.25);
  vec3 rd = normalize(vec3(uv, 1.35));
  ro.xz *= rot(t * 0.5);
  rd.xz *= rot(t * 0.5);
  ro.yz *= rot(t * 0.3);
  rd.yz *= rot(t * 0.3);

  float d = 0.0;
  float trap = 0.0;
  int steps = 0;
  for (int i = 0; i < 60; i++) {
    steps = i;
    vec2 res = kaleidoDE(ro + rd * d, t);
    trap = res.y;
    if (res.x < 0.002 || d > 6.0) break;
    d += res.x * 0.85;
  }

  float glow = float(steps) / 60.0;
  vec3 col = mix(u_secondary, u_accent, fract(trap * 0.65 + t * 0.1));
  col = col * (0.25 + glow * (1.25 + u_bass * 0.9)) * exp(-0.22 * d);
  col += vec3(0.95) * pow(glow, 3.2) * (0.3 + u_treble * 0.6);
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  'gyroid-sdf': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float gyroidDE(vec3 p, float t) {
  p.xy *= rot(p.z * 0.14);
  float f = 1.4 * u_scale;
  float g1 = abs(dot(sin(p * f), cos(p.yzx * f))) - (0.08 + u_bass * 0.07);
  float g2 = abs(dot(sin(p * f * 2.0 + t * 0.5), cos(p.zxy * f * 2.0))) - 0.04;
  return min(g1 * 0.55, g2 * 0.35 + 0.02);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.45;
  vec3 ro = vec3(0.0, 0.0, t * 1.6);
  vec3 rd = normalize(vec3(uv, 1.2));
  rd.xy *= rot(sin(t * 0.3) * 0.25);

  float d = 0.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 56; i++) {
    vec3 p = ro + rd * d;
    float h = gyroidDE(p, t);
    float glow = 0.012 / (0.015 + abs(h));
    acc += mix(u_secondary, u_accent, 0.5 + 0.5 * sin(p.z * 0.6 + t)) * glow * 0.035;
    if (h < 0.002 || d > 12.0) break;
    d += max(0.02, h * 0.75);
  }

  vec3 col = acc * (0.85 + u_bass * 0.7 + u_mid * 0.4) * exp(-0.1 * d);
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  'folded-tunnel': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float mapTunnel(vec3 p) {
  p.xy *= rot(p.z * 0.08 * u_scale);
  vec3 q = p;
  q.xy = mod(q.xy + 2.0, 4.0) - 2.0;
  q.z = mod(q.z + 2.5, 5.0) - 2.5;
  float amp = 1.0;
  for (int i = 0; i < 4; i++) {
    q = abs(q) - vec3(0.5, 0.5, 1.0);
    q.xz *= rot(0.5 + u_bass * 0.08);
    q.xy *= rot(0.3);
    q *= 1.38 * clamp(u_scale, 0.8, 1.25);
    amp *= 1.38 * clamp(u_scale, 0.8, 1.25);
    q.z -= 1.45;
  }
  float outerTunnel = 3.2 - length(p.xy);
  float fractalShape = length(q) / max(amp, 1e-4);
  return min(outerTunnel, fractalShape + 0.08);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 1.4;
  vec3 ro = vec3(sin(t * 0.35) * 0.65, cos(t * 0.25) * 0.65, t * 1.6);
  vec3 ta = vec3(0.0, 0.0, ro.z + 2.5);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = normalize(cross(uu, ww));
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.25 * ww);

  float d = 0.0;
  int steps = 0;
  for (int i = 0; i < 64; i++) {
    steps = i;
    float h = mapTunnel(ro + rd * d);
    if (abs(h) < 0.003 || d > 28.0) break;
    d += h * 0.85;
  }

  float edge = float(steps) / 64.0;
  float fog = exp(-0.075 * d);
  vec3 col = mix(u_secondary, u_accent, clamp(edge * 1.5 + sin(d * 0.2) * 0.25, 0.0, 1.0));
  col = col * (0.25 + edge * (1.35 + u_bass * 0.9 + u_treble * 0.4)) * fog;
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  'kali-flythrough': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float mapKali(vec3 p) {
  p.xy *= rot(p.z * 0.12);
  p.z = mod(p.z, 4.0) - 2.0;
  float scale = 1.0;
  for (int i = 0; i < 6; i++) {
    p = abs(p) / clamp(dot(p, p), 0.16, 1.0) - vec3(1.45 * clamp(u_scale, 0.75, 1.25), 0.52, 1.2 + u_bass * 0.08);
    scale *= max(dot(p, p), 1e-4);
  }
  return length(p.xy) * scale / 380.0;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.55;
  vec3 ro = vec3(sin(t * 0.4) * 0.4, cos(t * 0.3) * 0.4, t * 1.8);
  vec3 rd = normalize(vec3(uv, 1.25));
  rd.xy *= rot(sin(t * 0.2) * 0.4);

  float d = 0.0;
  int steps = 0;
  for (int i = 0; i < 64; i++) {
    steps = i;
    float h = mapKali(ro + rd * d);
    if (abs(h) < 0.0025 || d > 18.0) break;
    d += max(0.004, h * 0.85);
  }

  float glow = float(steps) / 64.0;
  float fog = exp(-0.12 * d);
  vec3 col = mix(u_secondary, u_accent, clamp(glow * 1.4 + u_mid * 0.25, 0.0, 1.0));
  col = col * (0.2 + glow * (1.4 + u_bass * 0.9 + u_treble * 0.5)) * fog;
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  'torus-corridor': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xy) - t.x, p.z);
  return length(q) - t.y;
}

float mapCorridor(vec3 p, float t) {
  p.xy *= rot(p.z * 0.12 + sin(t * 0.3) * 0.2);
  p.x += sin(p.z * 0.35) * 0.45;
  p.y += cos(p.z * 0.3) * 0.45;
  vec3 q = p;
  q.z = mod(q.z + 1.0, 2.0) - 1.0;
  float ring = sdTorus(q, vec2(1.25 / max(0.5, u_scale), 0.08 + u_bass * 0.06));
  float rails = length(abs(q.xy) - vec2(1.05)) - 0.06;
  return min(ring, rails);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 1.1;
  vec3 ro = vec3(0.0, 0.0, t * 2.2);
  vec3 rd = normalize(vec3(uv, 1.2));
  rd.xy *= rot(t * 0.15);

  float d = 0.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 56; i++) {
    vec3 p = ro + rd * d;
    float h = mapCorridor(p, t);
    float glow = 0.014 / (0.015 + abs(h));
    acc += mix(u_secondary, u_accent, 0.5 + 0.5 * sin(p.z * 0.8 + t)) * glow * 0.032;
    if (h < 0.002 || d > 20.0) break;
    d += max(0.02, h * 0.8);
  }

  vec3 col = acc * (0.9 + u_bass * 0.8 + u_treble * 0.4) * exp(-0.08 * d);
  fragColor = vec4(col * u_brightness, 1.0);
}`,

  'britneys-spaceship': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float det = 0.0;
const float detail = 0.00008;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

vec3 procTex(vec2 uv) {
  vec2 g = abs(fract(uv * 8.0) - 0.5);
  float line = smoothstep(0.08, 0.02, min(g.x, g.y));
  float n = fract(sin(dot(floor(uv * 8.0), vec2(12.9898, 78.233))) * 43758.5453);
  return mix(u_secondary, u_accent, n) * (0.35 + line * 0.85);
}

vec4 formula(vec4 p) {
  p.xz = abs(p.xz + 1.0) - abs(p.xz - 1.0) - p.xz;
  p = p * (2.0 * clamp(u_scale, 0.85, 1.15)) / clamp(dot(p.xyz, p.xyz), 0.15, 1.0) - vec4(0.5, 0.5, 0.8, 0.0);
  p.xy *= rot(0.5);
  return p;
}

float screenShape(vec3 p) {
  float d1 = length(p.yz - vec2(0.25, 0.0)) - 0.5;
  float d2 = length(p.yz - vec2(0.25, 2.0)) - 0.5;
  return min(max(d1, abs(p.x - 0.3) - 0.01), max(d2, abs(p.x + 2.3) - 0.01));
}

vec2 de(vec3 pos) {
  float hid = 0.0;
  vec3 tpos = pos;
  tpos.z = abs(2.0 - mod(tpos.z, 4.0));
  vec4 p = vec4(tpos, 1.5);
  for (int i = 0; i < 6; i++) { p = formula(p); }
  float fr = max(-tpos.x - 4.0, (length(max(vec2(0.0), p.yz - 2.0)) - 0.5) / max(p.w, 1e-4));
  float sc = screenShape(tpos);
  float d = min(sc, fr);
  if (abs(d - sc) < 0.001) hid = 1.0;
  return vec2(d, hid);
}

vec2 colorize(vec3 p) {
  p.z = abs(2.0 - mod(p.z, 4.0));
  float es = 0.0, l = 0.0, ot = 1000.0;
  for (int i = 0; i < 12; i++) {
    p = formula(vec4(p, 0.0)).xyz;
    float pl = l;
    l = length(p);
    es += exp(-10.0 / max(abs(l - pl), 1e-4));
    ot = min(ot, abs(l - 3.0));
  }
  return vec2(es, ot);
}

vec3 pathShip(float ti) {
  return vec3(sin(ti) * 2.0, (1.0 - sin(ti * 0.5)) * 0.5, -cos(ti * 0.25) * 30.0) * 0.5;
}

vec3 calcNormalShip(vec3 p) {
  vec3 e = vec3(0.0, det, 0.0);
  return normalize(vec3(
    de(p + e.yxx).x - de(p - e.yxx).x,
    de(p + e.xyx).x - de(p - e.xyx).x,
    de(p + e.xxy).x - de(p - e.xxy).x
  ));
}

float calcAO(vec3 pos, vec3 nor) {
  float aodet = detail * 40.0;
  float totao = 0.0;
  float sca = 13.0;
  for (int aoi = 0; aoi < 4; aoi++) {
    float hr = aodet * float(aoi * aoi);
    float dd = de(nor * hr + pos).x;
    totao += -(dd - hr) * sca;
    sca *= 0.7;
  }
  return clamp(1.0 - 5.0 * totao, 0.0, 1.0);
}

vec3 lightShip(vec3 p, vec3 dir, vec3 n, float hid, vec3 lightdir) {
  float ao = calcAO(p, n);
  float diff = max(0.0, dot(lightdir, -n));
  vec3 amb = max(0.5, dot(dir, -n)) * 0.35 * vec3(0.75, 0.65, 0.6);
  vec3 r = reflect(lightdir, n);
  float spec = pow(max(0.0, dot(dir, -r)), 15.0) * 0.65;
  vec3 col;
  vec2 getcol = colorize(p);
  if (hid > 0.5) {
    col = vec3(1.0);
    spec = spec * spec;
  } else {
    float k = pow(getcol.x * 0.11, 2.0);
    col = mix(vec3(k, k * k, k * k), vec3(k), 0.5) + 0.1;
    col += pow(max(0.0, 1.0 - getcol.y), 5.0) * 0.3 * u_accent;
  }
  col = col * ao * (amb + diff * vec3(1.0, 0.97, 0.93)) + spec * vec3(1.0, 0.97, 0.93);
  if (hid > 0.5) {
    vec3 p2 = p;
    p2.z = abs(1.0 - mod(p2.z, 2.0));
    vec3 c = procTex(mod(1.0 - p.zy - vec2(0.4, 0.2), vec2(1.0))) * 1.5;
    col += c * abs(0.01 - mod(p.y - u_time * 0.1, 0.02)) / 0.01 * ao * (0.7 + u_bass);
    col *= max(0.0, 1.0 - pow(length(p2.yz - vec2(0.25, 1.0)), 2.0) * 3.5);
  } else {
    col += pow(max(0.0, 1.0 - getcol.y), 4.0)
      * pow(max(0.0, 1.0 - abs(1.0 - mod(p.z + u_time * 2.0, 4.0))), 2.0)
      * mix(vec3(1.0, 0.8, 0.4), u_accent, 0.45) * (3.5 + u_bass * 3.0) * max(0.0, 0.05 - abs(p.x + 1.0)) / 0.05;
  }
  return col;
}

vec3 moveShip(inout vec3 dir, float t) {
  vec3 go = pathShip(t);
  vec3 adv = pathShip(t + 0.7);
  vec3 advec = normalize(adv - go);
  float an = (adv.x - go.x) * min(1.0, abs(adv.z - go.z)) * sign(adv.z - go.z) * 0.7;
  dir.xy *= mat2(cos(an), sin(an), -sin(an), cos(an));
  an = advec.y * 1.7;
  dir.yz *= mat2(cos(an), sin(an), -sin(an), cos(an));
  an = atan(advec.x, advec.z);
  dir.xz *= mat2(cos(an), sin(an), -sin(an), cos(an));
  return go;
}

void main() {
  float t = u_time * 0.2;
  vec3 lightdir = normalize(vec3(0.1, -0.15, -1.0));
  vec3 origin = vec3(-1.0, 0.2, 0.0);
  vec2 uv = gl_FragCoord.xy / u_res * 2.0 - 1.0;
  uv.y *= u_res.y / u_res.x;
  vec3 dir = normalize(vec3(uv * 0.8, 1.0));
  dir.yz *= rot(-0.2);
  vec3 from = origin + moveShip(dir, t);

  float glow = 0.0, totdist = 0.0;
  vec2 d = vec2(1.0, 0.0);
  vec3 p = from;
  for (int i = 0; i < 68; i++) {
    if (d.x > det && totdist < 26.0) {
      p = from + totdist * dir;
      d = de(p);
      det = detail * (1.0 + totdist * 50.0);
      totdist += d.x;
      if (d.x < 0.015) glow += max(0.0, 0.015 - d.x) * exp(-totdist);
    }
  }

  float l = max(0.0, dot(normalize(-dir), lightdir));
  vec3 backg = vec3(max(0.0, -dir.y + 0.6)) * vec3(0.75, 0.65, 0.6) * 0.5 * max(0.4, l);
  vec3 col;
  if (d.x < det || totdist < 26.0) {
    p = p - abs(d.x - det) * dir;
    vec3 norm = calcNormalShip(p);
    col = lightShip(p, dir, norm, d.y, lightdir);
    col = mix(col, backg, 1.0 - exp(-0.15 * pow(totdist, 1.5)));
  } else {
    col = backg;
    vec3 st = (dir * 3.0 + vec3(1.3, 2.5, 1.25)) * 0.3;
    for (int i = 0; i < 11; i++) st = abs(st) / max(dot(st, st), 1e-4) - 0.9;
    col += min(1.0, pow(min(5.0, length(st)), 3.0) * 0.0025);
  }
  col += glow * (0.5 + l * 0.5) * mix(vec3(1.0, 0.97, 0.93), u_accent, 0.4 + u_bass * 0.4) * (0.7 + u_treble * 0.5);
  col = clamp(col, vec3(0.0), vec3(1.0));
  col = pow(col, vec3(1.25)) * (1.25 * u_brightness);
  fragColor = vec4(col, 1.0);
}`,

  'ancient-temple': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

float det = 0.0;
float hitfloor = 0.0;
float hitrock = 0.0;
float tt = 0.0;

float deTemple(vec3 pos) {
  hitfloor = 0.0;
  hitrock = 0.0;
  vec3 p = pos;
  p.xz = abs(0.5 - mod(pos.xz, 1.0)) + 0.01;
  float DEfactor = 1.0;
  float scBase = 2.0 * clamp(u_scale, 0.85, 1.15);
  for (int i = 0; i < 12; i++) {
    p = abs(p) - vec3(0.0, 2.0, 0.0);
    float r2 = dot(p, p);
    float sc = scBase / clamp(r2, 0.4, 1.0);
    p *= sc;
    DEfactor *= sc;
    p = p - vec3(0.5, 1.0, 0.5);
  }
  float rr = length(pos + vec3(0.0, -3.03, 1.85 - tt)) - 0.017;
  float fl = pos.y - 3.013;
  float d = min(fl, length(p) / max(DEfactor, 1e-4) - 0.0005);
  d = min(d, -pos.y + 3.9);
  d = min(d, rr);
  if (abs(d - fl) < 0.0001) hitfloor = 1.0;
  if (abs(d - rr) < 0.0001) hitrock = 1.0;
  return d;
}

vec3 normalTemple(vec3 p) {
  vec3 e = vec3(0.0, det, 0.0);
  return normalize(vec3(
    deTemple(p + e.yxx) - deTemple(p - e.yxx),
    deTemple(p + e.xyx) - deTemple(p - e.xyx),
    deTemple(p + e.xxy) - deTemple(p - e.xxy)
  ));
}

float calcAOTemple(vec3 pos, vec3 nor) {
  float aodet = 0.00004 * 80.0;
  float totao = 0.0;
  float sca = 10.0;
  for (int aoi = 0; aoi < 4; aoi++) {
    float hr = aodet + aodet * float(aoi * aoi);
    float dd = deTemple(nor * hr + pos);
    totao += -(dd - hr) * sca;
    sca *= 0.75;
  }
  return clamp(1.0 - 5.0 * totao, 0.0, 1.0);
}

float kset(vec3 p) {
  p = abs(0.5 - fract(p * 20.0));
  float es = 0.0, l = 0.0;
  for (int i = 0; i < 10; i++) {
    float pl = l;
    l = length(p);
    p = abs(p) / max(dot(p, p), 1e-4) - 0.5;
    es += exp(-1.0 / max(abs(l - pl), 1e-4));
  }
  return es;
}

void main() {
  tt = u_time * 0.05;
  vec3 lightdir = normalize(vec3(0.0, -0.3, -1.0));
  vec2 uv = gl_FragCoord.xy / u_res * 2.0 - 1.0;
  uv.y *= u_res.y / u_res.x;
  float t = u_time * 0.15;
  float y = cos(u_time * 0.1 + 3.0) + 1.0;
  uv += vec2(sin(t * 2.0), cos(t) + 0.3) * 0.12 * (0.5 + y);
  uv.y -= 0.1;

  vec3 from = vec3(0.0, 3.04 + y * 0.1, -2.0 + u_time * 0.05);
  vec3 dir = normalize(vec3(uv * 0.85, 1.0));

  float cc = cos(u_time * 0.03), ss = sin(u_time * 0.03);
  mat2 rotMat = mat2(cc, ss, -ss, cc);

  float glow = 0.0, d = 1.0, totdist = 0.0;
  vec3 p = from;
  for (int i = 0; i < 84; i++) {
    if (d > det && totdist < 3.5) {
      p = from + totdist * dir;
      d = deTemple(p);
      det = 0.00004 * (1.0 + totdist * 55.0);
      totdist += d;
      glow += max(0.0, 0.02 - d) * exp(-totdist);
    }
  }

  float l = pow(max(0.0, dot(normalize(-dir), lightdir)), 10.0);
  vec3 backg = vec3(0.8, 0.85, 1.0) * 0.25 * (2.0 - l) + vec3(1.0, 0.9, 0.65) * l * 0.4;
  vec3 col;
  float hf = hitfloor;
  if (d < det) {
    vec3 hitP = p - det * dir * 1.5;
    float hr = hitrock;
    vec3 n = normalTemple(hitP);
    float ao = calcAOTemple(hitP, n);
    float diff = max(0.0, dot(lightdir, -n)) * 1.3;
    float amb = max(0.2, dot(dir, -n)) * 0.4;
    vec3 r = reflect(lightdir, n);
    float spec = pow(max(0.0, dot(dir, -r)), 10.0) * (0.5 + ao * 0.5);
    float k = kset(hitP) * 0.18;
    col = mix(vec3(k * 1.1, k * k * 1.3, k * k * k), vec3(k), 0.45) * 2.0;
    vec3 pp = hitP - vec3(0.0, 3.03, tt);
    pp.yz *= rotMat;
    if (hr > 0.0) col = mix(vec3(0.9, 0.8, 0.7), u_accent, 0.35) * (1.0 + kset(pp * 2.0) * 0.3);
    col = col * ao * (amb * vec3(0.9, 0.85, 1.0) + diff * vec3(1.0, 0.9, 0.9)) + spec * vec3(1.0, 0.9, 0.5) * 0.7;
    if (hf > 0.5) col *= vec3(1.0, 0.85, 0.8) * 0.6;
    col *= min(1.2, 0.5 + totdist * totdist * 1.5);
    col = mix(col, backg, 1.0 - exp(-1.3 * pow(totdist, 1.3)));
  } else {
    col = backg;
  }

  col += glow * mix(vec3(1.0, 0.9, 0.8), u_accent, 0.3 + u_bass * 0.35) * 0.34;
  col += mix(vec3(1.0, 0.8, 0.6), u_secondary, 0.25) * pow(l, 3.0) * 0.5;
  col *= vec3(1.0, 0.94, 0.87);
  col = pow(max(col, vec3(0.0)), vec3(1.2));
  col = mix(vec3(length(col)), col, 0.85) * 0.95 * u_brightness * (1.0 + u_bass * 0.2);
  fragColor = vec4(col, 1.0);
}`,

  'abstract-corridor': `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_scale;
uniform float u_brightness;
uniform vec3 u_accent;
uniform vec3 u_secondary;

#define FH 1.0

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

vec3 tri(vec3 x) { return abs(x - floor(x) - 0.5); }

float surfFunc(vec3 p) {
  return dot(tri(p * 0.5 * u_scale + tri(p * 0.25 * u_scale).yzx), vec3(0.666));
}

vec2 pathCorridor(float z) {
  float s = sin(z / 24.0) * cos(z / 12.0);
  return vec2(s * 12.0, 0.0);
}

float mapCorridorAbs(vec3 p) {
  float sf = surfFunc(p - vec3(0.0, cos(p.z / 3.0) * 0.15, 0.0));
  vec2 tun = abs(p.xy - pathCorridor(p.z)) * vec2(0.5, 0.7071);
  float n = 1.0 - max(tun.x, tun.y) + (0.5 - sf);
  return min(n, p.y + FH);
}

vec3 procTriTex(vec3 p, vec3 n) {
  n = max((abs(n) - 0.2) * 7.0, 0.001);
  n /= (n.x + n.y + n.z);
  float v = dot(tri(p * 2.0), vec3(0.333));
  vec3 c = mix(u_secondary * 0.45, u_accent * 0.65, smoothstep(0.15, 0.45, v));
  return c + vec3(0.12) * (n.x + n.y);
}

vec3 getNormalCorridor(vec3 p) {
  const float eps = 0.002;
  return normalize(vec3(
    mapCorridorAbs(vec3(p.x + eps, p.y, p.z)) - mapCorridorAbs(vec3(p.x - eps, p.y, p.z)),
    mapCorridorAbs(vec3(p.x, p.y + eps, p.z)) - mapCorridorAbs(vec3(p.x, p.y - eps, p.z)),
    mapCorridorAbs(vec3(p.x, p.y, p.z + eps)) - mapCorridorAbs(vec3(p.x, p.y, p.z - eps))
  ));
}

float calculateAOCorridor(vec3 p, vec3 n) {
  float r = 0.0, w = 1.0;
  for (float i = 1.0; i <= 4.0; i += 1.0) {
    float d = i / 4.0;
    r += w * (d - mapCorridorAbs(p + n * d));
    w *= 0.5;
  }
  return 1.0 - clamp(r, 0.0, 1.0);
}

float curve(vec3 p, float w) {
  vec2 e = vec2(-1.0, 1.0) * w;
  float t1 = mapCorridorAbs(p + e.yxx), t2 = mapCorridorAbs(p + e.xxy);
  float t3 = mapCorridorAbs(p + e.xyx), t4 = mapCorridorAbs(p + e.yyy);
  return 0.125 / (w * w) * (t1 + t2 + t3 + t4 - 4.0 * mapCorridorAbs(p));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - u_res * 0.5) / u_res.y;
  vec3 camPos = vec3(0.0, 0.0, u_time * 4.2);
  vec3 lookAt = camPos + vec3(0.0, 0.1, 0.5);
  vec3 light_pos = camPos + vec3(0.0, 0.125, -0.125);
  vec3 light_pos2 = camPos + vec3(0.0, 0.0, 6.0);

  lookAt.xy += pathCorridor(lookAt.z);
  camPos.xy += pathCorridor(camPos.z);
  light_pos.xy += pathCorridor(light_pos.z);
  light_pos2.xy += pathCorridor(light_pos2.z);

  float FOV = 3.14159265 / 3.0;
  vec3 forward = normalize(lookAt - camPos);
  vec3 right = normalize(vec3(forward.z, 0.0, -forward.x));
  vec3 up = cross(forward, right);
  vec3 rd = normalize(forward + FOV * uv.x * right + FOV * uv.y * up);
  rd.xy = rot2(pathCorridor(lookAt.z).x / 32.0) * rd.xy;

  float t = 0.0, dt = 0.0;
  for (int i = 0; i < 84; i++) {
    dt = mapCorridorAbs(camPos + rd * t);
    if (dt < 0.005 || t > 90.0) break;
    t += dt * 0.75;
  }

  vec3 sceneCol = vec3(0.0);
  if (dt < 0.005) {
    vec3 sp = t * rd + camPos;
    vec3 sn = getNormalCorridor(sp);
    float ao = calculateAOCorridor(sp, sn);
    vec3 ld = light_pos - sp;
    vec3 ld2 = light_pos2 - sp;
    float dist1 = max(length(ld), 0.001);
    float dist2 = max(length(ld2), 0.001);
    ld /= dist1;
    ld2 /= dist2;
    float atten = min(1.0 / dist1 + 1.0 / dist2, 1.0);
    float diff = max(dot(sn, ld), 0.0);
    float diff2 = max(dot(sn, ld2), 0.0);
    float spec = pow(max(dot(reflect(-ld, sn), -rd), 0.0), 8.0);
    float spec2 = pow(max(dot(reflect(-ld2, sn), -rd), 0.0), 8.0);
    float crv = clamp(curve(sp, 0.125) * 0.5 + 0.5, 0.0, 1.0);
    float fre = pow(clamp(dot(sn, rd) + 1.0, 0.0, 1.0), 1.0);
    vec3 texCol = procTriTex(sp, sn);
    float grey = dot(texCol, vec3(0.299, 0.587, 0.114));
    float shading = crv * 0.5 + 0.5;
    sceneCol = grey * ((diff + diff2) * 0.75 + 0.25) + (spec + spec2) * texCol * (2.0 + u_treble) + fre * crv * texCol.zyx * (2.0 + u_bass * 1.5);
    sceneCol *= atten * shading * ao;
    sceneCol *= clamp(1.0 - abs(curve(sp, 0.0125)), 0.0, 1.0);
  }
  fragColor = vec4(clamp(sceneCol * u_brightness * 1.25, 0.0, 1.0), 1.0);
}`
};

function parseCssColor(str) {
  const s = (str || '').trim();
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255
      ];
    }
  }
  const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255];
  return [0.9, 0.04, 0.08];
}

function rgbToHex(r, g, b) {
  const toHex = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const albumColorCache = new Map();

function extractDominantColorsFromUrl(url) {
  if (!url) return Promise.resolve(null);
  if (albumColorCache.has(url)) return Promise.resolve(albumColorCache.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 24;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        const buckets = new Map();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          if (a < 128) continue;
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const lum = (max + min) / 510;
          if (lum < 0.1 || lum > 0.92) continue;
          const sat = max === 0 ? 0 : (max - min) / max;
          const qr = r >> 5, qg = g >> 5, qb = b >> 5;
          const key = (qr << 6) | (qg << 3) | qb;
          const entry = buckets.get(key) || { weight: 0, r: 0, g: 0, b: 0, count: 0 };
          const w = 1 + sat * 4.5;
          entry.weight += w;
          entry.r += r;
          entry.g += g;
          entry.b += b;
          entry.count++;
          buckets.set(key, entry);
        }

        const sorted = [...buckets.values()].sort((a, b) => b.weight - a.weight);
        if (sorted.length === 0) {
          resolve(null);
          return;
        }
        const p = sorted[0];
        const c1 = [p.r / (p.count * 255), p.g / (p.count * 255), p.b / (p.count * 255)];
        let c2 = c1;
        for (let i = 1; i < sorted.length; i++) {
          const cand = sorted[i];
          const cr = cand.r / (cand.count * 255);
          const cg = cand.g / (cand.count * 255);
          const cb = cand.b / (cand.count * 255);
          const dist = Math.hypot(cr - c1[0], cg - c1[1], cb - c1[2]);
          if (dist > 0.25) {
            c2 = [cr, cg, cb];
            break;
          }
        }
        if (c2 === c1) {
          c2 = [Math.min(1, c1[0] * 0.6 + 0.2), Math.min(1, c1[1] * 0.6 + 0.2), Math.min(1, c1[2] * 0.6 + 0.3)];
        }
        const res = {
          c1,
          c2,
          hex1: rgbToHex(c1[0], c1[1], c1[2]),
          hex2: rgbToHex(c2[0], c2[1], c2[2])
        };
        albumColorCache.set(url, res);
        if (albumColorCache.size > 32) {
          const oldestKey = albumColorCache.keys().next().value;
          albumColorCache.delete(oldestKey);
        }
        resolve(res);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export class FractalBgRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.currentProgramId = null;
    this.currentProgram = null;
    this.quadBuf = null;
    this.state = this.loadState();
    this.albumColors = null;
    this.simTime = 0;
    this.lastFrame = performance.now();
  }

  async setAlbumCover(coverUrl) {
    this.albumColors = await extractDominantColorsFromUrl(coverUrl);
  }

  getThemeColors() {
    const cs = getComputedStyle(document.documentElement);
    const hex1 = cs.getPropertyValue('--accent').trim() || '#e50914';
    const hex2 = cs.getPropertyValue('--accent-secondary').trim() || '#3b82f6';
    return {
      c1: parseCssColor(hex1),
      c2: parseCssColor(hex2),
      hex1,
      hex2
    };
  }

  getFractalDefaultColors(id = this.state.mode) {
    const def = SHADER_DEFAULT_COLORS[id] || { hex1: '#ff2a2a', hex2: '#3b82f6' };
    return {
      c1: parseCssColor(def.hex1),
      c2: parseCssColor(def.hex2),
      hex1: def.hex1,
      hex2: def.hex2
    };
  }

  getActiveColors() {
    const cfg = this.config;
    const src = cfg.colorSource || (cfg.useThemeColors === false ? 'custom' : 'album');
    if (src === 'fractal') {
      return this.getFractalDefaultColors();
    }
    if (src === 'album' && this.albumColors) {
      return this.albumColors;
    }
    if (src === 'custom') {
      return {
        c1: parseCssColor(cfg.color1),
        c2: parseCssColor(cfg.color2),
        hex1: cfg.color1 || '#ff2a2a',
        hex2: cfg.color2 || '#3b82f6'
      };
    }
    return this.getThemeColors();
  }

  get config() {
    return {
      mode: this.state.mode,
      ...this.getShaderConfig(this.state.mode)
    };
  }

  getShaderConfig(id) {
    return { ...DEFAULT_SHADER_CONFIG, ...(this.state.perShader[id] || {}) };
  }

  loadState() {
    try {
      const raw = localStorage.getItem('gobify-np-fractal-state');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          mode: parsed.mode || 'menger',
          perShader: parsed.perShader && typeof parsed.perShader === 'object' ? parsed.perShader : {}
        };
      }
      const legacy = localStorage.getItem('gobify-np-fractal-cfg');
      if (legacy) {
        const old = JSON.parse(legacy);
        const mode = old.mode || 'menger';
        const { mode: _m, ...rest } = old;
        return { mode, perShader: { [mode]: { ...DEFAULT_SHADER_CONFIG, ...rest } } };
      }
    } catch {
      // ignore
    }
    return { mode: 'menger', perShader: {} };
  }

  saveState() {
    try {
      localStorage.setItem('gobify-np-fractal-state', JSON.stringify(this.state));
    } catch {
      // ignore
    }
  }

  updateConfig(patch) {
    const { mode, ...rest } = patch || {};
    if (mode) {
      this.state.mode = mode;
    }
    if (Object.keys(rest).length > 0) {
      const curId = this.state.mode;
      this.state.perShader[curId] = { ...this.getShaderConfig(curId), ...rest };
    }
    this.saveState();
    if (this.state.mode === 'off' && this.gl) {
      this.gl.clearColor(0.008, 0.008, 0.015, 1);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }
  }

  resetConfig() {
    const curId = this.state.mode;
    this.state.perShader[curId] = { ...DEFAULT_SHADER_CONFIG };
    this.saveState();
    return this.config;
  }

  initGL() {
    if (this.gl || !this.canvas) return Boolean(this.gl);
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) return false;
    this.gl = gl;
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    return true;
  }

  release() {
    if (this.gl) {
      if (this.currentProgram?.prog) this.gl.deleteProgram(this.currentProgram.prog);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
    }
    this.currentProgram = null;
    this.currentProgramId = null;
    this.quadBuf = null;
    this.gl = null;
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
  }

  getProgram(id) {
    if (this.currentProgramId === id && this.currentProgram) return this.currentProgram;
    const fragSrc = FRAG_SHADERS[id];
    if (!fragSrc || !this.initGL()) return null;
    const gl = this.gl;

    if (this.currentProgram?.prog) {
      gl.deleteProgram(this.currentProgram.prog);
      this.currentProgram = null;
      this.currentProgramId = null;
    }

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[FractalShader]', id, gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return null;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('[FractalShader link]', gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return null;
    }

    const entry = {
      prog,
      aPos: gl.getAttribLocation(prog, 'a_pos'),
      uRes: gl.getUniformLocation(prog, 'u_res'),
      uTime: gl.getUniformLocation(prog, 'u_time'),
      uBass: gl.getUniformLocation(prog, 'u_bass'),
      uMid: gl.getUniformLocation(prog, 'u_mid'),
      uTreble: gl.getUniformLocation(prog, 'u_treble'),
      uScale: gl.getUniformLocation(prog, 'u_scale'),
      uBrightness: gl.getUniformLocation(prog, 'u_brightness'),
      uAccent: gl.getUniformLocation(prog, 'u_accent'),
      uSecondary: gl.getUniformLocation(prog, 'u_secondary')
    };
    this.currentProgramId = id;
    this.currentProgram = entry;
    return entry;
  }

  draw(sample) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) * 0.001);
    this.lastFrame = now;
    this.simTime += dt * (this.config.speed ?? 1.0);

    if (!this.canvas || this.canvas.offsetParent === null || this.config.mode === 'off') return;
    const rect = this.canvas.getBoundingClientRect();
    const scale = 0.72;
    const w = Math.max(160, Math.floor(rect.width * scale));
    const h = Math.max(120, Math.floor(rect.height * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const entry = this.getProgram(this.config.mode);
    if (!entry) return;
    const gl = this.gl;

    let bass = 0.06, mid = 0.06, treble = 0.06;
    const freq = sample?.freqData;
    if (freq && freq.length > 0) {
      let bSum = 0, mSum = 0, tSum = 0;
      for (let i = 0; i < 12; i++) bSum += freq[i];
      for (let i = 12; i < 48; i++) mSum += freq[i];
      for (let i = 48; i < Math.min(120, freq.length); i++) tSum += freq[i];
      const react = this.config.reactivity ?? 1.0;
      bass = (bSum / (12 * 255)) * react;
      mid = (mSum / (36 * 255)) * react;
      treble = (tSum / (Math.max(1, Math.min(120, freq.length) - 48) * 255)) * react;
    }

    const colors = this.config.colorFractals !== false ? this.getActiveColors() : this.getFractalDefaultColors();
    const accent = colors.c1;
    const secondary = colors.c2;

    gl.viewport(0, 0, w, h);
    gl.useProgram(entry.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(entry.aPos);
    gl.vertexAttribPointer(entry.aPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform2f(entry.uRes, w, h);
    gl.uniform1f(entry.uTime, this.simTime);
    gl.uniform1f(entry.uBass, bass);
    gl.uniform1f(entry.uMid, mid);
    gl.uniform1f(entry.uTreble, treble);
    gl.uniform1f(entry.uScale, this.config.scale ?? 1.0);
    gl.uniform1f(entry.uBrightness, this.config.brightness ?? 0.78);
    gl.uniform3fv(entry.uAccent, accent);
    gl.uniform3fv(entry.uSecondary, secondary);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
}
