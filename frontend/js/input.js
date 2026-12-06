/**
 * Unified Pointer Events gesture state machine for Neon Shatter.
 * Recognizes Smash, Laser Slash, and Charge Shockwave seamlessly on one canvas
 * with zero mode-switching buttons.
 */

export const GESTURE_CONFIG = Object.freeze({
  MOVE_THRESHOLD_PX: 18,
  CHARGE_DELAY_MS: 260,
  FULL_CHARGE_TOTAL_MS: 1200,
});

export class GestureInput {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.enabled = true;

    this.activePointerId = null;
    this.mode = 'idle'; // 'idle' | 'pending' | 'slash' | 'charge'

    this.startX = 0;
    this.startY = 0;
    this.currentX = 0;
    this.currentY = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.downTime = 0;
    this.maxDisplacement = 0;
    this.chargeProgress = 0;
    this.slashPoints = [];

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onPointerCancel = this._handlePointerCancel.bind(this);
    this._onWindowBlur = this._handleWindowBlur.bind(this);
    this._onContextMenu = (e) => e.preventDefault();

    this._bindEvents();
  }

  _bindEvents() {
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerCancel);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('blur', this._onWindowBlur);
  }

  destroy() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerCancel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('blur', this._onWindowBlur);
  }

  _getCanvasPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.enabled === next) return;
    this.enabled = next;
    if (!next && this.activePointerId !== null) {
      this._releaseCapture(this.activePointerId);
      this._cancelActive();
    }
  }

  _handlePointerDown(event) {
    if (!this.enabled) {
      return;
    }
    // Allow left mouse button, touch, and pen; ignore right/middle click
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    if (this.activePointerId !== null) {
      return;
    }

    const pt = this._getCanvasPoint(event);
    this.activePointerId = event.pointerId;
    this.mode = 'pending';
    this.startX = pt.x;
    this.startY = pt.y;
    this.currentX = pt.x;
    this.currentY = pt.y;
    this.lastX = pt.x;
    this.lastY = pt.y;
    this.downTime = performance.now();
    this.maxDisplacement = 0;
    this.chargeProgress = 0;
    this.slashPoints = [{ x: pt.x, y: pt.y, time: this.downTime }];

    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Some synthetic events may not support pointer capture
    }

    this.callbacks.onPointerStart?.(pt.x, pt.y);
  }

  _handlePointerMove(event) {
    if (event.pointerId !== this.activePointerId) {
      return;
    }

    const now = performance.now();
    const pt = this._getCanvasPoint(event);
    const prevX = this.currentX;
    const prevY = this.currentY;

    this.currentX = pt.x;
    this.currentY = pt.y;

    const disp = Math.hypot(pt.x - this.startX, pt.y - this.startY);
    if (disp > this.maxDisplacement) {
      this.maxDisplacement = disp;
    }

    if (this.mode === 'pending') {
      if (this.maxDisplacement >= GESTURE_CONFIG.MOVE_THRESHOLD_PX) {
        this.mode = 'slash';
        this.slashPoints.push({ x: pt.x, y: pt.y, time: now });
        this.callbacks.onSlashStart?.(this.startX, this.startY);
        this.callbacks.onSlashSegment?.(this.startX, this.startY, pt.x, pt.y, now);
      }
    } else if (this.mode === 'slash') {
      const segLen = Math.hypot(pt.x - prevX, pt.y - prevY);
      if (segLen >= 2) {
        this.slashPoints.push({ x: pt.x, y: pt.y, time: now });
        if (this.slashPoints.length > 36) {
          this.slashPoints.shift();
        }
        this.callbacks.onSlashSegment?.(prevX, prevY, pt.x, pt.y, now);
      }
    } else if (this.mode === 'charge') {
      // Gently let the charge anchor track slight pointer drift so it feels natural
      this.startX += (pt.x - this.startX) * 0.25;
      this.startY += (pt.y - this.startY) * 0.25;
    }

    this.lastX = pt.x;
    this.lastY = pt.y;
  }

  update(now = performance.now()) {
    if (this.activePointerId === null) {
      return;
    }

    const heldMs = now - this.downTime;

    if (
      this.mode === 'pending' &&
      heldMs >= GESTURE_CONFIG.CHARGE_DELAY_MS &&
      this.maxDisplacement < GESTURE_CONFIG.MOVE_THRESHOLD_PX
    ) {
      this.mode = 'charge';
      this.chargeProgress = 0;
      this.callbacks.onChargeStart?.(this.startX, this.startY);
    }

    if (this.mode === 'charge') {
      const chargeWindow = GESTURE_CONFIG.FULL_CHARGE_TOTAL_MS - GESTURE_CONFIG.CHARGE_DELAY_MS;
      this.chargeProgress = Math.max(0, Math.min(1, (heldMs - GESTURE_CONFIG.CHARGE_DELAY_MS) / chargeWindow));
      this.callbacks.onChargeUpdate?.(this.startX, this.startY, this.chargeProgress);
    }
  }

  _handlePointerUp(event) {
    if (event.pointerId !== this.activePointerId) {
      return;
    }

    const now = performance.now();
    const pt = this._getCanvasPoint(event);
    const heldMs = now - this.downTime;
    const prevMode = this.mode;
    const finalX = pt.x;
    const finalY = pt.y;

    this._releaseCapture(event.pointerId);
    this._resetState();

    if (prevMode === 'pending') {
      if (
        this.maxDisplacement < GESTURE_CONFIG.MOVE_THRESHOLD_PX &&
        heldMs < GESTURE_CONFIG.CHARGE_DELAY_MS
      ) {
        this.callbacks.onSmash?.(finalX, finalY, now);
      } else if (heldMs >= GESTURE_CONFIG.CHARGE_DELAY_MS) {
        const chargeWindow = GESTURE_CONFIG.FULL_CHARGE_TOTAL_MS - GESTURE_CONFIG.CHARGE_DELAY_MS;
        const ratio = Math.max(0.08, Math.min(1, (heldMs - GESTURE_CONFIG.CHARGE_DELAY_MS) / chargeWindow));
        this.callbacks.onChargeRelease?.(finalX, finalY, ratio, now);
      }
    } else if (prevMode === 'slash') {
      this.callbacks.onSlashEnd?.(finalX, finalY, now);
    } else if (prevMode === 'charge') {
      const chargeWindow = GESTURE_CONFIG.FULL_CHARGE_TOTAL_MS - GESTURE_CONFIG.CHARGE_DELAY_MS;
      const ratio = Math.max(0.12, Math.min(1, (heldMs - GESTURE_CONFIG.CHARGE_DELAY_MS) / chargeWindow));
      this.callbacks.onChargeRelease?.(this.startX, this.startY, ratio, now);
    }
  }

  _handlePointerCancel(event) {
    if (event.pointerId !== this.activePointerId) {
      return;
    }
    this._releaseCapture(event.pointerId);
    this._cancelActive();
  }

  _handleWindowBlur() {
    if (this.activePointerId !== null) {
      this._cancelActive();
    }
  }

  _cancelActive() {
    const prevMode = this.mode;
    this._resetState();
    if (prevMode !== 'idle') {
      this.callbacks.onGestureCancel?.(prevMode);
    }
  }

  _releaseCapture(pointerId) {
    try {
      if (this.canvas.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore release errors
    }
  }

  _resetState() {
    this.activePointerId = null;
    this.mode = 'idle';
    this.chargeProgress = 0;
    this.slashPoints = [];
  }

  getChargeState() {
    if (this.mode !== 'charge') {
      return null;
    }
    return {
      x: this.startX,
      y: this.startY,
      progress: this.chargeProgress,
    };
  }
}
