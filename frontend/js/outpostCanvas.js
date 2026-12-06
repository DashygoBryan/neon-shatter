/**
 * Neon Shatter: Outpost (V2.1) — Interactive 2.5D Isometric Hex Alien Colony Base.
 * Renders a fullscreen floating alien hex-grid outpost island with:
 * - Deep-space nebula, ringed planet, stardust, and cruising mining shuttles
 * - 23 extruded 2.5D isometric hexagonal plateaus (19 core + 4 floating islets)
 * - 4 interactive upgradeable facilities that visually evolve from Lv.0 to Lv.5:
 *     * energy_refinery (q=0, r=0) — Center Hex Reactor + surface energy conduits
 *     * weapon_core     (q=-1, r=0) — Left Wing High Plateau Cannon Battery
 *     * resonance_spire (q=1, r=-1) — Right Wing Crystalline Resonance Obelisk
 *     * orbital_harvester (q=0, r=-1) — North Uplink Station + 1~3 orbiting laser satellites
 * - Interactive Starship Launchpad (q=0, r=1) with hovering neon mining ship
 * - 3 Southeast Bio-Planting Reserve hex plots (bio_plot) with hologram greenhouse domes
 * - Exact isometric hex hit-testing, smooth hover lift, overhead tags, upgrade pulses,
 *   and celebratory construction laser + shockwave + sparks VFX on upgrade.
 */

import { StardustField } from './entities.js';
import { DEFAULT_THEME_ID, getTheme } from './themes.js';

const ISO_SQUASH = 0.56;
const SQRT3 = Math.sqrt(3);

const FACILITY_META = Object.freeze({
  energy_refinery: { shortName: '晶能熔炉', defaultMax: 5 },
  weapon_core: { shortName: '武器能源核心', defaultMax: 5 },
  resonance_spire: { shortName: '共振放大塔', defaultMax: 5 },
  orbital_harvester: { shortName: '轨道采集阵列', defaultMax: 5 },
});

/**
 * 23 Isometric Hex Tiles:
 * Core 19 tiles (hex radius 2) + 4 floating peripheral rocky islets.
 */
const HEX_MAP = Object.freeze([
  // Ring 0 — Core Center
  { id: 'energy_refinery', kind: 'facility', facilityId: 'energy_refinery', q: 0, r: 0, elev: 18, thickness: 28, hitH: 108 },

  // Ring 1 — Primary Interactive Structures & Flanking Decks
  { id: 'orbital_harvester', kind: 'facility', facilityId: 'orbital_harvester', q: 0, r: -1, elev: 22, thickness: 30, hitH: 132 },
  { id: 'weapon_core', kind: 'facility', facilityId: 'weapon_core', q: -1, r: 0, elev: 24, thickness: 32, hitH: 104 },
  { id: 'resonance_spire', kind: 'facility', facilityId: 'resonance_spire', q: 1, r: -1, elev: 20, thickness: 28, hitH: 128 },
  { id: 'launchpad', kind: 'launchpad', q: 0, r: 1, elev: 14, thickness: 26, hitH: 88 },
  { id: 'bio_plot_1', kind: 'bio_plot', q: 1, r: 0, elev: 11, thickness: 22, hitH: 52 },
  { id: 'rock_sw_deck', kind: 'terrain', q: -1, r: 1, elev: 13, thickness: 24, crystal: 'primary', seed: 11 },

  // Ring 2 — Southeast Bio-Planting Reserve (2 more plots) + Outer Alien Ridges
  { id: 'bio_plot_2', kind: 'bio_plot', q: 2, r: -1, elev: 11, thickness: 20, hitH: 52 },
  { id: 'bio_plot_3', kind: 'bio_plot', q: 2, r: 0, elev: 9, thickness: 20, hitH: 52 },

  { id: 'rock_n', kind: 'terrain', q: 0, r: -2, elev: 28, thickness: 34, crystal: 'secondary', seed: 2 },
  { id: 'rock_nnw', kind: 'terrain', q: -1, r: -1, elev: 24, thickness: 30, crystal: 'accent', seed: 3 },
  { id: 'rock_nne', kind: 'terrain', q: 1, r: -2, elev: 22, thickness: 28, crystal: null, seed: 4 },
  { id: 'rock_ene', kind: 'terrain', q: 2, r: -2, elev: 15, thickness: 24, crystal: 'primary', seed: 5 },
  { id: 'rock_nw', kind: 'terrain', q: -2, r: 0, elev: 26, thickness: 32, crystal: 'secondary', seed: 6 },
  { id: 'rock_w', kind: 'terrain', q: -2, r: 1, elev: 17, thickness: 26, crystal: 'primary', seed: 7 },
  { id: 'rock_sw', kind: 'terrain', q: -2, r: 2, elev: 9, thickness: 20, crystal: null, seed: 8 },
  { id: 'rock_ssw', kind: 'terrain', q: -1, r: 2, elev: 7, thickness: 18, crystal: 'accent', seed: 9 },
  { id: 'rock_s', kind: 'terrain', q: 0, r: 2, elev: 5, thickness: 16, crystal: null, seed: 10 },
  { id: 'rock_sse', kind: 'terrain', q: 1, r: 1, elev: 8, thickness: 18, crystal: 'primary', seed: 12 },

  // Ring 3 — 4 Floating Peripheral Micro-Islets (gentle vertical bobbing in deep space)
  { id: 'islet_nw', kind: 'islet', q: -2, r: -1, elev: 18, thickness: 16, scale: 0.72, bobPhase: 0.4, crystal: 'accent', seed: 21 },
  { id: 'islet_w', kind: 'islet', q: -3, r: 1, elev: 8, thickness: 14, scale: 0.66, bobPhase: 2.1, crystal: null, seed: 22 },
  { id: 'islet_ne', kind: 'islet', q: 3, r: -2, elev: 14, thickness: 14, scale: 0.68, bobPhase: 3.7, crystal: 'primary', seed: 23 },
  { id: 'islet_se', kind: 'islet', q: 2, r: 1, elev: 4, thickness: 13, scale: 0.64, bobPhase: 5.0, crystal: null, seed: 24 },
]);

function hexToRgb(hex) {
  if (typeof hex !== 'string') return { r: 34, g: 242, b: 255 };
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 34, g: 242, b: 255 };
}

