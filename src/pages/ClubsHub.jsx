import { useEffect, useMemo, useState } from 'react';
import { Lock, Minus, Pencil, Plus } from 'lucide-react';
import PrepWardrobe from './PrepWardrobe';
import StockBag, { GamerGolfBallCard, GolfBallBadge } from './StockBag';
import { GAMER_BALL_UPDATED_EVENT, loadGamerBall } from '../utils/gamerBall';
import { useAuth } from '../context/AuthContext';
import { BAG_EVENT, BAG_KEY, BAG_STORAGE_KEY, clubMakeModel, normalizeBag, readBag, readPerformance, writeBag } from '../utils/clubBag';
import { useUnits, YARDS_TO_METERS } from '../utils/distanceUnits';
import { hasProAccess } from '../utils/entitlements';

const EM = '\u2014';
const TABS = ['Distance', 'Performance', 'Course Fit'];

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function shortName(club) {
  const name = String(club?.club_type || club?.name || 'Club');
  if (/driver/i.test(name)) return 'Dr';
  if (/3-?\s*wood|^3w$/i.test(name)) return '3W';
  if (/5-?\s*wood|^5w$/i.test(name)) return '5W';
  const iron = name.match(/(\d+)\s*-?\s*iron/i);
  if (iron) return `${iron[1]}i`;
  if (/pitch/i.test(name) || /^pw$/i.test(name)) return 'PW';
  if (/gap/i.test(name) || /^gw$/i.test(name)) return 'GW';
  const wedge = name.match(/(\d+)\s*°/);
  if (wedge) return `${wedge[1]}°`;
  return name.length > 6 ? name.slice(0, 6) : name;
}

function shotCount(club) {
  return finite(club?.shot_count ?? club?.shots ?? club?.tracked_shots);
}

function sgOf(club) {
  return finite(club?.strokes_gained ?? club?.sg ?? club?.sg_total ?? club?.strokesGained);
}

function dispersion(club, unit) {
  const left = finite(club?.dispersion_left_yards ?? club?.miss_left_yards ?? club?.dispersionLeft);
  const right = finite(club?.dispersion_right_yards ?? club?.miss_right_yards ?? club?.dispersionRight);
  if (left == null && right == null) return EM;
  const side = (yards) => {
    if (yards == null) return EM;
    if (unit === 'm') return `${Math.round(yards * 0.9144)}m`;
    return `${Math.round(yards)}y`;
  };
  return `${side(left)} L / ${side(right)} R`;
}

