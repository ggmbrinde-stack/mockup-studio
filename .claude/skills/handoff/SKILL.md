---
name: handoff
description: Update HANDOFF.md with a short, verified checkpoint of the current Mockup Studio state. Use at a milestone, before pausing, before switching agents, or when the user asks for a handoff.
---

# Handoff

Write a factual checkpoint so the next session can continue without reading this conversation.

## 1. Collect evidence (do not rely on memory)

```bash
git branch --show-current
git rev-parse --short HEAD
git status --short | wc -l            # total entries
git status --short | cut -c1-2 | sort | uniq -c
grep -o 'ExtensionBundleVersion="[^"]*"' CSXS/manifest.xml
ls dist/assets
```

Add the exit codes of any checks run in this session. If the installed CEP copy matters, compare the
touched files with `cmp` or `Get-FileHash`.

## 2. Rewrite HANDOFF.md

Keep the existing section order and replace stale content:

1. **Current state:** date, branch, HEAD, version, uncommitted entry counts, panel bundle name,
   installed CEP copy status.
2. **Work in the tree:** one line per feature area with its status and doc pointer.
3. **Verified:** commands and exit codes from this session or a named earlier date.
4. **Not verified:** what still needs real Illustrator, signed-in vectorizer.ai, real install, etc.
5. **Decisions to preserve** and **Open decisions** (only change these when the user decided).
6. **Next action:** up to three bounded steps in order, each with its role and what needs approval.

## Rules

- English, facts only, about 100 lines at most. Mark claims you did not check this session as
  "reported" with their date.
- Do not create dated snapshot files. When an old section is no longer true, delete it; Git history
  keeps it. Release notes belong in `CHANGELOG.md` at release time.
- Do not commit or push. Tell the user the handoff is written and what changed.
