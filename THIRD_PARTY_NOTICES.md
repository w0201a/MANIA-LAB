# 第三方项目与资源声明

## ppy/osu

- 名称：osu!
- 来源：https://github.com/ppy/osu
- 许可证：MIT License（以仓库当前许可证文件为准）
- 用途：参考 osu!mania 的规则集、轨道、输入、判定、Hold Note、计分与游戏结构设计。
- 本次规则对照版本：`ppy/osu@48c4800e3ae4ee752452cdff83bd3787ccf3105f`。
- 关系：MANIA LAB 是独立的浏览器实现，不是 osu! 官方客户端。
- 代码状态：`js/mania-difficulty.js` 对照 `ManiaDifficultyCalculator`、
  `ManiaDifficultyHitObject`、`Strain`、`IndividualStrainEvaluator` 和
  `OverallStrainEvaluator` 独立实现。`js/mania-hold.js` 对照 `TailNote`、
  `DrawableHoldNote`、`DrawableHoldNoteTail`、`OrderedHitPolicy` 与
  `TestSceneHoldNoteInput`
  独立实现 Hold 尾部释放宽限、断开和结果上限。Mania 星级计算中的旧版不稳定排序由 `LegacySortHelper` 按 MIT
  许可证移植为 JavaScript，用于保持同一时刻物件的官方兼容顺序；`js/mania-autoplay.js`
  中 AutoPlay 的按下、Tap 延迟松开与 Hold 尾部松开规则参考
  `ManiaAutoGenerator` 移植为浏览器按键状态帧。`js/mania-scoring.js` 对照
  `ScoreProcessor`、`ManiaScoreProcessor` 与 `ManiaScoreMultiplierCalculator`
  独立实现标准化计分状态。`js/mania-statistics.js` 对照 `HitEventExtensions`
  独立实现有效命中筛选、Welford UR 与偏差摘要；Seek 检查点是本项目为网页长谱面性能独立实现。
  `js/mania-skin.js` 对照 `LegacyManiaSkinDecoder` 与
  `LegacyManiaSkinConfiguration` 独立实现多键数 `skin.ini` 读取、默认列宽和重复配置处理；
  Hold 的素材回退、纵横比和上下滚动翻转行为另对照 `LegacyNotePiece`、
  `LegacyBodyPiece`、`LegacyHoldNoteHeadPiece` 与 `LegacyHoldNoteTailPiece` 独立实现。
  `js/mania-audio.js` 参考 `DrawableManiaHitObject` 的判定后样本播放生命周期；Web Audio
  解码、缓存、共享音量节点与换谱竞态处理是本项目的浏览器实现。
  `js/mania-clock.js` 对照 `IGameplayClock`、`GameplayClockContainer`、
  `MasterGameplayClockContainer` 及其时钟测试，独立实现谱面毫秒时间、暂停、Seek、
  播放速率、AudioLeadIn 和音轨结束后的墙钟续接。
  首段空白跳过的输入与显示周期参考公共
  `SkipOverlay`，尾部空白跳过是本项目按用户需求独立实现。Mod 互斥矩阵参考 Mania Mod 类及公共 Mod 基类的
  `IncompatibleMods` 定义重新实现。其他规则代码参考其公开架构与玩法行为。本项目没有包含
  官方皮肤、图片、音效、字体、音乐或谱面资源。

`LegacySortHelper` 同时注明其排序算法源自 Microsoft .NET Reference Source；
原文件中的 Microsoft 版权与许可说明继续适用：
https://referencesource.microsoft.com/#mscorlib/system/collections/generic/arraysorthelper.cs

## osu! Wiki 内容

公开发行版不附带 Wiki 镜像。引用的第三方文字和图片仍归原作者所有。

## 用户导入资源

`.osu`、`.osz`、`.osk`、音乐、图片、视频和 Storyboard 资源由用户在浏览器中选择或提供。播放器不会将这些资源重新许可为 MIT，也不会将其上传到网络。使用和再分发前请确认资源作者的许可。

## 依赖

当前入口使用浏览器原生 HTML/CSS/JavaScript、Canvas、Web Audio API 和 File API，没有 npm/CDN 运行时依赖。

## 2026-11-06 源码对照补充

v0.10.3 的故事板、Skip 与游玩层级对照本地 `ppy/osu@77df204df2e217cdbf884cf4ce9aaa442ce21e07`；原计分/难度等模块此前参考版本不因此自动改变。实际阅读路径、行号和未兼容项见 `docs/lazer-source-audit.md`。用户谱面及音乐、视频、皮肤不作为本项目自有资产授权。


## 参考实现的版权与许可

LegacySortHelper 所引用的排序代码保留原版权声明。

Copyright (c) Microsoft Corporation. All rights reserved.

以下是 ppy/osu 中的许可文本，适用于上文标注的移植部分。

Copyright (c) 2025 ppy Pty Ltd <contact@ppy.sh>.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
