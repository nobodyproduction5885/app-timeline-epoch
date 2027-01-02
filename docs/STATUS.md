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
- Score the first 5 and 12 eligible results per collection with the same 0.35 floor. Recall divides hits by known leads. Judged precision excludes unjudged returns. Lower and upper bounds count every unjudged return as incorrect or correct. The report also gives candidate recall, F1, reviews per hit and contributor counts. At twelve results the targets are 70% recall and 75% judged precision.

### Compare a saved run

Add `--compare <path-to-research.json>` to a research run with the same seed. The before-and-after table reports hits, false positives, unjudged results, recall and judged precision for both budgets. Comparison checks the input digests, labels, metric definitions, protocol and aggregate counts. Keep the entire baseline folder for independent review. Changes to the scenario generator require a new baseline.

Discovery uses small direct timelines, references, claims with disputed evidence and terms from source quotations as review context. A nearby date or common phrase does not establish identity. For undated members of tightly dated collections the context can discount a distant match without assigning the record a date. Explicit group expansion is limited to 24 records. A repeated quotation cannot evict a text match from the index. Import reconciliation still uses the original node-only scoring path. Suggestions stay pending and neutral until reviewed.

The four synthetic archives were used during development. Results measure this diagnostic only. Treat each queue limit separately and examine precision bounds before interpreting an improvement.

### Fresh cases and early recommendations

Select a fixed suite with `--research --suite development` (default), `--suite audit` (three new collections) or `--suite validation` (twelve reserve collections). The research command builds the release probe offline. The Node-only checks remain separate.

One author wrote the cases, labels and scoring change. These are new fictional scenarios held apart from tuning, with no independent adjudication or reviewer agreement measurement. The author knew the cases. The initial audit results were visible before ranking changes. The reserve results were withheld until the scorer was committed. All results are now exposed. Treat replays as regression diagnostics. Independent acceptance still requires new cases and a separate evaluator without access to scoring or previous ranks.

The [reserve generator](../tools/qualification/research-validation.mjs) maps each archive's twelve records to distinct IDs. Each case has two disputed accounts, a reference, a dismissal and ten known leads. The three [first](../tools/qualification/validation-a.json), [second](../tools/qualification/validation-b.json) and [third](../tools/qualification/validation-c.json) batches contain 120 positives and 243 explicit negatives in total. Unlisted comparisons remain unknown. The same municipal background process is reused. The questions and labels stay outside the Rust input.

To reproduce the paired comparison, use the commit titled “Freeze twelve reserve archives and measure top-five yield before ranking changes” for the baseline. Save the output folder, then run the second command on the candidate with the path to that baseline.

```sh
node tools/qualification/review.mjs --research --suite validation --seed 43
node tools/qualification/review.mjs --research --suite validation --seed 43 --compare <path-to-baseline-research.json>
```

Compare each workload separately. Five slots per archive cannot reach 70% recall with eight or ten known leads. Report hits per available slot at five, counting empty slots as misses. Keep the 70% recall and 75% judged precision criteria at twelve.

| Indexed suite, seed 43 | Hits in first five | Hits at twelve | Judged precision at twelve after |
| --- | ---: | ---: | ---: |
| Development | 13 → 17 of 20 slots | 27 → 26 of 32 leads | 26/33 |
| Initial audit | 8 → 10 of 15 slots | 14 → 14 of 30 leads | 14/22 |
| Reserve | 35 → 39 of 60 slots | 62 → 62 of 120 leads | 62/90 |

The indexed reserve gained four disputed-account comparisons in the first five (7 → 11). Other relevant comparisons held at 28. Every reserve question includes a relevant dispute, which favors this rule. At five, explicit false positives fell from 16 to 15 and unknowns from nine to six. At twelve, 16 positives never entered the candidate set, 39 scored below 0.35 and three fell outside the limit. Both targets were missed. The 32 unknowns among 122 returns put precision between 50.8% and 77.0%. On the smaller reserve workload, five-slot hits rose from 35 to 39 and twelve-result hits stayed at 62. A tradeoff in the original indexed printing case moved a known comparison based on “May” from rank 10 to 14.

### Tracking missing comparisons

Use `ece779c` as the baseline for this follow-up. Run each suite with seed 43 on both revisions and pass each baseline's own `research.json` to the corresponding candidate run. The report traces each known pair through candidate generation, the score threshold and the top twelve. A generated pair can still be too weak to recommend. The original labels and input files are unchanged.

