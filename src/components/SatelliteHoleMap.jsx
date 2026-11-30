import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as mapboxglNamespace from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { supabase } from '../lib/supabase';
import { useUnits } from '../utils/distanceUnits';
import { useAuth } from '../context/AuthContext';
import { hasProAccess } from '../utils/entitlements';
import { courseFeatureCollection, fetchGreenSlope, ringsAsLngLat } from '../utils/courseGeometryService';

const mapboxgl = mapboxglNamespace.default?.Map ? mapboxglNamespace.default : mapboxglNamespace;

/**
 * Mapbox satellite-streets-v12 only when VITE_MAPBOX_TOKEN is set.
 * The style URL carries access_token. transformRequest appends it to
 * mapbox:// and api.mapbox.com requests. The token is never logged.
 * Hole polygons come from the geometry prop (Golf Intelligence). Mapbox
 * satellite-streets-v12 is the base. ESRI World Imagery replaces it only when
 * the token is missing or a style/tile request returns 401 or 403.
 */
const MAPBOX_STYLE = 'https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12';
const ESRI_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const MAPBOX_RTL_PLUGIN = 'https://api.mapbox.com/mapbox-gl-js/plugins/mapbox-gl-rtl-text/v0.3.0/mapbox-gl-rtl-text.js';

const DB_NAME = 'the-turn-course-cache';
const STORE_NAME = 'courses';
const MAP_FALLBACK = { lat: 39.5, lon: -98.5 };
const HOLE_FIT_PADDING = { top: 176, bottom: 196, left: 28, right: 132 };

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN || '';

function mapboxStyleUrl(token) {
  return `${MAPBOX_STYLE}?access_token=${token}`;
}

function esriImageryStyle() {
  return {
    version: 8,
    sources: {
      'esri-world-imagery': {
        type: 'raster',
        tiles: [ESRI_IMAGERY],
        tileSize: 256,
        attribution: 'Tiles © Esri',
      },
    },
    layers: [{ id: 'esri-world-imagery', type: 'raster', source: 'esri-world-imagery' }],
  };
}

function mapboxAuthFailure(event) {
  const error = event?.error || event || {};
  const status = Number(error.status ?? error.statusCode);
  if (status === 401 || status === 403) return true;
  const message = String(error.message || '');
  if (/\b(401|403)\b/.test(message)) return true;
  return /unauthorized|forbidden|invalid token|not authorized|restricted/i.test(message);
}

/** Official Mapbox RTL plugin, lazy. A second call throws; never block map startup. */
function installMapboxRtlPlugin() {
  if (typeof mapboxgl.setRTLTextPlugin !== 'function') return;
  try {
    const pending = mapboxgl.setRTLTextPlugin(MAPBOX_RTL_PLUGIN, true);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch {
    // Ignore a second-call error. Plugin failure must not block the map.
  }
}

function withToken(url, token) {
  if (!token || url.includes('access_token=')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}access_token=${token}`;
}

/** Rewrite mapbox:// resources so MapLibre can request them. Do not log the result. */
function rewriteMapboxUrl(url, token) {
  if (!url || !token) return url;
  if (url.startsWith('mapbox://styles/')) {
    return withToken(`https://api.mapbox.com/styles/v1/${url.slice('mapbox://styles/'.length)}`, token);
  }
  if (url.startsWith('mapbox://sprites/')) {
    const rest = url.slice('mapbox://sprites/'.length);
    const match = rest.match(/^(.*?)(@2x)?(\.(?:json|png|webp))?$/);
    const path = match?.[1] || rest;
    const retina = match?.[2] || '';
    const ext = match?.[3] || '';
    const base = path.endsWith('/sprite') ? path : `${path}/sprite`;
    return withToken(`https://api.mapbox.com/styles/v1/${base}${retina}${ext}`, token);
  }
  if (url.startsWith('mapbox://fonts/')) {
    return withToken(`https://api.mapbox.com/fonts/v1/${url.slice('mapbox://fonts/'.length)}`, token);
  }
  if (url.startsWith('mapbox://')) {
    let rest = url.slice('mapbox://'.length);
    if (!/\.json(?:$|\?)/.test(rest)) rest += '.json';
    return withToken(`https://api.mapbox.com/v4/${rest}`, token);
  }
  if (url.includes('api.mapbox.com')) return withToken(url, token);
  return url;
}

function applyBasemapMode(map, schematic, restore) {
  const layers = map.getStyle()?.layers;
  if (!layers) return;
  for (const layer of layers) {
    if (!layer?.id || layer.id.startsWith('hole-')) continue;
    if (layer.type === 'raster') {
      map.setPaintProperty(layer.id, 'raster-opacity', schematic ? 0 : 1);
    } else if (layer.type === 'background') {
      if (!restore.has(layer.id)) {
        restore.set(layer.id, map.getPaintProperty(layer.id, 'background-color') ?? '#0B0D0C');
      }
      map.setPaintProperty(layer.id, 'background-color', schematic ? '#102018' : restore.get(layer.id));
    }
  }
}

function safeResize(map) {
  if (!map) return;
  try {
    map.resize();
  } catch {
    // resize can race map.remove() during unmount.
  }
}

