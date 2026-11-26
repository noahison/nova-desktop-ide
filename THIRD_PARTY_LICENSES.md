# Third-party notices and dependency review

## Upstream attribution

Local Agent Command Center is an independent project, not affiliated with or endorsed by Conway Research. It incorporates and modifies portions of the upstream Automaton project by Conway Research. The original MIT license and its original `Copyright (c) 2026 Conway` notice are preserved in `LICENSE`; copyright notices in inherited source files must also remain intact. References to the upstream name here identify provenance, not product branding or an endorsement.

## Automated dependency inventory

On 2026-11-25, `pnpm licenses list --json` was run for the workspace using the current pnpm lockfile. It reported MIT, BSD-2-Clause, BSD-3-Clause, ISC, Apache-2.0, Python-2.0, BlueOak-1.0.0, 0BSD, Unlicense, dual-license expressions, LGPL-3.0-only, and three entries with unknown package metadata. No GPL-only or AGPL entry was reported by this command. This is a metadata inventory, not a substitute for examining the exact packages shipped or a legal opinion.

The pre-existing `THIRD_PARTY_LICENSES.txt` contains a production dependency and notice inventory and retains package-specific notices; it also calls out version-review and missing-notice cases. Electron, Chromium and build tools have their own licenses and notices; include the applicable ones with any binary distribution.

## NOVA frontend additions

The React frontend added on 2026-11-26 has a separate npm lockfile. A `license-checker --production` scan of its installed tree reported mostly MIT/ISC/BSD/Apache licenses, two SIL OFL 1.1 font packages (Inter and JetBrains Mono), and CC-BY-4.0 for `caniuse-lite`; its UNLICENSED entry refers to this private frontend package itself. The scan includes dependencies that may not be present in the final bundle and does not establish which notices the final artifact must carry. The existing text inventory predates these additions and is **not a complete notice set for the new React bundle**. Before redistribution, inventory the exact bundled frontend dependencies and include their applicable license texts and attributions, including the font notices.

## Document extraction additions

The document-attachment patch adds `mammoth@1.9.1` (BSD-2-Clause), `pdfjs-dist@4.10.38` (Apache-2.0) and `yauzl@3.2.0` (MIT). Their direct-package notices are included in `THIRD_PARTY_LICENSES.txt`; additional transitive and optional packages must be reviewed against the exact distributable before release. The existing inventories remain historical and are not a complete notice set for the current packaged app.

## LGPL and unknown metadata

- `rpc-websockets@9.3.5` is reported by the pnpm lockfile inventory as LGPL-3.0-only. A separately installed top-level copy was observed at 9.3.9; reconcile the exact installed and packaged tree against the lockfile before release. LGPL obligations can include providing license and copyright notices, access to the corresponding library source and modifications, and a practical way for recipients to replace or relink the library where applicable. Commercial use is not automatically prohibited, but the actual distribution and linking need legal review. See https://www.gnu.org/licenses/lgpl-3.0.html.
- `eyes@0.1.8`: package metadata reported unknown; its installed `LICENSE` contains MIT terms. Confirm that the exact shipped version and notice match.
- `valid-url@1.0.9`: package metadata reported unknown; its installed `LICENSE` contains MIT terms. Confirm the exact shipped version and notice.
- `text-encoding-utf-8@1.0.2`: package metadata reported unknown; its installed `LICENSE.md` contains Unlicense text and credits the Encoding Standard. Confirm the exact shipped version, attribution and notices.

## Before redistribution

1. Reinstall from the frozen lockfile, inventory the exact production tree **and** packaged Electron/Chromium/build components, and reconcile the installed `rpc-websockets` version.
2. Review every `Unknown` and `VERSION REVIEW REQUIRED` entry in `THIRD_PARTY_LICENSES.txt`, retain the actual corresponding copyright and license texts, and supply any required notices and source offers.
3. Review LGPL compliance for the final packaging and distribution method with qualified counsel. Recheck licenses whenever dependencies change.
4. Independently check the proposed name and icon for trademark conflicts in relevant jurisdictions. This notice does not establish trademark clearance.
