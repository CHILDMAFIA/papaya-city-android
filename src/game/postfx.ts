import * as THREE from "three";
import type { Effects, Grade } from "./constants";

const VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

const COMMON = /* glsl */ `
varying vec2 vUv;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056,0.00583715)))); }
`;

const DEPTH = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uInvProj, uCamWorld;
vec3 viewPos(vec2 uv, float d){ vec4 p = uInvProj * vec4(uv*2.0-1.0, d*2.0-1.0, 1.0); return p.xyz/p.w; }
vec3 viewPosAt(vec2 uv){ return viewPos(uv, texture2D(tDepth, uv).x); }
`;

function shader(frag: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: COMMON + frag, uniforms, depthTest: false, depthWrite: false, ...extra,
  });
}

const u = <T,>(value: T) => ({ value });

const GRADES: Record<Grade, { lift: number[]; gamma: number[]; gain: number[]; sat: number; con: number; shadow: number[]; high: number[] }> = {
  cinematic: { lift: [0.004, 0.006, 0.014], gamma: [1.0, 1.0, 1.02], gain: [1.04, 1.0, 0.96], sat: 1.08, con: 1.1, shadow: [0.9, 0.98, 1.14], high: [1.08, 1.0, 0.9] },
  tealOrange: { lift: [0.0, 0.012, 0.022], gamma: [1.0, 1.0, 1.0], gain: [1.08, 1.0, 0.92], sat: 1.15, con: 1.14, shadow: [0.72, 1.06, 1.2], high: [1.18, 0.99, 0.78] },
  vivid: { lift: [0, 0, 0], gamma: [1.04, 1.04, 1.04], gain: [1.05, 1.04, 1.05], sat: 1.38, con: 1.12, shadow: [1, 1, 1.04], high: [1.02, 1, 0.98] },
  noir: { lift: [0, 0, 0.004], gamma: [0.95, 0.95, 0.95], gain: [1.05, 1.05, 1.07], sat: 0.05, con: 1.32, shadow: [0.96, 0.99, 1.06], high: [1.02, 1.0, 0.97] },
  natural: { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], sat: 1, con: 1, shadow: [1, 1, 1], high: [1, 1, 1] },
};

export const LAMP_COUNT = 20;

export interface FrameParams {
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  carInverse: THREE.Matrix4;
  fogColor: THREE.Color;
  fogSunColor: THREE.Color;
  fogDensity: number;
  lampPositions: THREE.Vector3[];
  lampStrength: number;
  exposure: number;
  bloomStrength: number;
  rayStrength: number;
  focus: number;
  dofStrength: number;
  speed: number;
  time: number;
  flash: number;
  frameTime: number;
}

export class PostFX {
  sceneRT: THREE.WebGLRenderTarget;
  private aoRT = this.rt(false);
  private aoBlurRT = this.rt(false);
  private fogRT = this.rt();
  private fogBlurRT = this.rt();
  private hdrA = this.rt();
  private hdrB = this.rt();
  private dofRT = this.rt();
  private raysA = this.rt();
  private raysB = this.rt();
  private mips: THREE.WebGLRenderTarget[] = [];
  private ups: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh;
  private qScene = new THREE.Scene();
  private qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private prevViewProj = new THREE.Matrix4();
  private hasPrev = false;
  private w = 2;
  private h = 2;
  aoSamples = 12;

  private aoMat = shader(
    DEPTH + /* glsl */ `
