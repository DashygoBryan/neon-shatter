/**
 * Neon Shatter: Outpost (V2.0) — UI Controller.
 * Dynamically renders Outpost Hub (resources, 6 sectors, 4 facilities),
 * Mission HUD (4-phase telemetry, 1★/2★/3★ energy quota tank, combo/fever),
 * Mission Settlement Modal, Mission History Drawer, and Settings/Reset Drawer.
 */

import { SECTOR_PHASES } from './sectorRunner.js';
import { THEME_LIST, getTheme } from './themes.js';

const PHASE_META = Object.freeze({
  [SECTOR_PHASES.CALM]: { label: '铺垫采掘', cls: 'phase-calm' },
  [SECTOR_PHASES.WARNING]: { label: '矿脉预警', cls: 'phase-warning' },
  [SECTOR_PHASES.SURGE]: { label: '狂潮爆发', cls: 'phase-surge' },
  [SECTOR_PHASES.COOLDOWN]: { label: '收尾清场', cls: 'phase-cooldown' },
  [SECTOR_PHASES.FINISHED]: { label: '采掘结算', cls: 'phase-cooldown' },
});

function formatNumber(n) {
  const num = Number.isFinite(n) ? Math.floor(n) : 0;
  return num.toLocaleString('en-US');
}

function formatTimer(sec) {
  const s = Math.max(0, Math.ceil(Number.isFinite(sec) ? sec : 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins > 0) return `${mins}m ${String(rem).padStart(2, '0')}s`;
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

function createSvgIcon(paths) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const node = document.createElementNS(svgNS, spec.tag);
    for (const [k, v] of Object.entries(spec.attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}

function createFacilityIcon(category) {
  if (category === 'combat') {
    return createSvgIcon([
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '7' } },
      { tag: 'line', attrs: { x1: '12', y1: '2', x2: '12', y2: '6' } },
      { tag: 'line', attrs: { x1: '12', y1: '18', x2: '12', y2: '22' } },
      { tag: 'line', attrs: { x1: '2', y1: '12', x2: '6', y2: '12' } },
      { tag: 'line', attrs: { x1: '18', y1: '12', x2: '22', y2: '12' } },
    ]);
  }
  if (category === 'economy') {
    return createSvgIcon([
      { tag: 'polygon', attrs: { points: '13 2 3 14 12 14 11 22 21 10 12 10 13 2' } },
    ]);
  }
  if (category === 'synergy') {
    return createSvgIcon([
      { tag: 'path', attrs: { d: 'M12 2v20' } },
      { tag: 'path', attrs: { d: 'M8 8a5.6 5.6 0 0 1 8 0' } },
      { tag: 'path', attrs: { d: 'M5 5a9.9 9.9 0 0 1 14 0' } },
      { tag: 'polygon', attrs: { points: '9 21 12 14 15 21' } },
    ]);
  }
  // automation / orbital_harvester
  return createSvgIcon([
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
    { tag: 'ellipse', attrs: { cx: '12', cy: '12', rx: '10', ry: '4.5', transform: 'rotate(-24 12 12)' } },
    { tag: 'line', attrs: { x1: '12', y1: '15', x2: '12', y2: '22' } },
  ]);
}

export class UIController {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.activeView = 'hub';
    this.activeDrawer = null; // 'history' | 'settings' | null
    this.historyFilterSectorId = null;

    this._toastTimer = null;
    this._warningTimer = null;
    this._orbPulseTimer = null;
    this._interactionCount = 0;
    this._renderedStarThresholdsKey = '';
    this._upgradingFacilityIds = new Set();

    this._cacheElements();
    this._buildThemeButtons();
    this._bindEvents();
  }

  _cacheElements() {
    this.el = {
      viewHub: document.getElementById('view-hub'),
      viewMission: document.getElementById('view-mission'),

      // Hub header & overview
      hubResourcesBar: document.getElementById('hub-resources-bar'),
      hubColonyLevel: document.getElementById('hub-colony-level'),
      hubTotalStars: document.getElementById('hub-total-stars'),
      hubStatusBanner: document.getElementById('hub-status-banner'),
      hubSectorsProgress: document.getElementById('hub-sectors-progress'),
      hubModifiersStrip: document.getElementById('hub-modifiers-strip'),
      hubSectorsGrid: document.getElementById('hub-sectors-grid'),
      hubUpgradeableBadge: document.getElementById('hub-upgradeable-badge'),
      hubFacilitiesList: document.getElementById('hub-facilities-list'),

      // Hub topbar buttons
      btnHubHistory: document.getElementById('btn-hub-history'),
      btnHubSettings: document.getElementById('btn-hub-settings'),

      // All mute buttons (Hub + Mission)
      muteButtons: Array.from(document.querySelectorAll('.js-mute-btn')),

      // Mission HUD
      hudSectorTitle: document.getElementById('hud-sector-title'),
      hudPhaseBadge: document.getElementById('hud-phase-badge'),
      hudTimerValue: document.getElementById('hud-timer-value'),
      hudOrbitalBadge: document.getElementById('hud-orbital-badge'),
      hudPhaseProgress: document.getElementById('hud-phase-progress'),
      missionEnergyPill: document.getElementById('mission-energy-pill'),
      hudEnergyCurrent: document.getElementById('hud-energy-current'),
      hudEnergyTarget: document.getElementById('hud-energy-target'),
      hudFeverEnergyTag: document.getElementById('hud-fever-energy-tag'),
      hudScoreValue: document.getElementById('hud-score-value'),
      hudShatteredValue: document.getElementById('hud-shattered-value'),
      hudEnergyFill: document.getElementById('hud-energy-fill'),
      hudStarMarkers: document.getElementById('hud-star-markers'),

      // Combo HUD
      comboPill: document.getElementById('hud-combo-pill'),
      comboValue: document.getElementById('hud-combo-value'),
      comboMult: document.getElementById('hud-combo-mult'),
      comboFeverTag: document.getElementById('hud-fever-tag'),
      comboBarFill: document.getElementById('hud-combo-bar'),

      // Mission action buttons
      btnMissionRestart: document.getElementById('btn-mission-restart'),
      btnMissionRetreat: document.getElementById('btn-mission-retreat'),
      btnMissionSettings: document.getElementById('btn-mission-settings'),

      // Warning banner & bottom gesture hint
      warningBanner: document.getElementById('wave-warning-banner'),
      warningSubtitle: document.getElementById('wave-warning-subtitle'),
      gestureHint: document.getElementById('gesture-hint'),
      hintOrbitalSep: document.getElementById('hint-orbital-sep'),
      hintOrbitalText: document.getElementById('hint-orbital-text'),

      // Settlement modal
      settlementModal: document.getElementById('settlement-modal'),
      settlementLoading: document.getElementById('settlement-loading'),
      settlementErrorBox: document.getElementById('settlement-error-box'),
      settlementErrorMsg: document.getElementById('settlement-error-msg'),
      btnSettlementRetry: document.getElementById('btn-settlement-retry'),
      btnSettlementErrorHub: document.getElementById('btn-settlement-error-hub'),
      settlementContent: document.getElementById('settlement-content'),
      settlementSectorTag: document.getElementById('settlement-sector-tag'),
      settlementTitle: document.getElementById('settlement-title'),
      settlementSubtitle: document.getElementById('settlement-subtitle'),
      settlementStars: document.getElementById('settlement-stars'),
      settlementUnlockBanner: document.getElementById('settlement-unlock-banner'),
      settleBaseEnergy: document.getElementById('settle-base-energy'),
      settleFeverRow: document.getElementById('settle-fever-row'),
      settleFeverEnergy: document.getElementById('settle-fever-energy'),
      settleFirstClearRow: document.getElementById('settle-first-clear-row'),
      settleFirstClearEnergy: document.getElementById('settle-first-clear-energy'),
      settleTotalEnergy: document.getElementById('settle-total-energy'),
      settleColonyBalance: document.getElementById('settle-colony-balance'),
      settleScore: document.getElementById('settle-score'),
      settleShattered: document.getElementById('settle-shattered'),
      settleCombo: document.getElementById('settle-combo'),
      settleOrbital: document.getElementById('settle-orbital'),
      btnSettleHub: document.getElementById('btn-settle-hub'),
      settleUpgradeDot: document.getElementById('settle-upgrade-dot'),
      btnSettleReplay: document.getElementById('btn-settle-replay'),
      btnSettleNext: document.getElementById('btn-settle-next'),

      // Toast & Drawer backdrop
      toast: document.getElementById('ui-toast'),
      backdrop: document.getElementById('drawer-backdrop'),

      // History drawer
      drawerHistory: document.getElementById('drawer-history'),
      btnCloseHistory: document.getElementById('btn-close-history'),
      historySyncPill: document.getElementById('history-sync-pill'),
      historyError: document.getElementById('history-error'),
      historyLoading: document.getElementById('history-loading'),
      statTotalShattered: document.getElementById('stat-total-shattered'),
      statTodayShattered: document.getElementById('stat-today-shattered'),
      statMissionsClears: document.getElementById('stat-missions-clears'),
      statBestCombo: document.getElementById('stat-best-combo'),
      statBestScore: document.getElementById('stat-best-score'),
      historySectorFilters: document.getElementById('history-sector-filters'),
      recentMissionsCount: document.getElementById('recent-missions-count'),
      recentMissionsEmpty: document.getElementById('recent-missions-empty'),
      recentMissionsList: document.getElementById('recent-missions-list'),

      // Settings drawer
      drawerSettings: document.getElementById('drawer-settings'),
      btnCloseSettings: document.getElementById('btn-close-settings'),
      themeGrid: document.getElementById('theme-selector-grid'),
      toggleSound: document.getElementById('toggle-sound'),
      sliderVolume: document.getElementById('slider-volume'),
      valueVolume: document.getElementById('value-volume'),
      sliderShake: document.getElementById('slider-shake'),
      valueShake: document.getElementById('value-shake'),
      settingsCombatLegend: document.getElementById('settings-combat-legend'),

      // Two-step colony reset
      btnResetColony: document.getElementById('btn-reset-colony'),
      resetConfirmBox: document.getElementById('reset-confirm-box'),
      btnResetConfirm: document.getElementById('btn-reset-confirm'),
      btnResetCancel: document.getElementById('btn-reset-cancel'),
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
    this.el.btnHubHistory?.addEventListener('click', () => {
      if (this.activeDrawer === 'history') this.closeDrawers();
      else this.openDrawer('history');
    });

    const toggleSettings = () => {
      if (this.activeDrawer === 'settings') this.closeDrawers();
      else this.openDrawer('settings');
    };
    this.el.btnHubSettings?.addEventListener('click', toggleSettings);
    this.el.btnMissionSettings?.addEventListener('click', toggleSettings);

    for (const btn of this.el.muteButtons) {
      btn.addEventListener('click', () => {
        this.callbacks.onToggleSound?.();
      });
    }

    this.el.btnMissionRestart?.addEventListener('click', () => {
      this.callbacks.onRestartMission?.();
    });

    this.el.btnMissionRetreat?.addEventListener('click', () => {
      this.callbacks.onRetreatMission?.();
    });

    this.el.btnSettleHub?.addEventListener('click', () => {
      this.callbacks.onSettlementReturnHub?.();
    });
    this.el.btnSettleReplay?.addEventListener('click', () => {
      this.callbacks.onSettlementReplay?.();
    });
    this.el.btnSettleNext?.addEventListener('click', () => {
      this.callbacks.onSettlementNextSector?.();
    });
    this.el.btnSettlementRetry?.addEventListener('click', () => {
      this.callbacks.onSettlementRetry?.();
    });
    this.el.btnSettlementErrorHub?.addEventListener('click', () => {
      this.callbacks.onSettlementReturnHub?.();
    });

    this.el.btnCloseHistory?.addEventListener('click', () => this.closeDrawers());
    this.el.btnCloseSettings?.addEventListener('click', () => this.closeDrawers());
    this.el.backdrop?.addEventListener('click', () => this.closeDrawers());

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.activeDrawer) {
        this.closeDrawers();
      }
    });

    // Two-step colony reset
    this.el.btnResetColony?.addEventListener('click', () => {
      this._setResetConfirmVisible(true);
    });
    this.el.btnResetCancel?.addEventListener('click', () => {
      this._setResetConfirmVisible(false);
    });
    this.el.btnResetConfirm?.addEventListener('click', () => {
      this.callbacks.onConfirmResetColony?.();
    });

    // Preferences controls
    this.el.toggleSound?.addEventListener('change', (e) => {
      this.callbacks.onSoundEnabledChange?.(Boolean(e.target.checked));
    });
    this.el.sliderVolume?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      const val = Math.max(0, Math.min(1, pct / 100));
      if (this.el.valueVolume) this.el.valueVolume.textContent = `${Math.round(pct)}%`;
      this.callbacks.onVolumeChange?.(val);
    });
    this.el.sliderShake?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      const val = Math.max(0, Math.min(1, pct / 100));
      if (this.el.valueShake) this.el.valueShake.textContent = `${Math.round(pct)}%`;
      this.callbacks.onScreenShakeChange?.(val);
    });
  }

  setView(viewName) {
    this.activeView = viewName === 'mission' ? 'mission' : 'hub';
    document.body.dataset.view = this.activeView;
    const isHub = this.activeView === 'hub';
    if (this.el.viewHub) this.el.viewHub.hidden = !isHub;
    if (this.el.viewMission) this.el.viewMission.hidden = isHub;
    if (isHub) {
      this.hideWaveWarning();
      this.closeSettlementModal();
    } else {
      this._interactionCount = 0;
      this.el.gestureHint?.classList.remove('is-subtle');
    }
  }

  noteUserInteract() {
    this._interactionCount += 1;
    if (this._interactionCount === 3 && this.el.gestureHint) {
      this.el.gestureHint.classList.add('is-subtle');
    }
  }

  setHubStatusBanner(message) {
    if (!this.el.hubStatusBanner) return;
    if (message) {
      this.el.hubStatusBanner.textContent = message;
      this.el.hubStatusBanner.hidden = false;
    } else {
      this.el.hubStatusBanner.hidden = true;
    }
  }

  setFacilityUpgrading(facilityId, busy) {
    if (busy) this._upgradingFacilityIds.add(facilityId);
    else this._upgradingFacilityIds.delete(facilityId);
  }

  /**
   * Renders the full Outpost Hub from authoritative backend catalog + colonyState.
   */
  renderOutpostHub(catalog, colonyState) {
    if (!catalog || !colonyState) return;

    this._renderResourcesBar(catalog, colonyState);
    this._renderColonyOverviewHeader(catalog, colonyState);
    this._renderModifiersStrip(colonyState.computed_modifiers);
    this._renderSectorCards(catalog, colonyState);
    this._renderFacilityCards(catalog, colonyState);
    this._renderSettingsCombatLegend(colonyState.computed_modifiers);
    this._renderHistoryStats(colonyState.stats);
    this._renderHistoryFilterPills(catalog);
  }

  _renderResourcesBar(catalog, colonyState) {
    const bar = this.el.hubResourcesBar;
    if (!bar) return;
    bar.replaceChildren();

    const resourcesCatalog = Array.isArray(catalog.resources) ? catalog.resources : [];
    const balances = colonyState.resources || {};

    for (const res of resourcesCatalog) {
      const stateEntry = balances[res.id] || { amount: 0, total_earned: 0 };
      const pill = document.createElement('div');
      pill.className = 'resource-pill';
      pill.title = `${res.name}（累计采集 ${formatNumber(stateEntry.total_earned)}）`;

      const unit = document.createElement('span');
      unit.className = 'resource-unit';
      unit.textContent = res.unit || '⚡';

      const meta = document.createElement('div');
      meta.className = 'resource-meta';

      const name = document.createElement('span');
      name.className = 'resource-name';
      name.textContent = `${res.name} ${res.code || ''}`.trim();

      const amount = document.createElement('span');
      amount.className = 'resource-amount';
      amount.dataset.resourceId = res.id;
      amount.textContent = formatNumber(stateEntry.amount);

      meta.append(name, amount);
      pill.append(unit, meta);
      bar.appendChild(pill);
    }
  }

  _renderColonyOverviewHeader(catalog, colonyState) {
    if (this.el.hubColonyLevel) {
      this.el.hubColonyLevel.textContent = `Lv.${colonyState.colony_level} / ${colonyState.max_colony_level}`;
    }
    const stats = colonyState.stats || {};
    if (this.el.hubTotalStars) {
      this.el.hubTotalStars.textContent = `★ ${stats.total_stars ?? 0} / ${stats.max_stars ?? 18}`;
    }
    if (this.el.hubSectorsProgress) {
      this.el.hubSectorsProgress.textContent = `已通关 ${stats.sectors_cleared ?? 0} / ${
        stats.total_sectors ?? (catalog.sectors?.length || 6)
      }`;
    }
  }

  _renderModifiersStrip(mods) {
    const strip = this.el.hubModifiersStrip;
    if (!strip || !mods) return;
    strip.replaceChildren();

    const chips = [
      { text: `火力 ×${Number(mods.damage_multiplier ?? 1).toFixed(1)}` },
      { text: `晶能 ×${Number(mods.energy_multiplier ?? 1).toFixed(1)}` },
      { text: `连击 ${Number(mods.combo_window_sec ?? 2.2).toFixed(1)}s` },
      mods.orbital_enabled
        ? {
            text: `轨道激光 ${mods.orbital_beams}束/${mods.orbital_interval_sec}s`,
            orbitalOn: true,
          }
        : { text: '轨道未部署' },
    ];

    for (const c of chips) {
      const span = document.createElement('span');
      span.className = c.orbitalOn ? 'mod-chip is-orbital-on' : 'mod-chip';
      span.textContent = c.text;
      strip.appendChild(span);
    }
  }

  _renderSectorCards(catalog, colonyState) {
    const grid = this.el.hubSectorsGrid;
    if (!grid) return;
    grid.replaceChildren();

    const progressMap = new Map();
    for (const sp of colonyState.sectors || []) {
      progressMap.set(sp.sector_id, sp);
    }
    const resourceUnit = catalog.resources?.[0]?.unit || '⚡';

    for (const sector of catalog.sectors || []) {
      const prog = progressMap.get(sector.id) || {
        unlocked: sector.order === 1,
        cleared: false,
        first_clear_claimed: false,
        best_energy: 0,
        best_stars: 0,
      };

      const card = document.createElement('article');
      card.className = 'sector-card';
      card.dataset.sectorId = sector.id;
      if (!prog.unlocked) card.classList.add('is-locked');
      if (prog.cleared) card.classList.add('is-cleared');

      const top = document.createElement('div');
      top.className = 'sector-card-top';

      const titleCol = document.createElement('div');
      const code = document.createElement('div');
      code.className = 'sector-code';
      code.textContent = `SECTOR 0${sector.order}`;
      const name = document.createElement('h3');
      name.className = 'sector-name';
      name.textContent = sector.name;
      const sub = document.createElement('div');
      sub.className = 'sector-subtitle';
      sub.textContent = sector.subtitle;
      titleCol.append(code, name, sub);

      const starsWrap = document.createElement('div');
      starsWrap.className = 'sector-stars';
      starsWrap.setAttribute('aria-label', `最高 ${prog.best_stars} 星`);
      for (let i = 1; i <= 3; i++) {
        const star = document.createElement('span');
        star.className = i <= prog.best_stars ? 'star-pip is-lit' : 'star-pip';
        star.textContent = '★';
        starsWrap.appendChild(star);
      }

      top.append(titleCol, starsWrap);

      const desc = document.createElement('p');
      desc.className = 'sector-desc';
      desc.textContent = sector.description;

      const tags = document.createElement('div');
      tags.className = 'sector-tags';
      const tagItems = [
        { text: `硬度 ×${sector.hp_multiplier}` },
        { text: `晶能 ×${sector.energy_multiplier}` },
        { text: `时长 ${sector.duration_sec}s` },
        { text: `配额 ${resourceUnit}${formatNumber(sector.target_energy)}`, quota: true },
      ];
      for (const ti of tagItems) {
        const tag = document.createElement('span');
        tag.className = ti.quota ? 'sector-tag sector-tag-quota' : 'sector-tag';
        tag.textContent = ti.text;
        tags.appendChild(tag);
      }

      const rewardRow = document.createElement('div');
      rewardRow.className = 'sector-reward-row';

      const fcAmount = sector.first_clear_rewards?.energy ?? 0;
      const fcBadge = document.createElement('span');
      fcBadge.className = prog.first_clear_claimed ? 'first-clear-badge is-claimed' : 'first-clear-badge';
      fcBadge.textContent = prog.first_clear_claimed
        ? '首通奖励已领 ✓'
        : `首通奖励 +${resourceUnit}${formatNumber(fcAmount)}`;

      const bestText = document.createElement('span');
      bestText.className = 'sector-best';
      bestText.textContent = prog.best_energy > 0 ? `最高 ${resourceUnit}${formatNumber(prog.best_energy)}` : '未采掘';

      rewardRow.append(fcBadge, bestText);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sector-launch-btn';
      btn.dataset.sectorId = sector.id;
      if (prog.unlocked) {
        btn.textContent = prog.cleared ? '再次出击采掘' : '出击采掘';
        btn.addEventListener('click', () => {
          this.callbacks.onLaunchSector?.(sector.id);
        });
      } else {
        btn.disabled = true;
        btn.textContent = `🔒 需先通关 Sector 0${sector.order - 1}`;
      }

      card.append(top, desc, tags, rewardRow, btn);
      grid.appendChild(card);
    }
  }

  _renderFacilityCards(catalog, colonyState) {
    const list = this.el.hubFacilitiesList;
    if (!list) return;
    list.replaceChildren();

    const stateMap = new Map();
    for (const f of colonyState.facilities || []) {
      stateMap.set(f.facility_id, f);
    }
    const sectorMap = new Map();
    for (const s of catalog.sectors || []) {
      sectorMap.set(s.id, s);
    }
    const resMap = new Map();
    for (const r of catalog.resources || []) {
      resMap.set(r.id, r);
    }
    const balances = colonyState.resources || {};

    let upgradeableCount = 0;

    for (const fac of catalog.facilities || []) {
      const fState = stateMap.get(fac.id) || {
        level: fac.initial_level,
        max_level: fac.max_level,
        can_upgrade: false,
        upgrade_block_reason: 'INSUFFICIENT_RESOURCES',
        next_level_cost: null,
        prerequisites_met: true,
      };

      if (fState.can_upgrade) upgradeableCount += 1;

      const isMaxed = fState.level >= fState.max_level;
      const isBusy = this._upgradingFacilityIds.has(fac.id);

      const card = document.createElement('article');
      card.className = 'facility-card';
      card.dataset.facilityId = fac.id;
      if (fState.can_upgrade) card.classList.add('can-upgrade');
      if (isMaxed) card.classList.add('is-maxed');

      // Header
      const head = document.createElement('div');
      head.className = 'facility-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'facility-title-wrap';

      const iconBox = document.createElement('div');
      iconBox.className = 'facility-icon';
      iconBox.appendChild(createFacilityIcon(fac.category));

      const nameCol = document.createElement('div');
      const nameEl = document.createElement('h3');
      nameEl.className = 'facility-name';
      nameEl.textContent = fac.name;
      const subEl = document.createElement('div');
      subEl.className = 'facility-sub';
      subEl.textContent = fac.subtitle;
      nameCol.append(nameEl, subEl);

      titleWrap.append(iconBox, nameCol);

      const lvBadge = document.createElement('span');
      lvBadge.className = 'facility-level-badge';
      if (isMaxed) {
        lvBadge.classList.add('is-maxed');
        lvBadge.textContent = `Lv.${fState.level} MAX`;
      } else if (fState.level === 0) {
        lvBadge.classList.add('is-unbuilt');
        lvBadge.textContent = '未建成 Lv.0';
      } else {
        lvBadge.textContent = `Lv.${fState.level} / ${fState.max_level}`;
      }

      head.append(titleWrap, lvBadge);

      // 5 Level Pips
      const pips = document.createElement('div');
      pips.className = 'level-pips';
      for (let i = 1; i <= fState.max_level; i++) {
        const pip = document.createElement('span');
        pip.className = i <= fState.level ? 'level-pip is-filled' : 'level-pip';
        pips.appendChild(pip);
      }

      // Current & Next Level Effect Summary
      const currentDef = (fac.levels || []).find((lv) => lv.level === fState.level);
      const nextDef = (fac.levels || []).find((lv) => lv.level === fState.level + 1);

      const effects = document.createElement('div');
      effects.className = 'facility-effects';

      const currLine = document.createElement('div');
      currLine.className = 'effect-current';
      currLine.textContent = `当前：${currentDef?.summary || fac.description}`;
      effects.appendChild(currLine);

      if (nextDef) {
        const nextLine = document.createElement('div');
        nextLine.className = 'effect-next';
        nextLine.textContent = `下级：${nextDef.summary}`;
        effects.appendChild(nextLine);
      }

      card.append(head, pips, effects);

      // Prerequisite notice if blocked by prerequisite
      if (!isMaxed && fState.upgrade_block_reason === 'PREREQUISITE_NOT_MET') {
        const reqSectors = fac.unlock_requirements?.cleared_sectors || [];
        const sectorNames = reqSectors.map((sid) => {
          const s = sectorMap.get(sid);
          return s ? `Sector ${s.order} · ${s.name}` : sid;
        });
        const warn = document.createElement('div');
        warn.className = 'facility-prereq-warn';
        warn.textContent = `解锁前置：需先通关 ${sectorNames.join('、') || '前置星域'}`;
        card.appendChild(warn);
      }

      // Footer: Cost chips + Upgrade button
      const footer = document.createElement('div');
      footer.className = 'facility-footer';

      const costChips = document.createElement('div');
      costChips.className = 'cost-chips';

      let maxShortfall = 0;
      if (fState.next_level_cost && !isMaxed) {
        for (const [resId, required] of Object.entries(fState.next_level_cost)) {
          const resMeta = resMap.get(resId) || { unit: '⚡', name: resId };
          const avail = balances[resId]?.amount ?? 0;
          const isShort = avail < required;
          if (isShort) maxShortfall = Math.max(maxShortfall, required - avail);

          const chip = document.createElement('span');
          chip.className = isShort ? 'cost-chip is-short' : 'cost-chip';
          chip.textContent = `${resMeta.unit} ${formatNumber(required)}`;
          costChips.appendChild(chip);
        }
      } else if (isMaxed) {
        const chip = document.createElement('span');
        chip.className = 'cost-chip';
        chip.textContent = '已满级';
        costChips.appendChild(chip);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'facility-upgrade-btn';
      btn.dataset.facilityId = fac.id;

      if (isBusy) {
        btn.disabled = true;
        btn.textContent = '升级中…';
      } else if (isMaxed) {
        btn.disabled = true;
        btn.textContent = '已满级';
      } else if (fState.upgrade_block_reason === 'PREREQUISITE_NOT_MET') {
        btn.disabled = true;
        btn.textContent = '前置未解锁';
      } else if (!fState.can_upgrade) {
        btn.disabled = true;
        btn.textContent = maxShortfall > 0 ? `还差 ⚡${formatNumber(maxShortfall)}` : '资源不足';
      } else {
        btn.textContent = fState.level === 0 ? '立即建造' : `升至 Lv.${fState.level + 1}`;
        btn.addEventListener('click', () => {
          this.callbacks.onUpgradeFacility?.(fac.id);
        });
      }

      footer.append(costChips, btn);
      card.appendChild(footer);
      list.appendChild(card);
    }

    if (this.el.hubUpgradeableBadge) {
      this.el.hubUpgradeableBadge.hidden = upgradeableCount === 0;
      this.el.hubUpgradeableBadge.textContent = `${upgradeableCount} 项可升级`;
    }
  }

  _renderSettingsCombatLegend(mods) {
    const container = this.el.settingsCombatLegend;
    if (!container || !mods) return;
    container.replaceChildren();

    const items = [
      {
        title: `短按 · 重击 Smash（${mods.smash_damage} 伤害）`,
        desc: '单点破甲重击，高伤害击碎重装晶核',
      },
      {
        title: `拖动 · 激光切割 Slash（${mods.slash_damage} 伤害）`,
        desc: '高速发光刃迹连切，收割密集矿脉',
      },
      {
        title: `长按松开 · 蓄力冲击波（${mods.shockwave_min_damage}~${mods.shockwave_max_damage} 伤害）`,
        desc: '收束能量环，松手释放大范围清屏冲击波',
      },
      {
        title: mods.orbital_enabled
          ? `轨道采集阵列（每 ${mods.orbital_interval_sec}s · ${mods.orbital_beams} 束 · ${mods.orbital_damage} 伤害）`
          : '轨道采集阵列（未部署）',
        desc: mods.orbital_enabled
          ? '战场自动锁定高价值晶块发射高能轨道激光'
          : '通关 Sector 1 后可在基地建造，解锁自动激光支援',
      },
    ];

    for (const item of items) {
      const box = document.createElement('div');
      box.className = 'legend-item';
      const t = document.createElement('span');
      t.className = 'legend-title';
      t.textContent = item.title;
      const d = document.createElement('span');
      d.className = 'legend-desc';
      d.textContent = item.desc;
      box.append(t, d);
      container.appendChild(box);
    }
  }

  /**
   * Returns screen coordinates of the top-center Energy Quota Tank for flying Energy Orbs.
   */
  getEnergyTankAnchor() {
    const el = this.el.missionEnergyPill;
    if (!el || this.activeView !== 'mission') {
      return { x: window.innerWidth * 0.5, y: 38 };
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return { x: window.innerWidth * 0.5, y: 38 };
    }
    return {
      x: rect.left + rect.width * 0.5,
      y: rect.top + rect.height * 0.5,
    };
  }

  pulseEnergyTank() {
    const el = this.el.missionEnergyPill;
    if (!el) return;
    el.classList.add('is-orb-pulse');
    if (this._orbPulseTimer) clearTimeout(this._orbPulseTimer);
    this._orbPulseTimer = setTimeout(() => {
      el.classList.remove('is-orb-pulse');
      this._orbPulseTimer = null;
    }, 140);
  }

  _ensureStarMarkers(sector) {
    const container = this.el.hudStarMarkers;
    if (!container || !sector) return;
    const thresholds = Array.isArray(sector.star_thresholds) ? sector.star_thresholds : [160, 260, 380];
    const key = `${sector.id}:${thresholds.join(',')}`;
    if (this._renderedStarThresholdsKey === key) return;
    this._renderedStarThresholdsKey = key;

    container.replaceChildren();
    const maxVal = Math.max(1, thresholds[thresholds.length - 1] || 380);
    thresholds.forEach((val, idx) => {
      const pct = Math.min(100, Math.max(8, (val / maxVal) * 100));
      const marker = document.createElement('div');
      marker.className = 'star-marker';
      marker.dataset.starIndex = String(idx + 1);
      marker.style.left = `${pct}%`;

      const tick = document.createElement('span');
      tick.className = 'star-marker-tick';

      const label = document.createElement('span');
      label.className = 'star-marker-label';
      label.textContent = `${idx + 1}★ ${val}`;

      marker.append(tick, label);
      container.appendChild(marker);
    });
  }

  updateMissionHud({
    sector,
    phase,
    phaseProgress,
    timeRemainingSec,
    score,
    shattered,
    previewEnergy,
    previewFeverBonus,
    previewStars,
    combo,
    comboMultiplier,
    comboRemainingRatio,
    isFever,
    modifiers,
  }) {
    if (sector) {
      if (this.el.hudSectorTitle) {
        this.el.hudSectorTitle.textContent = `S${sector.order} · ${sector.name}`;
      }
      this._ensureStarMarkers(sector);

      const thresholds = sector.star_thresholds || [160, 260, 380];
      const maxBarVal = Math.max(1, thresholds[thresholds.length - 1] || sector.target_energy || 380);
      const fillPct = Math.min(100, Math.max(0, (previewEnergy / maxBarVal) * 100));

      if (this.el.hudEnergyCurrent) {
        this.el.hudEnergyCurrent.textContent = formatNumber(previewEnergy);
      }
      if (this.el.hudEnergyTarget) {
        this.el.hudEnergyTarget.textContent = `/ ${formatNumber(sector.target_energy)}`;
      }
      if (this.el.hudEnergyFill) {
        this.el.hudEnergyFill.style.width = `${fillPct.toFixed(1)}%`;
      }
      if (this.el.hudStarMarkers) {
        const markers = this.el.hudStarMarkers.querySelectorAll('.star-marker');
        markers.forEach((m) => {
          const idx = Number(m.dataset.starIndex || 0);
          m.classList.toggle('is-reached', previewStars >= idx);
        });
      }
    }

    if (this.el.hudFeverEnergyTag) {
      const hasFeverBonus = previewFeverBonus > 0;
      this.el.hudFeverEnergyTag.hidden = !hasFeverBonus;
      if (hasFeverBonus) {
        this.el.hudFeverEnergyTag.textContent = `+⚡${formatNumber(previewFeverBonus)} 共振`;
      }
    }

    const meta = PHASE_META[phase] || PHASE_META[SECTOR_PHASES.CALM];
    if (this.el.hudPhaseBadge) {
      this.el.hudPhaseBadge.textContent = meta.label;
      this.el.hudPhaseBadge.className = `phase-badge ${meta.cls}`;
    }
    if (this.el.hudPhaseProgress) {
      this.el.hudPhaseProgress.style.width = `${Math.round(phaseProgress * 100)}%`;
      this.el.hudPhaseProgress.className = `phase-progress-fill ${meta.cls}`;
    }
    if (this.el.hudTimerValue) {
      this.el.hudTimerValue.textContent = formatTimer(timeRemainingSec);
    }

    const orbitalOn = Boolean(modifiers?.orbital_enabled);
    if (this.el.hudOrbitalBadge) this.el.hudOrbitalBadge.hidden = !orbitalOn;
    if (this.el.hintOrbitalSep) this.el.hintOrbitalSep.hidden = !orbitalOn;
    if (this.el.hintOrbitalText) this.el.hintOrbitalText.hidden = !orbitalOn;

    if (this.el.hudScoreValue) this.el.hudScoreValue.textContent = formatNumber(score);
    if (this.el.hudShatteredValue) this.el.hudShatteredValue.textContent = formatNumber(shattered);

    if (this.el.comboPill) {
      const visible = combo >= 2;
      this.el.comboPill.classList.toggle('is-visible', visible);
      this.el.comboPill.classList.toggle('is-fever', isFever);
      if (visible) {
        if (this.el.comboValue) this.el.comboValue.textContent = `${combo}`;
        if (this.el.comboMult) {
          this.el.comboMult.textContent = `×${comboMultiplier.toFixed(2).replace(/\.00$/, '')}`;
        }
        if (this.el.comboFeverTag) this.el.comboFeverTag.hidden = !isFever;
        if (this.el.comboBarFill) {
          this.el.comboBarFill.style.width = `${Math.round(comboRemainingRatio * 100)}%`;
        }
      }
    }
  }

  showWaveWarning(sectorOrder, durationMs = 2400) {
    if (!this.el.warningBanner) return;
    if (this._warningTimer) clearTimeout(this._warningTimer);
    if (this.el.warningSubtitle) {
      this.el.warningSubtitle.textContent = `SECTOR ${sectorOrder} · VEIN SURGE INCOMING`;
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

  /* ========================================================================
     Settlement Modal
     ======================================================================== */

  openSettlementLoading() {
    if (!this.el.settlementModal) return;
    this.el.settlementModal.classList.add('is-open');
    this.el.settlementModal.setAttribute('aria-hidden', 'false');
    if (this.el.settlementLoading) this.el.settlementLoading.hidden = false;
    if (this.el.settlementErrorBox) this.el.settlementErrorBox.hidden = true;
    if (this.el.settlementContent) this.el.settlementContent.hidden = true;
  }

  showSettlementError(message) {
    if (!this.el.settlementModal) return;
    this.el.settlementModal.classList.add('is-open');
    this.el.settlementModal.setAttribute('aria-hidden', 'false');
    if (this.el.settlementLoading) this.el.settlementLoading.hidden = true;
    if (this.el.settlementContent) this.el.settlementContent.hidden = true;
    if (this.el.settlementErrorBox) this.el.settlementErrorBox.hidden = false;
    if (this.el.settlementErrorMsg) this.el.settlementErrorMsg.textContent = message;
  }

  showSettlementResult({ response, sector, catalog }) {
    if (!this.el.settlementModal || !response) return;
    const { mission, settlement, colony_state: colonyState } = response;

    this.el.settlementModal.classList.add('is-open');
    this.el.settlementModal.setAttribute('aria-hidden', 'false');
    if (this.el.settlementLoading) this.el.settlementLoading.hidden = true;
    if (this.el.settlementErrorBox) this.el.settlementErrorBox.hidden = true;
    if (this.el.settlementContent) this.el.settlementContent.hidden = false;

    if (this.el.settlementSectorTag && sector) {
      this.el.settlementSectorTag.textContent = `SECTOR 0${sector.order} · ${sector.name}`;
    }

    if (this.el.settlementTitle) {
      if (mission.cleared) {
        this.el.settlementTitle.textContent =
          mission.stars >= 3 ? '完美采掘 · 三星通关！' : '星域采掘通关！';
      } else if (mission.exit_reason === 'retreated') {
        this.el.settlementTitle.textContent = '安全撤退 · 晶能全额带回';
      } else {
        this.el.settlementTitle.textContent = '采掘完成 · 晶能全额入库';
      }
    }

    if (this.el.settlementSubtitle) {
      if (mission.cleared) {
        const badges = [];
        if (settlement?.new_best_energy) badges.push('新采集纪录');
        if (settlement?.new_best_stars) badges.push('新星级纪录');
        this.el.settlementSubtitle.textContent =
          badges.length > 0
            ? `已达成配额 ⚡${formatNumber(settlement.target_energy)} · ${badges.join(' / ')}`
            : `已达成配额 ⚡${formatNumber(settlement.target_energy)}，全部晶能已存入殖民地`;
      } else {
        this.el.settlementSubtitle.textContent = `距通关配额 ⚡${formatNumber(
          settlement?.target_energy ?? sector?.target_energy ?? 0
        )} 差 ⚡${formatNumber(
          Math.max(0, (settlement?.target_energy ?? 0) - mission.mission_energy)
        )}，本局晶能 100% 保留，回基地升级设施再来！`;
      }
    }

    // Star pips
    if (this.el.settlementStars) {
      this.el.settlementStars.replaceChildren();
      for (let i = 1; i <= 3; i++) {
        const star = document.createElement('span');
        star.className = i <= mission.stars ? 'star-pip is-lit' : 'star-pip';
        star.textContent = '★';
        this.el.settlementStars.appendChild(star);
      }
    }

    // Newly unlocked sectors banner
    const unlockedIds = Array.isArray(settlement?.unlocked_sector_ids)
      ? settlement.unlocked_sector_ids
      : [];
    if (this.el.settlementUnlockBanner) {
      if (unlockedIds.length > 0) {
        const names = unlockedIds.map((sid) => {
          const s = (catalog?.sectors || []).find((entry) => entry.id === sid);
          return s ? `Sector ${s.order} · ${s.name}` : sid;
        });
        const orbitalHint =
          sector?.id === 'sector_1' && settlement?.newly_cleared
            ? ' ｜ 基地「轨道采集阵列」前置已解锁！'
            : '';
        this.el.settlementUnlockBanner.textContent = `🔓 解锁新星域：${names.join('、')}${orbitalHint}`;
        this.el.settlementUnlockBanner.hidden = false;
      } else {
        this.el.settlementUnlockBanner.hidden = true;
      }
    }

    // Rewards breakdown
    if (this.el.settleBaseEnergy) {
      this.el.settleBaseEnergy.textContent = `+⚡ ${formatNumber(mission.base_energy_earned)}`;
    }
    if (this.el.settleFeverRow && this.el.settleFeverEnergy) {
      const hasBonus = (mission.fever_energy_bonus || 0) > 0;
      this.el.settleFeverRow.hidden = !hasBonus;
      this.el.settleFeverEnergy.textContent = `+⚡ ${formatNumber(mission.fever_energy_bonus)}`;
    }
    const fcEnergy = mission.first_clear_rewards?.energy || 0;
    if (this.el.settleFirstClearRow && this.el.settleFirstClearEnergy) {
      const awarded = Boolean(mission.first_clear_awarded) && fcEnergy > 0;
      this.el.settleFirstClearRow.hidden = !awarded;
      this.el.settleFirstClearEnergy.textContent = `+⚡ ${formatNumber(fcEnergy)}`;
    }
    if (this.el.settleTotalEnergy) {
      this.el.settleTotalEnergy.textContent = `+⚡ ${formatNumber(
        mission.total_rewards?.energy ?? mission.mission_energy
      )}`;
    }
    if (this.el.settleColonyBalance) {
      this.el.settleColonyBalance.textContent = `⚡ ${formatNumber(
        colonyState?.resources?.energy?.amount ?? 0
      )}`;
    }

    // Metrics
    if (this.el.settleScore) this.el.settleScore.textContent = formatNumber(mission.score);
    if (this.el.settleShattered) this.el.settleShattered.textContent = formatNumber(mission.shattered_total);
    if (this.el.settleCombo) this.el.settleCombo.textContent = formatNumber(mission.max_combo);
    if (this.el.settleOrbital) {
      this.el.settleOrbital.textContent = formatNumber(mission.gestures?.orbital ?? 0);
    }

    // Highlight upgradeable badge on "返回基地升级"
    const anyUpgradeable = (colonyState?.facilities || []).some((f) => f.can_upgrade);
    if (this.el.settleUpgradeDot) {
      this.el.settleUpgradeDot.hidden = !anyUpgradeable;
    }

    // Show "前往下一星域" if next sector exists and is unlocked
    const nextSectorId = sector?.next_sector_id || null;
    const nextProg = nextSectorId
      ? (colonyState?.sectors || []).find((s) => s.sector_id === nextSectorId)
      : null;
    if (this.el.btnSettleNext) {
      this.el.btnSettleNext.hidden = !(nextSectorId && nextProg?.unlocked);
    }
  }

  closeSettlementModal() {
    if (!this.el.settlementModal) return;
    this.el.settlementModal.classList.remove('is-open');
    this.el.settlementModal.setAttribute('aria-hidden', 'true');
  }

  /* ========================================================================
     Drawers, Preferences, Single-SVG Mute Sync & History
     ======================================================================== */

  openDrawer(name) {
    this.activeDrawer = name;
    this._setResetConfirmVisible(false);
    this.el.backdrop?.classList.add('is-open');

    const isHistory = name === 'history';
    const isSettings = name === 'settings';
    this.el.drawerHistory?.classList.toggle('is-open', isHistory);
    this.el.drawerHistory?.setAttribute('aria-hidden', String(!isHistory));
    this.el.drawerSettings?.classList.toggle('is-open', isSettings);
    this.el.drawerSettings?.setAttribute('aria-hidden', String(!isSettings));

    this.el.btnHubHistory?.classList.toggle('is-active', isHistory);
    this.el.btnHubSettings?.classList.toggle('is-active', isSettings);
    this.el.btnMissionSettings?.classList.toggle('is-active', isSettings);

    if (isHistory) {
      this.callbacks.onOpenHistoryDrawer?.(this.historyFilterSectorId);
    }
  }

  closeDrawers() {
    this.activeDrawer = null;
    this._setResetConfirmVisible(false);
    this.el.backdrop?.classList.remove('is-open');
    this.el.drawerHistory?.classList.remove('is-open');
    this.el.drawerHistory?.setAttribute('aria-hidden', 'true');
    this.el.drawerSettings?.classList.remove('is-open');
    this.el.drawerSettings?.setAttribute('aria-hidden', 'true');
    this.el.btnHubHistory?.classList.remove('is-active');
    this.el.btnHubSettings?.classList.remove('is-active');
    this.el.btnMissionSettings?.classList.remove('is-active');
  }

  isHistoryDrawerOpen() {
    return this.activeDrawer === 'history';
  }

  _setResetConfirmVisible(visible) {
    if (!this.el.btnResetColony || !this.el.resetConfirmBox) return;
    this.el.btnResetColony.hidden = visible;
    this.el.resetConfirmBox.hidden = !visible;
    if (visible) {
      this.el.resetConfirmBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  setResetBusy(busy) {
    if (this.el.btnResetConfirm) {
      this.el.btnResetConfirm.disabled = busy;
      this.el.btnResetConfirm.textContent = busy ? '重置中…' : '确认重置';
    }
    if (this.el.btnResetCancel) {
      this.el.btnResetCancel.disabled = busy;
    }
    if (!busy) {
      this._setResetConfirmVisible(false);
    }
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

    // Update all single-SVG mute buttons in both Hub and Mission views
    for (const btn of this.el.muteButtons) {
      btn.classList.toggle('is-muted', !enabled);
      btn.setAttribute('aria-pressed', String(!enabled));
      const waves = btn.querySelector('.sound-waves');
      const slash = btn.querySelector('.sound-slash');
      if (waves) waves.toggleAttribute('hidden', !enabled);
      if (slash) slash.toggleAttribute('hidden', enabled);
      const label = btn.querySelector('.js-mute-label');
      if (label) label.textContent = enabled ? '音效' : '已静音';
    }

    const volPct = Math.round(Math.max(0, Math.min(1, volume ?? 0.75)) * 100);
    if (this.el.sliderVolume) this.el.sliderVolume.value = String(volPct);
    if (this.el.valueVolume) this.el.valueVolume.textContent = `${volPct}%`;

    const shakePct = Math.round(Math.max(0, Math.min(1, screen_shake ?? 0.7)) * 100);
    if (this.el.sliderShake) this.el.sliderShake.value = String(shakePct);
    if (this.el.valueShake) this.el.valueShake.textContent = `${shakePct}%`;
  }

  setSyncStatus(state, text) {
    if (!this.el.historySyncPill) return;
    this.el.historySyncPill.textContent = text;
    this.el.historySyncPill.className = `sync-pill sync-${state}`;
  }

  setHistoryLoading(loading) {
    if (this.el.historyLoading) this.el.historyLoading.hidden = !loading;
  }

  setHistoryError(message) {
    if (!this.el.historyError) return;
    if (message) {
      this.el.historyError.textContent = message;
      this.el.historyError.hidden = false;
    } else {
      this.el.historyError.hidden = true;
    }
  }

  _renderHistoryStats(stats) {
    if (!stats) return;
    if (this.el.statTotalShattered) {
      this.el.statTotalShattered.textContent = formatNumber(stats.total_shattered);
    }
    if (this.el.statTodayShattered) {
      this.el.statTodayShattered.textContent = formatNumber(stats.today_shattered);
    }
    if (this.el.statMissionsClears) {
      this.el.statMissionsClears.textContent = `${formatNumber(stats.total_missions)} / ${formatNumber(
        stats.total_clears
      )}`;
    }
    if (this.el.statBestCombo) this.el.statBestCombo.textContent = formatNumber(stats.best_combo);
    if (this.el.statBestScore) this.el.statBestScore.textContent = formatNumber(stats.best_score);
  }

  _renderHistoryFilterPills(catalog) {
    const bar = this.el.historySectorFilters;
    if (!bar || !catalog) return;
    bar.replaceChildren();

    const makePill = (label, sectorId) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        this.historyFilterSectorId === sectorId ? 'filter-pill is-active' : 'filter-pill';
      btn.textContent = label;
      btn.addEventListener('click', () => {
        this.historyFilterSectorId = sectorId;
        this._renderHistoryFilterPills(catalog);
        this.callbacks.onHistoryFilterChange?.(sectorId);
      });
      return btn;
    };

    bar.appendChild(makePill('全部', null));
    for (const s of catalog.sectors || []) {
      bar.appendChild(makePill(`S${s.order}`, s.id));
    }
  }

  renderRecentMissions(missionsResp, catalog) {
    const list = this.el.recentMissionsList;
    if (!list) return;
    list.replaceChildren();

    const items = Array.isArray(missionsResp?.items) ? missionsResp.items : [];
    const total = Number.isFinite(missionsResp?.total) ? missionsResp.total : items.length;

    if (this.el.recentMissionsCount) {
      this.el.recentMissionsCount.textContent = total > 0 ? `共 ${formatNumber(total)} 次` : '0 次';
    }
    if (this.el.recentMissionsEmpty) {
      this.el.recentMissionsEmpty.hidden = items.length > 0;
    }

    const sectorMap = new Map();
    for (const s of catalog?.sectors || []) {
      sectorMap.set(s.id, s);
    }

    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'session-item';

      const theme = getTheme(item.theme);
      const sector = sectorMap.get(item.sector_id);

      const topRow = document.createElement('div');
      topRow.className = 'session-item-top';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'session-item-title';

      const dot = document.createElement('span');
      dot.className = 'session-theme-dot';
      dot.style.background = theme.swatches[0];
      dot.style.boxShadow = `0 0 8px ${theme.swatches[0]}`;

      const sectorTag = document.createElement('span');
      sectorTag.className = 'session-wave-tag';
      sectorTag.textContent = sector ? `S${sector.order} ${sector.name}` : item.sector_id;

      const outcomeTag = document.createElement('span');
      outcomeTag.className = item.cleared
        ? 'session-outcome-tag'
        : 'session-outcome-tag is-retreat';
      outcomeTag.textContent = item.cleared
        ? `${'★'.repeat(Math.max(1, item.stars || 1))} 通关`
        : item.exit_reason === 'retreated'
        ? '撤退带回'
        : '未达标';

      const energyGain = document.createElement('span');
      energyGain.className = 'session-energy-gain';
      energyGain.textContent = `+⚡${formatNumber(item.total_rewards?.energy ?? item.mission_energy)}`;

      leftGroup.append(dot, sectorTag, outcomeTag, energyGain);

      const timeText = document.createElement('span');
      timeText.className = 'session-time';
      timeText.textContent = formatTimestamp(item.created_at);

      topRow.append(leftGroup, timeText);

      const metaRow = document.createElement('div');
      metaRow.className = 'session-item-meta';

      const m1 = document.createElement('span');
      m1.textContent = `得分 ${formatNumber(item.score)}`;
      const m2 = document.createElement('span');
      m2.textContent = `击碎 ${formatNumber(item.shattered_total)}`;
      const m3 = document.createElement('span');
      m3.textContent = `连击 ${formatNumber(item.max_combo)}`;
      const m4 = document.createElement('span');
      m4.textContent = `时长 ${formatDuration(item.duration_sec)}`;

      metaRow.append(m1, m2, m3, m4);
      card.append(topRow, metaRow);
      list.appendChild(card);
    }
  }

  showToast(message, durationMs = 2400) {
    if (!this.el.toast) return;
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this.el.toast.textContent = message;
    this.el.toast.classList.add('is-visible');
    this._toastTimer = setTimeout(() => {
      this.el.toast.classList.remove('is-visible');
      this._toastTimer = null;
    }, durationMs);
  }
}
