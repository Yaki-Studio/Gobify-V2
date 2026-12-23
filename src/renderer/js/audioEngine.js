export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost': [6, 5, 4, 2, 0, 0, 0, 1, 2, 2],
  Rock: [4, 3, 2, 0, -1, 0, 2, 3, 4, 4],
  Electronic: [5, 4, 1, 0, -2, 1, 2, 3, 4, 5],
  'Vocal Focus': [-2, -2, -1, 1, 4, 5, 4, 2, 0, -1],
  LateNight: [2, 3, 1, 0, 0, 1, 1, 0, -1, -2]
};

function buildEqualPowerCurves(steps = 64) {
  const fadeOut = new Float32Array(steps);
  const fadeIn = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    // Outgoing track holds strong for the first 45% to keep the mix going, then smoothly fades out
    if (t <= 0.45) {
      const p = t / 0.45;
      fadeOut[i] = 1.0 - 0.15 * (p * p);
    } else {
      const p = (t - 0.45) / 0.55;
      fadeOut[i] = 0.85 * Math.cos(p * Math.PI * 0.5);
    }

    // Incoming track waits ~35% before fading in, meeting the outgoing track smoothly in the middle
    if (t <= 0.35) {
      fadeIn[i] = 0.0001;
    } else {
      const p = (t - 0.35) / 0.65;
      const smooth = p * p * (3 - 2 * p);
      fadeIn[i] = Math.max(0.0001, Math.sin(smooth * Math.PI * 0.5));
    }
  }
  return { fadeOut, fadeIn };
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.players = [new Audio(), new Audio()];
    this.players.forEach((p) => {
      p.crossOrigin = 'anonymous';
      p.preload = 'auto';
    });

    this.activeIndex = 0;
    this.crossfadeAnchorIdx = null;
    this.gains = [];
    this.eqNodes = [];
    this.limiter = null;
    this.analyser = null;
    this.panner = null;
    this.monoNode = null;
    this.masterGain = null;

    this.volume = 0.85;
    this.maxVolumeLimit = 1.0;
    this.crossfadeSeconds = 4;
    this.autoMix = true;
    this.softStart = true;
    this.softStartMs = 500;
    this.softPauseMs = 180;
    this.loudnessNormalize = false;
    this.playbackRate = 1.0;
    this.stereoPan = 0;
    this.monoAudio = false;
    this.eqEnabled = true;
    this.eqBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    this.isCrossfading = false;
    this.crossfadeTimer = null;
    this.crossfadeTriggeredForCurrent = false;
    this.preloadTriggeredForCurrent = false;
    this.loadSequenceId = 0;
    this.quietOutroTicks = 0;
    this.pendingSeekSeconds = null;
    this.pendingSinkId = null;

    this.onTimeUpdate = null;
    this.onTrackEnded = null;
    this.onNeedNextForCrossfade = null;
    this.onNeedPreloadNext = null;

    this.freqData = null;
    this.timeData = null;
    this.energyCache = { bass: 0, mid: 0, treble: 0 };
    this.eventsBound = false;
    this.bindPlayerEvents();
  }

  initContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }

    this.ctx = new AudioContext();
    if (this.pendingSinkId && typeof this.ctx.setSinkId === 'function') {
      this.ctx.setSinkId(this.pendingSinkId === 'default' ? '' : this.pendingSinkId).catch(() => {});
    }
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.82;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.fftSize);

    // Master limiter / optional loudness leveler
    this.limiter = this.ctx.createDynamicsCompressor();
    this.applyLimiterProfile();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume * this.maxVolumeLimit;

    this.panner = this.ctx.createStereoPanner();
    this.panner.pan.value = this.stereoPan;

    this.monoNode = this.ctx.createGain();
    this.applyMonoMode();

    // 10-band EQ chain
    this.eqNodes = EQ_FREQUENCIES.map((freq, i) => {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = 1.4;
      filter.gain.value = this.eqEnabled ? (this.eqBands[i] || 0) : 0;
      return filter;
    });

    for (let i = 0; i < this.eqNodes.length - 1; i++) {
      this.eqNodes[i].connect(this.eqNodes[i + 1]);
    }
    this.eqNodes[this.eqNodes.length - 1].connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(this.monoNode);
    this.monoNode.connect(this.panner);
    this.panner.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.gains = this.players.map((player, idx) => {
      const src = this.ctx.createMediaElementSource(player);
      const gain = this.ctx.createGain();
      gain.gain.value = idx === this.activeIndex ? 1 : 0;
      src.connect(gain);
      gain.connect(this.eqNodes[0]);
      return gain;
    });

    this.bindPlayerEvents();
  }

  applyLimiterProfile() {
    if (!this.limiter) return;
    if (this.loudnessNormalize) {
      this.limiter.threshold.value = -16;
      this.limiter.knee.value = 18;
      this.limiter.ratio.value = 3.5;
      this.limiter.attack.value = 0.01;
      this.limiter.release.value = 0.25;
    } else {
      this.limiter.threshold.value = -2;
      this.limiter.knee.value = 12;
      this.limiter.ratio.value = 4;
      this.limiter.attack.value = 0.005;
      this.limiter.release.value = 0.12;
    }
  }

  getCurrentRms() {
    if (!this.analyser || !this.timeData) return 1;
    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i += 4) {
      const v = (this.timeData[i] - 128) / 128;
      sumSq += v * v;
    }
    return Math.sqrt(sumSq / (this.timeData.length / 4));
  }

  bindPlayerEvents() {
    if (this.eventsBound) return;
    this.eventsBound = true;
    this.players.forEach((player, idx) => {
      player.addEventListener('timeupdate', () => {
        if (idx !== this.activeIndex) return;
        const current = player.currentTime || 0;
        const duration = player.duration || 0;
        if (this.onTimeUpdate) this.onTimeUpdate(current, duration);

        const remaining = duration - current;
        if (this.isCrossfading || current < 2 || !Number.isFinite(duration) || duration <= 0) return;

        // Preload upcoming track ~5s before transition for gapless/instant mix
        if (duration > 8 && remaining <= 5 && !this.preloadTriggeredForCurrent) {
          this.preloadTriggeredForCurrent = true;
          if (this.onNeedPreloadNext) this.onNeedPreloadNext();
        }

        if (this.crossfadeSeconds > 0 && duration > this.crossfadeSeconds + 3 && !this.crossfadeTriggeredForCurrent) {
          let shouldTrigger = remaining <= this.crossfadeSeconds;

          // Smart Auto-Mix: detect quiet trailing outro in the last 12s
          if (!shouldTrigger && this.autoMix && remaining <= 12 && remaining > this.crossfadeSeconds) {
            const rms = this.getCurrentRms();
            if (rms < 0.025) this.quietOutroTicks++;
            else this.quietOutroTicks = 0;
            if (this.quietOutroTicks >= 3) shouldTrigger = true;
          }

          if (shouldTrigger) {
            this.crossfadeTriggeredForCurrent = true;
            if (this.onNeedNextForCrossfade) this.onNeedNextForCrossfade();
          }
        }
      });

      player.addEventListener('loadedmetadata', () => {
        if (idx === this.activeIndex && this.pendingSeekSeconds !== null) {
          const target = this.pendingSeekSeconds;
          this.pendingSeekSeconds = null;
          player.currentTime = Math.max(0, Math.min(player.duration || target, target));
        }
      });

      player.addEventListener('ended', () => {
        if (idx === this.activeIndex && !this.isCrossfading && (player.currentTime || 0) > 0.5) {
          if (this.onTrackEnded) this.onTrackEnded();
        }
      });
    });
  }

  get activePlayer() {
    return this.players[this.activeIndex];
  }

  preloadNext(streamUrl) {
    if (!streamUrl || this.isCrossfading) return;
    const standby = this.players[1 - this.activeIndex];
    if (standby.src !== streamUrl) {
      standby.src = streamUrl;
      standby.load();
    }
  }

  holdAnchorForRapidSkip() {
    this.initContext();
    this.loadSequenceId++;
    if (!this.isCrossfading) return;
    clearTimeout(this.crossfadeTimer);
    this.isCrossfading = false;

    const outIdx = this.crossfadeAnchorIdx !== null ? this.crossfadeAnchorIdx : 1 - this.activeIndex;
    const inIdx = 1 - outIdx;
    const outPlayer = this.players[outIdx];
    const inPlayer = this.players[inIdx];
    const outGain = this.gains[outIdx]?.gain;
    const inGain = this.gains[inIdx]?.gain;
    const now = this.ctx.currentTime;

    // Keep whichever track is currently more audible (or outPlayer if inPlayer hasn't swelled in yet)
    const outVal = outPlayer && !outPlayer.paused && outGain ? outGain.value : 0;
    const inVal = inPlayer && !inPlayer.paused && inGain ? inGain.value : 0;
    const keepIdx = inVal > outVal && inVal > 0.35 ? inIdx : outIdx;
    const dropIdx = 1 - keepIdx;

    const keepPlayer = this.players[keepIdx];
    const dropPlayer = this.players[dropIdx];
    const keepGain = this.gains[keepIdx]?.gain;
    const dropGain = this.gains[dropIdx]?.gain;

    if (keepPlayer && !keepPlayer.paused && keepGain) {
      this.activeIndex = keepIdx;
      keepGain.cancelScheduledValues(now);
      keepGain.setValueAtTime(Math.max(0.05, keepGain.value), now);
      keepGain.linearRampToValueAtTime(1.0, now + 0.12);
    }
    if (dropGain) {
      dropGain.cancelScheduledValues(now);
      dropGain.setValueAtTime(0, now);
    }
    if (dropPlayer) {
      dropPlayer.pause();
      dropPlayer.currentTime = 0;
    }
    this.crossfadeAnchorIdx = null;
  }

  async playTrack(streamUrl, { useCrossfade = false, crossfadeOverride = null } = {}) {
    this.initContext();
    const targetFade = crossfadeOverride !== null ? crossfadeOverride : this.crossfadeSeconds;

    // If a crossfade is currently in progress and we want to crossfade into a new track,
    // cleanly settle onto the audible track first instead of falling through to a hard-cut.
    if (useCrossfade && this.isCrossfading && targetFade > 0) {
      this.holdAnchorForRapidSkip();
    }

    const seqId = ++this.loadSequenceId;
    this.crossfadeTriggeredForCurrent = false;
    this.preloadTriggeredForCurrent = false;
    this.quietOutroTicks = 0;
    this.pendingSeekSeconds = null;
    this.pendingSinkId = null;

    if (useCrossfade && !this.isCrossfading && targetFade > 0 && !this.activePlayer.paused) {
      await this.crossfadeTo(streamUrl, seqId, targetFade);
      return;
    }

    // Cancel any in-flight crossfade immediately on fast-skip
    clearTimeout(this.crossfadeTimer);
    this.isCrossfading = false;

    const p = this.activePlayer;
    const g = this.gains[this.activeIndex];
    const otherIdx = 1 - this.activeIndex;
    this.players[otherIdx].pause();
    this.gains[otherIdx].gain.cancelScheduledValues(this.ctx.currentTime);
    this.gains[otherIdx].gain.setValueAtTime(0, this.ctx.currentTime);

    if (p.src !== streamUrl) {
      p.src = streamUrl;
    }
    p.currentTime = 0;

    const now = this.ctx.currentTime;
    g.gain.cancelScheduledValues(now);
    if (this.softStart) {
      const fadeSec = Math.max(0.05, this.softStartMs / 1000);
      g.gain.setValueAtTime(0.005, now);
      g.gain.exponentialRampToValueAtTime(1, now + fadeSec);
    } else {
      g.gain.setValueAtTime(1, now);
    }

    p.playbackRate = this.playbackRate;
    if (seqId !== this.loadSequenceId) return;
    await p.play();
  }

  async crossfadeTo(streamUrl, seqId, fadeSeconds = null) {
    clearTimeout(this.crossfadeTimer);
    this.isCrossfading = true;
    const outIdx = this.activeIndex;
    const inIdx = 1 - this.activeIndex;
    this.crossfadeAnchorIdx = outIdx;
    const outPlayer = this.players[outIdx];
    const inPlayer = this.players[inIdx];
    const outGain = this.gains[outIdx].gain;
    const inGain = this.gains[inIdx].gain;

    // Anchor gains BEFORE starting playback so incoming track never blasts at full volume
    const preNow = this.ctx.currentTime;
    inGain.cancelScheduledValues(preNow);
    inGain.setValueAtTime(0.0001, preNow);
    outGain.cancelScheduledValues(preNow);
    outGain.setValueAtTime(Math.max(0.05, outGain.value), preNow);

    if (inPlayer.src !== streamUrl) {
      inPlayer.src = streamUrl;
    }
    inPlayer.currentTime = 0;
    inPlayer.playbackRate = this.playbackRate;
    if (seqId !== this.loadSequenceId) {
      this.isCrossfading = false;
      this.crossfadeAnchorIdx = null;
      return;
    }
    try {
      await inPlayer.play();
    } catch {
      this.isCrossfading = false;
      this.crossfadeAnchorIdx = null;
      return;
    }
    if (seqId !== this.loadSequenceId) {
      inPlayer.pause();
      inPlayer.currentTime = 0;
      return;
    }

    const requested = fadeSeconds !== null ? fadeSeconds : this.crossfadeSeconds;
    const remaining = Number.isFinite(outPlayer.duration)
      ? Math.max(0.6, outPlayer.duration - outPlayer.currentTime - 0.15)
      : requested;
    const dur = Math.min(Math.max(0.5, requested), remaining);

    const t0 = this.ctx.currentTime + 0.02;
    const { fadeOut, fadeIn } = buildEqualPowerCurves(64);

    outGain.cancelScheduledValues(t0);
    inGain.cancelScheduledValues(t0);
    outGain.setValueCurveAtTime(fadeOut, t0, dur);
    inGain.setValueCurveAtTime(fadeIn, t0, dur);

    this.activeIndex = inIdx;
    this.crossfadeTriggeredForCurrent = false;
    this.preloadTriggeredForCurrent = false;
    this.quietOutroTicks = 0;

    this.crossfadeTimer = setTimeout(() => {
      outPlayer.pause();
      outPlayer.currentTime = 0;
      outGain.cancelScheduledValues(this.ctx.currentTime);
      outGain.setValueAtTime(0, this.ctx.currentTime);
      this.isCrossfading = false;
      this.crossfadeAnchorIdx = null;
    }, dur * 1000 + 100);
  }

  togglePlayPause() {
    this.initContext();
    const p = this.activePlayer;
    const g = this.gains[this.activeIndex]?.gain;
    const now = this.ctx.currentTime;

    if (p.paused) {
      if (this.pendingSeekSeconds !== null && p.readyState >= 1) {
        const target = this.pendingSeekSeconds;
        this.pendingSeekSeconds = null;
        p.currentTime = Math.max(0, Math.min(p.duration || target, target));
      }
      p.playbackRate = this.playbackRate;
      if (this.softStart && g) {
        const fadeSec = Math.max(0.05, this.softStartMs / 1000);
        g.cancelScheduledValues(now);
        g.setValueAtTime(0.01, now);
        g.exponentialRampToValueAtTime(1, now + fadeSec);
      }
      p.play();
      return true;
    }

    if (this.softStart && g) {
      const fadeOutSec = Math.max(0.05, this.softPauseMs / 1000);
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.01, g.value), now);
      g.linearRampToValueAtTime(0.001, now + fadeOutSec);
      setTimeout(() => {
        if (!p.paused) p.pause();
        g.setValueAtTime(1, this.ctx.currentTime);
      }, fadeOutSec * 1000 + 10);
    } else {
      p.pause();
    }
    return false;
  }

  seek(seconds) {
    if (!Number.isFinite(seconds)) return;
    const p = this.activePlayer;
    const target = Math.max(0, seconds);
    if (p.readyState >= 1 && Number.isFinite(p.duration) && p.duration > 0) {
      p.currentTime = Math.min(p.duration, target);
      this.pendingSeekSeconds = null;
    } else {
      this.pendingSeekSeconds = target;
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    this.syncMasterGain();
  }

  setMaxVolumeLimit(limit) {
    this.maxVolumeLimit = Math.max(0.1, Math.min(1, limit));
    this.syncMasterGain();
  }

  setLoudnessNormalize(enabled) {
    this.loudnessNormalize = Boolean(enabled);
    this.applyLimiterProfile();
    this.syncMasterGain();
  }

  setPlaybackRate(rate) {
    this.playbackRate = Math.max(0.5, Math.min(2.0, rate));
    this.players.forEach((p) => {
      p.playbackRate = this.playbackRate;
    });
  }

  setStereoPan(pan) {
    this.stereoPan = Math.max(-1, Math.min(1, pan));
    if (this.panner && this.ctx) {
      this.panner.pan.setTargetAtTime(this.stereoPan, this.ctx.currentTime, 0.02);
    }
  }

  setMonoAudio(enabled) {
    this.monoAudio = Boolean(enabled);
    this.applyMonoMode();
  }

  applyMonoMode() {
    if (!this.monoNode) return;
    if (this.monoAudio) {
      this.monoNode.channelCountMode = 'explicit';
      this.monoNode.channelCount = 1;
    } else {
      this.monoNode.channelCountMode = 'max';
      this.monoNode.channelCount = 2;
    }
  }

  syncMasterGain() {
    if (this.masterGain && this.ctx) {
      const makeup = this.loudnessNormalize ? 1.25 : 1.0;
      this.masterGain.gain.setTargetAtTime(this.volume * this.maxVolumeLimit * makeup, this.ctx.currentTime, 0.02);
    }
  }

  setEqEnabled(enabled) {
    this.eqEnabled = Boolean(enabled);
    this.setAllEqBands(this.eqBands);
  }

  setEqBand(index, db) {
    this.eqBands[index] = db;
    if (this.eqNodes[index] && this.ctx) {
      this.eqNodes[index].gain.setTargetAtTime(this.eqEnabled ? db : 0, this.ctx.currentTime, 0.03);
    }
  }

  setAllEqBands(bands) {
    this.eqBands = [...bands];
    bands.forEach((db, i) => this.setEqBand(i, db));
  }

  async setOutputDevice(deviceId) {
    if (!deviceId) return;
    this.pendingSinkId = deviceId;
    if (this.ctx && typeof this.ctx.setSinkId === 'function') {
      try {
        await this.ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
      } catch (err) {
        console.warn('[AudioEngine] ctx.setSinkId failed:', err);
      }
    }
    for (const p of this.players) {
      if (typeof p.setSinkId === 'function') {
        try {
          await p.setSinkId(deviceId);
        } catch {
          // Ignore when routed through Web Audio
        }
      }
    }
  }

  sampleAudio() {
    if (!this.analyser || !this.freqData || this.activePlayer.paused) {
      this.energyCache.bass = 0;
      this.energyCache.mid = 0;
      this.energyCache.treble = 0;
      return { freqData: null, energy: this.energyCache };
    }

    this.analyser.getByteFrequencyData(this.freqData);
    let bass = 0;
    let mid = 0;
    let treble = 0;

    for (let i = 0; i < 20; i++) bass += this.freqData[i];
    for (let i = 20; i < 120; i++) mid += this.freqData[i];
    for (let i = 120; i < 320; i++) treble += this.freqData[i];

    this.energyCache.bass = Math.min(1, bass / (20 * 255));
    this.energyCache.mid = Math.min(1, mid / (100 * 255));
    this.energyCache.treble = Math.min(1, treble / (200 * 255));

    return { freqData: this.freqData, energy: this.energyCache };
  }
}