uniform mat4 uProj; uniform vec2 uTexel; uniform int uSamples;
void main(){
  float d = texture2D(tDepth, vUv).x;
  if(d >= 0.99999){ gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPos(vUv, d);
  float dist = -p.z;
  if(dist > 110.0){ gl_FragColor = vec4(1.0); return; }
  vec3 r = viewPosAt(vUv+vec2(uTexel.x,0.0)) - p, l = p - viewPosAt(vUv-vec2(uTexel.x,0.0));
  vec3 t = viewPosAt(vUv+vec2(0.0,uTexel.y)) - p, b = p - viewPosAt(vUv-vec2(0.0,uTexel.y));
  vec3 dx = abs(r.z) < abs(l.z) ? r : l;
  vec3 dy = abs(t.z) < abs(b.z) ? t : b;
  vec3 n = normalize(cross(dx, dy) + vec3(0.0,0.0,1e-9));
  float ang = ign(gl_FragCoord.xy)*6.2831853;
  float radius = clamp(dist*0.07, 0.35, 2.2);
  vec3 tang = normalize(vec3(cos(ang), sin(ang), 0.0) - n*dot(vec3(cos(ang), sin(ang), 0.0), n) + vec3(0.0,0.0,1e-5));
  vec3 bit = cross(n, tang);
  float occ = 0.0;
  for(int i=0;i<16;i++){
    if(i >= uSamples) break;
    float fi = (float(i)+0.5)/float(uSamples);
    float a = float(i)*2.39996;
    float rr = sqrt(fi);
    vec3 s = vec3(cos(a)*rr, sin(a)*rr, sqrt(max(0.0,1.0-fi)));
    float sc = mix(0.12, 1.0, fract(fi*3.7));
    vec3 sp = p + (tang*s.x + bit*s.y + n*s.z) * radius * sc;
    vec4 c = uProj * vec4(sp,1.0);
    vec2 suv = c.xy/c.w*0.5+0.5;
    if(suv.x<0.0||suv.x>1.0||suv.y<0.0||suv.y>1.0) continue;
    float sz = viewPosAt(suv).z;
    float range = smoothstep(0.0, 1.0, radius/(abs(p.z - sz)+1e-4));
    occ += step(sp.z + 0.025 + dist*0.0012, sz) * range;
  }
  occ /= float(uSamples);
  float ao = pow(clamp(1.0 - occ, 0.0, 1.0), 1.6);
  ao = mix(ao, 1.0, smoothstep(70.0, 110.0, dist));
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}`,
    { tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), uProj: u(new THREE.Matrix4()), uTexel: u(new THREE.Vector2()), uSamples: u(12) },
  );

  private blurMat = shader(
    DEPTH + /* glsl */ `
uniform sampler2D tInput; uniform vec2 uTexel;
void main(){
  float z = viewPosAt(vUv).z;
  vec4 sum = vec4(0.0); float w = 0.0;
  for(int x=-2;x<2;x++) for(int y=-2;y<2;y++){
    vec2 o = (vec2(float(x),float(y))+0.5)*uTexel;
    float k = 1.0/(1.0 + abs(viewPosAt(vUv+o).z - z)*6.0);
    sum += texture2D(tInput, vUv+o)*k; w += k;
  }
  gl_FragColor = sum/w;
}`,
    { tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), tInput: u(null), uTexel: u(new THREE.Vector2()) },
  );

  private fogMat = shader(
    "#include <packing>\n" + DEPTH + /* glsl */ `
uniform sampler2D tShadow; uniform mat4 uShadowMatrix; uniform float uHasShadow;
uniform vec3 uSunDir, uFog, uFogSun; uniform float uDensity, uLampStrength, uTime;
uniform vec3 uLamps[${LAMP_COUNT}];
float lit(vec3 p){
  vec4 sc = uShadowMatrix * vec4(p,1.0);
  vec3 s = sc.xyz/sc.w;
  if(s.x<0.0||s.x>1.0||s.y<0.0||s.y>1.0||s.z>1.0) return 1.0;
  return step(s.z - 0.002, unpackRGBAToDepth(texture2D(tShadow, s.xy)));
}
void main(){
  float d = texture2D(tDepth, vUv).x;
  vec3 ro = uCamWorld[3].xyz;
  vec3 wp = (uCamWorld * vec4(viewPos(vUv, d),1.0)).xyz;
  vec3 rd = wp - ro; float len = length(rd); rd /= len;
  bool sky = d >= 0.99999;
  if(sky) len = 420.0;
  float maxD = min(len, 170.0);
  float mu = dot(rd, uSunDir);
  float g = 0.62;
  float phase = (1.0-g*g)/pow(1.0+g*g-2.0*g*mu, 1.5)*0.22;
  const int N = 22;
  float jit = ign(gl_FragCoord.xy + fract(uTime)*17.0);
  float T = 1.0; vec3 acc = vec3(0.0);
  float prev = 0.0;
  for(int i=0;i<N;i++){
    float f = (float(i)+jit)/float(N);
    float t = f*f*maxD;
    float ds = t - prev; prev = t;
    vec3 p = ro + rd*t;
    float h = max(p.y, 0.0);
    float sig = uDensity * (exp(-h*0.055)*1.15 + 0.12);
    float s = uHasShadow > 0.5 ? lit(p) : 1.0;
    float a = 1.0 - exp(-sig*ds);
    acc += T * a * (uFog + uFogSun * phase * s);
    T *= 1.0 - a;
  }
  if(len > maxD){
    float hm = max(ro.y + rd.y*(maxD+len)*0.5, 0.0);
    float sig = uDensity * (exp(-hm*0.055)*1.15 + 0.12) * (sky ? 0.25 : 1.0);
    float a = 1.0 - exp(-sig*(len-maxD)*0.8);
    acc += T*a*(uFog + uFogSun*phase*(sky ? 0.35 : 0.7));
    T *= 1.0 - a;
  }
  // analytic single scattering from the nearest street lamps
  if(uLampStrength > 0.0){
    float L = min(len, 90.0);
    float glow = 0.0;
    for(int i=0;i<${LAMP_COUNT};i++){
      vec3 q = uLamps[i] - ro;
      float b = dot(q, rd);
      float h = sqrt(max(dot(q,q) - b*b, 0.12));
      float integ = (atan((L-b)/h) - atan(-b/h))/h;
      vec3 closest = ro + rd*clamp(b, 0.0, L);
      float below = smoothstep(1.2, -0.6, closest.y - uLamps[i].y);
      glow += integ * exp(-h*0.42) * (0.25 + 0.75*below);
    }
    acc += vec3(1.0,0.62,0.3) * glow * uLampStrength * 0.075;
  }
  gl_FragColor = vec4(acc, T);
}`,
    {
      tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), tShadow: u(null), uShadowMatrix: u(new THREE.Matrix4()),
      uHasShadow: u(0), uSunDir: u(new THREE.Vector3()), uFog: u(new THREE.Color()), uFogSun: u(new THREE.Color()), uDensity: u(0.004),
      uLampStrength: u(0), uTime: u(0), uLamps: u(Array.from({ length: LAMP_COUNT }, () => new THREE.Vector3())),
    },
  );

  private combineMat = shader(
    DEPTH + /* glsl */ `
uniform sampler2D tScene, tAO, tFog; uniform float uAO, uFogOn; uniform mat4 uCarInv;
void main(){
  vec3 col = texture2D(tScene, vUv).rgb;
  col = min(max(col, 0.0), vec3(60.0));
  float d = texture2D(tDepth, vUv).x;
  float car = 0.0;
  if(d < 0.99999){
    vec3 wp = (uCamWorld * vec4(viewPos(vUv,d),1.0)).xyz;
    vec3 l = (uCarInv * vec4(wp,1.0)).xyz;
    if(abs(l.x) < 1.25 && l.y > 0.04 && l.y < 1.45 && abs(l.z) < 2.55) car = 1.0;
    if(uAO > 0.0){
      float ao = texture2D(tAO, vUv).r;
      float lum = dot(col, vec3(0.2126,0.7152,0.0722));
      col *= mix(1.0, ao, uAO * (1.0 - smoothstep(1.0, 3.5, lum)));
    }
  }
  if(uFogOn > 0.5){ vec4 f = texture2D(tFog, vUv); col = col*f.a + f.rgb; }
  gl_FragColor = vec4(col, car);
}`,
    { tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), tScene: u(null), tAO: u(null), tFog: u(null), uAO: u(1), uFogOn: u(1), uCarInv: u(new THREE.Matrix4()) },
  );

  private motionMat = shader(
    DEPTH + /* glsl */ `
uniform sampler2D tInput; uniform mat4 uPrevVP; uniform float uStrength;
void main(){
  vec4 c = texture2D(tInput, vUv);
  if(c.a > 0.5){ gl_FragColor = c; return; }
  float d = texture2D(tDepth, vUv).x;
  vec3 wp = (uCamWorld * vec4(viewPos(vUv,d),1.0)).xyz;
  vec4 pc = uPrevVP * vec4(wp,1.0);
  vec2 prev = pc.xy/pc.w*0.5+0.5;
  vec2 vel = (vUv - prev)*uStrength;
  float l = length(vel);
  if(l > 0.05) vel *= 0.05/l;
  if(l < 0.0008){ gl_FragColor = c; return; }
  float j = ign(gl_FragCoord.xy) - 0.5;
  vec3 sum = c.rgb; float w = 1.0;
  for(int i=0;i<10;i++){
    float t = (float(i)+0.5+j)/10.0 - 0.5;
    vec4 s = texture2D(tInput, vUv + vel*t);
    float k = 1.0 - step(0.5, s.a);
    sum += s.rgb*k; w += k;
  }
  gl_FragColor = vec4(sum/w, c.a);
}`,
    { tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), tInput: u(null), uPrevVP: u(new THREE.Matrix4()), uStrength: u(1) },
  );

  private cocFn = /* glsl */ `
uniform float uFocus, uStrength;
float coc(float dist){
  float photo = step(1.2, uStrength);
  float cine = step(0.8, uStrength);
  float f0 = max(uFocus, 5.0);
  float far = smoothstep(f0*mix(mix(7.0, 3.4, cine), 1.25, photo), f0*mix(mix(30.0, 16.0, cine), 5.0, photo), dist);
  float near = (1.0 - smoothstep(uFocus*0.2, uFocus*0.65, dist)) * cine;
  return clamp(max(far, near) * mix(uStrength, 1.0, step(0.5, uStrength) * (1.0 - cine)) * mix(0.75, 1.0, cine), 0.0, 1.0);
}`;

  private dofBlurMat = shader(
    DEPTH + this.cocFn + /* glsl */ `
uniform sampler2D tInput; uniform vec2 uTexel;
void main(){
  float c0 = coc(-viewPosAt(vUv).z);
  float radius = 9.0*c0 + 0.5;
  float rot = ign(gl_FragCoord.xy)*6.2831853;
  vec3 sum = texture2D(tInput, vUv).rgb; float w = 1.0;
  int N = uStrength > 1.2 ? 56 : 22; // photo mode gets a smoother bokeh
  for(int i=1;i<56;i++){
    if(i >= N) break;
    float a = float(i)*2.39996 + rot;
    float r = sqrt(float(i)/float(N))*radius;
    vec2 uv = vUv + vec2(cos(a), sin(a))*r*uTexel;
    float cs = coc(-viewPosAt(uv).z);
    float k = clamp(cs/(c0+1e-3), 0.05, 1.0);
    vec3 s = texture2D(tInput, uv).rgb;
    k *= 1.0 + min(2.0, dot(s, vec3(0.3)))*0.35; // bokeh highlights
    sum += s*k; w += k;
  }
  gl_FragColor = vec4(sum/w, c0);
}`,
    { tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), tInput: u(null), uTexel: u(new THREE.Vector2()), uFocus: u(8), uStrength: u(1) },
  );

  private dofMixMat = shader(
    DEPTH + this.cocFn + /* glsl */ `
uniform sampler2D tInput, tBlur;
void main(){
  vec4 s = texture2D(tInput, vUv);
  float c = coc(-viewPosAt(vUv).z);
  vec2 o = 1.5/vec2(textureSize(tBlur, 0));
  vec4 b = 0.25*(texture2D(tBlur, vUv+o) + texture2D(tBlur, vUv-o) + texture2D(tBlur, vUv+vec2(o.x,-o.y)) + texture2D(tBlur, vUv+vec2(-o.x,o.y)));
  float m = smoothstep(0.03, 0.45, c);
  if(s.a > 0.5 && uStrength < 1.2) m = 0.0;
  gl_FragColor = vec4(mix(s.rgb, b.rgb, m), s.a);
}`,
    { tDepth: u(null), uInvProj: u(new THREE.Matrix4()), uCamWorld: u(new THREE.Matrix4()), tInput: u(null), tBlur: u(null), uFocus: u(8), uStrength: u(1) },
  );

  private rayMaskMat = shader(
    /* glsl */ `
uniform sampler2D tInput, tDepth; uniform vec2 uSun; uniform float uAspect; uniform vec3 uTint;
void main(){
  float d = texture2D(tDepth, vUv).x;
  vec3 c = vec3(0.0);
  if(d >= 0.99999){
    vec3 s = texture2D(tInput, vUv).rgb;
    float l = dot(s, vec3(0.3,0.5,0.2));
    vec2 q = (vUv - uSun)*vec2(uAspect,1.0);
    float r = length(q);
    c = uTint * (min(l, 5.0)*smoothstep(0.45, 0.02, r)*0.55 + smoothstep(0.09, 0.0, r)*1.0);
  }
  gl_FragColor = vec4(c,1.0);
}`,
    { tInput: u(null), tDepth: u(null), uSun: u(new THREE.Vector2()), uAspect: u(1), uTint: u(new THREE.Color()) },
  );

  private rayBlurMat = shader(
    /* glsl */ `
uniform sampler2D tInput; uniform vec2 uSun; uniform float uLength;
void main(){
  vec2 delta = (uSun - vUv)*uLength/18.0;
  vec2 uv = vUv + delta*ign(gl_FragCoord.xy);
  vec3 sum = vec3(0.0); float w = 1.0, tw = 0.0;
  for(int i=0;i<18;i++){
    sum += texture2D(tInput, uv).rgb*w; tw += w; w *= 0.94; uv += delta;
  }
  gl_FragColor = vec4(sum/tw, 1.0);
}`,
    { tInput: u(null), uSun: u(new THREE.Vector2()), uLength: u(0.9) },
  );

  private downMat = shader(
    /* glsl */ `
uniform sampler2D tInput; uniform vec2 uTexel; uniform float uPrefilter;
vec3 s(float x, float y){ return texture2D(tInput, vUv + vec2(x,y)*uTexel).rgb; }
void main(){
  vec3 c = (s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.))*0.125 + s(0.,0.)*0.125
    + (s(-2.,0.)+s(2.,0.)+s(0.,-2.)+s(0.,2.))*0.0625 + (s(-2.,-2.)+s(2.,-2.)+s(-2.,2.)+s(2.,2.))*0.03125;
  if(uPrefilter > 0.5){
    float br = max(c.r, max(c.g, c.b));
    float soft = clamp(br - 0.75, 0.0, 1.0); soft = soft*soft/2.0;
    c *= max(soft, br - 1.25) / max(br, 1e-4);
    c = min(c, vec3(18.0));
  }
  gl_FragColor = vec4(c,1.0);
}`,
    { tInput: u(null), uTexel: u(new THREE.Vector2()), uPrefilter: u(0) },
  );

  private upMat = shader(
    /* glsl */ `
