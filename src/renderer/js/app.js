import { AudioEngine, EQ_FREQUENCIES, EQ_PRESETS } from './audioEngine.js';
import { QueueManager } from './queueManager.js';
import { ThemeEngine, BUILTIN_SKINS, SKIN_CATEGORIES } from './themeEngine.js';
import { LyricsEngine } from './lyricsEngine.js';
import { Visualizer, BUILTIN_VISUALIZERS } from './visualizer.js';
import { FractalBgRenderer, NP_FRACTAL_SHADERS } from './fractalRenderer.js';
import { playIntro } from './intro.js';

const ICON_PLAY = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const ICON_PAUSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
const ICON_NOTE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

const state = {
  settings: null,
  rawTracks: [],
  tracks: [],
  filteredTracks: [],
  sortBy: 'title',
  searchQuery: '',
  isSeeking: false,
  activePlaylistId: 'favorites',
  playingPlaylistId: null,
  onlineKeyApi: null,
  activeArtist: null,
  selectedTrackIds: new Set(),
  lastSelectedRowIdx: -1,
  activeView: 'home',
  prevViewBeforeLyrics: 'home',
  playlistScrollMap: new Map(),
  songsScrollTop: 0
};

const audio = new AudioEngine();
let queue = null;
let themeEngine = null;
let lyricsEngine = null;
let visualizer = null;
let fractalBg = null;
let npIdleTimer = null;

function isOnlineTrack(track) {
  return Boolean(
    track &&
    (track.isOnline || track.sourceUrl || (track.streamUrl && /^https?:\/\//i.test(String(track.streamUrl))))
  );
}

function onlineBadgeHtml(track) {
  if (!isOnlineTrack(track)) return '';
  return `<span class="online-badge" title="Online Stream"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg></span>`;
}

function setPlayingPlaylist(plId) {
  state.playingPlaylistId = plId || null;
  renderSidebarPlaylists();
  if (state.activeView === 'home') renderHome();
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatTotalDuration(sec) {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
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

function mergeTrackOverrides() {
  const overrides = state.settings?.trackOverrides || {};
  const local = state.rawTracks.map((t) => {
    const ov = overrides[t.id] || {};
    return cleanTrackMeta({
      ...t,
      coverUrl: ov.coverUrl || t.coverUrl,
      title: ov.title || t.title,
      artist: ov.artist || t.artist,
      album: ov.album || t.album,
      genre: ov.genre || t.genre,
      verified: ov.verified || false
    });
  });
  const localIds = new Set(local.map((t) => t.id));
  const onlineList = (state.settings?.onlineTracks || [])
    .filter((ot) => ot && ot.id && !localIds.has(ot.id))
    .map((ot) => cleanTrackMeta({ ...ot, isOnline: true }));
  state.tracks = [...local, ...onlineList];
}

async function init() {
  try {
    state.settings = await window.gobifyAPI.settings.get();
    themeEngine = new ThemeEngine(state.settings.theme);
    themeEngine.applyAll();

    let introPromise = Promise.resolve();
    if (state.settings?.general?.showIntro !== false) {
      introPromise = playIntro();
    } else {
      document.getElementById('intro-overlay')?.remove();
    }
    const ver = await window.gobifyAPI.window.getVersion();
    const verEl = document.getElementById('app-version');
    if (verEl && ver) verEl.textContent = `v${ver}`;

    lyricsEngine = new LyricsEngine(document.getElementById('lyrics-body'), {
      onSeek: (time) => audio.seek(time)
    });
    visualizer = new Visualizer(
      document.getElementById('visualizer-canvas'),
      document.getElementById('visualizer-gl-canvas'),
      audio
    );

    queue = new QueueManager({
      onTrackSelected: (track) => updateNowPlayingUI(track),
      onCommitPlayback: (track, opts) => commitTrackPlayback(track, opts),
      onHoldAnchor: () => audio.holdAnchorForRapidSkip(),
      onQueueExhausted: () => getAutoPlayBatch()
    });

    audio.setVolume(state.settings.audio.volume);
    audio.setMaxVolumeLimit(state.settings.audio.maxVolumeLimit ?? 1.0);
    audio.crossfadeSeconds = state.settings.audio.crossfadeSeconds;
    queue.skipCrossfadeSeconds = state.settings.audio.skipCrossfadeSeconds ?? 1.5;
    audio.autoMix = state.settings.audio.autoMix ?? true;
    audio.softStart = state.settings.audio.softStart;
    audio.softStartMs = state.settings.audio.softStartMs ?? 500;
    audio.softPauseMs = state.settings.audio.softPauseMs ?? 180;
    audio.setLoudnessNormalize(state.settings.audio.loudnessNormalize ?? false);
    audio.setPlaybackRate(state.settings.audio.playbackRate ?? 1.0);
    audio.setStereoPan(state.settings.audio.stereoPan ?? 0);
    audio.setMonoAudio(state.settings.audio.monoAudio ?? false);
    audio.setEqEnabled(state.settings.audio.eqEnabled ?? true);
    audio.setAllEqBands(state.settings.audio.eqBands);

    bindWindowControls();
    bindNavigation();
    bindSettingsTabs();
    bindPlayerControls();
    bindLibraryControls();
    await bindEqAndVisualizerControls();
    await bindThemeControls();
    bindShortcuts();
    bindGeneralSettings();
    bindContextMenuDismiss();
    await bindMigrationControls();

    // Load optional local extension renderer if present
    try {
      const extStatus = await window.gobifyAPI.extensions?.getStatus();
      if (extStatus?.unlocked && extStatus?.rendererUrl) {
        const extMod = await import(extStatus.rendererUrl);
        if (typeof extMod.initOnlineKey === 'function') {
          state.onlineKeyApi = extMod.initOnlineKey({
            state,
            queue,
            switchView,
            renderSidebarPlaylists,
            renderHome,
            showPromptModal,
            positionContextMenu,
            openArtistView,
            mergeTrackOverrides,
            applyFilterAndSort,
            rescanLibrary,
            ICON_NOTE,
            formatTime,
            isOnlineTrack,
            onlineBadgeHtml,
            extStatus
          }) || null;
        }
      }
    } catch (err) {
      console.warn('[ExtensionLoader] Optional extension renderer failed to load:', err);
    }

    // Wait for intro animation to finish before heavy library DOM & disk work
    await introPromise;
    await loadLibraryFast();
    restoreSessionOrAutoplay();
    bindSessionPersistence();
    requestAnimationFrame(animationLoop);
  } catch (err) {
    console.error('[Gobify] Startup error:', err);
  }
}

function animationLoop() {
  if (!document.hidden) {
    const needAudioSample =
      !audio.activePlayer.paused &&
      (state.activeView === 'visualizer' ||
        state.activeView === 'now-playing' ||
        state.settings?.theme?.borderMode === 'beat');

    if (needAudioSample) {
      const sample = audio.sampleAudio();
      themeEngine?.updateBeatEnergy(sample.energy.bass);
      if (state.activeView === 'visualizer') visualizer?.draw(sample);
      if (state.activeView === 'now-playing') {
        fractalBg?.draw(sample);
        drawNowPlayingCorners(sample);
      }
    } else if (state.activeView === 'visualizer') {
      visualizer?.draw();
    } else if (state.activeView === 'now-playing') {
      fractalBg?.draw(null);
      drawNowPlayingCorners(null);
    }
  }

  requestAnimationFrame(animationLoop);
}

function drawNowPlayingCorners(sample) {
  const canvas = document.getElementById('np-canvas');
  if (!canvas || canvas.offsetParent === null) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
  }
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return;

  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const freq = sample?.freqData;
  const style = getComputedStyle(document.documentElement);
  let accent = style.getPropertyValue('--accent').trim() || '#e50914';
  let secondary = style.getPropertyValue('--accent-secondary').trim() || '#ff4d6d';
  if (fractalBg && fractalBg.config.colorBars !== false) {
    const activeCols = fractalBg.getActiveColors();
    if (activeCols?.hex1) accent = activeCols.hex1;
    if (activeCols?.hex2) secondary = activeCols.hex2;
  }

  const barsPerCorner = 7;
  const barW = Math.max(12, Math.floor(w * 0.018));
  const gap = Math.max(8, Math.floor(w * 0.012));
  const maxBarH = h * 0.28;
  const padX = 14 * dpr;

  ctx.lineWidth = 2 * dpr;
  ctx.shadowBlur = 12 * dpr;
  ctx.shadowColor = accent;

  for (let i = 0; i < barsPerCorner; i++) {
    const taper = 1 - (i / barsPerCorner) * 0.72;
    const raw = freq ? freq[i * 5 + 2] / 255 : 0.14;
    const barH = Math.max(6 * dpr, (0.22 + raw * 0.78) * maxBarH * taper);
    const xLeft = padX + i * (barW + gap);
    const xRight = w - padX - barW - i * (barW + gap);

    ctx.strokeStyle = i % 2 === 0 ? accent : secondary;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';

    // Top-Left (hanging down)
    ctx.fillRect(xLeft, 0, barW, barH);
    ctx.strokeRect(xLeft, 0, barW, barH);

    // Top-Right (hanging down)
    ctx.fillRect(xRight, 0, barW, barH);
    ctx.strokeRect(xRight, 0, barW, barH);

    // Bottom-Left (rising up)
    ctx.fillRect(xLeft, h - barH, barW, barH);
    ctx.strokeRect(xLeft, h - barH, barW, barH);

    // Bottom-Right (rising up)
    ctx.fillRect(xRight, h - barH, barW, barH);
    ctx.strokeRect(xRight, h - barH, barW, barH);
  }
}

function formatHotkeyLabel(accel) {
  if (!accel) return 'Unbound';
  return accel
    .replace(/CommandOrControl/g, 'Ctrl')
    .replace(/MediaPlayPause/g, '⏯ Play/Pause')
    .replace(/MediaNextTrack/g, '⏭ Next')
    .replace(/MediaPreviousTrack/g, '⏮ Prev')
    .replace(/\+/g, ' + ');
}

function updateSettingsSolidBg() {
  const mainPanel = document.querySelector('.panel[data-panel="main"]');
  if (!mainPanel) return;
  const solid = state.activeView === 'settings' && state.settings?.general?.solidSettingsBg !== false;
  mainPanel.classList.toggle('settings-solid', solid);
}

function switchView(target) {
  const mainScroll = document.querySelector('.main-scroll');
  if (mainScroll) {
    if (state.activeView === 'playlists' && state.activePlaylistId) {
      state.playlistScrollMap.set(state.activePlaylistId, mainScroll.scrollTop);
    } else if (state.activeView === 'songs') {
      state.songsScrollTop = mainScroll.scrollTop;
    }
  }

  if (target !== 'lyrics' && state.activeView !== 'lyrics') {
    state.prevViewBeforeLyrics = target;
  }
  state.activeView = target;
  document.querySelectorAll('.nav-item').forEach((b) => {
    const isMatch = b.dataset.view === target && (target !== 'playlists' || b.dataset.plShortcut === state.activePlaylistId);
    b.classList.toggle('active', isMatch);
  });
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${target}`);
  });
  const npStage = document.getElementById('np-stage');
  const npFsBtn = document.getElementById('btn-np-fullscreen');
  if (npStage && npFsBtn) {
    npFsBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else npStage.requestFullscreen();
    };
    const wakeNpControls = () => {
      npStage.classList.remove('np-idle');
      if (npIdleTimer) clearTimeout(npIdleTimer);
      npIdleTimer = setTimeout(() => {
        if (state.activeView === 'now-playing') {
          npStage.classList.add('np-idle');
        }
      }, 2500);
    };
    npStage.onmousemove = wakeNpControls;
    npStage.onmousedown = wakeNpControls;
    npStage.ontouchstart = wakeNpControls;
    wakeNpControls();
  }

  const npShaderSel = document.getElementById('np-shader-select');
  const npBgCanvas = document.getElementById('np-bg-canvas');
  const npShaderPanel = document.getElementById('np-shader-panel');
  const npShaderCfgBtn = document.getElementById('btn-np-shader-cfg');
  if (npBgCanvas && !fractalBg) {
    fractalBg = new FractalBgRenderer(npBgCanvas);
  }
  if (npShaderSel && fractalBg) {
    npShaderSel.innerHTML = NP_FRACTAL_SHADERS.map((s) => `<option value="${escapeHtmlAttr(s.id)}">${escapeHtmlAttr(s.name)}</option>`).join('');
    npShaderSel.value = fractalBg.config.mode;
    npShaderSel.onchange = () => {
      fractalBg.updateConfig({ mode: npShaderSel.value });
      if (typeof window.__syncNpShaderPanel === 'function') window.__syncNpShaderPanel();
    };
  }
  if (npShaderCfgBtn && npShaderPanel && fractalBg) {
    const syncShaderPanel = () => {
      const c = fractalBg.config;
      const rEl = document.getElementById('np-sh-react');
      const sEl = document.getElementById('np-sh-speed');
      const scEl = document.getElementById('np-sh-scale');
      const bEl = document.getElementById('np-sh-bright');
      const colSrcEl = document.getElementById('np-sh-col-source');
      const appFracEl = document.getElementById('np-sh-apply-fractals');
      const appBarsEl = document.getElementById('np-sh-apply-bars');
      const c1El = document.getElementById('np-sh-col1');
      const c2El = document.getElementById('np-sh-col2');
      const customWrap = document.getElementById('np-sh-custom-colors');

      rEl.value = c.reactivity;
      document.getElementById('np-sh-react-val').textContent = `${Number(c.reactivity).toFixed(1)}x`;
      sEl.value = c.speed;
      document.getElementById('np-sh-speed-val').textContent = `${Number(c.speed).toFixed(1)}x`;
      scEl.value = c.scale;
      document.getElementById('np-sh-scale-val').textContent = `${Number(c.scale).toFixed(1)}x`;
      bEl.value = c.brightness;
      document.getElementById('np-sh-bright-val').textContent = `${Math.round(c.brightness * 100)}%`;
      const src = c.colorSource || 'album';
      colSrcEl.value = src;
      appFracEl.checked = c.colorFractals !== false;
      appBarsEl.checked = c.colorBars !== false;
      c1El.value = c.color1 || '#ff2a2a';
      c2El.value = c.color2 || '#3b82f6';
      customWrap.style.display = src === 'custom' ? 'flex' : 'none';
    };
    window.__syncNpShaderPanel = syncShaderPanel;

    npShaderCfgBtn.onclick = (e) => {
      e.stopPropagation();
      syncShaderPanel();
      npShaderPanel.classList.toggle('hidden');
    };
    npShaderPanel.onclick = (e) => e.stopPropagation();
    npShaderPanel.onmousemove = () => {
      if (npIdleTimer) clearTimeout(npIdleTimer);
      npStage?.classList.remove('np-idle');
    };

    document.getElementById('np-sh-react').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-react-val').textContent = `${v.toFixed(1)}x`;
      fractalBg.updateConfig({ reactivity: v });
    };
    document.getElementById('np-sh-speed').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-speed-val').textContent = `${v.toFixed(1)}x`;
      fractalBg.updateConfig({ speed: v });
    };
    document.getElementById('np-sh-scale').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-scale-val').textContent = `${v.toFixed(1)}x`;
      fractalBg.updateConfig({ scale: v });
    };
    document.getElementById('np-sh-bright').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-bright-val').textContent = `${Math.round(v * 100)}%`;
      fractalBg.updateConfig({ brightness: v });
    };
    document.getElementById('np-sh-col-source').onchange = (e) => {
      fractalBg.updateConfig({ colorSource: e.target.value });
      syncShaderPanel();
    };
    document.getElementById('np-sh-apply-fractals').onchange = (e) => {
      fractalBg.updateConfig({ colorFractals: e.target.checked });
    };
    document.getElementById('np-sh-apply-bars').onchange = (e) => {
      fractalBg.updateConfig({ colorBars: e.target.checked });
    };
    document.getElementById('np-sh-col1').oninput = (e) => {
      fractalBg.updateConfig({ color1: e.target.value, colorSource: 'custom' });
      syncShaderPanel();
    };
    document.getElementById('np-sh-col2').oninput = (e) => {
      fractalBg.updateConfig({ color2: e.target.value, colorSource: 'custom' });
      syncShaderPanel();
    };
    document.getElementById('btn-np-shader-reset').onclick = () => {
      fractalBg.resetConfig();
      npShaderSel.value = fractalBg.config.mode;
      syncShaderPanel();
    };
    syncShaderPanel();
  }

  const lyricsBtn = document.getElementById('btn-toggle-lyrics');
  if (lyricsBtn) lyricsBtn.classList.toggle('active', target === 'lyrics');
  updateSettingsSolidBg();

  // Release heavy GPU/canvas/timer resources when leaving inactive views
  if (target !== 'now-playing') {
    fractalBg?.release();
    const npCanvas = document.getElementById('np-canvas');
    if (npCanvas) {
      npCanvas.width = 0;
      npCanvas.height = 0;
    }
    if (npIdleTimer) {
      clearTimeout(npIdleTimer);
      npIdleTimer = null;
    }
  }
  if (target !== 'visualizer') {
    visualizer?.release();
  }
  if (target !== 'playlists' && playlistSlideshowTimer) {
    clearInterval(playlistSlideshowTimer);
    playlistSlideshowTimer = null;
  }
  if (target !== 'playlists') {
    const plTracks = document.getElementById('playlist-tracks');
    if (plTracks) plTracks.innerHTML = '';
  }
  if (target !== 'songs') {
    const songsList = document.getElementById('songs-list');
    if (songsList) songsList.innerHTML = '';
  }

  if (target === 'home') renderHome();
  if (target === 'visualizer') visualizer.resize();
  if (target === 'playlists') renderPlaylistView();
  if (target === 'queue') renderQueueView();
  if (target === 'autoplay') renderAutoPlayView();
  if (target === 'stats') renderStatsView();
  if (target === 'songs') {
    renderSongs();
    if (mainScroll) requestAnimationFrame(() => { mainScroll.scrollTop = state.songsScrollTop || 0; });
  }
  renderSidebarPlaylists();
}

function bindWindowControls() {
  document.getElementById('btn-min').onclick = () => window.gobifyAPI.window.minimize();
  document.getElementById('btn-max').onclick = () => window.gobifyAPI.window.maximize();
  document.getElementById('btn-close').onclick = () => window.gobifyAPI.window.close();
  const creditBtn = document.getElementById('btn-yaki-credit');
  if (creditBtn) {
    if (localStorage.getItem('gobify-hide-credit') === '1') {
      creditBtn.style.display = 'none';
    }
    creditBtn.onclick = () => {
      creditBtn.style.display = 'none';
      localStorage.setItem('gobify-hide-credit', '1');
    };
  }

  // G2 Badge Easter Egg Sequence (1 -> 4 -> 3 -> 2x3 -> 5 blackout, with fullscreen fractal takeover)
  const badgeBtn = document.querySelector('.brand-badge');
  const eeOverlay = document.getElementById('easter-egg-overlay');
  const eeCanvas = document.getElementById('easter-egg-canvas');
  const eeBlackout = document.getElementById('easter-egg-blackout');
  if (badgeBtn) {
    let eeTimers = [];
    let eeAudios = [];
    let eeActive = false;
    let eeRaf = 0;
    let eeTargetRed = 0;
    let eeCurrentRed = 0;
    let eeGl = null;
    let eeProg = null;
    let eeBuf = null;
    let eeStartMs = 0;

    const EE_VERT = `#version 300 es
    in vec2 a_pos;
    void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

    const EE_FRAG = `#version 300 es
    precision highp float;
    out vec4 fragColor;
    uniform vec2 u_res;
    uniform float u_time;
    uniform float u_red;
    uniform float u_fade;

    #define TAU 6.28318530718
    #define FDIST 1.0
    #define EPS 1e-3
    #define MAXDEPTH 10000.0
    #define LIGHTDIR normalize(vec3(3.0, 2.0, 4.0))
    #define RADIUS 7.0
    #define SPACING 5.0
    #define PERIOD 50.0

    uint pcg(uint v) {
      uint state = v * 747796405u + 2891336453u;
      uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
      return (word >> 22u) ^ word;
    }
    float noise(uint v) { return float(pcg(v)) * (1.0 / 4294967295.0); }
    vec3 Tonemap_custom(vec3 x) { return x / (x + 0.255) * 1.219; }

    struct Hit { float t; uint mat; vec3 n; };

    float circIntersect(vec2 oc, vec2 rd, float ra) {
      float l = dot(rd, rd);
      float b = dot(oc, rd);
      float c = dot(oc, oc) - ra * ra;
      float h = b * b - c * l;
      if (h < 0.0) return -1.0;
      return (-b + sqrt(h)) / max(l, 1e-6);
    }
    float insideCirc(vec2 oc, float ra) { return step(dot(oc, oc), ra * ra); }

    float boxIntersection(vec3 ro, vec3 rd, vec3 boxSize, out vec3 outNormal) {
      vec3 m = 1.0 / rd;
      vec3 n = m * ro;
      vec3 k = abs(m) * boxSize;
      vec3 t1 = -n - k;
      vec3 t2 = -n + k;
      float tN = max(max(t1.x, t1.y), t1.z);
      float tF = min(min(t2.x, t2.y), t2.z);
      if (tN > tF || tF < 0.0 || tN > 0.0) return -1.0;
      outNormal = step(t2, vec3(tF)) * -sign(rd);
      return tF;
    }

    float intersectGround(vec3 ro, vec3 rd) { return (-3.0 - ro.z) / rd.z; }

    float intersectDualPlanes(vec3 ro, vec3 rd, float w, out vec3 outNormal) {
      float m = 1.0 / rd.x;
      float n = m * ro.x;
      float k = abs(m) * w;
      float tN = -n - k;
      float tF = -n + k;
      if (tF < 0.0 || tN > 0.0) return -1.0;
      outNormal = vec3(1.0, 0.0, 0.0) * -sign(rd.x);
      return tF;
    }

    Hit trace(vec3 ro, vec3 rd) {
      Hit h;
      h.mat = 0u;
      h.t = 0.0;
      h.n = vec3(0.0, 0.0, 1.0);
      vec3 ro2 = ro;
      vec3 ro2m = ro;
      ro2m.x = mod(ro2m.x, 0.5 * PERIOD);
      vec3 pn;
      float bt = intersectDualPlanes(ro2m - vec3(20.0, 0.0, 0.0), rd, SPACING, pn);
      if (bt > 0.0 && insideCirc(ro.yz + rd.yz * bt, RADIUS) < 0.5) {
        h.n = pn;
        h.t = bt;
        h.mat = 2u;
        ro2 += rd * h.t;
      }
      float ct = circIntersect(ro.yz, rd.yz, RADIUS);
      if (ct > 0.0 && h.mat == 0u) {
        h.mat = 2u;
        h.t = ct;
        ro2 += rd * h.t;
        h.n = vec3(0.0, -normalize(ro2.yz));
        vec3 ro2m2 = ro2;
        ro2m2.x = mod(ro2m2.x, PERIOD);
        if (ro2m2.z > 0.0) {
          vec3 bn;
          float bbt = boxIntersection(ro2m2 - vec3(7.0, 0.0, 0.0), rd, vec3(4.0, 4.0, 100.0), bn);
          if (bbt > 0.0) {
            vec3 roHit = ro + rd * (h.t + bbt);
            if (length(roHit.yz) > RADIUS + 0.5) {
              h.t = MAXDEPTH;
              h.mat = 0u;
            } else {
              h.t += bbt;
              h.n = bn;
            }
          }
        }
      }
      ro2m = ro2;
      ro2m.x = mod(ro2m.x, 0.5 * PERIOD);
      bt = intersectDualPlanes(ro2m - vec3(20.0, 0.0, 0.0), rd, SPACING, pn);
      if (bt > 0.0) {
        h.n = pn;
        h.t += bt;
        h.mat = 2u;
      }
      float tg = intersectGround(ro, rd);
      if (tg > 0.0 && tg < h.t && h.mat != 0u) {
        h.n = vec3(0.0, 0.0, 1.0);
        h.t = tg;
        h.mat = 1u;
        return h;
      }
      if (h.mat == 0u) h.t = MAXDEPTH;
      return h;
    }

    vec3 light_important(vec3 rd) {
      return 3.2 * vec3(1.0, 0.96, 0.9) * vec3(smoothstep(cos(0.08), cos(0.045), dot(rd, LIGHTDIR)));
    }

    vec3 light_ambient(vec3 rd) {
      vec3 fogcol = vec3(0.5, 0.6, 0.7);
      vec3 skycol = mix(0.5 * mix(fogcol, vec3(0.0, 0.6, 0.9), smoothstep(-0.2, 0.5, rd.z)), vec3(0.01, 0.1, 1.0), clamp(rd.z * rd.z, 0.0, 1.0));
      skycol += 0.2 * pow(clamp(dot(rd, LIGHTDIR), 0.0, 1.0), 50.0);
      return skycol;
    }

    vec3 carpet(vec2 ro) {
      vec2 f = fract(ro);
      float nois = noise(uint(dot(vec2(1.0, 100.0), floor(ro + 1000.0))));
      if (nois < 0.5) f.x = 1.0 - f.x;
      vec2 fu = 1.0 - f;
      float l = abs(min(length(f), length(fu)) - 0.5);
      l = abs(l - 0.2);
      return mix(vec3(0.3, 0.05, 0.2), vec3(1.0, 0.2, 0.4), min(step(0.15, l), step(1.0, abs(abs(ro.y) - RADIUS + 1.0))));
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / u_res;
      uv -= 0.5;
      uv.x *= u_res.x / u_res.y;

      vec3 eye = vec3(u_time * 4.0 + 25.0, 0.0, 0.0);
      vec3 target = vec3(eye.x + 10.0, 4.0 * sin(u_time * 0.2), 2.0 * cos(u_time * 0.2));
      vec3 w = normalize(target - eye);
      vec3 u = normalize(cross(w, vec3(0.0, 0.0, 1.0)));
      vec3 v = cross(u, w);
      vec3 rd = normalize(u * uv.x + v * uv.y + w * FDIST);

      Hit h = trace(eye, rd);
      vec3 col = vec3(0.0);
      if (h.mat == 0u) {
        col = light_important(rd) * 0.22 + light_ambient(rd) * 0.14;
      } else {
        vec3 hitPos = eye + rd * h.t;
        vec3 albedo = vec3(0.0);
        vec3 emission = vec3(0.0);
        if (h.mat == 1u) {
          albedo = carpet(hitPos.xy);
        } else {
          float stripe = step(abs(abs(abs(hitPos.z) - 2.0) - 0.25), 0.1);
          float vertstripe = step(abs(hitPos.z - 80.0), 30.0);
          float thickstripe = step(abs(hitPos.z), 0.9);
          float pz = abs(hitPos.z * 2.0 + 5.5);
          float smoothstripe = smoothstep(0.5, 0.49, pz);
          float smoothstripe2 = smoothstep(0.4, 0.0, pz);
          albedo = mix(mix(vec3(0.8), vec3(0.0, 1.0, 0.5), stripe), vec3(0.0, 0.7, 1.0), 0.5 * thickstripe);
          emission += vertstripe * vec3(0.15, 0.02, 0.02);
          float bandDist = abs(mod(hitPos.x - 7.5, PERIOD) - 0.5 * PERIOD);
          float band = smoothstep(7.4, 7.39, bandDist);
          emission += 0.55 * band * (smoothstripe * vec3(0.06, 0.06, 0.35) + smoothstripe2 * vec3(0.22, 0.28, 0.4));
          // Faint eerie wall/floor strip bloom
          float stripGlow = exp(-abs(hitPos.z + 2.75) * 2.4) * exp(-bandDist * 0.12);
          emission += stripGlow * vec3(0.07, 0.09, 0.2);
        }

        // Very faint floor edge bounce
        if (h.mat == 1u) {
          float floorEdge = exp(-abs(abs(hitPos.y) - (RADIUS - 0.6)) * 1.6);
          emission += floorEdge * vec3(0.05, 0.07, 0.16);
        }

        Hit sh = trace(hitPos + h.n * 0.02, LIGHTDIR);
        float sunVis = sh.mat == 0u ? 1.0 : 0.0;
        float ndotl = max(0.0, dot(h.n, LIGHTDIR));
        vec3 direct = vec3(1.1, 0.95, 0.9) * ndotl * sunVis * 0.42;
        vec3 amb = light_ambient(h.n) * 0.008;
        float distFog = exp(-0.055 * h.t);
        col = (emission + albedo * (direct + amb)) * distFog;
      }

      col = Tonemap_custom(col);
      vec3 redTint = vec3(col.r * 1.45 + dot(col, vec3(0.38)), col.g * 0.05, col.b * 0.05);
      col = mix(col, redTint, clamp(u_red, 0.0, 1.0));

      // Heavy creeping side-fog vignette + slow fade-in from black
      float mist = 0.85 + 0.15 * sin(uv.x * 5.5 + u_time * 0.7) * cos(uv.y * 4.5 - u_time * 0.5);
      float vig = pow(smoothstep(0.92, 0.06, length(uv * vec2(1.28, 1.08))), 1.8);
      col *= vig * mist * 0.58 * clamp(u_fade, 0.0, 1.0);
      fragColor = vec4(col, 1.0);
    }`;

    const releaseEeGl = () => {
      cancelAnimationFrame(eeRaf);
      eeRaf = 0;
      if (eeGl) {
        if (eeProg) eeGl.deleteProgram(eeProg);
        if (eeBuf) eeGl.deleteBuffer(eeBuf);
      }
      eeProg = null;
      eeBuf = null;
      eeGl = null;
      if (eeCanvas) {
        eeCanvas.width = 0;
        eeCanvas.height = 0;
      }
    };

    const startEeFractal = () => {
      if (!eeCanvas) return;
      const gl = eeCanvas.getContext('webgl2', { alpha: false, antialias: false });
      if (!gl) return;
      eeGl = gl;
      const comp = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      const vs = comp(gl.VERTEX_SHADER, EE_VERT);
      const fs = comp(gl.FRAGMENT_SHADER, EE_FRAG);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      eeProg = prog;

      eeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, eeBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

      const aPos = gl.getAttribLocation(prog, 'a_pos');
      const uRes = gl.getUniformLocation(prog, 'u_res');
      const uTime = gl.getUniformLocation(prog, 'u_time');
      const uRed = gl.getUniformLocation(prog, 'u_red');
      const uFade = gl.getUniformLocation(prog, 'u_fade');
      eeStartMs = performance.now();

      const tick = () => {
        if (!eeActive || !eeGl) return;
        const w = Math.max(160, Math.floor(window.innerWidth * 0.65));
        const h = Math.max(120, Math.floor(window.innerHeight * 0.65));
        if (eeCanvas.width !== w || eeCanvas.height !== h) {
          eeCanvas.width = w;
          eeCanvas.height = h;
        }
        eeCurrentRed += (eeTargetRed - eeCurrentRed) * 0.04;
        const elapsed = (performance.now() - eeStartMs) * 0.001;
        const fade = Math.min(1.0, elapsed / 5.5);
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, eeBuf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(uRes, w, h);
        gl.uniform1f(uTime, elapsed);
        gl.uniform1f(uRed, eeCurrentRed);
        gl.uniform1f(uFade, fade);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        eeRaf = requestAnimationFrame(tick);
      };
      eeRaf = requestAnimationFrame(tick);
    };

    const stopEasterEgg = () => {
      eeTimers.forEach(clearTimeout);
      eeTimers = [];
      eeAudios.forEach((a) => {
        try {
          a.pause();
          a.currentTime = 0;
        } catch {
          // ignore
        }
      });
      eeAudios = [];
      eeActive = false;
      eeTargetRed = 0;
      document.body.classList.remove('easter-running');
      badgeBtn.classList.remove('easter-active');
      eeOverlay?.classList.remove('active');
      eeBlackout?.classList.remove('active');
      setTimeout(() => {
        if (!eeActive) releaseEeGl();
      }, 4000);
    };

    const spawnClip = (num) => {
      const a = new Audio(`../../assets/${num}.mp3`);
      a.volume = Math.max(0.25, Math.min(1, state.settings?.audio?.volume ?? 0.85));
      eeAudios.push(a);
      a.play().catch(() => { });
      return a;
    };

    badgeBtn.onclick = () => {
      if (eeActive) {
        stopEasterEgg();
        return;
      }
      eeActive = true;
      eeTargetRed = 0;
      eeCurrentRed = 0;
      document.body.classList.add('easter-running');
      badgeBtn.classList.add('easter-active');
      eeBlackout?.classList.remove('active');
      startEeFractal();
      requestAnimationFrame(() => eeOverlay?.classList.add('active'));

      const mainClip = spawnClip(1);
      mainClip.onended = () => {
        if (!eeActive) return;
      };

      // Play 4 partway through 1, then 3, then 2 three times (turning fractal deeper red each time), then 5 (blackout) -> fade back to normal
      eeTimers.push(setTimeout(() => { if (eeActive) spawnClip(4); }, 14000));
      eeTimers.push(setTimeout(() => { if (eeActive) spawnClip(3); }, 17500));
      eeTimers.push(setTimeout(() => { if (eeActive) { eeTargetRed = 0.35; spawnClip(2); } }, 21500));
      eeTimers.push(setTimeout(() => { if (eeActive) { eeTargetRed = 0.70; spawnClip(2); } }, 25500));
      eeTimers.push(setTimeout(() => { if (eeActive) { eeTargetRed = 1.00; spawnClip(2); } }, 29500));
      eeTimers.push(setTimeout(() => {
        if (!eeActive) return;
        eeBlackout?.classList.add('active');
        const endClip = spawnClip(5);
        endClip.onended = () => stopEasterEgg();
      }, 33600));
    };
  }
}

function bindNavigation() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.plShortcut) {
        state.activePlaylistId = btn.dataset.plShortcut;
      }
      switchView(btn.dataset.view);
    });
  });

  document.getElementById('btn-open-queue').onclick = () => {
    switchView(state.activeView === 'queue' ? 'home' : 'queue');
  };
  document.getElementById('btn-clear-queue').onclick = () => {
    queue.clearUpNext();
    renderQueueView();
  };

  const npStage = document.getElementById('np-stage');
  const npFsBtn = document.getElementById('btn-np-fullscreen');
  if (npStage && npFsBtn) {
    npFsBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else npStage.requestFullscreen();
    };
    const wakeNpControls = () => {
      npStage.classList.remove('np-idle');
      if (npIdleTimer) clearTimeout(npIdleTimer);
      npIdleTimer = setTimeout(() => {
        if (state.activeView === 'now-playing') {
          npStage.classList.add('np-idle');
        }
      }, 2500);
    };
    npStage.onmousemove = wakeNpControls;
    npStage.onmousedown = wakeNpControls;
    npStage.ontouchstart = wakeNpControls;
    wakeNpControls();
  }

  const npShaderSel = document.getElementById('np-shader-select');
  const npBgCanvas = document.getElementById('np-bg-canvas');
  const npShaderPanel = document.getElementById('np-shader-panel');
  const npShaderCfgBtn = document.getElementById('btn-np-shader-cfg');
  if (npBgCanvas && !fractalBg) {
    fractalBg = new FractalBgRenderer(npBgCanvas);
  }
  if (npShaderSel && fractalBg) {
    npShaderSel.innerHTML = NP_FRACTAL_SHADERS.map((s) => `<option value="${escapeHtmlAttr(s.id)}">${escapeHtmlAttr(s.name)}</option>`).join('');
    npShaderSel.value = fractalBg.config.mode;
    npShaderSel.onchange = () => {
      fractalBg.updateConfig({ mode: npShaderSel.value });
      if (typeof window.__syncNpShaderPanel === 'function') window.__syncNpShaderPanel();
    };
  }
  if (npShaderCfgBtn && npShaderPanel && fractalBg) {
    const syncShaderPanel = () => {
      const c = fractalBg.config;
      const rEl = document.getElementById('np-sh-react');
      const sEl = document.getElementById('np-sh-speed');
      const scEl = document.getElementById('np-sh-scale');
      const bEl = document.getElementById('np-sh-bright');
      const colSrcEl = document.getElementById('np-sh-col-source');
      const appFracEl = document.getElementById('np-sh-apply-fractals');
      const appBarsEl = document.getElementById('np-sh-apply-bars');
      const c1El = document.getElementById('np-sh-col1');
      const c2El = document.getElementById('np-sh-col2');
      const customWrap = document.getElementById('np-sh-custom-colors');

      rEl.value = c.reactivity;
      document.getElementById('np-sh-react-val').textContent = `${Number(c.reactivity).toFixed(1)}x`;
      sEl.value = c.speed;
      document.getElementById('np-sh-speed-val').textContent = `${Number(c.speed).toFixed(1)}x`;
      scEl.value = c.scale;
      document.getElementById('np-sh-scale-val').textContent = `${Number(c.scale).toFixed(1)}x`;
      bEl.value = c.brightness;
      document.getElementById('np-sh-bright-val').textContent = `${Math.round(c.brightness * 100)}%`;
      const src = c.colorSource || 'album';
      colSrcEl.value = src;
      appFracEl.checked = c.colorFractals !== false;
      appBarsEl.checked = c.colorBars !== false;
      c1El.value = c.color1 || '#ff2a2a';
      c2El.value = c.color2 || '#3b82f6';
      customWrap.style.display = src === 'custom' ? 'flex' : 'none';
    };
    window.__syncNpShaderPanel = syncShaderPanel;

    npShaderCfgBtn.onclick = (e) => {
      e.stopPropagation();
      syncShaderPanel();
      npShaderPanel.classList.toggle('hidden');
    };
    npShaderPanel.onclick = (e) => e.stopPropagation();
    npShaderPanel.onmousemove = () => {
      if (npIdleTimer) clearTimeout(npIdleTimer);
      npStage?.classList.remove('np-idle');
    };

    document.getElementById('np-sh-react').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-react-val').textContent = `${v.toFixed(1)}x`;
      fractalBg.updateConfig({ reactivity: v });
    };
    document.getElementById('np-sh-speed').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-speed-val').textContent = `${v.toFixed(1)}x`;
      fractalBg.updateConfig({ speed: v });
    };
    document.getElementById('np-sh-scale').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-scale-val').textContent = `${v.toFixed(1)}x`;
      fractalBg.updateConfig({ scale: v });
    };
    document.getElementById('np-sh-bright').oninput = (e) => {
      const v = parseFloat(e.target.value);
      document.getElementById('np-sh-bright-val').textContent = `${Math.round(v * 100)}%`;
      fractalBg.updateConfig({ brightness: v });
    };
    document.getElementById('np-sh-col-source').onchange = (e) => {
      fractalBg.updateConfig({ colorSource: e.target.value });
      syncShaderPanel();
    };
    document.getElementById('np-sh-apply-fractals').onchange = (e) => {
      fractalBg.updateConfig({ colorFractals: e.target.checked });
    };
    document.getElementById('np-sh-apply-bars').onchange = (e) => {
      fractalBg.updateConfig({ colorBars: e.target.checked });
    };
    document.getElementById('np-sh-col1').oninput = (e) => {
      fractalBg.updateConfig({ color1: e.target.value, colorSource: 'custom' });
      syncShaderPanel();
    };
    document.getElementById('np-sh-col2').oninput = (e) => {
      fractalBg.updateConfig({ color2: e.target.value, colorSource: 'custom' });
      syncShaderPanel();
    };
    document.getElementById('btn-np-shader-reset').onclick = () => {
      fractalBg.resetConfig();
      npShaderSel.value = fractalBg.config.mode;
      syncShaderPanel();
    };
    syncShaderPanel();
  }

  const lyricsBtn = document.getElementById('btn-toggle-lyrics');
  const toggleLyrics = () => {
    if (state.activeView === 'lyrics') {
      switchView(state.prevViewBeforeLyrics || 'home');
    } else {
      state.prevViewBeforeLyrics = state.activeView;
      switchView('lyrics');
    }
  };
  lyricsBtn.onclick = toggleLyrics;
  document.getElementById('btn-close-lyrics').onclick = () => {
    switchView(state.prevViewBeforeLyrics || 'home');
  };

  // Lyrics Refine & Offset controls
  const refineBox = document.getElementById('lyrics-refine-box');
  const refineInput = document.getElementById('lyrics-refine-input');
  const candidatesEl = document.getElementById('lyrics-candidates');

  document.getElementById('btn-lyrics-refine').onclick = () => {
    const visible = refineBox.style.display !== 'none';
    refineBox.style.display = visible ? 'none' : 'block';
    if (!visible && queue.currentTrack) {
      const t = queue.currentTrack;
      refineInput.value = `${t.artist !== 'Unknown Artist' ? t.artist : ''} ${t.title}`.trim();
      refineInput.focus();
    }
  };

  const runLyricsSearch = async () => {
    const q = refineInput.value.trim();
    if (!q) return;
    candidatesEl.innerHTML = `<div style="font-size:11px;color:var(--text-muted);">Searching LRCLIB...</div>`;
    const list = await window.gobifyAPI.library.searchLyrics(q);
    if (list.length === 0) {
      candidatesEl.innerHTML = `<div style="font-size:11px;color:var(--text-muted);">No matches found.</div>`;
      return;
    }
    candidatesEl.innerHTML = list
      .map(
        (item, idx) => `
      <button class="sidebar-pl-item" data-cand-idx="${idx}" style="justify-content:space-between;padding:5px 8px;">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtmlAttr(item.artist)} - ${escapeHtmlAttr(item.title)}</span>
        <span style="font-family:var(--font-mono);font-size:9px;color:var(--accent);">${item.syncedLyrics ? 'SYNCED' : 'PLAIN'}</span>
      </button>`
      )
      .join('');

    candidatesEl.querySelectorAll('[data-cand-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const entry = list[parseInt(btn.dataset.candIdx, 10)];
        if (!entry || !queue.currentTrack) return;
        const saved = await window.gobifyAPI.library.saveLyrics(queue.currentTrack.id, entry);
        lyricsEngine.loadResult(saved);
        document.getElementById('lyrics-source-label').textContent = '// REFINED';
        refineBox.style.display = 'none';
      };
    });
  };

  document.getElementById('btn-lyrics-search-go').onclick = runLyricsSearch;
  refineInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runLyricsSearch();
  });

  document.getElementById('btn-lyrics-offset-minus').onclick = () => {
    const off = lyricsEngine.setOffset(-0.5);
    document.getElementById('lyrics-source-label').textContent = `// SYNC ${off >= 0 ? '+' : ''}${off}s`;
  };
  document.getElementById('btn-lyrics-offset-plus').onclick = () => {
    const off = lyricsEngine.setOffset(0.5);
    document.getElementById('lyrics-source-label').textContent = `// SYNC ${off >= 0 ? '+' : ''}${off}s`;
  };

  const autoScrollBtn = document.getElementById('btn-lyrics-autoscroll');
  autoScrollBtn.onclick = () => {
    const next = lyricsEngine.setAutoScroll(!lyricsEngine.autoScroll);
    autoScrollBtn.textContent = `Auto-Scroll: ${next ? 'ON' : 'OFF'}`;
    autoScrollBtn.classList.toggle('btn-primary', next);
  };

  const mainScroll = document.querySelector('.main-scroll');
  const lyricsToolbar = document.getElementById('lyrics-toolbar');
  let lastScrollTop = 0;
  if (mainScroll && lyricsToolbar) {
    mainScroll.addEventListener('scroll', () => {
      if (state.activeView !== 'lyrics') return;
      const st = mainScroll.scrollTop;
      if (st < 30 || st < lastScrollTop) {
        lyricsToolbar.classList.remove('is-hidden');
      } else if (st > lastScrollTop + 6 && refineBox.style.display === 'none') {
        lyricsToolbar.classList.add('is-hidden');
      }
      lastScrollTop = st;
    }, { passive: true });
  }
}

