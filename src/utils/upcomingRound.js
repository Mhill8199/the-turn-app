import { getTeeTimeForecast } from '../lib/weatherPhysics';
import { supabase } from '../lib/supabase';
import { layeringModeForWeather } from './fitRandomizer';
import { loadPersistedClosetItems } from './wardrobeCloset';

export const UPCOMING_KEY = 'the-turn-upcoming-round';
export const LOCKED_FIT_KEY = 'the-turn-locked-fit';
export const UPCOMING_EVENT = 'the-turn-upcoming-round-changed';

function readJson(key) {
  if (typeof localStorage === 'undefined') return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode still keeps the round in memory for this visit.
  }
}

function notify() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(UPCOMING_EVENT));
}

async function persistProfile(userId, patch) {
  if (!userId || !patch) return;
  try {
    await supabase.from('profiles').update(patch).eq('id', userId);
  } catch {
    // The device copy is already saved. A missing column must not block the golfer.
  }
}

export function readUpcomingRound() {
  const round = readJson(UPCOMING_KEY);
  if (!round?.courseName || !round?.teeDate) return null;
  return round;
}

export function readLockedFit() {
  return readJson(LOCKED_FIT_KEY);
}

export async function saveUpcomingRound(round, userId) {
  writeJson(UPCOMING_KEY, round);
  await persistProfile(userId, {
    upcoming_round: round,
    scheduled_course_id: round?.courseId || null,
    scheduled_tee_date: round?.teeDate || null,
  });
  notify();
  return round;
}

export async function saveLockedFit({ userId, lockedFit, courseId, teeDate }) {
  const record = {
    lockedFit: lockedFit || null,
    courseId: courseId || '',
    teeDate: teeDate || '',
    lockedAt: new Date().toISOString(),
  };
  writeJson(LOCKED_FIT_KEY, record);
  await persistProfile(userId, {
    locked_fit: record.lockedFit,
    scheduled_course_id: record.courseId || null,
    scheduled_tee_date: record.teeDate || null,
  });
  notify();
  return record;
}

export async function loadWardrobeCloset(userId) {
  return loadPersistedClosetItems(userId);
}

/** Used only when the tee-window forecast cannot be loaded. Quick-Shed is internal mode "easy". */
export const DEFAULT_LAYERING_MODE = 'easy';

/** A stored hourly success, a recorded miss, or a legacy temperature snapshot. */
export function roundNeedsForecast(round) {
  const forecast = round?.forecast;
  if (!forecast || typeof forecast !== 'object') return true;
  if (forecast.source) return false;
  if (forecast.unavailable !== true && forecast.tempF != null && Number.isFinite(Number(forecast.tempF))) return false;
  return true;
}

export function snapshotForecast(raw) {
  const temp = finiteOrNull(raw?.tempF);
  const hourly = raw?.source === 'open-meteo' && temp != null;
  if (!hourly) {
    return {
      tempF: null,
      feelsLikeF: null,
      windMph: null,
      precipProb: null,
      conditionLabel: 'Forecast unavailable',
      source: raw?.source && raw.source !== 'open-meteo' ? raw.source : 'unavailable',
      unavailable: true,
    };
  }
  const feels = finiteOrNull(raw.feelsLikeF);
  const wind = finiteOrNull(raw.windMph);
  const precip = finiteOrNull(raw.precipProb);
  return {
    tempF: Math.round(temp),
    feelsLikeF: feels == null ? null : Math.round(feels),
    windMph: wind == null ? null : Math.round(wind),
    precipProb: precip == null ? null : Math.round(precip),
    conditionLabel: raw.conditionLabel || 'Forecast',
    source: 'open-meteo',
    unavailable: false,
  };
}

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function formatWeatherPill(forecast) {
  const temp = finiteOrNull(forecast?.tempF);
  const wind = finiteOrNull(forecast?.windMph);
  const failedSource = forecast?.source && forecast.source !== 'open-meteo';
  const live = forecast && forecast.unavailable !== true && !failedSource && temp != null;
  if (!live) return 'Forecast unavailable';
  const parts = [`${Math.round(temp)}°F`];
  if (Number.isFinite(wind)) parts.push(`${Math.round(wind)} mph wind`);
  if (forecast.conditionLabel && forecast.conditionLabel !== 'Forecast unavailable') {
    parts.push(forecast.conditionLabel);
  }
  return parts.join(' · ');
}

