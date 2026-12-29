# MANIA LAB 代码导览

当前应用版本 v0.17.22，回放规则引擎 v0.13.0。

回归脚本和环境说明见 [qa/README.md](qa/README.md)。npm run test:gameplay 可检查两种入口的计时、判定和 HUD。

## v0.17.22 AutoPlay 时间控制

- `js/mania-workspace.js` 的 `changeMode` 在自动演奏时把同一组时间控制移到演奏设置顶部，退出后恢复原来的行序和折叠状态。普通演奏、练习、回放和布局编辑器保留原有流程。
- `js/rhythm4k.js` 的 `autoTimelineBounds` 区分音符、音乐和原调试接口的范围。`autoDrag` 暂存目标及拖动前的播放状态。输入期间只更新时间提示，确认时由 `commitAutoTime` 跳转。调节时间或切换范围不会写入音频补偿。
- `seekAutoTime` 暂停时钟，停止旧采样，恢复目标前的检查点。`advanceSilentAuto` 与实时演奏共用 `autoPlayStep`，按时间先处理过期和自动尾判，再处理按键边沿。失败结算或重开更换帧集合时立即退出旧流程。保持 `expireMisses` 的过期游标，避免越过仍在判定窗中的同轨音符。
- 普通暂停与 Auto 停帧都会静默推进到冻结时刻，并同步按下轨道。跳转完成后按重建的连击同步 Muted 音量，重新定位打击声、故事板、视频和音乐。正常播放沿用音量渐变。
- `npm run test:auto-seek` 串行检查模块和断网单文件，包括反复跳转、自动重开和音频恢复。单独检查模块可运行 `node qa/auto-seek-audit.cjs --module --repeat`。

## v0.17.21 切谱和无声计时

- `js/rhythm4k.js` 向 `createGameClock` 传入 `hasAudioSource`，用当前谱面的 `audioUrl` 判断能否播放。浏览器移除音源后可能仍保留旧的 `currentSrc`，不能据此让无声谱等待起播、恢复旧音频或读取旧时长。
- `qa/timing-regression-audit.cjs` 覆盖真实静音 WAV、内置练习谱、缺少音轨的独立谱面和暂停恢复。`qa/skin-compat-audit.cjs` 读取 1K 到 18K 的按键像素，并检查混合皮肤的配置优先级。

## v0.17.20 音频边界、判定顺序与按键图

- `js/mania-clock.js` 的 `startAudioAtLeadBoundary` 保留已向输入和渲染报告的时间。音轨结束后只切换一次到墙钟。`js/rhythm4k.js` 在偏移跨过音频零点时按暂停状态恢复播放，忽略旧媒体的结束事件。过期判定由演奏循环按手动补偿、回放或自动演奏的顺序执行。
- `updateJudgement` 仅在 No Release 有长条到期时按尾部时间分段。每段先用 `expireMisses` 处理严格超过原窗口的漏键，检查失败条件，再结算仍按住的尾部。同刻仍在可判窗口内的普通键继续保留。计分倍率、录制格式和已有成绩不变。
- `drawSkinKey` 对同一按键状态按指定图、常规名称、带 b 的名称依次查找。`js/mania-skin.js` 在解码时测量两套名称的透明边，避免每帧读取像素。
- `npm run test:timing-regression` 分别检查两个入口，再交替运行三轮，记录固定输入误差、播放与暂停时钟、帧间隔和绘制耗时。

## v0.17.19 皮肤导入、切换与演奏

