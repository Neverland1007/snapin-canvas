<h1 align="center"><img src="assets/project-logo-still.svg" width="46" align="absmiddle" alt=""> Snapin Canvas</h1>

<p align="center"><strong>简体中文</strong> &nbsp;·&nbsp; <a href="docs/README.en.md">English</a> &nbsp;·&nbsp; <a href="docs/README.ja.md">日本語</a></p>

<p align="center">Snapin Canvas 是一个 Codex 插件，让你在一张无限画布上管理多条 AI 对话、直观查看每轮产物。<br>将素材沉淀到资产库，随时跨项目调用，减少来回切换，让你用新的工作方式更快推进创作。</p>

<p align="center"><a href="#快速开始">快速开始</a> · <a href="#功能介绍">功能介绍</a> · <a href="#蕉你做事">蕉你做事</a> · <a href="#数据权限与用量">数据</a> · <a href="#开发与验证">开发</a></p>

<p align="center">
  <img src="docs/media/conversations.png" width="608" alt="同时管理不同对话和创作分支">
</p>

## 快速开始

### macOS 一键安装

从 [Releases](https://github.com/Neverland1007/snapin-canvas/releases/latest) 下载适合这台 Mac 的 ZIP。在「关于本机」中，M 系列芯片选 **arm64**，Intel 处理器选 **x64**。解压后双击 `Install Snapin Canvas.command`，安装完成后浏览器会自动打开。以后双击 `~/Applications/Snapin Canvas.command` 即可启动。

安装包内含 Node.js 和运行依赖，无需管理员权限。使用时保持终端窗口打开，按 `Ctrl+C` 停止。安装脚本没有经过 Apple 公证。若系统阻止运行，请先核对发布页的 SHA-256，也可以使用下方源码方式。

### 从源码运行

本仓库提供在本机运行的源码版。推荐使用 macOS、Node.js 24（含 npm）和 Chrome。浏览内置示例无需登录 Codex。接入真实对话、生成图片和使用教练分析，需要本机已登录的 [Codex CLI](https://developers.openai.com/codex/cli/) 及相应模型权限。

```sh
git clone https://github.com/Neverland1007/snapin-canvas.git
cd snapin-canvas
npm ci
node server.mjs
```

打开 [http://127.0.0.1:46287](http://127.0.0.1:46287)，使用期间保持终端运行，按 `Ctrl+C` 停止。首次安装依赖后，Mac 用户也可以双击 `打开画布.command` 启动。仓库已包含前端构建产物。

### 连接本机 Codex

画布通过 `codex app-server` 读写会话。macOS 默认使用 ChatGPT 应用内置的 Codex。如果你单独安装了 CLI，可在项目目录运行以下命令，先检查登录状态，再指定可执行文件启动画布。

```sh
codex login status
BOARD_CODEX="$(command -v codex)" node server.mjs
```

如果端口已被占用，可用 `BOARD_PORT=46288 node server.mjs` 启动，再打开终端显示的地址。

## 功能介绍

### 按需切换到 API 生图

默认使用 Codex 原生生图。要在当前草稿使用 GPT Image 2.6 Sunburst，点击右上角齿轮，填入有模型读取和生图权限的 OpenAI API Key，验证并保存。再点击模型旁的带星图片图标，选择「API 生图」。可在提示词里写明比例，例如「沿用上版标题，改成 16:9 横版」。横版 16:9 请求 3840 × 2160，其他画幅按像素上限换算。

所选 Codex 模型仍负责理解对话、分支和引用。最后一步会将整理后的提示词和本轮附带的参考图发给 OpenAI 图片 API，费用另计。需要沿用某张原图时，请在本轮引用它。每次发送最多请求一张，失败时不会自动重试。新草稿默认恢复原生生图。

选中「API 生图」后，可在菜单下方选择自动、高清、超清或极致。首次使用默认自动，浏览器会记住这个画布上次选择的画质。画质与 Codex 推理强度分别设置，不改变画幅或分辨率。

密钥按画布数据目录保存在本机 macOS 钥匙串，可在设置中更换或移除。此功能需要本机 Swift 命令行工具。

### 同时管理不同对话和创作分支

顺着连线快速回看需求、参考和结果。不用一个个切对话，长对话也可以快速找到资产。

快速载入 Codex 或 GPT 对话。选择「只看图片」可隐藏对话，只查看资产。

<p align="center">
  <img src="docs/media/import-chat.png" width="342" alt="快速载入 Codex 或 GPT 对话">
  <img src="docs/media/images-only.png" width="263" alt="只看图片">
</p>

#### 多个项目对应多个对话

每个项目都可以关联多个会话，方便管理不同项目的对话与产物。

<p align="center">
  <img src="docs/media/projects.png" width="237" alt="多个项目对应多个对话">
  <img src="docs/media/new-project.png" width="235" alt="新建画布项目">
</p>

#### 快速定位任务节点

左下角的助手显示任务进展，左上角的下拉菜单可以快速跳转到对话的最新节点。

<p align="center">
  <img src="docs/media/task-status.png" width="192" alt="任务进展">
  <img src="docs/media/task-list.png" width="203" alt="定位任务节点">
</p>

#### 在画布上查看 Codex 节点

支持展示多种格式的文件、需求澄清和 Skill。

<p align="center">
  <img src="docs/media/node-types.png" width="442" alt="在画布上查看 Codex 节点">
</p>

### 跨对话调用资产

把一个对话里定好的角色、另一个对话里的场景和参考图、某一个对话中的提示词一起引用，直接发起下一轮创作。不再需要反复的切换会话窗口，频繁输入文本、复制粘贴文件。

用 @ 引用资产，像即梦一样直观。

<p align="center">
  <img src="docs/media/cross-chat.png" width="336" alt="跨对话调用资产">
  <img src="docs/media/mention.png" width="271" alt="@资产">
</p>

#### 从节点继续对话或创建分支

有新想法时，直接从当前节点分支到新对话，无需切换窗口。

<p align="center">
  <img src="docs/media/branch.png" width="420" alt="继续对话or分支">
</p>

### 调取资产和提示词

你的项目产物、私藏的 Prompt，随时在侧边唤起，随时收进资料库。在侧栏打开 Pinterest，把参考快速加入画布。

<p align="center">
  <img src="docs/media/assets.png" width="310" alt="资产调取">
  <img src="docs/media/pinterest.png" width="298" alt="侧栏打开 Pinterest">
</p>

#### 提示词的调用、分类与保存

输入框内，快捷调用提示词，一键置入。支持自定义 Prompt 类别与增删操作。

<p align="center">
  <img src="docs/media/prompts.png" width="268" alt="快捷调用提示词">
  <img src="docs/media/manage-prompts.png" width="335" alt="管理 Prompt 类别">
</p>

支持把节点里的 Prompt 一键存入提示词库。

<p align="center">
  <img src="docs/media/save-prompt.png" width="440" alt="存为 Prompt">
</p>

### 重新编辑

不满意结果，不想增加上下文，在产物节点上点「重新编辑」回填当轮提示词和参考素材。可以在原对话替换后续结果，也可分支生成，保留原方案对比。

<p align="center">
  <img src="docs/media/edit-again.png" width="324" alt="重新编辑">
  <img src="docs/media/compare.png" width="283" alt="图片比对功能">
</p>

#### 裁切与比对素材

多选节点卡片，右键选择「比对图片」，即可使用并排、风格和透明度比对。

图片和视频可以直接在画布上裁切。

<p align="center">
  <img src="docs/media/crop-image.png" width="201" alt="图片裁切">
  <img src="docs/media/trim-video.png" width="252" alt="视频裁切">
</p>

#### 重点产物标记

对话长产物多，用标记功能把确定的产物高亮出来，一键整理之后，画板自动把相同颜色标注的产物归成素材组，方便管理。

<p align="center">
  <img src="docs/media/mark.png" width="300" alt="边框颜色">
  <img src="docs/media/group.png" width="215" alt="同色素材组">
</p>

### 蕉你做事

教练笔记是你的个人 AI 协作成长记录。

它会跨项目汇总你与 Agent 的协作经验，帮助你了解：

- 当前短板：哪些问题经常出现，需要注意。
- 近期成长：哪些做法已经改善，值得保持。
- 改进 Agent：如何让 Agent 更准确地理解和执行需求。
- 有效经验：哪些方法经过多次验证，可以复用。

通过「成长回顾」快速了解自己的变化，通过「全部笔记」回溯具体案例和方法，让每一次协作的经验都能为下一次服务。

https://github.com/user-attachments/assets/bc842836-1076-4f17-8ee8-d00f526c87c3

[下载原视频（MP4，8.02 MB）](https://github.com/Neverland1007/snapin-canvas/raw/refs/heads/main/docs/media/coach.mp4)

## 数据、权限与用量

- 源码版个人模式默认将**工程、上传图片和教练记录保存在本机**，分别位于 `画布资料/工程`、`画布资料/上传图片` 和 `画布资料/创作洞察`。这些目录已被 Git 忽略。备份时请另行保留原始文件及关联的 Codex 会话和生成图。
- 发送真实请求时，**Codex 会处理提示词和引用内容**，可能消耗额度。画布服务只监听 `127.0.0.1`，可访问本机对话与文件，请勿将端口公开或转发给他人。
- **教练主动分析默认关闭。** 在右上角「蕉你做事」→「分析设置」选择「同意并开启」，仅对当前项目生效。只分析首次授权后有时间记录的新对话。对话文字、建议和反馈摘要经自动脱敏后交给 Codex 分析和复核，也会参考其他已开启项目的通用做法。每个项目每天最多 12 次调用，会消耗现有额度。教练不发送图片或附件，自动脱敏可能遗漏专有名称。暂停期间的对话可能在恢复后补查。
- 在 macOS 26 及以上系统中，个人版可借助**屏幕读取权限**识别 Codex 窗口中已有的推荐词。用 `BOARD_PREDICTIONS=0 node server.mjs` 可关闭此功能。

### 可选功能与额外依赖

| 功能 | 运行条件 |
| --- | --- |
| ChatGPT 分享页导入、Pinterest 侧栏 | 本机安装 Google Chrome。分享页需能公开访问，导入的是当时的内容，画布不会直接同步整个 ChatGPT 账号历史。 |
| 本机抠图 | macOS 14 及以上、Swift 和系统 Vision 框架。 |
| 扩图合成 | Python 3、Pillow、NumPy 和 OpenCV。使用本机蒙版修补还需 ONNX Runtime，可运行 `python3 scripts/install-expansion-model.py` 下载并校验 LaMa 模型。 |
| 本地 2× / 4× 高清放大 | Python 3、Pillow，以及安装在 `/Applications` 下、包含 Real-ESRGAN x4plus 模型的 Upscayl。 |
| 语音输入 | 需单独配置本机 Python 运行环境、pywhispercpp、OpenCC 和 Whisper 模型。路径见 [server.mjs](src/backend/server.mjs) 中的 `voiceDir`。 |

## 常见问题

**没有登录 Codex 能试用吗？**

可以浏览内置示例。真实对话和生成需要登录并具备相应权限。仅在本机筛选教练笔记不会调用模型。

**找不到 Codex 或者画布无法打开怎么办？**

先检查终端是否还在运行。源码版默认端口为 `46287`，安装包为 `46289`。端口冲突时停止旧服务或更换 `BOARD_PORT`。在终端用 `codex login status` 检查独立 CLI。安装包也可用 `BOARD_CODEX="$(command -v codex)" "$HOME/Applications/Snapin Canvas.command"` 启动。

**升级后为什么没看到旧项目？**

安装包数据在 `~/Library/Application Support/Snapin Canvas/Data/`，与源码版的 `画布资料/` 分开。安装不会迁移旧工程。先停止服务、备份整个数据目录和原始素材，再使用原来的启动方式打开旧项目。

**不希望教练分析对话怎么办？**

保持关闭即可。已开启时，在「分析设置」选择「暂停主动分析」。复制项目或从旧版升级后，需重新授权。请勿在已授权项目中录入保密内容。

## 开发与验证

根目录的 `server.mjs` 是启动入口。日常开发可按下表查找代码。

| 目录 | 内容 |
| --- | --- |
| [src/frontend](src/frontend) · [src/components](src/components) | 画布页面、交互和共用组件，参见[设计约定](docs/design.md) |
| [src/backend](src/backend) | 本地服务、工程存储和会话处理 |
| [src/editor](src/editor) · [scripts](scripts) | 图片与视频编辑、本机处理脚本和构建工具 |
| [src/coach](src/coach) · [src/prediction](src/prediction) | 教练和输入预测，参见[教练模块说明](docs/coach.md) |
| [src/integrations](src/integrations) | Codex、ChatGPT 和 Pinterest 接入 |
| [assets](assets) · [docs](docs) · [tests](tests) | 静态资源、文档和自动化测试 |

在仓库根目录执行以下测试，无需发送真实生成请求。完整的 Python 测试需要 Pillow、NumPy、OpenCV、ONNX Runtime 和 LaMa 模型。

```sh
npm test
# 可选，安装图片处理依赖后运行
python3 scripts/install-expansion-model.py
PYTHONPATH=scripts python3 -B -m unittest discover -s tests -p '*_test.py'
```

修改打包组件后，按需运行对应的构建命令。

```sh
npm run build:reply      # Markdown 回复
npm run build:pin-video  # Pinterest 视频播放
npm run build:clip       # 视频裁切
npm run build:bot        # 助手头像和输入框动效
```

提交问题时请注明 macOS、Node.js 和 Codex 版本，附上复现步骤和预期结果。请先移除截图和日志里的私人对话、文件路径和登录信息。安全问题请参阅[安全与隐私说明](SECURITY.md)。

## 许可

Snapin Canvas 的原创代码采用 [MIT 许可证](LICENSE)。品牌标志、示例图片、角色插画和演示视频等素材不在代码许可范围内。第三方组件和字体保留各自的许可，详见[第三方组件和素材说明](THIRD_PARTY_NOTICES.md)。
