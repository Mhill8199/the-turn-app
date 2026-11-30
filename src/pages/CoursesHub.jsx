import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, LocateFixed, Search } from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { STARTER_COURSES, fetchCoursesNear, sortByDistance } from '../utils/globalCourseCatalog';
import { attachCourseAddresses, formatCourseAddress, searchGolfCourses } from '../utils/courseGeometryService';
import CourseAddressLine from '../components/CourseAddressLine';
import { MultiCoursePill, courseCityState, isMultiCourseFacility } from '../components/CourseSearchField';
import { isSavedHome, readHomeCourse, saveHomeCourse, useHomeCourse } from '../utils/homeCourse';
import ScheduleRoundSheet from '../components/ScheduleRoundSheet';

const EM = '\u2014';
const ESRI_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapboxToken() {
  return String(import.meta.env.VITE_MAPBOX_TOKEN ?? '').trim();
}

function withToken(url, token) {
  if (!token || url.includes('access_token=')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}access_token=${token}`;
}

function rewriteMapboxUrl(url, token) {
  if (!url || !token) return url;
  if (url.startsWith('mapbox://styles/')) {
    return withToken(`https://api.mapbox.com/styles/v1/${url.slice('mapbox://styles/'.length)}`, token);
  }
  if (url.startsWith('mapbox://')) {
    let rest = url.slice('mapbox://'.length);
    if (!/\.json(?:$|\?)/.test(rest)) rest += '.json';
    return withToken(`https://api.mapbox.com/v4/${rest}`, token);
  }
  if (url.includes('api.mapbox.com')) return withToken(url, token);
  return url;
}

function esriStyle() {
  return {
    version: 8,
    sources: {
      'esri-imagery': { type: 'raster', tiles: [ESRI_TILES], tileSize: 256, attribution: 'Esri, Maxar, Earthstar Geographics' },
    },
    layers: [
      { id: 'esri-basemap-color', type: 'background', paint: { 'background-color': '#090A0B' } },
      { id: 'esri-imagery', type: 'raster', source: 'esri-imagery' },
    ],
  };
}

function loadPassport(catalog) {
  const scores = readJson('the-turn-scores-v2', {});
  const custom = readJson('the-turn-custom-courses', []);
  const selected = readJson('the-turn-selected-course', null);
  const savedHome = readHomeCourse();
  const homeId = savedHome?.publicId || '';
  const pool = [...(catalog || []), ...STARTER_COURSES, ...(Array.isArray(custom) ? custom : [])];
  if (selected?.id) pool.push(selected);
  const find = (id) => pool.find((course) => course && String(course.id) === String(id));
  const played = [];
  if (scores && typeof scores === 'object') {
    for (const [id, holeMap] of Object.entries(scores)) {
      if (!holeMap || typeof holeMap !== 'object' || !Object.keys(holeMap).length) continue;
      const course = find(id);
      const lat = Number(course?.lat);
      const lon = Number(course?.lon);
      played.push({
        id,
        name: course?.name || 'Saved course',
        city: course?.city || '',
        state: course?.state || '',
        street: course?.street || course?.streetAddress || '',
        streetAddress: course?.streetAddress || course?.street || '',
        postalCode: course?.postalCode || course?.zip || '',
        fullAddress: course?.fullAddress || '',
        place: formatCourseAddress(course) || [course?.city, course?.state].filter(Boolean).join(', '),
        lat,
        lon,
        holes: Object.keys(holeMap).length,
      });
    }
  }
  const home = savedHome || find(homeId) || null;
  const mostPlayed = played.reduce((best, course) => (!best || course.holes > best.holes ? course : best), null);
  return { played, home, mostPlayed };
}

