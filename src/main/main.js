const { app, BrowserWindow, ipcMain, dialog, protocol, net, globalShortcut, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { SettingsStore } = require('./settingsStore');
const { scanFolders, getCachedTracks, findSidecarLrc, AUDIO_EXTENSIONS } = require('./libraryScanner');
const { UnlockLoader } = require('./unlockLoader');
const { detectV1Paths, importFromV1 } = require('./v1Importer');
const { lookupVerifiedTrack, lookupArtistCatalog, lookupAlbumTracks } = require('./itunesLookup');
const { LyricsService } = require('./lyricsService');
const { initDebugLogger } = require('./debugLogger');

initDebugLogger();

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'gobify-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
]);

let mainWindow = null;
let settingsStore = null;
let unlockLoader = null;
let artCacheDir = null;
let libraryCacheFile = null;
let lyricsService = null;
const appRoot = path.join(__dirname, '../..');

function createWindow() {
  const iconPath = path.join(appRoot, 'assets/icon.png');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#000000',
    frame: false,
    titleBarStyle: 'hidden',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // The UI is a single local page: never navigate away from it or open new windows
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  mainWindow.once('ready-to-show', () => updateThumbar(false));
  updateThumbar(false);
}

function makeThumbarIcon(drawFn) {
  const w = 16;
  const h = 16;
  const buf = Buffer.alloc(w * h * 4, 0);
  const setPx = (x, y) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const i = (y * w + x) * 4;
    buf[i] = 245;     // B
    buf[i + 1] = 245; // G
    buf[i + 2] = 247; // R
    buf[i + 3] = 255; // A
  };
  drawFn(setPx);
  return nativeImage.createFromBitmap(buf, { width: w, height: h });
}

function updateThumbar(isPlaying) {
  if (!mainWindow || process.platform !== 'win32') return;
  try {
    const prevIcon = makeThumbarIcon((px) => {
      for (let y = 3; y <= 12; y++) { px(3, y); px(4, y); }
      for (let col = 0; col <= 6; col++) {
        for (let y = 8 - col; y <= 7 + col; y++) px(6 + col, y);
      }
    });
    const playIcon = makeThumbarIcon((px) => {
      for (let col = 0; col <= 7; col++) {
        const half = Math.floor((7 - col) * 0.7);
        for (let y = 7 - half; y <= 8 + half; y++) px(4 + col, y);
      }
    });
    const pauseIcon = makeThumbarIcon((px) => {
      for (let y = 3; y <= 12; y++) {
        px(4, y); px(5, y); px(6, y);
        px(9, y); px(10, y); px(11, y);
      }
    });
    const nextIcon = makeThumbarIcon((px) => {
      for (let y = 3; y <= 12; y++) { px(11, y); px(12, y); }
      for (let col = 0; col <= 6; col++) {
        for (let y = 8 - col; y <= 7 + col; y++) px(9 - col, y);
      }
    });
    const volDownIcon = makeThumbarIcon((px) => {
      for (let x = 3; x <= 12; x++) { px(x, 7); px(x, 8); }
    });
    const volUpIcon = makeThumbarIcon((px) => {
      for (let x = 3; x <= 12; x++) { px(x, 7); px(x, 8); }
      for (let y = 3; y <= 12; y++) { px(7, y); px(8, y); }
    });

    mainWindow.setThumbarButtons([
      { tooltip: 'Volume Down', icon: volDownIcon, click: () => mainWindow?.webContents.send('media:key', 'vol-down') },
      { tooltip: 'Previous', icon: prevIcon, click: () => mainWindow?.webContents.send('media:key', 'prev') },
      { tooltip: isPlaying ? 'Pause' : 'Play', icon: isPlaying ? pauseIcon : playIcon, click: () => mainWindow?.webContents.send('media:key', 'play-pause') },
      { tooltip: 'Next', icon: nextIcon, click: () => mainWindow?.webContents.send('media:key', 'next') },
      { tooltip: 'Volume Up', icon: volUpIcon, click: () => mainWindow?.webContents.send('media:key', 'vol-up') }
    ]);
  } catch {
    // Ignore on unsupported platforms
  }
}

const MIME_TYPES = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wma': 'audio/x-ms-wma',
  '.webm': 'audio/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript'
};

