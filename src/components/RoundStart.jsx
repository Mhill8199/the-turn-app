import { useEffect, useState } from 'react';
import CourseSearchField, { MultiCoursePill, courseCityState, isMultiCourseFacility } from './CourseSearchField';
import CourseAddressLine from './CourseAddressLine';
import { formatCourseAddress } from '../utils/courseGeometryService';
import { useHomeCourse } from '../utils/homeCourse';

export default function RoundStart({ onConfirm }) {
  const home = useHomeCourse();
  const [selected, setSelected] = useState(home);
  useEffect(() => {
    setSelected(home);
  }, [home]);

  return (
    <div className="space-y-4 pb-4 text-ink">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-turn">Play</p>
        <h1 className="text-2xl font-bold tracking-tight">Choose Course to Start</h1>
        <p className="mt-1 text-sm text-muted">Confirm the course before the round opens.</p>
      </div>
      <section className="space-y-3 rounded-3xl border border-line bg-card p-4">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted" htmlFor="round-course">
          Course
        </label>
        <CourseSearchField
          selected={selected}
          onSelect={setSelected}
          onPlay={(course) => onConfirm?.(course)}
          placeholder="Select a Golf Course..."
        />
        {selected?.name ? (
          <>
            <CourseAddressLine course={selected} />
            {courseCityState(selected) && courseCityState(selected) !== formatCourseAddress(selected) ? (
              <p className="text-xs text-muted">{courseCityState(selected)}</p>
            ) : null}
            {isMultiCourseFacility(selected) ? <MultiCoursePill /> : null}
          </>
        ) : null}
        <button
          id="round-course"
          type="button"
          disabled={!selected?.name}
          onClick={() => onConfirm?.(selected)}
          className="min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98] disabled:opacity-40"
        >
          Confirm course
        </button>
      </section>
    </div>
  );
}
