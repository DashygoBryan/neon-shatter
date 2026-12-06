/**
 * Zero-asset Web Audio API real-time synthesizer for Neon Shatter.
 * Generates tactile late-night neon crystal shatters, smash sub-thumps,
 * laser blade sweeps, ascending charge hums, nova domino chimes, and PVZ wave alerts.
 */

// Pentatonic semitone offsets for musical combo pitch climb
const PENTATONIC_STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28];

function semitoneToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}

export class SoundEngine {
  constructor({ soundEnabled = true, volume = 0.75 } = {}) {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.noiseBuffer = null;

    this.soundEnabled = Boolean(soundEnabled);
    this.volume = typeof volume === 'number' ? Math.max(0, Math.min(1, volume)) : 0.75;

    this._chargeNodes = null;
    this._lastSlashTime = 0;
    this._lastShatterTime = 0;
    this._lastOrbCollectTime = 0;
  }

  _ensureContext() {
    if (this.ctx) {
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return false;
    }
    try {
      this.ctx = new AudioCtx();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-14, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(18, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(5, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.12, this.ctx.currentTime);

      this.masterGain = this.ctx.createGain();
      this._applyMasterGain(true);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this._createNoiseBuffer();
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  _createNoiseBuffer() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.6);
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  unlock() {
    if (!this._ensureContext()) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._applyMasterGain(true);
  }

  setEnabled(enabled) {
    this.soundEnabled = Boolean(enabled);
    if (!this.soundEnabled) {
      this.stopChargeHum();
    }
    this._applyMasterGain(false);
  }

  setVolume(volume) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.75));
    this.volume = clamped;
    this._applyMasterGain(false);
  }

  _applyMasterGain(immediate = false) {
    if (!this.ctx || !this.masterGain) return;
    const target = this.soundEnabled ? this.volume * 0.68 : 0.0001;
    const now = this.ctx.currentTime;
    try {
      this.masterGain.gain.cancelScheduledValues(now);
      if (immediate) {
        this.masterGain.gain.setValueAtTime(target, now);
      } else {
        this.masterGain.gain.setTargetAtTime(target, now, 0.02);
      }
    } catch {
      // Ignore audio param timing edge cases
    }
  }

  _canPlay() {
    if (!this.soundEnabled || this.volume <= 0.001) return false;
    if (!this._ensureContext()) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx.state === 'running';
  }

  _comboPitch(combo) {
    const idx = Math.max(0, Math.min(PENTATONIC_STEPS.length - 1, Math.floor(combo / 2)));
    const fine = Math.min(4, Math.max(0, combo - idx * 2)) * 0.25;
    return semitoneToRatio(PENTATONIC_STEPS[idx] + fine);
  }

  _playNoiseBurst({ duration = 0.09, filterType = 'bandpass', freq = 2600, q = 1.4, gain = 0.22, delay = 0 } = {}) {
    if (!this.noiseBuffer || !this.ctx || !this.compressor) return;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), now + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.compressor);

    src.start(now);
    src.stop(now + duration + 0.01);
  }

  playSmashImpact(hitCount = 1, combo = 0) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;

    // Punchy low sub-bass thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const startFreq = hitCount > 0 ? 175 : 120;
    const endFreq = hitCount > 0 ? 44 : 52;
    const peakGain = hitCount > 0 ? 0.42 : 0.14;

    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + (hitCount > 0 ? 0.16 : 0.11));

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (hitCount > 0 ? 0.19 : 0.13));

    osc.connect(gain);
    gain.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.21);

    if (hitCount > 0) {
      const pitch = this._comboPitch(combo);
      this._playNoiseBurst({
        duration: 0.075,
        filterType: 'bandpass',
        freq: 1900 * Math.min(1.6, pitch),
        q: 1.8,
        gain: 0.22,
      });
    }
  }

  playCrystalCrack(type = 'prism_block', combo = 0) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    const pitch = this._comboPitch(combo);
    const isTitan = type === 'titan_core';

    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = isTitan ? 'triangle' : 'sine';
    overtone.type = 'triangle';

    const base = isTitan ? 240 : 520;
    osc.frequency.setValueAtTime(base * Math.min(1.5, pitch), now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.72 * Math.min(1.5, pitch), now + 0.11);

    overtone.frequency.setValueAtTime(base * 2.52 * Math.min(1.5, pitch), now);
    overtone.frequency.exponentialRampToValueAtTime(base * 1.9, now + 0.08);

    const overtoneGain = this.ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.11, now);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(isTitan ? 0.28 : 0.22, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(this.compressor);
    gain.connect(this.compressor);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + 0.15);
    overtone.stop(now + 0.1);

    this._playNoiseBurst({
      duration: 0.055,
      filterType: 'highpass',
      freq: isTitan ? 1500 : 2800,
      q: 1.1,
      gain: isTitan ? 0.18 : 0.14,
    });
  }

  playCrystalShatter(type = 'glass_shard', combo = 0, isFever = false) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;

    // Tiny micro-throttle to keep massive multi-shatters ultra crisp
    const dense = now - this._lastShatterTime < 0.028;
    this._lastShatterTime = now;
    const scale = dense ? 0.55 : 1.0;

    const pitch = this._comboPitch(combo);
    const feverBoost = isFever ? 1.12 : 1.0;

    if (type === 'glass_shard') {
      const freq = 660 * pitch * feverBoost;
      this._tonePing(freq, freq * 1.38, 0.14, 'triangle', 0.20 * scale, 0);
      this._tonePing(freq * 1.5, freq * 2.1, 0.09, 'sine', 0.12 * scale, 0.015);
      this._playNoiseBurst({
        duration: 0.08,
        filterType: 'highpass',
        freq: 3400,
        q: 1.2,
        gain: 0.17 * scale,
      });
      return;
    }

    if (type === 'prism_block') {
      const freq = 440 * pitch * feverBoost;
      this._tonePing(freq, freq * 1.25, 0.22, 'triangle', 0.24 * scale, 0);
      this._tonePing(freq * 1.25, freq * 1.5, 0.20, 'sine', 0.18 * scale, 0.02);
      this._tonePing(freq * 2.0, freq * 2.5, 0.14, 'sine', 0.12 * scale, 0.04);
      this._playNoiseBurst({
        duration: 0.12,
        filterType: 'bandpass',
        freq: 2900,
        q: 1.4,
        gain: 0.24 * scale,
      });
      return;
    }

    if (type === 'titan_core') {
      // Heavy sub drop + majestic crystalline explosion
      const sub = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(145, now);
      sub.frequency.exponentialRampToValueAtTime(32, now + 0.36);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.52 * scale, now + 0.008);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.39);
      sub.connect(subGain);
      subGain.connect(this.compressor);
      sub.start(now);
      sub.stop(now + 0.42);

      const chordBase = 330 * Math.min(1.6, pitch);
      this._tonePing(chordBase, chordBase * 0.92, 0.34, 'sawtooth', 0.15 * scale, 0, 1400);
      this._tonePing(chordBase * 1.5, chordBase * 2.0, 0.28, 'triangle', 0.20 * scale, 0.025);
      this._tonePing(chordBase * 2.25, chordBase * 3.0, 0.22, 'sine', 0.14 * scale, 0.05);
      this._playNoiseBurst({
        duration: 0.22,
        filterType: 'bandpass',
        freq: 1650,
        q: 0.9,
        gain: 0.34 * scale,
      });
      return;
    }

    if (type === 'nova_core') {
      this.playNovaChain(0, combo);
    }
  }

  playNovaChain(chainDepth = 0, combo = 0) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    const stepRatio = semitoneToRatio(Math.min(18, chainDepth * 3));
    const comboRatio = Math.min(1.5, this._comboPitch(combo));

    // Warm resonant sub boom
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(190 * Math.min(1.4, stepRatio), now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.30);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    sub.connect(subGain);
    subGain.connect(this.compressor);
    sub.start(now);
    sub.stop(now + 0.36);

    // Rising sparkling nova harmonic
    const base = 420 * stepRatio * (0.85 + comboRatio * 0.15);
    this._tonePing(base * 0.75, base * 1.5, 0.24, 'triangle', 0.24, 0);
    this._tonePing(base * 1.5, base * 2.25, 0.22, 'sine', 0.16, 0.03);
    this._playNoiseBurst({
      duration: 0.18,
      filterType: 'bandpass',
      freq: 2400 * Math.min(1.5, stepRatio),
      q: 1.2,
      gain: 0.24,
    });
  }

  playLaserSlash(speedNorm = 0.5, combo = 0) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    if (now - this._lastSlashTime < 0.062) return;
    this._lastSlashTime = now;

    const pitch = Math.min(1.75, this._comboPitch(combo));
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    const startFreq = (320 + speedNorm * 380) * pitch;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 1.65, now + 0.08);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400 + speedNorm * 1600, now);
    filter.Q.setValueAtTime(2.6, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11 + speedNorm * 0.06, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);

    osc.start(now);
    osc.stop(now + 0.11);
  }

  startChargeHum() {
    if (!this._canPlay()) return;
    this.stopChargeHum();
    const now = this.ctx.currentTime;

    const oscSub = this.ctx.createOscillator();
    const oscHarm = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    oscSub.type = 'sine';
    oscHarm.type = 'sawtooth';
    oscSub.frequency.setValueAtTime(74, now);
    oscHarm.frequency.setValueAtTime(148, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(320, now);
    filter.Q.setValueAtTime(4.5, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.08);

    oscSub.connect(gain);
    oscHarm.connect(filter);
    filter.connect(gain);
    gain.connect(this.compressor);

    oscSub.start(now);
    oscHarm.start(now);

    this._chargeNodes = { oscSub, oscHarm, filter, gain };
  }

  updateChargeHum(progress) {
    if (!this._chargeNodes || !this.ctx) return;
    const p = Math.max(0, Math.min(1, progress));
    const now = this.ctx.currentTime;
    const { oscSub, oscHarm, filter, gain } = this._chargeNodes;
    oscSub.frequency.setTargetAtTime(74 + p * 116, now, 0.03);
    oscHarm.frequency.setTargetAtTime(148 + p * 310, now, 0.03);
    filter.frequency.setTargetAtTime(320 + p * 2200, now, 0.03);
    gain.gain.setTargetAtTime(0.14 + p * 0.17, now, 0.03);
  }

  stopChargeHum() {
    if (!this._chargeNodes || !this.ctx) {
      this._chargeNodes = null;
      return;
    }
    const { oscSub, oscHarm, gain } = this._chargeNodes;
    this._chargeNodes = null;
    const now = this.ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0.0001, now, 0.018);
      oscSub.stop(now + 0.08);
      oscHarm.stop(now + 0.08);
    } catch {
      // Already stopped
    }
  }

  playShockwaveRelease(chargeRatio = 0.5, hitCount = 0) {
    this.stopChargeHum();
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    const power = 0.45 + Math.max(0, Math.min(1, chargeRatio)) * 0.55;

    // Deep cinematic bass boom
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(180 * power + 40, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.44 * power);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.54 * power, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

    sub.connect(subGain);
    subGain.connect(this.compressor);
    sub.start(now);
    sub.stop(now + 0.52);

    // Sweeping resonant neon blast wave
    const sweep = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const sweepGain = this.ctx.createGain();
    sweep.type = 'sawtooth';
    sweep.frequency.setValueAtTime(260 * power + 90, now);
    sweep.frequency.exponentialRampToValueAtTime(68, now + 0.34);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400 * power, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.36);
    filter.Q.setValueAtTime(2.2, now);

    sweepGain.gain.setValueAtTime(0.001, now);
    sweepGain.gain.linearRampToValueAtTime(0.28 * power, now + 0.01);
    sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    sweep.connect(filter);
    filter.connect(sweepGain);
    sweepGain.connect(this.compressor);
    sweep.start(now);
    sweep.stop(now + 0.4);

    this._playNoiseBurst({
      duration: 0.26,
      filterType: 'lowpass',
      freq: 2600 + hitCount * 160,
      q: 1.0,
      gain: 0.28 * power,
    });
  }

  playWaveWarning() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    // Three resonant deep neon warning pulses + rising harmonic shimmer
    const pulseOffsets = [0, 0.42, 0.84];
    pulseOffsets.forEach((offset, idx) => {
      const start = now + offset;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      const baseFreq = idx === 2 ? 123.47 : 98.0; // G2 -> G2 -> B2 tension
      osc.frequency.setValueAtTime(baseFreq, start);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, start + 0.32);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(240, start);
      filter.frequency.exponentialRampToValueAtTime(980, start + 0.16);
      filter.frequency.exponentialRampToValueAtTime(260, start + 0.34);
      filter.Q.setValueAtTime(3.2, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.26, start + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.compressor);
      osc.start(start);
      osc.stop(start + 0.38);
    });

    // Subtle neon high alert chime
    this._tonePing(587.33, 880, 0.45, 'sine', 0.11, 0.84);
  }

  playFeverTrigger() {
    if (!this._canPlay()) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._tonePing(freq, freq * 1.02, 0.26, 'triangle', 0.14, idx * 0.055);
    });
  }

  playUiClick() {
    if (!this._canPlay()) return;
    this._tonePing(680, 920, 0.055, 'sine', 0.09, 0);
  }

  /**
   * V2: High-tech orbital harvester plasma beam strike sound.
   */
  playOrbitalLaser(beamCount = 1) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    const count = Math.max(1, Math.min(3, beamCount));

    // Target lock chirp
    this._tonePing(1320, 1760, 0.06, 'sine', 0.12, 0);

    // High-energy descending orbital plasma beam zap(s)
    for (let i = 0; i < count; i++) {
      const start = now + 0.025 + i * 0.045;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      const base = 1180 + i * 160;
      osc.frequency.setValueAtTime(base, start);
      osc.frequency.exponentialRampToValueAtTime(195, start + 0.24);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2800, start);
      filter.frequency.exponentialRampToValueAtTime(480, start + 0.24);
      filter.Q.setValueAtTime(2.8, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.24 / Math.sqrt(count), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.compressor);
      osc.start(start);
      osc.stop(start + 0.28);
    }

    // Sub resonance & crackle
    this._tonePing(220, 62, 0.22, 'sine', 0.28, 0.02);
    this._playNoiseBurst({
      duration: 0.14,
      filterType: 'bandpass',
      freq: 3200,
      q: 1.6,
      gain: 0.16,
      delay: 0.02,
    });
  }

  /**
   * V2: Delicate crystalline blip when Energy Orbs arrive at the top energy gauge.
   */
  playEnergyCollect(combo = 0) {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;
    if (now - this._lastOrbCollectTime < 0.065) return;
    this._lastOrbCollectTime = now;

    const pitch = Math.min(1.85, this._comboPitch(combo));
    this._tonePing(880 * pitch, 1320 * pitch, 0.07, 'sine', 0.065, 0);
  }

  /**
   * V2: Sci-fi colony facility construction / upgrade power-up chord.
   */
  playFacilityUpgrade(newLevel = 1) {
    if (!this._canPlay()) return;
    const boost = 1 + Math.min(5, Math.max(0, newLevel - 1)) * 0.055;
    // Mechanical relay lock + rising warm sci-fi arpeggio
    this._tonePing(190, 110, 0.09, 'triangle', 0.24, 0);
    const notes = [392.0, 493.88, 587.33, 783.99, 987.77];
    notes.forEach((freq, idx) => {
      this._tonePing(
        freq * boost,
        freq * boost * 1.03,
        0.24 + idx * 0.04,
        idx < 2 ? 'triangle' : 'sine',
        0.15,
        0.04 + idx * 0.06
      );
    });
    this._playNoiseBurst({
      duration: 0.11,
      filterType: 'highpass',
      freq: 2600,
      q: 1.2,
      gain: 0.10,
      delay: 0.03,
    });
  }

  /**
   * V2: Triumphant neon synth fanfare when clearing a Sector mission.
   */
  playMissionVictory(stars = 1) {
    if (!this._canPlay()) return;
    const baseNotes =
      stars >= 3
        ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]
        : stars === 2
        ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
        : [523.25, 659.25, 783.99, 1046.5];

    baseNotes.forEach((freq, idx) => {
      const isLast = idx === baseNotes.length - 1;
      this._tonePing(
        freq,
        freq * 1.01,
        isLast ? 0.58 : 0.28,
        idx % 2 === 0 ? 'triangle' : 'sine',
        isLast ? 0.20 : 0.15,
        idx * 0.085
      );
    });
    this._tonePing(130.81, 130.81, 0.55, 'sine', 0.22, 0.05);
  }

  /**
   * V2: Calm, reassuring synth resolve when retreating or finishing with zero-loss energy return.
   */
  playMissionRetreat() {
    if (!this._canPlay()) return;
    const notes = [440, 523.25, 659.25];
    notes.forEach((freq, idx) => {
      this._tonePing(freq, freq * 0.99, 0.34, 'sine', 0.13, idx * 0.09);
    });
  }

  _tonePing(startFreq, endFreq, duration, type, peakGain, delay = 0, lowpassFreq = 0) {
    if (!this.ctx || !this.compressor) return;
    const start = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, startFreq), start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), start + duration);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(Math.max(0.0005, peakGain), start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    if (lowpassFreq > 0) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpassFreq, start);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(this.compressor);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }
}
