# Epoch · Current scope

Connect events, people and ideas with evidence in interactive timelines.

Verify local packages before installation. Portable checks and Windows bundle checks cover different parts of the timeline workflow.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../examples/simple-events.json). Compare the observed result with the expected behavior before relying on it.

Use the declared package manager and verify vendor files first. Portable timeline checks run independently of native packaging.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Test references

- [`tools/tests/completion-contract.test.mjs`](../tools/tests/completion-contract.test.mjs)
- [`tools/tests/current-bundle-receipt.test.mjs`](../tools/tests/current-bundle-receipt.test.mjs)
- [`tools/tests/discovery-metrics.test.mjs`](../tools/tests/discovery-metrics.test.mjs)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.
