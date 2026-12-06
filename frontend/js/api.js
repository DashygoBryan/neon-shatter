/**
 * Same-origin REST API client for Neon Shatter: Outpost (V2.0).
 * Strictly enforces API_CONTRACT.md v2.0 request/response shapes,
 * field allowlists, and integer arithmetic invariants.
 */

import { DEFAULT_THEME_ID, isValidTheme } from './themes.js';

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'NETWORK_ERROR', details = {} } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const MISSION_LIMITS = Object.freeze({
  MAX_SCORE: 999999999,
  MAX_COMBO: 999999,
  MAX_DURATION_SEC: 3600,
  MAX_COUNT: 999999,
});

const DEFAULT_CRYSTAL_IDS = Object.freeze(['glass_shard', 'prism_block', 'titan_core', 'nova_core']);
const DEFAULT_GESTURE_IDS = Object.freeze(['smash', 'slash', 'shockwave', 'orbital']);
const VALID_EXIT_REASONS = new Set(['completed', 'retreated']);
const SLUG_RE = /^[a-z0-9_]{1,64}$/;
const RUN_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function clampInt(value, min, max) {
  const num = Number.isFinite(value) ? Math.floor(value) : min;
  return Math.max(min, Math.min(max, num));
}

function clampFloat(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value * 1000) / 1000));
}

export function generateClientRunId(sectorId = 'sector') {
  const safePrefix = typeof sectorId === 'string' && SLUG_RE.test(sectorId) ? sectorId.slice(0, 12) : 'mission';
  const ts = Date.now().toString(36);
  let rand = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    rand = Math.random().toString(36).slice(2, 14).padEnd(8, '0');
  }
  return `run_${safePrefix}_${ts}_${rand}`.slice(0, 64);
}

/**
 * Pure-integer mission energy & star preview formula matching backend/catalog.py 100%.
 */
export function computeMissionEnergyPreview(
  sector,
  crystals,
  shatteredTotal,
  feverShattered,
  modifiers,
  crystalCatalog
) {
  const catalogList = Array.isArray(crystalCatalog) && crystalCatalog.length > 0
    ? crystalCatalog
    : [
        { id: 'glass_shard', base_energy: 4 },
        { id: 'prism_block', base_energy: 12 },
        { id: 'titan_core', base_energy: 32 },
        { id: 'nova_core', base_energy: 18 },
      ];

  let rawEnergy = 0;
  for (const entry of catalogList) {
    const count = clampInt(crystals?.[entry.id] ?? 0, 0, MISSION_LIMITS.MAX_COUNT);
    rawEnergy += count * (entry.base_energy || 0);
  }

  const sectorPct = Math.round((sector?.energy_multiplier ?? 1) * 100);
  const refineryPct = Math.round((modifiers?.energy_multiplier ?? 1) * 100);
  const feverPct = Math.round((modifiers?.fever_energy_bonus_rate ?? 0) * 100);

  const baseEnergy = Math.floor((rawEnergy * sectorPct * refineryPct) / 10000);
  const safeShattered = Math.max(0, Math.floor(shatteredTotal || 0));
  const safeFever = Math.max(0, Math.min(safeShattered, Math.floor(feverShattered || 0)));
  const feverBonus =
    safeShattered > 0
      ? Math.floor((baseEnergy * safeFever * feverPct) / (safeShattered * 100))
      : 0;
  const missionEnergy = baseEnergy + feverBonus;

  const thresholds = Array.isArray(sector?.star_thresholds) && sector.star_thresholds.length > 0
    ? sector.star_thresholds
    : [160, 260, 380];
  let stars = 0;
  for (const threshold of thresholds) {
    if (missionEnergy >= threshold) {
      stars += 1;
    }
  }
  const targetEnergy = Number.isFinite(sector?.target_energy) ? sector.target_energy : thresholds[0];

  return {
    base_energy_earned: baseEnergy,
    fever_energy_bonus: feverBonus,
    mission_energy: missionEnergy,
    stars,
    cleared: missionEnergy >= targetEnergy,
  };
}

/**
 * Produces a strictly contract-compliant writable Preferences payload.
 */
