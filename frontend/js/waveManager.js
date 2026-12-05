/**
 * PVZ-style infinite wave scheduler for Neon Shatter:
 * Calm (10~12s) -> Warning (2.6s, "⚡ 一大波晶块正在来袭！") -> Surge (14~18s) -> Wave N+1
 * Zero HP loss, zero Game Over — pure stress-relief rhythm.
 */

export const WAVE_PHASES = Object.freeze({
  CALM: 'calm',
  WARNING: 'warning',
  SURGE: 'surge',
});

export class WaveManager {
  constructor({ onSpawnCrystal, onPhaseChange, onWaveCompleted } = {}) {
    this.onSpawnCrystal = onSpawnCrystal;
    this.onPhaseChange = onPhaseChange;
    this.onWaveCompleted = onWaveCompleted;

    this.wave = 1;
    this.phase = WAVE_PHASES.CALM;
    this.phaseElapsed = 0;
    this.phaseDuration = 10.5;
    this.spawnCooldown = 0.25;
    this.surgePulseCooldown = 0;
    this.openedInitialBurst = false;
  }

  reset() {
    this.wave = 1;
    this.phase = WAVE_PHASES.CALM;
    this.phaseElapsed = 0;
    this.phaseDuration = this._getCalmDuration(1);
    this.spawnCooldown = 0.2;
    this.surgePulseCooldown = 0;
    this.openedInitialBurst = false;

    this.onPhaseChange?.({
      wave: this.wave,
      phase: this.phase,
      duration: this.phaseDuration,
      progress: 0,
    });
  }

  _getCalmDuration(wave) {
    // 10~12s calm warm-up
    return Math.max(9.8, 11.2 - Math.min(1.2, (wave - 1) * 0.15));
  }

  _getSurgeDuration(wave) {
    // 14~18s high-energy surge
    return Math.min(18, 14 + (wave - 1) * 0.7);
  }

  getPhaseProgress() {
    if (this.phaseDuration <= 0) return 0;
    return Math.max(0, Math.min(1, this.phaseElapsed / this.phaseDuration));
  }

  update(dt, width, height, activeCrystalCount) {
    // Immediate welcoming targets on fresh start so the canvas feels alive from frame 1
    if (!this.openedInitialBurst && width > 100 && height > 100) {
      this.openedInitialBurst = true;
      this._spawnWelcomeCluster(width, height);
    }

    this.phaseElapsed += dt;

    if (this.phase === WAVE_PHASES.CALM) {
      this.spawnCooldown -= dt;
      if (this.spawnCooldown <= 0 && activeCrystalCount < 28) {
        this._spawnCalmCrystal(width, height);
        const interval = Math.max(0.55, 1.05 - Math.min(0.42, (this.wave - 1) * 0.06));
        this.spawnCooldown = interval * (0.82 + Math.random() * 0.36);
      }

      if (this.phaseElapsed >= this.phaseDuration) {
        this._enterPhase(WAVE_PHASES.WARNING, 2.6);
      }
      return;
    }

    if (this.phase === WAVE_PHASES.WARNING) {
      // Pause spawning during the 2.6s dramatic PVZ warning banner
      if (this.phaseElapsed >= this.phaseDuration) {
        this._enterPhase(WAVE_PHASES.SURGE, this._getSurgeDuration(this.wave));
        // Launch an immediate opening surge formation for instant catharsis
        this._spawnSurgeFormation(width, height, activeCrystalCount);
        this.spawnCooldown = 0.45;
        this.surgePulseCooldown = 2.8;
      }
      return;
    }

    if (this.phase === WAVE_PHASES.SURGE) {
      this.spawnCooldown -= dt;
      this.surgePulseCooldown -= dt;

      const maxActive = Math.min(54, 38 + this.wave * 2);

      if (this.spawnCooldown <= 0 && activeCrystalCount < maxActive) {
        this._spawnSurgeCrystal(width, height);
        const baseInterval = Math.max(0.20, 0.42 - Math.min(0.18, (this.wave - 1) * 0.025));
        this.spawnCooldown = baseInterval * (0.78 + Math.random() * 0.45);
      }

      // Periodic tight clusters + Nova Core combos during surge
      if (this.surgePulseCooldown <= 0 && activeCrystalCount < maxActive - 4) {
        this._spawnSurgeFormation(width, height, activeCrystalCount);
        this.surgePulseCooldown = Math.max(2.6, 3.9 - Math.min(1.1, (this.wave - 1) * 0.14));
      }

      if (this.phaseElapsed >= this.phaseDuration) {
        const completedWave = this.wave;
        this.wave += 1;
        this.onWaveCompleted?.(completedWave);
        this._enterPhase(WAVE_PHASES.CALM, this._getCalmDuration(this.wave));
        this.spawnCooldown = 1.2; // Gentle post-surge breather
      }
    }
  }

  _enterPhase(nextPhase, duration) {
    this.phase = nextPhase;
    this.phaseElapsed = 0;
    this.phaseDuration = duration;
    this.onPhaseChange?.({
      wave: this.wave,
      phase: this.phase,
      duration: this.phaseDuration,
      progress: 0,
    });
  }

