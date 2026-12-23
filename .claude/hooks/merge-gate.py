#!/usr/bin/env python3
"""PreToolUse hook for Bash. Blocks `gh pr merge` unless every required agent has voted
"approve" for the pull request's current head commit. Fails closed: any error blocks the merge.

Votes live in <project>/backlog/merge-votes/<repo>-<pr>.json:
  {"sha": "<head commit>", "votes": {"planner": "approve", "test-writer": "approve", ...}}
Only the dev-loop main session writes this file, copying each agent's verdict from its report.
"""
import json, os, re, shutil, subprocess, sys

REQUIRED_VOTERS = ["planner", "test-writer", "developer", "reviewer", "qa-verifier"]
ALLOWED_BASE = "develop"
ATTENTION_MARKERS = ("needs your attention", "needs your check")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def block(msg):
    sys.stderr.write("merge-gate: " + msg + "\n")
    sys.exit(2)


GH = shutil.which("gh") or r"C:\Program Files\GitHub CLI\gh.exe"


def gh(*args, cwd=None):
    out = subprocess.run([GH, *args], capture_output=True, text=True, cwd=cwd, timeout=60)
    if out.returncode != 0:
        block("gh failed: " + out.stderr.strip()[:200])
    return out.stdout.strip()


def check(command, cwd):
    if re.search(r"--admin\b", command):
        block("--admin is not allowed")
    m = re.search(r"gh\s+pr\s+merge\s+(.*)", command)
    args = m.group(1).split()
    number = next((a for a in args if a.isdigit()), None)
    if not number:
        block("give the pull request number explicitly")
    repo = None
    for i, a in enumerate(args):
        if a in ("--repo", "-R") and i + 1 < len(args):
            repo = args[i + 1]
    if not repo:
        repo = gh("repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner", cwd=cwd)
    pr = json.loads(gh("pr", "view", number, "--repo", repo, "--json",
                       "baseRefName,headRefOid,state,isDraft,body,mergeStateStatus"))
    if pr["state"] != "OPEN" or pr["isDraft"]:
        block("pull request is not open and ready")
    if pr["baseRefName"] != ALLOWED_BASE:
        block(f"agents may only merge into {ALLOWED_BASE}, not {pr['baseRefName']}")
    body = (pr["body"] or "").lower()
    if any(k in body for k in ATTENTION_MARKERS):
        block("pull request is marked for the user's attention or check; the user merges it")
    if pr["mergeStateStatus"] in ("BLOCKED", "DIRTY", "BEHIND", "UNSTABLE"):
        block("GitHub reports merge state " + pr["mergeStateStatus"])
    path = os.path.join(ROOT, "backlog", "merge-votes", f"{repo.split('/')[-1]}-{number}.json")
    if not os.path.exists(path):
        block(f"no votes recorded at {path}")
    with open(path, encoding="utf-8") as f:
        record = json.load(f)
    if record.get("sha") != pr["headRefOid"]:
        block("votes are for an older commit; all agents must vote again on the current head")
    votes = record.get("votes", {})
    missing = [v for v in REQUIRED_VOTERS if votes.get(v) != "approve"]
    if missing:
        block("not unanimous; missing or non-approve votes: " + ", ".join(missing))


def main():
    try:
        data = json.load(sys.stdin)
        command = (data.get("tool_input") or {}).get("command", "")
    except Exception as e:
        block("could not read hook input: " + str(e))
    if not re.search(r"gh\s+pr\s+merge", command):
        sys.exit(0)
    try:
        check(command, data.get("cwd"))
    except SystemExit:
        raise
    except Exception as e:
        block("error while checking, so blocking: " + str(e))
    sys.exit(0)


main()
