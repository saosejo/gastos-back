---
name: ui-guidelines
description: UI and UX rules for the Gastos frontend. Use when creating or changing any component, page or style in gastos-front.
---

# UI guidelines

Load `solid-principles` and `dry-principle` first. For new visual design, also use the `frontend-design` skill when it is available.

## Layout and styling

- Mobile first, then larger screens with Tailwind breakpoints. Check around 375px and 1280px wide.
- Reuse existing components before creating new ones. Put shared pieces (button, text input, dialog, card) in `components/` once.
- Keep the existing blue accent and white card look unless asked to change it.
- Icons come from `lucide-react`.

## Forms

- `@tailwindcss/forms` is not installed. An input needs `border` plus a border color, or it has no visible border.
- Every input has a label connected to it.
- Validate on submit, and show errors next to the field in text. Don't rely on `alert`.
- Amounts: one shared input and one currency formatter used everywhere.

## Feedback

- Every async action shows loading, success and error. Do not only log errors to the console.
- Disable the submit button while a request is running.
- Ask before destructive actions (delete expense, category or list), using an in-page dialog.
- Empty states say what to do next.

## Accessibility

- Icon-only buttons have an `aria-label`.
- Everything works with a keyboard, with a visible focus state.
- Don't convey status by color alone. Add text or an icon.
- Dialogs trap focus and close with Escape.

## Structure

- Components render. State and requests live in hooks (see `solid-principles`).
- Don't show the same information twice on one screen.
- Don't duplicate IDs. Use `useId` or refs instead of `document.getElementById`.
