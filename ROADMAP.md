# Mariner Roadmap

**Last updated**: 2026-12-01 | **Maintainer**: tuna-os (hanthor)

---

## Mission

Give the TunaOS desktop a GNOME Files experience that ships the features the
upstream issue tracker rejected: type-to-select find, dual-pane browsing,
Quick Look preview, command palette, full-text (ripgrep) search, disk-usage
sunburst, batch rename — in a GTK4 + libadwaita file manager that looks and
behaves like home. Mariner is the org's file-manager front door for GNOME
desktops.

---

## Current Status

- **Maturity**: BETA per repo description; `PLAN.md` reports nautilus parity
  reached plus net-new features (dual pane, Quick Look, command palette,
  ripgrep content search, disk-usage sunburst, batch rename).
- **Distribution**: **zero** — no GitHub Releases page, no tags. Flatpak
  install path exists (TunaOS remote) but nothing versioned is published to
  it; `publish-flatpak.yml` fires on `v*` tag push that has never happened.
- **Upstream sync**: `Sync upstream` workflow (#5, merged) was failing on a
  rename/rename conflict as of 08-24; its five most recent runs
  (11-26 → 11-30) succeeded. The fork-identity policy decision is not
  recorded in the repo.
- **Issues**: ci baseline #4 is closed (2026-09-24). No milestone.

### Priorities

| Priority | Item | Tracking | Status |
|----------|------|----------|--------|
| P0 | First tagged release — cut a `v*` tag + GitHub Release with binaries/checksums so BETA is installable | (new) | ⬜ Not started (still no tags or releases as of 2026-12-01) |
| P1 | Resolve upstream-sync conflict — decide fork-identity policy (upstream-following vs. tuna-os identity) | #5 | 🟡 Recent sync runs succeed; policy decision unrecorded |
| P2 | Roadmap coverage entry in org ROADMAP tally | #1295 | ⬜ Not started |

---

## Quarterly Goals

### Previous Quarter (2026 Q3)

**Theme**: make BETA installable

| Goal | Owner | Tracking | Status |
|------|-------|----------|--------|
| First tagged release + GitHub Release | hanthor | (new) | ⬜ Not started |
| Sync workflow green (conflict strategy decision) | hanthor | #5 | 🟡 Runs green as of 11-30; policy decision unrecorded |

### Current Quarter (2026 Q4)

**Theme**: cadence and adoption

| Goal | Owner | Tracking | Status |
|------|-------|----------|--------|
| Release cadence aligned with org (weekly/monthly tags) | tuna-os | (new) | ⬜ Not started |
| Surface in ADOPTION-METRICS snapshot | tuna-os | #1174 | ⬜ Not started |

---

*ROADMAP added by strategist agent (ACMM L6 — full mode). Signed-off-by: hanthor-hive-agent[bot] <290068839+hanthor-hive-agent[bot]@users.noreply.github.com>*
