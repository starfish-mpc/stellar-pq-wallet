# Stellar PQ Wallet (Browser Extension)

Standalone Post-Quantum (ML-DSA / FIPS 204) Soroban smart-account wallet extension for Stellar (Testnet & Mainnet), supporting Wallet Standard discovery and end-to-end encrypted m-of-n multi-signature coordination.

## Reproducible Build Instructions (Mozilla AMO Review)

### Requirements
- **Node.js** 22+ (with `npm`)
- `zip` CLI (available by default on Linux/macOS)

### Build Steps
```bash
npm install
npm run build
```

This runs `node build-esbuild.js`, which bundles the TypeScript/TSX sources with `esbuild` (`minify: false`, source maps enabled) and outputs:
- Unpacked Firefox extension (MV2): `build/firefox/` (using `manifest.json.ff`)
- Packaged Firefox archive: `build/stellar-pq-wallet-firefox.zip`
- Unpacked Chrome extension (MV3): `build/chrome/` (using `manifest.json`)
- Packaged Chrome archive: `build/stellar-pq-wallet-chrome.zip`
- Clean source archive (when built outside an already-extracted source package): `build/stellar-pq-wallet-firefox-source.zip`

Optional type check:
```bash
npm run typecheck
```

## Notes on Third-Party Dependencies & Validator Warnings
All bundled code is generated solely from `src/` and standard pinned npm packages declared in `package.json`:
- `react` / `react-dom` (UI popups; accounts for `innerHTML` warnings in `dist/popup.js`, `dist/connect.js`, and `dist/sign.js`)
- `@stellar/stellar-sdk` (transitively pulls in `get-intrinsic` / `function-bind` / `globalThis` polyfills; accounts for `eval` / `Function` warnings in `dist/background.js`)
- `@noble/ciphers`, `@noble/hashes`, `@noble/post-quantum`, `@scure/base` (FIPS 204 ML-DSA signing, FIPS 203 ML-KEM-1024 key exchange, and ChaCha20-Poly1305 encryption)
- `@wallet-standard/base`, `@wallet-standard/core`, `@wallet-standard/errors`
- `buffer` (browser `Buffer` shim via `buffer-shim.js`)

No remote code is loaded at runtime, and no analytics or user telemetry are collected.