function validPoint(point) {
  const lat = Number(point?.lat);
  const lon = Number(point?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

function resolveCenter(center, hole, lat, lon) {
  return (
    validPoint(hole) ||
    validPoint(center) ||
    validPoint({ lat, lon }) ||
    MAP_FALLBACK
  );
}

function isNullIsland(lat, lon) {
  return Math.abs(Number(lat)) < 1e-7 && Math.abs(Number(lon)) < 1e-7;
}

function openingCenter(courseCenter, geometry, anchorPoint) {
  const course = validPoint(courseCenter);
  if (course && !isNullIsland(course.lat, course.lon)) return [course.lon, course.lat];
  const holes = Array.isArray(geometry?.holes) ? geometry.holes : [];
  const hole1 = holes.find((hole) => Number(hole.number) === 1) || holes[0];
  const tee = finiteLngLat(hole1?.teeCenter) || finiteLngLat(hole1?.tee);
  if (tee && !isNullIsland(tee[1], tee[0])) return tee;
  const anchor = validPoint(anchorPoint);
  if (!anchor || isNullIsland(anchor.lat, anchor.lon)) return null;
  if (anchor.lat === MAP_FALLBACK.lat && anchor.lon === MAP_FALLBACK.lon) return null;
  return [anchor.lon, anchor.lat];
}

function mapStatusText(error) {
  const raw = String(error?.message || error || 'Map could not load');
  return raw
    .replace(/pk\.[A-Za-z0-9._-]+/g, '')
    .replace(/sk\.[A-Za-z0-9._-]+/g, '')
    .replace(/access_token=[^&\s]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180) || 'Map could not load';
}

function pointKey(point) {
  if (!point) return '';
  return `${Number(point.lat).toFixed(5)},${Number(point.lon).toFixed(5)}`;
}

function courseCacheKey(courseName, lat, lon) {
  const cellLat = (Math.round(lat * 100) / 100).toFixed(2);
  const cellLon = (Math.round(lon * 100) / 100).toFixed(2);
  const name = String(courseName || 'course').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${name}|${cellLat},${cellLon}`;
}

function openCacheDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      if (db.objectStoreNames.contains(STORE_NAME)) {
        resolve(db);
        return;
      }
      const nextVersion = db.version + 1;
      db.close();
      const retry = indexedDB.open(DB_NAME, nextVersion);
      retry.onupgradeneeded = () => {
        if (!retry.result.objectStoreNames.contains(STORE_NAME)) {
          retry.result.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      retry.onsuccess = () => resolve(retry.result);
      retry.onerror = () => reject(retry.error || new Error('IndexedDB upgrade failed'));
    };
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
  });
}

function supabaseConfigured() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  return typeof url === 'string' && url.startsWith('http') && typeof key === 'string' && key.length > 0;
}

function carriesSyntheticGeometry(record) {
  if (record?.isSynthetic === true) return true;
  const lists = [record?.features, record?.geometry];
  return lists.some((list) => Array.isArray(list) && list.some((feature) => (
    feature?.isSynthetic === true || feature?.properties?.isSynthetic === true
  )));
}

async function upsertRemoteGeometry(record) {
  if (carriesSyntheticGeometry(record)) return;
  if (!supabaseConfigured() || !supabase) return;
  try {
    const row = {
      cache_key: record.key,
      course_name: record.courseName || '',
      cell_lat: record.cellLat,
      cell_lon: record.cellLon,
      features: record.features,
      geometry: record.features,
      fetched_at: new Date(record.fetchedAt || Date.now()).toISOString(),
    };
    const { error } = await supabase.from('course_geometries').upsert(row, { onConflict: 'cache_key' });
    if (error) await supabase.from('course_geometries').upsert({ id: record.key, ...row }, { onConflict: 'id' });
  } catch {
    // IndexedDB stays the source of truth when the table is missing or rejected.
  }
}

/** Local points always win. A missing table or rejected write must not throw. */
async function persistHoleEnds(courseKey, courseName, holeNumber, tee, green) {
  const record = {
    key: `${courseKey}:hole:${holeNumber}:ends`,
    courseName: courseName || '',
    cellLat: tee.lat,
    cellLon: tee.lon,
    features: [
      { id: `placed-tee-${holeNumber}`, kind: 'tee', holeNumber, rings: [[tee]] },
      { id: `placed-green-${holeNumber}`, kind: 'green', holeNumber, rings: [[green]] },
    ],
    placements: { [holeNumber]: { tee, green } },
    fetchedAt: Date.now(),
  };
  try {
    await writeCourseCache(record);
  } catch {
    // localStorage already holds the two points.
  }
  try {
    await upsertRemoteGeometry(record);
  } catch {
    // Keep the saved tee and green on this device.
  }
}

async function writeCourseCache(record) {
  if (carriesSyntheticGeometry(record)) return;
  const db = await openCacheDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.keyPath ? store.put(record) : store.put(record, record.key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
  });
}

function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function metersToYards(meters) {
  return meters / 0.9144;
}

function bearingBetween(a, b) {
  return computeTeeToGreenBearing([a.lon, a.lat], [b.lon, b.lat]);
}

function computeTeeToGreenBearing([lng1, lat1], [lng2, lat2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lng2 - lng1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function destination(point, bearingDeg, yards) {
  const R = 6371000;
  const dist = yards * 0.9144;
  const br = (bearingDeg * Math.PI) / 180;
  const φ1 = (point.lat * Math.PI) / 180;
  const λ1 = (point.lon * Math.PI) / 180;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(dist / R) + Math.cos(φ1) * Math.sin(dist / R) * Math.cos(br));
  const λ2 = λ1 + Math.atan2(
    Math.sin(br) * Math.sin(dist / R) * Math.cos(φ1),
    Math.cos(dist / R) - Math.sin(φ1) * Math.sin(φ2)
  );
  return { lat: (φ2 * 180) / Math.PI, lon: (((λ2 * 180) / Math.PI + 540) % 360) - 180 };
}

function alongTrackMeters(origin, axisDeg, point) {
  const dist = haversineMeters(origin, point);
  const delta = ((bearingBetween(origin, point) - axisDeg + 540) % 360) - 180;
  return dist * Math.cos((delta * Math.PI) / 180);
}

function interpolate(a, b, t) {
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

function ringCentroid(ring) {
  let lat = 0;
  let lon = 0;
  for (const point of ring) {
    lat += point.lat;
    lon += point.lon;
  }
  return { lat: lat / ring.length, lon: lon / ring.length };
}

function longestRing(rings) {
  return rings.reduce((best, ring) => (ring.length > (best?.length || 0) ? ring : best), rings[0]);
}

function holeRef(feature) {
  const match = String(feature?.ref ?? '').match(/\d+/);
  return match ? Number(match[0]) : null;
}

function realFeatures(features) {
  return (Array.isArray(features) ? features : []).filter((feature) => feature && !feature.generated);
}

function featurePoint(feature) {
  const ring = longestRing(feature?.rings || []);
  if (!ring?.length) return null;
  if (ring.length === 1) return ring[0];
  if (ring.length < 3) {
    return {
      lat: (ring[0].lat + ring[ring.length - 1].lat) / 2,
      lon: (ring[0].lon + ring[ring.length - 1].lon) / 2,
    };
  }
  return ringCentroid(ring);
}

function belongsToHole(feature, holeNum) {
  const wanted = Number(holeNum);
  if (!Number.isFinite(wanted)) return false;
  if (Number(feature?.holeNumber) === wanted) return true;
  return holeRef(feature) === wanted;
}

function foreignHole(feature, holeNum) {
  const wanted = Number(holeNum);
  if (!Number.isFinite(wanted)) return false;
  const tagged = Number(feature?.holeNumber);
  if (Number.isFinite(tagged) && tagged !== wanted) return true;
  const ref = holeRef(feature);
  return ref != null && ref !== wanted;
}

function nearestFeature(features, near, maxMeters) {
  if (!near) return null;
  let best = null;
  let bestPoint = null;
  let bestD = maxMeters;
  for (const feature of features) {
    const point = featurePoint(feature);
    if (!point) continue;
    const distance = haversineMeters(point, near);
    if (distance <= bestD) {
      best = feature;
      bestPoint = point;
      bestD = distance;
    }
  }
  return best ? { feature: best, point: bestPoint, distance: bestD } : null;
}

function holeLineFor(features, holeNum) {
  const lines = features.filter((feature) => feature.kind === 'hole' && feature.rings?.[0]?.length >= 2 && !foreignHole(feature, holeNum));
  const wanted = Number(holeNum);
  const numbered = Number.isFinite(wanted) ? lines.filter((feature) => belongsToHole(feature, wanted)) : [];
  const pool = numbered.length ? numbered : (lines.length === 1 ? lines : []);
  if (!pool.length) return null;
  return pool.reduce((best, feature) => (feature.rings[0].length > best.rings[0].length ? feature : best));
}

function orientEnds(ring, greens) {
  const start = ring[0];
  const end = ring[ring.length - 1];
  const greenAtEnd = nearestFeature(greens, end, 180);
  const greenAtStart = nearestFeature(greens, start, 180);
  const endDist = greenAtEnd?.distance ?? Infinity;
  const startDist = greenAtStart?.distance ?? Infinity;
  if (startDist + 5 < endDist) {
    return { teeEnd: end, greenEnd: start, green: greenAtStart };
  }
  return { teeEnd: start, greenEnd: end, green: greenAtEnd || greenAtStart };
}

function nearChord(point, tee, green, maxMeters) {
  if (!tee || !green || !point) return false;
  const axis = bearingBetween(tee, green);
  const length = haversineMeters(tee, green);
  const along = alongTrackMeters(tee, axis, point);
  if (along < -50 || along > length + 50) return false;
  const delta = ((bearingBetween(tee, point) - axis + 540) % 360) - 180;
  const cross = Math.abs(haversineMeters(tee, point) * Math.sin((delta * Math.PI) / 180));
  return cross <= maxMeters;
}

function depthPoints(tee, center, rings) {
  const pts = (rings || []).flat().filter((point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lon));
  if (!tee || !center || pts.length < 3) {
    return { front: null, center: center || null, back: null };
  }
  const axis = bearingBetween(tee, center);
  let minS = Infinity;
  let maxS = -Infinity;
  let front = center;
  let back = center;
  for (const point of pts) {
    const along = alongTrackMeters(tee, axis, point);
    if (along < minS) {
      minS = along;
      front = point;
    }
    if (along > maxS) {
      maxS = along;
      back = point;
    }
  }
  return { front, center: ringCentroid(pts), back };
}

function fromEnds(tee, green, greenFeature) {
  const rings = greenFeature?.rings?.length ? [longestRing(greenFeature.rings)] : [];
  const center = rings[0]?.length >= 3 ? ringCentroid(rings[0]) : green;
  const depth = depthPoints(tee, center, rings);
  const bearing = tee && center
    ? computeTeeToGreenBearing([tee.lon, tee.lat], [center.lon, center.lat])
    : 0;
  return {
    tee: tee || null,
    green: depth.center || center || null,
    front: depth.front,
    back: depth.back,
    bearing: tee && center ? bearing : 0,
    surveyed: Boolean(tee && center),
    locked: false,
    line: null,
  };
}

function pairGreenTee(features, holeNum, anchor) {
  const tees = features.filter((feature) => feature.kind === 'tee');
  const greens = features.filter((feature) => feature.kind === 'green' && feature.rings?.some((ring) => ring.length >= 3));
  const wanted = Number(holeNum);
  const numberedGreens = Number.isFinite(wanted) ? greens.filter((feature) => belongsToHole(feature, wanted)) : [];
  let green = numberedGreens[0] || null;
  if (!green && greens.length === 1) green = greens[0];
  if (!green && anchor) green = nearestFeature(greens, anchor, 2500)?.feature || null;
  if (!green) return null;
  const center = featurePoint(green);
  const gNum = holeRef(green) ?? (belongsToHole(green, holeNum) ? wanted : null);
  const preceding = tees.filter((tee) => {
    const tNum = holeRef(tee);
    if (Number.isFinite(wanted) && belongsToHole(tee, wanted)) return true;
    if (gNum != null && tNum != null) return tNum <= gNum;
    return tNum == null;
  });
  const teeHit = nearestFeature(preceding.length ? preceding : tees, center, 500);
  return { tee: teeHit?.point || null, green: center, greenFeature: green };
}

function pointFromLngLat(value) {
  const pair = finiteLngLat(value);
  if (!pair) return null;
  return { lon: pair[0], lat: pair[1] };
}

function layoutGreenFeature(hole) {
  const rings = [];
  pushGeoRings(rings, hole?.greenGeo);
  pushGeoRings(rings, hole?.greenRings);
  if (!rings.length) pushGeoRings(rings, hole?.green);
  return rings.length ? { rings } : null;
}

function resolveHoleCamera(features, holeNum, layoutHole, placed) {
  const placedTee = validPoint(placed?.tee);
  const placedGreen = validPoint(placed?.green);
  if (placedTee && placedGreen) {
    return { ...fromEnds(placedTee, placedGreen, null), locked: true, surveyed: true };
  }

  const real = realFeatures(features).filter((feature) => !foreignHole(feature, holeNum));
  const line = holeLineFor(real, holeNum);
  if (line?.rings?.[0]?.length >= 2) {
    const greens = real.filter((feature) => feature.kind === 'green');
    const oriented = orientEnds(line.rings[0], greens);
    const teeHit = nearestFeature(real.filter((feature) => feature.kind === 'tee'), oriented.teeEnd, 160);
    const tee = teeHit?.point || oriented.teeEnd;
    const green = oriented.green?.point || oriented.greenEnd;
    return { ...fromEnds(tee, green, oriented.green?.feature), line, locked: false };
  }

  const paired = pairGreenTee(real, holeNum, validPoint(layoutHole?.tee) || validPoint(layoutHole?.green));
  if (paired?.tee && paired?.green) {
    return { ...fromEnds(paired.tee, paired.green, paired.greenFeature), locked: false };
  }
  if (paired?.green) {
    const depth = depthPoints(null, paired.green, paired.greenFeature?.rings || []);
    return {
      tee: null,
      green: depth.center || paired.green,
      front: depth.front,
      back: depth.back,
      bearing: 0,
      surveyed: false,
      locked: false,
      line: null,
    };
  }

  const layoutTee = validPoint(layoutHole?.tee) || pointFromLngLat(layoutHole?.teeCenter);
  const layoutGreen = validPoint(layoutHole?.green) || pointFromLngLat(layoutHole?.greenCenter);
  const greenShape = layoutGreenFeature(layoutHole);
  if (layoutTee && layoutGreen && layoutHole?.generated !== true) {
    return { ...fromEnds(layoutTee, layoutGreen, greenShape), surveyed: true };
  }

  const depth = layoutTee && layoutGreen
    ? depthPoints(layoutTee, layoutGreen, [])
    : { front: layoutHole?.front || null, center: layoutGreen || layoutTee, back: layoutHole?.back || null };
  return {
    tee: layoutTee,
    green: layoutGreen || depth.center || null,
    front: layoutHole?.front || depth.front || null,
    back: layoutHole?.back || depth.back || null,
    bearing: 0,
    surveyed: false,
    locked: false,
    line: null,
  };
}

function framePoints(features, holeNum, tee, green) {
  const points = [];
  const push = (point) => {
    if (Number.isFinite(point?.lat) && Number.isFinite(point?.lon)) points.push(point);
  };
  push(tee);
  push(green);
  const list = Array.isArray(features) ? features : [];
  const many = list.filter((feature) => feature?.kind === 'hole' && !feature.generated).length > 1;
  for (const feature of list) {
    if (!feature || !['fairway', 'hole', 'green', 'bunker', 'water', 'tee'].includes(feature.kind)) continue;
    if (foreignHole(feature, holeNum)) continue;
    const rings = feature.rings || [];
    if (many && tee && green && !belongsToHole(feature, holeNum)) {
      const limit = feature.kind === 'water' ? 170 : 140;
      const close = rings.some((ring) => ring.some((point) => nearChord(point, tee, green, limit)));
      if (!close) continue;
    }
    rings.forEach((ring) => ring.forEach(push));
  }
  return points;
}

function readStoredEnds(courseId, holeNum) {
  if (typeof localStorage === 'undefined' || holeNum == null || !courseId) return null;
  try {
    const raw = localStorage.getItem(`the-turn-tee-green:${courseId}:${holeNum}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { tee: validPoint(parsed?.tee), green: validPoint(parsed?.green) };
  } catch {
    return null;
  }
}

function emptyFc() {
  return { type: 'FeatureCollection', features: [] };
}

function polygonsFor(features, kind) {
  const out = [];
  for (const feature of features) {
    if (feature?.kind !== kind) continue;
    for (const ring of feature.rings || []) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      const coords = ring.map((point) => [point.lon, point.lat]);
      const first = coords[0];
      const last = coords[coords.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) coords.push([first[0], first[1]]);
      if (coords.length < 4) continue;
      out.push({
        type: 'Feature',
        properties: { id: feature.id, kind, isSynthetic: feature.isSynthetic === true },
        geometry: { type: 'Polygon', coordinates: [coords] },
      });
    }
  }
  return { type: 'FeatureCollection', features: out };
}

function linesFor(features, kind) {
  const out = [];
  for (const feature of features || []) {
    if (feature?.kind !== kind) continue;
    for (const ring of feature.rings || []) {
      if (!Array.isArray(ring) || ring.length < 2) continue;
      out.push({
        type: 'Feature',
        properties: { id: feature.id, kind, ref: feature.ref ?? null, isSynthetic: feature.isSynthetic === true },
        geometry: { type: 'LineString', coordinates: ring.map((point) => [point.lon, point.lat]) },
      });
    }
  }
  return { type: 'FeatureCollection', features: out };
}

