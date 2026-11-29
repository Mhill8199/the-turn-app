import { useEffect, useState } from 'react';
import CourseSearchField from './CourseSearchField';
import { useHomeCourse } from '../utils/homeCourse';

export default function RoundStart({ onConfirm }) {
  const home = useHomeCourse();
  const [selected, setSelected] = useState(home);
  useEffect(() => {
    setSelected(home);
  }, [home]);

  return (
    <div className="space-y-4 pb-4 text-white">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">Play</p>
        <h1 className="text-2xl font-bold tracking-tight">Choose Course to Start</h1>
        <p className="mt-1 text-sm text-white/60">Confirm the course before the round opens.</p>
      </div>
      <section className="space-y-3 rounded-3xl border border-white/10 bg-[#131715] p-4">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-white/60" htmlFor="round-course">
          Course
        </label>
        <CourseSearchField
          selected={selected}
          onSelect={setSelected}
          onPlay={(course) => onConfirm?.(course)}
          placeholder="Select a Golf Course..."
        />
        <button
          id="round-course"
          type="button"
          disabled={!selected?.name}
          onClick={() => onConfirm?.(selected)}
          className="min-h-[44px] w-full rounded-full bg-[#10B981] text-sm font-semibold text-[#0B0D0C] active:scale-[0.98] disabled:opacity-40"
        >
          Confirm course
        </button>
      </section>
    </div>
  );
}