function bindSettingsTabs() {
  const tabBar = document.querySelector('#view-settings .skin-tabs');
  if (!tabBar) return;
  tabBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-settings-tab]');
    if (!btn) return;
    const target = btn.dataset.settingsTab;
    tabBar.querySelectorAll('[data-settings-tab]').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('#view-settings .settings-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `settings-pane-${target}`);
    });
  });
}

function bindPlayerControls() {
  const playBtn = document.getElementById('btn-play');
  const seekBar = document.getElementById('seek-bar');
  const volBar = document.getElementById('volume-bar');

  volBar.value = state.settings.audio.volume;

  const togglePlay = () => {
    if (!queue.currentTrack && state.tracks.length > 0) {
      queue.setQueue(state.filteredTracks.length ? state.filteredTracks : state.tracks, 0);
      return;
    }
    if (queue.currentTrack && isOnlineTrack(queue.currentTrack) && !audio.activePlayer.src) {
      commitTrackPlayback(queue.currentTrack, { useCrossfade: false });
      return;
    }
    const playing = audio.togglePlayPause();
    document.body.classList.toggle('is-playing', playing);
    window.gobifyAPI.media.setPlaybackState(playing);
    playBtn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    const miniPlay = document.getElementById('mini-play');
    if (miniPlay) miniPlay.textContent = playing ? '⏸' : '▶';
  };

  playBtn.onclick = togglePlay;
  const miniPlayBtn = document.getElementById('mini-play');
  const miniPrevBtn = document.getElementById('mini-prev');
  const miniNextBtn = document.getElementById('mini-next');
  if (miniPlayBtn) miniPlayBtn.onclick = togglePlay;
  if (miniPrevBtn) miniPrevBtn.onclick = () => document.getElementById('btn-prev').click();
  if (miniNextBtn) miniNextBtn.onclick = () => document.getElementById('btn-next').click();

  const ICON_VOL_ON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
  const ICON_VOL_MUTED = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  let prevVolumeBeforeMute = state.settings.audio.volume > 0 ? state.settings.audio.volume : 0.85;
  const muteBtn = document.getElementById('btn-mute');
  const updateMuteUI = (val) => {
    const isMuted = val <= 0.001;
    if (muteBtn) {
      muteBtn.innerHTML = isMuted ? ICON_VOL_MUTED : ICON_VOL_ON;
      muteBtn.classList.toggle('active', isMuted);
      muteBtn.title = isMuted ? 'Muted (Click to Unmute)' : 'Mute';
    }
  };
  updateMuteUI(state.settings.audio.volume);

  if (muteBtn) {
    muteBtn.onclick = async () => {
      const cur = parseFloat(volBar.value) || 0;
      let nextVol = 0;
      if (cur > 0.001) {
        prevVolumeBeforeMute = cur;
        nextVol = 0;
      } else {
        nextVol = prevVolumeBeforeMute > 0.001 ? prevVolumeBeforeMute : 0.85;
      }
      volBar.value = nextVol;
      const miniVol = document.getElementById('mini-vol-bar');
      if (miniVol) miniVol.value = nextVol;
      audio.setVolume(nextVol);
      updateMuteUI(nextVol);
      await window.gobifyAPI.settings.update({ audio: { volume: nextVol } });
    };
  }

  const miniVolBar = document.getElementById('mini-vol-bar');
  if (miniVolBar) {
    miniVolBar.value = state.settings.audio.volume;
    miniVolBar.addEventListener('input', async () => {
      const val = parseFloat(miniVolBar.value);
      if (val > 0.001) prevVolumeBeforeMute = val;
      volBar.value = val;
      audio.setVolume(val);
      updateMuteUI(val);
      await window.gobifyAPI.settings.update({ audio: { volume: val } });
    });
  }
  document.getElementById('btn-next').onclick = () => queue.playNext(false);
  document.getElementById('btn-prev').onclick = () => {
    if (audio.activePlayer.currentTime > 3) audio.seek(0);
    else queue.playPrev();
  };

  const shuffleBtn = document.getElementById('btn-shuffle');
  shuffleBtn.onclick = () => {
    const active = queue.toggleShuffle();
    shuffleBtn.classList.toggle('active', active);
  };

  const repeatBtn = document.getElementById('btn-repeat');
  const updateRepeatBtn = () => {
    repeatBtn.classList.toggle('active', queue.repeat !== 'off');
    repeatBtn.title = `Repeat: ${queue.repeat}`;
  };
  updateRepeatBtn();
  repeatBtn.onclick = () => {
    queue.cycleRepeat();
    updateRepeatBtn();
  };

  seekBar.addEventListener('input', () => {
    state.isSeeking = true;
    const dur = (Number.isFinite(audio.activePlayer.duration) && audio.activePlayer.duration > 0)
      ? audio.activePlayer.duration
      : (queue.currentTrack?.duration || 0);
    document.getElementById('time-current').textContent = formatTime((seekBar.value / 100) * dur);
  });

  seekBar.addEventListener('change', () => {
    const dur = (Number.isFinite(audio.activePlayer.duration) && audio.activePlayer.duration > 0)
      ? audio.activePlayer.duration
      : (queue.currentTrack?.duration || 0);
    audio.seek((seekBar.value / 100) * dur);
    state.isSeeking = false;
  });

  volBar.addEventListener('input', async () => {
    const val = parseFloat(volBar.value);
    if (val > 0.001) prevVolumeBeforeMute = val;
    const miniVol = document.getElementById('mini-vol-bar');
    if (miniVol) miniVol.value = val;
    audio.setVolume(val);
    updateMuteUI(val);
    await window.gobifyAPI.settings.update({ audio: { volume: val } });
  });

  audio.onTimeUpdate = (cur, dur) => {
    if (!state.isSeeking && dur > 0) {
      seekBar.value = (cur / dur) * 100;
      document.getElementById('time-current').textContent = formatTime(cur);
      document.getElementById('time-total').textContent = formatTime(dur);
    }
    if (state.activeView === 'queue') updateQueueRemainingLabel(cur, dur);
    lyricsEngine.sync(cur);

    // Live lyric preview + 20s "Next Playing" pill on Now Playing stage
    const npLyric = document.getElementById('np-lyric-preview');
    if (npLyric && lyricsEngine.isSynced && lyricsEngine.activeIdx >= 0) {
      npLyric.textContent = lyricsEngine.lines[lyricsEngine.activeIdx]?.text || '';
    }
    const nextPill = document.getElementById('np-next-pill');
    if (nextPill) {
      const remaining = dur - cur;
      const nextTrack = queue.queue[queue.index + 1] || (queue.repeat === 'all' ? queue.queue[0] : null);
      if (dur > 25 && remaining > 0.5 && remaining <= 20 && nextTrack && nextTrack.id !== queue.currentTrack?.id) {
        document.getElementById('np-next-title').textContent = nextTrack.title;
        document.getElementById('np-next-artist').textContent = nextTrack.artist;
        document.getElementById('np-next-art').innerHTML = nextTrack.coverUrl ? `<img src="${escapeHtmlAttr(nextTrack.coverUrl)}" />` : ICON_NOTE;
        nextPill.classList.add('visible');
      } else {
        nextPill.classList.remove('visible');
      }
    }
  };

  audio.onNeedPreloadNext = () => {
    const nextTrack = queue.queue[queue.index + 1] || (queue.repeat === 'all' ? queue.queue[0] : null);
    if (nextTrack) audio.preloadNext(nextTrack.streamUrl);
  };
  audio.onNeedNextForCrossfade = () => queue.playNext(true);
  audio.onTrackEnded = () => queue.playNext(false);

  window.gobifyAPI.media.onKey((action) => {
    if (action === 'play-pause') togglePlay();
    else if (action === 'next') queue.playNext(false);
    else if (action === 'prev') queue.playPrev();
    else if (action === 'vol-up') {
      const next = Math.min(1, audio.volume + 0.05);
      audio.setVolume(next);
      volBar.value = next;
    } else if (action === 'vol-down') {
      const next = Math.max(0, audio.volume - 0.05);
      audio.setVolume(next);
      volBar.value = next;
    } else if (action === 'swap-device') {
      swapOutputDevice();
    }
  });

  document.getElementById('player-artist').onclick = () => {
    const t = queue.currentTrack;
    if (t && t.artist && t.artist !== 'Unknown Artist') {
      openArtistView(t.artist);
    }
  };

  const playerNowEl = document.querySelector('.player-now');
  if (playerNowEl) {
    playerNowEl.oncontextmenu = (e) => {
      if (!queue.currentTrack) return;
      e.preventDefault();
      showTrackContextMenu(e.clientX, e.clientY, queue.currentTrack, queue.queue);
    };
  }

  const homeHeroEl = document.getElementById('home-hero');
  if (homeHeroEl) {
    homeHeroEl.oncontextmenu = (e) => {
      if (!queue.currentTrack) return;
      e.preventDefault();
      showTrackContextMenu(e.clientX, e.clientY, queue.currentTrack, queue.queue);
    };
  }
}

function bindShortcuts() {
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.code === 'Space') {
      e.preventDefault();
      document.getElementById('btn-play').click();
    } else if (e.code === 'ArrowRight') {
      audio.seek((audio.activePlayer.currentTime || 0) + 5);
    } else if (e.code === 'ArrowLeft') {
      audio.seek((audio.activePlayer.currentTime || 0) - 5);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      switchView('songs');
      document.getElementById('search-input').focus();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      const activeSection = document.querySelector('.view.active');
      const rows = activeSection ? [...activeSection.querySelectorAll('.song-row[data-track-id]')] : [];
      if (rows.length > 0) {
        e.preventDefault();
        state.selectedTrackIds.clear();
        rows.forEach((r) => {
          state.selectedTrackIds.add(r.dataset.trackId);
          r.classList.add('selected');
        });
      }
    } else if (e.key === 'Escape') {
      if (state.selectedTrackIds.size > 0) {
        state.selectedTrackIds.clear();
        document.querySelectorAll('.song-row.selected').forEach((r) => r.classList.remove('selected'));
      }
    } else if (e.key.toLowerCase() === 'l') {
      document.getElementById('btn-toggle-lyrics').click();
    }
  });
}

async function updateNowPlayingUI(track) {
  document.body.classList.add('is-playing');
  window.gobifyAPI.media.setPlaybackState(true);
  document.getElementById('btn-play').innerHTML = ICON_PAUSE;
  const miniPlay = document.getElementById('mini-play');
  if (miniPlay) miniPlay.textContent = '⏸';
  document.getElementById('player-title').textContent = track.title;
  document.getElementById('player-artist').textContent = track.album ? `${track.artist} • ${track.album}` : track.artist;

  const artEl = document.getElementById('player-art');
  artEl.innerHTML = track.coverUrl ? `<img src="${escapeHtmlAttr(track.coverUrl)}" />` : ICON_NOTE;

  const npVinyl = document.getElementById('np-vinyl');
  const npTitle = document.getElementById('np-title');
  const npSub = document.getElementById('np-sub');
  const npLyric = document.getElementById('np-lyric-preview');
  const nextPill = document.getElementById('np-next-pill');
  if (npVinyl) npVinyl.innerHTML = track.coverUrl ? `<img src="${escapeHtmlAttr(track.coverUrl)}" />` : ICON_NOTE;
  if (npTitle) npTitle.textContent = track.title;
  if (npSub) npSub.textContent = track.album ? `${track.artist} • ${track.album}` : track.artist;
  if (npLyric) npLyric.textContent = '';
  if (nextPill) nextPill.classList.remove('visible');

  const heroArt = document.getElementById('hero-art');
  const heroTitle = document.getElementById('hero-title');
  const heroSub = document.getElementById('hero-sub');
  const heroKicker = document.querySelector('.hero-kicker');
  if (heroArt) heroArt.innerHTML = track.coverUrl ? `<img src="${escapeHtmlAttr(track.coverUrl)}" />` : ICON_NOTE;
  if (heroTitle) heroTitle.textContent = track.title;
  if (heroSub) heroSub.textContent = track.album ? `${track.artist} // ${track.album}` : track.artist;
  if (heroKicker) heroKicker.textContent = 'DECK // ACTIVE';

  const vizArt = document.getElementById('viz-pill-art');
  const vizTitle = document.getElementById('viz-pill-title');
  const vizMeta = document.getElementById('viz-pill-meta');
  if (vizArt) vizArt.innerHTML = track.coverUrl ? `<img src="${escapeHtmlAttr(track.coverUrl)}" />` : ICON_NOTE;
  if (vizTitle) vizTitle.textContent = track.title;
  if (vizMeta) vizMeta.textContent = `${track.artist} · ${state.settings.audio.eqPreset || 'Flat'} EQ`;

  const tipEl = document.getElementById('player-meta-tooltip');
  if (tipEl) {
    const ext = track.filePath
      ? track.filePath.split('.').pop().toUpperCase()
      : (isOnlineTrack(track) ? 'ONLINE STREAM' : 'LOCAL');
    tipEl.innerHTML = `
      <div><b>${escapeHtmlAttr(track.title)}</b></div>
      <div>Artist: <b>${escapeHtmlAttr(track.artist)}</b></div>
      ${track.album ? `<div>Album: ${escapeHtmlAttr(track.album)}${track.year ? ` (${escapeHtmlAttr(track.year)})` : ''}</div>` : ''}
      ${track.genre ? `<div>Genre: ${escapeHtmlAttr(track.genre)}</div>` : ''}
      <div>Format: ${escapeHtmlAttr(ext)} · ${formatTime(track.duration)}</div>
    `;
  }

  themeEngine.setAlbumArt(track.coverUrl || '');
  fractalBg?.setAlbumCover(track.coverUrl || '').then(() => {
    visualizer?.setAlbumColors(fractalBg?.albumColors || null);
  });
  document.querySelectorAll('.song-row[data-track-id]').forEach((row) => {
    row.classList.toggle('playing', row.dataset.trackId === track.id);
  });
  if (state.activeView === 'queue') renderQueueView();
}

async function verifyAndEnrichTrack(track, { forceMissingArt = false } = {}) {
  if (!track || (!forceMissingArt && track.verified) || (track.coverUrl && track.artist !== 'Unknown Artist' && track.genre)) {
    return false;
  }
  const verified = await window.gobifyAPI.itunes.verifyTrack({
    title: track.title,
    artist: track.artist
  });
  if (!verified) return false;

  const overrides = { ...(state.settings.trackOverrides || {}) };
  overrides[track.id] = {
    ...(overrides[track.id] || {}),
    coverUrl: track.coverUrl || verified.artworkUrl,
    artist: track.artist === 'Unknown Artist' ? verified.artist : track.artist,
    album: !track.album ? verified.album : track.album,
    genre: track.genre || verified.genre,
    verified: true
  };
  state.settings = await window.gobifyAPI.settings.update({ trackOverrides: overrides });
  mergeTrackOverrides();
  applyFilterAndSort();

  if (queue.currentTrack?.id === track.id) {
    const updated = state.tracks.find((t) => t.id === track.id);
    if (updated) updateNowPlayingUI(updated);
  }
  return Boolean(verified.artworkUrl);
}

