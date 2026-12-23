# 前端性能：设计与验收

画布、实例视图在大图（几百张卡）下还能跟手，靠的是下面几样自己做的东西。这份文档写它们**为什么这么做、边界在哪、怎么验**；
改到相关代码前先读一遍，改完按「验收」一节量一次。

## 开销从哪来

宿主页面有一条带 `:has()` 的样式规则。它的后果是：**视图里插入或摘掉任何一个元素，整页样式都要重算**，重算的开销和页面上的元素数成正比
（400 张卡全挂着时一次约 400ms）。改文字、改大多数属性不会触发整页重算；例外是 `:has()` 里写到的属性——
页面上任何一个元素翻这种属性，都和插拔一样整页重算（「触发」页几千个元素时一次约 25ms）。量过的有：`data-open`、`role`、
`data-slot`（宿主的规则，改不了）、`data-display`；`hidden`、`class`、`style`、`aria-expanded` 和其余 `data-*` 不会。
所以开合状态写 `data-opened` 不写 `data-open`，自己的 `:has()` 里也不写会来回翻的属性（`tests/client/cssModules.spec.ts` 查）。
平移每帧都会改视口的内联 `style`，CSS 也别通过祖先的 `[style]` 匹配后代。图标要跟着颜色变量走，可以直接读变量。

所以前端的性能问题几乎都归结为两件事：

