import { THEME_LIST, getTheme } from './themes.js';
import { WAVE_PHASES } from './waveManager.js';

const PHASE_META = Object.freeze({
  [WAVE_PHASES.CALM]: { label: '铺垫期', sub: 'CALM', cls: 'phase-calm' },
  [WAVE_PHASES.WARNING]: { label: '大波预警', sub: 'WARNING', cls: 'phase-warning' },
  [WAVE_PHASES.SURGE]: { label: '狂潮期', sub: 'SURGE', cls: 'phase-surge' },
});

const CRYSTAL_META = Object.freeze([
  { key: 'glass_shard', label: '轻脆晶片', colorClass: 'bar-glass' },
  { key: 'prism_block', label: '棱镜晶块', colorClass: 'bar-prism' },
  { key: 'titan_core', label: '重装晶核', colorClass: 'bar-titan' },
  { key: 'nova_core', label: '连锁爆破核', colorClass: 'bar-nova' },
]);

const GESTURE_META = Object.freeze([
  { key: 'smash', label: '点击重击 Smash', colorClass: 'bar-smash' },
  { key: 'slash', label: '激光切割 Slash', colorClass: 'bar-slash' },
  { key: 'shockwave', label: '蓄力冲击波 Shockwave', colorClass: 'bar-shockwave' },
]);

function formatNumber(n) {
  const num = Number.isFinite(n) ? Math.floor(n) : 0;
  return num.toLocaleString('en-US');
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(rem).padStart(2, '0')}s`;
  }
  return `${rem}s`;
}

function formatTimestamp(isoString) {
  if (!isoString) return '刚刚';
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${month}-${day} ${hh}:${mm}`;
  } catch {
    return isoString;
  }
}

export class UIController {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.activeDrawer = null; // 'stats' | 'settings' | null
    this._toastTimer = null;
    this._warningTimer = null;
    this._interactionCount = 0;

