import { supabase } from '../lib/supabase';
import {
  CUSTOM_GOLF_BALL,
  GOLF_BALL_FINISHES,
  POPULAR_GOLF_BALLS,
  findPopularGolfBall,
  normalizeGolfBallFinish,
} from '../data/popularGolfBalls';

/** Source of truth for the current Golf Ball selection. */
export const GAMER_BALL_STORAGE_KEY = 'the_turn_gamer_ball_v1';
export const GAMER_BALL_UPDATED_EVENT = 'the-turn:gamer-ball-updated';

/** Older builds stored the ball here. Readers still honor it. */
export const GAMER_BALL_KEY = 'the-turn-gamer-ball';
export const GAMER_BALL_LEGACY_EVENT = 'the-turn-gamer-ball';
export const GAMER_BALL_EVENT = GAMER_BALL_UPDATED_EVENT;
export const BAG_CONFIG_KEY = 'the-turn-bag-config';

export const CUSTOM_BALL = CUSTOM_GOLF_BALL;
export const GAMER_BALL_MODELS = POPULAR_GOLF_BALLS.map((ball) => ball.name);
export const GAMER_BALL_FINISHES = GOLF_BALL_FINISHES;

function ballStorageId(name) {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function resolveCatalog(raw) {
  const keys = [raw?.name, raw?.model, raw?.id];
  for (const key of keys) {
    const found = findPopularGolfBall(key);
    if (found) return found;
    const id = String(key || '').trim().toLowerCase();
    if (!id) continue;
    const byId = POPULAR_GOLF_BALLS.find((ball) => ballStorageId(ball.name) === id);
    if (byId) return byId;
  }
  const brand = String(raw?.brand || '').trim().toLowerCase();
  const model = String(raw?.model || '').trim().toLowerCase();
  if (brand && model) {
    const joined = findPopularGolfBall(`${raw.brand} ${raw.model}`);
    if (joined) return joined;
    const pair = POPULAR_GOLF_BALLS.find((ball) => (
      ball.brand.toLowerCase() === brand && ball.model.toLowerCase() === model
    ));
    if (pair) return pair;
  }
  if (model && model !== CUSTOM_BALL.toLowerCase()) {
    const matches = POPULAR_GOLF_BALLS.filter((ball) => (
      ball.model.toLowerCase() === model || ball.name.toLowerCase() === model
    ));
    if (matches.length === 1) return matches[0];
  }
  return null;
}

function compressionOf(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeGamerBall(raw) {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    raw = { name: text };
  }
  if (!raw || typeof raw !== 'object') return null;

  const finish = normalizeGolfBallFinish(raw.finish);
  const catalog = resolveCatalog(raw);
  const explicitCustom = raw.custom === true || raw.model === CUSTOM_BALL || raw.name === CUSTOM_BALL;
  const customBrand = String(raw.customBrand || (explicitCustom ? raw.brand : '') || '').trim();
  const customModel = String(
    raw.customModel
      || (explicitCustom && raw.model && raw.model !== CUSTOM_BALL ? raw.model : '')
      || '',
  ).trim();

  if (catalog && !explicitCustom) {
    return {
      id: raw.id || ballStorageId(catalog.name),
      brand: catalog.brand,
      model: catalog.model,
      name: catalog.name,
      finish,
      category: catalog.category,
      compression: catalog.compression,
      feel: catalog.feel,
      cover: catalog.category,
      custom: false,
      customBrand: '',
      customModel: '',
    };
  }

  if (explicitCustom || (!catalog && (customBrand || customModel))) {
    const name = [customBrand, customModel].filter(Boolean).join(' ') || CUSTOM_BALL;
    return {
      id: 'custom',
      brand: customBrand,
      model: customModel || CUSTOM_BALL,
      name,
      finish,
      category: '',
      compression: null,
      feel: '',
      cover: '',
      custom: true,
      customBrand,
      customModel,
    };
  }

  const fallbackName = String(raw.name || raw.model || '').trim();
  if (!fallbackName || fallbackName === CUSTOM_BALL) return null;
  const cover = String(raw.cover || raw.category || '').trim();
  return {
    id: raw.id || ballStorageId(fallbackName),
    brand: String(raw.brand || '').trim(),
    model: String(raw.model || fallbackName).trim(),
    name: fallbackName,
    finish,
    category: String(raw.category || cover || '').trim(),
    compression: compressionOf(raw.compression),
    feel: String(raw.feel || '').trim(),
    cover,
    custom: false,
    customBrand: '',
    customModel: '',
  };
}

export function gamerBallLabel(ball) {
  const clean = normalizeGamerBall(ball);
  if (!clean) return '';
  const name = clean.custom
    ? ([clean.customBrand, clean.customModel].filter(Boolean).join(' ') || clean.name)
    : (clean.name || clean.model);
  if (!name) return clean.finish;
  return `${name} · ${clean.finish}`;
}

function normalizeStored(raw) {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        return normalizeGamerBall(JSON.parse(text));
      } catch {
        return normalizeGamerBall(text);
      }
    }
    return normalizeGamerBall(text);
  }
  return normalizeGamerBall(raw);
}