let isScanningArtwork = false;
function updateMissingArtCount() {
  const el = document.getElementById('missing-art-count');
  if (!el) return;
  const missing = state.tracks.filter((t) => !t.coverUrl).length;
  el.textContent = missing === 0
    ? 'All songs have artwork'
    : `${missing} song${missing === 1 ? '' : 's'} missing artwork`;
}

async function scanMissingArtwork({ forceAll = false, buttonEl = null } = {}) {
  if (isScanningArtwork) return;
  const targets = state.tracks.filter((t) => !t.coverUrl && (forceAll || !t.verified));
  updateMissingArtCount();
  if (targets.length === 0) {
    if (buttonEl) buttonEl.textContent = 'All Art Found';
    setTimeout(() => { if (buttonEl) buttonEl.textContent = 'Scan Missing Artwork'; }, 1800);
    return;
  }
  isScanningArtwork = true;
  if (buttonEl) buttonEl.disabled = true;
  let found = 0;
  try {
    for (let i = 0; i < targets.length; i++) {
      const msg = `Scanning ${i + 1}/${targets.length}…`;
      if (buttonEl) buttonEl.textContent = msg;
      const countEl = document.getElementById('missing-art-count');
      if (countEl) countEl.textContent = `Fetching Apple artwork (${i + 1}/${targets.length})…`;
      const ok = await verifyAndEnrichTrack(targets[i], { forceMissingArt: forceAll });
      if (ok) found++;
    }
    renderHome();
    renderSidebarPlaylists();
    if (state.activeView === 'playlists') renderPlaylistView();
    updateMissingArtCount();
    if (buttonEl) buttonEl.textContent = `Found ${found}/${targets.length}`;
  } finally {
    isScanningArtwork = false;
    if (buttonEl) {
      buttonEl.disabled = false;
      setTimeout(() => { buttonEl.textContent = 'Scan Missing Artwork'; }, 2200);
    }
  }
}

let commitSeqId = 0;

async function commitTrackPlayback(track, { useCrossfade = false, crossfadeOverride = null } = {}) {
  const mySeq = ++commitSeqId;
  const spinner = document.getElementById('stream-loading-spinner');
  const online = isOnlineTrack(track);
  if (online && spinner) spinner.classList.remove('hidden');

  const modeLabel = useCrossfade ? `Crossfade ${(crossfadeOverride ?? audio.crossfadeSeconds)}s` : 'Direct';
  window.gobifyAPI.debug?.log('AudioEngine', `Playing: ${track.artist} - ${track.title} (${modeLabel})`);

  try {
    if (online && (!track.streamUrl || track._needsRepair) && state.onlineKeyApi?.resolveTrackStream) {
      const resolved = await state.onlineKeyApi.resolveTrackStream(track);
      if (mySeq !== commitSeqId) return;
      if (resolved?.streamUrl) {
        track.streamUrl = resolved.streamUrl;
        if (resolved.sourceUrl) track.sourceUrl = resolved.sourceUrl;
        track._needsRepair = false;
      } else {
        return;
      }
    }

    if (mySeq !== commitSeqId) return;
    const shouldCrossfade = useCrossfade || (online && audio.activePlayer && !audio.activePlayer.paused && (audio.crossfadeSeconds > 0 || (queue?.skipCrossfadeSeconds ?? 0) > 0));
    const effectiveFade = useCrossfade ? crossfadeOverride : (shouldCrossfade ? (crossfadeOverride ?? queue?.skipCrossfadeSeconds ?? audio.crossfadeSeconds) : null);

    try {
      await audio.playTrack(track.streamUrl, { useCrossfade: shouldCrossfade, crossfadeOverride: effectiveFade });
    } catch (err) {
      if (mySeq !== commitSeqId) return;
      if (online && state.onlineKeyApi?.repairTrack) {
        const repaired = await state.onlineKeyApi.repairTrack(track);
        if (mySeq !== commitSeqId) return;
        if (repaired?.streamUrl) {
          track.streamUrl = repaired.streamUrl;
          if (repaired.sourceUrl) track.sourceUrl = repaired.sourceUrl;
          await audio.playTrack(track.streamUrl, { useCrossfade: shouldCrossfade, crossfadeOverride: effectiveFade });
        } else {
          state.onlineKeyApi.reportBrokenLink?.(track, 'STREAM FAILED');
          throw err;
        }
      } else {
        throw err;
      }
    }
  } finally {
    if (mySeq === commitSeqId && spinner) spinner.classList.add('hidden');
  }
  lyricsEngine.resetOffset();
  const labelEl = document.getElementById('lyrics-source-label');
  if (labelEl) labelEl.textContent = '// FETCHING LYRICS...';

  lyricsEngine.setTrack(track);
  const result = await window.gobifyAPI.library.getLyrics({
    trackId: track.id,
    filePath: track.filePath,
    title: track.title,
    artist: track.artist,
    duration: track.duration,
    embeddedLyrics: track.embeddedLyrics
  });
  lyricsEngine.loadResult(result, track);
  if (labelEl) {
    labelEl.textContent = result
      ? `// ${result.syncedLyrics ? 'SYNCED' : 'PLAIN'} (${String(result.source || 'LOCAL').toUpperCase()})`
      : '// NO LYRICS';
  }

  const recents = [track.id, ...(state.settings.recentIds || []).filter((id) => id !== track.id)].slice(0, 12);
  const playCounts = { ...(state.settings.playCounts || {}), [track.id]: ((state.settings.playCounts || {})[track.id] || 0) + 1 };
  const playHistory = [
    ...(state.settings.playHistory || []),
    { id: track.id, title: track.title, artist: track.artist, duration: track.duration || 0, timestamp: Date.now() }
  ].slice(-2000);
  state.settings = await window.gobifyAPI.settings.update({ recentIds: recents, playCounts, playHistory });
  if (state.activeView === 'home') renderHome();
  verifyAndEnrichTrack(track);
}

function bindLibraryControls() {
  const addFolder = async () => {
    const folder = await window.gobifyAPI.library.pickFolder();
    if (!folder) return;
    const folders = [...new Set([...state.settings.musicFolders, folder])];
    state.settings = await window.gobifyAPI.settings.update({ musicFolders: folders });
    await rescanLibrary();
  };

  document.getElementById('btn-settings-add-folder').onclick = addFolder;
  document.getElementById('btn-settings-rescan').onclick = () => rescanLibrary();
  document.getElementById('btn-rescan').onclick = () => rescanLibrary();

  document.getElementById('btn-verify-library').onclick = async () => {
    const btn = document.getElementById('btn-verify-library');
    const targets = state.tracks.filter((t) => !t.verified && (!t.coverUrl || t.artist === 'Unknown Artist' || !t.genre)).slice(0, 30);
    btn.textContent = `Verifying 0/${targets.length}...`;
    for (let i = 0; i < targets.length; i++) {
      await verifyAndEnrichTrack(targets[i]);
      btn.textContent = `Verifying ${i + 1}/${targets.length}...`;
    }
    btn.textContent = 'Verify Tags';
  };

  let songsArtistTimer = null;
  let songsArtistSeq = 0;
  document.getElementById('search-input').addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim().toLowerCase();
    applyFilterAndSort();
    if (state.searchQuery && state.activeView !== 'songs') {
      switchView('songs');
    }
    const spotEl = document.getElementById('songs-artist-spotlight');
    if (songsArtistTimer) clearTimeout(songsArtistTimer);
    if (!state.searchQuery || state.searchQuery.length < 2) {
      songsArtistSeq++;
      if (spotEl) { spotEl.style.display = 'none'; spotEl.innerHTML = ''; }
      return;
    }
    const q = state.searchQuery;
    const seq = ++songsArtistSeq;
    songsArtistTimer = setTimeout(async () => {
      const cat = await window.gobifyAPI.itunes.getArtistCatalog(q).catch(() => null);
      if (seq !== songsArtistSeq || !spotEl) return;
      if (!cat) {
        spotEl.style.display = 'none';
        spotEl.innerHTML = '';
        return;
      }
      const localCount = state.tracks.filter((t) =>
        t.artist.toLowerCase().includes(cat.artist.toLowerCase())
      ).length;
      spotEl.style.display = 'block';
      spotEl.innerHTML = `
        <div class="theme-control-card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;border-left:3px solid var(--accent);padding:12px 16px;">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;cursor:pointer;" id="songs-spot-link">
            <div style="width:76px;height:76px;flex-shrink:0;overflow:hidden;border:1px solid rgba(255,255,255,0.14);background:#0d0d12;display:grid;place-items:center;">
              ${cat.artworkUrl ? `<img src="${escapeHtmlAttr(cat.artworkUrl)}" style="width:100%;height:100%;object-fit:cover;" />` : '🎤'}
            </div>
            <div style="min-width:0;">
              <div style="font-size:10px;font-family:var(--font-mono);letter-spacing:0.1em;color:var(--accent);">APPLE MUSIC ARTIST</div>
              <div style="font-size:18px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlAttr(cat.artist)}</div>
              <div class="setting-desc" style="font-size:11.5px;">${escapeHtmlAttr(cat.genre || 'Artist')} · ${localCount} local · ${cat.totalDiscographySongs || cat.tracks.length} discography songs · ${cat.totalAlbums || cat.albums.length} albums</div>
            </div>
          </div>
          <button id="songs-spot-open-btn" class="btn primary">Open Artist Profile</button>
        </div>
      `;
      spotEl.querySelector('#songs-spot-link').onclick = () => openArtistView(cat.artist);
      spotEl.querySelector('#songs-spot-open-btn').onclick = () => openArtistView(cat.artist);
    }, 350);
  });

  document.getElementById('songs-sort-select').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    applyFilterAndSort();
  });

  document.getElementById('btn-sidebar-new-playlist').onclick = async () => {
    const name = await showPromptModal({
      title: 'New Playlist',
      label: 'Playlist Name',
      placeholder: 'Enter playlist name…',
      confirmText: 'Create'
    });
    if (!name || !name.trim()) return;
    const id = Date.now().toString();
    const playlists = [...(state.settings.playlists || []), { id, name: name.trim(), coverUrl: null, folderId: null, trackIds: [] }];
    state.settings = await window.gobifyAPI.settings.update({ playlists });
    state.activePlaylistId = id;
    switchView('playlists');
  };

  window.gobifyAPI.library.onScanProgress(({ scanned, total }) => {
    document.getElementById('scan-status').textContent = `Indexing ${scanned}/${total}...`;
  });
}

async function loadLibraryFast() {
  renderFolders();
  const cached = await window.gobifyAPI.library.getCached(state.settings.musicFolders);
  if (cached.length > 0) {
    state.rawTracks = cached;
    mergeTrackOverrides();
    applyFilterAndSort();
    renderHome();
    renderSidebarPlaylists();
    document.getElementById('scan-status').textContent = `${cached.length} tracks`;
  }
  setTimeout(() => {
    rescanLibrary();
  }, 1200);
}

async function rescanLibrary() {
  renderFolders();
  state.rawTracks = await window.gobifyAPI.library.scan(state.settings.musicFolders);
  mergeTrackOverrides();
  applyFilterAndSort();
  document.getElementById('scan-status').textContent = `${state.tracks.length} tracks`;
  renderHome();
  renderSidebarPlaylists();
  if (state.activeView === 'playlists') renderPlaylistView();
  updateMissingArtCount();
  if (state.settings.general?.autoFetchArtOnScan !== false) {
    scanMissingArtwork({ forceAll: false });
  }
}

function saveSessionNow() {
  if (!queue) return;
  const session = {
    trackId: queue.currentTrack?.id || null,
    positionSeconds: Math.floor(audio.activePlayer?.currentTime || 0),
    queueTrackIds: queue.queue.slice(0, 500).map((t) => t.id),
    queueIndex: queue.index,
    shuffle: queue.shuffle,
    repeat: queue.repeat,
    activePlaylistId: state.activePlaylistId || 'favorites',
    playingPlaylistId: state.playingPlaylistId || null,
    lastOnlineTrack: isOnlineTrack(queue.currentTrack) ? { ...queue.currentTrack, streamUrl: '' } : null
  };
  window.gobifyAPI.settings.update({ session });
}

function bindSessionPersistence() {
  setInterval(() => {
    if (!audio.activePlayer.paused && queue.currentTrack) {
      saveSessionNow();
    }
  }, 5000);

  window.addEventListener('beforeunload', () => {
    saveSessionNow();
  });

  const mainScroll = document.querySelector('.main-scroll');
  if (mainScroll) {
    mainScroll.addEventListener('scroll', () => {
      if (state.activeView === 'playlists' && state.activePlaylistId) {
        state.playlistScrollMap.set(state.activePlaylistId, mainScroll.scrollTop);
      } else if (state.activeView === 'songs') {
        state.songsScrollTop = mainScroll.scrollTop;
      }
    }, { passive: true });
  }
}

function restoreSessionOrAutoplay() {
  if (state.settings?.audio?.autoplayOnStart) {
    runAutoplayIfEnabled();
    return;
  }

  const sess = state.settings?.session;
  if (!sess || state.tracks.length === 0) return;

  if (sess.activePlaylistId) {
    state.activePlaylistId = sess.activePlaylistId;
  }
  if (sess.playingPlaylistId) {
    state.playingPlaylistId = sess.playingPlaylistId;
  }
  if (sess.repeat && ['off', 'all', 'one'].includes(sess.repeat)) {
    queue.repeat = sess.repeat;
    const repeatBtn = document.getElementById('btn-repeat');
    if (repeatBtn) {
      repeatBtn.classList.toggle('active', queue.repeat !== 'off');
      repeatBtn.title = `Repeat: ${queue.repeat}`;
    }
  }
  if (sess.shuffle && !queue.shuffle) {
    queue.toggleShuffle();
    document.getElementById('btn-shuffle')?.classList.add('active');
  }

  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const restoredQueue = (sess.queueTrackIds || []).map((id) => byId.get(id)).filter(Boolean);
  let track = sess.trackId ? byId.get(sess.trackId) : null;
  if (!track && sess.lastOnlineTrack) {
    track = sess.lastOnlineTrack;
    if (restoredQueue.length === 0) restoredQueue.push(track);
  }

  if (track && restoredQueue.length > 0) {
    queue.originalList = [...restoredQueue];
    queue.queue = restoredQueue;
    const idx = restoredQueue.findIndex((t) => t.id === track.id);
    queue.index = idx >= 0 ? idx : 0;

    // Preload paused at saved position without auto-playing (or auto-load & start stream if online)
    audio.pendingSeekSeconds = sess.positionSeconds > 0 ? sess.positionSeconds : null;
    if (isOnlineTrack(track) && state.onlineKeyApi?.resolveTrackStream) {
      updateNowPlayingUI(track);
      commitTrackPlayback(track, { useCrossfade: false });
      return;
    }
    if (track.streamUrl) {
      audio.activePlayer.src = track.streamUrl;
      audio.activePlayer.load();
    }
    updateNowPlayingUI(track);
    document.body.classList.remove('is-playing');
    document.getElementById('btn-play').innerHTML = ICON_PLAY;
    document.getElementById('time-current').textContent = formatTime(sess.positionSeconds || 0);
    document.getElementById('time-total').textContent = formatTime(track.duration || 0);
    if (track.duration > 0) {
      document.getElementById('seek-bar').value = ((sess.positionSeconds || 0) / track.duration) * 100;
    }
    lyricsEngine.setTrack(track);
    window.gobifyAPI.library.getLyrics({
      trackId: track.id,
      filePath: track.filePath,
      title: track.title,
      artist: track.artist,
      duration: track.duration,
      embeddedLyrics: track.embeddedLyrics
    }).then((res) => lyricsEngine.loadResult(res, track));
  }
}

function runAutoplayIfEnabled() {
  if (!state.settings?.audio?.autoplayOnStart || state.tracks.length === 0 || queue.currentTrack) return;
  const src = state.settings.audio.autoplaySource || 'favorites';
  const byId = new Map(state.tracks.map((t) => [t.id, t]));

  if (src === 'favorites') {
    const favs = (state.settings.favorites || []).map((id) => byId.get(id)).filter(Boolean);
    if (favs.length > 0) {
      setPlayingPlaylist('favorites');
      queue.setQueue(favs, 0);
    }
  } else if (src === 'last') {
    const lastId = (state.settings.recentIds || [])[0];
    const idx = state.tracks.findIndex((t) => t.id === lastId);
    setPlayingPlaylist(null);
    queue.setQueue(state.tracks, idx >= 0 ? idx : 0);
  } else if (src.startsWith('pl:')) {
    const plId = src.slice(3);
    const pl = (state.settings.playlists || []).find((p) => p.id === plId);
    const plTracks = (pl?.trackIds || []).map((id) => byId.get(id)).filter(Boolean);
    if (plTracks.length > 0) {
      setPlayingPlaylist(plId);
      queue.setQueue(plTracks, 0);
    }
  } else {
    if (!queue.shuffle) {
      queue.toggleShuffle();
      document.getElementById('btn-shuffle').classList.add('active');
    }
    setPlayingPlaylist(null);
    queue.setQueue(state.tracks, Math.floor(Math.random() * state.tracks.length));
  }
}

function applyFilterAndSort() {
  const q = state.searchQuery;
  let list = !q
    ? [...state.tracks]
    : state.tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );

  if (state.sortBy === 'artist') list.sort((a, b) => a.artist.localeCompare(b.artist));
  else if (state.sortBy === 'album') list.sort((a, b) => a.album.localeCompare(b.album));
  else if (state.sortBy === 'recent') list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  else if (state.sortBy === 'duration') list.sort((a, b) => (b.duration || 0) - (a.duration || 0));
  else list.sort((a, b) => a.title.localeCompare(b.title));

  state.filteredTracks = list;
  renderSongs();
}

function renderFolders() {
  const list = document.getElementById('folders-list');
  const folders = state.settings.musicFolders || [];
  if (folders.length === 0) {
    list.innerHTML = `<div class="setting-desc">No folders added yet. Click "+ Add Folder" to scan local music.</div>`;
    return;
  }
  list.innerHTML = folders
    .map(
      (f, idx) => `
      <div class="setting-row">
        <span style="font-size:12.5px;color:var(--text-secondary);">${escapeHtmlAttr(f)}</span>
        <button class="btn" data-remove-folder="${idx}">Remove</button>
      </div>`
    )
    .join('');

  list.querySelectorAll('[data-remove-folder]').forEach((btn) => {
    btn.onclick = async () => {
      const idx = parseInt(btn.dataset.removeFolder, 10);
      const next = folders.filter((_, i) => i !== idx);
      state.settings = await window.gobifyAPI.settings.update({ musicFolders: next });
      await rescanLibrary();
    };
  });
}

let draggedPlaylistId = null;
let draggedTrackId = null;
let folderHoldTimer = null;
let folderMergeTargetId = null;
let playlistSlideshowTimer = null;

function pruneSingleItemFolders(folders, playlists) {
  const counts = new Map();
  for (const p of playlists) {
    if (p.folderId) counts.set(p.folderId, (counts.get(p.folderId) || 0) + 1);
  }
  const validIds = new Set(
    folders.filter((f) => (counts.get(f.id) || 0) >= 2).map((f) => f.id)
  );
  return {
    playlistFolders: folders.filter((f) => validIds.has(f.id)),
    playlists: playlists.map((p) => (p.folderId && !validIds.has(p.folderId) ? { ...p, folderId: null } : p))
  };
}

function clearDragHighlights() {
  if (folderHoldTimer) {
    clearTimeout(folderHoldTimer);
    folderHoldTimer = null;
  }
  folderMergeTargetId = null;
  document.querySelectorAll('.dragging, .drag-over-top, .drag-over-bottom, .drag-over, .drag-folder-merge, .drag-song-target').forEach((el) => {
    el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom', 'drag-over', 'drag-folder-merge', 'drag-song-target');
  });
}

async function createFolderFromPlaylists(draggedId, targetId) {
  const playlists = [...(state.settings.playlists || [])];
  const folders = [...(state.settings.playlistFolders || [])];
  const fromIdx = playlists.findIndex((p) => p.id === draggedId);
  const targetIdx = playlists.findIndex((p) => p.id === targetId);
  if (fromIdx === -1 || targetIdx === -1 || draggedId === targetId) return;

  const existingNames = new Set(folders.map((f) => f.name.toLowerCase()));
  let folderName = 'New Folder';
  let suffix = 2;
  while (existingNames.has(folderName.toLowerCase())) {
    folderName = `New Folder ${suffix++}`;
  }
  const newFld = { id: `fld-${Date.now()}`, name: folderName, collapsed: false };
  folders.push(newFld);

  const [moved] = playlists.splice(fromIdx, 1);
  moved.folderId = newFld.id;
  const newTargetIdx = playlists.findIndex((p) => p.id === targetId);
  playlists[newTargetIdx] = { ...playlists[newTargetIdx], folderId: newFld.id };
  playlists.splice(newTargetIdx + 1, 0, moved);

  state.settings = await window.gobifyAPI.settings.update({ playlistFolders: folders, playlists });
  renderSidebarPlaylists();
  renderHome();
}

async function addTrackToPlaylist(trackId, targetPlaylistId) {
  if (!trackId || !targetPlaylistId) return;
  if (targetPlaylistId === 'favorites') {
    const favs = new Set(state.settings.favorites || []);
    if (!favs.has(trackId)) {
      favs.add(trackId);
      state.settings = await window.gobifyAPI.settings.update({ favorites: [...favs] });
    }
  } else {
    const playlists = [...(state.settings.playlists || [])];
    const pl = playlists.find((p) => p.id === targetPlaylistId);
    if (!pl) return;
    if (!pl.trackIds.includes(trackId)) {
      pl.trackIds = [...pl.trackIds, trackId];
      state.settings = await window.gobifyAPI.settings.update({ playlists });
    }
  }
  renderSongs();
  renderSidebarPlaylists();
  renderHome();
  if (state.activeView === 'playlists' && state.activePlaylistId === targetPlaylistId) {
    renderPlaylistView();
  }
}

function attachPlaylistDragDrop(el, plId, { isGrid = false } = {}) {
  if (plId !== 'favorites') {
    el.setAttribute('draggable', 'true');
    el.ondragstart = (e) => {
      draggedPlaylistId = plId;
      draggedTrackId = null;
      el.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', plId);
      }
    };
    el.ondragend = () => {
      draggedPlaylistId = null;
      clearDragHighlights();
    };
  }

  el.ondragover = (e) => {
    if (draggedTrackId) {
      e.preventDefault();
      el.classList.add('drag-song-target');
      return;
    }
    if (!draggedPlaylistId || draggedPlaylistId === plId || plId === 'favorites') return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const ratio = isGrid
      ? (e.clientX - rect.left) / Math.max(1, rect.width)
      : (e.clientY - rect.top) / Math.max(1, rect.height);

    if (ratio < 0.28) {
      if (folderMergeTargetId === plId) {
        clearTimeout(folderHoldTimer);
        folderHoldTimer = null;
        folderMergeTargetId = null;
      }
      el.classList.remove('drag-folder-merge', 'drag-over-bottom');
      el.classList.add('drag-over-top');
    } else if (ratio > 0.72) {
      if (folderMergeTargetId === plId) {
        clearTimeout(folderHoldTimer);
        folderHoldTimer = null;
        folderMergeTargetId = null;
      }
      el.classList.remove('drag-folder-merge', 'drag-over-top');
      el.classList.add('drag-over-bottom');
    } else {
      if (!el.classList.contains('drag-folder-merge')) {
        el.classList.toggle('drag-over-top', ratio < 0.5);
        el.classList.toggle('drag-over-bottom', ratio >= 0.5);
      }
      if (folderMergeTargetId !== plId) {
        if (folderHoldTimer) clearTimeout(folderHoldTimer);
        folderMergeTargetId = plId;
        folderHoldTimer = setTimeout(() => {
          if (draggedPlaylistId && folderMergeTargetId === plId) {
            el.classList.remove('drag-over-top', 'drag-over-bottom');
            el.classList.add('drag-folder-merge');
          }
        }, 420);
      }
    }
  };

  el.ondragleave = (e) => {
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;
    el.classList.remove('drag-over-top', 'drag-over-bottom', 'drag-folder-merge', 'drag-song-target');
    if (folderMergeTargetId === plId) {
      clearTimeout(folderHoldTimer);
      folderHoldTimer = null;
      folderMergeTargetId = null;
    }
  };

  el.ondrop = async (e) => {
    e.preventDefault();
    if (draggedTrackId) {
      const tid = draggedTrackId;
      draggedTrackId = null;
      clearDragHighlights();
      await addTrackToPlaylist(tid, plId);
      return;
    }
    if (!draggedPlaylistId || draggedPlaylistId === plId || plId === 'favorites') {
      clearDragHighlights();
      return;
    }

    const shouldMergeFolder = el.classList.contains('drag-folder-merge');
    const insertBefore = el.classList.contains('drag-over-top');
    const fromId = draggedPlaylistId;
    draggedPlaylistId = null;
    clearDragHighlights();

    if (shouldMergeFolder) {
      await createFolderFromPlaylists(fromId, plId);
      return;
    }

    const nextPlaylists = [...(state.settings.playlists || [])];
    const fromIdx = nextPlaylists.findIndex((p) => p.id === fromId);
    const targetPl = nextPlaylists.find((p) => p.id === plId);
    if (fromIdx === -1 || !targetPl) return;

    const [moved] = nextPlaylists.splice(fromIdx, 1);
    moved.folderId = targetPl.folderId || null;
    const targetIdx = nextPlaylists.findIndex((p) => p.id === plId);
    nextPlaylists.splice(insertBefore ? targetIdx : targetIdx + 1, 0, moved);

    const pruned = pruneSingleItemFolders(state.settings.playlistFolders || [], nextPlaylists);
    state.settings = await window.gobifyAPI.settings.update(pruned);
    renderSidebarPlaylists();
    renderHome();
  };
}

function renderSidebarPlaylists() {
  const container = document.getElementById('sidebar-playlists-list');
  const playlists = state.settings?.playlists || [];
  const folders = state.settings?.playlistFolders || [];
  const favIds = state.settings?.favorites || [];
  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const favCover = favIds.map((id) => byId.get(id)?.coverUrl).find(Boolean);
  const favActive = state.activeView === 'playlists' && state.activePlaylistId === 'favorites';
  const favPlaying = state.playingPlaylistId === 'favorites';

  const renderPlBtn = (pl) => {
    const firstTrackCover = pl.trackIds.map((id) => byId.get(id)?.coverUrl).find(Boolean);
    const cover = pl.coverUrl || firstTrackCover;
    const isActive = state.activeView === 'playlists' && state.activePlaylistId === pl.id;
    const isPlaying = state.playingPlaylistId === pl.id;
    return `
      <button class="sidebar-pl-item ${isActive ? 'active' : ''} ${isPlaying ? 'playing' : ''}" data-side-pl="${escapeHtmlAttr(pl.id)}" draggable="true">
        <div class="sidebar-pl-thumb">${cover ? `<img src="${escapeHtmlAttr(cover)}" />` : '💿'}</div>
        <span class="sidebar-pl-name">${escapeHtmlAttr(pl.name)}</span>
        ${isPlaying ? '<span class="sidebar-pl-playing-dot" title="Currently playing">▶</span>' : ''}
      </button>`;
  };

  const folderHtml = folders
    .map((fld) => {
      const children = playlists.filter((p) => p.folderId === fld.id);
      return `
      <div class="sidebar-folder-group">
        <button class="sidebar-folder-header" data-folder-id="${escapeHtmlAttr(fld.id)}">
          <span>${fld.collapsed ? '▸' : '▾'} ${escapeHtmlAttr(fld.name)}</span>
          <small style="opacity:0.6;">${children.length}</small>
        </button>
        ${fld.collapsed ? '' : `<div class="sidebar-folder-children">${children.map(renderPlBtn).join('')}</div>`}
      </div>`;
    })
    .join('');

  const ungrouped = playlists.filter((p) => !p.folderId || !folders.some((f) => f.id === p.folderId));

  const itemsHtml = [
    `<button class="sidebar-pl-item ${favActive ? 'active' : ''} ${favPlaying ? 'playing' : ''}" data-side-pl="favorites">
      <div class="sidebar-pl-thumb">${favCover ? `<img src="${escapeHtmlAttr(favCover)}" />` : '♥'}</div>
      <span class="sidebar-pl-name">Favorites</span>
      ${favPlaying ? '<span class="sidebar-pl-playing-dot" title="Currently playing">▶</span>' : ''}
    </button>`,
    folderHtml,
    ...ungrouped.map(renderPlBtn)
  ];

  container.innerHTML = itemsHtml.join('');

  container.querySelectorAll('[data-folder-id]').forEach((btn) => {
    btn.onclick = async () => {
      const fld = folders.find((f) => f.id === btn.dataset.folderId);
      if (!fld) return;
      fld.collapsed = !fld.collapsed;
      state.settings = await window.gobifyAPI.settings.update({ playlistFolders: folders });
      renderSidebarPlaylists();
    };
    btn.oncontextmenu = (e) => {
      e.preventDefault();
      showFolderContextMenu(e.clientX, e.clientY, btn.dataset.folderId);
    };
    btn.ondragover = (e) => {
      if (!draggedPlaylistId) return;
      e.preventDefault();
      btn.classList.add('drag-over');
    };
    btn.ondragleave = () => {
      btn.classList.remove('drag-over');
    };
    btn.ondrop = async (e) => {
      e.preventDefault();
      btn.classList.remove('drag-over');
      if (!draggedPlaylistId) return;
      const fldId = btn.dataset.folderId;
      const nextPlaylists = [...(state.settings.playlists || [])];
      const idx = nextPlaylists.findIndex((p) => p.id === draggedPlaylistId);
      if (idx === -1) return;
      nextPlaylists[idx] = { ...nextPlaylists[idx], folderId: fldId };
      const pruned = pruneSingleItemFolders(state.settings.playlistFolders || [], nextPlaylists);
      draggedPlaylistId = null;
      state.settings = await window.gobifyAPI.settings.update(pruned);
      renderSidebarPlaylists();
      renderHome();
    };
  });

  container.querySelectorAll('[data-side-pl]').forEach((btn) => {
    const plId = btn.dataset.sidePl;
    btn.onclick = () => {
      const mainScroll = document.querySelector('.main-scroll');
      if (mainScroll && state.activeView === 'playlists' && state.activePlaylistId) {
        state.playlistScrollMap.set(state.activePlaylistId, mainScroll.scrollTop);
      }
      state.activePlaylistId = plId;
      switchView('playlists');
    };
    btn.oncontextmenu = (e) => {
      e.preventDefault();
      showPlaylistContextMenu(e.clientX, e.clientY, plId);
    };
    attachPlaylistDragDrop(btn, plId, { isGrid: false });
  });
}

