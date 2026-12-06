/**
 * Single-Sector 4-Phase Mission Scheduler for Neon Shatter: Outpost (V2.0).
 * Strictly follows catalog sector phases:
 *   calm -> warning ("⚡ 一大波矿脉晶块正在来袭！") -> surge -> cooldown -> finished (auto settle)
 * Crystal HP strictly uses positive half-up: Math.max(1, Math.floor(baseHp * sector.hp_multiplier + 0.5)).
 */

import { computeCrystalHp, crystalRegistry } from './entities.js';

export const SECTOR_PHASES = Object.freeze({
  CALM: 'calm',
  WARNING: 'warning',
  SURGE: 'surge',
  COOLDOWN: 'cooldown',
  FINISHED: 'finished',
});

export class SectorRunner {
  constructor({ onSpawnCrystal, onPhaseChange, onMissionFinished, registry = crystalRegistry } = {}) {
    this.onSpawnCrystal = onSpawnCrystal;
    this.onPhaseChange = onPhaseChange;
    this.onMissionFinished = onMissionFinished;
    this.registry = registry;

    this.sector = null;
    this.phase = SECTOR_PHASES.CALM;
    this.phaseElapsed = 0;
    this.phaseDuration = 12;
    this.totalElapsed = 0;
    this.totalDuration = 45;

    this.spawnCooldown = 0.25;
    this.surgePulseCooldown = 0;
    this.openedInitialBurst = false;
    this.finishedEmitted = false;
  }

  start(sector) {
    this.sector = sector;
    const p = sector?.phases || { calm_sec: 12, warning_sec: 2.4, surge_sec: 24.6, cooldown_sec: 6 };
    this.phases = {
      calm_sec: Number(p.calm_sec) || 12,
      warning_sec: Number(p.warning_sec) || 2.4,
      surge_sec: Number(p.surge_sec) || 24.6,
      cooldown_sec: Number(p.cooldown_sec) || 6,
    };
    this.totalDuration =
      this.phases.calm_sec +
      this.phases.warning_sec +
      this.phases.surge_sec +
      this.phases.cooldown_sec;

    this.totalElapsed = 0;
    this.phase = SECTOR_PHASES.CALM;
    this.phaseElapsed = 0;
    this.phaseDuration = this.phases.calm_sec;
    this.spawnCooldown = 0.28;
    this.surgePulseCooldown = 0;
    this.openedInitialBurst = false;
    this.finishedEmitted = false;

    this.onPhaseChange?.({
      sector: this.sector,
      phase: this.phase,
      duration: this.phaseDuration,
      progress: 0,
    });
  }

  getPhaseProgress() {
    if (this.phase === SECTOR_PHASES.FINISHED) return 1;
    if (this.phaseDuration <= 0) return 0;
    return Math.max(0, Math.min(1, this.phaseElapsed / this.phaseDuration));
  }

  getMissionProgress() {
    if (this.totalDuration <= 0) return 0;
    return Math.max(0, Math.min(1, this.totalElapsed / this.totalDuration));
  }

  getTimeRemainingSec() {
    return Math.max(0, this.totalDuration - this.totalElapsed);
  }

  isFinished() {
    return this.phase === SECTOR_PHASES.FINISHED;
  }

