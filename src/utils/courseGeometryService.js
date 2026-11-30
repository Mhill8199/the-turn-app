/**
 * Golf Intelligence search, hydrate, and green slope.
 * Hydrated holes are stored with courseGeometries.js under the-turn-course-geometries.
 * Search hits stay in the course catalog. They are not written as geometries.
 * Hole geometry is loaded by exact golf_intel id and [lng, lat]. Overpass verifies
 * polygons only when the proxy has no rings. Estimated shapes are not cached.
 * Real cart paths, boundary, rough, and woods may be cached. Synthetic corridors are not.
 */

import { supabase } from '../lib/supabase';
import { searchCoursesByName } from './globalCourseCatalog';
import { readStoredGeometry, rememberHydratedGeometry } from './courseGeometries';

function abortError() {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function invokeProxy(body) {
  const { data, error } = await supabase.functions.invoke('golf-intel-proxy', { body });
  if (error) {
    const failure = new Error(error.message || 'Golf Intelligence proxy unavailable');
    failure.name = error.name || 'ProxyError';
    throw failure;
  }
  if (data && typeof data === 'object' && data.error && !data.courses && !data.holes && !data.imageUrl && data.imageUrl !== null) {
    throw new Error(String(data.error));
  }
  return data;
}

/** GeoJSON [longitude, latitude]. Swaps pairs that look like [lat, lng] in North America and similar regions. */
export function toLngLat(first, second) {
  const a = finite(first);
  const b = finite(second);
  if (a == null || b == null) return null;
  let lng = a;
  let lat = b;
  if (Math.abs(a) <= 90 && Math.abs(b) > 90) {
    lng = b;
    lat = a;
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return [lng, lat];
}

function asPair(value) {
  if (!Array.isArray(value) || value.length < 2 || Array.isArray(value[0])) return null;
  return toLngLat(value[0], value[1]);
}

function pairFromPoint(point) {
  if (Array.isArray(point)) return asPair(point);
  const lat = finite(point?.lat ?? point?.latitude);
  const lng = finite(point?.lon ?? point?.lng ?? point?.longitude);
  if (lat == null || lng == null) return null;
  return toLngLat(lng, lat);
}

/** Exact course id and [lng, lat] for a geometry request. Does not search by name. */
export function courseGeometryTarget(course) {
  if (!course || typeof course !== 'object') {
    return { id: '', publicId: '', course_id: '', golf_intel_id: '', name: '', lat: null, lon: null, coordinates: null };
  }
  const publicId = String(course.publicId || course.golf_intel_id || course.golfIntelId || '').trim();
  const rawId = String(course.course_id || course.courseId || course.id || '').trim();
  const id = rawId || (publicId ? `gi-${publicId}` : '');
  let lat = finite(course.lat ?? course.latitude);
  let lon = finite(course.lon ?? course.lng ?? course.longitude);
  const pairSource = course.coordinates || course.center || course.lngLat;
  if (Array.isArray(pairSource) && pairSource.length >= 2) {
    const pair = toLngLat(pairSource[0], pairSource[1]);
    if (pair) {
      lon = pair[0];
      lat = pair[1];
    }
  } else if (lat != null && lon != null) {
    const pair = toLngLat(lon, lat);
    if (pair) {
      lon = pair[0];
      lat = pair[1];
    }
  }
  const coordinates = lat != null && lon != null ? [lon, lat] : null;
  return {
    id,
    publicId,
    course_id: id,
    golf_intel_id: publicId,
    name: String(course.name || '').trim(),
    city: course.city || '',
    state: course.state || '',
    lat,
    lon,
    coordinates,
  };
}

function closeRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return ring || [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) return [...ring, [first[0], first[1]]];
  return ring;
}

function pairsFromNumbers(nums) {
  const pairs = [];
  for (let index = 0; index + 1 < nums.length; index += 2) {
    const pair = toLngLat(nums[index], nums[index + 1]);
    if (pair) pairs.push(pair);
  }
  return pairs;
}

/** "-117.502953 33.812649" -> [lng, lat]. Longer strings become [lng, lat] rings. Non-finite tokens are dropped. */
function normalizeCoords(node) {
  if (typeof node === 'string') {
    const parts = node.trim().split(/[\s,]+/).filter(Boolean);
    const nums = [];
    for (const part of parts) {
      const value = Number(part);
      if (Number.isFinite(value)) nums.push(value);
    }
    if (nums.length < 2) return null;
    if (nums.length < 4) return toLngLat(nums[0], nums[1]);
    const pairs = pairsFromNumbers(nums);
    return pairs.length ? pairs : null;
  }
  if (Array.isArray(node)) {
    if (node.length >= 2 && !Array.isArray(node[0]) && node[0] !== null && typeof node[0] !== 'object') {
      if (typeof node[0] === 'string' && /[\s,]/.test(String(node[0]).trim())) return normalizeCoords(node[0]);
      return toLngLat(node[0], node[1]);
    }
    const next = [];
    for (const item of node) {
      const normalized = normalizeCoords(item);
      if (normalized == null) continue;
      if (typeof item === 'string' && Array.isArray(normalized) && Array.isArray(normalized[0])) next.push(...normalized);
      else next.push(normalized);
    }
    return next.length ? next : null;
  }
  if (node && typeof node === 'object') {
    if ('coordinates' in node) return { ...node, coordinates: normalizeCoords(node.coordinates) };
    if (node.geometry) return { ...node, geometry: normalizeCoords(node.geometry) };
  }
  return node;
}

function pushRing(rings, value) {
  if (!Array.isArray(value) || value.length < 3) return;
  if (!Array.isArray(value[0])) return;
  if (Array.isArray(value[0][0])) {
    value.forEach((child) => pushRing(rings, child));
    return;
  }
  const ring = value.map(asPair).filter(Boolean);
  if (ring.length >= 3) rings.push(closeRing(ring));
}

/** Closed Polygon or MultiPolygon rings of [lng, lat]. Points stay points. */
export function ringsAsLngLat(value) {
  const normalized = normalizeCoords(value);
  if (!normalized) return [];
  const rings = [];
  if (Array.isArray(normalized)) {
    pushRing(rings, normalized);
    return rings;
  }
  if (typeof normalized !== 'object') return [];
  if (normalized.type === 'Feature') return ringsAsLngLat(normalized.geometry);
  if (normalized.type === 'FeatureCollection') {
    for (const feature of normalized.features || []) rings.push(...ringsAsLngLat(feature));
    return rings;
  }
  if (normalized.type === 'Polygon' || normalized.type === 'MultiPolygon' || normalized.coordinates) {
    pushRing(rings, normalized.coordinates);
  }
  return rings;
}

function asClosedGeometry(value) {
  if (value == null) return value;
  const rings = ringsAsLngLat(value);
  if (!rings.length) return normalizeCoords(value);
  if (rings.length === 1) return { type: 'Polygon', coordinates: [rings[0]] };
  return { type: 'MultiPolygon', coordinates: rings.map((ring) => [ring]) };
}

function geometryRings(geo) {
  return ringsAsLngLat(geo);
}

function centroidOfRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const closed = ring[0]?.[0] === ring[ring.length - 1]?.[0] && ring[0]?.[1] === ring[ring.length - 1]?.[1];
  const points = (closed ? ring.slice(0, -1) : ring).map(asPair).filter(Boolean);
  if (!points.length) return null;
  let lng = 0;
  let lat = 0;
  for (const point of points) {
    lng += point[0];
    lat += point[1];
  }
  return [lng / points.length, lat / points.length];
}