function renderHome() {
  const artists = new Set(state.tracks.map((t) => t.artist).filter((a) => a && a !== 'Unknown Artist'));
  const totalSec = state.tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
  const playlists = state.settings.playlists || [];

  document.getElementById('home-stats').innerHTML = `
    <span><b>${state.tracks.length}</b> TRACKS</span>
    <span><b>${artists.size}</b> ARTISTS</span>
    <span><b>${playlists.length}</b> PLAYLISTS</span>
    <span><b>${formatTotalDuration(totalSec)}</b> RUNTIME</span>
  `;

  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const recentTracks = (state.settings.recentIds || []).map((id) => byId.get(id)).filter(Boolean).slice(0, 14);

  // If nothing is actively playing yet, preview the most recent track in the Hero Deck
  if (!queue.currentTrack && recentTracks[0]) {
    const t = recentTracks[0];
    document.getElementById('hero-art').innerHTML = t.coverUrl ? `<img src="${escapeHtmlAttr(t.coverUrl)}" />` : ICON_NOTE;
    document.getElementById('hero-title').textContent = t.title;
    document.getElementById('hero-sub').textContent = t.album ? `${t.artist} // ${t.album}` : t.artist;
    document.querySelector('.hero-kicker').textContent = 'JUMP BACK IN';
  }

  document.getElementById('home-recent-count').textContent = `${recentTracks.length} TRACKS`;
  const recentEl = document.getElementById('home-recent');
  if (recentTracks.length === 0) {
    recentEl.innerHTML = `<div style="color:var(--text-muted);font-size:13px;">Add a music folder in Settings to see your tracks here.</div>`;
  } else {
    recentEl.innerHTML = recentTracks
      .map(
        (t) => `
      <div class="track-card" data-track-id="${escapeHtmlAttr(t.id)}">
        <div class="track-card-art">${t.coverUrl ? `<img src="${escapeHtmlAttr(t.coverUrl)}" loading="lazy" decoding="async" />` : ICON_NOTE}</div>
        <div class="track-card-title">${escapeHtmlAttr(t.title)}</div>
        <div class="track-card-sub clickable-artist" data-open-artist="${escapeHtmlAttr(t.artist)}">${escapeHtmlAttr(t.artist)}</div>
      </div>`
      )
      .join('');
    recentEl.querySelectorAll('.track-card').forEach((card) => {
      card.onclick = (e) => {
        const artistEl = e.target.closest('[data-open-artist]');
        if (artistEl) {
          openArtistView(artistEl.dataset.openArtist);
          return;
        }
        const idx = state.tracks.findIndex((x) => x.id === card.dataset.trackId);
        if (idx >= 0) {
          setPlayingPlaylist(null);
          queue.setQueue(state.tracks, idx);
        }
      };
      card.oncontextmenu = (e) => {
        e.preventDefault();
        const t = state.tracks.find((x) => x.id === card.dataset.trackId);
        if (t) showTrackContextMenu(e.clientX, e.clientY, t, state.tracks);
      };
    });
  }

  const favIds = state.settings.favorites || [];
  const favCover = favIds.map((id) => byId.get(id)?.coverUrl).find(Boolean);
  document.getElementById('home-playlists-count').textContent = `${playlists.length + 1} COLLECTIONS`;

  const plEl = document.getElementById('home-playlists');
  const favPlaying = state.playingPlaylistId === 'favorites';

  const heroTopEl = document.getElementById('hero-top-playlists');
  if (heroTopEl) {
    const playCounts = state.settings.playCounts || {};
    const topPlaylists = playlists
      .map((pl) => {
        const plTracks = pl.trackIds.map((id) => byId.get(id)).filter(Boolean);
        const plays = plTracks.reduce((acc, t) => acc + (playCounts[t.id] || 0), 0);
        const cover = pl.coverUrl || plTracks.find((t) => t.coverUrl)?.coverUrl || null;
        return { pl, plTracks, plays, cover };
      })
      .filter((x) => x.plTracks.length > 0)
      .sort((a, b) => b.plays - a.plays)
      .slice(0, 3);

    heroTopEl.innerHTML = topPlaylists
      .map(
        ({ pl, plTracks, cover }, idx) => `
      <button class="hero-top-pl-card" data-hero-top-pl="${idx}" title="Shuffle & Play ${escapeHtmlAttr(pl.name)}">
        <span class="hero-top-pl-thumb">${cover ? `<img src="${escapeHtmlAttr(cover)}" />` : '💿'}</span>
        <span class="hero-top-pl-info">
          <span class="hero-top-pl-name">${escapeHtmlAttr(pl.name)}</span>
          <span class="hero-top-pl-sub">${plTracks.length} TRACKS</span>
        </span>
      </button>`
      )
      .join('');

    heroTopEl.querySelectorAll('[data-hero-top-pl]').forEach((btn) => {
      btn.onclick = () => {
        const entry = topPlaylists[parseInt(btn.dataset.heroTopPl, 10)];
        if (!entry || entry.plTracks.length === 0) return;
        if (!queue.shuffle) {
          queue.toggleShuffle();
          document.getElementById('btn-shuffle')?.classList.add('active');
        }
        setPlayingPlaylist(entry.pl.id);
        queue.setQueue(entry.plTracks, Math.floor(Math.random() * entry.plTracks.length));
      };
    });
  }
  plEl.innerHTML = [
    `<div class="track-card ${favPlaying ? 'playing' : ''}" data-home-pl="favorites">
      <div class="track-card-art">${favCover ? `<img src="${escapeHtmlAttr(favCover)}" loading="lazy" decoding="async" />` : '♥'}</div>
      <div class="track-card-title">Favorites</div>
      <div class="track-card-sub">${favPlaying ? '▶ Playing · ' : ''}${favIds.length} tracks</div>
    </div>`,
    ...playlists.map((pl) => {
      const firstTrackCover = pl.trackIds.map((id) => byId.get(id)?.coverUrl).find(Boolean);
      const cover = pl.coverUrl || firstTrackCover;
      const isPlaying = state.playingPlaylistId === pl.id;
      return `
      <div class="track-card ${isPlaying ? 'playing' : ''}" data-home-pl="${escapeHtmlAttr(pl.id)}">
        <div class="track-card-art">${cover ? `<img src="${escapeHtmlAttr(cover)}" loading="lazy" decoding="async" />` : '💿'}</div>
        <div class="track-card-title">${escapeHtmlAttr(pl.name)}</div>
        <div class="track-card-sub">${isPlaying ? '▶ Playing · ' : ''}${pl.trackIds.length} tracks</div>
      </div>`;
    })
  ].join('');

  plEl.querySelectorAll('[data-home-pl]').forEach((card) => {
    const plId = card.dataset.homePl;
    card.onclick = () => {
      state.activePlaylistId = plId;
      switchView('playlists');
    };
    card.oncontextmenu = (e) => {
      e.preventDefault();
      showPlaylistContextMenu(e.clientX, e.clientY, plId);
    };
    attachPlaylistDragDrop(card, plId, { isGrid: true });
  });
}

function renderTrackRows(container, tracks, { showRemove = false, onRemove = null } = {}) {
  const currentId = queue.currentTrack?.id;
  const favSet = new Set(state.settings.favorites || []);
  const canReorderInPlaylist = container.id === 'playlist-tracks' && state.activeView === 'playlists' && state.activePlaylistId !== 'favorites';

  if (container._cleanupScroll) {
    container._cleanupScroll();
    container._cleanupScroll = null;
  }
  const renderToken = (container._renderToken = (container._renderToken || 0) + 1);
  container.innerHTML = '';

  const rowHtmls = tracks
    .map(
      (t, i) => `
    <div class="song-row ${t.id === currentId ? 'playing' : ''} ${state.selectedTrackIds.has(t.id) ? 'selected' : ''}" data-row-idx="${i}" data-track-id="${escapeHtmlAttr(t.id)}" draggable="true">
      <span style="font-size:12px;color:var(--text-muted);text-align:center;">${i + 1}</span>
      <div class="song-thumb">${t.coverUrl ? `<img src="${escapeHtmlAttr(t.coverUrl)}" loading="lazy" />` : ICON_NOTE}</div>
      <div style="min-width:0;">
        <div class="song-title">${escapeHtmlAttr(t.title)}${onlineBadgeHtml(t)}</div>
        <div class="song-meta">
          <span class="clickable-artist" data-open-artist="${escapeHtmlAttr(t.artist)}">${escapeHtmlAttr(t.artist)}</span>
          ${t.genre ? `<span class="genre-badge">${escapeHtmlAttr(t.genre)}</span>` : ''}
        </div>
      </div>
      <div class="song-album">${t.album ? `<span class="song-album-pill">${escapeHtmlAttr(t.album)}</span>` : ''}</div>
      <div class="song-meta" style="text-align:right;">${formatTime(t.duration)}</div>
      <div class="song-actions">
        <button class="icon-btn ${favSet.has(t.id) ? 'active' : ''}" title="Favorite" data-fav="${escapeHtmlAttr(t.id)}">${favSet.has(t.id) ? '♥' : '♡'}</button>
        <button class="icon-btn" title="Play Next" data-qnext="${escapeHtmlAttr(t.id)}">⤵</button>
        ${showRemove
          ? `<button class="icon-btn" title="Remove" data-pl-rm="${escapeHtmlAttr(t.id)}">✕</button>`
          : `<button class="icon-btn" title="Add to Playlist" data-add-pl="${escapeHtmlAttr(t.id)}">＋</button>`}
      </div>
    </div>`
    );

  const CHUNK_SIZE = 100;
  let renderedCount = 0;

  function appendNextChunk() {
    if (container._renderToken !== renderToken || renderedCount >= rowHtmls.length) return;
    const nextEnd = Math.min(renderedCount + CHUNK_SIZE, rowHtmls.length);
    container.insertAdjacentHTML('beforeend', rowHtmls.slice(renderedCount, nextEnd).join(''));
    renderedCount = nextEnd;

    container.querySelectorAll('.song-row:not([data-bound])').forEach((row) => {
      row.dataset.bound = '1';
    const tid = row.dataset.trackId;
    const rowIdx = parseInt(row.dataset.rowIdx, 10);
    row.onclick = (e) => {
      const artistEl = e.target.closest('[data-open-artist]');
      if (artistEl) {
        openArtistView(artistEl.dataset.openArtist);
        return;
      }
      if (e.target.closest('.song-actions')) return;

      if (e.shiftKey && state.lastSelectedRowIdx >= 0) {
        const start = Math.min(state.lastSelectedRowIdx, rowIdx);
        const end = Math.max(state.lastSelectedRowIdx, rowIdx);
        if (!e.ctrlKey && !e.metaKey && !e.altKey) state.selectedTrackIds.clear();
        for (let i = start; i <= end; i++) {
          if (tracks[i]) state.selectedTrackIds.add(tracks[i].id);
        }
        container.querySelectorAll('.song-row').forEach((r) => {
          r.classList.toggle('selected', state.selectedTrackIds.has(r.dataset.trackId));
        });
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        if (state.selectedTrackIds.has(tid)) state.selectedTrackIds.delete(tid);
        else state.selectedTrackIds.add(tid);
        state.lastSelectedRowIdx = rowIdx;
        row.classList.toggle('selected', state.selectedTrackIds.has(tid));
        return;
      }

      state.selectedTrackIds.clear();
      state.lastSelectedRowIdx = rowIdx;
      container.querySelectorAll('.song-row.selected').forEach((r) => r.classList.remove('selected'));

      if (container.id === 'playlist-tracks') {
        setPlayingPlaylist(state.activePlaylistId);
      } else {
        setPlayingPlaylist(null);
      }
      queue.setQueue(tracks, rowIdx);
    };
    row.oncontextmenu = (e) => {
      e.preventDefault();
      const idx = parseInt(row.dataset.rowIdx, 10);
      if (tracks[idx]) showTrackContextMenu(e.clientX, e.clientY, tracks[idx], tracks);
    };
    row.ondragstart = (e) => {
      draggedTrackId = tid;
      draggedPlaylistId = null;
      row.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copyMove';
        e.dataTransfer.setData('text/plain', tid);
      }
    };
    row.ondragend = () => {
      draggedTrackId = null;
      clearDragHighlights();
    };
    if (canReorderInPlaylist) {
      row.ondragover = (e) => {
        if (!draggedTrackId || draggedTrackId === tid) return;
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const isTop = e.clientY < rect.top + rect.height / 2;
        row.classList.toggle('drag-over-top', isTop);
        row.classList.toggle('drag-over-bottom', !isTop);
      };
      row.ondragleave = (e) => {
        if (e.relatedTarget && row.contains(e.relatedTarget)) return;
        row.classList.remove('drag-over-top', 'drag-over-bottom');
      };
      row.ondrop = async (e) => {
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const insertBefore = e.clientY < rect.top + rect.height / 2;
        const fromTid = draggedTrackId;
        draggedTrackId = null;
        clearDragHighlights();
        if (!fromTid || fromTid === tid) return;

        const playlists = [...(state.settings.playlists || [])];
        const pl = playlists.find((p) => p.id === state.activePlaylistId);
        if (!pl) return;
        const nextIds = [...pl.trackIds];
        const fromIdx = nextIds.indexOf(fromTid);
        if (fromIdx === -1) return;
        nextIds.splice(fromIdx, 1);
        const targetIdx = nextIds.indexOf(tid);
        if (targetIdx === -1) return;
        nextIds.splice(insertBefore ? targetIdx : targetIdx + 1, 0, fromTid);
        pl.trackIds = nextIds;
        state.settings = await window.gobifyAPI.settings.update({ playlists });
        renderPlaylistView();
      };
    }
  });

  container.querySelectorAll('[data-fav]:not([data-bound])').forEach((btn) => {
    btn.dataset.bound = '1';
    btn.onclick = async () => {
      const id = btn.dataset.fav;
      const favs = new Set(state.settings.favorites || []);
      if (favs.has(id)) favs.delete(id);
      else favs.add(id);
      state.settings = await window.gobifyAPI.settings.update({ favorites: [...favs] });
      renderSongs();
      if (state.activeView === 'playlists') renderPlaylistView();
    };
  });

  container.querySelectorAll('[data-qnext]:not([data-bound])').forEach((btn) => {
    btn.dataset.bound = '1';
    btn.onclick = () => {
      const track = state.tracks.find((t) => t.id === btn.dataset.qnext);
      if (track) queue.enqueueNext(track);
    };
  });

  container.querySelectorAll('[data-add-pl]:not([data-bound])').forEach((btn) => {
    btn.dataset.bound = '1';
    btn.onclick = (e) => {
      e.stopPropagation();
      const track = state.tracks.find((t) => t.id === btn.dataset.addPl);
      if (!track) return;
      const rect = btn.getBoundingClientRect();
      showAddToPlaylistMenu(rect.left, rect.bottom + 4, track);
    };
  });

  if (showRemove && onRemove) {
    container.querySelectorAll('[data-pl-rm]:not([data-bound])').forEach((btn) => {
      btn.dataset.bound = '1';
      btn.onclick = () => onRemove(btn.dataset.plRm);
    });
  }
  }

  appendNextChunk();

  if (renderedCount < rowHtmls.length && mainScroll) {
    const onScroll = () => {
      if (container._renderToken !== renderToken || renderedCount >= rowHtmls.length) {
        mainScroll.removeEventListener('scroll', onScroll);
        return;
      }
      while (
        renderedCount < rowHtmls.length &&
        mainScroll.scrollTop + mainScroll.clientHeight >= mainScroll.scrollHeight - 600
      ) {
        appendNextChunk();
      }
      if (renderedCount >= rowHtmls.length) {
        mainScroll.removeEventListener('scroll', onScroll);
      }
    };
    mainScroll.addEventListener('scroll', onScroll, { passive: true });
    container._cleanupScroll = () => mainScroll.removeEventListener('scroll', onScroll);
  }
}

