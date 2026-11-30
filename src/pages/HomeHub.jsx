import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Play, Settings, Trophy, X } from 'lucide-react';
import CourseSearchField from '../components/CourseSearchField';
import RoundSetupModal from '../components/RoundSetupModal';
import UpcomingRoundCard from '../components/UpcomingRoundCard';
import { GolfGoalFields } from '../components/OnboardingModal';
import VeteranOwnedBadge from '../components/VeteranOwnedBadge';
import VerificationBadge, { indexLabel, resolveVerification } from '../components/VerificationBadge';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { STARTER_COURSES } from '../utils/globalCourseCatalog';
import { useHomeCourse } from '../utils/homeCourse';
import { UPCOMING_EVENT, readUpcomingRound } from '../utils/upcomingRound';
import { clampTargetHandicap, formatHandicapGoal } from '../utils/userProfile';
import { hasProAccess } from '../utils/entitlements';

const EM = '\u2014';
const FOCUS_KEYS = ['DRIVING', 'APPR', 'SHORT', 'PUTTING'];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function profileNumber(profile, keys) {
  for (const key of keys) {
    const number = finite(profile?.[key]);
    if (number != null) return number;
  }
  return null;
}

function displayNameOf(user, profile) {
  const meta = user?.user_metadata || {};
  const named = profile?.display_name || profile?.full_name || profile?.name || meta.display_name || meta.full_name || meta.name;
  if (named) return String(named);
  if (user?.email) return String(user.email).split('@')[0];
  return 'Golfer';
}

function parseHole(entry, par) {
  const strokes = typeof entry === 'number' ? entry : finite(entry?.strokes);
  if (strokes == null) return null;
  const putts = typeof entry === 'number' ? null : finite(entry?.putts);
  const longest = typeof entry === 'object' && entry
    ? finite(entry.longest_putt_ft ?? entry.longestPuttFt ?? entry.putt_feet ?? entry.puttFeet)
    : null;
  return {
    strokes,
    putts,
    gir: typeof entry === 'object' && entry && entry.gir != null ? Boolean(entry.gir) : null,
    fir: typeof entry === 'object' && entry ? entry.fir : null,
    par,
    longest,
  };
}

function collectRounds() {
  const scores = readJson('the-turn-scores-v2', {});
  const custom = readJson('the-turn-custom-courses', []);
  const selected = readJson('the-turn-selected-course', null);
  const pool = [...STARTER_COURSES, ...(Array.isArray(custom) ? custom : [])];
  if (selected?.id) pool.push(selected);
  const rounds = [];
  if (!scores || typeof scores !== 'object') return rounds;
  for (const [courseId, holeMap] of Object.entries(scores)) {
    if (!holeMap || typeof holeMap !== 'object') continue;
    const course = pool.find((item) => String(item?.id) === String(courseId));
    const numbers = Object.keys(holeMap).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    const holes = [];
    for (const number of numbers) {
      const metaPar = finite(course?.holes?.find((hole) => hole.number === number)?.par) ?? 4;
      const row = parseHole(holeMap[number] ?? holeMap[String(number)], metaPar);
      if (row) holes.push({ number, ...row });
    }
    if (!holes.length) continue;
    let girHits = 0;
    let girKnown = 0;
    let firHits = 0;
    let firEligible = 0;
    let longest = null;
    let puttSum = 0;
    let puttHoles = 0;
    for (const hole of holes) {
      const gir = hole.gir != null
        ? hole.gir
        : (hole.putts != null ? hole.strokes - hole.putts <= hole.par - 2 : null);
      if (gir != null) {
        girKnown += 1;
        if (gir) girHits += 1;
      }
      if (hole.par > 3) {
        firEligible += 1;
        if (hole.fir === 'hit' || hole.fir === true) firHits += 1;
      }
      if (hole.putts != null) {
        puttSum += hole.putts;
        puttHoles += 1;
      }
      if (hole.longest != null) longest = longest == null ? hole.longest : Math.max(longest, hole.longest);
    }
    rounds.push({
      id: courseId,
      name: course?.name || 'Saved course',
      holes: holes.length,
      strokes: holes.reduce((sum, hole) => sum + hole.strokes, 0),
      putts: puttHoles ? puttSum : null,
      puttHoles,
      girPct: girKnown ? Math.round((girHits / girKnown) * 100) : null,
      firPct: firEligible ? Math.round((firHits / firEligible) * 100) : null,
      longest,
      holeRows: holes,
    });
  }
  return rounds;
}

