<h1 align="center"><img src="../assets/project-logo-still.svg" width="46" align="absmiddle" alt=""> Snapin Canvas</h1>

<p align="center"><a href="../README.md">简体中文</a> &nbsp;·&nbsp; <strong>English</strong> &nbsp;·&nbsp; <a href="README.ja.md">日本語</a></p>

<p align="center">Snapin Canvas is a Codex plugin that brings multiple AI conversations together on an infinite canvas.<br>See what each turn produced, save assets to your library, and reuse them across projects without switching between chats.</p>

<p align="center"><a href="#quick-start">Quick start</a> · <a href="#features">Features</a> · <a href="#ai-coach">AI coach</a> · <a href="#data-permissions-and-usage">Data</a> · <a href="#development-and-testing">Dev</a></p>

<p align="center">
  <img src="media/conversations.png" width="608" alt="Conversations and their branches on one canvas">
</p>

## Quick start

### Install on macOS

Download the ZIP from [Releases](https://github.com/Neverland1007/snapin-canvas/releases/latest). In About This Mac, choose **arm64** for Apple silicon or **x64** for Intel. Unzip it and double-click `Install Snapin Canvas.command`. The browser opens after installation. Launch it again from `~/Applications/Snapin Canvas.command`.

Node.js and runtime dependencies are included. No administrator access is required. Keep Terminal open and press `Ctrl+C` to stop. The installer is not notarized by Apple. If macOS blocks it, check the release SHA-256 or use the source instructions below.

### Run from source

This repository contains the source code for running Snapin Canvas locally. We recommend macOS, Node.js 24 with npm, and Chrome. You can explore the built-in example without signing in. To connect your own conversations, generate images, or use the AI coach, sign in to the [Codex CLI](https://developers.openai.com/codex/cli/) on this computer. Your account needs access to the relevant models.

```sh
git clone https://github.com/Neverland1007/snapin-canvas.git
cd snapin-canvas
npm ci
node server.mjs
```

Open [http://127.0.0.1:46287](http://127.0.0.1:46287). Keep the terminal open while you work and press `Ctrl+C` to stop the server. On a Mac, you can also double-click `打开画布.command` after installing dependencies. The repository includes the built frontend.

### Connect to a local Codex installation

Snapin Canvas uses `codex app-server` to read and write conversations. On macOS, it uses the Codex executable bundled with the ChatGPT app by default. If you installed the CLI separately, run these commands from the project directory to check your sign-in status and start the canvas with that executable.

```sh
codex login status
BOARD_CODEX="$(command -v codex)" node server.mjs
```

If the default port is busy, run `BOARD_PORT=46288 node server.mjs` and open the address printed in the terminal.

## Features

### Follow multiple conversations and creative branches

Follow the connections to trace a result back to the original request and reference images. You can find assets even in long conversations without opening each chat separately.

Import Codex and ChatGPT conversations. Choose **Images only** (只看图片) to hide the conversation text and focus on the images.

<p align="center">
  <img src="media/import-chat.png" width="342" alt="Import a Codex conversation or a shared ChatGPT chat">
  <img src="media/images-only.png" width="263" alt="The same canvas with conversation text hidden">
</p>

#### Organize conversations by project

Choose which conversations belong to each project so you can keep track of the chats and their outputs together.

<p align="center">
  <img src="media/projects.png" width="237" alt="Switch between projects and their conversations">
  <img src="media/new-project.png" width="235" alt="Create a canvas project">
</p>

#### Check progress and jump to a task

The bot in the lower left shows task progress. Use the menu in the upper left to jump to the latest node in a conversation.

<p align="center">
  <img src="media/task-status.png" width="192" alt="Check task progress">
  <img src="media/task-list.png" width="203" alt="Jump to the latest node in a conversation">
</p>

#### View Codex content on the canvas

Nodes can display multiple file formats, requests for clarification, and skills in different layouts.

<p align="center">
  <img src="media/node-types.png" width="442" alt="File previews, clarification requests, and skills in canvas nodes">
</p>

### Combine assets from different conversations

Start your next turn with a character you finalized in one chat, a scene and reference images from another, and a prompt from a third. You can reference them together without retyping text or copying files between windows.

Mention assets with @, as in Jimeng (即梦).

<p align="center">
  <img src="media/cross-chat.png" width="336" alt="Reference assets from multiple conversations in one prompt">
  <img src="media/mention.png" width="271" alt="Use @ to reference images in a prompt">
</p>

#### Drag from a node to continue or branch a conversation

When you have a new idea, start a separate chat from that node without leaving the canvas.

<p align="center">
  <img src="media/branch.png" width="420" alt="Continue a conversation or branch into a new chat">
</p>

### Find and save assets

Open the sidebar to access project outputs and favorite prompts, or save them to your library for later. Open Pinterest in the sidebar to add references directly to the canvas.

<p align="center">
  <img src="media/assets.png" width="310" alt="Browse project assets in the sidebar">
  <img src="media/pinterest.png" width="298" alt="Browse Pinterest alongside the canvas">
</p>

#### Insert, organize, and save prompts

Insert a saved prompt with one click from the prompt field. Create your own categories and add or remove prompts.

<p align="center">
  <img src="media/prompts.png" width="268" alt="Insert a saved prompt">
  <img src="media/manage-prompts.png" width="335" alt="Manage prompt categories and entries">
</p>

You can also save a prompt directly from a node.

<p align="center">
  <img src="media/save-prompt.png" width="440" alt="Save a node’s prompt to the library">
</p>

### Re-edit an earlier result

To try again without adding another turn to the conversation, choose **Re-edit** (重新编辑) on the output node. Snapin Canvas restores the prompt and references from that turn. Replace the results that follow in the same chat, or generate a new branch to compare with the original.

<p align="center">
  <img src="media/edit-again.png" width="324" alt="Re-edit a result using the original prompt and references">
  <img src="media/compare.png" width="283" alt="Compare images in different views">
</p>

#### Crop, trim, and compare

Select several image nodes, right-click, and choose **Compare images** (比对图片). Compare styles side by side, use a split view, or overlay the images and adjust the opacity.

Crop images and trim videos directly on the canvas.

<p align="center">
  <img src="media/crop-image.png" width="201" alt="Crop an image">
  <img src="media/trim-video.png" width="252" alt="Trim a video">
</p>

#### Mark and group selected results

Use colored borders to highlight the results you want to keep. Choose **Organize** (一键整理) to group assets marked with the same color.

<p align="center">
  <img src="media/mark.png" width="300" alt="Mark a result with a colored border">
  <img src="media/group.png" width="215" alt="Assets grouped by border color">
</p>

### AI coach

Coach Notes (教练笔记) keeps a personal record of how you work with AI agents across projects. It helps you answer four questions.

- **Recurring problems** — What keeps going wrong, and what should you watch for?
- **Recent progress** — Which habits have improved and are worth keeping?
- **Guiding the agent** — How can you help the agent understand and carry out your requests more accurately?
- **Proven methods** — Which approaches have worked repeatedly and are worth reusing?

Open **Progress review** (成长回顾) to see what has changed. Browse **All notes** (全部笔记) to revisit specific examples and apply what you learned to your next project.

https://github.com/user-attachments/assets/bc842836-1076-4f17-8ee8-d00f526c87c3

[Download the original video (MP4, 8.02 MB)](https://github.com/Neverland1007/snapin-canvas/raw/refs/heads/main/docs/media/coach.mp4)

## Data, permissions, and usage

- **Local storage.** When running from source in personal mode, projects, uploaded images, and coach records are stored in `画布资料/工程`, `画布资料/上传图片`, and `画布资料/创作洞察`, respectively. Git ignores these directories. When backing up your work, also keep the original files, associated Codex conversations, and generated images.
- **Codex access.** When you send a request, Codex processes your prompt and referenced content. This may count toward your usage limits. The server listens only on `127.0.0.1` and can access local conversations and files. Do not expose or forward the port to others.
- **Automatic coaching is off by default.** Open Coach (蕉你做事) → Analysis settings (分析设置) → Agree and enable (同意并开启) for the current project. Only timestamped conversations after the first grant are eligible. Codex analyzes and reviews automatically redacted text, suggestions and feedback summaries, and may use general practices from other enabled projects. Up to 12 requests per project per day count toward your quota. No images or attachments are sent. Redaction can miss names. Resuming may include turns from the pause period.
- **Screen access.** On macOS 26 or later, personal mode can use screen recording permission to read suggestions already visible in the Codex window. Start the server with `BOARD_PREDICTIONS=0 node server.mjs` to disable this feature.

### Optional features and dependencies

| Feature | Requirements |
| --- | --- |
| Import shared ChatGPT chats and browse Pinterest | Install Google Chrome locally. A shared chat must be publicly accessible. Importing captures the conversation as it appears at that time. It does not sync your full ChatGPT history. |
| Remove image backgrounds locally | macOS 14 or later, Swift, and the system Vision framework. |
| Expand images | Python 3, Pillow, NumPy, and OpenCV. Local masked inpainting also requires ONNX Runtime. Run `python3 scripts/install-expansion-model.py` to download and verify the LaMa model. |
| Upscale images locally by 2× or 4× | Python 3, Pillow, and Upscayl installed in `/Applications` with the Real-ESRGAN x4plus model. |
| Voice input | A separate local Python environment, pywhispercpp, OpenCC, and a Whisper model. See `voiceDir` in [server.mjs](../src/backend/server.mjs) for the paths. |

## FAQ

**Can I try it without signing in?**

Yes. You can explore the demo and filter notes locally. Real chats and generation require a signed-in Codex account and model access.

**What if the canvas or Codex will not start?**

Keep Terminal open. The source uses port `46287` and the installer uses `46289`. Stop a conflicting service or change `BOARD_PORT`. For a separate CLI, check `codex login status` and launch with `BOARD_CODEX="$(command -v codex)" "$HOME/Applications/Snapin Canvas.command"`.

**Where are my previous projects?**

The installer uses `~/Library/Application Support/Snapin Canvas/Data/` and does not migrate the source directory `画布资料/`. Stop the service and back up the full data directory and original assets. Use your previous launcher to reopen those projects.

**How can I avoid automatic coaching?**

Leave it off or select Pause automatic analysis (暂停主动分析) in settings. Copies and upgrades from older versions require a new grant. Keep confidential content out of authorized projects.

## Development and testing

Start the application with `server.mjs` in the repository root.

| Directory | Contents |
| --- | --- |
| [src/frontend](../src/frontend) · [src/components](../src/components) | Canvas UI, interactions, and shared components. See the [design guidelines](design.md). |
| [src/backend](../src/backend) | Local server, project storage, and conversation handling |
| [src/editor](../src/editor) · [scripts](../scripts) | Image and video editing, local processing scripts, and build tools |
| [src/coach](../src/coach) · [src/prediction](../src/prediction) | AI coach and input suggestions. See the [coach documentation](coach.md). |
| [src/integrations](../src/integrations) | Codex, ChatGPT, and Pinterest integrations |
| [assets](../assets) · [docs](./) · [tests](../tests) | Static assets, documentation, and automated tests |

Run these tests from the repository root. They do not send live generation requests. The full Python suite requires Pillow, NumPy, OpenCV, ONNX Runtime, and the LaMa model.

```sh
npm test
# Optional, after installing the image processing dependencies
python3 scripts/install-expansion-model.py
PYTHONPATH=scripts python3 -B -m unittest discover -s tests -p '*_test.py'
```

After changing a bundled component, run the corresponding build command.

```sh
npm run build:reply      # Markdown replies
npm run build:pin-video  # Pinterest video playback
npm run build:clip       # Video trimming
npm run build:bot        # Assistant avatar and prompt field animations
```

When reporting an issue, include your macOS, Node.js, and Codex versions, steps to reproduce the problem, and the expected result. Remove private conversations, file paths, and sign-in details from screenshots and logs. For security issues, see [Security and privacy](../SECURITY.md).

## License

The original code in Snapin Canvas is available under the [MIT License](../LICENSE). The code license excludes brand marks, sample images, character illustrations, and demo videos. Third-party components and fonts retain their own licenses. See [Third-party notices and media](../THIRD_PARTY_NOTICES.md).