1. **页面上的元素太多**：每次重算都贵。→ 只挂视口附近的卡片和线（[只挂视口附近的](#只挂视口附近的)）。
2. **热路径上插拔元素**：打字、拖动、平移、轮询时每帧都在插拔。→ 只改属性 / 文字，算出来一样的就沿用（[打字](#打字不卡)、[比较与共享](#比较与结构共享)）。

另外几条机制上的事实：

- `element.animate()` 会当场把同一次提交里挂起的样式改动一起算掉（强制同步样式重算），热路径上别调。
- React 的受控 `<textarea value>` 值一变就跟着改 `defaultValue`，重写里面的文字子节点（一次插拔）。
- 子元素、伪元素上把不继承的属性写成 `inherit`（如 `border-radius: inherit`），父元素每算一次样式，整棵子树都跟着重算。
  卡片进场、飞回、悬停浮起时父元素每帧都在算，100 张卡的图上切编辑 / 展示一帧要多算几千个元素。
  要跟父元素一样的圆角，父元素写进 `--wl-r-self`，子元素读变量（见 `faces/card.module.css`）。
- `::selection` 只写在根上（`.root::selection`，里面的自己继承），不写 `.root ::selection`：后一种给每个元素各算一份，
  而且任何元素的样式一变，它里面的整棵都跟着重算（工作流中心右栏一次过渡多算两遍、共三千多个元素）。
- 过渡中（`:active-view-transition-type(…)`）的规则最右边别写 `*`：过渡开始、结束时整页重算（约 7600 个元素、110ms）。
  要动的几块由 `usePaneTransition` 的 `body` 放动画；只给过渡层用的变量写在 `::view-transition` 上，不写在外框上。
- `el.animate(null, ms)` 这样的空动画交不给合成器，放着时页面每帧都要在主线程走一遍；要等动画放完就等真的那几段。
- 挂在视图根上来回换的类，后代选择器最右边别是 `:not(...)`（如 `.x .viewport > :not(.nodes)`）：
  浏览器认不出会碰到哪些元素，换一次类整个视图重算（一次几十毫秒）；把要管的几层按类名点出来。
- `:has()` 放在祖先位置（`.node:has(.a) .b`）时，即使里面只写类名，画布里每插拔一个元素也要多查一遍
  （宿主那两组规则不在时，一次从约 1ms 涨到约 4.6ms）。要按"卡里有没有某个东西"改样式，就由组件给那张卡挂类
  （拖线时两头的卡片：`Canvas` 的 `markDragEnds`）。
- 挂上时别在 layout effect 里读尺寸（`scrollHeight`、`clientWidth` 这些）：一次挂上一批展示卡时，每张读一次、
  改一次就逼浏览器提前把整页样式和排版算一遍。要量就交给 `ResizeObserver`，它在排版之后、画出来之前回调，赶得上第一帧。

画布上的流动光带每道用一个渐变短条和一个动画。按原路径等距取样，沿行进方向旋转，两端收短、淡入淡出。
动画只动位移、旋转、缩放和透明度，平移和缩放时暂停，拖卡片时藏起，停稳后再按最终的线布局。
39 卡实例的 20 道光带与 0.11.1 对照，动画从 320 个降到 20 个。同一隔离 Chrome 各量两次，静置时浏览器各进程
合计 CPU 时间少 63% / 54%，短幅平移主线程总任务少 12% / 15%，帧间隔 p95 都是 7.1ms，平移中零插拔。

工作流中心右栏换选中项时，标签文字和图标立即更新，底板单独用 `clip-path` 伸缩，不裁文字。横移用 `translate`，邻项空间不足时优先让文字不重叠。工作流标签按身份复用；移除的标签只在有空间时留影子，原地淡出，有冲突的滑动或入场等它让开位置。实例冷读共用同一份请求，读好图和触发记录再换选中项，不在两项之间挂一轮占位。动效不逐帧写宽度，也不用于画布的打字或拖动路径。

触发器与实例详情的图标共用 `ui/motion/MorphGlyph.tsx`：每组图标的轮廓、笔画各自对齐路径命令，缺少的笔画收成一点；只换同一个元素的剪裁路径，浏览器用 CSS transition 插值，连切从中间形状接着走。切换实例更短，只有同一实例真的完成才放慢。减弱动效时直接换轮廓，不支持路径剪裁时保留原 SVG。

触发器的「节律」固定网格，标记用不占布局的行内覆盖层；先复用同日同小时同结果的点，切换对象才配对相邻小时。只改标记的位移、缩放和透明度，不量 DOM、不在每帧写样式；新近况还没读到时保留上一组标记但不展示旧提示，轮询结果不变时不会插拔标记。

「概览」统计数字以每格右端为个位锚点，进退位不横移；收到真实读数才更新，增减只滚动变动的数位，不逐帧计算计数、量取尺寸或改布局。快切回旧值时仍在退场的字形可以沿用，减弱动效时直接显示新值。

触发器「时间线」的红点退场时只保留计数原先占的宽度，不显示旧数字；透明度过渡结束后才换布局，右侧页签在同一次提交里记下位移并交给浏览器过渡，不逐帧改宽度。

编辑 / 展示模式切换时，新画布露面后旧画布藏着挂到新画布的进场放完才卸：卸一整块画布是一帧长帧（小图几十毫秒、400 张卡几百毫秒），放在进场途中会吃掉一截动画；进场途中切回去就直接接着用它，不重新挂。藏着的槽位必须带 `content-visibility: hidden`：只是透明的话，每帧绘制前的准备还要把它整棵走一遍，小图上一次切换主线程多约 90ms。两个方向中途切回完全对称：立即唤醒仍挂在 DOM 里的目标画布，批量读出当前画布卡片此刻的实时位置后，由目标画布自己的卡片直接起飞落位（切回展示时连线先收着、快到位再重长，长完才卸编辑画布），不存在停稳后再硬切画布的突变。性能场景里「切到展示模式」「切回编辑模式」等旧画布卸掉才停表，这一帧量得到。400 张卡量过（和改前交替，各取平均）：切到展示主线程合计 2471 → 2289ms；切回编辑 1448 → 1564ms，多出来的是落位飞行多画的十几帧，样式计算没有变多，最长一帧 958 → 755ms。

## 总览

| 问题 | 做法 | 代码 |
|---|---|---|
| 元素太多 | 只挂视口附近一块区域里的卡片和线，区域有滞后 | `model/cull.ts`、`ui/canvas/hooks/useCulling.ts` |
| 没挂的卡片也要参与看全图、整理排版 | 卡片尺寸表跟着画布走，看全图按文档坐标算 | `model/canvasGeometry.ts`、`ui/canvas/hooks/useCanvasGeometry.ts` |
| 展示卡摘下再挂回来要重读、闪「读取中」 | 读取结果按「目标 + 信号」缓存，看过的展示区直接挂内容 | `app/readCache.ts`、`ui/display/ResourceDisplay.tsx` |
| 打字时整张图重算 | 结构、走线没变就沿用；检查结果晚一拍、保存前当场再查；草稿停手再存 | `model/docShape.ts`、`app/useStable.ts`、`app/useRunGraph.ts` |
| 打字时 textarea 每个字插拔一次 | 只改 `value` | `ui/kit/TextArea.tsx` |
| 换字动效强制样式重算 | 换属性重放 CSS 动画 | `ui/motion/swapText.tsx` |
| 每帧序列化比较、轮询换掉整份对象 | 逐项比较、结构共享、草稿写时复制 | `model/samePlain.ts`、`model/runDraft.ts` |
| 拖卡片时每条线都按几十个采样点和每张卡比 | 先按贝塞尔控制点围出的框筛卡 | `model/route.ts` |
| 改动比对逐条往前找连线 | 按 id 建表；没换的对象直接跳过 | `shared/graphDiff.ts` |
| 每次列工作流都把每张图读、解析、校验一遍 | 按文件身份记着每张图的结论；并行读 | `host/store/repoList.ts` |
| 轮询、改完后的刷新叠在一起，旧结果盖掉新的 | 刷新排成一条队，路上有请求时只再排一次 | `app/refresher.ts`、`app/useRefresher.ts` |
| 存完一张图，下次点开切换下拉时整列重排 | 存完就地把这一行记成刚存过 | `model/catalog.ts` |
| 抓起卡片那一下打开右侧面板，头几帧卡住 | 拖动的卡片松手时才选中 | `ui/canvas/Canvas.tsx` |
| 切编辑 / 展示时卸旧画布的长帧落在进场途中 | 旧画布藏着挂到进场放完再卸，藏着时跳过渲染 | `ui/show/useCanvasModeSwitch.ts`、`ui/chrome/frame.module.css` |
| 提交期同步强排拖慢选卡、换图、切展示 | `scrollFade` / `ShowLineMark` / `useOverflow` 改由 `ResizeObserver` 批处理（平移与切图期延后）；`legendSwap` / `PickThumb` / `useSwap` 延后量取并避开浮动面板的 `pinOver` | `ui/kit/scrollFade.ts`、`ui/show/ShowLineMark.tsx`、`ui/display/views/follow.ts`、`ui/chrome/legendSwap.ts`、`ui/motion/thumb.tsx`、`ui/motion/swap.tsx` |
| 版本很多的工作流换过来、打开导出时一下占满主线程（98 版切过去最忙的 500ms 从约 50% 降到约 30%，打开导出从 64% 降到 31%） | 时间线（版本页、导出页）只挂看得见的一屏，滚到末尾再往下接，高度先占住；收回的影子等排完版再做，不带看不见的按钮，放进列表末尾单独一层，摆上、拿走不牵动各行；叠放次序等各行的位移放完再还原，不另放空动画当表 | `model/growingRows.ts`、`app/useGrowingRows.ts`、`ui/versions/VersionTimeline.tsx`、`ui/motion/unroll.ts`、`ui/motion/flip.ts` |
| 列表变高矮、滚到两头时框里每个元素都重算样式 | 上下渐隐直接写 `mask-image`，不用会继承的自定义属性；值没变不写，放得下就不要遮罩 | `ui/kit/scrollFade.ts` |
| 选卡、切卡、取消选中触发全图边改类、光带与右栏插拔 | 聚光灯压暗下沉到画布根 `data-spotlight` CSS；步骤间切卡复用 `NodePanel`；`InspectorSlot` 常驻右栏槽位（收起走合成器退场后 `content-visibility: hidden`、不摘 DOM，切卡改用 `.panel[data-swap] > .body` 原地过渡不克隆影子）；`FlowStreaks` 改由标签层 DOM 槽位池复用、不摘 DOM；未激活的边不订阅移动/遮盖上下文 | `ui/canvas/canvas.module.css`、`ui/canvas/flow/buildEdges.ts`、`ui/chrome/InspectorSlot.tsx`、`ui/shell/workflowView/InspectorPanes.tsx`、`ui/motion/swap.tsx`、`ui/editor/Inspector.tsx`、`ui/faces/streakPool.ts`、`ui/faces/FlowStreaks.tsx` |
| 点节点聚焦并平移画布（`revealNode` / `locate`）掉帧与中途卡顿 | 程序平移与定位显式走 `PAN_TRANSITION`（`interpolate: 'linear'` + 三次缓出），消除 `d3.interpolateZoom` 默认先缩小再放大弧线引发的每帧重光栅化、缩放抖动与误触发裁剪；`revealNode` 改按画布几何与 `viewportStore` 尺寸纯算术算偏移（零 DOM 量取）；程序飞行态与手动拖拽态解耦（`usePanThrough` 不在程序平移时翻 `.root[data-panning]`），飞行中不中途挂过客区域，视野仍被已挂区全覆盖时把 `'later'` 重新定区推迟 220ms 至右栏入场落定后；`prewarmStreakPool` 在画布初始化时预热 6 枚空闲光带槽位；`FadeRing` 与步骤卡 `roleTag` 常驻单层不插拔 DOM、资源卡平移中忽略悬停；`useResizeFlip` 直接按 `ResizeObserverEntry` 判隐藏且平移期延后量取；`Inspector` 按节点种类复用面板、保活分组容器，`RunView` 右栏接入 `InspectorSlot` 并复用 `RunStepDetail` | `app/reveal.ts`、`model/cull.ts`、`ui/motion/canvasMoving.ts`、`ui/canvas/hooks/useCulling.ts`、`ui/shell/workflowView/usePanThrough.ts`、`ui/faces/streakPool.ts`、`ui/motion/marks.tsx`、`ui/canvas/cards/StepCard.tsx`、`ui/canvas/cards/ResourceCard.tsx`、`ui/motion/flip.ts`、`ui/editor/Inspector.tsx`、`ui/run/RunView.tsx` |
| 切换列表隐藏/展开或换图时逐行重排 | `useFlip` / `useResizeFlip` 在隐藏祖先下跳过量取并清空基线（提交期微任务只查 DOM 属性不读 `clientHeight`）；可见项读写彻底分离并用算术筛可视区，消除逐行 `getBoundingClientRect` 交替强排 | `ui/motion/flip.ts` |
| 编辑 ↔ 展示模式切换时同步 `focus()` 与图例重排 | `useCanvasModeSwitch` 将 `transferFocus` 延后到 `afterPaint`；`legendSwap` 在画布停稳且完成绘制后再采基线快照 | `ui/show/useCanvasModeSwitch.ts`、`ui/chrome/legendSwap.ts` |
| 连续滚轮缩放中途反复重挂与重渲染 | `ZoomPercent` 独立成叶组件；`holdCanvasMove` 跨滚轮间隙保持移动态合并裁剪；`publishZoom` 量化限幅且仅落在连线层；缩放留白随 `zoom` 收敛并推迟缩小中途重挂 | `ui/chrome/Dock.tsx`、`ui/motion/canvasMoving.ts`、`ui/canvas/hooks/useWheelZoom.ts`、`model/cull.ts` |
| 换图双轮挂载与局部量尺寸全图重算走线 | 换图同步预估目标视口并立即切裁剪区域；先裁剪再构造节点/边视图数组；`buildRoutes` 将 `RouteBase` 增量复用扩展到尺寸变化；`nudge` 按轴预排序与按簇预筛障碍框 | `ui/canvas/hooks/useCanvasGeometry.ts`、`ui/canvas/hooks/useCulling.ts`、`ui/canvas/flow/buildNodes.ts`、`ui/canvas/flow/buildRoutes.ts`、`model/nudge.ts` |
| 展示模式 DOM 庞大且平移误触悬停 | `ShowLinkPool` 池化悬停虚线遮罩（大图零初始挂载）；`cullShowLayout` 放大时视口裁剪（全图走 O(1) 快速通道）；拖动中抑制 `ShowScene` 悬停重渲染 | `ui/show/ShowLinkPool.tsx`、`model/showCull.ts`、`ui/show/ShowScene.tsx`、`ui/show/ShowCanvas.tsx` |
| 工作流中心切页与左栏切项卡顿（触发器多时更明显） | 顶栏选中与内容切换拆开、连切短暂合并跳过中间页；四个主页签常驻槽位（始终绝对定位、`content-visibility: hidden` + `visibility: hidden`，不翻 `inert`）且隐藏期停轮询与重绘；换页采用合成器两层定向滑移（旧页退场期冻结子树、热页进场落定后再静默刷新）；左栏点选由 `model/hubPick.ts` + `app/useHubPick.ts` 统一拆成「左栏高亮（鼠标按下即移动底块并首帧更新文字态）」与「右栏详情（让出一帧再启动限时 160ms 预读并合并连点，保留右栏全部过渡动画）」；四页左栏与行组件 memo 化并移除触发详情页签无谓 `key` 重建；列表行屏外 `content-visibility: auto`；`ListThumb` / `PaneTabs` / `useFlip` / `useTagMotion` 去掉提交期同步重排；主机侧 `trigger/all` 批量查库、`run/list` 与 `memory/list` 按文件身份缓存并行读 | `model/hubSwitch.ts`、`model/hubPick.ts`、`app/hubCache.ts`、`app/useHubPick.ts`、`ui/hub/HubDialog.tsx`、`ui/hub/hubSlot.tsx`、`ui/hub/hubDialog.module.css`、`ui/hub/list/GroupedList.tsx`、`ui/hub/list/HubRow.tsx`、`ui/motion/thumb.tsx`、`host/triggers/service.ts`、`host/runs/runCore.ts`、`host/store/memories.ts` |

## 只挂视口附近的

`model/cull.ts`（纯函数）+ `ui/canvas/hooks/useCulling.ts`（接到画布上）。卡片数达到 `CULL_MIN_NODES`（50）才启用，小图全挂，行为和以前一样。

### 区域与滞后

React Flow 自带的 `onlyRenderVisibleElements` 每次视口变化都按视口重挑，平移中边缘的卡片不停地插拔——在 `:has` 规则下，每一次都是整页重算。
这里换成**比视口大一圈、而且有滞后的区域**：

- **区域** = 视口每边再多出 `marginFor(zoom)` 倍视口宽 / 高（缩放 ≥ 1 为 `MARGIN` = 0.75，缩小时平滑收敛到 `MIN_MARGIN` = 0.45，避免缩小视野极大时挂过多屏外卡片）。区域里的卡片和线全挂着。
- **换区域的时机**（`decide`）：
  - `keep`：视口还在区域里，离区域边还有足够余量 —— 什么都不做。**平移中绝大部分时间都是这一种，零插拔。**
  - `now`：余量不够了（快看到没挂的地方）—— 当场换。正在滚轮缩小时余量门槛收紧为 `ZOOM_OUT_RESERVE`（0.08），尽量把重挂推迟到停稳那一刻。
  - `later`：缩放变了 `ZOOM_DRIFT`（1.4 倍）以上，或视口中心偏离区域中心超过 `margin / 2` 倍视口 —— 等视口停下来（`whenStill`，配合滚轮的 `holdCanvasMove`）再换，插拔集中在停稳那一刻。
- 视口每动一下，`useCullRegion` 只做几次加减比较，不重渲染画布；要换区域时才更新一次状态。

### 区域里挂哪些（`mountedIn`）

- 外框（四周多算 `CARD_PAD`）碰到区域的卡片。尺寸用量出来的，没量过用标称（`canvasGeometry.ts` 的 `cardRect`）。
- 外框碰到区域的线：外框 = 两张卡的外框 + 走廊（`lane`）+ 绕行折点（`bend`），四周多算 `LINE_PAD`。
- **挂着的线两头的卡片都挂上**（React Flow 画一条线要两头的卡都在）。横穿视口的长线两头都在区域外，也照样画。
- **钉住**：选中的卡片 / 线、正在拖的卡片、正在拉线的那张卡，不管在哪都挂着。所以「定位」到视口外的一步、拖着卡片自动平移都不会掉。
- 挑出来的和上次一样（`sameMounted`），就沿用上一次交给 React Flow 的数组。

### 不变式（改代码时别破坏）

- 交给 React Flow 的是**过滤后的数组**，其余一切（撤销、删除动效 `useCanvasExits`、检查结果、走线）都按**整份**文档算。删除动效比的是整份 id，挂没挂不算删掉。
- 重挑只看 `routeDoc`（结构、位置、尺寸变了才换的那份文档）、区域、钉住的 id、尺寸表版本；**拖动中每帧变的坐标不进依赖**。
- 新加「不管在不在视口都要在」的东西（比如某种浮层要贴着一张卡），加进 `useMounted` 的钉住列表。
- 先裁剪（`useMounted`）再按挂着的 id 集合构造 `FlowNode[]` / `FlowEdge[]`（`buildNodes` / `buildEdges`），避免为屏外几百张卡和线白建视图对象。
- 任何「按 React Flow 里的节点算」的逻辑（`getNodes`、`getInternalNode`、`fitView`）在大图上只看得到挂着的那部分，要改成按文档 + 尺寸表算（见下一节）。

## 画布几何

`model/canvasGeometry.ts`（卡片矩形、整图外框）+ `ui/canvas/hooks/useCanvasGeometry.ts`。

- **尺寸表**：React Flow 量出来的卡片尺寸记在一张按画布（`ReactFlowProvider` 的 store）区分的表里，卡片摘下后也留着；挂回来时带回给 React Flow，不用重新量、走线也不跳。
  - 按 store 的 `getState` 认表，不按 `useStoreApi()` 的返回值：后者每处调用各包一层新对象，按它认的话画布、整理排版、看全图各拿一张表，画布外面读到的是空表、全按标称尺寸算。`tests/client/cull.spec.ts` 钉着。
  - 画布换了文档（`loadKey` 变了）先清空：模板和实例共用一个画布，不同工作流的卡片 id 也会重名，别的文档量的尺寸不能拿来排版、看全图。
- **看全图**：`fitDoc` 按文档里的坐标和尺寸表求外框，用 `getViewportForBounds` 算视口，不调 `fitView`（它只认挂着的节点）。留空统一走 `fitPadding`、自动看全图的缩放范围是 `AUTO_FIT`。
- **整理排版**：`sizeOf` 从尺寸表取，不问 `getInternalNode`。

## 挂回来不闪

展示卡平移出去被摘下、再挪回来时，组件里的状态都没了。`app/readCache.ts` 是一个按「目标 + 信号」记的小 LRU（条数、大小两个上限）：

| 读取 | 目标 | 信号 |
|---|---|---|
| `useRunFile`（整份读） | 实例 + 读取目标 | 调用方给的版本（展示卡给修改时间）；存下的旧版用常量；**不给版本的调用方不缓存** |
| `useRunLines`（按行读） | 实例 + 目标 + 读法 + 筛选 | 修改时间 |
| `useDisplayImage` | 实例 + 资源#项 + 第几版 | 修改时间 / 常量 |
| `useRunHistory` | 实例 + 资源#项 | 变化次数 |
| `useRunImages`（文档里的图） | 实例 + 文档 + 图的路径 | 文档的修改时间 |
| 图片墙的列表 / 每格 | 实例 + 资源#项（/ 文件名） | 文件夹 / 那张图的修改时间 |

挂上时用 `useState` 的初始化函数先查缓存：命中就第一帧直接是内容，不发请求。信号变了（文件改了）照常重读。
「刚更新」的提示只在同一次挂载里读到新版本时亮，挂回来不会误亮。

`ResourceDisplay` 的 `useSeen` 另记**看过的展示区**：本来要等进视野、画布停下才挂内容，看过的挂上就挂。

## 打字不卡

- **结构 / 走线没变就沿用**（`model/docShape.ts` + `app/useStable.ts`）：改提示词、标题时文档每个字都换一份，但 `sameStructure`（节点 id、种类、连线对象）没变就沿用图分析和步骤事实，`sameRouting`（再加位置、估算尺寸、走法相关的连线字段）没变就沿用全图走线。判断必须**精确**：判成一样的，算出来一定一样（`tests/client/docShape.spec.ts` 对着算）。给这些计算加了新的输入，要同步补进判断。
- **画布晚一拍**：只改文字时画布用 `useDeferredValue` 的那份，按键那一帧不等画布。
- **实例图的检查晚一拍、保存前当场再查**：`useRunGraph` 的检查结果按晚一拍的那份图算；`problemsNow()` 按眼前的图同步再查一遍，保存前拦住。
- **草稿停手再存**：实例图的草稿序列化后写浏览器存储，停手 400ms 再写；换实例、关页面时当场写掉。
- **`TextArea`**：只改 `value`，不让 React 重写文字子节点（受控 textarea 的坑见上）。多行输入一律用它。
- **`SwapText`**：换字不重挂元素，切换 `data-fresh="a" / "b"` 重放同样的关键帧。

## 比较与结构共享

`model/samePlain.ts`：

- `samePlain(a, b, skip)`：逐项比内容，第一处不同就停，口径同 JSON（值为 `undefined` 的键等于没有）。画布每帧判断卡片、连线对象变没变用它，替代两边各 `JSON.stringify` 再比字符串；回调放进 `skip`。
- `shareSame(prev, next)`：结构共享。实例轮询读回来的整份数据里，和上一份相同的部分（任何一层）换回上一份的对象，整份相同就交回上一份——按对象身份记的 `useMemo` 只在真变了的那一支上重算。

`model/runDraft.ts` 的 `applyDraft` 只复制改到的步骤，其余步骤原样沿用。

## 走线、比较、列表、刷新

- **贝塞尔线先按控制点的框筛卡**（`model/route.ts` 的 `touching`）：贝塞尔曲线整条落在四个控制点围出的凸包里，凸包又在它们的外框里。
  `flowBlocked` / `bezierBlocked` 先挑出外框碰得到的卡（含贴边），一张都没有就直接答「没压到」，否则只拿这几张逐个采样点细查。
  拖卡片时每帧几百条线都要问「被拖的卡压没压到我」（`EdgeRoute.hitBy`），绝大多数在这一步 O(1) 答完。结果和逐张逐点查完全一样
  （`tests/client/route.spec.ts` 拿随机输入对照改前的做法）。
- **改动比对**（`shared/graphDiff.ts`）：连线按 id 建表，不再「每条旧线在新图里逐条往前找」；编辑只换改到的节点、连线，没换的按对象身份直接跳过。
- **工作流列表**（`host/store/repoList.ts`）：每张图读出来的结论（几步、保存级问题）按「文件号 + 大小 + 修改时间」记着，身份没变就不读、
  不解析、不校验；原子写入落下的是新文件，外部编辑会改修改时间，都会重读。前提是**保存级问题只看文档和图名**（`DocumentValidator`
  的约定，`tests/host/store/repository.spec.ts` 钉着）；要加看配置、别的文件的规则，放到编译级或警告里。同时最多读 16 个文件。
- **刷新排队**（`app/refresher.ts`）：实例列表、实例读取、工作流列表、记忆库都走它。同一时刻最多一个请求在路上，期间再要刷新只记一笔、
  回来后再发一次（参数可合并，比如「有一次要整份重读」）；`await run()` 兑现时拿到的一定是这次调用之后发出的那次读的；换实例时
  关掉旧队，上一个实例路上的读取回来直接丢掉（不然它的修改时间会记到新实例名下，让新实例的读取误判成「没变」）。
- **存完就地记进列表**（`model/catalog.ts`）：切换下拉按修改时间排。存完一张图它就成了最新的，手里的列表不跟着改的话，下次点开下拉、
  新列表一回来就要重排；React 把一行从中间挪到最前时，它前面的每一行都要挪一遍（200 张图约 200 次插拔、一次整页重算样式），正落在
  下拉打开的那一下。存完就地改这一行（时间用浏览器的钟、不往回走，下次整份列表回来换成文件的），重排发生在下拉收着、没有行挂着的时候。
  第一次打开模型写的图会补位置、存一次盘，切图时就会碰上。
- **拖动的卡片松手才选中**（`ui/canvas/Canvas.tsx` 的 `onNodeDragStop`）：选中会挂上右侧面板、给全图的线换一遍高亮类名，大图上是
  一次整页重算样式。以前在起拖那一下选中，卡片头几帧跟不上鼠标；挪到松手，拖的过程中没有插拔，松手那一下慢一点（人在松手时不盯着跟手）。
  拖着的卡片不靠「选中」钉住（钉住列表里本来就有正在拖的卡）。

## 验收

### 单元测试

| 文件 | 管什么 |
|---|---|
| `tests/client/cull.spec.ts` | 视口换算、区域（含缩放收敛留白与缩小余量）、三种时机；区域里挂哪些、钉住、长线、走廊、量过的尺寸；大图逐视口核对「挂着的线两头都挂着」；卡片矩形与整图外框；尺寸表同一画布共用与换文档清空 |
| `tests/client/showCull.spec.ts` | 展示画布裁剪：全图 O(1) 快速通道、放大裁剪与钉住元素保留 |
| `tests/client/streakPool.spec.ts` | 光带 DOM 槽位池复用（不重复 `appendChild`、`data-testid` 与入场相位管理） |
| `tests/client/canvasMoving.spec.ts` | 视口移动与 `holdCanvasMove` 跨滚轮合并停稳回调 |
| `tests/client/buildRoutes.spec.ts` | 卡片量出新尺寸后 `buildRoutes` 增量走线与全量重算一致 |
| `tests/client/viewport.spec.ts` | 视口持久化、`resolveTargetViewport` 首帧视口预估、`publishZoom` 量化与去重 |
| `tests/client/inspectorSlot.spec.ts` | 常驻右栏槽位上下文（默认打开/非常驻，槽位托管时透传 `open` 与 `resident` 状态） |
| `tests/client/docShape.spec.ts` | 判成一样的，图分析、步骤事实、全图走线真的一样；动了相关输入的判成不同 |
| `tests/client/samePlain.spec.ts` | 逐项比较与 JSON 口径一致；结构共享 |
| `tests/client/readCache.spec.ts` | 目标 + 信号命中、条数 / 大小上限、最近用过的优先留 |
| `tests/client/runDraft.spec.ts` | 叠草稿只复制改到的步骤、不改原状态 |
| `tests/client/route.spec.ts` | 控制点外框筛卡后，流程线、读线压没压到卡片和逐张逐点查的结果一样（随机 400 组） |
| `tests/client/refresher.spec.ts` | 刷新排队：只再排一次、参数合并、按先后落下、`await` 拿到之后发出的那次、关掉后丢弃 |
| `tests/client/hubSwitch.spec.ts` | 工作流中心切页调度：常驻页判断、冷页连切合并窗口、已访问集合沿用 |
| `tests/host/store/repository.spec.ts` | 列表：文件没变不再校验；保存、外部改写、修好坏文件、删掉都马上跟上；保存级问题不随节点上限、记忆库变 |

### 真浏览器功能验收：`tests/cdp-big.mjs`

自备一次性实例，400 张卡：小图照旧全挂；大图只挂一部分、挂着的线两头都在；看全图按整张图算；小幅平移零插拔；平移很远换挂一块；检查结果里定位视口外的一步；拖卡片写进图；两头都在视口外的长线照画；实例里的展示卡平移出去被摘下、挪回来那一刻内容就在。

```bash
node tests/lib/cdp-chrome-launch.mjs 9222   # 另开一个窗口
pnpm run build
node --experimental-strip-types tests/cdp-big.mjs
```

最后一项做过反证：关掉读取缓存和「看过的」记忆，它报「展示卡挂回来时不是直接显示内容：["loading"]」。

### 性能场景：`tests/perf/canvas-scenarios.mjs`

```bash
node --experimental-strip-types tests/perf/canvas-scenarios.mjs --copies 16 --out a.json   # 400 张卡
node --experimental-strip-types tests/perf/canvas-scenarios.mjs --copies 4 --out b.json    # 100 张卡
```

平移、缩小后平移两项另记「插拔」（视图里插入 + 摘掉的元素数），应为 0。机器噪声大：**各跑两遍取平均，只比整套跑的结果**（`--only` 单跑一项的数和整套里的不可比）。

### 结果（headless Chrome，各两遍平均）

400 张卡，同一个新起的 Chrome 里三组交替着量：「起点」= 这一轮性能工作之前的代码，「不裁剪」= 现在的代码把门槛设成无穷大，「现在」= 现在的代码。
headless Chrome 没开 GPU，绝对数比真机大，看相对变化。

| 场景 | 指标 | 起点 | 不裁剪 | 现在 |
|---|---|---|---|---|
| 切到大图 | 停稳 | 9789ms | 6489ms | 2065ms |
| 切到大图 | 长任务 | 15842ms | 11218ms | 2361ms |
| 打开切换列表 | 停稳 | 2770ms | 1522ms | 810ms |
| 拖步骤 | 长任务 | 16739ms | 11379ms | 632ms |
| 拖步骤 | >33ms 帧 | 115 | 121 | 50 |
| 平移画布 | 长任务 | 17812ms | 14265ms | 253ms |
| 平移画布 | >33ms 帧 | 123 | 123 | 6 |
| 缩小后平移 | 长任务 | 15167ms | 13893ms | 202ms |
| 平移两项 | 插拔 | 0～1 | 0 | 0 |
| 模板里改提示词 | 按键 p50 | 1376ms | 220ms | 64ms |
| 实例里改提示词 | 按键 p50 | 1312ms | 208ms | 56ms |
| 实例静置 16 秒 | 长任务 | 2496ms | 2407ms | 0ms |

「起点 → 不裁剪」主要是打字那几样（`TextArea`、`SwapText`、精确沿用、晚一拍的检查）；「不裁剪 → 现在」是只挂视口附近的。

和 React Flow 自带的 `onlyRenderVisibleElements` 比（另一个 Chrome 里、较早的代码上量的，只有平移、切图两项可比）：平移长任务 2034ms → 91ms、>33ms 帧 22 → 2；切到大图停稳 2219ms → 824ms。

更小的图（同一个 Chrome 里门槛设成 0 和无穷大前后接着量）：

| 卡片数 | 切到大图停稳 | 拖步骤 >33ms 帧 | 平移长任务 | 模板里打字按键 p50 |
|---|---|---|---|---|
| 100 | 1303 → 708ms | 6 → 7 | 82 → 56ms | 40 → 24ms |
| 50 | 1790 → 770ms | 35 → 3 | 172 → 0ms | 68 → 32ms |

50 张卡时一屏通常已经装不下，裁剪照样省；一屏装得下的小图没有可省的，门槛据此定为 50。

纯计算（`tests/perf/bench-model.ts`，Node 里）：400 张卡时换区域挑一次要挂的 0.14ms，打字时判一次「走线没变」0.01ms 以内。

### 走线、比较、列表（Node 里，各跑多遍取最小 / 中位）

| 400 张卡 / 200 张图 | 改前 | 现在 |
|---|---|---|
| 拖动一帧走线 | 7.8ms | 2.6ms |
| 全图走线（没缓存，第一次打开、整理排版后） | 120ms | 94ms |
| 改动比对（改了一个步骤） | 2.6ms | 0.3ms |
| 改动比对（和磁盘上读回来的那份比） | 2.5ms | 1.1ms |
| 工作流列表：再列（都没改） | 970ms | 13ms |
| 工作流列表：改了一张后再列 | 936ms | 14ms |
| 工作流列表：第一次 | 1040ms | 520ms |

工作流列表的数字含真实校验（每张图约 3ms，是列表的大头；`bench-model` 以前没接校验，量出来偏小）。

真浏览器里（`canvas-scenarios --copies 16`，改前 / 现在交替各两遍取平均，400 张卡、202 张图）：

| 场景 | 指标 | 改前 | 现在 |
|---|---|---|---|
| 拖步骤 | 脚本 / 长任务 / >33ms 帧 | 2561ms / 669ms / 23 | 2198ms / 452ms / 18 |
| 拖步骤（松手才选中，另一轮对比） | 起拖最长一帧 / 松手最长一帧 | 283ms / 17ms | 25ms / 108ms |
| 拖步骤（同上） | 长任务 / >33ms 帧 | 1239ms / 40 | 814ms / 21 |
| 切到大图（存完就地记进列表，另一轮对比） | 样式 / 长任务 / 下拉里挪动的行 | 2530ms / 2744ms / 402 | 2082ms / 2183ms / 0 |
| 打开切换列表 | 停稳 / 脚本 / 长任务 | 381ms / 118ms / 321ms | 308ms / 60ms / 233ms |
| 缩小后平移 | 长任务 | 185ms | 101ms |
| 实例静置 16 秒 | 脚本 | 132ms | 85ms |
| 模板、实例里打字 | 按键 p50 | 60 / 48ms | 64 / 52ms（噪声内） |

列表变快之后「切到大图」的样式时间先涨了 22%：以前列表要读约 1 秒，存完之后的那次重排回来时下拉多半已经收了；现在 13ms 就回来，
重排落在了点开下拉的那一下。「存完就地记进列表」之后这次重排不再发生（见上表）。

打字两项在各轮里都有偶发的「快一档」（脚本约少四成），平均会被一两遍带偏；比较时看每遍的值，别只看平均。

### 试过、没要的

- **缩小时简化卡片（LOD）**、**展示区 `content-visibility: auto`**：在上面那个 Chrome 里和「现在」交替各量两遍（用 `--css` 注入：LOD 用隐藏卡片里的文字、图标近似）。缩小后平移主线程 −11% / −10%，但长任务 +9% / +11%、>33ms 帧都是 4 → 3，其余场景在 ±10% 噪声内。裁剪之后屏幕外的卡片和展示区已经摘掉了，这两样没有可省的，不做；以后卡片明显变重时再量。
- **背景点阵换成 CSS 背景**：平移时没有可见差别。
- **卡片的均匀网格索引**（走线时按格子取附近的卡）：全图走线能省一半，但拖卡片时卡片数组每帧都是新的、网格每帧重建，拖动一帧走线反而
  4.1 → 5.1ms；分道（`nudge`）按整条带查，格子省不下什么。控制点外框筛卡拿到了大部分好处、不用建任何结构，所以只留它。
