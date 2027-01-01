import {
    assertContractAddress,
    bytesToHex,
    formatUnits,
    getActiveNetworkConfig,
    hexToBytes,
    parseUnits,
    prepareUnsignedOp,
    resolveOuterFeePayer,
    sdk,
    simulateRead,
    sortContractIds,
    type ClientLogger,
    type DefindexVaultKind,
    type PrepareResponse,
} from './stellarClient';
import type { TokenInfo } from './tokens';

const { Address, Operation, StrKey, nativeToScVal, scValToNative, xdr } = sdk;

const textDecoder = new TextDecoder();

function decodeSymbolOrString(val: unknown): string {
    if (typeof val === 'string') return val;
    if (val instanceof Uint8Array) return textDecoder.decode(val);
    return String(val ?? '');
}

function sortTokenPair(tokenA: TokenInfo, tokenB: TokenInfo): {
    tokens: [TokenInfo, TokenInfo];
    scVec: ReturnType<typeof xdr.ScVal.scvVec>;
} {
    if (tokenA.contractId === tokenB.contractId) {
        throw new Error('Select two different tokens for the pool');
    }
    const sortedIds = sortContractIds([tokenA.contractId, tokenB.contractId]);
    const first = sortedIds[0] === tokenA.contractId ? tokenA : tokenB;
    const second = first.contractId === tokenA.contractId ? tokenB : tokenA;
    const scVec = xdr.ScVal.scvVec([
        new Address(first.contractId).toScVal(),
        new Address(second.contractId).toScVal(),
    ]);
    return { tokens: [first, second], scVec };
}

function poolIndexToScVal(poolIndexHex: string) {
    const bytes = hexToBytes(poolIndexHex);
    if (bytes.length !== 32) {
        throw new Error(`Aquarius pool_index must be 32 bytes (got ${bytes.length})`);
    }
    return xdr.ScVal.scvBytes(Buffer.from(bytes));
}

// =============================================================================
// Aquarius AMM
// =============================================================================

export type AquariusPoolInfo = {
    poolIndexHex: string;
    poolAddress: string;
    poolType: string;
    tokens: [TokenInfo, TokenInfo];
    reserves: [string, string];
    reservesRaw: [bigint, bigint];
    shareTokenId?: string;
    userShares?: string;
    userSharesRaw?: bigint;
};

export async function discoverAquariusPools(
    tokenA: TokenInfo,
    tokenB: TokenInfo,
    userContractId?: string,
): Promise<AquariusPoolInfo[]> {
    const cfg = getActiveNetworkConfig();
    const router = cfg.contracts.aquariusRouter;
    const { tokens, scVec } = sortTokenPair(tokenA, tokenB);
    const hasValidUser = Boolean(userContractId && StrKey.isValidContract(userContractId.trim()));
    const userAddrVal = hasValidUser ? new Address(userContractId!.trim()).toScVal() : undefined;

    const mapVal = await simulateRead(router, 'get_pools', [scVec]);
    if (!mapVal || mapVal.switch().name !== 'scvMap') {
        return [];
    }

    const entries = mapVal.map() ?? [];
    const pools = await Promise.all(
        entries.map(async (entry): Promise<AquariusPoolInfo | null> => {
            try {
                const keyVal = entry.key();
                const addrVal = entry.val();
                if (keyVal.switch().name !== 'scvBytes' || addrVal.switch().name !== 'scvAddress') {
                    return null;
                }
                const poolIndexHex = bytesToHex(Uint8Array.from(keyVal.bytes()));
                const poolAddress = Address.fromScVal(addrVal).toString();
                const idxVal = xdr.ScVal.scvBytes(Buffer.from(keyVal.bytes()));

                const [reservesVal, typeVal, shareIdVal] = await Promise.all([
                    simulateRead(router, 'get_reserves', [scVec, idxVal]).catch(() => undefined),
                    simulateRead(router, 'pool_type', [scVec, idxVal]).catch(() => undefined),
                    simulateRead(router, 'share_id', [scVec, idxVal]).catch(() => undefined),
                ]);

                const rawReserves = reservesVal ? (scValToNative(reservesVal) as unknown[]) : [];
                const r0 = rawReserves[0] !== undefined ? BigInt(rawReserves[0] as any) : 0n;
                const r1 = rawReserves[1] !== undefined ? BigInt(rawReserves[1] as any) : 0n;
                const poolType = typeVal ? decodeSymbolOrString(scValToNative(typeVal)) : 'unknown';
                const shareTokenId = shareIdVal ? Address.fromScVal(shareIdVal).toString() : undefined;

                let userSharesRaw: bigint | undefined;
                let userShares: string | undefined;
                if (shareTokenId && userAddrVal) {
                    const shareBalVal = await simulateRead(shareTokenId, 'balance', [userAddrVal]).catch(
                        () => undefined,
                    );
                    if (shareBalVal !== undefined) {
                        userSharesRaw = BigInt(scValToNative(shareBalVal));
                        userShares = formatUnits(userSharesRaw, 7);
                    }
                }

                return {
                    poolIndexHex,
                    poolAddress,
                    poolType,
                    tokens,
                    reserves: [
                        formatUnits(r0, tokens[0].decimals),
                        formatUnits(r1, tokens[1].decimals),
                    ],
                    reservesRaw: [r0, r1],
                    shareTokenId,
                    userShares,
                    userSharesRaw,
                };
            } catch {
                return null;
            }
        }),
    );

    return pools
        .filter((p): p is AquariusPoolInfo => p !== null)
        .sort((a, b) => {
            const aNonZero = a.reservesRaw[0] > 0n && a.reservesRaw[1] > 0n ? 1 : 0;
            const bNonZero = b.reservesRaw[0] > 0n && b.reservesRaw[1] > 0n ? 1 : 0;
            if (aNonZero !== bNonZero) return bNonZero - aNonZero;
            const aTotal = a.reservesRaw[0] + a.reservesRaw[1];
            const bTotal = b.reservesRaw[0] + b.reservesRaw[1];
            return bTotal > aTotal ? 1 : bTotal < aTotal ? -1 : 0;
        });
}

