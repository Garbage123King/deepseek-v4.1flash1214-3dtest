# Verdant Echo · 雾杉河谷

> 使用 **Three.js WebGPU + TSL** 打造的电影级实时森林河流场景。单文件构建，打开即看。

![Verdant Echo hero](docs/screenshots/hero.jpg)

<p align="center"><sub>1600×900 · Chrome 159 / WebGPU（AMD 核显）实时截取 · 未经后期修图</sub></p>

## 画面速览

| 河湾 · 侧逆光与蕨丛 | 俯瞰 · 河谷全景 |
| --- | --- |
| ![river bend](docs/screenshots/bank.jpg) | ![vista](docs/screenshots/vista.jpg) |
| **深潜 · Snell 窗与焦散** | **林冠 · 丁达尔光束** |
| ![underwater](docs/screenshots/underwater.jpg) | ![canopy](docs/screenshots/canopy.jpg) |

| 完整 UI（Tweakpane） | 水下 UI |
| --- | --- |
| ![ui](docs/screenshots/ui-hero.jpg) | ![underwater ui](docs/screenshots/ui-underwater.jpg) |

<p align="center">
  <img src="docs/screenshots/mobile.jpg" width="260" alt="mobile" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-panel.jpg" width="260" alt="mobile panel" />
</p>

## 亮点

- **WebGPU + TSL 全节点材质**：地形、植被、岩石、水体、天空、雾层、体积光与后期全部由 TSL 节点构建，WebGPU 为默认后端，WebGL2 自动回退。
- **动态水体**：平面反射（`ReflectorNode`）、离屏折射通道 + 深度重建、Beer–Lambert 深度吸收与散射、噪声梯度法线、岸线 / 礁石白沫、雨滴涟漪、焦散，以及水下 **Snell 窗 / 全反射** 切换。
- **两岸水下视觉**：相机沉入水面后，折射扰动、深度衰减、青绿分级、悬浮颗粒、气泡与水下光柱自动介入；`U` 一键往返。
- **电影级光效**：GTAO、屏幕空间体积神光、与太阳方向联动的体积光柱、Bloom、ACES 色调映射、分离色调、暗角、胶片颗粒、轻微色散。
- **动态降雨环境**：GPU 雨滴涟漪 + 环绕相机的雨丝；雨量、风、雾、萤火/飞絮、薄雾均可实时调节。
- **Tweakpane 调色台**：4 组、30+ 个实时参数（光照、大气、水体、镜头、后期与性能）。
- **5 个电影机位 + 自动巡游**：支持拖拽环视、滚轮推拉、右键平移，可在水面上下自由移动。
- **工程化优化**：三段式树木 LOD、`InstancedMesh`、反射通道图层剔除、半分辨率 AO / 反射 / 折射、自动分辨率；构建期生成 **BC3/DXT5 压缩噪声图集**。
- **单 HTML 交付**：`dist/index.html` 为 **1.21 MB**（gzip 382 KB），零外部请求，`file://` 双击直开。

## 立即体验

直接双击打开 **[dist/index.html](dist/index.html)**。

- 需要支持 WebGPU 的 Chrome / Edge（桌面版）并开启硬件加速。
- 仅支持 WebGL2 的环境可追加 `?webgl=1` 强制回退（已实测可用，画面一致）。
- 首次加载会依次显示“连接图形设备 / 种植冷杉林 / 注入河流与雨幕 / 编译体积光”等初始化进度，之后自动淡出。

### 操作

| 操作 | 说明 |
| --- | --- |
| 鼠标左键拖拽 | 环视（向下拖可越过水面，自动切换水下视觉） |
| 滚轮 / 右键拖拽 | 推拉 / 平移 |
| `1` – `5` | 溯流 / 俯瞰 / 河湾 / 深潜 / 林冠 |
| `U` | 水面上下快速切换 |
| `空格` | 开启 / 停止自动巡游 |
| `H` | 沉浸模式（隐藏全部 HUD） |
| `G` / 右上 `ATELIER` | 显示 / 隐藏 Tweakpane 调色台 |
| `P` | 暂停 / 继续场景时间（相机仍可操作） |

