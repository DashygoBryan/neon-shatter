import { api, generateClientSessionId, sanitizeSessionPayload } from './api.js';
import { SoundEngine } from './audio.js';
import { GameEngine } from './engine.js';
import { DEFAULT_THEME_ID, applyThemeToDocument, isValidTheme } from './themes.js';
import { UIController } from './ui.js';
import { WAVE_PHASES } from './waveManager.js';

/**
 * Strictly serial, snapshot-coalescing session sync manager.
 * Guarantees:
 * - At most one POST/PUT /api/sessions request in flight at a time
 * - Waiting snapshots for the same segment coalesce to the newest state
 * - Clear History cancels pending snapshots and waits for any in-flight write before DELETE
 * - Rollover seamlessly finalizes the old segment while a fresh segment starts immediately
 */
class SessionSyncManager {
  constructor({ onStatusChange } = {}) {
    this.onStatusChange = onStatusChange;
    this.activeSegment = this._createSegment();

    this._pendingQueue = []; // Array<{ segment, snapshot }>
    this._inFlightPromise = null;
    this._inFlightSegment = null;
    this._isDraining = false;
    this._isClearing = false;
  }

  _createSegment() {
    return {
      clientSessionId: generateClientSessionId(),
      serverSessionId: null,
      cancelled: false,
      inFlightCreate: false,
    };
  }

  getActiveClientSessionId() {
    return this.activeSegment.clientSessionId;
  }

  isClearing() {
    return this._isClearing;
  }

  /**
   * Enqueues a sanitized snapshot for the specified segment (defaults to activeSegment).
   * Coalesces if an unsent snapshot for the same segment is already waiting.
   */
  enqueue(rawSnapshot, segment = this.activeSegment) {
    if (this._isClearing || !segment || segment.cancelled) {
      return Promise.resolve(false);
    }

    const snapshot = sanitizeSessionPayload({
      ...rawSnapshot,
      client_session_id: segment.clientSessionId,
    });

    if (snapshot.shattered_total <= 0) {
      return Promise.resolve(false);
    }

    const existing = this._pendingQueue.find((entry) => entry.segment === segment);
    if (existing) {
      existing.snapshot = snapshot;
    } else {
      this._pendingQueue.push({ segment, snapshot });
    }

    return this._ensureDrain();
  }

  _ensureDrain() {
    if (!this._isDraining) {
      this._drainPromise = this._drainLoop();
    }
    return this._drainPromise;
  }

  async _drainLoop() {
    this._isDraining = true;
    try {
      while (this._pendingQueue.length > 0 && !this._isClearing) {
        const entry = this._pendingQueue.shift();
        const { segment, snapshot } = entry;
        if (segment.cancelled) {
          continue;
        }

        this.onStatusChange?.('syncing', '同步中…');
        this._inFlightSegment = segment;

        const isCreate = segment.serverSessionId === null;
        if (isCreate) {
          segment.inFlightCreate = true;
        }

        const writePromise = this._sendWrite(segment, snapshot);
        this._inFlightPromise = writePromise;

        try {
          const result = await writePromise;
          if (result && Number.isInteger(result.id)) {
            segment._createdServerId = result.id;
            if (!segment.cancelled) {
              segment.serverSessionId = result.id;
            }
          }
          if (!this._isClearing) {
            this.onStatusChange?.('ok', '已同步至本地库');
          }
        } catch (err) {
          if (!this._isClearing) {
            this.onStatusChange?.('offline', '离线暂存模式');
          }
          // Non-fatal: keep gameplay silky smooth even if backend temporarily restarts
          console.warn('[NeonShatter] Session sync warning:', err?.code || err?.message || err);
        } finally {
          segment.inFlightCreate = false;
          this._inFlightPromise = null;
          this._inFlightSegment = null;
        }
      }
    } finally {
      this._isDraining = false;
    }
    return true;
  }

  async _sendWrite(segment, snapshot) {
    if (segment.serverSessionId === null) {
      return api.createSession(snapshot);
    }

    try {
      return await api.updateSession(segment.serverSessionId, snapshot);
    } catch (err) {
      // Defensive recovery if session row was externally cleared
      if (err && err.status === 404 && err.code === 'SESSION_NOT_FOUND' && !segment.cancelled) {
        segment.serverSessionId = null;
        segment.clientSessionId = generateClientSessionId();
        const freshSnapshot = sanitizeSessionPayload({
          ...snapshot,
          client_session_id: segment.clientSessionId,
        });
        return api.createSession(freshSnapshot);
      }
      throw err;
    }
  }

