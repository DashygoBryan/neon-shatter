/**
 * Data-driven CrystalRegistry, crystal entities, crack rendering, neon physics particles,
 * ripples, laser ribbons, nova domino arcs, Energy Orbs flying to HUD energy tank,
 * Orbital Harvester laser beams, and collision geometry.
 */

let nextCrystalId = 1;

/**
 * Positive half-up integer HP formula matching backend/catalog.py:
 * max(1, Math.floor(baseHp * hpMultiplier + 0.5))
 */
export function computeCrystalHp(baseHp, hpMultiplier = 1.0) {
  const b = Number.isFinite(baseHp) ? baseHp : 1;
  const m = Number.isFinite(hpMultiplier) ? hpMultiplier : 1.0;
  return Math.max(1, Math.floor(b * m + 0.5));
}

const DEFAULT_CRYSTAL_CATALOG = Object.freeze([
  {
    id: 'glass_shard',
    name: '轻脆晶片',
    base_hp: 1,
    base_score: 100,
    base_energy: 4,
    radius_min: 18,
    radius_max: 26,
    tags: ['fragile', 'swarm'],
    special: null,
  },
  {
    id: 'prism_block',
    name: '棱镜晶块',
    base_hp: 3,
    base_score: 260,
    base_energy: 12,
    radius_min: 28,
    radius_max: 36,
    tags: ['armored', 'refractive'],
    special: null,
  },
  {
    id: 'titan_core',
    name: '重装晶核',
    base_hp: 6,
    base_score: 600,
    base_energy: 32,
    radius_min: 42,
    radius_max: 52,
    tags: ['heavy', 'high_yield'],
    special: null,
  },
  {
    id: 'nova_core',
    name: '连锁爆破核',
    base_hp: 1,
    base_score: 350,
    base_energy: 18,
    radius_min: 26,
    radius_max: 32,
    tags: ['volatile', 'chain'],
    special: {
      type: 'nova_chain',
      blast_radius: 220,
      blast_damage: 3,
      chain_delay_ms: 80,
    },
  },
]);

/**
 * Extensible data-driven crystal registry.
 * Synced directly from GET /api/colony/catalog; future crystals (e.g., shield/gold/boss)
 * can register custom visuals via registerVisual(id, handler) without refactoring core code.
 */
export class CrystalRegistry {
  constructor(initialCatalog = DEFAULT_CRYSTAL_CATALOG) {
    this._specs = new Map();
    this._visualHandlers = new Map();
    this.syncFromCatalog(initialCatalog);
  }

  syncFromCatalog(crystalList) {
    if (!Array.isArray(crystalList) || crystalList.length === 0) return;
    this._specs.clear();
    for (const item of crystalList) {
      if (!item || typeof item.id !== 'string') continue;
      this._specs.set(item.id, {
        id: item.id,
        name: item.name || item.id,
        base_hp: Number.isFinite(item.base_hp) ? item.base_hp : 1,
        base_score: Number.isFinite(item.base_score) ? item.base_score : 100,
        base_energy: Number.isFinite(item.base_energy) ? item.base_energy : 4,
        radius_min: Number.isFinite(item.radius_min) ? item.radius_min : 22,
        radius_max: Number.isFinite(item.radius_max) ? item.radius_max : 30,
        tags: Array.isArray(item.tags) ? [...item.tags] : [],
        special: item.special ? { ...item.special } : null,
      });
    }
  }

  registerVisual(crystalId, handler) {
    if (typeof crystalId === 'string' && handler) {
      this._visualHandlers.set(crystalId, handler);
    }
  }

  getVisual(crystalId) {
    return this._visualHandlers.get(crystalId) || null;
  }

  get(crystalId) {
    return this._specs.get(crystalId) || this._specs.get('glass_shard') || DEFAULT_CRYSTAL_CATALOG[0];
  }

  getAll() {
    return Array.from(this._specs.values());
  }

  getIds() {
    return Array.from(this._specs.keys());
  }
}

