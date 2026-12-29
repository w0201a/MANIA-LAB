# Mania Mod 源码对照与实现范围

版本：v0.13.0。日期：2026-11-06。历史对照源码快照为 `ppy/osu@77df204df2e217cdbf884cf4ce9aaa442ce21e07`。2026-12-27 已将本地 `references/osu-lazer` 覆盖为 `ppy/osu@fbbb469a0f91864804a1bd2b1f39a03b020a8add`，后续兼容性修订以当前工作树复核。

本次逐项读取本地官方 Mania 专用类、相关公共基类、ManiaScoreMultiplierCalculator、ManiaHitWindows、ManiaHealthProcessor 和 PlayfieldCoveringWrapper。未编译或运行原生 lazer，下面区分已实现行为与未做到逐帧一致的部分。

## 原生分数倍率

来源：`references/osu-lazer/osu.Game.Rulesets.Mania/Scoring/ManiaScoreMultiplierCalculator.cs`。Mania 模式的难度与视觉增加 Mod 不直接给出 osu!standard 模式的加分倍率。

| Mod | 当前原生因子 | 实际行为 |
| --- | --- | --- |
| EZ | 0.50 | 判定宽限、HP×0.5、可配额外生命（默认2） |
| HR | 1.00 | 判定收紧、HP×1.4上限10；不镜像列 |
| DA | 0.50 | OD/HP独立覆盖；Extended OD -15..15, HP 0..11 |
| NF | 0.50 | HP不触发失败，与SD/PF/Cinema互斥 |
| HT | 0.30默认 | 可配0.50..0.99速率及音高选项，倍率由速率公式计算 |
| DC | 0.30默认 | 默认0.75x低音高；非默认速率固定音高仍未复刻 |
| DT | 1.00 | 可配1.01..2.00速率和音高选项；Mania不加分 |
| NC | 1.00 | 默认1.50x高音高；官方伴奏未复刻 |
| HD | 1.00 | 判定侧空间遮罩，覆盖160..400参考像素随Combo增加 |
| FI | 1.00 | 来音侧空间遮罩；与HD/CO/FL互斥 |
| FL | 1.00 | 中央矩形光区、0.5..3尺寸倍率；非追随判定线的圆形灯 |
| CO | 1.00 | 20..80%覆盖比例，沿/逆滚动方向，0.25高渐变 |
| MR | 1.00 | 整谱水平列翻转 |
| RD | 1.00 | 整谱固定列置换；保留排列用于回放 |
| IN | 1.00 | 同列相邻头部生成LN，尾部留半间隔或1/4拍的较大持续量，取消Break |
| HO | 0.90 | LN转为头部Tap，删除LN尾部计分部件 |
| NR | 0.90 | 保持至尾自动最高判定；提前释放仍经正常尾窗口；中断后上限MEH |
| CS | 0.90 | 忽略SV视觉变速；不移动音符时间 |
| CL | 1.00当前新成绩 | Classic命中窗口；原始旧版成绩存在0.96兼容分支，不应用于新成绩 |
| V2 | 1.00 | Classic + V2切到新窗口，非另一套简化计分 |
| SD | 1.00 | Miss/Combo Break失败，自动重开默认关 |
| PF | 1.00 | 默认允许GREAT；可仅允许PERFECT；自动重开默认开 |
| AT | 1.00但不存玩家成绩 | 自动输入，非人类有效成绩，不录制玩家回放 |
| CN | 1.00但不存玩家成绩 | 隐藏整个规则集、HUD/皮肤层，保留自动音效；观赏忽略视觉用户偏好 |
| MU | 1.00 | 随Combo渐进静音，可反向、影响音效、启用节拍器 |

有效 Mod 的因子相乘；互斥项不能同时生效。例：EZ 0.50 × NF 0.50 = 0.25；EZ 0.50 × NF 0.50 × HT 0.30 × NR 0.90 × CS 0.90 = 0.06075。

HT/Daycore 使用源码的 `rateAdjustMultiplier`：先截到0.1，然后与1相减；速度<1时为 `0.6 + (trunc(speed*10)/10 - 1)`。因此默认0.75的因子为0.30，0.60为0.20。DT/NC不使用这个降低倍率因子。

键数Mod在原生转换谱面上有0.90因子；网页版目前的1K–18K重映射不是原生osu!standard->mania完整转换器，不将它宣称为完整实现官方Key Mods。

## 用户要求的覆盖倍率

“覆盖最终倍率”是明确标记的网页自定义练习规则：范围0.05..1.00。开启后完全替代原生乘积，不再叠乘；关闭后恢复源码因子计算。原生组合本身允许小于0.05，不被自定义范围强行截断。
覆盖开关、数值和其他Mod参数一同写入回放载荷并签名，播放时恢复，退出后还原原配置。成绩带 CUSTOM 标记。AT/CN仍不保存玩家成绩。

## 源码阅读入口

### EZ
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModEasy.cs`：12 public class, 18 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModEasyWithExtraLives.cs`：17 public abstract, 35 IncompatibleMods, 41 ApplyTo, 19 SettingSource

