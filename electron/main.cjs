const { app, BrowserWindow, dialog, Menu, protocol, shell, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const crypto = require('node:crypto');
const os = require('node:os');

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
            detail: 'Offline Edge Document & Media Studio\nDeveloper: N Tech\nVersion 1.0.0',
          }),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Cairn — Offline Edge Document & Media Studio',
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
const GEMMA_CONTEXT_SIZE = 2048;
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
  activeGenerationAbort = controller;
  const requestId = String(payload?.requestId || '');
  try {
    const response = await fetch('http://127.0.0.1:' + llamaPort + '/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + llamaApiKey,
      },
      body: JSON.stringify({
        model: 'gemma-3-4b',
        messages: Array.isArray(payload?.messages) ? payload.messages : [],
        stream: true,
        max_tokens: Math.max(1, Math.min(384, Number(payload?.maxNewTokens) || 256)),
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
  } finally {
    activeGenerationAbort = null;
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
