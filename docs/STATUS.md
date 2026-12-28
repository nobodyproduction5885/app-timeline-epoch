# Epoch · Current scope

Connect events, people and ideas with evidence in interactive timelines.

Verify local packages before installation. Portable checks and Windows bundle checks cover different parts of the timeline workflow.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../examples/simple-events.json). Compare the observed result with the expected behavior before relying on it.

Use the declared package manager and verify vendor files first. The full portable suite also checks the contents of the Windows qualification scripts.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Test references

- [`tools/tests/completion-contract.test.mjs`](../tools/tests/completion-contract.test.mjs)
- [`tools/tests/current-bundle-receipt.test.mjs`](../tools/tests/current-bundle-receipt.test.mjs)
- [`tools/tests/discovery-metrics.test.mjs`](../tools/tests/discovery-metrics.test.mjs)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.

## Browser preview

The [web smoke pack](../.photoshoot/packs/web-smoke.json) defines two timeline views and a graph view. The [project](../.photoshoot/project.json) starts a separate Vite server on loopback with the sample workspace. Review the start command before running the pack. No installed application or personal database is needed. Inspect generated images before approving any output.

## Windows qualification

[Invoke-EpochQualification.ps1](../scripts/Invoke-EpochQualification.ps1) dispatches three procedures. Review the source commit, host, test identity and managed evidence location before starting a Windows run. Use an isolated Windows profile and a clean checkout. Set `EPOCH_ACCEPTANCE_EVIDENCE_ROOT` to an existing managed directory outside the checkout and personal data.

- `native-dialogs` uses the supplied Photoshoot checkout and an existing debug build. It interacts with real Windows dialogs.
- `installer-evidence` checks build prerequisites and builds uninstalled bundles. Preserve the output and receipt digest separately.
- `installed-preflight` verifies a pinned receipt and checks for existing processes, data, ownership conflicts and registrations. It requires the qualified commit to be integrated into a clean local main branch with the same tree and a matching origin/main. Refresh that tracking reference first. [Current preflight](../scripts/Invoke-EpochCurrentInstalledPreflight.ps1) additionally requires the same commit.

Both preflights leave installation on hold. Passing portable tests establishes script syntax, rejection of an unexpected source and a round trip through a fictional Git history. It does not establish interactive acceptance, installation, removal, signing or release readiness.
