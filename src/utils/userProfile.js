import { supabase } from '../lib/supabase';
import { homeCourseFromProfile, normalizeHomeCourse, readHomeCourse, writeHomeCourse } from './homeCourse';
import { DIVISION_KEY, normalizeDivision } from './matchmaking';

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

function normalizeGender(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'male' || text === 'm' || text === 'man') return 'male';
  if (text === 'female' || text === 'f' || text === 'woman') return 'female';
  if (text === 'unspecified' || text === 'prefer not to say') return 'unspecified';
  return '';
}

function ghinColumns(profile) {
  if (!profile || typeof profile !== 'object') return {};
  const row = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(profile, key);
  if (has('ghin_number')) row.ghin_number = profile.ghin_number ? String(profile.ghin_number) : null;
  if (has('ghin_verified')) row.ghin_verified = profile.ghin_verified === true;
  if (has('ghin_index')) {
    const number = Number(profile.ghin_index);
    row.ghin_index = Number.isFinite(number) ? Math.round(number * 10) / 10 : null;
  }
  if (has('ghin_last_synced_at')) row.ghin_last_synced_at = profile.ghin_last_synced_at || null;
  if (has('ghin_consent_granted')) row.ghin_consent_granted = profile.ghin_consent_granted === true;
  if (has('handicap_source')) {
    row.handicap_source = ['ghin', 'turn_gps', 'estimated'].includes(profile.handicap_source)
      ? profile.handicap_source
      : 'estimated';
  }
  if (has('gamer_ball')) row.gamer_ball = profile.gamer_ball || null;
  return row;
}

function preferenceColumns(profile) {
  const row = {};
  const division = normalizeDivision(profile?.preferred_foursome_division);
  const gender = normalizeGender(profile?.golfer_gender);
  if (division) row.preferred_foursome_division = division;
  if (gender) row.golfer_gender = gender;
  return row;
}

function keptText(remote, cached, key, normalize) {
  const remoteHas = remote && typeof remote === 'object' && Object.prototype.hasOwnProperty.call(remote, key);
  const remoteValue = remoteHas ? normalize(remote[key]) : '';
  const cachedValue = normalize(cached?.[key]);
  if (remoteValue) return remoteValue;
  if (cachedValue) return cachedValue;
  if (remoteHas) return null;
  return undefined;
}

function keptDivision(remote, cached) {
  const stored = keptText(remote, cached, 'preferred_foursome_division', normalizeDivision);
  if (stored) return stored;
  try {
    const dedicated = normalizeDivision(localStorage.getItem(DIVISION_KEY));
    if (dedicated) return dedicated;
  } catch {
    // A blocked store still keeps the profile mirror.
  }
  return stored;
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
  const division = keptDivision(remote, cached);
  const gender = keptText(remote, cached, 'golfer_gender', normalizeGender);
  if (division !== undefined) merged.preferred_foursome_division = division;
  if (gender !== undefined) merged.golfer_gender = gender;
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
  Object.assign(row, handicapColumns(profile), preferenceColumns(profile), ghinColumns(profile));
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
  if (partial && Object.prototype.hasOwnProperty.call(partial, 'preferred_foursome_division')) {
    next.preferred_foursome_division = normalizeDivision(partial.preferred_foursome_division) || 'coed';
    try {
      localStorage.setItem(DIVISION_KEY, next.preferred_foursome_division);
    } catch {
      // The profile mirror already holds the division.
    }
  }
  if (partial && Object.prototype.hasOwnProperty.call(partial, 'golfer_gender')) {
    next.golfer_gender = normalizeGender(partial.golfer_gender) || null;
  }
  if (Array.isArray(partial?.club_distances)) {
    try {
      localStorage.setItem('the_turn_club_bag_v1', JSON.stringify(partial.club_distances));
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
    const core = { id: userId, onboarding_completed: true, ...handicapColumns(next), ...preferenceColumns(next) };
    if (full.display_name) core.display_name = full.display_name;
    if (full.scoring_goal != null) core.scoring_goal = full.scoring_goal;
    if (full.handicap_index != null) core.handicap_index = full.handicap_index;
    error = await upsertRow(core);
    if (!error) return next;
    const withoutHandicap = { ...core };
    delete withoutHandicap.current_handicap;
    delete withoutHandicap.target_handicap;
    delete withoutHandicap.preferred_foursome_division;
    delete withoutHandicap.golfer_gender;
    error = await upsertRow(withoutHandicap);
    if (!error) return next;
    await upsertRow({ id: userId, onboarding_completed: true, display_name: full.display_name || undefined });
  } catch {
    // A missing column or a down network keeps the local mirror.
  }
  return next;
}
