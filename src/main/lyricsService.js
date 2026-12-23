const fs = require('fs');
const path = require('path');
const { findSidecarLrc } = require('./libraryScanner');

const GENERIC_UPLOADERS = ['vevo', 'records', 'music', 'official', 'channel', 'unknown'];

function cleanMeta(str) {
  if (!str) return '';
  return String(str)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/ft\..*|feat\..*|&.*/gi, '')
    .replace(/official video|lyric video|music video|full album|audio|hq|hd|high quality/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractQuery({ title, artist }) {
  let qArtist = artist || '';
  let qTitle = title || '';

  if (qArtist.toLowerCase().endsWith(' - topic')) {
    qArtist = qArtist.replace(/ - topic/i, '');
  }

  const isGeneric = !qArtist || GENERIC_UPLOADERS.some((g) => qArtist.toLowerCase().includes(g));
  if (isGeneric && qTitle.includes(' - ')) {
    const parts = qTitle.split(' - ');
    qArtist = parts[0].trim();
    qTitle = parts.slice(1).join(' - ').trim();
  } else if (qTitle.includes(' - ')) {
    const parts = qTitle.split(' - ');
    qTitle = parts.slice(1).join(' - ').trim();
  }

  return {
    artist: cleanMeta(qArtist),
    title: cleanMeta(qTitle)
  };
}

class LyricsService {
  constructor(userDataDir) {
    this.cacheFile = path.join(userDataDir, 'lyrics-cache.json');
    this.cache = this.loadCache();
  }

  loadCache() {
    try {
      if (fs.existsSync(this.cacheFile)) {
        return JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
      }
    } catch {
      // Ignore corrupted cache
    }
    return {};
  }

  saveCache() {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      fs.writeFileSync(this.cacheFile, JSON.stringify(this.cache), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  async fetchJson(url) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'GobifyV2/2.7 (https://github.com/yakistudio/gobify)' }
    });
    if (!res.ok) return null;
    return res.json();
  }

  async getLyrics({ trackId, filePath, title, artist, duration, embeddedLyrics, forceRefresh = false }) {
    // 1. Local sidecar .lrc
    if (!forceRefresh && filePath) {
      const sidecar = findSidecarLrc(filePath);
      if (sidecar) return { source: 'local-lrc', syncedLyrics: sidecar, plainLyrics: null };
    }

    // 2. Persistent cache
    if (!forceRefresh && trackId && this.cache[trackId]) {
      return this.cache[trackId];
    }

    // 3. Embedded lyrics
    if (!forceRefresh && embeddedLyrics) {
      return { source: 'embedded', syncedLyrics: null, plainLyrics: embeddedLyrics };
    }

    // 4. LRCLIB Direct Get
    const q = extractQuery({ title, artist });
    if (!q.title) return null;

    try {
      const params = new URLSearchParams({ track_name: q.title });
      if (q.artist) params.set('artist_name', q.artist);
      if (duration && Number.isFinite(duration)) params.set('duration', String(Math.round(duration)));

      const direct = await this.fetchJson(`https://lrclib.net/api/get?${params.toString()}`);
      if (direct && (direct.syncedLyrics || direct.plainLyrics)) {
        const result = {
          source: 'lrclib',
          syncedLyrics: direct.syncedLyrics || null,
          plainLyrics: direct.plainLyrics || null,
          matchedTitle: direct.trackName,
          matchedArtist: direct.artistName
        };
        if (trackId) {
          this.cache[trackId] = result;
          this.saveCache();
        }
        return result;
      }

      // 5. LRCLIB Search Fallback (scored by duration closeness + synced availability)
      const searchQ = [q.artist, q.title].filter(Boolean).join(' ');
      const list = await this.fetchJson(`https://lrclib.net/api/search?q=${encodeURIComponent(searchQ)}`);
      if (Array.isArray(list) && list.length > 0) {
        const ranked = list
          .filter((item) => item.syncedLyrics || item.plainLyrics)
          .sort((a, b) => {
            const aSync = a.syncedLyrics ? 1 : 0;
            const bSync = b.syncedLyrics ? 1 : 0;
            if (aSync !== bSync) return bSync - aSync;
            const aDiff = duration ? Math.abs((a.duration || 0) - duration) : 0;
            const bDiff = duration ? Math.abs((b.duration || 0) - duration) : 0;
            return aDiff - bDiff;
          });

        if (ranked[0]) {
          const best = ranked[0];
          const result = {
            source: 'lrclib-search',
            syncedLyrics: best.syncedLyrics || null,
            plainLyrics: best.plainLyrics || null,
            matchedTitle: best.trackName,
            matchedArtist: best.artistName
          };
          if (trackId) {
            this.cache[trackId] = result;
            this.saveCache();
          }
          return result;
        }
      }
    } catch {
      // Network offline or timeout
    }

    return null;
  }

  async searchCandidates(query) {
    if (!query || !query.trim()) return [];
    try {
      const list = await this.fetchJson(`https://lrclib.net/api/search?q=${encodeURIComponent(query.trim())}`);
      if (!Array.isArray(list)) return [];
      return list
        .filter((item) => item.syncedLyrics || item.plainLyrics)
        .slice(0, 12)
        .map((item) => ({
          id: item.id,
          title: item.trackName,
          artist: item.artistName,
          album: item.albumName,
          duration: item.duration,
          syncedLyrics: item.syncedLyrics || null,
          plainLyrics: item.plainLyrics || null
        }));
    } catch {
      return [];
    }
  }

  saveOverride(trackId, entry) {
    if (!trackId || !entry) return null;
    const saved = {
      source: 'refined',
      syncedLyrics: entry.syncedLyrics || null,
      plainLyrics: entry.plainLyrics || null,
      matchedTitle: entry.title,
      matchedArtist: entry.artist
    };
    this.cache[trackId] = saved;
    this.saveCache();
    return saved;
  }
}

module.exports = { LyricsService };