### HR
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModHardRock.cs`：11 public class, 17 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModHardRock.cs`：12 public abstract, 19 IncompatibleMods, 25 ApplyTo

### DA
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModDifficultyAdjust.cs`：8 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs`：16 public abstract, 32 IncompatibleMods, 116 ApplyTo, 38 SettingSource

### NF
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModNoFail.cs`：8 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModNoFail.cs`：14 public abstract, 21 IncompatibleMods, 39 ApplyTo, 21 FailCondition

### HT
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModHalfTime.cs`：8 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModHalfTime.cs`：15 public abstract, 55 ApplyTo, 22 SpeedChange, 24 SettingSource

### DC
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModDaycore.cs`：8 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModDaycore.cs`：14 public abstract, 45 ApplyTo, 24 SpeedChange, 23 SettingSource

### DT
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModDoubleTime.cs`：8 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModDoubleTime.cs`：15 public abstract, 55 ApplyTo, 22 SpeedChange, 24 SettingSource

### NC
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModNightcore.cs`：9 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModNightcore.cs`：24 public abstract, 55 ApplyTo, 34 SpeedChange, 33 SettingSource

### HD
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModHidden.cs`：34 IncompatibleMods, 46 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModHidden.cs`：11 public abstract, 19 ApplyTo

### FI
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModFadeIn.cs`：13 public class, 21 IncompatibleMods

### FL
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModFlashlight.cs`：16 IncompatibleMods
`references/osu-lazer/osu.Game/Rulesets/Mods/ModFlashlight.cs`：31 public abstract, 59 ApplyTo, 40 SettingSource

### CO
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModCover.cs`：15 public class, 25 IncompatibleMods, 35 SettingSource

### MR
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModMirror.cs`：14 public class, 19 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModMirror.cs`：9 public abstract

### RD
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModRandom.cs`：16 public class, 20 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModRandom.cs`：12 public abstract, 19 SettingSource

### IN
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModInvert.cs`：18 public class, 30 IncompatibleMods, 32 ApplyTo

### HO
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModHoldOff.cs`：18 public class, 30 IncompatibleMods, 32 ApplyTo

### NR
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModNoRelease.cs`：33 IncompatibleMods, 35 ApplyTo

### CS
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModConstantSpeed.cs`：15 public class, 27 ApplyTo

### CL
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModClassic.cs`：11 public class, 13 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModClassic.cs`：10 public abstract

### V2
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModScoreV2.cs`：11 public class, 13 ApplyTo
`references/osu-lazer/osu.Game/Rulesets/Mods/ModScoreV2.cs`：14 public class

### SD
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModSuddenDeath.cs`：8 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModSuddenDeath.cs`：14 public abstract, 24 IncompatibleMods, 14 FailCondition

### PF
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModPerfect.cs`：12 public class, 17 FailCondition, 14 SettingSource
`references/osu-lazer/osu.Game/Rulesets/Mods/ModPerfect.cs`：14 public abstract, 24 IncompatibleMods, 14 FailCondition

### AT
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModAutoplay.cs`：12 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModAutoplay.cs`：14 public abstract, 26 IncompatibleMods

### CN
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModCinema.cs`：13 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModCinema.cs`：26 public class, 15 public abstract, 33 IncompatibleMods, 18 ApplyTo, 33 FailCondition

### MU
`references/osu-lazer/osu.Game.Rulesets.Mania/Mods/ManiaModMuted.cs`：9 public class
`references/osu-lazer/osu.Game/Rulesets/Mods/ModMuted.cs`：21 public abstract, 61 ApplyTo, 40 SettingSource

## 与原生仍有差异的部分

- NC原生NightcoreBeatContainer节奏伴奏未复刻；NC/DC只提供默认速度，非默认速度的固定音高未实现，UI禁止假装支持。DT/HT速度和音高选项已提供。
- FL默认矩形与尺寸倍率已实现，但原生Combo动态尺寸、Break自动放大和800ms过渡没有完整复刻。
- HD/FI/CO已从逐Note透明度改为音符层空间mask；原生缓动、不同皮肤的参考高度补偿与着色器边缘不保证逐像素一致。
- Muted主音量的500ms OutQuint渐进、Combo阈值、反向与音效衰减已实现；节拍器用网页合成音色，不是官方音频样本。
- NR、HO和IN已验证基本转换/判定与回放路径；HO改变最常见BPM时官方做的EffectPoint补偿未完整复刻。
- CS使用固定视觉速度，原生TimeRange与Mania客户端滚速标尺不完全等同网页滚速。
- Mania健康增量与EZ/HR对HP的调整已接入，完整原生失误恢复、触摸皮肤动画、所有Break/暂停恢复细节不保证完全相同。
- Random的固定排列可回放复现，按System.Random兼容种子排序实现；没有拿原生.NET客户端对同种子排列做交叉执行验证。
- CL/V2命中窗与当前标准化分数路径已测试；未宣称实现所有stable版本的历史回放计分。
