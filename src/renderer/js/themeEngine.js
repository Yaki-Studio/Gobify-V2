export const THEME_PRESETS = {
  'oled-crimson': { accent: '#e50914', secondary: '#ff4d6d' },
  'cyber-violet': { accent: '#a855f7', secondary: '#06b6d4' },
  'emerald-matrix': { accent: '#10b981', secondary: '#0ea5e9' },
  'arctic-cyan': { accent: '#22d3ee', secondary: '#3b82f6' }
};

export const SKIN_CATEGORIES = ['All', 'Structural & HUD', 'Retro & Hardware', 'Music & Fandom', 'Custom'];

export const BUILTIN_SKINS = [
  { id: 'gobify-v1', name: 'Gobify Classic (V1)', category: 'Structural & HUD', desc: 'Original V1 OLED #050505 + #22c55e green look', colors: ['#050505', '#22c55e'] },
  { id: 'mecha-frame', name: 'Mecha Frame', category: 'Structural & HUD', desc: 'Zero-gap stepped HUD with sloped player deck', colors: ['#050507', '#e50914'] },
  { id: 'cyber-hex', name: 'Cyber Hex', category: 'Structural & HUD', desc: 'Chevron sidebar + raised center hex deck', colors: ['#08080c', '#ff4d6d'] },
  { id: 'command-bridge', name: 'Command Bridge', category: 'Structural & HUD', desc: 'Top-mounted player bar + right sidebar', colors: ['#060609', '#22d3ee'] },
  { id: 'floating-dock', name: 'Floating Dock', category: 'Structural & HUD', desc: 'Centered glass dock + frosted panels', colors: ['#12121a', '#a855f7'] },
  { id: 'sleek-oled', name: 'Sleek OLED', category: 'Structural & HUD', desc: 'Clean minimal classic OLED layout', colors: ['#000000', '#10b981'] },
  { id: 'dos-terminal', name: 'MS-DOS CRT', category: 'Retro & Hardware', desc: 'Phosphor green monospace + CRT scanlines', colors: ['#020804', '#33ff66'] },
  { id: 'studio-rack', name: 'Studio Rack 19"', category: 'Retro & Hardware', desc: 'Fused gunmetal rack + recessed LCD', colors: ['#13141a', '#34d399'] },
  { id: 'steampunk-brass', name: 'Steampunk Brass', category: 'Retro & Hardware', desc: 'Mahogany, copper & arched brass observatory', colors: ['#160d08', '#d49b38'] },
  { id: 'rock-metal', name: 'Heavy Rock Stage', category: 'Music & Fandom', desc: 'Right sidebar + amp grille & jagged steel', colors: ['#0c0c0e', '#ff1e1e'] },
  { id: 'tardis-whovian', name: 'Doctor Unknown', category: 'Music & Fandom', desc: 'Cobalt time-box trim + circular vortex art', colors: ['#02162e', '#fbbf24'] },
  { id: 'vinyl-lounge', name: 'Vinyl Lounge', category: 'Music & Fandom', desc: 'Curved arch console + circular vinyl art', colors: ['#120f0b', '#f59e0b'] }
];

const FONT_MAP = {
  sans: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
  mono: "'Cascadia Code', Consolas, 'Courier New', monospace",
  serif: "Georgia, 'Times New Roman', serif"
};

export class ThemeEngine {
  constructor(themeSettings) {
    this.settings = themeSettings;
    this.currentAlbumArt = '';
    this.loadedCustomSkins = [];
  }

  async loadCustomSkins() {
    try {
      const list = await window.gobifyAPI.skins.listCustom();
      for (const skin of list) {
        const existing = document.querySelector(`link[data-custom-skin="${skin.id}"]`);
        if (existing) {
          existing.href = `${skin.url}?t=${Date.now()}`;
        } else {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = skin.url;
          link.dataset.customSkin = skin.id;
          document.head.appendChild(link);
        }
      }
      this.loadedCustomSkins = list.map((s) => ({
        id: s.id,
        name: s.name,
        category: 'Custom',
        desc: 'User saved skin',
        colors: ['#0c0c10', '#e50914']
      }));
      return this.loadedCustomSkins;
    } catch {
      return [];
    }
  }

  getActiveColors() {
    const preset = THEME_PRESETS[this.settings.preset] || THEME_PRESETS['oled-crimson'];
    if (this.settings.customColors) {
      return {
        accent: this.settings.accentColor || preset.accent,
        secondary: this.settings.accentSecondary || preset.secondary
      };
    }
    return preset;
  }

  applyAll() {
    const root = document.documentElement;
    const { accent, secondary } = this.getActiveColors();

    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-secondary', secondary);
    root.style.setProperty('--border-speed', `${this.settings.borderSpeed || 6}s`);
    root.setAttribute('data-border-mode', this.settings.borderMode || 'animated');
    root.setAttribute('data-skin', this.settings.uiStyle || 'mecha-frame');

    this.applyCustomOverrides();
    this.applyBackgrounds();
  }

  applyCustomOverrides() {
    let styleEl = document.getElementById('theme-custom-overrides');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'theme-custom-overrides';
      document.head.appendChild(styleEl);
    }