uniform sampler2D tInput, tAdd; uniform vec2 uTexel;
vec3 s(float x, float y){ return texture2D(tInput, vUv + vec2(x,y)*uTexel).rgb; }
void main(){
  vec3 c = s(0.,0.)*4.0 + (s(-1.,0.)+s(1.,0.)+s(0.,-1.)+s(0.,1.))*2.0 + s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.);
  gl_FragColor = vec4(texture2D(tAdd, vUv).rgb + c/16.0*0.85, 1.0);
}`,
    { tInput: u(null), tAdd: u(null), uTexel: u(new THREE.Vector2()) },
  );

  private finalMat = shader(
    /* glsl */ `
uniform sampler2D tInput, tBloom, tRays;
uniform float uExposure, uBloom, uRays, uTime, uSpeed, uGrade, uFlash, uSat, uCon;
uniform vec3 uLift, uGamma, uGain, uShadow, uHigh;
vec3 aces(vec3 x){
  const mat3 i = mat3(0.59719,0.07600,0.02840, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
  const mat3 o = mat3(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
  vec3 v = i*x;
  vec3 a = v*(v+0.0245786)-0.000090537;
  vec3 b = v*(0.983729*v+0.4329510)+0.238081;
  return clamp(o*(a/b), 0.0, 1.0);
}
void main(){
  vec2 q = vUv - 0.5;
  float r2 = dot(q,q);
  vec2 ca = q * r2 * (0.004 + uSpeed*0.012) * uGrade;
  vec3 col;
  col.r = texture2D(tInput, vUv - ca).r;
  col.g = texture2D(tInput, vUv).g;
  col.b = texture2D(tInput, vUv + ca).b;
  // radial speed streaks at very high speed
  if(uSpeed > 0.02){
    float k = uSpeed*smoothstep(0.08, 0.45, r2);
    vec3 acc = col;
    for(int i=1;i<6;i++) acc += texture2D(tInput, vUv - q*float(i)*0.007*k).rgb;
    col = mix(col, acc/6.0, clamp(k*2.0,0.0,1.0));
  }
  col += texture2D(tBloom, vUv).rgb * uBloom * 0.22;
  col += texture2D(tRays, vUv).rgb * uRays;
  col = aces(col * uExposure * 1.05);
  col = pow(col, vec3(1.0/2.2));
  if(uGrade > 0.5){
    col = col*uGain + uLift*(1.0-col);
    col = pow(max(col,0.0), 1.0/uGamma);
    float l = dot(col, vec3(0.2126,0.7152,0.0722));
    col *= mix(uShadow, vec3(1.0), smoothstep(0.0, 0.55, l));
    col *= mix(vec3(1.0), uHigh, smoothstep(0.45, 1.0, l));
    l = dot(col, vec3(0.2126,0.7152,0.0722));
    col = mix(vec3(l), col, uSat);
    vec3 s = col*col*(3.0-2.0*col);
    col = mix(col, s, clamp((uCon-1.0)*2.2, 0.0, 1.0));
    col *= 1.0 - smoothstep(0.16, 0.62, r2)*0.5;
    col += (ign(gl_FragCoord.xy + fract(uTime*7.31)*113.0) - 0.5)*0.028;
  } else {
    col += (ign(gl_FragCoord.xy) - 0.5)/255.0;
  }
  col = mix(col, vec3(1.0,0.35,0.2), uFlash*smoothstep(0.05,0.5,r2));
  gl_FragColor = vec4(col, 1.0);
}`,
    {
      tInput: u(null), tBloom: u(null), tRays: u(null), uExposure: u(1), uBloom: u(1), uRays: u(1), uTime: u(0), uSpeed: u(0), uGrade: u(1), uFlash: u(0),
      uSat: u(1), uCon: u(1), uLift: u(new THREE.Vector3()), uGamma: u(new THREE.Vector3(1, 1, 1)), uGain: u(new THREE.Vector3(1, 1, 1)),
      uShadow: u(new THREE.Vector3(1, 1, 1)), uHigh: u(new THREE.Vector3(1, 1, 1)),
    },
  );

  private black: THREE.DataTexture;

  constructor(private renderer: THREE.WebGLRenderer, samples: number) {
    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples });
    this.sceneRT.depthTexture = new THREE.DepthTexture(2, 2, THREE.FloatType);
    for (let i = 0; i < 6; i++) {
      this.mips.push(this.rt());
      this.ups.push(this.rt());
    }
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.combineMat);
    this.quad.frustumCulled = false;
    this.qScene.add(this.quad);
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;
    this.setGrade("cinematic");
  }

  private rt(hdr = true) {
    return new THREE.WebGLRenderTarget(2, 2, { type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false });
  }

  setGrade(g: Grade) {
    const p = GRADES[g];
    const m = this.finalMat.uniforms;
    m.uLift.value.fromArray(p.lift);
    m.uGamma.value.fromArray(p.gamma);
    m.uGain.value.fromArray(p.gain);
    m.uShadow.value.fromArray(p.shadow);
    m.uHigh.value.fromArray(p.high);
    m.uSat.value = p.sat;
    m.uCon.value = p.con;
  }

  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    const half = (v: number, d = 2) => Math.max(1, Math.floor(v / d));
    this.sceneRT.setSize(w, h);
    this.hdrA.setSize(w, h);
    this.hdrB.setSize(w, h);
    for (const t of [this.aoRT, this.aoBlurRT, this.fogRT, this.fogBlurRT, this.dofRT]) t.setSize(half(w), half(h));
    this.raysA.setSize(half(w, 4), half(h, 4));
    this.raysB.setSize(half(w, 4), half(h, 4));
    let mw = w, mh = h;
    for (let i = 0; i < this.mips.length; i++) {
      mw = half(mw);
      mh = half(mh);
      this.mips[i].setSize(mw, mh);
      this.ups[i].setSize(mw, mh);
    }
    this.hasPrev = false;
  }

  /** Call on camera cuts so motion blur does not smear between unrelated views. */
  resetHistory() {
    this.hasPrev = false;
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qScene, this.qCam);
  }

  private depthUniforms(mat: THREE.ShaderMaterial, cam: THREE.PerspectiveCamera) {
    mat.uniforms.tDepth.value = this.sceneRT.depthTexture;
    mat.uniforms.uInvProj.value.copy(cam.projectionMatrixInverse);
    mat.uniforms.uCamWorld.value.copy(cam.matrixWorld);
  }

  render(fx: Effects, p: FrameParams) {
    const cam = p.camera;
    const { w, h } = this;

    const aoOn = fx.ao;
    if (aoOn) {
      this.depthUniforms(this.aoMat, cam);
      this.aoMat.uniforms.uProj.value.copy(cam.projectionMatrix);
      this.aoMat.uniforms.uTexel.value.set(1 / w, 1 / h);
      this.aoMat.uniforms.uSamples.value = this.aoSamples;
      this.pass(this.aoMat, this.aoRT);
      this.depthUniforms(this.blurMat, cam);
      this.blurMat.uniforms.tInput.value = this.aoRT.texture;
      this.blurMat.uniforms.uTexel.value.set(2 / w, 2 / h);
      this.pass(this.blurMat, this.aoBlurRT);
    }

    if (fx.volumetricFog) {
      this.depthUniforms(this.fogMat, cam);
      const m = this.fogMat.uniforms;
      const map = p.sun.shadow.map;
      m.uHasShadow.value = map ? 1 : 0;
      m.tShadow.value = map ? map.texture : this.black;
      m.uShadowMatrix.value.copy(p.sun.shadow.matrix);
      m.uSunDir.value.copy(p.sunDir);
      m.uFog.value.copy(p.fogColor);
      m.uFogSun.value.copy(p.fogSunColor);
      m.uDensity.value = p.fogDensity;
      m.uLampStrength.value = p.lampStrength;
      m.uTime.value = p.time;
      for (let i = 0; i < LAMP_COUNT; i++) m.uLamps.value[i].copy(p.lampPositions[i]);
      this.pass(this.fogMat, this.fogRT);
      // depth aware denoise of the ray marched volume
      this.depthUniforms(this.blurMat, cam);
      this.blurMat.uniforms.tInput.value = this.fogRT.texture;
      this.blurMat.uniforms.uTexel.value.set(2.4 / w, 2.4 / h);
      this.pass(this.blurMat, this.fogBlurRT);
    }

    this.depthUniforms(this.combineMat, cam);
    const cm = this.combineMat.uniforms;
    cm.tScene.value = this.sceneRT.texture;
    cm.tAO.value = aoOn ? this.aoBlurRT.texture : this.black;
    cm.uAO.value = aoOn ? 0.92 : 0;
    cm.tFog.value = fx.volumetricFog ? this.fogBlurRT.texture : this.black;
    cm.uFogOn.value = fx.volumetricFog ? 1 : 0;
    cm.uCarInv.value.copy(p.carInverse);
    this.pass(this.combineMat, this.hdrA);
    let current = this.hdrA;
    const other = () => (current === this.hdrA ? this.hdrB : this.hdrA);

    const viewProj = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (fx.motionBlur && this.hasPrev) {
      this.depthUniforms(this.motionMat, cam);
      const m = this.motionMat.uniforms;
      m.tInput.value = current.texture;
      m.uPrevVP.value.copy(this.prevViewProj);
      // fixed shutter: blur length should not grow when the frame rate drops
      m.uStrength.value = 0.85 * Math.min(1, 1 / 60 / Math.max(p.frameTime, 1e-3));
      const t = other();
      this.pass(this.motionMat, t);
      current = t;
    }
    this.prevViewProj.copy(viewProj);
    this.hasPrev = true;

    if (fx.dof) {
      this.depthUniforms(this.dofBlurMat, cam);
      const b = this.dofBlurMat.uniforms;
      b.tInput.value = current.texture;
      b.uTexel.value.set(1 / (w / 2), 1 / (h / 2));
      b.uFocus.value = p.focus;
      b.uStrength.value = p.dofStrength;
      this.pass(this.dofBlurMat, this.dofRT);
      this.depthUniforms(this.dofMixMat, cam);
      const m = this.dofMixMat.uniforms;
      m.tInput.value = current.texture;
      m.tBlur.value = this.dofRT.texture;
      m.uFocus.value = p.focus;
      m.uStrength.value = p.dofStrength;
      const t = other();
      this.pass(this.dofMixMat, t);
      current = t;
    }

    // god rays
    let rays = 0;
    let raysTex: THREE.Texture = this.black;
    if (fx.godRays) {
      const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      const facing = fwd.dot(p.sunDir);
      if (facing > 0.15) {
        const sp = camPos.addScaledVector(p.sunDir, 1000).project(cam);
        const sun = new THREE.Vector2(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
        const vis = THREE.MathUtils.smoothstep(facing, 0.15, 0.7);
        rays = p.rayStrength * vis;
        const m = this.rayMaskMat.uniforms;
        m.tInput.value = this.sceneRT.texture;
        m.tDepth.value = this.sceneRT.depthTexture;
        m.uSun.value.copy(sun);
        m.uAspect.value = w / h;
        m.uTint.value.copy(p.fogSunColor);
        this.pass(this.rayMaskMat, this.raysA);
        const b = this.rayBlurMat.uniforms;
        b.uSun.value.copy(sun);
        b.tInput.value = this.raysA.texture;
        b.uLength.value = 0.95;
        this.pass(this.rayBlurMat, this.raysB);
        b.tInput.value = this.raysB.texture;
        b.uLength.value = 0.35;
        this.pass(this.rayBlurMat, this.raysA);
        raysTex = this.raysA.texture;
      }
    }

    let bloomTex: THREE.Texture = this.black;
    if (fx.bloom) {
      let src = current.texture;
      let sw = w, sh = h;
      for (let i = 0; i < this.mips.length; i++) {
        const m = this.downMat.uniforms;
        m.tInput.value = src;
        m.uTexel.value.set(1 / sw, 1 / sh);
        m.uPrefilter.value = i === 0 ? 1 : 0;
        this.pass(this.downMat, this.mips[i]);
        src = this.mips[i].texture;
        sw = this.mips[i].width;
        sh = this.mips[i].height;
      }
      let acc = this.mips[this.mips.length - 1];
      for (let i = this.mips.length - 2; i >= 0; i--) {
        const m = this.upMat.uniforms;
        m.tInput.value = acc.texture;
        m.tAdd.value = this.mips[i].texture;
        m.uTexel.value.set(1 / acc.width, 1 / acc.height);
        this.pass(this.upMat, this.ups[i]);
        acc = this.ups[i];
      }
      bloomTex = acc.texture;
    }

    const f = this.finalMat.uniforms;
    f.tInput.value = current.texture;
    f.tBloom.value = bloomTex;
    f.tRays.value = raysTex;
    f.uExposure.value = p.exposure;
    f.uBloom.value = fx.bloom ? p.bloomStrength : 0;
    f.uRays.value = rays;
    f.uTime.value = p.time;
    f.uSpeed.value = fx.motionBlur ? THREE.MathUtils.clamp((p.speed - 45) / 50, 0, 1) : 0;
    f.uGrade.value = fx.colorGrading ? 1 : 0;
    f.uFlash.value = p.flash;
    this.pass(this.finalMat, null);
  }

  dispose() {
    for (const t of [this.sceneRT, this.aoRT, this.aoBlurRT, this.fogRT, this.fogBlurRT, this.hdrA, this.hdrB, this.dofRT, this.raysA, this.raysB, ...this.mips, ...this.ups]) t.dispose();
    for (const m of [this.aoMat, this.blurMat, this.fogMat, this.combineMat, this.motionMat, this.dofBlurMat, this.dofMixMat, this.rayMaskMat, this.rayBlurMat, this.downMat, this.upMat, this.finalMat]) m.dispose();
    this.black.dispose();
  }
}
