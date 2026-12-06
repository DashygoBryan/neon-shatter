/**
 * Neon Shatter: Outpost (V2.0) — Main Application Orchestrator.
 * Coordinates Outpost Hub <-> Sector Mission lifecycle, real backend sync,
 * atomic facility upgrades, deduplicated mission settlement, and preferences.
 */

import { api, generateClientRunId, sanitizeMissionPayload } from './api.js';
import { SoundEngine } from './audio.js';
import { GameEngine } from './engine.js';
import { crystalRegistry } from './entities.js';
import { OutpostCanvas } from './outpostCanvas.js';
import { SECTOR_PHASES } from './sectorRunner.js';
import { DEFAULT_THEME_ID, applyThemeToDocument, isValidTheme } from './themes.js';
import { UIController } from './ui.js';

class NeonOutpostApp {
  constructor() {
    this.outpostCanvasEl = document.getElementById('outpost-canvas');
    this.gameCanvasEl = document.getElementById('game-canvas');
    if (!this.outpostCanvasEl || !this.gameCanvasEl) {
      throw new Error('Missing required canvas elements (#outpost-canvas / #game-canvas)');
    }

    this.catalog = null;
    this.colonyState = null;
    this.preferences = {
      theme: DEFAULT_THEME_ID,
      sound_enabled: true,
      volume: 0.75,
      screen_shake: 0.7,
    };

    // Active mission run tracking
    this.activeSector = null;
    this.activeRunId = null;
    this.pendingSettlementPayload = null;
    this.settlementInFlight = false;
    this.upgradingFacilities = new Set();

    this._pendingPrefPatch = {};
    this._prefDebounceTimer = null;

    // Apply default theme immediately for zero FOUC
    applyThemeToDocument(this.preferences.theme);

    this.sound = new SoundEngine({
      soundEnabled: this.preferences.sound_enabled,
      volume: this.preferences.volume,
    });

    this.outpostCanvas = new OutpostCanvas(this.outpostCanvasEl, {
      onSelectFacility: (facilityId) => {
        this.sound.unlock();
        this.sound.playUiClick();
        this.ui.openFacilityInspector(facilityId);
      },
      onLaunchpadClick: () => {
        this.sound.unlock();
        this.sound.playUiClick();
        this.ui.openStarMap();
      },
      onBioPlotHover: (pos) => {
        this.ui.showBioPlotBubble(pos, false);
      },
      onBioPlotClick: (pos) => {
        this.sound.unlock();
        this.sound.playUiClick();
        this.ui.showBioPlotBubble(pos, true);
      },
      onEmptyClick: () => {
        this.ui.closeFacilityInspector();
        this.ui.hideBioPlotBubble(true);
      },
    });
    this.outpostCanvas.setTheme(this.preferences.theme);

    this.ui = new UIController({
      onLaunchSector: (sectorId) => this.handleLaunchSector(sectorId),
      onUpgradeFacility: (facilityId) => this.handleUpgradeFacility(facilityId),
      onInspectorChange: (facilityId) => {
        this.outpostCanvas.setSelectedFacility(facilityId);
        this.outpostCanvas.setInspectorOpen(Boolean(facilityId));
      },
      onOpenStarMapRequest: () => {
        this.sound.unlock();
        this.sound.playUiClick();
      },
      onRestartMission: () => this.handleRestartMission(),
      onRetreatMission: () => this.handleRetreatMission(),
      onSettlementReturnHub: () => this.returnToOutpostHub(),
      onSettlementReplay: () => this.handleSettlementReplay(),
      onSettlementNextSector: () => this.handleSettlementNextSector(),
      onSettlementRetry: () => this.handleSettlementRetry(),
      onOpenHistoryDrawer: (sectorId) => this.refreshHistoryDrawer(sectorId),
      onHistoryFilterChange: (sectorId) => this.refreshHistoryDrawer(sectorId),
      onToggleSound: () => this.handleToggleSound(),
      onSoundEnabledChange: (enabled) => this.handlePreferenceChange({ sound_enabled: enabled }, 40),
      onThemeSelect: (themeId) => this.handlePreferenceChange({ theme: themeId }, 40),
      onVolumeChange: (volume) => this.handlePreferenceChange({ volume }, 160),
      onScreenShakeChange: (screenShake) => this.handlePreferenceChange({ screen_shake: screenShake }, 160),
      onConfirmResetColony: () => this.handleResetColony(),
    });

    this.engine = new GameEngine(this.gameCanvasEl, this.sound, {
      onUserInteract: () => this.ui.noteUserInteract(),
      onHudUpdate: (hud) => this.ui.updateMissionHud(hud),
      onPhaseChange: (info) => this.handleMissionPhaseChange(info),
      onMissionFinished: () => this.handleMissionCompleted(),
      getEnergyTargetPoint: () => this.ui.getEnergyTankAnchor(),
      onEnergyOrbArrive: () => this.ui.pulseEnergyTank(),
    });
  }

