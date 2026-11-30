// Render static-site build: copies the app to dist/ and writes config.js from $API_URL.
const fs = require('fs');
const api = (process.env.API_URL || '').replace(/\/$/, '');
if (!api) { console.error('Set the API_URL environment variable to your backend URL'); process.exit(1); }
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');
for (const f of ['index.html', 'styles.css', 'app.js']) fs.copyFileSync(f, 'dist/' + f);
fs.writeFileSync('dist/config.js', `window.MOODLY_API = ${JSON.stringify(api)};\n`);
console.log('Built dist/ for API', api);
