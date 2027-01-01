# Epoch · Current scope

Connect events, people and ideas with evidence in interactive timelines.

Verify local packages before installation. Portable checks and Windows bundle checks cover different parts of the timeline workflow.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../examples/simple-events.json). Compare the observed result with the expected behavior before relying on it.

Use the declared package manager and verify vendor files first. The full portable suite also checks the contents of the Windows qualification scripts.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Generate a review

With Node 24.18 or later in the 24.x line, run the following from the repository root. The generator uses Node built-ins and needs no package installation.

```sh
node tools/qualification/review.mjs --seed 42
```

The equivalent package script is `pnpm run epoch:review`. Use `--out <existing-directory>` to keep a run outside the checkout. Each invocation creates a fresh subfolder there or in the system temporary directory. Seeds are integers from 0 through 4294967295. Keep the printed folder if you want to compare runs.

1. Open `review.html` offline. Compare the disputed shortcut with the two dated claims. Check why the two signatures remain separate and which records are missing evidence.
2. Inspect the linked JSON reports and the selected timeline. The `invalid` subfolder holds deliberate negative controls. Keep these files out of imports.
3. Change a test case or improve the tool, then rerun with the same seed. Compare `summary.json` for check outcomes, graph input digest and candidate counts. For a different ordering, era and synthetic graph, try seed 43. A failed check leaves its diagnostic in the summary and sets a nonzero exit status. A setup or write failure may leave an incomplete directory.
4. Keep a regression test for each accepted fix. Run `node --test tools/tests/generated-review.test.mjs` and the full source checks before integration.

Portable node queries and timeline extraction now reject ambiguous exact titles. Supply the record ID when two titles match. An exact ID still takes precedence.

The [review workflow](../tools/qualification/review.mjs) uses the same generation and extraction functions as the portable commands. It writes synthetic test files exclusively in its new directory. File publication by the regular CLI is covered separately by the [output safety tests](../tools/tests/portable-output-safety.test.mjs). The 512- and 513-node cases compare the portable index with a separate enumeration of every possible pair. These fixtures have unique titles, boilerplate above the term frequency limit and distinct years. A pair qualifies through a shared tag, a gap of eight or fewer positions in chronological order, or both. Existing connections are excluded in either direction. The review verifies membership and each reason, including pairs beyond the 50 examples in the CLI report. Compare the input hashes in `metrics.discovery` before attributing a change in counts to a code change.

These checks verify the synthetic rules. They do not measure native recall, precision, persistence or usability. No results are uploaded and no suggestion is accepted automatically.

## Measure research discovery

Run `node tools/qualification/review.mjs --research --seed 43` from the checkout with Node 24 and a Rust 2024 toolchain. The opt-in [research runner](../tools/qualification/research.mjs) builds a small [probe](../tools/qualification/research-probe/main.rs) using Cargo offline with its committed lockfile. The locked crates must already be cached. Use `--out <existing-directory>` for an external output parent. The ordinary portable review stays Node-only.

Open `research.html` and expand a collection to inspect competing testimony, the ranked queue, score explanations and the eight leads worth comparing. `research.json` records the settings, source and input hashes, compiler warnings, results for each question, missed leads and aggregate measurements. The neighboring dataset and label files support review. Exit zero means the diagnostic completed. Check `totals[].targetMet` for performance. A failed build, malformed input or invalid ranking stops the run.

The [fictional cases and labels](../tools/qualification/research-cases.mjs) were committed before the first scoring run. This is a development set made by the same author as the evaluation. Keep it separate from independent acceptance results. Seeds vary input order and the larger archive's background material. They do not add independent judgments.

- The canal closure, photographic anomaly, printing dispute and rail delay each have 12 core records, including four misleading controls. Each case has eight relevant comparison pairs, 37 negative pairs and 17 unjudged pairs after removing three existing claims and one dismissal. A contradictory source can be a relevant lead.
- The probe imports the product Rust validation, candidate generation and scoring modules directly. It mirrors suppression, date orientation and ranking from the store in memory. It does not run SQLite persistence, mutate a workspace or create suggestions. No labels are sent to the scorer.
- Repeat each question with 501 municipal records added. This changes both the corpus and the candidate strategy. Do not pool the repeated leads as new examples. Pairs involving the additional records remain unjudged.
- Score the first 5 and 12 eligible results per collection with the same 0.35 floor. Recall divides hits by known leads. Judged precision excludes unjudged returns. Lower and upper bounds count every unjudged return as incorrect or correct. The report also gives candidate recall, F1, reviews per hit and contributor counts. The development targets are 70% recall and 75% judged precision.

### Compare a saved run

Add `--compare <path-to-research.json>` to a research run with the same seed. The before-and-after table reports hits, false positives, unjudged results, recall and judged precision for both budgets. Comparison checks the input digests, labels, metric definitions, protocol and aggregate counts. Keep the entire baseline folder for independent review. Changes to the scenario generator require a new baseline.

Discovery uses small direct timelines, references, claims with disputed evidence and terms from source quotations as review context. A nearby date or common phrase does not establish identity. For undated members of tightly dated collections the context can discount a distant match without assigning the record a date. Explicit group expansion is limited to 24 records. A repeated quotation cannot evict a text match from the index. Import reconciliation still uses the original node-only scoring path. Suggestions stay pending and neutral until reviewed.

The four synthetic archives were used during development. Results measure this diagnostic only. Treat each queue limit separately and examine precision bounds before interpreting an improvement.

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