移动端默认收起调色台，点击右上角 `ATELIER` 展开；底部机位栏可横向滑动。

## 视觉与渲染管线

### 1. 场景与材质

- **地形**：144 × 236 m 高度场（约 9 万三角形），河道中心线与河床由函数统一描述；TSL 混合苔藓、草地、裸土、陡坡岩石、湿润河岸与河床沉积物。
- **植被**：冷杉（3 级 LOD）、蕨类、草丛、香蒲、倒木、漂浮落叶，全部程序化几何 + 顶点色 + 风摆 / 透光。
- **岩石**：焊接位移二十面体 × 3 档细节，水平方向世界空间噪声 + 苔藓 / 潮线湿润 / 水下藻类色，PBR 粗糙度随状态变化。
- **天空与远山**：TSL 渐变天空 + 太阳光晕/圆盘 + 卷云；三层预雾化山脊剪影。

### 2. 动态水体（`src/water.ts`）

- **平面反射**：`ReflectorNode`，虚拟相机禁用细节图层以降低反射通道开销。
- **屏幕折射**：隐藏水面后以 0.44 倍分辨率渲染不透明场景；片元中用 `screenUV` + 法线扰动采样，并结合深度纹理计算水面到场景的视深度差。
- **深度衰减**：按 RGB 不同吸收系数做指数透射（红光衰减最快），并叠加青绿散射。
- **岸线白沫**：由深度差（岸 / 礁石 / 卵石）驱动，噪声沿水流方向滚动。
- **表面法线**：压缩噪声图集高度场的有限差分梯度 + 长波涌动 + 雨滴环形涟漪；随距离逐渐平静，减少远处闪烁。
- **水下**：从下方观察时切换为平滑法线驱动的 Snell 窗（5-tap 柔化折射）+ 窗外全反射色，并叠加边缘亮环与白沫。

### 3. 大气与后期（`src/post.ts`）

- `PassNode` HDR 场景 → **GTAO** → **屏幕空间径向体积神光** → **Bloom** → 水下调色 / 深度雾 → 曝光 / 对比 / 饱和 / 分离色调 → 暗角 / 颗粒 → ACES 输出。
- 水下额外包含 UV 折射扰动、通道色散偏移与随深度渐亮的青绿雾。
- 水面以上另有 6 组与太阳方向实时联动的加法光柱卡片、7 层河面薄雾与太阳对齐的屏幕空间光束。

## 性能与优化

| 手段 | 实现 |
| --- | --- |
| 实例化 | 421 棵冷杉、2 790 草丛、346 蕨类、788 块岩石/卵石、130 片漂叶全部 `InstancedMesh` |
| 三级 LOD | 冷杉近景细枝针叶（~6 k 三角形）→ 中景裙层树冠 → 远景 11 层剪影；按相机距离惰性重分桶（`Spruce_LOD0/1/2`） |
| 纹理压缩 | `scripts/gen_texture.mjs` 构建期生成 256² 四通道噪声并编码为 **BC3 / DXT5 + 7 级 mip**（87 KB，约 4:1）；WebGPU / WebGL2 均直接上传，无 BC 支持时自动回退 128² DataTexture |
| 通道裁剪 | 草、蕨、卵石、粒子、雨、雾、光柱放在 Layer 1，平面反射虚拟相机不渲染这些对象，反射通道几何量大幅下降 |
| 半分辨率通道 | AO、平面反射、折射分别以 0.5 / 0.45 / 0.44 缩放渲染 |
| 动态分辨率 | `autoQuality` 开启时按实时 FPS 逐级降低内部像素比（0.92 → 0.70 实测收敛），帧率回升后缓慢恢复 |
| 体积控制 | 单文件 **1.21 MB**（gzip 382 KB），无外链字体、贴图、脚本；内嵌 BC3 图集仅约 114 KB |

### 实测数据（Chrome 159 headless · 1600×900 · AMD 核显）

