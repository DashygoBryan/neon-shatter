/**
 * Neon Shatter: Outpost (V2.0) — Sector Mission Canvas 2D Engine.
 * Consumes backend `computed_modifiers` directly:
 * - Weapon Core: smash_damage, slash_damage, shockwave_min_damage..max_damage
 * - Energy Refinery: energy_multiplier (via computeMissionEnergyPreview)
 * - Resonance Spire: combo_window_sec, fever_threshold, fever_score_multiplier, fever_energy_bonus_rate
 * - Orbital Harvester: orbital_enabled, orbital_interval_sec, orbital_damage, orbital_beams
 */

import { computeMissionEnergyPreview } from './api.js';
import {
  Crystal,
  EnergyOrb,
  FloatingCallout,
  NovaArc,
  OrbitalBeam,
  RippleRing,
  ShardParticle,
  SlashTrailPoint,
  StardustField,
  crystalRegistry,
  pointInCircle,
  segmentIntersectsCircle,
} from './entities.js';
import { GestureInput } from './input.js';
import { SECTOR_PHASES, SectorRunner } from './sectorRunner.js';
import { DEFAULT_THEME_ID, getTheme } from './themes.js';

const SLASH_HIT_COOLDOWN_MS = 140;
const MAX_PARTICLES = 420;
const MAX_ENERGY_ORBS = 90;