- `js/mania-skin.js` 按 skin.ini 所在目录建立相对路径索引。先加载演奏、字体和判定图，故事板缺图再通过 getStoryboardImage 读取。图片按路径和帧号排序，优先 @2x。measureKeyCentres 在导入时估算有上下透明留白的独立按键中心，整列图保留边缘定位。没有可用音符时拒绝安装。
- `js/rhythm4k.js` 用 pendingSkin 和 activeSkin 隔开导入中的请求与当前皮肤。loadSkin 按阶段显示进度，installSkin 应用新包并释放旧引用。resetSkin、换谱及开局会取消未完成的请求。applyStoryboardSprites 更新故事板时同时清除触发器和尾奏缓存。
- activateSkinConfig 负责判定位置和滚动方向。laneRect 只使用与当前键数匹配的列宽与间距，laneAtX 将空隙按中点分给相邻列。导入皮肤的单点和长条按前缘对齐时刻，内置白条保留原来的中心坐标。列贴图缺省时从两侧交替选用 1、2，奇数键中列使用 S。
- `js/mania-hud.js` 在换皮时预计算数字的可见高度与重叠比例。保留独立的组件设置。`js/mania-audio.js` 的 replaceBank 只在有效换皮或重置时停止旧皮肤声部，保留谱面和内置声音。
- `npm run test:skin-compat` 与 `npm run test:skin-single` 分别检查模块和离线入口。合成样本包含子目录同名图、损坏高清图、动画、声音、反向行程、换键数、换皮、重置及不同长度的故事板。报告按时间另存。

## v0.17.18 默认 HUD

- js/mania-hud.js 把每项的原始坐标和属性保存在 preset，用 adaptiveDefaults 补充组件名称、DOM 绑定和未变属性。defaults 供首次打开和重置使用。皮肤、旧存档迁移和自适应几何仍沿用 adaptiveDefaults。不要把屏幕换算后的快照当作原始存档。
- 找不到布局时在内存中使用预设，首次打开不写存储。单项恢复从 presetById 复制。整套切换支持一次撤销，js/mania-layout-editor.js 监听 hud-layout-change 记录编辑器历史。

## v0.17.17 触屏、键位与回放

- js/rhythm4k.js 的 displayContext 为轨道和 HUD 同时请求低延迟 2D 画布。遮罩离屏层保持普通模式。canvasLatency 的自动模式读取 maxTouchPoints，显式选项下次打开页面生效。showCanvasMode 显示实际状态。设置归入 js/mania-settings.js 的 input 组，js/mania-workspace.js 让状态随搜索结果显示。
- js/mania-input.js 统一转换时间戳，按来源记住按下时刻，拒绝更早的松开。没有可靠时间戳时仍按现有回退逻辑处理。失焦、隐藏和恢复会更新接收边界。
- 手动按键照常即时判定。自动判漏预留上一帧跨度，键盘至少 16 毫秒。触控设备首个事件前及触屏或笔输入时至少 34 毫秒，随实际排队时间加 4 毫秒余量，每次最多回落 4 毫秒，合计不超过 80 毫秒。键盘事件恢复键盘下限。只在自动判定确实改变计分部件数时调用 commitExpiry，避免晚到事件在回放里撤销已结算的结果。
- playWindows 按难度、变速、规则和原谱模式复用判定窗，laneRect 按键数、皮肤列宽及轨道边界复用几何。皮肤动画在加载时去掉空帧。js/mania-audio.js 的 recentLayers 按八种附加声组合缓存选样，换谱、换皮肤和切换音色时重新解析，音量与速度逐次读取。

## v0.17.16 输入与延迟

- js/rhythm4k.js 的 acceptsLaneInput、physicalCode 与 manualEdge 将窗口捕获阶段的物理按键、触屏和鼠标接到同一时间轴。时间戳只换算一次。指针结束在窗口收口，失焦、页面隐藏和暂停清理手动来源。编辑焦点、自动演奏、预览和回放各自隔离。
- js/mania-input.js 的 createTimeline 对开始、恢复与显式跳转重新设定分段边界。实际判定直接使用事件时间。仅自动过期按上一帧跨度预留 16 至 80 毫秒实际时间，折算倍率并保持已提交的自动时间不后退。不会撤销已结算的对象，也不会放宽原有判定窗。不同来源逆序到达时以最近一次有效边沿为下限。
- distribution 以 0.1 毫秒分桶并在 1000 毫秒封顶。inputLatency() 读取本轮汇总，键盘和指针分开统计。音效只记手动触发并已提交的事件。每帧最多跟踪 256 个待绘制输入，未绘制前暂停或结束会丢弃待测画面时刻。失焦清理、自动尾判、试听和自动演奏不产生手动样本。结果页面由 js/mania-review.js 的 renderLatency 更新。
- sampleTiming、sampleAt 用有序索引查音色、音量和编号，保持故事板触发使用原始时序点。js/mania-audio.js 只复用相同增益和路由的节点，每条路径最多缓存 24 个，音源仍独立创建。js/mania-replay.js 的录制器用位掩码跳过重复状态，文件格式和重放时间不变。
- 普通图层直接绘制，隐形、渐入、遮挡和手电仍隔离绘制。每帧复用一次轨道几何读数。js/mania-hud.js 只在布局变化时重新写 DOM，缓存每个文本组件最近一次测量。js/mania-clock.js 有音源时短路冗余读取。

