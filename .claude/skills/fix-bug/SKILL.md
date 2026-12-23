---
name: fix-bug
description: Step-by-step bug fixing workflow for the Gastos app. Use when asked to fix a bug, an error, or behavior that differs from what was expected, in either app.
---

# Fix a bug

Load `solid-principles` and `dry-principle` first.

## Steps

1. **Reproduce.** Find the exact steps, input and expected result. If it cannot be reproduced, say so and stop guessing.
2. **Locate the cause.** Trace from the symptom to the first wrong value or step. Check both sides of the API call before blaming one app.
3. **Look for siblings.** Search for the same pattern elsewhere. Duplicated code (see `dry-principle`) needs every copy fixed, preferably merged into one.
4. **Add a test** that fails for the bug, when a test setup exists. If there is none, say so.
5. **Fix the cause**, not the symptom, with the smallest diff that does so.
6. **Verify.** Run the type check, lint and tests, then repeat the reproduction steps. Use the `run-app` skill for that.
7. **Report:** the cause, what changed, what was verified, and what was not.

## Rules

- Do not refactor unrelated code in the same change.
- Do not hide an error by catching and ignoring it. Surface it to the user in the frontend and return a correct status code from the backend.
- Do not weaken security checks to make something work.
- If the fix changes a request or response shape, update the route, the API client and the types together.
- If you find a second bug, report it separately rather than folding it in.

## Known bugs

Both apps' `CLAUDE.md` files list known traps. Check them first, as the report may be one of those.
