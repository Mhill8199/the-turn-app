import { supabase } from '../lib/supabase';
import { homeCourseFromProfile, normalizeHomeCourse, readHomeCourse, writeHomeCourse } from './homeCourse';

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
    const core = { id: userId, onboarding_completed: true };
    if (full.display_name) core.display_name = full.display_name;
    if (full.scoring_goal != null) core.scoring_goal = full.scoring_goal;
    if (full.handicap_index != null) core.handicap_index = full.handicap_index;
    error = await upsertRow(core);
    if (!error) return next;
    await upsertRow({ id: userId, display_name: full.display_name || undefined });
  } catch {
    // A missing column or a down network keeps the local mirror.
  }
  return next;
}
