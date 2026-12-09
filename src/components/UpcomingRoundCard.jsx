import { useEffect, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import ScheduleRoundSheet from './ScheduleRoundSheet';
import { useAuth } from '../context/AuthContext';
import { FIT_SLOTS, fitPieces, fitWeatherNote, outfitWeatherFromForecast, randomizeFit } from '../utils/fitRandomizer';
import {
  UPCOMING_EVENT,
  formatWeatherPill,
  loadWardrobeCloset,
  readUpcomingRound,
  roundNeedsForecast,
  saveLockedFit,
  saveUpcomingRound,
  withTeeTimeForecast,
} from '../utils/upcomingRound';
import CourseAddressLine from './CourseAddressLine';

function modeLabel(mode) {
  return mode === 'hard' ? 'Stay-On' : 'Quick-Shed';
}

export default function UpcomingRoundCard() {
  const { user } = useAuth();
  const [round, setRound] = useState(() => readUpcomingRound());
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const sync = () => setRound(readUpcomingRound());
    window.addEventListener(UPCOMING_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(UPCOMING_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const current = readUpcomingRound();
    if (!current || !roundNeedsForecast(current)) return undefined;
    (async () => {
      try {
        const scheduled = await withTeeTimeForecast(current);
        if (cancelled) return;
        const latest = readUpcomingRound();
        if (!latest || !roundNeedsForecast(latest)) return;
        const next = { ...latest, ...scheduled, fit: latest.fit, locked: latest.locked };
        if (!latest.locked) {
          const closet = await loadWardrobeCloset(user?.id);
          next.fit = randomizeFit({
            closet,
            mode: scheduled.mode,
            weather: outfitWeatherFromForecast(scheduled.forecast),
            previous: latest.fit,
          });
        }
        if (cancelled) return;
        await saveUpcomingRound(next, user?.id);
        setRound(next);
      } catch {
        // Leave the card without a made-up temperature.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const shuffle = async () => {
    if (!round) return;
    setBusy(true);
    setError('');
    try {
      const closet = await loadWardrobeCloset(user?.id);
      const weather = outfitWeatherFromForecast(round.forecast);
      const fit = randomizeFit({
        closet,
        mode: round.mode === 'hard' ? 'hard' : 'easy',
        weather,
        previous: round.fit,
      });
      const next = { ...round, fit, locked: false };
      await saveUpcomingRound(next, user?.id);
      setRound(next);
    } catch (err) {
      setError(err?.message || 'Could not shuffle this fit.');
    } finally {
      setBusy(false);
    }
  };

  const lock = async () => {
    if (!round?.fit) return;
    setBusy(true);
    setError('');
    try {
      await saveLockedFit({
        userId: user?.id,
        lockedFit: round.fit,
        courseId: round.courseId || '',
        teeDate: round.teeDate || '',
      });
      const next = { ...round, locked: true };
      await saveUpcomingRound(next, user?.id);
      setRound(next);
    } catch (err) {
      setError(err?.message || 'Could not lock this fit.');
    } finally {
      setBusy(false);
    }
  };

  const pieces = fitPieces(round?.fit);
  const forecast = round?.forecast;
  const weatherNote = fitWeatherNote(outfitWeatherFromForecast(forecast));
  const forecastReady = formatWeatherPill(forecast) !== 'Forecast unavailable';

  return (
    <section className="space-y-3 rounded-3xl border border-line bg-card p-4 text-ink">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Upcoming Round</h2>
        <button
          type="button"
          onClick={() => setScheduleOpen(true)}
          className="min-h-[44px] rounded-full border border-turn px-3 text-xs font-semibold text-turn active:scale-[0.98]"
        >
          Schedule Future Round
        </button>
      </div>
      {!round ? (
        <p className="text-sm text-muted">No upcoming round yet. Schedule a course, date, and tee time.</p>
      ) : (
        <>
          <div>
            <p className="text-sm font-semibold">{round.courseName}</p>
            <CourseAddressLine course={{ ...round, name: round.courseName }} className="mt-1" />
            <p className="text-sm tabular-nums text-muted">{round.teeDate} · {round.teeTime}</p>
            <p className="mt-2">
              <span className="inline-flex min-h-[32px] items-center rounded-full border border-line bg-canvas px-3 text-xs font-medium tabular-nums text-ink">
                {formatWeatherPill(forecast)}
              </span>
            </p>
            <p className="text-sm text-muted">{modeLabel(round.mode)}</p>
            {forecastReady ? null : (
              <p className="text-xs text-muted">
                Layering defaulted to {modeLabel(round.mode)} because the forecast was unavailable.
              </p>
            )}
            {weatherNote ? <p className="text-xs text-muted">{weatherNote}</p> : null}
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Recommended Fit</h3>
            <ul className="mt-2 space-y-2">
              {pieces.map((item) => {
                const slot = FIT_SLOTS.find((entry) => entry.category === item.category);
                return (
                  <li key={`${item.category}-${item.id}`} className="flex items-center gap-2 text-sm">
                    <span className="h-8 w-8 shrink-0 rounded-lg border border-line" style={{ backgroundColor: item.hex || '#1B2A4A' }} />
                    <span className="text-muted">{slot?.label || item.category}</span>
                    <span className="min-w-0 truncate">{item.name}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          {round.locked ? (
            <div className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-turn px-3 text-sm font-semibold text-[var(--on-accent)]" role="status">
              <Check size={16} /> Fit locked
            </div>
          ) : null}
          {error ? <p role="alert" className="text-sm font-medium text-red-400">{error}</p> : null}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={lock}
              disabled={busy}
              className="min-h-[44px] flex-1 rounded-xl bg-turn text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98] disabled:opacity-60"
            >
              Lock In This Fit
            </button>
            <button
              type="button"
              onClick={shuffle}
              disabled={busy}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-line px-4 text-sm font-semibold active:scale-[0.98] disabled:opacity-60"
            >
              <RefreshCw size={16} /> Shuffle
            </button>
          </div>
        </>
      )}
      <ScheduleRoundSheet open={scheduleOpen} onClose={() => setScheduleOpen(false)} />
    </section>
  );
}
