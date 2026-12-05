/**
 * Crystal entities, crack rendering, neon physics particles, ripples,
 * laser ribbons, shockwaves, nova domino arcs, and collision geometry.
 */

let nextCrystalId = 1;

export const CRYSTAL_SPECS = Object.freeze({
  glass_shard: Object.freeze({
    type: 'glass_shard',
    label: '轻脆晶片',
    baseScore: 100,
    minHp: 1,
    maxHp: 1,
    minRadius: 19,
    maxRadius: 26,
  }),
  prism_block: Object.freeze({
    type: 'prism_block',
    label: '棱镜晶块',
    baseScore: 260,
    minHp: 2,
    maxHp: 3,
    minRadius: 31,
    maxRadius: 38,
  }),
  titan_core: Object.freeze({
    type: 'titan_core',
    label: '重装晶核',
    baseScore: 600,
    minHp: 4,
    maxHp: 5,
    minRadius: 48,
    maxRadius: 56,
  }),
  nova_core: Object.freeze({
    type: 'nova_core',
    label: '连锁爆破核',
    baseScore: 350,
    minHp: 1,
    maxHp: 1,
    minRadius: 29,
    maxRadius: 34,
    blastRadius: 220,
    blastDamage: 3,
    chainDelayMs: 80,
  }),
});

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

  // nova_core: 8-point radiant star polygon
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

    // Add a small jagged fork from midpoint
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
  constructor({ type, x, y, vx, vy, hp, radius }) {
    const spec = CRYSTAL_SPECS[type] || CRYSTAL_SPECS.glass_shard;
    this.id = nextCrystalId++;
    this.type = spec.type;
    this.baseScore = spec.baseScore;
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;

    this.radius =
      typeof radius === 'number'
        ? radius
        : spec.minRadius + Math.random() * (spec.maxRadius - spec.minRadius);
    this.maxHp =
      typeof hp === 'number'
        ? hp
        : spec.minHp + Math.floor(Math.random() * (spec.maxHp - spec.minHp + 1));
    this.hp = this.maxHp;

    this.angle = Math.random() * Math.PI * 2;
    this.angularVelocity =
      type === 'titan_core'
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
    const style = themeCanvas.crystals[this.type];
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * (this.type === 'nova_core' ? 6.4 : 2.8) + this.pulsePhase);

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

      // Orbiting sparks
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

    // Titan durability arc ring (non-rotating for clean readability)
    if (this.type === 'titan_core') {
      const ringR = this.radius + 9;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 3;
      ctx.stroke();

      const hpRatio = this.hp / this.maxHp;
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + Math.PI * 2 * hpRatio;
      ctx.beginPath();
      ctx.arc(0, 0, ringR, startAngle, endAngle);
      ctx.strokeStyle = style.ring;
      ctx.lineWidth = 3.2;
      ctx.shadowColor = style.glow;
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.restore();
    }

    const scale = this.hitScale * (this.type === 'nova_core' ? 0.96 + pulse * 0.10 : 1);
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
    ctx.shadowBlur = this.type === 'nova_core' ? 22 + pulse * 12 : this.type === 'titan_core' ? 20 : 14;
    ctx.fillStyle = this.hitFlash > 0.35 ? 'rgba(255, 255, 255, 0.65)' : style.fill;
    ctx.fill();

    ctx.lineWidth = this.type === 'titan_core' ? 2.6 : 1.9;
    ctx.strokeStyle = this.hitFlash > 0.4 ? '#ffffff' : style.stroke;
    ctx.stroke();

    // Inner faceted geometry for crisp crystal depth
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
      // Refractive inner triangle / diamond facets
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
      // Counter-rotating inner armored energy core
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

    // Progressive glowing damage cracks on Prism Block & Titan Core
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
    this.kind = kind; // 'shard' | 'spark'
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

    // Soft viewport edge bounce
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
      // Glowing trailing streak
      ctx.strokeStyle = this.color;
      ctx.globalAlpha = t * 0.42;
      ctx.lineWidth = Math.max(1, this.size * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(this.prevX - this.vx * 0.014, this.prevY - this.vy * 0.014);
      ctx.lineTo(this.x, this.y);
      ctx.stroke();

      // Faceted crystal splinter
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

export class RippleRing {
  constructor({ x, y, startRadius = 8, endRadius = 110, color = '#22f2ff', lineWidth = 3, duration = 0.48, fillAlpha = 0 }) {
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
    // Precompute jagged midpoints
    const mx = (x1 + x2) * 0.5 + (Math.random() - 0.5) * 34;
    const my = (y1 + y2) * 0.5 + (Math.random() - 0.5) * 34;
    this.mx = mx;
    this.my = my;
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