function approachFc(from, target, green) {
  if (!from || !target || !green) return emptyFc();
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { leg: 'carry' },
        geometry: { type: 'LineString', coordinates: [[from.lon, from.lat], [target.lon, target.lat]] },
      },
      {
        type: 'Feature',
        properties: { leg: 'green' },
        geometry: { type: 'LineString', coordinates: [[target.lon, target.lat], [green.lon, green.lat]] },
      },
    ],
  };
}

function shotsFc(shots, origin) {
  const coords = [];
  if (origin?.lat != null && origin?.lon != null) coords.push([origin.lon, origin.lat]);
  for (const shot of shots || []) {
    if (shot?.lat == null || shot?.lon == null) continue;
    coords.push([shot.lon, shot.lat]);
  }
  if (coords.length < 2) return emptyFc();
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { kind: 'trail' },
      geometry: { type: 'LineString', coordinates: coords },
    }],
  };
}

function dispersionFc(from, target) {
  if (!from || !target) return emptyFc();
  const bearing = bearingBetween(from, target);
  const yards = metersToYards(haversineMeters(from, target));
  const half = Math.max(8, yards * 0.08);
  const left = destination(target, (bearing + 270) % 360, half);
  const right = destination(target, (bearing + 90) % 360, half);
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { kind: 'dispersion' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[from.lon, from.lat], [left.lon, left.lat], [right.lon, right.lat], [from.lon, from.lat]]],
      },
    }],
  };
}

function setSourceData(map, id, data) {
  const source = map?.getSource?.(id);
  if (source && typeof source.setData === 'function') source.setData(data);
}

/**
 * Stable GeoJSON ids. A Year-2 Golf Intelligence or Golfbert feed only replaces
 * the FeatureCollections passed into these sources — not the layer stack or HUD.
 *
 * Bottom to top: hole-rough, hole-woods, hole-fairways, hole-paths casing then
 * dash, hole-water, hole-bunkers, hole-greens, then centerlines, approach, and shots.
 * hole-fairways is created even when the hole has no fairway polygon.
 */
function addGeoSource(map, id) {
  if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: emptyFc() });
}

function addMapLayer(map, layer, beforeId) {
  if (!layer?.id || map.getLayer(layer.id)) return;
  if (beforeId && map.getLayer(beforeId)) map.addLayer(layer, beforeId);
  else map.addLayer(layer);
}

function ensureOverlayLayers(map) {
  if (!map?.getStyle?.()) return;
  [
    'hole-rough',
    'hole-woods',
    'hole-fairways',
    'hole-paths',
    'hole-water',
    'hole-bunkers',
    'hole-fringe',
    'hole-greens',
    'hole-centerlines',
    'hole-approach',
    'hole-shots',
  ].forEach((id) => addGeoSource(map, id));
  const lineLayout = { 'line-cap': 'round', 'line-join': 'round' };
  const layers = [
    { id: 'hole-rough-fill', type: 'fill', source: 'hole-rough', paint: { 'fill-color': '#143326', 'fill-opacity': 0.38 } },
    { id: 'hole-woods-fill', type: 'fill', source: 'hole-woods', paint: { 'fill-color': '#0A150F', 'fill-opacity': 0.5 } },
    { id: 'hole-woods-line', type: 'line', source: 'hole-woods', layout: lineLayout, paint: { 'line-color': '#1F3A2B', 'line-width': 1 } },
    { id: 'hole-fairways-fill', type: 'fill', source: 'hole-fairways', paint: { 'fill-color': '#10B981', 'fill-opacity': 0.3 } },
    { id: 'hole-fairways-line', type: 'line', source: 'hole-fairways', layout: lineLayout, paint: { 'line-color': '#34D399', 'line-width': 1.5 } },
    { id: 'hole-paths-casing', type: 'line', source: 'hole-paths', layout: lineLayout, paint: { 'line-color': '#0B0D0C', 'line-width': 4, 'line-opacity': 0 } },
    {
      id: 'hole-paths',
      type: 'line',
      source: 'hole-paths',
      layout: lineLayout,
      paint: { 'line-color': '#E5E7EB', 'line-width': 2, 'line-opacity': 0.75, 'line-dasharray': [2, 1.5] },
    },
    { id: 'hole-water-fill', type: 'fill', source: 'hole-water', paint: { 'fill-color': '#0EA5E9', 'fill-opacity': 0.45 } },
    { id: 'hole-water-line', type: 'line', source: 'hole-water', layout: lineLayout, paint: { 'line-color': '#38BDF8', 'line-width': 1.5 } },
    { id: 'hole-bunkers-fill', type: 'fill', source: 'hole-bunkers', paint: { 'fill-color': '#FDE68A', 'fill-opacity': 0.78 } },
    { id: 'hole-bunkers-line', type: 'line', source: 'hole-bunkers', layout: lineLayout, paint: { 'line-color': '#F59E0B', 'line-width': 1.5 } },
    { id: 'hole-fringe-fill', type: 'fill', source: 'hole-fringe', paint: { 'fill-color': '#6EE7B7', 'fill-opacity': 0.55 } },
    { id: 'hole-greens-fill', type: 'fill', source: 'hole-greens', paint: { 'fill-color': '#22C55E', 'fill-opacity': 0.62 } },
    { id: 'hole-greens-line', type: 'line', source: 'hole-greens', layout: lineLayout, paint: { 'line-color': '#ECFDF5', 'line-width': 2 } },
    { id: 'hole-greens-line-inner', type: 'line', source: 'hole-greens', layout: lineLayout, paint: { 'line-color': '#6EE7B7', 'line-width': 1.25 } },
    { id: 'hole-centerlines', type: 'line', source: 'hole-centerlines', layout: lineLayout, paint: { 'line-color': '#F8FAFC', 'line-width': 2.25 } },
    {
      id: 'hole-approach-carry',
      type: 'line',
      source: 'hole-approach',
      filter: ['==', ['get', 'leg'], 'carry'],
      layout: lineLayout,
      paint: { 'line-color': '#FFFFFF', 'line-width': 2, 'line-dasharray': [1.6, 1.2] },
    },
    {
      id: 'hole-approach-green',
      type: 'line',
      source: 'hole-approach',
      filter: ['==', ['get', 'leg'], 'green'],
      layout: lineLayout,
      paint: { 'line-color': '#10B981', 'line-width': 2, 'line-dasharray': [1.6, 1.2] },
    },
    { id: 'hole-shots-line', type: 'line', source: 'hole-shots', layout: lineLayout, paint: { 'line-color': '#D4AF37', 'line-width': 2.5 } },
  ];
  layers.forEach((layer, index) => {
    const beforeId = layers.slice(index + 1).find((next) => map.getLayer(next.id))?.id;
    addMapLayer(map, layer, beforeId);
  });
}

function ensureDispersionLayer(map) {
  if (!map?.getStyle?.() || map.getSource('hole-dispersion')) return;
  map.addSource('hole-dispersion', { type: 'geojson', data: emptyFc() });
  map.addLayer({
    id: 'hole-dispersion-fill',
    type: 'fill',
    source: 'hole-dispersion',
    paint: { 'fill-color': '#10B981', 'fill-opacity': 0.14 },
  });
  map.addLayer({
    id: 'hole-dispersion-line',
    type: 'line',
    source: 'hole-dispersion',
    paint: { 'line-color': '#10B981', 'line-width': 1.25, 'line-dasharray': [1.4, 1.2] },
  });
}

function syncTourPaint(map) {
  const paint = [
    ['hole-rough-fill', 'fill-color', '#143326'],
    ['hole-rough-fill', 'fill-opacity', 0.38],
    ['hole-woods-fill', 'fill-color', '#0A150F'],
    ['hole-woods-fill', 'fill-opacity', 0.5],
    ['hole-woods-line', 'line-color', '#1F3A2B'],
    ['hole-woods-line', 'line-width', 1],
    ['hole-fairways-fill', 'fill-color', '#10B981'],
    ['hole-fairways-fill', 'fill-opacity', 0.3],
    ['hole-paths-casing', 'line-color', '#0B0D0C'],
    ['hole-paths-casing', 'line-width', 4],
    ['hole-paths', 'line-color', '#E5E7EB'],
    ['hole-paths', 'line-width', 2],
    ['hole-paths', 'line-opacity', 0.75],
    ['hole-fairways-line', 'line-color', '#34D399'],
    ['hole-fairways-line', 'line-width', 1.5],
    ['hole-water-fill', 'fill-color', '#0EA5E9'],
    ['hole-water-fill', 'fill-opacity', 0.45],
    ['hole-water-line', 'line-color', '#38BDF8'],
    ['hole-water-line', 'line-width', 1.5],
    ['hole-bunkers-fill', 'fill-color', '#FDE68A'],
    ['hole-bunkers-fill', 'fill-opacity', 0.78],
    ['hole-bunkers-line', 'line-color', '#F59E0B'],
    ['hole-fringe-fill', 'fill-color', '#6EE7B7'],
    ['hole-fringe-fill', 'fill-opacity', 0.55],
    ['hole-bunkers-line', 'line-width', 1.5],
    ['hole-greens-fill', 'fill-color', '#22C55E'],
    ['hole-greens-fill', 'fill-opacity', 0.62],
    ['hole-greens-line', 'line-color', '#ECFDF5'],
    ['hole-greens-line', 'line-width', 2],
    ['hole-greens-line-inner', 'line-color', '#6EE7B7'],
  ];
  for (const [layer, prop, value] of paint) {
    if (!map.getLayer(layer)) continue;
    try { map.setPaintProperty(layer, prop, value); } catch { /* layer may still be mounting */ }
  }
}

function featuresOfType(featureCollection, featureType) {
  return {
    type: 'FeatureCollection',
    features: (featureCollection?.features || []).filter((feature) => feature?.properties?.featureType === featureType),
  };
}

/** Re-attach hole polygons after style.load and whenever the active hole changes. Synthetic corridors stay on the map only. */
export function syncCourseFeatureLayers(map, featureCollection) {
  if (!map?.getStyle?.()) return;
  ensureOverlayLayers(map);
  const data = featureCollection || emptyFc();
  setSourceData(map, 'hole-rough', featuresOfType(data, 'rough'));
  setSourceData(map, 'hole-fairways', featuresOfType(data, 'fairway'));
  setSourceData(map, 'hole-water', featuresOfType(data, 'hazard'));
  setSourceData(map, 'hole-bunkers', featuresOfType(data, 'bunker'));
  setSourceData(map, 'hole-paths', featuresOfType(data, 'cartpath'));
  setSourceData(map, 'hole-fringe', featuresOfType(data, 'fringe'));
  setSourceData(map, 'hole-greens', featuresOfType(data, 'green'));
  syncTourPaint(map);
  const order = [
    'hole-woods-fill',
    'hole-woods-line',
    'hole-rough-fill',
    'hole-fairways-fill',
    'hole-fairways-line',
    'hole-water-fill',
    'hole-water-line',
    'hole-bunkers-fill',
    'hole-bunkers-line',
    'hole-paths-casing',
    'hole-paths',
    'hole-fringe-fill',
    'hole-greens-fill',
    'hole-greens-line',
    'hole-greens-line-inner',
    'hole-centerlines',
    'hole-approach-carry',
    'hole-approach-green',
    'hole-shots-line',
  ];
  for (const id of order) {
    if (!map.getLayer(id)) continue;
    try { map.moveLayer(id); } catch { /* style still settling */ }
  }
}

