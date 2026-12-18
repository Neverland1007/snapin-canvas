# Snapin Canvas v0.6.0

在一张无限画布上整理 Codex 对话、对比不同分支的结果，随时复用项目里的图片和提示词。

## 下载和安装

- Apple 芯片（M 系列）请选择 **Snapin-Canvas-0.6.0-macOS-arm64.zip**。
- Intel Mac 请选择 **Snapin-Canvas-0.6.0-macOS-x64.zip**。
- 下载同页的 `SHA256SUMS.txt`。在下载目录运行 `shasum -a 256 -c SHA256SUMS.txt --ignore-missing`，确认你下载的文件显示 `OK`。
- 解压并双击 `Install Snapin Canvas.command`。安装包内含 Node.js 24.24.0 和浏览器接入组件。下次双击 `~/Applications/Snapin Canvas.command`，使用期间请保持终端打开。

安装脚本未经 Apple 签名和公证。若 macOS 阻止运行，可按 [源码安装说明](https://github.com/Neverland1007/snapin-canvas#快速开始) 启动。Intel 包通过 Rosetta 测试，未在 Intel 实机上验证。

## 本版功能

- 将多个项目、对话和创作分支放在画布中，沿连线查看每轮的参考与产物。
- 在不同对话之间引用素材、收集提示词，重新编辑已有结果，并裁切、标记和比较素材。
- 教练「蕉你做事」按项目征求授权。主动分析默认关闭，同意后仅处理首次授权后有时间记录的新对话，分析和复核会使用 Codex 额度。可以选择仅在本机筛选。

## 使用前请留意

演示无需登录。真实对话与生成需要登录 Codex 并具备模型权限。分享链接导入、Pinterest 侧栏需要 Chrome。图片处理和语音功能的可选依赖见 README。

安装版默认使用本机端口 `46289`，数据保存在 `~/Library/Application Support/Snapin Canvas/Data/`。源码版默认使用 `46287` 和项目下的 `画布资料/`。两者独立，不自动迁移或覆盖。升级前请备份工程、素材及关联的 Codex 会话。

原创代码采用 MIT 许可，演示素材及第三方组件的使用范围见 [第三方声明](https://github.com/Neverland1007/snapin-canvas/blob/main/THIRD_PARTY_NOTICES.md)。

[English instructions](https://github.com/Neverland1007/snapin-canvas/blob/main/docs/README.en.md) · [日本語の手順](https://github.com/Neverland1007/snapin-canvas/blob/main/docs/README.ja.md)
