/**
 * Manages playback queue, Fisher-Yates shuffle, Play Next / Add to Queue,
 * repeat modes ('off' | 'all' | 'one'), and Fast-Skip Debouncing.
 */
export class QueueManager {
  constructor({ onTrackSelected, onCommitPlayback, onHoldAnchor, onQueueExhausted }) {
    this.originalList = [];
    this.queue = [];
    this.index = -1;
    this.shuffle = false;
    this.repeat = 'all'; // 'off' | 'all' | 'one'
    this.skipCrossfadeSeconds = 1.5;

    this.onTrackSelected = onTrackSelected;
    this.onCommitPlayback = onCommitPlayback;
    this.onHoldAnchor = onHoldAnchor;
    this.onQueueExhausted = onQueueExhausted;

    this.skipTimer = null;
    this.lastSkipAt = 0;
  }

  get currentTrack() {
    return this.queue[this.index] || null;
  }

  setQueue(list, startIndex = 0, { useCrossfade = false } = {}) {
    this.originalList = [...list];
    const targetTrack = list[startIndex];

    if (this.shuffle) {
      this.queue = this.fisherYates(list, targetTrack);
      this.index = 0;
    } else {
      this.queue = [...list];
      this.index = startIndex;
    }

    this.selectCurrent({ useCrossfade, immediate: true });
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    const current = this.currentTrack;
    if (this.shuffle) {
      this.queue = this.fisherYates(this.originalList, current);
      this.index = current ? 0 : -1;
    } else {
      this.queue = [...this.originalList];
      this.index = current ? this.queue.findIndex((t) => t.id === current.id) : -1;
    }
    return this.shuffle;
  }

  cycleRepeat() {
    const order = ['off', 'all', 'one'];
    this.repeat = order[(order.indexOf(this.repeat) + 1) % order.length];
    return this.repeat;
  }

  playNext(useCrossfade = false) {
    if (this.queue.length === 0) return;
    if (this.repeat === 'one' && useCrossfade) {
      this.selectCurrent({ useCrossfade, isAutoTransition: true });
      return;
    }
    let nextIdx = this.index + 1;
    if (nextIdx >= this.queue.length) {
      const autoTracks = this.onQueueExhausted ? this.onQueueExhausted() : null;
      if (Array.isArray(autoTracks) && autoTracks.length > 0) {
        this.queue.push(...autoTracks);
      } else {
        if (this.repeat === 'off') return;
        nextIdx = 0;
      }
    }
    this.index = nextIdx;
    this.selectCurrent({ useCrossfade, isAutoTransition: useCrossfade });
  }

  playPrev() {
    if (this.queue.length === 0) return;
    let prevIdx = this.index - 1;
    if (prevIdx < 0) prevIdx = this.queue.length - 1;
    this.index = prevIdx;
    this.selectCurrent({ useCrossfade: false, isAutoTransition: false });
  }

  enqueueNext(track) {
    if (!track) return;
    if (this.queue.length === 0) {
      this.setQueue([track], 0);
      return;
    }
    this.queue.splice(this.index + 1, 0, track);
  }

  enqueueEnd(track) {
    if (!track) return;
    if (this.queue.length === 0) {
      this.setQueue([track], 0);
      return;
    }
    this.queue.push(track);
  }

  jumpTo(idx) {
    if (idx < 0 || idx >= this.queue.length) return;
    this.index = idx;
    this.selectCurrent({ useCrossfade: false, immediate: true });
  }

  removeAt(idx) {
    if (idx <= this.index || idx >= this.queue.length) return;
    this.queue.splice(idx, 1);
  }

  clearUpNext() {
    if (this.index >= 0) {
      this.queue = this.queue.slice(0, this.index + 1);
    } else {
      this.queue = [];
    }
  }

  /**
   * Fast-skip debouncer: updates UI metadata immediately, while debouncing
   * the actual audio stream load if the user is skipping rapidly.
   */
  selectCurrent({ useCrossfade = false, immediate = false, isAutoTransition = false } = {}) {
    const track = this.currentTrack;
    if (!track) return;

    if (this.onTrackSelected) {
      this.onTrackSelected(track);
    }

    clearTimeout(this.skipTimer);
    const now = performance.now();
    const rapidSkip = !immediate && !isAutoTransition && now - this.lastSkipAt < 1200;
    this.lastSkipAt = now;

    if (rapidSkip) {
      // Fast-skip detected: hold the currently playing song smoothly at full volume
      // until the user stops skipping, then crossfade cleanly into the final track
      if (this.onHoldAnchor) this.onHoldAnchor();
      const delayMs = track.source === 'local' ? 460 : 900;
      this.skipTimer = setTimeout(() => {
        if (this.skipCrossfadeSeconds > 0) {
          this.onCommitPlayback(track, { useCrossfade: true, crossfadeOverride: this.skipCrossfadeSeconds });
        } else {
          this.onCommitPlayback(track, { useCrossfade: false });
        }
      }, delayMs);
      return;
    }

    if (isAutoTransition) {
      this.onCommitPlayback(track, { useCrossfade });
    } else if (this.skipCrossfadeSeconds > 0) {
      this.onCommitPlayback(track, { useCrossfade: true, crossfadeOverride: this.skipCrossfadeSeconds });
    } else {
      this.onCommitPlayback(track, { useCrossfade: false });
    }
  }

  fisherYates(list, pinnedFirst) {
    const arr = list.filter((t) => !pinnedFirst || t.id !== pinnedFirst.id);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return pinnedFirst ? [pinnedFirst, ...arr] : arr;
  }
}
