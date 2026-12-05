# Fork strategy

Mariner here is a fork of [romgrk/mariner](https://github.com/romgrk/mariner).
`.github/workflows/sync-upstream.yml` runs daily, merges upstream `master` into
ours with `--no-ff`, and opens a PR (`automation/sync-upstream`) when there is
anything to merge. Every line we change that upstream also owns is a possible
conflict on each sync. This page says how to keep that cost low.

The wider fork-identity policy (follow upstream vs. a TunaOS identity) is still
an open decision, see `ROADMAP.md` and #5. Nothing here settles it.

## Upstream or fork-only?

| Change | Where it goes |
| --- | --- |
| Bug fix, performance fix, new feature that any mariner user would want | Upstream candidate: open it at romgrk/mariner first, then take it back through the sync |
| Branding, app ID (`org.tunaos.mariner`), Flatpak and AUR packaging, TunaOS CI | Fork-only |
| Tests, docs, workflows that upstream does not have | Fork-only, and cheap, because the files are ours |
| Feature upstream declined or has not answered | Fork-only, but see the cost check below |

Quick decision order:

1. Would upstream accept it in this shape? If yes, send it upstream.
2. If no, can it live in files upstream does not have? If yes, do that.
3. If it must edit upstream-owned code, keep the edit small and pass the cost
   check below.

## Keeping the conflict surface small

- Prefer new files over edits to existing upstream files (a new module in
  `src/core/`, a new doc, a new workflow).
- Where an upstream file must change, add a small hook or call site there and
  put the logic in a new file.
- Do not reformat, rename or reorder code upstream owns. This is why the biome
  job only checks the files a change touches (see `AGENTS.md`).
- Keep TunaOS-specific strings and IDs in one place rather than scattering
  them through shared code.
- Do not mix a fork-only change and an upstream-candidate change in one
  commit, so the second can be sent upstream as is.

## Cost check for a fork-only feature

Before merging a fork-only change that touches upstream-owned files, ask:

- How many upstream files does it edit, and how often does upstream touch them?
- Would we notice if it silently broke after a sync? (Is it covered by a test?)
- Can it be reduced to a hook plus a new file?
- If upstream later ships the same thing, can ours be deleted cleanly?

If the answers are many files, hot files, no test and no clean removal, prefer
upstreaming it or dropping it.

## When a sync PR conflicts

1. Do not resolve it on the `automation/sync-upstream` branch through the web
   editor. Fetch it locally: `git fetch origin automation/sync-upstream`.
2. Add upstream if needed: `git remote add upstream https://github.com/romgrk/mariner.git`
   then `git fetch upstream master`.
3. Merge upstream `master` into a branch off our `master` and resolve there.
4. For each conflict, take upstream's version by default, then re-apply the
   smallest fork-only edit on top. Rename conflicts (`com.github.romgrk` vs.
   `org.tunaos`) keep our ID.
5. Let CI (tests, typecheck, biome, Flatpak build) judge the result, then
   push and update the sync PR.
6. If the same conflict recurs, treat it as a signal to move that fork-only
   edit into a new file.