function rgbaStr(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class OutpostCanvas {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.callbacks = callbacks;
    this.theme = getTheme(DEFAULT_THEME_ID);

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = 1;

    this.colonyLevel = 1;
    this.maxColonyLevel = 20;
    this.orbitalBeams = null;
    this.facilityStates = {
      weapon_core: { level: 1, max_level: 5, can_upgrade: false, prerequisites_met: true, upgrade_block_reason: 'INSUFFICIENT_RESOURCES' },
      energy_refinery: { level: 0, max_level: 5, can_upgrade: false, prerequisites_met: true, upgrade_block_reason: 'INSUFFICIENT_RESOURCES' },
      resonance_spire: { level: 0, max_level: 5, can_upgrade: false, prerequisites_met: true, upgrade_block_reason: 'INSUFFICIENT_RESOURCES' },
      orbital_harvester: { level: 0, max_level: 5, can_upgrade: false, prerequisites_met: false, upgrade_block_reason: 'PREREQUISITE_NOT_MET' },
    };
    this.facilityNames = {
      weapon_core: FACILITY_META.weapon_core.shortName,
      energy_refinery: FACILITY_META.energy_refinery.shortName,
      resonance_spire: FACILITY_META.resonance_spire.shortName,
      orbital_harvester: FACILITY_META.orbital_harvester.shortName,
    };

    this.hoveredTileId = null;
    this.selectedFacilityId = null;
    this.inspectorOpen = false;
    this._cameraOffsetX = 0;

    // Smooth per-tile hover lift factor [0..1]
    this._hoverFactors = new Map();
    for (const tile of HEX_MAP) {
      this._hoverFactors.set(tile.id, 0);
    }

    // Cached screen geometry computed each frame for 3-tier hit-testing
    this._interactiveHitBoxes = [];
    this._labelHitBoxes = [];
    this._tileScreenAnchors = new Map();

    // Ambient FX state
    this.stardust = new StardustField(this.width, this.height, 120);
    this.shuttles = this._createAmbientShuttles();
    this.ionParticles = [];
    this.upgradeEffects = [];
    this.constructionSparks = [];

    this.timeSec = 0;
    this.running = false;
    this.rafId = null;
    this.lastFrameTime = 0;

    this._onResize = this._resize.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerLeave = this._handlePointerLeave.bind(this);
    this._onClick = this._handleClick.bind(this);

    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('click', this._onClick);
    this._resize();
  }

  _createAmbientShuttles() {
    return [
      { progress: 0.14, speed: 0.032, yRatio: 0.19, dir: 1, size: 1.0, waveAmp: 12, phase: 0.5 },
      { progress: 0.68, speed: 0.025, yRatio: 0.29, dir: -1, size: 0.78, waveAmp: 9, phase: 2.3 },
      { progress: 0.42, speed: 0.019, yRatio: 0.78, dir: 1, size: 0.68, waveAmp: 7, phase: 4.1 },
    ];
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

    this.stardust.resize(this.width, this.height, 120);
  }

  setTheme(themeId) {
    this.theme = getTheme(themeId);
  }

  setSelectedFacility(facilityId) {
    this.selectedFacilityId = facilityId || null;
  }

  setInspectorOpen(isOpen) {
    this.inspectorOpen = Boolean(isOpen);
  }

  syncColonyState(colonyState, catalog = null) {
    if (catalog && Array.isArray(catalog.facilities)) {
      for (const f of catalog.facilities) {
        if (f && typeof f.id === 'string' && f.name) {
          this.facilityNames[f.id] = f.name;
        }
      }
    }
    if (!colonyState) return;
    this.colonyLevel = Number(colonyState.colony_level) || 1;
    this.maxColonyLevel = Number(colonyState.max_colony_level) || 20;
    const mods = colonyState.computed_modifiers;
    this.orbitalBeams =
      mods && typeof mods.orbital_beams === 'number' && Number.isFinite(mods.orbital_beams)
        ? Math.max(0, Math.floor(mods.orbital_beams))
        : null;

    if (Array.isArray(colonyState.facilities)) {
      for (const f of colonyState.facilities) {
        if (f && typeof f.facility_id === 'string') {
          this.facilityStates[f.facility_id] = {
            level: Number(f.level) || 0,
            max_level: Number(f.max_level) || 5,
            can_upgrade: Boolean(f.can_upgrade),
            prerequisites_met: Boolean(f.prerequisites_met),
            upgrade_block_reason: f.upgrade_block_reason || null,
          };
        }
      }
    }
  }

  /**
   * Celebratory upgrade VFX: vertical construction laser + isometric shockwave rings + sparks!
   */
  triggerUpgradePulse(facilityId) {
    const anchor = this._tileScreenAnchors.get(facilityId) || {
      x: this.width * 0.5,
      y: this.height * 0.52,
      radius: 60,
    };
    const op = this.theme.canvas.outpost;
    const colorMap = {
      weapon_core: op.weaponGlow,
      energy_refinery: op.refineryGlow,
      resonance_spire: op.spireGlow,
      orbital_harvester: op.orbitalGlow,
    };
    const color = colorMap[facilityId] || this.theme.canvas.primary;

    this.upgradeEffects.push({
      facilityId,
      x: anchor.x,
      y: anchor.y,
      color,
      age: 0,
      duration: 1.35,
    });

    // Spawn 42 vibrant construction sparks arcing upward from the upgraded hex
    for (let i = 0; i < 42; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 55 + Math.random() * 195;
      const vy = -110 - Math.random() * 210;
      this.constructionSparks.push({
        x: anchor.x + (Math.random() - 0.5) * 32,
        y: anchor.y - 10 + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * speed,
        vy,
        size: 1.8 + Math.random() * 2.6,
        color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? color : this.theme.canvas.primary,
        age: 0,
        life: 0.7 + Math.random() * 0.75,
      });
    }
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
    this.hoveredTileId = null;
    this.canvas.style.cursor = 'default';
    this.callbacks.onBioPlotHover?.(null);
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('click', this._onClick);
  }

  /* ========================================================================
     Pointer Hit-Testing & Interaction
     ======================================================================== */

  _getCanvasPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  /**
   * 3-Tier Priority Isometric Hit-Testing:
   * - Tier 1 (Highest): Drawn floating label pills & upgrade badges
   * - Tier 2: Exact isometric hex top-face polygons (100% deck accuracy, zero occlusion)
   * - Tier 3: Tight, level-aware protruding 2.5D structure silhouettes in open space
   */
  _hitTest(px, py) {
    // Tier 1: Floating label pills & upgrade badges (reverse draw order)
    for (let i = this._labelHitBoxes.length - 1; i >= 0; i--) {
      const lbl = this._labelHitBoxes[i];
      if (px >= lbl.x && px <= lbl.x + lbl.w && py >= lbl.y && py <= lbl.y + lbl.h) {
        return lbl;
      }
    }

    // Tier 2: Isometric hex top-face polygons (front-to-back)
    for (let i = this._interactiveHitBoxes.length - 1; i >= 0; i--) {
      const box = this._interactiveHitBoxes[i];
      if (pointInPolygon(px, py, box.topPts)) {
        return box;
      }
    }

    // Tier 3: Tight, level-aware upper 2.5D structure silhouettes (only when Tier 1 & 2 miss)
    for (let i = this._interactiveHitBoxes.length - 1; i >= 0; i--) {
      const box = this._interactiveHitBoxes[i];
      if (
        box.structH > 0 &&
        px >= box.cx - box.structHalfW &&
        px <= box.cx + box.structHalfW &&
        py >= box.topY - box.structH &&
        py <= box.topY
      ) {
        return box;
      }
    }

    return null;
  }

  _getStructureHitDims(tile, drawR, scaleFactor) {
    if (tile.kind === 'facility') {
      const lv = this.facilityStates[tile.facilityId]?.level || 0;
      const halfW = drawR * 0.42;
      if (tile.facilityId === 'energy_refinery') {
        const h = lv === 0 ? 26 : 34 + Math.min(3, 1 + Math.floor(lv / 2)) * 13 + lv * 7;
        return { structHalfW: halfW, structH: h * scaleFactor };
      }
      if (tile.facilityId === 'weapon_core') {
        return { structHalfW: halfW, structH: (52 + Math.max(1, lv) * 7) * scaleFactor };
      }
      if (tile.facilityId === 'resonance_spire') {
        const h = lv === 0 ? 44 : 58 + lv * 13;
        return { structHalfW: halfW, structH: h * scaleFactor };
      }
      if (tile.facilityId === 'orbital_harvester') {
        const h = lv === 0 ? 34 : 84 + lv * 5;
        return { structHalfW: lv > 0 ? drawR * 0.46 : halfW, structH: h * scaleFactor };
      }
    }
    if (tile.kind === 'launchpad') {
      return { structHalfW: drawR * 0.46, structH: 34 * scaleFactor };
    }
    if (tile.kind === 'bio_plot') {
      return { structHalfW: drawR * 0.36, structH: 20 * scaleFactor };
    }
    return { structHalfW: 0, structH: 0 };
  }

  _handlePointerMove(e) {
    const pt = this._getCanvasPoint(e);
    const hit = this._hitTest(pt.x, pt.y);
    const nextId = hit ? hit.tile.id : null;
    if (nextId !== this.hoveredTileId) {
      this.hoveredTileId = nextId;
      this.canvas.style.cursor = hit ? 'pointer' : 'default';
      if (hit && hit.tile.kind === 'bio_plot') {
        this.callbacks.onBioPlotHover?.({ x: hit.cx, y: hit.topY - 26 });
      } else {
        this.callbacks.onBioPlotHover?.(null);
      }
    } else if (hit && hit.tile.kind === 'bio_plot') {
      this.callbacks.onBioPlotHover?.({ x: hit.cx, y: hit.topY - 26 });
    }
  }

  _handlePointerLeave() {
    this.hoveredTileId = null;
    this.canvas.style.cursor = 'default';
    this.callbacks.onBioPlotHover?.(null);
  }

  _handleClick(e) {
    const pt = this._getCanvasPoint(e);
    const hit = this._hitTest(pt.x, pt.y);
    if (!hit) {
      this.callbacks.onEmptyClick?.();
      return;
    }

    const tile = hit.tile;
    if (tile.kind === 'facility') {
      this.callbacks.onSelectFacility?.(tile.facilityId);
    } else if (tile.kind === 'launchpad') {
      this.callbacks.onLaunchpadClick?.();
    } else if (tile.kind === 'bio_plot') {
      this.callbacks.onBioPlotClick?.({ x: hit.cx, y: hit.topY - 28 });
    }
  }

  /* ========================================================================
     Frame Update Loop
     ======================================================================== */

  _loop(now) {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.timeSec += dt;

    this._update(dt);
    this._render();
    this.rafId = requestAnimationFrame((ts) => this._loop(ts));
  }

  _update(dt) {
    this.stardust.update(dt, this.width, this.height);

    // Smooth camera pan slightly left on wide screens when right Inspector Card is open
    const targetOffsetX = this.inspectorOpen && this.width >= 1060 ? -Math.min(115, this.width * 0.085) : 0;
    this._cameraOffsetX += (targetOffsetX - this._cameraOffsetX) * Math.min(1, dt * 8);

    // Smooth hover lift interpolation (group bio_plots softly together on hover)
    const hoveredBio = this.hoveredTileId && this.hoveredTileId.startsWith('bio_plot');
    for (const tile of HEX_MAP) {
      const isHovered =
        this.hoveredTileId === tile.id || (hoveredBio && tile.kind === 'bio_plot');
      const cur = this._hoverFactors.get(tile.id) || 0;
      const target = isHovered ? 1 : 0;
      const next = cur + (target - cur) * Math.min(1, dt * 11);
      this._hoverFactors.set(tile.id, Math.abs(next - target) < 0.005 ? target : next);
    }

    // Update cruising ambient mining shuttles
    for (const sh of this.shuttles) {
      sh.progress += sh.speed * dt;
      if (sh.progress > 1.15) sh.progress = -0.15;
    }

    // Spawn subtle launchpad starship ion exhaust particles
    const lpAnchor = this._tileScreenAnchors.get('launchpad');
    if (lpAnchor && Math.random() < dt * 22) {
      this.ionParticles.push({
        x: lpAnchor.x - 16 + (Math.random() - 0.5) * 7,
        y: lpAnchor.y - 10 + (Math.random() - 0.5) * 4,
        vx: -18 - Math.random() * 14,
        vy: 10 + Math.random() * 10,
        size: 1.6 + Math.random() * 1.8,
        age: 0,
        life: 0.45 + Math.random() * 0.35,
      });
    }
    for (let i = this.ionParticles.length - 1; i >= 0; i--) {
      const p = this.ionParticles[i];
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.age >= p.life) this.ionParticles.splice(i, 1);
    }

    // Update upgrade pulses & construction sparks
    for (let i = this.upgradeEffects.length - 1; i >= 0; i--) {
      this.upgradeEffects[i].age += dt;
      if (this.upgradeEffects[i].age >= this.upgradeEffects[i].duration) {
        this.upgradeEffects.splice(i, 1);
      }
    }
    for (let i = this.constructionSparks.length - 1; i >= 0; i--) {
      const sp = this.constructionSparks[i];
      sp.age += dt;
      sp.vy += 320 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.age >= sp.life) this.constructionSparks.splice(i, 1);
    }
  }

  /* ========================================================================
     Layout & Projection Helpers
     ======================================================================== */

  _computeLayout() {
    const w = this.width;
    const h = this.height;

    // Reserve clean visual margins for top HUD (~78px) & bottom dock (~104px)
    const topSafe = w < 720 ? 116 : 82;
    const bottomSafe = w < 720 ? 118 : 106;
    const availW = Math.max(280, w - 48);
    const availH = Math.max(220, h - topSafe - bottomSafe);

    // Core 19-hex island spans ~8.4R horizontally and ~5.5R vertically (including spires)
    const R = Math.max(36, Math.min(72, Math.min(availW / 9.2, availH / 5.75)));
    const originX = w * 0.5 + this._cameraOffsetX;
    const originY = topSafe + availH * 0.545;

    return { R, originX, originY };
  }

  _hexToScreen(q, r, layout) {
    const hx = layout.R * 1.5 * q;
    const hy = layout.R * SQRT3 * (r + q * 0.5);
    return {
      x: layout.originX + hx,
      y: layout.originY + hy * ISO_SQUASH,
      sortKey: hy,
    };
  }

  _getHexVertices(cx, cy, radius) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      pts.push({
        x: cx + radius * Math.cos(a),
        y: cy + radius * Math.sin(a) * ISO_SQUASH,
      });
    }
    return pts;
  }

  /* ========================================================================
     Main Render Pipeline
     ======================================================================== */

  _render() {
    const ctx = this.ctx;
    const tc = this.theme.canvas;
    const op = tc.outpost;
    const w = this.width;
    const h = this.height;
    const colonyRatio = Math.min(1, this.colonyLevel / Math.max(1, this.maxColonyLevel));
    const layout = this._computeLayout();

    // 1. Deep-space background gradient & drifting nebulae
    this._drawDeepSpaceBackdrop(ctx, w, h, tc, op, colonyRatio);

    // 2. Twinkling stardust
    this.stardust.draw(ctx, tc.starColors, this.timeSec);

    // 3. Distant ringed alien planet & horizon planetary arc
    this._drawDistantPlanetAndHorizon(ctx, w, h, tc, op, colonyRatio);

    // 4. Slow cruising background mining shuttles
    this._drawAmbientShuttles(ctx, w, h, tc);

    // 5. Island under-glow aura (brightens with colony level)
    this._drawIslandAura(ctx, layout, tc, op, colonyRatio);

    // 6. Compute projected tile data & depth-sort back-to-front
    const scaleFactor = layout.R / 62;
    const projected = HEX_MAP.map((tile) => {
      const pos = this._hexToScreen(tile.q, tile.r, layout);
      const hoverFactor = this._hoverFactors.get(tile.id) || 0;
      const isSelected =
        tile.kind === 'facility' && this.selectedFacilityId === tile.facilityId;
      const bob =
        tile.kind === 'islet'
          ? Math.sin(this.timeSec * 1.15 + (tile.bobPhase || 0)) * 5 * scaleFactor
          : 0;
      const lift = (hoverFactor * 8 + (isSelected ? 4 : 0)) * scaleFactor;
      const elevPx = tile.elev * scaleFactor + lift - bob;
      const thickPx = tile.thickness * scaleFactor;
      const drawR = layout.R * (tile.scale || 0.945);
      const topY = pos.y - elevPx;
      const topPts = this._getHexVertices(pos.x, topY, drawR);

      return {
        tile,
        cx: pos.x,
        baseY: pos.y,
        topY,
        elevPx,
        thickPx,
        drawR,
        topPts,
        hoverFactor,
        isSelected,
        sortKey: pos.sortKey,
      };
    });

    projected.sort((a, b) => a.sortKey - b.sortKey || a.cx - b.cx);

    // Build lookup map & reset hit-boxes
    const byId = new Map();
    this._interactiveHitBoxes = [];
    this._labelHitBoxes = [];
    this._tileScreenAnchors.clear();
    for (const item of projected) {
      byId.set(item.tile.id, item);
      if (item.tile.kind === 'facility') {
        this._tileScreenAnchors.set(item.tile.facilityId, {
          x: item.cx,
          y: item.topY,
          radius: item.drawR,
        });
      } else if (item.tile.kind === 'launchpad') {
        this._tileScreenAnchors.set('launchpad', {
          x: item.cx,
          y: item.topY,
          radius: item.drawR,
        });
      }
      if (
        item.tile.kind === 'facility' ||
        item.tile.kind === 'launchpad' ||
        item.tile.kind === 'bio_plot'
      ) {
        const dims = this._getStructureHitDims(item.tile, item.drawR, scaleFactor);
        this._interactiveHitBoxes.push({
          tile: item.tile,
          cx: item.cx,
          topY: item.topY,
          radius: item.drawR,
          topPts: item.topPts,
          structHalfW: dims.structHalfW,
          structH: dims.structH,
        });
      }
    }

    // 7. Pass A: Draw extruded 2.5D hex base prisms back-to-front
    for (const item of projected) {
      this._drawHexTileBase(ctx, item, tc, op, scaleFactor);
    }

    // 8. Pass B: Draw glowing surface energy conduits connecting Refinery -> Built Facilities
    this._drawSurfaceConduits(ctx, byId, tc, op, scaleFactor);

    // 9. Pass C: Draw 2.5D buildings, crystals, starship & bio-plots back-to-front
    for (const item of projected) {
      const t = item.tile;
      if (t.kind === 'terrain' || t.kind === 'islet') {
        if (t.crystal) {
          this._drawAlienCrystalCluster(ctx, item, tc, scaleFactor);
        }
      } else if (t.kind === 'bio_plot') {
        this._drawBioPlotStructure(ctx, item, tc, scaleFactor);
      } else if (t.kind === 'facility') {
        if (t.facilityId === 'energy_refinery') {
          this._drawRefineryBuilding(ctx, item, tc, op, scaleFactor);
        } else if (t.facilityId === 'weapon_core') {
          this._drawWeaponCoreBuilding(ctx, item, tc, op, scaleFactor);
        } else if (t.facilityId === 'resonance_spire') {
          this._drawResonanceSpireBuilding(ctx, item, tc, op, scaleFactor);
        } else if (t.facilityId === 'orbital_harvester') {
          this._drawOrbitalStationBuilding(ctx, item, tc, op, scaleFactor);
        }
      } else if (t.kind === 'launchpad') {
        this._drawLaunchpadStarship(ctx, item, tc, op, scaleFactor);
      }
    }

    // 10. Pass D: Orbiting Laser Harvester Satellites above the northern station
    const orbitalTile = byId.get('orbital_harvester');
    if (orbitalTile) {
      this._drawOrbitalSatellites(ctx, orbitalTile, tc, op, scaleFactor);
    }

    // 11. Pass E: Celebratory Upgrade Laser Beams, Isometric Shockwaves & Sparks
    this._drawUpgradeVfx(ctx, scaleFactor);

    // 12. Pass F: Crisp Floating Overhead Building Tags & Upgrade Badges
    this._drawFloatingLabels(ctx, byId, tc, op, scaleFactor);
  }

  /* ========================================================================
     Backdrop, Planet, Shuttles & Island Glow
     ======================================================================== */

  _drawDeepSpaceBackdrop(ctx, w, h, tc) {
    const bgGrad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.44,
      20,
      w * 0.5,
      h * 0.52,
      Math.max(w, h) * 0.85
    );
    bgGrad.addColorStop(0, tc.bgCenter);
    bgGrad.addColorStop(0.55, tc.bgMid);
    bgGrad.addColorStop(1, tc.bgEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Drifting deep-space nebulae
    const n1x = w * (0.20 + Math.sin(this.timeSec * 0.09) * 0.04);
    const n1y = h * (0.26 + Math.cos(this.timeSec * 0.07) * 0.035);
    const neb1 = ctx.createRadialGradient(n1x, n1y, 12, n1x, n1y, Math.max(w, h) * 0.46);
    neb1.addColorStop(0, tc.nebulaA);
    neb1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, w, h);

    const n2x = w * (0.80 + Math.cos(this.timeSec * 0.08) * 0.04);
    const n2y = h * (0.34 + Math.sin(this.timeSec * 0.1) * 0.04);
    const neb2 = ctx.createRadialGradient(n2x, n2y, 12, n2x, n2y, Math.max(w, h) * 0.44);
    neb2.addColorStop(0, tc.nebulaB);
    neb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, w, h);
  }

  _drawDistantPlanetAndHorizon(ctx, w, h, tc, op, colonyRatio) {
    ctx.save();
    // Distant ringed planet in upper-left sky
    const px = w * 0.16;
    const py = h * 0.21;
    const pr = Math.min(w, h) * 0.075;

    const pGrad = ctx.createRadialGradient(
      px - pr * 0.35,
      py - pr * 0.35,
      pr * 0.08,
      px,
      py,
      pr
    );
    pGrad.addColorStop(0, op.planetA);
    pGrad.addColorStop(0.65, op.planetB);
    pGrad.addColorStop(1, 'rgba(4, 6, 18, 0.06)');
    ctx.fillStyle = pGrad;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();

    // Tilted planetary ring
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.24);
    ctx.scale(1, 0.28);
    ctx.beginPath();
    ctx.arc(0, 0, pr * 1.9, 0, Math.PI * 2);
    ctx.strokeStyle = op.hullEdge;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, pr * 1.55, 0, Math.PI * 2);
    ctx.strokeStyle = tc.secondary;
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    // Distant curved planetary horizon glow along lower sky
    const arcR = Math.max(w * 1.25, 1100);
    const arcCy = h * 0.88 + arcR;
    ctx.beginPath();
    ctx.arc(w * 0.5, arcCy, arcR, Math.PI * 1.32, Math.PI * 1.68);
    ctx.strokeStyle = rgbaStr(tc.primary, 0.18 + colonyRatio * 0.16);
    ctx.lineWidth = 2;
    ctx.shadowColor = tc.primary;
    ctx.shadowBlur = 18;
    ctx.stroke();

    // Subtle deep-space grid lines radiating softly beneath horizon
    const hGlow = ctx.createRadialGradient(
      w * 0.5,
      h * 0.88,
      20,
      w * 0.5,
      h * 0.88,
      w * 0.62
    );
    hGlow.addColorStop(0, op.horizonGlow);
    hGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hGlow;
    ctx.fillRect(0, h * 0.45, w, h * 0.55);

    ctx.restore();
  }

  _drawAmbientShuttles(ctx, w, h, tc) {
    ctx.save();
    for (const sh of this.shuttles) {
      const x = sh.dir > 0 ? sh.progress * w : (1 - sh.progress) * w;
      const y = h * sh.yRatio + Math.sin(this.timeSec * 0.9 + sh.phase) * sh.waveAmp;
      const s = sh.size;

      // Ion exhaust trail
      const trailLen = 36 * s;
      const grad = ctx.createLinearGradient(x, y, x - sh.dir * trailLen, y);
      grad.addColorStop(0, rgbaStr(tc.primary, 0.55));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - sh.dir * trailLen, y);
      ctx.stroke();

      // Tiny sleek shuttle silhouette
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = tc.primary;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(x + sh.dir * 6 * s, y);
      ctx.lineTo(x - sh.dir * 4 * s, y - 2.6 * s);
      ctx.lineTo(x - sh.dir * 2.5 * s, y);
      ctx.lineTo(x - sh.dir * 4 * s, y + 2.6 * s);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  _drawIslandAura(ctx, layout, tc, op, colonyRatio) {
    ctx.save();
    const rx = layout.R * 4.9;
    const ry = layout.R * 2.95;
    const cx = layout.originX;
    const cy = layout.originY + layout.R * 0.25;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const aura = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    aura.addColorStop(0, rgbaStr(tc.primary, 0.16 + colonyRatio * 0.12));
    aura.addColorStop(0.55, rgbaStr(tc.secondary, 0.08 + colonyRatio * 0.05));
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle tactical outer holographic ring beneath the floating hex colony
    ctx.beginPath();
    ctx.ellipse(cx, cy + layout.R * 0.18, layout.R * 4.55, layout.R * 2.55, 0, 0, Math.PI * 2);
    ctx.setLineDash([8, 12]);
    ctx.strokeStyle = rgbaStr(tc.primary, 0.14 + colonyRatio * 0.08);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /* ========================================================================
     2.5D Extruded Hex Tile Base Rendering
     ======================================================================== */

  _drawHexTileBase(ctx, item, tc, op, scaleFactor) {
    const { tile, cx, topY, thickPx, drawR, topPts, hoverFactor, isSelected } = item;
    const isFacility = tile.kind === 'facility';
    const isLaunchpad = tile.kind === 'launchpad';
    const isBio = tile.kind === 'bio_plot';
    const isInteractive = isFacility || isLaunchpad || isBio;

    let accentColor = tc.primary;
    let built = false;
    let canUpgrade = false;
    if (isFacility) {
      const fState = this.facilityStates[tile.facilityId] || {};
      built = (fState.level || 0) > 0;
      canUpgrade = Boolean(fState.can_upgrade);
      if (tile.facilityId === 'weapon_core') accentColor = op.weaponGlow;
      else if (tile.facilityId === 'energy_refinery') accentColor = op.refineryGlow;
      else if (tile.facilityId === 'resonance_spire') accentColor = op.spireGlow;
      else if (tile.facilityId === 'orbital_harvester') accentColor = op.orbitalGlow;
    } else if (isLaunchpad) {
      accentColor = tc.primary;
      built = true;
    } else if (isBio) {
      accentColor = '#38efcf';
    }

    ctx.save();

    // Drop shadow under floating islets or hovered tiles
    if (tile.kind === 'islet' || hoverFactor > 0.04) {
      ctx.beginPath();
      ctx.ellipse(
        cx,
        item.baseY + thickPx * 0.72,
        drawR * (0.78 + hoverFactor * 0.08),
        drawR * ISO_SQUASH * (0.72 + hoverFactor * 0.08),
        0,
        0,
        Math.PI * 2
      );
      ctx.fillStyle =
        hoverFactor > 0.04
          ? rgbaStr(accentColor, 0.22 * hoverFactor)
          : 'rgba(0, 0, 0, 0.35)';
      ctx.fill();
    }

    // 3 Visible Extruded Side Faces (Left-Front: 3->2, Center-Front: 2->1, Right-Front: 1->0)
    const drawSideFace = (pA, pB, shadeFill) => {
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.lineTo(pB.x, pB.y + thickPx);
      ctx.lineTo(pA.x, pA.y + thickPx);
      ctx.closePath();
      ctx.fillStyle = shadeFill;
      ctx.fill();
      ctx.strokeStyle = rgbaStr(accentColor, isInteractive ? 0.18 + hoverFactor * 0.34 : 0.09);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    };

    const hullRgb = hexToRgb(op.hull);
    const sideLeft = `rgb(${Math.max(4, hullRgb.r - 4)}, ${Math.max(6, hullRgb.g - 4)}, ${Math.max(12, hullRgb.b + 4)})`;
    const sideCenter = `rgb(${Math.min(255, hullRgb.r + 8)}, ${Math.min(255, hullRgb.g + 10)}, ${Math.min(255, hullRgb.b + 16)})`;
    const sideRight = `rgb(${Math.max(2, hullRgb.r - 8)}, ${Math.max(4, hullRgb.g - 8)}, ${Math.max(8, hullRgb.b - 6)})`;

    drawSideFace(topPts[3], topPts[2], sideLeft);
    drawSideFace(topPts[2], topPts[1], sideCenter);
    drawSideFace(topPts[1], topPts[0], sideRight);

    // Subtle luminous energy strip along the front-center bevel of built/interactive tiles
    if (isInteractive && (built || isLaunchpad || hoverFactor > 0.1)) {
      const stripY = thickPx * 0.42;
      ctx.beginPath();
      ctx.moveTo(topPts[2].x + 4, topPts[2].y + stripY);
      ctx.lineTo(topPts[1].x - 4, topPts[1].y + stripY);
      ctx.strokeStyle = rgbaStr(accentColor, 0.36 + hoverFactor * 0.45);
      ctx.lineWidth = 1.8 * scaleFactor;
      ctx.stroke();
    }

    // Top Hex Face
    ctx.beginPath();
    ctx.moveTo(topPts[0].x, topPts[0].y);
    for (let i = 1; i < 6; i++) {
      ctx.lineTo(topPts[i].x, topPts[i].y);
    }
    ctx.closePath();

    const topGrad = ctx.createLinearGradient(
      cx - drawR,
      topY - drawR * ISO_SQUASH,
      cx + drawR,
      topY + drawR * ISO_SQUASH
    );
    if (isInteractive) {
      topGrad.addColorStop(
        0,
        `rgba(${Math.min(255, hullRgb.r + 22)}, ${Math.min(255, hullRgb.g + 26)}, ${Math.min(255, hullRgb.b + 44)}, 0.96)`
      );
      topGrad.addColorStop(1, op.hull);
    } else {
      topGrad.addColorStop(
        0,
        `rgba(${Math.min(255, hullRgb.r + 9)}, ${Math.min(255, hullRgb.g + 12)}, ${Math.min(255, hullRgb.b + 20)}, 0.94)`
      );
      topGrad.addColorStop(1, op.terrain);
    }
    ctx.fillStyle = topGrad;
    ctx.fill();

    // Subtle colored glow wash on top face for active, hovered, or selected tiles
    if (isInteractive) {
      const glowAlpha =
        (built ? 0.14 : 0.06) + hoverFactor * 0.2 + (isSelected ? 0.16 : 0);
      ctx.fillStyle = rgbaStr(accentColor, glowAlpha);
      ctx.fill();
    }

    // Top hex outline
    const strokeAlpha = isSelected
      ? 0.95
      : hoverFactor > 0.05
      ? 0.48 + hoverFactor * 0.48
      : isLaunchpad
      ? 0.62
      : isFacility && built
      ? 0.46
      : isBio
      ? 0.34
      : 0.16;
    ctx.strokeStyle = isInteractive
      ? rgbaStr(accentColor, strokeAlpha)
      : op.terrainRim;
    ctx.lineWidth = isSelected || hoverFactor > 0.25 ? 2.1 : isInteractive ? 1.35 : 0.95;
    if (isSelected || hoverFactor > 0.3 || canUpgrade) {
      ctx.shadowColor = accentColor;
      ctx.shadowBlur = isSelected ? 18 : 12;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Inner tech bevel ring on interactive decks
    if (isInteractive) {
      const innerPts = this._getHexVertices(cx, topY, drawR * 0.78);
      ctx.beginPath();
      ctx.moveTo(innerPts[0].x, innerPts[0].y);
      for (let i = 1; i < 6; i++) ctx.lineTo(innerPts[i].x, innerPts[i].y);
      ctx.closePath();
      if (isBio || (isFacility && !built)) {
        ctx.setLineDash([4, 5]);
      }
      ctx.strokeStyle = rgbaStr(accentColor, 0.24 + hoverFactor * 0.32);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Pulsing tactical reticle around selected facility
    if (isSelected) {
      const pulse = 1.03 + 0.03 * Math.sin(this.timeSec * 4.5);
      const selPts = this._getHexVertices(cx, topY, drawR * pulse);
      ctx.beginPath();
      ctx.moveTo(selPts[0].x, selPts[0].y);
      for (let i = 1; i < 6; i++) ctx.lineTo(selPts[i].x, selPts[i].y);
      ctx.closePath();
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1.6;
      ctx.shadowColor = accentColor;
      ctx.shadowBlur = 14;
      ctx.stroke();
    }

    ctx.restore();
  }

  /* ========================================================================
     Surface Energy Conduits (Refinery -> Neighbors)
     ======================================================================== */

  _drawSurfaceConduits(ctx, byId, tc, op, scaleFactor) {
    const center = byId.get('energy_refinery');
    if (!center) return;
    const refLv = this.facilityStates.energy_refinery?.level || 0;

    const links = [
      { targetId: 'weapon_core', level: this.facilityStates.weapon_core?.level || 1, color: op.weaponGlow },
      { targetId: 'resonance_spire', level: this.facilityStates.resonance_spire?.level || 0, color: op.spireGlow },
      { targetId: 'orbital_harvester', level: this.facilityStates.orbital_harvester?.level || 0, color: op.orbitalGlow },
      { targetId: 'launchpad', level: 1, color: tc.primary },
    ];

    ctx.save();
    for (const link of links) {
      const target = byId.get(link.targetId);
      if (!target) continue;
      const active = link.level > 0 && (refLv > 0 || link.targetId === 'weapon_core' || link.targetId === 'launchpad');

      ctx.beginPath();
      ctx.moveTo(center.cx, center.topY);
      ctx.lineTo(target.cx, target.topY);
      ctx.strokeStyle = active ? rgbaStr(link.color, 0.34 + Math.min(0.4, refLv * 0.08)) : 'rgba(255,255,255,0.08)';
      ctx.lineWidth = (active ? 2.6 : 1.1) * scaleFactor;
      if (active) {
        ctx.shadowColor = link.color;
        ctx.shadowBlur = 10;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Flowing neon energy packets radiating out from Refinery
      if (active) {
        const packetCount = refLv > 0 ? Math.min(3, 1 + Math.ceil(refLv / 2)) : 1;
        const speed = 0.36 + refLv * 0.06;
        for (let i = 0; i < packetCount; i++) {
          const t = (this.timeSec * speed + i / packetCount) % 1;
          const px = center.cx + (target.cx - center.cx) * t;
          const py = center.topY + (target.topY - center.topY) * t;
          ctx.beginPath();
          ctx.arc(px, py, 2.8 * scaleFactor, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.shadowColor = link.color;
          ctx.shadowBlur = 12;
          ctx.fill();
        }
        ctx.shadowBlur = 0;
      }
    }
    ctx.restore();
  }

  /* ========================================================================
     2.5D Facility Buildings
     ======================================================================== */

  _drawIsoPrism(ctx, cx, baseY, radius, height, topColor, leftColor, rightColor, edgeColor, glowColor = null) {
    const bot = this._getHexVertices(cx, baseY, radius);
    const top = this._getHexVertices(cx, baseY - height, radius);

    const drawQuad = (a1, b1, b2, a2, fill) => {
      ctx.beginPath();
      ctx.moveTo(a1.x, a1.y);
      ctx.lineTo(b1.x, b1.y);
      ctx.lineTo(b2.x, b2.y);
      ctx.lineTo(a2.x, a2.y);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = edgeColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    drawQuad(top[3], top[2], bot[2], bot[3], leftColor);
    drawQuad(top[2], top[1], bot[1], bot[2], topColor);
    drawQuad(top[1], top[0], bot[0], bot[1], rightColor);

    ctx.beginPath();
    ctx.moveTo(top[0].x, top[0].y);
    for (let i = 1; i < 6; i++) ctx.lineTo(top[i].x, top[i].y);
    ctx.closePath();
    ctx.fillStyle = topColor;
    ctx.fill();
    ctx.strokeStyle = edgeColor;
    ctx.lineWidth = 1.25;
    if (glowColor) {
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 12;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  /**
   * 1. Energy Refinery (q=0, r=0) — Center Hex Reactor + Plasma Column
   */
  _drawRefineryBuilding(ctx, item, tc, op, s) {
    const fState = this.facilityStates.energy_refinery || { level: 0 };
    const level = fState.level || 0;
    const { cx, topY } = item;
    const glow = op.refineryGlow;
    const pulse = 0.72 + 0.28 * Math.sin(this.timeSec * (2.5 + level * 0.4));

    ctx.save();
    if (level === 0) {
      // Lv.0: Glowing dashed holographic blueprint foundation + corner pylons
      const holoR = 26 * s;
      const botPts = this._getHexVertices(cx, topY - 2 * s, holoR);
      const topPts = this._getHexVertices(cx, topY - 26 * s, holoR * 0.72);

      ctx.strokeStyle = rgbaStr(glow, 0.52 * pulse);
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(botPts[i].x, botPts[i].y);
        ctx.lineTo(topPts[i].x, topPts[i].y);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(topPts[0].x, topPts[0].y);
      for (let i = 1; i < 6; i++) ctx.lineTo(topPts[i].x, topPts[i].y);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // Faint floating wireframe energy core
      ctx.beginPath();
      ctx.arc(cx, topY - 18 * s + Math.sin(this.timeSec * 2.4) * 3 * s, 6 * s, 0, Math.PI * 2);
      ctx.fillStyle = rgbaStr(glow, 0.35 * pulse);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Lv.1~5: Multi-tiered 2.5D Hex Reactor
    const tiers = Math.min(3, 1 + Math.floor(level / 2));
    let curY = topY - 2 * s;
    for (let t = 0; t < tiers; t++) {
      const r = (30 - t * 6.5) * s;
      const h = (16 + level * 2.2 - t * 2) * s;
      this._drawIsoPrism(
        ctx,
        cx,
        curY,
        r,
        h,
        '#152348',
        '#0c1532',
        '#091026',
        rgbaStr(glow, 0.65 + t * 0.1),
        glow
      );
      // Horizontal luminous reactor intake vents on front face
      ctx.strokeStyle = rgbaStr(glow, 0.75 * pulse);
      ctx.lineWidth = 2.2 * s;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.35, curY - h * 0.45);
      ctx.lineTo(cx + r * 0.35, curY - h * 0.45);
      ctx.stroke();
      curY -= h;
    }

    // Central incandescent plasma column rising out of reactor top
    const colH = (26 + level * 9) * s;
    const colW = (7 + level * 1.1) * s;
    const beamGrad = ctx.createLinearGradient(cx, curY, cx, curY - colH);
    beamGrad.addColorStop(0, '#ffffff');
    beamGrad.addColorStop(0.35, glow);
    beamGrad.addColorStop(1, rgbaStr(glow, 0.12));

    ctx.fillStyle = beamGrad;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 20;
    ctx.fillRect(cx - colW * 0.5, curY - colH, colW, colH);
    ctx.shadowBlur = 0;

    // Bright reactor core orb at top
    ctx.beginPath();
    ctx.arc(cx, curY - colH * 0.55, (5.5 + level * 0.8) * s, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;

    // Floating isometric energy containment rings at Lv.2+
    const ringCount = level >= 4 ? 2 : level >= 2 ? 1 : 0;
    for (let i = 0; i < ringCount; i++) {
      const ry = curY - colH * (0.35 + i * 0.35) + Math.sin(this.timeSec * 2.8 + i * 2) * 3 * s;
      const rr = (17 + level * 1.6 - i * 3) * s;
      ctx.beginPath();
      ctx.ellipse(cx, ry, rr, rr * ISO_SQUASH, 0, 0, Math.PI * 2);
      ctx.strokeStyle = rgbaStr(glow, 0.78);
      ctx.lineWidth = 2 * s;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 12;
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // Rising refined energy motes
    for (let i = 0; i < level + 2; i++) {
      const prog = (this.timeSec * 0.55 + i / (level + 2)) % 1;
      const mx = cx + Math.sin(this.timeSec * 2.5 + i * 1.9) * 14 * s;
      const my = curY - prog * (colH + 22 * s);
      ctx.beginPath();
      ctx.arc(mx, my, 2.2 * s, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = (1 - prog) * 0.9;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 8;
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 2. Weapon Core (q=-1, r=0) — Left Wing High Plateau Turret Battery
   */
  _drawWeaponCoreBuilding(ctx, item, tc, op, s) {
    const fState = this.facilityStates.weapon_core || { level: 1 };
    const level = Math.max(1, fState.level || 1);
    const { cx, topY } = item;
    const glow = op.weaponGlow;
    const pulse = 0.7 + 0.3 * Math.sin(this.timeSec * (2.6 + level * 0.5));

    ctx.save();
    // Armored hexagonal turret base plinth
    const baseH = (16 + level * 2.5) * s;
    this._drawIsoPrism(
      ctx,
      cx,
      topY - 2 * s,
      27 * s,
      baseH,
      '#1a1c3f',
      '#10132e',
      '#0b0d22',
      rgbaStr(glow, 0.68),
      glow
    );

    // Turret swivel head
    const headY = topY - 2 * s - baseH - 6 * s;
    this._drawIsoPrism(
      ctx,
      cx,
      headY + 6 * s,
      17 * s,
      13 * s,
      '#24204d',
      '#151334',
      '#100e28',
      rgbaStr(glow, 0.85),
      glow
    );

    // Slowly sweeping cannon assembly
    const sweepAngle = -0.58 + Math.sin(this.timeSec * 0.62) * 0.22;
    const barrelLen = (34 + level * 6.5) * s;

    ctx.save();
    ctx.translate(cx, headY - 4 * s);
    ctx.rotate(sweepAngle);

    if (level === 1) {
      // Lv.1: Single pulse cannon
      ctx.fillStyle = op.hull;
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-5 * s, -barrelLen, 10 * s, barrelLen);
      ctx.strokeRect(-5 * s, -barrelLen, 10 * s, barrelLen);

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.moveTo(0, -6 * s);
      ctx.lineTo(0, -barrelLen + 4 * s);
      ctx.stroke();
    } else {
      // Lv.2~5: Twin-linked or Heavy Floating-Ring Railgun Cannon
      const spread = (level >= 4 ? 8.5 : 6.5) * s;
      const bw = (level >= 4 ? 6.5 : 5.5) * s;
      for (const side of [-1, 1]) {
        ctx.fillStyle = op.hull;
        ctx.strokeStyle = glow;
        ctx.lineWidth = 1.5;
        ctx.fillRect(side * spread - bw * 0.5, -barrelLen, bw, barrelLen);
        ctx.strokeRect(side * spread - bw * 0.5, -barrelLen, bw, barrelLen);
      }

      // Central luminous rail beam between barrels
      ctx.strokeStyle = rgbaStr(glow, 0.9 * pulse);
      ctx.lineWidth = (2.2 + level * 0.4) * s;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, -4 * s);
      ctx.lineTo(0, -barrelLen - 4 * s);
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Floating magnetic accelerator energy rings along barrel (Lv.3~5)
      const rings = Math.min(3, level - 1);
      for (let i = 0; i < rings; i++) {
        const ry = -12 * s - i * ((barrelLen - 16 * s) / Math.max(1, rings));
        const rw = (13 + (level >= 4 ? 3 : 0)) * s;
        ctx.beginPath();
        ctx.ellipse(0, ry, rw, 3.6 * s, 0, 0, Math.PI * 2);
        ctx.strokeStyle = i === rings - 1 ? '#ffffff' : glow;
        ctx.lineWidth = 2 * s;
        ctx.shadowColor = glow;
        ctx.shadowBlur = 12;
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    }

    // Muzzle glowing plasma orb
    ctx.beginPath();
    ctx.arc(0, -barrelLen - 3 * s, (3.4 + level * 0.7) * s, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  /**
   * 3. Resonance Spire (q=1, r=-1) — Right Wing Crystalline Spire + Isometric Resonance Rings
   */
  _drawResonanceSpireBuilding(ctx, item, tc, op, s) {
    const fState = this.facilityStates.resonance_spire || { level: 0 };
    const level = fState.level || 0;
    const { cx, topY } = item;
    const glow = op.spireGlow;
    const pulse = 0.72 + 0.28 * Math.sin(this.timeSec * 3.0);

    ctx.save();
    if (level === 0) {
      // Lv.0: Holographic wireframe spire blueprint
      const apexY = topY - 46 * s;
      const basePts = this._getHexVertices(cx, topY - 2 * s, 20 * s);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = rgbaStr(glow, 0.5 * pulse);
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 6; i += 2) {
        ctx.beginPath();
        ctx.moveTo(basePts[i].x, basePts[i].y);
        ctx.lineTo(cx, apexY);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.ellipse(cx, topY - 2 * s, 20 * s, 20 * s * ISO_SQUASH, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    // Pedestal base
    this._drawIsoPrism(
      ctx,
      cx,
      topY - 2 * s,
      24 * s,
      12 * s,
      '#181c44',
      '#101230',
      '#0a0c22',
      rgbaStr(glow, 0.7),
      glow
    );

    const baseY = topY - 12 * s;
    const spireH = (50 + level * 14) * s;
    const apexY = baseY - spireH;
    const halfW = (14 + level * 1.4) * s;

    // 2.5D Faceted Crystal Obelisk (left lit facet + right dark facet)
    ctx.beginPath();
    ctx.moveTo(cx - halfW, baseY);
    ctx.lineTo(cx, apexY);
    ctx.lineTo(cx, baseY + halfW * 0.45);
    ctx.closePath();
    ctx.fillStyle = rgbaStr(glow, 0.36 + level * 0.05);
    ctx.fill();
    ctx.strokeStyle = glow;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + halfW, baseY);
    ctx.lineTo(cx, apexY);
    ctx.lineTo(cx, baseY + halfW * 0.45);
    ctx.closePath();
    ctx.fillStyle = '#15193d';
    ctx.fill();
    ctx.strokeStyle = rgbaStr(glow, 0.75);
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Central luminous energy spine
    ctx.beginPath();
    ctx.moveTo(cx, baseY + 2 * s);
    ctx.lineTo(cx, apexY + 6 * s);
    ctx.strokeStyle = '#ffffff';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;
    ctx.lineWidth = (2.2 + level * 0.3) * s;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Floating orbiting crystal shards around spire at Lv.3+
    if (level >= 3) {
      const shardCount = level >= 5 ? 3 : 2;
      for (let i = 0; i < shardCount; i++) {
        const ang = this.timeSec * 1.4 + (i * Math.PI * 2) / shardCount;
        const sx = cx + Math.cos(ang) * 24 * s;
        const sy = apexY + spireH * 0.42 + Math.sin(ang) * 10 * s;
        ctx.fillStyle = glow;
        ctx.shadowColor = glow;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 8 * s);
        ctx.lineTo(sx + 4 * s, sy);
        ctx.lineTo(sx, sy + 7 * s);
        ctx.lineTo(sx - 4 * s, sy);
        ctx.closePath();
        ctx.fill();
      }
      ctx.shadowBlur = 0;
    }

    // Expanding isometric elliptical neon resonance rings rising into the night sky!
    const waveCount = Math.min(3, 1 + Math.floor(level / 2));
    for (let i = 0; i < waveCount; i++) {
      const prog = (this.timeSec * (0.42 + level * 0.06) + i / waveCount) % 1;
      const rx = (10 + prog * (44 + level * 9)) * s;
      const ry = rx * ISO_SQUASH;
      const wy = apexY - prog * 28 * s;

      ctx.beginPath();
      ctx.ellipse(cx, wy, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = glow;
      ctx.globalAlpha = (1 - prog) * (0.72 + level * 0.05);
      ctx.lineWidth = (2.4 * (1 - prog * 0.5)) * s;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 14;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    // Radiant apex crystal core
    ctx.beginPath();
    ctx.arc(cx, apexY, (4.2 + level * 0.55) * s, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.restore();
  }

  /**
   * 4. Orbital Harvester Station (q=0, r=-1) — North Uplink Station
   */
  _drawOrbitalStationBuilding(ctx, item, tc, op, s) {
    const fState = this.facilityStates.orbital_harvester || {
      level: 0,
      prerequisites_met: false,
    };
    const level = fState.level || 0;
    const unlocked = Boolean(fState.prerequisites_met) || level > 0;
    const { cx, topY } = item;
    const glow = op.orbitalGlow;

    ctx.save();
    if (level === 0) {
      // Locked or unbuilt holographic uplink base
      const color = unlocked ? glow : '#ffaa2b';
      const alpha = unlocked ? 0.55 : 0.36;
      ctx.beginPath();
      ctx.ellipse(cx, topY - 4 * s, 22 * s, 22 * s * ISO_SQUASH, 0, 0, Math.PI * 2);
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = rgbaStr(color, alpha);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);

      if (!unlocked) {
        // Holographic lock emblem above locked pad
        const ly = topY - 24 * s + Math.sin(this.timeSec * 2) * 2.5 * s;
        ctx.strokeStyle = rgbaStr('#ffd580', 0.8);
        ctx.fillStyle = rgbaStr('#ffaa2b', 0.22);
        ctx.lineWidth = 1.8 * s;
        roundRectPath(ctx, cx - 8 * s, ly, 16 * s, 13 * s, 3 * s);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, ly, 5.2 * s, Math.PI, 0);
        ctx.stroke();
      } else {
        // Unlocked ready-to-build beacon hologram
        ctx.beginPath();
        ctx.moveTo(cx, topY - 6 * s);
        ctx.lineTo(cx, topY - 42 * s);
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = rgbaStr(glow, 0.58);
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
      return;
    }

    // Lv.1~5: Ground Hexagonal Uplink Laser Beacon
    this._drawIsoPrism(
      ctx,
      cx,
      topY - 2 * s,
      26 * s,
      15 * s,
      '#1a2444',
      '#111830',
      '#0b1022',
      rgbaStr(glow, 0.78),
      glow
    );

    // Concentric uplink dish emitter
    const dishY = topY - 17 * s;
    ctx.beginPath();
    ctx.ellipse(cx, dishY, 16 * s, 16 * s * ISO_SQUASH, 0, 0, Math.PI * 2);
    ctx.strokeStyle = glow;
    ctx.lineWidth = 2 * s;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Vertical skyward telemetry laser beam connecting ground beacon to orbital ring
    const orbitY = dishY - (56 + level * 4) * s;
    const beamGrad = ctx.createLinearGradient(cx, dishY, cx, orbitY - 12 * s);
    beamGrad.addColorStop(0, rgbaStr('#ffffff', 0.9));
    beamGrad.addColorStop(0.35, rgbaStr(glow, 0.65));
    beamGrad.addColorStop(1, rgbaStr(glow, 0.05));
    ctx.fillStyle = beamGrad;
    ctx.fillRect(cx - (2.2 + level * 0.35) * s, orbitY - 12 * s, (4.4 + level * 0.7) * s, dishY - (orbitY - 12 * s));

    // Emitter core sphere
    ctx.beginPath();
    ctx.arc(cx, dishY - 3 * s, 5 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.restore();
  }

  /**
   * Orbiting 3D Laser Harvester Satellites (1~3 based on level) + periodic downward scan beams
   */
  _drawOrbitalSatellites(ctx, orbitalTile, tc, op, s) {
    const fState = this.facilityStates.orbital_harvester || { level: 0 };
    const level = fState.level || 0;
    if (level <= 0) return;

    const { cx, topY } = orbitalTile;
    const glow = op.orbitalGlow;
    const orbitY = topY - (74 + level * 4) * s;
    const rx = (54 + level * 5) * s;
    const ry = rx * 0.38;

    ctx.save();
    // Low-orbit trajectory ellipse
    ctx.beginPath();
    ctx.ellipse(cx, orbitY, rx, ry, -0.06, 0, Math.PI * 2);
    ctx.setLineDash([6, 7]);
    ctx.strokeStyle = rgbaStr(glow, 0.42 + level * 0.07);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);

    const fallbackSatCount = level >= 5 ? 3 : level >= 3 ? 2 : 1;
    const satCount =
      this.orbitalBeams !== null && this.orbitalBeams > 0
        ? this.orbitalBeams
        : fallbackSatCount;
    for (let i = 0; i < satCount; i++) {
      const ang = this.timeSec * (0.72 + level * 0.1) + (i * Math.PI * 2) / satCount;
      const sx = cx + Math.cos(ang) * rx;
      const sy = orbitY + Math.sin(ang) * ry;

      // Occasional brief downward scanning laser beam
      const scanWave = Math.sin(this.timeSec * 2.1 + i * 2.4);
      if (scanWave > 0.58) {
        const beamAlpha = ((scanWave - 0.58) / 0.42) * 0.55;
        const beamLen = 68 * s;
        const bGrad = ctx.createLinearGradient(sx, sy, sx, sy + beamLen);
        bGrad.addColorStop(0, rgbaStr(glow, beamAlpha));
        bGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = bGrad;
        ctx.beginPath();
        ctx.moveTo(sx - 1.5 * s, sy + 2 * s);
        ctx.lineTo(sx + 1.5 * s, sy + 2 * s);
        ctx.lineTo(sx + 13 * s, sy + beamLen);
        ctx.lineTo(sx - 13 * s, sy + beamLen);
        ctx.closePath();
        ctx.fill();
      }

      // 2.5D Satellite body + twin solar wings
      ctx.save();
      ctx.translate(sx, sy);
      ctx.shadowColor = glow;
      ctx.shadowBlur = 14;

      // Solar wings
      ctx.fillStyle = rgbaStr(tc.primary, 0.85);
      ctx.fillRect(-15 * s, -2.2 * s, 9 * s, 4.4 * s);
      ctx.fillRect(6 * s, -2.2 * s, 9 * s, 4.4 * s);

      // Central diamond chassis
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, -5 * s);
      ctx.lineTo(5 * s, 0);
      ctx.lineTo(0, 5 * s);
      ctx.lineTo(-5 * s, 0);
      ctx.closePath();
      ctx.fill();

      // Pulse ring around satellite
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, (7.5 + Math.sin(this.timeSec * 5 + i) * 1.4) * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * 5. Starship Launchpad (q=0, r=1) — Glowing Hex Pad + Hovering Neon Mining Starship
   */
  _drawLaunchpadStarship(ctx, item, tc, op, s) {
    const { cx, topY, hoverFactor } = item;
    const primary = tc.primary;
    const secondary = tc.secondary;
    const hoverBob = Math.sin(this.timeSec * 2.4) * 3.5 * s + hoverFactor * 5 * s;

    ctx.save();
    // Glowing octagonal/hex runway markings on pad
    ctx.beginPath();
    ctx.ellipse(cx, topY - 1 * s, 30 * s, 30 * s * ISO_SQUASH, 0, 0, Math.PI * 2);
    ctx.strokeStyle = rgbaStr(primary, 0.58 + hoverFactor * 0.35);
    ctx.lineWidth = 2 * s;
    ctx.shadowColor = primary;
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 4 Corner landing guide beacon dots
    const padPts = this._getHexVertices(cx, topY - 1 * s, 36 * s);
    const beaconPulse = 0.55 + 0.45 * Math.sin(this.timeSec * 4.2);
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(padPts[i].x, padPts[i].y, 2.3 * s, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? primary : secondary;
      ctx.globalAlpha = beaconPulse;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Ship shadow on pad
    ctx.beginPath();
    ctx.ellipse(cx, topY + 2 * s, 21 * s, 10 * s, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.fill();

    // Ion exhaust particles behind ship
    for (const p of this.ionParticles) {
      const alpha = (1 - p.age / p.life) * 0.85;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * s, 0, Math.PI * 2);
      ctx.fillStyle = rgbaStr(primary, alpha);
      ctx.shadowColor = primary;
      ctx.shadowBlur = 8;
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // Sleek Isometric Neon Mining Starship (pointed NE-E along launch vector)
    const sy = topY - 15 * s - hoverBob;
    ctx.save();
    ctx.translate(cx, sy);

    // Thruster glow plume
    const plumeGrad = ctx.createRadialGradient(-18 * s, 6 * s, 1, -22 * s, 8 * s, 16 * s);
    plumeGrad.addColorStop(0, '#ffffff');
    plumeGrad.addColorStop(0.45, rgbaStr(primary, 0.85));
    plumeGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = plumeGrad;
    ctx.beginPath();
    ctx.arc(-20 * s, 7 * s, (10 + Math.sin(this.timeSec * 14) * 2) * s, 0, Math.PI * 2);
    ctx.fill();

    // Lower delta wing
    ctx.beginPath();
    ctx.moveTo(26 * s, -8 * s); // nose
    ctx.lineTo(-10 * s, 13 * s); // lower wingtip
    ctx.lineTo(-18 * s, 4 * s); // tail
    ctx.closePath();
    ctx.fillStyle = '#121b3b';
    ctx.strokeStyle = rgbaStr(primary, 0.8);
    ctx.lineWidth = 1.4;
    ctx.fill();
    ctx.stroke();

    // Upper delta wing
    ctx.beginPath();
    ctx.moveTo(26 * s, -8 * s); // nose
    ctx.lineTo(-18 * s, 4 * s); // tail
    ctx.lineTo(-22 * s, -9 * s); // upper wingtip
    ctx.closePath();
    ctx.fillStyle = '#1d2a58';
    ctx.strokeStyle = primary;
    ctx.lineWidth = 1.5;
    ctx.shadowColor = primary;
    ctx.shadowBlur = hoverFactor > 0.2 ? 16 : 8;
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Fuselage spine & glowing neon stripe
    ctx.beginPath();
    ctx.moveTo(24 * s, -7.5 * s);
    ctx.lineTo(-15 * s, 3 * s);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2 * s;
    ctx.stroke();

    // Glowing cockpit canopy
    ctx.beginPath();
    ctx.ellipse(5 * s, -3.5 * s, 7.5 * s, 3.3 * s, -0.28, 0, Math.PI * 2);
    ctx.fillStyle = secondary;
    ctx.shadowColor = secondary;
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  /**
   * 6. Southeast Bio-Planting Reserve Plots (3 hex tiles: bio_plot_1..3)
   */
  _drawBioPlotStructure(ctx, item, tc, s) {
    const { cx, topY, drawR, hoverFactor } = item;
    const bioColor = '#38efcf';
    const pulse = 0.65 + 0.35 * Math.sin(this.timeSec * 2.1 + item.tile.q);

    ctx.save();
    // Soft holographic agricultural grid inside hex
    const gridR = drawR * 0.56;
    ctx.strokeStyle = rgbaStr(bioColor, 0.22 + hoverFactor * 0.34);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (let i = -1; i <= 1; i++) {
      const off = i * 9 * s;
      ctx.beginPath();
      ctx.moveTo(cx - gridR * 0.72, topY + off * ISO_SQUASH);
      ctx.lineTo(cx + gridR * 0.72, topY + off * ISO_SQUASH);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Translucent holographic geodesic greenhouse dome silhouette
    const domeR = 17 * s;
    const domeGrad = ctx.createRadialGradient(
      cx - 4 * s,
      topY - 9 * s,
      2 * s,
      cx,
      topY - 3 * s,
      domeR
    );
    domeGrad.addColorStop(0, rgbaStr(bioColor, 0.24 + hoverFactor * 0.2));
    domeGrad.addColorStop(1, rgbaStr(bioColor, 0.04));

    ctx.beginPath();
    ctx.arc(cx, topY - 2 * s, domeR, Math.PI, 0);
    ctx.ellipse(cx, topY - 2 * s, domeR, domeR * ISO_SQUASH * 0.72, 0, 0, Math.PI);
    ctx.fillStyle = domeGrad;
    ctx.fill();
    ctx.strokeStyle = rgbaStr(bioColor, (0.45 + hoverFactor * 0.42) * pulse);
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Glowing alien sprout hologram inside the dome
    const sproutY = topY - 4 * s;
    ctx.strokeStyle = rgbaStr('#7dffbf', 0.72 + hoverFactor * 0.25);
    ctx.lineWidth = 1.7 * s;
    ctx.shadowColor = bioColor;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(cx, sproutY);
    ctx.quadraticCurveTo(cx - 1 * s, sproutY - 8 * s, cx, sproutY - 12 * s);
    ctx.stroke();

    // Twin glowing hologram leaves
    ctx.beginPath();
    ctx.moveTo(cx, sproutY - 8 * s);
    ctx.quadraticCurveTo(cx - 7 * s, sproutY - 13 * s, cx - 8 * s, sproutY - 7 * s);
    ctx.moveTo(cx, sproutY - 9 * s);
    ctx.quadraticCurveTo(cx + 7 * s, sproutY - 14 * s, cx + 8 * s, sproutY - 8 * s);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 7. Alien Glowing Mineral Crystal Clusters on Outer Basalt Terraces
   */
  _drawAlienCrystalCluster(ctx, item, tc, s) {
    const { cx, topY, tile } = item;
    const color =
      tile.crystal === 'secondary'
        ? tc.secondary
        : tile.crystal === 'accent'
        ? tc.accent
        : tc.primary;
    const seed = tile.seed || 1;
    const shimmer = 0.55 + 0.45 * Math.sin(this.timeSec * 1.8 + seed);

    ctx.save();
    const shards = [
      { ox: -7 * s, oy: 2 * s, h: (14 + (seed % 4) * 3) * s, w: 4.5 * s, tilt: -0.22 },
      { ox: 2 * s, oy: 0, h: (20 + (seed % 3) * 4) * s, w: 5.5 * s, tilt: 0.08 },
      { ox: 10 * s, oy: 3 * s, h: (12 + (seed % 5) * 2) * s, w: 4 * s, tilt: 0.28 },
    ];

    for (const sh of shards) {
      ctx.save();
      ctx.translate(cx + sh.ox, topY + sh.oy);
      ctx.rotate(sh.tilt);
      ctx.beginPath();
      ctx.moveTo(-sh.w, 0);
      ctx.lineTo(0, -sh.h);
      ctx.lineTo(sh.w, 0);
      ctx.lineTo(0, sh.w * 0.55);
      ctx.closePath();
      ctx.fillStyle = rgbaStr(color, 0.24 + shimmer * 0.16);
      ctx.fill();
      ctx.strokeStyle = rgbaStr(color, 0.65 + shimmer * 0.25);
      ctx.lineWidth = 1.1;
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /* ========================================================================
     Celebratory Upgrade VFX (Vertical Laser + Isometric Shockwave + Sparks)
     ======================================================================== */

  _drawUpgradeVfx(ctx, s) {
    if (this.upgradeEffects.length === 0 && this.constructionSparks.length === 0) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const fx of this.upgradeEffects) {
      const p = Math.min(1, fx.age / fx.duration);
      const eased = 1 - Math.pow(1 - p, 3);

      // 1. Vertical construction laser column flashing down from space
      if (p < 0.55) {
        const beamPhase = 1 - p / 0.55;
        const beamW = (28 * beamPhase + 4) * s;
        const grad = ctx.createLinearGradient(fx.x, 0, fx.x, fx.y + 12 * s);
        grad.addColorStop(0, rgbaStr(fx.color, 0.12 * beamPhase));
        grad.addColorStop(0.7, rgbaStr(fx.color, 0.85 * beamPhase));
        grad.addColorStop(1, rgbaStr('#ffffff', 0.95 * beamPhase));
        ctx.fillStyle = grad;
        ctx.fillRect(fx.x - beamW * 0.5, 0, beamW, fx.y + 8 * s);

        // Bright white inner core laser
        ctx.fillStyle = rgbaStr('#ffffff', 0.9 * beamPhase);
        ctx.fillRect(fx.x - beamW * 0.16, 0, beamW * 0.32, fx.y + 4 * s);
      }

      // 2. Expanding isometric elliptical shockwave rings across hex island
      const r1 = (24 + eased * 240) * s;
      const alpha = Math.pow(1 - p, 1.35);
      ctx.beginPath();
      ctx.ellipse(fx.x, fx.y, r1, r1 * ISO_SQUASH, 0, 0, Math.PI * 2);
      ctx.strokeStyle = fx.color;
      ctx.globalAlpha = alpha * 0.92;
      ctx.lineWidth = (5.2 * (1 - p * 0.55)) * s;
      ctx.shadowColor = fx.color;
      ctx.shadowBlur = 22;
      ctx.stroke();

      const r2 = r1 * 0.64;
      ctx.beginPath();
      ctx.ellipse(fx.x, fx.y, r2, r2 * ISO_SQUASH, 0, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = alpha * 0.72;
      ctx.lineWidth = 2.2 * s;
      ctx.stroke();
    }

    // 3. Flying construction sparks
    for (const sp of this.constructionSparks) {
      const alpha = Math.max(0, 1 - sp.age / sp.life);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * s, 0, Math.PI * 2);
      ctx.fillStyle = sp.color;
      ctx.globalAlpha = alpha;
      ctx.shadowColor = sp.color;
      ctx.shadowBlur = 10;
      ctx.fill();
    }

    ctx.restore();
  }

  /* ========================================================================
     Floating Canvas Labels & Upgradeable Badges
     ======================================================================== */

  _drawFloatingLabels(ctx, byId, tc, op, s) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const compact = s < 0.78;
    const fontScale = Math.min(1.08, Math.max(0.72, s));
    const labelFont = `700 ${Math.max(8, Math.round(11.5 * fontScale))}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    const badgeFont = `800 ${Math.max(8, Math.round(10 * fontScale))}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    const padX = Math.max(5, Math.round(9 * fontScale));
    const pillH = Math.max(16, Math.round(21 * fontScale));
    const badgeH = Math.max(14, Math.round(18 * fontScale));
    const badgeGap = pillH * 0.5 + badgeH * 0.5 + 3;

    // 1. Facility floating tags (spaced horizontally & vertically to avoid overlap at all viewports)
    const facConfigs = {
      energy_refinery: {
        color: op.refineryGlow,
        getX: (item) => item.cx,
        getY: (item) => item.topY + 21 * s,
        getBadgeY: (item, lv, ly) => ly - badgeGap,
      },
      weapon_core: {
        color: op.weaponGlow,
        getX: (item) => item.cx - (compact ? 14 : 6) * s,
        getY: (item, lv) => item.topY - (76 + lv * 5) * s,
        getBadgeY: (item, lv, ly) => ly - badgeGap,
      },
      resonance_spire: {
        color: op.spireGlow,
        getX: (item) => item.cx + (compact ? 18 : 8) * s,
        getY: (item, lv) => item.topY - (78 + lv * 13) * s,
        getBadgeY: (item, lv, ly) => ly - badgeGap,
      },
      orbital_harvester: {
        color: op.orbitalGlow,
        getX: (item) => item.cx,
        getY: (item, lv) =>
          lv > 0
            ? item.topY - (108 + lv * 5) * s
            : item.topY - 56 * s,
        getBadgeY: (item, lv, ly) => ly - badgeGap,
      },
    };

    for (const [facId, cfg] of Object.entries(facConfigs)) {
      const item = byId.get(facId);
      if (!item) continue;
      const fState = this.facilityStates[facId] || { level: 0, max_level: 5, can_upgrade: false, prerequisites_met: true };
      const name = this.facilityNames[facId] || FACILITY_META[facId]?.shortName || facId;
      const lv = fState.level || 0;
      const isMaxed = lv >= (fState.max_level || 5);
      const locked = !fState.prerequisites_met && lv === 0;

      const text = locked
        ? `🔒 ${name}`
        : isMaxed
        ? `${name} · MAX`
        : `${name} · Lv.${lv}`;

      const lx = cfg.getX(item);
      const ly = cfg.getY(item, lv);

      ctx.font = labelFont;
      const textW = ctx.measureText(text).width;
      const pillW = textW + padX * 2;

      const isActive = item.hoverFactor > 0.1 || item.isSelected;
      const pillX = lx - pillW * 0.5;
      const pillY = ly - pillH * 0.5;
      roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
      ctx.fillStyle = isActive ? 'rgba(10, 18, 44, 0.92)' : 'rgba(7, 11, 28, 0.78)';
      ctx.fill();
      ctx.strokeStyle = isActive ? cfg.color : rgbaStr(cfg.color, 0.48);
      ctx.lineWidth = isActive ? 1.5 : 1;
      if (isActive) {
        ctx.shadowColor = cfg.color;
        ctx.shadowBlur = 12;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.fillStyle = locked ? '#ffd580' : '#f4f7ff';
      ctx.fillText(text, lx, ly + 0.5);

      this._labelHitBoxes.push({
        tile: item.tile,
        cx: item.cx,
        topY: item.topY,
        x: pillX,
        y: pillY,
        w: pillW,
        h: pillH,
      });

      // Pulsing "⚡ 可升级" bubble when upgradeable!
      if (fState.can_upgrade) {
        const bob = Math.sin(this.timeSec * 5.2 + item.tile.q) * 2.5;
        const by = cfg.getBadgeY(item, lv, ly) + bob;
        const bText = '⚡ 可升级';
        ctx.font = badgeFont;
        const bw = ctx.measureText(bText).width + Math.max(8, Math.round(12 * fontScale));
        const bx = lx - bw * 0.5;
        const byTop = by - badgeH * 0.5;
        roundRectPath(ctx, bx, byTop, bw, badgeH, badgeH * 0.5);
        ctx.fillStyle = '#ffe95c';
        ctx.shadowColor = '#ffe95c';
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.fillStyle = '#070b1a';
        ctx.fillText(bText, lx, by + 0.5);

        this._labelHitBoxes.push({
          tile: item.tile,
          cx: item.cx,
          topY: item.topY,
          x: bx,
          y: byTop,
          w: bw,
          h: badgeH,
        });
      }
    }

    // 2. Permanent Launchpad Holographic Tag ("🚀 星域出击")
    const lp = byId.get('launchpad');
    if (lp) {
      const pulse = 0.8 + 0.2 * Math.sin(this.timeSec * 3.4);
      const ly = lp.topY + 26 * s;
      const text = '🚀 星域出击';
      ctx.font = `800 ${Math.max(9, Math.round(12 * fontScale))}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      const tw = ctx.measureText(text).width + Math.max(12, Math.round(20 * fontScale));
      const th = Math.max(18, Math.round(24 * fontScale));
      const lx = lp.cx - tw * 0.5;
      const lyTop = ly - th * 0.5;

      roundRectPath(ctx, lx, lyTop, tw, th, th * 0.5);
      ctx.fillStyle =
        lp.hoverFactor > 0.1
          ? rgbaStr(tc.primary, 0.34)
          : 'rgba(8, 15, 38, 0.86)';
      ctx.fill();
      ctx.strokeStyle = rgbaStr(tc.primary, 0.72 * pulse + lp.hoverFactor * 0.28);
      ctx.lineWidth = lp.hoverFactor > 0.1 ? 1.8 : 1.3;
      ctx.shadowColor = tc.primary;
      ctx.shadowBlur = lp.hoverFactor > 0.1 ? 18 : 11;
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, lp.cx, ly + 0.5);

      this._labelHitBoxes.push({
        tile: lp.tile,
        cx: lp.cx,
        topY: lp.topY,
        x: lx,
        y: lyTop,
        w: tw,
        h: th,
      });
    }

    // 3. Subtle Bio-Zone label anchored cleanly beneath bio_plot_1
    const bioCenter = byId.get('bio_plot_1');
    if (bioCenter) {
      const ly = bioCenter.topY + 23 * s;
      const text = '🌱 生态预留区';
      ctx.font = badgeFont;
      const tw = ctx.measureText(text).width + Math.max(8, Math.round(12 * fontScale));
      const th = Math.max(15, Math.round(19 * fontScale));
      const bx = bioCenter.cx - tw * 0.5;
      const byTop = ly - th * 0.5;
      roundRectPath(ctx, bx, byTop, tw, th, th * 0.5);
      ctx.fillStyle = 'rgba(6, 16, 30, 0.72)';
      ctx.fill();
      ctx.strokeStyle = rgbaStr('#38efcf', 0.36 + bioCenter.hoverFactor * 0.45);
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#7dffbf';
      ctx.fillText(text, bioCenter.cx, ly + 0.5);

      this._labelHitBoxes.push({
        tile: bioCenter.tile,
        cx: bioCenter.cx,
        topY: bioCenter.topY,
        x: bx,
        y: byTop,
        w: tw,
        h: th,
      });
    }

    ctx.restore();
  }
}