function renderStatsView() {
  const tracks = state.tracks || [];
  const playCounts = state.settings?.playCounts || {};
  const history = state.settings?.playHistory || [];

  let totalPlays = 0;
  let listenedSec = 0;
  const artistStats = new Map();
  const genreCounts = new Map();
  const formatCounts = new Map();

  for (const t of tracks) {
    const plays = playCounts[t.id] || 0;
    totalPlays += plays;
    listenedSec += plays * (t.duration || 0);

    if (t.artist && t.artist !== 'Unknown Artist') {
      const cur = artistStats.get(t.artist) || { name: t.artist, tracks: 0, plays: 0, genre: t.genre || '' };
      cur.tracks++;
      cur.plays += plays;
      if (!cur.genre && t.genre) cur.genre = t.genre;
      artistStats.set(t.artist, cur);
    }
    if (t.genre) {
      genreCounts.set(t.genre, (genreCounts.get(t.genre) || 0) + 1);
    }
    const ext = t.filePath ? t.filePath.split('.').pop().toUpperCase() : 'AUDIO';
    formatCounts.set(ext, (formatCounts.get(ext) || 0) + 1);
  }

  // Day counts map for trend, streak, and 35-day heatmap
  const dayCounts = new Map();
  const hourly = Array(24).fill(0);
  const weekday = Array(7).fill(0);
  for (const h of history) {
    const dt = new Date(h.timestamp);
    if (Number.isNaN(dt.getTime())) continue;
    const dateStr = dt.toISOString().split('T')[0];
    dayCounts.set(dateStr, (dayCounts.get(dateStr) || 0) + 1);
    hourly[dt.getHours()]++;
    weekday[dt.getDay()]++;
  }

  // Compute current streak
  const now = new Date();
  let streakDays = 0;
  for (let i = 0; i < 365; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = d.toISOString().split('T')[0];
    if ((dayCounts.get(key) || 0) > 0) {
      streakDays++;
    } else if (i === 0) {
      continue;
    } else {
      break;
    }
  }

  const activeDays = Math.max(1, dayCounts.size);
  const avgPerDay = history.length > 0 ? (history.length / activeDays).toFixed(1) : '0.0';
  const hrsVal = (listenedSec / 3600).toFixed(1);
  const minsVal = Math.round(listenedSec / 60).toLocaleString();

  document.getElementById('stats-summary-strip').innerHTML = `
    <div class="stats-kpi-card" style="--kpi-color:#1ed760;">
      <div class="stats-kpi-value">${hrsVal}<small>hrs</small></div>
      <div class="stats-kpi-label">Music Listened</div>
      <div class="stats-kpi-sub">${minsVal} minutes</div>
    </div>
    <div class="stats-kpi-card" style="--kpi-color:#3b82f6;">
      <div class="stats-kpi-value">${totalPlays.toLocaleString()}</div>
      <div class="stats-kpi-label">Tracks Played</div>
      <div class="stats-kpi-sub">Across your library</div>
    </div>
    <div class="stats-kpi-card" style="--kpi-color:#f59e0b;">
      <div class="stats-kpi-value">${streakDays}<small>${streakDays === 1 ? 'day' : 'days'}</small></div>
      <div class="stats-kpi-label">Current Streak</div>
      <div class="stats-kpi-sub">${streakDays > 0 ? 'Keep the rhythm going!' : 'Play a track today'}</div>
    </div>
    <div class="stats-kpi-card" style="--kpi-color:#a855f7;">
      <div class="stats-kpi-value">${avgPerDay}</div>
      <div class="stats-kpi-label">Plays / Day</div>
      <div class="stats-kpi-sub">Over ${dayCounts.size} active ${dayCounts.size === 1 ? 'day' : 'days'}</div>
    </div>
  `;

  // 14-Day Trend SVG
  const weeklyData = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    const label = d.toLocaleDateString('en', { weekday: 'short' });
    weeklyData.push({ dateStr, label, count: dayCounts.get(dateStr) || 0 });
  }
  const maxWeekly = Math.max(...weeklyData.map((d) => d.count), 1);
  const weekTotal = weeklyData.reduce((s, d) => s + d.count, 0);
  document.getElementById('stats-trend-total').textContent = `${weekTotal} PLAYS`;

  const svgW = 640;
  const svgH = 122;
  const padL = 14;
  const padR = 14;
  const padT = 14;
  const padB = 24;
  const chartW = svgW - padL - padR;
  const chartH = svgH - padT - padB;
  const pts = weeklyData.map((d, i) => ({
    x: padL + (i / (weeklyData.length - 1)) * chartW,
    y: padT + chartH - (d.count / maxWeekly) * chartH
  }));
  const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)},${(padT + chartH).toFixed(1)} L ${pts[0].x.toFixed(1)},${(padT + chartH).toFixed(1)} Z`;

  document.getElementById('stats-weekly-chart').innerHTML = `
    <svg viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible">
      <defs>
        <linearGradient id="statsAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1ed760" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="#1ed760" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#statsAreaGrad)"/>
      <path d="${lineD}" fill="none" stroke="#1ed760" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map((p, i) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="${weeklyData[i].count > 0 ? '#1ed760' : 'rgba(255,255,255,0.22)'}" stroke="#0c0c10" stroke-width="1.5"><title>${weeklyData[i].dateStr}: ${weeklyData[i].count} plays</title></circle>`).join('')}
      ${weeklyData.map((d, i) => `<text x="${pts[i].x.toFixed(1)}" y="${(padT + chartH + 17).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="rgba(255,255,255,0.45)" font-family="monospace">${escapeHtmlAttr(d.label)}</text>`).join('')}
    </svg>`;

  // 35-Day Activity Heatmap
  const heatDays = [];
  for (let i = 34; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    heatDays.push({ dateStr, count: dayCounts.get(dateStr) || 0 });
  }
  const maxHeat = Math.max(...heatDays.map((x) => x.count), 1);
  document.getElementById('stats-heatmap').innerHTML = `
    <div class="stats-heatmap-grid">
      ${heatDays.map((d) => {
    const ratio = d.count / maxHeat;
    const lvl = d.count === 0 ? '' : ratio > 0.75 ? 'l4' : ratio > 0.5 ? 'l3' : ratio > 0.25 ? 'l2' : 'l1';
    return `<div class="stats-heat-cell ${lvl}" title="${d.dateStr}: ${d.count} plays"></div>`;
  }).join('')}
    </div>
    <div class="stats-heat-legend">
      <span>Less</span>
      <span class="box" style="background:rgba(255,255,255,0.06);"></span>
      <span class="box" style="background:rgba(30,215,96,0.25);"></span>
      <span class="box" style="background:rgba(30,215,96,0.48);"></span>
      <span class="box" style="background:rgba(30,215,96,0.72);"></span>
      <span class="box" style="background:#1ed760;"></span>
      <span>More</span>
    </div>
  `;

  // Top Artists
  const topArtists = [...artistStats.values()]
    .sort((a, b) => b.plays - a.plays || b.tracks - a.tracks)
    .slice(0, 7);
  const maxArtistScore = topArtists[0]?.plays || topArtists[0]?.tracks || 1;
  const topArtistsEl = document.getElementById('stats-top-artists');
  if (topArtists.length === 0) {
    topArtistsEl.innerHTML = `<div class="setting-desc">No artist metadata indexed yet.</div>`;
  } else {
    topArtistsEl.innerHTML = topArtists
      .map((a, idx) => {
        const pct = ((a.plays || a.tracks) / maxArtistScore) * 100;
        const rankCls = idx === 0 ? 'top1' : idx === 1 ? 'top2' : idx === 2 ? 'top3' : '';
        return `
      <div class="stats-rank-card" data-open-artist="${escapeHtmlAttr(a.name)}">
        <div class="stats-rank-top">
          <div class="stats-rank-num ${rankCls}">${idx + 1}</div>
          <div class="stats-rank-main">
            <div class="stats-rank-title">
              <span>${escapeHtmlAttr(a.name)}</span>
              ${a.genre ? `<span class="genre-badge">${escapeHtmlAttr(a.genre)}</span>` : ''}
            </div>
          </div>
          <div class="stats-rank-count">${a.plays}</div>
        </div>
        <div class="stats-rank-bar-bg"><div class="stats-rank-bar-fill" style="width:${pct}%"></div></div>
      </div>`;
      })
      .join('');
    topArtistsEl.querySelectorAll('[data-open-artist]').forEach((row) => {
      row.onclick = () => openArtistView(row.dataset.openArtist);
    });
  }

  // Top Tracks
  const topTracks = tracks
    .map((t) => ({ track: t, plays: playCounts[t.id] || 0 }))
    .filter((x) => x.plays > 0)
    .sort((a, b) => b.plays - a.plays)
    .slice(0, 7);
  const maxTrackPlays = topTracks[0]?.plays || 1;
  const topTracksEl = document.getElementById('stats-top-tracks');
  if (topTracks.length === 0) {
    topTracksEl.innerHTML = `<div class="setting-desc">Play some songs to see your top tracks.</div>`;
  } else {
    topTracksEl.innerHTML = topTracks
      .map(({ track, plays }, idx) => {
        const rankCls = idx === 0 ? 'top1' : idx === 1 ? 'top2' : idx === 2 ? 'top3' : '';
        return `
      <div class="stats-rank-card" data-stat-play="${escapeHtmlAttr(track.id)}">
        <div class="stats-rank-top">
          <div class="stats-rank-num ${rankCls}">${idx + 1}</div>
          <div class="stats-rank-main">
            <div class="stats-rank-title">${escapeHtmlAttr(track.title)}</div>
            <div class="stats-rank-sub">${escapeHtmlAttr(track.artist)}</div>
          </div>
          <div class="stats-rank-count">${plays}</div>
        </div>
        <div class="stats-rank-bar-bg"><div class="stats-rank-bar-fill blue" style="width:${(plays / maxTrackPlays) * 100}%"></div></div>
      </div>`;
      })
      .join('');
    topTracksEl.querySelectorAll('[data-stat-play]').forEach((row) => {
      row.onclick = () => {
        const idx = state.tracks.findIndex((t) => t.id === row.dataset.statPlay);
        if (idx >= 0) queue.setQueue(state.tracks, idx);
      };
    });
  }

  // Genre Distribution
  const genreColors = ['#1ed760', '#38bdf8', '#a855f7', '#f59e0b', '#ec4899', '#3b82f6', '#ef4444', '#84cc16'];
  const topGenres = [...genreCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxGenre = topGenres[0]?.[1] || 1;
  const genresEl = document.getElementById('stats-genres');
  if (topGenres.length === 0) {
    genresEl.innerHTML = `<div class="setting-desc">Click "Verify" on tracks to tag genres automatically.</div>`;
  } else {
    genresEl.innerHTML = topGenres
      .map(([g, count], idx) => `
      <div class="stats-genre-item">
        <span class="stats-genre-name" title="${escapeHtmlAttr(g)}">${escapeHtmlAttr(g)}</span>
        <div class="stats-genre-bar"><div style="width:${(count / maxGenre) * 100}%;background:${genreColors[idx % genreColors.length]};"></div></div>
        <span class="stats-genre-val">${count}</span>
      </div>`)
      .join('');
  }

  // Format Breakdown
  document.getElementById('stats-total-lib').textContent = `${tracks.length} TRACKS TOTAL`;
  const fmtColors = ['#ef4444', '#3b82f6', '#1ed760', '#a855f7'];
  const topFmts = [...formatCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const totalLib = Math.max(1, tracks.length);
  document.getElementById('stats-formats').innerHTML = topFmts
    .map(([ext, count], idx) => {
      const pct = ((count / totalLib) * 100).toFixed(1);
      return `
      <div class="stats-genre-item">
        <span class="stats-genre-name">${escapeHtmlAttr(ext)}</span>
        <div class="stats-genre-bar"><div style="width:${pct}%;background:${fmtColors[idx % fmtColors.length]};"></div></div>
        <span class="stats-genre-val">${pct}%</span>
      </div>`;
    })
    .join('');

  // Listening Habits 2x2
  const peakHr = hourly.indexOf(Math.max(...hourly));
  const peakHrFmt = history.length > 0 ? `${peakHr % 12 || 12} ${peakHr >= 12 ? 'PM' : 'AM'}` : '--';
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const peakDay = history.length > 0 ? dayNames[weekday.indexOf(Math.max(...weekday))] : '--';
  document.getElementById('stats-habits').innerHTML = `
    <div class="stats-habit-box"><div class="stats-habit-val">${peakHrFmt}</div><div class="stats-habit-lbl">PEAK HOUR</div></div>
    <div class="stats-habit-box"><div class="stats-habit-val">${peakDay}</div><div class="stats-habit-lbl">FAV DAY</div></div>
    <div class="stats-habit-box"><div class="stats-habit-val">${streakDays}</div><div class="stats-habit-lbl">DAY STREAK</div></div>
    <div class="stats-habit-box"><div class="stats-habit-val">${avgPerDay}</div><div class="stats-habit-lbl">PLAYS/DAY</div></div>
  `;
}

function renderSongs() {
  document.getElementById('songs-count').textContent = `${state.filteredTracks.length} songs`;
  if (state.activeView !== 'songs') return;
  renderTrackRows(document.getElementById('songs-list'), state.filteredTracks);
}

function getAutoPlayPool() {
  const ap = state.settings?.autoPlay || {};
  const selectedIds = new Set(ap.playlistIds || ['favorites']);
  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const poolMap = new Map();

  if (selectedIds.has('all')) {
    for (const t of state.tracks) poolMap.set(t.id, t);
  }
  if (selectedIds.has('favorites')) {
    for (const id of state.settings?.favorites || []) {
      const t = byId.get(id);
      if (t) poolMap.set(t.id, t);
    }
  }
  for (const pl of state.settings?.playlists || []) {
    if (selectedIds.has(pl.id)) {
      for (const id of pl.trackIds || []) {
        const t = byId.get(id);
        if (t) poolMap.set(t.id, t);
      }
    }
  }
  return [...poolMap.values()];
}

function getAutoPlayBatch() {
  const ap = state.settings?.autoPlay || {};
  if (!ap.enabled) return null;
  let pool = getAutoPlayPool();
  if (pool.length === 0) return null;
  if (ap.shuffle !== false) {
    pool = [...pool];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
  }
  return pool.slice(0, 25);
}

function renderAutoPlayView() {
  const ap = state.settings?.autoPlay || { enabled: false, shuffle: true, playlistIds: ['favorites'] };
  const selectedSet = new Set(ap.playlistIds || ['favorites']);
  const enabledEl = document.getElementById('autoplay-queue-enabled');
  const shuffleEl = document.getElementById('autoplay-queue-shuffle');
  const selectAllBtn = document.getElementById('btn-autoplay-select-all');
  const clearAllBtn = document.getElementById('btn-autoplay-clear-all');
  const gridEl = document.getElementById('autoplay-playlists-grid');
  const countEl = document.getElementById('autoplay-pool-count');

  enabledEl.checked = Boolean(ap.enabled);
  shuffleEl.checked = ap.shuffle !== false;

  const pool = getAutoPlayPool();
  countEl.textContent = `${pool.length} TRACKS IN POOL`;

  enabledEl.onchange = async () => {
    const next = { ...ap, enabled: enabledEl.checked };
    state.settings = await window.gobifyAPI.settings.update({ autoPlay: next });
    renderAutoPlayView();
  };
  shuffleEl.onchange = async () => {
    const next = { ...ap, shuffle: shuffleEl.checked };
    state.settings = await window.gobifyAPI.settings.update({ autoPlay: next });
    renderAutoPlayView();
  };

  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const favIds = state.settings?.favorites || [];
  const favCover = favIds.map((id) => byId.get(id)?.coverUrl).find(Boolean);
  const playlists = state.settings?.playlists || [];

  const cards = [
    {
      id: 'favorites',
      name: 'Favorites',
      count: favIds.length,
      cover: favCover,
      icon: '♥'
    },
    {
      id: 'all',
      name: 'All Local Songs',
      count: state.tracks.length,
      cover: state.tracks.find((t) => t.coverUrl)?.coverUrl,
      icon: '♫'
    },
    ...playlists.map((pl) => ({
      id: pl.id,
      name: pl.name,
      count: pl.trackIds.length,
      cover: pl.coverUrl || pl.trackIds.map((id) => byId.get(id)?.coverUrl).find(Boolean),
      icon: '💿'
    }))
  ];

  selectAllBtn.onclick = async () => {
    const next = { ...ap, playlistIds: cards.map((c) => c.id) };
    state.settings = await window.gobifyAPI.settings.update({ autoPlay: next });
    renderAutoPlayView();
  };
  clearAllBtn.onclick = async () => {
    const next = { ...ap, playlistIds: [] };
    state.settings = await window.gobifyAPI.settings.update({ autoPlay: next });
    renderAutoPlayView();
  };

  gridEl.innerHTML = cards
    .map((c) => {
      const isSelected = selectedSet.has(c.id);
      return `
      <div class="track-card ${isSelected ? 'ap-card-selected' : ''}" data-ap-pl="${escapeHtmlAttr(c.id)}" style="position:relative;">
        ${isSelected ? `<span class="ap-card-badge">ACTIVE</span>` : ''}
        <div class="track-card-art">${c.cover ? `<img src="${escapeHtmlAttr(c.cover)}" />` : c.icon}</div>
        <div class="track-card-title">${escapeHtmlAttr(c.name)}</div>
        <div class="track-card-sub">${c.count} tracks</div>
      </div>`;
    })
    .join('');

  gridEl.querySelectorAll('[data-ap-pl]').forEach((card) => {
    card.onclick = async () => {
      const id = card.dataset.apPl;
      const nextSet = new Set(selectedSet);
      if (nextSet.has(id)) nextSet.delete(id);
      else nextSet.add(id);
      const next = { ...ap, playlistIds: [...nextSet] };
      state.settings = await window.gobifyAPI.settings.update({ autoPlay: next });
      renderAutoPlayView();
    };
  });
}

function updateQueueRemainingLabel(curTime = null, curDur = null) {
  const countEl = document.getElementById('queue-count');
  if (!countEl) return;
  const current = queue.currentTrack;
  if (!current) {
    countEl.textContent = '0 up next';
    return;
  }
  const upNext = queue.queue.slice(queue.index + 1);
  const activeDur = Number.isFinite(curDur) && curDur > 0 ? curDur : (Number(current.duration) || 0);
  const elapsed = Number.isFinite(curTime) && curTime >= 0
    ? curTime
    : (audio?.deckA?.currentTime || audio?.currentTime || 0);
  const currentRemaining = Math.max(0, activeDur - Math.min(activeDur, elapsed));
  const totalQueueSec = currentRemaining + upNext.reduce((sum, t) => sum + (Number(t.duration) || 0), 0);
  const totalQueueLabel = totalQueueSec > 0 && totalQueueSec < 60
    ? `${Math.round(totalQueueSec)}s`
    : formatTotalDuration(totalQueueSec);
  countEl.textContent = `${upNext.length} up next · ${totalQueueLabel} left`;
}

function renderQueueView() {
  const nowEl = document.getElementById('queue-now-playing');
  const listEl = document.getElementById('queue-list');
  const clearBtn = document.getElementById('btn-clear-queue');
  const favSet = new Set(state.settings.favorites || []);

  const current = queue.currentTrack;
  if (!current) {
    nowEl.innerHTML = `<div style="color:var(--text-muted);font-size:13px;">Nothing currently playing.</div>`;
    listEl.innerHTML = '';
    if (clearBtn) clearBtn.disabled = true;
    updateQueueRemainingLabel();
    return;
  }

  nowEl.innerHTML = `
    <div class="song-row playing" data-track-id="${escapeHtmlAttr(current.id)}" draggable="true">
      <span style="font-size:11px;color:var(--accent);text-align:center;">▶</span>
      <div class="song-thumb">${current.coverUrl ? `<img src="${escapeHtmlAttr(current.coverUrl)}" />` : ICON_NOTE}</div>
      <div style="min-width:0;">
        <div class="song-title">${escapeHtmlAttr(current.title)}${onlineBadgeHtml(current)}</div>
        <div class="song-meta">
          <span class="clickable-artist" data-open-artist="${escapeHtmlAttr(current.artist)}">${escapeHtmlAttr(current.artist)}</span>
          ${current.genre ? `<span class="genre-badge">${escapeHtmlAttr(current.genre)}</span>` : ''}
        </div>
      </div>
      <div class="song-album">${current.album ? `<span class="song-album-pill">${escapeHtmlAttr(current.album)}</span>` : ''}</div>
      <div class="song-meta" style="text-align:right;">${formatTime(current.duration)}</div>
      <div class="song-actions">
        <button class="icon-btn ${favSet.has(current.id) ? 'active' : ''}" title="Favorite" data-fav="${escapeHtmlAttr(current.id)}">${favSet.has(current.id) ? '♥' : '♡'}</button>
        <button class="icon-btn" title="Add to Playlist" data-add-pl="${escapeHtmlAttr(current.id)}">＋</button>
      </div>
    </div>`;

  const nowRow = nowEl.querySelector('.song-row');
  if (nowRow) {
    nowRow.onclick = (e) => {
      const artistEl = e.target.closest('[data-open-artist]');
      if (artistEl) openArtistView(artistEl.dataset.openArtist);
    };
    nowRow.oncontextmenu = (e) => {
      e.preventDefault();
      showTrackContextMenu(e.clientX, e.clientY, current, queue.queue);
    };
    nowRow.ondragstart = (e) => {
      draggedTrackId = current.id;
      draggedPlaylistId = null;
      nowRow.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', current.id);
      }
    };
    nowRow.ondragend = () => {
      draggedTrackId = null;
      clearDragHighlights();
    };
  }

  const upNext = queue.queue.slice(queue.index + 1);
  if (clearBtn) clearBtn.disabled = upNext.length === 0;
  updateQueueRemainingLabel();

  if (upNext.length === 0) {
    listEl.innerHTML = `<div style="color:var(--text-muted);font-size:13px;">Queue is empty. Play a playlist or click ⤵ on any song to queue it next.</div>`;
  } else {
    let draggedQAbs = null;
    listEl.innerHTML = upNext
      .map(
        (t, i) => `
      <div class="song-row" data-q-abs="${queue.index + 1 + i}" data-track-id="${escapeHtmlAttr(t.id)}" draggable="true">
        <span style="font-size:12px;color:var(--text-muted);text-align:center;">${i + 1}</span>
        <div class="song-thumb">${t.coverUrl ? `<img src="${escapeHtmlAttr(t.coverUrl)}" loading="lazy" />` : ICON_NOTE}</div>
        <div style="min-width:0;">
          <div class="song-title">${escapeHtmlAttr(t.title)}${onlineBadgeHtml(t)}</div>
          <div class="song-meta">
            <span class="clickable-artist" data-open-artist="${escapeHtmlAttr(t.artist)}">${escapeHtmlAttr(t.artist)}</span>
            ${t.genre ? `<span class="genre-badge">${escapeHtmlAttr(t.genre)}</span>` : ''}
          </div>
        </div>
        <div class="song-album">${t.album ? `<span class="song-album-pill">${escapeHtmlAttr(t.album)}</span>` : ''}</div>
        <div class="song-meta" style="text-align:right;">${formatTime(t.duration)}</div>
        <div class="song-actions">
          <button class="icon-btn ${favSet.has(t.id) ? 'active' : ''}" title="Favorite" data-fav="${escapeHtmlAttr(t.id)}">${favSet.has(t.id) ? '♥' : '♡'}</button>
          <button class="icon-btn" title="Add to Playlist" data-add-pl="${escapeHtmlAttr(t.id)}">＋</button>
          <button class="icon-btn" title="Remove from Queue" data-q-rm="${queue.index + 1 + i}">✕</button>
        </div>
      </div>`
      )
      .join('');

    listEl.querySelectorAll('.song-row').forEach((row) => {
      const absIdx = parseInt(row.dataset.qAbs, 10);
      const track = queue.queue[absIdx];
      row.onclick = (e) => {
        const artistEl = e.target.closest('[data-open-artist]');
        if (artistEl) {
          openArtistView(artistEl.dataset.openArtist);
          return;
        }
        if (e.target.closest('.song-actions')) return;
        queue.jumpTo(absIdx);
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (track) showTrackContextMenu(e.clientX, e.clientY, track, queue.queue);
      };
      row.ondragstart = (e) => {
        draggedQAbs = absIdx;
        draggedTrackId = track?.id || null;
        draggedPlaylistId = null;
        row.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'copyMove';
          e.dataTransfer.setData('text/plain', draggedTrackId || '');
        }
      };
      row.ondragend = () => {
        draggedQAbs = null;
        draggedTrackId = null;
        clearDragHighlights();
      };
      row.ondragover = (e) => {
        if (draggedQAbs === null || draggedQAbs === absIdx) return;
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const isTop = e.clientY < rect.top + rect.height / 2;
        row.classList.toggle('drag-over-top', isTop);
        row.classList.toggle('drag-over-bottom', !isTop);
      };
      row.ondragleave = (e) => {
        if (e.relatedTarget && row.contains(e.relatedTarget)) return;
        row.classList.remove('drag-over-top', 'drag-over-bottom');
      };
      row.ondrop = (e) => {
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const insertBefore = e.clientY < rect.top + rect.height / 2;
        const fromAbs = draggedQAbs;
        draggedQAbs = null;
        draggedTrackId = null;
        clearDragHighlights();
        if (fromAbs === null || fromAbs === absIdx) return;

        const [moved] = queue.queue.splice(fromAbs, 1);
        let targetAbs = fromAbs < absIdx ? absIdx - 1 : absIdx;
        if (!insertBefore) targetAbs += 1;
        targetAbs = Math.max(queue.index + 1, Math.min(queue.queue.length, targetAbs));
        queue.queue.splice(targetAbs, 0, moved);
        renderQueueView();
      };
    });

    listEl.querySelectorAll('[data-q-rm]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        queue.removeAt(parseInt(btn.dataset.qRm, 10));
        renderQueueView();
      };
    });
  }

  [nowEl, listEl].forEach((panel) => {
    panel.querySelectorAll('[data-fav]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const id = btn.dataset.fav;
        const favs = new Set(state.settings.favorites || []);
        if (favs.has(id)) favs.delete(id);
        else favs.add(id);
        state.settings = await window.gobifyAPI.settings.update({ favorites: [...favs] });
        renderQueueView();
      };
    });
    panel.querySelectorAll('[data-add-pl]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const track = state.tracks.find((t) => t.id === btn.dataset.addPl);
        if (!track) return;
        const rect = btn.getBoundingClientRect();
        showAddToPlaylistMenu(rect.left, rect.bottom + 4, track);
      };
    });
  });
}

function renderPlaylistView() {
  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const isFav = state.activePlaylistId === 'favorites';
  const playlists = state.settings.playlists || [];
  const pl = isFav ? null : playlists.find((p) => p.id === state.activePlaylistId);

  if (!isFav && !pl) {
    state.activePlaylistId = 'favorites';
    return renderPlaylistView();
  }

  const trackIds = isFav ? state.settings.favorites || [] : pl.trackIds;
  const tracks = trackIds.map((id) => byId.get(id)).filter(Boolean);

  if (playlistSlideshowTimer) {
    clearInterval(playlistSlideshowTimer);
    playlistSlideshowTimer = null;
  }

  const coverSet = new Set();
  if (!isFav && pl.coverUrl) coverSet.add(pl.coverUrl);
  for (const t of tracks) {
    if (t.coverUrl) coverSet.add(t.coverUrl);
  }
  const uniqueCovers = [...coverSet];

  const heroArtEl = document.getElementById('playlist-hero-art');
  if (!isFav && pl.coverUrl) {
    heroArtEl.innerHTML = `<img class="pl-slide-img active" src="${escapeHtmlAttr(pl.coverUrl)}" />`;
  } else if (uniqueCovers.length === 0) {
    heroArtEl.innerHTML = isFav ? '♥' : '💿';
  } else if (uniqueCovers.length === 1) {
    heroArtEl.innerHTML = `<img class="pl-slide-img active" src="${escapeHtmlAttr(uniqueCovers[0])}" />`;
  } else {
    heroArtEl.innerHTML = `
      <img class="pl-slide-img active" src="${escapeHtmlAttr(uniqueCovers[0])}" />
      <img class="pl-slide-img" src="${escapeHtmlAttr(uniqueCovers[1])}" />
    `;
    let slideIdx = 0;
    let activeLayer = 0;
    playlistSlideshowTimer = setInterval(() => {
      if (state.activeView !== 'playlists' || !heroArtEl.isConnected) {
        clearInterval(playlistSlideshowTimer);
        playlistSlideshowTimer = null;
        return;
      }
      const imgs = heroArtEl.querySelectorAll('img.pl-slide-img');
      if (imgs.length < 2) return;
      slideIdx = (slideIdx + 1) % uniqueCovers.length;
      const nextLayer = activeLayer === 0 ? 1 : 0;
      imgs[nextLayer].src = uniqueCovers[slideIdx];
      imgs[nextLayer].classList.add('active');
      imgs[activeLayer].classList.remove('active');
      activeLayer = nextLayer;
    }, 3200);
  }
  document.getElementById('playlist-hero-title').textContent = isFav ? 'Favorites' : pl.name;
  document.getElementById('playlist-hero-count').textContent = `${tracks.length} TRACKS`;

  const uniqueArtists = [...new Set(tracks.map((t) => t.artist).filter((a) => a && a !== 'Unknown Artist'))].slice(0, 6);
  const featEl = document.getElementById('playlist-featuring');
  featEl.innerHTML = uniqueArtists.map((a) => `<button class="artist-pill" data-open-artist="${escapeHtmlAttr(a)}">${escapeHtmlAttr(a)}</button>`).join('');
  featEl.querySelectorAll('[data-open-artist]').forEach((b) => {
    b.onclick = () => openArtistView(b.dataset.openArtist);
  });

  const playCounts = state.settings.playCounts || {};
  const totalPlays = tracks.reduce((acc, t) => acc + (playCounts[t.id] || 0), 0);
  const totalSec = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
  const avg = tracks.length > 0 ? (totalPlays / tracks.length).toFixed(1) : '0.0';

  document.getElementById('pl-stat-plays').textContent = String(totalPlays);
  document.getElementById('pl-stat-time').textContent = formatTotalDuration(totalSec);
  document.getElementById('pl-stat-avg').textContent = avg;

  document.getElementById('btn-play-playlist').onclick = () => {
    if (tracks.length > 0) {
      setPlayingPlaylist(state.activePlaylistId);
      queue.setQueue(tracks, 0);
    }
  };
  document.getElementById('btn-shuffle-playlist').onclick = () => {
    if (tracks.length === 0) return;
    if (!queue.shuffle) {
      queue.toggleShuffle();
      document.getElementById('btn-shuffle').classList.add('active');
    }
    setPlayingPlaylist(state.activePlaylistId);
    queue.setQueue(tracks, Math.floor(Math.random() * tracks.length));
  };

  const dlOnlinePlBtn = document.getElementById('btn-download-playlist-online');
  const onlinePlTracks = tracks.filter((t) => isOnlineTrack(t));
  const canDlOnlinePl = Boolean(
    state.onlineKeyApi?.downloadOnlineTracks &&
    (typeof state.onlineKeyApi.isEnabled !== 'function' || state.onlineKeyApi.isEnabled())
  );
  if (dlOnlinePlBtn) {
    dlOnlinePlBtn.style.display = canDlOnlinePl && onlinePlTracks.length > 0 ? 'inline-flex' : 'none';
    dlOnlinePlBtn.disabled = false;
    dlOnlinePlBtn.textContent = `⬇ Download All (${onlinePlTracks.length})`;
    dlOnlinePlBtn.onclick = async () => {
      if (!canDlOnlinePl || onlinePlTracks.length === 0) return;
      dlOnlinePlBtn.disabled = true;
      dlOnlinePlBtn.textContent = `Downloading ${onlinePlTracks.length}…`;
      const done = await state.onlineKeyApi.downloadOnlineTracks(onlinePlTracks);
      dlOnlinePlBtn.textContent = `✓ Downloaded ${done}/${onlinePlTracks.length}`;
      dlOnlinePlBtn.disabled = false;
      renderPlaylistView();
    };
  }

  renderTrackRows(document.getElementById('playlist-tracks'), tracks, {
    showRemove: true,
    onRemove: async (id) => {
      if (isFav) {
        const favs = (state.settings.favorites || []).filter((x) => x !== id);
        state.settings = await window.gobifyAPI.settings.update({ favorites: favs });
      } else {
        pl.trackIds = pl.trackIds.filter((x) => x !== id);
        state.settings = await window.gobifyAPI.settings.update({ playlists });
      }
      renderPlaylistView();
    }
  });

  const mainScroll = document.querySelector('.main-scroll');
  if (mainScroll) {
    const savedY = state.playlistScrollMap.get(state.activePlaylistId) || 0;
    requestAnimationFrame(() => {
      mainScroll.scrollTop = savedY;
    });
  }
}

function normCatalogText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findLocalCatalogMatch(ct, pool = state.tracks) {
  const nt = normCatalogText(ct?.title);
  const na = normCatalogText(ct?.artist);
  if (!nt) return null;
  return (pool || []).find((lt) => {
    const ltitle = normCatalogText(lt.title);
    const lartist = normCatalogText(lt.artist);
    if (!ltitle) return false;
    if (ltitle === nt && (!na || !lartist || lartist.includes(na) || na.includes(lartist) || lartist.split(' ')[0] === na.split(' ')[0])) {
      return true;
    }
    return false;
  }) || null;
}

async function openArtistView(artistName) {
  if (!artistName || artistName === 'Unknown Artist') return;
  state.activeArtist = artistName;
  switchView('artist');

  document.getElementById('artist-hero-name').textContent = artistName;
  document.getElementById('artist-hero-meta').textContent = 'Checking local library & catalog...';
  document.getElementById('artist-hero-art').innerHTML = '🎤';
  document.getElementById('artist-albums-grid').innerHTML = '';
  document.getElementById('artist-catalog-tracks').innerHTML = '';

  const norm = artistName.toLowerCase();
  const localTracks = state.tracks.filter((t) => t.artist.toLowerCase().includes(norm));
  renderTrackRows(document.getElementById('artist-local-tracks'), localTracks);

  const importedProfile = (state.settings.artistProfiles || {})[norm.replace(/[^a-z0-9]+/g, ' ').trim()];
  if (importedProfile) {
    if (importedProfile.image) {
      document.getElementById('artist-hero-art').innerHTML = `<img src="${escapeHtmlAttr(importedProfile.image)}" />`;
    }
    if (importedProfile.genre) {
      document.getElementById('artist-hero-meta').textContent = `${importedProfile.genre} · ${localTracks.length} local tracks`;
    }
  }

  document.getElementById('btn-play-artist').onclick = () => {
    if (localTracks.length > 0) queue.setQueue(localTracks, 0);
  };
  const rescanArtistBtn = document.getElementById('btn-rescan-artist');
  if (rescanArtistBtn) {
    rescanArtistBtn.disabled = false;
    rescanArtistBtn.textContent = '↻ Rescan Artist';
    rescanArtistBtn.onclick = async () => {
      rescanArtistBtn.disabled = true;
      rescanArtistBtn.textContent = 'Rescanning…';
      for (const lt of localTracks) {
        await verifyAndEnrichTrack(lt, { forceMissingArt: true });
      }
      await openArtistView(artistName);
    };
  }
  const playAllArtistBtn = document.getElementById('btn-play-artist-all');
  const dlAllArtistBtn = document.getElementById('btn-download-artist-all');
  if (playAllArtistBtn) playAllArtistBtn.style.display = 'none';
  if (dlAllArtistBtn) dlAllArtistBtn.style.display = 'none';

  const catalog = await window.gobifyAPI.itunes.getArtistCatalog(artistName);
  if (!catalog) {
    document.getElementById('artist-hero-meta').textContent = `${localTracks.length} local tracks`;
    return;
  }

  document.getElementById('artist-hero-name').textContent = catalog.artist;
  const totalSongs = catalog.totalDiscographySongs || catalog.tracks.length;
  const totalAlbums = catalog.totalAlbums || catalog.albums.length;
  document.getElementById('artist-hero-meta').textContent = `${catalog.genre || 'Artist'} · ${localTracks.length} local · ${totalSongs} discography songs · ${totalAlbums} albums`;
  if (catalog.artworkUrl) {
    document.getElementById('artist-hero-art').innerHTML = `<img src="${escapeHtmlAttr(catalog.artworkUrl)}" />`;
  }

  const catalogAlbums = catalog.albums;
  const catalogTracks = catalog.tracks.slice(0, 15);
  const canStreamCatalog = Boolean(
    state.onlineKeyApi?.resolveTrackStream &&
    (typeof state.onlineKeyApi.isEnabled !== 'function' || state.onlineKeyApi.isEnabled())
  );

  if (playAllArtistBtn) {
    playAllArtistBtn.style.display = canStreamCatalog && (localTracks.length > 0 || catalogTracks.length > 0) ? 'inline-flex' : 'none';
    playAllArtistBtn.onclick = () => {
      const localTitles = new Set(localTracks.map((t) => t.title.toLowerCase()));
      const onlineOnes = catalogTracks
        .filter((ct) => !localTitles.has(ct.title.toLowerCase()))
        .map((ct, idx) => ({
          id: `yt-cat-${Date.now()}-${idx}`,
          title: ct.title,
          artist: ct.artist,
          album: ct.album || '',
          genre: ct.genre || '',
          duration: ct.duration || 0,
          coverUrl: ct.artworkUrl || null,
          streamUrl: '',
          sourceUrl: '',
          isOnline: true
        }));
      const combined = [...localTracks, ...onlineOnes];
      if (combined.length > 0) {
        setPlayingPlaylist(null);
        queue.setQueue(combined, 0);
      }
    };
  }

  const missingCatalogTracks = catalogTracks.filter((ct) => !findLocalCatalogMatch(ct, localTracks));

  if (dlAllArtistBtn) {
    dlAllArtistBtn.style.display = canStreamCatalog && catalogTracks.length > 0 ? 'inline-flex' : 'none';
    dlAllArtistBtn.disabled = missingCatalogTracks.length === 0;
    dlAllArtistBtn.textContent = missingCatalogTracks.length === 0 ? 'All Installed ✓' : `⬇ Download Missing (${missingCatalogTracks.length})`;
    dlAllArtistBtn.onclick = async () => {
      if (!canStreamCatalog || missingCatalogTracks.length === 0) return;
      dlAllArtistBtn.disabled = true;
      let okCount = 0;
      for (let i = 0; i < missingCatalogTracks.length; i++) {
        dlAllArtistBtn.textContent = `Downloading ${i + 1}/${missingCatalogTracks.length}…`;
        const ok = await state.onlineKeyApi.downloadCatalogTrack(missingCatalogTracks[i]);
        if (ok) okCount++;
      }
      dlAllArtistBtn.textContent = `Downloaded ${okCount}/${missingCatalogTracks.length}`;
      dlAllArtistBtn.disabled = false;
    };
  }

  const dlAllBtn = document.getElementById('btn-artist-download-all');
  if (dlAllBtn) {
    dlAllBtn.style.display = canStreamCatalog && catalogTracks.length > 0 ? 'inline-flex' : 'none';
    dlAllBtn.disabled = missingCatalogTracks.length === 0;
    dlAllBtn.textContent = missingCatalogTracks.length === 0 ? 'All Installed ✓' : `⬇ Download Missing (${missingCatalogTracks.length})`;
    dlAllBtn.onclick = async () => {
      if (!canStreamCatalog || missingCatalogTracks.length === 0) return;
      dlAllBtn.disabled = true;
      let okCount = 0;
      for (let i = 0; i < missingCatalogTracks.length; i++) {
        dlAllBtn.textContent = `Downloading ${i + 1}/${missingCatalogTracks.length}…`;
        const ok = await state.onlineKeyApi.downloadCatalogTrack(missingCatalogTracks[i]);
        if (ok) okCount++;
      }
      dlAllBtn.textContent = `Downloaded ${okCount}/${missingCatalogTracks.length}`;
      dlAllBtn.disabled = false;
    };
  }

  const albumsEl = document.getElementById('artist-albums-grid');
  albumsEl.innerHTML = catalogAlbums
    .map(
      (alb, idx) => `
      <div class="track-card" data-alb-idx="${idx}">
        <div class="track-card-art">${alb.artworkUrl ? `<img src="${escapeHtmlAttr(alb.artworkUrl)}" />` : '💿'}</div>
        <div class="track-card-title">${escapeHtmlAttr(alb.name)}</div>
        <div class="track-card-sub">${escapeHtmlAttr(alb.year || '')}${alb.trackCount ? ` · ${alb.trackCount} tracks` : ''}</div>
      </div>`
    )
    .join('');

  albumsEl.onwheel = (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      albumsEl.scrollLeft += e.deltaY;
    }
  };

  albumsEl.querySelectorAll('[data-alb-idx]').forEach((card) => {
    const alb = catalogAlbums[parseInt(card.dataset.albIdx, 10)];
    if (!alb) return;
    card.onclick = () => {
      openAlbumView(catalog.artist, alb, catalog.tracks);
    };
    if (canStreamCatalog) {
      card.oncontextmenu = (e) => {
        e.preventDefault();
        const menu = document.getElementById('context-menu');
        if (!menu) return;
        menu.innerHTML = `
          <div class="ctx-item" id="ctx-alb-open">Open Album</div>
          <div class="ctx-item" id="ctx-alb-dl">⬇ Download Album (${escapeHtmlAttr(alb.name)})</div>
        `;
        positionContextMenu(menu, e.clientX, e.clientY);
        menu.querySelector('#ctx-alb-open').onclick = () => {
          menu.classList.add('hidden');
          openAlbumView(catalog.artist, alb, catalog.tracks);
        };
        menu.querySelector('#ctx-alb-dl').onclick = async () => {
          menu.classList.add('hidden');
          const albTracks = alb.id
            ? await window.gobifyAPI.itunes.getAlbumTracks(alb.id)
            : catalog.tracks.filter((t) => (t.album || '').toLowerCase() === (alb.name || '').toLowerCase());
          await state.onlineKeyApi.downloadAlbum?.(catalog.artist, alb.name, albTracks);
        };
      };
    }
  });

  const catalogLocalMatches = catalogTracks.map((ct) => findLocalCatalogMatch(ct, localTracks));

  document.getElementById('artist-catalog-tracks').innerHTML = catalogTracks
    .map((ct, i) => {
      const localMatch = catalogLocalMatches[i];
      const canPlayRow = Boolean(localMatch || canStreamCatalog);
      return `
      <div class="song-row" data-cat-idx="${i}">
        <span style="font-size:12px;color:var(--text-muted);text-align:center;">${i + 1}</span>
        <div class="song-thumb">${ct.artworkUrl ? `<img src="${escapeHtmlAttr(ct.artworkUrl)}" />` : ICON_NOTE}</div>
        <div style="min-width:0;">
          <div class="song-title">${escapeHtmlAttr(ct.title)}${!localMatch && canStreamCatalog ? onlineBadgeHtml({ isOnline: true }) : ''}</div>
          <div class="song-meta">${escapeHtmlAttr(ct.artist)} ${ct.genre ? `<span class="genre-badge">${escapeHtmlAttr(ct.genre)}</span>` : ''}</div>
        </div>
        <div class="song-meta">${localMatch ? `<span class="song-album-pill" style="border-color:rgba(74,222,128,0.45);color:#4ade80;">IN LIBRARY ✓</span>` : escapeHtmlAttr(ct.album)}</div>
        <div class="song-meta" style="text-align:right;padding-right:16px;font-family:var(--font-mono);">${formatTime(ct.duration)}</div>
        <div class="song-actions" ${canPlayRow ? 'style="opacity:1;gap:6px;"' : ''}>
          ${canPlayRow ? `<button class="icon-btn" data-cat-play="${i}" title="${localMatch ? 'Play Local' : 'Stream Now'}">▶</button>` : ''}
          ${canPlayRow ? `<button class="icon-btn" data-cat-queue="${i}" title="Queue Next">⤵</button>` : ''}
          ${!localMatch && canStreamCatalog ? `<button class="icon-btn" data-cat-dl="${i}" title="Download MP3">⬇</button>` : (!canPlayRow ? `<span style="font-size:10px;color:var(--text-muted);">CATALOG</span>` : '')}
        </div>
      </div>`;
    })
    .join('');

  const catEl = document.getElementById('artist-catalog-tracks');
  const buildCatalogQueueList = () => catalogTracks.map((ct, i) => {
    const lm = catalogLocalMatches[i];
    if (lm) return lm;
    return {
      id: `yt-cat-${Date.now()}-${i}`,
      title: ct.title,
      artist: ct.artist,
      album: ct.album || '',
      genre: ct.genre || '',
      duration: ct.duration || 0,
      coverUrl: ct.artworkUrl || null,
      streamUrl: '',
      sourceUrl: '',
      isOnline: true
    };
  });

  catEl.querySelectorAll('.song-row[data-cat-idx]').forEach((row) => {
    row.onclick = (e) => {
      if (e.target.closest('.song-actions')) return;
      const idx = parseInt(row.dataset.catIdx, 10);
      const lm = catalogLocalMatches[idx];
      if (!lm && !canStreamCatalog) return;
      const list = buildCatalogQueueList().filter((t) => !t.isOnline || canStreamCatalog);
      const targetTrack = lm || list.find((t) => t.title === catalogTracks[idx]?.title);
      const pIdx = Math.max(0, list.indexOf(targetTrack));
      if (list.length > 0) {
        setPlayingPlaylist(null);
        queue.setQueue(list, pIdx);
      }
    };
  });

  catEl.querySelectorAll('[data-cat-play]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.catPlay, 10);
      const lm = catalogLocalMatches[idx];
      if (lm) {
        setPlayingPlaylist(null);
        queue.setQueue([lm], 0);
        return;
      }
      if (!canStreamCatalog) return;
      const list = buildCatalogQueueList();
      if (list[idx]) {
        setPlayingPlaylist(null);
        queue.setQueue(list, idx);
      }
    };
  });

  catEl.querySelectorAll('[data-cat-queue]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.catQueue, 10);
      const lm = catalogLocalMatches[idx];
      if (lm) {
        queue.enqueueNext(lm);
        if (state.activeView === 'queue') renderQueueView();
        return;
      }
      if (!canStreamCatalog) return;
      const ct = catalogTracks[idx];
      if (!ct) return;
      queue.enqueueNext({
        id: `yt-cat-${Date.now()}-${idx}`,
        title: ct.title,
        artist: ct.artist,
        album: ct.album || '',
        genre: ct.genre || '',
        duration: ct.duration || 0,
        coverUrl: ct.artworkUrl || null,
        streamUrl: '',
        sourceUrl: '',
        isOnline: true
      });
      if (state.activeView === 'queue') renderQueueView();
    };
  });

  if (canStreamCatalog) {

    catEl.querySelectorAll('[data-cat-dl]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const ct = catalogTracks[parseInt(btn.dataset.catDl, 10)];
        if (!ct) return;
        btn.disabled = true;
        btn.textContent = '…';
        const ok = await state.onlineKeyApi.downloadCatalogTrack(ct);
        btn.textContent = ok ? '✓' : '!';
        btn.disabled = false;
      };
    });
  }
}

async function openAlbumView(artistName, albumObj, fallbackTracks = []) {
  if (!albumObj) return;
  switchView('album');

  const artEl = document.getElementById('album-hero-art');
  const titleEl = document.getElementById('album-hero-title');
  const metaEl = document.getElementById('album-hero-meta');
  const listEl = document.getElementById('album-tracks-list');
  const backBtn = document.getElementById('btn-album-back');
  const playBtn = document.getElementById('btn-album-play');
  const shuffleBtn = document.getElementById('btn-album-shuffle');
  const dlBtn = document.getElementById('btn-album-download');

  artEl.innerHTML = albumObj.artworkUrl ? `<img src="${escapeHtmlAttr(albumObj.artworkUrl)}" />` : '💿';
  titleEl.textContent = albumObj.name || 'Album';
  metaEl.textContent = `${artistName}${albumObj.year ? ` · ${albumObj.year}` : ''} · Loading tracks…`;
  listEl.innerHTML = `<div style="color:var(--text-secondary);font-size:13px;">Loading album tracks…</div>`;
  backBtn.onclick = () => openArtistView(artistName);

  const canStream = Boolean(
    state.onlineKeyApi?.resolveTrackStream &&
    (typeof state.onlineKeyApi.isEnabled !== 'function' || state.onlineKeyApi.isEnabled())
  );

  let tracks = albumObj.id ? await window.gobifyAPI.itunes.getAlbumTracks(albumObj.id) : [];
  if (!tracks || tracks.length === 0) {
    tracks = (fallbackTracks || []).filter(
      (t) => (t.album || '').toLowerCase() === (albumObj.name || '').toLowerCase()
    );
  }

  const totalSec = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
  metaEl.textContent = `${artistName}${albumObj.year ? ` · ${albumObj.year}` : ''} · ${tracks.length} tracks · ${formatTotalDuration(totalSec)}`;

  const resolvedTracks = tracks.map((ct, idx) => {
    const localMatch = findLocalCatalogMatch(ct, state.tracks);
    if (localMatch) return localMatch;
    return {
      id: `yt-alb-${albumObj.id || Date.now()}-${idx}`,
      title: ct.title,
      artist: ct.artist || artistName,
      album: albumObj.name || '',
      genre: ct.genre || '',
      duration: ct.duration || 0,
      coverUrl: ct.artworkUrl || albumObj.artworkUrl || null,
      streamUrl: '',
      sourceUrl: '',
      isOnline: true
    };
  });

  const playable = resolvedTracks.filter((t) => !t.isOnline || canStream);
  playBtn.style.display = playable.length > 0 ? 'inline-flex' : 'none';
  shuffleBtn.style.display = playable.length > 0 ? 'inline-flex' : 'none';
  const missingAlbumTracks = tracks.filter((ct) => !findLocalCatalogMatch(ct, state.tracks));
  dlBtn.style.display = canStream && tracks.length > 0 ? 'inline-flex' : 'none';
  dlBtn.disabled = missingAlbumTracks.length === 0;
  dlBtn.textContent = missingAlbumTracks.length === 0 ? 'All Installed ✓' : `⬇ Download Missing (${missingAlbumTracks.length})`;

  playBtn.onclick = () => {
    if (playable.length > 0) {
      setPlayingPlaylist(null);
      queue.setQueue(playable, 0);
    }
  };
  shuffleBtn.onclick = () => {
    if (playable.length === 0) return;
    if (!queue.shuffle) {
      queue.toggleShuffle();
      document.getElementById('btn-shuffle').classList.add('active');
    }
    setPlayingPlaylist(null);
    queue.setQueue(playable, Math.floor(Math.random() * playable.length));
  };
  dlBtn.onclick = async () => {
    if (!canStream || missingAlbumTracks.length === 0) return;
    dlBtn.disabled = true;
    dlBtn.textContent = `Downloading ${missingAlbumTracks.length} missing…`;
    const ok = await state.onlineKeyApi.downloadAlbum?.(artistName, albumObj.name, missingAlbumTracks);
    dlBtn.textContent = ok ? '✓ Album Downloaded' : 'Download Failed';
    dlBtn.disabled = false;
  };

  if (resolvedTracks.length === 0) {
    listEl.innerHTML = `<div style="color:var(--text-muted);font-size:13px;">No tracks found for this album.</div>`;
    return;
  }

  listEl.innerHTML = resolvedTracks.map((t, i) => {
    const canPlayRow = !t.isOnline || canStream;
    return `
      <div class="song-row" data-alb-row="${i}">
        <span style="font-size:12px;color:var(--text-muted);text-align:center;">${i + 1}</span>
        <div class="song-thumb">${t.coverUrl ? `<img src="${escapeHtmlAttr(t.coverUrl)}" loading="lazy" />` : ICON_NOTE}</div>
        <div style="min-width:0;">
          <div class="song-title">${escapeHtmlAttr(t.title)}${t.isOnline ? onlineBadgeHtml(t) : ''}</div>
          <div class="song-meta">${escapeHtmlAttr(t.artist)}${t.genre ? ` <span class="genre-badge">${escapeHtmlAttr(t.genre)}</span>` : ''}</div>
        </div>
        <div class="song-album"><span class="song-album-pill">${t.isOnline ? (canStream ? 'ONLINE' : 'LOCAL ONLY') : 'IN LIBRARY'}</span></div>
        <div class="song-meta" style="text-align:right;padding-right:16px;font-family:var(--font-mono);">${formatTime(t.duration)}</div>
        <div class="song-actions" ${canPlayRow ? 'style="opacity:1;gap:6px;"' : ''}>
          ${canPlayRow ? `<button class="icon-btn" data-alb-play="${i}" title="Play">▶</button>` : ''}
          ${canPlayRow ? `<button class="icon-btn" data-alb-queue="${i}" title="Queue Next">⤵</button>` : ''}
          ${t.isOnline && canStream ? `<button class="icon-btn" data-alb-dl-one="${i}" title="Download MP3">⬇</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.song-row[data-alb-row]').forEach((row) => {
    row.onclick = (e) => {
      if (e.target.closest('.song-actions')) return;
      const idx = parseInt(row.dataset.albRow, 10);
      const clicked = resolvedTracks[idx];
      if (!clicked || (clicked.isOnline && !canStream)) return;
      const pIdx = playable.indexOf(clicked);
      if (pIdx >= 0) {
        setPlayingPlaylist(null);
        queue.setQueue(playable, pIdx);
      }
    };
  });

  listEl.querySelectorAll('[data-alb-play]').forEach((btn) => {
    btn.onclick = () => {
      const idx = parseInt(btn.dataset.albPlay, 10);
      if (playable.length > 0) {
        const clicked = resolvedTracks[idx];
        const pIdx = playable.indexOf(clicked);
        setPlayingPlaylist(null);
        queue.setQueue(playable, pIdx >= 0 ? pIdx : 0);
      }
    };
  });
  listEl.querySelectorAll('[data-alb-queue]').forEach((btn) => {
    btn.onclick = () => {
      const t = resolvedTracks[parseInt(btn.dataset.albQueue, 10)];
      if (t) queue.enqueueNext(t);
    };
  });
  listEl.querySelectorAll('[data-alb-dl-one]').forEach((btn) => {
    btn.onclick = async () => {
      const ct = tracks[parseInt(btn.dataset.albDlOne, 10)];
      if (!ct || !canStream) return;
      btn.disabled = true;
      btn.textContent = '…';
      const ok = await state.onlineKeyApi.downloadCatalogTrack(ct);
      btn.textContent = ok ? '✓' : '!';
      btn.disabled = false;
    };
  });
}

async function bindEqAndVisualizerControls() {
  const presetSelect = document.getElementById('eq-preset-select');
  presetSelect.innerHTML = Object.keys(EQ_PRESETS)
    .map((k) => `<option value="${k}">${k}</option>`)
    .join('');
  presetSelect.value = state.settings.audio.eqPreset || 'Flat';

  const container = document.getElementById('eq-sliders');
  container.innerHTML = EQ_FREQUENCIES.map(
    (freq, idx) => `
    <div class="eq-band">
      <span class="eq-db" id="eq-db-${idx}">${escapeHtmlAttr(state.settings.audio.eqBands[idx])}dB</span>
      <input type="range" min="-12" max="12" step="0.5" value="${escapeHtmlAttr(state.settings.audio.eqBands[idx])}" data-eq-idx="${idx}" />
      <span class="eq-freq">${freq >= 1000 ? `${freq / 1000}k` : freq}</span>
    </div>`
  ).join('');

  container.querySelectorAll('input[data-eq-idx]').forEach((slider) => {
    slider.oninput = async () => {
      const idx = parseInt(slider.dataset.eqIdx, 10);
      const val = parseFloat(slider.value);
      document.getElementById(`eq-db-${idx}`).textContent = `${val}dB`;
      audio.setEqBand(idx, val);
      const bands = [...state.settings.audio.eqBands];
      bands[idx] = val;
      state.settings = await window.gobifyAPI.settings.update({ audio: { eqBands: bands, eqPreset: 'Custom' } });
    };
  });

  presetSelect.onchange = async () => {
    const bands = [...(EQ_PRESETS[presetSelect.value] || EQ_PRESETS.Flat)];
    audio.setAllEqBands(bands);
    bands.forEach((val, idx) => {
      container.querySelector(`[data-eq-idx="${idx}"]`).value = val;
      document.getElementById(`eq-db-${idx}`).textContent = `${val}dB`;
    });
    state.settings = await window.gobifyAPI.settings.update({ audio: { eqPreset: presetSelect.value, eqBands: bands } });
  };

  document.getElementById('btn-eq-reset').onclick = () => {
    presetSelect.value = 'Flat';
    presetSelect.onchange();
  };

  const limRange = document.getElementById('vol-limit-range');
  const limVal = document.getElementById('vol-limit-val');
  limRange.value = state.settings.audio.maxVolumeLimit ?? 1.0;
  limVal.textContent = `${Math.round(limRange.value * 100)}%`;
  limRange.oninput = async () => {
    const lim = parseFloat(limRange.value);
    limVal.textContent = `${Math.round(lim * 100)}%`;
    audio.setMaxVolumeLimit(lim);
    state.settings = await window.gobifyAPI.settings.update({ audio: { maxVolumeLimit: lim } });
  };

  const cfRange = document.getElementById('crossfade-range');
  const cfVal = document.getElementById('crossfade-val');
  cfRange.value = state.settings.audio.crossfadeSeconds;
  cfVal.textContent = `${cfRange.value}s`;
  cfRange.oninput = async () => {
    const sec = parseFloat(cfRange.value);
    cfVal.textContent = `${sec}s`;
    audio.crossfadeSeconds = sec;
    state.settings = await window.gobifyAPI.settings.update({ audio: { crossfadeSeconds: sec } });
  };

  const skipFadeRange = document.getElementById('skip-fade-range');
  const skipFadeVal = document.getElementById('skip-fade-val');
  skipFadeRange.value = state.settings.audio.skipCrossfadeSeconds ?? 1.5;
  skipFadeVal.textContent = `${skipFadeRange.value}s`;
  skipFadeRange.oninput = async () => {
    const sec = parseFloat(skipFadeRange.value);
    skipFadeVal.textContent = `${sec}s`;
    queue.skipCrossfadeSeconds = sec;
    state.settings = await window.gobifyAPI.settings.update({ audio: { skipCrossfadeSeconds: sec } });
  };

  const eqEnabledCheck = document.getElementById('eq-enabled-check');
  eqEnabledCheck.checked = state.settings.audio.eqEnabled ?? true;
  eqEnabledCheck.onchange = async () => {
    audio.setEqEnabled(eqEnabledCheck.checked);
    state.settings = await window.gobifyAPI.settings.update({ audio: { eqEnabled: eqEnabledCheck.checked } });
  };

  const autoMixCheck = document.getElementById('automix-check');
  autoMixCheck.checked = state.settings.audio.autoMix ?? true;
  autoMixCheck.onchange = async () => {
    audio.autoMix = autoMixCheck.checked;
    state.settings = await window.gobifyAPI.settings.update({ audio: { autoMix: autoMixCheck.checked } });
  };

  const loudnessCheck = document.getElementById('loudness-check');
  loudnessCheck.checked = state.settings.audio.loudnessNormalize ?? false;
  loudnessCheck.onchange = async () => {
    audio.setLoudnessNormalize(loudnessCheck.checked);
    state.settings = await window.gobifyAPI.settings.update({ audio: { loudnessNormalize: loudnessCheck.checked } });
  };

  const softCheck = document.getElementById('softstart-check');
  softCheck.checked = state.settings.audio.softStart;
  softCheck.onchange = async () => {
    audio.softStart = softCheck.checked;
    state.settings = await window.gobifyAPI.settings.update({ audio: { softStart: softCheck.checked } });
  };

  const softInRange = document.getElementById('soft-in-range');
  const softInVal = document.getElementById('soft-in-val');
  const softInSecInit = Math.min(15, Math.max(0, Math.round(((state.settings.audio.softStartMs ?? 500) / 1000) * 2) / 2));
  softInRange.value = softInSecInit;
  softInVal.textContent = `${softInSecInit}s`;
  softInRange.oninput = async () => {
    const sec = parseFloat(softInRange.value);
    const ms = Math.round(sec * 1000);
    softInVal.textContent = `${sec}s`;
    audio.softStartMs = ms;
    state.settings = await window.gobifyAPI.settings.update({ audio: { softStartMs: ms } });
  };

  const softOutRange = document.getElementById('soft-out-range');
  const softOutVal = document.getElementById('soft-out-val');
  const softOutSecInit = Math.min(15, Math.max(0, Math.round(((state.settings.audio.softPauseMs ?? 200) / 1000) * 2) / 2));
  softOutRange.value = softOutSecInit;
  softOutVal.textContent = `${softOutSecInit}s`;
  softOutRange.oninput = async () => {
    const sec = parseFloat(softOutRange.value);
    const ms = Math.round(sec * 1000);
    softOutVal.textContent = `${sec}s`;
    audio.softPauseMs = ms;
    state.settings = await window.gobifyAPI.settings.update({ audio: { softPauseMs: ms } });
  };

  const rateRange = document.getElementById('speed-range');
  const rateVal = document.getElementById('speed-val');
  rateRange.value = state.settings.audio.playbackRate ?? 1.0;
  rateVal.textContent = `${parseFloat(rateRange.value).toFixed(2)}x`;
  rateRange.oninput = async () => {
    const rate = parseFloat(rateRange.value);
    rateVal.textContent = `${rate.toFixed(2)}x`;
    audio.setPlaybackRate(rate);
    state.settings = await window.gobifyAPI.settings.update({ audio: { playbackRate: rate } });
  };

  const panRange = document.getElementById('pan-range');
  const panVal = document.getElementById('pan-val');
  const fmtPan = (p) => (Math.abs(p) < 0.03 ? 'C' : p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`);
  panRange.value = state.settings.audio.stereoPan ?? 0;
  panVal.textContent = fmtPan(parseFloat(panRange.value));
  panRange.oninput = async () => {
    const pan = parseFloat(panRange.value);
    panVal.textContent = fmtPan(pan);
    audio.setStereoPan(pan);
    state.settings = await window.gobifyAPI.settings.update({ audio: { stereoPan: pan } });
  };

  const monoCheck = document.getElementById('mono-check');
  monoCheck.checked = state.settings.audio.monoAudio ?? false;
  monoCheck.onchange = async () => {
    audio.setMonoAudio(monoCheck.checked);
    state.settings = await window.gobifyAPI.settings.update({ audio: { monoAudio: monoCheck.checked } });
  };

  document.getElementById('btn-audio-reset-fx').onclick = async () => {
    rateRange.value = 1.0;
    rateVal.textContent = '1.00x';
    panRange.value = 0;
    panVal.textContent = 'C';
    monoCheck.checked = false;
    audio.setPlaybackRate(1.0);
    audio.setStereoPan(0);
    audio.setMonoAudio(false);
    state.settings = await window.gobifyAPI.settings.update({
      audio: { playbackRate: 1.0, stereoPan: 0, monoAudio: false }
    });
  };

  const autoplayCheck = document.getElementById('autoplay-check');
  const autoplaySel = document.getElementById('autoplay-source-select');
  const populateAutoplaySources = () => {
    const pls = state.settings.playlists || [];
    autoplaySel.innerHTML = [
      '<option value="favorites">Favorites</option>',
      '<option value="shuffle-all">Shuffle All Songs</option>',
      '<option value="last">Last Played Track</option>',
      ...pls.map((p) => `<option value="pl:${escapeHtmlAttr(p.id)}">Playlist: ${escapeHtmlAttr(p.name)}</option>`)
    ].join('');
    autoplaySel.value = state.settings.audio.autoplaySource || 'favorites';
  };
  populateAutoplaySources();
  autoplayCheck.checked = Boolean(state.settings.audio.autoplayOnStart);
  autoplayCheck.onchange = async () => {
    state.settings = await window.gobifyAPI.settings.update({ audio: { autoplayOnStart: autoplayCheck.checked } });
  };
  autoplaySel.onchange = async () => {
    state.settings = await window.gobifyAPI.settings.update({ audio: { autoplaySource: autoplaySel.value } });
  };

  const customViz = await visualizer.loadCustomVisualizers();
  const allViz = [...BUILTIN_VISUALIZERS, ...customViz];
  const vizSelect = document.getElementById('viz-mode-select');
  vizSelect.innerHTML = allViz.map((v) => `<option value="${escapeHtmlAttr(v.id)}">${escapeHtmlAttr(v.name)}</option>`).join('');
  vizSelect.value = allViz.some((v) => v.id === state.settings.visualizer.mode)
    ? state.settings.visualizer.mode
    : 'spectrum';
  visualizer.setMode(vizSelect.value);
  vizSelect.onchange = async () => {
    visualizer.setMode(vizSelect.value);
    if (typeof window.__syncVizPanel === 'function') window.__syncVizPanel();
    state.settings = await window.gobifyAPI.settings.update({ visualizer: { mode: vizSelect.value } });
  };

  const vizStage = document.getElementById('visualizer-stage');
  const vizFsBtn = document.getElementById('btn-viz-fullscreen');
  if (vizStage && vizFsBtn) {
    vizFsBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else vizStage.requestFullscreen();
    };
    document.addEventListener('fullscreenchange', () => {
      setTimeout(() => visualizer.resize(), 60);
    });
  }

  // Visualizer Settings Panel & Now-Playing Pill
  const vizSettingsBtn = document.getElementById('btn-viz-settings');
  const vizSettingsPanel = document.getElementById('viz-settings-panel');
  vizSettingsBtn.onclick = () => {
    const open = vizSettingsPanel.style.display === 'none';
    vizSettingsPanel.style.display = open ? 'block' : 'none';
    vizSettingsBtn.classList.toggle('active', open);
    setTimeout(() => visualizer.resize(), 20);
  };

  const vizCfg = state.settings.visualizer || {};
  const sensRange = document.getElementById('viz-sens-range');
  const sensVal = document.getElementById('viz-sens-val');
  const speedRange = document.getElementById('viz-speed-range');
  const speedVal = document.getElementById('viz-speed-val');
  const trailRange = document.getElementById('viz-trail-range');
  const trailVal = document.getElementById('viz-trail-val');
  const hueRange = document.getElementById('viz-hue-range');
  const hueVal = document.getElementById('viz-hue-val');
  const brightRange = document.getElementById('viz-bright-range');
  const brightVal = document.getElementById('viz-bright-val');
  const eqBassRange = document.getElementById('viz-eq-bass');
  const eqBassVal = document.getElementById('viz-eq-bass-val');
  const eqMidRange = document.getElementById('viz-eq-mid');
  const eqMidVal = document.getElementById('viz-eq-mid-val');
  const eqTrebleRange = document.getElementById('viz-eq-treble');
  const eqTrebleVal = document.getElementById('viz-eq-treble-val');
  const colSourceSel = document.getElementById('viz-col-source');
  const customColWrap = document.getElementById('viz-custom-colors');
  const col1Input = document.getElementById('viz-col1');
  const col2Input = document.getElementById('viz-col2');
  const hudCheck = document.getElementById('viz-hud-check');
  const vizPill = document.getElementById('viz-now-pill');

  const syncVizPanel = () => {
    const c = visualizer.getModeConfig();
    sensRange.value = c.sensitivity;
    sensVal.textContent = `${Number(c.sensitivity).toFixed(1)}x`;
    speedRange.value = c.speed;
    speedVal.textContent = `${Number(c.speed).toFixed(1)}x`;
    trailRange.value = c.trailFade;
    trailVal.textContent = Number(c.trailFade).toFixed(2);
    hueRange.value = c.hueShift;
    hueVal.textContent = `${c.hueShift}°`;
    brightRange.value = c.brightness;
    brightVal.textContent = `${Math.round(c.brightness * 100)}%`;
    eqBassRange.value = c.bassGain ?? 1.0;
    eqBassVal.textContent = `${Number(c.bassGain ?? 1.0).toFixed(1)}x`;
    eqMidRange.value = c.midGain ?? 1.0;
    eqMidVal.textContent = `${Number(c.midGain ?? 1.0).toFixed(1)}x`;
    eqTrebleRange.value = c.trebleGain ?? 1.0;
    eqTrebleVal.textContent = `${Number(c.trebleGain ?? 1.0).toFixed(1)}x`;
    colSourceSel.value = c.colorSource || 'theme';
    col1Input.value = c.color1 || '#ff2a4b';
    col2Input.value = c.color2 || '#7c3aed';
    customColWrap.style.display = colSourceSel.value === 'custom' ? 'flex' : 'none';
  };
  window.__syncVizPanel = syncVizPanel;
  syncVizPanel();

  hudCheck.checked = vizCfg.showNowPlayingHud !== false;
  vizPill.classList.toggle('hidden', !hudCheck.checked);

  sensRange.oninput = () => {
    const v = parseFloat(sensRange.value);
    sensVal.textContent = `${v.toFixed(1)}x`;
    visualizer.setOptions({ sensitivity: v });
  };
  speedRange.oninput = () => {
    const v = parseFloat(speedRange.value);
    speedVal.textContent = `${v.toFixed(1)}x`;
    visualizer.setOptions({ speed: v });
  };
  trailRange.oninput = () => {
    const v = parseFloat(trailRange.value);
    trailVal.textContent = v.toFixed(2);
    visualizer.setOptions({ trailFade: v });
  };
  hueRange.oninput = () => {
    const v = parseInt(hueRange.value, 10);
    hueVal.textContent = `${v}°`;
    visualizer.setOptions({ hueShift: v });
  };
  brightRange.oninput = () => {
    const v = parseFloat(brightRange.value);
    brightVal.textContent = `${Math.round(v * 100)}%`;
    visualizer.setOptions({ brightness: v });
  };
  eqBassRange.oninput = () => {
    const v = parseFloat(eqBassRange.value);
    eqBassVal.textContent = `${v.toFixed(1)}x`;
    visualizer.setOptions({ bassGain: v });
  };
  eqMidRange.oninput = () => {
    const v = parseFloat(eqMidRange.value);
    eqMidVal.textContent = `${v.toFixed(1)}x`;
    visualizer.setOptions({ midGain: v });
  };
  eqTrebleRange.oninput = () => {
    const v = parseFloat(eqTrebleRange.value);
    eqTrebleVal.textContent = `${v.toFixed(1)}x`;
    visualizer.setOptions({ trebleGain: v });
  };
  colSourceSel.onchange = () => {
    visualizer.setOptions({ colorSource: colSourceSel.value });
    syncVizPanel();
  };
  col1Input.oninput = () => {
    visualizer.setOptions({ color1: col1Input.value, colorSource: 'custom' });
    syncVizPanel();
  };
  col2Input.oninput = () => {
    visualizer.setOptions({ color2: col2Input.value, colorSource: 'custom' });
    syncVizPanel();
  };
  document.getElementById('btn-viz-reset').onclick = () => {
    visualizer.resetModeConfig();
    syncVizPanel();
  };
  hudCheck.onchange = async () => {
    vizPill.classList.toggle('hidden', !hudCheck.checked);
    state.settings = await window.gobifyAPI.settings.update({ visualizer: { showNowPlayingHud: hudCheck.checked } });
  };

  const updateOutputBadges = (slot) => {
    const badgeA = document.getElementById('output-a-badge');
    const badgeB = document.getElementById('output-b-badge');
    if (badgeA) {
      badgeA.textContent = slot === 'A' ? 'OUT A ●' : 'OUT A';
      badgeA.style.color = slot === 'A' ? 'var(--accent)' : 'var(--text-muted)';
    }
    if (badgeB) {
      badgeB.textContent = slot === 'B' ? 'OUT B ●' : 'OUT B';
      badgeB.style.color = slot === 'B' ? 'var(--accent)' : 'var(--text-muted)';
    }
  };

  navigator.mediaDevices?.enumerateDevices?.().then((devices) => {
    const outs = devices.filter((d) => d.kind === 'audiooutput');
    const selA = document.getElementById('output-device-a');
    const selB = document.getElementById('output-device-b');
    const optsHtml = outs.map((d) => `<option value="${escapeHtmlAttr(d.deviceId)}">${escapeHtmlAttr(d.label || 'Default Output')}</option>`).join('');
    selA.innerHTML = optsHtml;
    selB.innerHTML = optsHtml;

    const aId = state.settings.audio.outputDeviceA || state.settings.audio.outputDeviceId || outs[0]?.deviceId || '';
    const bId = state.settings.audio.outputDeviceB || outs[1]?.deviceId || outs[0]?.deviceId || '';
    if (aId) selA.value = aId;
    if (bId) selB.value = bId;

    const slot = state.settings.audio.activeOutputSlot || 'A';
    updateOutputBadges(slot);

    selA.onchange = async () => {
      const patch = { outputDeviceA: selA.value };
      if ((state.settings.audio.activeOutputSlot || 'A') === 'A') {
        await audio.setOutputDevice(selA.value);
        patch.outputDeviceId = selA.value;
      }
      state.settings = await window.gobifyAPI.settings.update({ audio: patch });
    };
    selB.onchange = async () => {
      const patch = { outputDeviceB: selB.value };
      if ((state.settings.audio.activeOutputSlot || 'A') === 'B') {
        await audio.setOutputDevice(selB.value);
        patch.outputDeviceId = selB.value;
      }
      state.settings = await window.gobifyAPI.settings.update({ audio: patch });
    };
  });

  document.getElementById('btn-swap-device-now').onclick = () => swapOutputDevice();
  const swapHkLabel = document.getElementById('audio-swap-hk-label');
  if (swapHkLabel) swapHkLabel.textContent = state.settings.hotkeys?.swapDevice || 'Unbound';
  document.getElementById('btn-audio-bind-swap').onclick = async () => {
    const btn = document.getElementById('btn-audio-bind-swap');
    btn.textContent = '...';
    await window.gobifyAPI.hotkeys?.setRecording(true);
    const cleanup = async () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onCancel);
      await window.gobifyAPI.hotkeys?.setRecording(false);
    };
    const onCancel = async () => {
      await cleanup();
      btn.textContent = 'Bind';
    };
    const onKey = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta', 'Fn', 'FnLock', 'Super', 'Hyper', 'Unidentified', 'Process', 'Dead'].includes(e.key)) return;
      if (e.key === 'Escape') {
        await onCancel();
        return;
      }
      const parts = [];
      if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      let k = e.key;
      if (k === ' ') k = 'Space';
      else if (k.startsWith('Arrow')) k = k.replace('Arrow', '');
      else if (k.length === 1) k = k.toUpperCase();
      parts.push(k);
      const accel = parts.join('+');
      await cleanup();
      state.settings = await window.gobifyAPI.settings.update({ hotkeys: { swapDevice: accel } });
      if (swapHkLabel) swapHkLabel.textContent = accel;
      btn.textContent = 'Bind';
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onCancel, { once: true });
  };
}

