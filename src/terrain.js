// 地形：省域立体沙盘（高程网格 + 侧壁 + 发光边线 + 暗色底板）与背景
import * as THREE from 'three';
import { geo } from './data.js';

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('贴图解码失败'));
    img.src = src;
  });
}

function makeTexture(img, { srgb = false, aniso = 8 } = {}) {
  const t = new THREE.Texture(img);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

export async function createTerrain(assets, renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const [hImg, mImg, aImg, bImg] = await Promise.all([assets.height, assets.mask, assets.albedo, assets.base].map(loadImage));
  const maskTex = makeTexture(mImg, { aniso: 4 });
  const albedoTex = makeTexture(aImg, { srgb: true, aniso });
  const baseTex = makeTexture(bImg, { srgb: true, aniso: 4 });

  // ---- 高度图 → Float32（行 0 = 北）----
  const HM = geo.height.size;
  const cv = document.createElement('canvas');
  cv.width = cv.height = HM;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(hImg, 0, 0, HM, HM);
  const px = cx.getImageData(0, 0, HM, HM).data;
  const H = new Float32Array(HM * HM);
  const HMAX = geo.height.hmax;
  for (let i = 0; i < HM * HM; i++) {
    const v = px[i * 4] / 255;
    H[i] = v * v * HMAX;
  }
  const p = geo.proj;
  const M2U = (p.exag * p.u) / 1000; // 米 → 世界单位（已含垂直夸张）
  const W = p.world;
  function heightAt(x, z) {
    let fx = ((x + W / 2) / W) * (HM - 1);
    let fy = ((z + W / 2) / W) * (HM - 1);
    fx = Math.min(HM - 1.001, Math.max(0, fx));
    fy = Math.min(HM - 1.001, Math.max(0, fy));
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy;
    const a = H[iy * HM + ix], b = H[iy * HM + ix + 1], c = H[(iy + 1) * HM + ix], d = H[(iy + 1) * HM + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }
  const surfaceY = (x, z) => p.base + heightAt(x, z) * M2U;

  const group = new THREE.Group();

  // ---- 地形网格 ----
  const SEG = 420;
  const g = new THREE.PlaneGeometry(W, W, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, surfaceY(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const uniforms = {
    map: { value: albedoTex },
    mask: { value: maskTex },
    uLightDir: { value: new THREE.Vector3(-0.55, 0.72, -0.42).normalize() },
    uGlowPos: { value: new THREE.Vector3(0, 0, 0) },
    uGlowCol: { value: new THREE.Color('#ffd27a') },
    uGlowI: { value: 0 },
    uGlowR: { value: 2.4 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    alphaToCoverage: true,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){
        vUv = uv; vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map; uniform sampler2D mask;
      uniform vec3 uLightDir; uniform vec3 uGlowPos; uniform vec3 uGlowCol; uniform float uGlowI; uniform float uGlowR;
      varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){
        float m = texture2D(mask, vUv).r;
        float fw = fwidth(m) * 0.8 + 1e-4;
        float a = smoothstep(0.5 - fw, 0.5 + fw, m);
        if (a < 0.02) discard;
        vec3 base = texture2D(map, vUv).rgb;
        float ndl = clamp(dot(normalize(vN), uLightDir), 0.0, 1.0);
        vec3 col = base * (0.80 + 0.42 * ndl);
        float d = distance(vW.xz, uGlowPos.xz) / uGlowR;
        float gl = exp(-d * d * 0.5) * (1.0 - smoothstep(1.6, 2.6, d)) * uGlowI; // 紧支撑：2.6σ 之外严格为 0
        col += (base * 1.5 + vec3(0.04)) * uGlowCol * gl;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 1;
  group.add(mesh);

  // ---- 侧壁（沿省界从地表垂到基座）----
  const ol = geo.outline;
  const n = ol.length;
  const wpos = new Float32Array(n * 2 * 3);
  const wh = new Float32Array(n * 2);
  const widx = [];
  let per = 0;
  for (let i = 0; i < n; i++) {
    const [x, z] = ol[i];
    const top = surfaceY(x, z) + 0.04;
    wpos.set([x, 0, z, x, top, z], i * 6);
    wh[i * 2] = 0;
    wh[i * 2 + 1] = 1;
    per += Math.hypot(ol[(i + 1) % n][0] - x, ol[(i + 1) % n][1] - z);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    widx.push(i * 2, j * 2, i * 2 + 1, j * 2, j * 2 + 1, i * 2 + 1);
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.BufferAttribute(wpos, 3));
  wg.setAttribute('aH', new THREE.BufferAttribute(wh, 1));
  wg.setIndex(widx);
  const wallMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute float aH; varying float vH; varying float vS;
      void main(){ vH = aH; vS = position.x * 0.6 + position.z * 0.6; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `varying float vH; varying float vS;
      void main(){
        vec3 bot = vec3(0.016, 0.028, 0.055), mid = vec3(0.060, 0.098, 0.150), top = vec3(0.760, 0.560, 0.270);
        vec3 c = mix(bot, mid, smoothstep(0.0, 0.6, vH));
        c = mix(c, top, smoothstep(0.80, 1.0, vH));
        c *= 0.93 + 0.07 * sin(vH * 38.0 + sin(vS) * 2.0);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const wall = new THREE.Mesh(wg, wallMat);
  wall.renderOrder = 1;
  group.add(wall);

  // ---- 顶部发光边线（细管）----
  const pts = ol.map(([x, z]) => new THREE.Vector3(x, surfaceY(x, z) + 0.05, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.15);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(1400, n * 4), 0.085, 5, true), new THREE.MeshBasicMaterial({ color: '#ffe2a6' }));
  tube.renderOrder = 2;
  group.add(tube);

  // ---- 底板（省外暗色地形 + 边缘渐隐）----
  const baseMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: baseTex } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform sampler2D map; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(map, vUv).rgb;
        vec2 q = abs(vUv - 0.5) * 2.0;
        float e = max(q.x, q.y);
        float a = 1.0 - smoothstep(0.80, 0.985, e);
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  });
  const base = new THREE.Mesh(new THREE.PlaneGeometry(W, W).rotateX(-Math.PI / 2), baseMat);
  base.position.y = -0.02;
  base.renderOrder = 0;
  group.add(base);

  return {
    group,
    heightAt,
    surfaceY,
    perimeter: per,
    setGlow(x, z, intensity, color) {
      uniforms.uGlowPos.value.set(x, 0, z);
      uniforms.uGlowI.value = intensity;
      if (color) uniforms.uGlowCol.value.set(color);
    },
  };
}

/** 全屏背景：深色渐变 + 中心微光 + 抖动（避免色带闪烁） */
export function createBackground() {
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `varying vec2 vUv;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec3 top = vec3(0.020, 0.036, 0.070), bot = vec3(0.040, 0.066, 0.110);
        vec3 c = mix(bot, top, smoothstep(0.0, 1.0, vUv.y));
        vec2 q = vUv - vec2(0.5, 0.52);
        c += vec3(0.030, 0.052, 0.090) * exp(-dot(q, q) * 3.2);
        c *= 1.0 - 0.38 * smoothstep(0.35, 0.95, length(q) * 1.25);
        c += (hash(gl_FragCoord.xy) - 0.5) / 255.0 * 1.5;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  m.frustumCulled = false;
  m.renderOrder = -1000;
  return m;
}
