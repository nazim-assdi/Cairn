const { app, BrowserWindow, dialog, Menu, protocol, shell, ipcMain, safeStorage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const crypto = require('node:crypto');
const os = require('node:os');
const { estimateGemmaPromptTokens, fitGemmaMessagesToContext } = require('./gemma-message-format.cjs');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      supportServiceWorkers: true,
      stream: true,
      codeCache: true,
      corsEnabled: true,
    },
  },
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.onnx': 'application/octet-stream',
};

let mainWindow = null;

function response(body, status = 200, headers = {}) {
  return new Response(body, { status, headers });
}

async function handleAppRequest(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return response('Method not allowed', 405, { Allow: 'GET, HEAD' });
  }

  try {
    const url = new URL(request.url);
    if (url.hostname !== 'cairn') {
      return response('Not found', 404);
    }

    const decodedPath = decodeURIComponent(url.pathname);
    const relativePath = decodedPath.replace(/^\/+/, '') || 'index.html';
    const distRoot = path.resolve(app.getAppPath(), 'dist');
    let filePath = path.resolve(distRoot, relativePath);

    if (filePath !== distRoot && !filePath.startsWith(distRoot + path.sep)) {
      return response('Forbidden', 403);
    }

    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return response('Not found', 404);
    }

    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      try {
        stat = await fs.stat(filePath);
      } catch {
        return response('Not found', 404);
      }
    }

    if (!stat.isFile()) {
      return response('Not found', 404);
    }

    const headers = {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      // Required for SharedArrayBuffer and multi-threaded ONNX Runtime WASM.
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cache-Control': path.basename(filePath) === 'index.html'
        ? 'no-store'
        : 'public, max-age=31536000, immutable',
      'Content-Length': String(stat.size),
    };

    if (request.method === 'HEAD') {
      return response(null, 200, headers);
    }

    const contents = await fs.readFile(filePath);
    return response(contents, 200, headers);
  } catch (error) {
    console.error('Cairn protocol error:', error);
    return response('Unable to load this Cairn resource', 500);
  }
}

function installApplicationMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        { role: 'close', label: 'Close window' },
        { type: 'separator' },
        { role: 'quit', label: 'Exit Cairn' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About Cairn',
          click: () => dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'About Cairn',
            message: 'Cairn',
            detail: 'Offline AI Chat & Coding\nGitHub integration\nDeveloper: N Tech\nVersion 1.0.0',
          }),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Cairn — Offline AI Chat & Coding',
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f8fafc',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      webSecurity: true,
    },
  });

  // Use the icon embedded in the packaged Cairn executable for the Windows taskbar.
  if (process.platform === 'win32') {
    mainWindow.setAppDetails({
      appId: 'com.ntech.cairn',
      appIconPath: process.execPath,
    });
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const isInternal = app.isPackaged
      ? targetUrl.startsWith('app://cairn/')
      : targetUrl.startsWith('http://127.0.0.1:3210/');

    if (!isInternal) {
      event.preventDefault();
      if (targetUrl.startsWith('https://') || targetUrl.startsWith('http://')) {
        shell.openExternal(targetUrl);
      }
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('Cairn renderer exited:', details);
    dialog.showErrorBox(
      'Cairn encountered a problem',
      'The application window stopped unexpectedly. Close and reopen Cairn. Your saved local vault is preserved.'
    );
  });

  try {
    if (app.isPackaged) {
      await mainWindow.loadURL('app://cairn/index.html');
    } else {
      await mainWindow.loadURL(process.env.CAIRN_DEV_URL || 'http://127.0.0.1:3210');
    }
  } catch (error) {
    console.error('Unable to start Cairn:', error);
    dialog.showErrorBox(
      'Unable to start Cairn',
      app.isPackaged
        ? 'The application resources could not be loaded. Reinstall Cairn and try again.'
        : 'The Vite development server is not running. Start the app with npm run desktop:dev.'
    );
    if (app.isPackaged) app.quit();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}


// One fixed local model: Gemma 3 4B Instruct Q4_K_M, served by bundled llama.cpp CPU.
const GEMMA_MODEL_URL = 'https://huggingface.co/ggml-org/gemma-3-4b-it-GGUF/resolve/main/gemma-3-4b-it-Q4_K_M.gguf?download=true';
const GEMMA_MODEL_FILE = 'gemma-3-4b-it-Q4_K_M.gguf';
const GEMMA_MIN_BYTES = 2400000000;
const GEMMA_EXPECTED_BYTES = 2490000000;
const GEMMA_CONTEXT_SIZE = (() => {
  const physicalMemoryGb = os.totalmem() / (1024 ** 3);
  if (physicalMemoryGb >= 24) return 16384;
  if (physicalMemoryGb >= 16) return 12288;
  return 8192;
})();
const GEMMA_MAX_OUTPUT_TOKENS = 4096;
const GEMMA_CONTEXT_SAFETY_MARGIN = 256;
const GEMMA_RUNTIME_LABEL = 'Gemma 3 4B Instruct · Q4_K_M CPU';

let llamaServer = null;
let llamaPort = null;
let llamaApiKey = null;
let llamaReady = false;
let llamaStartupPromise = null;
let activeGenerationAbort = null;

function sendLlmEvent(sender, payload) {
  try {
    const target = sender && !sender.isDestroyed() ? sender : mainWindow?.webContents;
    if (target && !target.isDestroyed()) target.send('cairn-llm:event', payload);
  } catch {
    // Renderer can close while the native CPU runtime is starting.
  }
}

function assertTrustedLlmSender(event) {
  const senderUrl = event?.senderFrame?.url || '';
  if (!senderUrl.startsWith('app://cairn/') && !senderUrl.startsWith('http://127.0.0.1:3210/')) {
    throw new Error('Blocked an untrusted request to the local AI runtime.');
  }
}