export async function getAquariusQuote(params: {
    fromToken: TokenInfo;
    toToken: TokenInfo;
    amount: string;
    poolIndexHex: string;
}): Promise<{ fromAsset: string; toAsset: string; amountIn: string; amountOut: string; amountOutRaw: bigint }> {
    const cfg = getActiveNetworkConfig();
    const { fromToken, toToken } = params;
    const amountIn = parseUnits(String(params.amount || '1'), fromToken.decimals);
    if (amountIn <= 0n) {
        throw new Error('Swap amount must be greater than 0');
    }
    const { scVec } = sortTokenPair(fromToken, toToken);
    const idxVal = poolIndexToScVal(params.poolIndexHex);

    const outVal = await simulateRead(cfg.contracts.aquariusRouter, 'estimate_swap', [
        scVec,
        new Address(fromToken.contractId).toScVal(),
        new Address(toToken.contractId).toScVal(),
        idxVal,
        nativeToScVal(amountIn, { type: 'u128' }),
    ]);
    if (outVal === undefined) {
        throw new Error('Aquarius estimate_swap returned empty value');
    }
    const amountOutRaw = BigInt(scValToNative(outVal));
    return {
        fromAsset: fromToken.symbol,
        toAsset: toToken.symbol,
        amountIn: formatUnits(amountIn, fromToken.decimals),
        amountOut: formatUnits(amountOutRaw, toToken.decimals),
        amountOutRaw,
    };
}

