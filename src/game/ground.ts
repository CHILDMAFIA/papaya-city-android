import * as THREE from "three";
import { BLOCK, LAYER_NO_REFLECT } from "./constants";
import { asphaltMaps } from "./textures";

/** Mirror render of the scene about the road plane (y = 0). */
export class PlanarReflector {
  target: THREE.WebGLRenderTarget;
  camera = new THREE.PerspectiveCamera();
  matrix = new THREE.Matrix4();

  constructor(w: number, h: number) {
    this.target = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
  }

  setSize(w: number, h: number) {
    this.target.setSize(w, h);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera) {
    const v = this.camera;
    const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    v.position.set(pos.x, -pos.y, pos.z);
    v.up.set(up.x, -up.y, up.z);
    v.lookAt(pos.x + fwd.x, -(pos.y + fwd.y), pos.z + fwd.z);
    v.far = cam.far;
    v.near = cam.near;
    v.updateMatrixWorld();
    v.projectionMatrix.copy(cam.projectionMatrix);
    v.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    v.layers.set(0);

    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(v.projectionMatrix);
    this.matrix.multiply(v.matrixWorldInverse);

    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, v);
    renderer.setRenderTarget(prev);
  }

  dispose() {
    this.target.dispose();
  }
}

export class Ground {
  mesh: THREE.Mesh;
  uniforms = {
    uRoughTex: { value: null as THREE.Texture | null },
    uAsphalt: { value: null as THREE.Texture | null },
    uAsphaltN: { value: null as THREE.Texture | null },
    uReflMap: { value: null as THREE.Texture | null },
    uReflMatrix: { value: new THREE.Matrix4() },
    uRefl: { value: 1 },
    uWet: { value: 0.85 },
    uLamp: { value: 0 },
    uRoughOn: { value: 1 },
    uRain: { value: 0 },
    uTime: { value: 0 },
    uEnvSpec: { value: 0.35 },
  };
  material: THREE.MeshStandardMaterial;