function scoringBuckets(rounds) {
  const buckets = { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0 };
  for (const round of rounds) {
    for (const hole of round.holeRows) {
      const diff = hole.strokes - hole.par;
      if (diff <= -2) buckets.eagle += 1;
      else if (diff === -1) buckets.birdie += 1;
      else if (diff === 0) buckets.par += 1;
      else if (diff === 1) buckets.bogey += 1;
      else buckets.double += 1;
    }
  }
  return buckets;
}

function mentalRates(rounds) {
  let chances = 0;
  let bounce = 0;
  let repeat = 0;
  for (const round of rounds) {
    const holes = round.holeRows;
    for (let index = 0; index < holes.length - 1; index += 1) {
      const current = holes[index];
      const next = holes[index + 1];
      if (next.number !== current.number + 1) continue;
      if (current.strokes <= current.par) continue;
      chances += 1;
      if (next.strokes <= next.par) bounce += 1;
      else repeat += 1;
    }
  }
  if (!chances) return { bounce: null, repeat: null };
  return {
    bounce: Math.round((bounce / chances) * 100),
    repeat: Math.round((repeat / chances) * 100),
  };
}

function mapFocus(value) {
  const text = String(value || '').toLowerCase();
  if (!text) return null;
  if (/driv|tee|off the tee/.test(text)) return 'DRIVING';
  if (/appr|approach|iron|gir/.test(text)) return 'APPR';
  if (/short|chip|pitch|wedge/.test(text)) return 'SHORT';
  if (/putt/.test(text)) return 'PUTTING';
  return null;
}

function sgValue(profile, roundList, keys) {
  const fromProfile = profileNumber(profile, keys);
  if (fromProfile != null) return fromProfile;
  for (const round of roundList) {
    for (const key of keys) {
      const value = finite(round[key]);
      if (value != null) return value;
    }
  }
  return null;
}

function Ring({ label, value, color = '#10B981' }) {
  const known = value != null;
  const pct = known ? Math.max(0, Math.min(100, value)) : 0;
  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const stroke = known ? color : 'rgba(255,255,255,0.2)';
  return (
    <div className="flex flex-1 flex-col items-center gap-1">
      <div className="relative h-[76px] w-[76px]">
        <svg className="h-[76px] w-[76px]" viewBox="0 0 76 76" aria-hidden="true">
          <circle cx="38" cy="38" r={radius} stroke="rgba(255,255,255,0.08)" strokeWidth="6" fill="none" />
          <circle
            cx="38"
            cy="38"
            r={radius}
            stroke={stroke}
            strokeWidth="6"
            fill="none"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference - (pct / 100) * circumference}
            transform="rotate(-90 38 38)"
          />
        </svg>
        <div className="num-display absolute inset-0 flex items-center justify-center text-sm text-white">
          {known ? `${value}%` : EM}
        </div>
      </div>
      <div className="text-center text-[10px] font-semibold uppercase tracking-wider text-white/60">{label}</div>
    </div>
  );
}

function parseTeeStamp(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const text = String(value).trim();
  if (!text || /^\d{4}-\d{2}-\d{2}$/.test(text) || /^\d{2}:\d{2}/.test(text)) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? text.replace(' ', 'T') : text;
  const parsed = new Date(normalized).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDateAndTime(date, time) {
  const day = String(date || '').slice(0, 10);
  const clock = String(time || '').trim().slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(clock)) return null;
  const [year, month, dateNum] = day.split('-').map(Number);
  const [hour, minute] = clock.split(':').map(Number);
  const stamp = new Date(year, month - 1, dateNum, hour, minute || 0, 0, 0).getTime();
  return Number.isFinite(stamp) ? stamp : null;
}