| 场景 | 结果 |
| --- | --- |
| 默认自动质量（`high`，`autoQuality=true`） | 约 6 秒收敛到 DPR 0.70，稳定 **约 36.7 FPS**，控制台 0 错误 |
| 固定全分辨率 `high`（`auto=0&resolution=1`） | 12–26 FPS（取决于机位与植被覆盖），用于截取 1600×900 原图 |
| `medium` 质量 | 约 20–30 FPS（固定分辨率），三角面约 2.7–3.6 M / 帧（含各渲染通道） |
| 页面请求数 | **1**（仅 HTML 文档本身） |

> 数值来自本次测试机（AMD 核显）。独立显卡或更高分辨率屏幕会自动调整内部渲染比例；也可用 `?quality=medium|low` 或面板中的“渲染分辨率”滑杆手动控制。

## 参数与 URL

Tweakpane 调色台包含以下实时参数：

- **天光与大气**：阳光强度、太阳方位、太阳高度、晨雾浓度、体积神光、光柱强度、河面薄雾、降雨强度、林风、萤火 / 飞絮。
- **河流与水体**：波浪起伏、平面反射、折射扰动、清澈度 / 吸收、岸线白沫、雨点涟漪、水下焦散、水下能见衰减。
- **镜头与调色**：曝光、辉光强度 / 半径 / 阈值、环境光遮蔽、饱和度、对比度、暗角、色散、胶片颗粒、焦段缩放、时间流速。
- **性能**：渲染分辨率、动态分辨率、重置全部参数、复制参数 JSON。

URL 参数（便于分享与回归测试）：

| 参数 | 说明 |
| --- | --- |
| `?quality=low\|medium\|high\|ultra` | 质量档位（默认 `high`） |
| `?preset=hero\|vista\|bank\|underwater\|canopy` | 初始机位 |
| `?webgl=1` | 强制 WebGL2 后端 |
| `?resolution=1` / `?auto=0` | 关闭动态分辨率并固定内部像素比（截屏用） |
| `?ui=0` / `?panel=0` | 隐藏全部界面 / 仅隐藏调色台 |
| `?shot=1` | 截屏模式（关闭动态分辨率、允许参数覆盖） |
| `?<参数名>=<值>` | 覆盖任意调色参数，如 `?rain=1&sunAzimuth=35&contrast=1.2` |

## 工程结构

```text
.
├─ dist/index.html            # 单文件成品（内联 JS / CSS / BC3 图集）
├─ index.html                 # 页面骨架、HUD 与样式
├─ src/
│  ├─ main.ts                 # 初始化、相机 / 交互、Tweakpane、主循环、公共 API
│  ├─ config.ts               # 质量档位、默认参数、五个机位
│  ├─ world.ts                # 河道中心线 / 地形高度场 / 确定性噪声
│  ├─ geometry.ts             # 冷杉 3 级 LOD、蕨、草、香蒲、岩石、倒木、漂叶
│  ├─ materials.ts            # 地形 / 岩石 / 植被 / 天空 / 光柱 / 薄雾 TSL 材质
│  ├─ water.ts                # 动态水体材质与折射离屏通道
│  ├─ post.ts                 # GTAO / 神光 / Bloom / 水下与调色后期链
│  ├─ environment.ts          # 场景装配、散布、LOD 重分桶、雨、粒子、雾、光柱
│  ├─ tsl-utils.ts            # 焦散、柔边等共享 TSL 函数
│  ├─ texture.ts              # BC3 图集上传与回退
│  └─ generated/noiseAtlas.ts # 构建期生成的压缩图集（Base64）
├─ scripts/
│  ├─ gen_texture.mjs         # 噪声图集 → BC3/DXT5 + mip 编码
│  ├─ shoot.mjs               # Playwright 多机位截图与遥测
│  └─ verify.cjs              # Playwright 交互 / UI 自动验收
├─ docs/screenshots/          # README 使用的优化 JPEG 截图与迭代记录
└─ shots/                     # 本地原始 PNG / JSON 报告（已被 .gitignore 忽略）
```

## 构建与自动化验证

