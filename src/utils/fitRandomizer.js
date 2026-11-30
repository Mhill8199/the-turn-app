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
export function randomizeFit({ closet = [], mode = 'easy', previous = null } = {}) {
  const safeMode = mode === 'hard' ? 'hard' : 'easy';
  const pools = FIT_SLOTS.map((slot) => poolForSlot(slot, closet, safeMode));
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
