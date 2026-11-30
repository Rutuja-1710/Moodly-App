// Tiny JSON-file datastore (zero dependencies). Swap for PostgreSQL later (SRS section: Primary database).
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'db.json');

const empty = () => ({
  seq: 1,
  users: [], pins: [], boards: [], boardPins: [], likes: [], comments: [],
  follows: [], blocks: [], reports: [], notifications: [],
});

let db = empty();
let timer = null;

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(FILE)) db = { ...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch (e) {
    console.error('Could not read db file, starting empty:', e.message);
  }
  return db;
}

function save() {
  if (process.env.NO_PERSIST) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) { console.error('save failed', e.message); }
  }, 300);
}

const nextId = () => db.seq++;
module.exports = { load, save, nextId, get db() { return db; } };
