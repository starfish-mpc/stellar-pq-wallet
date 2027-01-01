import { describe, expect, mock, test } from 'bun:test';

// @stellar/stellar-sdk 14.6.1's `lib/minimal/bindings/config.js` has a broken
// relative require("../../package.json") under Bun/Node (Vite uses the browser
// bundle instead). Redirect the minimal entrypoint to the main SDK for tests.
const fullSdk = await import('@stellar/stellar-sdk');
mock.module('@stellar/stellar-sdk/minimal', () => fullSdk);

const {
    buildDefaultArgValue,
    buildSep41SacSpec,
    convertValueToScVal,
    extractSpecFunctions,
    formatTypeDef,
    safeJsonStringify,
} = await import('./contractSpec');
const { bytesToHex, contract, sdk, sortContractIds } = await import('./stellarClient');

const { Address, StrKey, xdr } = sdk;

function buildTestSpec() {
    const T = xdr.ScSpecTypeDef;
    const structEntry = xdr.ScSpecEntry.scSpecEntryUdtStructV0(
        new xdr.ScSpecUdtStructV0({
            doc: 'Test request struct',
            lib: '',
            name: 'Request',
            fields: [
                new xdr.ScSpecUdtStructFieldV0({ doc: '', name: 'address', type: T.scSpecTypeAddress() }),
                new xdr.ScSpecUdtStructFieldV0({ doc: '', name: 'amount', type: T.scSpecTypeI128() }),
                new xdr.ScSpecUdtStructFieldV0({ doc: '', name: 'request_type', type: T.scSpecTypeU32() }),
            ],
        }),
    );

    const enumEntry = xdr.ScSpecEntry.scSpecEntryUdtEnumV0(
        new xdr.ScSpecUdtEnumV0({
            doc: '',
            lib: '',
            name: 'Side',
            cases: [
                new xdr.ScSpecUdtEnumCaseV0({ doc: '', name: 'Buy', value: 0 }),
                new xdr.ScSpecUdtEnumCaseV0({ doc: '', name: 'Sell', value: 1 }),
            ],
        }),
    );

    const unionEntry = xdr.ScSpecEntry.scSpecEntryUdtUnionV0(
        new xdr.ScSpecUdtUnionV0({
            doc: '',
            lib: '',
            name: 'Action',
            cases: [
                xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
                    new xdr.ScSpecUdtUnionCaseVoidV0({ doc: '', name: 'Pause' }),
                ),
                xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseTupleV0(
                    new xdr.ScSpecUdtUnionCaseTupleV0({
                        doc: '',
                        name: 'SetLimit',
                        type: [T.scSpecTypeU128()],
                    }),
                ),
            ],
        }),
    );

    const fnEntry = xdr.ScSpecEntry.scSpecEntryFunctionV0(
        new xdr.ScSpecFunctionV0({
            name: 'demo_fn',
            doc: 'Demo function',
            inputs: [
                new xdr.ScSpecFunctionInputV0({ name: 'from', type: T.scSpecTypeAddress(), doc: '' }),
                new xdr.ScSpecFunctionInputV0({ name: 'opt', type: T.scSpecTypeOption(new xdr.ScSpecTypeOption({ valueType: T.scSpecTypeU32() })), doc: '' }),
            ],
            outputs: [T.scSpecTypeU128()],
        }),
    );

    return new contract.Spec([structEntry, enumEntry, unionEntry, fnEntry]);
}

describe('sortContractIds', () => {
    test('sorts by raw 32-byte contract ID rather than ASCII StrKey order', () => {
        // Byte 0: 0x00 (0b00_000_000) vs 0x38 (0b00_111_000) share the same 2nd char ('A')
        // and differ in the 3rd base32 char ('A' for 0 vs '4' for 28). Because ASCII
        // puts '2'..'7' before 'A'..'Z', StrKey string order is opposite to raw byte order.
        const lowBytes = Buffer.alloc(32, 0x00);
        const highBytes = Buffer.alloc(32, 0x00);
        highBytes[0] = 0x38;
        const idLow = StrKey.encodeContract(lowBytes);
        const idHigh = StrKey.encodeContract(highBytes);

        // Sanity check: ASCII StrKey order is reversed from raw 32-byte order
        expect(idHigh < idLow).toBe(true);
        expect(sortContractIds([idHigh, idLow])).toEqual([idLow, idHigh]);
        expect(sortContractIds([idLow, idHigh])).toEqual([idLow, idHigh]);
    });
});