export async function prepareAquariusSwap(
    params: {
        contractId: string;
        fromToken: TokenInfo;
        toToken: TokenInfo;
        amount: string;
        slippageBps: number;
        poolIndexHex: string;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const { fromToken, toToken } = params;
    const amountIn = parseUnits(String(params.amount || '1'), fromToken.decimals);
    if (amountIn <= 0n) {
        throw new Error('Swap amount must be greater than 0');
    }
    const slippageBps = BigInt(Math.max(0, Math.min(9999, Math.floor(params.slippageBps ?? 100))));
    const outer = await resolveOuterFeePayer(log);
    const { scVec } = sortTokenPair(fromToken, toToken);
    const idxVal = poolIndexToScVal(params.poolIndexHex);

    const quote = await getAquariusQuote({
        fromToken,
        toToken,
        amount: params.amount,
        poolIndexHex: params.poolIndexHex,
    });
    const minOut = (quote.amountOutRaw * (10_000n - slippageBps)) / 10_000n;

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.aquariusRouter,
            function: 'swap',
            args: [
                new Address(contractId).toScVal(),
                scVec,
                new Address(fromToken.contractId).toScVal(),
                new Address(toToken.contractId).toScVal(),
                idxVal,
                nativeToScVal(amountIn, { type: 'u128' }),
                nativeToScVal(minOut > 0n ? minOut : 1n, { type: 'u128' }),
            ],
        }),
        summary: `Swapped ${formatUnits(amountIn, fromToken.decimals)} ${fromToken.symbol} -> ~${quote.amountOut} ${toToken.symbol} via Aquarius`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareAquariusDeposit(
    params: {
        contractId: string;
        tokenA: TokenInfo;
        tokenB: TokenInfo;
        amountA: string;
        amountB: string;
        poolIndexHex: string;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const rawA = parseUnits(String(params.amountA || '0'), params.tokenA.decimals);
    const rawB = parseUnits(String(params.amountB || '0'), params.tokenB.decimals);
    if (rawA <= 0n && rawB <= 0n) {
        throw new Error(`Provide a positive ${params.tokenA.symbol} or ${params.tokenB.symbol} amount to deposit`);
    }
    const outer = await resolveOuterFeePayer(log);
    const { tokens, scVec } = sortTokenPair(params.tokenA, params.tokenB);
    const idxVal = poolIndexToScVal(params.poolIndexHex);

    const desiredAmounts = tokens.map((tok) =>
        nativeToScVal(tok.contractId === params.tokenA.contractId ? rawA : rawB, { type: 'u128' }),
    );

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.aquariusRouter,
            function: 'deposit',
            args: [
                new Address(contractId).toScVal(),
                scVec,
                idxVal,
                xdr.ScVal.scvVec(desiredAmounts),
                nativeToScVal(0n, { type: 'u128' }),
            ],
        }),
        summary: `Aquarius LP deposit (${formatUnits(rawA, params.tokenA.decimals)} ${params.tokenA.symbol} + ${formatUnits(rawB, params.tokenB.decimals)} ${params.tokenB.symbol})`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareAquariusWithdraw(
    params: {
        contractId: string;
        tokenA: TokenInfo;
        tokenB: TokenInfo;
        shareAmount: string;
        shareAmountRaw?: bigint;
        poolIndexHex: string;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const shares =
        params.shareAmountRaw !== undefined
            ? params.shareAmountRaw
            : parseUnits(String(params.shareAmount || '0'), 7);
    if (shares <= 0n) {
        throw new Error('Share amount must be greater than 0');
    }
    const outer = await resolveOuterFeePayer(log);
    const { scVec } = sortTokenPair(params.tokenA, params.tokenB);
    const idxVal = poolIndexToScVal(params.poolIndexHex);

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.aquariusRouter,
            function: 'withdraw',
            args: [
                new Address(contractId).toScVal(),
                scVec,
                idxVal,
                nativeToScVal(shares, { type: 'u128' }),
                xdr.ScVal.scvVec([
                    nativeToScVal(0n, { type: 'u128' }),
                    nativeToScVal(0n, { type: 'u128' }),
                ]),
            ],
        }),
        summary: `Aquarius LP withdraw (${formatUnits(shares, 7)} LP shares)`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

// =============================================================================
// DeFindex Yield Vaults (V1 PaltaLabs & V2 Core SEP-56)
// =============================================================================

export type DefindexVaultState = {
    address: string;
    kind: DefindexVaultKind;
    name: string;
    symbol: string;
    shareDecimals: number;
    assetSymbol: string;
    assetContractId: string;
    assetDecimals: number;
    tvlAssets: string;
    userShares: string;
    userSharesRaw: bigint;
    userUnderlyingAssets: string;
};

function inferAssetMeta(
    assetContractId: string,
    tokens?: TokenInfo[],
    fallbackSymbol?: string,
): { symbol: string; decimals: number } {
    const cfg = getActiveNetworkConfig();
    if (tokens && assetContractId) {
        const hit = tokens.find((t) => t.contractId === assetContractId);
        if (hit) return { symbol: hit.symbol, decimals: hit.decimals };
    }
    if (assetContractId === cfg.contracts.xlmSac) return { symbol: 'XLM', decimals: 7 };
    if (assetContractId === cfg.contracts.usdc) return { symbol: 'USDC', decimals: 7 };
    if (fallbackSymbol) return { symbol: fallbackSymbol, decimals: 7 };
    return {
        symbol: assetContractId ? `${assetContractId.slice(0, 4)}...${assetContractId.slice(-4)}` : 'ASSET',
        decimals: 7,
    };
}

