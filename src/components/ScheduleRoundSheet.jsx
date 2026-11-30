import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import CourseSearchField from './CourseSearchField';
import { useAuth } from '../context/AuthContext';
import { randomizeFit } from '../utils/fitRandomizer';
import { fetchTeeWindowForecast, loadWardrobeCloset, saveUpcomingRound } from '../utils/upcomingRound';

function splitDateTime(value) {
  const text = String(value || '');
  if (!text.includes('T')) return { date: '', time: '' };
  const [date, time] = text.split('T');
  return { date: date || '', time: (time || '').slice(0, 5) };
}

export default function ScheduleRoundSheet({ open, onClose, initialCourse = null, initialTee = '' }) {
  const { user } = useAuth();
  const seeded = splitDateTime(initialTee);
  const [course, setCourse] = useState(initialCourse);
  const [teeDate, setTeeDate] = useState(seeded.date);
  const [teeTime, setTeeTime] = useState(seeded.time);
  const [forecast, setForecast] = useState(null);
  const [forecastState, setForecastState] = useState('idle');
  const [mode, setMode] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const manualMode = useRef(false);

  useEffect(() => {
    if (!open) return;
    manualMode.current = false;
    setCourse(initialCourse || null);
    const next = splitDateTime(initialTee);
    setTeeDate(next.date);
    setTeeTime(next.time);
    setForecast(null);
    setForecastState('idle');
    setMode('');
    setError('');
  }, [open, initialCourse, initialTee]);

  useEffect(() => {
    if (!open) return undefined;
    const lat = course?.lat;
    const lng = course?.lon ?? course?.lng;
    if (!teeDate || !teeTime || lat == null || lng == null) {
      setForecast(null);
      setForecastState('idle');
      return undefined;
    }
    let cancelled = false;
    setForecastState('loading');
    fetchTeeWindowForecast({ lat, lng, teeDate, teeTime }).then((result) => {
      if (cancelled) return;
      setForecast(result);
      setForecastState(result?.unavailable ? 'unavailable' : 'ready');
      if (!manualMode.current) setMode(result?.mode || '');
    });
    return () => {
      cancelled = true;
    };
  }, [open, course, teeDate, teeTime]);

  if (!open) return null;

  const chooseMode = (next) => {
    manualMode.current = true;
    setMode(next);
    setError('');
  };

  const save = async (event) => {
    event.preventDefault();
    if (!course?.name) {
      setError('Select a course.');
      return;
    }
    if (!teeDate || !teeTime) {
      setError('Add a date and tee time.');
      return;
    }
    if (mode !== 'easy' && mode !== 'hard') {
      setError('Choose Quick-Shed or Stay-On.');
      return;
    }
    if (forecastState === 'loading') {
      setError('Wait for the forecast, then save.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const closet = await loadWardrobeCloset(user?.id);
      const fit = randomizeFit({ closet, mode, previous: null });
      await saveUpcomingRound({
        courseId: course.publicId || course.course_id || course.id || '',
        courseName: course.name,
        city: course.city || '',
        state: course.state || '',
        lat: course.lat ?? null,
        lng: course.lon ?? course.lng ?? null,
        teeDate,
        teeTime,
        forecast: forecast?.unavailable || !forecast
          ? { unavailable: true }
          : {
              unavailable: false,
              tempF: forecast.tempF,
              windMph: forecast.windMph,
              swingF: forecast.swingF,
            },
        mode,
        fit,
        locked: false,
      }, user?.id);
      setSaving(false);
      onClose?.();
    } catch (err) {
      setSaving(false);
      setError(err?.message || 'Could not save this round.');
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-4 sm:items-center">
      <form
        onSubmit={save}
        className="max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto rounded-3xl border border-white/10 bg-[#131715] p-4 text-white"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Schedule Future Round</h2>
          <button type="button" onClick={onClose} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center" aria-label="Close schedule">
            <X size={18} />
          </button>
        </div>
        <CourseSearchField selected={course} onSelect={setCourse} placeholder="Select a Golf Course..." />
        <label className="block text-xs text-white/60">
          Date
          <input
            type="date"
            required
            value={teeDate}
            onChange={(event) => setTeeDate(event.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-2xl border border-white/10 bg-[#0B0D0C] px-3 text-sm tabular-nums"
          />
        </label>
        <label className="block text-xs text-white/60">
          Tee Time
          <input
            type="time"
            required
            value={teeTime}
            onChange={(event) => setTeeTime(event.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-2xl border border-white/10 bg-[#0B0D0C] px-3 text-sm tabular-nums"
          />
        </label>
        <div className="rounded-2xl border border-white/10 bg-[#0B0D0C] px-3 py-3 text-sm" role="status">
          {forecastState === 'loading' ? <p>Checking the tee-time forecast…</p> : null}
          {forecastState === 'idle' ? <p className="text-white/60">Forecast loads after a course, date, and tee time.</p> : null}
          {forecastState === 'unavailable' ? (
            <p>Forecast unavailable. Choose Quick-Shed or Stay-On yourself.</p>
          ) : null}
          {forecastState === 'ready' && forecast ? (
            <p className="tabular-nums">
              {forecast.tempF}°F · {forecast.windMph} mph wind
              {forecast.mode === 'easy' ? ' · Quick-Shed fits a 10°F+ morning rise' : ''}
              {forecast.mode === 'hard' ? ' · Stay-On fits a steady cool or windy window' : ''}
              {forecast.mode == null ? ' · Choose Quick-Shed or Stay-On' : ''}
            </p>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => chooseMode('easy')}
            className="min-h-[44px] rounded-xl border text-sm font-semibold active:scale-[0.98]"
            style={mode === 'easy'
              ? { backgroundColor: '#10B981', borderColor: '#10B981', color: '#ffffff' }
              : { backgroundColor: '#0B0D0C', borderColor: 'rgba(255,255,255,0.1)', color: '#10B981' }}
          >
            Quick-Shed
          </button>
          <button
            type="button"
            onClick={() => chooseMode('hard')}
            className="min-h-[44px] rounded-xl border text-sm font-semibold active:scale-[0.98]"
            style={mode === 'hard'
              ? { backgroundColor: '#D4AF37', borderColor: '#D4AF37', color: '#0B0D0C' }
              : { backgroundColor: '#0B0D0C', borderColor: 'rgba(255,255,255,0.1)', color: '#D4AF37' }}
          >
            Stay-On
          </button>
        </div>
        {error ? <p role="alert" className="text-sm font-medium text-red-400">{error}</p> : null}
        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] w-full rounded-full bg-[#10B981] text-sm font-semibold text-[#0B0D0C] disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save round and recommend a fit'}
        </button>
      </form>
    </div>
  );
}