function withinHour(stamp, now) {
  return stamp != null && Math.abs(stamp - now) <= 60 * 60 * 1000;
}

function upcomingStamp(round) {
  if (!round) return null;
  return parseDateAndTime(round.teeDate, round.teeTime)
    ?? parseTeeStamp(round.teeTimestamp)
    ?? parseTeeStamp(round.scheduled_tee_date);
}

function lobbyStamp(row) {
  if (!row || typeof row !== 'object') return null;
  return parseTeeStamp(row.tee_time)
    ?? parseTeeStamp(row.teeTime)
    ?? parseDateAndTime(row.tee_date || row.teeDate || row.scheduled_tee_date, row.tee_time || row.teeTime)
    ?? parseTeeStamp(row.starts_at || row.start_at || row.scheduled_at);
}

function courseFromUpcoming(round) {
  return {
    id: round.courseId || '',
    publicId: round.courseId || '',
    course_id: round.courseId || '',
    name: round.courseName,
    city: round.city || '',
    state: round.state || '',
    lat: round.lat,
    lon: round.lng ?? round.lon,
  };
}

function courseFromLobby(row) {
  const name = String(row?.course_name || row?.courseName || '').trim();
  if (!name) return null;
  const lat = finite(row.lat);
  const lon = finite(row.lon ?? row.lng);
  return {
    id: row.course_id || row.courseId || row.public_id || row.publicId || row.id || '',
    publicId: row.public_id || row.publicId || row.golf_intel_id || '',
    course_id: row.course_id || row.courseId || '',
    golf_intel_id: row.golf_intel_id || row.public_id || '',
    name,
    city: row.city || '',
    state: row.state || '',
    lat,
    lon,
  };
}