async function getGemmaModelPath() {
  const modelDirectory = path.join(app.getPath('userData'), 'models');
  await fs.mkdir(modelDirectory, { recursive: true });
  return path.join(modelDirectory, GEMMA_MODEL_FILE);
}

async function getExpectedGemmaSize() {
  try {
    const response = await fetch(GEMMA_MODEL_URL, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    const size = Number(response.headers.get('x-linked-size') || response.headers.get('content-length'));
    if (response.ok && Number.isFinite(size) && size > 0) return size;
  } catch {
    // Use the published approximate size if HEAD is blocked.
  }
  return GEMMA_EXPECTED_BYTES;
}

async function downloadGemmaModel(sender, modelPath) {
  try {
    const existing = await fs.stat(modelPath);
    if (existing.isFile() && existing.size >= GEMMA_MIN_BYTES) return modelPath;
    await fs.rm(modelPath, { force: true });
  } catch {
    // First launch; no completed model yet.
  }

  const partialPath = modelPath + '.part';
  const expectedSize = await getExpectedGemmaSize();
  let offset = 0;
  try { offset = (await fs.stat(partialPath)).size; } catch { /* start at zero */ }
  if (offset > expectedSize) {
    await fs.rm(partialPath, { force: true });
    offset = 0;
  }

  sendLlmEvent(sender, {
    type: 'status',
    backend: 'cpu',
    progress: 2,
    message: offset > 0
      ? 'Resuming Gemma 3 4B Q4_K_M download from saved partial data...'
      : 'Downloading Gemma 3 4B Q4_K_M for offline use (about 2.49 GB)...',
  });

  let response = await fetch(GEMMA_MODEL_URL, {
    headers: offset > 0 ? { Range: 'bytes=' + offset + '-' } : {},
    redirect: 'follow',
    signal: AbortSignal.timeout(30 * 60 * 1000),
  });
  if (response.status === 416) {
    const partial = await fs.stat(partialPath).catch(() => null);
    if (partial && partial.size >= GEMMA_MIN_BYTES) {
      await fs.rename(partialPath, modelPath);
      return modelPath;
    }
    await fs.rm(partialPath, { force: true });
    offset = 0;
    response = await fetch(GEMMA_MODEL_URL, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60 * 1000) });
  }
  if (response.status !== 200 && response.status !== 206) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('Hugging Face denied the model download. Open the Gemma 3 model page, accept Google Gemma terms with your account if requested, then retry the download.');
    }
    throw new Error('Hugging Face returned HTTP ' + response.status + ' while downloading Gemma 3 4B.');
  }

  if (response.status === 200 && offset > 0) {
    offset = 0;
  } else if (response.status === 206) {
    const rangeStart = Number(response.headers.get('content-range')?.match(/^bytes (\d+)-/)?.[1]);
    if (Number.isFinite(rangeStart) && rangeStart !== offset) {
      throw new Error('The resumed Gemma download returned an unexpected byte range. Retry to restart the download safely.');
    }
  }

  const contentRangeTotal = Number(response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1]) || 0;
  const contentLength = Number(response.headers.get('content-length')) || 0;
  const totalSize = contentRangeTotal || (contentLength ? offset + contentLength : expectedSize);
  if (!response.body) throw new Error('Hugging Face returned an empty Gemma model download.');

  const handle = await fs.open(partialPath, offset > 0 ? 'a' : 'w');
  let received = 0;
  let lastReportAt = Date.now();
  try {
    for await (const rawChunk of response.body) {
      const chunk = Buffer.from(rawChunk);
      await handle.write(chunk);
      received += chunk.length;
      const now = Date.now();
      if (received % (8 * 1024 * 1024) < chunk.length || now - lastReportAt >= 1000) {
        lastReportAt = now;
        const downloaded = offset + received;
        const percent = Math.max(2, Math.min(82, Math.floor(downloaded / Math.max(totalSize, 1) * 82)));
        sendLlmEvent(sender, {
          type: 'progress',
          backend: 'cpu',
          progress: percent,
          message: 'Downloading Gemma 3 4B · ' + (downloaded / 1073741824).toFixed(2) + ' / ' + (totalSize / 1073741824).toFixed(2) + ' GB',
        });
      }
    }
    await handle.sync();
  } finally {
    await handle.close();
  }

  const completed = await fs.stat(partialPath);
  if (completed.size < GEMMA_MIN_BYTES || (totalSize > 0 && completed.size < totalSize)) {
    throw new Error('The Gemma download is incomplete. Saved partial data will be resumed when you retry.');
  }
  await fs.rm(modelPath, { force: true });
  await fs.rename(partialPath, modelPath);
  sendLlmEvent(sender, { type: 'progress', backend: 'cpu', progress: 84, message: 'Gemma 3 4B saved locally. Starting native CPU inference...' });
  return modelPath;
}

async function getAvailableLocalPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  if (!port) throw new Error('Could not reserve a local AI runtime port.');
  return port;
}

function getLlamaServerPath() {
  const directory = app.isPackaged
    ? path.join(process.resourcesPath, 'llama')
    : path.resolve(__dirname, '..', 'build', 'llama');
  return {
    directory,
    executable: path.join(directory, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'),
  };
}

function getCpuThreads() {
  const logicalCores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(4, logicalCores || 1));
}

