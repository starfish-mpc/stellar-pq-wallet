# Stellar PQ Wallet & DeFi Playground

A production-ready **Post-Quantum Smart Account Wallet** for Stellar Protocol 30 (**CAP-0087** native FIPS 204 ML-DSA verification), including a Chrome/Firefox browser extension, a live Mainnet & Testnet DeFi playground, and a WASM-hash-gated fee sponsor with an **ML-KEM-1024** end-to-end encrypted multi-sig relay.

- **Live Playground & Downloads:** https://stellar-pq.starfish.industries
- **Smart Account Contract (SEP-55 Provenance, `v0.2.0`):** https://github.com/starfish-mpc/stellar-pq-account
- **Live Mainnet SEP-55 Proof (Soroscan):** [`CA325XHTJGPN7VGRNXKF6HR6ANNAUOLE6QK3D6WKFHLUMDN72NLVGEBS`](https://soroscan.io/contract/CA325XHTJGPN7VGRNXKF6HR6ANNAUOLE6QK3D6WKFHLUMDN72NLVGEBS)

> This repository contains the wallet extension, DeFi playground UI, and Cloudflare Worker sponsor/relay. The Soroban custom account contract (`__check_auth`) lives in its own repository at [`starfish-mpc/stellar-pq-account`](https://github.com/starfish-mpc/stellar-pq-account) so it can carry clean GitHub Actions + Sigstore **SEP-55** build provenance independent of frontend releases.

---

## Why This Wallet Is Different

Most post-quantum wallet demos are testnet-only prototypes talking to a single toy contract through a bespoke `window.<wallet>` global. **Stellar PQ Wallet** is built as a wallet you can actually use on Mainnet today for everything you would do with a pre-PQC wallet:

1. **Live on Mainnet Today (Not Testnet Vaporware)**
   - Both the extension and the playground support **Stellar Mainnet** and **Testnet**, transacting real XLM, USDC, and ecosystem DeFi assets on-chain.
2. **SEP-55 Build Provenance & Auditable Minimalism**
   - The companion contract ([`stellar-pq-account` v0.2.0](https://github.com/starfish-mpc/stellar-pq-account/releases/tag/v0.2.0)) is ~200 lines of Soroban Rust because all cryptographic verification is delegated to Protocol 30's native **CAP-0087** ML-DSA host functions.
   - Reproducibly built by GitHub Actions with **SEP-55 Sigstore attestation** and deployed under the identical WASM hash on both Testnet and Mainnet:
     `3b84d999ae41f11b15fbd8b1afc4d843fd4281598bae8943d69e57caf3ebb920`
   - Simple, inspectable, and verifiable enough to trust with real Mainnet funds — inspectable directly on [Soroscan](https://soroscan.io/contract/CA325XHTJGPN7VGRNXKF6HR6ANNAUOLE6QK3D6WKFHLUMDN72NLVGEBS).
3. **Real Ecosystem DeFi & Any Soroban Contract**
   - **Soroswap DEX:** Direct and automatic 2-hop swaps via XLM / USDC.
   - **Aquarius AMM:** Pool discovery, swaps, LP deposits, and LP withdrawals.
   - **DeFindex Yield Vaults:** Deposits and withdrawals on Mainnet Core V2 (SEP-56, 13-decimal shares), Testnet V1 PaltaLabs vaults, and custom vault `C...` IDs.
   - **Blend Lending:** Supply/withdraw collateral, borrow, repay, 1-signature atomic Supply + Borrow, and BLND emissions claim across all pool reserves.
   - **Multi-Asset SEP-41 / SAC Transfers:** Built-in curated tokens plus custom token lookup by `C...` contract ID or classic `CODE:GISSUER`.
   - **On-Chain ABI Contract Call Builder + Raw XDR Signer:** Loads live WASM `contractspecv0` metadata (with synthetic SEP-41 fallback) so you can simulate, build, authorize, and submit calls to **any** Soroban contract.
4. **Full FIPS 204 ML-DSA + True In-Extension E2EE Multi-Sig**
   - Supports **ML-DSA-44, ML-DSA-65, and ML-DSA-87** (public keys, signing, deployment, and rotation).
   - Supports both **`1-of-1`** and **`t-of-n` (up to 7 signers)** with on-chain key lifecycle management (`add_signer`, `remove_signer`, `replace_signer`, `set_threshold`, `update_config`) and in-place upgrades (`upgrade`).
   - For `t > 1`, proposals and partial signatures are encrypted end-to-end with **ML-KEM-1024 + ChaCha20-Poly1305** over a blind Cloudflare Durable Object WebSocket relay (`sha256(contractId)` rooms, auto-cleaned on quorum). Co-signing happens directly inside the **Chrome (MV3)** and **Firefox (MV2)** extensions with toolbar badge notifications — co-signers do **not** need the dApp tab open.
5. **Standard Wallet Standard (`stellar:signAuthEntry`) & Seamless MPC Path**
   - Registers via **Wallet Standard** instead of injecting a proprietary global, so it coexists cleanly with Freighter/Albedo and works with any Soroban dApp adopting `stellar:signAuthEntry`.
   - The exact same contract and playground work seamlessly with both this standalone extension (`t-of-n` on-chain multi-sig) **and** **Starfish MPC** (`1-of-1` off-chain threshold ML-DSA — keeping the on-chain footprint to a single signature while preserving threshold security and the same `C...` account address).
6. **Zero Ed25519 / `G...` Account Required**
   - A WASM-hash-gated fee sponsor inspects `ContractExecutable::Wasm` against the allowlisted contract hashes (`v0.2.0` and legacy `v0.1.0`) before sponsoring account deployment or execution.

---

## Verified On-Chain Proof Transactions

| Network | Description | Proof Link |
| --- | --- | --- |
| Mainnet | Upgraded `PqAccountContract` v0.2.0 with live **SEP-55** provenance on Soroscan | [`CA325X...LVGEBS`](https://soroscan.io/contract/CA325XHTJGPN7VGRNXKF6HR6ANNAUOLE6QK3D6WKFHLUMDN72NLVGEBS) |
| Mainnet | Create an **ML-DSA-44** smart account | [`e839f65a...cfb91f`](https://stellar.expert/explorer/public/tx/e839f65ad362447d1665cfcca8b0f3ab73d87fa3c4529b553b2b6029a4cfb91f) |
| Mainnet | Create an **ML-DSA-65** smart account | [`b7902760...f8b131`](https://stellar.expert/explorer/public/tx/b7902760669719a53a1cdd43cb44a65ff0997eb9946ce9e8d1ad207d9af8b131) |
| Mainnet | Create an **ML-DSA-87** smart account | [`1895a12f...f8b30f`](https://stellar.expert/explorer/public/tx/1895a12f41162331ef72651304c9d4c55e532eee2b975d8e6b2ad30e6ff8b30f) |
| Mainnet | On-chain key rotation (`replace_signer`) | [`6f1c5088...45225b`](https://stellar.expert/explorer/public/tx/6f1c508833488e4a94313d589c4dcede09cb8ce8a23f05dc3ecde1410445225b) |
| Mainnet | **Soroswap** XLM → USDC swap from PQ smart account | [`cd9baf7e...26b56e`](https://stellar.expert/explorer/public/tx/cd9baf7ef1f800af72158eba41c4aa0710701b0bfd5da00b103a9a170a26b56e) |
| Testnet | Create a **`2-of-2`** multi-sig smart account | [`772af7fa...d9a66`](https://stellar.expert/explorer/testnet/tx/772af7fa26c35962d3db6b7aacc5a862cf0ee198b0a13abd01d4804921cd9a66) |
| Testnet | **`2-of-2`** E2EE multi-sig **Soroswap** XLM → USDC swap | [`13df98e9...cac132`](https://stellar.expert/explorer/testnet/tx/13df98e9c437d9e0129385cb2e8d246ceb2982258cd6befe57fabf5ca4cac132) |

---

## Architecture

```mermaid
flowchart LR
    UI["DeFi Playground (React + Vite)\nSoroswap · Aquarius · DeFindex\nBlend · SAC · ABI Call Builder"]
    EXT["Stellar PQ Wallet Extension\nChrome MV3 / Firefox MV2\nML-DSA-44/65/87 + ML-KEM-1024"]
    PEER["Co-Signer Extension(s)\n(no dApp tab required)"]
    CF["Cloudflare Worker\nWASM-Gated Fee Sponsor\n+ Blind E2EE Durable Object Relay"]
    RPC["Stellar Protocol 30 RPC\nPqAccountContract (__check_auth)\nCAP-0087 Native ML-DSA Verify"]

    UI -- "Wallet Standard\nstellar:signAuthEntry" --> EXT
    EXT <-- "ML-KEM-1024 + ChaCha20-Poly1305\n(WebSocket, blinded room)" --> CF
    PEER <-- "E2EE proposal & partial sigs" --> CF
    UI -- "Sponsor deploy / submit\n(WASM hash allowlist)" --> CF
    CF --> RPC
    EXT -- "Simulate / deploy" --> RPC
```

---

## Cryptographic & On-Chain Specs

| Component | Details |
| --- | --- |
| **ML-DSA-44** | 1,312 B public key · 2,420 B signature |
| **ML-DSA-65** | 1,952 B public key · 3,309 B signature |
| **ML-DSA-87** | 2,592 B public key · 4,627 B signature |
| **Key Addressing** | `key_id = sha256(xdr(SignerKey))` · signatures sorted strictly ascending by `key_id` |
| **E2EE Multi-Sig Relay** | `ML-KEM-1024` + `ChaCha20-Poly1305` · blinded `sha256(contractId)` rooms · auto-cleanup on quorum |
| **Contract WASM Hash (`v0.2.0`)** | `3b84d999ae41f11b15fbd8b1afc4d843fd4281598bae8943d69e57caf3ebb920` (identical on Testnet & Mainnet; legacy `v0.1.0`: `d911afe4ce44478107daca7a0641a726e98f17aa4d93f86fe661653329d0631f`) |
| **Max Signers / TTL** | Up to `7` signers · ~180-day TTL (clamped to network `max_ttl`) · permissionless `extend_ttl()` |
| **Soroswap Router** | Mainnet & Testnet (`CCJUD...E7BRD`) |
| **Aquarius Router** | Mainnet `CBQDHN...C6QUK` · Testnet `CBCFTQ...5A6GD` |
| **DeFindex Vaults** | Mainnet Core V2 SEP-56 `CCO62K...N22CJ` (`dfXLM-CORE`), `CCHI54...4453` (`dfUSDC-CORE`) · Testnet V1 `CCLV4H...FSF6` (XLM), `CBMVK2...DWHN` (USDC) |
| **Blend Pool** | Mainnet Fixed V2 · TestnetV2 |

---

## 60-Second Quickstart

Chrome Web Store and Mozilla Add-ons listings are currently under review. In the meantime, download the unpacked extension builds directly from https://stellar-pq.starfish.industries:

1. **Install the extension** (Chrome MV3 or Firefox MV2 `.zip` from the live site — or build from source below):
   - **Chrome / Brave / Edge:** Unzip `stellar-pq-wallet-chrome.zip`, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder.
   - **Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and select `stellar-pq-wallet-firefox.zip`.
2. Open the **Stellar PQ Wallet** popup, create an ML-DSA-44/65/87 key, and deploy a `C...` smart account (Testnet or Mainnet; gas sponsored).
3. Open https://stellar-pq.starfish.industries, click **Connect Wallet**, and approve the connection.
4. On Testnet, click **+10 XLM** to fund from the WASM-gated sponsor, then try a Soroswap swap, Aquarius LP deposit, DeFindex vault deposit, Blend atomic supply + borrow, arbitrary ABI contract call, or a `2-of-2` Chrome ↔ Firefox E2EE multi-sig transaction.

---

## Repository Structure

```text
extension/       Chrome (MV3) & Firefox (MV2) Wallet Standard extension (esbuild)
playground/      React + Vite DeFi playground & landing page
coordinator/     Cloudflare Worker (WASM-gated fee sponsor + Durable Object E2EE relay)
                 and local Node/Bun dev server (coordinator/local-server.ts)
wrangler.toml    Cloudflare Worker + static assets configuration
```

---

## Build, Test & Local Development

Requires **Node.js 20+** and **Bun** (for the unit test suite and local coordinator server).

```bash
# Install dependencies
npm install

# Type-check the extension
npm run typecheck:ext

# Build extension (Chrome MV3 + Firefox MV2 zips) and playground UI
npm run build

# Run unit tests (ABI spec encoding, token resolution, sponsor allowlist)
npm test
```

Running locally:

```bash
# Terminal 1: local sponsor & E2EE WebSocket relay
npm run dev:coordinator

# Terminal 2: Vite dev server for the playground UI
npm run dev:ui
```

Deploying to Cloudflare Workers (requires `wrangler` auth and configured sponsor secrets):

```bash
npm run deploy
```

> Environment variables for `coordinator/` (`FEE_PAYER_SECRET` / `MAINNET_FEE_PAYER_SECRET`) and optional AMO signing (`extension/.env.amo`) are intentionally excluded via `.gitignore`.

---

## Related Repositories

- **Contract (`v0.2.0`, SEP-55 attested):** https://github.com/starfish-mpc/stellar-pq-account

## License

[MIT](LICENSE)