function formatTeeClock(stamp) {
  return new Date(stamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function HomeHub({ roundInProgress = false, courseName = '', onPlayRound, onOpenAccount, onPlayCourse, onOpenPaywall, onStartRound }) {
  const { user, profile, saveProfile } = useAuth();
  const homeCourse = useHomeCourse();
  const [upcomingRound, setUpcomingRound] = useState(() => readUpcomingRound());
  const [lobbies, setLobbies] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const [setupOpen, setSetupOpen] = useState(false);
  const [homeOpen, setHomeOpen] = useState(false);
  const [homeToast, setHomeToast] = useState('');
  const [roundsOpen, setRoundsOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState(null);
  const [liveTarget, setLiveTarget] = useState(undefined);
  const [goalSaving, setGoalSaving] = useState(false);
  useEffect(() => {
    if (!homeToast) return undefined;
    const timer = setTimeout(() => setHomeToast(''), 2400);
    return () => clearTimeout(timer);
  }, [homeToast]);
  useEffect(() => {
    const sync = () => setUpcomingRound(readUpcomingRound());
    window.addEventListener(UPCOMING_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(UPCOMING_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const loadLobbies = async () => {
      try {
        const { data, error } = await supabase.from('round_lobbies').select('*').limit(80);
        if (cancelled || error || !Array.isArray(data)) return;
        setLobbies(data);
      } catch {
        // The saved upcoming round still opens the hour window.
      }
    };
    loadLobbies();
    const timer = setInterval(loadLobbies, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  const imminent = useMemo(() => {
    const candidates = [];
    const upcomingAt = upcomingStamp(upcomingRound);
    if (upcomingRound?.courseName && withinHour(upcomingAt, now)) {
      candidates.push({
        stamp: upcomingAt,
        courseName: upcomingRound.courseName,
        course: courseFromUpcoming(upcomingRound),
      });
    }
    for (const row of lobbies) {
      const stamp = lobbyStamp(row);
      const course = courseFromLobby(row);
      if (!course || !withinHour(stamp, now)) continue;
      candidates.push({ stamp, courseName: course.name, course });
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => Math.abs(a.stamp - now) - Math.abs(b.stamp - now));
    const closest = candidates[0];
    return { ...closest, teeLabel: formatTeeClock(closest.stamp) };
  }, [upcomingRound, lobbies, now]);
  const rounds = useMemo(() => collectRounds(), []);
  const fullRounds = rounds.filter((round) => round.holes === 18);
  const average = fullRounds.length
    ? fullRounds.reduce((sum, round) => sum + round.strokes, 0) / fullRounds.length
    : null;
  const savedTarget = finite(profile?.target_handicap);
  const target = liveTarget !== undefined ? liveTarget : savedTarget;
  const goalLabel = target == null ? '' : formatHandicapGoal(target);
  const goalPill = target == null ? 'Set Goal' : `Goal ${goalLabel}`;
  const buckets = scoringBuckets(rounds);
  const bucketTotal = buckets.eagle + buckets.birdie + buckets.par + buckets.bogey + buckets.double;
  const mental = mentalRates(rounds);
  const badge = resolveVerification(profile);
  const proAccess = hasProAccess(profile);
  const tourPro = proAccess;
  const trend = profileNumber(profile, ['scoring_trend', 'trend_delta', 'average_delta']);
  const focusFromProfile = mapFocus(profile?.focus_area || profile?.focus || profile?.designated_focus);
  const firValues = rounds.map((round) => round.firPct).filter((value) => value != null);
  const girValues = rounds.map((round) => round.girPct).filter((value) => value != null);
  const firAvg = firValues.length ? Math.round(firValues.reduce((sum, value) => sum + value, 0) / firValues.length) : null;
  const girAvg = girValues.length ? Math.round(girValues.reduce((sum, value) => sum + value, 0) / girValues.length) : null;
  const puttHoles = rounds.reduce((sum, round) => sum + round.puttHoles, 0);
  const puttTotal = rounds.reduce((sum, round) => sum + (round.putts || 0), 0);
  const puttsPerHole = puttHoles ? puttTotal / puttHoles : null;
  let focus = focusFromProfile;
  if (!focus && rounds.length) {
    const ranked = [
      { id: 'DRIVING', score: firAvg },
      { id: 'APPR', score: girAvg },
      { id: 'PUTTING', score: puttsPerHole == null ? null : Math.max(0, 100 - puttsPerHole * 33) },
    ].filter((item) => item.score != null);
    ranked.sort((a, b) => a.score - b.score);
    focus = ranked[0]?.id || null;
  }
  const sg = {
    DRIVING: sgValue(profile, [], ['sg_driving', 'sg_drive', 'driving_sg']),
    APPR: sgValue(profile, [], ['sg_approach', 'sg_app', 'approach_sg']),
    SHORT: sgValue(profile, [], ['sg_short', 'sg_short_game', 'short_sg']),
    PUTTING: sgValue(profile, [], ['sg_putting', 'sg_putt', 'putting_sg']),
  };
  const focusMetric = focus === 'DRIVING' ? firAvg : focus === 'APPR' ? girAvg : focus === 'PUTTING' && puttsPerHole != null ? Math.max(0, Math.round(100 - puttsPerHole * 33)) : null;
  const eighteen = rounds.filter((round) => round.holes === 18);
  const best18 = eighteen.length ? eighteen.reduce((best, round) => (round.strokes < best.strokes ? round : best)) : null;
  const withPutts = rounds.filter((round) => round.putts != null);
  const fewestPutts = withPutts.length ? withPutts.reduce((best, round) => (round.putts < best.putts ? round : best)) : null;
  const longestPutt = rounds.reduce((best, round) => (round.longest != null && (best == null || round.longest > best) ? round.longest : best), null);
  const segments = [
    { key: 'Eagle', count: buckets.eagle, color: '#10B981' },
    { key: 'Birdie', count: buckets.birdie, color: '#6EE7B7' },
    { key: 'Par', count: buckets.par, color: '#A1A1AA' },
    { key: 'Bogey', count: buckets.bogey, color: '#FACC15' },
    { key: 'Double+', count: buckets.double, color: '#EF4444' },
  ];

  const formatDelta = (value) => {
    if (value == null) return EM;
    const rounded = Math.round(value * 10) / 10;
    return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
  };

  const openGoal = () => {
    setGoalDraft(target == null ? null : clampTargetHandicap(target));
    setGoalOpen(true);
  };

  const saveGoal = async () => {
    const next = goalDraft == null ? null : clampTargetHandicap(goalDraft);
    setLiveTarget(next);
    setGoalSaving(true);
    try {
      await saveProfile?.({
        onboarding_completed: true,
        target_handicap: next,
        current_handicap: profile?.current_handicap ?? null,
      });
      setGoalOpen(false);
    } finally {
      setGoalSaving(false);
    }
  };

  return (
    <div className="space-y-3 pb-4 text-white">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">{displayNameOf(user, profile)}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <VerificationBadge label={badge} />
            {tourPro ? (
              <span className="inline-flex min-h-[28px] items-center rounded-full border border-[#D4AF37] bg-[#D4AF37]/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-[#D4AF37]">
                Tour Pro
              </span>
            ) : null}
            <span className="num-display inline-flex min-h-[28px] items-center rounded-full border border-white/10 bg-[#131715] px-2 text-[10px] uppercase tracking-wider text-white/80">
              Index {indexLabel(profile)}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setHomeOpen(true)}
              className="num-display inline-flex min-h-[44px] items-center rounded-full border border-[#D4AF37] bg-[#131715] px-3 text-xs text-[#D4AF37] active:scale-[0.98]"
            >
              {homeCourse?.name || 'Set Home Course'}
            </button>
            <button
              type="button"
              onClick={openGoal}
              className="num-display inline-flex min-h-[44px] items-center rounded-full border border-white/10 bg-[#131715] px-3 text-xs tabular-nums active:scale-[0.98]"
            >
              {goalPill}
            </button>
            <span className="num-display inline-flex min-h-[44px] items-center rounded-full border border-white/10 bg-[#131715] px-3 text-xs">
              Rounds {rounds.length}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenAccount?.('account')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/10 bg-[#131715] active:scale-[0.98]"
          aria-label="Settings"
        >
          <Settings size={18} />
        </button>
      </header>

      <button
        type="button"
        onClick={() => {
          if (imminent?.course?.name) {
            onStartRound?.({ ...imminent.course, launchLive: true });
            return;
          }
          setSetupOpen(true);
        }}
        className="flex w-full min-h-[60px] flex-col items-center justify-center rounded-3xl bg-[#10B981] px-4 py-2 font-extrabold text-lg tracking-tight text-[#0B0D0C] shadow-[0_12px_32px_-8px_rgba(16,185,129,0.45)] transition-all hover:bg-[#0EA572] active:scale-[0.98]"
      >
        <span className="flex items-center gap-2">
          <Play size={20} strokeWidth={2.75} fill="currentColor" aria-hidden="true" />
          Start Round
        </span>
        {imminent ? (
          <span className="block max-w-full truncate text-xs font-bold tracking-normal text-[#0B0D0C] tabular-nums">
            {imminent.courseName} · {imminent.teeLabel}
          </span>
        ) : (
          <span className="block max-w-full truncate text-xs font-bold tracking-normal text-[#0B0D0C]">
            Choose Course & Tees
          </span>
        )}
      </button>
      {imminent ? (
        <button
          type="button"
          onClick={() => setSetupOpen(true)}
          className="min-h-[44px] w-full text-center text-sm font-semibold text-[#10B981] active:scale-[0.98]"
        >
          Switch course or tees
        </button>
      ) : null}

      <UpcomingRoundCard />

      {roundInProgress ? (
        <button
          type="button"
          onClick={onPlayRound}
          className="min-h-[44px] w-full rounded-3xl border border-white/10 bg-[#131715] px-4 text-left text-sm active:scale-[0.98]"
        >
          <span className="font-semibold text-[#10B981]">Round in progress</span>
          <span className="mt-0.5 block text-white/70">{courseName || 'Open Start Round to keep scoring'}</span>
        </button>
      ) : null}

      <section className="rounded-3xl border border-white/10 bg-gradient-to-b from-[#0B0D0C] to-[#0F291E] p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-white/70">Scoring Average</div>
        <div className="mt-1 flex items-end justify-between gap-3">
          <div className="num-display text-6xl font-semibold leading-none tracking-tight text-white">{average == null ? EM : average.toFixed(1)}</div>
          <div className="text-right text-sm">
            <div className={`num-display ${trend == null ? 'text-white/70' : trend <= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>{formatDelta(trend)}</div>
            <div className="text-[11px] text-white/50">Trend</div>
          </div>
        </div>
        {average == null ? (
          <div className="mt-2 space-y-1">
            <p className="text-sm text-white/80">No scoring average yet.</p>
            <p className="num-display text-sm text-white/80">
              {goalLabel ? `Your goal is ${goalLabel}.` : 'Set a target handicap when you have a scoring average to measure.'}
            </p>
          </div>
        ) : (
          <p className="num-display mt-2 text-sm text-white/80">
            {goalLabel
              ? `You're ${Math.abs(average - target).toFixed(1)} strokes away from your goal of ${goalLabel}`
              : 'No target handicap yet.'}
          </p>
        )}
        <p className="mt-1 text-[11px] text-white/50">
          {fullRounds.length ? 'Average of logged 18-hole cards.' : 'No full 18-hole rounds yet.'}
        </p>
        <button
          type="button"
          onClick={() => setRoundsOpen((open) => !open)}
          className="mt-3 flex min-h-[44px] w-full items-center justify-between text-sm font-semibold"
          aria-expanded={roundsOpen}
        >
          Recent rounds
          <ChevronDown size={16} className={roundsOpen ? 'rotate-180' : ''} />
        </button>
        {roundsOpen ? (
          <div className="space-y-2 border-t border-white/10 pt-2">
            {rounds.length === 0 ? (
              <p className="text-sm text-white/60">No rounds yet</p>
            ) : rounds.map((round) => (
              <div key={round.id} className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{round.name}</div>
                  <div className="text-[11px] text-white/50">{round.holes} holes logged</div>
                </div>
                <div className="num-display shrink-0 text-right">
                  <div>{round.strokes}</div>
                  <div className="text-[11px] text-white/50">{round.putts == null ? EM : `${round.putts} putts`}</div>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="rounded-3xl border border-white/10 bg-[#131715] p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-white/60">Strokes Gained</div>
        {proAccess ? (
        <>
        <div className="mt-3 grid grid-cols-4 gap-2">
          {FOCUS_KEYS.map((key) => {
            const value = sg[key];
            const color = value == null ? 'rgba(255,255,255,0.18)' : value > 0.05 ? '#10B981' : value < -0.05 ? '#EF4444' : '#FACC15';
            const width = value == null ? 0 : Math.min(100, Math.abs(value) * 40);
            return (
              <div key={key}>
                <div className="flex items-center gap-1 text-[10px] font-semibold tracking-wider text-white/70">
                  {key}
                  {focus === key ? (
                    <span className="rounded-full bg-[#10B981] px-1.5 py-px text-[8px] font-bold text-[#0B0D0C]">FOCUS</span>
                  ) : null}
                </div>
                <div className="num-display mt-1 text-sm">{formatDelta(value)}</div>
                <div className="mt-1 h-1.5 rounded-full bg-white/10">
                  <div className="h-1.5 rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
                </div>
              </div>
            );
          })}
        </div>
        {Object.values(sg).every((value) => value == null) ? (
          <p className="mt-3 text-xs text-white/50">No strokes gained yet.</p>
        ) : null}
        </>
        ) : (
          <button
            type="button"
            onClick={() => onOpenPaywall?.('Advanced Strokes Gained')}
            className="mt-3 min-h-[44px] w-full rounded-2xl border border-white/10 text-sm font-semibold"
          >
            Advanced Strokes Gained
          </button>
        )}
      </section>

      <section className="rounded-3xl border border-white/10 bg-[#131715] p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-white/60">Where to Focus</div>
        <div className="mt-1 text-lg font-bold">{focus || 'No rounds yet'}</div>
        <div className="mt-2 h-2 rounded-full bg-white/10">
          <div className="h-2 rounded-full bg-[#10B981]" style={{ width: `${focusMetric == null ? 0 : focusMetric}%` }} />
        </div>
        <p className="mt-1 text-[11px] text-white/50">
          {focusMetric == null ? 'Upside shows up after logged holes.' : `${focusMetric}% from logged holes`}
        </p>
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-white/60">Mental Game</div>
          <div className="mt-2 flex gap-2">
            <Ring label="Bounce Back %" value={mental.bounce} color="#10B981" />
            <Ring label="Repeat Bad Hole %" value={mental.repeat} color="#EF4444" />
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-white/10 bg-[#131715] p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#D4AF37]">Career Highlights</div>
        <ul className="mt-2 space-y-2 text-sm">
          <li className="flex items-center gap-2">
            <Trophy size={14} className="text-[#D4AF37]" />
            <span className="flex-1">Fewest Putts</span>
            <span className="num-display">{fewestPutts ? `${fewestPutts.putts}` : EM}</span>
          </li>
          <li className="flex items-center gap-2">
            <Trophy size={14} className="text-[#D4AF37]" />
            <span className="flex-1">Best 18-Hole Round</span>
            <span className="num-display">{best18 ? best18.strokes : EM}</span>
          </li>
          <li className="flex items-center gap-2">
            <Trophy size={14} className="text-[#D4AF37]" />
            <span className="flex-1">Longest Putt</span>
            <span className="num-display">{longestPutt == null ? EM : `${Math.round(longestPutt)} ft`}</span>
          </li>
        </ul>
        <div className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-white/60">Scoring Breakdown</div>
        {bucketTotal === 0 ? (
          <p className="mt-2 text-sm text-white/60">No rounds yet</p>
        ) : (
          <>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full">
              {segments.map((segment) => (
                <div key={segment.key} style={{ width: `${(segment.count / bucketTotal) * 100}%`, backgroundColor: segment.color }} />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-white/70">
              {segments.map((segment) => (
                <span key={segment.key} className="num-display">
                  <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: segment.color }} />
                  {segment.key} {segment.count}
                </span>
              ))}
            </div>
          </>
        )}
      </section>

      <footer className="pt-1">
        <VeteranOwnedBadge />
      </footer>
      {homeToast ? (
        <div className="fixed bottom-24 left-1/2 z-50 w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 rounded-full border border-[#D4AF37] bg-[#131715] px-4 py-3 text-center text-sm text-[#D4AF37]" role="status">
          {homeToast}
        </div>
      ) : null}
      {goalOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70" onClick={() => setGoalOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Target handicap"
            className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-[#131715] p-4 text-white"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Target Handicap</h2>
              <button type="button" onClick={() => setGoalOpen(false)} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center" aria-label="Close target handicap">
                <X size={18} />
              </button>
            </div>
            <GolfGoalFields
              showCurrent={false}
              currentHandicap={profile?.current_handicap ?? null}
              targetHandicap={goalDraft}
              onTargetHandicap={setGoalDraft}
            />
            <button
              type="button"
              onClick={saveGoal}
              disabled={goalSaving}
              className="mt-4 min-h-[44px] w-full rounded-full bg-[#10B981] text-sm font-semibold text-[#0B0D0C] disabled:opacity-50"
            >
              {goalSaving ? 'Saving goal…' : 'Save goal'}
            </button>
          </div>
        </div>
      ) : null}
      {homeOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70" onClick={() => setHomeOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose Home Course"
            className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-[#131715] p-4 text-white"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Choose Home Course</h2>
              <button type="button" onClick={() => setHomeOpen(false)} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center" aria-label="Close home course">
                <X size={18} />
              </button>
            </div>
            <CourseSearchField
              mode="select-home"
              placeholder="Select a Golf Course..."
              onHomeSaved={(course) => {
                setHomeToast(`${course?.name || 'Home course'} saved`);
                setHomeOpen(false);
              }}
              onPlay={(course) => {
                setHomeOpen(false);
                onPlayCourse?.(course);
              }}
            />
          </div>
        </div>
      ) : null}
      <RoundSetupModal
        open={setupOpen}
        initialCourse={imminent?.course || null}
        onClose={() => setSetupOpen(false)}
        onTeeOff={(course) => {
          setSetupOpen(false);
          onStartRound?.({ ...course, launchLive: true });
        }}
      />
    </div>
  );
}