async function waitForLlamaReady(sender, child, baseUrl, apiKey, logState) {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    if (logState.error) throw new Error('Could not start llama.cpp CPU server: ' + logState.error);
    if (child.exitCode !== null) {
      throw new Error('llama.cpp CPU server exited before Gemma became ready. ' + logState.text.slice(-4000));
    }
    try {
      const response = await fetch(baseUrl + '/health', {
        headers: { Authorization: 'Bearer ' + apiKey },
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return;
    } catch {
      // The server is loading weights; retry.
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  throw new Error('Gemma 3 4B did not finish loading in the startup window. ' + logState.text.slice(-4000));
}

async function startGemmaCpuServer(sender) {
  if (llamaReady) {
    sendLlmEvent(sender, { type: 'ready', backend: 'cpu', runtimeLabel: GEMMA_RUNTIME_LABEL });
    return;
  }
  if (llamaStartupPromise) return llamaStartupPromise;

  llamaStartupPromise = (async () => {
    const modelPath = await getGemmaModelPath();
    await downloadGemmaModel(sender, modelPath);

    const runtime = getLlamaServerPath();
    if (!(await fs.stat(runtime.executable).catch(() => null))) {
      throw new Error('Bundled llama-server CPU runtime is missing. Rebuild Cairn with the Windows CPU runtime package.');
    }

    llamaPort = await getAvailableLocalPort();
    llamaApiKey = crypto.randomBytes(32).toString('hex');
    const baseUrl = 'http://127.0.0.1:' + llamaPort;
    const threads = getCpuThreads();
    const args = [
      '-m', modelPath,
      '--host', '127.0.0.1',
      '--port', String(llamaPort),
      '-c', String(GEMMA_CONTEXT_SIZE),
      '-t', String(threads),
      '-tb', String(threads),
      '-b', '128',
      '-ub', '64',
      '-ngl', '0',
      '--cache-type-k', 'q8_0',
      '--cache-type-v', 'q8_0',
      '--parallel', '1',
      '--api-key', llamaApiKey,
    ];

    sendLlmEvent(sender, { type: 'status', backend: 'cpu', progress: 87, message: 'Loading Gemma 3 4B into CPU memory...' });
    llamaServer = spawn(runtime.executable, args, {
      cwd: runtime.directory,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GGML_VULKAN: '0', CUDA_VISIBLE_DEVICES: '' },
    });

    const logState = { text: '', error: '' };
    const captureOutput = (chunk) => {
      logState.text = (logState.text + '\n' + String(chunk)).slice(-16000);
    };
    llamaServer.stdout.on('data', captureOutput);
    llamaServer.stderr.on('data', captureOutput);
    llamaServer.once('error', (error) => { logState.error = error.message; });

    await waitForLlamaReady(sender, llamaServer, baseUrl, llamaApiKey, logState);
    llamaReady = true;
    sendLlmEvent(sender, { type: 'ready', backend: 'cpu', runtimeLabel: GEMMA_RUNTIME_LABEL });
  })().catch((error) => {
    llamaReady = false;
    if (llamaServer && !llamaServer.killed) llamaServer.kill();
    llamaServer = null;
    llamaPort = null;
    llamaApiKey = null;
    const message = error instanceof Error ? error.message : String(error);
    sendLlmEvent(sender, { type: 'error', error: message });
    throw error;
  }).finally(() => {
    llamaStartupPromise = null;
  });

  return llamaStartupPromise;
}

ipcMain.handle('cairn-llm:load', async (event) => {
  assertTrustedLlmSender(event);
  await startGemmaCpuServer(event.sender);
});

ipcMain.handle('cairn-llm:generate', async (event, payload) => {
  assertTrustedLlmSender(event);
  if (!llamaReady || !llamaPort || !llamaApiKey) {
    throw new Error('Gemma 3 4B is not ready. Wait until the model shows Ready offline.');
  }
  if (activeGenerationAbort) throw new Error('A Gemma 3 4B response is already running.');

  const controller = new AbortController();
  let generationTimedOut = false;
  const generationTimeout = setTimeout(() => {
    generationTimedOut = true;
    controller.abort();
  }, 180000);
  activeGenerationAbort = controller;
  const requestId = String(payload?.requestId || '');
  try {
    const requestedMaxTokens = Math.max(1, Math.min(
      GEMMA_MAX_OUTPUT_TOKENS,
      Number(payload?.maxNewTokens) || 1024
    ));
    const promptBudget = Math.max(
      512,
      GEMMA_CONTEXT_SIZE - requestedMaxTokens - GEMMA_CONTEXT_SAFETY_MARGIN
    );
    const normalizedMessages = fitGemmaMessagesToContext(payload?.messages, promptBudget);
    const maxTokens = Math.max(
      1,
      Math.min(
        requestedMaxTokens,
        GEMMA_CONTEXT_SIZE - estimateGemmaPromptTokens(normalizedMessages) - GEMMA_CONTEXT_SAFETY_MARGIN
      )
    );
    const response = await fetch('http://127.0.0.1:' + llamaPort + '/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + llamaApiKey,
      },
      body: JSON.stringify({
        model: 'gemma-3-4b',
        messages: normalizedMessages,
        stream: true,
        max_tokens: maxTokens,
        temperature: Math.max(0, Math.min(2, Number(payload?.temperature) || 0.25)),
        top_p: 0.9,
        repeat_penalty: 1.08,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error('Gemma 3 CPU server returned HTTP ' + response.status + (detail ? ': ' + detail.slice(0, 1000) : ''));
    }
    if (!response.body) throw new Error('Gemma 3 CPU server returned an empty response stream.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalText = '';
    const consumeBlock = (block) => {
      const data = block.split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('\n');
      if (!data || data === '[DONE]') return;
      let parsed;
      try { parsed = JSON.parse(data); } catch { return; }
      const delta = parsed?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta) {
        finalText += delta;
        sendLlmEvent(event.sender, { type: 'token', requestId, text: delta });
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      for (const block of blocks) consumeBlock(block);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeBlock(buffer);
    if (!finalText.trim()) throw new Error('Gemma 3 loaded, but returned no text. Retry the prompt.');
    return finalText.trim();
  } catch (error) {
    if (generationTimedOut) {
      throw new Error('Gemma generation timed out after 3 minutes. The chat is ready again; try a shorter request or attach fewer files.');
    }
    if (controller.signal.aborted) {
      throw new Error('Generation stopped.');
    }
    throw error;
  } finally {
    clearTimeout(generationTimeout);
    if (activeGenerationAbort === controller) activeGenerationAbort = null;
  }
});

ipcMain.on('cairn-llm:interrupt', () => {
  activeGenerationAbort?.abort();
});

app.on('before-quit', () => {
  activeGenerationAbort?.abort();
  if (llamaServer && !llamaServer.killed) llamaServer.kill();
  llamaServer = null;
  llamaReady = false;
});


// Native Windows desktop control. Input is visible and approved in batches.
function getDesktopControlExecutablePath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'desktop-control.exe')
    : path.resolve(__dirname, '..', 'build', 'desktop-control.exe');
}

async function runDesktopControl(request, timeoutMs = 20000) {
  if (process.platform !== 'win32') {
    throw new Error('Native desktop control is currently available on Windows only.');
  }
  const helperPath = getDesktopControlExecutablePath();
  if (!(await fs.stat(helperPath).catch(() => null))) {
    throw new Error('The compiled Windows desktop helper is missing. Reinstall Cairn with desktop-control.exe packaged as an extra resource.');
  }
  const encodedRequest = Buffer.from(JSON.stringify(request), 'utf8').toString('base64');

  return await new Promise((resolve, reject) => {
    const child = spawn(helperPath, [encodedRequest], {
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error('Windows desktop action timed out. Try again or use a shorter action.'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 12_000_000) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 30_000) stderr += chunk.toString('utf8');
    });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error('Could not start Windows desktop control: ' + error.message));
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error((stderr || stdout || 'Windows desktop control failed.').trim().slice(-2500)));
        return;
      }
      try {
        const output = stdout.trim();
        const outputLines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const jsonText = outputLines[outputLines.length - 1] || output;
        const parsed = JSON.parse(jsonText);
        if (!parsed.ok) throw new Error(parsed.error || 'Windows desktop control failed.');
        resolve(parsed);
      } catch (error) {
        reject(new Error('Windows desktop control returned an invalid response: ' + (error instanceof Error ? error.message : String(error)) + (stderr ? '\\n' + stderr.slice(-1000) : '')));
      }
    });
  });
}

