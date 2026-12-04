# Developer notes

Mariner is a [GNOME Files](https://gitlab.gnome.org/GNOME/nautilus) clone
written in **TypeScript** on top of
[node-gtk](https://github.com/romgrk/node-gtk), GTK4 + libadwaita. It drives the
same Adw/Gtk widgets Nautilus does, so the UI matches closely.

<!-- hive-contribute-plea: donated-compute appeal, keep in sync across repos -->
## Contribute compute — no code needed

**[Donate time with your AI CLI](https://hub.tunaos.org/#contribute).**

Your machine runs one task at a time using your signed-in AI coding CLI.
The relay alternates between eligible **School** (OS) and **Reef** (apps)
hives after each task. If one hive has no work, the other can continue.

The guide covers prerequisites, verified `just` setup, credentials, provider
costs, and how to stop with Ctrl+C. Your subscription quota or API charges apply.
Never post account credentials or API keys in issues or pull requests.

## System setup

For a quick start, validation commands and troubleshooting, see
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

`npm install` compiles the node-gtk native addon against your system GTK
whenever no prebuilt binary matches your Node version. That needs a C toolchain,
the GTK / libadwaita / GObject-Introspection development files, and Node ≥ 22.18.
Install them before the first `npm install`.

Build prerequisites, by distribution. The Arch list is the `makedepends` and
`depends` of [`packaging/aur/PKGBUILD`](packaging/aur/PKGBUILD); the Fedora and
Debian/Ubuntu lines name the same components in each distribution's packages.

```sh
# Arch Linux
sudo pacman -S --needed base-devel nodejs npm node-gyp python pkgconf \
  gobject-introspection cairo glib2 gtk4 libadwaita

# Fedora
sudo dnf install gcc-c++ make python3 pkgconf-pkg-config nodejs npm \
  gtk4-devel libadwaita-devel gobject-introspection-devel cairo-devel glib2-devel

# Ubuntu / Debian
sudo apt install build-essential python3 pkg-config nodejs npm \
  libgtk-4-dev libadwaita-1-dev libgirepository1.0-dev libcairo2-dev libglib2.0-dev \
  gir1.2-gtk-4.0 gir1.2-adw-1
```

Some distributions ship a Node or GTK older than the minimum. Check both before
you build:

```sh
node --version                                          # v22.18 or newer
pkg-config --modversion gtk4 libadwaita-1 gobject-introspection-1.0
```

GTK must be ≥ 4.16 and libadwaita ≥ 1.5. For an older Node, install a current one
with NodeSource, nvm, or fnm. For an older GTK, use a newer release or the Flatpak.

If `npm install` stops on a missing dependency, match the module named in the
error to the package that provides it:

| Error names | Install (Fedora / Debian and Ubuntu) |
| --- | --- |
| `gtk4` | `gtk4-devel` / `libgtk-4-dev` |
| `libadwaita-1` | `libadwaita-devel` / `libadwaita-1-dev` |
| `gobject-introspection-1.0` | `gobject-introspection-devel` / `libgirepository1.0-dev` |
| `cairo` | `cairo-devel` / `libcairo2-dev` |
| `glib-2.0` | `glib2-devel` / `libglib2.0-dev` |
| `pkg-config` not found, or `make` / `g++` not found | `pkgconf-pkg-config`, `gcc-c++`, `make` / `pkg-config`, `build-essential` |

At startup, a `gi.require` failure for `Gtk` 4.0 or `Adw` 1 means the GIR typelib
is missing. Install the typelib package (`gir1.2-gtk-4.0`, `gir1.2-adw-1` on
Debian and Ubuntu).

## Development

```sh
npm install          # installs node-gtk + typescript/@types/node
npm start            # node --import node-gtk/register src/main.ts
npm test             # runs the Node test suite in tests/
npm run typecheck    # tsc --noEmit
```

TypeScript runs with **no build step** via Node's native type stripping (Node ≥
22.6 strips `.ts` by default). Requires GTK ≥ 4.16, libadwaita ≥ 1.5, and their
typelibs (`Gtk-4.0`, `Adw-1`).

> The `pnpm-workspace.yaml` override links `node-gtk` to a sibling `../node-gtk`
> checkout for developing the two together; a plain `npm install` pulls
> `node-gtk` from the npm registry instead.

Before submitting a change, run the validation commands CI gates:

```sh
npm test
npm run typecheck
npx @biomejs/biome@1.9.4 check <the files you touched>
```

CI runs biome only over the files a change touches — `master` predates the
linter and still carries diagnostics — so a repo-wide `biome check` will
report problems that are not yours.

`npm test` runs the service and core-logic tests under `tests/` using Node's
built-in test runner. Without node-gtk loaded, the three `gi:`-dependent
suites (`tests/comparator.test.ts`, `tests/thumbnail-service.test.ts` and
`tests/columns.test.ts`) skip without saying so in the summary. CI's
`gtk-tests` job runs the files it names, so a new `gi:` suite must be added to
its list; see [AGENTS.md](AGENTS.md) for the local command. UI changes still need a manual
launch with `npm start` because the automated suite does not exercise GTK
widgets.

## Architecture

Decoupled layers; the service layer is GTK-free and event-based, the UI layer
renders, and per-tab controllers wire them together.

```
src/
  core/        pure/runtime primitives (no UI logic)
    gio.ts            GFile proxy, constructors, attribute set
    format.ts         display name / size / type / date helpers
    comparator.ts     folders-first sort + binary-search insert
    navigation.ts     back/forward history (pure)
    process-stream.ts line-streaming over Gio.Subprocess (GLib-native async)
    emitter.ts        EventEmitter base
    types.ts          shared domain types (Entry, Place, Prefs, …)
  services/    GTK-free, emit events; one responsibility each
    directory-service.ts  async incremental enumeration + FileMonitor
    search-service.ts     spawns the worker, streams + resolves results
    file-operations.ts    time-sliced copy/move/delete/… with progress
    clipboard-service.ts  copy/cut state
    places-service.ts     sidebar places / bookmarks / volumes
  workers/
    search-worker.ts  pure-node recursive walker → NDJSON on stdout
  ui/          widgets only
    file-view.ts  grid + list + state stack (loading/empty/error/results)
    cells.ts · sidebar.ts · toolbar.ts · pathbar.ts · dialogs.ts
  tab.ts       per-tab controller (binds services ↔ view, owns nav + search)
  window.ts    shell assembly, actions, file-op progress UI
  main.ts      Adw.Application, accelerators, lifecycle
```

**Recursive search** is the reference flow for the async standard: it runs in a
**separate process** (`search-worker.ts`), streams matches back over a pipe
(serviced by the GLib loop, where libuv handles are not), resolves each match's
metadata asynchronously, and the view appends results **incrementally** with
explicit **loading / results / empty / error** states. Directory listing uses the
same async, incremental, cancellable approach (`enumerateChildrenAsync` +
batched `nextFilesAsync`). File operations run time-sliced on the idle loop so
large copies never block the UI, reporting progress in a bottom bar.

## Status & roadmap

GNOME Files parity plus net-new features are in: grid/list browsing, tabs, dual
pane, breadcrumb + location entry, places sidebar, live refresh, context-menu
operations, sort/show-hidden/zoom, recursive out-of-process + ripgrep content
search, Quick Look, command palette, and a disk-usage sunburst. See
[PLAN.md](PLAN.md) for the architecture, node-gtk gotchas, implementation notes,
and open ideas.

## node-gtk notes (gotchas hit while building)

- GFile/interface methods live on the interface **prototype** — routed via the
  `F` proxy in `core/gio.ts`.
- Under ESM `app.run()` returns immediately; an explicit `GLib.MainLoop` runs in
  `activate`, quit on `window-removed`.
- List factory / signal callbacks drop the emitter arg (factory → `(listItem)`).
- **GVariants passed into JS signal callbacks are corrupted**, so menu actions
  are driven by action identity + JS state, never the signal variant.
- `Gio.DataInputStream.readLineFinish` returns `[number[], len]`; at **EOF
  node-gtk returns an empty array** (not null), so a zero-length read = EOF
  (the line protocol must never emit blank lines).
- `GLib.getMonotonicTime()` returns a **BigInt** — convert before arithmetic.

## Packaging

The AUR package (`mariner-git`) and its notes live in
[`packaging/aur/`](packaging/aur/).
