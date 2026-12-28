# Epoch

**Application** · Source under review

Connect events, people and ideas with evidence in interactive timelines.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Try a small example

Start with [`examples/simple-events.json`](examples/simple-events.json).

Compare the sample dates and identifiers before and after a portable export. Keep evidence references attached. Test any Windows bundle independently.

## Scope and data

Verify local packages before installation. Portable checks and Windows bundle checks cover different parts of the timeline workflow.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and `pnpm@12.10.1`. See [package scripts](package.json) for the available checks. Start in a clean checkout at the repository root.

```sh
node scripts/verify-vendor.mjs
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
node --test tools/tests/discovery-metrics.test.mjs tools/tests/graph-layout.test.mjs tools/tests/photoshoot-recipes.test.mjs tools/tests/native-e2e-contract.test.mjs
```

These checks cover the frontend build, ranking metrics, graph layout, browser preview recipes and native CLI argument handling. The full `pnpm run portable:test` command also checks [Windows qualification files](docs/STATUS.md#windows-qualification) that are absent from the public source.

These checks cover selected components. See [validation boundaries](docs/STATUS.md) before using the results to assess a release.

## License

[Source-available evaluation](LICENSE) applies to the original project material. Third-party components retain their own terms.