let mapBackdropStyle = false;
function ensureMapBackdrop() {
  if (mapBackdropStyle || typeof document === 'undefined') return;
  mapBackdropStyle = true;
  const style = document.createElement('style');
  style.id = 'turn-map-backdrop';
  style.textContent = '.mapboxgl-map,.mapboxgl-canvas,.mapboxgl-canvas-container{background-color:#0E1A14;}';
  document.head.appendChild(style);
}

let gpsPulseStyle = false;
function ensureGpsPulse() {
  if (gpsPulseStyle || typeof document === 'undefined') return;
  gpsPulseStyle = true;
  const style = document.createElement('style');
  style.id = 'turn-gps-pulse';
  style.textContent = '@keyframes turn-gps-pulse{0%{box-shadow:0 0 0 0 rgba(16,185,129,.75)}70%{box-shadow:0 0 0 12px rgba(16,185,129,0)}100%{box-shadow:0 0 0 0 rgba(16,185,129,0)}}';
  document.head.appendChild(style);
}

function closestClubName(clubs, yards) {
  const list = Array.isArray(clubs) ? clubs : [];
  let best = null;
  let bestDiff = Infinity;
  for (const club of list) {
    const carry = Number(club?.carry_yards);
    if (!Number.isFinite(carry)) continue;
    const diff = Math.abs(carry - yards);
    if (diff < bestDiff) {
      best = club;
      bestDiff = diff;
    }
  }
  return best?.club_type || best?.name || '';
}

function legLabel(yards, clubs, format) {
  if (!Number.isFinite(yards) || typeof format !== 'function') return '';
  const name = closestClubName(clubs, yards);
  const dist = format(yards);
  return name ? `${name} · ${dist}` : dist;
}

function showDistance(yards, format) {
  return Number.isFinite(yards) ? format(yards) : '—';
}

function finiteLngLat(value) {
  if (Array.isArray(value) && value.length >= 2 && !Array.isArray(value[0])) {
    let lng = Number(value[0]);
    let lat = Number(value[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 90 && Math.abs(lat) > 90) {
      const swapped = lng;
      lng = lat;
      lat = swapped;
    }
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lng, lat];
    return null;
  }
  if (value && typeof value === 'object') {
    const lng = Number(value.lon ?? value.lng ?? value.longitude);
    const lat = Number(value.lat ?? value.latitude);
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lng, lat];
  }
  return null;
}

function extendHoleBounds(bounds, node, state) {
  if (node == null || typeof node === 'number' || typeof node === 'boolean') return;
  if (typeof node === 'string') {
    const parts = node.trim().split(/[\s,]+/).filter(Boolean);
    if (parts.length >= 2) {
      const pair = finiteLngLat([Number(parts[0]), Number(parts[1])]);
      if (pair) {
        bounds.extend(pair);
        state.count += 1;
      }
    }
    return;
  }
  if (Array.isArray(node)) {
    if (node.length >= 2 && !Array.isArray(node[0]) && (typeof node[0] === 'number' || typeof node[0] === 'string')) {
      const pair = finiteLngLat(node);
      if (pair) {
        bounds.extend(pair);
        state.count += 1;
      }
      return;
    }
    for (const item of node) extendHoleBounds(bounds, item, state);
    return;
  }
  if (typeof node === 'object') {
    if (node.coordinates) {
      extendHoleBounds(bounds, node.coordinates, state);
      return;
    }
    const pair = finiteLngLat(node);
    if (pair) {
      bounds.extend(pair);
      state.count += 1;
    }
  }
}

function frameHoleGeometry(hole, features = []) {
  if (!hole) return null;
  const state = { count: 0 };
  const bounds = new mapboxgl.LngLatBounds();
  const tee = finiteLngLat(hole.teeCenter) || finiteLngLat(hole.tee);
  const green = finiteLngLat(hole.greenCenter) || finiteLngLat(hole.green);
  if (tee) {
    bounds.extend(tee);
    state.count += 1;
  }
  if (green) {
    bounds.extend(green);
    state.count += 1;
  }
  const beforePolys = state.count;
  extendHoleBounds(bounds, hole.fairway, state);
  extendHoleBounds(bounds, hole.fairwayGeo, state);
  extendHoleBounds(bounds, hole.bunkers, state);
  extendHoleBounds(bounds, hole.bunkersGeo, state);
  extendHoleBounds(bounds, hole.green, state);
  extendHoleBounds(bounds, hole.greenRings, state);
  extendHoleBounds(bounds, hole.greenGeo, state);
  extendHoleBounds(bounds, hole.penalty_areas, state);
  extendHoleBounds(bounds, hole.hazards, state);
  extendHoleBounds(bounds, hole.cartPaths, state);
  extendHoleBounds(bounds, hole.rough, state);
  extendHoleBounds(bounds, hole.roughPolygons, state);
  extendHoleBounds(bounds, hole.woods, state);
  extendHoleBounds(bounds, hole.woodsPolygons, state);
  extendHoleBounds(bounds, hole.treeline, state);
  for (const feature of features) {
    const kind = feature?.kind;
    if (!['fairway', 'bunker', 'water', 'green', 'cartpath', 'rough', 'woods', 'hole'].includes(kind)) continue;
    extendHoleBounds(bounds, feature.rings, state);
    extendHoleBounds(bounds, feature.line, state);
  }
  const hasShape = Boolean(tee && green) || state.count - beforePolys >= 3;
  if (!hasShape || state.count < 2) return null;
  let west = bounds.getWest();
  let east = bounds.getEast();
  let south = bounds.getSouth();
  let north = bounds.getNorth();
  if (![west, east, south, north].every(Number.isFinite)) return null;
  if (east - west < 0.0004) {
    west -= 0.0003;
    east += 0.0003;
  }
  if (north - south < 0.0004) {
    south -= 0.0003;
    north += 0.0003;
  }
  return { bounds: new mapboxgl.LngLatBounds([west, south], [east, north]), bearing: 0 };
}

function pushGeoRings(rings, node) {
  if (!node) return;
  const parsed = ringsAsLngLat(node);
  if (parsed.length) {
    parsed.forEach((ring) => {
      const points = ring
        .map(([lng, lat]) => (Number.isFinite(lng) && Number.isFinite(lat) ? { lon: lng, lat } : null))
        .filter(Boolean);
      if (points.length >= 3) rings.push(points);
    });
    return;
  }
  if (typeof node === 'string') return;
  if (Array.isArray(node)) {
    if (node.length && finiteLngLat(node[0])) {
      const ring = [];
      for (const point of node) {
        const pair = finiteLngLat(point);
        if (pair) ring.push({ lon: pair[0], lat: pair[1] });
      }
      if (ring.length >= 2) rings.push(ring);
      return;
    }
    for (const item of node) pushGeoRings(rings, item);
    return;
  }
  if (typeof node !== 'object') return;
  if (node.type === 'FeatureCollection') {
    for (const feature of node.features || []) pushGeoRings(rings, feature);
    return;
  }
  if (node.type === 'Feature') {
    pushGeoRings(rings, node.geometry);
    return;
  }
  if (node.type === 'Polygon' || node.type === 'MultiPolygon' || node.type === 'LineString' || node.type === 'MultiLineString' || node.type === 'Point' || node.type === 'MultiPoint') {
    pushGeoRings(rings, node.coordinates);
    return;
  }
  if (node.coordinates) pushGeoRings(rings, node.coordinates);
}

function ovalRing(center, bearingDeg, alongYards, acrossYards) {
  const steps = 20;
  const ring = [];
  for (let index = 0; index < steps; index += 1) {
    const theta = (index / steps) * Math.PI * 2;
    const along = destination(center, bearingDeg, Math.cos(theta) * alongYards);
    const point = destination(along, (bearingDeg + 90) % 360, Math.sin(theta) * acrossYards);
    if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) ring.push(point);
  }
  if (ring.length >= 3) ring.push(ring[0]);
  return ring;
}

const CORRIDOR_WIDTH_YARDS = 120;

function meanBearing(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const x = Math.cos(toRad(a)) + Math.cos(toRad(b));
  const y = Math.sin(toRad(a)) + Math.sin(toRad(b));
  if (Math.abs(x) < 1e-8 && Math.abs(y) < 1e-8) return a;
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function roundedCorridorRing(points, widthYards = CORRIDOR_WIDTH_YARDS) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const half = widthYards / 2;
  const left = [];
  const right = [];
  const bearings = points.map((point, index) => {
    if (index === 0) return bearingBetween(point, points[1]);
    if (index === points.length - 1) return bearingBetween(points[index - 1], point);
    return meanBearing(bearingBetween(points[index - 1], point), bearingBetween(point, points[index + 1]));
  });
  points.forEach((point, index) => {
    left.push(destination(point, (bearings[index] + 270) % 360, half));
    right.push(destination(point, (bearings[index] + 90) % 360, half));
  });
  const cap = (center, startBearing) => {
    const arc = [];
    for (let step = 1; step < 8; step += 1) {
      arc.push(destination(center, (startBearing + (180 * step) / 8) % 360, half));
    }
    return arc;
  };
  const endBearing = bearings[bearings.length - 1];
  const startBearing = bearings[0];
  const ring = [
    ...left,
    ...cap(points[points.length - 1], (endBearing + 270) % 360),
    ...right.reverse(),
    ...cap(points[0], (startBearing + 90) % 360),
  ];
  if (ring.length < 4) return [];
  ring.push(ring[0]);
  return ring;
}

function syntheticCorridorFeature(hole) {
  const tee = finiteLngLat(hole?.teeCenter) || finiteLngLat(hole?.tee);
  const green = finiteLngLat(hole?.greenCenter) || finiteLngLat(hole?.green);
  if (!tee || !green) return null;
  const teePoint = { lon: tee[0], lat: tee[1] };
  const greenPoint = { lon: green[0], lat: green[1] };
  const fairwayRings = [];
  pushGeoRings(fairwayRings, hole?.fairway || hole?.fairwayGeo);
  const fairway = fairwayRings.filter((ring) => ring.length >= 3).sort((a, b) => b.length - a.length)[0];
  const points = [teePoint];
  if (fairway) {
    const center = ringCentroid(fairway);
    if (center && haversineMeters(teePoint, center) > 12 && haversineMeters(center, greenPoint) > 12) points.push(center);
  }
  points.push(greenPoint);
  const ring = roundedCorridorRing(points, CORRIDOR_WIDTH_YARDS);
  if (ring.length < 4) return null;
  const number = Number(hole?.number);
  return {
    id: `synthetic-corridor-${Number.isFinite(number) ? number : 'h'}`,
    kind: 'rough',
    holeNumber: Number.isFinite(number) ? number : null,
    rings: [ring],
    generated: true,
    isSynthetic: true,
  };
}

function osmBoundaryPresent(geometry) {
  const rings = [];
  pushGeoRings(rings, geometry?.courseBoundary);
  return rings.some((ring) => ring.length >= 4);
}

