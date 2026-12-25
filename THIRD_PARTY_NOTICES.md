# Snapin Canvas 第三方组件和素材

## 随源码分发的组件

下表列出仓库中已打包的第三方代码和字体。安装时下载的其他依赖及版本见 [package-lock.json](package-lock.json)，各依赖保留原许可。

| 用途 | 组件 | 许可和版权声明 |
| --- | --- | --- |
| 头像、输入框及视频裁切界面 | React、React DOM、Scheduler、bot-avatars、border-beam、voice-glow | [MIT](assets/bot-avatar-LICENSE.txt) |
| 视频裁切 | 改编自 [Kokonut UI](https://github.com/kokonut-labs/kokonutui) 的 Clip Trimmer，作者 @dorianbaffier | [MIT](assets/clip-trimmer-LICENSE.txt) |
| Markdown 消息渲染 | markdown-it、entities、linkify-it、mdurl、punycode.js、uc.micro | [各组件许可和版权声明](assets/reply-markdown-LICENSE.txt) |
| Pinterest 视频播放 | hls.js 及其引用的 video.js 代码 | [版权声明](assets/pin-hls.LICENSE) · [Apache-2.0 全文](assets/Apache-2.0.txt) |
| 教练面板字体 | Noto Sans SC | [SIL Open Font License 1.1](assets/coach/noto/LICENSE) |
| 团队更新面板 | three.js，场景改编自提供的 Asteroid Belt Planet | [three.js MIT](assets/update-orbit-LICENSE.txt) |

## 图片、视频和品牌

项目代码的许可范围不包括品牌标志、示例图片、角色插画和 [README 演示素材](docs/media/)。演示中出现的第三方界面、商标、图片及视频归各自权利人所有。单独使用或再分发这些素材前，请确认相关授权。

## macOS 安装包

安装包内含 Node.js 24.24.0（见包内 `app/runtime/LICENSE`）及锁定版本的 Playwright Core（见 `app/node_modules/playwright-core/` 中的 LICENSE、NOTICE 和 ThirdPartyNotices.txt）。这两项随 ZIP 分发，源码仓库未收录其二进制文件。重建时先执行 `npm ci`，再执行 `bash scripts/macos/package.sh`，输出到 `dist/`。打包脚本校验官方 Node.js 压缩包的 SHA-256。

## 可选工具

Codex、Chrome、Upscayl 等工具由用户自行安装。扩图和语音识别使用的模型权重未随本仓库分发。使用或分发这些工具及模型时，请查阅各自的使用条款和许可。
