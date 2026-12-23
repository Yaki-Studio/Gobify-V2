const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gobifyAPI', {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    getVersion: () => ipcRenderer.invoke('app:version')
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    clearCache: () => ipcRenderer.invoke('cache:clear')
  },
  library: {
    pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
    getCached: (folders) => ipcRenderer.invoke('library:get-cached', folders),
    scan: (folders) => ipcRenderer.invoke('library:scan', folders),
    getLyrics: (payload) => ipcRenderer.invoke('library:get-lyrics', payload),
    searchLyrics: (query) => ipcRenderer.invoke('lyrics:search', query),
    saveLyrics: (trackId, entry) => ipcRenderer.invoke('lyrics:save', { trackId, entry }),
    showInFolder: (filePath) => ipcRenderer.invoke('file:show-in-folder', filePath),
    trashFile: (filePath) => ipcRenderer.invoke('file:trash', filePath),
    onScanProgress: (callback) => {
      const handler = (_event, data) => callback(data);
      ipcRenderer.on('library:scan-progress', handler);
      return () => ipcRenderer.removeListener('library:scan-progress', handler);
    }
  },
  theme: {
    pickImage: () => ipcRenderer.invoke('theme:pick-image')
  },
  visualizers: {
    listCustom: () => ipcRenderer.invoke('visualizers:list')
  },
  skins: {
    listCustom: () => ipcRenderer.invoke('skins:list'),
    saveCustom: (name, css) => ipcRenderer.invoke('skins:save', { name, css }),
    deleteCustom: (id) => ipcRenderer.invoke('skins:delete', id)
  },
  media: {
    setPlaybackState: (isPlaying) => ipcRenderer.send('playback:state', isPlaying),
    onKey: (callback) => {
      const handler = (_event, action) => callback(action);
      ipcRenderer.on('media:key', handler);
      return () => ipcRenderer.removeListener('media:key', handler);
    }
  },
  hotkeys: {
    setRecording: (recording) => ipcRenderer.invoke('hotkeys:set-recording', recording)
  },
  debug: {
    log: (tag, msg) => ipcRenderer.send('debug:log', { tag, msg })
  },
  extensions: {
    getStatus: () => ipcRenderer.invoke('extensions:status'),
    invoke: (channel, ...args) => ipcRenderer.invoke(`unlock:${channel}`, ...args)
  },
  itunes: {
    verifyTrack: (payload) => ipcRenderer.invoke('itunes:verify-track', payload),
    getArtistCatalog: (artistName) => ipcRenderer.invoke('itunes:artist-catalog', artistName),
    getAlbumTracks: (collectionId) => ipcRenderer.invoke('itunes:album-tracks', collectionId)
  },
  migrate: {
    detectV1: () => ipcRenderer.invoke('migrate:detect-v1'),
    importV1: (customDataPath) => ipcRenderer.invoke('migrate:import-v1', customDataPath),
    pickV1File: () => ipcRenderer.invoke('migrate:pick-v1-file')
  }
});
