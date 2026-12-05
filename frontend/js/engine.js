import { DEFAULT_THEME_ID, getTheme } from './themes.js';
import { GestureInput } from './input.js';
import {
  CRYSTAL_SPECS,
  Crystal,
  FloatingCallout,
  NovaArc,
  RippleRing,
  ShardParticle,
  SlashTrailPoint,
  StardustField,
  pointInCircle,
  segmentIntersectsCircle,
} from './entities.js';
import { WAVE_PHASES, WaveManager } from './waveManager.js';

const COMBO_WINDOW_MS = 2200;
const SLASH_HIT_COOLDOWN_MS = 140;
const FEVER_THRESHOLD = 12;
const MAX_PARTICLES = 420;

// Soft threshold slightly below contract ceilings to trigger seamless rollover
const ROLLOVER_THRESHOLDS = Object.freeze({
  DURATION_SEC: 86000,
  COUNT: 999000,
  SCORE: 999000000,
  WAVE: 9990,
});

export class GameEngine {
  constructor(canvas, soundEngine, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sound = soundEngine;
    this.callbacks = callbacks;

    this.themeId = DEFAULT_THEME_ID;
    this.theme = getTheme(this.themeId);
    this.screenShakeScale = 0.7;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = 1;

    this.crystals = [];
    this.particles = [];
    this.ripples = [];
    this.slashTrail = [];
    this.novaArcs = [];
    this.callouts = [];
    this.pendingNovas = [];
    this.stardust = new StardustField(this.width, this.height, 92);

    this.shakeAmount = 0;
    this.flashAlpha = 0;
    this.feverAlpha = 0;
    this.wasFever = false;

    this.combo = 0;
    this.comboExpiresAt = 0;

    // Session telemetry (exact contract fields)
    this.sessionStartPerf = performance.now();
    this.accumulatedDurationSec = 0;
    this.stats = this._createEmptyStats();
    this.dirty = false;
    this.rolloverTriggered = false;

    this.running = false;
    this.rafId = null;
    this.lastFrameTime = 0;
    this.elapsedTimeSec = 0;
    this.lastHudPush = 0;

    this.waveManager = new WaveManager({
      onSpawnCrystal: (cfg) => this._spawnCrystal(cfg),
      onPhaseChange: (info) => this._handlePhaseChange(info),
      onWaveCompleted: (completedWave) => this._handleWaveCompleted(completedWave),
    });

    this.input = new GestureInput(this.canvas, {
      onPointerStart: () => {
        this.sound?.unlock();
        this.callbacks.onUserInteract?.();
      },
      onSmash: (x, y, now) => this._performSmash(x, y, now),
      onSlashStart: (x, y) => {
        this.slashTrail.push(new SlashTrailPoint(x, y));
      },
      onSlashSegment: (x1, y1, x2, y2, now) => this._performSlashSegment(x1, y1, x2, y2, now),
      onSlashEnd: () => {
        this.stats.gestures.slash += 1;
        this._checkRollover();
      },
      onChargeStart: (x, y) => {
        this.sound?.startChargeHum();
        this.ripples.push(
          new RippleRing({
            x,
            y,
            startRadius: 42,
            endRadius: 8,
            color: this.theme.canvas.gestures.shockwave.chargeRing,
            lineWidth: 2,
            duration: 0.28,
          })
        );
      },
      onChargeUpdate: (x, y, progress) => {
        this.sound?.updateChargeHum(progress);
        this._emitChargeVortexParticles(x, y, progress);
      },
      onChargeRelease: (x, y, ratio, now) => this._performShockwave(x, y, ratio, now),
      onGestureCancel: (prevMode) => {
        if (prevMode === 'charge') {
          this.sound?.stopChargeHum();
        }
      },
    });

    this._onResize = this._resizeCanvas.bind(this);
    window.addEventListener('resize', this._onResize);
    this._resizeCanvas();
  }

  _createEmptyStats() {
    return {
      max_wave: 1,
      score: 0,
      max_combo: 0,
      crystals: {
        glass_shard: 0,
        prism_block: 0,
        titan_core: 0,
        nova_core: 0,
      },
      gestures: {
        smash: 0,
        slash: 0,
        shockwave: 0,
      },
    };
  }

  _resizeCanvas() {
    this.width = Math.max(320, window.innerWidth);
    this.height = Math.max(240, window.innerHeight);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.stardust.resize(this.width, this.height);
  }

  setTheme(themeId) {
    this.theme = getTheme(themeId);
    this.themeId = this.theme.id;
  }

