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
  const cityRaw = String(round.city || '').trim();
  const state = String(round.state || '').trim();
  const city = /^location pending$/i.test(cityRaw) ? '' : cityRaw;
  return [city, state].filter(Boolean).join(', ') || null;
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
    return <span className="inline-flex min-w-6 justify-center rounded-md bg-gold/20 px-1 text-gold">{show(hole.score)}</span>;
  }
  if (tone === 'birdie') {
    return <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-turn text-turn">{hole.score}</span>;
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
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</div>
      <div className="mt-1 grid grid-cols-5 gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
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
    <article className={`rounded-3xl bg-card ${round.newAchievements ? 'border border-gold/70' : 'border border-line'}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="min-h-[44px] w-full rounded-3xl px-4 py-3 text-left active:scale-[0.99]"
      >
        <div className="truncate text-base font-semibold">{show(round.courseName)}</div>
        <div className="mt-0.5 text-xs text-muted">
          <span>{place || EM}</span>
          <span className="px-1">·</span>
          <span className="tabular-nums">{played || EM}</span>
        </div>
        <div className="mt-0.5 text-xs text-muted">{teeLine || EM}</div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-3xl font-semibold leading-none tabular-nums">{show(round.gross)}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${under ? 'bg-turn text-[var(--on-accent)]' : 'bg-elevated text-slate-400'}`}>
              {formatToPar(round.scoreToPar)}
            </span>
          </div>
          <div className="text-right text-xs text-muted">
            <div className="tabular-nums">Putts {show(round.putts)}</div>
            <div className="tabular-nums">FIR {round.firPct == null ? EM : `${round.firPct}%`}</div>
            <div className="tabular-nums">GIR {round.girPct == null ? EM : `${round.girPct}%`}</div>
          </div>
        </div>
        {round.achievements?.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {round.achievements.map((badge) => (
              <span key={badge.id} className="rounded-full border border-gold/50 bg-gold/15 px-2 py-1 text-[11px] font-semibold text-gold">
                {badge.title}
              </span>
            ))}
          </div>
        ) : null}
      </button>
      {open ? (
        <div className="border-t border-line px-4 pb-4">
          <HoleTable title="Front 9" holes={front} />
          <HoleTable title="Back 9" holes={back} />
          <HoleTable title="Total" holes={[...front, ...back]} summaryOnly />
        </div>
      ) : null}
    </article>
  );
}

function useCompletedRounds(userId) {
  const [rounds, setRounds] = useState(() => readLocalCompletedRounds());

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

  return rounds;
}

function PreviewRow({ round, onOpen }) {
  const place = [round.city, round.state].filter(Boolean).join(', ');
  const played = formatPlayed(round.playedAt);
  const under = round.scoreToPar != null && round.scoreToPar <= 0;
  return (
    <button
      type="button"
      onClick={() => onOpen?.(round.id)}
      className="min-h-[44px] w-full py-3 text-left active:scale-[0.99]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-base font-semibold">{show(round.courseName)}</div>
          <div className="mt-0.5 text-xs text-muted">{place || EM}</div>
          <div className="text-xs tabular-nums text-muted">{played || EM}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-2xl font-semibold leading-none tabular-nums">{show(round.gross)}</span>
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${under ? 'bg-turn text-[var(--on-accent)]' : 'bg-elevated text-slate-400'}`}>
            {formatToPar(round.scoreToPar)}
          </span>
        </div>
      </div>
      {round.achievements?.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {round.achievements.map((badge) => (
            <span key={badge.id} className="rounded-full border border-gold/50 bg-gold/15 px-2 py-1 text-[11px] font-semibold text-gold">
              {badge.title}
            </span>
          ))}
        </div>
      ) : null}
    </button>
  );
}

export function PreviousRoundsPreview({ userId = null, onOpenRound, onViewAll }) {
  const rounds = useCompletedRounds(userId);
  const recent = rounds.slice(0, 2);
  return (
    <section className="rounded-3xl border border-line bg-card p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Previous Rounds</div>
      {recent.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-ink/75">{EMPTY}</p>
      ) : (
        <div className="mt-1 divide-y divide-line">
          {recent.map((round) => (
            <PreviewRow key={round.id} round={round} onOpen={onOpenRound} />
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => onViewAll?.()}
        className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-2xl border border-line px-3 text-center text-sm font-semibold active:scale-[0.99]"
      >
        View All Scorecards & Achievements →
      </button>
    </section>
  );
}

export default function PreviousRoundsTab({ userId = null, initialOpenId = null }) {
  const rounds = useCompletedRounds(userId);
  const [openId, setOpenId] = useState(initialOpenId);

  useEffect(() => {
    setOpenId(initialOpenId);
  }, [initialOpenId]);

  if (!rounds.length) {
    return <p className="text-sm leading-relaxed text-ink/75">{EMPTY}</p>;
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