function CourseCatalogMap({ points, active }) {
  const ref = useRef(null);
  const key = points.map((point) => `${point.lat.toFixed(4)},${point.lon.toFixed(4)}`).join('|');

  useEffect(() => {
    const container = ref.current;
    if (!active || !container) return undefined;
    const token = mapboxToken();
    const usingMapbox = token.length > 0;
    let map;
    try {
      map = new maplibregl.Map({
        container,
        style: usingMapbox ? `https://api.mapbox.com/styles/v1/mapbox/dark-v11?access_token=${token}` : esriStyle(),
        center: points[0] ? [points[0].lon, points[0].lat] : [-98.5, 39.5],
        zoom: points.length ? 8 : 3,
        attributionControl: { compact: true },
        transformRequest: (url) => {
          if (usingMapbox) return { url: rewriteMapboxUrl(url, token) };
          return { url };
        },
      });
    } catch {
      return undefined;
    }
    map.on('load', () => {
      const data = {
        type: 'FeatureCollection',
        features: points.map((point) => ({
          type: 'Feature',
          properties: { name: point.name },
          geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
        })),
      };
      map.addSource('played-courses', {
        type: 'geojson',
        data,
        cluster: true,
        clusterRadius: 48,
        clusterMaxZoom: 12,
      });
      map.addLayer({
        id: 'clusters',
        type: 'circle',
        source: 'played-courses',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': '#10B981',
          'circle-radius': ['step', ['get', 'point_count'], 16, 5, 22, 12, 28],
          'circle-stroke-width': 1,
          'circle-stroke-color': 'rgba(255,255,255,0.35)',
        },
      });
      map.addLayer({
        id: 'unclustered',
        type: 'circle',
        source: 'played-courses',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': '#10B981',
          'circle-radius': 7,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });
      if (points.length > 1) {
        const bounds = new maplibregl.LngLatBounds([points[0].lon, points[0].lat], [points[0].lon, points[0].lat]);
        points.forEach((point) => bounds.extend([point.lon, point.lat]));
        map.fitBounds(bounds, { padding: 56, maxZoom: 11, duration: 0 });
      }
      map.resize();
    });
    return () => {
      map.remove();
    };
  }, [active, key]);

  return <div ref={ref} className="absolute inset-0" />;
}