## v0.17.15 默认打击声选择

- js/rhythm4k.js 的 syncHitTone、saveHitTone 和 showHitPreview 在菜单、演奏与暂停中共用同一组选项。js/mania-settings.js 在音频偏好中保存音色及优先开关。
- js/mania-audio.js 的 selectSounds 根据 getBuiltinTone 和 preferBuiltin 决定默认音及是否替代外部采样。手选只改变缺失的主音，优先模式将有声的叠层合成一次所选音色的触发。故事板、显式静音和采样音量独立生效。measureHit 仅在前 600 毫秒全零时检查余下的 PCM，避免误判长静音和延迟起音。

## v0.17.14 打击声与试听

- js/mania-audio.js 的 makeHits 把六种原创合成短音预热到同一缓冲。measureHit 在载入时对每个声道分别统计前 600 毫秒内的加权能量，重点测量最强 30 毫秒，兼顾 120 毫秒尾音。增益受峰值和最大补偿限制，极短脉冲与接近静音的样本保留原值。它是针对打击声的近似测量。
- selectSounds 供 describe 与 play 复用。播放时在校准后叠加谱面音量、个人音量和增强。同一音符的多个有效声部按数量平方根分摊。零帧 WAV 留空，带时长的全零 WAV 保留播放生命周期。故事板事件走原始采样，不套用打击声校准。
- js/rhythm4k.js 的 hitSoundParams 供实际击键与首音试听共用。实际击键的故事板触发仍留在 playHitSound 中。试听内置音使用 builtinOnly。

## v0.17.13 曲中预览

- js/mania-workspace.js 的 placeDrawer 在提交位置、宽高或改变视口后选择面板方向。filter 将操作提示与关联行一起筛选。
- js/mania-hud.js 的 rebuild 将连击轨道坐标应用到跟随布局的组件。独立定位优先。js/rhythm4k.js 以血条实际剩余空间定位，js/mania-settings.js 的 healthWidthPercent 兼容旧比例值。备份和新设置使用百分数。

## v0.17.12 演奏设置

- js/mania-workspace.js 的 bindNumericValues 在 HUD 和布局预览创建后绑定读数。编辑器暂存文本，提交时由原生滑块对齐边界与步长，再发送 input 和 change。0 到 1 的音量和淡出距离按百分比换算。动态倍率不按百分比换算。
- initWorkspace 返回 changeMode，开局暂存分组、顺序及展开状态，回菜单复原。js/rhythm4k.js 的 leavePauseSettings 把同一面板从原生暂停框移回侧栏。布局与窄屏样式见 css/mania-workspace.css。

`beatmap-io.js` 的 `parseBeatmapAsync` 和 `rhythm4k.js` 的 `prepareBeatmap` 分批处理大谱。解析时最多复用 256 条相同的原始行模板。小范围乱序用稳定插入修复，超出限制后使用分块归并。原始音符只读，转键会生成新数组。`mania-difficulty.js` 在 Worker 内使用与小谱相同的排序和计算方法。`prepareLargeSession` 单独生成可变判定状态和绘制列表，自动演奏用 `buildLargeAutoPlayFrames` 分块存储。


## 演奏 HUD

