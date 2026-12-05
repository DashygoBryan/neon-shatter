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

export const SESSION_LIMITS = Object.freeze({
  MAX_WAVE: 9999,
  MAX_SCORE: 999999999,
  MAX_COMBO: 999999,
  MAX_DURATION_SEC: 86400,
  MAX_COUNT: 999999,
});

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

/**
 * Produces a strictly contract-compliant writable Preferences payload.
 * Rejects readonly/unknown fields and ensures at least one valid field.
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
 * Produces a strictly contract-compliant writable Session payload.
 * Guarantees:
 * - No readonly fields (id, played_date, created_at, updated_at) or unknown keys
 * - shattered_total === glass_shard + prism_block + titan_core + nova_core
 * - Every field strictly within API_CONTRACT.md bounds
 */
export function sanitizeSessionPayload(raw) {
  const crystalsIn = raw && raw.crystals && typeof raw.crystals === 'object' ? raw.crystals : {};
  const gesturesIn = raw && raw.gestures && typeof raw.gestures === 'object' ? raw.gestures : {};

  let glassShard = clampInt(crystalsIn.glass_shard ?? 0, 0, SESSION_LIMITS.MAX_COUNT);
  let prismBlock = clampInt(crystalsIn.prism_block ?? 0, 0, SESSION_LIMITS.MAX_COUNT);
  let titanCore = clampInt(crystalsIn.titan_core ?? 0, 0, SESSION_LIMITS.MAX_COUNT);
  let novaCore = clampInt(crystalsIn.nova_core ?? 0, 0, SESSION_LIMITS.MAX_COUNT);

  // Ensure sum also never exceeds MAX_COUNT (999999)
  let total = glassShard + prismBlock + titanCore + novaCore;
  if (total > SESSION_LIMITS.MAX_COUNT) {
    let overflow = total - SESSION_LIMITS.MAX_COUNT;
    const reduce = (val) => {
      const cut = Math.min(val, overflow);
      overflow -= cut;
      return val - cut;
    };
    glassShard = reduce(glassShard);
    prismBlock = reduce(prismBlock);
    titanCore = reduce(titanCore);
    novaCore = reduce(novaCore);
    total = glassShard + prismBlock + titanCore + novaCore;
  }

  const clientSessionId =
    typeof raw?.client_session_id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(raw.client_session_id)
      ? raw.client_session_id
      : generateClientSessionId();

  return {
    client_session_id: clientSessionId,
    theme: isValidTheme(raw?.theme) ? raw.theme : DEFAULT_THEME_ID,
    max_wave: clampInt(raw?.max_wave ?? 1, 1, SESSION_LIMITS.MAX_WAVE),
    score: clampInt(raw?.score ?? 0, 0, SESSION_LIMITS.MAX_SCORE),
    max_combo: clampInt(raw?.max_combo ?? 0, 0, SESSION_LIMITS.MAX_COMBO),
    duration_sec: clampInt(raw?.duration_sec ?? 0, 0, SESSION_LIMITS.MAX_DURATION_SEC),
    shattered_total: total,
    crystals: {
      glass_shard: glassShard,
      prism_block: prismBlock,
      titan_core: titanCore,
      nova_core: novaCore,
    },
    gestures: {
      smash: clampInt(gesturesIn.smash ?? 0, 0, SESSION_LIMITS.MAX_COUNT),
      slash: clampInt(gesturesIn.slash ?? 0, 0, SESSION_LIMITS.MAX_COUNT),
      shockwave: clampInt(gesturesIn.shockwave ?? 0, 0, SESSION_LIMITS.MAX_COUNT),
    },
  };
}

export function generateClientSessionId() {
  const ts = Date.now().toString(36);
  let rand = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    rand = Math.random().toString(36).slice(2, 14);
  }
  return `sess_${ts}_${rand}`.slice(0, 64);
}

async function requestJson(path, { method = 'GET', body, keepalive = false } = {}) {
  const headers = { Accept: 'application/json' };
  const init = {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    keepalive,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    throw new ApiError('Unable to reach Neon Shatter backend', {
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
    throw new ApiError(errObj.message || `Request failed with status ${response.status}`, {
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

  createSession(rawSession) {
    const payload = sanitizeSessionPayload(rawSession);
    return requestJson('/api/sessions', { method: 'POST', body: payload });
  },

  updateSession(sessionId, rawSession) {
    const id = clampInt(sessionId, 1, Number.MAX_SAFE_INTEGER);
    const payload = sanitizeSessionPayload(rawSession);
    return requestJson(`/api/sessions/${id}`, { method: 'PUT', body: payload });
  },

  getSessions(limit = 10) {
    const clamped = clampInt(limit, 1, 50);
    return requestJson(`/api/sessions?limit=${clamped}`);
  },

  getSession(sessionId) {
    const id = clampInt(sessionId, 1, Number.MAX_SAFE_INTEGER);
    return requestJson(`/api/sessions/${id}`);
  },

  deleteAllSessions() {
    return requestJson('/api/sessions', { method: 'DELETE' });
  },

  getStatsSummary() {
    return requestJson('/api/stats/summary');
  },

  flushSessionKeepalive(serverSessionId, rawSession) {
    const payload = sanitizeSessionPayload(rawSession);
    const hasId = Number.isInteger(serverSessionId) && serverSessionId >= 1;
    const url = hasId ? `/api/sessions/${serverSessionId}` : '/api/sessions';
    const method = hasId ? 'PUT' : 'POST';
    try {
      fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        cache: 'no-store',
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Best-effort unload flush; ignore errors silently.
    }
  },
};
