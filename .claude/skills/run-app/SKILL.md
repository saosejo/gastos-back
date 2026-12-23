---
name: run-app
description: Start, stop and check the Gastos frontend and backend locally. Use when asked to run the app, see a change working, or confirm a fix in the real app.
---

# Run the app locally

These steps come from reading the project and have not been run end to end yet. Correct this file when a step fails.

## Prerequisites

- Node.js 20 or newer and npm. The backend needs `jsonwebtoken` 9.0.3 or newer to start on Node 25.
- A `.env` in each app (see each app's `CLAUDE.md` for the variable names). Never read, print or commit them. If one is missing, ask the user to create it.
- `MONGO_URI` must point to a **development** database, never production.

## Steps

1. Install dependencies if `node_modules` is missing: `npm install` in `gastos-front/`, and in `gastos-back/`.
2. Start the backend from `gastos-back/`: `node server.js`. Run it in the background and keep its output.
3. Check `http://localhost:5000/status`. It should report `mongoConnected: true`.
4. Start the frontend from `gastos-front/`: `npm run dev`. It serves `http://localhost:5173`.
5. Confirm `VITE_API_URL` is `http://localhost:5000/api` for local work.

## Checking a change

- Backend: call the route with `curl` and a token from a login request against the development database.
- Frontend: open the page and exercise the changed flow. For browser automation, use an installed browser tool.
- Report what was actually exercised, and what could not be.

## Stop

Stop both background processes when finished.

## Common failures

- CORS error: the frontend origin is missing from `allowedOrigins` in `gastos-back/server.js`.
- `mongoConnected: false`: wrong `MONGO_URI`, or the database does not allow your IP address.
- 401 responses: the token expired (10 hours) or `JWT_SECRET` changed.
- Google sign-in fails locally: `VITE_GOOGLE_REDIRECT_URI` must match the one registered with Google, and the backend needs the Google client ID and secret.
