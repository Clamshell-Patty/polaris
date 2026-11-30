---
name: baseline-first
description: Use before changing any existing codebase (bug fix, feature, integration, refactor). Keeps changes minimal, keeps the project running, prevents scope creep.
---

# Baseline first

The existing working project is the asset. Deliver the requested outcome with the smallest change that achieves it — not a better architecture.

## Before editing
1. Read the code on the affected path and the project's own setup docs. Check `git status`; never overwrite uncommitted user work.
2. Run the project (or the relevant command/test) the documented way and note the result. If you can't run it (credentials, cost, side effects), say so. Don't "fix" anything you haven't seen fail.
3. State in 2–4 lines: what the user wants, what happens now, the change you'll make, how you'll know it's done.

## While editing
- Change only what the request requires. Use existing config, APIs and patterns before writing new code.
- Do not add any of these without an explicit requirement or a reproduced failure: new dependencies, new layers/wrappers/abstractions, frameworks, systems that duplicate existing ones (caches, DBs, schedulers, loggers), "hardening", support for hypothetical future needs.
- Reproduce a bug before fixing it. Fix it where it originates, not with guards around the symptom.
- If your own change caused a new problem, remove or simplify that change. Don't add more code on top.
- Keep the project runnable after every step. If it stops running, revert your last change before trying anything else.
- Don't weaken existing security, credential handling or data safety.

## Stop and reconsider when
- The fix needs another subsystem, dependency or layer.
- Two attempts at the same problem have failed.
- Tests pass but the user's actual operation still doesn't work.
- The user questions scope, time or direction.

Then compare your current path against reverting your additions and using the simplest supported approach. Pick the simpler one. If every option needs more scope, ask the user (with a recommendation) before expanding.

## Done
- Exercise the real user-facing behavior that changed, plus the nearest thing likely to break. Builds, mocks or new unit tests alone are not proof.
- Review `git diff`. Revert anything not needed for the outcome.
- Stop. Report the files changed, how you verified, and what is still unverified. No extra refactors or "improvements" unless asked.