# AI 漫剧全流程 · AIGC 小说影视化流水线

> **公开源码版 · v0.8.0**：包含源码、内置演示文本、说明和检查脚本，不含模型权重、用户项目/成片、运行时或私人 Git 历史。公开可见并不自动授予开源许可。

## 快速上手

1. 安装 Node.js 24，在项目根目录运行 `node server.js`，浏览器访问 http://127.0.0.1:8765/。
2. 输入小说或使用内置示例，建立分镜，编辑脚本与旁白。规则分镜和基础程序动画无需模型。
3. AI 自动出片需按 [使用说明](使用说明.txt) 准备本机 Ollama/Qwen、ComfyUI/Wan 及相应权重，再生成角色、首帧、视频与旁白；人工复核后合成，或取得明确标记为未审核的试片。
4. 项目可导入/导出 JSON，单 HTML 版按下文生成。不要提交本地生成数据。

**更新日志**：[CHANGELOG.md](CHANGELOG.md)（北京时间，历史版本亦已整理）。

**代码审查**：[贡献要求](CONTRIBUTING.md) · [初始审查](docs/INITIAL_REVIEW.md) · [安全说明](SECURITY.md)

v0.8.0 在本机服务版点击“从原文全自动生成试片”，即可从输入到可下载的未审核样片。使用原文选句、共享角色图和动态首帧约束，检查画面冻结、颜色与构图突变。每镜至多自动复试一次。可直接比较原始镜头与试片。系统无法保证角色身份、动作、色彩或语义完全正确。人工确认的合成入口继续保留。

v0.7.0 可从原文自动制作。选择“自动生成角色、首帧和视频”，本机 Qwen 先为每个片段选择出镜主体，Wan 单帧采样生成角色图，VACE 结合角色和场景生成首帧及视频，系统语音制作旁白。可在首帧阶段停下，核对并单镜重画。导出前保留人工确认。运行需要下述两种 Wan 权重和 Ollama，未安装时不会自动下载或使用云服务。

v0.6.0 支持首帧、共享角色参考图和可选动作参考。选择本机图生视频需要在 ComfyUI 的 diffusion_models 下准备 wan2.1_vace_1.3B_fp16.safetensors。服务按本机固定图调用 WanVaceToVideo，逐镜回填 MP4。跨镜对照直接抽取视频帧，用于人工检查。重新生成可能漂移。

v0.5.0 新增本地 ComfyUI 文生视频。先在本机运行 ComfyUI，再启动工作台。工作台固定请求 127.0.0.1，默认 8188，可设 AIGC_COMFY_PORT。Wan 2.1 T2V 1.3B 权重与推理环境另装，模型清单见使用说明。无须云密钥。自动卸载作用于整个空闲实例，建议专用进程。

使用浏览器完成分镜编辑、逐镜校对和带字幕短片导出。每镜可选场景动作、雨雪、原图慢推或导入视频，支持截取、无声预演及环境音。详见 [使用说明](使用说明.txt)。

- 单文件版可直接在浏览器打开。用 Node.js 24 在源码目录执行 node server.js --standalone studio.html，末尾可加一份成片 JSON 路径以嵌入示例。目标文件必须不存在。页面不请求服务，项目下载后自行保管，原文和素材会随页面一起分发。
- 本地服务版运行 node server.js --open 自动选择空闲端口，或执行 node server.js 后访问 http://127.0.0.1:8765/。Ctrl+C 停止。Windows 系统语音、macOS Tingting 语音和 Ollama 的 qwen3.5:2b-q4_K_M 均为可选。Mac 尚待实机验证。
- 发布包的 Start.cmd 和 Start.command 在程序目录用随包的 Node 执行 server.js --open。旧 Windows 启停脚本适用于旧包。

```text
node tests/api-smoke.cjs
node tests/tool-contract.cjs
```

项目现状见 [CONTEXT.md](CONTEXT.md)，工具白名单、调用示例和契约见 [docs/tools.md](docs/tools.md)，保存及读取约定见 [docs/api.md](docs/api.md)。

## 安装提交前检查

需要 Git 与 PATH 中的 Node.js 24。在独立项目仓库根目录执行以下命令。已有自定义钩子时先整合，避免覆盖原配置。

```sh
git config --local core.hooksPath .githooks
git hook run pre-commit
```

在包含本项目子目录的合并仓库中，从仓库根目录安装时将路径换成 `aigc-novel-screen/.githooks`。钩子只检查此项目。使用共享 Git 工作树时注意本地配置共享。非 Windows 系统应保留钩子的可执行位。源码压缩包没有 Git 索引，可直接运行上面的两套测试。

## 日常操作

在项目目录用 `git add -- 文件名` 暂存本次文件，核对 `git diff --cached -- .`，再执行 `node scripts/gate.cjs`。只检查暂存版本，未暂存改动不会参加。通过后正常提交，pre-commit 自动再跑一次。安装和手动复核均需本机操作，Git 不随克隆分发本地配置。

脚本按 AGENTS.md 检查文件范围、常见凭证、静态依赖和空白，然后将暂存版本写入临时目录，检查 JS 语法并串行运行接口和工具测试。默认测试端口 8878，可用 AIGC_TEST_PORT 指定空闲端口。出现 BLOCK 时按原因修复后重新暂存。浏览器回归需要另备 Edge 和 Playwright，不纳入提交门禁。