function validateDesktopActions(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 5) {
    throw new Error('Cairn can propose 1 to 5 desktop actions at a time.');
  }
  const normalized = input.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Invalid desktop action.');
    const action = String(item.type || '');
    const integer = (value, name) => {
      const number = Number(value);
      if (!Number.isInteger(number) || Math.abs(number) > 20000) throw new Error('Invalid ' + name + ' coordinate or value.');
      return number;
    };
    switch (action) {
      case 'click':
      case 'double_click':
      case 'move':
        return { action, x: integer(item.x, 'x'), y: integer(item.y, 'y'), button: action === 'click' ? (['left', 'right', 'middle'].includes(item.button) ? item.button : 'left') : undefined };
      case 'scroll': {
        const amount = integer(item.amount, 'scroll amount');
        if (amount === 0 || Math.abs(amount) > 10) throw new Error('Scroll amount must be between -10 and 10.');
        return { action, x: integer(item.x, 'x'), y: integer(item.y, 'y'), amount };
      }
      case 'drag':
        return { action, x1: integer(item.x1, 'start x'), y1: integer(item.y1, 'start y'), x2: integer(item.x2, 'end x'), y2: integer(item.y2, 'end y') };
      case 'type': {
        const text = typeof item.text === 'string' ? item.text : '';
        if (!text || text.length > 2000) throw new Error('Typing action must contain 1 to 2,000 characters.');
        return { action, text };
      }
      case 'key': {
        const keys = Array.isArray(item.keys) ? item.keys.map((key) => String(key).toUpperCase()) : [];
        if (keys.length < 1 || keys.length > 3) throw new Error('Keyboard shortcut must contain 1 to 3 keys.');
        if (keys.some((key) => !/^(CTRL|CONTROL|SHIFT|ALT|ENTER|RETURN|ESC|ESCAPE|TAB|SPACE|BACKSPACE|DELETE|DEL|HOME|END|PAGEUP|PAGEDOWN|UP|DOWN|LEFT|RIGHT|INSERT|F([1-9]|1[0-2])|[A-Z0-9])$/.test(key))) {
          throw new Error('Keyboard shortcut contains an unsupported key.');
        }
        if (keys.includes('WIN') || ((keys.includes('CTRL') || keys.includes('CONTROL')) && keys.includes('ALT'))) throw new Error('System-level keyboard shortcuts are blocked.');
        if ((keys.includes('ALT') && keys.includes('F4')) || ((keys.includes('CTRL') || keys.includes('CONTROL')) && keys.includes('SHIFT') && keys.includes('ESC'))) throw new Error('This system-level keyboard shortcut is blocked.');
        return { action, keys };
      }
      case 'launch_app': {
        const appName = String(item.app || '').toLowerCase();
        if (!['notepad', 'calculator', 'paint', 'explorer', 'edge', 'chrome', 'firefox'].includes(appName)) {
          throw new Error('This app is not in Cairn’s Windows launch allowlist.');
        }
        return { action, app: appName };
      }
      case 'focus_window': {
        const handle = String(item.handle || '');
        if (!/^\d+$/.test(handle)) throw new Error('Select a window from the inspected desktop window list.');
        return { action, handle };
      }
      case 'wait': {
        const milliseconds = integer(item.milliseconds, 'wait');
        if (milliseconds < 100 || milliseconds > 3000) throw new Error('Wait must be between 100 and 3,000 milliseconds.');
        return { action, milliseconds };
      }
      default:
        throw new Error('Unsupported desktop action: ' + action);
    }
  });
  if (normalized.some((action) => action.action === 'launch_app') && normalized.length > 1) {
    throw new Error('Launch one approved app at a time, then inspect the desktop before the next action.');
  }
  return normalized;
}