```bash
npm install

npm run dev        # 开发服务器 http://127.0.0.1:5173
npm run build      # 重新生成单文件 dist/index.html
npm run typecheck  # tsc --noEmit，当前 0 错误
npm run texture    # 重新生成 BC3 噪声图集

npm run shoot      # 默认截取五个机位到 shots/final_*.png
# 可选参数：--prefix=v2 --shots=hero,bank --quality=high --ui=0 --path="resolution=1"
npm run verify     # 机位切换 / 拖拽 / 水下往返 / 沉浸 / 面板 / 参数 / 巡游 自动验收
```

`npm run verify` 的断言结果写入 `shots/verify_report.json`，最近一次运行：**errors = 0**，机位、环视、水下往返、沉浸模式、面板开关、参数写入与自动巡游全部通过。

兼容性验证：

- `file:///.../dist/index.html`：WebGPU 正常启动，BC3 压缩图集生效。
- `?webgl=1`：WebGL2 后端渲染一致，BC3 图集通过 `WEBGL_compressed_texture_s3tc` 上传。
- 430 × 860 触屏视口：调色台默认收起，底部机位栏自适应，展开面板可滚动操作。

## 迭代记录

开发过程没有在第一版停下：使用 Playwright 在无头 Chrome（真实 WebGPU）中自动截取五个机位，对画面逐张检查并迭代了 **19 轮**，重点包括：

| 阶段 | 截图 | 主要改动 |
| --- | --- | --- |
| 01 基线 | ![iter1](docs/screenshots/iterations/iter-01.jpg) | 首版：河道、冷杉、水体、光柱、后期链路跑通；发现植被比例失真、水体噪声过大、后处理未生效等问题 |
| 02 构图 | ![iter2](docs/screenshots/iterations/iter-02.jpg) | 修正 TSL `Fn` 包裹、后处理生效；重排取景树与机位，改善前景遮挡 |
| 03 河湾 | ![iter3](docs/screenshots/iterations/iter-03.jpg) | 山脊、光柱、薄雾与岸线再平衡；河湾机位达到可用的侧逆光氛围 |
| 04 水体 | ![iter4](docs/screenshots/iterations/iter-04.jpg) | 重写水面法线与深度吸收，降低折射扰动，增加距离衰减；水下重建 Snell 窗 |
| 05 LOD | ![iter5](docs/screenshots/iterations/iter-05.jpg) | 对比并回退多版植被 LOD，最终采用“近景针叶枝 + 中景蕾丝裙层 + 远景剪影”；加入反射图层剔除与自动分辨率 |
| 06 定稿 | ![iter6](docs/screenshots/iterations/iter-06.jpg) | 完成水下光柱 / 颗粒、BC3 图集、移动端适配、最终调色与自动化验收 |

## 说明

- 视觉取向为**风格化写实 / 绘画感**的程序化森林：所有植被、岩石、图集与天空均在运行时或构建期由代码生成，没有使用外部模型或贴图素材。
- 源码使用 TypeScript 编写，`@types/three` 与 Tweakpane 的个别节点类型使用 `any` 做了最小化桥接；`npm run typecheck` 通过。
- 本仓库基于 [CC0 1.0](LICENSE) 许可发布。

<details>
<summary>原始需求与项目来源</summary>

本项目源自以下 3D 森林河流生成需求（仓库初始 README 记录）：

> 请使用Three.js、WebGPU和TSL，开发一个具有电影级视觉效果的可交互3D森林河流场景。创建高精度森林植被、岩石、河流和动态降雨环境；实现体积光、动态阴影、环境光遮蔽和物理材质；实现具有反射、折射、焦散和深度衰减效果的动态水体；支持摄像机在水面上下自由切换，模拟真实水下视觉效果；接入Tweakpane，将所有关键视觉参数暴露为实时调节滑块；使用Playwright自动截取不同机位的渲染画面，反复检查并优化视觉效果；使用LOD、实例化渲染、纹理压缩等方式优化性能；尽可能将最终场景打包为单个HTML文件，控制体积并保证浏览器流畅运行。不要在完成第一版后停止。持续进行渲染、截图、视觉检查和代码优化，直到画面达到预期效果。

</details>