  async init() {
    this.ui.setView('hub');
    this.ui.applyPreferencesUI(this.preferences);
    this.engine.setTheme(this.preferences.theme);
    this.engine.setScreenShake(this.preferences.screen_shake);
    this.outpostCanvas.start();

    // Concurrent initial hydration from V2 backend (ARCHITECTURE.md §6.3)
    const [catalogRes, stateRes, prefsRes] = await Promise.allSettled([
      api.getColonyCatalog(),
      api.getColonyState(),
      api.getPreferences(),
    ]);

    if (prefsRes.status === 'fulfilled' && prefsRes.value) {
      this._applyLoadedPreferences(prefsRes.value);
    }

    if (
      catalogRes.status === 'fulfilled' &&
      catalogRes.value &&
      stateRes.status === 'fulfilled' &&
      stateRes.value
    ) {
      this.catalog = catalogRes.value;
      crystalRegistry.syncFromCatalog(this.catalog.crystals);
      this._applyColonyState(stateRes.value);
      this.ui.setHubStatusBanner(null);
      this.ui.setSyncStatus('ok', '已连接本地库');
    } else {
      this.ui.setSyncStatus('offline', '连接异常');
      this.ui.setHubStatusBanner('无法连接外星前哨站本地后端服务，请确认 python3 -m backend.app 正在运行后刷新页面。');
    }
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
    this.outpostCanvas.setTheme(next.theme);
    this.engine.setTheme(next.theme);
    this.engine.setScreenShake(next.screen_shake);
    this.sound.setEnabled(next.sound_enabled);
    this.sound.setVolume(next.volume);
    this.ui.applyPreferencesUI(next);
  }

  _applyColonyState(nextState) {
    if (!nextState) return;
    this.colonyState = nextState;
    this.outpostCanvas.syncColonyState(nextState, this.catalog);
    if (this.catalog) {
      this.ui.renderOutpostHub(this.catalog, this.colonyState);
    }
  }

