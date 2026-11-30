import { STARTER_COURSES } from './globalCourseCatalog';
import { supabase } from '../lib/supabase';

export const COMPLETED_ROUNDS_KEY = 'completedRounds';
export const ROUND_HISTORY_KEY = 'roundHistory';
export const SCORES_KEY = 'the-turn-scores-v2';
export const COMPLETED_ROUNDS_EVENT = 'the-turn-completed-rounds';

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readJson(key, fallback) {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function cleanPlace(value) {
  const text = String(value || '').trim();
  if (!text || text === 'Location Pending') return '';
  return text;
}

function normalizeHole(entry, number) {
  if (entry == null) return null;
  const holeNumber = finite(typeof entry === 'object' ? (entry.number ?? entry.hole ?? number) : number);
  if (holeNumber == null) return null;
  const score = finite(typeof entry === 'number' ? entry : (entry.score ?? entry.strokes ?? entry.gross));
  const putts = typeof entry === 'object' && entry ? finite(entry.putts) : null;
  const par = typeof entry === 'object' && entry ? finite(entry.par) : null;
  const yards = typeof entry === 'object' && entry ? finite(entry.yards ?? entry.yardage) : null;
  let gir = null;
  let fir = null;
  if (typeof entry === 'object' && entry) {
    if (entry.gir != null && entry.gir !== '') gir = Boolean(entry.gir);
    const rawFir = entry.fir === true ? 'hit' : entry.fir;
    if (rawFir && rawFir !== 'na') fir = rawFir === 'hit' ? 'hit' : String(rawFir);
  }
  return {
    number: holeNumber,
    par,
    yards,
    score,
    putts,
    gir,
    fir,
  };
}

function holesFrom(value) {
  if (Array.isArray(value)) {
    return value.map((entry, index) => normalizeHole(entry, entry?.number ?? index + 1)).filter(Boolean);
  }
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([number, entry]) => normalizeHole(entry, number))
      .filter(Boolean)
      .sort((a, b) => a.number - b.number);
  }
  return [];
}

function sumIfComplete(holes, field) {
  if (!holes.length || holes.some((hole) => hole[field] == null)) return null;
  return holes.reduce((sum, hole) => sum + hole[field], 0);
}

export function summarizeRound(round) {
  const holes = Array.isArray(round?.holes) ? round.holes : [];
  const scored = holes.filter((hole) => hole.score != null);
  const gross = finite(round?.gross) ?? (scored.length ? scored.reduce((sum, hole) => sum + hole.score, 0) : null);
  const parsKnown = scored.length > 0 && scored.every((hole) => hole.par != null);
  const scoreToPar = finite(round?.scoreToPar) ?? (parsKnown && gross != null
    ? gross - scored.reduce((sum, hole) => sum + hole.par, 0)
    : null);
  const puttsKnown = scored.length > 0 && scored.every((hole) => hole.putts != null);
  const putts = finite(round?.putts) ?? (puttsKnown ? scored.reduce((sum, hole) => sum + hole.putts, 0) : null);
  const girHoles = holes.filter((hole) => hole.gir != null);
  const girPct = finite(round?.girPct) ?? (girHoles.length
    ? Math.round((girHoles.filter((hole) => hole.gir).length / girHoles.length) * 100)
    : null);
  const firHoles = holes.filter((hole) => hole.par != null && hole.par > 3 && hole.fir != null);
  const firPct = finite(round?.firPct) ?? (firHoles.length
    ? Math.round((firHoles.filter((hole) => hole.fir === 'hit').length / firHoles.length) * 100)
    : null);
  const yardage = finite(round?.yardage) ?? sumIfComplete(holes, 'yards');
  return { gross, scoreToPar, putts, girPct, firPct, yardage };
}

function normalizeAchievement(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    const title = entry.trim();
    if (!title) return null;
    return { id: title.toLowerCase().replace(/\s+/g, '-'), title, isNew: false };
  }
  const title = String(entry.title || entry.name || '').trim();
  const id = String(entry.id || title.toLowerCase().replace(/\s+/g, '-')).trim();
  if (!id || !title) return null;
  return { id, title, isNew: Boolean(entry.isNew) };
}

