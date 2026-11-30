const MOODS = ['Calm', 'Cozy', 'Energetic', 'Nostalgic', 'Focused', 'Adventurous'];

// Stand-in for the SRS "ML mood tagging" model: keyword scoring. Replace with a vision model later.
const KEYWORDS = {
  Calm: ['calm', 'peace', 'quiet', 'ocean', 'sea', 'lake', 'zen', 'meditat', 'sunrise', 'mist', 'minimal', 'serene', 'beach', 'soft'],
  Cozy: ['cozy', 'cosy', 'warm', 'blanket', 'candle', 'coffee', 'tea', 'fireplace', 'rain', 'book', 'hygge', 'cabin', 'soup'],
  Energetic: ['energy', 'neon', 'dance', 'party', 'run', 'gym', 'sport', 'bright', 'festival', 'vibrant', 'workout', 'color', 'music'],
  Nostalgic: ['retro', 'vintage', 'nostalgi', 'childhood', 'old', 'film', 'polaroid', 'memory', 'classic', '90s', '80s', 'antique'],
  Focused: ['study', 'desk', 'work', 'focus', 'workspace', 'notebook', 'plan', 'productiv', 'laptop', 'organi', 'clean', 'library'],
  Adventurous: ['adventure', 'trek', 'hike', 'mountain', 'travel', 'camp', 'explore', 'road', 'trail', 'climb', 'wild', 'forest'],
};
function autoTagMoods(text) {
  const t = text.toLowerCase();
  const scores = MOODS.map((m) => [m, KEYWORDS[m].filter((k) => t.includes(k)).length]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  return scores.length ? scores.slice(0, 2).map(([m]) => m) : ['Calm'];
}

const BASE = {
  Calm: [200, 40, 62], Cozy: [28, 55, 52], Energetic: [330, 85, 55],
  Nostalgic: [42, 45, 58], Focused: [215, 30, 45], Adventurous: [145, 50, 40],
};
function hsl(h, s, l) {
  s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return '#' + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
// Placeholder for the SRS k-means palette worker: deterministic 5-colour palette from mood + seed.
// Clients that can read pixels (Canvas API) may send a real palette instead.
function paletteFor(seed, moods) {
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [bh, bs, bl] = BASE[moods[0]] || BASE.Calm;
  return [0, 1, 2, 3, 4].map((i) => hsl((bh + ((h >> (i * 3)) % 40) - 20 + i * 12 + 360) % 360, Math.min(95, bs + i * 4), Math.min(90, Math.max(15, bl + (i - 2) * 9))));
}

const BANNED = ['nsfw', 'porn', 'nude', 'gore', 'kill yourself', 'terror attack', 'child abuse'];
function scanContent(text) {
  const t = text.toLowerCase();
  const hit = BANNED.find((w) => t.includes(w));
  return hit ? { flagged: true, reason: `matched "${hit}"` } : { flagged: false };
}
module.exports = { MOODS, autoTagMoods, paletteFor, scanContent };