export async function detectDefindexVaultKind(vaultAddressInput: string): Promise<DefindexVaultKind> {
    const vaultAddress = assertContractAddress(vaultAddressInput);
    try {
        const res = await simulateRead(vaultAddress, 'query_asset', []);
        if (res) return 'v2';
    } catch {
        // Probe V1 below
    }
    const v1Res = await simulateRead(vaultAddress, 'get_assets', []);
    if (v1Res) return 'v1';
    throw new Error(`Contract ${vaultAddress} does not expose a DeFindex V1 or V2 vault interface`);
}

export async function getDefindexVaultState(params: {
    vaultAddress: string;
    kind?: DefindexVaultKind;
    assetSymbol?: string;
    tokens?: TokenInfo[];
    userContractId?: string;
}): Promise<DefindexVaultState> {
    const vaultAddress = assertContractAddress(params.vaultAddress);
    const kind = params.kind ?? (await detectDefindexVaultKind(vaultAddress));
    const hasValidUser = Boolean(
        params.userContractId && StrKey.isValidContract(params.userContractId.trim()),
    );
    const userAddrVal = hasValidUser ? new Address(params.userContractId!.trim()).toScVal() : undefined;

    const [nameVal, symbolVal, decimalsVal, balanceVal] = await Promise.all([
        simulateRead(vaultAddress, 'name', []).catch(() => undefined),
        simulateRead(vaultAddress, 'symbol', []).catch(() => undefined),
        simulateRead(vaultAddress, 'decimals', []).catch(() => undefined),
        userAddrVal ? simulateRead(vaultAddress, 'balance', [userAddrVal]).catch(() => undefined) : undefined,
    ]);

    const name = nameVal ? decodeSymbolOrString(scValToNative(nameVal)) : 'DeFindex Vault';
    const symbol = symbolVal ? decodeSymbolOrString(scValToNative(symbolVal)) : 'dfVAULT';
    const shareDecimals = decimalsVal !== undefined ? Number(scValToNative(decimalsVal)) : kind === 'v2' ? 13 : 7;
    const userSharesRaw = balanceVal !== undefined ? BigInt(scValToNative(balanceVal)) : 0n;

    if (kind === 'v2') {
        const [totalAssetsVal, queryAssetVal, userAssetsVal] = await Promise.all([
            simulateRead(vaultAddress, 'total_assets', []).catch(() => undefined),
            simulateRead(vaultAddress, 'query_asset', []).catch(() => undefined),
            userSharesRaw > 0n
                ? simulateRead(vaultAddress, 'convert_to_assets', [
                      nativeToScVal(userSharesRaw, { type: 'i128' }),
                  ]).catch(() => undefined)
                : undefined,
        ]);

        let tvlRaw = 0n;
        if (totalAssetsVal !== undefined) {
            tvlRaw = BigInt(scValToNative(totalAssetsVal));
        } else {
            const stateVal = await simulateRead(vaultAddress, 'state', []).catch(() => undefined);
            const stateObj = stateVal ? (scValToNative(stateVal) as any) : null;
            if (stateObj?.total_assets !== undefined) {
                tvlRaw = BigInt(stateObj.total_assets);
            }
        }

        const assetContractId = queryAssetVal ? Address.fromScVal(queryAssetVal).toString() : '';
        const meta = inferAssetMeta(assetContractId, params.tokens, params.assetSymbol);
        const underlyingRaw = userAssetsVal !== undefined ? BigInt(scValToNative(userAssetsVal)) : 0n;

        return {
            address: vaultAddress,
            kind,
            name,
            symbol,
            shareDecimals,
            assetSymbol: meta.symbol,
            assetContractId,
            assetDecimals: meta.decimals,
            tvlAssets: formatUnits(tvlRaw, meta.decimals),
            userShares: formatUnits(userSharesRaw, shareDecimals),
            userSharesRaw,
            userUnderlyingAssets: formatUnits(underlyingRaw, meta.decimals),
        };
    }

    // V1 PaltaLabs vault
    const [fundsVal, userAssetsVal] = await Promise.all([
        simulateRead(vaultAddress, 'fetch_total_managed_funds', []).catch(() => undefined),
        userSharesRaw > 0n
            ? simulateRead(vaultAddress, 'get_asset_amounts_per_shares', [
                  nativeToScVal(userSharesRaw, { type: 'i128' }),
              ]).catch(() => undefined)
            : undefined,
    ]);

    const fundsList = fundsVal ? (scValToNative(fundsVal) as Array<any>) : [];
    const primary = fundsList[0];
    const tvlRaw = primary?.total_amount !== undefined ? BigInt(primary.total_amount) : 0n;
    const assetContractId = primary?.asset ? String(primary.asset) : '';
    const meta = inferAssetMeta(assetContractId, params.tokens, params.assetSymbol);

    const userAssetArr = userAssetsVal ? (scValToNative(userAssetsVal) as Array<any>) : [];
    const underlyingRaw = userAssetArr[0] !== undefined ? BigInt(userAssetArr[0]) : 0n;

    return {
        address: vaultAddress,
        kind,
        name,
        symbol,
        shareDecimals,
        assetSymbol: meta.symbol,
        assetContractId,
        assetDecimals: meta.decimals,
        tvlAssets: formatUnits(tvlRaw, meta.decimals),
        userShares: formatUnits(userSharesRaw, shareDecimals),
        userSharesRaw,
        userUnderlyingAssets: formatUnits(underlyingRaw, meta.decimals),
    };
}