    this._cacheElements();
    this._buildThemeButtons();
    this._bindEvents();
  }

  _cacheElements() {
    this.el = {
      // HUD telemetry
      waveValue: document.getElementById('hud-wave-value'),
      phaseBadge: document.getElementById('hud-phase-badge'),
      phaseProgressFill: document.getElementById('hud-phase-progress'),
      scoreValue: document.getElementById('hud-score-value'),
      shatteredValue: document.getElementById('hud-shattered-value'),

      // Combo HUD
      comboPill: document.getElementById('hud-combo-pill'),
      comboValue: document.getElementById('hud-combo-value'),
      comboMult: document.getElementById('hud-combo-mult'),
      comboFeverTag: document.getElementById('hud-fever-tag'),
      comboBarFill: document.getElementById('hud-combo-bar'),

      // Top-right actions
      btnNewRun: document.getElementById('btn-new-run'),
      btnStats: document.getElementById('btn-stats'),
      btnSettings: document.getElementById('btn-settings'),
      btnMute: document.getElementById('btn-mute'),
      iconSoundOn: document.getElementById('icon-sound-on'),
      iconSoundOff: document.getElementById('icon-sound-off'),
      muteLabel: document.getElementById('mute-label'),

      // Central PVZ wave warning banner
      warningBanner: document.getElementById('wave-warning-banner'),
      warningSubtitle: document.getElementById('wave-warning-subtitle'),

      // Bottom subtle gesture hint & toast
      gestureHint: document.getElementById('gesture-hint'),
      toast: document.getElementById('ui-toast'),

      // Drawer backdrop
      backdrop: document.getElementById('drawer-backdrop'),

      // Stats Drawer
      drawerStats: document.getElementById('drawer-stats'),
      btnCloseStats: document.getElementById('btn-close-stats'),
      statsSyncPill: document.getElementById('stats-sync-pill'),
      statsError: document.getElementById('stats-error'),
      statsLoading: document.getElementById('stats-loading'),
      statTotalShattered: document.getElementById('stat-total-shattered'),
      statTodayShattered: document.getElementById('stat-today-shattered'),
      statBestCombo: document.getElementById('stat-best-combo'),
      statBestWave: document.getElementById('stat-best-wave'),
      statBestScore: document.getElementById('stat-best-score'),
      statTotalSessions: document.getElementById('stat-total-sessions'),
      statTotalDuration: document.getElementById('stat-total-duration'),
      crystalBars: document.getElementById('crystal-breakdown-bars'),
      gestureBars: document.getElementById('gesture-breakdown-bars'),
      recentList: document.getElementById('recent-sessions-list'),
      recentCount: document.getElementById('recent-sessions-count'),
      recentEmpty: document.getElementById('recent-sessions-empty'),

      // Two-step clear history
      btnClearHistory: document.getElementById('btn-clear-history'),
      clearConfirmBox: document.getElementById('clear-confirm-box'),
      btnClearConfirm: document.getElementById('btn-clear-confirm'),
      btnClearCancel: document.getElementById('btn-clear-cancel'),

      // Settings Drawer
      drawerSettings: document.getElementById('drawer-settings'),
      btnCloseSettings: document.getElementById('btn-close-settings'),
      themeGrid: document.getElementById('theme-selector-grid'),
      toggleSound: document.getElementById('toggle-sound'),
      sliderVolume: document.getElementById('slider-volume'),
      valueVolume: document.getElementById('value-volume'),
      sliderShake: document.getElementById('slider-shake'),
      valueShake: document.getElementById('value-shake'),
    };
  }

  _buildThemeButtons() {
    const grid = this.el.themeGrid;
    if (!grid) return;
    grid.replaceChildren();

    for (const theme of THEME_LIST) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-card';
      btn.dataset.themeId = theme.id;
      btn.setAttribute('aria-pressed', 'false');

      const swatches = document.createElement('div');
      swatches.className = 'theme-swatches';
      for (const hex of theme.swatches) {
        const dot = document.createElement('span');
        dot.className = 'theme-swatch-dot';
        dot.style.background = hex;
        dot.style.boxShadow = `0 0 10px ${hex}`;
        swatches.appendChild(dot);
      }

      const meta = document.createElement('div');
      meta.className = 'theme-card-meta';
      const title = document.createElement('span');
      title.className = 'theme-card-name';
      title.textContent = theme.name;
      const sub = document.createElement('span');
      sub.className = 'theme-card-sub';
      sub.textContent = theme.englishName;
      meta.append(title, sub);

      btn.append(swatches, meta);
      btn.addEventListener('click', () => {
        this.callbacks.onThemeSelect?.(theme.id);
      });
      grid.appendChild(btn);
    }
  }

  _bindEvents() {
    this.el.btnNewRun?.addEventListener('click', () => {
      this.callbacks.onNewRun?.();
    });

    this.el.btnStats?.addEventListener('click', () => {
      if (this.activeDrawer === 'stats') {
        this.closeDrawers();
      } else {
        this.openDrawer('stats');
      }
    });

    this.el.btnSettings?.addEventListener('click', () => {
      if (this.activeDrawer === 'settings') {
        this.closeDrawers();
      } else {
        this.openDrawer('settings');
      }
    });

    this.el.btnMute?.addEventListener('click', () => {
      this.callbacks.onToggleSound?.();
    });

    this.el.btnCloseStats?.addEventListener('click', () => this.closeDrawers());
    this.el.btnCloseSettings?.addEventListener('click', () => this.closeDrawers());
    this.el.backdrop?.addEventListener('click', () => this.closeDrawers());

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.activeDrawer) {
        this.closeDrawers();
      }
    });

    // Two-step clear history controls
    this.el.btnClearHistory?.addEventListener('click', () => {
      this._setClearConfirmVisible(true);
    });

    this.el.btnClearCancel?.addEventListener('click', () => {
      this._setClearConfirmVisible(false);
    });

    this.el.btnClearConfirm?.addEventListener('click', () => {
      this.callbacks.onConfirmClearHistory?.();
    });

    // Settings controls
    this.el.toggleSound?.addEventListener('change', (e) => {
      this.callbacks.onSoundEnabledChange?.(Boolean(e.target.checked));
    });

    this.el.sliderVolume?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      const val = Math.max(0, Math.min(1, pct / 100));
      if (this.el.valueVolume) {
        this.el.valueVolume.textContent = `${Math.round(pct)}%`;
      }
      this.callbacks.onVolumeChange?.(val);
    });

    this.el.sliderShake?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      const val = Math.max(0, Math.min(1, pct / 100));
      if (this.el.valueShake) {
        this.el.valueShake.textContent = `${Math.round(pct)}%`;
      }
      this.callbacks.onScreenShakeChange?.(val);
    });
  }

  noteUserInteract() {
    this._interactionCount += 1;
    if (this._interactionCount === 3 && this.el.gestureHint) {
      this.el.gestureHint.classList.add('is-subtle');
    }
  }

  openDrawer(name) {
    this.activeDrawer = name;
    this._setClearConfirmVisible(false);
    this.el.backdrop?.classList.add('is-open');

    const isStats = name === 'stats';
    const isSettings = name === 'settings';
    this.el.drawerStats?.classList.toggle('is-open', isStats);
    this.el.drawerStats?.setAttribute('aria-hidden', String(!isStats));
    this.el.drawerSettings?.classList.toggle('is-open', isSettings);
    this.el.drawerSettings?.setAttribute('aria-hidden', String(!isSettings));

    this.el.btnStats?.classList.toggle('is-active', isStats);
    this.el.btnSettings?.classList.toggle('is-active', isSettings);

    if (isStats) {
      this.callbacks.onOpenStatsDrawer?.();
    }
  }

  closeDrawers() {
    this.activeDrawer = null;
    this._setClearConfirmVisible(false);
    this.el.backdrop?.classList.remove('is-open');
    this.el.drawerStats?.classList.remove('is-open');
    this.el.drawerStats?.setAttribute('aria-hidden', 'true');
    this.el.drawerSettings?.classList.remove('is-open');
    this.el.drawerSettings?.setAttribute('aria-hidden', 'true');
    this.el.btnStats?.classList.remove('is-active');
    this.el.btnSettings?.classList.remove('is-active');
  }

  isStatsDrawerOpen() {
    return this.activeDrawer === 'stats';
  }

  _setClearConfirmVisible(visible) {
    if (!this.el.btnClearHistory || !this.el.clearConfirmBox) return;
    this.el.btnClearHistory.hidden = visible;
    this.el.clearConfirmBox.hidden = !visible;
  }

  setClearBusy(busy) {
    if (this.el.btnClearConfirm) {
      this.el.btnClearConfirm.disabled = busy;
      this.el.btnClearConfirm.textContent = busy ? '清空中…' : '确认清空';
    }
    if (this.el.btnClearCancel) {
      this.el.btnClearCancel.disabled = busy;
    }
    if (!busy) {
      this._setClearConfirmVisible(false);
    }
  }

  updateHud({ wave, phase, phaseProgress, score, shattered, combo, comboMultiplier, comboRemainingRatio, isFever }) {
    if (this.el.waveValue) {
      this.el.waveValue.textContent = `WAVE ${wave}`;
    }

    const meta = PHASE_META[phase] || PHASE_META[WAVE_PHASES.CALM];
    if (this.el.phaseBadge) {
      this.el.phaseBadge.textContent = meta.label;
      this.el.phaseBadge.className = `phase-badge ${meta.cls}`;
    }
    if (this.el.phaseProgressFill) {
      this.el.phaseProgressFill.style.width = `${Math.round(phaseProgress * 100)}%`;
      this.el.phaseProgressFill.className = `phase-progress-fill ${meta.cls}`;
    }

    if (this.el.scoreValue) {
      this.el.scoreValue.textContent = formatNumber(score);
    }
    if (this.el.shatteredValue) {
      this.el.shatteredValue.textContent = formatNumber(shattered);
    }

    if (this.el.comboPill) {
      const visible = combo >= 2;
      this.el.comboPill.classList.toggle('is-visible', visible);
      this.el.comboPill.classList.toggle('is-fever', isFever);
      if (visible) {
        if (this.el.comboValue) this.el.comboValue.textContent = `${combo}`;
        if (this.el.comboMult) this.el.comboMult.textContent = `×${comboMultiplier.toFixed(2).replace(/\.00$/, '')}`;
        if (this.el.comboFeverTag) this.el.comboFeverTag.hidden = !isFever;
        if (this.el.comboBarFill) {
          this.el.comboBarFill.style.width = `${Math.round(comboRemainingRatio * 100)}%`;
        }
      }
    }
  }

  showWaveWarning(wave, durationMs = 2600) {
    if (!this.el.warningBanner) return;
    if (this._warningTimer) {
      clearTimeout(this._warningTimer);
    }
    if (this.el.warningSubtitle) {
      this.el.warningSubtitle.textContent = `WAVE ${wave} · SURGE INCOMING`;
    }
    this.el.warningBanner.classList.add('is-visible');
    this.el.warningBanner.setAttribute('aria-hidden', 'false');

    this._warningTimer = setTimeout(() => {
      this.hideWaveWarning();
    }, durationMs);
  }

  hideWaveWarning() {
    if (this._warningTimer) {
      clearTimeout(this._warningTimer);
      this._warningTimer = null;
    }
    if (!this.el.warningBanner) return;
    this.el.warningBanner.classList.remove('is-visible');
    this.el.warningBanner.setAttribute('aria-hidden', 'true');
  }

  applyPreferencesUI({ theme, sound_enabled, volume, screen_shake }) {
    const activeTheme = getTheme(theme);
    const cards = this.el.themeGrid?.querySelectorAll('.theme-card') || [];
    for (const card of cards) {
      const selected = card.dataset.themeId === activeTheme.id;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    }

    const enabled = Boolean(sound_enabled);
    if (this.el.toggleSound) {
      this.el.toggleSound.checked = enabled;
    }
    if (this.el.iconSoundOn && this.el.iconSoundOff) {
      this.el.iconSoundOn.classList.toggle('is-hidden', !enabled);
      this.el.iconSoundOff.classList.toggle('is-hidden', enabled);
      if (enabled) {
        this.el.iconSoundOn.removeAttribute('hidden');
        this.el.iconSoundOff.setAttribute('hidden', '');
      } else {
        this.el.iconSoundOn.setAttribute('hidden', '');
        this.el.iconSoundOff.removeAttribute('hidden');
      }
    }
    if (this.el.muteLabel) {
      this.el.muteLabel.textContent = enabled ? '音效' : '已静音';
    }
    if (this.el.btnMute) {
      this.el.btnMute.classList.toggle('is-muted', !enabled);
      this.el.btnMute.setAttribute('aria-pressed', String(!enabled));
    }

    const volPct = Math.round(Math.max(0, Math.min(1, volume ?? 0.75)) * 100);
    if (this.el.sliderVolume) this.el.sliderVolume.value = String(volPct);
    if (this.el.valueVolume) this.el.valueVolume.textContent = `${volPct}%`;

    const shakePct = Math.round(Math.max(0, Math.min(1, screen_shake ?? 0.7)) * 100);
    if (this.el.sliderShake) this.el.sliderShake.value = String(shakePct);
    if (this.el.valueShake) this.el.valueShake.textContent = `${shakePct}%`;
  }

  setSyncStatus(state, text) {
    if (!this.el.statsSyncPill) return;
    this.el.statsSyncPill.textContent = text;
    this.el.statsSyncPill.className = `sync-pill sync-${state}`;
  }

  setStatsLoading(loading) {
    if (this.el.statsLoading) {
      this.el.statsLoading.hidden = !loading;
    }
  }

  setStatsError(message) {
    if (!this.el.statsError) return;
    if (message) {
      this.el.statsError.textContent = message;
      this.el.statsError.hidden = false;
    } else {
      this.el.statsError.hidden = true;
    }
  }

  renderStatsSummary(summary) {
    if (!summary) return;
    if (this.el.statTotalShattered) this.el.statTotalShattered.textContent = formatNumber(summary.total_shattered);
    if (this.el.statTodayShattered) this.el.statTodayShattered.textContent = formatNumber(summary.today_shattered);
    if (this.el.statBestCombo) this.el.statBestCombo.textContent = formatNumber(summary.best_combo);
    if (this.el.statBestWave) this.el.statBestWave.textContent = summary.best_wave > 0 ? `W${summary.best_wave}` : '—';
    if (this.el.statBestScore) this.el.statBestScore.textContent = formatNumber(summary.best_score);
    if (this.el.statTotalSessions) this.el.statTotalSessions.textContent = formatNumber(summary.total_sessions);
    if (this.el.statTotalDuration) this.el.statTotalDuration.textContent = formatDuration(summary.total_duration_sec);

    this._renderBreakdownBars(this.el.crystalBars, CRYSTAL_META, summary.crystals || {});
    this._renderBreakdownBars(this.el.gestureBars, GESTURE_META, summary.gestures || {});
  }

  _renderBreakdownBars(container, metaList, countsObj) {
    if (!container) return;
    container.replaceChildren();
    const total = metaList.reduce((acc, item) => acc + (countsObj[item.key] || 0), 0);

    for (const item of metaList) {
      const value = countsObj[item.key] || 0;
      const pct = total > 0 ? Math.round((value / total) * 100) : 0;

      const row = document.createElement('div');
      row.className = 'breakdown-row';

      const header = document.createElement('div');
      header.className = 'breakdown-row-head';
      const label = document.createElement('span');
      label.className = 'breakdown-label';
      label.textContent = item.label;
      const count = document.createElement('span');
      count.className = 'breakdown-value';
      count.textContent = `${formatNumber(value)} (${pct}%)`;
      header.append(label, count);

      const track = document.createElement('div');
      track.className = 'breakdown-track';
      const fill = document.createElement('div');
      fill.className = `breakdown-fill ${item.colorClass}`;
      fill.style.width = `${pct}%`;
      track.appendChild(fill);

      row.append(header, track);
      container.appendChild(row);
    }
  }

  renderRecentSessions(sessionsResp) {
    const list = this.el.recentList;
    if (!list) return;
    list.replaceChildren();

    const items = Array.isArray(sessionsResp?.items) ? sessionsResp.items : [];
    const total = Number.isFinite(sessionsResp?.total) ? sessionsResp.total : items.length;

    if (this.el.recentCount) {
      this.el.recentCount.textContent = total > 0 ? `共 ${formatNumber(total)} 局` : '0 局';
    }

    if (this.el.recentEmpty) {
      this.el.recentEmpty.hidden = items.length > 0;
    }

    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'session-item';

      const theme = getTheme(item.theme);

      const topRow = document.createElement('div');
      topRow.className = 'session-item-top';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'session-item-title';

      const dot = document.createElement('span');
      dot.className = 'session-theme-dot';
      dot.style.background = theme.swatches[0];
      dot.style.boxShadow = `0 0 8px ${theme.swatches[0]}`;
      dot.title = theme.name;

      const waveTag = document.createElement('span');
      waveTag.className = 'session-wave-tag';
      waveTag.textContent = `Wave ${item.max_wave}`;

      const scoreText = document.createElement('span');
      scoreText.className = 'session-score';
      scoreText.textContent = `${formatNumber(item.score)} pts`;

      leftGroup.append(dot, waveTag, scoreText);

      const timeText = document.createElement('span');
      timeText.className = 'session-time';
      timeText.textContent = formatTimestamp(item.updated_at || item.created_at);

      topRow.append(leftGroup, timeText);

      const metaRow = document.createElement('div');
      metaRow.className = 'session-item-meta';

      const m1 = document.createElement('span');
      m1.textContent = `击碎 ${formatNumber(item.shattered_total)}`;
      const m2 = document.createElement('span');
      m2.textContent = `最高连击 ${formatNumber(item.max_combo)}`;
      const m3 = document.createElement('span');
      m3.textContent = `时长 ${formatDuration(item.duration_sec)}`;

      metaRow.append(m1, m2, m3);
      card.append(topRow, metaRow);
      list.appendChild(card);
    }
  }

  showToast(message, durationMs = 2200) {
    if (!this.el.toast) return;
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
    }
    this.el.toast.textContent = message;
    this.el.toast.classList.add('is-visible');
    this._toastTimer = setTimeout(() => {
      this.el.toast.classList.remove('is-visible');
      this._toastTimer = null;
    }, durationMs);
  }
}
