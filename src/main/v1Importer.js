const fs = require('fs');
const path = require('path');
const { scanFolders } = require('./libraryScanner');

function normPath(p) {
  return p ? path.normalize(String(p)).toLowerCase() : '';
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function resolveCoverToUrl(rawCover, baseDir = null) {
  if (!rawCover || typeof rawCover !== 'string') return null;
  if (rawCover.startsWith('http://') || rawCover.startsWith('https://') || rawCover.startsWith('data:') || rawCover.startsWith('gobify-media://')) {
    return rawCover;
  }
  const candidate = baseDir && !path.isAbsolute(rawCover) ? path.join(baseDir, rawCover) : rawCover;
  if (fs.existsSync(candidate)) {
    return `gobify-media://file?path=${encodeURIComponent(candidate)}`;
  }
  return null;
}

function findFolderCover(dirPath) {
  const names = ['cover.jpg', 'cover.png', 'cover.webp', 'cover.gif', 'folder.jpg', 'folder.png', 'folder.gif'];
  for (const n of names) {
    const p = path.join(dirPath, n);
    if (fs.existsSync(p)) return `gobify-media://file?path=${encodeURIComponent(p)}`;
  }
  try {
    const img = fs.readdirSync(dirPath).find((f) => /\.(jpg|jpeg|png|webp|gif)$/i.test(f));
    if (img) return `gobify-media://file?path=${encodeURIComponent(path.join(dirPath, img))}`;
  } catch {
    // Ignore
  }
  return null;
}

function detectV1Paths(app) {
  const defaultDataPath = path.join(app.getPath('appData'), 'gobify', 'data.json');
  const defaultLibraryPath = path.join(app.getPath('music'), 'Gobify Library');

  return {
    dataPath: fs.existsSync(defaultDataPath) ? defaultDataPath : null,
    libraryPath: fs.existsSync(defaultLibraryPath) ? defaultLibraryPath : null
  };
}

function extractFolderPlaylists(libraryPath) {
  const result = [];
  if (!libraryPath) return result;
  const playlistsDir = path.join(libraryPath, 'Playlists');
  if (!fs.existsSync(playlistsDir)) return result;

  try {
    const entries = fs.readdirSync(playlistsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const dirPath = path.join(playlistsDir, entry.name);
        const files = fs
          .readdirSync(dirPath, { withFileTypes: true })
          .filter((f) => f.isFile() && /\.(mp3|flac|wav|ogg|opus|m4a|aac|wma|webm)$/i.test(f.name))
          .map((f) => path.join(dirPath, f.name));
        const coverUrl = findFolderCover(dirPath);
        if (files.length > 0 || coverUrl) {
          result.push({ name: entry.name, filePaths: files, coverUrl });
        }
      }
    }
  } catch {
    // Ignore unreadable folder
  }
  return result;
}