function describeDesktopActions(actions) {
  return actions.map((action, index) => {
    switch (action.action) {
      case 'type': return (index + 1) + '. Type exactly: ' + action.text;
      case 'key': return (index + 1) + '. Keyboard: ' + action.keys.join('+');
      case 'launch_app': return (index + 1) + '. Launch approved app: ' + action.app;
      case 'focus_window': return (index + 1) + '. Switch to window handle ' + action.handle;
      case 'click':
      case 'double_click':
      case 'move': return (index + 1) + '. ' + action.action + ' at (' + action.x + ', ' + action.y + ')';
      case 'scroll': return (index + 1) + '. Scroll ' + action.amount + ' at (' + action.x + ', ' + action.y + ')';
      case 'drag': return (index + 1) + '. Drag (' + action.x1 + ', ' + action.y1 + ') → (' + action.x2 + ', ' + action.y2 + ')';
      case 'wait': return (index + 1) + '. Wait ' + action.milliseconds + ' ms';
      default: return (index + 1) + '. ' + action.action;
    }
  }).join('\n');
}

ipcMain.handle('cairn-desktop:inspect', async (event) => {
  assertTrustedLlmSender(event);
  return await runDesktopControl({ action: 'inspect' });
});

ipcMain.handle('cairn-desktop:screenshot', async (event) => {
  assertTrustedLlmSender(event);
  return await runDesktopControl({ action: 'screenshot' }, 30000);
});

ipcMain.handle('cairn-desktop:perform-actions', async (event, input) => {
  assertTrustedLlmSender(event);
  const actions = validateDesktopActions(input?.actions);
  const preview = describeDesktopActions(actions);
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Approve desktop actions',
    message: 'Allow Cairn to control the visible Windows desktop?',
    detail: preview + '\n\nThese actions will be sent to the currently open Windows applications. Do not approve actions you did not request.',
    buttons: ['Approve actions', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (answer.response !== 0) return { approved: false, cancelled: true, results: [] };

  const results = [];
  for (const action of actions) {
    try {
      const request = action.action === 'focus_window'
        ? { action: action.action, handle: action.handle }
        : action.action === 'launch_app'
          ? { action: action.action, app: action.app }
          : action;
      const result = await runDesktopControl(request);
      results.push({ action: action.action, ok: true, message: result.message || 'Completed.' });
    } catch (error) {
      results.push({ action: action.action, ok: false, error: error instanceof Error ? error.message : String(error) });
      break;
    }
  }
  const state = await runDesktopControl({ action: 'inspect' }).catch((error) => ({ ok: false, error: error.message }));
  return { approved: true, cancelled: false, results, state };
});

// Computer workspace: the user explicitly chooses one folder; every write and command needs approval.
let selectedWorkspaceRoot = null;
const COMPUTER_WORKSPACE_FILE = path.join(app.getPath('userData'), 'computer-workspace.json');

async function restoreWorkspaceRoot() {
  if (selectedWorkspaceRoot) return selectedWorkspaceRoot;
  try {
    const saved = JSON.parse(await fs.readFile(COMPUTER_WORKSPACE_FILE, 'utf8'));
    if (typeof saved.path === 'string') selectedWorkspaceRoot = await fs.realpath(saved.path);
  } catch {
    selectedWorkspaceRoot = null;
  }
  return selectedWorkspaceRoot;
}

function resolveWorkspacePath(relativePath = '') {
  if (!selectedWorkspaceRoot) throw new Error('Choose a workspace folder first.');
  const value = typeof relativePath === 'string' ? relativePath : '';
  if (value.includes('\0') || path.isAbsolute(value) || /^[A-Za-z]:/.test(value)) {
    throw new Error('Use a relative path inside the selected workspace.');
  }
  const target = path.resolve(selectedWorkspaceRoot, value || '.');
  if (target !== selectedWorkspaceRoot && !target.startsWith(selectedWorkspaceRoot + path.sep)) {
    throw new Error('This path is outside the selected workspace.');
  }
  return target;
}

async function assertInsideWorkspace(target, allowMissing = false) {
  const root = await fs.realpath(selectedWorkspaceRoot);
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Blocked access outside the selected workspace.');
  }

  let cursor = root;
  const segments = relative ? relative.split(path.sep).filter(Boolean) : [];
  for (let index = 0; index < segments.length; index += 1) {
    cursor = path.join(cursor, segments[index]);
    let stat;
    try {
      stat = await fs.lstat(cursor);
    } catch (error) {
      if (allowMissing && error?.code === 'ENOENT') continue;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error('Symbolic links are not allowed inside the workspace.');
    if (index < segments.length - 1 && !stat.isDirectory()) {
      throw new Error('A workspace path component is not a folder.');
    }
    const actual = await fs.realpath(cursor);
    if (actual !== root && !actual.startsWith(root + path.sep)) {
      throw new Error('Blocked access outside the selected workspace.');
    }
  }
  return target;
}

ipcMain.handle('cairn-computer:status', async (event) => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  return { selected: Boolean(selectedWorkspaceRoot), path: selectedWorkspaceRoot };
});

ipcMain.handle('cairn-computer:choose-workspace', async (event) => {
  assertTrustedLlmSender(event);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Cairn workspace folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) {
    return { selected: Boolean(selectedWorkspaceRoot), path: selectedWorkspaceRoot };
  }
  selectedWorkspaceRoot = await fs.realpath(result.filePaths[0]);
  await fs.writeFile(COMPUTER_WORKSPACE_FILE, JSON.stringify({ path: selectedWorkspaceRoot }), { encoding: 'utf8', mode: 0o600 });
  return { selected: true, path: selectedWorkspaceRoot };
});

ipcMain.handle('cairn-computer:list-files', async (event, relativePath = '') => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  const target = resolveWorkspacePath(relativePath);
  await assertInsideWorkspace(target);
  const entries = await fs.readdir(target, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.next' || entry.name === 'dist' || entry.name === 'build') continue;
    const childPath = path.join(target, entry.name);
    const stat = await fs.lstat(childPath).catch(() => null);
    if (!stat || stat.isSymbolicLink()) continue;
    if (!stat.isDirectory() && !stat.isFile()) continue;
    result.push({
      name: entry.name,
      path: path.relative(selectedWorkspaceRoot, childPath).split(path.sep).join('/'),
      type: stat.isDirectory() ? 'dir' : 'file',
      size: stat.isFile() ? stat.size : 0,
    });
  }
  return result.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1);
});

