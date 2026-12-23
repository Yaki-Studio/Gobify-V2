const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  musicFolders: [],
  playlists: [],
  playlistFolders: [],
  favorites: [],
  recentIds: [],
  playCounts: {},
  playHistory: [],
  session: {
    trackId: null,
    positionSeconds: 0,
    queueTrackIds: [],
    queueIndex: -1,
    shuffle: false,
    repeat: 'all',
    activePlaylistId: 'favorites'
  },
  general: {
    showIntro: true,
    solidSettingsBg: true,
    autoFetchArtOnScan: true,
    devMode: true,
    hardwareAcceleration: true
  },
  hotkeys: {
    playPause: 'Alt+Shift+P',
    next: 'Alt+Shift+Right',
    prev: 'Alt+Shift+Left',
    volUp: 'Alt+F7',
    volDown: 'Alt+F5',
    swapDevice: 'Alt+F8'
  },
  audio: {
    volume: 0.85,
    maxVolumeLimit: 1.0,
    crossfadeSeconds: 4,
    skipCrossfadeSeconds: 1.5,
    autoMix: true,
    softStart: true,
    softStartMs: 500,
    softPauseMs: 180,
    loudnessNormalize: false,
    playbackRate: 1.0,
    stereoPan: 0,
    monoAudio: false,
    autoplayOnStart: false,
    autoplaySource: 'favorites',
    eqEnabled: true,
    eqPreset: 'Flat',
    eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    outputDeviceId: 'default'
  },
  theme: {
    uiStyle: 'mecha-frame',
    preset: 'oled-crimson',
    borderMode: 'animated', // 'none' | 'static' | 'animated' | 'beat'
    borderSpeed: 6,
    accentColor: '#e50914',
    accentSecondary: '#ff4d6d',
    customColors: false,
    panelGap: null,
    panelRadius: null,
    fontOverride: '',
    globalBg: {
      mode: 'album', // 'none' | 'album' | 'custom'
      customImage: '',
      opacity: 0.22,
      blur: 24
    },
    panelBgs: {
      sidebar: { mode: 'inherit', customImage: '', opacity: 0.25, blur: 16 },
      main: { mode: 'inherit', customImage: '', opacity: 0.2, blur: 20 },
      player: { mode: 'inherit', customImage: '', opacity: 0.25, blur: 18 },
      lyrics: { mode: 'album', customImage: '', opacity: 0.35, blur: 22 }
    }
  },
  visualizer: {
    mode: 'nebula',
    enabled: true,
    sensitivity: 1.0,
    speed: 1.0,
    trailFade: 0.25,
    showNowPlayingHud: true
  }
};

function deepMerge(target, source) {
  const out = { ...target };
  if (!source || typeof source !== 'object') return out;
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      out[key] = deepMerge(target[key], source[key]);
    } else {
      out[key] = source[key];
    }
  }
  return out;
}

class SettingsStore {
  constructor(userDataDir) {
    this.filePath = path.join(userDataDir, 'gobify-v2-settings.json');
    this.data = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        return deepMerge(DEFAULT_SETTINGS, JSON.parse(raw));
      }
    } catch (err) {
      console.error('[SettingsStore] Failed to load settings:', err);
    }
    return structuredClone(DEFAULT_SETTINGS);
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('[SettingsStore] Failed to save settings:', err);
    }
  }

  getAll() {
    return this.data;
  }

  update(patch) {
    this.data = deepMerge(this.data, patch);
    this.save();
    return this.data;
  }
}

module.exports = { SettingsStore, DEFAULT_SETTINGS };
