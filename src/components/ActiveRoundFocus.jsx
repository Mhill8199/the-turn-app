import { Flag, Map, Minus, Mountain, Plus, Volume2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatDistance, formatSpeed, useUnits, YARDS_TO_METERS } from '../utils/distanceUnits';
import { resolveTtsLocale, speakCaddieCallout } from '../utils/wearableAndAudioCaddie';
import { useLanguage } from '../i18n/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { hasProAccess } from '../utils/entitlements';
import { persistPostRound } from './PostRoundAnalyticsAndTrophies';
import { clubMakeModel } from '../utils/clubBag';

function closestClub(clubs, playsLikeYards) {
  const list = Array.isArray(clubs) ? clubs : [];
  let best = null;
  let bestDiff = Infinity;
  for (const club of list) {
    const carry = Number(club?.carry_yards);
    if (!Number.isFinite(carry)) continue;
    const diff = Math.abs(carry - playsLikeYards);
    if (diff < bestDiff) {
      best = club;
      bestDiff = diff;
    }
  }
  return best;
}

/** Headwind is wind blowing into the shot (positive). Tailwind is negative. */
function relativeWind(windSpeedMph, windDirDeg, holeBearingDeg) {
  const windMph = Number.isFinite(Number(windSpeedMph)) ? Number(windSpeedMph) : 0;
  const relRad = (((Number(windDirDeg) || 0) - (Number(holeBearingDeg) || 0)) * Math.PI) / 180;
  const head = Math.cos(relRad) * windMph;
  const cross = Math.sin(relRad) * windMph;
  const deltaYards = Math.round(head);
  let kind = 'cross-right';
  if (Math.abs(head) < 0.5 && Math.abs(cross) < 0.5) kind = 'calm';
  else if (Math.abs(head) >= Math.abs(cross)) kind = head >= 0 ? 'head' : 'tail';
  else kind = cross >= 0 ? 'cross-right' : 'cross-left';
  return { windMph, deltaYards, kind };
}

function windArrow(kind) {
  if (kind === 'head') return '↓';
  if (kind === 'tail') return '↑';
  if (kind === 'cross-left') return '←';
  if (kind === 'cross-right') return '→';
  return '·';
}