export function normalizeRound(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const holes = holesFrom(raw.holes || raw.holeRows || raw.scorecard || raw.scores);
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const courseName = String(raw.courseName || raw.course_name || raw.name || '').trim();
  const id = String(raw.id || raw.client_id || raw.clientId || raw.roundId || raw.round_id || '').trim();
  if (!id && !courseName && !holes.length) return null;
  const achievements = (Array.isArray(raw.achievements) ? raw.achievements : [])
    .map(normalizeAchievement)
    .filter(Boolean);
  const draft = {
    id: id || `round:${courseName}:${raw.playedAt || raw.played_at || ''}:${holes.map((hole) => hole.score ?? '').join('.')}`,
    clientId: String(raw.clientId || raw.client_id || id || '').trim(),
    userId: raw.userId || raw.user_id || null,
    courseId: String(raw.courseId || raw.course_id || '').trim(),
    courseName,
    city: cleanPlace(raw.city),
    state: cleanPlace(raw.state),
    playedAt: raw.playedAt || raw.played_at || raw.date || raw.completedAt || null,
    teeBox: String(raw.teeBox || raw.tee_box || raw.tee || '').trim(),
    holes,
    achievements,
    gross: finite(raw.gross ?? raw.totalGross ?? raw.score ?? stats.score),
    scoreToPar: finite(raw.scoreToPar ?? raw.score_to_par ?? stats.scoreToPar),
    putts: finite(raw.putts ?? raw.totalPutts ?? stats.putts),
    firPct: finite(raw.firPct ?? raw.fir_pct ?? raw.fir ?? stats.fir),
    girPct: finite(raw.girPct ?? raw.gir_pct ?? raw.gir ?? stats.gir),
    yardage: finite(raw.yardage ?? raw.totalYardage ?? raw.yards),
    newAchievements: Boolean(raw.newAchievements),
  };
  const summary = summarizeRound(draft);
  draft.gross = summary.gross;
  draft.scoreToPar = summary.scoreToPar;
  draft.putts = summary.putts;
  draft.firPct = summary.firPct;
  draft.girPct = summary.girPct;
  draft.yardage = summary.yardage;
  if (!draft.newAchievements) draft.newAchievements = draft.achievements.some((badge) => badge.isNew);
  return draft;
}

function playedStamp(round) {
  if (round?.playedAt == null || round.playedAt === '') return null;
  if (typeof round.playedAt === 'number' && Number.isFinite(round.playedAt)) {
    return round.playedAt < 1e12 ? round.playedAt * 1000 : round.playedAt;
  }
  const parsed = new Date(round.playedAt).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function byNewest(a, b) {
  const aStamp = playedStamp(a);
  const bStamp = playedStamp(b);
  if (aStamp == null && bStamp == null) return String(b.id).localeCompare(String(a.id));
  if (aStamp == null) return 1;
  if (bStamp == null) return -1;
  return bStamp - aStamp;
}

function sameIdentity(a, b) {
  const keys = [a?.id, a?.clientId].filter(Boolean);
  const other = [b?.id, b?.clientId].filter(Boolean);
  return keys.some((key) => other.includes(key));
}

function richer(a, b) {
  const score = (round) => (round.holes || []).filter((hole) => hole.score != null).length
    + (round.playedAt ? 2 : 0)
    + (round.courseName ? 1 : 0)
    + (round.achievements?.length || 0);
  return score(a) >= score(b) ? a : b;
}

function dedupeRounds(list) {
  const rows = [];
  for (const round of list) {
    if (!round) continue;
    const index = rows.findIndex((item) => sameIdentity(item, round));
    if (index === -1) rows.push(round);
    else rows[index] = richer(rows[index], round);
  }
  return rows.sort(byNewest);
}

function coursePool() {
  const custom = readJson('the-turn-custom-courses', []);
  const selected = readJson('the-turn-selected-course', null);
  const pool = [...STARTER_COURSES, ...(Array.isArray(custom) ? custom : [])];
  if (selected?.id) pool.push(selected);
  return pool;
}

function roundsFromScores() {
  const scores = readJson(SCORES_KEY, {});
  if (!scores || typeof scores !== 'object' || Array.isArray(scores)) return [];
  const pool = coursePool();
  const rounds = [];
  for (const [courseId, holeMap] of Object.entries(scores)) {
    if (!holeMap || typeof holeMap !== 'object') continue;
    const course = pool.find((item) => String(item?.id) === String(courseId));
    const holes = holesFrom(holeMap).filter((hole) => hole.score != null || hole.putts != null);
    if (!holes.length) continue;
    const round = normalizeRound({
      id: `scores:${courseId}`,
      courseId,
      courseName: course?.name || '',
      city: course?.city || '',
      state: course?.state || '',
      holes,
    });
    if (round) rounds.push(round);
  }
  return rounds;
}

function readStoredLists() {
  const completed = readJson(COMPLETED_ROUNDS_KEY, []);
  const history = readJson(ROUND_HISTORY_KEY, []);
  const rows = [];
  for (const source of [completed, history]) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      const round = normalizeRound(item);
      if (round) rows.push(round);
    }
  }
  return dedupeRounds(rows);
}

