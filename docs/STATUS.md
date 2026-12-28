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

The complete `pnpm run portable:test` suite includes contract checks for three missing files in `scripts/`:

- `Invoke-EpochQualification.ps1`
- `Invoke-EpochInstalledPreflight.ps1`
- `Invoke-EpochCurrentInstalledPreflight.ps1`

The native journey harness also imports `tools/qualification/project-history.mjs`, which is absent. Help and argument validation are available without that module. Keep Windows qualification open until the reviewed procedures and project history source are available. The preview tests do not establish installer safety, host eligibility or native acceptance.
