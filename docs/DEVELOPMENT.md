# Development setup and troubleshooting

How to get Mariner running from a checkout, check a change before you push it,
and what to do when the build or the first launch fails. The per-distribution
package lists and the build-error table live in
[CONTRIBUTING.md](../CONTRIBUTING.md#system-setup); this page does not repeat
them, so they stay in one place.

## Quick start

1. Install the system dependencies for your distribution (Arch, Fedora,
   Debian/Ubuntu) from [CONTRIBUTING.md](../CONTRIBUTING.md#system-setup).
2. Check the versions (see [Requirements](#requirements)).
3. Run:

   ```sh
   git clone https://github.com/tuna-os/mariner.git && cd mariner
   npm install      # fetches, or compiles, the node-gtk native addon
   npm start        # node --import node-gtk/register src/main.ts
   npm start -- ~/Documents   # open a specific folder
   ```

There is no build step: Node strips the TypeScript types when it loads each
file.

## Requirements

| Component | Minimum | Check |
| --- | --- | --- |
| Node.js | 22.18 (`engines` in `package.json`) | `node --version` |
| GTK | 4.16 | `pkg-config --modversion gtk4` |
| libadwaita | 1.5 | `pkg-config --modversion libadwaita-1` |
| Typelibs | `Gtk-4.0`, `Adw-1` | see [Missing typelib](#missing-typelib) |
| C toolchain, GObject-Introspection headers | only when no prebuilt node-gtk binary matches | |

[ripgrep](https://github.com/BurntSushi/ripgrep) is optional; it enables
full-text (in-file) search.

### Which Node version

`package.json` accepts Node ≥ 22.18, and the README says prebuilt node-gtk
binaries cover x64 Linux on Node 22, 24 and 26. A native addon is compiled
against one Node ABI, so a binary built for one major version does not load on
another. If you change Node versions after `npm install`, reinstall:

```sh
rm -rf node_modules && npm install
```

[PLAN.md §1](../PLAN.md) describes the maintainer's own setup: Node 26 with
`node_modules/node-gtk` symlinked to a local node-gtk build that only has the
Node 26 ABI. That is a personal joint-development arrangement (see
[Developing with a local node-gtk](#developing-with-a-local-node-gtk)), not a
requirement for contributors. If you copy it, you must stay on the Node
version that build targets.

## Validate before you push

```sh
npm test
npm run typecheck      # needs `npm install` first
npx @biomejs/biome@1.9.4 check <the files you touched>
```

`ci.yml` runs all three on every push and pull request (see
[AGENTS.md](../AGENTS.md)), so a failure you skipped locally turns up as a red
check. Biome is run only over the files a change touches, because `master`
still carries diagnostics from before the linter was added; a repo-wide
`biome check` reports problems that are not yours.

`npm test` needs no `node_modules` at all. Three suites,
`tests/comparator.test.ts`, `tests/thumbnail-service.test.ts` and
`tests/columns.test.ts`, need node-gtk and skip themselves when it is not
loaded. The summary line still reports
`skipped 0`, so a green local run has not necessarily run them. To run them:

```sh
xvfb-run -a node --import node-gtk/register --test --test-reporter=tap \
  tests/comparator.test.ts tests/thumbnail-service.test.ts tests/columns.test.ts
```

The automated suite does not exercise GTK widgets. For a UI change, launch the
app with `npm start` and try it.

## Troubleshooting

### `npm install` fails while building node-gtk

The addon is compiled when no prebuilt binary matches your platform and Node
version. Read the first error, not the last: it names the missing piece.

- `Package gtk4 was not found`, `libadwaita-1`, `gobject-introspection-1.0`,
  `cairo` or `glib-2.0`: install that package's development files. The table in
  [CONTRIBUTING.md](../CONTRIBUTING.md#system-setup) maps each name to the
  Fedora and Debian/Ubuntu packages.
- `pkg-config`, `make` or `g++` not found: install the C toolchain from the
  same page.
- `gyp` or Python errors: install `python3` (Arch: also `node-gyp`).
- It worked, then broke after a Node upgrade: reinstall, as above.

### Missing typelib

If startup fails in `gi.require` for `Gtk` 4.0 or `Adw` 1, the GObject
Introspection data is not installed. On Debian and Ubuntu that is
`gir1.2-gtk-4.0` and `gir1.2-adw-1`. List what is present with:

```sh
ls /usr/lib/*/girepository-1.0/ /usr/lib/girepository-1.0/ 2>/dev/null | grep -E '^(Gtk|Adw)-'
```

### GTK or libadwaita too old

Older versions build and then fail at runtime, or lack widgets Mariner uses.
Compare `pkg-config --modversion gtk4 libadwaita-1` with the table above. On a
release that ships older libraries, use a newer release or the Flatpak
(`org.tunaos.mariner`).

### The window does not open

- No display: on a headless machine run under `xvfb-run -a npm start`.
- `Cannot connect to display` over SSH or in a container: forward or set
  `DISPLAY`/`WAYLAND_DISPLAY`.

### A type-only import crashes at startup

`tsconfig.json` enforces erasable-only syntax. Use `import type` (or
`import { type X }`) for type-only imports; otherwise Node keeps the import and
fails on the missing runtime export. `enum`, `namespace` and constructor
parameter properties are not allowed. `npm run typecheck` catches these.

## Developing with a local node-gtk

`pnpm-workspace.yaml` overrides `node-gtk` with `link:../node-gtk`, so under
pnpm the dependency is a sibling checkout instead of the registry package:

```sh
git clone https://github.com/romgrk/node-gtk.git ../node-gtk   # next to mariner
# build it per its own README, then, in mariner:
pnpm install
pnpm start
```

A plain `npm install` ignores this file and pulls `node-gtk` from the registry.
That is also what the Flatpak ships: it installs offline from
`package-lock.json`, so changing `pnpm-lock.yaml` does not change what ships.
