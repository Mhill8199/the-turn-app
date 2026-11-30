import { supabase } from '../lib/supabase';

export const GAMER_BALL_KEY = 'the-turn-gamer-ball';
export const GAMER_BALL_EVENT = 'the-turn-gamer-ball';
export const BAG_CONFIG_KEY = 'the-turn-bag-config';

export const GAMER_BALL_MODELS = [
  'Titleist Pro V1',
  'Titleist Pro V1x',
  'Titleist AVX',
  'Callaway Chrome Tour',
  'Callaway Supersoft',
  'TaylorMade TP5',
  'TaylorMade TP5x',
  'TaylorMade Tour Response',
  'Bridgestone Tour B X',
  'Bridgestone Tour B RX',
  'Srixon Z-Star',
  'Vice Pro',
];

export const GAMER_BALL_FINISHES = ['White', 'High-Vis Yellow', 'Matte / Divide'];
export const CUSTOM_BALL = 'Custom';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function normalizeGamerBall(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const finish = GAMER_BALL_FINISHES.includes(raw.finish) ? raw.finish : 'White';
  const model = String(raw.model || '').trim();
  const customBrand = String(raw.customBrand || raw.brand || '').trim();
  const customModel = String(raw.customModel || '').trim();
  const custom = raw.custom === true || model === CUSTOM_BALL || (!GAMER_BALL_MODELS.includes(model) && (customBrand || customModel));
  if (!custom && !GAMER_BALL_MODELS.includes(model)) return null;
  return {
    model: custom ? CUSTOM_BALL : model,
    customBrand: custom ? customBrand : '',
    customModel: custom ? customModel : '',
    finish,
    custom,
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

export async function writeGamerBall(ball, userId) {
  const clean = normalizeGamerBall(ball);
  if (!clean) return null;
  try {
    localStorage.setItem(GAMER_BALL_KEY, JSON.stringify(clean));
    const config = readJson(BAG_CONFIG_KEY, {});
    const nextConfig = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
    nextConfig.gamer_ball = clean;
    localStorage.setItem(BAG_CONFIG_KEY, JSON.stringify(nextConfig));
  } catch {
    // The in-memory selection still attaches to the next round.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GAMER_BALL_EVENT, { detail: clean }));
  }
  if (userId) {
    try {
      await supabase.from('profiles').update({ gamer_ball: clean }).eq('id', userId);
    } catch {
      // Local storage and the bag config still hold the ball.
    }
  }
  return clean;
}