function featuresFromGeometry(geometry) {
  const holes = Array.isArray(geometry?.holes) ? geometry.holes : [];
  const out = [];
  const push = (hole, kind, node) => {
    const rings = [];
    pushGeoRings(rings, node);
    if (!rings.length) return;
    out.push({
      id: `gi-${hole?.number ?? 'h'}-${kind}-${out.length}`,
      kind,
      holeNumber: Number(hole?.number),
      rings,
    });
  };
  for (const hole of holes) {
    const before = out.length;
    push(hole, 'tee', hole.teeGeo || hole.tee);
    push(hole, 'fairway', hole.fairwayGeo || hole.fairway);
    push(hole, 'bunker', hole.bunkersGeo || hole.bunkers);
    push(hole, 'green', hole.greenGeo || hole.greenRings || hole.green);
    push(hole, 'water', hole.penalty_areas || hole.hazards || hole.water);
    if (out.length > before) continue;
    const tee = finiteLngLat(hole?.teeCenter) || finiteLngLat(hole?.tee);
    const green = finiteLngLat(hole?.greenCenter) || finiteLngLat(hole?.green);
    if (!tee && !green) continue;
    const axis = tee && green ? computeTeeToGreenBearing(tee, green) : 0;
    const orient = (kind, pair, along, across) => {
      if (!pair) return;
      const ring = ovalRing({ lon: pair[0], lat: pair[1] }, axis, along, across);
      if (ring.length < 4) return;
      out.push({
        id: `orient-${hole?.number ?? 'h'}-${kind}`,
        kind,
        holeNumber: Number(hole?.number),
        rings: [ring],
        generated: true,
        isSynthetic: true,
      });
    };
    orient('green', green, 16, 12);
    orient('tee', tee, 6, 4);
  }
  const list = out.length
    ? out
    : (Array.isArray(geometry?.features) ? geometry.features.filter((feature) => feature?.isSynthetic !== true) : []);
  const pushShared = (kind, node) => {
    const rings = [];
    pushGeoRings(rings, node);
    if (!rings.length) return;
    list.push({
      id: `course-${kind}-${list.length}`,
      kind,
      holeNumber: null,
      rings,
      isSynthetic: false,
    });
  };
  pushShared('rough', geometry?.roughPolygons);
  pushShared('rough', geometry?.courseBoundary);
  pushShared('woods', geometry?.woodsPolygons);
  pushShared('cartpath', geometry?.cartPaths);
  if (!osmBoundaryPresent(geometry)) {
    for (const hole of holes) {
      const corridor = syntheticCorridorFeature(hole);
      if (corridor) list.push(corridor);
    }
  }
  return list;
}

function slopeBadge(info) {
  const blobs = [info, info?.payload];
  for (const blob of blobs) {
    if (!blob || typeof blob !== 'object') continue;
    const label = String(blob.severity || blob.slopeSeverity || blob.slopeClass || blob.slope_class || '');
    if (/gentle/i.test(label)) return 'Gentle';
    if (/moderate/i.test(label)) return 'Moderate';
    if (/severe|steep/i.test(label)) return 'Severe';
    const pct = Number(blob.slopePercent ?? blob.slopePct ?? blob.slope_percent ?? blob.grade);
    if (!Number.isFinite(pct)) continue;
    if (Math.abs(pct) < 2) return 'Gentle';
    if (Math.abs(pct) < 4) return 'Moderate';
    return 'Severe';
  }
  return null;
}

function breakDirection(info) {
  const blobs = [info, info?.payload];
  for (const blob of blobs) {
    if (!blob || typeof blob !== 'object') continue;
    const raw = blob.break || blob.breakDirection || blob.slopeDirection || blob.break_direction;
    if (typeof raw !== 'string') continue;
    const text = raw.toLowerCase();
    if (text.includes('left')) return 'left';
    if (text.includes('right')) return 'right';
    if (text.includes('back')) return 'back';
    if (text.includes('front')) return 'front';
  }
  return null;
}

function markerEl(css) {
  const el = document.createElement('div');
  el.style.cssText = css;
  return el;
}

