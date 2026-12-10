# 河南 · 3D 旅行景点导览

在线访问：<https://frankjingzhi.github.io/province3D/>

单文件 HTML 的 3D 旅游导览：真实地形 + 行政边界 + 水系，图钉按“王牌 / 5A / 精选”三层用高度和颜色区分；
可平移、缩放、旋转；自动导览逐站飞行，到站时当前图钉自身发光；侧栏可收起，收起后地图仍可操作。
每个景点含位置、看点、游玩 tips、实用信息与实拍照片（标注作者、许可与来源）。

## 目录

| 路径 | 内容 |
|---|---|
| `src/` | 前端源码（three.js r170） |
| `scripts/build.mjs` | 打包为单文件 `dist/henan-3d-guide.html` |
| `tools/` | 数据管线（地形、照片遴选、汇总、编码）与核验工具（逐站导览、闪烁、内嵌） |
| `data/attractions/` | 景点文案与照片遴选结果（`manifest.json`、`<id>.json`、`<id>.photos.json`） |
| `data/geo/` | 省界、市界 |
| `data/photos/` | 入选的实拍原图 |
| `build/terrain/` | 地形贴图与地理数据 |

## 本地构建

```bash
npm ci
node tools/assemble_data.mjs        # → build/attractions.json、build/excluded.json
python3 tools/encode_photos.py      # → build/photos/*.webp（需 Pillow）
node scripts/build.mjs              # → dist/henan-3d-guide.html
```

## 自动部署

推送到 `main` 后，GitHub Actions（`.github/workflows/deploy.yml`）会执行上述构建，并把 `dist/henan-3d-guide.html`
作为 `index.html` 发布到 GitHub Pages。

## 数据来源与署名

- 行政边界：阿里云 DataV.GeoAtlas
- 高程：AWS Terrain Tiles（Terrarium 编码）
- 水系：© OpenStreetMap contributors（经 OpenFreeMap 矢量瓦片）
- 照片：Wikimedia Commons，均为 CC 许可，逐张署名见应用内详情
- three.js r170（MIT）
