---
name: dev-loop
description: Runs the Gastos agent team in a continuous loop (planner, test-writer, developers, reviewer, qa-verifier) until the planner's stop rule is met. Use only when the user asks to run the dev loop.
disable-model-invocation: true
---

# Development loop

You are the main session. You start the agents and pass messages between them. You do not write code, tests or reviews yourself. Any request given with this command goes to `planner` as a chat request.

Tell every agent to apply `solid-principles` and `dry-principle`, and give it the task and any messages addressed to it. Agent definitions in `.claude/agents/` hold each role's rules.

## Preflight

Stop and tell the user if any of these fail:

- Both repositories have no uncommitted changes and `develop` matches the remote. Worktrees start from commits, so uncommitted work would be missing.
- Pushing works and `gh` is installed and logged in, for pull requests.

Note, without stopping, whether each app has `.env.qa`. Create `backlog/` if missing.

Worktrees go in `.worktrees/<repo>-<task>` under the project root.

## Cycle

1. `planner`: resume, plan and return ready tasks and requests.
2. For unclear decisions, run `reviewer`, `test-writer` and `qa-verifier` on the options and return their answers to `planner`, at most 3 rounds.
3. Per task: `test-writer`, then `backend-dev` or `frontend-dev`, then `reviewer`, then `qa-verifier`.
4. Review findings go back to the developer until `reviewer` approves. A QA failure goes to the developer, then `reviewer`, then `qa-verifier`.
5. Have the developer put any `needs your attention` or `needs your check` notes at the top of the pull request description.
6. Return reports, handovers, disputes, flaky tests and failures to `planner`.
7. Repeat.

## Limits

- At most one developer task per repository at a time. `test-writer` and `reviewer` may run alongside. Only one `qa-verifier` run at a time.
- Never push to `main` or `develop`, or force-push. Task branches start from `develop` and pull requests target it.
- Only you, the main session, may merge, and only through the merge gate below. Agents never merge. Never merge into `main`.
- If an agent fails to run or returns no usable report, retry once, then report it to `planner` as a failed task.

## Merge gate

A pull request into `develop` may be merged only when every one of these five agents has said it is safe to merge, for the pull request's current head commit:

`planner` (no open dispute, blocked dependency or unmerged base), `test-writer` (tests pass, none weakened, no open dispute), the developer (`backend-dev` or `frontend-dev`: finished, nothing unverified), `reviewer` (`approved` on the latest pass) and `qa-verifier` (`passed`, not `needs your check`).

1. Ask each of the five for an explicit `approve` or `object` on the current head commit, with a reason. One objection, a missing answer or an unclear answer means no merge: send the objection back through the cycle.
2. Write `backlog/merge-votes/<repo>-<pr>.json` as `{"sha": "<head commit>", "votes": {"planner": "approve", "test-writer": "approve", "developer": "approve", "reviewer": "approve", "qa-verifier": "approve"}}`, copying each verdict from its report. Never record a vote an agent did not give.
3. Run `gh pr merge <number> --squash --repo <owner>/<repo>`. The hook `.claude/hooks/merge-gate.py` checks the votes file, the head commit, that the base is `develop`, and that the pull request has no `needs your attention` or `needs your check` note. If it blocks, do not work around it: report the reason to `planner`.
4. A new push to the branch makes the votes stale, so all five vote again.

Pull requests marked `needs your attention` or `needs your check` (authentication, sharing, dependency and data changes, or checks that could not run) are left for the user to merge. Merges into `main` are always the user's.

## Stop

Stop when `planner` reports that a full scan found nothing new and no task is `ready` or `active`, or when the user says to stop. Then give the user the planner's summary.
