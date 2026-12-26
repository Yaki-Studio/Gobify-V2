export class LyricsEngine {
  constructor(containerEl, { onSeek = null } = {}) {
    this.container = containerEl;
    this.onSeek = onSeek;
    this.lines = [];
    this.isSynced = false;
    this.activeIdx = -1;
    this.offsetSeconds = 0;
    this.autoScroll = true;
    this.fallbackTrack = null;
  }

  setTrack(track) {
    this.fallbackTrack = track || null;
  }

  setOffset(delta) {
    this.offsetSeconds = Math.round((this.offsetSeconds + delta) * 10) / 10;
    return this.offsetSeconds;
  }

  resetOffset() {
    this.offsetSeconds = 0;
    return 0;
  }

  setAutoScroll(enabled) {
    this.autoScroll = Boolean(enabled);
    return this.autoScroll;
  }

  loadResult(result, track = null) {
    if (track) this.fallbackTrack = track;
    this.activeIdx = -1;
    this.lines = [];
    this.isSynced = false;

    const rawText = result?.syncedLyrics || result?.plainLyrics || (typeof result === 'string' ? result : '');
    if (!rawText || !rawText.trim()) {
      const t = this.fallbackTrack;
      if (t?.coverUrl) {
        this.container.innerHTML = `
          <div class="lyrics-empty-art-wrap">
            <img class="lyrics-empty-art" src="${this.escapeHtml(t.coverUrl)}" />
            <div class="lyrics-empty-title">${this.escapeHtml(t.title)}</div>
            <div class="lyrics-empty-sub">${this.escapeHtml(t.artist)}</div>
            <div class="lyrics-empty-note">No lyrics found</div>
          </div>`;
      } else {
        this.container.innerHTML = `<div class="lyric-line">No lyrics found.</div>`;
      }
      return;
    }

    const lrcRegex = /^\[(\d{2}):(\d{2})(?:\.(\d{2,3}))?\]\s*(.*)$/;
    const wordTagRegex = /<(\d{2}):(\d{2})(?:\.(\d{2,3}))?>\s*([^<]+)/g;
    const parsed = [];

    for (const line of rawText.split(/\r?\n/)) {
      const m = line.match(lrcRegex);
      if (m) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const ms = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) : 0;
        const time = min * 60 + sec + ms / 1000;
        const rawBody = m[4].trim();
        if (!rawBody) continue;

        // Check for enhanced LRC word timestamps <mm:ss.xx>
        const explicitWords = [];
        let wm;
        while ((wm = wordTagRegex.exec(rawBody)) !== null) {
          const wMin = parseInt(wm[1], 10);
          const wSec = parseInt(wm[2], 10);
          const wMs = wm[3] ? parseInt(wm[3].padEnd(3, '0'), 10) : 0;
          explicitWords.push({
            time: wMin * 60 + wSec + wMs / 1000,
            text: wm[4].trim()
          });
        }

        const cleanText = rawBody.replace(/<\d{2}:\d{2}(?:\.\d{2,3})?>/g, '').replace(/\s+/g, ' ').trim();
        parsed.push({
          time,
          text: cleanText,
          words: explicitWords.length > 0 ? explicitWords : null
        });
      }
    }

    if (parsed.length > 0) {
      this.isSynced = true;
      this.lines = parsed.sort((a, b) => a.time - b.time);

      // Compute word-by-word timing for lines without explicit <mm:ss.xx> tags
      for (let i = 0; i < this.lines.length; i++) {
        const line = this.lines[i];
        if (!line.words) {
          const nextTime = this.lines[i + 1] ? this.lines[i + 1].time : line.time + 4.0;
          const span = Math.max(0.4, Math.min(8.0, nextTime - line.time));
          const tokens = line.text.split(/\s+/).filter(Boolean);
          const totalChars = tokens.reduce((acc, w) => acc + Math.max(1, w.length), 0) || 1;
          let cursor = line.time;
          line.words = tokens.map((word) => {
            const wStart = cursor;
            const share = (Math.max(1, word.length) / totalChars) * span * 0.92;
            cursor += share;
            return { time: wStart, text: word };
          });
        }
      }
    } else {
      this.lines = rawText
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text) => ({ time: 0, text, words: null }));
    }

    this.render();
  }

  render() {
    this.container.innerHTML = this.lines
      .map((l, i) => {
        const body = l.words
          ? l.words.map((w, wi) => `<span class="lyric-word" data-w-idx="${wi}">${this.escapeHtml(w.text)}</span>`).join(' ')
          : this.escapeHtml(l.text);
        return `<div class="lyric-line ${this.isSynced ? 'clickable-artist' : ''}" data-idx="${i}" data-time="${l.time}">${body}</div>`;
      })
      .join('');

    if (this.isSynced && this.onSeek) {
      this.container.querySelectorAll('.lyric-line').forEach((el) => {
        el.onclick = () => {
          const t = parseFloat(el.dataset.time);
          if (Number.isFinite(t)) this.onSeek(Math.max(0, t - this.offsetSeconds));
        };
      });
    }
  }

  sync(currentTime) {
    if (!this.isSynced || this.lines.length === 0) return;
    const adjusted = currentTime + this.offsetSeconds;
    let idx = -1;
    for (let i = 0; i < this.lines.length; i++) {
      if (adjusted >= this.lines[i].time) idx = i;
      else break;
    }

    const children = this.container.children;
    if (idx !== this.activeIdx) {
      this.activeIdx = idx;
      for (let i = 0; i < children.length; i++) {
        const isActive = i === idx;
        children[i].classList.toggle('active', isActive);
        children[i].classList.toggle('past', i < idx);
        if (!isActive) {
          children[i].querySelectorAll('.lyric-word.lit').forEach((w) => w.classList.remove('lit'));
        }
      }
      if (this.autoScroll && idx >= 0 && children[idx]) {
        children[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    // Word-by-word highlight on the active line
    if (idx >= 0 && children[idx] && this.lines[idx]?.words) {
      const words = this.lines[idx].words;
      const wordEls = children[idx].querySelectorAll('.lyric-word');
      for (let wi = 0; wi < words.length; wi++) {
        if (wordEls[wi]) {
          wordEls[wi].classList.toggle('lit', adjusted >= words[wi].time);
        }
      }
    }
  }

  escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
}
