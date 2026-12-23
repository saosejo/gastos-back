---
name: solid-principles
description: SOLID design rules for the Gastos app. Use whenever writing, changing, refactoring or reviewing any code in gastos-front or gastos-back, including bug fixes.
---

# SOLID principles

Apply to all new code and to code you change. Don't refactor unrelated files; mention violations you notice instead.

## Single responsibility

Each module has one reason to change.

- Backend: routes handle HTTP (parse, validate, respond), services hold business rules and permissions, models define data.
- Frontend: components render, hooks manage state, `api/` makes requests, `utils/` calculates.
- Consider splitting a file over about 200 lines.

Existing `routes/listRoutes.js` mixes all backend concerns. When you change one of its routes, move that route's business logic into `service/`.

## Open/closed

Extend behavior without editing every place that uses it.

- Define recurrence periods in one lookup table (range, label, next and previous), so a new period is one new entry rather than edits to several `switch` statements.
- Add component variants through props or composition, not by copying the component.

## Liskov substitution

- Any variant of a type works wherever the base type is accepted.
- No `any` or type casts to force a value to fit. Fix the type.

## Interface segregation

- Components receive only the props they use. Remove unused props you come across in code you change.
- Pass the fields a function needs rather than a whole object when that narrows what it depends on.

## Dependency inversion

- Components don't call `fetch` or read `localStorage`; they use hooks, which use `api/`.
- Services receive their dependencies (models, HTTP client) as arguments with sensible defaults, so tests can replace them.

## Limits

Don't add an interface, factory, base class or layer until something needs it. The simplest design that satisfies these rules wins.

## Check before finishing

- Can each changed module be described in one sentence without "and"?
- Is business logic outside routes and components?
- Are there new `any`s, casts or unused props?
