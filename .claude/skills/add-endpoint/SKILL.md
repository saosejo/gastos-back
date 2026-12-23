---
name: add-endpoint
description: Checklist for adding or changing a backend API route in gastos-back together with its frontend client and types. Use for any new or modified endpoint.
---

# Add or change an endpoint

Load `solid-principles` and `dry-principle` first.

## Backend (`gastos-back`)

1. **Authenticate** with `authMiddleware`. `req.user` is the user ID string.
2. **Authorize.** Load the list and confirm the user is its creator or is in `sharedWith`. Use one shared helper in `service/`. If it does not exist yet, create it rather than copying the query again.
3. **Validate input.** Check required fields and types, and reject bad IDs with 400. Never trust IDs or ownership fields sent in the body.
4. **Put business logic in a service function**, not in the route handler. The route parses the request, calls the service and sends the response.
5. **Handle errors.** Wrap in `try/catch` and return 400, 403, 404 or 500. Express 4 does not catch rejected promises.
6. **Protect data.** Never return `password`. Populate users with an explicit field list. Never log tokens, passwords, hashes or headers.
7. **Keep references in sync.** A list stores IDs of its categories and expenses, and expenses store `listId`.
8. Mount new routers in `server.js`. Check CORS `methods` includes the HTTP verb you use.

## Frontend (`gastos-front`)

1. Add the function to `src/api/`, using the shared authenticated request wrapper.
2. Update the types in `src/types/`.
3. Call it from a hook, not from a component.
4. Show loading, success and error states to the user.

## Verify

- Try it with no token, a wrong user and a valid owner. Expect 401, 403 or 404, and success.
- Check the response contains no password data.
- Run the type check, lint and tests.
