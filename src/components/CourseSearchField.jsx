import { useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { searchGolfCourses } from '../utils/courseGeometryService';
import { sortByDistance } from '../utils/globalCourseCatalog';

function courseKey(course, index) {
  return `${course?.publicId || 'pub'}-${course?.id || 'id'}-${course?.lat ?? 'lat'}-${course?.lon ?? 'lon'}-${index}`;
}

export default function CourseSearchField({
  selected = null,
  onSelect,
  placeholder = 'Select a Golf Course...',
  autoFocus = false,
}) {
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
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#10B981]" />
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
          className="min-h-[44px] w-full rounded-3xl border border-white/10 bg-[#131715] pl-9 pr-3 text-sm text-white placeholder:text-white/40"
        />
      </div>
      {open && query.trim().length >= 2 ? (
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto rounded-3xl border border-white/10 bg-[#131715] p-2">
          {searching && results.length === 0 ? (
            <div className="flex min-h-[44px] items-center gap-2 px-2 text-sm text-white/60">
              <Loader2 size={14} className="animate-spin text-[#10B981]" /> Searching courses
            </div>
          ) : null}
          {!searching && results.length === 0 ? (
            <p className="px-2 py-3 text-sm text-white/60">No courses match that search.</p>
          ) : results.map((course, index) => (
            <button
              key={courseKey(course, index)}
              type="button"
              onClick={() => {
                onSelect?.(course);
                setQuery(course.name || '');
                setOpen(false);
              }}
              className="min-h-[44px] w-full rounded-2xl px-3 py-2 text-left active:scale-[0.98]"
            >
              <span className="block text-sm font-semibold text-white">{course.name}</span>
              <span className="block text-[11px] text-white/55">
                {[course.city, course.state].filter(Boolean).join(', ') || 'Location pending'}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
