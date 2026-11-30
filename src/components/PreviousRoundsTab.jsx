import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { deleteCompletedRound, loadCompletedRounds, readLocalCompletedRounds, updateCompletedRound, COMPLETED_ROUNDS_EVENT } from '../utils/completedRounds';
import { CUSTOM_BALL, GAMER_BALL_FINISHES, GAMER_BALL_MODELS, gamerBallLabel, readGamerBall } from '../utils/gamerBall';
import { postScoreToGhin } from '../utils/ghinSync';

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

function stepValue(value, delta, min, max) {
  if (value == null) return delta > 0 ? min : null;
  const next = value + delta;
  if (next < min) return null;
  return Math.min(max, next);
}

function editorHoles(round) {
  const byNumber = new Map((round.holes || []).map((hole) => [hole.number, hole]));
  return Array.from({ length: 18 }, (_, index) => {
    const number = index + 1;
    const hole = byNumber.get(number);
    return {
      number,
      par: hole?.par ?? null,
      yards: hole?.yards ?? null,
      score: hole?.score ?? null,
      putts: hole?.putts ?? null,
      penalties: hole?.penalties ?? null,
      fir: hole?.fir ?? null,
      gir: hole?.gir ?? null,
    };
  });
}

function dateInputValue(value) {
  if (value == null || value === '') return '';
  const stamp = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : new Date(value).getTime();
  if (!Number.isFinite(stamp)) return '';
  const date = new Date(stamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function liveStats(holes) {
  const scored = holes.filter((hole) => hole.score != null);
  const gross = scored.length ? scored.reduce((sum, hole) => sum + hole.score, 0) : null;
  const parsKnown = scored.length > 0 && scored.every((hole) => hole.par != null);
  const scoreToPar = parsKnown && gross != null ? gross - scored.reduce((sum, hole) => sum + hole.par, 0) : null;
  const puttsKnown = scored.length > 0 && scored.every((hole) => hole.putts != null);
  const putts = puttsKnown ? scored.reduce((sum, hole) => sum + hole.putts, 0) : null;
  const side = (list) => {
    const known = list.filter((hole) => hole.score != null);
    return known.length ? known.reduce((sum, hole) => sum + hole.score, 0) : null;
  };
  const firHoles = holes.filter((hole) => hole.par != null && hole.par > 3 && hole.fir != null);
  const girHoles = holes.filter((hole) => hole.gir != null);
  return {
    front: side(holes.filter((hole) => hole.number <= 9)),
    back: side(holes.filter((hole) => hole.number > 9)),
    gross,
    scoreToPar,
    putts,
    firPct: firHoles.length ? Math.round((firHoles.filter((hole) => hole.fir === 'hit').length / firHoles.length) * 100) : null,
    girPct: girHoles.length ? Math.round((girHoles.filter((hole) => hole.gir).length / girHoles.length) * 100) : null,
  };
}

function Stepper({ label, value, onChange, min, max }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 flex items-center gap-1">
        <button type="button" aria-label={`Decrease ${label}`} onClick={() => onChange(stepValue(value, -1, min, max))} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line active:scale-[0.98]">−</button>
        <span className="w-8 text-center text-sm tabular-nums">{show(value)}</span>
        <button type="button" aria-label={`Increase ${label}`} onClick={() => onChange(stepValue(value, 1, min, max))} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line active:scale-[0.98]">+</button>
      </div>
    </div>
  );
}

function RoundEditor({ round, onCancel, onSaved }) {
  const [playedOn, setPlayedOn] = useState(() => dateInputValue(round.playedAt));
  const [teeBox, setTeeBox] = useState(round.teeBox || '');
  const savedBall = round.golfBall || readGamerBall();
  const [ballModel, setBallModel] = useState(savedBall?.custom ? CUSTOM_BALL : (savedBall?.model || GAMER_BALL_MODELS[0]));
  const [customBrand, setCustomBrand] = useState(savedBall?.customBrand || '');
  const [customModel, setCustomModel] = useState(savedBall?.customModel || '');
  const [finish, setFinish] = useState(savedBall?.finish || GAMER_BALL_FINISHES[0]);
  const [holes, setHoles] = useState(() => editorHoles(round));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const stats = useMemo(() => liveStats(holes), [holes]);
  const patchHole = (number, patch) => {
    setHoles((current) => current.map((hole) => (hole.number === number ? { ...hole, ...patch } : hole)));
  };
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const golfBall = {
        model: ballModel,
        custom: ballModel === CUSTOM_BALL,
        customBrand,
        customModel,
        finish,
      };
      await updateCompletedRound({
        ...round,
        playedAt: playedOn ? `${playedOn}T12:00:00` : round.playedAt,
        teeBox,
        golfBall,
        holes,
      }, round.userId);
      onSaved?.();
    } catch {
      setError('Could not save this round.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="border-t border-line px-4 pb-4">
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs tabular-nums text-muted">
        <div>Front 9 <span className="font-semibold text-ink">{show(stats.front)}</span></div>
        <div>Back 9 <span className="font-semibold text-ink">{show(stats.back)}</span></div>
        <div>Total Gross <span className="font-semibold text-ink">{show(stats.gross)}</span></div>
        <div>Score vs Par <span className="font-semibold text-ink">{formatToPar(stats.scoreToPar)}</span></div>
        <div>Total Putts <span className="font-semibold text-ink">{show(stats.putts)}</span></div>
        <div>FIR <span className="font-semibold text-ink">{stats.firPct == null ? EM : `${stats.firPct}%`}</span></div>
        <div>GIR <span className="font-semibold text-ink">{stats.girPct == null ? EM : `${stats.girPct}%`}</span></div>
      </div>
      <label className="mt-3 block text-xs text-muted">
        Date
        <input type="date" value={playedOn} onChange={(event) => setPlayedOn(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink" />
      </label>
      <label className="mt-2 block text-xs text-muted">
        Tee Box
        <input value={teeBox} onChange={(event) => setTeeBox(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm text-ink" />
      </label>
      <label className="mt-2 block text-xs text-muted">
        Golf Ball
        <select value={ballModel} onChange={(event) => setBallModel(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm text-ink">
          {GAMER_BALL_MODELS.map((model) => <option key={model} value={model}>{model}</option>)}
          <option value={CUSTOM_BALL}>Custom brand / model</option>
        </select>
      </label>
      {ballModel === CUSTOM_BALL ? (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <input value={customBrand} onChange={(event) => setCustomBrand(event.target.value)} placeholder="Brand" className="min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm text-ink" />
          <input value={customModel} onChange={(event) => setCustomModel(event.target.value)} placeholder="Model" className="min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm text-ink" />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {GAMER_BALL_FINISHES.map((item) => (
          <button key={item} type="button" onClick={() => setFinish(item)} className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${finish === item ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line text-ink'}`}>{item}</button>
        ))}
      </div>
      <div className="mt-3 space-y-3">
        {holes.map((hole) => (
          <div key={hole.number} className="rounded-2xl border border-line p-2">
            <div className="text-sm font-semibold tabular-nums">Hole {hole.number} <span className="text-xs font-normal text-muted">Par {show(hole.par)}</span></div>
            <div className="mt-1 grid grid-cols-3 gap-1">
              <Stepper label="Score" value={hole.score} min={1} max={15} onChange={(score) => patchHole(hole.number, { score })} />
              <Stepper label="Putts" value={hole.putts} min={0} max={10} onChange={(putts) => patchHole(hole.number, { putts })} />
              <Stepper label="Penalties" value={hole.penalties} min={0} max={8} onChange={(penalties) => patchHole(hole.number, { penalties })} />
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {['left', 'hit', 'right'].map((choice) => (
                <button key={choice} type="button" onClick={() => patchHole(hole.number, { fir: hole.fir === choice ? null : choice })} className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${hole.fir === choice ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line text-ink'}`}>
                  {choice === 'left' ? 'L' : choice === 'hit' ? 'Hit' : 'R'}
                </button>
              ))}
              <button type="button" onClick={() => patchHole(hole.number, { gir: hole.gir === true ? false : hole.gir === false ? null : true })} className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${hole.gir == null ? 'border-line text-ink' : 'border-turn text-turn'}`}>
                GIR {hole.gir == null ? EM : hole.gir ? 'Hit' : 'Miss'}
              </button>
            </div>
          </div>
        ))}
      </div>
      {error ? <p className="mt-2 text-sm text-[#EF4444]">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-[44px] flex-1 rounded-full border border-line text-sm font-semibold active:scale-[0.98]">Cancel</button>
        <button type="button" disabled={saving} onClick={save} className="min-h-[44px] flex-1 rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98] disabled:opacity-60">{saving ? 'Saving...' : 'Save Changes'}</button>
      </div>
    </div>
  );
}

function RoundCard({ round, open, onToggle, userId, ghinVerified, onChanged }) {
  const under = round.scoreToPar != null && round.scoreToPar <= 0;
  const played = formatPlayed(round.playedAt);
  const place = placeLine(round);
  const tee = round.teeBox || null;
  const yardage = round.yardage == null ? null : `${round.yardage.toLocaleString()} yds`;
  const teeLine = [tee, yardage].filter(Boolean).join(' · ');
  const front = (round.holes || []).filter((hole) => hole.number <= 9).sort((a, b) => a.number - b.number);
  const back = (round.holes || []).filter((hole) => hole.number > 9).sort((a, b) => a.number - b.number);
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [posted, setPosted] = useState(Boolean(round.ghinPosted));
  const remove = async () => {
    setBusy(true);
    const result = await deleteCompletedRound(round, userId);
    setBusy(false);
    setConfirming(false);
    if (result?.remoteError) setError('Removed on this device. The cloud copy could not be deleted.');
    onChanged?.();
  };
  const postGhin = async () => {
    setBusy(true);
    setError('');
    const result = await postScoreToGhin(round);
    setBusy(false);
    if (result?.error || result?.posted !== true) {
      setError(result?.error || 'Could not post this score to GHIN.');
      return;
    }
    setPosted(true);
    await updateCompletedRound({ ...round, ghinPosted: true, ghinPostedAt: result.ghin_posted_at || new Date().toISOString(), ghinReceipt: result.receipt || null }, userId);
    onChanged?.();
  };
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
      {confirming ? (
        <div className="flex gap-2 px-4 pb-3">
          <button type="button" onClick={() => setConfirming(false)} className="min-h-[44px] flex-1 rounded-full border border-line text-sm font-semibold active:scale-[0.98]">Cancel</button>
          <button type="button" disabled={busy} onClick={remove} className="min-h-[44px] flex-1 rounded-full border border-[#EF4444] text-sm font-semibold text-[#EF4444] active:scale-[0.98]">Confirm Delete</button>
        </div>
      ) : (
        <div className="px-4 pb-3">
          <button type="button" onClick={() => setConfirming(true)} className="min-h-[44px] w-full rounded-full border border-line text-sm font-semibold active:scale-[0.98]">Delete</button>
        </div>
      )}
      {error ? <p className="px-4 pb-3 text-sm text-[#EF4444]">{error}</p> : null}
      {open ? (
        editing ? (
          <RoundEditor round={round} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged?.(); }} />
        ) : (
        <div className="border-t border-line px-4 pb-4">
          <HoleTable title="Front 9" holes={front} />
          <HoleTable title="Back 9" holes={back} />
          <HoleTable title="Total" holes={[...front, ...back]} summaryOnly />
          <button type="button" onClick={() => setEditing(true)} className="mt-3 min-h-[44px] w-full rounded-full border border-line text-sm font-semibold active:scale-[0.98]">Edit Round</button>
          {ghinVerified ? (
            posted ? (
              <p className="mt-2 text-center text-sm font-semibold text-gold">Posted to GHIN</p>
            ) : (
              <button type="button" disabled={busy} onClick={postGhin} className="mt-2 min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98]">Post to GHIN</button>
            )
          ) : null}
          {round.golfBall ? <p className="mt-2 text-xs text-muted">{gamerBallLabel(round.golfBall)}</p> : null}
        </div>
        )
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
  const { profile } = useAuth();
  const rounds = useCompletedRounds(userId);
  const [openId, setOpenId] = useState(initialOpenId);
  const [revision, setRevision] = useState(0);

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
          key={`${round.id}-${revision}`}
          round={round}
          userId={userId}
          ghinVerified={profile?.ghin_verified === true}
          open={openId === round.id}
          onToggle={() => setOpenId((current) => (current === round.id ? null : round.id))}
          onChanged={() => setRevision((value) => value + 1)}
        />
      ))}
    </div>
  );
}
