# Cairn

**Cairn** is a local-first document and media workspace packaged as a Windows desktop application.

## Windows installer

Every push to `main` runs the **Build Cairn Windows EXE** workflow. When it completes, open the workflow run in GitHub Actions and download the `Cairn-Windows-EXE` artifact. It contains the Windows x64 NSIS installer.

The installer creates Start Menu and Desktop shortcuts. It installs per-user and does not require administrator access by default. Uninstalling the app does not intentionally remove the local Cairn vault.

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

The installer is written to `release/`. The Windows build workflow automatically downloads and bundles the llama.cpp CPU runtime.

## Local data and AI

- Uploaded PDF, DOCX and TXT/Markdown/CSV text, chat sessions, and generated media are kept in the app's local browser vault (IndexedDB).
- Cairn ships with **one model only: Google Gemma 3 4B Instruct, Q4_K_M GGUF**, served locally by the bundled llama.cpp CPU runtime. No Qwen, other model choices, ONNX/WASM, WebGPU, cloud inference, Ollama installation, or API keys are used.
- The model file is about **2.49 GB**. An internet connection is needed for the first download; interrupted downloads resume from saved partial data. After the model is saved, chat runs offline.
- If Hugging Face returns HTTP 401/403, sign in there and accept the Google Gemma model terms on the model page, then retry the download.
- CPU-first defaults use a 2,048-token context, one active response, Q8 KV cache, and up to four CPU threads. These settings reduce memory use while keeping generation responsive; actual speed depends on the computer's CPU and free RAM.
- Scanned PDFs without a selectable text layer are not OCR-processed. This Gemma chat build is text-only and does not inspect image pixels.

## Current media renderer

The current local image renderer draws Canvas/SVG scenes and document graphics. The audio renderer synthesizes WAV tones rather than natural human speech. The video renderer records locally rendered Canvas animations or document slides to WebM. These are local renderers, not neural text-to-image, human-voice, or cinematic video models.

## Security and privacy

The Electron window uses context isolation, sandboxing, and disabled Node integration. The packaged app is served from a restricted `app://cairn` origin; external HTTP(S) links open in the system browser. The llama.cpp API listens only on localhost and uses a random per-session API key.