function TabBar({ tab, setTab }) {
  return (
    <div className="flex border-b border-line" role="tablist">
      {TABS.map((name) => {
        const selected = tab === name;
        return (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => setTab(name)}
            className={`min-h-[44px] flex-1 text-sm font-semibold ${selected ? 'text-ink shadow-[inset_0_-2px_0_#10B981]' : 'text-muted'}`}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

function biasYards(club) {
  const left = finite(club?.dispersion_left_yards ?? club?.miss_left_yards ?? club?.dispersionLeft);
  const right = finite(club?.dispersion_right_yards ?? club?.miss_right_yards ?? club?.dispersionRight);
  if (left == null && right == null) return null;
  return Math.round((right || 0) - (left || 0));
}

function SgRow({ club, maxAbs }) {
  const value = sgOf(club);
  const color = value == null ? 'rgba(255,255,255,0.2)' : value > 0.05 ? '#10B981' : value < -0.05 ? '#EF4444' : '#FACC15';
  const width = value == null || !maxAbs ? 0 : Math.min(100, (Math.abs(value) / maxAbs) * 100);
  const label = value == null ? EM : `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
  const bias = biasYards(club);
  const biasWidth = bias == null ? 0 : Math.min(100, Math.abs(bias) * 4);
  const identity = clubMakeModel(club);
  return (
    <div className="min-h-[44px] py-1">
      <div className="flex items-center gap-3">
        <div className="w-16 shrink-0">
          <div className="text-sm font-bold">{shortName(club)}</div>
          {identity ? <div className="text-[11px] leading-snug text-muted">{identity}</div> : null}
        </div>
        <div className="h-2 flex-1 rounded-full bg-elevated">
          <div className="h-2 rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
        </div>
        <div className="num-display w-12 text-right text-sm" style={{ color }}>{label}</div>
      </div>
      <div className="mt-1 flex items-center gap-3 pl-16">
        <div className="h-1.5 flex-1 rounded-full bg-elevated">
          <div className="h-1.5 rounded-full" style={{ width: `${biasWidth}%`, backgroundColor: bias == null ? 'transparent' : bias > 0 ? '#FACC15' : '#EF4444' }} />
        </div>
        <div className="num-display w-16 text-right text-[11px] text-muted">
          {bias == null ? `Bias ${EM}` : `Bias ${bias > 0 ? '+' : ''}${bias}`}
        </div>
      </div>
    </div>
  );
}

const EMPTY_SHOTS = 'Play a round to log live shot distances & performance trends';

export default function ClubsHub({ clubs = [], setClubs, onOpenPaywall }) {
  const { user, profile } = useAuth();
  const proAccess = hasProAccess(profile);
  const { distanceUnit, formatDistance } = useUnits();
  const [tab, setTab] = useState('Distance');
  const [mode, setMode] = useState('distance');
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState('');
  const [performance, setPerformance] = useState(() => readPerformance());
  const [gamerBall, setGamerBall] = useState(() => loadGamerBall());
  useEffect(() => {
    const sync = (event) => {
      setPerformance(readPerformance());
      if (Array.isArray(event.detail)) setClubs?.(normalizeBag(event.detail));
    };
    const onStorage = (event) => {
      if (event.key !== BAG_STORAGE_KEY && event.key !== BAG_KEY) return;
      setPerformance(readPerformance());
      setClubs?.(readBag());
    };
    window.addEventListener(BAG_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(BAG_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [setClubs]);
  useEffect(() => {
    const sync = (event) => {
      setGamerBall(loadGamerBall(event?.detail) || loadGamerBall());
    };
    window.addEventListener(GAMER_BALL_UPDATED_EVENT, sync);
    return () => window.removeEventListener(GAMER_BALL_UPDATED_EVENT, sync);
  }, []);
  const bag = Array.isArray(clubs) ? clubs : [];
  const ranked = useMemo(
    () => [...bag].sort((a, b) => (finite(b.carry_yards) || 0) - (finite(a.carry_yards) || 0)),
    [bag]
  );
  const yardOf = (club) => finite(mode === 'range' ? (club.total_yards ?? club.carry_yards) : club.carry_yards);
  const maxYard = ranked.reduce((max, club) => Math.max(max, yardOf(club) || 0), 0);
  const withSg = ranked.filter((club) => sgOf(club) != null).sort((a, b) => sgOf(b) - sgOf(a));
  const weapons = withSg.slice(0, 3);
  const attention = [...withSg].reverse().filter((club) => !weapons.includes(club)).slice(0, 3);
  const attentionRows = attention.length ? attention : (withSg.length > 3 ? withSg.slice(-3) : []);
  const maxAbs = withSg.reduce((max, club) => Math.max(max, Math.abs(sgOf(club) || 0)), 0);
  const anyShots = ranked.some((club) => (shotCount(club) || 0) > 0);
  const meters = distanceUnit === 'm';
  const toDisplay = (yards) => {
    const number = finite(yards);
    if (number == null) return '';
    return String(Math.round(meters ? number * YARDS_TO_METERS : number));
  };
  const fromDisplay = (text) => {
    const number = Number(text);
    if (!Number.isFinite(number)) return null;
    return meters ? number / YARDS_TO_METERS : number;
  };
  const commitBag = (next) => {
    const resolved = normalizeBag(typeof next === 'function' ? next(bag) : next);
    setClubs?.(resolved);
    writeBag(resolved, { userId: user?.id, performance: readPerformance() });
  };
  const saveCarry = (club, text) => {
    const yards = fromDisplay(text);
    if (yards == null) return;
    const baseline = finite(club.carry_yards);
    const total = finite(club.total_yards);
    commitBag(bag.map((item) => {
      if ((item.id || shortName(item)) !== (club.id || shortName(club))) return item;
      const next = { ...item, carry_yards: Math.round(yards) };
      if (baseline != null && total != null) next.total_yards = Math.round(total + (next.carry_yards - baseline));
      return next;
    }));
  };

  return (
    <div className="space-y-4 pb-4 text-ink">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-turn">Clubs</p>
        <h1 className="text-2xl font-bold tracking-tight">Bag</h1>
        {gamerBall ? (
          <div className="mt-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Golf Ball</p>
            <div className="mt-1">
              <GolfBallBadge ball={gamerBall} />
            </div>
          </div>
        ) : null}
      </div>
      <GamerGolfBallCard />
      <TabBar
        tab={tab}
        setTab={(name) => {
          if (name === 'Performance' && !proAccess) {
            onOpenPaywall?.('Advanced Strokes Gained');
            return;
          }
          setTab(name);
        }}
      />

      {tab === 'Distance' ? (
        <div className="space-y-3">
          <div className="flex rounded-full border border-line bg-card p-1">
            {[
              { id: 'distance', label: 'Smart Distance' },
              { id: 'range', label: 'Smart Range' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`min-h-[44px] flex-1 rounded-full text-xs font-semibold active:scale-[0.98] ${mode === item.id ? 'bg-turn text-[var(--on-accent)]' : 'text-muted'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          {!anyShots && ranked.length > 0 ? (
            <p className="text-sm text-muted">{EMPTY_SHOTS}</p>
          ) : null}
          {ranked.length === 0 ? (
            <div className="rounded-3xl border border-line bg-card p-4 text-sm text-muted">
              No clubs in the bag yet. Add one below.
            </div>
          ) : ranked.map((club) => {
            const yards = yardOf(club);
            const shots = shotCount(club);
            const width = yards == null || !maxYard ? 0 : Math.max(6, (yards / maxYard) * 100);
            const rowId = club.id || shortName(club);
            const editing = editingId === rowId;
            const locked = Boolean(club.fitting_locked);
            return (
              <article key={rowId} className="rounded-3xl border border-line bg-card px-3 py-3">
                <div className="flex min-h-[44px] items-center gap-3">
                  <div className="min-w-12 max-w-[42%] shrink-0">
                    <div className="text-sm font-bold">{shortName(club)}</div>
                    {clubMakeModel(club) ? <div className="text-[11px] leading-snug text-muted">{clubMakeModel(club)}</div> : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] text-muted">Shots <span className="num-display text-muted">{shots == null ? EM : shots}</span></div>
                    <div className="mt-1 h-1.5 rounded-full bg-elevated">
                      <div className="h-1.5 rounded-full bg-turn" style={{ width: `${width}%` }} />
                    </div>
                    <div className="num-display mt-1 text-[11px] text-muted">{dispersion(club, distanceUnit)}</div>
                  </div>
                  {editing ? (
                    <div className="flex items-center gap-1">
                      <button type="button" aria-label={`Decrease ${shortName(club)} stock yardage`} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line" onClick={() => saveCarry(club, String(Number(toDisplay(club.carry_yards)) - 1))}><Minus size={14} /></button>
                      <input
                        inputMode="decimal"
                        aria-label={`${shortName(club)} stock yardage`}
                        className="h-11 w-16 rounded-xl border border-line bg-canvas text-center text-sm font-bold tabular-nums"
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onBlur={() => { saveCarry(club, draft); setEditingId(null); }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            saveCarry(club, draft);
                            setEditingId(null);
                          }
                        }}
                      />
                      <button type="button" aria-label={`Increase ${shortName(club)} stock yardage`} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line" onClick={() => saveCarry(club, String(Number(toDisplay(club.carry_yards)) + 1))}><Plus size={14} /></button>
                    </div>
                  ) : (
                    <div className="num-display text-xl font-bold tabular-nums">{yards == null ? EM : formatDistance(yards)}</div>
                  )}
                  <button
                    type="button"
                    aria-label={`Edit ${shortName(club)} stock yardage`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line"
                    onClick={() => {
                      setEditingId(rowId);
                      setDraft(toDisplay(club.carry_yards));
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
                <button
                  type="button"
                  aria-pressed={locked}
                  onClick={() => commitBag(bag.map((item) => ((item.id || shortName(item)) === rowId ? { ...item, fitting_locked: !item.fitting_locked } : item)))}
                  className={`mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${locked ? 'border-gold text-gold' : 'border-line text-muted'}`}
                >
                  <Lock size={12} />
                  {locked ? 'Fitting yardage locked' : 'Lock fitting yardage'}
                </button>
              </article>
            );
          })}
          <details className="rounded-3xl border border-line bg-card p-3">
            <summary className="min-h-[44px] cursor-pointer text-sm font-semibold">Add or edit clubs</summary>
            <StockBag clubs={bag} setClubs={(next) => commitBag(next)} />
          </details>
        </div>
      ) : null}

      {tab === 'Performance' ? (
        <div className="space-y-3">
          {performance && (performance.score != null || performance.putts != null || performance.gir != null || performance.fir != null || performance.strokesGained != null) ? (
            <section className="grid grid-cols-2 gap-2 rounded-3xl border border-line bg-card p-3 text-sm">
              {performance.score != null ? <div>Score <span className="tabular-nums font-semibold">{performance.score}</span></div> : null}
              {performance.putts != null ? <div>Putts <span className="tabular-nums font-semibold">{performance.putts}</span></div> : null}
              {performance.gir != null ? <div>GIR <span className="tabular-nums font-semibold">{performance.gir}%</span></div> : null}
              {performance.fir != null ? <div>FIR <span className="tabular-nums font-semibold">{performance.fir}%</span></div> : null}
              {performance.strokesGained != null ? <div>Strokes gained <span className="tabular-nums font-semibold">{performance.strokesGained}</span></div> : null}
              {performance.misses ? <div>Misses <span className="tabular-nums font-semibold">{performance.misses.left || 0} L / {performance.misses.right || 0} R</span></div> : null}
            </section>
          ) : null}
          {!anyShots ? (
            <p className="text-sm text-muted">{EMPTY_SHOTS}</p>
          ) : null}
          {withSg.length === 0 ? (
            <div className="rounded-3xl border border-line bg-card p-4 text-sm text-muted">
              No strokes gained yet. Club strokes gained show up here after rounds log them.
            </div>
          ) : (
            <>
              <section className="rounded-3xl border border-line bg-card p-4">
                <h2 className="text-sm font-bold text-turn">Your Weapons</h2>
                <div className="mt-2 space-y-1">
                  {weapons.map((club) => <SgRow key={`weapon-${club.id}`} club={club} maxAbs={maxAbs} />)}
                </div>
              </section>
              <section className="rounded-3xl border border-line bg-card p-4">
                <h2 className="text-sm font-bold text-[#EF4444]">Needs Attention</h2>
                {attentionRows.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">Not enough clubs with strokes gained to split a bottom three.</p>
                ) : (
                  <div className="mt-2 space-y-1">
                    {attentionRows.map((club) => <SgRow key={`attn-${club.id}`} club={club} maxAbs={maxAbs} />)}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      ) : null}

      {tab === 'Course Fit' ? (
        <PrepWardrobe onOpenPaywall={onOpenPaywall} />
      ) : null}
    </div>
  );
}
