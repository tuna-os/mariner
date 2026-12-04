# Security policy

## Reporting a vulnerability

Report vulnerabilities privately. Do not open a public issue or pull request
for one.

Use GitHub's private vulnerability reporting:
<https://github.com/tuna-os/mariner/security/advisories/new>

Please include the version or commit, how you installed Mariner (Flatpak, AUR,
from source), the steps to reproduce, and what an attacker gains.

You will get a reply from a maintainer, and we will keep you updated in the
advisory thread until the report is resolved. These are volunteer-run
projects, so we do not promise a fixed response or patch time.

## Supported versions

Mariner has no long-term-support branches. Security fixes land on `master` and
ship in the next release (the `org.tunaos.mariner` Flatpak). Please reproduce
against the latest release or current `master` before reporting.

## Scope

In scope: flaws in code in this repository that let a crafted file, file name,
path, archive, thumbnail source, or desktop entry run code, read or write files
outside what the user asked for, or leak data.

Out of scope:

- Vulnerabilities in GTK, libadwaita, GLib, node-gtk, Node.js, or other
  dependencies. Report those to their own projects. If Mariner's use of one
  makes it exploitable, report that here.
- Anything that needs an attacker who already has the user's permissions or
  can already run code as the user.
- This repository is a fork of [romgrk/mariner](https://github.com/romgrk/mariner).
  If the flaw is in code we have not changed, report it upstream too.

## Credit

We credit reporters in the published advisory unless you ask us not to.