function firstCentroid(rings) {
  for (const ring of rings || []) {
    const center = centroidOfRing(ring);
    if (center) return center;
  }
  return null;
}

function normalizeHole(hole) {
  if (!hole || typeof hole !== 'object') return hole;
  const tee = hole.tee ? asClosedGeometry(hole.tee) : hole.tee;
  const fairway = hole.fairway ? asClosedGeometry(hole.fairway) : hole.fairway;
  const green = hole.green ? asClosedGeometry(hole.green) : hole.green;
  const bunkers = hole.bunkers ? asClosedGeometry(hole.bunkers) : hole.bunkers;
  const penalty = hole.penalty_areas ? asClosedGeometry(hole.penalty_areas) : hole.penalty_areas;
  return {
    ...hole,
    tee,
    fairway,
    green,
    bunkers,
    penalty_areas: penalty,
    teeCenter: asPair(hole.teeCenter) || firstCentroid(geometryRings(tee)) || pairFromPoint(hole.tee),
    greenCenter: asPair(hole.greenCenter) || firstCentroid(geometryRings(green)) || pairFromPoint(hole.green),
  };
}

function normalizeHydrated(data) {
  if (!data || typeof data !== 'object') return data;
  const holes = Array.isArray(data.holes) ? data.holes.map(normalizeHole) : [];
  const tee = asPair(holes.find((hole) => Number(hole?.number) === 1)?.teeCenter);
  return {
    ...data,
    holes,
    lat: tee ? tee[1] : finite(data.lat),
    lon: tee ? tee[0] : finite(data.lon ?? data.lng),
  };
}

