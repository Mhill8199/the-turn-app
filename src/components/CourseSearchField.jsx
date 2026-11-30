import { useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { formatCourseAddress, searchGolfCourses } from '../utils/courseGeometryService';
import CourseAddressLine from './CourseAddressLine';
import { sortByDistance } from '../utils/globalCourseCatalog';
import { isSavedHome, saveHomeCourse, useHomeCourse } from '../utils/homeCourse';

function courseKey(course, index) {
  return `${course?.publicId || 'pub'}-${course?.id || 'id'}-${course?.lat ?? 'lat'}-${course?.lon ?? 'lon'}-${index}`;
}

function distanceLabel(course) {
  const miles = Number(course?.distanceMiles);
  if (!Number.isFinite(miles)) return '';
  return `${miles.toFixed(1)} mi`;
}

export function courseCityState(course) {
  const city = String(course?.city || '').trim();
  const state = String(course?.state || '').trim();
  if (city && state && city.toLowerCase().includes(state.toLowerCase())) return city;
  return [city, state].filter(Boolean).join(', ');
}

export function isMultiCourseFacility(course) {
  const count = Number(course?.layoutCount);
  return course?.multiCourse === true || (Number.isFinite(count) && count >= 2);
}

export function MultiCoursePill() {
  return (
    <span className="rounded-full border border-line px-1.5 py-0.5 text-[10px] font-medium text-muted">
      Multi-Course Facility
    </span>
  );
}

export default function CourseSearchField({
  selected = null,
  onSelect,
  onPlay,
  onHomeSaved,
  mode = 'search',
  placeholder = 'Select a Golf Course...',
  autoFocus = false,
}) {
  const home = useHomeCourse();
  const [query, setQuery] = useState(selected?.name || '');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [origin, setOrigin] = useState(null);
  const abortRef = useRef(null);
  const askedGps = useRef(false);

  useEffect(() => {
    setQuery(selected?.name || '');
  }, [selected?.name]);

  const askGps = () => {
    if (askedGps.current || origin || !navigator.geolocation) return;
    askedGps.current = true;
    navigator.geolocation.getCurrentPosition(
      (position) => setOrigin({ lat: position.coords.latitude, lon: position.coords.longitude }),
      () => {},
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 }
    );
  };

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || (selected?.name && trimmed === selected.name && !open)) {
      abortRef.current?.abort();
      setResults([]);
      setSearching(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setSearching(true);
      searchGolfCourses(trimmed, {
        signal: controller.signal,
        userLat: origin?.lat,
        userLon: origin?.lon,
      })
        .then((found) => {
          if (controller.signal.aborted) return;
          const rows = Array.isArray(found) ? found.filter(Boolean) : [];
          setResults(origin ? sortByDistance(rows, origin.lat, origin.lon) : rows);
        })
        .catch((error) => {
          if (error?.name === 'AbortError') return;
          setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, origin, open, selected?.name]);

  return (
    <div className="relative">
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-turn" />
        <input
          type="text"
          value={query}
          autoFocus={autoFocus}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            askGps();
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            askGps();
          }}
          className="min-h-[44px] w-full rounded-3xl border border-line bg-card pl-9 pr-3 text-sm text-ink placeholder:text-muted"
        />
      </div>
      {open && query.trim().length >= 2 ? (
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto rounded-3xl border border-line bg-card p-2">
          {searching && results.length === 0 ? (
            <div className="flex min-h-[44px] items-center gap-2 px-2 text-sm text-muted">
              <Loader2 size={14} className="animate-spin text-turn" /> Searching courses
            </div>
          ) : null}
          {!searching && results.length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted">No courses match that search.</p>
          ) : results.map((course, index) => {
            const homeRow = isSavedHome(course, home);
            const place = courseCityState(course) || 'Location pending';
            const mailing = formatCourseAddress(course);
            const distance = distanceLabel(course);
            return (
              <div key={courseKey(course, index)} className="rounded-2xl px-2 py-1">
                <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (mode === 'select-home') {
                      const saved = saveHomeCourse(course);
                      onHomeSaved?.(saved || course);
                      return;
                    }
                    onSelect?.(course);
                    setQuery(course.name || '');
                    setOpen(false);
                  }}
                  className="min-w-0 flex-1 py-1 text-left"
                >
                  <span className="block truncate text-sm font-semibold text-ink">{course.name}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
                    {place && place !== mailing ? <span>{place}</span> : null}
                    {isMultiCourseFacility(course) ? <MultiCoursePill /> : null}
                    {distance ? (
                      <span className="rounded-full bg-turn/15 px-2 py-0.5 font-semibold text-turn">{distance}</span>
                    ) : null}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const saved = saveHomeCourse(course);
                    if (mode === 'select-home') onHomeSaved?.(saved || course);
                  }}
                  className={`min-h-[44px] shrink-0 rounded-full px-3 text-xs font-semibold active:scale-[0.98] ${homeRow ? 'text-gold' : 'border border-gold text-gold'}`}
                >
                  {homeRow ? '★ Home' : 'Set Home'}
                </button>
                <button
                  type="button"
                  onClick={() => onPlay?.(course)}
                  className="min-h-[44px] shrink-0 rounded-full bg-turn px-3 text-xs font-semibold text-[var(--on-accent)] active:scale-[0.98]"
                >
                  Play
                </button>
                </div>
                <CourseAddressLine course={course} className="mt-1" />
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