async function swapOutputDevice() {
  const selA = document.getElementById('output-device-a');
  const selB = document.getElementById('output-device-b');
  const curSlot = state.settings.audio.activeOutputSlot || 'A';
  const nextSlot = curSlot === 'A' ? 'B' : 'A';
  const targetId = nextSlot === 'A'
    ? (selA?.value || state.settings.audio.outputDeviceA || 'default')
    : (selB?.value || state.settings.audio.outputDeviceB || 'default');
  if (!targetId) return;

  await audio.setOutputDevice(targetId);
  const activeSel = nextSlot === 'A' ? selA : selB;
  const label = activeSel?.selectedOptions?.[0]?.textContent || targetId;
  window.gobifyAPI.debug?.log('AudioEngine', `Swapped output to ${nextSlot}: ${label}`);
  const badgeA = document.getElementById('output-a-badge');
  const badgeB = document.getElementById('output-b-badge');
  if (badgeA) {
    badgeA.textContent = nextSlot === 'A' ? 'OUT A ●' : 'OUT A';
    badgeA.style.color = nextSlot === 'A' ? 'var(--accent)' : 'var(--text-muted)';
  }
  if (badgeB) {
    badgeB.textContent = nextSlot === 'B' ? 'OUT B ●' : 'OUT B';
    badgeB.style.color = nextSlot === 'B' ? 'var(--accent)' : 'var(--text-muted)';
  }
  state.settings = await window.gobifyAPI.settings.update({
    audio: { activeOutputSlot: nextSlot, outputDeviceId: targetId }
  });
}