function withCenters(record, normalized) {
  if (!record) return record;
  const byNumber = new Map((normalized?.holes || []).map((hole) => [Number(hole.number), hole]));
  const holes = (record.holes || []).map((hole) => {
    const source = byNumber.get(Number(hole.number));
    return {
      ...hole,
      teeCenter: asPair(source?.teeCenter) || asPair(hole.teeCenter) || pairFromPoint(hole.tee),
      greenCenter: asPair(source?.greenCenter) || asPair(hole.greenCenter) || pairFromPoint(hole.green),
      fairwayGeo: source?.fairway || hole.fairwayGeo || null,
      bunkersGeo: source?.bunkers || hole.bunkersGeo || null,
      greenGeo: source?.green || hole.greenGeo || null,
    };
  });
  const tee = asPair(holes.find((hole) => Number(hole.number) === 1)?.teeCenter);
  return {
    ...record,
    holes,
    city: normalized?.city || record.city,
    state: normalized?.state || record.state,
    lat: tee ? tee[1] : (finite(record.lat) ?? record.lat),
    lon: tee ? tee[0] : (finite(record.lon) ?? record.lon),
    tees: Array.isArray(normalized?.tees) ? normalized.tees : (record.tees || []),
    isSynthetic: normalized?.isSynthetic === true || record.isSynthetic === true,
    ...pickLandscape(normalized, record),
  };
}

function pickLandscape(primary, fallback) {
  const read = (key) => {
    if (primary && primary[key] != null) return primary[key];
    if (fallback && fallback[key] != null) return fallback[key];
    return null;
  };
  return {
    cartPaths: read('cartPaths'),
    courseBoundary: read('courseBoundary'),
    roughPolygons: read('roughPolygons'),
    woodsPolygons: read('woodsPolygons'),
  };
}

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

function closePairRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return ring || [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) return [...ring, [first[0], first[1]]];
  return ring;
}

function axisAlignedSquare(ring) {
  if (!Array.isArray(ring) || ring.length < 4 || ring.length > 6) return false;
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const points = closed ? ring.slice(0, -1) : ring;
  if (points.length !== 4) return false;
  const lngs = new Set(points.map((point) => Number(point[0]).toFixed(5)));
  const lats = new Set(points.map((point) => Number(point[1]).toFixed(5)));
  return lngs.size === 2 && lats.size === 2;
}

function realRings(value) {
  return ringsAsLngLat(value).filter((ring) => ring.length >= 4 && !axisAlignedSquare(ring));
}

