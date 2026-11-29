import { supabase } from '../lib/supabase';
import { homeCourseFromProfile, normalizeHomeCourse, readHomeCourse, writeHomeCourse } from './homeCourse';

/** Plus handicaps are stored below zero. +5.0 is -5. Scratch is 0. */
export const TARGET_HANDICAP_MIN = -5;
export const TARGET_HANDICAP_MAX = 36;
export const TARGET_HANDICAP_STEP = 0.5;

function finiteHandicap(value) {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  if (!text || text.toLowerCase() === 'unestablished') return null;
  const plus = /^\+\s*(\d+(?:\.\d+)?)$/.exec(text);
  const number = plus ? -Number(plus[1]) : Number(text);
  return Number.isFinite(number) ? number : null;
}

export function clampTargetHandicap(value) {
  const number = finiteHandicap(value);
  if (number == null) return null;
  const clamped = Math.min(TARGET_HANDICAP_MAX, Math.max(TARGET_HANDICAP_MIN, number));
  const snapped = Math.round(clamped / TARGET_HANDICAP_STEP) * TARGET_HANDICAP_STEP;
  const bounded = Math.min(TARGET_HANDICAP_MAX, Math.max(TARGET_HANDICAP_MIN, snapped));
  return Math.round(bounded * 10) / 10;
}

export function normalizeCurrentHandicap(value) {
  const number = finiteHandicap(value);
  if (number == null) return null;
  const clamped = Math.min(54, Math.max(TARGET_HANDICAP_MIN, number));
  return Math.round(clamped * 10) / 10;
}

export function formatHandicapGoal(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  if (number === 0) return 'Scratch';
  if (number < 0) return `+${Math.abs(number).toFixed(1)}`;
  return number.toFixed(1);
}

function handicapColumns(profile) {
  const row = {};
  if (profile && Object.prototype.hasOwnProperty.call(profile, 'current_handicap')) {
    row.current_handicap = normalizeCurrentHandicap(profile.current_handicap);
  }
  if (profile && Object.prototype.hasOwnProperty.call(profile, 'target_handicap')) {
    row.target_handicap = profile.target_handicap == null ? null : clampTargetHandicap(profile.target_handicap);
  }
  return row;
}

function keptHandicap(remote, cached, key, normalize) {
  const remoteHas = remote && typeof remote === 'object' && Object.prototype.hasOwnProperty.call(remote, key);
  const remoteValue = remoteHas ? normalize(remote[key]) : null;
  const cachedValue = normalize(cached?.[key]);
  if (remoteValue != null) return remoteValue;
  if (cachedValue != null) return cachedValue;
  if (remoteHas) return null;
  return cached && Object.prototype.hasOwnProperty.call(cached, key) ? normalize(cached[key]) : undefined;
}

export function profileStorageKey(userId) {
  return `turn_user_profile_${userId}`;
}

export function readCachedProfile(userId) {
  if (!userId || typeof localStorage === 'undefined') return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(profileStorageKey(userId)) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(userId, profile) {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(profileStorageKey(userId), JSON.stringify(profile));
    localStorage.setItem('the-turn-onboarded', 'true');
  } catch {
    // The remote upsert still carries the same fields when the network is up.
  }
}

function homeColumns(course) {
  const home = normalizeHomeCourse(course);
  if (!home) return {};
  return {
    home_course_id: home.publicId || null,
    home_course_name: home.name,
    home_course_city: home.city || null,
    home_course_state: home.state || null,
    home_course_lat: home.lat,
    home_course_lon: home.lon,
  };
}

