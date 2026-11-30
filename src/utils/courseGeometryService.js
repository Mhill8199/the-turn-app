/**
 * Golf Intelligence search, hydrate, and green slope.
 * Hydrated holes are stored with courseGeometries.js under the-turn-course-geometries.
 * Search hits stay in the course catalog. They are not written as geometries.
 * Nominatim and Overpass remain the offline fallback when the proxy cannot be reached.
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

function asPair(value) {
  if (!Array.isArray(value) || value.length < 2 || Array.isArray(value[0])) return null;
  const lng = finite(value[0]);
  const lat = finite(value[1]);
  if (lng == null || lat == null) return null;
  return [lng, lat];
}

function pairFromPoint(point) {
  if (Array.isArray(point)) return asPair(point);
  const lat = finite(point?.lat ?? point?.latitude);
  const lng = finite(point?.lon ?? point?.lng ?? point?.longitude);
  if (lat == null || lng == null) return null;
  return [lng, lat];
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
    const lng = nums[index];
    const lat = nums[index + 1];
    if (Number.isFinite(lng) && Number.isFinite(lat)) pairs.push([lng, lat]);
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
    if (nums.length < 4) return [nums[0], nums[1]];
    const pairs = pairsFromNumbers(nums);
    return pairs.length ? pairs : null;
  }
  if (Array.isArray(node)) {
    if (node.length >= 2 && !Array.isArray(node[0]) && node[0] !== null && typeof node[0] !== 'object') {
      if (typeof node[0] === 'string' && /[\s,]/.test(String(node[0]).trim())) return normalizeCoords(node[0]);
      const lng = Number(node[0]);
      const lat = Number(node[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
      return [lng, lat];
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
  };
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

export async function hydrateGolfCourse(course, { signal } = {}) {
  const publicId = String(course?.publicId || '').trim();
  if (!publicId) return null;
  const anchored = {
    ...course,
    id: course?.id || `gi-${publicId}`,
    publicId,
  };
  const cached = await readStoredGeometry(anchored);
  if (cached?.source === 'golf-intel' && cached.holes?.length) {
    return withCenters({ ...cached, holes: cached.holes.map(normalizeHole) });
  }
  if (signal?.aborted) throw abortError();
  const data = await invokeProxy({ action: 'hydrate', publicId });
  if (signal?.aborted) throw abortError();
  if (!data || data.error || !Array.isArray(data.holes)) return null;
  const normalized = normalizeHydrated(data);
  const stored = await rememberHydratedGeometry({
    ...anchored,
    city: normalized.city || anchored.city,
    state: normalized.state || anchored.state,
    lat: normalized.lat ?? anchored.lat,
    lon: normalized.lon ?? anchored.lon,
  }, normalized);
  return withCenters(stored, normalized);
}

export function hydrateCourse(publicId, options) {
  const id = String(publicId || '').trim();
  if (!id) return Promise.resolve(null);
  return hydrateGolfCourse({ publicId: id, id: `gi-${id}` }, options);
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
