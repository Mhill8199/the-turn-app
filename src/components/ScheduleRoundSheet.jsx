import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import CourseSearchField, { MultiCoursePill, courseCityState, isMultiCourseFacility } from './CourseSearchField';
import CourseAddressLine from './CourseAddressLine';
import { formatCourseAddress } from '../utils/courseGeometryService';
import { useAuth } from '../context/AuthContext';
import { outfitWeatherFromForecast, randomizeFit } from '../utils/fitRandomizer';
import {
  loadWardrobeCloset,
  saveUpcomingRound,
  withTeeTimeForecast,
} from '../utils/upcomingRound';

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
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCourse(initialCourse || null);
    const next = splitDateTime(initialTee);
    setTeeDate(next.date);
    setTeeTime(next.time);
    setError('');
  }, [open, initialCourse, initialTee]);

  if (!open) return null;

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
    setSaving(true);
    setError('');
    try {
      const lat = course.lat ?? null;
      const lng = course.lon ?? course.lng ?? null;
      const scheduled = await withTeeTimeForecast({
        courseId: course.publicId || course.course_id || course.id || '',
        courseName: course.name,
        city: course.city || '',
        state: course.state || '',
        street: course.street || course.streetAddress || '',
        streetAddress: course.streetAddress || course.street || '',
        postalCode: course.postalCode || course.zip || '',
        fullAddress: course.fullAddress || formatCourseAddress(course),
        lat,
        lng,
        teeDate,
        teeTime,
        teeTimeIso: `${teeDate}T${teeTime}`,
        locked: false,
      });
      const closet = await loadWardrobeCloset(user?.id);
      const weather = outfitWeatherFromForecast(scheduled.forecast);
      const fit = randomizeFit({ closet, mode: scheduled.mode, weather, previous: null });
      await saveUpcomingRound({ ...scheduled, fit }, user?.id);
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
        className="max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto rounded-3xl border border-line bg-card p-4 text-ink"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Schedule Future Round</h2>
          <button type="button" onClick={onClose} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center" aria-label="Close schedule">
            <X size={18} />
          </button>
        </div>
        <CourseSearchField selected={course} onSelect={setCourse} placeholder="Select a Golf Course..." />
        {course ? (
          <>
            <CourseAddressLine course={course} />
            <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
              {courseCityState(course) && courseCityState(course) !== formatCourseAddress(course) ? (
                <span>{courseCityState(course)}</span>
              ) : null}
              {isMultiCourseFacility(course) ? <MultiCoursePill /> : null}
            </p>
          </>
        ) : null}
        <label className="block text-xs text-muted">
          Date
          <input
            type="date"
            required
            value={teeDate}
            onChange={(event) => setTeeDate(event.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums"
          />
        </label>
        <label className="block text-xs text-muted">
          Tee Time
          <input
            type="time"
            required
            value={teeTime}
            onChange={(event) => setTeeTime(event.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums"
          />
        </label>
        {error ? <p role="alert" className="text-sm font-medium text-red-400">{error}</p> : null}
        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save round and recommend a fit'}
        </button>
      </form>
    </div>
  );
}