export function teeTimeIsoFromRound(round) {
  if (round?.teeTimeIso) return round.teeTimeIso;
  if (round?.teeDate && round?.teeTime) return `${round.teeDate}T${round.teeTime}`;
  return '';
}

/** Fetch the tee-time forecast and attach it. A miss is stored with no temperature. */
export async function withTeeTimeForecast(round) {
  const teeTimeIso = teeTimeIsoFromRound(round);
  let raw = null;
  try {
    raw = await getTeeTimeForecast({
      lat: round?.lat,
      lng: round?.lng,
      teeTimeIso,
    });
  } catch {
    raw = null;
  }
  const forecast = snapshotForecast(raw);
  const mode = forecast.unavailable
    ? (round?.mode === 'hard' || round?.mode === 'easy' ? round.mode : DEFAULT_LAYERING_MODE)
    : (layeringModeForWeather(forecast) || DEFAULT_LAYERING_MODE);
  return { ...round, teeTimeIso, forecast, mode };
}

const PRECIP_CODES = new Set([
  51, 53, 55, 56, 57,
  61, 63, 65, 66, 67,
  71, 73, 75, 77,
  80, 81, 82,
  85, 86,
  95, 96, 99,
]);

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** Tee hour through four hours later, including the next calendar date when the window crosses midnight. */
function teeWindowKeys(teeDate, teeTime) {
  const [year, month, day] = String(teeDate || '').split('-').map(Number);
  const hour = Number(String(teeTime || '').split(':')[0]);
  if (!year || !month || !day || !Number.isFinite(hour) || hour < 0 || hour > 23) return [];
  const base = Date.UTC(year, month - 1, day, hour, 0, 0);
  const keys = [];
  for (let step = 0; step <= 4; step += 1) {
    const stamp = new Date(base + step * 60 * 60 * 1000);
    keys.push(`${stamp.getUTCFullYear()}-${pad2(stamp.getUTCMonth() + 1)}-${pad2(stamp.getUTCDate())}T${pad2(stamp.getUTCHours())}:00`);
  }
  return keys;
}

function layeringFromWindow(rows) {
  const rise = Math.max(...rows.map((row) => row.temp)) - rows[0].temp;
  const avgTemp = rows.reduce((sum, row) => sum + row.temp, 0) / rows.length;
  const avgWind = rows.reduce((sum, row) => sum + row.wind, 0) / rows.length;
  const wet = rows.some((row) => PRECIP_CODES.has(row.code));
  if (rise >= 10) return 'easy';
  if (avgTemp <= 65 || avgWind >= 12 || wet) return 'hard';
  return 'easy';
}

/**
 * Hourly Open-Meteo forecast from tee time through +4 hours at the course.
 * Returns unavailable instead of a guessed temperature when the request fails.
 * mode is Quick-Shed ("easy") or Stay-On ("hard") from that window only.
 */
export async function fetchTeeWindowForecast({ lat, lng, teeDate, teeTime }) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  const keys = teeWindowKeys(teeDate, teeTime);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !keys.length) {
    return { unavailable: true };
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('hourly', 'temperature_2m,wind_speed_10m,weather_code');
  url.searchParams.set('temperature_unit', 'fahrenheit');
  url.searchParams.set('wind_speed_unit', 'mph');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('start_date', keys[0].slice(0, 10));
  url.searchParams.set('end_date', keys[keys.length - 1].slice(0, 10));

  try {
    const res = await fetch(url);
    if (!res.ok) return { unavailable: true };
    const data = await res.json();
    const times = data?.hourly?.time || [];
    const temps = data?.hourly?.temperature_2m || [];
    const winds = data?.hourly?.wind_speed_10m || [];
    const codes = data?.hourly?.weather_code || [];
    const byKey = new Map();
    times.forEach((stamp, index) => {
      const key = String(stamp).slice(0, 16);
      const temp = Number(temps[index]);
      const wind = Number(winds[index]);
      if (!key || !Number.isFinite(temp) || !Number.isFinite(wind)) return;
      const code = Number(codes[index]);
      byKey.set(key, { temp, wind, code: Number.isFinite(code) ? code : null });
    });
    const rows = keys.map((key) => byKey.get(key)).filter(Boolean);
    if (!rows.length) return { unavailable: true };

    const tee = rows[0];
    return {
      unavailable: false,
      tempF: Math.round(tee.temp),
      windMph: Math.round(tee.wind),
      swingF: Math.round(Math.max(...rows.map((row) => row.temp)) - tee.temp),
      mode: layeringFromWindow(rows),
    };
  } catch {
    return { unavailable: true };
  }
}