  /**
   * Waits for all queued + in-flight writes to settle.
   */
  async flushAll() {
    if (this._drainPromise) {
      await this._drainPromise.catch(() => {});
    }
    if (this._inFlightPromise) {
      await this._inFlightPromise.catch(() => {});
    }
  }

  /**
   * Starts a fresh segment for a new run or contract-limit rollover.
   * Optionally queues the final snapshot of the previous segment first.
   */
  rotateSegment(finalRawSnapshot = null) {
    const previous = this.activeSegment;
    this.activeSegment = this._createSegment();
    if (finalRawSnapshot && !this._isClearing) {
      this.enqueue(finalRawSnapshot, previous);
    }
    return previous;
  }

  /**
   * Strict Clear History protocol (ARCHITECTURE.md §5.5):
   * 1. Block new enqueues & cancel all waiting unsent snapshots
   * 2. Wait for any in-flight POST/PUT write to finish completely
   * 3. Execute DELETE /api/sessions
   * 4. Discard previous serverSessionId & generate a fresh client_session_id
   */
  async clearAllHistory(onAfterDeleteReset) {
    if (this._isClearing) return;
    this._isClearing = true;
    this.onStatusChange?.('syncing', '正在清空…');

    try {
      // Cancel all pending queued writes and mark active segment cancelled
      this.activeSegment.cancelled = true;
      for (const entry of this._pendingQueue) {
        entry.segment.cancelled = true;
      }
      this._pendingQueue = [];

      // Wait strictly for any in-flight POST/PUT write to complete on the backend
      if (this._inFlightPromise) {
        await this._inFlightPromise.catch(() => {});
      }
      if (this._drainPromise) {
        await this._drainPromise.catch(() => {});
      }

      // Now safe to delete all sessions without any stale write racing behind it
      const res = await api.deleteAllSessions();

      // Discard old serverSessionId and switch to a clean fresh segment
      this.activeSegment = this._createSegment();
      onAfterDeleteReset?.();

      this.onStatusChange?.('ok', '历史已清空');
      return res;
    } catch (err) {
      // Restore activeSegment so continued gameplay can still sync after a failed DELETE
      if (
        this.activeSegment.serverSessionId === null &&
        Number.isInteger(this.activeSegment._createdServerId)
      ) {
        this.activeSegment.serverSessionId = this.activeSegment._createdServerId;
      }
      this.activeSegment.cancelled = false;
      this.onStatusChange?.('offline', '清空失败');
      throw err;
    } finally {
      this._isClearing = false;
    }
  }

  /**
   * Best-effort keepalive flush for pagehide / tab close.
   */
  flushOnPageHide(rawSnapshot) {
    if (this._isClearing || !rawSnapshot) return;
    const seg = this.activeSegment;
    if (seg.cancelled || seg.inFlightCreate) {
      // Avoid racing a duplicate POST while initial create is already in flight
      return;
    }
    const snapshot = sanitizeSessionPayload({
      ...rawSnapshot,
      client_session_id: seg.clientSessionId,
    });
    if (snapshot.shattered_total <= 0) return;

    api.flushSessionKeepalive(seg.serverSessionId, snapshot);
  }
}

class NeonShatterApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    if (!this.canvas) {
      throw new Error('Missing #game-canvas element');
    }

    this.preferences = {
      theme: DEFAULT_THEME_ID,
      sound_enabled: true,
      volume: 0.75,
      screen_shake: 0.7,
    };

    this._pendingPrefPatch = {};
    this._prefDebounceTimer = null;
    this._periodicSyncTimer = null;

    // Apply default theme immediately for zero FOUC
    applyThemeToDocument(this.preferences.theme);

    this.sound = new SoundEngine({
      soundEnabled: this.preferences.sound_enabled,
      volume: this.preferences.volume,
    });

    this.ui = new UIController({
      onNewRun: () => this.handleNewRun(),
      onOpenStatsDrawer: () => this.handleOpenStatsDrawer(),
      onToggleSound: () => this.handleToggleSound(),
      onSoundEnabledChange: (enabled) => this.handlePreferenceChange({ sound_enabled: enabled }, 40),
      onThemeSelect: (themeId) => this.handlePreferenceChange({ theme: themeId }, 40),
      onVolumeChange: (volume) => this.handlePreferenceChange({ volume }, 180),
      onScreenShakeChange: (screenShake) => this.handlePreferenceChange({ screen_shake: screenShake }, 180),
      onConfirmClearHistory: () => this.handleClearHistory(),
    });

    this.syncManager = new SessionSyncManager({
      onStatusChange: (state, text) => this.ui.setSyncStatus(state, text),
    });

    this.engine = new GameEngine(this.canvas, this.sound, {
      onUserInteract: () => this.ui.noteUserInteract(),
      onHudUpdate: (hud) => this.ui.updateHud(hud),
      onPhaseChange: (info) => this.handlePhaseChange(info),
      onWaveCompleted: (wave) => this.handleWaveCompleted(wave),
      onLimitApproaching: () => this.handleLimitRollover(),
    });

    this._bindLifecycleEvents();
  }

  async init() {
    // Sync UI controls to defaults and start 60fps canvas immediately
    this.ui.applyPreferencesUI(this.preferences);
    this.engine.setTheme(this.preferences.theme);
    this.engine.setScreenShake(this.preferences.screen_shake);
    this.engine.start();

    // Concurrent initial hydrate from real backend (ARCHITECTURE.md §5.5)
    this.ui.setStatsLoading(true);
    const [prefsResult, summaryResult, sessionsResult] = await Promise.allSettled([
      api.getPreferences(),
      api.getStatsSummary(),
      api.getSessions(10),
    ]);

    if (prefsResult.status === 'fulfilled' && prefsResult.value) {
      this._applyLoadedPreferences(prefsResult.value);
    }

    let backendOk = true;
    if (summaryResult.status === 'fulfilled' && summaryResult.value) {
      this.ui.renderStatsSummary(summaryResult.value);
    } else {
      backendOk = false;
    }

    if (sessionsResult.status === 'fulfilled' && sessionsResult.value) {
      this.ui.renderRecentSessions(sessionsResult.value);
    } else {
      backendOk = false;
    }

    this.ui.setStatsLoading(false);
    if (backendOk) {
      this.ui.setStatsError(null);
      this.ui.setSyncStatus('ok', '已连接本地库');
    } else {
      this.ui.setSyncStatus('offline', '离线模式');
      this.ui.setStatsError('无法连接后端服务，当前处于本地畅玩模式。');
    }

    // Periodic safety sync every 25s during continuous play
    this._periodicSyncTimer = window.setInterval(() => {
      if (this.engine.isDirty() && !this.syncManager.isClearing()) {
        this._enqueueCurrentSnapshot();
      }
    }, 25000);
  }

  _bindLifecycleEvents() {
    window.addEventListener('pagehide', () => {
      if (this.engine.isDirty()) {
        const snap = this.engine.getSessionSnapshot(this.syncManager.getActiveClientSessionId());
        this.syncManager.flushOnPageHide(snap);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && this.engine.isDirty()) {
        this._enqueueCurrentSnapshot();
      }
    });
  }

  _applyLoadedPreferences(serverPrefs) {
    const next = {
      theme: isValidTheme(serverPrefs.theme) ? serverPrefs.theme : this.preferences.theme,
      sound_enabled:
        typeof serverPrefs.sound_enabled === 'boolean'
          ? serverPrefs.sound_enabled
          : this.preferences.sound_enabled,
      volume:
        typeof serverPrefs.volume === 'number' && Number.isFinite(serverPrefs.volume)
          ? Math.max(0, Math.min(1, serverPrefs.volume))
          : this.preferences.volume,
      screen_shake:
        typeof serverPrefs.screen_shake === 'number' && Number.isFinite(serverPrefs.screen_shake)
          ? Math.max(0, Math.min(1, serverPrefs.screen_shake))
          : this.preferences.screen_shake,
    };

    this.preferences = next;
    applyThemeToDocument(next.theme);
    this.engine.setTheme(next.theme);
    this.engine.setScreenShake(next.screen_shake);
    this.sound.setEnabled(next.sound_enabled);
    this.sound.setVolume(next.volume);
    this.ui.applyPreferencesUI(next);
  }

  handleToggleSound() {
    this.sound.unlock();
    const nextEnabled = !this.preferences.sound_enabled;
    this.handlePreferenceChange({ sound_enabled: nextEnabled }, 40);
    if (nextEnabled) {
      this.sound.playUiClick();
    }
  }

  handlePreferenceChange(patch, debounceMs = 120) {
    this.sound.unlock();
    if (patch.theme !== undefined && isValidTheme(patch.theme)) {
      this.preferences.theme = patch.theme;
      applyThemeToDocument(patch.theme);
      this.engine.setTheme(patch.theme);
      this.sound.playUiClick();
    }
    if (typeof patch.sound_enabled === 'boolean') {
      this.preferences.sound_enabled = patch.sound_enabled;
      this.sound.setEnabled(patch.sound_enabled);
    }
    if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
      this.preferences.volume = Math.max(0, Math.min(1, patch.volume));
      this.sound.setVolume(this.preferences.volume);
    }
    if (typeof patch.screen_shake === 'number' && Number.isFinite(patch.screen_shake)) {
      this.preferences.screen_shake = Math.max(0, Math.min(1, patch.screen_shake));
      this.engine.setScreenShake(this.preferences.screen_shake);
    }

    this.ui.applyPreferencesUI(this.preferences);

    Object.assign(this._pendingPrefPatch, patch);
    if (this._prefDebounceTimer) {
      clearTimeout(this._prefDebounceTimer);
    }
    this._prefDebounceTimer = setTimeout(() => {
      this._flushPreferencePatch();
    }, debounceMs);
  }

  async _flushPreferencePatch() {
    this._prefDebounceTimer = null;
    const patch = { ...this._pendingPrefPatch };
    this._pendingPrefPatch = {};
    if (Object.keys(patch).length === 0) return;

    try {
      await api.updatePreferences(patch);
    } catch (err) {
      console.warn('[NeonShatter] Preference save warning:', err?.code || err?.message || err);
    }
  }

  handlePhaseChange(info) {
    if (info.phase === WAVE_PHASES.WARNING) {
      this.ui.showWaveWarning(info.wave, Math.round((info.duration || 2.6) * 1000));
    } else if (info.phase === WAVE_PHASES.SURGE) {
      this.ui.hideWaveWarning();
    }
  }

  async handleWaveCompleted(completedWave) {
    if (this.engine.getShatteredTotal() > 0) {
      await this._enqueueCurrentSnapshot();
      if (this.ui.isStatsDrawerOpen()) {
        await this.refreshStatsDrawer();
      }
      this.ui.showToast(`Wave ${completedWave} 狂潮通关 · 战绩已同步`);
    } else {
      this.ui.showToast(`进入 Wave ${completedWave + 1}`);
    }
  }

  handleLimitRollover() {
    const snap = this.engine.getSessionSnapshot(this.syncManager.getActiveClientSessionId());
    this.syncManager.rotateSegment(snap);
    this.engine.resetCountersKeepPlay();
  }

  async _enqueueCurrentSnapshot() {
    if (this.syncManager.isClearing()) return false;
    if (this.engine.getShatteredTotal() <= 0) return false;

    const snap = this.engine.getSessionSnapshot(this.syncManager.getActiveClientSessionId());
    this.engine.markSynced();
    return this.syncManager.enqueue(snap);
  }

  async handleNewRun() {
    this.sound.unlock();
    this.sound.playUiClick();

    // Flush current session if any crystals were shattered, then start a clean Wave 1 segment
    if (this.engine.getShatteredTotal() > 0) {
      const finalSnap = this.engine.getSessionSnapshot(this.syncManager.getActiveClientSessionId());
      this.syncManager.rotateSegment(finalSnap);
    } else {
      this.syncManager.rotateSegment(null);
    }

    this.ui.hideWaveWarning();
    this.engine.resetRun();
    this.ui.showToast('已开启新一轮 · Wave 1');

    // Wait for the previous run's write to settle if Stats Drawer is open
    await this.syncManager.flushAll();
    if (this.ui.isStatsDrawerOpen()) {
      await this.refreshStatsDrawer();
    }
  }

  async handleOpenStatsDrawer() {
    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.setStatsLoading(true);
    this.ui.setStatsError(null);

    // Flush latest run progress before fetching summary so numbers are up-to-date
    if (this.engine.isDirty()) {
      await this._enqueueCurrentSnapshot();
      await this.syncManager.flushAll();
    }

    await this.refreshStatsDrawer();
  }

  async refreshStatsDrawer() {
    this.ui.setStatsLoading(true);
    try {
      const [summary, sessions] = await Promise.all([
        api.getStatsSummary(),
        api.getSessions(10),
      ]);
      this.ui.renderStatsSummary(summary);
      this.ui.renderRecentSessions(sessions);
      this.ui.setStatsError(null);
      this.ui.setSyncStatus('ok', '已实时同步');
    } catch {
      this.ui.setStatsError('读取历史战绩失败，请检查本地服务是否运行。');
      this.ui.setSyncStatus('offline', '连接异常');
    } finally {
      this.ui.setStatsLoading(false);
    }
  }

  async handleClearHistory() {
    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.setClearBusy(true);
    this.ui.setStatsError(null);

    try {
      await this.syncManager.clearAllHistory(() => {
        // Reset current run persisted counters so old data is never written back
        this.engine.resetCountersKeepPlay();
      });
      await this.refreshStatsDrawer();
      this.ui.showToast('历史战绩已清空，偏好设置已保留');
    } catch {
      this.ui.setStatsError('清空历史失败，请稍后重试。');
    } finally {
      this.ui.setClearBusy(false);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new NeonShatterApp();
  app.init();
});
