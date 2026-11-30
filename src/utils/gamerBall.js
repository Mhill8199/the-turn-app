import { supabase } from '../lib/supabase';
import {
  CUSTOM_GOLF_BALL,
  GOLF_BALL_FINISHES,
  POPULAR_GOLF_BALLS,
  findPopularGolfBall,
  normalizeGolfBallFinish,
} from '../data/popularGolfBalls';

export const GAMER_BALL_KEY = 'the-turn-gamer-ball';
export const GAMER_BALL_EVENT = 'the-turn-gamer-ball';
export const BAG_CONFIG_KEY = 'the-turn-bag-config';

export const CUSTOM_BALL = CUSTOM_GOLF_BALL;
export const GAMER_BALL_MODELS = POPULAR_GOLF_BALLS.map((ball) => ball.name);
export const GAMER_BALL_FINISHES = GOLF_BALL_FINISHES;

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function catalogFields(model) {
  const catalog = findPopularGolfBall(model);
  if (!catalog) return { category: '', feel: '', compression: null };
  return { category: catalog.category, feel: catalog.feel, compression: catalog.compression };
}

export function normalizeGamerBall(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const finish = normalizeGolfBallFinish(raw.finish);
  const model = String(raw.model || '').trim();
  const customBrand = String(raw.customBrand || raw.brand || '').trim();
  const customModel = String(raw.customModel || '').trim();
  const known = Boolean(findPopularGolfBall(model));
  const custom = raw.custom === true || model === CUSTOM_BALL || (!known && Boolean(customBrand || customModel));
  if (custom) {
    return {
      model: CUSTOM_BALL,
      customBrand,
      customModel,
      finish,
      custom: true,
      category: '',
      feel: '',
      compression: null,
    };
  }
  if (known) {
    return {
      model: findPopularGolfBall(model).name,
      customBrand: '',
      customModel: '',
      finish,
      custom: false,
      ...catalogFields(model),
    };
  }
  if (!model) return null;
  return {
    model,
    customBrand: '',
    customModel: '',
    finish,
    custom: false,
    category: '',
    feel: '',
    compression: null,
  };
}

export function gamerBallLabel(ball) {
  const clean = normalizeGamerBall(ball);
  if (!clean) return '';
  const name = clean.custom
    ? [clean.customBrand, clean.customModel].filter(Boolean).join(' ')
    : clean.model;
  if (!name) return clean.finish;
  return `${name} · ${clean.finish}`;
}

export function readGamerBall() {
  const direct = normalizeGamerBall(readJson(GAMER_BALL_KEY, null));
  if (direct) return direct;
  const config = readJson(BAG_CONFIG_KEY, null);
  return normalizeGamerBall(config?.gamer_ball || config?.gamerBall || null);
}

function writeLocalGamerBall(clean) {
  localStorage.setItem(GAMER_BALL_KEY, JSON.stringify(clean));
  const config = readJson(BAG_CONFIG_KEY, {});
  const nextConfig = config && typeof config === 'object' && !Array.isArray(config) ? { ...config } : {};
  nextConfig.gamer_ball = clean;
  localStorage.setItem(BAG_CONFIG_KEY, JSON.stringify(nextConfig));
}

export async function writeGamerBall(ball, userId) {
  const clean = normalizeGamerBall(ball);
  if (!clean) return null;
  try {
    writeLocalGamerBall(clean);
  } catch {
    // The in-memory selection still attaches to the next round.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GAMER_BALL_EVENT, { detail: clean }));
  }
  if (userId) {
    try {
      const { error } = await supabase.from('profiles').update({ gamer_ball: clean }).eq('id', userId);
      if (error) return clean;
    } catch {
      // A failed remote write leaves the local bag and ball selection in place.
    }
  }
  return clean;
}