export const crystalRegistry = new CrystalRegistry();

export function pointInCircle(px, py, cx, cy, r) {
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

export function segmentIntersectsCircle(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    return pointInCircle(x1, y1, cx, cy, r);
  }
  let t = ((cx - x1) * dx + (cy - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  const distX = cx - closestX;
  const distY = cy - closestY;
  return distX * distX + distY * distY <= r * r;
}

function buildPolygonVertices(type, radius) {
  const verts = [];
  if (type === 'glass_shard') {
    const sides = Math.random() < 0.5 ? 4 : 5;
    for (let i = 0; i < sides; i++) {
      const baseAngle = (i / sides) * Math.PI * 2;
      const jitter = (Math.random() - 0.5) * 0.34;
      const stretch = i % 2 === 0 ? 1.12 + Math.random() * 0.16 : 0.72 + Math.random() * 0.18;
      verts.push({
        x: Math.cos(baseAngle + jitter) * radius * stretch,
        y: Math.sin(baseAngle + jitter) * radius * stretch,
      });
    }
    return verts;
  }

  if (type === 'prism_block') {
    const sides = 6;
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2 - Math.PI / 6;
      const mod = i % 2 === 0 ? 1.04 : 0.96;
      verts.push({
        x: Math.cos(angle) * radius * mod,
        y: Math.sin(angle) * radius * mod,
      });
    }
    return verts;
  }

  if (type === 'titan_core') {
    const sides = 8;
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2 + Math.PI / 8;
      verts.push({
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      });
    }
    return verts;
  }

  if (type === 'nova_core') {
    const points = 8;
    for (let i = 0; i < points * 2; i++) {
      const angle = (i / (points * 2)) * Math.PI * 2;
      const r = i % 2 === 0 ? radius * 1.12 : radius * 0.58;
      verts.push({
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
      });
    }
    return verts;
  }

  // Generic future-crystal polygon fallback
  const sides = 7;
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    verts.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
  }
  return verts;
}

function buildCrackPaths(radius, count) {
  const paths = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const startR = radius * (0.12 + Math.random() * 0.15);
    const midR = radius * (0.48 + Math.random() * 0.16);
    const endR = radius * (0.86 + Math.random() * 0.12);
    const midAngle = angle + (Math.random() - 0.5) * 0.35;
    const endAngle = angle + (Math.random() - 0.5) * 0.28;

    const main = [
      { x: Math.cos(angle) * startR, y: Math.sin(angle) * startR },
      { x: Math.cos(midAngle) * midR, y: Math.sin(midAngle) * midR },
      { x: Math.cos(endAngle) * endR, y: Math.sin(endAngle) * endR },
    ];

    const forkAngle = midAngle + (Math.random() < 0.5 ? 0.55 : -0.55);
    const forkR = radius * (0.76 + Math.random() * 0.12);
    const fork = [
      main[1],
      { x: Math.cos(forkAngle) * forkR, y: Math.sin(forkAngle) * forkR },
    ];

    paths.push({ main, fork });
  }
  return paths;
}

export class Crystal {
  constructor({ type, x, y, vx, vy, hp, radius, registry = crystalRegistry }) {
    const spec = registry.get(type);
    this.id = nextCrystalId++;
    this.type = spec.id;
    this.spec = spec;
    this.baseScore = spec.base_score;
    this.baseEnergy = spec.base_energy;
    this.special = spec.special;

    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;

    this.radius =
      typeof radius === 'number'
        ? radius
        : spec.radius_min + Math.random() * (spec.radius_max - spec.radius_min);
    this.maxHp = typeof hp === 'number' ? Math.max(1, hp) : Math.max(1, spec.base_hp);
    this.hp = this.maxHp;

    this.angle = Math.random() * Math.PI * 2;
    this.angularVelocity =
      this.type === 'titan_core'
        ? (Math.random() < 0.5 ? -1 : 1) * (0.28 + Math.random() * 0.24)
        : (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.9);
    this.innerAngle = 0;

    this.vertices = buildPolygonVertices(this.type, this.radius);
    this.cracks =
      this.maxHp > 1 ? buildCrackPaths(this.radius, this.type === 'titan_core' ? 6 : 4) : [];

    this.age = 0;
    this.pulsePhase = Math.random() * Math.PI * 2;
    this.hitFlash = 0;
    this.hitScale = 1;
    this.shakeOffset = 0;
    this.lastSlashHitTime = -9999;
    this.alive = true;
    this.spawnAlpha = 0;
    this.pendingNovaDetonation = false;
  }

