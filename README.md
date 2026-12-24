<div align="center">
  <img src="assets/icon.png" alt="Gobify V2 Icon" width="84" />
  <h1>Gobify V2</h1>
  <p><strong>Modular OLED-first desktop music player built with Electron, Web Audio API, and WebGL2.</strong></p>

  <p>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-LTS%20Required-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js Required" /></a>
    <img src="https://img.shields.io/badge/Electron-Desktop-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/WebGL2-Raymarched%20Shaders-E50914?style=flat-square" alt="WebGL2" />
    <img src="https://img.shields.io/badge/Web%20Audio-10--Band%20EQ-111116?style=flat-square" alt="Web Audio API" />
  </p>
</div>

---

## Screenshots

<div align="center">
  <img src="assets/screenshots/intro.png" alt="Gobify V2 Intro Splash" width="85%" />
</div>

| Home (Deck & Top Played Playlists) | Home (Classic V1 Playlist Grid) |
| :---: | :---: |
| ![Home V2 View](assets/screenshots/home-v2.jpg) | ![Home Classic V1 View](assets/screenshots/home.jpg) |

| Now Playing (Menger Sponge Flythrough) | Now Playing (Britney's Spaceship Kali) |
| :---: | :---: |
| ![Now Playing Menger Sponge](assets/screenshots/now-playing-menger.jpg) | ![Now Playing Kali](assets/screenshots/now-playing-kali.jpg) |

| Songs & Artist Profile | 3D Equalizer City Visualizer |
| :---: | :---: |
| ![Songs & Artist Profile](assets/screenshots/songs-artist.jpg) | ![3D Equalizer City](assets/screenshots/visualizer-city.jpg) |

| Listening Journey Stats | Appearance, UI Skins & Backgrounds |
| :---: | :---: |
| ![Listening Stats](assets/screenshots/stats.jpg) | ![Appearance and Skins Settings](assets/screenshots/settings-skins.jpg) |

---

## Requirements & Installation

### Option 1: Portable Executable (No Setup Required)
1. Download or clone this repository.
2. Double-click **`Gobify V2.exe`** at the project root — no Node.js installation required.
3. Open **Settings → General & Library** and add your local music folder(s).

### Option 2: Run from Source (`install.bat` / `start.bat`)
1. Run **`install.bat`** to automatically install the latest **Node.js (LTS)** and all npm dependencies:
   ```bat
   install.bat
   ```
2. Launch **`start.bat`** (opens the app alongside its live debug console):
   ```bat
   start.bat
   ```
3. Or run manually via CLI (requires **[Node.js (LTS)](https://nodejs.org/)**):
   ```bash
   npm install
   npm start
   ```

---

## Key Features

### Audio Engine & Playback
- **10-Band Real-Time Equalizer**: `BiquadFilterNode` EQ (`32Hz`–`16kHz`) with built-in presets (`Flat`, `Bass Boost`, `Rock`, `Electronic`, `Vocal Focus`, `LateNight`) and master toggle.
- **DJ-Style Staged Crossfade & Smart Auto-Mix**: Outgoing tracks hold steady before fading out while incoming tracks swell in smoothly. Configurable `0–15s` **Auto-Crossfade** and **Skip Crossfade**, plus **Uninterrupted Fast-Skip Hold**.
- **Soft Pause & Resume**: Configurable `0–15s` volume ramps, **Volume Normalization**, **Playback Speed**, **Stereo Balance**, **Mono Audio (Single-Earbud)**, **Master Volume Ceiling**, and **Hardware Output A/B Swapping** via custom hotkey.
- **HTTP 206 Range Streaming**: Instant seeking across `.mp3`, `.flac`, `.wav`, `.ogg`, `.opus`, `.m4a`, `.aac`, `.wma`, and `.webm`.

### Now Playing & Raymarched 3D Fractals
- **4-Corner OLED Spectrum Bars & Spinning Vinyl**: Audio-reactive corner bars framing a spinning vinyl deck, synced lyric preview, and a **20-second "Next Playing" slide-up pill**.
- **13 Real-Time WebGL2 Raymarched Fractals & Tunnels**: *Menger Sponge Flythrough*, *Britney's Spaceship (Kali)*, *Ancient Temple (Kali)*, *Abstract Corridor (Nimitz)*, *Folded Cyber Tunnel*, *Kali Fractal Flythrough*, *Infinite Torus Tunnel*, *Apollonian Tunnel*, *Gyroid SDF Tunnel*, *Hyperbolic Julia (FF5591)*, *Fractal Tree & Tower*, *Mandelbulb 3D*, and *Kaleidoscopic IFS*.
- **Per-Fractal Controls & Album-Art Color Matching**: Saves per-fractal **Reactivity**, **Speed**, **Scale**, **Brightness**, and **Color Source** (`Match Album / Song Art`, `Default Fractal Colors`, `Theme Accent Colors`, or `Custom Colors`), with auto-hiding fullscreen controls.

### Studio Visualizers (WebGL2 & 2D)
- **6 Raymarched & Volumetric Visualizers**: *3D Equalizer City*, *Black Hole Accretion*, *3D Audio Terrain Canyon*, *Volumetric Plasma Core*, *3D Hex Pulse Matrix*, and *Milkdrop Liquid Warp*.
- **Classic Studio Modes**: *OLED Spectrum Bars*, *Studio Radial Pulse*, *Studio Phosphor Oscilloscope*, *3D Gravity Particle Storm*, and *GPU Nebula / Tunnel / Waves / Synthwave*.
- **Strict GPU & RAM Release**: WebGL2 programs, buffers, and canvas backing stores are freed immediately when switching away from Now Playing or Visualizer.

### Library, Playlists, Lyrics & Stats
- **Native Apple Music Artist & Artwork Lookup**: Automatically fetches artist profiles, full discographies, album tracklists, genres, and missing album/song artwork directly from Apple Music/iTunes — no API key or account sign-in required. Search any artist in **Songs**, open their profile, browse albums oldest-to-newest, and see which tracks you already own locally.
- **Incremental Library Scanner**: Caches metadata and artwork locally, strips `- Topic` and `Unknown Album` clutter, and includes a one-click **Missing Song Artwork** scan in Settings.
- **Drag-and-Drop Playlists, GIF Covers & Folders**: Reorder playlists from either the Sidebar or Home grid, hold to create auto-dissolving folders, set animated **GIF** covers, see your **Top 3 Most Played Playlists** in the Home hero deck, and **Multi-Select** (`Shift+Click`, `Ctrl+Click`, `Ctrl+A`) with batch right-click actions.
- **Custom OLED Pop-Out Modals**: Built-in **Edit Song Info** modal (live cover preview, Change/Reset Cover, Title, Artist, Album, Genre) and themed prompts/confirmations.
- **Synced Lyrics & Stats**: Reads `.lrc` / embedded lyrics + **LRCLIB** refinement with word-by-word highlight, plus **Listening Journey Stats** (14-day trend, 35-day heatmap, Top Artists, Top Tracks, Genre & Format breakdowns).
- **Skins & Border Modes**: Multiple skins, per-panel background images (**Opacity**, **Blur**, **X/Y**, **Scale**), full **Custom Skin Snapshots** (with right-click delete), and **None / Static / Animated / Beat-Reactive** border modes.
