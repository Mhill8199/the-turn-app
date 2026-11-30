import { useEffect, useState } from 'react';
import { COMPLETED_ROUNDS_EVENT, loadCompletedRounds, readLocalCompletedRounds } from '../utils/completedRounds';

const EM = '\u2014';
const EMPTY = 'No completed rounds yet — tee off via Start Round to log your first GPS-verified scorecard and unlock achievements.';

function show(value) {
  return value == null || value === '' ? EM : value;
}

function formatPlayed(value) {
  if (value == null || value === '') return null;
  const stamp = typeof value === 'number'
    ? (value < 1e12 ? value * 1000 : value)
    : new Date(value).getTime();
  if (!Number.isFinite(stamp)) return null;
  return new Date(stamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatToPar(value) {
  if (value == null) return EM;
  if (value === 0) return 'E';
  return value > 0 ? `+${value}` : String(value);
}

function placeLine(round) {
  const city = String(round.city || '').trim();
  const state = String(round.state || '').trim();
  if (city && state) return `${city}, ${state}`;
  return city || state || null;
}

function sumIfComplete(holes, field) {
  if (!holes.length || holes.some((hole) => hole[field] == null)) return null;
  return holes.reduce((sum, hole) => sum + hole[field], 0);
}

function scoreTone(hole) {
  if (hole.score == null || hole.par == null) return 'neutral';
  const diff = hole.score - hole.par;
  if (diff <= -2) return 'eagle';
  if (diff === -1) return 'birdie';
  if (diff === 0) return 'par';
  return 'bogey';
}

function ScoreCell({ hole }) {
  const tone = scoreTone(hole);
  if (tone === 'eagle') {
    return <span className="inline-flex min-w-6 justify-center rounded-md bg-[#D4AF37]/20 px-1 text-[#D4AF37]">{show(hole.score)}</span>;
  }
  if (tone === 'birdie') {
    return <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#10B981] text-[#10B981]">{hole.score}</span>;
  }
  if (tone === 'bogey') {
    return <span className="text-slate-500">{show(hole.score)}</span>;
  }
  return <span>{show(hole.score)}</span>;
}

function HoleTable({ title, holes, summaryOnly = false }) {
  const total = {
    number: 'Total',
    par: sumIfComplete(holes, 'par'),
    yards: sumIfComplete(holes, 'yards'),
    score: sumIfComplete(holes, 'score'),
    putts: sumIfComplete(holes, 'putts'),
  };
  const blank = { number: EM, par: null, yards: null, score: null, putts: null };
  const rows = summaryOnly ? [total] : (holes.length ? holes : [blank]);
  return (
    <div className="mt-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-white/55">{title}</div>
      <div className="mt-1 grid grid-cols-5 gap-1 text-[10px] font-semibold uppercase tracking-wider text-white/40">
        <span>Hole</span>
        <span>Par</span>
        <span>Yds</span>
        <span>Score</span>
        <span>Putts</span>
      </div>
      {rows.map((hole) => (
        <div key={`${title}-${hole.number}`} className="grid grid-cols-5 gap-1 border-t border-white/5 py-1.5 text-sm tabular-nums">
          <span>{hole.number}</span>
          <span>{show(hole.par)}</span>
          <span>{show(hole.yards)}</span>
          {hole.number === 'Total' ? <span>{show(hole.score)}</span> : <ScoreCell hole={hole} />}
          <span>{show(hole.putts)}</span>
        </div>
      ))}
    </div>
  );
}

function RoundCard({ round, open, onToggle }) {
  const under = round.scoreToPar != null && round.scoreToPar <= 0;
  const played = formatPlayed(round.playedAt);
  const place = placeLine(round);
  const tee = round.teeBox || null;
  const yardage = round.yardage == null ? null : `${round.yardage.toLocaleString()} yds`;
  const teeLine = [tee, yardage].filter(Boolean).join(' · ');
  const front = (round.holes || []).filter((hole) => hole.number <= 9).sort((a, b) => a.number - b.number);
  const back = (round.holes || []).filter((hole) => hole.number > 9).sort((a, b) => a.number - b.number);
  return (
    <article className={`rounded-3xl bg-[#131715] ${round.newAchievements ? 'border border-[#D4AF37]/70' : 'border border-white/10'}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="min-h-[44px] w-full rounded-3xl px-4 py-3 text-left active:scale-[0.99]"
      >
        <div className="truncate text-base font-semibold">{show(round.courseName)}</div>
        <div className="mt-0.5 text-xs text-white/60">
          <span>{place || EM}</span>
          <span className="px-1">·</span>
          <span className="tabular-nums">{played || EM}</span>
        </div>
        <div className="mt-0.5 text-xs text-white/60">{teeLine || EM}</div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-3xl font-semibold leading-none tabular-nums">{show(round.gross)}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${under ? 'bg-[#10B981] text-[#0B0D0C]' : 'bg-white/10 text-slate-400'}`}>
              {formatToPar(round.scoreToPar)}
            </span>
          </div>
          <div className="text-right text-xs text-white/70">
            <div className="tabular-nums">Putts {show(round.putts)}</div>
            <div className="tabular-nums">FIR {round.firPct == null ? EM : `${round.firPct}%`}</div>
            <div className="tabular-nums">GIR {round.girPct == null ? EM : `${round.girPct}%`}</div>
          </div>
        </div>
        {round.achievements?.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {round.achievements.map((badge) => (
              <span key={badge.id} className="rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/15 px-2 py-1 text-[11px] font-semibold text-[#D4AF37]">
                {badge.title}
              </span>
            ))}
          </div>
        ) : null}
      </button>
      {open ? (
        <div className="border-t border-white/10 px-4 pb-4">
          <HoleTable title="Front 9" holes={front} />
          <HoleTable title="Back 9" holes={back} />
          <HoleTable title="Total" holes={[...front, ...back]} summaryOnly />
        </div>
      ) : null}
    </article>
  );
}

export default function PreviousRoundsTab({ userId = null }) {
  const [rounds, setRounds] = useState(() => readLocalCompletedRounds());
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      setRounds(readLocalCompletedRounds());
      loadCompletedRounds(userId)
        .then((next) => {
          if (!cancelled) setRounds(next);
        })
        .catch(() => {
          if (!cancelled) setRounds(readLocalCompletedRounds());
        });
    };
    refresh();
    window.addEventListener(COMPLETED_ROUNDS_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(COMPLETED_ROUNDS_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [userId]);

  if (!rounds.length) {
    return <p className="text-sm leading-relaxed text-white/75">{EMPTY}</p>;
  }

  return (
    <div className="space-y-3">
      {rounds.map((round) => (
        <RoundCard
          key={round.id}
          round={round}
          open={openId === round.id}
          onToggle={() => setOpenId((current) => (current === round.id ? null : round.id))}
        />
      ))}
    </div>
  );
}