function latLonRingLength(ring) {
  if (!Array.isArray(ring)) return 0;
  return ring.filter((point) => finite(point?.lat) != null && finite(point?.lon ?? point?.lng) != null).length;
}

function holeHasRealRing(hole) {
  if (!hole || hole.isSynthetic === true) return false;
  const keys = ['tee', 'fairway', 'green', 'bunkers', 'penalty_areas', 'greenRings', 'fairwayGeo', 'greenGeo', 'bunkersGeo', 'penaltyGeo'];
  return keys.some((key) => {
    const value = hole[key];
    if (realRings(value).length) return true;
    if (!Array.isArray(value)) return false;
    if (latLonRingLength(value) >= 4) return true;
    return value.some((ring) => latLonRingLength(ring) >= 4 || realRings(ring).length > 0);
  });
}

function courseHasRealRings(record) {
  return (record?.holes || []).some(holeHasRealRing);
}

function geometryFromRings(rings) {
  const closed = (rings || []).filter((ring) => ring.length >= 4).map(closePairRing);
  if (!closed.length) return null;
  if (closed.length === 1) return { type: 'Polygon', coordinates: [closed[0]] };
  return { type: 'MultiPolygon', coordinates: closed.map((ring) => [ring]) };
}

function overpassQuery(lat, lng) {
  const la = Number(lat).toFixed(5);
  const lo = Number(lng).toFixed(5);
  const around = `(around:1500,${la},${lo})`;
  return `[out:json][timeout:25];(
way["leisure"="golf_course"]${around};
relation["leisure"="golf_course"]${around};
way["golf"="hole"]${around};
relation["golf"="hole"]${around};
way["golf"="green"]${around};
relation["golf"="green"]${around};
way["golf"="tee"]${around};
relation["golf"="tee"]${around};
way["golf"="fairway"]${around};
relation["golf"="fairway"]${around};
way["golf"="bunker"]${around};
relation["golf"="bunker"]${around};
way["golf"="cartpath"]${around};
way["highway"="path"]["golf"]${around};
way["highway"~"^(path|track|service)$"]${around};
way["golf"="rough"]${around};
way["natural"="wood"]${around};
way["landuse"="forest"]${around};
);out geom;`;
}

function osmRef(tags) {
  const match = String(tags?.ref ?? tags?.['golf:ref'] ?? tags?.hole ?? '').match(/\d+/);
  if (!match) return null;
  const number = Number(match[0]);
  return number >= 1 && number <= 18 ? number : null;
}

function osmElementRings(element) {
  const sources = [];
  if (Array.isArray(element?.geometry)) sources.push(element.geometry);
  if (Array.isArray(element?.members)) {
    for (const member of element.members) {
      if (Array.isArray(member?.geometry)) sources.push(member.geometry);
    }
  }
  const rings = [];
  for (const geometry of sources) {
    const ring = [];
    for (const point of geometry) {
      const pair = toLngLat(point?.lon, point?.lat);
      if (pair) ring.push(pair);
    }
    if (ring.length >= 2) rings.push(ring);
  }
  return rings;
}

async function fetchOverpassElements(coordinates, signal) {
  if (!coordinates) return [];
  const [lng, lat] = coordinates;
  const response = await fetch(OVERPASS_URL, {
    method: 'POST',
    body: overpassQuery(lat, lng),
    signal,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'text/plain;charset=UTF-8',
    },
  });
  if (!response.ok) throw new Error(`Overpass ${response.status}`);
  const payload = await response.json();
  return Array.isArray(payload?.elements) ? payload.elements : [];
}

function emptyShapeBucket() {
  return { tee: [], fairway: [], bunker: [], green: [], line: null };
}