async function bindThemeControls() {
  let customSkins = await themeEngine.loadCustomSkins();
  let activeCategory = 'All';

  const tabsEl = document.getElementById('skin-category-tabs');
  const galleryEl = document.getElementById('skin-gallery');

  const presetSel = document.getElementById('theme-preset-select');
  const accentInput = document.getElementById('color-accent-input');
  const secondaryInput = document.getElementById('color-secondary-input');
  const borderSel = document.getElementById('border-mode-select');
  const speedRange = document.getElementById('border-speed-range');
  const speedVal = document.getElementById('border-speed-val');
  const gapRange = document.getElementById('panel-gap-range');
  const gapVal = document.getElementById('panel-gap-val');
  const radiusRange = document.getElementById('panel-radius-range');
  const radiusVal = document.getElementById('panel-radius-val');
  const fontSel = document.getElementById('font-override-select');

  const syncInputs = () => {
    const t = state.settings.theme;
    const colors = themeEngine.getActiveColors();
    presetSel.value = t.preset || 'oled-crimson';
    accentInput.value = colors.accent;
    secondaryInput.value = colors.secondary;
    borderSel.value = t.borderMode || 'animated';
    const isAnimatedBorder = borderSel.value === 'animated' || borderSel.value === 'beat';
    speedRange.disabled = !isAnimatedBorder;
    speedRange.style.opacity = isAnimatedBorder ? '1' : '0.4';
    speedRange.value = t.borderSpeed || 6;
    speedVal.textContent = `${speedRange.value}s`;
    gapRange.value = t.panelGap ?? 0;
    gapVal.textContent = t.panelGap !== null && t.panelGap !== undefined ? `${t.panelGap}px` : 'Auto';
    radiusRange.value = t.panelRadius ?? 0;
    radiusVal.textContent = t.panelRadius !== null && t.panelRadius !== undefined ? `${t.panelRadius}px` : 'Auto';
    fontSel.value = t.fontOverride || '';
  };

  const updateTheme = async (patch) => {
    state.settings = await window.gobifyAPI.settings.update({ theme: patch });
    themeEngine.settings = state.settings.theme;
    themeEngine.applyAll();
    syncInputs();
    renderSkinGallery();
  };

  const renderSkinGallery = () => {
    const allSkins = [...BUILTIN_SKINS, ...customSkins];
    const currentSkin = state.settings.theme.activeCustomSkinId || state.settings.theme.uiStyle || 'mecha-frame';

    tabsEl.innerHTML = SKIN_CATEGORIES.map(
      (cat) => `<button class="skin-tab ${activeCategory === cat ? 'active' : ''}" data-skin-cat="${cat}">${cat}</button>`
    ).join('');

    tabsEl.querySelectorAll('[data-skin-cat]').forEach((btn) => {
      btn.onclick = () => {
        activeCategory = btn.dataset.skinCat;
        renderSkinGallery();
      };
    });

    const filtered = activeCategory === 'All'
      ? allSkins
      : allSkins.filter((s) => s.category === activeCategory);

    if (filtered.length === 0) {
      galleryEl.innerHTML = `<div style="color:var(--text-muted);font-size:12px;">No skins in this category yet. Click "Save as Skin…" to create one.</div>`;
      return;
    }

    galleryEl.innerHTML = filtered
      .map(
        (s) => `
      <button class="skin-card ${currentSkin === s.id ? 'active' : ''}" data-skin-id="${escapeHtmlAttr(s.id)}">
        <div class="skin-card-head">
          <span class="skin-cat-tag">${escapeHtmlAttr(s.category)}</span>
          <span class="skin-swatch">
            <span style="background:${s.colors?.[0] || '#050507'};"></span>
            <span style="background:${s.colors?.[1] || '#e50914'};"></span>
          </span>
        </div>
        <div class="skin-card-name">${escapeHtmlAttr(s.name)}</div>
        <div class="skin-card-desc">${escapeHtmlAttr(s.desc || '')}</div>
      </button>`
      )
      .join('');

    galleryEl.querySelectorAll('[data-skin-id]').forEach((card) => {
      const skinId = card.dataset.skinId;
      const isCustom = customSkins.some((cs) => cs.id === skinId);
      card.onclick = async () => {
        const snap = state.settings.customSkinSnapshots?.[skinId];
        if (isCustom && snap) {
          await updateTheme({
            uiStyle: snap.baseUiStyle || skinId,
            activeCustomSkinId: skinId,
            preset: snap.preset,
            customColors: snap.customColors,
            accentColor: snap.accentColor,
            accentSecondary: snap.accentSecondary,
            borderMode: snap.borderMode,
            borderSpeed: snap.borderSpeed,
            panelGap: snap.panelGap,
            panelRadius: snap.panelRadius,
            fontOverride: snap.fontOverride,
            panelBgs: JSON.parse(JSON.stringify(snap.panelBgs || {}))
          });
          syncBgRows?.();
        } else {
          await updateTheme({ uiStyle: skinId, activeCustomSkinId: null });
        }
      };

      if (isCustom) {
        card.oncontextmenu = (e) => {
          e.preventDefault();
          const skinObj = customSkins.find((cs) => cs.id === skinId);
          const menu = document.getElementById('context-menu');
          if (!menu) return;
          menu.innerHTML = `<div class="ctx-item danger" id="ctx-skin-del">Delete Custom Skin (${escapeHtmlAttr(skinObj?.name || skinId)})</div>`;
          positionContextMenu(menu, e.clientX, e.clientY);
          menu.querySelector('#ctx-skin-del').onclick = async () => {
            menu.classList.add('hidden');
            const ok = await showConfirmModal({
              title: 'Delete Custom Skin',
              message: `Delete custom skin "${skinObj?.name || skinId}"?`,
              confirmText: 'Delete',
              danger: true
            });
            if (!ok) return;
            await window.gobifyAPI.skins.deleteCustom(skinId);
            const nextSnaps = { ...(state.settings.customSkinSnapshots || {}) };
            delete nextSnaps[skinId];
            state.settings = await window.gobifyAPI.settings.update({ customSkinSnapshots: nextSnaps });
            if (state.settings.theme.activeCustomSkinId === skinId || state.settings.theme.uiStyle === skinId) {
              await updateTheme({ uiStyle: 'sleek-oled', activeCustomSkinId: null });
            }
            customSkins = await themeEngine.loadCustomSkins();
            renderSkinGallery();
          };
        };
      }
    });
  };

  syncInputs();
  renderSkinGallery();

  presetSel.onchange = () => updateTheme({ preset: presetSel.value, customColors: false });
  accentInput.oninput = () => updateTheme({ customColors: true, accentColor: accentInput.value });
  secondaryInput.oninput = () => updateTheme({ customColors: true, accentSecondary: secondaryInput.value });
  borderSel.onchange = () => updateTheme({ borderMode: borderSel.value });
  speedRange.oninput = () => updateTheme({ borderSpeed: parseInt(speedRange.value, 10) });
  gapRange.oninput = () => updateTheme({ panelGap: parseInt(gapRange.value, 10) });
  radiusRange.oninput = () => updateTheme({ panelRadius: parseInt(radiusRange.value, 10) });
  fontSel.onchange = () => updateTheme({ fontOverride: fontSel.value });

  document.getElementById('btn-reset-theme-overrides').onclick = () => {
    updateTheme({ customColors: false, panelGap: null, panelRadius: null, fontOverride: '' });
  };

  document.getElementById('btn-save-custom-skin').onclick = async () => {
    const rawName = await showPromptModal({
      title: 'Save Custom Skin',
      label: 'Skin Name',
      placeholder: 'Enter a name for your custom skin…',
      confirmText: 'Save Skin'
    });
    if (!rawName || !rawName.trim()) return;
    const baseName = rawName.trim();
    const baseSlug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-skin';
    const existingIds = new Set(customSkins.map((s) => s.id));
    let slug = baseSlug;
    let displayName = baseName;
    let n = 2;
    while (existingIds.has(slug)) {
      slug = `${baseSlug}-${n}`;
      displayName = `${baseName} (${n})`;
      n++;
    }

    const t = state.settings.theme;
    const activeSnap = t.activeCustomSkinId ? state.settings.customSkinSnapshots?.[t.activeCustomSkinId] : null;
    const baseUiStyle = activeSnap?.baseUiStyle || t.uiStyle || 'sleek-oled';
    const css = themeEngine.generateCustomSkinCss(slug);
    await window.gobifyAPI.skins.saveCustom(displayName, css);

    const nextSnaps = {
      ...(state.settings.customSkinSnapshots || {}),
      [slug]: {
        name: displayName,
        baseUiStyle,
        preset: t.preset,
        customColors: t.customColors,
        accentColor: t.accentColor,
        accentSecondary: t.accentSecondary,
        borderMode: t.borderMode,
        borderSpeed: t.borderSpeed,
        panelGap: t.panelGap,
        panelRadius: t.panelRadius,
        fontOverride: t.fontOverride,
        panelBgs: JSON.parse(JSON.stringify(t.panelBgs || {}))
      }
    };
    state.settings = await window.gobifyAPI.settings.update({ customSkinSnapshots: nextSnaps });
    customSkins = await themeEngine.loadCustomSkins();
    activeCategory = 'Custom';
    await updateTheme({ uiStyle: baseUiStyle, activeCustomSkinId: slug });
  };

  const panelRows = [
    { key: 'global', label: 'Global Backdrop (Behind All Panels)' },
    { key: 'sidebar', label: 'Sidebar Panel' },
    { key: 'main', label: 'Main Stage Panel' },
    { key: 'player', label: 'Player Bar' },
    { key: 'lyrics', label: 'Lyrics Panel' }
  ];

  const container = document.getElementById('panel-bg-controls');
  container.innerHTML = panelRows
    .map((p) => {
      const cfg = p.key === 'global' ? state.settings.theme.globalBg : state.settings.theme.panelBgs[p.key];
      const options = p.key === 'global'
        ? `<option value="none">None</option><option value="album">Current Album Art</option><option value="custom">Custom Image</option>`
        : `<option value="inherit">Inherit Global</option><option value="album">Current Album Art</option><option value="custom">Custom Image</option><option value="none">None</option>`;
      return `
      <div class="bg-panel-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div class="setting-label">${escapeHtmlAttr(p.label)}</div>
          <div style="display:flex;gap:6px;align-items:center;">
            <select class="input-select" data-bg-fit="${p.key}" title="Image Fit">
              <option value="cover">Cover</option>
              <option value="stretch">Stretch to Fit</option>
              <option value="tile">Tile (Repeat)</option>
              <option value="contain">Contain</option>
            </select>
            <select class="input-select" data-bg-mode="${p.key}">${options}</select>
          </div>
        </div>
        <div class="bg-slider-row">
          <span>Opacity</span>
          <input type="range" min="0" max="0.85" step="0.05" value="${cfg.opacity ?? 0.25}" data-bg-opacity="${p.key}" />
        </div>
        <div class="bg-slider-row">
          <span>Blur</span>
          <input type="range" min="0" max="40" step="2" value="${cfg.blur ?? 20}" data-bg-blur="${p.key}" />
        </div>
        <div class="bg-slider-row">
          <span>X Pos</span>
          <input type="range" min="0" max="100" step="1" value="${cfg.posX ?? 50}" data-bg-posx="${p.key}" />
          <span class="bg-val-tag" data-bg-posx-val="${p.key}" style="width:34px;text-align:right;font-family:var(--font-mono);font-size:10.5px;">${cfg.posX ?? 50}%</span>
        </div>
        <div class="bg-slider-row">
          <span>Y Pos</span>
          <input type="range" min="0" max="100" step="1" value="${cfg.posY ?? 50}" data-bg-posy="${p.key}" />
          <span class="bg-val-tag" data-bg-posy-val="${p.key}" style="width:34px;text-align:right;font-family:var(--font-mono);font-size:10.5px;">${cfg.posY ?? 50}%</span>
        </div>
        <div class="bg-slider-row">
          <span>Scale</span>
          <input type="range" min="0.5" max="2.5" step="0.05" value="${cfg.scale ?? 1.05}" data-bg-scale="${p.key}" />
          <span class="bg-val-tag" data-bg-scale-val="${p.key}" style="width:34px;text-align:right;font-family:var(--font-mono);font-size:10.5px;">${Number(cfg.scale ?? 1.05).toFixed(2)}x</span>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn" data-bg-pick="${p.key}">Choose Image…</button>
          <button class="btn" data-bg-clear="${p.key}" title="Clear custom image">Clear</button>
        </div>
      </div>`;
    })
    .join('');

  panelRows.forEach((p) => {
    const cfg = p.key === 'global' ? state.settings.theme.globalBg : state.settings.theme.panelBgs[p.key];
    container.querySelector(`[data-bg-mode="${p.key}"]`).value = cfg.mode;
    const fitSel = container.querySelector(`[data-bg-fit="${p.key}"]`);
    if (fitSel) fitSel.value = cfg.fit || 'cover';
  });

  const saveBgPatch = async (key, patch) => {
    const themePatch = key === 'global' ? { globalBg: patch } : { panelBgs: { [key]: patch } };
    state.settings = await window.gobifyAPI.settings.update({ theme: themePatch });
    themeEngine.settings = state.settings.theme;
    themeEngine.applyAll();
  };

  container.querySelectorAll('[data-bg-mode]').forEach((sel) => {
    sel.onchange = () => saveBgPatch(sel.dataset.bgMode, { mode: sel.value });
  });

  container.querySelectorAll('[data-bg-fit]').forEach((sel) => {
    sel.onchange = () => saveBgPatch(sel.dataset.bgFit, { fit: sel.value });
  });

  container.querySelectorAll('[data-bg-opacity]').forEach((rng) => {
    rng.oninput = () => saveBgPatch(rng.dataset.bgOpacity, { opacity: parseFloat(rng.value) });
  });

  container.querySelectorAll('[data-bg-blur]').forEach((rng) => {
    rng.oninput = () => saveBgPatch(rng.dataset.bgBlur, { blur: parseInt(rng.value, 10) });
  });

  container.querySelectorAll('[data-bg-posx]').forEach((rng) => {
    rng.oninput = () => {
      const k = rng.dataset.bgPosx;
      const v = parseInt(rng.value, 10);
      const lbl = container.querySelector(`[data-bg-posx-val="${k}"]`);
      if (lbl) lbl.textContent = `${v}%`;
      saveBgPatch(k, { posX: v });
    };
  });

  container.querySelectorAll('[data-bg-posy]').forEach((rng) => {
    rng.oninput = () => {
      const k = rng.dataset.bgPosy;
      const v = parseInt(rng.value, 10);
      const lbl = container.querySelector(`[data-bg-posy-val="${k}"]`);
      if (lbl) lbl.textContent = `${v}%`;
      saveBgPatch(k, { posY: v });
    };
  });

  container.querySelectorAll('[data-bg-scale]').forEach((rng) => {
    rng.oninput = () => {
      const k = rng.dataset.bgScale;
      const v = parseFloat(rng.value);
      const lbl = container.querySelector(`[data-bg-scale-val="${k}"]`);
      if (lbl) lbl.textContent = `${v.toFixed(2)}x`;
      saveBgPatch(k, { scale: v });
    };
  });

  container.querySelectorAll('[data-bg-pick]').forEach((btn) => {
    btn.onclick = async () => {
      const url = await window.gobifyAPI.theme.pickImage();
      if (!url) return;
      const key = btn.dataset.bgPick;
      container.querySelector(`[data-bg-mode="${key}"]`).value = 'custom';
      await saveBgPatch(key, { mode: 'custom', customImage: url });
    };
  });

  container.querySelectorAll('[data-bg-clear]').forEach((btn) => {
    btn.onclick = async () => {
      const key = btn.dataset.bgClear;
      const nextMode = key === 'global' ? 'none' : 'inherit';
      container.querySelector(`[data-bg-mode="${key}"]`).value = nextMode;
      await saveBgPatch(key, { mode: nextMode, customImage: '' });
    };
  });
}

function bindGeneralSettings() {
  const devModeCheck = document.getElementById('dev-mode-check');
  devModeCheck.checked = state.settings.general?.devMode !== false;
  devModeCheck.onchange = async () => {
    state.settings = await window.gobifyAPI.settings.update({ general: { devMode: devModeCheck.checked } });
  };

  const solidSettingsCheck = document.getElementById('solid-settings-check');
  solidSettingsCheck.checked = state.settings.general?.solidSettingsBg !== false;
  solidSettingsCheck.onchange = async () => {
    state.settings = await window.gobifyAPI.settings.update({
      general: { solidSettingsBg: solidSettingsCheck.checked }
    });
    updateSettingsSolidBg();
  };

  const showIntroCheck = document.getElementById('show-intro-check');
  showIntroCheck.checked = state.settings.general?.showIntro !== false;
  showIntroCheck.onchange = async () => {
    state.settings = await window.gobifyAPI.settings.update({ general: { showIntro: showIntroCheck.checked } });
  };

  updateMissingArtCount();
  const autoFetchArtCheck = document.getElementById('auto-fetch-art-check');
  if (autoFetchArtCheck) {
    autoFetchArtCheck.checked = state.settings.general?.autoFetchArtOnScan !== false;
    autoFetchArtCheck.onchange = async () => {
      state.settings = await window.gobifyAPI.settings.update({ general: { autoFetchArtOnScan: autoFetchArtCheck.checked } });
    };
  }
  const scanArtBtn = document.getElementById('btn-settings-scan-art');
  if (scanArtBtn) {
    scanArtBtn.onclick = () => scanMissingArtwork({ forceAll: true, buttonEl: scanArtBtn });
  }

  document.getElementById('btn-clear-cache').onclick = async () => {
    await window.gobifyAPI.settings.clearCache();
    await rescanLibrary();
  };

  const hotkeyDefs = [
    { key: 'playPause', label: 'Play / Pause' },
    { key: 'next', label: 'Next Track' },
    { key: 'prev', label: 'Previous Track' },
    { key: 'volUp', label: 'Volume Up (+5%)' },
    { key: 'volDown', label: 'Volume Down (-5%)' },
    { key: 'swapDevice', label: 'Swap Output Device' }
  ];

  const grid = document.getElementById('hotkeys-grid');
  const renderHotkeys = () => {
    const hk = state.settings.hotkeys || {};
    grid.innerHTML = hotkeyDefs
      .map(
        (d) => `
      <div class="hotkey-item">
        <span class="setting-label">${escapeHtmlAttr(d.label)}</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button class="hotkey-cap" data-bind-hk="${d.key}" title="Click and press key combo">${escapeHtmlAttr(formatHotkeyLabel(hk[d.key]))}</button>
          <button class="icon-btn" style="width:24px;height:24px;" data-clear-hk="${d.key}" title="Clear">✕</button>
        </div>
      </div>`
      )
      .join('');

    grid.querySelectorAll('[data-bind-hk]').forEach((btn) => {
      btn.onclick = async () => {
        const keyName = btn.dataset.bindHk;
        btn.classList.add('recording');
        btn.textContent = 'Press keys… (Esc to cancel)';
        await window.gobifyAPI.hotkeys?.setRecording(true);

        const cleanup = async () => {
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('blur', onCancel);
          await window.gobifyAPI.hotkeys?.setRecording(false);
        };

        const onCancel = async () => {
          await cleanup();
          renderHotkeys();
        };

        const onKey = async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (['Control', 'Shift', 'Alt', 'Meta', 'Fn', 'FnLock', 'Super', 'Hyper', 'Unidentified', 'Process', 'Dead'].includes(e.key)) {
            return;
          }
          if (e.key === 'Escape') {
            await cleanup();
            renderHotkeys();
            return;
          }
          const parts = [];
          if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
          if (e.altKey) parts.push('Alt');
          if (e.shiftKey) parts.push('Shift');
          let k = e.key;
          if (k === ' ') k = 'Space';
          else if (k.startsWith('Arrow')) k = k.replace('Arrow', '');
          else if (k === 'AudioVolumeUp') k = 'VolumeUp';
          else if (k === 'AudioVolumeDown') k = 'VolumeDown';
          else if (k === 'AudioVolumeMute') k = 'VolumeMute';
          else if (k.length === 1) k = k.toUpperCase();
          parts.push(k);
          const accel = parts.join('+');
          await cleanup();
          state.settings = await window.gobifyAPI.settings.update({ hotkeys: { [keyName]: accel } });
          const swapLabel = document.getElementById('audio-swap-hk-label');
          if (swapLabel && keyName === 'swapDevice') swapLabel.textContent = formatHotkeyLabel(accel);
          renderHotkeys();
        };

        window.addEventListener('keydown', onKey, true);
        window.addEventListener('blur', onCancel, { once: true });
      };
    });

    grid.querySelectorAll('[data-clear-hk]').forEach((btn) => {
      btn.onclick = async () => {
        const keyName = btn.dataset.clearHk;
        state.settings = await window.gobifyAPI.settings.update({ hotkeys: { [keyName]: '' } });
        const swapLabel = document.getElementById('audio-swap-hk-label');
        if (swapLabel && keyName === 'swapDevice') swapLabel.textContent = 'Unbound';
        renderHotkeys();
      };
    });
  };
  renderHotkeys();
}

async function bindMigrationControls() {
  const detectEl = document.getElementById('v1-detect-desc');
  const resultEl = document.getElementById('v1-import-result');
  const autoBtn = document.getElementById('btn-import-v1');
  const pickBtn = document.getElementById('btn-pick-v1');

  const detected = await window.gobifyAPI.migrate.detectV1();
  if (detected.dataPath || detected.libraryPath) {
    const parts = [];
    if (detected.dataPath) parts.push('data.json');
    if (detected.libraryPath) parts.push('Gobify Library');
    detectEl.textContent = `Detected: ${parts.join(' + ')}`;
  } else {
    detectEl.textContent = 'Use "Pick data.json…" to import your previous Gobify data manually.';
  }

  const runImport = async (customPath = null) => {
    resultEl.textContent = 'Importing playlists, covers, favorites, and folders...';
    try {
      const res = await window.gobifyAPI.migrate.importV1(customPath);
      state.settings = res.settings;
      audio.setVolume(state.settings.audio.volume);
      audio.crossfadeSeconds = state.settings.audio.crossfadeSeconds;
      audio.setAllEqBands(state.settings.audio.eqBands);
      await loadLibraryFast();
      resultEl.textContent = `Imported ${res.importedPlaylists} playlists, ${res.importedFavorites} favorites, ${res.importedCovers} covers, ${res.importedArtists || 0} artist tags, ${res.totalTracks} tracks.`;
    } catch (err) {
      resultEl.textContent = `Import failed: ${err.message}`;
    }
  };

  autoBtn.onclick = () => runImport(null);
  pickBtn.onclick = async () => {
    const file = await window.gobifyAPI.migrate.pickV1File();
    if (file) await runImport(file);
  };
}

function bindContextMenuDismiss() {
  const menu = document.getElementById('context-menu');
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#context-menu') && !e.target.closest('[data-add-pl]')) {
      menu.classList.add('hidden');
    }
  });
  window.addEventListener('blur', () => menu.classList.add('hidden'));
}

function positionContextMenu(menu, x, y) {
  menu.classList.remove('hidden', 'flip-left');
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  const rect = menu.getBoundingClientRect();
  if (x + rect.width > window.innerWidth) {
    menu.style.left = `${Math.max(6, x - rect.width)}px`;
    menu.classList.add('flip-left');
  }
  if (y + rect.height > window.innerHeight) {
    menu.style.top = `${Math.max(6, y - rect.height)}px`;
  }
}

