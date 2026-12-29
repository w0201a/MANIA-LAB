# lazer 源码对照与网页版调整

日期：2026-11-06。历史审计源码快照：`ppy/osu@77df204df2e217cdbf884cf4ce9aaa442ce21e07`。

2026-12-27 已将 `references/osu-lazer` 工作树覆盖为当前本地对照源码 `ppy/osu@fbbb469a0f91864804a1bd2b1f39a03b020a8add`。下文 v0.13.0 的行号和结论仍标注历史审计依据，新增兼容性工作以当前工作树复核。

本次实际阅读的是本地官方仓库下列实现与相关测试，不是对整个 lazer 仓库已完整审计的声明。官方源码没有被修改，也没有在本机编译或运行原生客户端。

## 阅读入口与行号

### 解析与变量
`references/osu-lazer/osu.Game/Beatmaps/Formats/LegacyStoryboardDecoder.cs`
94 (private void handleEvents)；252 (case "V")；217 (case "L")；407 (private void decodeVariables)

### 故事板坐标
`references/osu-lazer/osu.Game/Storyboards/Drawables/DrawableStoryboard.cs`
41 (DrawScale)；73 (Width = Height)

### 640x480 内容基准与生命周期容器
`references/osu-lazer/osu.Game/Storyboards/Drawables/DrawableStoryboardLayer.cs`
34 (LayerElementContainer :)；44 (Size = new Vector2(640, 480))

### Overlay 与 HUD 层级
`references/osu-lazer/osu.Game/Screens/Play/Player.cs`
440 (private Drawable createUnderlayComponents)；463 (private Drawable createGameplayComponents)；478 (private Drawable createOverlayComponents)；485 (OverlayLayerContainer.CreateProxy)；486 (HUDOverlay =)；847 (skipOutroOverlay.Show)

### 100% 暗化仍保留遮罩
`references/osu-lazer/osu.Game/Screens/Play/DimmableStoryboard.cs`
33 (overlay layer sprite)；59 (storyboardMustAlwaysBePresent =)；91 (ShowDimContent)

### 精灵生命期和初始属性
`references/osu-lazer/osu.Game/Storyboards/StoryboardSprite.cs`
28 (public virtual double StartTime)；73 (public double EarliestTransformTime)；99 (public double EndTimeForDisplay)；138 (public void ApplyTransforms)；151 (command.ApplyInitialValue)

### 显示末尾与尾奏结束边界
`references/osu-lazer/osu.Game/Storyboards/Commands/StoryboardLoopingGroup.cs`
36 (TotalIterations =)；53 (Unfortunately this would clash)；67 (loopingGroupDuration)

### Scale 与 VectorScale 独立
`references/osu-lazer/osu.Game/Storyboards/Commands/StoryboardScaleCommand.cs`
17 (public override string PropertyName)

### VectorScale 独立属性
`references/osu-lazer/osu.Game/Storyboards/Commands/StoryboardVectorScaleCommand.cs`
18 (public override string PropertyName)

### 翻转和负缩放的原点
`references/osu-lazer/osu.Game/Storyboards/StoryboardExtensions.cs`
19 (public static Anchor AdjustOrigin)；22 (flipH ^)；31 (flipV ^)

### 动画起始与文件名
`references/osu-lazer/osu.Game/Storyboards/Drawables/DrawableStoryboardAnimation.cs`
139 (PlaybackPosition =)；166 (getFramePath)

### 触发器与样本银行及 Storyboard Sample
`references/osu-lazer/osu.Game/Storyboards/Drawables/StoryboardTriggerController.cs`
119 (private static readonly Regex)；139 (bank1IsAddition)；175 (public bool Matches)；217 (private static void playTrigger)

2026-12-27 的网页兼容层已补上 `Sample,time,layer,filename,volume` 事件解析。谱面内 `[Events]` 和同包独立 `.osb` 的样本会合并到同一谱面时钟，按时间排序，遵守 0–100 音量并复用谱面样本音效缓存。独立 `.osu` 选择和 `.osz` 压缩包两条载入路径都已用真实 Chromium 流程验证。这里的实现覆盖普通样本调度，不宣称复刻 lazer 全部样本银行继承、异常格式容错和用户扬声器听感。

### Skip 目标
`references/osu-lazer/osu.Game/Rulesets/UI/DrawableRuleset.cs`
65 (public override double GameplayStartTime)

### Skip 留白与双阶段跳过
`references/osu-lazer/osu.Game/Screens/Play/MasterGameplayClockContainer.cs`
34 (MINIMUM_SKIP_TIME =)；119 (public void Skip)；124 (double skipTarget)；127 (double skip exception)

### Mania 舞台纵向填满横向自适应
`references/osu-lazer/osu.Game.Rulesets.Mania/UI/Stage.cs`
72 (RelativeSizeAxes = Axes.Y)；73 (AutoSizeAxes = Axes.X)

### 移动端舞台缩放
`references/osu-lazer/osu.Game.Rulesets.Mania/UI/ManiaPlayfieldAdjustmentContainer.cs`
46 (base_scale =)；59 (TargetDrawSize = new Vector2(1024, 768))

### 官方语义回归测试
`references/osu-lazer/osu.Game.Tests/Beatmaps/Formats/LegacyStoryboardDecoderTest.cs`
121 (TestCorrectAnimationStartTime)；140 (TestNoopFadeTransformIsIgnoredForLifetime)；299 (TestDecodeLoopCount)

