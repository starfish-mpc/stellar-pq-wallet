import { describe, expect, mock, test } from 'bun:test';

// Redirect @stellar/stellar-sdk/minimal -> @stellar/stellar-sdk under Bun (see contractSpec.test.ts)
const fullSdk = await import('@stellar/stellar-sdk');
mock.module('@stellar/stellar-sdk/minimal', () => fullSdk);

const { BUILTIN_TOKENS, mergeTokenLists, resolveAssetInputToContractId } = await import('./tokens');
const { NETWORK_CONFIGS, formatUnits, parseUnits, sdk } = await import('./stellarClient');

const { StrKey } = sdk;

describe('BUILTIN_TOKENS', () => {
    test('all mainnet and testnet tokens have valid unique C... IDs and metadata', () => {
        for (const net of ['public', 'testnet'] as const) {
            const list = BUILTIN_TOKENS[net];
            expect(list.length).toBeGreaterThanOrEqual(4);
            const seen = new Set<string>();
            for (const tok of list) {
                expect(tok.symbol.trim().length).toBeGreaterThan(0);
                expect(tok.name.trim().length).toBeGreaterThan(0);
                expect(StrKey.isValidContract(tok.contractId)).toBe(true);
                expect(tok.decimals).toBeGreaterThanOrEqual(0);
                expect(tok.decimals).toBeLessThanOrEqual(18);
                expect(seen.has(tok.contractId)).toBe(false);
                seen.add(tok.contractId);
            }
        }
    });
});

describe('resolveAssetInputToContractId', () => {
    const pubPass = NETWORK_CONFIGS.public.networkPassphrase;

    test('passes through valid C... contract IDs', () => {
        const id = 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV';
        expect(resolveAssetInputToContractId(id, pubPass)).toBe(id);
        expect(resolveAssetInputToContractId(`  ${id}  `, pubPass)).toBe(id);
    });

    test('derives verified mainnet SAC IDs from CODE:GISSUER', () => {
        expect(
            resolveAssetInputToContractId(
                'AQUA:GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA',
                pubPass,
            ),
        ).toBe('CAUIKL3IYGMERDRUN6YSCLWVAKIFG5Q4YJHUKM4S4NJZQIA3BAS6OJPK');
        expect(
            resolveAssetInputToContractId(
                'yXLM:GARDNV3Q7YGT4AKSDF25LT32YSCCW4EV22Y2TV3I2PU2MMXJTEDL5T55',
                pubPass,
            ),
        ).toBe('CBZVSNVB55ANF24QVJL2K5QCLOAB6XITGTGXYEAF6NPTXYKEJUYQOHFC');
        expect(
            resolveAssetInputToContractId(
                'KALE:GBDVX4VELCDSQ54KQJYTNHXAHFLBCA77ZY2USQBM4CSHTTV7DME7KALE',
                pubPass,
            ),
        ).toBe('CB23WRDQWGSP6YPMY4UV5C4OW5CBTXKYN3XEATG7KJEZCXMJBYEHOUOV');
    });

    test('rejects invalid token inputs', () => {
        expect(() => resolveAssetInputToContractId('', pubPass)).toThrow();
        expect(() => resolveAssetInputToContractId('USDC', pubPass)).toThrow();
        expect(() => resolveAssetInputToContractId('USDC:GNOTVALID', pubPass)).toThrow();
        expect(() => resolveAssetInputToContractId('TOOLONGASSETCODE123:GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA', pubPass)).toThrow();
    });
});

describe('mergeTokenLists', () => {
    test('dedupes by contractId while keeping built-in metadata', () => {
        const builtin = BUILTIN_TOKENS.public.slice(0, 2);
        const dup = { ...builtin[0], symbol: 'FAKE_XLM', custom: true };
        const extra = {
            symbol: 'MYT',
            name: 'My Token',
            contractId: 'CB23WRDQWGSP6YPMY4UV5C4OW5CBTXKYN3XEATG7KJEZCXMJBYEHOUOV',
            decimals: 7,
            custom: true,
        };
        const merged = mergeTokenLists(builtin, [dup, extra]);
        expect(merged.length).toBe(3);
        expect(merged[0].symbol).toBe('XLM');
        expect(merged[0].custom).toBeUndefined();
        expect(merged[2].symbol).toBe('MYT');
        expect(merged[2].custom).toBe(true);
    });
});

describe('parseUnits & formatUnits across decimals', () => {
    test('handles 6, 7, 8, and 13 decimals accurately', () => {
        expect(parseUnits('1.5', 6)).toBe(1_500_000n);
        expect(formatUnits(1_500_000n, 6)).toBe('1.5');

        expect(parseUnits('0.1234567', 7)).toBe(1_234_567n);
        expect(formatUnits(1_234_567n, 7)).toBe('0.1234567');

        expect(parseUnits('0.00000001', 8)).toBe(1n);
        expect(formatUnits(1n, 8)).toBe('0.00000001');

        expect(parseUnits('2.5', 13)).toBe(25_000_000_000_000n);
        expect(formatUnits(25_000_000_000_000n, 13)).toBe('2.5');
    });
});
