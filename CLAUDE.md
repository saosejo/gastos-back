# gastos-back

Load the `solid-principles` and `dry-principle` skills before any code work. They live in `.claude/skills/`; if they are not listed as skills, read their `SKILL.md` files.

## Commands

```bash
npm install
node server.js      # port 5000 unless PORT is set; health check at /status
npm run qa          # same server with the QA settings in .env.qa
npm test            # Jest + supertest, no database needed
```

There is no `start` or lint script. Check syntax with `node --check <file>`.

**Node version:** works on Node 25 only with `jsonwebtoken` 9.0.3 or newer. Older versions crash on load (`buffer.SlowBuffer` was removed in Node 25). Don't downgrade it.

## Environment (`.env`)

`MONGO_URI`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PORT` (optional), `ALLOWED_ORIGINS` (optional: extra CORS origins, comma separated).

## Structure

| Path | Holds |
|---|---|
| `app.js` | `createApp()`: Express app, CORS, routes, `/status`. No database, no listen |
| `server.js` | Entry point: connects to MongoDB and listens |
| `tests/` | Jest tests. Models are mocked with `jest.mock`; `helpers.js` has `authHeaderFor` and `populatable` |
| `routes/userRoutes.js` | `/api/users`: login, register, current user |
| `routes/listRoutes.js` | `/api/list`: lists, sharing, expenses, categories, Google callback |
| `service/authMiddleware.js` | `authMiddleware` (sets `req.user` to the user ID string) and `signToken` |
| `service/listAccess.js` | The one place that decides who may use a list: `requireListAccess` middleware (sets `req.list`), `isListMember`, `isListOwner` |
| `models/` | `User`, `List`, `Expense`, `Category`, `Recurrence` |

A list references its categories, expenses and recurrence by ID. Expenses also store `listId`. Keep both sides in sync.

## Route conventions

- Use `authMiddleware`, then `requireListAccess()` (any member) or `requireListAccess({ ownerOnly: true })` on every route that has a list. Never write a new access query.
- Access errors: 404 for a missing or invalid list, 403 for a list the user may not use.
- Wrap async handlers in `try/catch`; Express 4 does not catch rejected promises.
- Validate input and return 400, 403 or 404 as appropriate.
- The `User` model strips `password` in `toJSON`, so it is safe to return or populate users. Don't bypass that with `.lean()` or `toObject()` on users.
- Check that credentials and emails from the body are strings before using them in a query.

## Tests

- Test through `createApp()` with supertest. Mock models, not the database.
- `test.failing` marks a known bug: it passes while the bug exists and fails once fixed. When you fix the bug, change it to `it`.
- Do not write a test that triggers an unhandled promise rejection; on current Node it crashes the test process.
- Mock Google with `jest.spyOn(global, 'fetch')`; see `tests/googleAuth.test.js`.