### 官方正反时间线测试
`references/osu-lazer/osu.Game.Tests/Visual/Gameplay/TestSceneStoryboardCommands.cs`
83 (TestNormalCommandPlayback)；109 (TestLoopingCommandsPlayback)；140 (TestLoopManyTimes)

## 已按源码调整的整体关系

1. 背景/视频 → 规则集轨道 → 故事板 Overlay → HUD → Skip/暂停/设置。GHOST 的黑色遮罩不是隐藏轨道开关；其 Overlay 的不透明图形自然覆盖规则集。
2. 保留 640×480 中心坐标；屏幕变宽只扩大两侧可见区域。使用屏幕高度/480 等比换算，不把宽屏宽度当作坐标原点。
3. dim 作用于图形颜色，保留 alpha。100% 暗化的 Overlay 仍能遮住轨道。显式关闭故事板则同时隐藏背景故事板和 Overlay，视频独立。
4. Uniform Scale 与 VectorScale 是不同属性，最终相乘。M 与 MX/MY 分别作用于 x/y；属性第一次命令的起始值在该属性命令发生前已作为初始状态。
5. 图片原点根据横/纵翻转与负缩放调整。颜色乘纹理，不用不透明颜色矩形覆盖纹理。
6. 动画按 EarliestTransformTime 同步，精灵可见期可晚于动画起点；零透明度 no-op 不应延长可见期。
7. 循环文件中的次数为总次数，0/负数至少播放一次；显示生命期含循环，但尾奏逻辑结束界限沿用第一轮末尾，避免长循环让结果页无限等待。
8. HitSound 触发器根据 normal/addition bank 与位掩码识别，不用字符串中是否出现 whistle 猜测。AutoPlay/回放重建使用传入的谱面时间，不能用当前墙钟生成历史触发。
9. Skip = GameplayStartTime - 1000ms；当前通用 GameplayStartTime = 首对象 - 2000ms，所以目标首音符前 3000ms。长负时间故事板保留双阶段跳过。尾奏按钮只在全部判定及 Hold 清理完成后允许结束。
10. 舞台纵向填满可用视口；列数决定逻辑宽度，用户宽度比例与全屏仅影响显示，不改判定窗口。

## 性能路径

- 载入阶段编译命令树和各属性的有序轨道；帧内二分求值。
- 使用按开始/结束时间扫描的活跃集合，不逐帧重建 5,137 个精灵的所有状态。
- 触发器版本不变时复用编译结果；倒退 Seek 会重建活跃集合。
- WebGL 直接绘制到页面 Canvas，避免将整屏 GPU 输出再复制回 2D Canvas；纹理按图片复用。无 WebGL 时保留 Canvas2D 降级。
- 暗化直接进入着色器，避免整屏 CSS brightness 合成。
- 仅在已验证为不透明单像素资源的图形完整覆盖游玩区时，跳过被遮住的轨道绘制；输入、时钟、判定和音效仍正常推进。

## 仍未宣称一致的边界

- Storyboard Sample 的独立事件时间轴、`.osu/.osb` 合并和 `.osz` 共享样本播放已实现并通过浏览器回归。仍未宣称复刻 osu-framework 全部嵌套/重叠变换细节、复杂样本银行继承和所有异常文件容错。
- 前景 Overlay 与 HUD 已分层；全部皮肤的 HUD 位置和 lazer 原生 UI 不保证逐像素相同。
- 当前视觉验证来自本地 Chrome、确定性测试和用户提供谱面；未运行原生 lazer 做同帧像素差分。
- 基准是本机固定视口的短段结果，不能保证所有硬件、所有时间段都固定 60 FPS。
- 本地回放签名只检测签名载荷被改变，不证明无作弊；未知签名来源不自动受信任。多人按用户要求暂停。

## v0.12.0 后续调整

HUD为独立屏幕画布，组件可选屏幕或轨道定位。轨道四边不再预留固定HUD空带。后续Mod重审与原生差异见 `docs/mod-source-audit.md`，皮肤与手动组件布局见 `docs/hud-layout.md`。



## v0.13.0 编辑器与判定源码对照

仍以历史审计快照为 v0.13.0 的行号依据，当前工作树用于后续兼容性复核，未编译原生lazer。

- `osu.Game/Overlays/SkinEditor/SkinEditor.cs`、`SkinSelectionHandler.cs`、`SkinBlueprint.cs`、`SkinSelectionScaleHandler.cs`：选择蓝图、屏幕坐标转换、移动/缩放的交互依据。
- `SkinEditorOverlay.cs` 内 `EndlessPlayer : ReplayPlayer`：`ShowResults=false`、`AutomaticallySkipIntro=true`、通过后Seek到0。网页的当前难度循环预览据此组织，采用自己的HUD布局格式，不声称复刻完整原生编辑器。
- `osu.Game/Rulesets/Scoring/HitWindows.cs`：`ResultFor`先取Math.Abs再依窗口判断；`CanBeHit`比较最低成功结果。网页取消取整并修正晚MEH与自动Miss过迟。
- `osu.Game.Rulesets.Mania/UI/OrderedHitPolicy.cs`：下一对象开始后前一对象不可再命中；命中后只强制Miss结束早于当前开始的更旧对象，遇重叠Hold停止枚举。
- `DrawableHoldNoteTail.cs`：传给基础判定的时间差除以固定1.5释放宽限；尾部到期采用最低成功窗口乘1.5。
- 网页事件处理延迟补偿、1–6倍音效增强和独立试听属于本项目实现，不描述为官方标准。修改判定后规则引擎更新为0.13.0，保留但拒用不兼容引擎的签名回放。
