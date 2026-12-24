const fs = require('fs');
const path = require('path');
const { app } = require('electron');

/**
 * Detects and loads an optional local extension module when present.
 */
class UnlockLoader {
  constructor(appRoot) {
    let userDataDir = null;
    try {
      userDataDir = app?.getPath('userData') || null;
    } catch {}

    const candidates = [
      process.env.PORTABLE_EXECUTABLE_DIR,
      path.dirname(process.execPath),
      process.cwd(),
      userDataDir,
      appRoot
    ].filter(Boolean);

    const resolvedRoot =
      candidates.find((dir) => fs.existsSync(path.join(dir, 'LOCK', 'KEY', 'manifest.json'))) || appRoot;

    this.unlockDir = path.join(resolvedRoot, 'LOCK', 'KEY');
    this.manifestPath = path.join(this.unlockDir, 'manifest.json');
    this.loaded = false;
    this.manifest = null;
    this.plugin = null;
    this.rendererPath = null;
  }

  init(context) {
    if (!fs.existsSync(this.manifestPath)) {
      return this.getStatus();
    }

    try {
      const raw = fs.readFileSync(this.manifestPath, 'utf8');
      this.manifest = JSON.parse(raw);
      if (this.manifest && this.manifest.entry) {
        const entryPath = path.join(this.unlockDir, this.manifest.entry);
        if (fs.existsSync(entryPath)) {
          const pluginFactory = require(entryPath);
          if (typeof pluginFactory === 'function') {
            this.plugin = pluginFactory(context);
          } else if (pluginFactory && typeof pluginFactory.init === 'function') {
            pluginFactory.init(context);
            this.plugin = pluginFactory;
          }
          if (this.manifest.renderer) {
            const rPath = path.join(this.unlockDir, this.manifest.renderer);
            if (fs.existsSync(rPath)) this.rendererPath = rPath;
          }
          this.loaded = true;
        }
      }
    } catch (err) {
      console.error('[ExtensionLoader] Failed to initialize extension:', err);
    }

    return this.getStatus();
  }

  getStatus() {
    return {
      unlocked: this.loaded,
      name: this.manifest?.name || null,
      version: this.manifest?.version || null,
      capabilities: this.manifest?.capabilities || [],
      rendererUrl: this.rendererPath ? `gobify-media://file?path=${encodeURIComponent(this.rendererPath)}` : null
    };
  }
}

module.exports = { UnlockLoader };
