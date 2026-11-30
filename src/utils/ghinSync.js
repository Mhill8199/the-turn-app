import { supabase } from '../lib/supabase';
import { readLocalCompletedRounds } from './completedRounds';

const GHIN_DIGITS = /^\d{7,8}$/;

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function validGhinNumber(value) {
  return GHIN_DIGITS.test(String(value || '').trim());
}

/** WHS count of lowest differentials. Fewer than 3 rounds is not an index. */
export function whsCount(size) {
  if (size < 3) return 0;
  if (size <= 5) return 1;
  if (size <= 8) return 2;
  if (size <= 11) return 3;
  if (size <= 14) return 4;
  if (size <= 16) return 5;
  if (size <= 18) return 6;
  if (size === 19) return 7;
  return 8;
}

function playedStamp(round) {
  const value = round?.playedAt ?? round?.played_at ?? null;
  if (value == null || value === '') return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export function turnGpsIndexFromRounds(rounds) {
  const usable = (Array.isArray(rounds) ? rounds : [])
    .map((round) => {
      const gross = finite(round?.adjustedGross ?? round?.adjusted_gross ?? round?.gross);
      const rating = finite(round?.courseRating ?? round?.course_rating);
      const slope = finite(round?.slope ?? round?.slope_rating);
      if (gross == null || rating == null || slope == null || slope <= 0) return null;
      return {
        playedAt: playedStamp(round),
        differential: ((gross - rating) * 113) / slope,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(0, 20);
  const take = whsCount(usable.length);
  if (!take) return null;
  const lowest = [...usable].sort((a, b) => a.differential - b.differential).slice(0, take);
  const average = lowest.reduce((sum, row) => sum + row.differential, 0) / lowest.length;
  return Math.round(average * 0.96 * 10) / 10;
}

export function localTurnGpsIndex() {
  return turnGpsIndexFromRounds(readLocalCompletedRounds());
}

async function invokeGhin(body) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) {
    return { error: 'Sign in to sync GHIN.' };
  }
  const { data, error } = await supabase.functions.invoke('ghin-sync', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) {
    return { error: 'GHIN sync failed.' };
  }
  if (data?.error) return { error: String(data.error), ...data };
  return data || { error: 'GHIN sync failed.' };
}

export function lookupHandicap(ghinNumber) {
  const number = String(ghinNumber || '').trim();
  return invokeGhin({
    action: 'lookup_handicap',
    ghin_number: number,
    rounds: readLocalCompletedRounds().slice(0, 20).map((round) => ({
      gross: round.gross,
      adjustedGross: round.adjustedGross ?? null,
      courseRating: round.courseRating ?? null,
      slope: round.slope ?? null,
      playedAt: round.playedAt ?? null,
    })),
  });
}

export function postScoreToGhin(round) {
  return invokeGhin({
    action: 'post_score',
    roundId: round?.id,
    clientId: round?.clientId || round?.id,
    courseRating: round?.courseRating ?? null,
    slope: round?.slope ?? null,
    adjustedGross: round?.adjustedGross ?? round?.gross ?? null,
    date: round?.playedAt ?? null,
    homeAway: round?.homeAway ?? null,
    courseName: round?.courseName ?? null,
  });
}