  update(dt, width, height, activeCrystalCount) {
    if (!this.sector || this.phase === SECTOR_PHASES.FINISHED) {
      return;
    }

    // Immediate opening cluster so playfield feels alive from frame 1
    if (!this.openedInitialBurst && width > 100 && height > 100) {
      this.openedInitialBurst = true;
      this._spawnWelcomeCluster(width, height);
    }

    this.totalElapsed += dt;
    this.phaseElapsed += dt;

    const order = Math.max(1, this.sector.order || 1);

    if (this.phase === SECTOR_PHASES.CALM) {
      this.spawnCooldown -= dt;
      const maxCalmActive = 26 + order * 2;
      if (this.spawnCooldown <= 0 && activeCrystalCount < maxCalmActive) {
        this._spawnWeightedCrystal(width, height, 'calm');
        const baseInterval = Math.max(0.54, 0.88 - (order - 1) * 0.055);
        this.spawnCooldown = baseInterval * (0.82 + Math.random() * 0.36);
      }

      if (this.phaseElapsed >= this.phaseDuration) {
        this._enterPhase(SECTOR_PHASES.WARNING, this.phases.warning_sec);
      }
      return;
    }

    if (this.phase === SECTOR_PHASES.WARNING) {
      // Brief atmospheric pause during the 2.4s neon vein surge warning banner
      if (this.phaseElapsed >= this.phaseDuration) {
        this._enterPhase(SECTOR_PHASES.SURGE, this.phases.surge_sec);
        this._spawnSurgeFormation(width, height, activeCrystalCount);
        this.spawnCooldown = 0.36;
        this.surgePulseCooldown = 2.9;
      }
      return;
    }

    if (this.phase === SECTOR_PHASES.SURGE) {
      this.spawnCooldown -= dt;
      this.surgePulseCooldown -= dt;

      const maxSurgeActive = Math.min(58, 40 + order * 3);

      if (this.spawnCooldown <= 0 && activeCrystalCount < maxSurgeActive) {
        this._spawnWeightedCrystal(width, height, 'surge');
        const baseInterval = Math.max(0.22, 0.36 - (order - 1) * 0.024);
        this.spawnCooldown = baseInterval * (0.76 + Math.random() * 0.44);
      }

      if (this.surgePulseCooldown <= 0 && activeCrystalCount < maxSurgeActive - 4) {
        this._spawnSurgeFormation(width, height, activeCrystalCount);
        this.surgePulseCooldown = Math.max(2.6, 3.6 - (order - 1) * 0.16);
      }

      if (this.phaseElapsed >= this.phaseDuration) {
        this._enterPhase(SECTOR_PHASES.COOLDOWN, this.phases.cooldown_sec);
      }
      return;
    }

    if (this.phase === SECTOR_PHASES.COOLDOWN) {
      // Stop spawning new crystals; let the player sweep up remaining crystals on screen
      if (this.phaseElapsed >= this.phaseDuration) {
        this._enterPhase(SECTOR_PHASES.FINISHED, 0);
        if (!this.finishedEmitted) {
          this.finishedEmitted = true;
          this.onMissionFinished?.();
        }
      }
    }
  }

  _enterPhase(nextPhase, duration) {
    this.phase = nextPhase;
    this.phaseElapsed = 0;
    this.phaseDuration = duration;
    this.onPhaseChange?.({
      sector: this.sector,
      phase: this.phase,
      duration: this.phaseDuration,
      progress: 0,
    });
  }

  _computeScaledHp(crystalId) {
    const spec = this.registry.get(crystalId);
    const mult = Number.isFinite(this.sector?.hp_multiplier) ? this.sector.hp_multiplier : 1.0;
    return computeCrystalHp(spec.base_hp, mult);
  }

  _pickWeightedType(isCalm = false) {
    const weights = this.sector?.spawn_weights || {
      glass_shard: 65,
      prism_block: 22,
      titan_core: 5,
      nova_core: 8,
    };

    const entries = Object.entries(weights).filter(([, w]) => Number(w) > 0);
    if (entries.length === 0) return 'glass_shard';

    // Gently ease heavy titans during calm warm-up while keeping full sector flavor
    const adjusted = entries.map(([cid, w]) => {
      let weight = Number(w);
      if (isCalm && cid === 'titan_core') {
        weight *= 0.6;
      }
      return [cid, weight];
    });

    const totalWeight = adjusted.reduce((acc, [, w]) => acc + w, 0);
    let roll = Math.random() * totalWeight;
    for (const [cid, w] of adjusted) {
      roll -= w;
      if (roll <= 0) {
        return cid;
      }
    }
    return adjusted[0][0];
  }

  _spawnWelcomeCluster(width, height) {
    const cx = width * 0.5;
    const cy = height * 0.54;
    const order = Math.max(1, this.sector?.order || 1);

    const starters = [
      { type: 'glass_shard', ox: -175, oy: -40 },
      { type: 'glass_shard', ox: -80, oy: 65 },
      { type: 'prism_block', ox: 25, oy: -35 },
      { type: order >= 3 ? 'prism_block' : 'glass_shard', ox: 140, oy: 55 },
      { type: 'nova_core', ox: 180, oy: -70 },
      { type: order >= 4 ? 'titan_core' : 'glass_shard', ox: -125, oy: -100 },
    ];

    for (const item of starters) {
      const x = Math.max(96, Math.min(width - 96, cx + item.ox));
      const y = Math.max(135, Math.min(height - 96, cy + item.oy));
      const angle = Math.random() * Math.PI * 2;
      const speed = 24 + Math.random() * 20;
      this.onSpawnCrystal?.({
        type: item.type,
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        hp: this._computeScaledHp(item.type),
      });
    }
  }

