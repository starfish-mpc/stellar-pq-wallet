import {
    NETWORK_CONFIGS,
    sdk,
    simulateRead,
    type StellarNetworkId,
} from './stellarClient';

export type TokenInfo = {
    symbol: string;
    name: string;
    contractId: string;
    decimals: number;
    blendReserve?: boolean;
    custom?: boolean;
};

const CUSTOM_TOKENS_STORAGE_PREFIX = 'starfish:pq-playground:custom-tokens:';

export const BUILTIN_TOKENS: Record<StellarNetworkId, TokenInfo[]> = {
    public: [
        {
            symbol: 'XLM',
            name: 'Stellar Lumens',
            contractId: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
            decimals: 7,
            blendReserve: true,
        },
        {
            symbol: 'USDC',
            name: 'USD Coin',
            contractId: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
            decimals: 7,
            blendReserve: true,
        },
        {
            symbol: 'EURC',
            name: 'Euro Coin',
            contractId: 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV',
            decimals: 7,
            blendReserve: true,
        },
        {
            symbol: 'BLND',
            name: 'Blend Token',
            contractId: 'CD25MNVTZDL4Y3XBCPCJXGXATV5WUHHOWMYFF4YBEGU5FCPGMYTVG5JY',
            decimals: 7,
        },
        {
            symbol: 'AQUA',
            name: 'Aquarius',
            contractId: 'CAUIKL3IYGMERDRUN6YSCLWVAKIFG5Q4YJHUKM4S4NJZQIA3BAS6OJPK',
            decimals: 7,
        },
        {
            symbol: 'yXLM',
            name: 'Yield XLM',
            contractId: 'CBZVSNVB55ANF24QVJL2K5QCLOAB6XITGTGXYEAF6NPTXYKEJUYQOHFC',
            decimals: 7,
        },
        {
            symbol: 'KALE',
            name: 'KALE',
            contractId: 'CB23WRDQWGSP6YPMY4UV5C4OW5CBTXKYN3XEATG7KJEZCXMJBYEHOUOV',
            decimals: 7,
        },
    ],
    testnet: [
        {
            symbol: 'XLM',
            name: 'Stellar Lumens (Testnet)',
            contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
            decimals: 7,
            blendReserve: true,
        },
        {
            symbol: 'USDC',
            name: 'USD Coin (Testnet)',
            contractId: 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU',
            decimals: 7,
            blendReserve: true,
        },
        {
            symbol: 'wETH',
            name: 'Wrapped Ether (Testnet)',
            contractId: 'CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE',
            decimals: 7,
            blendReserve: true,
        },
        {
            symbol: 'wBTC',
            name: 'Wrapped Bitcoin (Testnet)',
            contractId: 'CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI',
            decimals: 7,
            blendReserve: true,
        },
    ],
};

function decodeText(val: unknown): string {
    if (typeof val === 'string') return val;
    if (val instanceof Uint8Array) return new TextDecoder().decode(val);
    return String(val ?? '');
}

function cleanSacName(rawName: string, symbol: string): string {
    const trimmed = rawName.trim();
    if (!trimmed) return symbol;
    // Classic SAC names come back as "CODE:GISSUER..."
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0 && colonIdx <= 12) {
        const issuer = trimmed.slice(colonIdx + 1);
        if (sdk.StrKey.isValidEd25519PublicKey(issuer)) {
            return `${trimmed.slice(0, colonIdx)} (${issuer.slice(0, 4)}...${issuer.slice(-4)})`;
        }
    }
    return trimmed;
}

export function resolveAssetInputToContractId(input: string, networkPassphrase: string): string {
    const trimmed = String(input || '').trim();
    if (!trimmed) {
        throw new Error('Enter a C... token contract ID or CODE:G... classic Stellar asset');
    }
    if (sdk.StrKey.isValidContract(trimmed)) {
        return trimmed;
    }
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
        const code = trimmed.slice(0, colonIdx).trim();
        const issuer = trimmed.slice(colonIdx + 1).trim();
        if (/^[a-zA-Z0-9]{1,12}$/.test(code) && sdk.StrKey.isValidEd25519PublicKey(issuer)) {
            return new sdk.Asset(code, issuer).contractId(networkPassphrase);
        }
    }
    throw new Error('Enter a C... token contract ID or CODE:G... classic Stellar asset');
}