function finiteOrBlank(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function compactYards(yards, unit) {
  const value = Number(yards);
  if (!Number.isFinite(value)) return '';
  if (unit === 'm') return `${Math.round(value * YARDS_TO_METERS)}m`;
  return `${Math.round(value)}y`;
}

export default function ActiveRoundFocus({
  holeNumber = 1,
  holeCount = 18,
  onSelectHole,
  par = 4,
  holeYards,
  handicap,
  scoreLabel = 'E',
  onEndRound,
  onCaptureFinishedRound,
  onExitHome,
  onOpenScorecard,
  onRefreshCourse,
  refreshingCourse = false,
  headerExtra = null,
  courseName = '',
  centerYards,
  frontYards,
  backYards,
  pinYards,
  windSpeedMph = 0,
  windDirDeg = 0,
  holeBearingDeg = 0,
  clubs = [],
  fallbackClubName = '',
  fallbackCarryYards = null,
  suggestion = '',
  crewLabel = '',
  shots = 0,
  putts = 0,
  onChangePutts,
  onMarkShot,
  onSetPin,
  elevationDeltaFt,
  pinTendency = '',
  onViewChange,
  onStrategyChange,
  onOpenPaywall,
  children,
}) {
  const { user, profile } = useAuth();
  const proAccess = hasProAccess(profile);
  const { distanceUnit, formatDistance: formatUnitDistance, speedUnit, toggleDistanceUnit } = useUnits();
  const { lang, t } = useLanguage();
  const headerRef = useRef(null);
  const [stackTop, setStackTop] = useState(0);
  const [greenOpen, setGreenOpen] = useState(false);
  const [strategyOpen, setStrategyOpen] = useState(false);
  const [manualClubKey, setManualClubKey] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const count = holeCount === 9 ? 9 : 18;
  const holes = Array.from({ length: count }, (_, index) => index + 1);
  const rawPin = finiteOrBlank(pinYards);
  const rawCenter = finiteOrBlank(centerYards);
  const front = finiteOrBlank(frontYards);
  const back = finiteOrBlank(backYards);
  const primary = rawPin != null ? rawPin : rawCenter;
  const { windMph, deltaYards, kind } = relativeWind(windSpeedMph, windDirDeg, holeBearingDeg);
  const playsLikeYards = primary == null ? null : Math.max(0, Math.round(primary + deltaYards));
  const matched = closestClub(clubs, playsLikeYards);
  const bagClubs = Array.isArray(clubs) ? clubs : [];
  const clubKey = (club, index) => String(club?.id || `${club?.club_type || club?.name || 'club'}-${index}`);
  const manualClub = manualClubKey
    ? bagClubs.find((club, index) => clubKey(club, index) === manualClubKey) || null
    : null;
  const activePick = manualClub || matched;
  const clubName = activePick?.club_type || activePick?.name || fallbackClubName || '—';
  const clubCarry = activePick ? Number(activePick.carry_yards) : Number(fallbackCarryYards);
  const suggestionLine = clubMakeModel(activePick);
  const ttsLocale = resolveTtsLocale(lang);
  const hcp = Number(handicap);
  const hcpLabel = Number.isFinite(hcp) && hcp > 0 ? ` • ${hcp} HCP` : '';
  const yardLabel = compactYards(holeYards, distanceUnit);
  const parLabel = Number.isFinite(Number(par)) && Number(par) > 0 ? `PAR ${par}` : 'PAR —';
  const subtitle = `${parLabel}${yardLabel ? ` • ${yardLabel}` : ''}${hcpLabel}`;
  const elevation = Number(elevationDeltaFt);
  const hasElevation = Number.isFinite(elevation);
  const shotCount = Math.max(0, Number(shots) || 0);
  const puttCount = Math.max(0, Number(putts) || 0);

  useLayoutEffect(() => {
    const node = headerRef.current;
    if (!node) return undefined;
    const measure = () => {
      const height = Math.ceil(node.getBoundingClientRect().height);
      setStackTop((prev) => (prev === height ? prev : height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [courseName, refreshingCourse, holeNumber, headerExtra, par, holeYards]);

  useEffect(() => {
    setGreenOpen(false);
    setStrategyOpen(false);
    setPickerOpen(false);
    setManualClubKey('');
    onViewChange?.('hole');
    onStrategyChange?.(false);
  }, [holeNumber]);

  const speak = () => {
    if (!proAccess) {
      onOpenPaywall?.('Live Audio Caddie');
      return;
    }
    speakCaddieCallout(
      {
        holeNumber,
        club: clubName,
        targetYards: primary,
        playsLikeYards,
        wind: { direction: kind === 'calm' ? 'calm' : kind.replace('-', ' '), speed: formatSpeed(windMph, speedUnit) },
        advice: suggestion,
      },
      distanceUnit,
      ttsLocale
    );
  };

  const openGreen = () => {
    if (!proAccess) {
      onOpenPaywall?.('Green Maps');
      return;
    }
    setStrategyOpen(false);
    setGreenOpen((open) => {
      const next = !open;
      onViewChange?.(next ? 'green' : 'hole');
      return next;
    });
  };

  const openStrategy = () => {
    if (!proAccess) {
      onOpenPaywall?.('Live Audio Caddie');
      return;
    }
    setGreenOpen(false);
    onViewChange?.('hole');
    setStrategyOpen((open) => {
      const next = !open;
      if (next) speak();
      onStrategyChange?.(next);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-40 h-[100dvh] w-full overflow-hidden bg-[#0B0D0C] text-white">
      <div className="absolute inset-0 z-30 h-full w-full">{children}</div>

      <header ref={headerRef} className="pointer-events-auto absolute inset-x-0 top-0 z-50 border-b border-white/10 bg-[#0B0D0C]/90 px-2 pb-1.5 pt-[max(0.35rem,env(safe-area-inset-top))] backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          {onExitHome ? (
            <button
              type="button"
              onClick={onExitHome}
              className="min-h-[44px] rounded-2xl border border-white/15 px-3 text-sm font-semibold text-white active:scale-[0.98]"
            >
              {t('backToPlayer')}
            </button>
          ) : <span />}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenScorecard}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white px-2 text-sm font-bold tabular-nums text-[#10B981] active:scale-[0.98]"
              aria-label={`Open live scorecard, ${scoreLabel}`}
            >
              {scoreLabel}
            </button>
            <button
              type="button"
              onClick={() => {
                const draft = onCaptureFinishedRound?.() || null;
                const saved = draft ? persistPostRound(draft, user?.id) : null;
                onEndRound?.(saved);
              }}
              className="min-h-[44px] rounded-full px-3 text-xs font-semibold text-white active:scale-[0.98]"
            >
              End
            </button>
          </div>
        </div>
        <div className="mt-1 flex w-full gap-1 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {holes.map((number) => {
            const active = number === holeNumber;
            return (
              <button
                key={number}
                type="button"
                onClick={() => onSelectHole?.(number)}
                aria-pressed={active}
                className={`min-h-[44px] min-w-[44px] shrink-0 rounded-full text-sm font-semibold tabular-nums active:scale-[0.98] ${
                  active ? 'bg-white text-[#10B981]' : 'bg-white/10 text-white'
                }`}
              >
                {number}
              </button>
            );
          })}
        </div>
        <div className="pt-1 text-center text-[11px] font-semibold tracking-wide text-white/90">
          {courseName ? <div className="truncate">{courseName}</div> : null}
          <div className="tabular-nums">{subtitle}</div>
        </div>
        {headerExtra ? <div className="pt-1">{headerExtra}</div> : null}
        {onRefreshCourse ? (
          <button
            type="button"
            onClick={onRefreshCourse}
            disabled={refreshingCourse}
            className="mt-1 min-h-[44px] w-full rounded-2xl border border-white/15 text-xs font-semibold text-white"
          >
            {refreshingCourse ? 'Refreshing course data…' : 'Refresh Course Data'}
          </button>
        ) : null}
      </header>

      <div
        className="pointer-events-none absolute bottom-24 right-2 z-50 flex w-[4.75rem] flex-col gap-1.5 overflow-y-auto"
        style={{ top: Math.max(stackTop + 8, 8) }}
      >
        <button
          type="button"
          onClick={onSetPin}
          className="pointer-events-auto flex min-h-[44px] items-center justify-center gap-1 rounded-2xl border border-white/10 bg-[#0B0D0C]/80 text-[10px] font-semibold text-[#10B981] backdrop-blur-md active:scale-[0.98]"
        >
          <Flag size={14} />
          SET PIN
        </button>
        <div className="pointer-events-none rounded-2xl border border-white/10 bg-[#0B0D0C]/80 px-1.5 py-1.5 text-center backdrop-blur-md">
          <div className="text-[9px] font-semibold uppercase tracking-wider text-[#10B981]">{rawPin != null ? 'Pin' : 'Center'}</div>
          <div className="tabular-nums text-xl font-bold leading-none">{primary == null ? '' : formatUnitDistance(primary)}</div>
          <div className="mt-1 text-[9px] leading-tight text-white/70">
            <div>F <span className="tabular-nums">{front == null ? '' : formatUnitDistance(front)}</span></div>
            <div>B <span className="tabular-nums">{back == null ? '' : formatUnitDistance(back)}</span></div>
          </div>
        </div>
        <div className="pointer-events-none min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C]/80 px-1.5 py-1.5 text-center backdrop-blur-md">
          <div className="text-[9px] font-semibold uppercase tracking-wider text-white/60">Wind</div>
          <div className="text-sm font-semibold tabular-nums text-[#10B981]">
            {windArrow(kind)} {formatSpeed(windMph, speedUnit)}
          </div>
        </div>
        <div className="pointer-events-none min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C]/80 px-1.5 py-1.5 text-center backdrop-blur-md">
          <div className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/60">
            <Mountain size={10} />
            Elevation
          </div>
          {hasElevation ? (
            <div className="text-xs font-semibold tabular-nums">
              {elevation > 0 ? `+${Math.round(elevation)}` : Math.round(elevation)} ft
            </div>
          ) : (
            <div className="text-[10px] text-white/40" />
          )}
        </div>
        <button
          type="button"
          onClick={openGreen}
          aria-pressed={greenOpen}
          className="pointer-events-auto min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C]/80 px-1.5 py-1 text-[10px] font-semibold backdrop-blur-md active:scale-[0.98]"
        >
          <Map size={14} className="mx-auto text-[#10B981]" />
          Green Map
        </button>
        <button
          type="button"
          onClick={() => {
            setGreenOpen(false);
            setStrategyOpen(false);
            onViewChange?.('hole');
            onStrategyChange?.(false);
          }}
          className="pointer-events-auto min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C]/80 px-1.5 py-1 text-[10px] font-semibold backdrop-blur-md active:scale-[0.98]"
        >
          Full Hole
        </button>
        <button
          type="button"
          onClick={openStrategy}
          aria-pressed={strategyOpen}
          className="pointer-events-auto min-h-[44px] rounded-2xl border border-[#D4AF37]/50 bg-[#0B0D0C]/80 px-1.5 py-1 text-[10px] font-semibold text-[#D4AF37] backdrop-blur-md active:scale-[0.98]"
        >
          STRATEGY
        </button>
      </div>

      {greenOpen ? (
        <div className="pointer-events-auto absolute left-2 top-28 z-50 w-44 rounded-2xl border border-white/10 bg-[#0B0D0C]/90 p-3 backdrop-blur-md">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">Green</div>
          <p className="mt-1 text-xs text-white/80">
            {pinTendency ? pinTendency : 'Pin tendency unavailable'}
          </p>
          <button type="button" onClick={() => { setGreenOpen(false); onViewChange?.('hole'); }} className="mt-2 min-h-[44px] text-xs font-semibold text-white">
            Full Hole
          </button>
        </div>
      ) : null}

      {strategyOpen ? (
        <div className="pointer-events-auto absolute left-2 top-28 z-50 max-h-[calc(100dvh-8.5rem)] w-52 overflow-y-auto rounded-2xl border border-[#D4AF37]/40 bg-[#0B0D0C]/90 p-3 backdrop-blur-md">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#D4AF37]">Caddie</div>
          <div className="mt-2 rounded-full border border-white/15 px-3 py-1.5">
            <div className="text-[9px] font-semibold uppercase tracking-wider text-[#D4AF37]">Club Suggestion</div>
            <div className="text-base font-bold leading-tight">{clubName}</div>
            {suggestionLine ? (
              <div className="text-[11px] text-white/70">{suggestionLine}</div>
            ) : null}
          </div>
          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto" role="listbox" aria-label="Club">
            {bagClubs.map((club, index) => {
              const key = clubKey(club, index);
              const selected = manualClubKey ? key === manualClubKey : club === matched;
              const line = clubMakeModel(club);
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => setManualClubKey(key)}
                  className={`flex min-h-[44px] w-full flex-col items-start justify-center rounded-xl px-2 text-left ${selected ? 'bg-white/10' : ''}`}
                >
                  <span className="text-xs font-semibold">{club?.club_type || club?.name || 'Club'}</span>
                  {line ? <span className="text-[11px] text-white/60">{line}</span> : null}
                </button>
              );
            })}
            {manualClubKey ? (
              <button type="button" onClick={() => setManualClubKey('')} className="min-h-[44px] w-full rounded-xl text-xs font-semibold text-white/70">
                Use suggestion
              </button>
            ) : null}
          </div>
          <div className="tabular-nums text-sm text-[#10B981]">{playsLikeYards == null ? '' : formatUnitDistance(playsLikeYards)} plays like</div>
          {Number.isFinite(clubCarry) ? (
            <div className="text-[11px] text-white/60">
              Stock <span className="tabular-nums">{formatDistance(clubCarry, distanceUnit)}</span>
            </div>
          ) : null}
          <p className="mt-1 text-xs text-white/80">{suggestion || 'Aim at the middle of the green.'}</p>
          <p className="mt-2 text-[10px] leading-snug text-white/60">
            Club and shot recommendations are algorithmic estimates. Verify distances and course safety.
          </p>
          {crewLabel ? <p className="mt-1 truncate text-[11px] text-[#D4AF37]">Foursome · {crewLabel}</p> : null}
          <div className="mt-2 flex gap-1.5">
            <button
              type="button"
              onClick={speak}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-2xl bg-[#10B981] text-xs font-semibold text-[#0B0D0C]"
            >
              <Volume2 size={14} />
              Audio Caddie
            </button>
            <button
              type="button"
              onClick={toggleDistanceUnit}
              className="min-h-[44px] rounded-2xl border border-white/15 px-2 text-[11px] font-semibold"
            >
              {distanceUnit === 'm' ? 'M' : 'Yds'}
            </button>
          </div>
        </div>
      ) : (
        <>
          {pickerOpen ? (
            <div
              className="pointer-events-auto absolute left-2 z-50 max-h-56 w-52 overflow-y-auto rounded-2xl border border-white/15 bg-[#0B0D0C]/95 p-1.5 backdrop-blur-md"
              style={{ bottom: 'calc(8.75rem + env(safe-area-inset-bottom))' }}
              role="listbox"
              aria-label="Club"
            >
              {bagClubs.map((club, index) => {
                const key = clubKey(club, index);
                const selected = manualClubKey ? key === manualClubKey : club === matched;
                const line = clubMakeModel(club);
                return (
                  <button
                    key={key}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => { setManualClubKey(key); setPickerOpen(false); }}
                    className={`flex min-h-[44px] w-full flex-col items-start justify-center rounded-xl px-2 text-left ${selected ? 'bg-white/10' : ''}`}
                  >
                    <span className="text-xs font-semibold">{club?.club_type || club?.name || 'Club'}</span>
                    {line ? <span className="text-[11px] text-white/60">{line}</span> : null}
                  </button>
                );
              })}
              {manualClubKey ? (
                <button type="button" onClick={() => { setManualClubKey(''); setPickerOpen(false); }} className="min-h-[44px] w-full rounded-xl text-xs font-semibold text-white/70">
                  Use suggestion
                </button>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setPickerOpen((open) => !open)}
            aria-expanded={pickerOpen}
            className="pointer-events-auto absolute left-2 z-50 max-w-[12.5rem] rounded-full border border-[#D4AF37]/50 bg-[#0B0D0C]/90 px-3 py-1.5 text-left backdrop-blur-md"
            style={{ bottom: 'calc(4.25rem + env(safe-area-inset-bottom))' }}
          >
            <div className="text-[9px] font-semibold uppercase tracking-wider text-[#D4AF37]">Club Suggestion</div>
            <div className="truncate text-sm font-bold leading-tight">{clubName}</div>
            {suggestionLine ? <div className="truncate text-[11px] text-white/60">{suggestionLine}</div> : null}
          </button>
        </>
      )}

      <div className="pointer-events-auto absolute inset-x-0 bottom-0 z-50 flex items-stretch gap-2 bg-[#0B0D0C]/85 px-2 pt-2 backdrop-blur-md pb-[env(safe-area-inset-bottom)]">
        <div className="flex min-h-[44px] flex-1 flex-col items-center justify-center rounded-2xl border border-white/10">
          <div className="tabular-nums text-lg font-bold leading-none">{shotCount}</div>
          <div className="text-[10px] font-semibold tracking-wider text-white/60">SHOTS</div>
        </div>
        <div className="flex min-h-[44px] items-center gap-1 rounded-full border border-white/10 px-1">
          <button
            type="button"
            aria-label="Fewer putts"
            onClick={() => onChangePutts?.(-1)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full active:scale-[0.98]"
          >
            <Minus size={16} />
          </button>
          <div className="text-center">
            <div className="tabular-nums text-lg font-bold leading-none">{puttCount}</div>
            <div className="text-[10px] font-semibold tracking-wider text-white/60">PUTTS</div>
          </div>
          <button
            type="button"
            aria-label="More putts"
            onClick={() => onChangePutts?.(1)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full active:scale-[0.98]"
          >
            <Plus size={16} />
          </button>
        </div>
        <button
          type="button"
          onClick={onMarkShot}
          className="min-h-[44px] flex-1 rounded-2xl bg-[#10B981] text-sm font-semibold text-[#0B0D0C] active:scale-[0.98]"
        >
          + SHOT
        </button>
      </div>
    </div>
  );
}