  update(dt, width, height) {
    this.age += dt;
    this.spawnAlpha = Math.min(1, this.spawnAlpha + dt * 3.6);
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.angle += this.angularVelocity * dt;
    this.innerAngle -= this.angularVelocity * 1.45 * dt;

    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 5.2);
    }
    if (this.hitScale > 1) {
      this.hitScale = Math.max(1, this.hitScale - dt * 2.4);
    }
    if (this.shakeOffset > 0) {
      this.shakeOffset = Math.max(0, this.shakeOffset - dt * 28);
    }

    // Quietly despawn crystals that drift beyond the viewport margin (no HP loss!)
    const margin = this.radius + 145;
    if (
      this.x < -margin ||
      this.x > width + margin ||
      this.y < -margin ||
      this.y > height + margin
    ) {
      if (this.age > 1.5) {
        this.alive = false;
      }
    }
  }

  applyHit(damage, impulseX = 0, impulseY = 0) {
    this.hp = Math.max(0, this.hp - damage);
    this.hitFlash = 1;
    this.hitScale = 1.18;
    this.shakeOffset = this.type === 'titan_core' ? 5.5 : 3.5;

    const mass = this.type === 'titan_core' ? 2.4 : this.type === 'prism_block' ? 1.4 : 0.85;
    this.vx += impulseX / mass;
    this.vy += impulseY / mass;

    if (this.hp <= 0) {
      this.alive = false;
      return true;
    }
    return false;
  }

  draw(ctx, themeCanvas, timeSec) {
    const style = themeCanvas.crystals[this.type] || themeCanvas.crystals.glass_shard;
    const pulse =
      0.5 + 0.5 * Math.sin(timeSec * (this.type === 'nova_core' ? 6.4 : 2.8) + this.pulsePhase);

    ctx.save();
    const jitterX = this.shakeOffset > 0 ? (Math.random() - 0.5) * this.shakeOffset : 0;
    const jitterY = this.shakeOffset > 0 ? (Math.random() - 0.5) * this.shakeOffset : 0;

    ctx.translate(this.x + jitterX, this.y + jitterY);
    ctx.globalAlpha = this.spawnAlpha;

    // Nova breathing outer aura rings
    if (this.type === 'nova_core') {
      const auraR = this.radius * (1.28 + pulse * 0.36);
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, auraR, 0, Math.PI * 2);
      ctx.strokeStyle = style.pulse;
      ctx.globalAlpha = this.spawnAlpha * (0.22 + pulse * 0.34);
      ctx.lineWidth = 2;
      ctx.stroke();

      for (let i = 0; i < 3; i++) {
        const a = timeSec * 2.7 + (i * Math.PI * 2) / 3 + this.pulsePhase;
        const ox = Math.cos(a) * (this.radius * 1.24);
        const oy = Math.sin(a) * (this.radius * 1.24);
        ctx.beginPath();
        ctx.arc(ox, oy, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = this.spawnAlpha * 0.85;
        ctx.fill();
      }
      ctx.restore();
    }

    // Durability arc ring for Titan Core (and damaged high-HP Prism Blocks in late sectors)
    if (this.type === 'titan_core' || (this.type === 'prism_block' && this.hp < this.maxHp)) {
      const ringR = this.radius + (this.type === 'titan_core' ? 9 : 6);
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = this.type === 'titan_core' ? 3 : 2;
      ctx.stroke();

      const hpRatio = this.hp / this.maxHp;
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + Math.PI * 2 * hpRatio;
      ctx.beginPath();
      ctx.arc(0, 0, ringR, startAngle, endAngle);
      ctx.strokeStyle = style.ring || style.stroke;
      ctx.lineWidth = this.type === 'titan_core' ? 3.2 : 2.2;
      ctx.shadowColor = style.glow;
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.restore();
    }

    const scale = this.hitScale * (this.type === 'nova_core' ? 0.96 + pulse * 0.1 : 1);
    ctx.scale(scale, scale);
    ctx.rotate(this.angle);

    // Main crystal body polygon
    ctx.beginPath();
    this.vertices.forEach((v, idx) => {
      if (idx === 0) ctx.moveTo(v.x, v.y);
      else ctx.lineTo(v.x, v.y);
    });
    ctx.closePath();

    ctx.shadowColor = style.glow;
    ctx.shadowBlur =
      this.type === 'nova_core' ? 22 + pulse * 12 : this.type === 'titan_core' ? 20 : 14;
    ctx.fillStyle = this.hitFlash > 0.35 ? 'rgba(255, 255, 255, 0.65)' : style.fill;
    ctx.fill();

    ctx.lineWidth = this.type === 'titan_core' ? 2.6 : 1.9;
    ctx.strokeStyle = this.hitFlash > 0.4 ? '#ffffff' : style.stroke;
    ctx.stroke();

    // Inner faceted geometry
    ctx.shadowBlur = 0;
    if (this.type === 'glass_shard') {
      ctx.beginPath();
      ctx.moveTo(this.vertices[0].x * 0.55, this.vertices[0].y * 0.55);
      ctx.lineTo(this.vertices[1].x * 0.55, this.vertices[1].y * 0.55);
      ctx.lineTo(this.vertices[2].x * 0.45, this.vertices[2].y * 0.45);
      ctx.closePath();
      ctx.fillStyle = style.inner;
      ctx.fill();
    } else if (this.type === 'prism_block') {
      ctx.beginPath();
      for (let i = 0; i < this.vertices.length; i += 2) {
        const v = this.vertices[i];
        if (i === 0) ctx.moveTo(v.x * 0.56, v.y * 0.56);
        else ctx.lineTo(v.x * 0.56, v.y * 0.56);
      }
      ctx.closePath();
      ctx.fillStyle = style.inner;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (this.type === 'titan_core') {
      ctx.save();
      ctx.rotate(this.innerAngle - this.angle);
      const innerR = this.radius * (0.52 + pulse * 0.05);
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const ix = Math.cos(a) * innerR;
        const iy = Math.sin(a) * innerR;
        if (i === 0) ctx.moveTo(ix, iy);
        else ctx.lineTo(ix, iy);
      }
      ctx.closePath();
      ctx.fillStyle = style.inner;
      ctx.shadowColor = style.glow;
      ctx.shadowBlur = 14;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    } else if (this.type === 'nova_core') {
      ctx.beginPath();
      ctx.arc(0, 0, this.radius * (0.36 + pulse * 0.08), 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = style.stroke;
      ctx.shadowBlur = 16;
      ctx.fill();
    }

    // Progressive glowing damage cracks on multi-HP crystals
    if (this.maxHp > 1 && this.hp < this.maxHp) {
      const damageRatio = (this.maxHp - this.hp) / this.maxHp;
      const visibleCracks = Math.max(1, Math.ceil(damageRatio * this.cracks.length));
      ctx.save();
      ctx.strokeStyle = style.crack || '#ffffff';
      ctx.shadowColor = style.stroke;
      ctx.shadowBlur = 10;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 1.6 + damageRatio * 1.1;

      for (let i = 0; i < visibleCracks; i++) {
        const crack = this.cracks[i];
        ctx.beginPath();
        ctx.moveTo(crack.main[0].x, crack.main[0].y);
        ctx.lineTo(crack.main[1].x, crack.main[1].y);
        ctx.lineTo(crack.main[2].x, crack.main[2].y);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(crack.fork[0].x, crack.fork[0].y);
        ctx.lineTo(crack.fork[1].x, crack.fork[1].y);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();
  }
}

export class ShardParticle {
  constructor({ x, y, vx, vy, size, color, life, kind = 'shard', gravity = 280 }) {
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.vx = vx;
    this.vy = vy;
    this.size = size;
    this.color = color;
    this.maxLife = life;
    this.life = life;
    this.kind = kind;
    this.gravity = gravity;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 14;
    this.drag = kind === 'spark' ? 0.96 : 0.982;
  }

  update(dt, width, height) {
    this.prevX = this.x;
    this.prevY = this.y;
    this.life -= dt;
    if (this.life <= 0) return false;

    const damping = Math.pow(this.drag, dt * 60);
    this.vx *= damping;
    this.vy = this.vy * damping + this.gravity * dt;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.angle += this.spin * dt;

    const bounce = 0.56;
    if (this.x < this.size) {
      this.x = this.size;
      this.vx = Math.abs(this.vx) * bounce;
    } else if (this.x > width - this.size) {
      this.x = width - this.size;
      this.vx = -Math.abs(this.vx) * bounce;
    }
    if (this.y < this.size) {
      this.y = this.size;
      this.vy = Math.abs(this.vy) * bounce;
    } else if (this.y > height - this.size) {
      this.y = height - this.size;
      this.vy = -Math.abs(this.vy) * bounce;
    }

    return true;
  }

  draw(ctx) {
    const t = Math.max(0, this.life / this.maxLife);
    ctx.save();
    ctx.globalAlpha = Math.min(1, t * 1.15);

    if (this.kind === 'spark') {
      ctx.strokeStyle = this.color;
      ctx.lineWidth = Math.max(1.2, this.size * t);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(this.prevX, this.prevY);
      ctx.lineTo(this.x, this.y);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(this.x, this.y, Math.max(0.8, this.size * 0.45 * t), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = this.color;
      ctx.globalAlpha = t * 0.42;
      ctx.lineWidth = Math.max(1, this.size * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(this.prevX - this.vx * 0.014, this.prevY - this.vy * 0.014);
      ctx.lineTo(this.x, this.y);
      ctx.stroke();

      ctx.globalAlpha = Math.min(1, t * 1.2);
      ctx.translate(this.x, this.y);
      ctx.rotate(this.angle);
      const s = this.size * (0.45 + 0.55 * t);
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.moveTo(s * 1.35, 0);
      ctx.lineTo(-s * 0.7, s * 0.65);
      ctx.lineTo(-s * 0.35, 0);
      ctx.lineTo(-s * 0.7, -s * 0.65);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }
}

/**
 * V2: Luminous Energy Orb bursting from shattered crystals and curving into the top HUD energy tank.
 */
export class EnergyOrb {
  constructor({ x, y, targetX, targetY, color, coreColor = '#ffffff', size = 4.2, onArrive }) {
    this.startX = x;
    this.startY = y;
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.targetX = targetX;
    this.targetY = targetY;
    this.color = color;
    this.coreColor = coreColor;
    this.size = size;
    this.onArrive = onArrive;

    // Curved quadratic Bezier control point for organic magnetic arc
    const spreadAngle = Math.random() * Math.PI * 2;
    const burstDist = 55 + Math.random() * 95;
    this.ctrlX = (x + targetX) * 0.5 + Math.cos(spreadAngle) * burstDist;
    this.ctrlY = Math.max(40, (y + targetY) * 0.5 + Math.sin(spreadAngle) * burstDist * 0.65 + 35);

    this.age = 0;
    this.duration = 0.48 + Math.random() * 0.24;
  }

  update(dt, targetX, targetY) {
    this.prevX = this.x;
    this.prevY = this.y;
    if (Number.isFinite(targetX)) this.targetX = targetX;
    if (Number.isFinite(targetY)) this.targetY = targetY;

    this.age += dt;
    const rawT = Math.min(1, this.age / this.duration);
    // Ease-in-out cubic so orb pops out then accelerates briskly into the gauge
    const t = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
    const inv = 1 - t;

    this.x = inv * inv * this.startX + 2 * inv * t * this.ctrlX + t * t * this.targetX;
    this.y = inv * inv * this.startY + 2 * inv * t * this.ctrlY + t * t * this.targetY;

    if (rawT >= 1) {
      this.onArrive?.();
      return false;
    }
    return true;
  }

  draw(ctx) {
    ctx.save();
    ctx.lineCap = 'round';
    // Glowing comet tail
    ctx.strokeStyle = this.color;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = this.size * 1.15;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(this.prevX, this.prevY);
    ctx.lineTo(this.x, this.y);
    ctx.stroke();

    // Bright crystalline orb core
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.coreColor;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * V2: Orbital Harvester high-energy neon laser beam firing from the top orbital array onto locked crystals.
 */
export class OrbitalBeam {
  constructor({ originX, originY = 0, targetX, targetY, colors }) {
    this.originX = originX;
    this.originY = originY;
    this.targetX = targetX;
    this.targetY = targetY;
    this.colors = colors;
    this.age = 0;
    this.duration = 0.36;
  }

  update(dt) {
    this.age += dt;
    return this.age < this.duration;
  }

  draw(ctx) {
    const p = Math.min(1, this.age / this.duration);
    const alpha = Math.pow(1 - p, 1.35);
    const widthScale = p < 0.18 ? 0.6 + (p / 0.18) * 0.7 : Math.max(0.15, 1.3 - p * 1.1);

    ctx.save();
    ctx.lineCap = 'round';

    // Outer plasma glow
    ctx.strokeStyle = this.colors.outer;
    ctx.globalAlpha = alpha * 0.65;
    ctx.lineWidth = 22 * widthScale;
    ctx.shadowColor = this.colors.outer;
    ctx.shadowBlur = 28;
    ctx.beginPath();
    ctx.moveTo(this.originX, this.originY);
    ctx.lineTo(this.targetX, this.targetY);
    ctx.stroke();

    // Mid energetic shaft
    ctx.strokeStyle = this.colors.inner;
    ctx.globalAlpha = alpha * 0.92;
    ctx.lineWidth = 9 * widthScale;
    ctx.shadowBlur = 14;
    ctx.stroke();

    // Pure white core filament
    ctx.strokeStyle = this.colors.core;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 3.2 * widthScale;
    ctx.shadowBlur = 0;
    ctx.stroke();

    // Target lock diamond reticle at impact site
    const reticleR = 26 * (1 - p * 0.35);
    ctx.translate(this.targetX, this.targetY);
    ctx.rotate(p * Math.PI * 0.5);
    ctx.strokeStyle = this.colors.lock;
    ctx.globalAlpha = alpha * 0.95;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = this.colors.lock;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(0, -reticleR);
    ctx.lineTo(reticleR, 0);
    ctx.lineTo(0, reticleR);
    ctx.lineTo(-reticleR, 0);
    ctx.closePath();
    ctx.stroke();

    // Impact core flash
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(0, 0, 10 * widthScale, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}

export class RippleRing {
  constructor({
    x,
    y,
    startRadius = 8,
    endRadius = 110,
    color = '#22f2ff',
    lineWidth = 3,
    duration = 0.48,
    fillAlpha = 0,
  }) {
    this.x = x;
    this.y = y;
    this.startRadius = startRadius;
    this.endRadius = endRadius;
    this.color = color;
    this.lineWidth = lineWidth;
    this.duration = duration;
    this.age = 0;
    this.fillAlpha = fillAlpha;
  }

  update(dt) {
    this.age += dt;
    return this.age < this.duration;
  }

  draw(ctx) {
    const p = Math.min(1, this.age / this.duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const radius = this.startRadius + (this.endRadius - this.startRadius) * eased;
    const alpha = Math.pow(1 - p, 1.45);

    ctx.save();
    ctx.beginPath();
    ctx.arc(this.x, this.y, radius, 0, Math.PI * 2);

    if (this.fillAlpha > 0) {
      ctx.fillStyle = this.color;
      ctx.globalAlpha = alpha * this.fillAlpha;
      ctx.fill();
    }

    ctx.strokeStyle = this.color;
    ctx.globalAlpha = alpha * 0.9;
    ctx.lineWidth = Math.max(0.8, this.lineWidth * (1 - p * 0.65));
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.restore();
  }
}

export class SlashTrailPoint {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.life = 0.24;
    this.maxLife = 0.24;
  }
}

export class NovaArc {
  constructor(x1, y1, x2, y2, color) {
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.color = color;
    this.life = 0.22;
    this.maxLife = 0.22;
    this.mx = (x1 + x2) * 0.5 + (Math.random() - 0.5) * 34;
    this.my = (y1 + y2) * 0.5 + (Math.random() - 0.5) * 34;
  }

  update(dt) {
    this.life -= dt;
    return this.life > 0;
  }

  draw(ctx) {
    const t = Math.max(0, this.life / this.maxLife);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.strokeStyle = this.color;
    ctx.globalAlpha = t * 0.85;
    ctx.lineWidth = 5 * t;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(this.x1, this.y1);
    ctx.lineTo(this.mx, this.my);
    ctx.lineTo(this.x2, this.y2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = t;
    ctx.lineWidth = 1.8 * t;
    ctx.shadowBlur = 0;
    ctx.stroke();
    ctx.restore();
  }
}

export class FloatingCallout {
  constructor({ x, y, text, color = '#ffffff', size = 16, duration = 0.78 }) {
    this.x = x;
    this.y = y;
    this.vy = -52;
    this.text = text;
    this.color = color;
    this.size = size;
    this.duration = duration;
    this.age = 0;
  }

  update(dt) {
    this.age += dt;
    this.y += this.vy * dt;
    this.vy *= Math.pow(0.94, dt * 60);
    return this.age < this.duration;
  }

  draw(ctx) {
    const p = Math.min(1, this.age / this.duration);
    const alpha = p < 0.15 ? p / 0.15 : Math.pow(1 - (p - 0.15) / 0.85, 1.4);
    const scale = p < 0.15 ? 0.8 + (p / 0.15) * 0.25 : 1.05 - p * 0.08;

    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.font = `700 ${this.size}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = this.color;
    ctx.fillText(this.text, 0, 0);
    ctx.restore();
  }
}

export class StardustField {
  constructor(width, height, count = 88) {
    this.stars = [];
    this.resize(width, height, count);
  }

  resize(width, height, count = 88) {
    const w = Math.max(320, width);
    const h = Math.max(240, height);
    if (this.stars.length === 0) {
      for (let i = 0; i < count; i++) {
        this.stars.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 0.6 + Math.random() * 1.7,
          vx: (Math.random() - 0.5) * 9,
          vy: (Math.random() - 0.5) * 9 - 2,
          twinkleSpeed: 1.0 + Math.random() * 2.4,
          twinklePhase: Math.random() * Math.PI * 2,
          colorIdx: Math.floor(Math.random() * 4),
          alpha: 0.18 + Math.random() * 0.45,
        });
      }
    } else {
      for (const s of this.stars) {
        s.x = s.x % w;
        s.y = s.y % h;
      }
    }
  }

  update(dt, width, height) {
    for (const s of this.stars) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.x < -4) s.x = width + 4;
      if (s.x > width + 4) s.x = -4;
      if (s.y < -4) s.y = height + 4;
      if (s.y > height + 4) s.y = -4;
    }
  }

  draw(ctx, starColors, timeSec) {
    ctx.save();
    for (const s of this.stars) {
      const twinkle = 0.55 + 0.45 * Math.sin(timeSec * s.twinkleSpeed + s.twinklePhase);
      ctx.globalAlpha = s.alpha * twinkle;
      ctx.fillStyle = starColors[s.colorIdx % starColors.length];
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
