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
import { YARDS_TO_METERS } from './distanceUnits.jsx';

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
      frontYards: finite(source?.frontYards) ?? finite(hole.frontYards),
      centerYards: finite(source?.centerYards) ?? finite(hole.centerYards),
      backYards: finite(source?.backYards) ?? finite(hole.backYards),
      elevationDeltaFt: finite(source?.elevationDeltaFt) ?? finite(hole.elevationDeltaFt),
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
    street: normalized?.street || normalized?.streetAddress || record.street || record.streetAddress || '',
    streetAddress: normalized?.streetAddress || normalized?.street || record.streetAddress || record.street || '',
    postalCode: normalized?.postalCode || normalized?.postal || normalized?.zip || record.postalCode || record.postal || record.zip || '',
    fullAddress: normalized?.fullAddress || record.fullAddress || '',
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
    waterPolygons: read('waterPolygons'),
    sandPolygons: read('sandPolygons'),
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
way["golf"="rough"]${around};
relation["golf"="rough"]${around};
way["golf"="water_hazard"]${around};
relation["golf"="water_hazard"]${around};
way["golf"="lateral_water_hazard"]${around};
relation["golf"="lateral_water_hazard"]${around};
way["golf"="cartpath"]${around};
relation["golf"="cartpath"]${around};
way["natural"="water"]${around};
way["natural"="sand"]${around};
way["highway"~"^(path|track|service)$"]["golf"!~"no"]${around};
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
  return { tee: [], fairway: [], bunker: [], green: [], rough: [], hazard: [], line: null };
}

function sameCoord(a, b) {
  return Boolean(a && b) && Math.abs(a[0] - b[0]) < 0.00003 && Math.abs(a[1] - b[1]) < 0.00003;
}

function isClosedRing(ring) {
  return Array.isArray(ring) && ring.length >= 4 && sameCoord(ring[0], ring[ring.length - 1]);
}

function metersBetween(a, b) {
  if (!a || !b) return Infinity;
  const lat = ((a[1] + b[1]) * Math.PI) / 360;
  const x = (a[0] - b[0]) * Math.cos(lat) * 111320;
  const y = (a[1] - b[1]) * 110540;
  return Math.hypot(x, y);
}