export function readLocalCompletedRounds() {
  const stored = readStoredLists();
  const finishedCourseIds = new Set(stored.map((round) => round.courseId).filter(Boolean));
  const fromScores = roundsFromScores().filter((round) => !finishedCourseIds.has(round.courseId));
  return dedupeRounds([...stored, ...fromScores]);
}

function writeStored(rounds) {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload = JSON.stringify(rounds);
    localStorage.setItem(COMPLETED_ROUNDS_KEY, payload);
    localStorage.setItem(ROUND_HISTORY_KEY, payload);
    window.dispatchEvent(new CustomEvent(COMPLETED_ROUNDS_EVENT));
  } catch {
    // A full disk keeps the round in memory for this save call.
  }
}

export function earnedAchievements(round, priorRounds = []) {
  const holes = (round?.holes || []).filter((hole) => hole.score != null).sort((a, b) => a.number - b.number);
  const badges = [];
  const priorIds = new Set(
    (priorRounds || []).flatMap((item) => (item.achievements || []).map((badge) => badge.id))
  );
  const add = (id, title) => {
    badges.push({ id, title, isNew: !priorIds.has(id) });
  };
  if (holes.length && priorRounds.filter((item) => (item.holes || []).some((hole) => hole.score != null)).length === 0) {
    add('first-scorecard', 'First Scorecard');
  }
  if (holes.length === 18 && round?.gross != null && round.gross < 80 && holes.every((hole) => hole.score != null)) {
    add('break-80', 'Break 80');
  }
  if (holes.length >= 9 && round?.scoreToPar != null && holes.every((hole) => hole.par != null)) {
    if (round.scoreToPar < 0) add('under-par', 'Under Par');
    else if (round.scoreToPar === 0) add('even-par', 'Even Par');
  }
  if (
    holes.length >= 9
    && holes.every((hole) => hole.putts != null)
    && holes.every((hole) => hole.putts < 3)
  ) {
    add('no-three-putts', 'No 3-Putts');
  }
  let birdieRun = false;
  for (let index = 0; index < holes.length - 1; index += 1) {
    const current = holes[index];
    const next = holes[index + 1];
    if (next.number !== current.number + 1) continue;
    if (current.par == null || next.par == null) continue;
    if (current.score - current.par === -1 && next.score - next.par === -1) birdieRun = true;
  }
  if (birdieRun) add('back-to-back-birdies', 'Back-to-Back Birdies');
  if (holes.some((hole) => hole.par != null && hole.score - hole.par <= -2)) {
    add('eagle', 'Eagle');
  }
  return badges;
}