describe('buildSep41SacSpec', () => {
    test('exposes standard SEP-41 token functions', () => {
        const spec = buildSep41SacSpec();
        const { functions } = extractSpecFunctions(spec);
        const names = functions.map((f) => f.name);
        expect(names).toContain('balance');
        expect(names).toContain('transfer');
        expect(names).toContain('approve');
        expect(names).toContain('allowance');
        expect(names).toContain('transfer_from');
        expect(names).toContain('burn');
        expect(names).toContain('decimals');
        expect(names).toContain('name');
        expect(names).toContain('symbol');
    });
});

describe('formatTypeDef & buildDefaultArgValue', () => {
    const spec = buildTestSpec();
    const T = xdr.ScSpecTypeDef;
    const selfContract = StrKey.encodeContract(Buffer.alloc(32, 0x11));

    test('formats complex Soroban type labels', () => {
        expect(formatTypeDef(spec, T.scSpecTypeAddress())).toBe('Address');
        expect(formatTypeDef(spec, T.scSpecTypeI128())).toBe('i128');
        expect(formatTypeDef(spec, T.scSpecTypeBytesN(new xdr.ScSpecTypeBytesN({ n: 32 })))).toBe('BytesN<32>');
        expect(
            formatTypeDef(spec, T.scSpecTypeOption(new xdr.ScSpecTypeOption({ valueType: T.scSpecTypeU32() }))),
        ).toBe('Option<u32>');
        expect(
            formatTypeDef(spec, T.scSpecTypeVec(new xdr.ScSpecTypeVec({ elementType: T.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: 'Request' })) }))),
        ).toBe('Vec<Request>');
        expect(
            formatTypeDef(
                spec,
                T.scSpecTypeMap(new xdr.ScSpecTypeMap({ keyType: T.scSpecTypeSymbol(), valueType: T.scSpecTypeI128() })),
            ),
        ).toBe('Map<Symbol, i128>');
    });

    test('auto-fills connected C... address for self-like parameter names only', () => {
        expect(buildDefaultArgValue(spec, T.scSpecTypeAddress(), 'from', selfContract)).toBe(selfContract);
        expect(buildDefaultArgValue(spec, T.scSpecTypeAddress(), 'owner', selfContract)).toBe(selfContract);
        expect(buildDefaultArgValue(spec, T.scSpecTypeAddress(), 'spender', selfContract)).toBe('');
    });
});