export default function SatelliteHoleMap({
  courseId = '',
  courseName = '',
  center,
  hole,
  origin,
  lat,
  lon,
  holeNumber,
  clubs,
  onPinChange,
  onShotsChange,
  onLivePosition,
  onReticleChange,
  onYardage,
  onRegister,
  onHolePoint,
  geometry,
  viewMode = 'hole',
  showDispersion = false,
  initialShots,
  bearingDeg: bearingProp,
  isRoundActive = false,
  fill = false,
}) {
  const { profile } = useAuth();
  const greenMapsOpen = hasProAccess(profile) && viewMode === 'green';
  const { formatDistance, distanceUnit } = useUnits();
  const fullscreen = Boolean(fill || isRoundActive);
  const holeNum = hole?.number ?? holeNumber ?? null;
  const frameCourseId = String(courseId || courseName || 'course');
  const propLat = validPoint(hole)?.lat ?? validPoint(center)?.lat ?? (Number.isFinite(Number(lat)) ? Number(lat) : null);
  const propLon = validPoint(hole)?.lon ?? validPoint(center)?.lon ?? (Number.isFinite(Number(lon)) ? Number(lon) : null);

  const anchor = useMemo(() => {
    if (propLat != null && propLon != null) return { lat: propLat, lon: propLon };
    return resolveCenter(center, null, lat, lon);
  }, [propLat, propLon, center?.lat, center?.lon, lat, lon]);

  const [features, setFeatures] = useState([]);
  const [featureStatus, setFeatureStatus] = useState('Loading course features…');
  const [mode, setMode] = useState('satellite');
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [zoomLabel, setZoomLabel] = useState('16');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [gpsOrigin, setGpsOrigin] = useState(null);
  const [gpsNote, setGpsNote] = useState('');
  const [pin, setPin] = useState(null);
  const [livePin, setLivePin] = useState(null);
  const [target, setTarget] = useState(null);
  const [shots, setShots] = useState([]);
  const [gpsDot, setGpsDot] = useState(null);
  const [placeMode, setPlaceMode] = useState(null);
  const [hazardReadout, setHazardReadout] = useState(null);
  const [lockedEnds, setLockedEnds] = useState({});
  const [slopeImageUrl, setSlopeImageUrl] = useState('');
  const [slopeInfo, setSlopeInfo] = useState(null);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const centerRef = useRef(center);
  centerRef.current = center;
  const coursePoint = validPoint(center);
  const holeOneList = Array.isArray(geometry?.holes) ? geometry.holes : [];
  const holeOne = holeOneList.find((item) => Number(item.number) === 1) || holeOneList[0];
  const holeOneTee = finiteLngLat(holeOne?.teeCenter) || finiteLngLat(holeOne?.tee);
  const openCenterKey = coursePoint && !isNullIsland(coursePoint.lat, coursePoint.lon)
    ? `${coursePoint.lon.toFixed(5)},${coursePoint.lat.toFixed(5)}`
    : (holeOneTee && !isNullIsland(holeOneTee[1], holeOneTee[0]) ? `${holeOneTee[0].toFixed(5)},${holeOneTee[1].toFixed(5)}` : '');
  const startupCenter = openingCenter(center, geometry, anchor);
  const lastFramedHoleKeyRef = useRef('');
  const framedVectorRef = useRef('');
  const greenViewRef = useRef(false);
  const viewModeRef = useRef(viewMode);
  const aimRef = useRef('');
  const saveEndsRef = useRef(() => {});
  const frameCourseIdRef = useRef(frameCourseId);
  const lockedEndsRef = useRef(lockedEnds);
  frameCourseIdRef.current = frameCourseId;
  lockedEndsRef.current = lockedEnds;
  const bgRestoreRef = useRef(new Map());
  const modeRef = useRef(mode);
  const clubMarkerRef = useRef(null);
  const commitPinRef = useRef(() => {});
  const onPinChangeRef = useRef(onPinChange);
  const onShotsChangeRef = useRef(onShotsChange);
  const onReticleChangeRef = useRef(onReticleChange);
  const onLivePositionRef = useRef(onLivePosition);
  const onYardageRef = useRef(onYardage);
  const onRegisterRef = useRef(onRegister);
  const onHolePointRef = useRef(onHolePoint);
  const placeModeRef = useRef(null);
  const holeNumRef = useRef(holeNum);
  const holeFeaturesRef = useRef([]);
  const lieRef = useRef(null);
  const greenRef = useRef(null);
  const targetRef = useRef(null);
  const shotsRef = useRef(shots);
  const clubsRef = useRef(clubs);
  const formatRef = useRef(formatDistance);
  modeRef.current = mode;
  onPinChangeRef.current = onPinChange;
  onShotsChangeRef.current = onShotsChange;
  onReticleChangeRef.current = onReticleChange;
  onLivePositionRef.current = onLivePosition;
  onYardageRef.current = onYardage;
  onRegisterRef.current = onRegister;
  onHolePointRef.current = onHolePoint;
  placeModeRef.current = placeMode;
  viewModeRef.current = greenMapsOpen ? 'green' : (viewMode === 'green' ? 'hole' : viewMode);
  holeNumRef.current = holeNum;
  saveEndsRef.current = (which, point) => {
    const number = holeNumRef.current;
    const id = `${frameCourseIdRef.current}:${number ?? ''}`;
    const prevEnds = lockedEndsRef.current[id] || readStoredEnds(frameCourseIdRef.current, number) || {};
    const nextEnds = { ...prevEnds, [which]: point };
    try {
      localStorage.setItem(`the-turn-tee-green:${id}`, JSON.stringify(nextEnds));
    } catch {
      // The in-memory points still lock this hole.
    }
    setLockedEnds((prev) => ({ ...prev, [id]: nextEnds }));
    if (!validPoint(nextEnds.tee) || !validPoint(nextEnds.green)) return;
    const here = anchorRef.current;
    const courseKey = here ? courseCacheKey(courseName, here.lat, here.lon) : frameCourseIdRef.current;
    persistHoleEnds(courseKey, courseName, number, nextEnds.tee, nextEnds.green).catch(() => {});
  };
  shotsRef.current = shots;
  clubsRef.current = clubs;
  formatRef.current = formatDistance;

  const layoutHole = Array.isArray(geometry?.holes)
    ? geometry.holes.find((item) => Number(item.number) === Number(holeNum))
    : null;
  const holeFeatures = useMemo(() => {
    const list = Array.isArray(features) ? features : [];
    if (!list.some((feature) => feature?.holeNumber != null)) return list;
    const number = Number(holeNum);
    return list.filter((feature) => feature?.holeNumber == null || Number(feature.holeNumber) === number);
  }, [features, holeNum]);
  holeFeaturesRef.current = holeFeatures;
  const placedEnds = useMemo(() => {
    const id = `${frameCourseId}:${holeNum ?? ''}`;
    const fromState = lockedEnds[id];
    const fromGeo = geometry?.placements?.[holeNum] || geometry?.placements?.[String(holeNum)];
    const fromStore = readStoredEnds(frameCourseId, holeNum);
    return {
      tee: validPoint(fromState?.tee) || validPoint(fromGeo?.tee) || validPoint(fromStore?.tee),
      green: validPoint(fromState?.green) || validPoint(fromGeo?.green) || validPoint(fromStore?.green),
    };
  }, [lockedEnds, frameCourseId, holeNum, geometry]);
  const playing = useMemo(
    () => resolveHoleCamera(holeFeatures, holeNum, layoutHole, placedEnds),
    [holeFeatures, holeNum, layoutHole, placedEnds]
  );
  const endKey = playing.tee && playing.green ? `${pointKey(playing.tee)}>${pointKey(playing.green)}` : '';
  const cameraSig = playing.locked
    ? `lock:${endKey}`
    : (playing.surveyed && endKey ? `osm:${endKey}` : (endKey ? `ends:${endKey}` : ''));
  const lie = useMemo(() => {
    const last = shots.length ? shots[shots.length - 1] : null;
    return validPoint(last) || validPoint(gpsDot) || validPoint(gpsOrigin) || validPoint(origin) || playing.tee || anchor;
  }, [shots, gpsDot, gpsOrigin, origin?.lat, origin?.lon, playing.tee, anchor]);
  lieRef.current = lie;
  greenRef.current = playing.green;
  targetRef.current = target;

  const holeKey = `${courseName}|${holeNum ?? ''}|${anchor.lat.toFixed(4)},${anchor.lon.toFixed(4)}`;
  const teeKey = pointKey(playing.tee);
  const greenKey = pointKey(playing.green);
  const lieKey = pointKey(lie);
  const aimKey = `${lieKey}>${greenKey}`;
  const targetKey = pointKey(target);
  const pinKey = pointKey(pin);
  const shotsKey = shots.map((shot) => `${shot.n}:${Number(shot.lat).toFixed(5)},${Number(shot.lon).toFixed(5)}`).join('|');
  const clubsKey = Array.isArray(clubs) ? clubs.map((club) => `${club?.club_type || club?.name}:${club?.carry_yards}`).join('|') : '';

  const pinPoint = livePin || pin;
  const backYards = lie && playing.back ? metersToYards(haversineMeters(lie, playing.back)) : NaN;
  const centerYards = lie && playing.green ? metersToYards(haversineMeters(lie, playing.green)) : NaN;
  const frontYards = lie && playing.front ? metersToYards(haversineMeters(lie, playing.front)) : NaN;
  const pinYards = lie && pinPoint ? metersToYards(haversineMeters(lie, pinPoint)) : NaN;
  const targetYards = lie && target ? metersToYards(haversineMeters(lie, target)) : NaN;
  const clubName = closestClubName(clubs, targetYards);

  commitPinRef.current = (point) => {
    if (!point) return;
    setPin(point);
    setLivePin(point);
    const from = lieRef.current;
    const meters = from ? haversineMeters(from, point) : null;
    const yards = meters == null ? null : metersToYards(meters);
    onPinChangeRef.current?.({ lat: point.lat, lon: point.lon, yards, meters });
  };

  const shotSeedRef = useRef(initialShots);
  shotSeedRef.current = initialShots;
  useEffect(() => {
    setPin(null);
    setLivePin(null);
    setTarget(null);
    setHazardReadout(null);
    setPlaceMode(null);
    setShots(Array.isArray(shotSeedRef.current) ? shotSeedRef.current : []);
    onPinChangeRef.current?.(null);
  }, [holeKey]);

  useEffect(() => {
    if (target || !lie || !playing.green) return;
    setTarget(interpolate(lie, playing.green, 0.42));
  }, [target, lie, playing.green, holeKey]);

  useEffect(() => {
    if (!pin || !lie) return;
    const meters = haversineMeters(lie, pin);
    onPinChangeRef.current?.({ lat: pin.lat, lon: pin.lon, yards: metersToYards(meters), meters });
  }, [lieKey, pinKey, pin, lie]);

  useEffect(() => {
    const next = featuresFromGeometry(geometry);
    setFeatures(next);
    if (!geometry) setFeatureStatus('Loading course features…');
    else setFeatureStatus(next.length ? `${next.length} course features` : 'Course features unavailable');
  }, [geometry]);

  useEffect(() => {
    if (viewMode !== 'green') {
      setSlopeImageUrl('');
      setSlopeInfo(null);
      return undefined;
    }
    const publicId = geometry?.publicId;
    const holeId = layoutHole?.holeId;
    if (!publicId && (holeId == null || holeId === '')) return undefined;
    let cancelled = false;
    fetchGreenSlope({
      publicId,
      holeId,
      holeNumber: holeNum,
      imageSizeType: 'Portrait',
    }).then((result) => {
      if (cancelled) return;
      const url = result?.imageUrl || result?.url || '';
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) setSlopeImageUrl(url);
      setSlopeInfo(result && typeof result === 'object' ? result : null);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [viewMode, geometry?.publicId, layoutHole?.holeId, holeNum]);

  useLayoutEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width > 0 && height > 0) {
        setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      }
      safeResize(mapRef.current);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    safeResize(map);
    const frame = requestAnimationFrame(() => safeResize(map));
    return () => cancelAnimationFrame(frame);
  }, [holeNum, viewMode, fullscreen, mapReady, size.width, size.height]);

  useEffect(() => {
    if (mapRef.current) return undefined;
    const container = mapContainerRef.current;
    if (!container || container.clientWidth < 2 || container.clientHeight < 2) return undefined;
    const centerPoint = openingCenter(centerRef.current, geometryRef.current, anchorRef.current);
    if (!centerPoint) return undefined;
    let map;
    let cancelled = false;
    let resizeTimer = 0;
    let swappedToEsri = false;
    const token = String(MAPBOX_TOKEN || '').trim();
    if (token) {
      mapboxgl.accessToken = token;
      installMapboxRtlPlugin();
    }
    ensureMapBackdrop();
    const mountOverlays = () => {
      if (mapRef.current !== map) return;
      safeResize(map);
      ensureOverlayLayers(map);
      ensureDispersionLayer(map);
      syncCourseFeatureLayers(map, courseFeatureCollection(geometryRef.current, holeNumRef.current));
      applyBasemapMode(map, modeRef.current === 'schematic', bgRestoreRef.current);
      setMapError('');
      setMapReady(true);
      try { setZoomLabel(String(Math.round(map.getZoom()))); } catch { /* style still settling */ }
    };
    const useEsri = () => {
      if (swappedToEsri || mapRef.current !== map) return;
      swappedToEsri = true;
      setMapError('');
      setMapReady(false);
      try {
        map.setStyle(esriImageryStyle());
        map.once('style.load', () => {
          mountOverlays();
          safeResize(map);
        });
      } catch (error) {
        setMapError(mapStatusText(error));
      }
    };
    try {
      map = new mapboxgl.Map({
        container,
        style: token ? 'mapbox://styles/mapbox/satellite-streets-v12' : esriImageryStyle(),
        center: centerPoint,
        zoom: 16.5,
        pitch: 0,
        ...(token ? { transformRequest: (url) => ({ url: rewriteMapboxUrl(url, token) }) } : {}),
      });
    } catch (error) {
      setMapError(mapStatusText(error));
      return undefined;
    }
    if (!token) swappedToEsri = true;
    requestAnimationFrame(() => safeResize(map));
    mapRef.current = map;
    map.dragRotate?.disable?.();
    map.touchZoomRotate?.disableRotation?.();
    map.keyboard?.disableRotation?.();
    map.on('style.load', () => {
      if (mapRef.current !== map) return;
      syncCourseFeatureLayers(map, courseFeatureCollection(geometryRef.current, holeNumRef.current));
    });
    map.on('load', () => {
      if (mapRef.current !== map) return;
      try { map.resize(); } catch { /* resize can race unmount */ }
      resizeTimer = window.setTimeout(() => {
        if (mapRef.current === map) safeResize(map);
      }, 150);
      mountOverlays();
    });
      map.on('zoom', () => {
        if (!cancelled) setZoomLabel(String(Math.round(map.getZoom())));
      });
      map.on('click', (event) => {
        if (cancelled) return;
        const point = { lat: event.lngLat.lat, lon: event.lngLat.lng };
        if (viewModeRef.current === 'green') {
          commitPinRef.current(point);
          return;
        }
        if (placeModeRef.current) {
          saveEndsRef.current(placeModeRef.current, point);
          onHolePointRef.current?.(holeNumRef.current, placeModeRef.current, point);
          placeModeRef.current = null;
          setPlaceMode(null);
          return;
        }
        let hits = [];
        try {
          const layers = ['hole-bunkers-fill', 'hole-water-fill'].filter((id) => map.getLayer(id));
          if (layers.length) hits = map.queryRenderedFeatures(event.point, { layers }) || [];
        } catch {
          hits = [];
        }
        if (hits.length) {
          const featureId = hits[0]?.properties?.id;
          const feature = (holeFeaturesRef.current || []).find((item) => item.id === featureId);
          const ring = feature?.rings?.[0];
          const from = lieRef.current;
          const kind = String(hits[0]?.layer?.id || '').includes('bunker') ? 'bunker' : 'water';
          if (ring && from) {
            let carry = Infinity;
            let clear = 0;
            for (const spot of ring) {
              const yards = metersToYards(haversineMeters(from, spot));
              if (yards < carry) carry = yards;
              if (yards > clear) clear = yards;
            }
            setHazardReadout({
              kind,
              carry: Number.isFinite(carry) ? carry : null,
              clear: Number.isFinite(clear) ? clear : null,
            });
            return;
          }
        }
        commitPinRef.current(point);
      });
      map.on('error', (event) => {
        if (!mapRef.current) return;
        if (!token || mapboxAuthFailure(event)) {
          useEsri();
          return;
        }
        if (!swappedToEsri) setMapError(mapStatusText(event?.error || event));
      });
  }, [size.width, size.height, openCenterKey]);

  useEffect(() => () => {
    const map = mapRef.current;
    mapRef.current = null;
    try { map?.remove(); } catch { /* unmount */ }
  }, []);

  useEffect(() => {
    const root = mapContainerRef.current;
    if (!root) return;
    root.querySelectorAll('.mapboxgl-ctrl-bottom-left, .mapboxgl-ctrl-bottom-right').forEach((el) => {
      el.style.bottom = fullscreen ? '5.5rem' : '0px';
    });
    root.querySelectorAll('.mapboxgl-ctrl-attrib').forEach((el) => {
      el.style.fontSize = '10px';
      el.style.maxWidth = '70vw';
      el.style.whiteSpace = 'normal';
    });
  }, [fullscreen, mapReady, size.height]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    syncCourseFeatureLayers(map, courseFeatureCollection(geometry, holeNum));
    setSourceData(map, 'hole-woods', polygonsFor(holeFeatures, 'woods'));
    setSourceData(map, 'hole-centerlines', linesFor(holeFeatures, 'hole'));
    applyBasemapMode(map, mode === 'schematic', bgRestoreRef.current);
  }, [mapReady, geometry, holeNum, holeFeatures, mode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    ensureOverlayLayers(map);
    ensureDispersionLayer(map);
    setSourceData(map, 'hole-approach', approachFc(lie, target, playing.green));
    setSourceData(map, 'hole-shots', shotsFc(shots, playing.tee));
    setSourceData(map, 'hole-dispersion', showDispersion ? dispersionFc(lie, target) : emptyFc());
  }, [mapReady, lie, target, playing.green, playing.tee, shots, lieKey, targetKey, greenKey, shotsKey, showDispersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    if (size.width < 40 || size.height < 40) return;
    const frameKey = `${frameCourseId}:${holeNum ?? ''}`;
    const greenCenter = finiteLngLat(layoutHole?.greenCenter) || (playing.green ? [playing.green.lon, playing.green.lat] : null);
    if (greenMapsOpen) {
      greenViewRef.current = true;
      if (greenCenter) {
        try {
          map.easeTo({ center: greenCenter, zoom: 19.3, pitch: 25, duration: 550 });
        } catch {
          setMapError('Could not frame this green.');
        }
      }
      return;
    }
    if (greenViewRef.current) {
      lastFramedHoleKeyRef.current = '';
      framedVectorRef.current = '';
      greenViewRef.current = false;
    }
    const holeFrame = frameHoleGeometry(layoutHole, holeFeatures);
    if (holeFrame) {
      if (lastFramedHoleKeyRef.current === frameKey && framedVectorRef.current === 'geometry') return;
      safeResize(map);
      try {
        map.fitBounds(holeFrame.bounds, {
          bearing: 0,
          pitch: 0,
          padding: HOLE_FIT_PADDING,
          duration: 500,
        });
        lastFramedHoleKeyRef.current = frameKey;
        framedVectorRef.current = 'geometry';
      } catch {
        setMapError('Could not frame this hole.');
      }
      return;
    }
    const tee = validPoint(playing.tee);
    const green = validPoint(playing.green);
    const plainSig = `plain:${pointKey(tee)}:${pointKey(green)}:${holeFeatures.length}`;
    if (lastFramedHoleKeyRef.current === frameKey && framedVectorRef.current === plainSig) return;
    const points = framePoints(holeFeatures, holeNum, tee, green);
    if (playing.front) points.push(playing.front);
    if (playing.back) points.push(playing.back);
    if (!points.length) return;
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const point of points) {
      if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) continue;
      west = Math.min(west, point.lon);
      east = Math.max(east, point.lon);
      south = Math.min(south, point.lat);
      north = Math.max(north, point.lat);
    }
    if (!Number.isFinite(west) || !Number.isFinite(south)) return;
    if (east - west < 0.00035) {
      west -= 0.00025;
      east += 0.00025;
    }
    if (north - south < 0.00035) {
      south -= 0.00025;
      north += 0.00025;
    }
    safeResize(map);
    try {
        map.fitBounds(new mapboxgl.LngLatBounds([west, south], [east, north]), {
        bearing: 0,
        pitch: 0,
        padding: HOLE_FIT_PADDING,
        duration: 500,
      });
      lastFramedHoleKeyRef.current = frameKey;
      framedVectorRef.current = plainSig;
    } catch {
      setMapError('Could not frame this hole.');
    }
  }, [mapReady, frameCourseId, holeNum, layoutHole, holeFeatures, playing, size.width, size.height, viewMode, greenMapsOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return undefined;
    const markers = [];
    const add = (marker) => {
      markers.push(marker);
      return marker;
    };

    if (playing.tee) {
      const teeMark = markerEl('min-height:22px;padding:0 6px;border-radius:9999px;background:#10B981;color:#0B0D0C;border:2px solid #fff;display:flex;align-items:center;font-size:10px;font-weight:800;pointer-events:none;white-space:nowrap');
      teeMark.textContent = 'Tee';
      add(new mapboxgl.Marker({ element: teeMark, anchor: 'center' }).setLngLat([playing.tee.lon, playing.tee.lat]).addTo(map));
    }
    const pinEnd = pin || playing.green;
    if (playing.tee && pinEnd) {
      const yards = metersToYards(haversineMeters(playing.tee, pinEnd));
      const callout = markerEl('pointer-events:none;background:rgba(11,13,12,0.88);color:#FFFFFF;border:1px solid rgba(255,255,255,0.85);border-radius:9999px;padding:2px 8px;font-size:12px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap');
      callout.className = 'tabular-nums';
      callout.textContent = Number.isFinite(yards) ? formatDistance(yards) : '—';
      const mid = interpolate(playing.tee, pinEnd, pin ? 0.62 : 0.55);
      add(new mapboxgl.Marker({ element: callout, anchor: 'center' }).setLngLat([mid.lon, mid.lat]).addTo(map));
    }
    [
      ['F', playing.front],
      ['Center Green', playing.green],
      ['B', playing.back],
    ].forEach(([label, point]) => {
      if (!point) return;
      const el = markerEl('min-height:22px;padding:0 6px;border-radius:9999px;background:#0B0D0C;color:#10B981;border:1px solid #10B981;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;pointer-events:none;white-space:nowrap');
      el.textContent = label;
      add(new mapboxgl.Marker({ element: el, anchor: 'center' }).setLngLat([point.lon, point.lat]).addTo(map));
    });
    holeFeatures.filter((feature) => feature.kind === 'water').slice(0, 4).forEach((feature) => {
      const ring = feature.rings?.[0];
      if (!ring?.length || !lie) return;
      let lat = 0;
      let lon = 0;
      let carry = Infinity;
      for (const spot of ring) {
        lat += spot.lat;
        lon += spot.lon;
        const yards = metersToYards(haversineMeters(lie, spot));
        if (yards < carry) carry = yards;
      }
      const badge = markerEl('pointer-events:none;background:rgba(11,13,12,0.82);color:#38BDF8;border:1px solid #EF4444;border-radius:9999px;padding:1px 6px;font-size:10px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap');
      badge.textContent = Number.isFinite(carry) ? formatDistance(carry) : '—';
      add(new mapboxgl.Marker({ element: badge, anchor: 'center' })
        .setLngLat([lon / ring.length, lat / ring.length])
        .addTo(map));
    });
    if (target && lie && playing.green) {
      const label = markerEl('pointer-events:none;background:rgba(11,13,12,0.82);color:#10B981;border:1px solid rgba(255,255,255,0.18);border-radius:9999px;padding:2px 8px;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap');
      label.textContent = legLabel(metersToYards(haversineMeters(lie, target)), clubs, formatDistance);
      const mid = interpolate(lie, target, 0.5);
      const clubMarker = add(new mapboxgl.Marker({ element: label, anchor: 'bottom', offset: [0, -10] })
        .setLngLat([mid.lon, mid.lat])
        .addTo(map));
      clubMarkerRef.current = clubMarker;
      const handle = add(new mapboxgl.Marker({
        element: markerEl('width:28px;height:28px;border-radius:9999px;border:2px solid #10B981;background:rgba(16,185,129,0.35);box-shadow:0 0 0 6px rgba(16,185,129,0.18);cursor:grab'),
        anchor: 'center',
        draggable: true,
      }).setLngLat([target.lon, target.lat]).addTo(map));
      handle.on('drag', () => {
        const ll = handle.getLngLat();
        const point = { lat: ll.lat, lon: ll.lng };
        const from = lieRef.current;
        setSourceData(map, 'hole-approach', approachFc(from, point, greenRef.current));
        if (!from) return;
        const middle = interpolate(from, point, 0.5);
        clubMarker.setLngLat([middle.lon, middle.lat]);
        const yards = metersToYards(haversineMeters(from, point));
        label.textContent = legLabel(yards, clubsRef.current, formatRef.current);
      });
      handle.on('dragend', () => {
        const ll = handle.getLngLat();
        const point = { lat: ll.lat, lon: ll.lng };
        setTarget(point);
        const from = lieRef.current;
        if (!from) return;
        const meters = haversineMeters(from, point);
        const yards = metersToYards(meters);
        onReticleChangeRef.current?.({
          lat: point.lat,
          lon: point.lon,
          meters,
          yards,
          club: closestClubName(clubsRef.current, yards),
        });
      });
    }
    if (pin) {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;cursor:grab';
      const flag = markerEl('width:18px;height:18px;background:#D4AF37;border:2px solid #0B0D0C;border-radius:2px 10px 10px 10px');
      const text = markerEl('margin-top:2px;background:#0B0D0C;color:#fff;border-radius:9999px;padding:1px 6px;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap');
      if (lie) text.textContent = formatDistance(metersToYards(haversineMeters(lie, pin)));
      wrap.append(flag, text);
      const flagMarker = add(new mapboxgl.Marker({ element: wrap, anchor: 'bottom', draggable: true })
        .setLngLat([pin.lon, pin.lat])
        .addTo(map));
      flagMarker.on('drag', () => {
        const ll = flagMarker.getLngLat();
        const point = { lat: ll.lat, lon: ll.lng };
        const from = lieRef.current;
        setLivePin(point);
        if (!from) return;
        const meters = haversineMeters(from, point);
        const yards = metersToYards(meters);
        text.textContent = formatRef.current(yards);
        onPinChangeRef.current?.({ lat: point.lat, lon: point.lon, yards, meters });
      });
      flagMarker.on('dragend', () => {
        const ll = flagMarker.getLngLat();
        commitPinRef.current({ lat: ll.lat, lon: ll.lng });
      });
    }
    for (const shot of shots) {
      const el = markerEl('min-width:22px;height:22px;padding:0 4px;border-radius:9999px;background:#D4AF37;color:#0B0D0C;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;font-variant-numeric:tabular-nums;border:1px solid #0B0D0C');
      el.textContent = String(shot.n);
      add(new mapboxgl.Marker({ element: el, anchor: 'center' }).setLngLat([shot.lon, shot.lat]).addTo(map));
    }

    return () => {
      clubMarkerRef.current = null;
      markers.forEach((marker) => marker.remove());
    };
  }, [mapReady, targetKey, pinKey, shotsKey, lieKey, greenKey, distanceUnit, clubsKey, clubs, formatDistance, lie, pin, playing.tee, playing.green, playing.front, playing.back, shots, target, holeFeatures]);

  const gpsMarkerRef = useRef(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return undefined;
    ensureGpsPulse();
    const marker = new mapboxgl.Marker({
      element: markerEl('width:12px;height:12px;border-radius:9999px;background:#38BDF8;border:2px solid #10B981;animation:turn-gps-pulse 1.6s infinite;pointer-events:none'),
      anchor: 'center',
    }).setLngLat(map.getCenter()).addTo(map);
    marker.getElement().style.display = 'none';
    gpsMarkerRef.current = marker;
    return () => {
      marker.remove();
      if (gpsMarkerRef.current === marker) gpsMarkerRef.current = null;
    };
  }, [mapReady]);

  useEffect(() => {
    const marker = gpsMarkerRef.current;
    if (!marker) return;
    if (!gpsDot) {
      marker.getElement().style.display = 'none';
      return;
    }
    marker.getElement().style.display = '';
    marker.setLngLat([gpsDot.lon, gpsDot.lat]);
  }, [mapReady, gpsDot]);

  useEffect(() => {
    if (!fullscreen || !navigator.geolocation) return undefined;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const next = validPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        if (!next) return;
        setGpsDot(next);
        onLivePositionRef.current?.(next);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 }
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [fullscreen]);

  useEffect(() => {
    onYardageRef.current?.({
      frontYards: Number.isFinite(frontYards) ? frontYards : null,
      centerYards: Number.isFinite(centerYards) ? centerYards : null,
      backYards: Number.isFinite(backYards) ? backYards : null,
      pinYards: Number.isFinite(pinYards) ? pinYards : null,
      bearingDeg: playing.surveyed && playing.tee && playing.green ? playing.bearing : null,
    });
  }, [frontYards, centerYards, backYards, pinYards, teeKey, greenKey, playing.tee, playing.green]);

  const markShotRef = useRef(null);
  const markPinRef = useRef(null);
  useEffect(() => {
    onRegisterRef.current?.({
      markShot: () => markShotRef.current?.(),
      setPin: () => markPinRef.current?.(),
    });
  }, [holeKey, mapReady]);

  const wantsLive = typeof onLivePosition === 'function';
  useEffect(() => {
    if (!wantsLive || !navigator.geolocation) return undefined;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const next = validPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        if (next) onLivePositionRef.current?.(next);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 }
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [wantsLive]);

  const useMyGps = () => {
    if (!navigator.geolocation) {
      setGpsNote('GPS unavailable — using the tee');
      return;
    }
    setGpsNote('Locating…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = validPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        if (!next) {
          setGpsNote('GPS unavailable — using the tee');
          return;
        }
        setGpsOrigin(next);
        setGpsNote('GPS lie set');
        onLivePositionRef.current?.(next);
      },
      () => setGpsNote('GPS unavailable — using the tee'),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  };

  const markShot = () => {
    const point = targetRef.current;
    const previous = shotsRef.current[shotsRef.current.length - 1] || lieRef.current;
    if (!point || !previous) return;
    const meters = haversineMeters(previous, point);
    const yards = metersToYards(meters);
    const club = closestClubName(clubsRef.current, yards);
    const next = [...shotsRef.current, {
      n: shotsRef.current.length + 1,
      lat: point.lat,
      lon: point.lon,
      yards,
      meters,
      ...(club ? { club } : {}),
    }];
    setShots(next);
    onShotsChangeRef.current?.(next);
    const green = greenRef.current;
    if (green) setTarget(interpolate(point, green, 0.42));
  };
  markShotRef.current = markShot;

  const markPin = () => {
    commitPinRef.current(greenRef.current || lieRef.current);
  };
  markPinRef.current = markPin;

  const zoomBy = (delta) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 200 });
  };

  const holeLabel = holeNum != null
    ? `Hole ${holeNum}${hole?.par ? ` · Par ${hole.par}` : ''}`
    : 'Hole map';
  const originLabel = validPoint(gpsDot) ? 'From GPS' : validPoint(gpsOrigin) ? 'From GPS' : validPoint(origin) ? 'From lie' : 'From tee';
  const controlBottom = '2.25rem';

  return (
    <section
      className={fullscreen
        ? 'h-full min-h-[100dvh] w-full overflow-hidden bg-[#0B0D0C]'
        : 'relative w-full max-w-md overflow-hidden rounded-2xl border'}
      style={fullscreen ? undefined : { backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      aria-label="Satellite hole map"
    >
      {!fullscreen && (
        <div className="flex shrink-0 items-start justify-between gap-2 px-3 pb-2 pt-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{courseName || 'Satellite hole map'}</div>
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{holeLabel}</div>
          </div>
        </div>
      )}

      <div className={fullscreen ? 'h-full min-h-[100dvh] w-full' : 'relative h-[320px] w-full'}>
        {startupCenter ? (
          <div
            ref={mapContainerRef}
            className={fullscreen ? 'pointer-events-auto h-full min-h-[100dvh] w-full' : 'pointer-events-auto absolute inset-0 h-full w-full'}
            style={{ backgroundColor: '#0E1A14' }}
          />
        ) : (
          <div className="flex h-full min-h-[240px] items-center justify-center bg-[#0B0D0C] px-6 text-center">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#10B981]">The Turn</div>
              <p className="mt-2 text-sm font-semibold text-white">This course does not have a map location yet.</p>
            </div>
          </div>
        )}
        {startupCenter && mapError ? (
          <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center">
            <p className="max-w-md rounded-full border border-white/20 bg-[#131715] px-4 py-2 text-center text-[12px] font-semibold leading-snug text-white shadow-lg">
              {mapError}
            </p>
          </div>
        ) : null}

      {startupCenter ? (
      <div className="pointer-events-none absolute inset-0 z-20">
        {!fullscreen && (
        <div className="pointer-events-none absolute left-1/2 top-2 flex -translate-x-1/2 gap-1.5">
          {[
            ['Back', backYards, false],
            ['Center', centerYards, true],
            ['Front', frontYards, false],
          ].map(([label, yards, emerald]) => (
            <div
              key={label}
              className={`min-h-[44px] min-w-[4.5rem] rounded-full border px-3 py-1 text-center backdrop-blur-md ${
                emerald
                  ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]'
                  : 'border-white/25 bg-[#0B0D0C]/55 text-white'
              }`}
            >
              <div className={`text-[10px] font-semibold uppercase tracking-wider ${emerald ? 'text-[#0B0D0C]/80' : 'text-white/70'}`}>{label}</div>
              <div className="tabular-nums text-sm font-bold leading-tight">{showDistance(yards, formatDistance)}</div>
            </div>
          ))}
        </div>
        )}

        <div className={`absolute flex flex-col gap-1.5 ${fullscreen ? 'left-2 top-28' : 'right-2 top-2'}`}>
          <div className="pointer-events-auto flex overflow-hidden rounded-full border border-white/20 bg-[#0B0D0C]/75 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setMode('satellite')}
              aria-pressed={mode === 'satellite'}
              className="min-h-[44px] px-3 text-[11px] font-semibold text-white"
              style={{ backgroundColor: mode === 'satellite' ? '#10B981' : 'transparent', color: mode === 'satellite' ? '#0B0D0C' : '#fff' }}
            >
              Satellite
            </button>
            <button
              type="button"
              onClick={() => setMode('schematic')}
              aria-pressed={mode === 'schematic'}
              className="min-h-[44px] px-3 text-[11px] font-semibold"
              style={{ backgroundColor: mode === 'schematic' ? '#10B981' : 'transparent', color: mode === 'schematic' ? '#0B0D0C' : '#fff' }}
            >
              Schematic
            </button>
          </div>
          <div className="pointer-events-auto ml-auto flex flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0B0D0C]/80 text-white backdrop-blur-md">
            <button type="button" className="min-h-[44px] min-w-[44px] text-lg font-semibold leading-none" aria-label="Zoom in" onClick={() => zoomBy(1)}>+</button>
            <div className="border-y border-white/15 text-center text-[10px] tabular-nums">{zoomLabel}</div>
            <button type="button" className="min-h-[44px] min-w-[44px] text-lg font-semibold leading-none" aria-label="Zoom out" onClick={() => zoomBy(-1)}>−</button>
          </div>
        </div>

        {fullscreen && !playing.locked && (!playing.surveyed || !playing.tee || !playing.green) ? (
          <div className="pointer-events-auto absolute bottom-28 left-2 flex gap-1.5">
            <button
              type="button"
              onClick={() => setPlaceMode((mode) => (mode === 'tee' ? null : 'tee'))}
              className="min-h-[44px] rounded-2xl px-3 text-xs font-semibold backdrop-blur-md"
              style={{ backgroundColor: placeMode === 'tee' ? '#10B981' : 'rgba(11,13,12,0.85)', color: placeMode === 'tee' ? '#0B0D0C' : '#fff' }}
            >
              Set tee
            </button>
            <button
              type="button"
              onClick={() => setPlaceMode((mode) => (mode === 'green' ? null : 'green'))}
              className="min-h-[44px] rounded-2xl px-3 text-xs font-semibold backdrop-blur-md"
              style={{ backgroundColor: placeMode === 'green' ? '#D4AF37' : 'rgba(11,13,12,0.85)', color: placeMode === 'green' ? '#0B0D0C' : '#fff' }}
            >
              Set green
            </button>
          </div>
        ) : null}
        {greenMapsOpen ? (
          <div className="pointer-events-none absolute left-2 z-30 w-44 rounded-2xl border border-white/15 bg-[#0B0D0C]/90 p-3 text-white backdrop-blur-md" style={{ top: fullscreen ? '7.5rem' : '3.5rem' }}>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">Green</div>
            <div className="mt-1 space-y-0.5 text-xs">
              {[
                ['Front', frontYards],
                ['Middle', centerYards],
                ['Back', backYards],
              ].map(([label, yards]) => (
                <div key={label} className="flex items-center justify-between gap-2">
                  <span className="text-white/70">{label}</span>
                  <span className="tabular-nums font-semibold">{showDistance(yards, formatDistance)}</span>
                </div>
              ))}
            </div>
            {breakDirection(slopeInfo) ? (
              <div className="mt-2 text-sm font-semibold text-[#6EE7B7]" aria-label="Break">
                {breakDirection(slopeInfo) === 'left' ? '←' : null}
                {breakDirection(slopeInfo) === 'right' ? '→' : null}
                {breakDirection(slopeInfo) === 'front' ? '↓' : null}
                {breakDirection(slopeInfo) === 'back' ? '↑' : null}
                <span className="ml-1 text-[10px] uppercase tracking-wider">{breakDirection(slopeInfo)}</span>
              </div>
            ) : null}
            <div className="mt-2 text-[11px] text-white/70">
              {slopeBadge(slopeInfo) ? (
                <span className="rounded-full border border-[#10B981]/50 px-2 py-0.5 font-semibold text-[#6EE7B7]">{slopeBadge(slopeInfo)}</span>
              ) : (
                <span>Slope unavailable</span>
              )}
            </div>
            {slopeImageUrl ? (
              <img src={slopeImageUrl} alt="" className="mt-2 h-24 w-full rounded-xl object-cover" onError={() => setSlopeImageUrl('')} />
            ) : null}
          </div>
        ) : null}
        {hazardReadout ? (
          <div className="pointer-events-none absolute bottom-24 left-2 rounded-2xl border border-white/15 bg-[#0B0D0C]/85 px-3 py-2 text-white backdrop-blur-md">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#D4AF37]">
              {hazardReadout.kind === 'bunker' ? 'Bunker' : 'Carry'}
            </div>
            <div className="tabular-nums text-sm font-semibold">
              {hazardReadout.kind === 'bunker'
                ? `${showDistance(hazardReadout.carry, formatDistance)} carry · ${showDistance(hazardReadout.clear, formatDistance)} clear`
                : showDistance(hazardReadout.carry, formatDistance)}
            </div>
          </div>
        ) : null}
        {!fullscreen && (
        <div className="absolute left-2 flex max-w-[70%] flex-wrap gap-1.5" style={{ bottom: controlBottom }}>
          <button
            type="button"
            onClick={markShot}
            disabled={!target}
            className="pointer-events-auto min-h-[44px] rounded-full bg-[#0B0D0C]/85 px-3 text-xs font-semibold text-[#D4AF37] backdrop-blur-md disabled:opacity-40"
          >
            Mark Shot
          </button>
          <button
            type="button"
            onClick={markPin}
            className="pointer-events-auto min-h-[44px] rounded-full bg-[#0B0D0C]/85 px-3 text-xs font-semibold text-white backdrop-blur-md"
          >
            Mark Today&apos;s Pin
          </button>
          {fullscreen && (
            <button
              type="button"
              onClick={useMyGps}
              className="pointer-events-auto min-h-[44px] rounded-full bg-[#0B0D0C]/85 px-3 text-xs font-semibold text-white backdrop-blur-md"
            >
              Use my GPS
            </button>
          )}
          <div className="pointer-events-none min-h-[44px] rounded-full bg-[#0B0D0C]/75 px-3 py-1 text-white backdrop-blur-md">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#D4AF37]">Pin</div>
            <div className="tabular-nums text-sm font-bold leading-tight">{showDistance(pinYards, formatDistance)}</div>
          </div>
        </div>
        )}

        {!mapReady && !mapError && (
          <div className="pointer-events-none absolute left-3 top-1/2 text-xs font-semibold text-white/80">Loading satellite…</div>
        )}
        <p className="sr-only">{featureStatus}. {clubName ? `${clubName} to target.` : ''}</p>
      </div>
      ) : null}
      </div>

      {!fullscreen && (
        <div className="flex shrink-0 items-center justify-between gap-3 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>To pin</div>
            <div className="tabular-nums text-lg font-semibold leading-tight">
              {Number.isFinite(pinYards) ? formatDistance(pinYards) : 'Tap the map to drop a pin'}
            </div>
            <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
              {originLabel}{gpsNote ? ` · ${gpsNote}` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={useMyGps}
            className="min-h-[44px] shrink-0 rounded-xl border px-3 py-2 text-[11px] font-semibold"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            Use my GPS
          </button>
        </div>
      )}

      {!fullscreen && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-3 text-[10px]" style={{ color: 'var(--text-secondary)' }}>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-[#10B981]" />Fairway</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-[#10B981]" />Green</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: '#D4AF37' }} />Bunker</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-sky-400" />Water</span>
          <span className="truncate">{featureStatus}</span>
        </div>
      )}
    </section>
  );
}