function mergeOverpass(record, elements, coordinates) {
  const buckets = new Map();
  for (const element of elements || []) {
    if (element?.type !== 'way' && element?.type !== 'relation') continue;
    const tags = element.tags || {};
    const number = osmRef(tags);
    const kind = String(tags.golf || '');
    if (!number || !['hole', 'green', 'tee', 'fairway', 'bunker'].includes(kind)) continue;
    const bucket = buckets.get(number) || emptyShapeBucket();
    const rings = osmElementRings(element);
    if (kind === 'hole') {
      const line = rings.find((ring) => ring.length >= 2);
      if (line) bucket.line = line;
    } else if (kind === 'tee') {
      bucket.tee.push(...rings.filter((ring) => ring.length >= 4));
    } else if (kind === 'fairway') {
      bucket.fairway.push(...rings.filter((ring) => ring.length >= 4));
    } else if (kind === 'bunker') {
      bucket.bunker.push(...rings.filter((ring) => ring.length >= 4));
    } else if (kind === 'green') {
      bucket.green.push(...rings.filter((ring) => ring.length >= 4));
    }
    buckets.set(number, bucket);
  }
  if (!buckets.size) return record;
  const byNumber = new Map((record?.holes || []).map((hole) => [Number(hole.number), hole]));
  for (const number of buckets.keys()) {
    if (!byNumber.has(number)) {
      byNumber.set(number, { number, par: null, yardage: null, handicap: null });
    }
  }
  const holes = [...byNumber.values()].map((hole) => {
    const bucket = buckets.get(Number(hole.number));
    if (!bucket) return hole;
    const next = { ...hole, isSynthetic: false };
    if (!holeHasRealRing(hole)) {
      if (bucket.tee.length) next.tee = geometryFromRings(bucket.tee);
      if (bucket.fairway.length) next.fairway = geometryFromRings(bucket.fairway);
      if (bucket.bunker.length) next.bunkers = geometryFromRings(bucket.bunker);
      if (bucket.green.length) next.green = geometryFromRings(bucket.green);
    }
    if (bucket.line && !asPair(next.teeCenter)) next.teeCenter = bucket.line[0];
    if (bucket.line && !asPair(next.greenCenter)) next.greenCenter = bucket.line[bucket.line.length - 1];
    return next;
  }).sort((a, b) => Number(a.number) - Number(b.number));
  const tee = asPair(holes.find((hole) => Number(hole.number) === 1)?.teeCenter);
  return {
    ...(record || {}),
    source: record?.source || 'openstreetmap',
    isSynthetic: false,
    lat: tee ? tee[1] : (record?.lat ?? coordinates?.[1] ?? null),
    lon: tee ? tee[0] : (record?.lon ?? coordinates?.[0] ?? null),
    holes,
  };
}

function cacheIsUsable(cached, forceRefresh) {
  if (forceRefresh || !cached || cached.isSynthetic === true) return false;
  if (!Array.isArray(cached.holes) || !cached.holes.length) return false;
  if (cached.holes.some((hole) => hole?.isSynthetic === true)) return false;
  if (!Array.isArray(cached.tees)) return false;
  if (cached.coordOrder !== 'lnglat') return false;
  return cached.source === 'golf-intel' || cached.source === 'openstreetmap';
}

function catalogCourse(row) {
  const publicId = String(row?.publicId || '').trim();
  const name = String(row?.name || '').trim();
  if (!publicId || !name) return null;
  const lat = finite(row.lat);
  const lon = finite(row.lon);
  const distanceMiles = finite(row.distanceMiles);
  const distanceKm = finite(row.distanceKm);
  return {
    id: `gi-${publicId}`,
    publicId,
    name,
    city: row.city || 'Location Pending',
    state: row.state || '',
    country: row.country || '',
    lat: lat ?? undefined,
    lon: lon ?? undefined,
    coordinates: lat != null && lon != null ? [lon, lat] : undefined,
    distanceMiles: distanceMiles ?? undefined,
    distanceKm: distanceKm ?? undefined,
    source: 'golf-intel',
  };
}

