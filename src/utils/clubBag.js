import { supabase } from '../lib/supabase';

/** Current bag, including optional make and model on every club and putter. */
export const BAG_STORAGE_KEY = 'the_turn_club_bag_v1';
/** Previous bag key. Still written so older screens and saved bags keep loading. */
export const BAG_KEY = 'the-turn-bag';
export const BAG_REV_KEY = 'the-turn-bag-rev';
export const PERFORMANCE_KEY = 'the-turn-club-performance';
export const BAG_EVENT = 'the-turn-bag-updated';
const SETTLED_KEY = 'the-turn-settled-rounds';

export const CLUB_MAKES = [
  'Titleist',
  'TaylorMade',
  'Callaway',
  'Ping',
  'Cobra',
  'Mizuno',
  'Cleveland',
  'Srixon',
  'Scotty Cameron',
  'Odyssey',
  'Bettinardi',
  'L.A.B. Golf',
];

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function optionalText(value) {
  if (value == null) return '';
  return String(value);
}

export function normalizeClub(club) {
  if (!club || typeof club !== 'object') return club;
  return {
    ...club,
    make: optionalText(club.make),
    model: optionalText(club.model),
  };
}

export function normalizeBag(clubs) {
  return Array.isArray(clubs) ? clubs.map((club) => normalizeClub(club)) : [];
}