  _spawnWelcomeCluster(width, height) {
    const cx = width * 0.5;
    const cy = height * 0.52;
    const starters = [
      { type: 'glass_shard', ox: -160, oy: -40 },
      { type: 'glass_shard', ox: -70, oy: 55 },
      { type: 'prism_block', ox: 30, oy: -30 },
      { type: 'glass_shard', ox: 140, oy: 45 },
      { type: 'nova_core', ox: 175, oy: -70 },
    ];
    for (const item of starters) {
      const x = Math.max(90, Math.min(width - 90, cx + item.ox));
      const y = Math.max(110, Math.min(height - 90, cy + item.oy));
      const angle = Math.random() * Math.PI * 2;
      const speed = 26 + Math.random() * 22;
      this.onSpawnCrystal?.({
        type: item.type,
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        hp: item.type === 'prism_block' ? 2 : undefined,
      });
    }
  }

  _pickEdgeTrajectory(width, height, speedRange) {
    const edge = Math.random();
    const pad = 56;
    let x;
    let y;

    // Target a comfortable central playband avoiding top HUD corners
    const targetX = width * (0.2 + Math.random() * 0.6);
    const targetY = height * (0.22 + Math.random() * 0.58);

    if (edge < 0.34) {
      // Left edge
      x = -pad;
      y = height * (0.16 + Math.random() * 0.68);
    } else if (edge < 0.68) {
      // Right edge
      x = width + pad;
      y = height * (0.16 + Math.random() * 0.68);
    } else if (edge < 0.86) {
      // Top edge
      x = width * (0.12 + Math.random() * 0.76);
      y = -pad;
    } else {
      // Bottom edge
      x = width * (0.12 + Math.random() * 0.76);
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

  _spawnCalmCrystal(width, height) {
    const roll = Math.random();
    let type = 'glass_shard';
    let speedRange = [54, 92];
    let hp;

    if (roll > 0.92 && this.wave >= 2) {
      type = 'nova_core';
      speedRange = [48, 72];
    } else if (roll > 0.70) {
      type = 'prism_block';
      speedRange = [44, 70];
      hp = this.wave >= 3 && Math.random() < 0.45 ? 3 : 2;
    }

    const traj = this._pickEdgeTrajectory(width, height, speedRange);
    this.onSpawnCrystal?.({ type, ...traj, hp });
  }

  _spawnSurgeCrystal(width, height) {
    const roll = Math.random();
    const speedBoost = 1 + Math.min(0.45, (this.wave - 1) * 0.055);
    let type = 'glass_shard';
    let speedRange = [78 * speedBoost, 132 * speedBoost];
    let hp;

    if (roll < 0.56) {
      type = 'glass_shard';
    } else if (roll < 0.80) {
      type = 'prism_block';
      speedRange = [55 * speedBoost, 92 * speedBoost];
      hp = this.wave >= 2 && Math.random() < 0.55 ? 3 : 2;
    } else if (roll < 0.91) {
      type = 'titan_core';
      speedRange = [34 * speedBoost, 54 * speedBoost];
      hp = this.wave >= 3 && Math.random() < 0.55 ? 5 : 4;
    } else {
      type = 'nova_core';
      speedRange = [56 * speedBoost, 86 * speedBoost];
    }

    const traj = this._pickEdgeTrajectory(width, height, speedRange);
    this.onSpawnCrystal?.({ type, ...traj, hp });
  }

  _spawnSurgeFormation(width, height, activeCrystalCount) {
    if (activeCrystalCount > 44) return;
    const fromLeft = Math.random() < 0.5;
    const baseY = height * (0.24 + Math.random() * 0.52);
    const baseX = fromLeft ? -45 : width + 45;
    const dir = fromLeft ? 1 : -1;
    const speedBoost = 1 + Math.min(0.38, (this.wave - 1) * 0.05);
    const vx = dir * (92 + Math.random() * 32) * speedBoost;
    const vy = (Math.random() - 0.5) * 32;

    // A juicy slashable line of glass shards flanking a Nova Core or Titan Core!
    const shardCount = 4 + Math.min(3, Math.floor(this.wave / 2));
    for (let i = 0; i < shardCount; i++) {
      const offsetAlong = i * 44 * -dir;
      const waveY = Math.sin(i * 0.9) * 34;
      this.onSpawnCrystal?.({
        type: 'glass_shard',
        x: baseX + offsetAlong,
        y: baseY + waveY,
        vx,
        vy,
      });
    }

    // Add a Nova Core right inside the cluster for exhilarating domino chain reactions
    if (Math.random() < 0.72) {
      this.onSpawnCrystal?.({
        type: 'nova_core',
        x: baseX - dir * 88,
        y: baseY + (Math.random() - 0.5) * 44,
        vx: vx * 0.88,
        vy: vy * 0.88,
      });
    } else {
      this.onSpawnCrystal?.({
        type: 'titan_core',
        x: baseX - dir * 110,
        y: baseY,
        vx: dir * 44 * speedBoost,
        vy: vy * 0.4,
        hp: this.wave >= 3 ? 5 : 4,
      });
    }
  }
}