ipcMain.handle('cairn-computer:create-directory', async (event, relativePath) => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  const value = typeof relativePath === 'string' ? relativePath.replace(/\\/g, '/') : '';
  if (!value || value.startsWith('/') || value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Enter a safe relative folder path, for example src/components.');
  }
  const target = resolveWorkspacePath(value);
  await assertInsideWorkspace(target, true);
  const existing = await fs.lstat(target).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) throw new Error('A file or folder with this name already exists.');
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Approve folder creation',
    message: 'Create this folder inside the selected workspace?',
    detail: value + '\n\nCairn will create the folder in: ' + selectedWorkspaceRoot,
    buttons: ['Create folder', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (answer.response !== 0) return { created: false, cancelled: true };
  await assertInsideWorkspace(path.dirname(target), true);
  await fs.mkdir(target, { recursive: true });
  await assertInsideWorkspace(target);
  return { created: true, path: value };
});

function isSensitiveWorkspaceFile(name) {
  const lower = String(name || '').toLowerCase();
  return lower === '.env' || lower.startsWith('.env.') ||
    /\.(pem|key|p12|pfx|keystore|jks|der|crt|cer)$/i.test(lower) ||
    lower === 'credentials.json' || lower === 'secrets.json' ||
    lower.endsWith('.secret');
}

ipcMain.handle('cairn-computer:read-project-context', async (event, relativePath = '') => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  if (!selectedWorkspaceRoot) throw new Error('Choose a workspace folder first.');
  const scanRoot = resolveWorkspacePath(relativePath);
  await assertInsideWorkspace(scanRoot);
  const scanStat = await fs.stat(scanRoot);
  if (!scanStat.isDirectory()) throw new Error('Choose a folder to attach as project context.');
  const relativePrefix = path.relative(selectedWorkspaceRoot, scanRoot).split(path.sep).join('/');

  const ignoredDirectories = new Set([
    '.git', 'node_modules', 'dist', 'build', '.next', 'coverage',
    '.venv', 'venv', '__pycache__', 'vendor', 'release', 'out'
  ]);
  const treeEntries = [];
  const textFiles = [];
  const maxTreeEntries = 500;
  const maxFiles = 24;
  const maxFileBytes = 30000;
  const maxTotalBytes = 150000;
  let totalBytes = 0;
  let truncated = false;

  async function walk(directory, relativeDirectory, depth) {
    if (depth > 5 || treeEntries.length >= maxTreeEntries || textFiles.length >= maxFiles) {
      truncated = true;
      return;
    }
    const items = await fs.readdir(directory, { withFileTypes: true });
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (treeEntries.length >= maxTreeEntries || textFiles.length >= maxFiles) {
        truncated = true;
        return;
      }
      if (ignoredDirectories.has(item.name)) continue;
      const absolute = path.join(directory, item.name);
      const relative = path.posix.join(relativeDirectory, item.name);
      const stat = await fs.lstat(absolute).catch(() => null);
      if (!stat || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        treeEntries.push(relative + '/');
        if (depth < 5) await walk(absolute, relative, depth + 1);
        else truncated = true;
        continue;
      }
      if (!stat.isFile()) continue;
      treeEntries.push(relative);
      if (isSensitiveWorkspaceFile(item.name) || stat.size > maxFileBytes) {
        if (stat.size > maxFileBytes) truncated = true;
        continue;
      }
      if (totalBytes >= maxTotalBytes) { truncated = true; continue; }
      const content = await fs.readFile(absolute, 'utf8');
      if (content.includes('\0')) continue;
      const bytes = Buffer.byteLength(content, 'utf8');
      if (totalBytes + bytes > maxTotalBytes) { truncated = true; continue; }
      textFiles.push({ path: relative, content });
      totalBytes += bytes;
    }
  }

  await walk(scanRoot, relativePrefix, 0);
  const sections = [
    'PROJECT FOLDER: ' + scanRoot,
    'DIRECTORY TREE (generated files and dependency folders are excluded):',
    treeEntries.length ? treeEntries.join('\n') : '(No visible files or folders)',
    'TEXT FILES (maximum 24 files and 150 KB total; secret-like files are excluded):',
    ...textFiles.map((file) => '--- ' + file.path + ' ---\n' + file.content)
  ];
  if (truncated) sections.push('[Context was truncated to keep the local model responsive.]');
  return {
    root: scanRoot,
    fileCount: textFiles.length,
    truncated,
    content: sections.join('\n\n')
  };
});


ipcMain.handle('cairn-computer:read-file', async (event, relativePath) => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  const target = resolveWorkspacePath(relativePath);
  await assertInsideWorkspace(target);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('Choose a file, not a folder.');
  if (stat.size > 1000000) throw new Error('This file is larger than the 1 MB editor limit.');
  const content = await fs.readFile(target, 'utf8');
  if (content.includes('\0')) throw new Error('Binary files cannot be opened in the text editor.');
  return { path: path.relative(selectedWorkspaceRoot, target).split(path.sep).join('/'), content, size: stat.size };
});