  /* ========================================================================
     Preferences & Mute
     ======================================================================== */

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
      this.outpostCanvas.setTheme(patch.theme);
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
    if (this._prefDebounceTimer) clearTimeout(this._prefDebounceTimer);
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
      console.warn('[NeonOutpost] Preference save warning:', err?.code || err?.message || err);
    }
  }

  /* ========================================================================
     Outpost Facility Upgrades
     ======================================================================== */

  async handleUpgradeFacility(facilityId) {
    if (!this.catalog || !this.colonyState) return;
    if (this.upgradingFacilities.has(facilityId)) return;

    this.sound.unlock();
    this.upgradingFacilities.add(facilityId);
    this.ui.setFacilityUpgrading(facilityId, true);
    this.ui.renderOutpostHub(this.catalog, this.colonyState);

    try {
      const res = await api.upgradeFacility(facilityId);
      if (res?.colony_state) {
        this._applyColonyState(res.colony_state);
      }
      const fac = (this.catalog.facilities || []).find((f) => f.id === facilityId);
      this.sound.playFacilityUpgrade(res?.new_level || 1);
      this.outpostCanvas.triggerUpgradePulse(facilityId);
      this.ui.showToast(`${fac?.name || facilityId} 已升至 Lv.${res?.new_level ?? ''}`);
      this.ui.setSyncStatus('ok', '已实时同步');
    } catch (err) {
      const code = err?.code || 'UPGRADE_FAILED';
      if (code === 'INSUFFICIENT_RESOURCES') {
        this.ui.showToast('晶能余额不足，出击采掘更多矿脉吧');
      } else if (code === 'PREREQUISITE_NOT_MET') {
        this.ui.showToast('尚未满足该设施的星域前置解锁条件');
      } else if (code === 'MAX_LEVEL_REACHED') {
        this.ui.showToast('该设施已达到最高等级');
      } else {
        this.ui.showToast(`升级失败：${err?.message || '请稍后重试'}`);
      }
      // Refresh authoritative state to ensure UI never drifts
      try {
        const fresh = await api.getColonyState();
        this._applyColonyState(fresh);
      } catch {
        // Ignore secondary refresh error
      }
    } finally {
      this.upgradingFacilities.delete(facilityId);
      this.ui.setFacilityUpgrading(facilityId, false);
      if (this.catalog && this.colonyState) {
        this.ui.renderOutpostHub(this.catalog, this.colonyState);
      }
    }
  }

  /* ========================================================================
     Sector Mission Lifecycle
     ======================================================================== */

  handleLaunchSector(sectorId) {
    if (!this.catalog || !this.colonyState) return;
    const sector = (this.catalog.sectors || []).find((s) => s.id === sectorId);
    const prog = (this.colonyState.sectors || []).find((s) => s.sector_id === sectorId);
    if (!sector || !prog?.unlocked) {
      this.ui.showToast('该星域尚未解锁');
      return;
    }

    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.closeDrawers();
    this.ui.closeSettlementModal();

    this.activeSector = sector;
    this.activeRunId = generateClientRunId(sector.id);
    this.pendingSettlementPayload = null;
    this.settlementInFlight = false;

    this.outpostCanvas.stop();
    this.ui.setView('mission');

    this.engine.startMission({
      sector,
      modifiers: this.colonyState.computed_modifiers,
      crystalCatalog: this.catalog.crystals,
    });
  }

  handleRestartMission() {
    if (!this.activeSector || this.settlementInFlight) return;
    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.hideWaveWarning();
    this.ui.closeSettlementModal();

    this.activeRunId = generateClientRunId(this.activeSector.id);
    this.pendingSettlementPayload = null;

    this.engine.startMission({
      sector: this.activeSector,
      modifiers: this.colonyState?.computed_modifiers,
      crystalCatalog: this.catalog?.crystals,
    });
    this.ui.showToast(`重新开启 Sector ${this.activeSector.order} · ${this.activeSector.name}`);
  }

  handleMissionPhaseChange(info) {
    if (info.phase === SECTOR_PHASES.WARNING) {
      this.ui.showWaveWarning(
        info.sector?.order || 1,
        Math.round((info.duration || 2.4) * 1000)
      );
    } else if (info.phase === SECTOR_PHASES.SURGE) {
      this.ui.hideWaveWarning();
    } else if (info.phase === SECTOR_PHASES.COOLDOWN) {
      this.ui.showToast('矿脉潮涌已过 · 6 秒收尾清场！', 2200);
    }
  }

  handleMissionCompleted() {
    this._settleActiveMission('completed');
  }

  handleRetreatMission() {
    if (!this.activeSector || this.settlementInFlight) return;
    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.hideWaveWarning();
    this.engine.pauseMissionForSettlement();
    this._settleActiveMission('retreated');
  }

  async _settleActiveMission(exitReason) {
    if (this.settlementInFlight || !this.activeSector) return;
    this.settlementInFlight = true;

    const rawPayload = this.engine.getMissionPayload({
      clientRunId: this.activeRunId,
      exitReason,
    });
    const payload = sanitizeMissionPayload(rawPayload, this.catalog);
    this.pendingSettlementPayload = payload;

    this.ui.openSettlementLoading();
    await this._submitPendingSettlement();
  }

  async _submitPendingSettlement() {
    if (!this.pendingSettlementPayload) {
      this.settlementInFlight = false;
      return;
    }

    try {
      const response = await api.submitMission(this.pendingSettlementPayload, this.catalog);
      this.pendingSettlementPayload = null;
      if (response?.colony_state) {
        this._applyColonyState(response.colony_state);
      }

      if (response?.mission?.cleared) {
        this.sound.playMissionVictory(response.mission.stars || 1);
      } else {
        this.sound.playMissionRetreat();
      }

      this.ui.showSettlementResult({
        response,
        sector: this.activeSector,
        catalog: this.catalog,
      });
      this.ui.setSyncStatus('ok', '结算已同步');
    } catch (err) {
      // Idempotent duplicate protection: if already submitted, refresh state and inform user
      if (err && err.code === 'DUPLICATE_RUN') {
        this.pendingSettlementPayload = null;
        try {
          const fresh = await api.getColonyState();
          this._applyColonyState(fresh);
        } catch {
          // Ignore refresh error
        }
        this.ui.showToast('本局数据已同步至殖民地主库');
        this.returnToOutpostHub();
        return;
      }

      this.ui.setSyncStatus('offline', '结算失败');
      this.ui.showSettlementError(
        `出击结算提交失败（${err?.code || 'NETWORK_ERROR'}）：${err?.message || '请检查本地服务是否运行'}`
      );
    } finally {
      this.settlementInFlight = false;
    }
  }

  async handleSettlementRetry() {
    if (this.settlementInFlight || !this.pendingSettlementPayload) return;
    this.settlementInFlight = true;
    this.ui.openSettlementLoading();
    await this._submitPendingSettlement();
  }

  returnToOutpostHub() {
    this.sound.unlock();
    this.sound.playUiClick();
    this.engine.stop();
    this.ui.closeSettlementModal();
    this.ui.setView('hub');
    this.outpostCanvas.start();
    if (this.catalog && this.colonyState) {
      this.ui.renderOutpostHub(this.catalog, this.colonyState);
    }
  }

  handleSettlementReplay() {
    if (!this.activeSector) {
      this.returnToOutpostHub();
      return;
    }
    this.handleLaunchSector(this.activeSector.id);
  }

  handleSettlementNextSector() {
    const nextId = this.activeSector?.next_sector_id;
    if (!nextId) {
      this.returnToOutpostHub();
      return;
    }
    this.handleLaunchSector(nextId);
  }

  /* ========================================================================
     Mission History Drawer & Colony Reset
     ======================================================================== */

  async refreshHistoryDrawer(sectorId = null) {
    this.ui.setHistoryLoading(true);
    this.ui.setHistoryError(null);

    try {
      const [stateRes, missionsRes] = await Promise.all([
        api.getColonyState(),
        api.getMissions({ limit: 15, sectorId }),
      ]);
      if (stateRes) {
        this._applyColonyState(stateRes);
      }
      this.ui.renderRecentMissions(missionsRes, this.catalog);
      this.ui.setSyncStatus('ok', '已实时同步');
    } catch {
      this.ui.setHistoryError('读取出击记录失败，请检查本地后端服务是否运行。');
      this.ui.setSyncStatus('offline', '连接异常');
    } finally {
      this.ui.setHistoryLoading(false);
    }
  }

  async handleResetColony() {
    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.setResetBusy(true);

    try {
      const res = await api.resetColony();
      if (res?.colony_state) {
        this._applyColonyState(res.colony_state);
      }
      this.ui.renderRecentMissions({ items: [], total: 0 }, this.catalog);
      this.ui.closeDrawers();
      this.ui.closeStarMap();
      this.ui.closeFacilityInspector();
      this.ui.hideBioPlotBubble(true);
      if (this.ui.activeView === 'mission') {
        this.returnToOutpostHub();
      }
      this.ui.showToast('殖民地存档已重置为初始状态（偏好设置已保留）');
      this.ui.setSyncStatus('ok', '已重置');
    } catch (err) {
      this.ui.showToast(`重置存档失败：${err?.message || '请稍后重试'}`);
    } finally {
      this.ui.setResetBusy(false);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new NeonOutpostApp();
  app.init();
});