- 自适应布局的锚点由 `js/mania-hud.js` 根据屏幕和轨道矩形计算。使用手动布局或皮肤坐标的组件继续读取其定位基准，布局编辑器读取当前实际锚点。

## v0.17.2 展开布局与文件选择

- `js/mania-workspace.js` 复用原生折叠组。宽屏按钮只切换菜单的 `settings-wide`，不改变轨道几何。面板内的容器查询决定卡片列数。Mod 的选择区、辅助与倍率区共用原控件，滚动限制在内容区。
- `js/rhythm4k.js` 中的 `importSelection()` 区分谱面选择与拖放。独立谱面使用 `looseSession` 在内存里保存本次谱面和资源，`addResources()` 合并同名文件，`syncResources()` 同步音乐提示与可操作状态。谱面入口只接受 .osu / .osz，皮肤入口保持单独使用。

## v0.17.0 菜单与设置

- `js/mania-workspace.js` 在布局和 HUD 初始化后装配工具栏、搜索、练习键位与折叠区。背景绘制一次，保留本地谱面与视频的原有显示路径。
- `css/mania-workspace.css` 替代旧的 `rhythm4k-redesign.css`。桌面设置独立滚动，窄屏将常用操作排在设置之前。游玩区大小与偏移继续由 `syncPlayfieldWidth()` 计算。
- `js/rhythm4k.js` 的 `refreshDifficultyOptions()` 同步焦点与选中项。只有选曲卡片本身及难度按钮使用方向键和回车快捷操作。

## v0.16.0 选曲界面与设置分组

- `js/rhythm4k.js` 的 `stage-ready` 是菜单态中央选曲区域。`difficultyList` 用现有难度排序结果生成按钮列表，点击或方向键切换当前难度，`updateFileInfo()` 同步曲名、作者、键数、BPM、时长和选中态。
- `css/rhythm4k.css` 末尾的 Song-select pass 只作用于 `.app-shell.idle`，保护演奏态游玩区。粉紫色选中条、斜切光线和紧凑元数据来自原创样式，不改变轨道绘制和判定规则。
- 单文件构建支持 `MANIA_SINGLE_OUTPUT` 环境变量。示例为 `$env:MANIA_SINGLE_OUTPUT='rhythm4k-single-v0.16.0-ui.html'; node tools/build-single-file.cjs`。

这份说明对应当前的渐进式模块化实现，帮助第一次阅读项目的人快速找到功能位置。

## v0.14.0 分段练习与逐轨分析

- `js/mania-practice.js` 负责解析时间、密度图、选段及按难度暂存参数。传入按时间排序的音符，`select()` 对原选区做一次相交筛选，保留跨界长条的完整头尾。所有时间使用谱面绝对毫秒，提前准备时间在开始时按播放速率换算。
- `js/rhythm4k.js` 中 `openPractice()` 在 Invert、Hold Off 转换后提供音符。`beginPractice()` 暂存原 Mod，`repeatPractice()` 重置演奏并复用随机列映射，`restorePractice()` 退出时恢复设置。结算、回菜单和音频错误共用恢复逻辑。练习不创建回放录制器或写入成绩。
- `reviewJudgements()` 从本轮已经判定的对象读取目标时间和有符号偏差。`js/mania-review.js` 的 `analyse()` 聚合逐轨数据，用 8 秒滑动窗口定位密集 MISS。`render()` 只构建复盘界面，由回调打开练习选择器。样式见 `css/mania-practice.css` 和 `css/mania-review.css`。
- `js/mania-audio.js` 的 `stopAll()` 在练习回跳、重开和退出时停止残留声源，保留已解码的音色。

## v0.13.0 增补