function readStoredBall(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return normalizeStored(raw);
  } catch {
    return null;
  }
}

/**
 * Reads the saved ball, or normalizes a string / structured payload.
 * Storage order: the_turn_gamer_ball_v1, then the-turn-gamer-ball, then bag config.
 */
export function loadGamerBall(raw) {
  if (arguments.length > 0) return normalizeStored(raw);
  const current = readStoredBall(GAMER_BALL_STORAGE_KEY);
  if (current) return current;
  const legacy = readStoredBall(GAMER_BALL_KEY);
  if (legacy) return legacy;
  const config = readJson(BAG_CONFIG_KEY, null);
  return normalizeGamerBall(config?.gamer_ball || config?.gamerBall || null);
}

export function readGamerBall() {
  return loadGamerBall();
}

function writeLocalGamerBall(clean) {
  const serialized = JSON.stringify(clean);
  localStorage.setItem(GAMER_BALL_STORAGE_KEY, serialized);
  try {
    localStorage.setItem(GAMER_BALL_KEY, serialized);
    const config = readJson(BAG_CONFIG_KEY, {});
    const nextConfig = config && typeof config === 'object' && !Array.isArray(config) ? { ...config } : {};
    nextConfig.gamer_ball = clean;
    localStorage.setItem(BAG_CONFIG_KEY, JSON.stringify(nextConfig));
  } catch {
    // Legacy keys stay best-effort. the_turn_gamer_ball_v1 is the source of truth.
  }
}

function publishGamerBall(clean) {
  if (typeof window === 'undefined') return;
  const detail = clean;
  window.dispatchEvent(new CustomEvent(GAMER_BALL_UPDATED_EVENT, { detail }));
  window.dispatchEvent(new CustomEvent(GAMER_BALL_LEGACY_EVENT, { detail }));
}

function persistRemoteGamerBall(clean) {
  supabase.auth.getSession()
    .then(({ data }) => {
      const userId = data?.session?.user?.id;
      if (!userId) return null;
      return supabase.from('profiles').upsert(
        { id: userId, gamer_ball: clean },
        { onConflict: 'id' },
      );
    })
    .then((result) => {
      if (result?.error) {
        // The device copy in the_turn_gamer_ball_v1 stays as the player saved it.
      }
    })
    .catch(() => {
      // A slow or failed profile write must not clear localStorage or rewind the card.
    });
}

export function saveGamerBall(ballPayload) {
  const clean = normalizeGamerBall(ballPayload);
  if (!clean) return null;
  try {
    writeLocalGamerBall(clean);
  } catch {
    // The in-memory selection still updates the open Golf Ball card.
  }
  publishGamerBall(clean);
  persistRemoteGamerBall(clean);
  return clean;
}

export function writeGamerBall(ball) {
  return Promise.resolve(saveGamerBall(ball));
}