async function importFromV1({
  app,
  settingsStore,
  artCacheDir,
  libraryCacheFile,
  customDataPath = null
}) {
  const detected = detectV1Paths(app);
  const dataPath = customDataPath && fs.existsSync(customDataPath) ? customDataPath : detected.dataPath;
  const dataDir = dataPath ? path.dirname(dataPath) : null;

  let v1Data = {};
  if (dataPath) {
    try {
      v1Data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    } catch (err) {
      throw new Error(`Failed to parse V1 data.json: ${err.message}`);
    }
  }

  const current = settingsStore.getAll();
  const v1Settings = v1Data.settings || {};

  const v1Folders = [
    ...(Array.isArray(v1Settings.localFolders) ? v1Settings.localFolders : []),
    ...(Array.isArray(v1Settings.musicFolders) ? v1Settings.musicFolders : []),
    ...(detected.libraryPath ? [detected.libraryPath] : [])
  ].filter((f) => typeof f === 'string' && fs.existsSync(f));

  const mergedFolders = [...new Set([...(current.musicFolders || []), ...v1Folders])];
  const tracks = await scanFolders(mergedFolders, artCacheDir, libraryCacheFile);

  const byPath = new Map();
  const byTitleArtist = new Map();
  const byTitle = new Map();

  for (const t of tracks) {
    byPath.set(normPath(t.filePath), t.id);
    const taKey = `${normText(t.title)}|${normText(t.artist)}`;
    if (!byTitleArtist.has(taKey)) byTitleArtist.set(taKey, t.id);
    const tKey = normText(t.title);
    if (tKey && !byTitle.has(tKey)) byTitle.set(tKey, t.id);
  }

  const trackOverrides = { ...(current.trackOverrides || {}) };
  const artistProfiles = { ...(current.artistProfiles || {}) };
  let importedCovers = 0;
  let importedArtists = 0;

  const extractArtistName = (item) => {
    if (!item || typeof item !== 'object') return '';
    if (item.artist && item.artist !== 'Unknown Artist') return String(item.artist).trim();
    if (item.uploader && item.uploader !== 'Unknown Artist') return String(item.uploader).trim();
    if (item.author && item.author !== 'Unknown Artist') return String(item.author).trim();
    if (Array.isArray(item.artists) && item.artists.length > 0) {
      return item.artists.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(', ');
    }
    return '';
  };

  const matchV1Track = (item) => {
    if (!item) return null;
    let id = null;
    if (typeof item === 'string') {
      id = byPath.get(normPath(item)) || null;
    } else {
      const fp = item.filePath || item.path || item.localPath;
      if (fp && byPath.has(normPath(fp))) {
        id = byPath.get(normPath(fp));
      } else {
        const title = item.title || item.name;
        const artist = extractArtistName(item);
        if (title && artist) id = byTitleArtist.get(`${normText(title)}|${normText(artist)}`) || null;
        if (!id && title) id = byTitle.get(normText(title)) || null;
      }

      if (id && typeof item === 'object') {
        const rawCover = item.coverUrl || item.artwork || item.cover || item.thumbnail || item.image;
        const coverUrl = resolveCoverToUrl(rawCover, dataDir);
        const artistName = extractArtistName(item);
        const existingOverride = trackOverrides[id] || {};
        const patch = {};
        if (coverUrl && !existingOverride.coverUrl) {
          patch.coverUrl = coverUrl;
          importedCovers++;
        }
        if (artistName && !existingOverride.artist) {
          patch.artist = artistName;
          importedArtists++;
        }
        if (item.album && item.album !== 'Unknown Album' && !existingOverride.album) {
          patch.album = item.album;
        }
        if (item.genre && !existingOverride.genre) {
          patch.genre = item.genre;
        }
        if (Object.keys(patch).length > 0) {
          trackOverrides[id] = { ...existingOverride, ...patch };
        }
      }
    }
    return id;
  };

  const favSet = new Set(current.favorites || []);
  let importedFavs = 0;
  for (const fav of Array.isArray(v1Data.favorites) ? v1Data.favorites : []) {
    const id = matchV1Track(fav);
    if (id && !favSet.has(id)) {
      favSet.add(id);
      importedFavs++;
    }
  }

  const recentIds = [...(current.recentIds || [])];
  for (const h of Array.isArray(v1Data.playHistory) ? v1Data.playHistory : []) {
    const id = matchV1Track(h);
    if (id && !recentIds.includes(id)) {
      recentIds.push(id);
    }
  }

  for (const dl of Array.isArray(v1Data.downloadedTracks) ? v1Data.downloadedTracks : []) {
    matchV1Track(dl);
  }

  const rawArtistMap = v1Data.artistCache || v1Data.artists || v1Data.artistInfo || {};
  if (rawArtistMap && typeof rawArtistMap === 'object') {
    for (const [k, v] of Object.entries(rawArtistMap)) {
      const key = normText(v?.name || k);
      if (key && v && typeof v === 'object') {
        artistProfiles[key] = {
          name: v.name || k,
          image: resolveCoverToUrl(v.image || v.artwork || v.avatar, dataDir) || null,
          genre: v.genre || null,
          bio: v.bio || null,
          relatedArtists: Array.isArray(v.relatedArtists) ? v.relatedArtists : []
        };
      }
    }
  }

  const playlists = [...(current.playlists || [])];
  const byName = new Map(playlists.map((p) => [p.name.toLowerCase(), p]));
  let importedPlaylists = 0;
  const legacyTracks = [];

  const upsertPlaylist = (name, items, coverUrl = null) => {
    if (!name) return;
    const matchedIds = [];
    for (const item of items) {
      const id = matchV1Track(item);
      if (id) {
        if (!matchedIds.includes(id)) matchedIds.push(id);
      } else if (item && typeof item === 'object' && (item.url || item.youtubeUrl || item.spotifyUrl)) {
        legacyTracks.push({ playlist: name, ...item });
      }
    }

    const existing = byName.get(name.toLowerCase());
    if (existing) {
      existing.trackIds = [...new Set([...existing.trackIds, ...matchedIds])];
      if (coverUrl && !existing.coverUrl) existing.coverUrl = coverUrl;
    } else {
      const pl = {
        id: `v1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        coverUrl: coverUrl || null,
        trackIds: matchedIds
      };
      playlists.push(pl);
      byName.set(name.toLowerCase(), pl);
      importedPlaylists++;
    }
  };

  for (const pl of Array.isArray(v1Data.playlists) ? v1Data.playlists : []) {
    const items = pl.tracks || pl.songs || pl.items || [];
    const plCover = resolveCoverToUrl(pl.coverUrl || pl.cover || pl.image || pl.artwork, dataDir);
    upsertPlaylist(pl.name || pl.title, items, plCover);
  }

  for (const folderPl of extractFolderPlaylists(detected.libraryPath)) {
    upsertPlaylist(folderPl.name, folderPl.filePaths, folderPl.coverUrl);
  }

  if (legacyTracks.length > 0) {
    try {
      const legacyFile = path.join(app.getPath('userData'), 'v1-legacy-queue.json');
      fs.writeFileSync(legacyFile, JSON.stringify(legacyTracks, null, 2), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  const audioPatch = {};
  if (typeof v1Settings.volume === 'number') {
    audioPatch.volume = v1Settings.volume > 1 ? v1Settings.volume / 100 : v1Settings.volume;
  }
  if (typeof v1Settings.crossfade === 'number') {
    audioPatch.crossfadeSeconds = Math.max(0, Math.min(10, v1Settings.crossfade));
  }
  if (Array.isArray(v1Settings.eqBands) && v1Settings.eqBands.length === 10) {
    audioPatch.eqBands = v1Settings.eqBands;
  }

  const hotkeysPatch = {};
  if (v1Settings.hotkeyPlayPause) hotkeysPatch.playPause = v1Settings.hotkeyPlayPause;
  if (v1Settings.hotkeyNext) hotkeysPatch.next = v1Settings.hotkeyNext;
  if (v1Settings.hotkeyPrev) hotkeysPatch.prev = v1Settings.hotkeyPrev;
  if (v1Settings.hotkeyVolumeUp) hotkeysPatch.volUp = v1Settings.hotkeyVolumeUp;
  if (v1Settings.hotkeyVolumeDown) hotkeysPatch.volDown = v1Settings.hotkeyVolumeDown;
  if (v1Settings.hotkeySwapDevice) hotkeysPatch.swapDevice = v1Settings.hotkeySwapDevice;

  const updatedSettings = settingsStore.update({
    musicFolders: mergedFolders,
    favorites: [...favSet],
    recentIds: recentIds.slice(0, 20),
    playlists,
    trackOverrides,
    artistProfiles,
    hotkeys: hotkeysPatch,
    audio: audioPatch
  });

  return {
    foundDataJson: Boolean(dataPath),
    foundLibraryDir: Boolean(detected.libraryPath),
    totalTracks: tracks.length,
    importedPlaylists,
    importedFavorites: importedFavs,
    importedCovers,
    importedArtists,
    settings: updatedSettings
  };
}

module.exports = { detectV1Paths, importFromV1 };
