// 全局配置：图钉层级、配色、导览路线与节奏
export const TIERS = {
  S: { key: 'S', name: '王牌', desc: '世界遗产 / 顶级 5A', color: '#ffc53d', stem: 5.4, head: 1.08, order: 0 },
  A: { key: 'A', name: '5A', desc: '国家 5A 级景区', color: '#ff5a4d', stem: 4.1, head: 0.92, order: 1 },
  B: { key: 'B', name: '精选', desc: '4A / 文博 / 城市地标', color: '#3dd6c6', stem: 3.0, head: 0.78, order: 2 },
};

// 导览顺序：自郑州出发，逆时针绕全省一圈（郑州→登封→洛阳→三门峡→南阳→驻马店→信阳→漯河→周口→商丘→开封→新乡→鹤壁→安阳→濮阳→焦作→济源→平顶山→许昌）
export const TOUR = [
  'zz-henanmuseum', 'zz-yellowriver', 'zz-onlyhenan',
  'zz-shaolin', 'zz-guangxingtai', 'zz-songyang', 'zz-kangbaiwan',
  'ly-longmen', 'ly-baima', 'ly-yingtianmen', 'ly-museum', 'ly-luoyi', 'ly-ertou', 'ly-xiaolangdi', 'ly-longtan', 'ly-laojunshan', 'ly-jiguandong', 'ly-baiyunshan',
  'smx-hanguguan', 'smx-dikengyuan', 'smx-guoguo',
  'ny-laojieling', 'ny-konglong', 'ny-neixiang', 'ny-wuhouci', 'ny-danjiang',
  'zmd-chayashan', 'zmd-nanhai',
  'xy-nanwanhu', 'xy-jigongshan',
  'lh-shalihe',
  'zk-taihaoling', 'zk-taiqinggong',
  'sq-gucheng', 'sq-mangdangshan',
  'kf-qingming', 'kf-kaifengfu', 'kf-daxiangguo', 'kf-tieita',
  'xx-baligou', 'xx-baoquan', 'xx-guoliang',
  'hb-yunmengshan', 'hb-xunxian',
  'ay-yinxu', 'ay-wenzibowuguan', 'ay-yuefei', 'ay-hongqiqu', 'ay-taihang',
  'py-qicheng',
  'jz-yuntaishan', 'jz-qingtianhe', 'jz-shennongshan', 'jz-chenjiagou',
  'jy-wangwushan',
  'pds-yaoshan',
  'xc-sanguo', 'xc-pangdonglai',
];

export const TOUR_CFG = {
  flyMs: 2400, // 镜头飞行时长（×1 速度）
  dwellMs: 7000, // 每站停留
  speeds: [1, 2, 3],
};

export const VIEW = {
  fov: 34,
  home: { dist: 172, theta: 0, phi: 0.80 },
  minDist: 13,
  maxDist: 250,
  minPhi: 0.06, // 接近俯视
  maxPhi: 1.22,
  stop: { dist: 34, phi: 0.86 }, // 导览到站时的镜头
};