const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs']);

/**
 * gobify-media://file may only serve audio and image files. Scripts are served
 * solely from the folder of an extension that has actually been loaded.
 */
function isServableFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!SCRIPT_EXTENSIONS.has(ext)) return Object.hasOwn(MIME_TYPES, ext);
  if (!unlockLoader?.loaded) return false;
  try {
    const rel = path.relative(fs.realpathSync(unlockLoader.unlockDir), fs.realpathSync(filePath));
    return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

function serveFileWithRanges(filePath, request) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
      if (start >= total || start > end) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` }
        });
      }
      const chunkSize = end - start + 1;
      const stream = fs.createReadStream(filePath, { start, end });
      return new Response(stream, {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Access-Control-Allow-Origin': '*'
        }
      });
    }
  }

  const stream = fs.createReadStream(filePath);
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Access-Control-Allow-Origin': '*'
    }
  });
}

function registerMediaProtocol() {
  protocol.handle('gobify-media', (request) => {
    const url = new URL(request.url);
    if (url.hostname === 'art') {
      const fileName = path.basename(url.pathname);
      const target = path.join(artCacheDir, fileName);
      if (!fs.existsSync(target)) {
        return new Response('Not found', { status: 404 });
      }
      return serveFileWithRanges(target, request);
    }

    if (url.hostname === 'file') {
      const filePath = url.searchParams.get('path');
      if (!filePath || !isServableFile(filePath) || !fs.existsSync(filePath)) {
        return new Response('Not found', { status: 404 });
      }
      return serveFileWithRanges(filePath, request);
    }

    return new Response('Bad request', { status: 400 });
  });
}

function registerGlobalMediaKeys() {
  globalShortcut.unregisterAll();
  const hk = settingsStore?.getAll()?.hotkeys || {};
  const map = [
    ['MediaPlayPause', 'play-pause'],
    ['MediaNextTrack', 'next'],
    ['MediaPreviousTrack', 'prev'],
    [hk.playPause || 'Alt+Shift+P', 'play-pause'],
    [hk.next || 'Alt+Shift+Right', 'next'],
    [hk.prev || 'Alt+Shift+Left', 'prev'],
    [hk.volUp || 'Alt+Shift+Up', 'vol-up'],
    [hk.volDown || 'Alt+Shift+Down', 'vol-down'],
    [hk.swapDevice || 'Alt+Shift+S', 'swap-device']
  ];
  for (const [accel, action] of map) {
    if (!accel) continue;
    try {
      globalShortcut.register(accel, () => {
        mainWindow?.webContents.send('media:key', action);
      });
    } catch {
      // Ignore invalid or OS-reserved shortcut
    }
  }
}

function listCustomVisualizers() {
  const vizDir = path.join(appRoot, 'visualizers');
  if (!fs.existsSync(vizDir)) return [];
  try {
    return fs
      .readdirSync(vizDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.js'))
      .map((e) => ({
        name: e.name,
        url: pathToFileURL(path.join(vizDir, e.name)).toString()
      }));
  } catch {
    return [];
  }
}

function listCustomSkins() {
  const skinsDir = path.join(appRoot, 'skins');
  if (!fs.existsSync(skinsDir)) return [];
  try {
    return fs
      .readdirSync(skinsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.css'))
      .map((e) => ({
        id: path.basename(e.name, '.css'),
        name: path.basename(e.name, '.css').replace(/[-_]+/g, ' '),
        url: pathToFileURL(path.join(skinsDir, e.name)).toString()
      }));
  } catch {
    return [];
  }
}

function registerIpc() {
  ipcMain.on('debug:log', (_event, { tag, msg }) => {
    console.log(`[${tag || 'Renderer'}] ${msg}`);
  });

  ipcMain.on('playback:state', (_event, isPlaying) => {
    updateThumbar(Boolean(isPlaying));
  });

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('app:version', () => app.getVersion());

  ipcMain.handle('settings:get', () => settingsStore.getAll());
  ipcMain.handle('settings:update', (_event, patch) => {
    const updated = settingsStore.update(patch);
    if (patch && patch.hotkeys) {
      registerGlobalMediaKeys();
    }
    return updated;
  });

  ipcMain.handle('hotkeys:set-recording', (_event, recording) => {
    if (recording) globalShortcut.unregisterAll();
    else registerGlobalMediaKeys();
    return true;
  });

  ipcMain.handle('cache:clear', () => {
    try {
      if (fs.existsSync(libraryCacheFile)) fs.unlinkSync(libraryCacheFile);
      const lyricsCache = path.join(app.getPath('userData'), 'lyrics-cache.json');
      if (fs.existsSync(lyricsCache)) fs.unlinkSync(lyricsCache);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('library:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory']
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('library:get-cached', (_event, folders) => {
    const targetFolders = Array.isArray(folders) ? folders : settingsStore.getAll().musicFolders;
    return getCachedTracks(targetFolders, libraryCacheFile);
  });

  ipcMain.handle('library:scan', async (_event, folders) => {
    const targetFolders = Array.isArray(folders) ? folders : settingsStore.getAll().musicFolders;
    return scanFolders(targetFolders, artCacheDir, libraryCacheFile, (progress) => {
      mainWindow?.webContents.send('library:scan-progress', progress);
    });
  });

  ipcMain.handle('library:get-lyrics', (_event, payload) => {
    if (!payload) return null;
    if (typeof payload === 'string') return findSidecarLrc(payload);
    return lyricsService.getLyrics(payload);
  });
  ipcMain.handle('lyrics:search', (_event, query) => lyricsService.searchCandidates(query));
  ipcMain.handle('lyrics:save', (_event, { trackId, entry }) => lyricsService.saveOverride(trackId, entry));

  ipcMain.handle('theme:pick-image', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
    });
    if (res.canceled || !res.filePaths.length) return null;
    const filePath = res.filePaths[0];
    return `gobify-media://file?path=${encodeURIComponent(filePath)}`;
  });

  ipcMain.handle('file:show-in-folder', (_event, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('file:trash', async (_event, filePath) => {
    const isAudio = typeof filePath === 'string' && AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
    if (isAudio && fs.existsSync(filePath)) {
      await shell.trashItem(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('visualizers:list', () => listCustomVisualizers());
  ipcMain.handle('skins:list', () => listCustomSkins());
  ipcMain.handle('skins:save', (_event, { name, css }) => {
    const slug = String(name || 'custom-skin')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'custom-skin';
    const skinsDir = path.join(appRoot, 'skins');
    fs.mkdirSync(skinsDir, { recursive: true });
    const filePath = path.join(skinsDir, `${slug}.css`);
    fs.writeFileSync(filePath, css, 'utf8');
    return { id: slug, name: name.trim() || slug, url: pathToFileURL(filePath).toString() };
  });
  ipcMain.handle('skins:delete', (_event, id) => {
    const slug = String(id || '').replace(/[^a-z0-9-_]/gi, '');
    if (!slug) return false;
    const filePath = path.join(appRoot, 'skins', `${slug}.css`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  });
  ipcMain.handle('extensions:status', () => unlockLoader.getStatus());

  ipcMain.handle('itunes:verify-track', (_event, payload) => lookupVerifiedTrack(payload));
  ipcMain.handle('itunes:artist-catalog', (_event, artistName) => lookupArtistCatalog(artistName));
  ipcMain.handle('itunes:album-tracks', (_event, collectionId) => lookupAlbumTracks(collectionId));

  ipcMain.handle('migrate:detect-v1', () => detectV1Paths(app));
  ipcMain.handle('migrate:import-v1', async (_event, customDataPath) => {
    return importFromV1({
      app,
      settingsStore,
      artCacheDir,
      libraryCacheFile,
      customDataPath
    });
  });
  ipcMain.handle('migrate:pick-v1-file', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Gobify V1 data.json', extensions: ['json'] }]
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });
}

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  artCacheDir = path.join(userData, 'art-cache');
  libraryCacheFile = path.join(userData, 'library-index.json');
  settingsStore = new SettingsStore(userData);
  lyricsService = new LyricsService(userData);
  unlockLoader = new UnlockLoader(appRoot);

  registerMediaProtocol();
  registerIpc();
  registerGlobalMediaKeys();

  unlockLoader.init({
    app,
    ipcMain,
    settingsStore,
    getMainWindow: () => mainWindow
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