describe('convertValueToScVal', () => {
    const spec = buildTestSpec();
    const T = xdr.ScSpecTypeDef;
    const sampleContract = StrKey.encodeContract(Buffer.alloc(32, 0x22));

    test('converts primitives (bool, u32, i128, u128, symbol, string, address)', () => {
        expect(convertValueToScVal(spec, 'true', T.scSpecTypeBool()).b()).toBe(true);
        expect(convertValueToScVal(spec, '42', T.scSpecTypeU32()).u32()).toBe(42);
        expect(convertValueToScVal(spec, '10000000', T.scSpecTypeI128()).switch().name).toBe('scvI128');
        expect(convertValueToScVal(spec, '123456789012345678901', T.scSpecTypeU128()).switch().name).toBe('scvU128');
        expect(convertValueToScVal(spec, 'hello', T.scSpecTypeString()).str().toString()).toBe('hello');
        expect(convertValueToScVal(spec, 'swap', T.scSpecTypeSymbol()).sym().toString()).toBe('swap');
        expect(Address.fromScVal(convertValueToScVal(spec, sampleContract, T.scSpecTypeAddress())).toString()).toBe(
            sampleContract,
        );
    });

    test('converts BytesN<32> from hex and base64 and rejects wrong length', () => {
        const typeDef = T.scSpecTypeBytesN(new xdr.ScSpecTypeBytesN({ n: 32 }));
        const raw = Buffer.alloc(32, 0xab);
        const fromHex = convertValueToScVal(spec, `0x${bytesToHex(raw)}`, typeDef);
        expect(Buffer.from(fromHex.bytes()).equals(raw)).toBe(true);

        const fromB64 = convertValueToScVal(spec, `base64:${raw.toString('base64')}`, typeDef);
        expect(Buffer.from(fromB64.bytes()).equals(raw)).toBe(true);

        expect(() => convertValueToScVal(spec, '0xabcd', typeDef)).toThrow(/32 bytes/);
    });

    test('converts Option, Vec, Tuple, and Map (array & object forms)', () => {
        const optType = T.scSpecTypeOption(new xdr.ScSpecTypeOption({ valueType: T.scSpecTypeU32() }));
        expect(convertValueToScVal(spec, null, optType).switch().name).toBe('scvVoid');
        expect(convertValueToScVal(spec, '', optType).switch().name).toBe('scvVoid');
        expect(convertValueToScVal(spec, '7', optType).u32()).toBe(7);

        const vecType = T.scSpecTypeVec(new xdr.ScSpecTypeVec({ elementType: T.scSpecTypeU32() }));
        const vecVal = convertValueToScVal(spec, '[1, 2, 3]', vecType);
        expect(vecVal.vec()?.map((v) => v.u32())).toEqual([1, 2, 3]);

        const tupType = T.scSpecTypeTuple(
            new xdr.ScSpecTypeTuple({ valueTypes: [T.scSpecTypeSymbol(), T.scSpecTypeU32()] }),
        );
        const tupVal = convertValueToScVal(spec, '["ok", 9]', tupType);
        expect(tupVal.vec()?.length).toBe(2);

        const mapType = T.scSpecTypeMap(
            new xdr.ScSpecTypeMap({ keyType: T.scSpecTypeSymbol(), valueType: T.scSpecTypeU32() }),
        );
        const mapFromArr = convertValueToScVal(spec, '[["a", 1], ["b", 2]]', mapType);
        expect(mapFromArr.map()?.length).toBe(2);
        const mapFromObj = convertValueToScVal(spec, '{"a": 1, "b": 2}', mapType);
        expect(mapFromObj.map()?.length).toBe(2);
    });

    test('converts UDT Struct, Enum (name & int), and Union (void & tuple)', () => {
        const structType = T.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: 'Request' }));
        const structVal = convertValueToScVal(
            spec,
            JSON.stringify({ address: sampleContract, amount: '500', request_type: 2 }),
            structType,
        );
        expect(structVal.switch().name).toBe('scvMap');
        expect(structVal.map()?.length).toBe(3);

        const enumType = T.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: 'Side' }));
        expect(convertValueToScVal(spec, 'Sell', enumType).u32()).toBe(1);
        expect(convertValueToScVal(spec, '0', enumType).u32()).toBe(0);

        const unionType = T.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: 'Action' }));
        const voidVal = convertValueToScVal(spec, 'Pause', unionType);
        expect(voidVal.vec()?.length).toBe(1);
        expect(voidVal.vec()?.[0].sym().toString()).toBe('Pause');

        const tupleVal = convertValueToScVal(spec, '{"tag":"SetLimit","values":["999"]}', unionType);
        expect(tupleVal.vec()?.length).toBe(2);
        expect(tupleVal.vec()?.[0].sym().toString()).toBe('SetLimit');
        expect(tupleVal.vec()?.[1].switch().name).toBe('scvU128');
    });
});

describe('safeJsonStringify', () => {
    test('serializes BigInt, Uint8Array, and Map cleanly', () => {
        const out = safeJsonStringify({
            big: 123456789012345678901n,
            bytes: new Uint8Array([0xde, 0xad]),
            map: new Map([['k', 'v']]),
        });
        expect(JSON.parse(out)).toEqual({
            big: '123456789012345678901',
            bytes: '0xdead',
            map: { k: 'v' },
        });
    });
});