export function mergeProfileSources(userId, remote) {
  const cached = readCachedProfile(userId) || {};
  const localHome = readHomeCourse();
  const remoteHome = homeCourseFromProfile(remote);
  const home = remoteHome || normalizeHomeCourse(cached.home_course) || localHome;
  if (home) writeHomeCourse(home);
  const clubDistances = Array.isArray(remote?.club_distances) && remote.club_distances.length
    ? remote.club_distances
    : (Array.isArray(cached.club_distances) ? cached.club_distances : undefined);
  const merged = {
    ...cached,
    ...(remote && typeof remote === 'object' ? remote : {}),
    id: userId,
    home_course: home || null,
    ...(home ? homeColumns(home) : {}),
    ...(clubDistances ? { club_distances: clubDistances } : {}),
  };
  if (remote?.onboarding_completed === true || cached.onboarding_completed === true) {
    merged.onboarding_completed = true;
  }
  const currentHandicap = keptHandicap(remote, cached, 'current_handicap', normalizeCurrentHandicap);
  const targetHandicap = keptHandicap(remote, cached, 'target_handicap', clampTargetHandicap);
  if (currentHandicap !== undefined) merged.current_handicap = currentHandicap;
  if (targetHandicap !== undefined) merged.target_handicap = targetHandicap;
  writeCachedProfile(userId, merged);
  return merged;
}

function profileRow(userId, profile) {
  const home = normalizeHomeCourse(profile.home_course) || homeCourseFromProfile(profile);
  const row = {
    id: userId,
    onboarding_completed: true,
    ...homeColumns(home),
  };
  if (profile.display_name) row.display_name = profile.display_name;
  if (profile.full_name) row.full_name = profile.full_name;
  if (profile.scoring_goal != null && profile.scoring_goal !== '') row.scoring_goal = Number(profile.scoring_goal);
  if (profile.handicap_index != null && profile.handicap_index !== '') row.handicap_index = Number(profile.handicap_index);
  if (Array.isArray(profile.club_distances)) row.club_distances = profile.club_distances;
  Object.assign(row, handicapColumns(profile));
  return row;
}

async function upsertRow(row) {
  const { error } = await supabase.from('profiles').upsert(row, { onConflict: 'id' });
  return error || null;
}

export async function saveUserProfile(userId, partial) {
  if (!userId) return null;
  const prev = readCachedProfile(userId) || {};
  const home = partial?.home_course ? normalizeHomeCourse(partial.home_course) : (normalizeHomeCourse(prev.home_course) || readHomeCourse());
  if (partial?.home_course) writeHomeCourse(partial.home_course);
  const next = {
    ...prev,
    ...partial,
    id: userId,
    onboarding_completed: true,
    home_course: home,
    ...homeColumns(home),
  };
  if (partial && Object.prototype.hasOwnProperty.call(partial, 'current_handicap')) {
    next.current_handicap = normalizeCurrentHandicap(partial.current_handicap);
  }
  if (partial && Object.prototype.hasOwnProperty.call(partial, 'target_handicap')) {
    next.target_handicap = partial.target_handicap == null ? null : clampTargetHandicap(partial.target_handicap);
  }
  if (Array.isArray(partial?.club_distances)) {
    try {
      localStorage.setItem('the-turn-bag', JSON.stringify(partial.club_distances));
    } catch {
      // The profile mirror still has the yardages.
    }
  }
  writeCachedProfile(userId, next);

  const full = profileRow(userId, next);
  try {
    let error = await upsertRow(full);
    if (!error) return next;
    const core = { id: userId, onboarding_completed: true, ...handicapColumns(next) };
    if (full.display_name) core.display_name = full.display_name;
    if (full.scoring_goal != null) core.scoring_goal = full.scoring_goal;
    if (full.handicap_index != null) core.handicap_index = full.handicap_index;
    error = await upsertRow(core);
    if (!error) return next;
    const withoutHandicap = { ...core };
    delete withoutHandicap.current_handicap;
    delete withoutHandicap.target_handicap;
    error = await upsertRow(withoutHandicap);
    if (!error) return next;
    await upsertRow({ id: userId, onboarding_completed: true, display_name: full.display_name || undefined });
  } catch {
    // A missing column or a down network keeps the local mirror.
  }
  return next;
}
