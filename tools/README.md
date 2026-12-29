# 离线构建

- 文件夹用途　把模块入口和文档打包为可独立打开的 HTML。
- 目录结构　build-single-file.cjs 打包，single-target.cjs 解析版本化输出路径。
- 文件管理规则　将 CommonJS 工具放在本层。构建产物写入项目内单独的 HTML 文件。
- 使用注意事项　使用 npm run build:single。需要另存时设置 MANIA_SINGLE_OUTPUT，禁止覆盖不同内容。