export function sanitizePreferencesPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const out = {};
  if (Object.prototype.hasOwnProperty.call(raw, 'theme') && isValidTheme(raw.theme)) {
    out.theme = raw.theme;
  }
  if (
    Object.prototype.hasOwnProperty.call(raw, 'sound_enabled') &&
    typeof raw.sound_enabled === 'boolean'
  ) {
    out.sound_enabled = raw.sound_enabled;
  }
  if (
    Object.prototype.hasOwnProperty.call(raw, 'volume') &&
    typeof raw.volume === 'number' &&
    Number.isFinite(raw.volume)
  ) {
    out.volume = clampFloat(raw.volume, 0, 1, 0.75);
  }
  if (
    Object.prototype.hasOwnProperty.call(raw, 'screen_shake') &&
    typeof raw.screen_shake === 'number' &&
    Number.isFinite(raw.screen_shake)
  ) {
    out.screen_shake = clampFloat(raw.screen_shake, 0, 1, 0.7);
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Produces a strictly contract-compliant MissionCreateRequest payload.
 * Guarantees:
 * - Zero unknown or readonly fields (no id, cleared, stars, mission_energy, etc.)
 * - Exact catalog keys for crystals and gestures
 * - shattered_total === sum(crystals)
 * - 0 <= fever_shattered <= shattered_total
 */
export function sanitizeMissionPayload(raw, catalog = null) {
  const crystalIds =
    Array.isArray(catalog?.crystals) && catalog.crystals.length > 0
      ? catalog.crystals.map((c) => c.id)
      : DEFAULT_CRYSTAL_IDS;
  const gestureIds =
    Array.isArray(catalog?.gestures) && catalog.gestures.length > 0
      ? catalog.gestures
      : DEFAULT_GESTURE_IDS;

  const crystalsIn = raw?.crystals && typeof raw.crystals === 'object' ? raw.crystals : {};
  const gesturesIn = raw?.gestures && typeof raw.gestures === 'object' ? raw.gestures : {};

  const crystals = {};
  let total = 0;
  for (const cid of crystalIds) {
    const val = clampInt(crystalsIn[cid] ?? 0, 0, MISSION_LIMITS.MAX_COUNT);
    crystals[cid] = val;
    total += val;
  }

  // Ensure sum never exceeds MAX_COUNT (999999)
  if (total > MISSION_LIMITS.MAX_COUNT) {
    let overflow = total - MISSION_LIMITS.MAX_COUNT;
    for (const cid of crystalIds) {
      const cut = Math.min(crystals[cid], overflow);
      crystals[cid] -= cut;
      overflow -= cut;
      if (overflow <= 0) break;
    }
    total = crystalIds.reduce((sum, cid) => sum + crystals[cid], 0);
  }

  const feverShattered = clampInt(raw?.fever_shattered ?? 0, 0, total);

  const gestures = {};
  for (const gid of gestureIds) {
    gestures[gid] = clampInt(gesturesIn[gid] ?? 0, 0, MISSION_LIMITS.MAX_COUNT);
  }

  const sectorId =
    typeof raw?.sector_id === 'string' && SLUG_RE.test(raw.sector_id)
      ? raw.sector_id
      : 'sector_1';

  const clientRunId =
    typeof raw?.client_run_id === 'string' && RUN_ID_RE.test(raw.client_run_id)
      ? raw.client_run_id
      : generateClientRunId(sectorId);

  const exitReason = VALID_EXIT_REASONS.has(raw?.exit_reason) ? raw.exit_reason : 'completed';

  return {
    client_run_id: clientRunId,
    sector_id: sectorId,
    theme: isValidTheme(raw?.theme) ? raw.theme : DEFAULT_THEME_ID,
    exit_reason: exitReason,
    score: clampInt(raw?.score ?? 0, 0, MISSION_LIMITS.MAX_SCORE),
    max_combo: clampInt(raw?.max_combo ?? 0, 0, MISSION_LIMITS.MAX_COMBO),
    duration_sec: clampInt(raw?.duration_sec ?? 0, 0, MISSION_LIMITS.MAX_DURATION_SEC),
    shattered_total: total,
    fever_shattered: feverShattered,
    crystals,
    gestures,
  };
}

async function requestJson(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  const init = {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    throw new ApiError('无法连接外星前哨站本地服务', {
      status: 0,
      code: 'NETWORK_ERROR',
      details: { cause: err instanceof Error ? err.message : String(err) },
    });
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const errObj = data && data.error ? data.error : {};
    throw new ApiError(errObj.message || `请求失败 (${response.status})`, {
      status: response.status,
      code: errObj.code || 'HTTP_ERROR',
      details: errObj.details || {},
    });
  }

  return data;
}

export const api = {
  getHealth() {
    return requestJson('/api/health');
  },

  getPreferences() {
    return requestJson('/api/preferences');
  },

  updatePreferences(partialPrefs) {
    const payload = sanitizePreferencesPayload(partialPrefs);
    if (!payload) {
      return Promise.reject(
        new ApiError('At least one valid preference field is required', {
          status: 400,
          code: 'VALIDATION_ERROR',
        })
      );
    }
    return requestJson('/api/preferences', { method: 'PUT', body: payload });
  },

  getColonyCatalog() {
    return requestJson('/api/colony/catalog');
  },

  getColonyState() {
    return requestJson('/api/colony/state');
  },

  upgradeFacility(facilityId) {
    if (typeof facilityId !== 'string' || !SLUG_RE.test(facilityId)) {
      return Promise.reject(
        new ApiError('Invalid facility id', {
          status: 404,
          code: 'NOT_FOUND',
        })
      );
    }
    return requestJson(`/api/colony/facilities/${facilityId}/upgrade`, {
      method: 'POST',
      body: {},
    });
  },

  resetColony() {
    return requestJson('/api/colony/reset', {
      method: 'POST',
      body: {},
    });
  },

  submitMission(rawMission, catalog = null) {
    const payload = sanitizeMissionPayload(rawMission, catalog);
    return requestJson('/api/missions', {
      method: 'POST',
      body: payload,
    });
  },

  getMissions({ limit = 10, sectorId = null } = {}) {
    const clampedLimit = clampInt(limit, 1, 50);
    const params = [`limit=${clampedLimit}`];
    if (typeof sectorId === 'string' && SLUG_RE.test(sectorId)) {
      params.push(`sector_id=${encodeURIComponent(sectorId)}`);
    }
    return requestJson(`/api/missions?${params.join('&')}`);
  },
};