export function loadCustomTokens(network: StellarNetworkId): TokenInfo[] {
    if (typeof localStorage === 'undefined') return [];
    try {
        const raw = localStorage.getItem(`${CUSTOM_TOKENS_STORAGE_PREFIX}${network}`);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: TokenInfo[] = [];
        for (const item of parsed) {
            if (
                item &&
                typeof item.contractId === 'string' &&
                sdk.StrKey.isValidContract(item.contractId) &&
                typeof item.symbol === 'string' &&
                item.symbol.trim() &&
                Number.isInteger(item.decimals) &&
                item.decimals >= 0 &&
                item.decimals <= 18
            ) {
                out.push({
                    symbol: item.symbol.trim(),
                    name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.symbol.trim(),
                    contractId: item.contractId,
                    decimals: item.decimals,
                    blendReserve: Boolean(item.blendReserve),
                    custom: true,
                });
            }
        }
        return out;
    } catch {
        return [];
    }
}

export function saveCustomTokens(network: StellarNetworkId, tokens: TokenInfo[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(
            `${CUSTOM_TOKENS_STORAGE_PREFIX}${network}`,
            JSON.stringify(
                tokens.map((t) => ({
                    symbol: t.symbol,
                    name: t.name,
                    contractId: t.contractId,
                    decimals: t.decimals,
                    custom: true,
                })),
            ),
        );
    } catch {
        // Ignore storage errors
    }
}

export function mergeTokenLists(builtin: TokenInfo[], custom: TokenInfo[]): TokenInfo[] {
    const seen = new Set<string>();
    const merged: TokenInfo[] = [];
    for (const token of builtin) {
        if (!seen.has(token.contractId)) {
            seen.add(token.contractId);
            merged.push(token);
        }
    }
    for (const token of custom) {
        if (!seen.has(token.contractId)) {
            seen.add(token.contractId);
            merged.push({ ...token, custom: true });
        }
    }
    return merged;
}

export function getTrackedTokens(network: StellarNetworkId): TokenInfo[] {
    return mergeTokenLists(BUILTIN_TOKENS[network], loadCustomTokens(network));
}

export async function inspectTokenContract(input: string, network: StellarNetworkId): Promise<TokenInfo> {
    const cfg = NETWORK_CONFIGS[network];
    const contractId = resolveAssetInputToContractId(input, cfg.networkPassphrase);

    const [symVal, nameVal, decVal] = await Promise.all([
        simulateRead(contractId, 'symbol', []).catch(() => undefined),
        simulateRead(contractId, 'name', []).catch(() => undefined),
        simulateRead(contractId, 'decimals', []).catch(() => undefined),
    ]);

    if (symVal === undefined && decVal === undefined) {
        throw new Error(
            `Contract ${contractId.slice(0, 6)}...${contractId.slice(-4)} did not respond to SEP-41 symbol()/decimals() on ${cfg.label}`,
        );
    }

    const rawSymbol = symVal !== undefined ? decodeText(sdk.scValToNative(symVal)).trim() : '';
    const symbol = rawSymbol || `${contractId.slice(0, 4)}...${contractId.slice(-4)}`;
    const rawName = nameVal !== undefined ? decodeText(sdk.scValToNative(nameVal)).trim() : symbol;
    const decimals = decVal !== undefined ? Number(sdk.scValToNative(decVal)) : 7;

    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
        throw new Error(`Unsupported token decimals (${decimals}) on ${symbol}`);
    }

    return {
        symbol,
        name: cleanSacName(rawName, symbol),
        contractId,
        decimals,
        custom: true,
    };
}
