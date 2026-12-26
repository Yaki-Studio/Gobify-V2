const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.flac', '.wav', '.ogg', '.opus', '.m4a', '.aac', '.wma', '.webm'
]);

let mmPromise = null;
async function getMusicMetadata() {
  if (!mmPromise) {
    mmPromise = import('music-metadata');
  }
  return mmPromise;
}

function makeTrackId(filePath) {
  return crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16);
}

function walkAudioFiles(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAudioFiles(fullPath, results);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (AUDIO_EXTENSIONS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function findSidecarLrc(audioPath) {
  const parsed = path.parse(audioPath);
  const lrcPath = path.join(parsed.dir, `${parsed.name}.lrc`);
  if (fs.existsSync(lrcPath)) {
    try {
      return fs.readFileSync(lrcPath, 'utf8');
    } catch {
      return null;
    }
  }
  return null;
}

function loadIndexCache(cacheFile) {
  try {
    if (fs.existsSync(cacheFile)) {
      return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    }
  } catch {
    // Ignore corrupted cache
  }
  return {};
}

function saveIndexCache(cacheFile, cache) {
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(cache), 'utf8');
  } catch (err) {
    console.error('[LibraryScanner] Failed to save index cache:', err);
  }
}

function stripTopic(str) {
  return String(str || '')
    .replace(/\s*[-–—−]\s*topic\b/gi, '')
    .replace(/\s*[\(\[]\s*topic\s*[\)\]]/gi, '')
    .replace(/\s*[-–—−]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTrackMeta(track) {
  if (!track || typeof track !== 'object') return track;
  let title = stripTopic(track.title);
  let artist = stripTopic(track.artist);
  const rawAlbum = stripTopic(track.album);
  const album = /^unknown album$/i.test(rawAlbum) ? '' : rawAlbum;

  if ((!artist || artist === 'Unknown Artist') && title) {
    const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (m) {
      artist = stripTopic(m[1]) || 'Unknown Artist';
      title = stripTopic(m[2]) || title;
    }
  }

  if (artist && artist !== 'Unknown Artist' && title) {
    const escaped = artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixRe = new RegExp(`^${escaped}\\s*[-–—:]\\s+(.+)$`, 'i');
    const match = title.match(prefixRe);
    if (match && match[1].trim()) {
      title = match[1].trim();
    }
  }

  return {
    ...track,
    title: title || track.title || 'Unknown Title',
    artist: artist || 'Unknown Artist',
    album
  };
}

async function parseTrackMetadata(filePath, stat, artCacheDir) {
  const mm = await getMusicMetadata();
  const id = makeTrackId(filePath);
  const fileName = stripTopic(path.basename(filePath, path.extname(filePath)));

  let title = fileName;
  let artist = 'Unknown Artist';
  let album = '';
  let genre = null;
  let duration = 0;
  let year = null;
  let trackNo = null;
  let coverUrl = null;
  let embeddedLyrics = null;

  // Smart fallback: parse "Artist - Title" from filename when tags are missing
  const dashIdx = fileName.indexOf(' - ');
  if (dashIdx > 0) {
    artist = stripTopic(fileName.slice(0, dashIdx)) || 'Unknown Artist';
    title = stripTopic(fileName.slice(dashIdx + 3)) || fileName;
  }

  try {
    const metadata = await mm.parseFile(filePath, { duration: true, skipCovers: false });
    const common = metadata.common || {};
    if (common.title) title = stripTopic(common.title) || title;
    const tagArtist = common.artist || (common.artists && common.artists.join(', '));
    if (tagArtist) artist = stripTopic(tagArtist) || artist;
    album = stripTopic(common.album);
    genre = Array.isArray(common.genre) && common.genre.length > 0 ? common.genre[0] : null;
    duration = metadata.format?.duration || 0;
    year = common.year || null;
    trackNo = common.track?.no || null;

    if (Array.isArray(common.lyrics) && common.lyrics.length > 0) {
      // music-metadata returns lyrics tags as objects ({ text, syncText }), not strings
      embeddedLyrics = common.lyrics
        .map((l) => (typeof l === 'string' ? l : l?.text || (l?.syncText || []).map((s) => s.text).join('\n')))
        .filter(Boolean)
        .join('\n') || null;
    }

    if (Array.isArray(common.picture) && common.picture.length > 0 && artCacheDir) {
      const pic = common.picture[0];
      const ext = pic.format && pic.format.includes('png') ? 'png' : 'jpg';
      const artPath = path.join(artCacheDir, `${id}.${ext}`);
      if (!fs.existsSync(artPath)) {
        fs.mkdirSync(artCacheDir, { recursive: true });
        fs.writeFileSync(artPath, pic.data);
      }
      coverUrl = `gobify-media://art/${id}.${ext}`;
    }
  } catch {
    // Fallback to filename metadata when tags are unreadable
  }

  return cleanTrackMeta({
    id,
    source: 'local',
    filePath,
    streamUrl: `gobify-media://file?path=${encodeURIComponent(filePath)}`,
    title,
    artist,
    album,
    genre,
    duration,
    year,
    trackNo,
    coverUrl,
    hasSidecarLrc: Boolean(findSidecarLrc(filePath)),
    embeddedLyrics,
    addedAt: stat.mtimeMs
  });
}

function getCachedTracks(folders, cacheFile) {
  const cache = loadIndexCache(cacheFile);
  const folderSet = folders || [];
  if (folderSet.length === 0) return [];
  const tracks = [];
  for (const [filePath, entry] of Object.entries(cache)) {
    if (folderSet.some((f) => filePath.startsWith(f)) && entry?.track) {
      tracks.push(cleanTrackMeta(entry.track));
    }
  }
  tracks.sort((a, b) => a.title.localeCompare(b.title));
  return tracks;
}

/**
 * Incremental scanner: reuses cached metadata when mtimeMs and size match,
 * parses only new/changed files, and prunes deleted files.
 */
async function scanFolders(folders, artCacheDir, cacheFile, onProgress) {
  const prevCache = loadIndexCache(cacheFile);
  const nextCache = {};

  const allFiles = [];
  for (const folder of folders) {
    walkAudioFiles(folder, allFiles);
  }

  const uniqueFiles = [...new Set(allFiles)];
  const tracks = [];
  const total = uniqueFiles.length;

  for (let i = 0; i < total; i++) {
    const filePath = uniqueFiles[i];
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      continue;
    }

    const cached = prevCache[filePath];
    let track;
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.track) {
      track = cleanTrackMeta(cached.track);
    } else {
      track = await parseTrackMetadata(filePath, stat, artCacheDir);
    }

    nextCache[filePath] = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      track
    };
    tracks.push(track);

    if (onProgress && (i % 15 === 0 || i === total - 1)) {
      onProgress({ scanned: i + 1, total });
    }
  }

  saveIndexCache(cacheFile, nextCache);
  tracks.sort((a, b) => a.title.localeCompare(b.title));
  return tracks;
}

module.exports = {
  scanFolders,
  getCachedTracks,
  findSidecarLrc,
  AUDIO_EXTENSIONS
};
