/** Slots for a complete playable fit. Footwear and headwear use closet categories shoes and hat. */
export const FIT_SLOTS = [
  { key: 'top', category: 'top', label: 'Top' },
  { key: 'layer', category: 'layer', label: 'Layer' },
  { key: 'bottom', category: 'bottom', label: 'Bottom' },
  { key: 'footwear', category: 'shoes', label: 'Footwear' },
  { key: 'headwear', category: 'hat', label: 'Headwear' },
];

const DEFAULTS = {
  top: [
    { id: 'default-top-white', category: 'top', brand: 'Closet', name: 'White Performance Polo', hex: '#F4F4F2', weather: 'warm', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-top-navy', category: 'top', brand: 'Closet', name: 'Navy Performance Polo', hex: '#1B2A4A', weather: 'all', vibe: 'classic', lastWornDays: 99, imageUrl: null },
  ],
  layer: [
    { id: 'default-layer-vest', category: 'layer', brand: 'Closet', name: 'Stone Quarter-Zip Vest', hex: '#D6CFC2', weather: 'warm', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-layer-qzip', category: 'layer', brand: 'Closet', name: 'Heather Quarter-Zip', hex: '#8E9399', weather: 'all', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-layer-pullover', category: 'layer', brand: 'Closet', name: 'Navy Stay-On Pullover', hex: '#1B2A4A', weather: 'cool', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-layer-fleece', category: 'layer', brand: 'Closet', name: 'Charcoal Heavy Fleece', hex: '#3A3F44', weather: 'cool', vibe: 'classic', lastWornDays: 99, imageUrl: null },
  ],
  bottom: [
    { id: 'default-bottom-shorts', category: 'bottom', brand: 'Closet', name: 'Stone Chino Shorts', hex: '#D6CFC2', weather: 'hot', vibe: 'resort', lastWornDays: 99, imageUrl: null },
    { id: 'default-bottom-pants', category: 'bottom', brand: 'Closet', name: 'Obsidian Golf Pants', hex: '#1A1D20', weather: 'cool', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-bottom-taper', category: 'bottom', brand: 'Closet', name: 'Navy Tapered Trousers', hex: '#1B2A4A', weather: 'all', vibe: 'classic', lastWornDays: 99, imageUrl: null },
  ],
  footwear: [
    { id: 'default-shoes-white', category: 'shoes', brand: 'Closet', name: 'White Spikeless Shoes', hex: '#F8F8F6', weather: 'all', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-shoes-grey', category: 'shoes', brand: 'Closet', name: 'Grey Tour Shoes', hex: '#8E9399', weather: 'all', vibe: 'bold', lastWornDays: 99, imageUrl: null },
  ],
  headwear: [
    { id: 'default-hat-white', category: 'hat', brand: 'Closet', name: 'White Rope Hat', hex: '#F9F9F7', weather: 'hot', vibe: 'resort', lastWornDays: 99, imageUrl: null },
    { id: 'default-hat-stone', category: 'hat', brand: 'Closet', name: 'Stone Tour Cap', hex: '#D6CFC2', weather: 'all', vibe: 'classic', lastWornDays: 99, imageUrl: null },
    { id: 'default-hat-navy', category: 'hat', brand: 'Closet', name: 'Navy Stay-On Cap', hex: '#1B2A4A', weather: 'cool', vibe: 'classic', lastWornDays: 99, imageUrl: null },
  ],
};

function layerKind(item) {
  const name = `${item?.name || ''} ${item?.brand || ''}`.toLowerCase();
  if (/pullover|heavy|sweater|fleece/.test(name) || item?.weather === 'cool') return 'stay';
  if (/vest|quarter-zip|quarter zip|q-zip/.test(name) || item?.weather === 'warm' || item?.weather === 'hot') return 'shed';
  return 'either';
}

const RAIN_PROB = 40;

function itemText(item) {
  return `${item?.name || ''} ${item?.brand || ''}`.toLowerCase();
}

function isShorts(item) {
  return /short/.test(itemText(item));
}

function isLongPants(item) {
  return /pant|trouser/.test(itemText(item)) && !isShorts(item);
}

function isJacketOrQuarterZip(item) {
  return /jacket|quarter[\s-]?zip|q-zip/.test(itemText(item));
}

function isColdLayer(item) {
  return isJacketOrQuarterZip(item) || /pullover|fleece|sweater/.test(itemText(item));
}

function isWindResistant(item) {
  return /wind|shell|jacket|windbreaker/.test(itemText(item));
}

function isBreathablePolo(item) {
  return /polo/.test(itemText(item)) && item?.weather !== 'cool';
}

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function knownWeather(weather) {
  if (!weather || weather.unavailable === true) return null;
  const tempF = finiteOrNull(weather.tempF);
  const windMph = finiteOrNull(weather.windMph);
  const precipProb = finiteOrNull(weather.precipProb);
  if (tempF == null && windMph == null && precipProb == null) return null;
  return { tempF, windMph, precipProb };
}

/** Cold, wind, or rain is Stay-On ("hard"). Warm and dry is Quick-Shed ("easy"). */
export function layeringModeForWeather(weather) {
  const sample = knownWeather(weather);
  if (!sample) return null;
  const cold = sample.tempF != null && sample.tempF < 62;
  const windy = sample.windMph != null && sample.windMph >= 15;
  const rain = sample.precipProb != null && sample.precipProb >= RAIN_PROB;
  return cold || windy || rain ? 'hard' : 'easy';
}

/** Temperatures the outfit picker can trust. Unavailable forecasts stay null. */
export function outfitWeatherFromForecast(forecast) {
  if (!forecast || forecast.source !== 'open-meteo') return null;
  return knownWeather(forecast);
}

export function fitWeatherNote(weather) {
  const sample = knownWeather(weather);
  const mode = layeringModeForWeather(sample);
  if (!sample || !mode) return '';
  const bits = [];
  if (sample.tempF != null) bits.push(`${Math.round(sample.tempF)}°F`);
  if (sample.windMph != null) bits.push(`${Math.round(sample.windMph)} mph wind`);
  if (sample.precipProb != null && sample.precipProb >= RAIN_PROB) {
    bits.push(`${Math.round(sample.precipProb)}% chance of rain`);
  }
  const why = [];
  if (sample.tempF != null && sample.tempF < 62) why.push('long pants and a jacket or quarter-zip');
  if (sample.windMph != null && sample.windMph >= 15) why.push('prefer a wind-resistant layer');
  if (sample.tempF != null && sample.tempF >= 74) why.push('shorts and a breathable polo');
  if (sample.precipProb != null && sample.precipProb >= RAIN_PROB) why.push('layers that can stay on in the rain');
  if (!why.length) {
    why.push(mode === 'hard' ? 'layers that stay on' : 'light layers for mild, dry weather');
  }
  const label = mode === 'hard' ? 'Stay-On' : 'Quick-Shed';
  return `${bits.join(' · ')} — ${why.join(', ')}. ${label}.`;
}

function preferredPieces(slot, closet, predicate) {
  const owned = (closet || []).filter((item) => (
    item && item.category === slot.category && item.id && item.name && predicate(item)
  ));
  if (owned.length) return owned;
  return (DEFAULTS[slot.key] || []).filter(predicate).map((item) => ({ ...item }));
}

function applyWeatherPreferences(pools, closet, weather) {
  const sample = knownWeather(weather);
  if (!sample) return pools;
  const next = pools.slice();
  const slotIndex = (key) => FIT_SLOTS.findIndex((slot) => slot.key === key);
  const usePreferred = (key, predicate) => {
    const index = slotIndex(key);
    if (index < 0) return;
    const preferred = preferredPieces(FIT_SLOTS[index], closet, predicate);
    if (preferred.length) next[index] = preferred;
  };

  if (sample.tempF != null && sample.tempF < 62) {
    usePreferred('bottom', isLongPants);
    const layerIndex = slotIndex('layer');
    if (layerIndex >= 0) {
      const jackets = preferredPieces(FIT_SLOTS[layerIndex], closet, isJacketOrQuarterZip);
      const coldLayers = jackets.length ? jackets : preferredPieces(FIT_SLOTS[layerIndex], closet, isColdLayer);
      if (coldLayers.length) next[layerIndex] = coldLayers;
    }
  } else if (sample.tempF != null && sample.tempF >= 74) {
    usePreferred('bottom', isShorts);
    usePreferred('top', isBreathablePolo);
  }

  if (sample.windMph != null && sample.windMph >= 15) {
    usePreferred('layer', isWindResistant);
  }
  return next;
}

/** Quick-Shed is internal mode "easy". Stay-On is internal mode "hard". */
export function matchesLayerMode(item, mode) {
  if (!item) return false;
  if (item.category === 'layer') {
    const kind = layerKind(item);
    if (mode === 'hard') return kind !== 'shed';
    return kind !== 'stay';
  }
  if (mode === 'hard') return item.weather !== 'hot';
  return item.weather !== 'cool';
}

function poolForSlot(slot, closet, mode) {
  const owned = (closet || []).filter((item) => item && item.category === slot.category && item.id && item.name);
  const matched = owned.filter((item) => matchesLayerMode(item, mode));
  const pool = [...matched];
  const seen = new Set(pool.map((item) => item.id));
  if (pool.length < 2) {
    const extras = (DEFAULTS[slot.key] || []).filter((item) => matchesLayerMode(item, mode));
    for (const extra of extras) {
      if (seen.has(extra.id)) continue;
      pool.push({ ...extra });
      seen.add(extra.id);
    }
  }
  if (pool.length < 1) {
    for (const extra of DEFAULTS[slot.key] || []) {
      if (seen.has(extra.id)) continue;
      pool.push({ ...extra });
      seen.add(extra.id);
    }
  }
  return pool;
}

function draw(pools) {
  const fit = {};
  FIT_SLOTS.forEach((slot, index) => {
    const pool = pools[index];
    fit[slot.key] = pool[Math.floor(Math.random() * pool.length)];
  });
  return fit;
}

export function combinationKey(fit) {
  if (!fit) return '';
  return FIT_SLOTS.map((slot) => fit[slot.key]?.id || '').join('|');
}

export function fitPieces(fit) {
  if (!fit) return [];
  return FIT_SLOTS.map((slot) => fit[slot.key]).filter(Boolean);
}

/**
 * Pick one piece per slot. When any slot has at least two choices, the result
 * is never the same five-piece combination as `previous`.
 */
export function randomizeFit({ closet = [], mode = 'easy', previous = null, weather = null } = {}) {
  const safeMode = mode === 'hard' ? 'hard' : 'easy';
  const pools = applyWeatherPreferences(
    FIT_SLOTS.map((slot) => poolForSlot(slot, closet, safeMode)),
    closet,
    weather,
  );
  const canVary = pools.some((pool) => pool.length >= 2);
  const previousKey = combinationKey(previous);
  let fit = draw(pools);
  if (canVary && previousKey) {
    for (let attempt = 0; attempt < 8 && combinationKey(fit) === previousKey; attempt += 1) {
      fit = draw(pools);
    }
    if (combinationKey(fit) === previousKey) {
      const index = pools.findIndex((pool) => pool.length >= 2);
      if (index >= 0) {
        const slot = FIT_SLOTS[index];
        const alternate = pools[index].find((item) => item.id !== previous?.[slot.key]?.id);
        if (alternate) fit = { ...fit, [slot.key]: alternate };
      }
    }
  }
  return fit;
}
