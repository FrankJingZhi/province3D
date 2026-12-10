// 数据装载：景点（build/attractions.json）、地理（build/terrain/geo.json）、贴图（data URI）
import attractions from '../build/attractions.json';
import geo from '../build/terrain/geo.json';

export { attractions, geo };
export const byId = new Map(attractions.map((a) => [a.id, a]));

/** 经纬度 → 世界坐标（与 tools/build_terrain.py 完全一致） */
export function project(lon, lat) {
  const p = geo.proj;
  return { x: (lon - p.lon0) * p.kx * p.u, z: -(lat - p.lat0) * p.ky * p.u };
}
/** 世界坐标 → 经纬度 */
export function unproject(x, z) {
  const p = geo.proj;
  return { lon: x / (p.kx * p.u) + p.lon0, lat: -z / (p.ky * p.u) + p.lat0 };
}
/** 世界坐标 → 贴图 UV（u 向东，v 向北） */
export function uvOf(x, z) {
  const b = geo.bounds;
  const lon = x / (geo.proj.kx * geo.proj.u) + geo.proj.lon0;
  const lat = -z / (geo.proj.ky * geo.proj.u) + geo.proj.lat0;
  return { u: (lon - b.lonMin) / (b.lonMax - b.lonMin), v: (lat - b.latMin) / (b.latMax - b.latMin) };
}