ipcMain.handle('cairn-computer:write-file', async (event, input) => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  const relativePath = String(input?.path || '');
  const content = typeof input?.content === 'string' ? input.content : '';
  if (!relativePath || Buffer.byteLength(content, 'utf8') > 1000000) {
    throw new Error('Provide a file path and text content up to 1 MB.');
  }
  const target = resolveWorkspacePath(relativePath);
  await assertInsideWorkspace(target, true);
  const parent = path.dirname(target);
  const existing = await fs.lstat(target).catch(() => null);
  if (existing?.isSymbolicLink() || (existing && !existing.isFile())) {
    throw new Error('Only regular text files can be replaced.');
  }
  if (existing && existing.size > 1000000) throw new Error('The existing file is larger than the 1 MB editor limit.');
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Approve file change',
    message: (existing ? 'Replace' : 'Create') + ' this workspace file?',
    detail: relativePath + '\n\nCairn will write the editor content to the selected workspace. This cannot be undone automatically.',
    buttons: ['Save file', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (answer.response !== 0) return { saved: false, cancelled: true };
  await assertInsideWorkspace(parent, true);
  await fs.mkdir(parent, { recursive: true });
  await assertInsideWorkspace(parent);
  await assertInsideWorkspace(target, true);
  const finalTarget = await fs.lstat(target).catch(() => null);
  if (finalTarget?.isSymbolicLink() || (finalTarget && !finalTarget.isFile())) {
    throw new Error('The destination changed while waiting for approval. Refresh and try again.');
  }
  await fs.writeFile(target, content, { encoding: 'utf8', mode: 0o600 });
  return { saved: true, path: relativePath, size: Buffer.byteLength(content, 'utf8') };
});

function parseWorkspaceCommand(commandText) {
  const raw = String(commandText || '').trim();
  if (!raw || raw.length > 2000) throw new Error('Enter one command up to 2,000 characters.');
  if (/[;|&<>\n\r\0%!^$()]/.test(raw) || raw.includes(String.fromCharCode(96))) {
    throw new Error('Pipes, chained commands, redirects, and shell expressions are disabled. Run one command at a time.');
  }
  const args = [];
  let token = '';
  let quote = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (quote) {
      if (char === quote) quote = '';
      else token += char;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (/\s/.test(char)) {
      if (token) { args.push(token); token = ''; }
    } else {
      token += char;
    }
  }
  if (quote) throw new Error('Close the quote in the command.');
  if (token) args.push(token);
  if (!args.length) throw new Error('Enter a command.');
  const executable = path.basename(args[0]).toLowerCase().replace(/\.exe$/i, '');
  const allowed = new Set(['git', 'npm', 'node', 'npx', 'python', 'python3', 'py', 'pip']);
  if (!allowed.has(executable)) {
    throw new Error('For safety, Cairn currently allows only git, npm, node, npx, Python, and pip commands.');
  }
  return { executable: args[0], args: args.slice(1), display: raw };
}

ipcMain.handle('cairn-computer:run-command', async (event, commandText) => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  if (!selectedWorkspaceRoot) throw new Error('Choose a workspace folder first.');
  const parsed = parseWorkspaceCommand(commandText);
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Approve terminal command',
    message: 'Run this command inside the selected workspace?',
    detail: parsed.display + '\n\nWorking directory:\n' + selectedWorkspaceRoot + '\n\nThe command may read or modify workspace files and use the network.',
    buttons: ['Run command', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (answer.response !== 0) return { cancelled: true, code: null, output: 'Command cancelled.' };

  return await new Promise((resolve, reject) => {
    const windowsCommand = '"' + [parsed.executable, ...parsed.args]
      .map((part) => '"' + part.replace(/"/g, '""') + '"')
      .join(' ') + '"';
    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/s', '/c', windowsCommand], {
          cwd: selectedWorkspaceRoot,
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, CI: '1', GIT_TERMINAL_PROMPT: '0' },
        })
      : spawn(parsed.executable, parsed.args, {
          cwd: selectedWorkspaceRoot,
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, CI: '1', GIT_TERMINAL_PROMPT: '0' },
        });
    let output = '';
    let timedOut = false;
    let settled = false;
    const append = (chunk) => {
      if (output.length < 60000) output += String(chunk).slice(0, 60000 - output.length);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 120000);
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error('Could not launch command: ' + error.message));
    });
    child.once('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({
        cancelled: false,
        code: Number.isInteger(code) ? code : -1,
        signal: signal || undefined,
        timedOut,
        output: output || (timedOut ? 'Command stopped after the 2-minute time limit.' : '(No output)'),
      });
    });
  });
});

ipcMain.handle('cairn-computer:open-workspace', async (event) => {
  assertTrustedLlmSender(event);
  await restoreWorkspaceRoot();
  if (!selectedWorkspaceRoot) throw new Error('Choose a workspace folder first.');
  const error = await shell.openPath(selectedWorkspaceRoot);
  if (error) throw new Error(error);
  return { opened: true };
});


// GitHub integration: the Fine-grained PAT is encrypted with Windows DPAPI via safeStorage.
const GITHUB_TOKEN_FILE = path.join(app.getPath('userData'), 'github-token.enc');

async function readGitHubToken() {
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    const encrypted = await fs.readFile(GITHUB_TOKEN_FILE);
    return safeStorage.decryptString(encrypted);
  } catch {
    return null;
  }
}

function githubPath(pathValue) {
  return String(pathValue || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

async function githubApiRequest(token, endpoint, options = {}) {
  const response = await fetch('https://api.github.com' + endpoint, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Cairn-Desktop',
      ...(options.headers || {}),
    },
    signal: options.signal || AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 1000) }; }
  if (!response.ok) {
    const detail = data && typeof data.message === 'string' ? data.message : 'GitHub API request failed.';
    const accepted = response.headers.get('x-accepted-github-permissions');
    const remaining = response.headers.get('x-ratelimit-remaining');
    const reset = Number(response.headers.get('x-ratelimit-reset') || 0);
    const sso = response.headers.get('x-github-sso');
    let hint = '';
    if (response.status === 401) {
      hint = ' The token may be invalid, expired, or revoked. Create a new Fine-grained token and reconnect.';
    } else if (response.status === 403 && remaining === '0') {
      hint = ' GitHub API rate limit is exhausted' + (reset ? '; it resets at ' + new Date(reset * 1000).toLocaleString() : '') + '.';
    } else if (response.status === 403 || response.status === 404) {
      hint = ' Confirm this token has Metadata: Read-only and Contents: Read and write, and that the intended repository is selected in token access.';
      if (accepted) hint += ' GitHub accepts: ' + accepted + '.';
      if (sso) hint += ' GitHub SSO authorization may also be required.';
    }
    throw new Error('GitHub HTTP ' + response.status + ': ' + detail + hint);
  }
  return data;
}