/** "Titleist · Vokey SM9 60°", or whichever of make / model is set. */
export function clubMakeModel(club) {
  const make = optionalText(club?.make).trim();
  const model = optionalText(club?.model).trim();
  if (make && model) return `${make} \u00B7 ${model}`;
  return make || model;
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

export function readBag() {
  const current = readJson(BAG_STORAGE_KEY, null);
  if (Array.isArray(current)) return normalizeBag(current);
  const legacy = readJson(BAG_KEY, null);
  if (Array.isArray(legacy)) return normalizeBag(legacy);
  return [];
}

/** Writes both bag keys. Does not dispatch or call the network. */
export function mirrorBagLocal(clubs) {
  const next = normalizeBag(clubs);
  const serialized = JSON.stringify(next);
  try {
    localStorage.setItem(BAG_STORAGE_KEY, serialized);
  } catch {
    // Private mode keeps the bag in React state.
  }
  try {
    localStorage.setItem(BAG_KEY, serialized);
  } catch {
    // The v1 key above is the source of truth when the legacy key cannot be written.
  }
  return next;
}

export function readPerformance() {
  const value = readJson(PERFORMANCE_KEY, null);
  return value && typeof value === 'object' ? value : null;
}

export function publishPerformance(partial) {
  const previous = readPerformance() || {};
  const next = { ...previous };
  if (partial && typeof partial === 'object') {
    for (const key of ['score', 'putts', 'gir', 'fir', 'strokesGained', 'misses']) {
      if (Object.prototype.hasOwnProperty.call(partial, key)) next[key] = partial[key];
    }
  }
  try {
    localStorage.setItem(PERFORMANCE_KEY, JSON.stringify(next));
  } catch {
    // The bag event still asks Clubs to re-read whatever is stored.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAG_EVENT, { detail: readBag() }));
  }
  return next;
}

function clubKey(club) {
  return String(club?.club_type || club?.name || '').trim().toLowerCase();
}

export function blendBag(clubs, summary = {}) {
  const list = Array.isArray(clubs) ? clubs.map((club) => ({ ...club })) : [];
  const groups = new Map();
  for (const shot of summary.shots || []) {
    const yards = finite(shot?.yards ?? shot?.carry);
    const label = String(shot?.club || shot?.club_type || '').trim().toLowerCase();
    if (!label || yards == null || yards <= 0) continue;
    const bucket = groups.get(label) || [];
    bucket.push(yards);
    groups.set(label, bucket);
  }
  const gained = new Map();
  for (const row of summary.clubStrokesGained || []) {
    const label = String(row?.club || row?.club_type || '').trim().toLowerCase();
    const value = finite(row?.strokesGained ?? row?.strokes_gained);
    if (label && value != null) gained.set(label, value);
  }
  for (const club of list) {
    const samples = groups.get(clubKey(club));
    if (!samples?.length) continue;
    const added = samples.length;
    const prior = finite(club.shot_count ?? club.shots ?? club.tracked_shots) || 0;
    const baseline = finite(club.carry_yards);
    const sum = samples.reduce((total, yards) => total + yards, 0);
    if (!club.fitting_locked && baseline != null) {
      const next = prior > 0
        ? Math.round(((baseline * prior) + sum) / (prior + added))
        : Math.round((baseline + (sum / added)) / 2);
      const total = finite(club.total_yards);
      if (total != null) club.total_yards = Math.round(total + (next - baseline));
      club.carry_yards = next;
    }
    club.shot_count = prior + added;
    if (gained.has(clubKey(club))) club.strokes_gained = gained.get(clubKey(club));
  }
  return list;
}

export function performanceFromSummary(previous, summary = {}) {
  const next = { ...(previous && typeof previous === 'object' ? previous : {}) };
  const stats = summary.stats && typeof summary.stats === 'object' ? summary.stats : {};
  if (finite(stats.score) != null) next.score = finite(stats.score);
  if (finite(stats.putts) != null) next.putts = finite(stats.putts);
  if (finite(stats.gir) != null) next.gir = finite(stats.gir);
  if (finite(stats.fir) != null) next.fir = finite(stats.fir);
  if (finite(stats.strokesGained) != null) next.strokesGained = finite(stats.strokesGained);
  const left = finite(stats.misses?.left);
  const right = finite(stats.misses?.right);
  if (left != null || right != null) {
    next.misses = {
      left: (finite(next.misses?.left) || 0) + (left || 0),
      right: (finite(next.misses?.right) || 0) + (right || 0),
    };
  }
  return next;
}

function rememberRound(roundId) {
  if (!roundId) return false;
  const seen = new Set(readJson(SETTLED_KEY, []));
  if (seen.has(roundId)) return true;
  seen.add(roundId);
  try {
    localStorage.setItem(SETTLED_KEY, JSON.stringify([...seen].slice(-40)));
  } catch {
    // The in-memory blend still runs once for this call.
  }
  return false;
}

export function writeBag(clubs, { userId, performance } = {}) {
  const next = mirrorBagLocal(clubs);
  try {
    localStorage.setItem(BAG_REV_KEY, String(Date.now()));
    if (performance) localStorage.setItem(PERFORMANCE_KEY, JSON.stringify(performance));
  } catch {
    // The bag JSON is already on the v1 key when this secondary write fails.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAG_EVENT, { detail: next }));
  }
  persistRemote(next, userId, performance);
  return next;
}

async function persistRemote(clubs, userId, performance) {
  if (!userId || !supabase) return;
  try {
    const patch = { id: userId, club_distances: clubs };
    if (performance) patch.club_performance = performance;
    const upserted = await supabase.from('profiles').upsert(patch, { onConflict: 'id' });
    if (upserted?.error) {
      const updatePatch = { club_distances: clubs };
      if (performance) updatePatch.club_performance = performance;
      const updated = await supabase.from('profiles').update(updatePatch).eq('id', userId);
      if (updated?.error && performance) {
        await supabase.from('profiles').update({ club_distances: clubs }).eq('id', userId);
      }
    }
  } catch {
    // Local yardages stay in place when the profile write fails.
  }
  try {
    for (const club of clubs) {
      if (!club?.id) continue;
      const patch = {};
      if (finite(club.carry_yards) != null) patch.carry_yards = club.carry_yards;
      if (finite(club.total_yards) != null) patch.total_yards = club.total_yards;
      if (finite(club.shot_count) != null) patch.shot_count = club.shot_count;
      if (typeof club.fitting_locked === 'boolean') patch.fitting_locked = club.fitting_locked;
      if (finite(club.strokes_gained) != null) patch.strokes_gained = club.strokes_gained;
      if (club.make != null) patch.make = optionalText(club.make);
      if (club.model != null) patch.model = optionalText(club.model);
      if (!Object.keys(patch).length) continue;
      const updated = await supabase.from('golf_clubs').update(patch).eq('id', club.id).eq('user_id', userId);
      if (updated?.error && (patch.make != null || patch.model != null)) {
        const yardageOnly = { ...patch };
        delete yardageOnly.make;
        delete yardageOnly.model;
        if (Object.keys(yardageOnly).length) {
          await supabase.from('golf_clubs').update(yardageOnly).eq('id', club.id).eq('user_id', userId);
        }
      }
    }
  } catch {
    // A missing column must not wipe the local bag.
  }
}

export function settleRoundBag(clubs, summary, options = {}) {
  if (summary?.roundId && rememberRound(summary.roundId)) return Array.isArray(clubs) ? clubs : [];
  const performance = performanceFromSummary(readPerformance(), summary);
  return writeBag(blendBag(clubs, summary), { ...options, performance });
}