- `js/mania-layout-editor.js`：蓝图选择/拖动/缩放、吸附、撤销重做和属性面板。通过HUD公开API修改，实时拖动仅在提交时保存。
- `enterLayoutPreview()` / `loopLayoutPreview()` / `exitLayoutPreview()`：当前难度或调试谱面的循环Auto预览；不结算不存成绩，退出恢复临时配置。`gameplayViewport()`为工具栏预留预览边界。
- `inputSongTime(event)`：按事件时间戳而非下一帧时间采样输入；`judgeDelta()`保留双精度绝对时间差。`updateJudgement()`和Hold到期依据最低成功窗口。
- `APP_VERSION` / `REPLAY_ENGINE`现在均为0.13.0；以后纯UI更新可只升APP_VERSION，修改规则则必须更新REPLAY_ENGINE。
- `js/mania-audio.js`：独立增强、归一化内置音色、动态压缩、末级软限幅；`#previewHitsound`直接走同一播放链路。

## v0.12.1 增补

- `js/mania-mods.js`：25项Mod描述、来源互斥、倍率、HP/静音/空间遮罩与Random映射工具。主运行时补齐DA/速度/额外生命/重开/倍率覆盖并纳入签名配置。
- `js/mania-hud.js`：40项独立组件、屏幕/轨道坐标、手动与皮肤配置继承、数字图片；HUD图层为全屏，不以W/H轨道尺寸裁住。
- `docs/mod-source-audit.md`、`docs/hud-layout.md`：源码依据、格式、功能边界。
- `syncTrackBounds()` 与 `syncHitPosition()` 同步轨道四边、判定线与列命中区；不要只改CSS背景宽度。
- `pauseAutoTransport()` 是停帧无菜单；`pauseGame()` 是系统暂停菜单。两者共用谱面时钟，但UI状态区分。
- `js/mania-audio.js`分离map/skin样本缓存，内置短音色回退；测试通过Analyser验证非零输出。

## v0.10.3 增补

- `js/mania-replay-integrity.js`：ECDSA 回放签名/验签与当前站点 IndexedDB 身份，不提供反作弊证明。
- `js/mania-storyboard.js`：生命期索引、每属性预编译、二分求值与前景遮挡识别。
- `js/mania-storyboard-gl.js`：WebGL 纹理乘色、几何变换、独立透明前/后层；无 GPU 时降级到 Canvas2D。
- `docs/lazer-source-audit.md`：实际阅读源码的精确路径/行号及仍未实现的边界。
- Auto UI 使用 `autoTimelineBounds(notes|music)`；内部调试 `seekAutoPlayTo(percent)` 默认保留 0..chartEnd 以兼容已有测试。用户滑块显式传入所选范围。
- `hitPositionFor()` 在当前 TOP..fieldBottom 实际边界内镜像（v0.13.0 已取消原先固定底部与音符半高留白）；`syncHitPosition()` 是上下滚动和判定线控件唯一写入点。


## 文件入口