function pointInRing(point, ring) {
  if (!point || !Array.isArray(ring) || ring.length < 4) return false;
  const x = point[0];
  const y = point[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const crosses = (yi > y) !== (yj > y);
    if (crosses && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function pointInRings(point, rings) {
  return (rings || []).some((ring) => pointInRing(point, ring));
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum / 2);
}

function metersToSegment(point, a, b) {
  const lat = ((a[1] + b[1]) * Math.PI) / 360;
  const ax = a[0] * Math.cos(lat) * 111320;
  const ay = a[1] * 110540;
  const bx = b[0] * Math.cos(lat) * 111320;
  const by = b[1] * 110540;
  const px = point[0] * Math.cos(lat) * 111320;
  const py = point[1] * 110540;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function segmentsCross(a, b, c, d) {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-14) return null;
  const qpx = c[0] - a[0];
  const qpy = c[1] - a[1];
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return [a[0] + t * rx, a[1] + t * ry];
}

function ringsTouch(a, b) {
  if (!a?.length || !b?.length) return false;
  if (a.some((point) => pointInRing(point, b))) return true;
  if (b.some((point) => pointInRing(point, a))) return true;
  for (let i = 0; i < a.length - 1; i += 1) {
    for (let j = 0; j < b.length - 1; j += 1) {
      if (segmentsCross(a[i], a[i + 1], b[j], b[j + 1])) return true;
    }
  }
  return false;
}

function ringNear(ring, boundary, meters) {
  for (const point of ring) {
    for (let i = 0; i < boundary.length - 1; i += 1) {
      if (metersToSegment(point, boundary[i], boundary[i + 1]) <= meters) return true;
    }
  }
  return false;
}

function chainLines(parts) {
  const pool = (parts || []).filter((line) => line.length >= 2).map((line) => line.slice());
  const rings = [];
  while (pool.length) {
    let current = pool.pop();
    let guard = 0;
    while (guard < 48 && !isClosedRing(current)) {
      guard += 1;
      const end = current[current.length - 1];
      const index = pool.findIndex((line) => sameCoord(line[0], end) || sameCoord(line[line.length - 1], end));
      if (index < 0) break;
      const next = pool.splice(index, 1)[0];
      if (sameCoord(next[0], end)) current = current.concat(next.slice(1));
      else current = current.concat(next.slice(0, -1).reverse());
    }
    if (isClosedRing(current)) rings.push(closePairRing(current));
  }
  return rings;
}

function elementPolygons(element) {
  const parts = osmElementRings(element);
  if (element?.type === 'relation') {
    const chained = chainLines(parts);
    if (chained.length) return chained;
  }
  return parts.filter(isClosedRing).map(closePairRing);
}

function chooseBoundary(rings, center) {
  const unique = (rings || []).filter((ring) => ring.length >= 4);
  if (!unique.length) return null;
  let pool = unique;
  if (center) {
    const containing = unique.filter((ring) => pointInRing(center, ring));
    if (containing.length) pool = containing.sort((a, b) => ringArea(a) - ringArea(b)).slice(0, 1);
    else {
      pool = [...unique].sort((a, b) => metersBetween(centroidOfRing(a), center) - metersBetween(centroidOfRing(b), center)).slice(0, 1);
    }
  }
  return geometryFromRings(pool);
}

function bboxDiagonal(ring) {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const point of ring) {
    west = Math.min(west, point[0]);
    east = Math.max(east, point[0]);
    south = Math.min(south, point[1]);
    north = Math.max(north, point[1]);
  }
  return metersBetween([west, south], [east, north]);
}

function filterAreaPolygons(rings, boundaryRings, center, nearMeters, maxSpan) {
  const boundaryArea = (boundaryRings || []).reduce((sum, ring) => sum + ringArea(ring), 0);
  return (rings || []).filter((ring) => {
    if (!ring || ring.length < 4) return false;
    if (boundaryRings?.length) {
      const touches = boundaryRings.some((boundary) => ringsTouch(ring, boundary) || ringNear(ring, boundary, nearMeters));
      if (!touches) return false;
      if (boundaryArea > 0 && ringArea(ring) > boundaryArea * 3) return false;
      return true;
    }
    const centerPoint = centroidOfRing(ring);
    if (!center || !centerPoint) return false;
    return metersBetween(centerPoint, center) <= maxSpan && bboxDiagonal(ring) <= maxSpan * 1.4;
  });
}

function boundaryHits(a, b, rings) {
  const hits = [];
  for (const ring of rings || []) {
    for (let i = 0; i < ring.length - 1; i += 1) {
      const hit = segmentsCross(a, b, ring[i], ring[i + 1]);
      if (hit) hits.push(hit);
    }
  }
  hits.sort((p, q) => metersBetween(a, p) - metersBetween(a, q));
  return hits;
}

function clipLine(line, rings) {
  if (!Array.isArray(line) || line.length < 2) return [];
  if (!rings?.length) return [line];
  const pieces = [];
  let run = [];
  const pushRun = () => {
    if (run.length >= 2) pieces.push(run);
    run = [];
  };
  for (let i = 0; i < line.length - 1; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    const aIn = pointInRings(a, rings);
    const bIn = pointInRings(b, rings);
    const hits = boundaryHits(a, b, rings);
    if (aIn && bIn) {
      if (!run.length) run.push(a);
      run.push(b);
    } else if (aIn && !bIn) {
      if (!run.length) run.push(a);
      if (hits[0]) run.push(hits[0]);
      pushRun();
    } else if (!aIn && bIn) {
      pushRun();
      run = hits.length ? [hits[0], b] : [b];
    } else if (hits.length >= 2) {
      pushRun();
      pieces.push([hits[0], hits[hits.length - 1]]);
    }
  }
  pushRun();
  return pieces;
}

function lineNearBoundary(line, rings, meters) {
  if (!rings?.length) return true;
  if (line.some((point) => pointInRings(point, rings))) return true;
  return line.some((point) => rings.some((ring) => {
    for (let i = 0; i < ring.length - 1; i += 1) {
      if (metersToSegment(point, ring[i], ring[i + 1]) <= meters) return true;
    }
    return false;
  }));
}

function lineKey(line) {
  const round = (value) => Number(value).toFixed(5);
  const text = (points) => points.map((point) => `${round(point[0])},${round(point[1])}`).join(';');
  const forward = text(line);
  const backward = text(line.slice().reverse());
  return forward < backward ? forward : backward;
}

function linesToCollection(lines) {
  const seen = new Set();
  const features = [];
  for (const line of lines || []) {
    if (!Array.isArray(line) || line.length < 2) continue;
    const key = lineKey(line);
    if (seen.has(key)) continue;
    seen.add(key);
    features.push({
      type: 'Feature',
      properties: { kind: 'cartpath', isSynthetic: false },
      geometry: { type: 'LineString', coordinates: line },
    });
  }
  if (!features.length) return null;
  return { type: 'FeatureCollection', features };
}

function collectLandscape(elements, coordinates) {
  const center = Array.isArray(coordinates) ? coordinates : null;
  const boundaryParts = [];
  const roughParts = [];
  const woodParts = [];
  const waterParts = [];
  const sandParts = [];
  const cartLines = [];
  const genericLines = [];
  for (const element of elements || []) {
    if (element?.type !== 'way' && element?.type !== 'relation') continue;
    const tags = element.tags || {};
    if (tags.leisure === 'golf_course') boundaryParts.push(...elementPolygons(element));
    if (tags.golf === 'rough') roughParts.push(...elementPolygons(element));
    if (tags.natural === 'wood' || tags.landuse === 'forest') woodParts.push(...elementPolygons(element));
    if (tags.golf === 'water_hazard' || tags.golf === 'lateral_water_hazard' || tags.natural === 'water') {
      waterParts.push(...elementPolygons(element));
    }
    if (tags.natural === 'sand') sandParts.push(...elementPolygons(element));
    const lines = osmElementRings(element).filter((line) => line.length >= 2);
    const highway = String(tags.highway || '');
    if (tags.golf === 'cartpath') cartLines.push(...lines);
    else if (/^(path|track|service)$/.test(highway) && String(tags.golf || '') !== 'no') genericLines.push(...lines);
  }
  const courseBoundary = chooseBoundary(boundaryParts, center);
  const boundaryRings = ringsAsLngLat(courseBoundary);
  const rough = filterAreaPolygons(roughParts, boundaryRings, center, 40, 900);
  const woods = filterAreaPolygons(woodParts, boundaryRings, center, 70, 700);
  const water = filterAreaPolygons(waterParts, boundaryRings, center, 50, 800);
  const sand = filterAreaPolygons(sandParts, boundaryRings, center, 40, 400);
  const paths = [];
  for (const line of cartLines) {
    if (lineNearBoundary(line, boundaryRings, 80)) paths.push(line);
  }
  if (boundaryRings.length) {
    for (const line of genericLines) paths.push(...clipLine(line, boundaryRings));
  }
  return {
    cartPaths: linesToCollection(paths),
    courseBoundary,
    roughPolygons: geometryFromRings(rough),
    woodsPolygons: geometryFromRings(woods),
    waterPolygons: geometryFromRings(water),
    sandPolygons: geometryFromRings(sand),
  };
}

const LANDSCAPE_LS = 'the-turn-osm-landscape';

function landscapeKey(target) {
  const id = String(target?.id || target?.publicId || 'course');
  const pair = target?.coordinates;
  const where = Array.isArray(pair) ? `${Number(pair[0]).toFixed(3)},${Number(pair[1]).toFixed(3)}` : '';
  return `${id}|${where}`;
}

function readLandscape(target) {
  if (typeof localStorage === 'undefined' || !target) return null;
  try {
    const map = JSON.parse(localStorage.getItem(LANDSCAPE_LS) || '{}');
    const row = map?.[landscapeKey(target)];
    if (!row || row.isSynthetic === true) return null;
    return pickLandscape(row, null);
  } catch {
    return null;
  }
}

function rememberLandscape(target, landscape) {
  if (!target || !landscape || landscape.isSynthetic === true) return;
  if (typeof localStorage === 'undefined') return;
  const row = {
    ...pickLandscape(landscape, null),
    isSynthetic: false,
    fetchedAt: Date.now(),
  };
  try {
    const map = JSON.parse(localStorage.getItem(LANDSCAPE_LS) || '{}');
    const entries = Object.entries(map).filter(([, value]) => value?.isSynthetic !== true);
    const next = Object.fromEntries(entries.slice(-11));
    next[landscapeKey(target)] = row;
    localStorage.setItem(LANDSCAPE_LS, JSON.stringify(next));
  } catch {
    // Real landscape still returns in memory. Synthetic corridors are never stored here.
  }
}

function pieceCentroid(rings) {
  const centers = (rings || []).map((ring) => centroidOfRing(ring)).filter(Boolean);
  if (!centers.length) return null;
  return [
    centers.reduce((sum, point) => sum + point[0], 0) / centers.length,
    centers.reduce((sum, point) => sum + point[1], 0) / centers.length,
  ];
}

function polylineMeters(line) {
  let total = 0;
  for (let index = 1; index < (line || []).length; index += 1) {
    total += metersBetween(line[index - 1], line[index]);
  }
  return total;
}

function courseAnchorPoint(record, coordinates) {
  const points = [];
  for (const hole of record?.holes || []) {
    const green = asPair(hole?.greenCenter);
    const tee = asPair(hole?.teeCenter);
    if (green) points.push(green);
    else if (tee) points.push(tee);
  }
  if (points.length) {
    return [
      points.reduce((sum, point) => sum + point[0], 0) / points.length,
      points.reduce((sum, point) => sum + point[1], 0) / points.length,
    ];
  }
  return Array.isArray(coordinates) ? coordinates : null;
}

function clusterOsmPieces(pieces) {
  const groups = [];
  for (const piece of pieces) {
    if (!piece.centroid) continue;
    let group = groups.find((item) => item.number === piece.number && metersBetween(item.centroid, piece.centroid) <= 350);
    if (!group) {
      group = {
        number: piece.number,
        pieces: [],
        centroid: piece.centroid,
        lengthMeters: piece.lengthMeters,
        par: piece.par,
      };
      groups.push(group);
    }
    group.pieces.push(piece);
    if (piece.lengthMeters) group.lengthMeters = piece.lengthMeters;
    if (piece.par) group.par = piece.par;
    const centers = group.pieces.map((item) => item.centroid).filter(Boolean);
    group.centroid = [
      centers.reduce((sum, point) => sum + point[0], 0) / centers.length,
      centers.reduce((sum, point) => sum + point[1], 0) / centers.length,
    ];
  }
  return groups;
}

function scoreOsmCluster(cluster, hole, anchor, distanceWeight = 0.05) {
  const target = asPair(hole?.greenCenter) || asPair(hole?.teeCenter) || anchor;
  let score = 0;
  const yards = finite(hole?.yardage ?? hole?.yards);
  if (yards && cluster.lengthMeters) score += Math.abs(cluster.lengthMeters / YARDS_TO_METERS - yards) * 4;
  const par = finite(hole?.par);
  if (par && cluster.par && par !== cluster.par) score += 900;
  if (target && cluster.centroid) score += metersBetween(cluster.centroid, target) * distanceWeight;
  else score += 8000;
  return score;
}

function layoutHintFrom(course) {
  const club = String(course?.clubName || course?.facilityName || '').trim();
  const named = String(course?.courseName || course?.layoutName || '').trim();
  if (named && named.toLowerCase() !== club.toLowerCase()) return named;
  const pieces = String(course?.name || '').split(/\s+[—–-]\s+/);
  if (pieces.length > 1) {
    const tail = pieces.slice(1).join(' ').trim();
    if (tail && tail.toLowerCase() !== club.toLowerCase()) return tail;
  }
  return '';
}

function layoutTokens(value) {
  return String(value || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3 && !['golf', 'club', 'course', 'country', 'canyon', 'hills'].includes(word));
}

function layoutNameScore(areaName, hint) {
  if (!hint || !areaName) return 0;
  const hintTokens = layoutTokens(hint);
  const areaTokens = layoutTokens(areaName);
  if (!hintTokens.length || !areaTokens.length) return 0;
  const overlap = hintTokens.some((word) => areaTokens.some((other) => other.includes(word) || word.includes(other)));
  return overlap ? -20000 : 100000;
}

function averagePoint(points) {
  const list = (points || []).filter(Boolean);
  if (!list.length) return null;
  return [
    list.reduce((sum, point) => sum + point[0], 0) / list.length,
    list.reduce((sum, point) => sum + point[1], 0) / list.length,
  ];
}

function golfAreas(elements) {
  const areas = [];
  for (const element of elements || []) {
    const tags = element?.tags || {};
    if (tags.leisure !== 'golf_course') continue;
    const rings = elementPolygons(element);
    if (!rings.length) continue;
    const memberKeys = new Set();
    for (const member of element.members || []) {
      if (member?.type && member.ref != null) memberKeys.add(`${member.type}/${member.ref}`);
    }
    areas.push({
      name: String(tags.name || tags.ref || ''),
      rings,
      centroid: pieceCentroid(rings),
      memberKeys,
    });
  }
  return areas;
}

function pieceInArea(piece, area) {
  if (piece?.key && area?.memberKeys?.has(piece.key)) return true;
  if (!piece?.centroid || !area?.rings?.length) return false;
  if (area.rings.some((ring) => pointInRing(piece.centroid, ring))) return true;
  return area.rings.some((ring) => {
    for (let index = 0; index < ring.length - 1; index += 1) {
      if (metersToSegment(piece.centroid, ring[index], ring[index + 1]) <= 35) return true;
    }
    return false;
  });
}

function yardageFit(pieces, holes) {
  let compared = 0;
  let error = 0;
  const lengths = new Map();
  const pars = new Map();
  for (const piece of pieces || []) {
    if (piece.kind !== 'hole' || !piece.number) continue;
    if (piece.lengthMeters) lengths.set(piece.number, piece.lengthMeters / YARDS_TO_METERS);
    if (piece.par) pars.set(piece.number, piece.par);
  }
  for (const hole of holes || []) {
    const number = Number(hole?.number);
    const yards = finite(hole?.yardage ?? hole?.yards);
    const osmYards = lengths.get(number);
    if (yards && osmYards) {
      compared += 1;
      error += Math.abs(osmYards - yards);
    }
    const par = finite(hole?.par);
    const osmPar = pars.get(number);
    if (par && osmPar && par !== osmPar) error += 40;
  }
  return { compared, error };
}

function scoreLayoutArea(area, members, course, coordinates) {
  let score = layoutNameScore(area?.name, layoutHintFrom(course));
  const centroid = area?.centroid || averagePoint((members || []).map((piece) => piece.centroid));
  const target = courseAnchorPoint(course, coordinates) || coordinates;
  if (centroid && target) score += metersBetween(centroid, target) * 0.12;
  const fit = yardageFit(members, course?.holes);
  if (fit.compared) score += (fit.error / fit.compared) * 12;
  else score += 800;
  return score;
}

function scopeOsmPieces(pieces, elements, course, coordinates) {
  const hint = layoutHintFrom(course);
  const areas = golfAreas(elements).filter((area) => pieces.some((piece) => pieceInArea(piece, area)));
  if (areas.length) {
    let best = null;
    let bestScore = Infinity;
    let bestPieces = [];
    for (const area of areas) {
      const members = pieces.filter((piece) => pieceInArea(piece, area));
      const score = scoreLayoutArea(area, members, course, coordinates);
      if (score < bestScore) {
        best = area;
        bestScore = score;
        bestPieces = members;
      }
    }
    if (best && layoutNameScore(best.name, hint) > 0) return { pieces: [], area: null };
    return { pieces: bestPieces, area: best };
  }
  return { pieces, area: null };
}

function bucketFromCluster(cluster) {
  const bucket = emptyShapeBucket();
  for (const piece of cluster.pieces) {
    if (piece.kind === 'hole' && piece.rings[0]) bucket.line = piece.rings[0];
    if (piece.kind === 'tee') bucket.tee.push(...piece.rings);
    if (piece.kind === 'fairway') bucket.fairway.push(...piece.rings);
    if (piece.kind === 'bunker') bucket.bunker.push(...piece.rings);
    if (piece.kind === 'green') bucket.green.push(...piece.rings);
    if (piece.kind === 'rough') bucket.rough.push(...piece.rings);
    if (piece.kind === 'hazard') bucket.hazard.push(...piece.rings);
  }
  return bucket;
}

function mergeOverpass(record, elements, coordinates, course) {
  const identity = course || record;
  let landscape = collectLandscape(elements, coordinates);
  const pieces = [];
  for (const element of elements || []) {
    if (element?.type !== 'way' && element?.type !== 'relation') continue;
    const tags = element.tags || {};
    const number = osmRef(tags);
    const kind = String(tags.golf || '');
    const shapeKind = kind === 'water_hazard' || kind === 'lateral_water_hazard' ? 'hazard' : kind;
    if (!number || !['hole', 'green', 'tee', 'fairway', 'bunker', 'rough', 'hazard'].includes(shapeKind)) continue;
    const rings = osmElementRings(element).filter((ring) => ring.length >= (shapeKind === 'hole' ? 2 : 4));
    if (!rings.length) continue;
    const centroid = pieceCentroid(rings) || (shapeKind === 'hole' ? rings[0][Math.floor(rings[0].length / 2)] : null);
    pieces.push({
      key: element.id == null ? '' : `${element.type}/${element.id}`,
      number,
      kind: shapeKind,
      rings,
      centroid,
      lengthMeters: shapeKind === 'hole' ? polylineMeters(rings[0]) : null,
      par: finite(tags.par),
    });
  }
  const scoped = scopeOsmPieces(pieces, elements, identity, coordinates);
  if (scoped.area?.rings?.length) {
    landscape = { ...landscape, courseBoundary: geometryFromRings(scoped.area.rings) };
  }
  const clusters = clusterOsmPieces(scoped.pieces);
  if (!clusters.length) return { ...(record || {}), ...landscape };
  const byNumber = new Map((record?.holes || []).map((hole) => [Number(hole.number), hole]));
  const wanted = (byNumber.size
    ? [...byNumber.keys()]
    : [...new Set(clusters.map((cluster) => cluster.number))].filter((number) => number >= 1 && number <= 18)
  ).sort((a, b) => a - b);
  const matched = [];
  for (const number of wanted) {
    const options = clusters.filter((cluster) => cluster.number === number);
    if (!options.length) continue;
    const hole = byNumber.get(number) || { number, par: null, yardage: null, handicap: null };
    const layoutCentroid = matched.length >= 2 ? averagePoint(matched) : null;
    const anchor = layoutCentroid || courseAnchorPoint(identity, coordinates);
    const distanceWeight = layoutCentroid ? 0.35 : 0.02;
    let best = options[0];
    let bestScore = Infinity;
    for (const option of options) {
      const score = scoreOsmCluster(option, hole, anchor, distanceWeight);
      if (score < bestScore) {
        best = option;
        bestScore = score;
      }
    }
    const limit = layoutCentroid ? 2800 : 6000;
    if (anchor && best.centroid && metersBetween(best.centroid, anchor) > limit) continue;
    const bucket = bucketFromCluster(best);
    const next = { ...hole, isSynthetic: false };
    if (!holeHasRealRing(hole)) {
      if (bucket.tee.length) next.tee = geometryFromRings(bucket.tee);
      if (bucket.fairway.length) next.fairway = geometryFromRings(bucket.fairway);
      if (bucket.bunker.length) next.bunkers = geometryFromRings(bucket.bunker);
      if (bucket.green.length) next.green = geometryFromRings(bucket.green);
      if (bucket.rough.length) next.rough = geometryFromRings(bucket.rough);
      if (bucket.hazard.length && !next.penalty_areas) next.penalty_areas = geometryFromRings(bucket.hazard);
    }
    if (!finite(next.yardage ?? next.yards) && best.lengthMeters) {
      next.yardage = Math.round(best.lengthMeters / YARDS_TO_METERS);
    }
    const greenCenter = pieceCentroid(bucket.green);
    let lineStart = bucket.line?.[0] || null;
    let lineEnd = bucket.line?.length ? bucket.line[bucket.line.length - 1] : null;
    if (lineStart && lineEnd && greenCenter && metersBetween(lineStart, greenCenter) + 8 < metersBetween(lineEnd, greenCenter)) {
      const swap = lineStart;
      lineStart = lineEnd;
      lineEnd = swap;
    }
    if (!asPair(next.teeCenter)) next.teeCenter = pieceCentroid(bucket.tee) || lineStart;
    if (!asPair(next.greenCenter)) next.greenCenter = greenCenter || lineEnd;
    if (best.centroid) matched.push(best.centroid);
    byNumber.set(number, next);
  }
  const holes = [...byNumber.values()].sort((a, b) => Number(a.number) - Number(b.number));
  const tee = asPair(holes.find((hole) => Number(hole.number) === 1)?.teeCenter);
  return {
    ...(record || {}),
    source: record?.source || 'openstreetmap',
    isSynthetic: false,
    lat: tee ? tee[1] : (record?.lat ?? coordinates?.[1] ?? null),
    lon: tee ? tee[0] : (record?.lon ?? coordinates?.[0] ?? null),
    holes,
    ...landscape,
  };
}

function holesLackGps(record) {
  const holes = Array.isArray(record?.holes) ? record.holes : [];
  const scored = holes.filter((hole) => finite(hole?.par) != null || finite(hole?.yardage ?? hole?.yards) != null);
  const pool = scored.length ? scored : holes;
  if (!pool.length) return true;
  const located = pool.filter((hole) => (
    (asPair(hole?.teeCenter) || pairFromPoint(hole?.tee))
    && (asPair(hole?.greenCenter) || pairFromPoint(hole?.green))
  ));
  return located.length < Math.min(9, pool.length);
}

function cacheIsUsable(cached, forceRefresh) {
  if (forceRefresh || !cached || cached.isSynthetic === true) return false;
  if (!Array.isArray(cached.holes) || !cached.holes.length) return false;
  if (cached.holes.some((hole) => hole?.isSynthetic === true)) return false;
  if (!Array.isArray(cached.tees)) return false;
  if (cached.coordOrder !== 'lnglat') return false;
  if (holesLackGps(cached) && !courseHasRealRings(cached)) return false;
  return cached.source === 'golf-intel' || cached.source === 'openstreetmap';
}

function scorecardRows(course) {
  if (Array.isArray(course?.holes) && course.holes.length) return course.holes;
  const tee = (Array.isArray(course?.tees) ? course.tees : []).find((item) => Array.isArray(item?.holes) && item.holes.length);
  return tee?.holes || [];
}

function seedScorecard(record, course) {
  const holes = Array.isArray(record?.holes) ? record.holes : [];
  const hasCard = holes.some((hole) => finite(hole?.par) != null || finite(hole?.yardage ?? hole?.yards) != null);
  if (hasCard || !course) return record;
  const rows = scorecardRows(course);
  if (!rows.length) return record;
  return {
    ...record,
    holes: rows.map((hole, index) => ({
      number: finite(hole?.number ?? hole?.holeNumber) ?? index + 1,
      par: finite(hole?.par),
      yardage: finite(hole?.yardage ?? hole?.yards),
      handicap: finite(hole?.handicap ?? hole?.hcp ?? hole?.strokeIndex),
      isSynthetic: false,
    })).filter((hole) => hole.number >= 1 && hole.number <= 18),
  };
}

function annotateGreenYardages(record) {
  if (!record || !Array.isArray(record.holes)) return record;
  const holes = record.holes.map((hole) => {
    const tee = asPair(hole?.teeCenter) || pairFromPoint(hole?.tee);
    const rings = ringsAsLngLat(hole?.green);
    const green = asPair(hole?.greenCenter) || firstCentroid(rings) || pairFromPoint(hole?.green);
    if (!tee || !green) return hole;
    const points = rings.flat().map(asPair).filter(Boolean);
    let front = null;
    let back = null;
    let center = green;
    if (points.length >= 3) {
      let minAlong = Infinity;
      let maxAlong = -Infinity;
      const lat = ((tee[1] + green[1]) * Math.PI) / 360;
      const axisX = (green[0] - tee[0]) * Math.cos(lat) * 111320;
      const axisY = (green[1] - tee[1]) * 110540;
      const axisLength = Math.hypot(axisX, axisY) || 1;
      for (const point of points) {
        const east = (point[0] - tee[0]) * Math.cos(lat) * 111320;
        const north = (point[1] - tee[1]) * 110540;
        const along = (east * axisX + north * axisY) / axisLength;
        if (along < minAlong) {
          minAlong = along;
          front = point;
        }
        if (along > maxAlong) {
          maxAlong = along;
          back = point;
        }
      }
      center = firstCentroid(rings) || green;
    }
    const yardsFromTee = (point) => {
      if (!point) return null;
      const yards = metersBetween(tee, point) / YARDS_TO_METERS;
      return Number.isFinite(yards) ? Math.round(yards) : null;
    };
    return {
      ...hole,
      teeCenter: tee,
      greenCenter: center,
      frontYards: yardsFromTee(front),
      centerYards: yardsFromTee(center),
      backYards: yardsFromTee(back),
    };
  });
  return { ...record, holes };
}

async function attachElevationDeltas(record, signal) {
  const holes = Array.isArray(record?.holes) ? record.holes : [];
  const pending = holes.filter((hole) => finite(hole?.elevationDeltaFt) == null && asPair(hole?.teeCenter) && asPair(hole?.greenCenter));
  if (!pending.length) return record;
  const latitudes = [];
  const longitudes = [];
  pending.forEach((hole) => {
    const tee = asPair(hole.teeCenter);
    const green = asPair(hole.greenCenter);
    latitudes.push(tee[1], green[1]);
    longitudes.push(tee[0], green[0]);
  });
  const response = await fetch(
    `https://api.open-meteo.com/v1/elevation?latitude=${latitudes.join(',')}&longitude=${longitudes.join(',')}`,
    { signal }
  );
  if (!response.ok) return record;
  const payload = await response.json();
  const values = Array.isArray(payload?.elevation) ? payload.elevation : [];
  const deltas = new Map();
  pending.forEach((hole, index) => {
    const teeMeters = values[index * 2];
    const greenMeters = values[index * 2 + 1];
    if (typeof teeMeters !== 'number' || typeof greenMeters !== 'number') return;
    deltas.set(Number(hole.number), Math.round((greenMeters - teeMeters) * 3.28084));
  });
  if (!deltas.size) return record;
  return {
    ...record,
    holes: holes.map((hole) => {
      const delta = deltas.get(Number(hole.number));
      return delta == null ? hole : { ...hole, elevationDeltaFt: delta };
    }),
  };
}

function textPlace(...values) {
  for (const value of values) {
    const next = String(value || '').trim();
    if (next && !/^location pending$/i.test(next)) return next;
  }
  return '';
}

function joinHouseStreet(house, road) {
  const number = textPlace(house);
  const street = textPlace(road);
  if (number && street && !street.toLowerCase().startsWith(number.toLowerCase())) return `${number} ${street}`;
  return street || number;
}

function streetLine(value) {
  const text = textPlace(value);
  if (!text) return '';
  return text.includes(',') ? text.split(',')[0].trim() : text;
}

function postalFromText(value) {
  const match = textPlace(value).match(/\b(\d{5}(?:-\d{4})?)\b/);
  return match ? match[1] : '';
}

function recordStreet(source) {
  if (!source || typeof source !== 'object') return { street: '', postal: '' };
  const tags = source.tags && typeof source.tags === 'object' ? source.tags : {};
  const address = source.address && typeof source.address === 'object' ? source.address : {};
  const location = source.location && typeof source.location === 'object' ? source.location : {};
  const addressText = typeof source.address === 'string'
    ? source.address
    : (typeof location.address === 'string' ? location.address : '');
  const street = joinHouseStreet(
    address.housenumber || address.house_number || address.houseNumber || tags['addr:housenumber'],
    address.street || address.streetAddress || address.road || address.address1 || address.line1 || address.addressLine1
      || source.street || source.streetAddress || location.street || location.streetAddress || tags['addr:street'] || tags['addr:full'],
  ) || streetLine(addressText);
  const postal = textPlace(
    source.postalCode, source.postal, source.zip, source.zipCode, source.postal_code, source.postcode,
    address.postalCode, address.postal_code, address.zip, address.zipCode, address.postcode,
    location.postalCode, location.zip, location.postal_code, location.postcode,
    tags['addr:postcode'], tags.postal_code,
    postalFromText(addressText),
  );
  return { street: streetLine(street), postal };
}

function usableStreet(street, city, state) {
  const road = textPlace(street);
  if (!road) return '';
  const lower = road.toLowerCase();
  const cityName = textPlace(city).toLowerCase();
  const stateName = textPlace(state).toLowerCase();
  const cityState = [cityName, stateName].filter(Boolean).join(', ');
  if (cityName && lower === cityName) return '';
  if (stateName && lower === stateName) return '';
  if (cityState && lower === cityState) return '';
  return road;
}

export function coursePlace(course) {
  const location = course?.location && typeof course.location === 'object' ? course.location : {};
  const address = course?.address && typeof course.address === 'object' ? course.address : {};
  const tags = course?.tags && typeof course.tags === 'object' ? course.tags : {};
  const found = recordStreet(course);
  const city = textPlace(course?.city, location.city, address.city, course?.town, course?.municipality, tags['addr:city'], tags['addr:town']);
  const state = textPlace(course?.state, location.state, address.state, course?.region, tags['addr:state']);
  return {
    city,
    state,
    street: usableStreet(textPlace(course?.streetAddress, found.street), city, state),
    postal: textPlace(found.postal),
  };
}

/** "36211 Champions Dr, Beaumont, CA 92223", or "City, State" when the street is unknown. */
export function formatCourseAddress(course) {
  if (!course || typeof course !== 'object') return '';
  const place = coursePlace(course);
  const cityName = place.city;
  const stateName = place.state;
  const cityState = cityName && stateName && cityName.toLowerCase().includes(stateName.toLowerCase())
    ? cityName
    : [cityName, stateName].filter(Boolean).join(', ');
  if (place.street) {
    const tail = [cityState, place.postal].filter(Boolean).join(' ');
    return tail ? `${place.street}, ${tail}` : place.street;
  }
  const explicit = textPlace(course.fullAddress);
  if (explicit && explicit.toLowerCase() !== cityState.toLowerCase() && /\d/.test(explicit)) return explicit;
  return cityState;
}

function writeAddress(course, place) {
  if (!course || !place) return course;
  if (place.city && !textPlace(course.city)) course.city = place.city;
  if (place.state && !textPlace(course.state)) course.state = place.state;
  const street = usableStreet(place.street, course.city || place.city, course.state || place.state);
  if (street && !textPlace(course.street, course.streetAddress)) {
    course.street = street;
    course.streetAddress = street;
  }
  if (place.postal && !textPlace(course.postalCode, course.postal, course.zip)) course.postalCode = place.postal;
  const full = formatCourseAddress(course);
  if (full) course.fullAddress = full;
  return course;
}

function addressFromOsmElements(elements) {
  const place = { street: '', city: '', state: '', postal: '' };
  for (const element of elements || []) {
    const tags = element?.tags;
    if (!tags || typeof tags !== 'object') continue;
    const street = joinHouseStreet(tags['addr:housenumber'], tags['addr:street']) || streetLine(tags['addr:full']);
    if (!place.street && street) place.street = street;
    if (!place.city) place.city = textPlace(tags['addr:city'], tags['addr:town']);
    if (!place.state) place.state = textPlace(tags['addr:state']);
    if (!place.postal) place.postal = textPlace(tags['addr:postcode'], tags.postal_code);
  }
  if (!place.street && !place.city && !place.state && !place.postal) return null;
  return place;
}

function contextItem(feature, prefix) {
  const context = Array.isArray(feature?.context) ? feature.context : [];
  return context.find((item) => String(item?.id || '').startsWith(`${prefix}.`)) || null;
}

function placeFromMapbox(payload) {
  let street = '';
  let city = '';
  let state = '';
  let postal = '';
  for (const feature of payload?.features || []) {
    const types = Array.isArray(feature?.place_type) ? feature.place_type : [];
    if (!street && types.includes('address')) street = joinHouseStreet(feature?.address, feature?.text);
    if (!city && types.includes('place')) city = textPlace(feature?.text);
    if (!city) city = textPlace(contextItem(feature, 'place')?.text);
    if (!state && types.includes('region')) {
      const short = String(feature?.properties?.short_code || '').replace(/^US-/i, '');
      state = textPlace(short, feature?.text);
    }
    if (!state) {
      const region = contextItem(feature, 'region');
      if (region) {
        const short = String(region.short_code || region?.properties?.short_code || '').replace(/^US-/i, '');
        state = textPlace(short, region.text);
      }
    }
    if (!postal) postal = textPlace(contextItem(feature, 'postcode')?.text);
  }
  if (!street && !city && !state && !postal) return null;
  return { street, city, state, postal, streetChecked: true };
}

const PLACE_CACHE_KEY = 'the-turn-place-cache';

function placeCacheKey(lng, lat) {
  return `${Number(lng).toFixed(3)},${Number(lat).toFixed(3)}`;
}

function readPlaceCache(lng, lat) {
  if (typeof localStorage === 'undefined') return null;
  try {
    const map = JSON.parse(localStorage.getItem(PLACE_CACHE_KEY) || '{}');
    const row = map?.[placeCacheKey(lng, lat)];
    if (!row || typeof row !== 'object') return null;
    const place = {
      street: textPlace(row.street),
      city: textPlace(row.city),
      state: textPlace(row.state),
      postal: textPlace(row.postal, row.postalCode),
      streetChecked: row.streetChecked === true || Boolean(textPlace(row.street)),
    };
    if (!place.street && !place.city && !place.state && !place.postal) return null;
    return place;
  } catch {
    return null;
  }
}

function writePlaceCache(lng, lat, place) {
  if (typeof localStorage === 'undefined' || (!place?.street && !place?.city && !place?.state && !place?.postal)) return;
  try {
    const map = JSON.parse(localStorage.getItem(PLACE_CACHE_KEY) || '{}');
    const entries = Object.entries(map).slice(-80);
    const next = Object.fromEntries(entries);
    next[placeCacheKey(lng, lat)] = {
      street: place.street || '',
      city: place.city || '',
      state: place.state || '',
      postal: place.postal || '',
      streetChecked: true,
    };
    localStorage.setItem(PLACE_CACHE_KEY, JSON.stringify(next));
  } catch {
    // The course object still carries the address for this render.
  }
}

function courseLngLat(course) {
  if (Array.isArray(course?.coordinates) && course.coordinates.length >= 2) {
    const pair = toLngLat(course.coordinates[0], course.coordinates[1]);
    if (pair) return pair;
  }
  const lat = finite(course?.lat ?? course?.latitude);
  const lon = finite(course?.lon ?? course?.lng ?? course?.longitude);
  if (lat == null || lon == null) return null;
  return toLngLat(lon, lat);
}

async function reverseGeocodePlace(lng, lat) {
  const remembered = readPlaceCache(lng, lat);
  const token = String(import.meta.env.VITE_MAPBOX_TOKEN || '').trim();
  if (!token) return remembered;
  if (remembered?.street || remembered?.streetChecked) return remembered;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?types=address,place&limit=5&access_token=${encodeURIComponent(token)}`;
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return remembered;
    const payload = await response.json();
    const place = placeFromMapbox(payload);
    if (!place) return remembered;
    writePlaceCache(lng, lat, place);
    return place;
  } catch {
    return remembered;
  } finally {
    clearTimeout(timer);
  }
}

async function fillCoursePlaces(courses) {
  await Promise.all((courses || []).map(async (course) => {
    if (!course || typeof course !== 'object') return;
    try {
      writeAddress(course, coursePlace(course));
      if (textPlace(course.street, course.streetAddress)) return;
      const pair = courseLngLat(course);
      if (!pair) return;
      const resolved = await reverseGeocodePlace(pair[0], pair[1]);
      if (resolved) writeAddress(course, resolved);
    } catch {
      // Leave this course blank. Other results still render.
    }
  }));
  return courses;
}

export async function attachCourseAddresses(courses) {
  try {
    return await fillCoursePlaces(courses);
  } catch {
    return courses;
  }
}

function combinedCourseTitle(clubName, courseName) {
  const club = String(clubName || '').trim();
  const course = String(courseName || '').trim();
  if (!course || !club) return club || course;
  if (club.toLowerCase() === course.toLowerCase()) return club;
  if (course.toLowerCase().startsWith(club.toLowerCase())) return course;
  return `${club} — ${course}`;
}

function normalizeIdentity(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function courseSearchKey(course) {
  const display = String(course?.name || '').trim();
  const pieces = display.split(/\s+[—–]\s+/);
  const club = String(course?.clubName || course?.facilityName || (pieces.length > 1 ? pieces[0] : display)).trim();
  let layout = String(course?.courseName || '').trim();
  if (!layout) {
    const named = String(course?.layoutName || '').trim();
    const namedKey = named.toLowerCase();
    if (named && namedKey !== club.toLowerCase() && namedKey !== display.toLowerCase()) layout = named;
    else if (pieces.length > 1) layout = pieces.slice(1).join(' ');
  }
  return `${normalizeIdentity(club)}::${normalizeIdentity(layout)}`;
}

function geoPair(row) {
  const coords = row?.coordinates;
  if (Array.isArray(coords) && coords.length >= 2 && !Array.isArray(coords[0])) {
    const pair = toLngLat(coords[0], coords[1]);
    if (pair) return pair;
  }
  const lat = finite(row?.lat ?? row?.latitude);
  const lon = finite(row?.lon ?? row?.lng ?? row?.longitude);
  if (lat != null && lon != null) return [lon, lat];
  return null;
}

function nestedLayouts(row) {
  const found = [];
  for (const key of ['courses', 'Courses', 'layouts', 'Layouts', 'courseList']) {
    if (!Array.isArray(row?.[key])) continue;
    for (const item of row[key]) {
      if (item && typeof item === 'object') found.push(item);
    }
  }
  return found;
}

function flattenGolfIntelRows(rows) {
  const flat = [];
  for (const row of rows || []) {
    const subs = nestedLayouts(row);
    if (subs.length > 1) {
      const clubName = String(row.club_name || row.clubName || row.facilityName || row.name || '').trim();
      const clubId = String(row.id || row.publicId || row.publicID || '').trim();
      for (const sub of subs) {
        const courseName = String(sub.course_name || sub.courseName || sub.name || '').trim();
        const subKey = sub.id || sub.course_name || sub.courseName || courseName;
        const id = `${clubId}_${subKey}`;
        const coordinates = geoPair(sub) || geoPair(row);
        flat.push({
          ...row,
          ...sub,
          courses: undefined,
          Courses: undefined,
          layouts: undefined,
          Layouts: undefined,
          courseList: undefined,
          id,
          publicId: String(sub.publicId || row.publicId || row.publicID || clubId).trim(),
          courseId: id,
          course_id: id,
          clubName,
          courseName,
          layoutName: courseName,
          facilityName: clubName,
          name: combinedCourseTitle(clubName, courseName) || clubName || courseName,
          multiCourse: true,
          layoutCount: subs.length,
          city: sub.city || row.city || '',
          state: sub.state || row.state || '',
          country: sub.country || row.country || '',
          street: sub.street || sub.streetAddress || row.street || row.streetAddress || '',
          streetAddress: sub.streetAddress || sub.street || row.streetAddress || row.street || '',
          postalCode: sub.postalCode || sub.postal || sub.zip || sub.postal_code || row.postalCode || row.postal || row.zip || row.postal_code || '',
          fullAddress: sub.fullAddress || row.fullAddress || '',
          tees: sub.tees,
          holes: sub.holes,
          par: sub.par ?? sub.totalPar ?? null,
          rating: sub.rating ?? sub.courseRating ?? sub.course_rating ?? null,
          slope: sub.slope ?? sub.slopeRating ?? sub.slope_rating ?? null,
          coordinates: coordinates || undefined,
          lat: coordinates ? coordinates[1] : (sub.lat ?? row.lat),
          lon: coordinates ? coordinates[0] : (sub.lon ?? sub.lng ?? row.lon ?? row.lng),
        });
      }
      continue;
    }
    flat.push(row);
  }
  return flat;
}

function dedupeSearchHits(courses) {
  const rows = [];
  const seen = new Set();
  for (const course of courses || []) {
    if (!course?.name) continue;
    const key = courseSearchKey(course);
    if (!key || key === '::' || seen.has(key)) continue;
    seen.add(key);
    rows.push(course);
  }
  return rows;
}

function catalogCourse(row) {
  const publicId = String(row?.publicId || '').trim();
  const clubName = String(row?.clubName || row?.facilityName || row?.club_name || '').trim();
  const courseName = String(row?.courseName || row?.course_name || '').trim();
  const incoming = String(row?.name || '').trim();
  const name = incoming || combinedCourseTitle(clubName, courseName);
  if (!publicId || !name) return null;
  const place = coursePlace(row);
  const coordinates = geoPair(row);
  const lat = coordinates ? coordinates[1] : finite(row.lat);
  const lon = coordinates ? coordinates[0] : finite(row.lon ?? row.lng);
  const courseId = String(row?.id || row?.courseId || row?.course_id || publicId).trim();
  const layoutCount = Number(row?.layoutCount);
  const multiCourse = row?.multiCourse === true || (Number.isFinite(layoutCount) && layoutCount >= 2);
  const layoutName = courseName;
  const needsTitle = layoutName
    && clubName
    && layoutName.toLowerCase() !== clubName.toLowerCase()
    && !name.toLowerCase().includes(layoutName.toLowerCase());
  return {
    id: courseId.startsWith('gi-') ? courseId : (String(row?.id || '').includes('_') ? courseId : `gi-${courseId}`),
    publicId,
    course_id: courseId,
    golf_intel_id: publicId,
    clubName: clubName || undefined,
    courseName: courseName || undefined,
    facilityName: clubName || undefined,
    layoutName,
    name: needsTitle ? `${name} — ${layoutName}` : name,
    multiCourse: multiCourse || undefined,
    layoutCount: multiCourse && Number.isFinite(layoutCount) ? layoutCount : undefined,
    tees: Array.isArray(row?.tees) ? row.tees : undefined,
    holes: Array.isArray(row?.holes) ? row.holes : undefined,
    par: finite(row?.par) ?? undefined,
    rating: finite(row?.rating) ?? undefined,
    slope: finite(row?.slope) ?? undefined,
    city: place.city,
    state: place.state,
    street: place.street || undefined,
    streetAddress: place.street || undefined,
    postalCode: place.postal || undefined,
    fullAddress: formatCourseAddress({
      city: place.city,
      state: place.state,
      street: place.street,
      streetAddress: place.street,
      postalCode: place.postal,
      fullAddress: row.fullAddress,
    }) || undefined,
    country: row.country || '',
    lat: lat ?? undefined,
    lon: lon ?? undefined,
    coordinates: coordinates || (lat != null && lon != null ? [lon, lat] : undefined),
    distanceMiles: finite(row.distanceMiles) ?? undefined,
    distanceKm: finite(row.distanceKm) ?? undefined,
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
    const rows = flattenGolfIntelRows(Array.isArray(data?.courses) ? data.courses : []);
    return dedupeSearchHits(await fillCoursePlaces(rows.map(catalogCourse).filter(Boolean)));
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    const fallback = await searchCoursesByName(trimmed, { signal });
    return dedupeSearchHits(await fillCoursePlaces(Array.isArray(fallback) ? fallback : []));
  }
}

const NAMED_TEES = [
  { id: 'tips', name: 'Tips', color: 'black', mult: 1.06 },
  { id: 'blue', name: 'Blue', color: 'blue', mult: 1 },
  { id: 'white', name: 'White', color: 'white', mult: 0.93 },
  { id: 'gold', name: 'Gold', color: 'gold', mult: 0.88 },
  { id: 'forward', name: 'Forward', color: 'green', mult: 0.84 },
];

function positiveStat(value) {
  const number = finite(value);
  return number != null && number > 0 ? number : null;
}

function sumPositive(holes, read) {
  if (!Array.isArray(holes)) return null;
  let sum = 0;
  let any = false;
  for (const hole of holes) {
    const value = positiveStat(read(hole));
    if (value == null) continue;
    sum += value;
    any = true;
  }
  return any ? sum : null;
}

function namedTeeKey(tee) {
  const raw = `${tee?.id || ''} ${tee?.name || ''} ${tee?.label || ''} ${tee?.color || ''}`.toLowerCase();
  if (/\b(tips|championship)\b/.test(raw) || raw.includes('black')) return 'tips';
  if (raw.includes('blue')) return 'blue';
  if (raw.includes('white')) return 'white';
  if (raw.includes('gold') || raw.includes('yellow')) return 'gold';
  if (raw.includes('forward') || /\bred\b/.test(raw)) return 'forward';
  return '';
}

function readTeeYardage(tee) {
  return positiveStat(tee?.total_yards ?? tee?.totalYards ?? tee?.yardage ?? tee?.yards ?? tee?.length)
    ?? sumPositive(tee?.holes, (hole) => hole?.yardage ?? hole?.yards ?? hole?.length);
}

function readTeeSlope(tee) {
  const men = tee?.men && typeof tee.men === 'object' ? tee.men : null;
  const women = tee?.women && typeof tee.women === 'object' ? tee.women : null;
  const slope = positiveStat(
    tee?.slope_rating ?? tee?.slopeRating ?? tee?.slope
    ?? tee?.mens_slope ?? men?.slope_rating ?? men?.slopeRating ?? men?.slope
    ?? tee?.womens_slope ?? women?.slope_rating ?? women?.slopeRating ?? women?.slope
  );
  return slope == null ? null : Math.round(slope);
}

function readTeeRating(tee) {
  const men = tee?.men && typeof tee.men === 'object' ? tee.men : null;
  const women = tee?.women && typeof tee.women === 'object' ? tee.women : null;
  const rating = positiveStat(
    tee?.course_rating ?? tee?.courseRating ?? tee?.rating
    ?? tee?.mens_rating ?? men?.course_rating ?? men?.courseRating ?? men?.rating
    ?? tee?.womens_rating ?? women?.course_rating ?? women?.courseRating ?? women?.rating
  );
  return rating == null ? null : Math.round(rating * 10) / 10;
}

function readTeePar(tee, holes) {
  const par = positiveStat(tee?.par_total ?? tee?.parTotal ?? tee?.par)
    ?? sumPositive(tee?.holes, (hole) => hole?.par)
    ?? sumPositive(holes, (hole) => hole?.par);
  return par == null ? null : Math.round(par);
}

function cardHoles(rows) {
  return (Array.isArray(rows) ? rows : []).map((hole, index) => ({
    number: positiveStat(hole?.number ?? hole?.holeNumber) || index + 1,
    par: positiveStat(hole?.par),
    yardage: positiveStat(hole?.yardage ?? hole?.yards ?? hole?.length ?? hole?.centerYards),
    handicap: positiveStat(hole?.handicap ?? hole?.hcp ?? hole?.strokeIndex),
  })).filter((hole) => hole.number >= 1 && hole.number <= 18);
}

function baselineCard(tees, holes) {
  const published = (Array.isArray(tees) ? tees : []).filter((tee) => readTeeYardage(tee));
  const blue = published.find((tee) => namedTeeKey(tee) === 'blue');
  const named = published.find((tee) => namedTeeKey(tee));
  const source = blue || (holes && sumPositive(holes, (hole) => hole?.yardage ?? hole?.yards ?? hole?.centerYards) ? { holes } : null) || named || published[0] || null;
  const rows = cardHoles(source?.holes?.length ? source.holes : holes);
  const key = namedTeeKey(source);
  const spec = NAMED_TEES.find((item) => item.id === key);
  const mult = blue || !spec ? 1 : spec.mult;
  return { holes: rows, mult: mult || 1 };
}

function scaleCard(rows, factor) {
  return (rows || []).map((hole) => ({
    number: hole.number,
    ...(hole.par ? { par: hole.par } : {}),
    ...(hole.yardage ? { yardage: Math.max(1, Math.round(hole.yardage * factor)) } : {}),
    ...(hole.handicap ? { handicap: hole.handicap } : {}),
  }));
}

function deriveRating(yards, par, anchor) {
  if (!(yards > 0)) return null;
  if (anchor?.rating && anchor?.yardage) {
    return Math.round((anchor.rating + (yards - anchor.yardage) / 220) * 10) / 10;
  }
  const parValue = par || 72;
  const standard = parValue * (6400 / 72);
  return Math.round((parValue + (yards - standard) / 220) * 10) / 10;
}

function deriveSlope(yards, par, anchor) {
  if (!(yards > 0)) return null;
  if (anchor?.slope && anchor?.yardage) {
    return Math.round(Math.min(155, Math.max(55, anchor.slope * (yards / anchor.yardage))));
  }
  const parValue = par || 72;
  const standard = parValue * (6500 / 72);
  return Math.round(Math.min(155, Math.max(55, 113 * (yards / standard))));
}

/** Yardage, rating, slope, and par for each tee. Named boxes are scaled from the scorecard or hole lengths. */
export function normalizeCourseTees(tees, holes) {
  const incoming = Array.isArray(tees) ? tees.filter(Boolean) : [];
  const base = baselineCard(incoming, holes);
  const blueHoles = scaleCard(base.holes, base.mult ? 1 / base.mult : 1);
  const blueYards = sumPositive(blueHoles, (hole) => hole.yardage);
  const par = readTeePar(incoming.find((tee) => readTeePar(tee, holes)) || {}, holes) ?? (sumPositive(blueHoles, (hole) => hole.par) ? Math.round(sumPositive(blueHoles, (hole) => hole.par)) : null);
  let anchor = null;
  for (const tee of incoming) {
    const rating = readTeeRating(tee);
    const slope = readTeeSlope(tee);
    const yardage = readTeeYardage(tee) ?? blueYards;
    if ((rating || slope) && yardage && !anchor) anchor = { rating, slope, yardage };
    else if (anchor && rating && !anchor.rating) anchor = { ...anchor, rating };
    else if (anchor && slope && !anchor.slope) anchor = { ...anchor, slope };
  }
  const finish = (tee, mult) => {
    const key = namedTeeKey(tee);
    const spec = NAMED_TEES.find((item) => item.id === key);
    const scale = spec?.mult || mult || 1;
    const own = cardHoles(tee?.holes);
    const scaled = scaleCard(blueHoles, scale);
    const holeRows = (own.length ? own : scaled).map((hole) => {
      const fill = scaled.find((item) => item.number === hole.number);
      return {
        ...hole,
        par: hole.par || fill?.par || null,
        yardage: hole.yardage || fill?.yardage || null,
      };
    }).filter((hole) => hole.number);
    const yardage = readTeeYardage({ ...tee, holes: holeRows }) ?? (blueYards ? Math.round(blueYards * scale) : null);
    const rating = readTeeRating(tee) ?? (yardage ? deriveRating(yardage, par, anchor) : null);
    const slope = readTeeSlope(tee) ?? (yardage ? deriveSlope(yardage, par, anchor) : null);
    const id = String(tee?.id || spec?.id || key || tee?.name || 'tee');
    return {
      id,
      name: tee?.name || tee?.label || spec?.name || id,
      label: tee?.label || tee?.name || spec?.name || id,
      color: tee?.color || spec?.color || key || '',
      yardage: yardage || null,
      totalYards: yardage || null,
      rating,
      slope,
      par,
      holes: holeRows,
      ...(tee?.mult ? { mult: tee.mult } : spec ? { mult: spec.mult } : {}),
      ...(tee?.y ? { y: tee.y } : {}),
    };
  };
  const hasLengths = Boolean(blueYards || par);
  if (!incoming.length) {
    if (!hasLengths) return [];
    return NAMED_TEES.map((tee) => finish(tee, tee.mult));
  }
  return incoming.map((tee) => finish(tee, namedTeeKey(tee) ? (NAMED_TEES.find((item) => item.id === namedTeeKey(tee))?.mult || 1) : 1));
}

export function preferredTeeId(tees) {
  const list = Array.isArray(tees) ? tees : [];
  const blue = list.find((tee) => tee?.id === 'blue' || /blue/i.test(tee?.name || tee?.label || ''));
  if (blue?.id) return String(blue.id);
  const white = list.find((tee) => tee?.id === 'white' || /white/i.test(tee?.name || tee?.label || ''));
  return String((white || list[0])?.id || '');
}

function featureRings(value) {
  return ringsAsLngLat(value).filter((ring) => ring.length >= 4).map(closePairRing);
}

function bufferRingMeters(ring, meters) {
  const center = centroidOfRing(ring);
  if (!center) return null;
  const next = ring.map((point) => {
    const dist = metersBetween(center, point);
    if (!Number.isFinite(dist) || dist < 0.25) return [point[0], point[1]];
    const scale = (dist + meters) / dist;
    return [center[0] + (point[0] - center[0]) * scale, center[1] + (point[1] - center[1]) * scale];
  });
  return closePairRing(next);
}

function corridorRingMeters(start, end, halfMeters) {
  const a = asPair(start);
  const b = asPair(end);
  if (!a || !b || metersBetween(a, b) < 8) return null;
  const lat = ((a[1] + b[1]) * Math.PI) / 360;
  const mx = Math.cos(lat) * 111320;
  const my = 110540;
  const dx = (b[0] - a[0]) * mx;
  const dy = (b[1] - a[1]) * my;
  const len = Math.hypot(dx, dy) || 1;
  const ox = ((-dy / len) * halfMeters) / mx;
  const oy = ((dx / len) * halfMeters) / my;
  return [
    [a[0] + ox, a[1] + oy],
    [b[0] + ox, b[1] + oy],
    [b[0] - ox, b[1] - oy],
    [a[0] - ox, a[1] - oy],
    [a[0] + ox, a[1] + oy],
  ];
}

function polygonFeature(featureType, rings, properties) {
  const closed = (rings || []).filter((ring) => Array.isArray(ring) && ring.length >= 4);
  if (!closed.length) return null;
  return {
    type: 'Feature',
    properties: { featureType, kind: featureType === 'hazard' ? 'water' : featureType, isSynthetic: false, ...properties },
    geometry: closed.length === 1
      ? { type: 'Polygon', coordinates: [closed[0]] }
      : { type: 'MultiPolygon', coordinates: closed.map((ring) => [ring]) },
  };
}

function lineFeatures(value, properties) {
  const features = [];
  const pushLine = (line) => {
    if (!Array.isArray(line) || line.length < 2 || !Array.isArray(line[0])) return;
    features.push({
      type: 'Feature',
      properties: { featureType: 'cartpath', kind: 'cartpath', isSynthetic: false, ...properties },
      geometry: { type: 'LineString', coordinates: line },
    });
  };
  if (!value) return features;
  if (value.type === 'FeatureCollection') {
    for (const feature of value.features || []) {
      if (feature?.geometry?.type === 'LineString') pushLine(feature.geometry.coordinates);
      if (feature?.geometry?.type === 'MultiLineString') {
        for (const line of feature.geometry.coordinates || []) pushLine(line);
      }
    }
    return features;
  }
  if (value.type === 'LineString') pushLine(value.coordinates);
  if (value.type === 'MultiLineString') {
    for (const line of value.coordinates || []) pushLine(line);
  }
  return features;
}

/**
 * GeoJSON hole layers. Synthetic tee-to-green corridors are marked and are not written to course storage.
 * Green fringe is a 2.5 m collar around each real green.
 */
export function courseFeatureCollection(record, holeNumber) {
  const features = [];
  const wanted = Number(holeNumber);
  const holes = (Array.isArray(record?.holes) ? record.holes : []).filter((hole) => (
    !Number.isFinite(wanted) || Number(hole?.number) === wanted
  ));
  const pushPoly = (featureType, rings, extra) => {
    const feature = polygonFeature(featureType, rings, extra);
    if (feature) features.push(feature);
  };
  for (const hole of holes) {
    const number = Number(hole?.number);
    const greens = [
      ...featureRings(hole?.green),
      ...featureRings(hole?.greenGeo),
      ...featureRings(hole?.greenRings),
    ];
    const fairways = [...featureRings(hole?.fairway), ...featureRings(hole?.fairwayGeo)];
    const roughs = [...featureRings(hole?.rough), ...featureRings(hole?.roughPolygons)];
    const bunkers = [...featureRings(hole?.bunkers), ...featureRings(hole?.bunkersGeo)];
    const hazards = [
      ...featureRings(hole?.penalty_areas),
      ...featureRings(hole?.hazards),
      ...featureRings(hole?.water),
    ];
    pushPoly('rough', roughs, { holeNumber: number });
    pushPoly('fairway', fairways, { holeNumber: number });
    pushPoly('hazard', hazards, { holeNumber: number });
    pushPoly('bunker', bunkers, { holeNumber: number });
    const fringe = greens.map((ring) => bufferRingMeters(ring, 2.5)).filter(Boolean);
    pushPoly('fringe', fringe, { holeNumber: number });
    pushPoly('green', greens, { holeNumber: number });
    features.push(...lineFeatures(hole?.cartPaths, { holeNumber: number }));
    const tee = asPair(hole?.teeCenter) || pairFromPoint(hole?.tee);
    const green = asPair(hole?.greenCenter) || pairFromPoint(hole?.green);
    if (tee && green && !fairways.length && !roughs.length) {
      const roughRing = corridorRingMeters(tee, green, 32);
      const fairwayRing = corridorRingMeters(tee, green, 16);
      if (roughRing) {
        features.push({
          type: 'Feature',
          properties: { featureType: 'rough', kind: 'rough', holeNumber: number, isSynthetic: true },
          geometry: { type: 'Polygon', coordinates: [roughRing] },
        });
      }
      if (fairwayRing) {
        features.push({
          type: 'Feature',
          properties: { featureType: 'fairway', kind: 'fairway', holeNumber: number, isSynthetic: true },
          geometry: { type: 'Polygon', coordinates: [fairwayRing] },
        });
      }
    }
  }
  pushPoly('rough', featureRings(record?.roughPolygons), { holeNumber: null });
  pushPoly('hazard', featureRings(record?.waterPolygons), { holeNumber: null });
  pushPoly('bunker', featureRings(record?.sandPolygons), { holeNumber: null });
  features.push(...lineFeatures(record?.cartPaths, { holeNumber: null }));
  return { type: 'FeatureCollection', features };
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
  let savedLandscape = null;
  if (!forceRefresh) {
    savedLandscape = readLandscape(anchored);
    const cached = await readStoredGeometry(anchored);
    if (cacheIsUsable(cached, false)) {
      normalized = normalizeHydrated({
        ...cached,
        ...(savedLandscape || {}),
        holes: cached.holes.map(normalizeHole),
      });
    }
  }
  if (!normalized && target.publicId) {
    if (signal?.aborted) throw abortError();
    const data = await invokeProxy({
      action: 'hydrate',
      publicId: target.publicId,
      golf_intel_id: target.golf_intel_id,
      course_id: target.course_id,
      layoutName: course?.layoutName || course?.courseName || course?.name || '',
      courseName: course?.courseName || course?.name || '',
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
  normalized = seedScorecard(normalized, course);
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  let fetchedOsm = false;
  if (target.coordinates && online && (holesLackGps(normalized) || !courseHasRealRings(normalized))) {
    try {
      const elements = await fetchOverpassElements(target.coordinates, signal);
      normalized = normalizeHydrated(mergeOverpass(normalized, elements, target.coordinates, course));
      const osmPlace = addressFromOsmElements(elements);
      if (osmPlace) writeAddress(normalized, osmPlace);
      fetchedOsm = true;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
    }
  }
  if (!fetchedOsm && !savedLandscape && target.coordinates && online) {
    try {
      const elements = await fetchOverpassElements(target.coordinates, signal);
      normalized = { ...normalized, ...collectLandscape(elements, target.coordinates) };
      const osmPlace = addressFromOsmElements(elements);
      if (osmPlace) writeAddress(normalized, osmPlace);
      fetchedOsm = true;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
    }
  } else if (!fetchedOsm && savedLandscape) {
    normalized = { ...normalized, ...savedLandscape };
  }
  normalized = annotateGreenYardages(normalized);
  normalized = {
    ...normalized,
    tees: normalizeCourseTees(normalized?.tees, normalized?.holes),
  };
  if (online) {
    try {
      normalized = await attachElevationDeltas(normalized, signal);
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
    }
  }
  if (fetchedOsm) {
    rememberLandscape(anchored, {
      cartPaths: normalized?.cartPaths,
      courseBoundary: normalized?.courseBoundary,
      roughPolygons: normalized?.roughPolygons,
      woodsPolygons: normalized?.woodsPolygons,
      waterPolygons: normalized?.waterPolygons,
      sandPolygons: normalized?.sandPolygons,
      isSynthetic: false,
    });
  }
  const view = {
    ...normalized,
    isSynthetic: normalized?.isSynthetic === true,
  };
  const finished = view.isSynthetic
    ? withCenters(view, view)
    : withCenters(await rememberHydratedGeometry({
      ...anchored,
      city: view.city || anchored.city,
      state: view.state || anchored.state,
      lat: view.lat ?? anchored.lat,
      lon: view.lon ?? anchored.lon,
    }, view), view);
  try {
    await fillCoursePlaces([finished]);
  } catch {
    // Street stays blank. City and state still show.
  }
  return finished;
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