  _pickEdgeTrajectory(width, height, speedRange) {
    const edge = Math.random();
    const pad = 56;
    let x;
    let y;

    // Target a comfortable central playband well below the top HUD
    const targetX = width * (0.18 + Math.random() * 0.64);
    const targetY = height * (0.26 + Math.random() * 0.54);

    if (edge < 0.35) {
      x = -pad;
      y = height * (0.20 + Math.random() * 0.64);
    } else if (edge < 0.70) {
      x = width + pad;
      y = height * (0.20 + Math.random() * 0.64);
    } else if (edge < 0.85) {
      x = width * (0.14 + Math.random() * 0.72);
      y = -pad;
    } else {
      x = width * (0.14 + Math.random() * 0.72);
      y = height + pad;
    }

    const dx = targetX - x;
    const dy = targetY - y;
    const dist = Math.hypot(dx, dy) || 1;
    const speed = speedRange[0] + Math.random() * (speedRange[1] - speedRange[0]);

    return {
      x,
      y,
      vx: (dx / dist) * speed,
      vy: (dy / dist) * speed,
    };
  }

  _spawnWeightedCrystal(width, height, phaseMode) {
    const isCalm = phaseMode === 'calm';
    const order = Math.max(1, this.sector?.order || 1);
    const speedBoost = 1 + (order - 1) * 0.055;
    const type = this._pickWeightedType(isCalm);

    let speedRange;
    if (type === 'titan_core') {
      speedRange = isCalm ? [30, 46] : [36 * speedBoost, 54 * speedBoost];
    } else if (type === 'prism_block') {
      speedRange = isCalm ? [44, 68] : [54 * speedBoost, 86 * speedBoost];
    } else if (type === 'nova_core') {
      speedRange = isCalm ? [48, 72] : [56 * speedBoost, 84 * speedBoost];
    } else {
      speedRange = isCalm ? [56, 90] : [76 * speedBoost, 122 * speedBoost];
    }

    const traj = this._pickEdgeTrajectory(width, height, speedRange);
    this.onSpawnCrystal?.({
      type,
      ...traj,
      hp: this._computeScaledHp(type),
    });
  }

  _spawnSurgeFormation(width, height, activeCrystalCount) {
    if (activeCrystalCount > 48) return;
    const order = Math.max(1, this.sector?.order || 1);
    const fromLeft = Math.random() < 0.5;
    const baseY = height * (0.28 + Math.random() * 0.48);
    const baseX = fromLeft ? -45 : width + 45;
    const dir = fromLeft ? 1 : -1;
    const speedBoost = 1 + (order - 1) * 0.045;
    const vx = dir * (86 + Math.random() * 28) * speedBoost;
    const vy = (Math.random() - 0.5) * 28;

    // A juicy slashable vein line of shards + prisms flanking a Nova Core or Titan Core
    const count = 4 + Math.min(3, Math.floor((order + 1) / 2));
    for (let i = 0; i < count; i++) {
      const offsetAlong = i * 44 * -dir;
      const waveY = Math.sin(i * 0.9) * 36;
      const type = order >= 3 && i % 3 === 1 ? 'prism_block' : 'glass_shard';
      this.onSpawnCrystal?.({
        type,
        x: baseX + offsetAlong,
        y: baseY + waveY,
        vx: type === 'prism_block' ? vx * 0.85 : vx,
        vy,
        hp: this._computeScaledHp(type),
      });
    }

    // Centerpiece high-value core (Nova Core for explosive domino chains, or Titan Core)
    const novaBias = 0.62 + Math.min(0.18, (order - 1) * 0.03);
    if (Math.random() < novaBias) {
      this.onSpawnCrystal?.({
        type: 'nova_core',
        x: baseX - dir * 88,
        y: baseY + (Math.random() - 0.5) * 40,
        vx: vx * 0.86,
        vy: vy * 0.86,
        hp: this._computeScaledHp('nova_core'),
      });
    } else {
      this.onSpawnCrystal?.({
        type: 'titan_core',
        x: baseX - dir * 110,
        y: baseY,
        vx: dir * 42 * speedBoost,
        vy: vy * 0.4,
        hp: this._computeScaledHp('titan_core'),
      });
    }
  }
}