- `rhythm4k.html`：网页入口，只保留页面结构和脚本加载顺序。
- `css/rhythm4k.css`：页面布局、控件和游戏界面的全部样式。它由 `rhythm4k.html` 通过 `<link>` 引入。
- `js/rhythm4k.js`：浏览器主运行时，负责页面装配、设置、输入、游戏循环和 Canvas 绘制。当前仍较大，后续会按下面的分区继续渐进拆分。
- `js/mania-rules.js`：无状态规则工具，包含 DifficultyRange、.NET 中点取偶和旧版兼容排序。
- `js/mania-hold.js`：Hold Note 的无状态尾部规则，包含固定的 1.5 倍释放宽限、尾部超时和断开后的结果上限。
- `js/mania-scoring.js`：标准化 Mania 计分状态，集中维护 Accuracy、Combo、Max Combo、判定统计、等级和 1,000,000 分归一化；Hold 头尾各算一个判定，身体只负责 Combo Break。
- `js/mania-statistics.js`：击打偏差统计，使用官方 Welford 算法计算 UR，并统一提供平均、中位、最大提前、最大延迟和完成率。
- `js/mania-skip.js`：首尾空白跳过规则，集中定义前奏 4 秒门槛、首音符前 2 秒目标、完整结算条件和 AutoPlay 尾部处理。
- `js/mania-difficulty.js`：完整的 Mania strain/400ms 区段星级计算；调用时显式传入播放速率，并用包含双精度时间、列和 Hold 状态的签名缓存结果。
- `js/beatmap-io.js`：无界面的谱面 I/O 模块，负责解析 `.osu` 文本、独立 `.osb` 故事板和读取 `.osz` ZIP 条目；Storyboard 的 `Animation` 帧数、帧间隔、循环类型和 `Sample` 事件会保留给运行时。
- `js/mania-audio.js`：浏览器命中音效模块，负责 Web Audio 初始化、样本解码、缓存、音量节点和播放。
- `js/mania-clock.js`：统一的谱面毫秒时钟，负责音频秒数换算、音频偏移、暂停/恢复、Seek、AudioLeadIn，以及音轨结束后的墙钟续接。
- `js/mania-skin.js`：无界面的 `.osk` 读取模块，负责解析多份 `[Mania]` 配置、逐列 Note/Hold 图片映射、素材高度比例、选择高清图片、解码资源和整理动画帧；主运行时只应用解析结果。
- `#storyboardLayer`：主运行时创建的全屏透明 Canvas，专门绘制 Storyboard；它会按 `WidescreenStoryboard` 选择 4:3 或 16:9 坐标，再等比适配整个视口。轨道 `#game` 只绘制 Note、判定线和皮肤，因此故事板不会被轨道区域裁剪，轨道背景也能透出故事板。
- `js/mania-autoplay.js`：无界面的 AutoPlay 数据模块，负责官方风格按键状态帧、压缩 Note 生命周期检查点和有限检查点存储。
- `README.md`、`CHANGELOG.md`、`LICENSE`、`NOTICE.md`、`THIRD_PARTY_NOTICES.md`：项目说明、版本更新和许可证信息。

## 先看这几个区域

右侧“设置与快捷键”现在按用途分成可折叠的设置组：常用设置、音量、视觉与血条、游玩与跳转。AutoPlay 和 No Fail 属于 Mod，统一放在左侧“MOD · 设置”弹窗中；数值滑块右侧的数字可以点击直接输入，按回车或移开焦点后立即生效；快捷键与重置按钮收在“快捷键（点击按键即可修改）”里。大屏菜单/结算态使用三栏弹性布局：左栏贴左、中央舞台居中、右栏贴右；演奏态默认收起侧栏，只保留边缘入口；结果页使用更宽的独立舞台和内部栅格，标题、分数、判定、排行榜和操作按钮按阅读顺序排列；未载入谱面时保留居中的项目标题和左上角载入入口。

在 `js/rhythm4k.js` 中，代码按以下注释分区。可以用编辑器搜索注释标题定位：

设置滑块右侧的数字由 `bindEditableRangeOutputs()` 统一绑定；真正写回滑块的换算在 `commitEditableRangeValue()`。它会识别 `%`、`px`、`ms` 和 `x` 等显示单位，避免把“65%”误写成内部值 65。启动时的缓存数值统一由 `readStoredNumber()` 限制在合法范围，缓存损坏时自动使用默认值。新增可编辑滑块时，只要保留 `input` 和 `output` 放在同一个 `.visual-setting` 里，就会自动获得这两项功能。

快捷键录入会拒绝与轨道键或其他系统操作重复的按键；录入 Mod 时按 Esc 会关闭弹窗，不会误触发暂停。

1. `响应式工作区`：把菜单、画布、设置和排行榜放进桌面三栏/手机折叠布局。
2. `事件与设置`：读取控件、绑定滑块、保存 `localStorage` 设置。
3. `osu!mania 判定（依据 OD）`：集中计算 MAX、300、200、100、50、MISS 的毫秒窗口。
4. `独立 .osu 读取`：调用 `js/beatmap-io.js`，再把音频、背景、视频和 Storyboard 资源装配成可玩的难度。
5. `输入与判定`：处理 keydown/keyup、Note Lock、普通 Note 和 Hold Note。
6. `绘制`：按当前音频时间计算轨道、音符、判定线、血条和 HUD 的位置。
7. `事件`：开始、暂停、重开、返回菜单、Skip 和谱面/皮肤选择。

## 重要变量