  constructor() {
    const maps = asphaltMaps();
    this.uniforms.uRoughTex.value = maps.rough;
    this.uniforms.uAsphalt.value = maps.albedo;
    this.uniforms.uAsphaltN.value = maps.normal;

    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWorldG;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorldG = (modelMatrix * vec4(transformed,1.0)).xyz;");

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          /* glsl */ `#include <common>
varying vec3 vWorldG;
uniform sampler2D uRoughTex, uAsphalt, uAsphaltN, uReflMap;
uniform mat4 uReflMatrix;
uniform float uRefl, uWet, uLamp, uRoughOn, uRain, uTime, uEnvSpec;
#define BLK ${BLOCK.toFixed(1)}
float gPuddle; vec3 gWN;
float band(float v, float c, float hw){ float w = fwidth(v)+1e-4; return 1.0 - smoothstep(hw-w, hw+w, abs(v-c)); }
float rangeAA(float v, float a, float b){ float w = fwidth(v)+1e-4; return smoothstep(a-w,a+w,v) * (1.0-smoothstep(b-w,b+w,v)); }
float gh(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
vec2 ripple(vec2 p){
  vec2 acc = vec2(0.0);
  for(int k=0;k<2;k++){
    vec2 q = p*(1.7+float(k)*0.9) + float(k)*3.1;
    vec2 id = floor(q); vec2 f = fract(q)-0.5;
    float t = fract(uTime*1.3 + gh(id));
    vec2 c = (vec2(gh(id+1.3), gh(id+7.1))-0.5)*0.5;
    float d = length(f-c);
    float ring = sin((d - t*0.5)*42.0) * smoothstep(0.08,0.0,abs(d-t*0.5)) * (1.0-t);
    acc += normalize(f-c+1e-4)*ring;
  }
  return acc;
}
float lampPool(vec2 p){
  // nearest lamps for both road directions
  float acc = 0.0;
  for(int a=0;a<2;a++){
    float across = a==0 ? p.x : p.y;
    float along = a==0 ? p.y : p.x;
    float d = abs(across - BLK*floor(across/BLK+0.5));
    float l = mod(along, BLK);
    float m = clamp(floor(l/24.0+0.5), 1.0, 3.0)*24.0;
    vec2 q = vec2(d - 7.8, l - m);
    acc += 1.0/(1.0+dot(q,q)*0.055) * smoothstep(17.0, 4.0, length(q));
  }
  return acc;
}
`,
        )
        .replace(
          "#include <map_fragment>",
          /* glsl */ `
vec2 wp = vWorldG.xz;
vec3 asp = texture2D(uAsphalt, wp/6.0).rgb;
float macro = texture2D(uRoughTex, wp/67.0).g;
asp *= 0.62 + macro*0.75;
float lx = wp.x - BLK*floor(wp.x/BLK+0.5);
float lz = wp.y - BLK*floor(wp.y/BLK+0.5);
bool onNS = abs(lx) < 9.0, onEW = abs(lz) < 9.0;
float white = 0.0, yellow = 0.0;
if(!(onNS && onEW) && (onNS || onEW)){
  float across = onNS ? lx : lz;
  float alongC = onNS ? lz : lx;
  float aa = abs(across);
  float dist = abs(alongC);
  float world = onNS ? wp.y : wp.x;
  if(dist > 13.9){
    yellow += band(aa, 0.17, 0.065);
    white += band(aa, 4.05, 0.07) * step(fract(world/6.0), 0.5);
    white += band(aa, 8.15, 0.08);
  }
  // crosswalk
  white += rangeAA(dist, 10.0, 12.8) * step(fract(across/1.15), 0.52) * step(aa, 8.4);
  // stop line on the approach side (right hand traffic)
  float approach = onNS ? step(0.0, lx*lz) : step(0.0, -lx*lz);
  white += rangeAA(dist, 13.35, 13.85) * step(aa, 8.2) * step(0.25, aa) * approach;
}
float wear = 0.55 + 0.45*smoothstep(0.25, 0.75, texture2D(uAsphalt, wp/2.3).r*6.0 + macro*0.4);
vec3 col = asp;
col = mix(col, vec3(0.62,0.62,0.6), clamp(white,0.0,1.0)*wear);
col = mix(col, vec3(0.7,0.4,0.03), clamp(yellow,0.0,1.0)*wear);
// manhole covers & tyre darkening in lanes
vec2 cell = floor(wp/vec2(23.0,31.0));
vec2 mh = (cell + 0.25 + 0.5*vec2(gh(cell), gh(cell+5.0)))*vec2(23.0,31.0);
float md = length(wp - mh);
if((onNS||onEW) && md < 0.55){
  float ring = step(0.44, md) + step(0.5, fract(wp.x*7.0))*step(0.5, fract(wp.y*7.0));
  col = vec3(0.028 + ring*0.03);
}
float laneA = onNS ? abs(lx) : abs(lz);
if(onNS != onEW) col *= 1.0 - 0.18*(band(laneA,1.25,0.4)+band(laneA,2.95,0.4)+band(laneA,5.05,0.4)+band(laneA,6.75,0.4));
diffuseColor.rgb = col;
`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          /* glsl */ `
vec4 rt1 = texture2D(uRoughTex, wp/8.0);
vec4 rt2 = texture2D(uRoughTex, wp/53.0 + 0.37);
// gutters hold more water than the crown of the road
float gutter = onNS ? smoothstep(6.5, 8.8, abs(lx)) : onEW ? smoothstep(6.5, 8.8, abs(lz)) : 0.0;
gPuddle = clamp(rt2.r*1.15 + gutter*rt1.g*0.8 - 0.05 + uRain*0.25, 0.0, 1.0) * uRoughOn;
float roughnessFactor = mix(0.74, clamp(rt1.g*0.95, 0.28, 0.95), uRoughOn);
roughnessFactor = mix(roughnessFactor, 0.5, (white+yellow > 0.5) ? 0.6 : 0.0);
roughnessFactor = mix(roughnessFactor, 0.035, gPuddle*uWet);
diffuseColor.rgb *= 1.0 - 0.45*gPuddle*uWet;
`,
        )
        .replace(
          "#include <normal_fragment_maps>",
          /* glsl */ `
vec3 tn = texture2D(uAsphaltN, wp/6.0).xyz*2.0-1.0;
float flatK = 1.0 - gPuddle*0.93;
gWN = vec3(tn.x*0.65*flatK, 1.0, -tn.y*0.65*flatK);
if(uRain > 0.0){
  float fade = 1.0 - smoothstep(18.0, 45.0, distance(cameraPosition.xz, wp));
  if(fade > 0.0){ vec2 rp = ripple(wp*1.4)*fade*uRain; gWN.xz += rp*0.35*(0.3+gPuddle); }
}
gWN = normalize(gWN);
normal = normalize((viewMatrix * vec4(gWN, 0.0)).xyz);
`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          /* glsl */ `
totalEmissiveRadiance += (diffuseColor.rgb*1.6 + 0.012) * vec3(1.0,0.66,0.34) * lampPool(wp) * uLamp * 1.25;
`,
        )
        .replace("#include <lights_fragment_maps>", "#include <lights_fragment_maps>\nradiance *= uEnvSpec;")
        .replace(
          "#include <opaque_fragment>",
          /* glsl */ `
if(uRefl > 0.0){
  vec4 rc = uReflMatrix * vec4(vWorldG, 1.0);
  vec2 ruv = rc.xy / rc.w + gWN.xz * vec2(0.045, 0.045) * (1.0 - gPuddle*0.7);
  float rgh = roughnessFactor;
  float lod = clamp(rgh*6.5, 0.0, 5.5);
  vec3 refl = vec3(0.0); float ws = 0.0;
  // vertically stretched blur, like real wet asphalt
  float spread = 0.004 + rgh*rgh*0.075;
  float jit = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))) - 0.5;
  for(int k=-3;k<=3;k++){
    float w = 1.0 - abs(float(k))/4.0;
    vec2 o = vec2(jit*rgh*0.006, (float(k)+jit*0.9)*spread);
    refl += textureLod(uReflMap, clamp(ruv+o, 0.001, 0.999), lod).rgb * w; ws += w;
  }
  refl /= ws;
  vec3 V = normalize(cameraPosition - vWorldG);
  float ct = clamp(dot(V, vec3(0.0,1.0,0.0)), 0.0, 1.0);
  float F = 0.035 + 0.965*pow(1.0-ct, 4.0);
  float wetness = mix(0.28*uWet, 1.0, gPuddle*uWet);
  float str = clamp(F*1.5 + gPuddle*uWet*0.16, 0.0, 0.92) * wetness * (1.0 - rgh*0.55) * uRefl;
  outgoingLight = outgoingLight*(1.0 - str*0.55) + refl*str;
}
#include <opaque_fragment>
`,
        );
    };

    const geo = new THREE.PlaneGeometry(1400, 1400, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.layers.set(LAYER_NO_REFLECT);
  }

  update(px: number, pz: number) {
    this.mesh.position.set(Math.round(px / BLOCK) * BLOCK, 0, Math.round(pz / BLOCK) * BLOCK);
  }
}