function showAddToPlaylistMenu(x, y, track) {
  const menu = document.getElementById('context-menu');
  const playlists = state.settings.playlists || [];
  menu.innerHTML = `
    <div class="ctx-item" id="ctx-pl-new">+ New Playlist</div>
    <div class="ctx-divider"></div>
    ${playlists.length === 0
      ? `<div class="ctx-item" style="opacity:0.5;cursor:default;">No playlists yet</div>`
      : playlists.map((pl) => {
        const has = pl.trackIds.includes(track.id);
        return `<div class="ctx-item" data-pick-pl="${escapeHtmlAttr(pl.id)}"><span>${escapeHtmlAttr(pl.name)}</span><span>${has ? '✓' : ''}</span></div>`;
      }).join('')}
  `;
  positionContextMenu(menu, x, y);

  menu.querySelector('#ctx-pl-new').onclick = async () => {
    menu.classList.add('hidden');
    const name = await showPromptModal({
      title: 'New Playlist',
      label: 'Playlist Name',
      placeholder: 'Enter playlist name…',
      confirmText: 'Create & Add'
    });
    if (!name || !name.trim()) return;
    const id = Date.now().toString();
    const playlistsNext = [...(state.settings.playlists || []), { id, name: name.trim(), coverUrl: track.coverUrl || null, trackIds: [track.id] }];
    state.settings = await window.gobifyAPI.settings.update({ playlists: playlistsNext });
    renderSidebarPlaylists();
  };

  menu.querySelectorAll('[data-pick-pl]').forEach((item) => {
    item.onclick = async () => {
      menu.classList.add('hidden');
      await addTrackToPlaylist(track.id, item.dataset.pickPl);
    };
  });
}

function showTrackContextMenu(x, y, track, listContext = state.tracks) {
  const menu = document.getElementById('context-menu');
  const playlists = state.settings.playlists || [];
  const favSet = new Set(state.settings.favorites || []);
  const isPlaylistView = state.activeView === 'playlists' && state.activePlaylistId !== 'favorites';

  const canKeyDownload = Boolean(
    state.onlineKeyApi?.downloadOnlineTracks &&
    (typeof state.onlineKeyApi.isEnabled !== 'function' || state.onlineKeyApi.isEnabled())
  );

  if (state.selectedTrackIds.size > 1 && state.selectedTrackIds.has(track.id)) {
    const selectedTracks = listContext.filter((t) => state.selectedTrackIds.has(t.id));
    if (selectedTracks.length > 1) {
      const selectedOnline = selectedTracks.filter((t) => isOnlineTrack(t));
      menu.innerHTML = `
        <div class="ctx-item" style="opacity:0.65;font-family:var(--font-mono);font-size:10.5px;cursor:default;">${selectedTracks.length} TRACKS SELECTED</div>
        <div class="ctx-divider"></div>
        <div class="ctx-item" id="ctx-batch-play">▶ Play Selected (${selectedTracks.length})</div>
        <div class="ctx-item" id="ctx-batch-queue">⤵ Queue Selected</div>
        ${canKeyDownload && selectedOnline.length > 0 ? `<div class="ctx-item" id="ctx-batch-dl-online">⬇ Download Online (${selectedOnline.length})</div>` : ''}
        <div class="ctx-item has-sub">
          <span>Add Selected to Playlist</span><span>▸</span>
          <div class="ctx-submenu">
            <div class="ctx-item" id="ctx-batch-new-pl">+ New Playlist</div>
            <div class="ctx-divider"></div>
            ${playlists.map((pl) => `<div class="ctx-item ctx-batch-add-pl" data-id="${escapeHtmlAttr(pl.id)}"><span>${escapeHtmlAttr(pl.name)}</span></div>`).join('')}
          </div>
        </div>
        <div class="ctx-item" id="ctx-batch-fav">♥ Favorite Selected</div>
        ${isPlaylistView ? `<div class="ctx-item danger" id="ctx-batch-rm-pl">Remove Selected from Playlist</div>` : ''}
        <div class="ctx-divider"></div>
        <div class="ctx-item" id="ctx-batch-clear">Clear Selection</div>
      `;
      positionContextMenu(menu, x, y);
      const close = () => menu.classList.add('hidden');
      menu.querySelector('#ctx-batch-play').onclick = () => {
        close();
        queue.setQueue(selectedTracks, 0);
      };
      menu.querySelector('#ctx-batch-queue').onclick = () => {
        close();
        selectedTracks.forEach((t) => queue.enqueueEnd(t));
      };
      const batchDlBtn = menu.querySelector('#ctx-batch-dl-online');
      if (batchDlBtn) {
        batchDlBtn.onclick = async () => {
          close();
          await state.onlineKeyApi.downloadOnlineTracks(selectedTracks.filter((t) => isOnlineTrack(t)));
          if (state.activeView === 'playlists') renderPlaylistView();
        };
      }
      menu.querySelector('#ctx-batch-new-pl').onclick = async () => {
        close();
        const name = await showPromptModal({ title: 'New Playlist', label: 'Playlist Name', placeholder: 'Enter playlist name…', confirmText: 'Create' });
        if (!name || !name.trim()) return;
        const id = Date.now().toString();
        const nextPls = [...playlists, { id, name: name.trim(), coverUrl: selectedTracks[0]?.coverUrl || null, trackIds: selectedTracks.map((t) => t.id) }];
        state.settings = await window.gobifyAPI.settings.update({ playlists: nextPls });
        renderSidebarPlaylists();
      };
      menu.querySelectorAll('.ctx-batch-add-pl').forEach((el) => {
        el.onclick = async () => {
          close();
          const target = playlists.find((p) => p.id === el.dataset.id);
          if (!target) return;
          const existing = new Set(target.trackIds);
          selectedTracks.forEach((t) => { if (!existing.has(t.id)) target.trackIds.push(t.id); });
          state.settings = await window.gobifyAPI.settings.update({ playlists });
          renderSidebarPlaylists();
          if (state.activeView === 'playlists') renderPlaylistView();
        };
      });
      menu.querySelector('#ctx-batch-fav').onclick = async () => {
        close();
        selectedTracks.forEach((t) => favSet.add(t.id));
        state.settings = await window.gobifyAPI.settings.update({ favorites: [...favSet] });
        renderSongs();
        if (state.activeView === 'playlists') renderPlaylistView();
      };
      const rmBtn = menu.querySelector('#ctx-batch-rm-pl');
      if (rmBtn) {
        rmBtn.onclick = async () => {
          close();
          const target = playlists.find((p) => p.id === state.activePlaylistId);
          if (target) {
            target.trackIds = target.trackIds.filter((id) => !state.selectedTrackIds.has(id));
            state.settings = await window.gobifyAPI.settings.update({ playlists });
            state.selectedTrackIds.clear();
            renderPlaylistView();
          }
        };
      }
      menu.querySelector('#ctx-batch-clear').onclick = () => {
        close();
        state.selectedTrackIds.clear();
        document.querySelectorAll('.song-row.selected').forEach((r) => r.classList.remove('selected'));
      };
      return;
    }
  }

  const isFav = favSet.has(track.id);
  const inPlaylists = playlists.filter((pl) => pl.trackIds.includes(track.id));

  menu.innerHTML = `
    <div class="ctx-item" id="ctx-play-now">Play Now</div>
    <div class="ctx-item" id="ctx-play-next">Play Next</div>
    <div class="ctx-item" id="ctx-add-queue">Add to Queue</div>
    <div class="ctx-item" id="ctx-toggle-fav">${isFav ? 'Remove from Favorites' : 'Add to Favorites'}</div>
    <div class="ctx-divider"></div>
    <div class="ctx-item has-sub">
      <span>Add to Playlist</span><span>▸</span>
      <div class="ctx-submenu">
        <div class="ctx-item" id="ctx-new-pl">+ New Playlist</div>
        <div class="ctx-divider"></div>
        ${playlists.map((pl) => `<div class="ctx-item ctx-add-pl" data-id="${escapeHtmlAttr(pl.id)}"><span>${escapeHtmlAttr(pl.name)}</span><span>${pl.trackIds.includes(track.id) ? '✓' : ''}</span></div>`).join('')}
      </div>
    </div>
    ${inPlaylists.length > 0 ? `
      <div class="ctx-item has-sub danger">
        <span>Remove from Playlist</span><span>▸</span>
        <div class="ctx-submenu">
          ${inPlaylists.map((pl) => `<div class="ctx-item danger ctx-rm-pl" data-id="${escapeHtmlAttr(pl.id)}">${escapeHtmlAttr(pl.name)}</div>`).join('')}
        </div>
      </div>` : ''}
    ${isPlaylistView ? `<div class="ctx-item danger" id="ctx-rm-current-pl">Remove from This Playlist</div>` : ''}
    ${canKeyDownload && isOnlineTrack(track) ? `<div class="ctx-item" id="ctx-dl-online-track">⬇ Download MP3</div>` : ''}
    <div class="ctx-divider"></div>
    <div class="ctx-item" id="ctx-edit-info">Edit Track Info</div>
    ${track.artist && track.artist !== 'Unknown Artist' ? `<div class="ctx-item" id="ctx-go-artist">Go to Artist</div>` : ''}
    <div class="ctx-item" id="ctx-refresh-meta">Refresh Metadata & Art</div>
    <div class="ctx-divider"></div>
    <div class="ctx-item" id="ctx-open-folder">Open File Location</div>
    <div class="ctx-item" id="ctx-copy-path">Copy File Path</div>
    <div class="ctx-item danger" id="ctx-delete-file">Delete Local File</div>
  `;

  positionContextMenu(menu, x, y);
  const close = () => menu.classList.add('hidden');

  menu.querySelector('#ctx-play-now').onclick = () => {
    close();
    const idx = listContext.findIndex((t) => t.id === track.id);
    queue.setQueue(listContext, idx >= 0 ? idx : 0);
  };
  menu.querySelector('#ctx-play-next').onclick = () => { close(); queue.enqueueNext(track); };
  menu.querySelector('#ctx-add-queue').onclick = () => { close(); queue.enqueueEnd(track); };
  const dlOnlineBtn = menu.querySelector('#ctx-dl-online-track');
  if (dlOnlineBtn) {
    dlOnlineBtn.onclick = async () => {
      close();
      await state.onlineKeyApi.downloadOnlineTracks([track]);
      if (state.activeView === 'playlists') renderPlaylistView();
    };
  }

  menu.querySelector('#ctx-toggle-fav').onclick = async () => {
    close();
    if (isFav) favSet.delete(track.id);
    else favSet.add(track.id);
    state.settings = await window.gobifyAPI.settings.update({ favorites: [...favSet] });
    renderSongs();
    if (state.activeView === 'playlists') renderPlaylistView();
  };

  menu.querySelector('#ctx-new-pl').onclick = async () => {
    close();
    const name = await showPromptModal({
      title: 'New Playlist',
      label: 'Playlist Name',
      placeholder: 'Enter playlist name…',
      confirmText: 'Create & Add'
    });
    if (!name || !name.trim()) return;
    const id = Date.now().toString();
    const nextPls = [...playlists, { id, name: name.trim(), coverUrl: track.coverUrl || null, trackIds: [track.id] }];
    state.settings = await window.gobifyAPI.settings.update({ playlists: nextPls });
    renderSidebarPlaylists();
  };

  menu.querySelectorAll('.ctx-add-pl').forEach((el) => {
    el.onclick = async () => { close(); await addTrackToPlaylist(track.id, el.dataset.id); };
  });

  menu.querySelectorAll('.ctx-rm-pl').forEach((el) => {
    el.onclick = async () => {
      close();
      const target = playlists.find((p) => p.id === el.dataset.id);
      if (target) {
        target.trackIds = target.trackIds.filter((id) => id !== track.id);
        state.settings = await window.gobifyAPI.settings.update({ playlists });
        if (state.activeView === 'playlists') renderPlaylistView();
      }
    };
  });

  const rmCurrent = menu.querySelector('#ctx-rm-current-pl');
  if (rmCurrent) {
    rmCurrent.onclick = async () => {
      close();
      const target = playlists.find((p) => p.id === state.activePlaylistId);
      if (target) {
        target.trackIds = target.trackIds.filter((id) => id !== track.id);
        state.settings = await window.gobifyAPI.settings.update({ playlists });
        renderPlaylistView();
      }
    };
  }

  menu.querySelector('#ctx-edit-info').onclick = async () => {
    close();
    await showEditTrackModal(track);
  };

  const goArtist = menu.querySelector('#ctx-go-artist');
  if (goArtist) goArtist.onclick = () => { close(); openArtistView(track.artist); };

  menu.querySelector('#ctx-refresh-meta').onclick = async () => {
    close();
    const overrides = { ...(state.settings.trackOverrides || {}) };
    if (overrides[track.id]) overrides[track.id].verified = false;
    state.settings = await window.gobifyAPI.settings.update({ trackOverrides: overrides });
    mergeTrackOverrides();
    await verifyAndEnrichTrack(state.tracks.find((t) => t.id === track.id));
  };

  menu.querySelector('#ctx-open-folder').onclick = () => {
    close();
    window.gobifyAPI.library.showInFolder(track.filePath);
  };

  menu.querySelector('#ctx-copy-path').onclick = () => {
    close();
    navigator.clipboard?.writeText(track.filePath);
  };

  menu.querySelector('#ctx-delete-file').onclick = async () => {
    close();
    const confirmed = await showConfirmModal({
      title: 'Move to Recycle Bin',
      message: `Move "${track.title}" to the Recycle Bin?`,
      confirmText: 'Move to Trash',
      danger: true
    });
    if (!confirmed) return;
    const ok = await window.gobifyAPI.library.trashFile(track.filePath);
    if (ok) await rescanLibrary();
  };
}

function showPlaylistContextMenu(x, y, playlistId) {
  const menu = document.getElementById('context-menu');
  const byId = new Map(state.tracks.map((t) => [t.id, t]));
  const isFav = playlistId === 'favorites';
  const playlists = state.settings.playlists || [];
  const pl = isFav ? null : playlists.find((p) => p.id === playlistId);
  if (!isFav && !pl) return;

  const trackIds = isFav ? state.settings.favorites || [] : pl.trackIds;
  const tracks = trackIds.map((id) => byId.get(id)).filter(Boolean);

  const folders = state.settings.playlistFolders || [];
  menu.innerHTML = `
    <div class="ctx-item" id="ctx-pl-play">Play All</div>
    <div class="ctx-item" id="ctx-pl-shuffle">Shuffle All</div>
    <div class="ctx-item" id="ctx-pl-queue">Add All to Queue</div>
    ${!isFav ? `
      <div class="ctx-divider"></div>
      <div class="ctx-item has-sub">
        <span>Move to Folder</span><span>▸</span>
        <div class="ctx-submenu">
          <div class="ctx-item" id="ctx-pl-new-fld">+ New Folder</div>
          <div class="ctx-item" data-move-fld="">Ungrouped</div>
          <div class="ctx-divider"></div>
          ${folders.map((f) => `<div class="ctx-item" data-move-fld="${escapeHtmlAttr(f.id)}"><span>${escapeHtmlAttr(f.name)}</span><span>${pl.folderId === f.id ? '✓' : ''}</span></div>`).join('')}
        </div>
      </div>
      <div class="ctx-item" id="ctx-pl-top">Send to Top</div>
      <div class="ctx-item" id="ctx-pl-bottom">Send to Bottom</div>
      <div class="ctx-divider"></div>
      <div class="ctx-item" id="ctx-pl-rename">Rename Playlist</div>
      <div class="ctx-item" id="ctx-pl-cover">Change Cover Image…</div>
      ${pl.coverUrl ? `<div class="ctx-item" id="ctx-pl-reset-cover">Reset Cover to Track Art</div>` : ''}
      <div class="ctx-item danger" id="ctx-pl-delete">Delete Playlist</div>
    ` : ''}
  `;

  positionContextMenu(menu, x, y);
  const close = () => menu.classList.add('hidden');

  menu.querySelector('#ctx-pl-play').onclick = () => {
    close();
    if (tracks.length > 0) {
      setPlayingPlaylist(playlistId);
      queue.setQueue(tracks, 0);
    }
  };
  menu.querySelector('#ctx-pl-shuffle').onclick = () => {
    close();
    if (tracks.length === 0) return;
    if (!queue.shuffle) {
      queue.toggleShuffle();
      document.getElementById('btn-shuffle').classList.add('active');
    }
    setPlayingPlaylist(playlistId);
    queue.setQueue(tracks, Math.floor(Math.random() * tracks.length));
  };
  menu.querySelector('#ctx-pl-queue').onclick = () => {
    close();
    tracks.forEach((t) => queue.enqueueEnd(t));
  };

  if (!isFav) {
    const newFldBtn = menu.querySelector('#ctx-pl-new-fld');
    if (newFldBtn) {
      newFldBtn.onclick = async () => {
        close();
        const name = await showPromptModal({
          title: 'New Playlist Folder',
          label: 'Folder Name',
          placeholder: 'Enter folder name…',
          confirmText: 'Create'
        });
        if (!name || !name.trim()) return;
        const id = `fld-${Date.now()}`;
        const nextFolders = [...folders, { id, name: name.trim(), collapsed: false }];
        pl.folderId = id;
        state.settings = await window.gobifyAPI.settings.update({ playlistFolders: nextFolders, playlists });
        renderSidebarPlaylists();
      };
    }

    menu.querySelectorAll('[data-move-fld]').forEach((el) => {
      el.onclick = async () => {
        close();
        pl.folderId = el.dataset.moveFld || null;
        const pruned = pruneSingleItemFolders(state.settings.playlistFolders || [], playlists);
        state.settings = await window.gobifyAPI.settings.update(pruned);
        renderSidebarPlaylists();
      };
    });

    menu.querySelector('#ctx-pl-top').onclick = async () => {
      close();
      const next = [pl, ...playlists.filter((p) => p.id !== pl.id)];
      state.settings = await window.gobifyAPI.settings.update({ playlists: next });
      renderSidebarPlaylists();
      renderHome();
    };
    menu.querySelector('#ctx-pl-bottom').onclick = async () => {
      close();
      const next = [...playlists.filter((p) => p.id !== pl.id), pl];
      state.settings = await window.gobifyAPI.settings.update({ playlists: next });
      renderSidebarPlaylists();
      renderHome();
    };
    menu.querySelector('#ctx-pl-rename').onclick = async () => {
      close();
      const name = await showPromptModal({
        title: 'Rename Playlist',
        label: 'Playlist Name',
        value: pl.name,
        confirmText: 'Rename'
      });
      if (!name || !name.trim()) return;
      pl.name = name.trim();
      state.settings = await window.gobifyAPI.settings.update({ playlists });
      renderSidebarPlaylists();
      if (state.activeView === 'playlists') renderPlaylistView();
      renderHome();
    };
    menu.querySelector('#ctx-pl-cover').onclick = async () => {
      close();
      const url = await window.gobifyAPI.theme.pickImage();
      if (!url) return;
      pl.coverUrl = url;
      state.settings = await window.gobifyAPI.settings.update({ playlists });
      renderSidebarPlaylists();
      if (state.activeView === 'playlists') renderPlaylistView();
      renderHome();
    };
    const resetCoverBtn = menu.querySelector('#ctx-pl-reset-cover');
    if (resetCoverBtn) {
      resetCoverBtn.onclick = async () => {
        close();
        pl.coverUrl = '';
        state.settings = await window.gobifyAPI.settings.update({ playlists });
        renderSidebarPlaylists();
        if (state.activeView === 'playlists') renderPlaylistView();
        renderHome();
      };
    }
    menu.querySelector('#ctx-pl-delete').onclick = async () => {
      close();
      const confirmed = await showConfirmModal({
        title: 'Delete Playlist',
        message: `Delete playlist "${pl.name}"? Your audio files will not be deleted.`,
        confirmText: 'Delete',
        danger: true
      });
      if (!confirmed) return;
      const next = playlists.filter((p) => p.id !== pl.id);
      const pruned = pruneSingleItemFolders(state.settings.playlistFolders || [], next);
      state.settings = await window.gobifyAPI.settings.update(pruned);
      if (state.activePlaylistId === pl.id) state.activePlaylistId = 'favorites';
      renderSidebarPlaylists();
      if (state.activeView === 'playlists') renderPlaylistView();
      renderHome();
    };
  }
}

function showFolderContextMenu(x, y, folderId) {
  const menu = document.getElementById('context-menu');
  const folders = state.settings.playlistFolders || [];
  const fld = folders.find((f) => f.id === folderId);
  if (!fld) return;

  menu.innerHTML = `
    <div class="ctx-item" id="ctx-fld-rename">Rename Folder</div>
    <div class="ctx-item danger" id="ctx-fld-delete">Delete Folder (Keep Playlists)</div>
  `;
  positionContextMenu(menu, x, y);
  const close = () => menu.classList.add('hidden');

  menu.querySelector('#ctx-fld-rename').onclick = async () => {
    close();
    const name = await showPromptModal({
      title: 'Rename Folder',
      label: 'Folder Name',
      value: fld.name,
      confirmText: 'Rename'
    });
    if (!name || !name.trim()) return;
    fld.name = name.trim();
    state.settings = await window.gobifyAPI.settings.update({ playlistFolders: folders });
    renderSidebarPlaylists();
  };

  menu.querySelector('#ctx-fld-delete').onclick = async () => {
    close();
    const nextFolders = folders.filter((f) => f.id !== folderId);
    const playlists = (state.settings.playlists || []).map((p) => (p.folderId === folderId ? { ...p, folderId: null } : p));
    state.settings = await window.gobifyAPI.settings.update({ playlistFolders: nextFolders, playlists });
    renderSidebarPlaylists();
  };
}

function escapeHtmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function openModal(renderContent) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('gobify-modal-overlay');
    const box = document.getElementById('gobify-modal-box');
    if (!overlay || !box) return resolve(null);

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      overlay.classList.add('hidden');
      box.innerHTML = '';
      window.removeEventListener('keydown', onKey);
      overlay.onclick = null;
      resolve(val);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
      }
    };

    window.addEventListener('keydown', onKey);
    overlay.onclick = (e) => {
      if (e.target === overlay) finish(null);
    };

    renderContent(box, finish);
    overlay.classList.remove('hidden');
  });
}

function showPromptModal({ title = 'Input', subtitle = '', label = 'Name', value = '', placeholder = '', confirmText = 'Confirm' } = {}) {
  return openModal((box, finish) => {
    box.innerHTML = `
      <div class="gobify-modal-header">
        <div>
          <div class="gobify-modal-title">${escapeHtmlAttr(title)}</div>
          ${subtitle ? `<div class="gobify-modal-sub">${escapeHtmlAttr(subtitle)}</div>` : ''}
        </div>
        <button class="icon-btn" id="modal-close-x" title="Close">✕</button>
      </div>
      <div class="gobify-modal-field">
        <label class="gobify-modal-label">${escapeHtmlAttr(label)}</label>
        <input id="modal-prompt-input" class="gobify-modal-input" type="text" value="${escapeHtmlAttr(value)}" placeholder="${escapeHtmlAttr(placeholder)}" />
      </div>
      <div class="gobify-modal-actions">
        <button class="btn" id="modal-cancel-btn">Cancel</button>
        <button class="btn primary" id="modal-confirm-btn">${escapeHtmlAttr(confirmText)}</button>
      </div>
    `;
    const input = box.querySelector('#modal-prompt-input');
    box.querySelector('#modal-close-x').onclick = () => finish(null);
    box.querySelector('#modal-cancel-btn').onclick = () => finish(null);
    box.querySelector('#modal-confirm-btn').onclick = () => finish(input.value);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(input.value);
      }
    };
    setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  });
}

function showConfirmModal({ title = 'Confirm', message = '', confirmText = 'Confirm', danger = false } = {}) {
  return openModal((box, finish) => {
    box.innerHTML = `
      <div class="gobify-modal-header">
        <div class="gobify-modal-title">${escapeHtmlAttr(title)}</div>
        <button class="icon-btn" id="modal-close-x" title="Close">✕</button>
      </div>
      <div class="gobify-modal-message">${escapeHtmlAttr(message)}</div>
      <div class="gobify-modal-actions">
        <button class="btn" id="modal-cancel-btn">Cancel</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" id="modal-confirm-btn">${escapeHtmlAttr(confirmText)}</button>
      </div>
    `;
    box.querySelector('#modal-close-x').onclick = () => finish(false);
    box.querySelector('#modal-cancel-btn').onclick = () => finish(false);
    box.querySelector('#modal-confirm-btn').onclick = () => finish(true);
    setTimeout(() => box.querySelector('#modal-confirm-btn')?.focus(), 20);
  });
}

async function showEditTrackModal(track) {
  if (!track) return;
  const existingOv = (state.settings.trackOverrides || {})[track.id] || {};
  let pendingCover = existingOv.coverUrl ?? track.coverUrl ?? '';
  let resetCover = false;

  const result = await openModal((box, finish) => {
    box.innerHTML = `
      <div class="gobify-modal-header">
        <div>
          <div class="gobify-modal-title">Edit Song Info</div>
          <div class="gobify-modal-sub">${formatTime(track.duration)} · ${escapeHtmlAttr(track.filePath || '')}</div>
        </div>
        <button class="icon-btn" id="modal-close-x" title="Close">✕</button>
      </div>
      <div class="gobify-modal-cover-row">
        <div class="gobify-modal-cover-preview" id="edit-cover-preview">
          ${pendingCover ? `<img src="${escapeHtmlAttr(pendingCover)}" />` : ICON_NOTE}
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;flex:1;">
          <div style="font-size:12px;color:var(--text-secondary);">Custom artwork (supports PNG, JPG, WEBP, GIF)</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn" id="edit-cover-pick">Change Cover…</button>
            <button class="btn" id="edit-cover-reset">Reset Cover</button>
          </div>
        </div>
      </div>
      <div class="gobify-modal-grid">
        <div class="gobify-modal-field">
          <label class="gobify-modal-label">Title</label>
          <input id="edit-meta-title" class="gobify-modal-input" type="text" value="${escapeHtmlAttr(track.title || '')}" />
        </div>
        <div class="gobify-modal-field">
          <label class="gobify-modal-label">Artist</label>
          <input id="edit-meta-artist" class="gobify-modal-input" type="text" value="${escapeHtmlAttr(track.artist || '')}" />
        </div>
        <div class="gobify-modal-field">
          <label class="gobify-modal-label">Album</label>
          <input id="edit-meta-album" class="gobify-modal-input" type="text" value="${escapeHtmlAttr(track.album || '')}" />
        </div>
        <div class="gobify-modal-field">
          <label class="gobify-modal-label">Genre</label>
          <input id="edit-meta-genre" class="gobify-modal-input" type="text" value="${escapeHtmlAttr(track.genre || '')}" />
        </div>
      </div>
      <div class="gobify-modal-actions" style="justify-content:space-between;">
        <button class="btn danger" id="edit-meta-reset-all" title="Clear all custom metadata overrides">Reset All</button>
        <div style="display:flex;gap:8px;">
          <button class="btn" id="modal-cancel-btn">Cancel</button>
          <button class="btn primary" id="modal-save-btn">Save Changes</button>
        </div>
      </div>
    `;

    const previewEl = box.querySelector('#edit-cover-preview');
    const titleEl = box.querySelector('#edit-meta-title');
    const artistEl = box.querySelector('#edit-meta-artist');
    const albumEl = box.querySelector('#edit-meta-album');
    const genreEl = box.querySelector('#edit-meta-genre');

    box.querySelector('#modal-close-x').onclick = () => finish(null);
    box.querySelector('#modal-cancel-btn').onclick = () => finish(null);
    box.querySelector('#edit-cover-pick').onclick = async () => {
      const url = await window.gobifyAPI.theme.pickImage();
      if (!url) return;
      pendingCover = url;
      resetCover = false;
      previewEl.innerHTML = `<img src="${escapeHtmlAttr(url)}" />`;
    };
    box.querySelector('#edit-cover-reset').onclick = () => {
      pendingCover = '';
      resetCover = true;
      const rawTrack = state.rawTracks.find((t) => t.id === track.id);
      previewEl.innerHTML = rawTrack?.coverUrl ? `<img src="${escapeHtmlAttr(rawTrack.coverUrl)}" />` : ICON_NOTE;
    };
    box.querySelector('#edit-meta-reset-all').onclick = () => finish({ resetAll: true });
    const submit = () => {
      finish({
        title: titleEl.value.trim(),
        artist: artistEl.value.trim(),
        album: albumEl.value.trim(),
        genre: genreEl.value.trim(),
        coverUrl: pendingCover,
        resetCover
      });
    };
    box.querySelector('#modal-save-btn').onclick = submit;
    [titleEl, artistEl, albumEl, genreEl].forEach((inp) => {
      inp.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        }
      };
    });
    setTimeout(() => {
      titleEl.focus();
      titleEl.select();
    }, 20);
  });

  if (!result) return;

  const overrides = { ...(state.settings.trackOverrides || {}) };
  if (result.resetAll) {
    delete overrides[track.id];
  } else {
    const nextOv = {
      ...(overrides[track.id] || {}),
      title: result.title || track.title,
      artist: result.artist || track.artist,
      album: result.album,
      genre: result.genre
    };
    if (result.resetCover) delete nextOv.coverUrl;
    else if (result.coverUrl) nextOv.coverUrl = result.coverUrl;
    overrides[track.id] = nextOv;
  }

  state.settings = await window.gobifyAPI.settings.update({ trackOverrides: overrides });
  mergeTrackOverrides();
  applyFilterAndSort();
  renderHome();
  renderSidebarPlaylists();
  if (state.activeView === 'playlists') renderPlaylistView();
  if (state.activeView === 'queue') renderQueueView();
  if (queue.currentTrack?.id === track.id) {
    const updated = state.tracks.find((t) => t.id === track.id);
    if (updated) updateNowPlayingUI(updated);
  }
}

init();