function remotePayload(round, userId) {
  return {
    user_id: userId,
    client_id: round.id,
    course_id: round.courseId || null,
    course_name: round.courseName || null,
    city: round.city || null,
    state: round.state || null,
    played_at: round.playedAt || null,
    tee_box: round.teeBox || null,
    yardage: round.yardage,
    gross: round.gross,
    score_to_par: round.scoreToPar,
    putts: round.putts,
    fir_pct: round.firPct,
    gir_pct: round.girPct,
    holes: round.holes,
    achievements: round.achievements,
  };
}

async function pushRemote(round, userId) {
  if (!userId || !round?.id) return;
  const row = remotePayload(round, userId);
  try {
    const existing = await supabase.from('rounds').select('id').eq('user_id', userId).eq('client_id', round.id).limit(1);
    if (!existing.error && Array.isArray(existing.data) && existing.data.length) return;
    if (!existing.error) await supabase.from('rounds').insert(row);
  } catch {
    // A missing rounds table stays local.
  }
  try {
    const existing = await supabase.from('scorecards').select('id').eq('user_id', userId).eq('client_id', round.id).limit(1);
    if (!existing.error && Array.isArray(existing.data) && existing.data.length) return;
    if (!existing.error) {
      await supabase.from('scorecards').insert({
        user_id: userId,
        client_id: round.id,
        course_name: round.courseName || null,
        city: round.city || null,
        state: round.state || null,
        played_at: round.playedAt || null,
        tee_box: round.teeBox || null,
        holes: round.holes,
        gross: round.gross,
        putts: round.putts,
        achievements: round.achievements,
      });
    }
  } catch {
    // A missing scorecards table stays local.
  }
}

export function saveCompletedRound(round, userId) {
  const normalized = normalizeRound(round);
  if (!normalized) return null;
  const stored = readStoredLists();
  const existing = stored.find((item) => sameIdentity(item, normalized));
  const kept = stored.filter((item) => !sameIdentity(item, normalized));
  const prior = readLocalCompletedRounds().filter((item) => !sameIdentity(item, normalized));
  let next = normalized;
  if (!existing) {
    const achievements = normalized.achievements.length
      ? normalized.achievements.map((badge) => {
        const earned = earnedAchievements(normalized, prior).find((item) => item.id === badge.id);
        return { ...badge, isNew: earned ? earned.isNew : badge.isNew };
      })
      : earnedAchievements(normalized, prior);
    next = {
      ...normalized,
      userId: userId || normalized.userId || null,
      achievements,
      newAchievements: achievements.some((badge) => badge.isNew),
    };
  } else {
    next = {
      ...existing,
      ...normalized,
      id: existing.id,
      playedAt: existing.playedAt || normalized.playedAt,
      achievements: existing.achievements?.length ? existing.achievements : normalized.achievements,
      newAchievements: existing.achievements?.length ? existing.newAchievements : normalized.newAchievements,
      userId: existing.userId || userId || normalized.userId || null,
    };
    const summary = summarizeRound(next);
    next = { ...next, ...summary };
  }
  writeStored(dedupeRounds([next, ...kept]));
  if (userId) void pushRemote(next, userId);
  return next;
}

function rowsOf(result) {
  if (!result || result.error || !Array.isArray(result.data)) return [];
  return result.data;
}

export async function loadCompletedRounds(userId) {
  const local = readLocalCompletedRounds();
  if (!userId) return local;
  let remote = [];
  try {
    const [rounds, scorecards] = await Promise.all([
      supabase.from('rounds').select('*').eq('user_id', userId),
      supabase.from('scorecards').select('*').eq('user_id', userId),
    ]);
    remote = [...rowsOf(rounds), ...rowsOf(scorecards)].map(normalizeRound).filter(Boolean);
  } catch {
    remote = [];
  }
  const merged = dedupeRounds([...remote, ...local]);
  return merged.filter((round) => {
    if (!String(round.id).startsWith('scores:')) return true;
    return !merged.some((item) => item.id !== round.id && item.courseId && item.courseId === round.courseId);
  });
}
