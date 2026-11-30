import { supabase } from '../lib/supabase';
import { resolveVaultImage } from './localPhotoVault';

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
  if (!userId) return [];
  try {
    const { data, error } = await supabase
      .from('wardrobe_items')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error || !Array.isArray(data)) return [];
    return Promise.all(data.map(async (row) => {
      const daysAgo = row.last_worn_at
        ? Math.floor((Date.now() - new Date(row.last_worn_at).getTime()) / (1000 * 60 * 60 * 24))
        : 99;
      return {
        id: row.id,
        category: row.category,
        brand: row.brand || 'Custom',
        name: row.name,
        hex: row.primary_color_hex,
        vibe: row.vibe_tag || 'classic',
        weather: row.weather_tag || 'all',
        lastWornDays: daysAgo,
        imageUrl: await resolveVaultImage(row.image_url),
      };
    }));
  } catch {
    return [];
  }
}

function hourOf(stamp) {
  const hour = Number(String(stamp).slice(11, 13));
  return Number.isFinite(hour) ? hour : null;
}

/**
 * Hourly Open-Meteo forecast for the tee-time window.
 * Returns unavailable instead of a guessed temperature when the request fails.
 */
export async function fetchTeeWindowForecast({ lat, lng, teeDate, teeTime }) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !teeDate) {
    return { unavailable: true };
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('hourly', 'temperature_2m,wind_speed_10m');
  url.searchParams.set('temperature_unit', 'fahrenheit');
  url.searchParams.set('wind_speed_unit', 'mph');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('start_date', teeDate);
  url.searchParams.set('end_date', teeDate);

  try {
    const res = await fetch(url);
    if (!res.ok) return { unavailable: true };
    const data = await res.json();
    const times = data?.hourly?.time || [];
    const temps = data?.hourly?.temperature_2m || [];
    const winds = data?.hourly?.wind_speed_10m || [];
    const rows = times.map((stamp, index) => ({
      hour: hourOf(stamp),
      temp: Number(temps[index]),
      wind: Number(winds[index]),
    })).filter((row) => row.hour != null && Number.isFinite(row.temp) && Number.isFinite(row.wind));

    const morning = rows.filter((row) => row.hour >= 6 && row.hour <= 12);
    const teeHour = Number(String(teeTime || '08:00').slice(0, 2));
    const start = Number.isFinite(teeHour) ? teeHour : 8;
    const windowRows = rows.filter((row) => row.hour >= start && row.hour <= Math.min(start + 4, 23));
    const sample = windowRows.length ? windowRows : [];
    if (!morning.length || !sample.length) return { unavailable: true };

    const swing = Math.max(...morning.map((row) => row.temp)) - Math.min(...morning.map((row) => row.temp));
    const teeRow = rows.find((row) => row.hour === start) || sample[0];
    const avgTemp = morning.reduce((sum, row) => sum + row.temp, 0) / morning.length;
    const avgWind = sample.reduce((sum, row) => sum + row.wind, 0) / sample.length;
    const quickShed = swing >= 10;
    const steadyCoolOrWindy = avgTemp <= 65 || avgWind >= 12;
    let mode = null;
    if (quickShed) mode = 'easy';
    else if (steadyCoolOrWindy) mode = 'hard';

    return {
      unavailable: false,
      tempF: Math.round(teeRow.temp),
      windMph: Math.round(teeRow.wind),
      swingF: Math.round(swing),
      mode,
    };
  } catch {
    return { unavailable: true };
  }
}
