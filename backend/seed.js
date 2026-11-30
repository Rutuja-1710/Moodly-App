const { paletteFor } = require('./logic');

const DEMO = [
  ['Aarav Mehta', 'aarav', 'creator', 'Calm-colour collector. Pune.'],
  ['Isha Kulkarni', 'isha', 'creator', 'Cozy corners and chai.'],
  ['Rohan Patil', 'rohan', 'user', 'Weekend trekker.'],
];
// [title, seed, height, tags, moods, owner index]
const PINS = [
  ['Misty lake at sunrise', 'lake1', 420, 'lake,sunrise,calm', ['Calm'], 0],
  ['Minimal beach morning', 'beach2', 360, 'beach,minimal', ['Calm'], 0],
  ['Quiet zen garden', 'zen3', 500, 'zen,garden,meditation', ['Calm'], 0],
  ['Soft pastel clouds', 'cloud4', 330, 'sky,pastel', ['Calm'], 0],
  ['Still ocean at dusk', 'ocean5', 440, 'ocean,dusk', ['Calm'], 0],
  ['Rainy window and chai', 'chai6', 480, 'rain,chai,cozy', ['Cozy'], 1],
  ['Candle-lit reading nook', 'nook7', 520, 'candle,book,nook', ['Cozy'], 1],
  ['Warm blanket and coffee', 'blanket8', 380, 'blanket,coffee', ['Cozy'], 1],
  ['Wooden cabin fireplace', 'cabin9', 460, 'cabin,fireplace', ['Cozy'], 1],
  ['Soup on a monsoon evening', 'soup10', 340, 'soup,monsoon', ['Cozy'], 1],
  ['Neon festival night', 'neon11', 400, 'neon,festival,music', ['Energetic'], 0],
  ['Holi colour burst', 'holi12', 500, 'holi,colour,festival', ['Energetic'], 2],
  ['Sunrise run on the bridge', 'run13', 360, 'run,workout', ['Energetic'], 2],
  ['Street dance rehearsal', 'dance14', 450, 'dance,street', ['Energetic'], 0],
  ['Vibrant market stalls', 'market15', 420, 'market,vibrant', ['Energetic'], 2],
  ['Vintage film camera', 'film16', 380, 'vintage,film,camera', ['Nostalgic'], 1],
  ['90s cartoon shelf', 'toon17', 440, '90s,childhood', ['Nostalgic'], 1],
  ['Polaroid summer memories', 'polaroid18', 360, 'polaroid,memory', ['Nostalgic'], 0],
  ['Old Bombay tram line', 'tram19', 500, 'retro,city,classic', ['Nostalgic'], 2],
  ['Antique clock collection', 'clock20', 400, 'antique,clock', ['Nostalgic'], 1],
  ['Clean study desk setup', 'desk21', 380, 'study,desk,workspace', ['Focused'], 0],
  ['Notebook planning spread', 'plan22', 460, 'notebook,plan', ['Focused'], 1],
  ['Library focus hour', 'lib23', 520, 'library,focus,study', ['Focused'], 2],
  ['Minimal laptop workspace', 'laptop24', 340, 'laptop,workspace,minimal', ['Focused', 'Calm'], 0],
  ['Himalayan trek trail', 'trek25', 520, 'trek,mountain,adventure', ['Adventurous'], 2],
  ['Camping under the stars', 'camp26', 440, 'camp,travel,stars', ['Adventurous'], 2],
  ['Western Ghats road trip', 'road27', 380, 'road,travel,ghats', ['Adventurous'], 2],
  ['Forest hike in the monsoon', 'hike28', 480, 'hike,forest,wild', ['Adventurous', 'Calm'], 2],
  ['Rock climbing at Sinhagad', 'climb29', 420, 'climb,explore', ['Adventurous', 'Energetic'], 2],
  ['Golden hour chai stall', 'goldchai30', 360, 'chai,golden', ['Cozy', 'Nostalgic'], 1],
];

function seed(db, store, hashPassword) {
  const t = () => new Date().toISOString();
  const mkUser = (name, username, role, bio, pw) => {
    const u = { id: store.nextId(), name, username, email: `${username}@moodly.app`, password_hash: hashPassword(pw), role, bio, avatar: '', is_private: false,
      status: 'active', birth_year: 1999, settings: { follow: true, comment: true, save: true, invite: true, unlock: true }, daily_goal_min: 30, calm_scroll: false, created_at: t() };
    db.users.push(u); return u;
  };
  mkUser('Moodly Moderator', 'moderator', 'moderator', 'Keeping Moodly kind.', process.env.MOD_PASSWORD || 'moderator123');
  const users = DEMO.map(([n, u, r, b]) => mkUser(n, u, r, b, 'demo12345'));
  PINS.forEach(([title, seedKey, h, tags, moods, o], i) => {
    db.pins.push({
      id: store.nextId(), owner_id: users[o].id, title, description: '', media_url: `https://picsum.photos/seed/${seedKey}/600/${h}`, link: '',
      type: 'image', tags: tags.split(','), mood_tags: moods, palette: paletteFor(title + seedKey, moods), status: 'active',
      created_at: new Date(Date.now() - i * 36e5 * 5).toISOString(), impressions: 0,
    });
  });
  store.save();
}
module.exports = { seed };
