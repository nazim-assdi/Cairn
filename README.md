# Cairn

**Cairn is a Windows desktop app for offline AI chat, software coding, and GitHub repository work.**

## What is included

- **Chat and coding only:** natural-language conversations, code generation, debugging, code review, and programming explanations powered by the single local Gemma 3 4B Instruct Q4_K_M model.
- **GitHub integration:** connect with a Fine-grained Personal Access Token, browse repositories and files, load a file into chat as coding context, edit files, create new files, and commit changes directly to the selected GitHub branch.
- **Windows Desktop Agent:** inspect the live desktop screenshot, read visible Windows window titles and accessibility labels, launch an allowlisted app (Notepad, Calculator, Paint, Explorer, Edge, Chrome, or Firefox), switch windows, click, double-click, move, scroll, drag, type Unicode text into verified non-password text controls, and send common keyboard shortcuts. The local model plans up to five actions per batch and Windows asks for approval before each batch.
- **Computer workspace:** choose one local folder, browse nested folders, create folders and text files, read/edit text files, load a bounded project snapshot into chat, apply the latest AI code block, and save after Windows approval. A small terminal can run approved Git, npm, Node.js, npx, Python, and pip commands in that folder.
- **Local chat history:** conversations are stored locally in IndexedDB.
- **Offline inference:** Gemma runs on the computer through the bundled llama.cpp CPU runtime. The first launch downloads the approximately 2.49 GB model; later launches use the saved local copy.

No image, audio, video, media generation, document-analysis, briefing, cloud AI, Qwen, Ollama, or API-key provider features are included in the app interface.

## GitHub setup

1. Open **GitHub** in Cairn.
2. Create a Fine-grained Personal Access Token from [GitHub token settings](https://github.com/settings/personal-access-tokens/new).
3. Give it **Metadata: Read-only** and **Contents: Read and write** access for only the repositories you want Cairn to use.
4. Paste the token into Cairn and connect. The token is encrypted with Windows secure storage (DPAPI); it is not stored in chat history or localStorage.
5. Select a repository, open a file, then choose **Use in chat** to include that file as coding context. Edit or create files in the GitHub panel and use **Commit to GitHub** to push changes directly.

Cairn sends GitHub API requests from the Electron main process. The token is not exposed to the React renderer. Disconnect removes the saved encrypted token from this PC.

## Windows Desktop Agent

Open **Computer** from the chat header. Use **Inspect screen** to capture the current virtual desktop and list visible windows. Enter a task in **Windows Desktop Agent**, for example, “Open Notepad and write a short meeting note.” Cairn uses Windows UI Automation labels and control bounds to plan mouse/keyboard actions; its local Gemma model does not receive the screenshot pixels directly.

Desktop input is handled by a visible, compiled Windows helper executable rather than launching a PowerShell automation script. Each action batch opens a Windows approval dialog that lists the proposed clicks, keys, and text. Cancel to stop the batch. Typing is limited to UI Automation controls identified as ordinary Edit, Document, or ComboBox controls; password/protected fields and unknown controls are blocked. Credentials, OTPs, API keys, payments, purchases, account deletion, security/permission changes, and sensitive form submissions are off-limits to the agent.

Desktop input uses the Windows SendInput API and is subject to Windows integrity/UIPI restrictions. Cairn does not bypass UAC, secure desktop, lock/login screens, or elevated-app boundaries. System shutdown/restart/lock and task-manager shortcuts are blocked. The agent stops after eight planning turns or 20 approved actions.

The screenshot and desktop accessibility snapshot are processed locally by the Cairn desktop runtime and are not sent to a cloud service by this feature. Windows Defender or another endpoint-security product may still inspect the compiled helper; Cairn does not disable antivirus protection or add security exclusions.

## Windows installer

Every push to `main` runs the **Build Cairn Windows EXE** workflow. The artifact is named `Cairn-Windows-EXE` and contains a Windows x64 NSIS installer. The build workflow downloads and bundles the llama.cpp CPU runtime; the Gemma model weights are downloaded on first launch rather than included in the installer.

The installer creates Start Menu and Desktop shortcuts and installs per-user by default.

## Build from source

Requirements: Windows 10/11 x64 and Node.js 24.

```bash
npm install
npm run desktop:dev
```

To create the installer locally on Windows:

```bash
npm run build:desktop
```

The installer is written to `release/`. The workflow stages the native runtime in `build/llama` before packaging.

## Runtime notes

- Native CPU defaults use a 2,048-token context, Q8 KV cache, one active generation, and up to four CPU threads.
- Speed depends on the processor and available RAM. A PC with 8 GB RAM may run the model with limited headroom.
- The GitHub editor supports text files up to 900 KB. Folder context sent to chat is bounded to 24 text files and 150 KB; common generated folders and obvious secret/key files are excluded. Binary assets are shown in the repository tree but cannot be edited in the built-in text editor.
- Chat is offline after Gemma has been downloaded; GitHub operations require an internet connection.

## Security

The Electron renderer uses context isolation, sandboxing, and disabled Node integration. The local llama.cpp API listens on localhost with a random per-session key. GitHub tokens are encrypted with Electron `safeStorage` and only used in the main process.
