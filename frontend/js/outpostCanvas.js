/**
 * Live Alien Outpost Background Canvas Renderer (Outpost Hub).
 * Visually evolves in real time with colony_level and the 4 colony facilities:
 * - weapon_core: glowing plasma cannon battery + charging rings
 * - energy_refinery: crystalline refinery towers + flowing neon energy pipelines
 * - resonance_spire: harmonic spire emitting expanding resonance rings
 * - orbital_harvester: orbiting harvester satellites + deep-space scanner beams
 */

import { StardustField } from './entities.js';
import { DEFAULT_THEME_ID, getTheme } from './themes.js';

export class OutpostCanvas {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.theme = getTheme(DEFAULT_THEME_ID);

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = 1;

    this.colonyLevel = 1;
    this.maxColonyLevel = 20;
    this.levels = {
      weapon_core: 1,
      energy_refinery: 0,
      resonance_spire: 0,
      orbital_harvester: 0,
    };

    this.stardust = new StardustField(this.width, this.height, 110);
    this.upgradePulses = [];
    this.timeSec = 0;
    this.running = false;
    this.rafId = null;
    this.lastFrameTime = 0;

    this._onResize = this._resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this._resize();
  }

  _resize() {
    this.width = Math.max(320, window.innerWidth);
    this.height = Math.max(240, window.innerHeight);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.stardust.resize(this.width, this.height, 110);
  }

  setTheme(themeId) {
    this.theme = getTheme(themeId);
  }

  syncColonyState(colonyState) {
    if (!colonyState) return;
    this.colonyLevel = Number(colonyState.colony_level) || 1;
    this.maxColonyLevel = Number(colonyState.max_colony_level) || 20;
    const next = {
      weapon_core: 1,
      energy_refinery: 0,
      resonance_spire: 0,
      orbital_harvester: 0,
    };
    if (Array.isArray(colonyState.facilities)) {
      for (const f of colonyState.facilities) {
        if (f && typeof f.facility_id === 'string') {
          next[f.facility_id] = Number(f.level) || 0;
        }
      }
    }
    this.levels = next;
  }

  triggerUpgradePulse(facilityId) {
    const anchors = this._getFacilityAnchors(this.width, this.height);
    const pos = anchors[facilityId] || { x: this.width * 0.5, y: this.height * 0.78 };
    const op = this.theme.canvas.outpost;
    const colorMap = {
      weapon_core: op.weaponGlow,
      energy_refinery: op.refineryGlow,
      resonance_spire: op.spireGlow,
      orbital_harvester: op.orbitalGlow,
    };
    const color = colorMap[facilityId] || this.theme.canvas.primary;
    this.upgradePulses.push({
      x: pos.x,
      y: pos.y,
      color,
      age: 0,
      duration: 1.15,
    });
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrameTime = performance.now();
    this._resize();
    this._loop(this.lastFrameTime);
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
  }

  _loop(now) {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.timeSec += dt;

    this.stardust.update(dt, this.width, this.height);
    for (let i = this.upgradePulses.length - 1; i >= 0; i--) {
      this.upgradePulses[i].age += dt;
      if (this.upgradePulses[i].age >= this.upgradePulses[i].duration) {
        this.upgradePulses.splice(i, 1);
      }
    }

    this._render();
    this.rafId = requestAnimationFrame((ts) => this._loop(ts));
  }

  _getFacilityAnchors(w, h) {
    const horizonY = h * 0.84;
    return {
      energy_refinery: { x: w * 0.20, y: horizonY - 26 },
      weapon_core: { x: w * 0.37, y: horizonY - 38 },
      hub: { x: w * 0.50, y: horizonY - 46 },
      resonance_spire: { x: w * 0.77, y: horizonY - 54 },
      orbital_harvester: { x: w * 0.50, y: h * 0.24 },
    };
  }

  _render() {
    const ctx = this.ctx;
    const tc = this.theme.canvas;
    const op = tc.outpost;
    const w = this.width;
    const h = this.height;
    const horizonY = h * 0.84;
    const colonyRatio = Math.min(1, this.colonyLevel / Math.max(1, this.maxColonyLevel));

    // 1. Deep-space radial sky
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.38, 30, w * 0.5, h * 0.55, Math.max(w, h) * 0.85);
    bgGrad.addColorStop(0, tc.bgCenter);
    bgGrad.addColorStop(0.55, tc.bgMid);
    bgGrad.addColorStop(1, tc.bgEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle drifting nebulae
    const n1x = w * (0.24 + Math.sin(this.timeSec * 0.11) * 0.05);
    const n1y = h * (0.28 + Math.cos(this.timeSec * 0.09) * 0.04);
    const neb1 = ctx.createRadialGradient(n1x, n1y, 10, n1x, n1y, Math.max(w, h) * 0.44);
    neb1.addColorStop(0, tc.nebulaA);
    neb1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, w, h);

    const n2x = w * (0.76 + Math.cos(this.timeSec * 0.1) * 0.05);
    const n2y = h * (0.34 + Math.sin(this.timeSec * 0.12) * 0.04);
    const neb2 = ctx.createRadialGradient(n2x, n2y, 10, n2x, n2y, Math.max(w, h) * 0.42);
    neb2.addColorStop(0, tc.nebulaB);
    neb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, w, h);

    // 2. Stardust
    this.stardust.draw(ctx, tc.starColors, this.timeSec);

    // 3. Distant Ringed Alien Planet & Orbital Harvester Array
    this._drawAlienPlanetAndOrbit(ctx, w, h, op, tc);

    // 4. Atmospheric Horizon Glow (brightens as colony grows)
    const hGlow = ctx.createRadialGradient(
      w * 0.5,
      horizonY,
      20,
      w * 0.5,
      horizonY,
      w * (0.48 + colonyRatio * 0.22)
    );
    hGlow.addColorStop(0, op.horizonGlow);
    hGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hGlow;
    ctx.fillRect(0, horizonY - h * 0.42, w, h * 0.58);

    // 5. Alien Ridge Terrain Silhouette
    this._drawTerrain(ctx, w, h, horizonY, op);

    // 6. Energy Conduits connecting facilities to Central Hub
    const anchors = this._getFacilityAnchors(w, h);
    this._drawEnergyPipelines(ctx, anchors, op);

    // 7. Central Command Dome + 3 Ground Facilities
    this._drawCommandDome(ctx, anchors.hub, op, colonyRatio);
    this._drawEnergyRefinery(ctx, anchors.energy_refinery, op, this.levels.energy_refinery || 0);
    this._drawWeaponCore(ctx, anchors.weapon_core, op, this.levels.weapon_core || 1);
    this._drawResonanceSpire(ctx, anchors.resonance_spire, op, this.levels.resonance_spire || 0);

    // 8. Celebratory upgrade rings
    this._drawUpgradePulses(ctx);
  }

  _drawAlienPlanetAndOrbit(ctx, w, h, op, tc) {
    const px = w * 0.5;
    const py = h * 0.24;
    const planetR = Math.min(w, h) * 0.11;
    const orbLv = this.levels.orbital_harvester || 0;

    ctx.save();
    // Planet sphere
    const pGrad = ctx.createRadialGradient(
      px - planetR * 0.35,
      py - planetR * 0.35,
      planetR * 0.1,
      px,
      py,
      planetR
    );
    pGrad.addColorStop(0, op.planetA);
    pGrad.addColorStop(0.6, op.planetB);
    pGrad.addColorStop(1, 'rgba(4, 6, 18, 0.12)');
    ctx.fillStyle = pGrad;
    ctx.beginPath();
    ctx.arc(px, py, planetR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle planetary ring
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.18);
    ctx.scale(1, 0.28);
    ctx.beginPath();
    ctx.arc(0, 0, planetR * 1.75, 0, Math.PI * 2);
    ctx.strokeStyle = op.hullEdge;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Orbital Harvester ring & satellites
    const orbitRx = Math.min(w * 0.36, 360);
    const orbitRy = Math.min(h * 0.12, 84);
    ctx.beginPath();
    ctx.ellipse(px, py + 12, orbitRx, orbitRy, -0.05, 0, Math.PI * 2);
    ctx.setLineDash(orbLv > 0 ? [8, 8] : [3, 12]);
    ctx.strokeStyle = orbLv > 0 ? op.orbitalGlow : 'rgba(255, 255, 255, 0.14)';
    ctx.globalAlpha = orbLv > 0 ? 0.36 + orbLv * 0.08 : 0.18;
    ctx.lineWidth = orbLv > 0 ? 1.5 : 1;
    ctx.stroke();
    ctx.setLineDash([]);

    if (orbLv > 0) {
      const satCount = orbLv >= 5 ? 3 : orbLv >= 3 ? 2 : 1;
      for (let i = 0; i < satCount; i++) {
        const angle = this.timeSec * (0.42 + orbLv * 0.06) + (i * Math.PI * 2) / satCount;
        const sx = px + Math.cos(angle) * orbitRx;
        const sy = py + 12 + Math.sin(angle) * orbitRy;

        // Subtle sweeping scanner beam from satellite down toward mineral belt
        const scanAlpha = 0.08 + 0.08 * Math.sin(this.timeSec * 3 + i * 2);
        const beamGrad = ctx.createLinearGradient(sx, sy, sx, sy + 140);
        beamGrad.addColorStop(0, op.orbitalGlow);
        beamGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = beamGrad;
        ctx.globalAlpha = scanAlpha;
        ctx.beginPath();
        ctx.moveTo(sx - 2, sy);
        ctx.lineTo(sx + 2, sy);
        ctx.lineTo(sx + 22, sy + 140);
        ctx.lineTo(sx - 22, sy + 140);
        ctx.closePath();
        ctx.fill();

        // Satellite chassis & solar wings
        ctx.save();
        ctx.translate(sx, sy);
        ctx.globalAlpha = 0.92;
        ctx.shadowColor = op.orbitalGlow;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = tc.primary;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(14, 0);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = op.orbitalGlow;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, 8 + Math.sin(this.timeSec * 4 + i) * 1.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  _drawTerrain(ctx, w, h, horizonY, op) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, horizonY + 18);
    ctx.lineTo(w * 0.11, horizonY - 6);
    ctx.lineTo(w * 0.26, horizonY + 8);
    ctx.lineTo(w * 0.42, horizonY - 4);
    ctx.lineTo(w * 0.58, horizonY - 4);
    ctx.lineTo(w * 0.74, horizonY + 10);
    ctx.lineTo(w * 0.89, horizonY - 12);
    ctx.lineTo(w, horizonY + 12);
    ctx.lineTo(w, h);
    ctx.closePath();

    ctx.fillStyle = op.terrain;
    ctx.fill();

    // Glowing alien horizon rim line
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 18);
    ctx.lineTo(w * 0.11, horizonY - 6);
    ctx.lineTo(w * 0.26, horizonY + 8);
    ctx.lineTo(w * 0.42, horizonY - 4);
    ctx.lineTo(w * 0.58, horizonY - 4);
    ctx.lineTo(w * 0.74, horizonY + 10);
    ctx.lineTo(w * 0.89, horizonY - 12);
    ctx.lineTo(w, horizonY + 12);
    ctx.strokeStyle = op.terrainRim;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  _drawEnergyPipelines(ctx, anchors, op) {
    const hub = anchors.hub;
    const links = [
      { from: anchors.energy_refinery, level: this.levels.energy_refinery || 0, color: op.refineryGlow },
      { from: anchors.weapon_core, level: this.levels.weapon_core || 1, color: op.weaponGlow },
      { from: anchors.resonance_spire, level: this.levels.resonance_spire || 0, color: op.spireGlow },
    ];

    ctx.save();
    for (const link of links) {
      const active = link.level > 0;
      const yBase = Math.max(link.from.y, hub.y) + 26;
      ctx.beginPath();
      ctx.moveTo(link.from.x, yBase);
      ctx.lineTo(hub.x, yBase);
      ctx.strokeStyle = active ? link.color : 'rgba(255, 255, 255, 0.1)';
      ctx.globalAlpha = active ? 0.28 + link.level * 0.08 : 0.12;
      ctx.lineWidth = active ? 2.5 : 1.2;
      ctx.stroke();

      // Animated flowing energy pulses along active conduits
      if (active) {
        const pulseCount = Math.min(4, 1 + Math.ceil(link.level / 2));
        for (let i = 0; i < pulseCount; i++) {
          const t = (this.timeSec * (0.28 + link.level * 0.05) + i / pulseCount) % 1;
          const px = link.from.x + (hub.x - link.from.x) * t;
          ctx.beginPath();
          ctx.arc(px, yBase, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = 0.85;
          ctx.shadowColor = link.color;
          ctx.shadowBlur = 12;
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  _drawCommandDome(ctx, pos, op, colonyRatio) {
    const x = pos.x;
    const y = pos.y + 32;
    const r = 46 + colonyRatio * 10;

    ctx.save();
    // Base energy pad glow
    ctx.beginPath();
    ctx.ellipse(x, y + 6, r * 1.45, 10, 0, 0, Math.PI * 2);
    ctx.fillStyle = op.horizonGlow;
    ctx.globalAlpha = 0.45 + colonyRatio * 0.4;
    ctx.fill();

    // Command dome silhouette
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, Math.PI, 0);
    ctx.lineTo(x + r * 1.2, y + 10);
    ctx.lineTo(x - r * 1.2, y + 10);
    ctx.closePath();
    ctx.fillStyle = op.hull;
    ctx.fill();
    ctx.strokeStyle = op.hullEdge;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Glowing viewport band
    const pulse = 0.7 + 0.3 * Math.sin(this.timeSec * 2.2);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.72, Math.PI * 1.15, Math.PI * 1.85);
    ctx.strokeStyle = this.theme.canvas.primary;
    ctx.globalAlpha = (0.45 + colonyRatio * 0.5) * pulse;
    ctx.lineWidth = 3.5;
    ctx.shadowColor = this.theme.canvas.primary;
    ctx.shadowBlur = 14;
    ctx.stroke();

    // Central beacon mast
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y - r - 24 - colonyRatio * 16);
    ctx.strokeStyle = op.hullEdge;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y - r - 24 - colonyRatio * 16, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = this.theme.canvas.primary;
    ctx.shadowBlur = 14;
    ctx.fill();

    ctx.restore();
  }

  _drawWeaponCore(ctx, pos, op, level) {
    const x = pos.x;
    const y = pos.y + 24;
    const intensity = Math.min(1, level / 5);
    const pulse = 0.65 + 0.35 * Math.sin(this.timeSec * (2.6 + level * 0.5));

    ctx.save();
    // Turret base
    ctx.beginPath();
    ctx.moveTo(x - 28, y + 8);
    ctx.lineTo(x - 20, y - 24);
    ctx.lineTo(x + 20, y - 24);
    ctx.lineTo(x + 28, y + 8);
    ctx.closePath();
    ctx.fillStyle = op.hull;
    ctx.fill();
    ctx.strokeStyle = op.weaponGlow;
    ctx.globalAlpha = 0.45 + intensity * 0.5;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Angled cannon barrel
    ctx.save();
    ctx.translate(x, y - 22);
    ctx.rotate(-0.42 + Math.sin(this.timeSec * 0.7) * 0.06);
    ctx.fillStyle = op.hull;
    ctx.strokeStyle = op.weaponGlow;
    ctx.lineWidth = 1.8;
    ctx.fillRect(-6, -34 - level * 3, 12, 34 + level * 3);
    ctx.strokeRect(-6, -34 - level * 3, 12, 34 + level * 3);

    // Charging energy rings along barrel (1 per level!)
    for (let i = 0; i < level; i++) {
      const ry = -10 - i * 7.5;
      ctx.strokeStyle = op.weaponGlow;
      ctx.globalAlpha = (0.55 + 0.45 * pulse);
      ctx.lineWidth = 2.2;
      ctx.shadowColor = op.weaponGlow;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(-10, ry);
      ctx.lineTo(10, ry);
      ctx.stroke();
    }

    // Muzzle plasma core
    ctx.beginPath();
    ctx.arc(0, -36 - level * 3, 3.5 + intensity * 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = op.weaponGlow;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  _drawEnergyRefinery(ctx, pos, op, level) {
    const x = pos.x;
    const y = pos.y + 18;
    const built = level > 0;

    ctx.save();
    if (!built) {
      // Unbuilt blueprint outline
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x - 26, y - 24, 52, 32);
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    const stacks = Math.min(3, 1 + Math.floor((level + 1) / 2));
    const stackW = 14;
    const gap = 8;
    const totalW = stacks * stackW + (stacks - 1) * gap;
    const startX = x - totalW / 2;

    for (let i = 0; i < stacks; i++) {
      const sx = startX + i * (stackW + gap);
      const sh = 26 + level * 7 + (i % 2 === 1 ? 10 : 0);

      ctx.fillStyle = op.hull;
      ctx.strokeStyle = op.refineryGlow;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.6;
      ctx.fillRect(sx, y - sh, stackW, sh + 8);
      ctx.strokeRect(sx, y - sh, stackW, sh + 8);

      // Glowing crystalline core tube inside tower
      const fillH = sh * (0.45 + 0.15 * Math.sin(this.timeSec * 3.1 + i));
      ctx.fillStyle = op.refineryGlow;
      ctx.globalAlpha = 0.45 + level * 0.08;
      ctx.shadowColor = op.refineryGlow;
      ctx.shadowBlur = 14;
      ctx.fillRect(sx + 3.5, y - fillH, stackW - 7, fillH);
    }

    // Floating refined energy motes rising from refinery
    for (let i = 0; i < level + 1; i++) {
      const prog = (this.timeSec * 0.45 + i * 0.23) % 1;
      const mx = x + Math.sin(this.timeSec * 2 + i * 1.7) * 18;
      const my = y - 24 - prog * 54;
      ctx.beginPath();
      ctx.arc(mx, my, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = (1 - prog) * 0.8;
      ctx.shadowColor = op.refineryGlow;
      ctx.shadowBlur = 10;
      ctx.fill();
    }

    ctx.restore();
  }

  _drawResonanceSpire(ctx, pos, op, level) {
    const x = pos.x;
    const y = pos.y + 42;
    const built = level > 0;

    ctx.save();
    if (!built) {
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - 16, y + 6);
      ctx.lineTo(x, y - 36);
      ctx.lineTo(x + 16, y + 6);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    const spireH = 54 + level * 12;
    const apexY = y - spireH;

    // Sleek crystalline needle spire
    ctx.beginPath();
    ctx.moveTo(x - 18, y + 8);
    ctx.lineTo(x, apexY);
    ctx.lineTo(x + 18, y + 8);
    ctx.closePath();
    ctx.fillStyle = op.hull;
    ctx.fill();
    ctx.strokeStyle = op.spireGlow;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Central luminous spine
    ctx.beginPath();
    ctx.moveTo(x, y + 2);
    ctx.lineTo(x, apexY + 6);
    ctx.strokeStyle = op.spireGlow;
    ctx.shadowColor = op.spireGlow;
    ctx.shadowBlur = 16;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Expanding concentric harmonic resonance waves from apex
    const waveCount = Math.min(3, 1 + Math.floor(level / 2));
    for (let i = 0; i < waveCount; i++) {
      const p = (this.timeSec * (0.45 + level * 0.06) + i / waveCount) % 1;
      const r = 8 + p * (36 + level * 10);
      ctx.beginPath();
      ctx.arc(x, apexY, r, 0, Math.PI * 2);
      ctx.strokeStyle = op.spireGlow;
      ctx.globalAlpha = (1 - p) * (0.55 + level * 0.06);
      ctx.lineWidth = 2 * (1 - p * 0.5);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(x, apexY, 4 + level * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.95;
    ctx.fill();

    ctx.restore();
  }

  _drawUpgradePulses(ctx) {
    if (this.upgradePulses.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const pulse of this.upgradePulses) {
      const p = Math.min(1, pulse.age / pulse.duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const r = 18 + eased * 240;
      const alpha = Math.pow(1 - p, 1.4);

      ctx.beginPath();
      ctx.arc(pulse.x, pulse.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = pulse.color;
      ctx.globalAlpha = alpha * 0.9;
      ctx.lineWidth = 5 * (1 - p * 0.6);
      ctx.shadowColor = pulse.color;
      ctx.shadowBlur = 24;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pulse.x, pulse.y, r * 0.65, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = alpha * 0.7;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }
}
