export const GOLF_BALL_CATEGORIES = ['Tour Urethane', 'Soft & Feel', 'Distance & Value'];

export const GOLF_BALL_FINISHES = ['White', 'High-Vis Yellow', 'Matte / Alignment'];

/** Older profiles stored this finish label. Readers show it as Matte / Alignment. */
export const LEGACY_GOLF_BALL_FINISH = 'Matte / Divide';

export const CUSTOM_GOLF_BALL = 'Custom';

export const POPULAR_GOLF_BALLS = [
  { name: 'Titleist Pro V1', brand: 'Titleist', model: 'Pro V1', category: 'Tour Urethane', feel: 'Mid', compression: 87 },
  { name: 'Titleist Pro V1x', brand: 'Titleist', model: 'Pro V1x', category: 'Tour Urethane', feel: 'Firm', compression: 99 },
  { name: 'Titleist Pro V1 Left Dot', brand: 'Titleist', model: 'Pro V1 Left Dot', category: 'Tour Urethane', feel: 'Soft', compression: 72 },
  { name: 'Titleist Pro V1x Left Dash', brand: 'Titleist', model: 'Pro V1x Left Dash', category: 'Tour Urethane', feel: 'Firm', compression: 104 },
  { name: 'Titleist AVX', brand: 'Titleist', model: 'AVX', category: 'Tour Urethane', feel: 'Soft', compression: 80 },
  { name: 'Callaway Chrome Tour', brand: 'Callaway', model: 'Chrome Tour', category: 'Tour Urethane', feel: 'Mid', compression: 88 },
  { name: 'Callaway Chrome Tour X', brand: 'Callaway', model: 'Chrome Tour X', category: 'Tour Urethane', feel: 'Firm', compression: 98 },
  { name: 'Callaway Chrome Tour Triple Diamond', brand: 'Callaway', model: 'Chrome Tour Triple Diamond', category: 'Tour Urethane', feel: 'Firm', compression: 95 },
  { name: 'Callaway Chrome Soft', brand: 'Callaway', model: 'Chrome Soft', category: 'Tour Urethane', feel: 'Soft', compression: 75 },
  { name: 'TaylorMade TP5', brand: 'TaylorMade', model: 'TP5', category: 'Tour Urethane', feel: 'Mid', compression: 85 },
  { name: 'TaylorMade TP5x', brand: 'TaylorMade', model: 'TP5x', category: 'Tour Urethane', feel: 'Firm', compression: 97 },
  { name: 'TaylorMade Tour Response', brand: 'TaylorMade', model: 'Tour Response', category: 'Tour Urethane', feel: 'Soft', compression: 70 },
  { name: 'Srixon Z-Star', brand: 'Srixon', model: 'Z-Star', category: 'Tour Urethane', feel: 'Mid', compression: 88 },
  { name: 'Srixon Z-Star XV', brand: 'Srixon', model: 'Z-Star XV', category: 'Tour Urethane', feel: 'Firm', compression: 102 },
  { name: 'Srixon Z-Star Diamond', brand: 'Srixon', model: 'Z-Star Diamond', category: 'Tour Urethane', feel: 'Mid', compression: 90 },
  { name: 'Srixon Q-Star Tour', brand: 'Srixon', model: 'Q-Star Tour', category: 'Tour Urethane', feel: 'Soft', compression: 72 },
  { name: 'Bridgestone Tour B X', brand: 'Bridgestone', model: 'Tour B X', category: 'Tour Urethane', feel: 'Firm', compression: 94 },
  { name: 'Bridgestone Tour B XS', brand: 'Bridgestone', model: 'Tour B XS', category: 'Tour Urethane', feel: 'Soft', compression: 78 },
  { name: 'Maxfli Tour', brand: 'Maxfli', model: 'Tour', category: 'Tour Urethane', feel: 'Mid', compression: 86 },
  { name: 'Maxfli Tour X', brand: 'Maxfli', model: 'Tour X', category: 'Tour Urethane', feel: 'Firm', compression: 96 },
  { name: 'Vice Pro', brand: 'Vice', model: 'Pro', category: 'Tour Urethane', feel: 'Mid', compression: 89 },
  { name: 'Titleist Tour Soft', brand: 'Titleist', model: 'Tour Soft', category: 'Soft & Feel', feel: 'Soft', compression: 55 },
  { name: 'Callaway Supersoft', brand: 'Callaway', model: 'Supersoft', category: 'Soft & Feel', feel: 'Soft', compression: 38 },
  { name: 'Callaway ERC Soft', brand: 'Callaway', model: 'ERC Soft', category: 'Soft & Feel', feel: 'Soft', compression: 65 },
  { name: 'TaylorMade Speedsoft', brand: 'TaylorMade', model: 'Speedsoft', category: 'Soft & Feel', feel: 'Soft', compression: 35 },
  { name: 'Srixon Soft Feel', brand: 'Srixon', model: 'Soft Feel', category: 'Soft & Feel', feel: 'Soft', compression: 60 },
  { name: 'Bridgestone e6', brand: 'Bridgestone', model: 'e6', category: 'Soft & Feel', feel: 'Soft', compression: 50 },
  { name: 'Titleist Velocity', brand: 'Titleist', model: 'Velocity', category: 'Distance & Value', feel: 'Mid', compression: 77 },
  { name: 'Callaway Warbird', brand: 'Callaway', model: 'Warbird', category: 'Distance & Value', feel: 'Firm', compression: 90 },
  { name: 'TaylorMade Distance+', brand: 'TaylorMade', model: 'Distance+', category: 'Distance & Value', feel: 'Firm', compression: 85 },
];

export function findPopularGolfBall(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  return POPULAR_GOLF_BALLS.find((ball) => ball.name.toLowerCase() === key) || null;
}

export function normalizeGolfBallFinish(finish) {
  const text = String(finish || '').trim();
  if (text === LEGACY_GOLF_BALL_FINISH) return 'Matte / Alignment';
  return GOLF_BALL_FINISHES.includes(text) ? text : GOLF_BALL_FINISHES[0];
}

/**
 * A typed query searches every category, so "soft" and "supersoft" still find
 * Callaway Supersoft when a category chip was already selected.
 * Category chips apply only while the search box is empty.
 */
export function filterPopularGolfBalls(balls, { query = '', category = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const categoryName = String(category || '').trim().toLowerCase();
  const list = Array.isArray(balls) ? balls : [];
  return list.filter((ball) => {
    if (!q && categoryName && categoryName !== 'all' && String(ball.category || '').toLowerCase() !== categoryName) {
      return false;
    }
    if (!q) return true;
    const haystack = [ball.name, ball.brand, ball.model, ball.feel, ball.category, ball.compression]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
