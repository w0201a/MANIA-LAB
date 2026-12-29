# 自动化测试

- 文件夹用途　用合成输入检查模块和离线版的一致性。
- 目录结构　测试脚本在本层，results 存放本地结果。
- 文件管理规则　专项以 -audit.cjs 结尾。生成的截图与报告不入库。
- 使用注意事项　从根目录按 README 安装测试依赖并构建，按顺序运行计时相关测试。中继脚本仅为保留的协议实验，游戏内多人功能仍暂停。

## 验证命令

| 命令 | 覆盖范围 |
| --- | --- |
| npm test | 游戏模块和规则自测 |
| npm run test:review | 结算与复盘 |
| npm run test:single | 校验所有内嵌脚本、样式和文档的内容摘要及版本 |
| npm run test:skin-compat | 模块版皮肤和故事板 |
| npm run test:skin-single | 单文件皮肤和故事板 |
| npm run test:storyboard-samples | 谱面样本与时间轴 |
| npm run test:latency | 浏览器音频图 |
| npm run test:hitsounds | 模块与离线打击声 |
| npm run test:gameplay | 两个入口的时钟、输入采样、判定、切谱、暂停恢复与画面 |
| npm run test:auto-seek | 自动演奏的判定、停帧、拖动、定位、音量与音频恢复 |
| npm run test:timing-regression | 前奏、结束事件、长条结算顺序、有声与无声切谱，另含三轮双入口时序对照 |
| npm run test:all | 串行运行以上检查 |

游玩测试使用全新浏览器上下文的游戏接口。它核对 1K、4K、7K、18K 的画面、计分、HUD 恢复和音频时钟，保存画布截图及帧间隔。它不测实体设备延迟。可选中继自测 npm run test:relay 需先运行 npm ci。