export default function CoursesHub({
  query: queryProp = '',
  onQuery,
  onNearMe,
  gpsLoading = false,
  gpsStatus = '',
  searching = false,
  onAddCustom,
  creatorForm = null,
  rows = [],
  onPlay,
  onSetHome,
  placeOf,
  distanceOf,
  holesOf,
  catalog = [],
}) {
  const controlled = typeof onQuery === 'function';
  const [localQuery, setLocalQuery] = useState('');
  const [localRows, setLocalRows] = useState([]);
  const [localSearching, setLocalSearching] = useState(false);
  const [localGpsLoading, setLocalGpsLoading] = useState(false);
  const [localGpsStatus, setLocalGpsStatus] = useState('');
  const [origin, setOrigin] = useState(null);
  const [nearbyRows, setNearbyRows] = useState(null);
  const [tab, setTab] = useState('List');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const query = controlled ? queryProp : localQuery;
  const passport = useMemo(() => loadPassport(catalog), [catalog]);
  const plotted = passport.played.filter((course) => Number.isFinite(course.lat) && Number.isFinite(course.lon));
  const trimmed = query.trim();
  const savedHome = useHomeCourse();
  const turf = savedHome;

  useEffect(() => {
    if (controlled || trimmed.length < 2) {
      setLocalRows([]);
      setLocalSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLocalSearching(true);
      searchGolfCourses(trimmed, { signal: controller.signal, userLat: origin?.lat, userLon: origin?.lon })
        .then((found) => {
          if (controller.signal.aborted) return;
          const list = Array.isArray(found) ? found.filter(Boolean) : [];
          setLocalRows(origin ? sortByDistance(list, origin.lat, origin.lon) : list);
        })
        .catch((error) => {
          if (error?.name !== 'AbortError') setLocalRows([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLocalSearching(false);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [controlled, trimmed, origin]);

  const browseRows = controlled
    ? rows
    : (trimmed.length >= 2 ? localRows : (nearbyRows || sortByDistance(STARTER_COURSES, origin?.lat, origin?.lon)));
  const busy = controlled ? (searching || gpsLoading) : (localSearching || localGpsLoading);
  const status = controlled ? gpsStatus : localGpsStatus;

  const locate = () => {
    if (controlled) {
      onNearMe?.();
      return;
    }
    if (!navigator.geolocation) {
      setLocalGpsStatus('Geolocation is not available in this browser.');
      return;
    }
    setLocalGpsLoading(true);
    setLocalGpsStatus('Looking up courses near you...');
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setOrigin({ lat, lon });
        try {
          const nearby = await fetchCoursesNear(lat, lon);
          const addressed = await attachCourseAddresses(Array.isArray(nearby) ? nearby : []);
          setNearbyRows([...(addressed || [])]);
          setLocalQuery('');
          setLocalGpsStatus(nearby?.length ? `${nearby.length} courses nearby.` : 'No indexed courses nearby.');
        } catch {
          setLocalGpsStatus('Nearby lookup failed. Search by name still works.');
        } finally {
          setLocalGpsLoading(false);
        }
      },
      () => {
        setLocalGpsLoading(false);
        setLocalGpsStatus('GPS is unavailable.');
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
    );
  };

  return (
    <div className="space-y-3 pb-4 text-ink">
      <div className="flex border-b border-line" role="tablist">
        {['List', 'Map'].map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={`min-h-[44px] flex-1 text-sm font-semibold ${tab === name ? 'text-ink shadow-[inset_0_-2px_0_#10B981]' : 'text-muted'}`}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-turn" />
          <input
            type="text"
            placeholder="City, state, or course name"
            value={query}
            onChange={(event) => {
              if (controlled) onQuery?.(event.target.value);
              else setLocalQuery(event.target.value);
            }}
            className="min-h-[44px] w-full rounded-3xl border border-line bg-card pl-9 pr-3 text-sm text-ink placeholder:text-muted"
          />
        </div>
        <button
          type="button"
          onClick={locate}
          disabled={busy}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-turn px-3 text-xs font-semibold text-[var(--on-accent)] active:scale-[0.98]"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <LocateFixed size={14} />}
          Near Me
        </button>
      </div>
      {status ? <p className="text-[11px] font-mono tabular-nums text-turn">{status}</p> : null}

      {tab === 'List' ? (
        <div className="space-y-2">
          <button
            type="button"
            onClick={onAddCustom}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-3xl border border-line text-sm font-semibold text-turn active:scale-[0.98]"
          >
            Add Custom Course
          </button>
          <button
            type="button"
            onClick={() => setScheduleOpen(true)}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-3xl border border-turn text-sm font-semibold text-turn active:scale-[0.98]"
          >
            Schedule Future Round
          </button>
          {creatorForm}
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">
            {trimmed.length >= 2 ? 'Search results' : 'Nearest courses'}
          </div>
          {browseRows.length === 0 ? (
            <div className="rounded-3xl border border-line bg-card p-4 text-sm text-muted">
              {busy ? 'Looking up courses...' : 'Type a city or course, or tap Near Me.'}
            </div>
          ) : browseRows.map((course, index) => {
            const place = courseCityState(course) || placeOf?.(course) || '';
            const mailing = formatCourseAddress(course);
            const presetMiles = Number(course.distanceMiles);
            const distance = distanceOf?.(course) || (Number.isFinite(presetMiles) ? `${presetMiles.toFixed(1)} mi` : '');
            const holes = holesOf?.(course);
            const homeRow = isSavedHome(course, savedHome);
            return (
              <article
                key={`${course.publicId || 'pub'}-${course.id || 'id'}-${course.lat ?? 'lat'}-${course.lon ?? 'lon'}-${index}`}
                className="flex items-center gap-2 rounded-3xl border border-line bg-card p-3"
              >
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold leading-snug">{course.name}</h2>
                  <CourseAddressLine course={course} className="mt-1" />
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {place && place !== mailing ? <span className="text-[11px] text-muted">{place}</span> : null}
                    {isMultiCourseFacility(course) ? <MultiCoursePill /> : null}
                    {distance ? (
                      <span className="num-display rounded-full bg-turn/15 px-2 py-0.5 text-[10px] font-semibold text-turn">{distance}</span>
                    ) : null}
                    {holes != null ? (
                      <span className="text-[10px] tabular-nums text-muted">{holes} holes</span>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => saveHomeCourse(course)}
                  className={`min-h-[44px] shrink-0 rounded-full px-3 text-xs font-semibold active:scale-[0.98] ${homeRow ? 'text-gold' : 'border border-gold text-gold'}`}
                >
                  {homeRow ? '★ Home' : 'Set Home'}
                </button>
                <button
                  type="button"
                  onClick={() => onPlay?.(course)}
                  className="min-h-[44px] shrink-0 rounded-full bg-turn px-3 text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98]"
                >
                  Play
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="relative h-[70vh] overflow-hidden rounded-3xl border border-line bg-canvas">
          <CourseCatalogMap points={plotted} active={tab === 'Map'} />
          <div className="pointer-events-none absolute left-3 top-3 rounded-full border border-turn/40 bg-card/90 px-3 py-2 text-[11px] font-bold tracking-wider text-turn backdrop-blur-xl">
            <span className="num-display">{passport.played.length}</span> COURSES
          </div>
          <div className="absolute inset-x-0 bottom-0 flex gap-3 overflow-x-auto px-3 pb-3 snap-x snap-mandatory">
            {passport.played.length === 0 ? (
              <article className="min-h-[44px] w-[78%] shrink-0 snap-start rounded-3xl border border-turn bg-card/95 p-3 backdrop-blur-xl">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-turn">Your Passport</div>
                <p className="mt-1 text-sm text-muted">No rounds yet</p>
              </article>
            ) : passport.played.map((course) => (
              <article key={course.id} className="min-h-[44px] w-[78%] shrink-0 snap-start rounded-3xl border border-turn bg-card/95 p-3 backdrop-blur-xl">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-turn">Your Passport</div>
                <h3 className="mt-1 truncate text-sm font-semibold">{course.name}</h3>
                <CourseAddressLine course={course} className="mt-1" />
                {courseCityState(course) && courseCityState(course) !== formatCourseAddress(course) ? (
                  <p className="text-[11px] text-muted">{courseCityState(course)}</p>
                ) : null}
                {isMultiCourseFacility(course) ? <div className="mt-1"><MultiCoursePill /></div> : null}
                <p className="num-display mt-1 text-xs text-muted">{course.holes} holes logged</p>
              </article>
            ))}
            <article className="min-h-[44px] w-[78%] shrink-0 snap-start rounded-3xl border border-gold bg-card p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-gold">Home Turf</div>
              {turf ? (
                <>
                  <h3 className="mt-1 truncate text-sm font-semibold">{turf.name}</h3>
                  <CourseAddressLine course={turf} className="mt-1" />
                  <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
                    {courseCityState(turf) && courseCityState(turf) !== formatCourseAddress(turf) ? <span>{courseCityState(turf)}</span> : null}
                    {isMultiCourseFacility(turf) ? <MultiCoursePill /> : null}
                  </p>
                  {!savedHome && passport.mostPlayed ? (
                    <p className="mt-1 text-[10px] text-muted">Most played</p>
                  ) : null}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setTab('List')}
                  className="mt-1 min-h-[44px] text-left text-sm font-semibold text-gold"
                >
                  Set Home Course
                </button>
              )}
            </article>
          </div>
        </div>
      )}
      <ScheduleRoundSheet open={scheduleOpen} onClose={() => setScheduleOpen(false)} />
    </div>
  );
}
