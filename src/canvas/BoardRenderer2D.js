import { BOARD_SIZE, BLOCK_PALETTE } from '../constants.js';

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Lightweight, DPR-aware HTML5 Canvas 2D renderer for Block Puzzle.
 * Strictly flat 2D geometric style with smooth placement/clear animations.
 */
export class BoardRenderer2D {
  constructor({ stageEl }) {
    this.stageEl = stageEl;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'board-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', '10 by 10 block puzzle grid');
    this.ctx = this.canvas.getContext('2d');

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.pad = 10;
    this.gap = 4;
    this.cellSize = 0;
    this.radius = 6;
    this.originX = 0;
    this.originY = 0;

    this.grid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
    this.colorGrid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
    this.preview = null;
    this.previewValid = true;
    this.wouldClearSet = null;

    this.placingAnims = new Map(); // "y,x" -> { startTime, duration }
    this.clearingAnims = []; // { x, y, colorHex, startTime, duration }
    this.particles = []; // { x, y, vx, vy, size, color, life, maxLife }

    this.rafId = 0;
    this.lastTime = 0;
    this.paused = false;
    this.minimized = false;
    this.ready = false;

    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
    this._tick = this._loop.bind(this);
  }

  init() {
    if (!this.ctx || !this.stageEl) return false;
    this.stageEl.prepend(this.canvas);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this.ready = true;
    this.resize();
    this.render();
    return true;
  }

  resize() {
    if (!this.ready || !this.stageEl || this.minimized) return;
    const rect = this.stageEl.getBoundingClientRect();
    const size = Math.floor(Math.min(rect.width, rect.height));
    if (size <= 0) return;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = size;
    this.height = size;
    this.canvas.width = Math.round(size * this.dpr);
    this.canvas.height = Math.round(size * this.dpr);
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;

    this.pad = Math.max(8, Math.round(size * 0.022));
    this.gap = Math.max(3, Math.round(size * 0.0085));
    const usable = size - this.pad * 2 - this.gap * (BOARD_SIZE - 1);
    this.cellSize = usable / BOARD_SIZE;
    this.radius = Math.max(4, Math.min(9, this.cellSize * 0.16));
    this.originX = this.pad;
    this.originY = this.pad;

    this.render();
  }

  screenToGrid(clientX, clientY) {
    if (!this.ready || this.minimized || this.cellSize <= 0) return null;
    const rect = this.canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const step = this.cellSize + this.gap;
    const margin = step * 0.65;

    if (
      lx < -margin ||
      ly < -margin ||
      lx > rect.width + margin ||
      ly > rect.height + margin
    ) {
      return null;
    }

    const gx = Math.floor((lx - this.originX + this.gap * 0.5) / step);
    const gy = Math.floor((ly - this.originY + this.gap * 0.5) / step);
    return { x: gx, y: gy };
  }

  syncBoard(grid, colorGrid) {
    this.grid = grid;
    this.colorGrid = colorGrid;
    this.placingAnims.clear();
    this.clearingAnims.length = 0;
    this.particles.length = 0;
    this.render();
  }

  setPreview(positions, valid, wouldClearSet = null) {
    this.preview = positions;
    this.previewValid = valid;
    this.wouldClearSet = wouldClearSet;
    this.render();
  }

  placeBlocks(cells) {
    const now = performance.now();
    cells.forEach(([x, y], idx) => {
      this.placingAnims.set(`${y},${x}`, {
        startTime: now + idx * 14,
        duration: 180,
      });
    });
    this._ensureLoop();
  }

  clearLines(clearedKeys, combo = 1) {
    const now = performance.now();
    const step = this.cellSize + this.gap;
    const particleCount = combo >= 2 ? 5 : 3;

    clearedKeys.forEach((key, idx) => {
      const [r, c] = key.split(',').map(Number);
      const colorHex = BLOCK_PALETTE[this.colorGrid[r][c] % BLOCK_PALETTE.length].hex;
      this.clearingAnims.push({
        x: c,
        y: r,
        colorHex,
        startTime: now + idx * 8,
        duration: 210,
      });

      const cx = this.originX + c * step + this.cellSize / 2;
      const cy = this.originY + r * step + this.cellSize / 2;
      for (let i = 0; i < particleCount; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 70 + Math.random() * 140;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * this.cellSize * 0.45,
          y: cy + (Math.random() - 0.5) * this.cellSize * 0.45,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 40,
          size: Math.max(4, this.cellSize * (0.14 + Math.random() * 0.1)),
          color: colorHex,
          life: 0,
          maxLife: 0.36 + Math.random() * 0.2,
        });
      }
    });

    this._ensureLoop();
  }

  setMinimized(minimized) {
    this.minimized = Boolean(minimized);
    if (this.minimized) {
      this._stopLoop();
      return;
    }
    this.resize();
    if (this._hasActiveAnimations()) {
      this._ensureLoop();
    } else {
      this.render();
    }
  }

  _handleVisibilityChange() {
    this.paused = document.hidden;
    if (this.paused) {
      this._stopLoop();
    } else if (!this.minimized && this._hasActiveAnimations()) {
      this._ensureLoop();
    }
  }

  _hasActiveAnimations() {
    return (
      this.placingAnims.size > 0 ||
      this.clearingAnims.length > 0 ||
      this.particles.length > 0
    );
  }

  _ensureLoop() {
    if (this.rafId || this.paused || this.minimized || !this.ready) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this._tick);
  }

  _stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  _loop(now) {
    this.rafId = 0;
    if (this.paused || this.minimized || !this.ready) return;

    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // Update placing animations
    for (const [key, anim] of this.placingAnims) {
      if (now - anim.startTime >= anim.duration) {
        this.placingAnims.delete(key);
      }
    }

    // Update clearing animations
    for (let i = this.clearingAnims.length - 1; i >= 0; i--) {
      const a = this.clearingAnims[i];
      if (now - a.startTime >= a.duration) {
        this.clearingAnims.splice(i, 1);
      }
    }

    // Update flat 2D particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 320 * dt;
    }

    this.render(now);

    if (this._hasActiveAnimations()) {
      this.rafId = requestAnimationFrame(this._tick);
    }
  }

  render(now = performance.now()) {
    if (!this.ready || this.width <= 0 || this.height <= 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Clear and draw flat board background
    ctx.clearRect(0, 0, this.width, this.height);
    drawRoundedRect(ctx, 0, 0, this.width, this.height, 14);
    ctx.fillStyle = '#111827';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const step = this.cellSize + this.gap;

    // Draw 10x10 clean empty grid cells
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const px = this.originX + x * step;
        const py = this.originY + y * step;
        drawRoundedRect(ctx, px, py, this.cellSize, this.cellSize, this.radius);
        ctx.fillStyle = (x + y) % 2 === 0 ? '#1b2438' : '#182032';
        ctx.fill();
      }
    }

    // Draw placed flat geometric blocks
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        if (!this.grid[y][x]) continue;
        const px = this.originX + x * step;
        const py = this.originY + y * step;
        const key = `${y},${x}`;
        const colorHex = BLOCK_PALETTE[this.colorGrid[y][x] % BLOCK_PALETTE.length].hex;
        const anim = this.placingAnims.get(key);

        let scale = 1;
        if (anim) {
          const t = Math.min(1, Math.max(0, (now - anim.startTime) / anim.duration));
          scale = t <= 0 ? 0.65 : 0.65 + 0.35 * easeOutBack(t);
        }

        const isClearHighlight = this.wouldClearSet && this.wouldClearSet.has(key);

        ctx.save();
        if (scale !== 1) {
          const cx = px + this.cellSize / 2;
          const cy = py + this.cellSize / 2;
          ctx.translate(cx, cy);
          ctx.scale(scale, scale);
          ctx.translate(-cx, -cy);
        }

        drawRoundedRect(ctx, px, py, this.cellSize, this.cellSize, this.radius);
        ctx.fillStyle = isClearHighlight ? '#f8fafc' : colorHex;
        ctx.fill();

        // Minimal inner inset stroke for crisp flat finish
        if (isClearHighlight) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Draw clearing blocks (smooth flat shrink + fade)
    for (let i = 0; i < this.clearingAnims.length; i++) {
      const a = this.clearingAnims[i];
      const t = Math.min(1, Math.max(0, (now - a.startTime) / a.duration));
      const eased = easeOutCubic(t);
      const scale = Math.max(0.05, 1 - eased);
      const px = this.originX + a.x * step;
      const py = this.originY + a.y * step;
      const cx = px + this.cellSize / 2;
      const cy = py + this.cellSize / 2;

      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - eased);
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
      drawRoundedRect(ctx, px, py, this.cellSize, this.cellSize, this.radius);
      ctx.fillStyle = t < 0.25 ? '#ffffff' : a.colorHex;
      ctx.fill();
      ctx.restore();
    }

    // Draw placement preview
    if (this.preview && this.preview.length > 0) {
      const fill = this.previewValid ? 'rgba(56, 232, 225, 0.34)' : 'rgba(255, 107, 130, 0.34)';
      const stroke = this.previewValid ? '#38e8e1' : '#ff6b82';

      for (let i = 0; i < this.preview.length; i++) {
        const [x, y] = this.preview[i];
        if (x < 0 || x >= BOARD_SIZE || y < 0 || y >= BOARD_SIZE) continue;
        const px = this.originX + x * step;
        const py = this.originY + y * step;
        drawRoundedRect(ctx, px + 1, py + 1, this.cellSize - 2, this.cellSize - 2, this.radius);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Draw flat square clear particles
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      const s = p.size * (0.4 + 0.6 * alpha);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      drawRoundedRect(ctx, p.x - s / 2, p.y - s / 2, s, s, 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  dispose() {
    this.ready = false;
    this._stopLoop();
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    this.placingAnims.clear();
    this.clearingAnims.length = 0;
    this.particles.length = 0;
  }
}