async function assertGithubToken() {
  const token = await readGitHubToken();
  if (!token) throw new Error('GitHub is not connected. Add a Fine-grained Personal Access Token first.');
  return token;
}

ipcMain.handle('cairn-github:status', async (event) => {
  assertTrustedLlmSender(event);
  const token = await readGitHubToken();
  if (!token) return { connected: false };
  try {
    const user = await githubApiRequest(token, '/user');
    return {
      connected: true,
      user: {
        login: user.login,
        name: user.name || undefined,
        avatarUrl: user.avatar_url || undefined,
      },
    };
  } catch {
    return { connected: false };
  }
});

ipcMain.handle('cairn-github:connect', async (event, tokenValue) => {
  assertTrustedLlmSender(event);
  const token = typeof tokenValue === 'string' ? tokenValue.trim() : '';
  if (!token || token.length > 500) throw new Error('Enter a valid GitHub Fine-grained Personal Access Token.');
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows secure storage is unavailable. Cairn will not save your token as plain text.');
  }
  const user = await githubApiRequest(token, '/user');
  await githubApiRequest(token, '/user/repos?per_page=1&sort=updated&direction=desc&affiliation=owner,collaborator,organization_member');
  const encrypted = safeStorage.encryptString(token);
  await fs.writeFile(GITHUB_TOKEN_FILE, encrypted, { mode: 0o600 });
  return {
    connected: true,
    user: { login: user.login, name: user.name || undefined, avatarUrl: user.avatar_url || undefined },
  };
});

ipcMain.handle('cairn-github:disconnect', async (event) => {
  assertTrustedLlmSender(event);
  await fs.rm(GITHUB_TOKEN_FILE, { force: true });
  return { connected: false };
});

ipcMain.handle('cairn-github:repos', async (event) => {
  assertTrustedLlmSender(event);
  const token = await assertGithubToken();
  const repos = await githubApiRequest(token, '/user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner,collaborator,organization_member');
  return (Array.isArray(repos) ? repos : []).map((repo) => ({
    id: repo.id,
    fullName: repo.full_name,
    name: repo.name,
    owner: repo.owner.login,
    private: Boolean(repo.private),
    defaultBranch: repo.default_branch || 'main',
    description: repo.description || undefined,
    htmlUrl: repo.html_url,
  }));
});

ipcMain.handle('cairn-github:files', async (event, input) => {
  assertTrustedLlmSender(event);
  const token = await assertGithubToken();
  const owner = String(input?.owner || '');
  const repo = String(input?.repo || '');
  const branch = String(input?.branch || 'main');
  const relativePath = githubPath(input?.path || '');
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Invalid repository selection.');
  const endpoint = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
    '/contents' + (relativePath ? '/' + relativePath : '') + '?ref=' + encodeURIComponent(branch);
  const result = await githubApiRequest(token, endpoint);
  if (!Array.isArray(result)) throw new Error('Selected path is a file, not a folder.');
  return result.filter((item) => item.type === 'file' || item.type === 'dir').map((item) => ({
    name: item.name,
    path: item.path,
    type: item.type,
    sha: item.sha,
    size: item.size || 0,
  }));
});

ipcMain.handle('cairn-github:read-file', async (event, input) => {
  assertTrustedLlmSender(event);
  const token = await assertGithubToken();
  const owner = String(input?.owner || '');
  const repo = String(input?.repo || '');
  const filePath = githubPath(input?.path || '');
  const branch = String(input?.branch || 'main');
  if (!filePath || filePath.split('/').some((part) => part === '..')) throw new Error('Invalid file path.');
  const result = await githubApiRequest(
    token,
    '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
      '/contents/' + filePath + '?ref=' + encodeURIComponent(branch)
  );
  if (result.type !== 'file' || result.encoding !== 'base64' || typeof result.content !== 'string') {
    throw new Error('GitHub did not return a text file. Binary files cannot be edited in Cairn.');
  }
  const content = Buffer.from(result.content.replace(/\s/g, ''), 'base64').toString('utf8');
  if (content.length > 900000) throw new Error('This file is too large for the Cairn editor (maximum 900 KB).');
  return { path: result.path, sha: result.sha, content, size: result.size || Buffer.byteLength(content), htmlUrl: result.html_url };
});

ipcMain.handle('cairn-github:save-file', async (event, input) => {
  assertTrustedLlmSender(event);
  const token = await assertGithubToken();
  const owner = String(input?.owner || '');
  const repo = String(input?.repo || '');
  const filePath = githubPath(input?.path || '');
  const branch = String(input?.branch || 'main');
  const message = String(input?.message || '').trim();
  const content = typeof input?.content === 'string' ? input.content : '';
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Invalid repository selection.');
  if (!filePath || filePath.split('/').some((part) => part === '..')) throw new Error('Enter a valid file path.');
  if (!message || message.length > 500) throw new Error('Enter a commit message (maximum 500 characters).');
  if (Buffer.byteLength(content, 'utf8') > 900000) throw new Error('This file is too large for the editor (maximum 900 KB).');
  const body = {
    message,
    content: Buffer.from(content, 'utf8').toString('base64'),
    branch,
    ...(typeof input?.sha === 'string' && input.sha ? { sha: input.sha } : {}),
  };
  const result = await githubApiRequest(
    token,
    '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) +
      '/contents/' + filePath,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );
  return { sha: result.content?.sha || result.commit?.sha, htmlUrl: result.content?.html_url || '', message: 'Committed to GitHub: ' + message };
});

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (app.isPackaged) {
      protocol.handle('app', handleAppRequest);
    }
    app.setAppUserModelId('com.ntech.cairn');
    installApplicationMenu();
    await createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