- `keyCount`：当前键数，范围 1–18。
- `notes`：当前运行中的音符数组；每个元素包含 `time`、`endTime`、`lane`、`hold` 等字段。
- `currentMap`：当前选择的难度和谱面元数据。
- `gameActive` / `paused`：游戏是否运行、是否暂停。
- `audioOffset`：音频偏移，单位是毫秒；正值表示谱面时间相对音频向前。
- `gameClock`：由 `js/mania-clock.js` 创建的唯一游戏时钟。音轨可用时以音轨为主，AudioLeadIn、无音频谱面和音频结束后使用同一条墙钟时间轴。
- `songMs()`：主运行时读取谱面时间的唯一入口，直接返回 `gameClock.songTime()` 的毫秒值。
- `judgeWindows()`：按官方 `ManiaHitWindows` 的分段 OD 曲线、速度补偿和 EZ/HR 难度倍率返回谱面时间轴上的判定窗口，单位是毫秒；UR 再换算为现实时间。
- `maniaDifficultyRating()`：调用 `js/mania-difficulty.js`，按 Mania 的分列/Overall strain 和 400ms 区段峰值计算星级；星级不是 OD。它使用与官方兼容的旧版不稳定排序处理同一毫秒的和弦，并按完整谱面内容、键数和速度缓存。速度 Mod 会进入 clock rate，并实时刷新所有难度选项；OD 只负责判定窗口，星级没有人为的 15★ 上限。
- `holdActive`：正在按住的 Hold Note。
- `pendingHoldTails`：已经判定过头部、等待尾部结算的 Hold Note；头部 Miss 或提前松开不会被当成普通 Note。
- `headJudge` / `tailJudge`：Hold 头部与尾部各自的判定结果；身体断开只负责 Combo Break，并把尾部高分限制为 MEH。
- `judgeIndex`：按时间递增的过期判定游标；主循环只处理刚刚过期的对象，避免每帧扫描整张谱面。
- `laneQueues` / `laneCursor`：每条轨道自己的输入查找队列和游标，按键时不再从谱面开头遍历。
- `autoPlayFrames` / `autoPlayFrameIndex`：参考官方 `ManiaAutoGenerator` 生成的按键状态帧及当前回放游标。AutoPlay 和跳转重建都通过正常的 `pressLane()` / `releaseLane()` 输入路径执行，不直接补分。
- `autoPlayCheckpointStore`：AutoPlay Seek 的有限检查点缓存。检查点保存正常输入路径产生的分数、判定、Hold 和回放游标；跳转后从最近检查点继续逐帧执行，最多保留 16 项。
- `js/mania-replay.js`：本地回放数据模块。按键边沿和 60 FPS 状态采样会合并为单调毫秒帧；主运行时在结算后提供 JSON 导出，并可把导入的回放重新送入 `pressLane()` / `releaseLane()`。
- `modControls` / `modConflicts`：Mod 的唯一状态入口与官方兼容矩阵。切换 Mod 时会同步变量、复选框和本地保存值；新增 Mod 时不要再单独写一套互斥回调。
- `applyInvertConversion()`：按下一物件处的拍长生成 Invert 长条；`shouldAutoCompleteNoRelease()` 负责 No Release 到尾自动完成。
- `cinemaActive()`：统一控制 Cinema 的 HUD 隐藏；Flashlight 在 Note 之后用一个全舞台矩形渐变绘制，避免高键数重复创建渐变。
- `autoPlayIndex` / `autoPlayHolds`：用于调试的 Note 进度和当前活动 Hold 集合。
- `totalScoringParts`：缓存计分对象数；Tap 算 1，Hold 的头和尾共算 2。
- `scoringState`：由 `js/mania-scoring.js` 创建的纯计分状态；`score`、`combo`、`maxCombo`、`cnt` 只是供现有 HUD 使用的同步别名。
- `timingState`：只保存有效命中的原始毫秒偏差；UR 按 GameplayRate 换算，结果页的其他偏差值保留谱面时间轴单位。
- `health`：血量状态，和计分、偏差统计模块分开维护。
- `mapAudioUrls` / `mapVisualUrls`：当前谱面创建的 Blob URL。换谱前由 `releaseMapObjectUrls()` 统一释放。
- 外部 `.osb` 故事板会应用到谱面包内的所有难度；同一故事板图片按 ZIP 条目共享 Blob URL 与 `Image`，避免大量 Sprite 重复解码。`Animation` 的 `%d` / `%02d` 文件名会在载入时展开，绘制时按 `frameDelay` 和 `LoopOnce`/`LoopForever` 选择帧。
- 外部 `.osb` 的 `Sample` 事件也会应用到谱面包内的所有难度；`.osu` 内置事件和共享 `.osb` 事件合并后按谱面时钟排序，`prepareStoryboardSamples()` 与 `playStoryboardSamples()` 负责去重、零音量处理和 Seek 后游标恢复。
- Storyboard 时间线支持无命令精灵、F/M/MX/MY/S/V/R/C/P 属性保持、L 循环、T 触发器回放、`UseSkinSprites`、`WidescreenStoryboard` 和全屏等比缩放；T 触发器会记录游戏中的 HitSound、Clap、Finish、Whistle、Passing、Failing、HitObjectHit 事件。
- `skinUrls`：当前皮肤图片的 Blob URL。新皮肤完整载入后由旧包的 `dispose()` 释放资源，载入失败不会破坏当前皮肤。
- `activateSkinConfig()`：切换谱面难度或键数时统一应用列宽、按键图、判定线、方向和 Combo 位置，避免混用上一键数的皮肤状态。
- `skinNotePart()` / `skinPieceHeight()`：按列解析普通 Note、Hold 头/身体/尾素材，并保留图片纵横比；尾部遵循 `T → H → Note` 回退，14K–18K 的边距随列宽缩放。
- `hitSoundPlayer`：由 `ManiaAudio.createHitSoundPlayer()` 创建；解码缓存和共享 GainNode 留在模块内部，主运行时只提供当前音量与静音状态。
- `playAudioSafely()` / `playVideoSafely()` / `reportNonFatalAudioError()`：统一处理音频和视频背景播放；浏览器预期的权限拒绝不会刷屏，真正的格式/设备错误会带上下文写入控制台。