    const rules = [];
    if (this.settings.panelGap !== null && this.settings.panelGap !== undefined) {
      const gap = `${this.settings.panelGap}px`;
      rules.push(`.app-shell { padding: ${gap} !important; gap: ${gap} !important; }`);
      rules.push(`.workspace { gap: ${gap} !important; }`);
    }
    if (this.settings.panelRadius !== null && this.settings.panelRadius !== undefined) {
      const r = `${this.settings.panelRadius}px`;
      rules.push(`.panel, .track-card, .glass-box, .stat-card { border-radius: ${r} !important; clip-path: none !important; }`);
    }
    if (this.settings.fontOverride && FONT_MAP[this.settings.fontOverride]) {
      rules.push(`:root { --font-sans: ${FONT_MAP[this.settings.fontOverride]} !important; }`);
    }
    styleEl.textContent = rules.join('\n');
  }

  generateCustomSkinCss(skinId) {
    const { accent, secondary } = this.getActiveColors();
    const gap = this.settings.panelGap ?? 6;
    const radius = this.settings.panelRadius ?? 8;
    const font = this.settings.fontOverride && FONT_MAP[this.settings.fontOverride]
      ? FONT_MAP[this.settings.fontOverride]
      : FONT_MAP.sans;

    return `/* Custom Gobify Skin: ${skinId} */
[data-skin="${skinId}"] {
  --accent: ${accent};
  --accent-secondary: ${secondary};
  --border-speed: ${this.settings.borderSpeed || 6}s;
  --font-sans: ${font};
}

[data-skin="${skinId}"] .app-shell,
[data-skin="${skinId}"] .workspace {
  padding: ${gap}px;
  gap: ${gap}px;
}

[data-skin="${skinId}"] .panel,
[data-skin="${skinId}"] .track-card,
[data-skin="${skinId}"] .glass-box,
[data-skin="${skinId}"] .stat-card {
  border-radius: ${radius}px;
}
`;
  }

  setAlbumArt(url) {
    this.currentAlbumArt = url || '';
    this.applyBackgrounds();
  }

  resolveImage(config) {
    if (!config || config.mode === 'none') return '';
    if (config.mode === 'album') return this.currentAlbumArt;
    if (config.mode === 'custom') return config.customImage || '';
    return '';
  }

  applyBackgrounds() {
    const globalEl = document.getElementById('global-backdrop');
    const g = this.settings.globalBg;
    const globalUrl = this.resolveImage(g);

    const applyFit = (el, fit, scaleVal) => {
      if (fit === 'stretch') {
        el.style.backgroundSize = '100% 100%';
        el.style.backgroundRepeat = 'no-repeat';
      } else if (fit === 'tile') {
        el.style.backgroundSize = `${Math.round((scaleVal || 1) * 240)}px`;
        el.style.backgroundRepeat = 'repeat';
      } else if (fit === 'contain') {
        el.style.backgroundSize = 'contain';
        el.style.backgroundRepeat = 'no-repeat';
      } else {
        el.style.backgroundSize = 'cover';
        el.style.backgroundRepeat = 'no-repeat';
      }
    };

    if (globalEl) {
      const gx = g.posX ?? 50;
      const gy = g.posY ?? 50;
      const gs = g.scale ?? 1.05;
      const gFit = g.fit || 'cover';
      globalEl.style.backgroundImage = globalUrl ? `url("${globalUrl}")` : 'none';
      globalEl.style.opacity = globalUrl ? String(g.opacity ?? 0.22) : '0';
      globalEl.style.filter = `blur(${g.blur ?? 24}px)`;
      globalEl.style.backgroundPosition = `${gx}% ${gy}%`;
      globalEl.style.transformOrigin = `${gx}% ${gy}%`;
      globalEl.style.transform = gFit === 'tile' ? 'none' : `scale(${gs})`;
      applyFit(globalEl, gFit, gs);
    }

    const panels = ['sidebar', 'main', 'player', 'lyrics'];
    for (const key of panels) {
      const el = document.getElementById(`bg-${key}`);
      if (!el) continue;
      const cfg = this.settings.panelBgs?.[key] || { mode: 'inherit', opacity: 0.2, blur: 18 };
      const url = cfg.mode === 'inherit' ? '' : this.resolveImage(cfg);
      const px = cfg.posX ?? 50;
      const py = cfg.posY ?? 50;
      const ps = cfg.scale ?? 1.05;
      const pFit = cfg.fit || 'cover';

      el.style.backgroundImage = url ? `url("${url}")` : 'none';
      el.style.opacity = url ? String(cfg.opacity ?? 0.25) : '0';
      el.style.filter = `blur(${cfg.blur ?? 18}px)`;
      el.style.backgroundPosition = `${px}% ${py}%`;
      el.style.transformOrigin = `${px}% ${py}%`;
      el.style.transform = pFit === 'tile' ? 'none' : `scale(${ps})`;
      applyFit(el, pFit, ps);
    }
  }

  updateBeatEnergy(energy) {
    if (this.settings.borderMode !== 'beat') return;
    document.documentElement.style.setProperty('--beat-energy', energy.toFixed(3));
  }
}