export async function prepareDefindexDeposit(
    params: {
        contractId: string;
        vaultAddress: string;
        kind: DefindexVaultKind;
        assetSymbol: string;
        assetDecimals?: number;
        amount: string;
        invest?: boolean;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const contractId = assertContractAddress(params.contractId);
    const vaultAddress = assertContractAddress(params.vaultAddress);
    const decimals = params.assetDecimals ?? 7;
    const amountStroops = parseUnits(String(params.amount || '0'), decimals);
    if (amountStroops <= 0n) {
        throw new Error('Deposit amount must be greater than 0');
    }
    const outer = await resolveOuterFeePayer(log);
    const selfVal = new Address(contractId).toScVal();

    if (params.kind === 'v2') {
        return prepareUnsignedOp({
            feePayerPublicKey: outer.publicKey,
            contractId,
            op: Operation.invokeContractFunction({
                contract: vaultAddress,
                function: 'deposit',
                args: [
                    nativeToScVal(amountStroops, { type: 'i128' }),
                    selfVal,
                    selfVal,
                    selfVal,
                ],
            }),
            summary: `Deposited ${formatUnits(amountStroops, decimals)} ${params.assetSymbol} into DeFindex vault`,
            ledgerBuffer: params.ledgerBuffer,
            log,
        });
    }

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: vaultAddress,
            function: 'deposit',
            args: [
                xdr.ScVal.scvVec([nativeToScVal(amountStroops, { type: 'i128' })]),
                xdr.ScVal.scvVec([nativeToScVal(0n, { type: 'i128' })]),
                selfVal,
                xdr.ScVal.scvBool(Boolean(params.invest)),
            ],
        }),
        summary: `Deposited ${formatUnits(amountStroops, decimals)} ${params.assetSymbol} into DeFindex V1 vault`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareDefindexWithdraw(
    params: {
        contractId: string;
        vaultAddress: string;
        kind: DefindexVaultKind;
        assetSymbol: string;
        assetDecimals?: number;
        amount: string;
        shareDecimals: number;
        withdrawAllSharesRaw?: bigint;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const contractId = assertContractAddress(params.contractId);
    const vaultAddress = assertContractAddress(params.vaultAddress);
    const outer = await resolveOuterFeePayer(log);
    const selfVal = new Address(contractId).toScVal();
    const assetDecimals = params.assetDecimals ?? 7;

    if (params.kind === 'v2') {
        if (params.withdrawAllSharesRaw !== undefined && params.withdrawAllSharesRaw > 0n) {
            return prepareUnsignedOp({
                feePayerPublicKey: outer.publicKey,
                contractId,
                op: Operation.invokeContractFunction({
                    contract: vaultAddress,
                    function: 'redeem',
                    args: [
                        nativeToScVal(params.withdrawAllSharesRaw, { type: 'i128' }),
                        selfVal,
                        selfVal,
                        selfVal,
                    ],
                }),
                summary: `Redeemed all ${formatUnits(params.withdrawAllSharesRaw, params.shareDecimals)} shares from DeFindex vault`,
                ledgerBuffer: params.ledgerBuffer,
                log,
            });
        }

        const assetsRaw = parseUnits(String(params.amount || '0'), assetDecimals);
        if (assetsRaw <= 0n) {
            throw new Error('Withdraw amount must be greater than 0');
        }
        return prepareUnsignedOp({
            feePayerPublicKey: outer.publicKey,
            contractId,
            op: Operation.invokeContractFunction({
                contract: vaultAddress,
                function: 'withdraw',
                args: [
                    nativeToScVal(assetsRaw, { type: 'i128' }),
                    selfVal,
                    selfVal,
                    selfVal,
                ],
            }),
            summary: `Withdrew ${formatUnits(assetsRaw, assetDecimals)} ${params.assetSymbol} from DeFindex vault`,
            ledgerBuffer: params.ledgerBuffer,
            log,
        });
    }

    const sharesRaw =
        params.withdrawAllSharesRaw !== undefined
            ? params.withdrawAllSharesRaw
            : parseUnits(String(params.amount || '0'), params.shareDecimals);
    if (sharesRaw <= 0n) {
        throw new Error('Share amount to withdraw must be greater than 0');
    }
    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: vaultAddress,
            function: 'withdraw',
            args: [
                nativeToScVal(sharesRaw, { type: 'i128' }),
                xdr.ScVal.scvVec([nativeToScVal(0n, { type: 'i128' })]),
                selfVal,
            ],
        }),
        summary: `Withdrew ${formatUnits(sharesRaw, params.shareDecimals)} shares from DeFindex V1 vault`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