## 修改功能时的建议顺序

1. 先确认当前功能属于哪个注释分区。
2. 先改设置变量或数据，再改绘制，最后改按钮事件。
3. 时间相关代码统一使用毫秒；只有访问 `audio.currentTime` 时才转换为秒。
4. 键数相关代码使用 `keyCount`，不要新增写死的 4 个轨道。
5. 修改 Hold Note 时同时检查按下、保持、提前断开、重新按住和原始尾部结算；不要改写 `endTime` 把长条截成 Tap。
6. 修改外观时优先使用现有设置变量和 `localStorage`，避免新增重复状态。
7. 修改键数转换时只改 `currentMap.notes` 的运行副本；保留 `sourceNotes`，这样 4K 谱面可以恢复原始列。

## 可调外观

设置面板目前包含判定线、血条、连击、轨道发光、滚动速度、背景暗化/模糊、音量和滚动方向。Mod 专属参数集中在 MOD 弹窗中。滑块使用 CSS 变量 `--range-pct` 更新扁平化填充比例。

## 测试入口

浏览器控制台可以使用 `window.__maniaDebug` 查看当前状态，并调用：

- `loadDemoMap()`：载入内置练习谱面。
- `startGame()`：开始演奏。
- `selfTestRules()`：检查判定窗口和 Mod 规则。
- `getState()`：读取键数、分数、准确率、UR、OD、Mod 和皮肤状态。
- `loadLooseOsu(files)`：调试时载入独立 `.osu`、`.osb` 和配套样本，验证共享 Storyboard Sample 合并。

`npm run test:storyboard-samples` 使用无头 Chromium 真实解码样本，覆盖独立文件和 `.osz` 两条载入路径。


移植部分、独立实现与外部素材授权范围见 [第三方声明](THIRD_PARTY_NOTICES.md)。
