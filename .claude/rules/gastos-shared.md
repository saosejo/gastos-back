# Gastos

Shared expense tracker. Users create expense lists with per-category budgets, one-time or recurring, and share them by email.

## Required skills for all coding

Before writing, changing or reviewing any code, load both skills and apply them:

- `solid-principles` (`.claude/skills/solid-principles/SKILL.md`)
- `dry-principle` (`.claude/skills/dry-principle/SKILL.md`)

This applies to features, bug fixes, refactors and code review, in both apps. Pass the same instruction to any subagent that writes or reviews code.

## Project skills

| Skill | Use for |
|---|---|
| `run-app` | Starting and checking both apps |
| `fix-bug` | Any bug fix |
| `add-endpoint` | New or changed API routes and their frontend client |
| `ui-guidelines` | Any frontend component or style change |
| `dev-loop` | Running the agent team continuously (user-started) |

## Agents

`.claude/agents/` defines `planner`, `test-writer`, `backend-dev`, `frontend-dev`, `reviewer` and `qa-verifier`. The `dev-loop` skill coordinates them.

## Layout

Two separate git repositories, `gastos-front` and `gastos-back`, sit side by side under a `gastos-workspace` folder.

A session may have only one of them (for example, from a phone). The repo you are in is then the project root: ignore paths into the other one, and say when a task needs changes there.

| Folder | Stack |
|---|---|
| `gastos-front/` | React 18, TypeScript, Vite 5, Tailwind 3, React Router 6, lucide-react, moment |
| `gastos-back/` | Express 4, Mongoose 8 (MongoDB), JWT, bcryptjs, CommonJS |

Run git commands inside the relevant folder. A change that spans both apps needs a commit in each. Each app has its own `CLAUDE.md`.

## Shared agent files

The master copies of these rules and of `.claude/` live in `gastos-workspace`. Each app holds a copy, with these rules at `.claude/rules/gastos-shared.md`. Never edit the copies: change the master and run `./sync-shared.sh`. If you only have an app repo, tell the user which shared file needs changing.

## How the apps connect

- The frontend calls `VITE_API_URL`, which includes the `/api` prefix (local: `http://localhost:5000/api`).
- Authenticated requests send `Authorization: Bearer <token>`. Tokens expire after 10 hours.
- The frontend keeps `auth_token` and `user_id` in `localStorage`.
- Allowed CORS origins are hardcoded in `gastos-back/server.js`.
- Both apps are configured for Vercel (`vercel.json`).
- A change to a request or response shape must update the route, the API client and `gastos-front/src/types` together.

## Branches

- `main` is production (Vercel deploys it). Only the user merges into it, from `develop`.
- `develop` is the integration branch in both repos. Task branches start from `develop` and pull requests target `develop`.

## Working rules

- Fix the cause of a bug. Keep the diff limited to the task.
- Every route that reads or changes a list, expense or category must check that the user owns the list or is in `sharedWith`.
- Never return password hashes, and never log tokens, passwords, hashes or full request headers.
- Never read, print or commit `.env` files. Use a development database, not production. Agents may copy `.env.qa` (development settings) into a worktree without opening it.
- Ask before adding a dependency.
- Commit and push only when asked.

Exception for the agents above, when run through `dev-loop`: developers may add vetted dependencies without asking (no major upgrades), and developers and `test-writer` may commit and push task branches; developers open pull requests. No agent pushes to `main` or `develop` or force-pushes. Only the `dev-loop` main session merges, and only into `develop`, after `planner`, `test-writer`, the developer, `reviewer` and `qa-verifier` all approve (see the merge gate in `dev-loop`; `.claude/hooks/merge-gate.py` enforces it). These two rules still apply to normal chats.

## Definition of done

1. The type check, lint and any tests pass for the app you changed.
2. The changed behavior was exercised. If it could not be run, say so.
3. The change follows both required skills.

Both apps have tests (`npm test`): Vitest in the frontend, Jest in the backend. Add or update tests when changing business logic.
