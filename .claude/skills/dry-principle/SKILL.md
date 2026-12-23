---
name: dry-principle
description: DRY (don't repeat yourself) rules for the Gastos app. Use whenever writing, changing, refactoring or reviewing any code in gastos-front or gastos-back, including bug fixes.
---

# DRY principle

Each piece of knowledge has one authoritative place.

## Before writing code

Search for an existing function, hook, component or type. Reuse or extend it.

## Where shared things live

| Knowledge | Single home |
|---|---|
| Period filtering and labels | `gastos-front/src/utils/` |
| Budget calculations | `gastos-front/src/utils/budget.ts` |
| Authenticated requests | `gastos-front/src/utils/api.ts` (`fetchWithAuth`) |
| Types | `gastos-front/src/types/` |
| Reusable UI (buttons, inputs, dialogs) | `gastos-front/src/components/` |
| List access checks | one function in `gastos-back/service/` |
| User fields safe to return | `gastos-back/models/user.js` |

Some of these homes are targets that the code doesn't use or have yet.

## Known duplication

Consolidate when you touch the area:

- `filterExpensesByPeriod` is copied in `ExpenseList.tsx` and `ListCard.tsx`.
- `expenseApi.ts` and `auth.ts` repeat request, header and error handling. `fetchWithAuth` needs to keep server error messages and handle empty responses before replacing it.
- `calculateBudgetStatus`, `calculateBudget` and `BudgetStatus.tsx` each total expenses by category.
- `types/index.ts` and `types/list.ts` define `ExpenseList` and `RecurrenceType` differently.
- Amount input handling is repeated in `ExpenseForm.tsx` and `ExpenseTable.tsx`.
- `SignInForm.tsx` and `SignUpForm.tsx` repeat fields and the Google button.
- `listRoutes.js` repeats the list access query and permission checks.
- Logout handling is repeated in `Navbar.tsx` and `BottomNav.tsx`.

## Limits

- Merge code that changes for the same reason, not code that only looks alike.
- Prefer waiting for a third copy before abstracting, unless it is a business or security rule, which must be shared from the second use.
- If sharing needs many flags or parameters, keep the code separate.
- A bug fix in duplicated code must fix every copy, preferably by merging them.

## Check before finishing

- Did the change add logic, types or markup that already exist?
- If you changed a rule, is it changed everywhere it applies?
