# Moodly

Mood-based Pinterest-style app built from the Moodly SRS v1.0.
`backend/` is a dependency-free Node.js API. `frontend/` is a static web app.

## Run locally
    cd backend && node server.js          # http://localhost:3000
    cd frontend && python3 -m http.server 8080   # http://localhost:8080
    cd backend && npm test

Seeded accounts: `moderator` / `moderator123` (set MOD_PASSWORD to change), and `aarav`, `isha` (creators), `rohan` with password `demo12345`.

## Deploy on Render
1. Push this folder to a GitHub repo.
2. Render dashboard > New > Blueprint > pick the repo. It reads `render.yaml` and creates `moodly-api` and `moodly-web`.
3. When asked, set `MOD_PASSWORD`, and temporary values for `FRONTEND_ORIGIN` and `API_URL`.
4. After the first deploy, copy each service's URL:
   - `moodly-web` > Environment > `API_URL` = the moodly-api URL (no trailing slash), then Manual Deploy.
   - `moodly-api` > Environment > `FRONTEND_ORIGIN` = the moodly-web URL.
5. Open the moodly-web URL.

## What is built (SRS mapping)
FR-1/2/3 accounts (email + password, profile, privacy, delete + export) · FR-4/5 pins and boards · FR-7 feed · FR-8 search with suggestions, mood and colour filters · FR-9 follow, like, comment, share · FR-10 notifications with settings · FR-11 Mood Mode (7 of every 10 pins match) · FR-12 Time Capsule boards · FR-14 Vibe Palette · FR-15 Calm Scroll · FR-16/17/18 auto-scan, report, block, moderator queue, 48h copyright SLA · FR-19 creator dashboard.

## Not built yet
Phone OTP, Google/Apple sign-in, file uploads (pins take an image link), Co-Pin Rooms (v1.2), Hindi/Marathi translations, real ML mood tagging and k-means colours (keyword and deterministic stand-ins are used; the browser extracts a real palette when the image allows it).

## Free-tier note
Data is a JSON file on Render's temporary disk, so it resets when the free service restarts, and the API sleeps after 15 minutes idle (first request takes ~30 s). For persistence, attach a disk (paid) and set `DATA_DIR`, or swap `backend/store.js` for PostgreSQL.