The index now compares records of a rare kind across chronology and timeline boundaries, including undated material. The kind must have at most 24 members and occupy at most a quarter of the graph. This adds at most 23 peers per record and contributes zero to the score. The reserve has twelve artifacts among 501 municipal datasets. The result depends on that structure and cannot establish recall for common kinds.

Of 39 original low scores, 23 carried the reused-title warning. Of the rest, eight lacked any distinctive match beyond timing or membership, three relied on tags, two on quotations, two on matching terms and one had a distant-date warning. These categories describe the baseline explanations. They do not prove what caused a miss.

Discovery checks codes in descriptions, discounts weak namesakes and considers direct members of small timelines containing accounts or references about a common dispute. Context stops at one timeline membership step. A number or short plural alone cannot create a recommendation. Import reconciliation stays on its existing path.

| Indexed reserve at twelve, seed 43 | Found | Outside twelve | Below 0.35 |
| --- | ---: | ---: | ---: |
| Originally absent (16) | 1 | 1 | 14 |
| Originally below 0.35 (39) | 12 | 6 | 21 |
| Originally outside twelve (3) | 0 | 2 | 1 |
| Originally found (62) | 62 | 0 | 0 |

All 120 known pairs entered scoring. The index generated 381,961 candidates across the twelve collections, up from 381,765. The orchard comparison of “bud” and “buds” reached rank five. The census street number reached rank thirteen. The remaining fourteen newly generated pairs lacked sufficient support.

The first five slots returned 42 hits instead of 39, with nine false positives and nine unjudged returns. At twelve, recall improved from 51.7% to 62.5%, below the 70% target. Judged precision improved from 68.9% to 78.9%, above the 75% target. False positives fell from 28 to 20. The 41 unjudged returns out of 136 put overall precision between 55.1% and 85.3%.

The indexed development and audit suites returned 26/32 and 15/30 at twelve, previously 26 and 14. For the smaller twelve-record workloads, development slipped from 25 to 24 hits, audit rose from 14 to 16, and the reserve rose from 62 to 76. These exposed cases informed tuning. Independent acceptance remains open.

### Recovering nine leads and reviewing unknown pairs

Compare with the validation run at `0c9bc3d` using seed 43 and the same 120 positive and 243 negative labels. All comparisons here use exposed synthetic cases. Keep the original labels frozen. Use fresh collections for independent acceptance.

Discovery uses small quantities with their following term, possible clock readings within 15 minutes in a shared timeline with compatible years, and corroboration from tags and related series. It discounts isolated word matches, repeated wording of a tag and unrelated namesakes of records in a dispute. These are reasons for review only. The eligibility floor remains 0.35.

| Indexed validation | Before | After |
| --- | ---: | ---: |
| Hits in the first five slots | 42/60 | 46/60 |
| Recall at twelve | 75/120 (62.5%) | 84/120 (70.0%) |
| Precision among judged returns at twelve | 75/95 (78.9%) | 84/96 (87.5%) |
| Known false positives | 20 | 12 |
| Unjudged returns | 41 | 45 |

All 75 earlier hits remained. Five gains had ranked below the first twelve and four had scored below the floor. Of the remaining 36 misses, six ranked outside the queue and 30 fell below the floor. With 45 unresolved returns, precision across all 141 returns could range from 59.6% to 91.5%. The smaller validation collections reached 79/120. Indexed development reached 26/32 and audit reached 17/30. Audit missed both targets.

Use the **original** validation report to review the original 41 pairs. The revised queue retained 36 of them and introduced nine other unjudged pairs. Replace the paths below with the saved report and reviewer copies. Keep the outputs outside the checkout.

```powershell
node tools/qualification/research-judgments.mjs $baseline > $blankPacket
node tools/qualification/research-judgments.mjs $baseline $firstReview $secondReview > $comparison
```

Give each independent reviewer only the blank packet. Each person or isolated reviewer fills in `relevant` and `reason` without consulting the scorer, labels, ranks, or the other review. The comparison checks the source digests and packet contents. It cannot verify reviewer independence. Record reviewer identities separately. Resolve null consensus entries with a third blinded review. Keep new judgments separate from the original benchmark.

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
