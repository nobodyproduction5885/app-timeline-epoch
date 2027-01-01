# Epoch

**Application** · Source under review

Connect events, people and ideas with evidence in interactive timelines.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Try a small example

Start with [`examples/simple-events.json`](examples/simple-events.json).

Compare the sample dates and identifiers before and after a portable export. Keep evidence references attached. Test any Windows bundle independently.

Run `node tools/qualification/review.mjs` for a [generated archive and offline review](docs/STATUS.md#generate-a-review). It checks competing trails, ambiguous names, evidence, nested timelines and synthetic discovery samples.

## Scope and data

Verify local packages before installation. Portable checks and Windows bundle checks cover different parts of the timeline workflow.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and `pnpm@12.10.1`. See [package scripts](package.json) for the available checks. Start in a clean checkout at the repository root.

```sh
node scripts/verify-vendor.mjs
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check:portable
pnpm run check:frontend
```

The portable checks exercise timeline data, the Tauri lockfiles, synthetic Git import and [Windows qualification procedures](docs/STATUS.md#windows-qualification). Frontend checks lint and build the application. Vendor packages are checked against their file digests before installation.

## License

[Source-available evaluation](LICENSE) applies to the original project material. Third-party components retain their own terms.