const DEFAULT_MODIFIERS = Object.freeze({
  damage_multiplier: 1.0,
  smash_damage: 3,
  slash_damage: 1,
  shockwave_min_damage: 2,
  shockwave_max_damage: 5,
  energy_multiplier: 1.0,
  combo_window_sec: 2.2,
  fever_threshold: 12,
  fever_score_multiplier: 1.25,
  fever_energy_bonus_rate: 0.0,
  orbital_enabled: false,
  orbital_interval_sec: 0.0,
  orbital_damage: 0,
  orbital_beams: 0,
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

    this.sector = null;
    this.modifiers = { ...DEFAULT_MODIFIERS };
    this.crystalCatalog = crystalRegistry.getAll();

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = 1;

    this.crystals = [];
    this.particles = [];
    this.energyOrbs = [];
    this.orbitalBeams = [];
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

    this.missionStartPerf = 0;
    this.missionActive = false;
    this.missionFinished = false;
    this.orbitalCooldown = 0;

    this.stats = this._createEmptyStats();

    this.running = false;
    this.rafId = null;
    this.lastFrameTime = 0;
    this.elapsedTimeSec = 0;
    this.lastHudPush = 0;

    this.sectorRunner = new SectorRunner({
      onSpawnCrystal: (cfg) => this._spawnCrystal(cfg),
      onPhaseChange: (info) => this._handlePhaseChange(info),
      onMissionFinished: () => this._handleMissionFinished(),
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
        if (!this.missionActive || this.missionFinished) return;
        this.stats.gestures.slash += 1;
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
    this.input.setEnabled(false);

    this._onResize = this._resizeCanvas.bind(this);
    window.addEventListener('resize', this._onResize);
    this._resizeCanvas();
  }

  _createEmptyStats() {
    const crystals = {};
    for (const cid of crystalRegistry.getIds()) {
      crystals[cid] = 0;
    }
    return {
      score: 0,
      max_combo: 0,
      fever_shattered: 0,
      crystals,
      gestures: {
        smash: 0,
        slash: 0,
        shockwave: 0,
        orbital: 0,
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

  startMission({ sector, modifiers, crystalCatalog } = {}) {
    if (Array.isArray(crystalCatalog) && crystalCatalog.length > 0) {
      crystalRegistry.syncFromCatalog(crystalCatalog);
      this.crystalCatalog = crystalRegistry.getAll();
    }
    this.sector = sector;
    this.modifiers = { ...DEFAULT_MODIFIERS, ...(modifiers || {}) };

    this.sound?.stopChargeHum();
    this.crystals = [];
    this.particles = [];
    this.energyOrbs = [];
    this.orbitalBeams = [];
    this.ripples = [];
    this.slashTrail = [];
    this.novaArcs = [];
    this.callouts = [];
    this.pendingNovas = [];

    this.combo = 0;
    this.comboExpiresAt = 0;
    this.wasFever = false;
    this.feverAlpha = 0;
    this.shakeAmount = 0;
    this.flashAlpha = 0;

    this.stats = this._createEmptyStats();
    this.missionStartPerf = performance.now();
    this.missionActive = true;
    this.missionFinished = false;

    // Fire the first orbital laser briskly so the player feels their colony upgrade immediately
    this.orbitalCooldown = this.modifiers.orbital_enabled
      ? Math.min(2.0, Math.max(0.8, this.modifiers.orbital_interval_sec * 0.5))
      : 0;

    this.sectorRunner.start(sector);
    this.input.setEnabled(true);
    this._resizeCanvas();

    if (!this.running) {
      this.running = true;
      this.lastFrameTime = this.missionStartPerf;
      this._pushHudState(true, this.missionStartPerf);
      this._loop(this.missionStartPerf);
    } else {
      this._pushHudState(true, this.missionStartPerf);
    }
  }

  pauseMissionForSettlement() {
    this.missionFinished = true;
    this.input.setEnabled(false);
    this.sound?.stopChargeHum();
  }

  stop() {
    this.running = false;
    this.missionActive = false;
    this.input.setEnabled(false);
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

  getShatteredTotal() {
    let total = 0;
    for (const val of Object.values(this.stats.crystals)) {
      total += val || 0;
    }
    return total;
  }

  getDurationSec() {
    if (!this.missionStartPerf) return 0;
    const elapsed = Math.floor(Math.max(0, (performance.now() - this.missionStartPerf) / 1000));
    return Math.min(3600, elapsed);
  }

  getMissionPayload({ clientRunId, exitReason = 'completed' } = {}) {
    const crystals = {};
    let shatteredTotal = 0;
    for (const cid of crystalRegistry.getIds()) {
      const val = Math.max(0, Math.floor(this.stats.crystals[cid] || 0));
      crystals[cid] = val;
      shatteredTotal += val;
    }
    const feverShattered = Math.max(0, Math.min(shatteredTotal, Math.floor(this.stats.fever_shattered || 0)));
    const durationSec =
      exitReason === 'completed' && Number.isFinite(this.sector?.duration_sec)
        ? Math.min(3600, Math.max(this.getDurationSec(), Math.floor(this.sector.duration_sec)))
        : this.getDurationSec();

    return {
      client_run_id: clientRunId,
      sector_id: this.sector?.id || 'sector_1',
      theme: this.themeId,
      exit_reason: exitReason,
      score: Math.max(0, Math.floor(this.stats.score)),
      max_combo: Math.max(0, Math.floor(this.stats.max_combo)),
      duration_sec: durationSec,
      shattered_total: shatteredTotal,
      fever_shattered: feverShattered,
      crystals,
      gestures: {
        smash: Math.max(0, Math.floor(this.stats.gestures.smash || 0)),
        slash: Math.max(0, Math.floor(this.stats.gestures.slash || 0)),
        shockwave: Math.max(0, Math.floor(this.stats.gestures.shockwave || 0)),
        orbital: Math.max(0, Math.floor(this.stats.gestures.orbital || 0)),
      },
    };
  }

  _spawnCrystal(cfg) {
    this.crystals.push(new Crystal({ ...cfg, registry: crystalRegistry }));
  }

  _handlePhaseChange(info) {
    if (info.phase === SECTOR_PHASES.WARNING) {
      this.sound?.playWaveWarning();
      this._addShake(5.5);
    }
    this.callbacks.onPhaseChange?.(info);
    this._pushHudState(true);
  }

  _handleMissionFinished() {
    this.pauseMissionForSettlement();
    this._pushHudState(true);
    this.callbacks.onMissionFinished?.();
  }

  _addShake(amount) {
    if (this.screenShakeScale <= 0.001) return;
    this.shakeAmount = Math.min(26, Math.max(this.shakeAmount, amount * this.screenShakeScale));
  }

  _getComboWindowMs() {
    return Math.max(800, (this.modifiers.combo_window_sec || 2.2) * 1000);
  }

  _getFeverThreshold() {
    return Math.max(4, Math.floor(this.modifiers.fever_threshold || 12));
  }

  _getComboMultiplier() {
    return 1 + Math.min(4, Math.floor(this.combo / 4) * 0.25);
  }

  _getEnergyTargetPoint() {
    const custom = this.callbacks.getEnergyTargetPoint?.();
    if (custom && Number.isFinite(custom.x) && Number.isFinite(custom.y)) {
      return custom;
    }
    return { x: this.width * 0.5, y: 36 };
  }

  _registerShatter(crystal, impulseDirX, impulseDirY, now, { chainDepth = 0, viaShockwave = false, viaOrbital = false } = {}) {
    this.combo += 1;
    this.comboExpiresAt = now + this._getComboWindowMs();
    if (this.combo > this.stats.max_combo) {
      this.stats.max_combo = this.combo;
    }

    const isFever = this.combo >= this._getFeverThreshold();
    if (isFever && !this.wasFever) {
      this.wasFever = true;
      this.sound?.playFeverTrigger();
      this.callouts.push(
        new FloatingCallout({
          x: this.width * 0.5,
          y: Math.max(130, this.height * 0.26),
          text: 'FEVER 共振过载!',
          color: this.theme.canvas.secondary,
          size: 24,
          duration: 1.05,
        })
      );
    }

    // Score & crystal counters (fever_shattered strictly <= shattered_total)
    const mult = this._getComboMultiplier();
    const feverMult = isFever ? (this.modifiers.fever_score_multiplier || 1.25) : 1.0;
    const chainBonus = chainDepth > 0 ? 1 + Math.min(1.5, chainDepth * 0.25) : 1;
    const points = Math.round(crystal.baseScore * mult * feverMult * chainBonus);
    this.stats.score += points;

    if (!Object.prototype.hasOwnProperty.call(this.stats.crystals, crystal.type)) {
      this.stats.crystals[crystal.type] = 0;
    }
    this.stats.crystals[crystal.type] += 1;
    if (isFever) {
      this.stats.fever_shattered += 1;
    }

    // Audio & screen shake tailored per crystal hardness
    if (crystal.type === 'nova_core') {
      this.sound?.playNovaChain(chainDepth, this.combo);
      this._addShake(11 + Math.min(6, chainDepth * 2));
      this.flashAlpha = Math.max(this.flashAlpha, 0.16);
    } else if (crystal.type === 'titan_core') {
      this.sound?.playCrystalShatter('titan_core', this.combo, isFever);
      this._addShake(16);
      this.flashAlpha = Math.max(this.flashAlpha, 0.2);
    } else if (crystal.type === 'prism_block') {
      this.sound?.playCrystalShatter('prism_block', this.combo, isFever);
      this._addShake(7.5);
    } else {
      this.sound?.playCrystalShatter('glass_shard', this.combo, isFever);
      this._addShake(viaShockwave || viaOrbital ? 4 : 3.2);
    }

    // Spawn shatter splinters, ripples & luminous Energy Orbs flying to the top HUD tank
    this._emitShatterBurst(crystal, impulseDirX, impulseDirY);
    this._emitEnergyOrbs(crystal);

    const style = this.theme.canvas.crystals[crystal.type] || this.theme.canvas.crystals.glass_shard;
    if (crystal.type === 'titan_core' || crystal.type === 'nova_core' || this.callouts.length < 18) {
      const approxEnergy = Math.max(
        1,
        Math.round(
          crystal.baseEnergy *
            (this.sector?.energy_multiplier ?? 1) *
            (this.modifiers?.energy_multiplier ?? 1)
        )
      );
      const text =
        crystal.type === 'nova_core' && chainDepth > 0
          ? `NOVA ×${chainDepth + 1} +⚡${approxEnergy}`
          : `+⚡${approxEnergy}`;
      this.callouts.push(
        new FloatingCallout({
          x: crystal.x,
          y: crystal.y - crystal.radius * 0.4,
          text,
          color: crystal.type === 'titan_core' ? '#ffd166' : style.stroke,
          size: crystal.type === 'titan_core' ? 19 : crystal.type === 'nova_core' ? 17 : 14,
          duration: crystal.type === 'titan_core' ? 0.92 : 0.72,
        })
      );
    }

    // Trigger Nova Core domino explosion via catalog special metadata
    if (crystal.special && crystal.special.type === 'nova_chain') {
      this._triggerNovaExplosion(crystal.x, crystal.y, crystal.special, chainDepth, now);
    }
  }

  _emitEnergyOrbs(crystal) {
    if (this.energyOrbs.length >= MAX_ENERGY_ORBS) return;
    const target = this._getEnergyTargetPoint();
    const orbTheme = this.theme.canvas.energyOrb;
    const count =
      crystal.type === 'titan_core'
        ? 5
        : crystal.type === 'nova_core'
        ? 4
        : crystal.type === 'prism_block'
        ? 3
        : 2;
    const allowed = Math.min(count, MAX_ENERGY_ORBS - this.energyOrbs.length);

    for (let i = 0; i < allowed; i++) {
      this.energyOrbs.push(
        new EnergyOrb({
          x: crystal.x + (Math.random() - 0.5) * crystal.radius * 0.5,
          y: crystal.y + (Math.random() - 0.5) * crystal.radius * 0.5,
          targetX: target.x + (Math.random() - 0.5) * 44,
          targetY: target.y,
          color: i % 2 === 0 ? orbTheme.glow : orbTheme.trail,
          coreColor: orbTheme.core,
          size: crystal.type === 'titan_core' ? 5.0 : 3.8,
          onArrive: () => {
            this.sound?.playEnergyCollect(this.combo);
            this.callbacks.onEnergyOrbArrive?.();
          },
        })
      );
    }
  }

  _triggerNovaExplosion(x, y, special, chainDepth, now) {
    const radius = Number(special.blast_radius) || 220;
    const baseBlastDmg = Number(special.blast_damage) || 3;
    const blastDamage = Math.max(
      baseBlastDmg,
      Math.round(baseBlastDmg * (this.modifiers.damage_multiplier || 1))
    );
    const chainDelayMs = Number(special.chain_delay_ms) || 80;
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

    this._pushParticlesOutward(x, y, radius * 1.1, 420);

    for (const target of this.crystals) {
      if (!target.alive || target.pendingNovaDetonation) continue;
      const dx = target.x - x;
      const dy = target.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius + target.radius) continue;

      const nx = dist > 0.01 ? dx / dist : 0;
      const ny = dist > 0.01 ? dy / dist : -1;

      if (target.special && target.special.type === 'nova_chain') {
        target.pendingNovaDetonation = true;
        this.novaArcs.push(new NovaArc(x, y, target.x, target.y, style.stroke));
        this.pendingNovas.push({
          crystal: target,
          triggerAt: now + chainDelayMs,
          chainDepth: chainDepth + 1,
          dirX: nx,
          dirY: ny,
        });
      } else {
        const destroyed = target.applyHit(blastDamage, nx * 240, ny * 240);
        if (destroyed) {
          this._registerShatter(target, nx, ny, now, { chainDepth });
        } else {
          this.sound?.playCrystalCrack(target.type, this.combo);
          this._emitHitSparks(target.x, target.y, target.type, 10, nx, ny);
        }
      }
    }
  }

  /**
   * V2: Orbital Harvester automatic laser volley driven by computed_modifiers.
   */
  _fireOrbitalVolley(now) {
    const beamCount = Math.max(1, Math.floor(this.modifiers.orbital_beams || 1));
    const damage = Math.max(1, Math.floor(this.modifiers.orbital_damage || 2));

    // Pick visible crystals inside the viewport, prioritizing high-value / high-HP targets
    const candidates = this.crystals.filter(
      (c) =>
        c.alive &&
        !c.pendingNovaDetonation &&
        c.x >= 36 &&
        c.x <= this.width - 36 &&
        c.y >= 88 &&
        c.y <= this.height - 36
    );
    if (candidates.length === 0) {
      return false;
    }

    candidates.sort((a, b) => {
      const scoreA = a.baseEnergy * 2 + a.hp * 6;
      const scoreB = b.baseEnergy * 2 + b.hp * 6;
      return scoreB - scoreA;
    });

    const targets = candidates.slice(0, beamCount);
    const orbitalColors = this.theme.canvas.orbital;

    this.sound?.playOrbitalLaser(targets.length);
    this._addShake(5 + targets.length * 1.6);

    targets.forEach((target, idx) => {
      if (!target.alive) return;
      // Spread orbital emitter anchors nicely across the top orbital horizon
      const originX =
        targets.length === 1
          ? Math.max(80, Math.min(this.width - 80, target.x + (Math.random() - 0.5) * 90))
          : (this.width / (targets.length + 1)) * (idx + 1);

      this.orbitalBeams.push(
        new OrbitalBeam({
          originX,
          originY: 0,
          targetX: target.x,
          targetY: target.y,
          colors: orbitalColors,
        })
      );

      this.ripples.push(
        new RippleRing({
          x: target.x,
          y: target.y,
          startRadius: 8,
          endRadius: 68,
          color: orbitalColors.outer,
          lineWidth: 2.8,
          duration: 0.36,
          fillAlpha: 0.12,
        })
      );

      this._emitGestureSparks(target.x, target.y, orbitalColors.spark, 12, 260);

      // Track orbital beam strike count in gestures.orbital
      this.stats.gestures.orbital += 1;

      const destroyed = target.applyHit(damage, 0, 120);
      if (destroyed) {
        this._registerShatter(target, 0, 1, now, { viaOrbital: true });
      } else {
        this.sound?.playCrystalCrack(target.type, this.combo);
        this._emitHitSparks(target.x, target.y, target.type, 10, 0, 1);
      }
    });

    return true;
  }

  _performSmash(x, y, now) {
    if (!this.missionActive || this.missionFinished) return;
    this.stats.gestures.smash += 1;
    const smashColors = this.theme.canvas.gestures.smash;
    const smashDamage = Math.max(1, Math.floor(this.modifiers.smash_damage || 3));

    const smashRadius = 46;
    const hitCrystals = [];

    for (const crystal of this.crystals) {
      if (!crystal.alive || crystal.pendingNovaDetonation) continue;
      if (pointInCircle(x, y, crystal.x, crystal.y, crystal.radius + smashRadius * 0.58)) {
        hitCrystals.push(crystal);
      }
    }

    hitCrystals.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    const targets = hitCrystals.slice(0, 3);

    this.sound?.playSmashImpact(targets.length, this.combo);

    this.ripples.push(
      new RippleRing({
        x,
        y,
        startRadius: 6,
        endRadius: targets.length > 0 ? 96 : 64,
        color: smashColors.ring,
        lineWidth: targets.length > 0 ? 3.6 : 2.2,
        duration: 0.42,
        fillAlpha: targets.length > 0 ? 0.1 : 0.04,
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

    this._emitGestureSparks(
      x,
      y,
      smashColors.spark,
      targets.length > 0 ? 14 : 6,
      targets.length > 0 ? 340 : 140
    );

    for (const target of targets) {
      if (!target.alive) continue;
      const dx = target.x - x;
      const dy = target.y - y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;

      const destroyed = target.applyHit(smashDamage, nx * 210, ny * 210);
      if (destroyed) {
        this._registerShatter(target, nx, ny, now);
      } else {
        this.sound?.playCrystalCrack(target.type, this.combo);
        this._emitHitSparks(x, y, target.type, 12, nx, ny);
      }
    }
  }

  _performSlashSegment(x1, y1, x2, y2, now) {
    if (!this.missionActive || this.missionFinished) return;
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

    const slashDamage = Math.max(1, Math.floor(this.modifiers.slash_damage || 1));
    const bladePad = 14;
    for (const crystal of this.crystals) {
      if (!crystal.alive || crystal.pendingNovaDetonation) continue;
      if (now - crystal.lastSlashHitTime < SLASH_HIT_COOLDOWN_MS) continue;

      if (segmentIntersectsCircle(x1, y1, x2, y2, crystal.x, crystal.y, crystal.radius + bladePad)) {
        crystal.lastSlashHitTime = now;
        const destroyed = crystal.applyHit(slashDamage, nx * 165, ny * 165);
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
    if (!this.missionActive || this.missionFinished) return;
    this.stats.gestures.shockwave += 1;
    const ratio = Math.max(0.1, Math.min(1, chargeRatio));
    const radius = 160 + ratio * 200;
    const minDmg = Math.max(1, Math.floor(this.modifiers.shockwave_min_damage || 2));
    const maxDmg = Math.max(minDmg, Math.floor(this.modifiers.shockwave_max_damage || 5));
    const damage = Math.round(minDmg + ratio * (maxDmg - minDmg));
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
        duration: 0.3,
      })
    );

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
    const style = this.theme.canvas.crystals[crystal.type] || this.theme.canvas.crystals.glass_shard;
    const palette = style.particle;
    const shardCount =
      crystal.type === 'titan_core'
        ? 34
        : crystal.type === 'nova_core'
        ? 28
        : crystal.type === 'prism_block'
        ? 22
        : 14;

    this.ripples.push(
      new RippleRing({
        x: crystal.x,
        y: crystal.y,
        startRadius: crystal.radius * 0.35,
        endRadius: crystal.radius * (crystal.type === 'titan_core' ? 3.2 : 2.3),
        color: style.stroke,
        lineWidth: crystal.type === 'titan_core' ? 4 : 2.4,
        duration: 0.4,
      })
    );

    const allowed = Math.max(4, Math.min(shardCount, MAX_PARTICLES - this.particles.length));
    for (let i = 0; i < allowed; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed =
        crystal.type === 'titan_core' ? 160 + Math.random() * 420 : 110 + Math.random() * 310;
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

    if (this.combo > 0 && now >= this.comboExpiresAt) {
      this.combo = 0;
      this.wasFever = false;
    }

    const targetFever = this.combo >= this._getFeverThreshold() ? 1 : 0;
    this.feverAlpha += (targetFever - this.feverAlpha) * Math.min(1, dt * 6);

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

    // Delayed Nova domino detonations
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

    // Advance 4-phase sector mission runner
    if (this.missionActive && !this.missionFinished) {
      this.sectorRunner.update(dt, this.width, this.height, this.crystals.length);

      // Orbital Harvester auto-firing laser
      if (
        this.modifiers.orbital_enabled &&
        this.modifiers.orbital_interval_sec > 0 &&
        this.modifiers.orbital_beams > 0
      ) {
        this.orbitalCooldown -= dt;
        if (this.orbitalCooldown <= 0) {
          const fired = this._fireOrbitalVolley(now);
          this.orbitalCooldown = fired ? this.modifiers.orbital_interval_sec : 0.35;
        }
      }
    }

    this.stardust.update(dt, this.width, this.height);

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

    for (let i = this.particles.length - 1; i >= 0; i--) {
      if (!this.particles[i].update(dt, this.width, this.height)) {
        this.particles.splice(i, 1);
      }
    }

    const energyTarget = this._getEnergyTargetPoint();
    for (let i = this.energyOrbs.length - 1; i >= 0; i--) {
      if (!this.energyOrbs[i].update(dt, energyTarget.x, energyTarget.y)) {
        this.energyOrbs.splice(i, 1);
      }
    }

    for (let i = this.orbitalBeams.length - 1; i >= 0; i--) {
      if (!this.orbitalBeams[i].update(dt)) {
        this.orbitalBeams.splice(i, 1);
      }
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      if (!this.ripples[i].update(dt)) {
        this.ripples.splice(i, 1);
      }
    }

    for (let i = this.slashTrail.length - 1; i >= 0; i--) {
      this.slashTrail[i].life -= dt;
      if (this.slashTrail[i].life <= 0) {
        this.slashTrail.splice(i, 1);
      }
    }

    for (let i = this.novaArcs.length - 1; i >= 0; i--) {
      if (!this.novaArcs[i].update(dt)) {
        this.novaArcs.splice(i, 1);
      }
    }

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      if (!this.callouts[i].update(dt)) {
        this.callouts.splice(i, 1);
      }
    }

    if (now - this.lastHudPush >= 55) {
      this.lastHudPush = now;
      this._pushHudState(false, now);
    }
  }

  _pushHudState(force = false, now = performance.now()) {
    const windowMs = this._getComboWindowMs();
    const comboRemainingRatio =
      this.combo > 0 ? Math.max(0, Math.min(1, (this.comboExpiresAt - now) / windowMs)) : 0;
    const shattered = this.getShatteredTotal();
    const preview = computeMissionEnergyPreview(
      this.sector,
      this.stats.crystals,
      shattered,
      this.stats.fever_shattered,
      this.modifiers,
      this.crystalCatalog
    );

    this.callbacks.onHudUpdate?.({
      sector: this.sector,
      phase: this.sectorRunner.phase,
      phaseProgress: this.sectorRunner.getPhaseProgress(),
      timeRemainingSec: this.sectorRunner.getTimeRemainingSec(),
      score: this.stats.score,
      shattered,
      previewEnergy: preview.mission_energy,
      previewBaseEnergy: preview.base_energy_earned,
      previewFeverBonus: preview.fever_energy_bonus,
      previewStars: preview.stars,
      previewCleared: preview.cleared,
      combo: this.combo,
      comboMultiplier: this._getComboMultiplier(),
      comboRemainingRatio,
      isFever: this.combo >= this._getFeverThreshold(),
      modifiers: this.modifiers,
      force,
    });
  }

  _render() {
    const ctx = this.ctx;
    const tc = this.theme.canvas;
    const w = this.width;
    const h = this.height;

    // 1. Deep-space midnight radial backdrop
    const bgGrad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.45,
      20,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.78
    );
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

    // Subtle top orbital rail indicator when Orbital Harvester is active
    if (this.modifiers.orbital_enabled) {
      this._renderOrbitalArrayIndicator(ctx, tc, w);
    }

    // 2. Soft drifting stardust
    this.stardust.draw(ctx, tc.starColors, this.elapsedTimeSec);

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

    // 4. Additive neon glow layer
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const ripple of this.ripples) {
      ripple.draw(ctx);
    }

    for (const arc of this.novaArcs) {
      arc.draw(ctx);
    }

    for (const beam of this.orbitalBeams) {
      beam.draw(ctx);
    }

    for (const p of this.particles) {
      p.draw(ctx);
    }

    for (const orb of this.energyOrbs) {
      orb.draw(ctx);
    }

    this._renderLaserTrail(ctx, tc.gestures.slash);
    this._renderChargeIndicator(ctx, tc.gestures.shockwave);

    ctx.restore();

    // 5. Floating callouts
    for (const callout of this.callouts) {
      callout.draw(ctx);
    }

    ctx.restore();

    // 6. Micro impact flash
    if (this.flashAlpha > 0.004) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 255, 255, ${this.flashAlpha * 0.35})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 7. Fever edge breathing neon aura
    if (this.feverAlpha > 0.01) {
      this._renderFeverAura(ctx, tc, w, h);
    }
  }

  _renderOrbitalArrayIndicator(ctx, tc, w) {
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTimeSec * 4.2);
    const beams = Math.max(1, Math.floor(this.modifiers.orbital_beams || 1));
    ctx.save();
    ctx.globalAlpha = 0.3 + pulse * 0.25;
    const grad = ctx.createLinearGradient(0, 0, 0, 26);
    grad.addColorStop(0, tc.orbital.outer);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, 26);

    for (let i = 0; i < beams; i++) {
      const sx = (w / (beams + 1)) * (i + 1) + Math.sin(this.elapsedTimeSec * 1.1 + i * 2) * 28;
      ctx.beginPath();
      ctx.arc(sx, 6, 3.5 + pulse * 1.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = tc.orbital.outer;
      ctx.shadowBlur = 12;
      ctx.fill();
    }
    ctx.restore();
  }

  _renderLaserTrail(ctx, slashColors) {
    const pts = this.slashTrail;
    if (pts.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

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
    ctx.beginPath();
    ctx.arc(x, y, previewRadius, 0, Math.PI * 2);
    ctx.setLineDash([8, 10]);
    ctx.lineDashOffset = -this.elapsedTimeSec * 45;
    ctx.strokeStyle = swColors.chargeRing;
    ctx.globalAlpha = 0.18 + progress * 0.26;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);

    const contractR = Math.max(20, (1 - ((this.elapsedTimeSec * 2.1) % 1)) * (110 + progress * 40));
    ctx.beginPath();
    ctx.arc(x, y, contractR, 0, Math.PI * 2);
    ctx.strokeStyle = swColors.chargeCore;
    ctx.globalAlpha = (1 - contractR / 150) * (0.45 + progress * 0.4);
    ctx.lineWidth = 2.4;
    ctx.stroke();

    const ringR = 32 + progress * 14;
    ctx.beginPath();
    ctx.arc(x, y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    ctx.strokeStyle = progress >= 0.98 ? '#ffffff' : swColors.chargeRing;
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = 4;
    ctx.shadowColor = swColors.chargeRing;
    ctx.shadowBlur = 16;
    ctx.stroke();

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

    const topG = ctx.createLinearGradient(0, 0, 0, edgeSize);
    topG.addColorStop(0, tc.feverA);
    topG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topG;
    ctx.fillRect(0, 0, w, edgeSize);

    const botG = ctx.createLinearGradient(0, h, 0, h - edgeSize);
    botG.addColorStop(0, tc.feverB);
    botG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = botG;
    ctx.fillRect(0, h - edgeSize, w, edgeSize);

    const leftG = ctx.createLinearGradient(0, 0, edgeSize, 0);
    leftG.addColorStop(0, tc.feverB);
    leftG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = leftG;
    ctx.fillRect(0, 0, edgeSize, h);

    const rightG = ctx.createLinearGradient(w, 0, w - edgeSize, 0);
    rightG.addColorStop(0, tc.feverA);
    rightG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rightG;
    ctx.fillRect(w - edgeSize, 0, edgeSize, h);

    ctx.restore();
  }
}
