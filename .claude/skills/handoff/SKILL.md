---
name: handoff
description: Write a short, verified checkpoint from Git evidence. Plain /handoff rewrites HANDOFF.md with the Mockup Studio state (Command Center). "/handoff role" writes this session's own role handoff to coordination/handoffs/ before the session is renewed. Use at a milestone, before pausing, archiving or renewing a session, or when the user asks. Never commits.
---

# Handoff

Write a factual checkpoint so the next session can continue without reading this conversation.
A handoff is still a summary: only what was checked goes under "Verified".

## 1. Collect evidence (do not rely on memory)

```bash
git branch --show-current
git rev-parse --short HEAD
git status --short | wc -l            # total entries
git status --short | cut -c1-2 | sort | uniq -c
git log --oneline origin/experimental..HEAD
grep -o 'ExtensionBundleVersion="[^"]*"' CSXS/manifest.xml
ls dist/assets
```

Add the exit codes of any checks run in this session. If the installed CEP copy matters, compare the
touched files with `cmp` or `Get-FileHash`.

## 2a. Project handoff: rewrite HANDOFF.md (Command Center only)

Keep the existing section order and replace stale content:

1. **Current state:** date, branch, HEAD, unpushed commits, version, uncommitted entry counts, panel
   bundle name, installed CEP copy status.
2. **Work in the tree:** one line per feature area with its status and doc pointer.
3. **Verified:** commands and exit codes from this session or a named earlier date.
4. **Not verified:** what still needs real Illustrator, signed-in vectorizer.ai, real install, etc.
5. **Decisions to preserve** and **Open decisions** (only change these when the user decided).
6. **Next action:** up to three bounded steps in order, each with its role and what needs approval.

## 2b. Role handoff: "/handoff role" (any role, before renewal)

Write `coordination/handoffs/<role>.md` (the folder is ignored by Git; create it if missing; one
file per role, overwritten each time). About 60 lines at most, in this order:

1. **Role and date**, branch and HEAD.
2. **Task in hand:** the brief's goal and done-when, and how far it is.
3. **Verified:** what you checked, each with its command and exit code or the file and line.
4. **Not verified:** what you believe but did not check. Say so plainly.
5. **Decisions:** what the user or the Command Center decided, with the date.
6. **Wrong turns:** things you tried that failed or were wrong, so the next session does not
   repeat them. One line each.
7. **Next action:** one step, and what needs approval.

Then tell the user: the handoff is written, where it is, and that they should read it before the
session is archived and a fresh one starts with the same name, model and effort.

## Rules

- English, facts only, about 100 lines at most for `HANDOFF.md`. Mark claims you did not check this
  session as "reported" with their date.
- Do not create dated snapshot files. When an old section is no longer true, delete it; Git history
  keeps it. Release notes belong in `CHANGELOG.md` at release time.
- Never include credentials, tokens, sign-in details or customer data.
- Do not commit or push. Tell the user the handoff is written and what changed.