// =============================================================================
// Blend Upgrades (Atomic Combo + Claim BLND Emissions)
// =============================================================================

export async function prepareBlendCombo(
    params: {
        contractId: string;
        collateralAsset: TokenInfo;
        collateralAmount: string;
        borrowAsset: TokenInfo;
        borrowAmount: string;
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const colAsset = params.collateralAsset;
    const borAsset = params.borrowAsset;
    const colAmount = parseUnits(String(params.collateralAmount || '0'), colAsset.decimals);
    const borAmount = parseUnits(String(params.borrowAmount || '0'), borAsset.decimals);
    if (colAmount <= 0n || borAmount <= 0n) {
        throw new Error('Both collateral and borrow amounts must be greater than 0');
    }
    const outer = await resolveOuterFeePayer(log);

    const supplyReq = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('address'), val: new Address(colAsset.contractId).toScVal() }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: nativeToScVal(colAmount, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('request_type'), val: xdr.ScVal.scvU32(2) }),
    ]);
    const borrowReq = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('address'), val: new Address(borAsset.contractId).toScVal() }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: nativeToScVal(borAmount, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('request_type'), val: xdr.ScVal.scvU32(4) }),
    ]);
    const selfVal = new Address(contractId).toScVal();

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.blendPool,
            function: 'submit',
            args: [selfVal, selfVal, selfVal, xdr.ScVal.scvVec([supplyReq, borrowReq])],
        }),
        summary: `Blend atomic: supply ${formatUnits(colAmount, colAsset.decimals)} ${colAsset.symbol} + borrow ${formatUnits(borAmount, borAsset.decimals)} ${borAsset.symbol}`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}

export async function prepareBlendClaim(
    params: {
        contractId: string;
        blendTokens: TokenInfo[];
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const cfg = getActiveNetworkConfig();
    const contractId = assertContractAddress(params.contractId);
    const outer = await resolveOuterFeePayer(log);

    const reserves = await Promise.all(
        params.blendTokens.map(async (tok) => {
            const val = await simulateRead(cfg.contracts.blendPool, 'get_reserve', [
                new Address(tok.contractId).toScVal(),
            ]).catch(() => undefined);
            return val ? (scValToNative(val) as any) : null;
        }),
    );

    const ids = new Set<number>();
    reserves.forEach((reserve, fallbackIdx) => {
        const raw = reserve?.config?.index ?? fallbackIdx;
        const idx = Number(raw);
        if (Number.isInteger(idx) && idx >= 0) {
            ids.add(idx * 2);
            ids.add(idx * 2 + 1);
        }
    });

    const sortedIds = [...ids].sort((a, b) => a - b);
    const tokenIdScVals = sortedIds.map((id) => xdr.ScVal.scvU32(id));
    const selfVal = new Address(contractId).toScVal();

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: cfg.contracts.blendPool,
            function: 'claim',
            args: [selfVal, xdr.ScVal.scvVec(tokenIdScVals), selfVal],
        }),
        summary: `Blend claim BLND emissions (reserve tokens: ${sortedIds.join(', ')})`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}
