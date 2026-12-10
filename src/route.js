// 导览路线：沿站点串成一条贴地光带（虚线流动），已走过的路段更亮
import * as THREE from 'three';

export function createRouteLine(terrain) {
  const group = new THREE.Group();
  const uniforms = { uTime: { value: 0 }, uColor: { value: new THREE.Color('#ffd98a') }, uAlpha: { value: 0 }, uCur: { value: -1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    // 放在不透明队列里（transparent:false + 加色混合）：先于图钉绘制，这样路线光带会压在图钉下面，而不是盖住图钉
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute float aU; attribute float aSeg; varying float vU; varying float vV; varying float vSeg;
      void main(){ vU = aU; vV = uv.y; vSeg = aSeg; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uTime; uniform vec3 uColor; uniform float uAlpha; uniform float uCur;
      varying float vU; varying float vV; varying float vSeg;
      void main(){
        float d = fract(vU * 0.16 - uTime * 0.28);
        float dash = smoothstep(0.0, 0.12, d) * (1.0 - smoothstep(0.50, 0.62, d));
        float edge = 1.0 - abs(vV * 2.0 - 1.0);
        float done = step(vSeg + 0.5, uCur);
        float a = (0.10 + 0.55 * dash) * smoothstep(0.0, 0.55, edge) * mix(0.42, 1.0, done) * uAlpha;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
  let mesh = null;
  let alpha = 0, target = 0, cur = -1;

  function setRoute(pins, closed) {
    if (mesh) {
      group.remove(mesh);
      mesh.geometry.dispose();
      mesh = null;
    }
    if (!pins || pins.length < 2) return;
    const pts = pins.map((p) => new THREE.Vector3(p.x, 0, p.z));
    const curve = new THREE.CatmullRomCurve3(pts, !!closed, 'catmullrom', 0.35);
    const per = Math.max(8, Math.round(900 / pins.length));
    const N = pins.length * per;
    const samples = curve.getPoints(closed ? N : N);
    const pos = new Float32Array((samples.length) * 2 * 3);
    const uv = new Float32Array((samples.length) * 2 * 2);
    const aU = new Float32Array((samples.length) * 2);
    const aSeg = new Float32Array((samples.length) * 2);
    const idx = [];
    let dist = 0;
    const HW = 0.2;
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const q = samples[Math.min(samples.length - 1, i + 1)];
      const o = samples[Math.max(0, i - 1)];
      let dx = q.x - o.x, dz = q.z - o.z;
      const L = Math.hypot(dx, dz) || 1;
      dx /= L;
      dz /= L;
      if (i > 0) dist += Math.hypot(p.x - samples[i - 1].x, p.z - samples[i - 1].z);
      const y = terrain.surfaceY(p.x, p.z) + 0.3;
      pos.set([p.x - dz * HW, y, p.z + dx * HW, p.x + dz * HW, y, p.z - dx * HW], i * 6);
      uv.set([0, 0, 0, 1], i * 4);
      const seg = Math.min(pins.length - 1, Math.floor(i / per));
      aU[i * 2] = aU[i * 2 + 1] = dist;
      aSeg[i * 2] = aSeg[i * 2 + 1] = seg;
      if (i > 0) idx.push((i - 1) * 2, (i - 1) * 2 + 1, i * 2, (i - 1) * 2 + 1, i * 2 + 1, i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aU', new THREE.BufferAttribute(aU, 1));
    g.setAttribute('aSeg', new THREE.BufferAttribute(aSeg, 1));
    g.setIndex(idx);
    mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    setRoute,
    setVisible(v) {
      target = v ? 1 : 0;
    },
    setCurrent(i) {
      cur = i;
    },
    update(t, dt) {
      alpha += (target - alpha) * (1 - Math.exp(-dt * 6));
      uniforms.uTime.value = t;
      uniforms.uAlpha.value = alpha;
      uniforms.uCur.value += (cur - uniforms.uCur.value) * (1 - Math.exp(-dt * 5));
      if (mesh) mesh.visible = alpha > 0.01;
    },
  };
}