  setScreenShake(value) {
    this.screenShakeScale = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0.7));
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.sessionStartPerf = performance.now();
    this.lastFrameTime = this.sessionStartPerf;
    this.waveManager.reset();
    this._pushHudState(true);
    this._loop(this.sessionStartPerf);
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.sound?.stopChargeHum();
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    this.input.destroy();
  }

  /**
   * Full run reset ("新一轮"): resets to Wave 1 and clears active playfield & stats.
   */
  resetRun() {
    this.sound?.stopChargeHum();
    this.crystals = [];
    this.pendingNovas = [];
    this.slashTrail = [];
    this.novaArcs = [];
    this.callouts = [];
    this.combo = 0;
    this.comboExpiresAt = 0;
    this.wasFever = false;
    this.feverAlpha = 0;
    this.shakeAmount = 0;
    this.stats = this._createEmptyStats();
    this.sessionStartPerf = performance.now();
    this.accumulatedDurationSec = 0;
    this.dirty = false;
    this.rolloverTriggered = false;
    this.waveManager.reset();
    this._pushHudState(true);
  }

  /**
   * Resets persisted session counters seamlessly without interrupting canvas play
   * (used after Clear History or contract-limit rollover).
   */
  resetCountersKeepPlay() {
    this.stats = this._createEmptyStats();
    this.stats.max_wave = Math.max(1, this.waveManager.wave);
    this.sessionStartPerf = performance.now();
    this.accumulatedDurationSec = 0;
    this.dirty = false;
    this.rolloverTriggered = false;
    this._pushHudState(true);
  }

  getShatteredTotal() {
    const c = this.stats.crystals;
    return c.glass_shard + c.prism_block + c.titan_core + c.nova_core;
  }

  getDurationSec() {
    const elapsed = (performance.now() - this.sessionStartPerf) / 1000;
    return Math.max(0, Math.floor(this.accumulatedDurationSec + Math.max(0, elapsed)));
  }

  getSessionSnapshot(clientSessionId) {
    const c = this.stats.crystals;
    const shatteredTotal = c.glass_shard + c.prism_block + c.titan_core + c.nova_core;
    return {
      client_session_id: clientSessionId,
      theme: this.themeId,
      max_wave: Math.max(1, this.stats.max_wave),
      score: this.stats.score,
      max_combo: this.stats.max_combo,
      duration_sec: this.getDurationSec(),
      shattered_total: shatteredTotal,
      crystals: {
        glass_shard: c.glass_shard,
        prism_block: c.prism_block,
        titan_core: c.titan_core,
        nova_core: c.nova_core,
      },
      gestures: {
        smash: this.stats.gestures.smash,
        slash: this.stats.gestures.slash,
        shockwave: this.stats.gestures.shockwave,
      },
    };
  }

  markSynced() {
    this.dirty = false;
  }

  isDirty() {
    return this.dirty && this.getShatteredTotal() > 0;
  }

  _checkRollover() {
    if (this.rolloverTriggered) return;
    const total = this.getShatteredTotal();
    const g = this.stats.gestures;
    const duration = this.getDurationSec();

    if (
      duration >= ROLLOVER_THRESHOLDS.DURATION_SEC ||
      total >= ROLLOVER_THRESHOLDS.COUNT ||
      this.stats.score >= ROLLOVER_THRESHOLDS.SCORE ||
      this.stats.max_wave >= ROLLOVER_THRESHOLDS.WAVE ||
      this.stats.max_combo >= ROLLOVER_THRESHOLDS.COUNT ||
      g.smash >= ROLLOVER_THRESHOLDS.COUNT ||
      g.slash >= ROLLOVER_THRESHOLDS.COUNT ||
      g.shockwave >= ROLLOVER_THRESHOLDS.COUNT
    ) {
      this.rolloverTriggered = true;
      this.callbacks.onLimitApproaching?.();
    }
  }

  _spawnCrystal(cfg) {
    this.crystals.push(new Crystal(cfg));
  }

  _handlePhaseChange(info) {
    if (info.wave > this.stats.max_wave) {
      this.stats.max_wave = info.wave;
    }
    if (info.phase === WAVE_PHASES.WARNING) {
      this.sound?.playWaveWarning();
      this._addShake(5);
    }
    this.callbacks.onPhaseChange?.(info);
    this._pushHudState(true);
  }

  _handleWaveCompleted(completedWave) {
    this.stats.max_wave = Math.max(this.stats.max_wave, completedWave + 1);
    this.callbacks.onWaveCompleted?.(completedWave);
    this._checkRollover();
  }

  _addShake(amount) {
    if (this.screenShakeScale <= 0.001) return;
    this.shakeAmount = Math.min(26, Math.max(this.shakeAmount, amount * this.screenShakeScale));
  }

  _getComboMultiplier() {
    return 1 + Math.min(4, Math.floor(this.combo / 4) * 0.25);
  }

  _registerShatter(crystal, impulseDirX, impulseDirY, now, { chainDepth = 0, viaShockwave = false } = {}) {
    // Update combo & fever
    this.combo += 1;
    this.comboExpiresAt = now + COMBO_WINDOW_MS;
    if (this.combo > this.stats.max_combo) {
      this.stats.max_combo = this.combo;
    }

    const isFever = this.combo >= FEVER_THRESHOLD;
    if (isFever && !this.wasFever) {
      this.wasFever = true;
      this.sound?.playFeverTrigger();
      this.callouts.push(
        new FloatingCallout({
          x: this.width * 0.5,
          y: Math.max(120, this.height * 0.24),
          text: 'FEVER OVERDRIVE!',
          color: this.theme.canvas.secondary,
          size: 24,
          duration: 1.05,
        })
      );
    }

    // Score & crystal counters
    const mult = this._getComboMultiplier();
    const chainBonus = chainDepth > 0 ? 1 + Math.min(1.5, chainDepth * 0.25) : 1;
    const points = Math.round(crystal.baseScore * mult * chainBonus);
    this.stats.score += points;
    this.stats.crystals[crystal.type] += 1;
    this.dirty = true;

    // Audio & screen shake tailored per crystal hardness
    if (crystal.type === 'nova_core') {
      this.sound?.playNovaChain(chainDepth, this.combo);
      this._addShake(11 + Math.min(6, chainDepth * 2));
      this.flashAlpha = Math.max(this.flashAlpha, 0.16);
    } else if (crystal.type === 'titan_core') {
      this.sound?.playCrystalShatter('titan_core', this.combo, isFever);
      this._addShake(16);
      this.flashAlpha = Math.max(this.flashAlpha, 0.20);
    } else if (crystal.type === 'prism_block') {
      this.sound?.playCrystalShatter('prism_block', this.combo, isFever);
      this._addShake(7.5);
    } else {
      this.sound?.playCrystalShatter('glass_shard', this.combo, isFever);
      this._addShake(viaShockwave ? 4 : 3.2);
    }

    // Spawn luminous shatter particles & neon ripples
    this._emitShatterBurst(crystal, impulseDirX, impulseDirY);

    // Floating score callout (keep visual density crisp and readable)
    const style = this.theme.canvas.crystals[crystal.type];
    if (crystal.type === 'titan_core' || crystal.type === 'nova_core' || this.callouts.length < 18) {
      const text =
        crystal.type === 'nova_core' && chainDepth > 0
          ? `NOVA CHAIN ×${chainDepth + 1} +${points}`
          : `+${points}`;
      this.callouts.push(
        new FloatingCallout({
          x: crystal.x,
          y: crystal.y - crystal.radius * 0.4,
          text,
          color: crystal.type === 'titan_core' ? '#ffd166' : style.stroke,
          size: crystal.type === 'titan_core' ? 20 : crystal.type === 'nova_core' ? 18 : 14,
          duration: crystal.type === 'titan_core' ? 0.95 : 0.72,
        })
      );
    }

    // Trigger Nova Core 220px domino explosion!
    if (crystal.type === 'nova_core') {
      this._triggerNovaExplosion(crystal.x, crystal.y, chainDepth, now);
    }

    this._checkRollover();
  }

  _triggerNovaExplosion(x, y, chainDepth, now) {
    const spec = CRYSTAL_SPECS.nova_core;
    const radius = spec.blastRadius;
    const style = this.theme.canvas.crystals.nova_core;

    this.ripples.push(
      new RippleRing({
        x,
        y,
        startRadius: 16,
        endRadius: radius,
        color: style.stroke,
        lineWidth: 5,
        duration: 0.48,
        fillAlpha: 0.14,
      }),
      new RippleRing({
        x,
        y,
        startRadius: 8,
        endRadius: radius * 0.82,
        color: style.pulse,
        lineWidth: 2.5,
        duration: 0.36,
      })
    );

    // Push nearby existing particles outward dramatically
    this._pushParticlesOutward(x, y, radius * 1.1, 420);

    for (const target of this.crystals) {
      if (!target.alive || target.pendingNovaDetonation) continue;
      const dx = target.x - x;
      const dy = target.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius + target.radius) continue;

      const nx = dist > 0.01 ? dx / dist : 0;
      const ny = dist > 0.01 ? dy / dist : -1;

      if (target.type === 'nova_core') {
        // Domino chain: 80ms delayed detonation + electric link beam!
        target.pendingNovaDetonation = true;
        this.novaArcs.push(new NovaArc(x, y, target.x, target.y, style.stroke));
        this.pendingNovas.push({
          crystal: target,
          triggerAt: now + spec.chainDelayMs,
          chainDepth: chainDepth + 1,
          dirX: nx,
          dirY: ny,
        });
      } else {
        const destroyed = target.applyHit(spec.blastDamage, nx * 240, ny * 240);
        if (destroyed) {
          this._registerShatter(target, nx, ny, now, { chainDepth });
        } else {
          this.sound?.playCrystalCrack(target.type, this.combo);
          this._emitHitSparks(target.x, target.y, target.type, 10, nx, ny);
        }
      }
    }
  }

  _performSmash(x, y, now) {
    this.stats.gestures.smash += 1;
    const smashColors = this.theme.canvas.gestures.smash;

    // Generous impact radius for snappy heavy smash feel
    const smashRadius = 46;
    const hitCrystals = [];

    for (const crystal of this.crystals) {
      if (!crystal.alive || crystal.pendingNovaDetonation) continue;
      if (pointInCircle(x, y, crystal.x, crystal.y, crystal.radius + smashRadius * 0.58)) {
        hitCrystals.push(crystal);
      }
    }

    // Sort closest first; prioritize direct click hits (up to 3 overlapping crystals)
    hitCrystals.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    const targets = hitCrystals.slice(0, 3);

    this.sound?.playSmashImpact(targets.length, this.combo);

    // Tactile neon water ripples at click point
    this.ripples.push(
      new RippleRing({
        x,
        y,
        startRadius: 6,
        endRadius: targets.length > 0 ? 96 : 64,
        color: smashColors.ring,
        lineWidth: targets.length > 0 ? 3.6 : 2.2,
        duration: 0.42,
        fillAlpha: targets.length > 0 ? 0.10 : 0.04,
      })
    );
    if (targets.length > 0) {
      this.ripples.push(
        new RippleRing({
          x,
          y,
          startRadius: 4,
          endRadius: 56,
          color: smashColors.secondaryRing,
          lineWidth: 2,
          duration: 0.28,
        })
      );
      this._addShake(7.5);
    }

    // Directional click burst sparks
    this._emitGestureSparks(x, y, smashColors.spark, targets.length > 0 ? 14 : 6, targets.length > 0 ? 340 : 140);

    for (const target of targets) {
      if (!target.alive) continue;
      const dx = target.x - x;
      const dy = target.y - y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;

      // Smash deals heavy 3 HP damage!
      const destroyed = target.applyHit(3, nx * 210, ny * 210);
      if (destroyed) {
        this._registerShatter(target, nx, ny, now);
      } else {
        this.sound?.playCrystalCrack(target.type, this.combo);
        this._emitHitSparks(x, y, target.type, 12, nx, ny);
      }
    }

    this._checkRollover();
  }

  _performSlashSegment(x1, y1, x2, y2, now) {
    this.slashTrail.push(new SlashTrailPoint(x2, y2));
    if (this.slashTrail.length > 42) {
      this.slashTrail.shift();
    }

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return;

    const nx = dx / dist;
    const ny = dy / dist;
    const speedNorm = Math.min(1, dist / 46);
    this.sound?.playLaserSlash(speedNorm, this.combo);

    // Subtle glowing sparks along fast laser motion
    if (Math.random() < 0.45 && this.particles.length < MAX_PARTICLES) {
      const colors = this.theme.canvas.gestures.slash.spark;
      this.particles.push(
        new ShardParticle({
          x: x2 + (Math.random() - 0.5) * 6,
          y: y2 + (Math.random() - 0.5) * 6,
          vx: -nx * (40 + Math.random() * 80) + (Math.random() - 0.5) * 60,
          vy: -ny * (40 + Math.random() * 80) + (Math.random() - 0.5) * 60,
          size: 2.2 + Math.random() * 2,
          color: colors[Math.floor(Math.random() * colors.length)],
          life: 0.22 + Math.random() * 0.16,
          kind: 'spark',
          gravity: 40,
        })
      );
    }

    const bladePad = 14;
    for (const crystal of this.crystals) {
      if (!crystal.alive || crystal.pendingNovaDetonation) continue;
      if (now - crystal.lastSlashHitTime < SLASH_HIT_COOLDOWN_MS) continue;

      if (segmentIntersectsCircle(x1, y1, x2, y2, crystal.x, crystal.y, crystal.radius + bladePad)) {
        crystal.lastSlashHitTime = now;
        const destroyed = crystal.applyHit(1, nx * 165, ny * 165);
        if (destroyed) {
          this._registerShatter(crystal, nx, ny, now);
        } else {
          this.sound?.playCrystalCrack(crystal.type, this.combo);
          this._emitHitSparks(crystal.x, crystal.y, crystal.type, 10, nx, ny);
        }
      }
    }
  }

  _performShockwave(x, y, chargeRatio, now) {
    this.stats.gestures.shockwave += 1;
    const ratio = Math.max(0.1, Math.min(1, chargeRatio));
    const radius = 160 + ratio * 200; // 160px ~ 360px
    const damage = Math.round(2 + ratio * 3); // 2 ~ 5 HP
    const colors = this.theme.canvas.gestures.shockwave;

    let hitCount = 0;
    for (const crystal of this.crystals) {
      if (!crystal.alive || crystal.pendingNovaDetonation) continue;
      const dx = crystal.x - x;
      const dy = crystal.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius + crystal.radius) continue;

      hitCount += 1;
      const nx = dist > 0.01 ? dx / dist : 0;
      const ny = dist > 0.01 ? dy / dist : -1;
      const push = 260 + ratio * 240;

      const destroyed = crystal.applyHit(damage, nx * push, ny * push);
      if (destroyed) {
        this._registerShatter(crystal, nx, ny, now, { viaShockwave: true });
      } else {
        this.sound?.playCrystalCrack(crystal.type, this.combo);
        this._emitHitSparks(crystal.x, crystal.y, crystal.type, 12, nx, ny);
      }
    }

    this.sound?.playShockwaveRelease(ratio, hitCount);
    this._addShake(11 + ratio * 13);
    this.flashAlpha = Math.max(this.flashAlpha, 0.14 + ratio * 0.14);

    // Multi-layered shockwave neon rings
    this.ripples.push(
      new RippleRing({
        x,
        y,
        startRadius: 14,
        endRadius: radius,
        color: colors.waveOuter,
        lineWidth: 5 + ratio * 4,
        duration: 0.56,
        fillAlpha: 0.13,
      }),
      new RippleRing({
        x,
        y,
        startRadius: 6,
        endRadius: radius * 0.86,
        color: colors.waveInner,
        lineWidth: 3.2 + ratio * 2,
        duration: 0.44,
      }),
      new RippleRing({
        x,
        y,
        startRadius: 2,
        endRadius: radius * 0.55,
        color: '#ffffff',
        lineWidth: 2,
        duration: 0.30,
      })
    );

    // Blast particles outward in a glorious radial halo
    this._pushParticlesOutward(x, y, radius * 1.25, 480 + ratio * 380);
    this._emitGestureSparks(x, y, colors.spark, Math.round(22 + ratio * 28), 360 + ratio * 420);

    if (hitCount >= 3 || ratio >= 0.85) {
      this.callouts.push(
        new FloatingCallout({
          x,
          y: y - 28,
          text: ratio >= 0.92 ? 'MAX SHOCKWAVE!' : 'SHOCKWAVE!',
          color: colors.waveOuter,
          size: 20,
          duration: 0.88,
        })
      );
    }

    this._checkRollover();
  }

  _emitChargeVortexParticles(x, y, progress) {
    if (this.particles.length >= MAX_PARTICLES - 20) return;
    if (Math.random() > 0.35 + progress * 0.45) return;

    const colors = this.theme.canvas.gestures.shockwave.spark;
    const angle = Math.random() * Math.PI * 2;
    const dist = 58 + (1 - progress * 0.4) * 70 + Math.random() * 24;
    const px = x + Math.cos(angle) * dist;
    const py = y + Math.sin(angle) * dist;
    const speed = 150 + progress * 220;

    this.particles.push(
      new ShardParticle({
        x: px,
        y: py,
        vx: -Math.cos(angle) * speed,
        vy: -Math.sin(angle) * speed,
        size: 2 + progress * 2.2,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 0.24 + Math.random() * 0.14,
        kind: 'spark',
        gravity: 0,
      })
    );
  }

  _emitShatterBurst(crystal, dirX, dirY) {
    const style = this.theme.canvas.crystals[crystal.type];
    const palette = style.particle;
    const shardCount =
      crystal.type === 'titan_core'
        ? 34
        : crystal.type === 'nova_core'
        ? 28
        : crystal.type === 'prism_block'
        ? 22
        : 14;

    // Shatter ripple
    this.ripples.push(
      new RippleRing({
        x: crystal.x,
        y: crystal.y,
        startRadius: crystal.radius * 0.35,
        endRadius: crystal.radius * (crystal.type === 'titan_core' ? 3.2 : 2.3),
        color: style.stroke,
        lineWidth: crystal.type === 'titan_core' ? 4 : 2.4,
        duration: 0.40,
      })
    );

    const allowed = Math.max(4, Math.min(shardCount, MAX_PARTICLES - this.particles.length));
    for (let i = 0; i < allowed; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed =
        crystal.type === 'titan_core'
          ? 160 + Math.random() * 420
          : 110 + Math.random() * 310;
      const isSpark = i % 3 === 0;
      this.particles.push(
        new ShardParticle({
          x: crystal.x + (Math.random() - 0.5) * crystal.radius * 0.65,
          y: crystal.y + (Math.random() - 0.5) * crystal.radius * 0.65,
          vx: Math.cos(angle) * speed + dirX * (90 + Math.random() * 90),
          vy: Math.sin(angle) * speed + dirY * (90 + Math.random() * 90) - 40,
          size: isSpark
            ? 2.2 + Math.random() * 2.4
            : crystal.type === 'titan_core'
            ? 5.5 + Math.random() * 6.5
            : 3.6 + Math.random() * 4.8,
          color: palette[Math.floor(Math.random() * palette.length)],
          life: isSpark ? 0.35 + Math.random() * 0.32 : 0.55 + Math.random() * 0.58,
          kind: isSpark ? 'spark' : 'shard',
          gravity: isSpark ? 140 : 290,
        })
      );
    }
  }

  _emitHitSparks(x, y, crystalType, count, dirX, dirY) {
    const palette = this.theme.canvas.crystals[crystalType]?.particle || ['#ffffff'];
    const allowed = Math.min(count, Math.max(0, MAX_PARTICLES - this.particles.length));
    for (let i = 0; i < allowed; i++) {
      const spread = (Math.random() - 0.5) * 1.9;
      const baseAngle = Math.atan2(dirY, dirX) + spread;
      const speed = 130 + Math.random() * 230;
      this.particles.push(
        new ShardParticle({
          x,
          y,
          vx: Math.cos(baseAngle) * speed,
          vy: Math.sin(baseAngle) * speed,
          size: 2.2 + Math.random() * 2.4,
          color: palette[Math.floor(Math.random() * palette.length)],
          life: 0.24 + Math.random() * 0.22,
          kind: 'spark',
          gravity: 160,
        })
      );
    }
  }

  _emitGestureSparks(x, y, palette, count, maxSpeed) {
    const allowed = Math.min(count, Math.max(0, MAX_PARTICLES - this.particles.length));
    for (let i = 0; i < allowed; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = maxSpeed * (0.28 + Math.random() * 0.72);
      this.particles.push(
        new ShardParticle({
          x,
          y,
          vx: Math.cos(a) * speed,
          vy: Math.sin(a) * speed,
          size: 2.2 + Math.random() * 2.8,
          color: palette[Math.floor(Math.random() * palette.length)],
          life: 0.28 + Math.random() * 0.34,
          kind: 'spark',
          gravity: 110,
        })
      );
    }
  }

  _pushParticlesOutward(x, y, radius, force) {
    for (const p of this.particles) {
      const dx = p.x - x;
      const dy = p.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1 && dist < radius) {
        const factor = 1 - dist / radius;
        p.vx += (dx / dist) * force * factor;
        p.vy += (dy / dist) * force * factor;
      }
    }
  }

  _loop(now) {
    if (!this.running) return;
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsedTimeSec += dt;

    this._update(dt, now);
    this._render();

    this.rafId = requestAnimationFrame((ts) => this._loop(ts));
  }

  _update(dt, now) {
    this.input.update(now);

    // Decay combo if 2.2s window expires
    if (this.combo > 0 && now >= this.comboExpiresAt) {
      this.combo = 0;
      this.wasFever = false;
    }

    // Smooth Fever edge aura alpha
    const targetFever = this.combo >= FEVER_THRESHOLD ? 1 : 0;
    this.feverAlpha += (targetFever - this.feverAlpha) * Math.min(1, dt * 6);

    // Decay screen shake and micro-flash
    if (this.shakeAmount > 0.05) {
      this.shakeAmount *= Math.pow(0.84, dt * 60);
    } else {
      this.shakeAmount = 0;
    }
    if (this.flashAlpha > 0.004) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.45);
    } else {
      this.flashAlpha = 0;
    }

    // Process delayed Nova Core domino chain detonations (80ms)
    if (this.pendingNovas.length > 0) {
      const remaining = [];
      for (const item of this.pendingNovas) {
        if (now >= item.triggerAt) {
          if (item.crystal.alive) {
            item.crystal.alive = false;
            this._registerShatter(item.crystal, item.dirX, item.dirY, now, {
              chainDepth: item.chainDepth,
            });
          }
        } else {
          remaining.push(item);
        }
      }
      this.pendingNovas = remaining;
    }

    // Advance PVZ wave manager
    this.waveManager.update(dt, this.width, this.height, this.crystals.length);

    // Update stardust
    this.stardust.update(dt, this.width, this.height);

    // Update crystals
    for (let i = this.crystals.length - 1; i >= 0; i--) {
      const c = this.crystals[i];
      if (!c.alive) {
        this.crystals.splice(i, 1);
        continue;
      }
      c.update(dt, this.width, this.height);
      if (!c.alive) {
        this.crystals.splice(i, 1);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      if (!this.particles[i].update(dt, this.width, this.height)) {
        this.particles.splice(i, 1);
      }
    }

    // Update ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      if (!this.ripples[i].update(dt)) {
        this.ripples.splice(i, 1);
      }
    }

    // Update laser slash trail points
    for (let i = this.slashTrail.length - 1; i >= 0; i--) {
      this.slashTrail[i].life -= dt;
      if (this.slashTrail[i].life <= 0) {
        this.slashTrail.splice(i, 1);
      }
    }

    // Update Nova arcs
    for (let i = this.novaArcs.length - 1; i >= 0; i--) {
      if (!this.novaArcs[i].update(dt)) {
        this.novaArcs.splice(i, 1);
      }
    }

    // Update floating score callouts
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      if (!this.callouts[i].update(dt)) {
        this.callouts.splice(i, 1);
      }
    }

    // Push smooth throttled HUD updates (~18fps for progress bars & combo countdown)
    if (now - this.lastHudPush >= 55) {
      this.lastHudPush = now;
      this._pushHudState(false, now);
    }
  }

  _pushHudState(force = false, now = performance.now()) {
    const comboRemainingRatio =
      this.combo > 0 ? Math.max(0, Math.min(1, (this.comboExpiresAt - now) / COMBO_WINDOW_MS)) : 0;

    this.callbacks.onHudUpdate?.({
      wave: this.waveManager.wave,
      phase: this.waveManager.phase,
      phaseProgress: this.waveManager.getPhaseProgress(),
      score: this.stats.score,
      shattered: this.getShatteredTotal(),
      combo: this.combo,
      comboMultiplier: this._getComboMultiplier(),
      comboRemainingRatio,
      isFever: this.combo >= FEVER_THRESHOLD,
      force,
    });
  }

  _render() {
    const ctx = this.ctx;
    const tc = this.theme.canvas;
    const w = this.width;
    const h = this.height;

    // 1. Deep-space midnight radial backdrop
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    bgGrad.addColorStop(0, tc.bgCenter);
    bgGrad.addColorStop(0.55, tc.bgMid);
    bgGrad.addColorStop(1, tc.bgEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Drifting cosmic nebula clouds
    const nebX1 = w * (0.28 + Math.sin(this.elapsedTimeSec * 0.16) * 0.08);
    const nebY1 = h * (0.32 + Math.cos(this.elapsedTimeSec * 0.13) * 0.07);
    const neb1 = ctx.createRadialGradient(nebX1, nebY1, 10, nebX1, nebY1, Math.max(w, h) * 0.42);
    neb1.addColorStop(0, tc.nebulaA);
    neb1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, w, h);

    const nebX2 = w * (0.72 + Math.cos(this.elapsedTimeSec * 0.14) * 0.08);
    const nebY2 = h * (0.68 + Math.sin(this.elapsedTimeSec * 0.17) * 0.07);
    const neb2 = ctx.createRadialGradient(nebX2, nebY2, 10, nebX2, nebY2, Math.max(w, h) * 0.45);
    neb2.addColorStop(0, tc.nebulaB);
    neb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, w, h);

    // 2. Soft drifting stardust
    this.stardust.draw(ctx, tc.starColors, this.elapsedTimeSec);

    // Apply subtle camera shake transform
    ctx.save();
    if (this.shakeAmount > 0.05) {
      const ox = (Math.random() - 0.5) * 2 * this.shakeAmount;
      const oy = (Math.random() - 0.5) * 2 * this.shakeAmount;
      ctx.translate(ox, oy);
    }

    // 3. Crystals
    for (const crystal of this.crystals) {
      crystal.draw(ctx, tc, this.elapsedTimeSec);
    }

    // 4. Additive neon glow layer (ripples, particles, laser blade, charge ring, nova arcs)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const ripple of this.ripples) {
      ripple.draw(ctx);
    }

    for (const arc of this.novaArcs) {
      arc.draw(ctx);
    }

    for (const p of this.particles) {
      p.draw(ctx);
    }

    this._renderLaserTrail(ctx, tc.gestures.slash);
    this._renderChargeIndicator(ctx, tc.gestures.shockwave);

    ctx.restore();

    // 5. Floating neon score/chain callouts
    for (const callout of this.callouts) {
      callout.draw(ctx);
    }

    ctx.restore(); // End camera shake transform

    // 6. Micro impact flash
    if (this.flashAlpha > 0.004) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 255, 255, ${this.flashAlpha * 0.35})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 7. Combo >= 12 Fever edge breathing neon glow
    if (this.feverAlpha > 0.01) {
      this._renderFeverAura(ctx, tc, w, h);
    }
  }

  _renderLaserTrail(ctx, slashColors) {
    const pts = this.slashTrail;
    if (pts.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer neon plasma aura
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const t = Math.max(0, b.life / b.maxLife);
      if (t <= 0) continue;

      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = slashColors.outer;
      ctx.globalAlpha = t * 0.55;
      ctx.lineWidth = 14 * t;
      ctx.shadowColor = slashColors.outer;
      ctx.shadowBlur = 18;
      ctx.stroke();

      ctx.strokeStyle = slashColors.inner;
      ctx.globalAlpha = t * 0.85;
      ctx.lineWidth = 6 * t;
      ctx.shadowBlur = 8;
      ctx.stroke();

      ctx.strokeStyle = slashColors.core;
      ctx.globalAlpha = t;
      ctx.lineWidth = 2.4 * t;
      ctx.shadowBlur = 0;
      ctx.stroke();
    }
    ctx.restore();
  }

  _renderChargeIndicator(ctx, swColors) {
    const charge = this.input.getChargeState();
    if (!charge) return;

    const { x, y, progress } = charge;
    const previewRadius = 160 + progress * 200;
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTimeSec * (10 + progress * 14));

    ctx.save();
    // Subtle outer blast preview circle so player feels exact shockwave reach
    ctx.beginPath();
    ctx.arc(x, y, previewRadius, 0, Math.PI * 2);
    ctx.setLineDash([8, 10]);
    ctx.lineDashOffset = -this.elapsedTimeSec * 45;
    ctx.strokeStyle = swColors.chargeRing;
    ctx.globalAlpha = 0.18 + progress * 0.26;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);

    // Converging energy ring contracting toward the pointer
    const contractR = Math.max(20, (1 - ((this.elapsedTimeSec * 2.1) % 1)) * (110 + progress * 40));
    ctx.beginPath();
    ctx.arc(x, y, contractR, 0, Math.PI * 2);
    ctx.strokeStyle = swColors.chargeCore;
    ctx.globalAlpha = (1 - contractR / 150) * (0.45 + progress * 0.4);
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Progress arc around core
    const ringR = 32 + progress * 14;
    ctx.beginPath();
    ctx.arc(x, y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    ctx.strokeStyle = progress >= 0.98 ? '#ffffff' : swColors.chargeRing;
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = 4;
    ctx.shadowColor = swColors.chargeRing;
    ctx.shadowBlur = 16;
    ctx.stroke();

    // Pulsing condensed neon core
    const coreR = 8 + progress * 14 + pulse * 3;
    const coreGrad = ctx.createRadialGradient(x, y, 1, x, y, coreR * 1.8);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.45, swColors.chargeCore);
    coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = coreGrad;
    ctx.globalAlpha = 0.85 + pulse * 0.15;
    ctx.beginPath();
    ctx.arc(x, y, coreR * 1.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _renderFeverAura(ctx, tc, w, h) {
    const breath = 0.65 + 0.35 * Math.sin(this.elapsedTimeSec * 5.2);
    const strength = this.feverAlpha * breath;
    const edgeSize = Math.min(w, h) * 0.14;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = strength * 0.65;

    // Top glow
    const topG = ctx.createLinearGradient(0, 0, 0, edgeSize);
    topG.addColorStop(0, tc.feverA);
    topG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topG;
    ctx.fillRect(0, 0, w, edgeSize);

    // Bottom glow
    const botG = ctx.createLinearGradient(0, h, 0, h - edgeSize);
    botG.addColorStop(0, tc.feverB);
    botG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = botG;
    ctx.fillRect(0, h - edgeSize, w, edgeSize);

    // Left glow
    const leftG = ctx.createLinearGradient(0, 0, edgeSize, 0);
    leftG.addColorStop(0, tc.feverB);
    leftG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = leftG;
    ctx.fillRect(0, 0, edgeSize, h);

    // Right glow
    const rightG = ctx.createLinearGradient(w, 0, w - edgeSize, 0);
    rightG.addColorStop(0, tc.feverA);
    rightG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rightG;
    ctx.fillRect(w - edgeSize, 0, edgeSize, h);

    ctx.restore();
  }
}