export async function searchGolfCourses(query, { signal, userLat, userLon } = {}) {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 2) return [];
  if (signal?.aborted) throw abortError();
  const body = { action: 'search', keywords: trimmed };
  const lat = finite(userLat);
  const lon = finite(userLon);
  if (lat != null && lon != null) {
    body.userLat = lat;
    body.userLon = lon;
  }
  try {
    const data = await invokeProxy(body);
    if (signal?.aborted) throw abortError();
    const rows = Array.isArray(data?.courses) ? data.courses : [];
    return rows.map(catalogCourse).filter(Boolean);
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return searchCoursesByName(trimmed, { signal });
  }
}

export async function hydrateGolfCourse(course, { signal, forceRefresh = false } = {}) {
  const target = courseGeometryTarget(course);
  if (!target.publicId && !target.coordinates) return null;
  const anchored = {
    ...course,
    id: target.id || (target.coordinates ? `geo-${target.coordinates[0].toFixed(5)},${target.coordinates[1].toFixed(5)}` : ''),
    publicId: target.publicId,
    golf_intel_id: target.golf_intel_id,
    course_id: target.course_id,
    name: target.name || course?.name,
    lat: target.lat ?? course?.lat,
    lon: target.lon ?? course?.lon,
    coordinates: target.coordinates,
  };
  let normalized = null;
  if (!forceRefresh) {
    const cached = await readStoredGeometry(anchored);
    if (cacheIsUsable(cached, false)) {
      normalized = normalizeHydrated({ ...cached, holes: cached.holes.map(normalizeHole) });
    }
  }
  if (!normalized && target.publicId) {
    if (signal?.aborted) throw abortError();
    const data = await invokeProxy({
      action: 'hydrate',
      publicId: target.publicId,
      golf_intel_id: target.golf_intel_id,
      course_id: target.course_id,
      lat: target.lat ?? undefined,
      lon: target.lon ?? undefined,
      forceRefresh: Boolean(forceRefresh),
    });
    if (signal?.aborted) throw abortError();
    if (data && !data.error && Array.isArray(data.holes)) normalized = normalizeHydrated(data);
  }
  if (!normalized) {
    normalized = {
      publicId: target.publicId,
      source: target.publicId ? 'golf-intel' : 'openstreetmap',
      name: target.name,
      lat: target.lat,
      lon: target.lon,
      tees: [],
      holes: [],
      isSynthetic: false,
    };
  }
  if (!courseHasRealRings(normalized) && target.coordinates && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const elements = await fetchOverpassElements(target.coordinates, signal);
      normalized = normalizeHydrated(mergeOverpass(normalized, elements, target.coordinates));
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
    }
  }
  const view = {
    ...normalized,
    isSynthetic: normalized?.isSynthetic === true,
  };
  if (view.isSynthetic) return withCenters(view, view);
  const stored = await rememberHydratedGeometry({
    ...anchored,
    city: view.city || anchored.city,
    state: view.state || anchored.state,
    lat: view.lat ?? anchored.lat,
    lon: view.lon ?? anchored.lon,
  }, view);
  return withCenters(stored, view);
}

export function hydrateCourse(courseOrId, options) {
  if (courseOrId && typeof courseOrId === 'object') return hydrateGolfCourse(courseOrId, options);
  const id = String(courseOrId || '').trim();
  if (!id) return Promise.resolve(null);
  return hydrateGolfCourse({ publicId: id, id: id.startsWith('gi-') ? id : `gi-${id}` }, options);
}

export async function fetchGreenSlope(identifiers = {}) {
  const data = await invokeProxy({
    action: 'slope',
    publicId: identifiers.publicId || undefined,
    holeId: identifiers.holeId || undefined,
    holeNumber: identifiers.holeNumber ?? undefined,
    imageSizeType: identifiers.imageSizeType || 'Portrait',
  });
  return data || { imageUrl: null };
}
