import type { xdr as XdrTypes } from '@stellar/stellar-sdk/minimal';
import {
    assertContractAddress,
    bytesToHex,
    contract,
    getActiveNetworkConfig,
    getRpcServer,
    hexToBytes,
    prepareUnsignedOp,
    resolveOuterFeePayer,
    sdk,
    type ClientLogger,
    type PrepareResponse,
} from './stellarClient';

const { Account, Address, BASE_FEE, Keypair, Operation, StrKey, TransactionBuilder, scValToNative, xdr } = sdk;

type SpecInstance = InstanceType<typeof contract.Spec>;

export type ArgInputKind =
    | 'bool'
    | 'void'
    | 'number'
    | 'bigint'
    | 'string'
    | 'symbol'
    | 'address'
    | 'bytes'
    | 'enum'
    | 'json';

export type SpecInputMeta = {
    name: string;
    doc: string;
    typeDef: XdrTypes.ScSpecTypeDef;
    typeLabel: string;
    inputKind: ArgInputKind;
    optional: boolean;
    bytesLen?: number;
    enumCases?: Array<{ name: string; value: number }>;
};

export type SpecFunctionMeta = {
    name: string;
    doc: string;
    inputs: SpecInputMeta[];
    outputLabel: string;
    isInternal: boolean;
};

export type LoadedContractSpec = {
    contractId: string;
    kind: 'wasm' | 'sac';
    wasmHash?: string;
    spec: SpecInstance;
    functions: SpecFunctionMeta[];
    udtEntries: Map<string, XdrTypes.ScSpecEntry>;
};

export type SimulatedCallResult = {
    retvalDisplay: string;
    minResourceFeeStroops: string;
    requiredAuth: Array<{ address: string; fnName: string; subInvocations: number }>;
    cpuInsns?: string;
    memBytes?: string;
};

const AUTO_SELF_ARG_RE = /^(from|user|owner|caller|operator|receiver|account|farmer|id)$/i;

function base64ToBytes(b64: string): Uint8Array {
    const clean = b64.trim();
    if (!clean) return new Uint8Array(0);
    if (typeof atob === 'function') {
        const bin = atob(clean);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i);
        }
        return out;
    }
    return Uint8Array.from(Buffer.from(clean, 'base64'));
}

function bytesToString(val: unknown): string {
    if (typeof val === 'string') return val;
    if (val instanceof Uint8Array) return new TextDecoder().decode(val);
    return String(val ?? '');
}

function createFnInput(name: string, type: XdrTypes.ScSpecTypeDef, doc = ''): XdrTypes.ScSpecFunctionInputV0 {
    return new xdr.ScSpecFunctionInputV0({ name, type, doc });
}

function createFnEntry(
    name: string,
    inputs: XdrTypes.ScSpecFunctionInputV0[],
    outputs: XdrTypes.ScSpecTypeDef[] = [],
    doc = '',
): XdrTypes.ScSpecEntry {
    return xdr.ScSpecEntry.scSpecEntryFunctionV0(
        new xdr.ScSpecFunctionV0({
            name,
            doc,
            inputs,
            outputs,
        }),
    );
}

/**
 * Generates a standard SEP-41 Stellar Asset Contract Spec so native/classic SACs
 * work seamlessly inside the ABI Contract Call Builder.
 */
export function buildSep41SacSpec(): SpecInstance {
    const T = xdr.ScSpecTypeDef;
    const entries: XdrTypes.ScSpecEntry[] = [
        createFnEntry(
            'balance',
            [createFnInput('id', T.scSpecTypeAddress(), 'Account or contract address')],
            [T.scSpecTypeI128()],
            'Returns the balance of `id`.',
        ),
        createFnEntry(
            'transfer',
            [
                createFnInput('from', T.scSpecTypeAddress()),
                createFnInput('to', T.scSpecTypeAddress()),
                createFnInput('amount', T.scSpecTypeI128()),
            ],
            [],
            'Transfer `amount` from `from` to `to`.',
        ),
        createFnEntry(
            'approve',
            [
                createFnInput('from', T.scSpecTypeAddress()),
                createFnInput('spender', T.scSpecTypeAddress()),
                createFnInput('amount', T.scSpecTypeI128()),
                createFnInput('expiration_ledger', T.scSpecTypeU32()),
            ],
            [],
            'Set the allowance by `amount` for `spender` to transfer/burn from `from`.',
        ),
        createFnEntry(
            'allowance',
            [
                createFnInput('from', T.scSpecTypeAddress()),
                createFnInput('spender', T.scSpecTypeAddress()),
            ],
            [T.scSpecTypeI128()],
            'Returns the allowance for `spender` to transfer from `from`.',
        ),
        createFnEntry(
            'transfer_from',
            [
                createFnInput('spender', T.scSpecTypeAddress()),
                createFnInput('from', T.scSpecTypeAddress()),
                createFnInput('to', T.scSpecTypeAddress()),
                createFnInput('amount', T.scSpecTypeI128()),
            ],
            [],
            'Transfer `amount` from `from` to `to`, consuming allowance of `spender`.',
        ),
        createFnEntry(
            'burn',
            [
                createFnInput('from', T.scSpecTypeAddress()),
                createFnInput('amount', T.scSpecTypeI128()),
            ],
            [],
            'Burn `amount` from `from`.',
        ),
        createFnEntry('decimals', [], [T.scSpecTypeU32()], 'Returns the number of decimals.'),
        createFnEntry('name', [], [T.scSpecTypeString()], 'Returns the token name.'),
        createFnEntry('symbol', [], [T.scSpecTypeString()], 'Returns the token symbol.'),
    ];
    return new contract.Spec(entries);
}

function findEntrySafe(spec: SpecInstance, name: string): XdrTypes.ScSpecEntry | undefined {
    try {
        return spec.findEntry(name);
    } catch {
        return undefined;
    }
}

export function formatTypeDef(spec: SpecInstance, typeDef: XdrTypes.ScSpecTypeDef): string {
    const kind = typeDef.switch().name;
    switch (kind) {
        case 'scSpecTypeVal':
            return 'Val';
        case 'scSpecTypeBool':
            return 'bool';
        case 'scSpecTypeVoid':
            return '()';
        case 'scSpecTypeError':
            return 'Error';
        case 'scSpecTypeU32':
            return 'u32';
        case 'scSpecTypeI32':
            return 'i32';
        case 'scSpecTypeU64':
            return 'u64';
        case 'scSpecTypeI64':
            return 'i64';
        case 'scSpecTypeTimepoint':
            return 'Timepoint (u64)';
        case 'scSpecTypeDuration':
            return 'Duration (u64)';
        case 'scSpecTypeU128':
            return 'u128';
        case 'scSpecTypeI128':
            return 'i128';
        case 'scSpecTypeU256':
            return 'u256';
        case 'scSpecTypeI256':
            return 'i256';
        case 'scSpecTypeBytes':
            return 'Bytes';
        case 'scSpecTypeBytesN':
            return `BytesN<${typeDef.bytesN().n()}>`;
        case 'scSpecTypeString':
            return 'String';
        case 'scSpecTypeSymbol':
            return 'Symbol';
        case 'scSpecTypeAddress':
            return 'Address';
        case 'scSpecTypeMuxedAddress':
            return 'MuxedAddress';
        case 'scSpecTypeOption':
            return `Option<${formatTypeDef(spec, typeDef.option().valueType())}>`;
        case 'scSpecTypeResult': {
            const res = typeDef.result();
            return `Result<${formatTypeDef(spec, res.okType())}, ${formatTypeDef(spec, res.errorType())}>`;
        }
        case 'scSpecTypeVec':
            return `Vec<${formatTypeDef(spec, typeDef.vec().elementType())}>`;
        case 'scSpecTypeMap': {
            const m = typeDef.map();
            return `Map<${formatTypeDef(spec, m.keyType())}, ${formatTypeDef(spec, m.valueType())}>`;
        }
        case 'scSpecTypeTuple':
            return `(${typeDef.tuple().valueTypes().map((t) => formatTypeDef(spec, t)).join(', ')})`;
        case 'scSpecTypeUdt':
            return bytesToString(typeDef.udt().name());
        default:
            return kind;
    }
}

function classifyInputKind(
    spec: SpecInstance,
    typeDef: XdrTypes.ScSpecTypeDef,
): {
    inputKind: ArgInputKind;
    optional: boolean;
    bytesLen?: number;
    enumCases?: Array<{ name: string; value: number }>;
} {
    const kind = typeDef.switch().name;
    if (kind === 'scSpecTypeOption') {
        const inner = classifyInputKind(spec, typeDef.option().valueType());
        return { ...inner, optional: true };
    }
    switch (kind) {
        case 'scSpecTypeBool':
            return { inputKind: 'bool', optional: false };
        case 'scSpecTypeVoid':
            return { inputKind: 'void', optional: false };
        case 'scSpecTypeU32':
        case 'scSpecTypeI32':
            return { inputKind: 'number', optional: false };
        case 'scSpecTypeU64':
        case 'scSpecTypeI64':
        case 'scSpecTypeTimepoint':
        case 'scSpecTypeDuration':
        case 'scSpecTypeU128':
        case 'scSpecTypeI128':
        case 'scSpecTypeU256':
        case 'scSpecTypeI256':
            return { inputKind: 'bigint', optional: false };
        case 'scSpecTypeString':
            return { inputKind: 'string', optional: false };
        case 'scSpecTypeSymbol':
            return { inputKind: 'symbol', optional: false };
        case 'scSpecTypeAddress':
        case 'scSpecTypeMuxedAddress':
            return { inputKind: 'address', optional: false };
        case 'scSpecTypeBytes':
            return { inputKind: 'bytes', optional: false };
        case 'scSpecTypeBytesN':
            return { inputKind: 'bytes', optional: false, bytesLen: typeDef.bytesN().n() };
        case 'scSpecTypeUdt': {
            const entry = findEntrySafe(spec, bytesToString(typeDef.udt().name()));
            if (entry && entry.switch().name === 'scSpecEntryUdtEnumV0') {
                return {
                    inputKind: 'enum',
                    optional: false,
                    enumCases: entry
                        .udtEnumV0()
                        .cases()
                        .map((c) => ({ name: bytesToString(c.name()), value: c.value() })),
                };
            }
            return { inputKind: 'json', optional: false };
        }
        default:
            return { inputKind: 'json', optional: false };
    }
}

export function extractSpecFunctions(spec: SpecInstance): {
    functions: SpecFunctionMeta[];
    udtEntries: Map<string, XdrTypes.ScSpecEntry>;
} {
    const udtEntries = new Map<string, XdrTypes.ScSpecEntry>();
    for (const entry of spec.entries) {
        const k = entry.switch().name;
        if (k === 'scSpecEntryUdtStructV0') {
            udtEntries.set(bytesToString(entry.udtStructV0().name()), entry);
        } else if (k === 'scSpecEntryUdtEnumV0') {
            udtEntries.set(bytesToString(entry.udtEnumV0().name()), entry);
        } else if (k === 'scSpecEntryUdtUnionV0') {
            udtEntries.set(bytesToString(entry.udtUnionV0().name()), entry);
        }
    }

    const functions = spec
        .funcs()
        .map((fn): SpecFunctionMeta => {
            const name = bytesToString(fn.name());
            const doc = bytesToString(fn.doc());
            const inputs: SpecInputMeta[] = fn.inputs().map((inp) => {
                const typeDef = inp.type();
                const classified = classifyInputKind(spec, typeDef);
                return {
                    name: bytesToString(inp.name()),
                    doc: bytesToString(inp.doc()),
                    typeDef,
                    typeLabel: formatTypeDef(spec, typeDef),
                    ...classified,
                };
            });
            const outputs = fn.outputs();
            const outputLabel =
                outputs.length === 0
                    ? '()'
                    : outputs.map((o) => formatTypeDef(spec, o)).join(', ');
            return {
                name,
                doc,
                inputs,
                outputLabel,
                isInternal: name.startsWith('__'),
            };
        })
        .sort((a, b) => {
            if (a.isInternal !== b.isInternal) return a.isInternal ? 1 : -1;
            return a.name.localeCompare(b.name);
        });

    return { functions, udtEntries };
}

function buildSkeleton(
    spec: SpecInstance,
    typeDef: XdrTypes.ScSpecTypeDef,
    depth = 0,
): unknown {
    if (depth > 4) return null;
    const kind = typeDef.switch().name;
    switch (kind) {
        case 'scSpecTypeBool':
            return false;
        case 'scSpecTypeVoid':
            return null;
        case 'scSpecTypeU32':
        case 'scSpecTypeI32':
            return 0;
        case 'scSpecTypeU64':
        case 'scSpecTypeI64':
        case 'scSpecTypeTimepoint':
        case 'scSpecTypeDuration':
        case 'scSpecTypeU128':
        case 'scSpecTypeI128':
        case 'scSpecTypeU256':
        case 'scSpecTypeI256':
            return '0';
        case 'scSpecTypeString':
        case 'scSpecTypeSymbol':
            return '';
        case 'scSpecTypeAddress':
        case 'scSpecTypeMuxedAddress':
            return '';
        case 'scSpecTypeBytes':
            return '0x';
        case 'scSpecTypeBytesN':
            return `0x${'00'.repeat(Math.min(typeDef.bytesN().n(), 32))}`;
        case 'scSpecTypeOption':
            return null;
        case 'scSpecTypeVec':
            return [];
        case 'scSpecTypeMap':
            return [];
        case 'scSpecTypeTuple':
            return typeDef.tuple().valueTypes().map((t) => buildSkeleton(spec, t, depth + 1));
        case 'scSpecTypeUdt': {
            const name = bytesToString(typeDef.udt().name());
            const entry = findEntrySafe(spec, name);
            if (!entry) return {};
            const ek = entry.switch().name;
            if (ek === 'scSpecEntryUdtStructV0') {
                const fields = entry.udtStructV0().fields();
                if (fields.length > 0 && fields.every((f) => /^\d+$/.test(bytesToString(f.name())))) {
                    return fields.map((f) => buildSkeleton(spec, f.type(), depth + 1));
                }
                const obj: Record<string, unknown> = {};
                for (const f of fields) {
                    obj[bytesToString(f.name())] = buildSkeleton(spec, f.type(), depth + 1);
                }
                return obj;
            }
            if (ek === 'scSpecEntryUdtEnumV0') {
                const first = entry.udtEnumV0().cases()[0];
                return first ? first.value() : 0;
            }
            if (ek === 'scSpecEntryUdtUnionV0') {
                const first = entry.udtUnionV0().cases()[0];
                if (!first) return {};
                if (first.switch().name === 'scSpecUdtUnionCaseVoidV0') {
                    return { tag: bytesToString(first.voidCase().name()) };
                }
                const tc = first.tupleCase();
                return {
                    tag: bytesToString(tc.name()),
                    values: tc.type().map((t) => buildSkeleton(spec, t, depth + 1)),
                };
            }
            return {};
        }
        default:
            return null;
    }
}

export function buildDefaultArgValue(
    spec: SpecInstance,
    typeDef: XdrTypes.ScSpecTypeDef,
    argName: string,
    connectedAddress?: string,
): string {
    const kind = typeDef.switch().name;
    if (kind === 'scSpecTypeOption') {
        const inner = typeDef.option().valueType();
        const innerVal = buildDefaultArgValue(spec, inner, argName, '');
        return innerVal;
    }
    if (kind === 'scSpecTypeBool') return 'false';
    if (kind === 'scSpecTypeVoid') return '';
    if (kind === 'scSpecTypeU32' || kind === 'scSpecTypeI32') return '0';
    if (
        kind === 'scSpecTypeU64' ||
        kind === 'scSpecTypeI64' ||
        kind === 'scSpecTypeTimepoint' ||
        kind === 'scSpecTypeDuration' ||
        kind === 'scSpecTypeU128' ||
        kind === 'scSpecTypeI128' ||
        kind === 'scSpecTypeU256' ||
        kind === 'scSpecTypeI256'
    ) {
        return '0';
    }
    if (kind === 'scSpecTypeString' || kind === 'scSpecTypeSymbol') return '';
    if (kind === 'scSpecTypeAddress' || kind === 'scSpecTypeMuxedAddress') {
        if (connectedAddress && StrKey.isValidContract(connectedAddress) && AUTO_SELF_ARG_RE.test(argName)) {
            return connectedAddress;
        }
        return '';
    }
    if (kind === 'scSpecTypeBytes') return '0x';
    if (kind === 'scSpecTypeBytesN') return `0x${'00'.repeat(typeDef.bytesN().n())}`;
    if (kind === 'scSpecTypeUdt') {
        const entry = findEntrySafe(spec, bytesToString(typeDef.udt().name()));
        if (entry && entry.switch().name === 'scSpecEntryUdtEnumV0') {
            const first = entry.udtEnumV0().cases()[0];
            return first ? String(first.value()) : '0';
        }
    }
    return safeJsonStringify(buildSkeleton(spec, typeDef, 0), 2);
}

function parseBytesValue(rawVal: unknown, expectedLen?: number): Uint8Array {
    if (rawVal instanceof Uint8Array) {
        if (expectedLen !== undefined && rawVal.length !== expectedLen) {
            throw new Error(`Expected ${expectedLen} bytes (got ${rawVal.length})`);
        }
        return rawVal;
    }
    if (typeof rawVal !== 'string') {
        throw new Error('Bytes value must be a hex (0x...) or base64 string');
    }
    const trimmed = rawVal.trim();
    let bytes: Uint8Array;
    if (trimmed === '' || trimmed === '0x' || trimmed === '0X') {
        bytes = new Uint8Array(0);
    } else if (/^0x[0-9a-fA-F]+$/.test(trimmed)) {
        bytes = hexToBytes(trimmed);
    } else if (/^base64:/i.test(trimmed)) {
        bytes = base64ToBytes(trimmed.slice(7));
    } else if (
        /^[0-9a-fA-F]+$/.test(trimmed) &&
        trimmed.length % 2 === 0 &&
        (expectedLen === undefined || trimmed.length === expectedLen * 2)
    ) {
        bytes = hexToBytes(trimmed);
    } else {
        bytes = base64ToBytes(trimmed);
    }
    if (expectedLen !== undefined && bytes.length !== expectedLen) {
        throw new Error(`BytesN<${expectedLen}> requires exactly ${expectedLen} bytes (got ${bytes.length})`);
    }
    return bytes;
}

function isNumericFieldName(name: string): boolean {
    return /^\d+$/.test(name);
}

function parseJsonIfString(val: unknown, label: string): unknown {
    if (typeof val !== 'string') return val;
    const trimmed = val.trim();
    if (!trimmed) {
        throw new Error(`Expected JSON value for ${label}`);
    }
    try {
        return JSON.parse(trimmed);
    } catch (err: any) {
        throw new Error(`Invalid JSON for ${label}: ${err?.message || String(err)}`);
    }
}

export function convertValueToScVal(
    spec: SpecInstance,
    rawVal: unknown,
    typeDef: XdrTypes.ScSpecTypeDef,
): XdrTypes.ScVal {
    const kind = typeDef.switch().name;

    if (kind === 'scSpecTypeOption') {
        if (rawVal === null || rawVal === undefined || (typeof rawVal === 'string' && rawVal.trim() === '')) {
            return xdr.ScVal.scvVoid();
        }
        return convertValueToScVal(spec, rawVal, typeDef.option().valueType());
    }

    switch (kind) {
        case 'scSpecTypeVoid':
            return xdr.ScVal.scvVoid();
        case 'scSpecTypeBool': {
            if (typeof rawVal === 'boolean') return xdr.ScVal.scvBool(rawVal);
            const lower = String(rawVal ?? '').trim().toLowerCase();
            if (lower === 'true' || lower === '1') return xdr.ScVal.scvBool(true);
            if (lower === 'false' || lower === '0' || lower === '') return xdr.ScVal.scvBool(false);
            throw new Error(`Invalid bool value '${String(rawVal)}'`);
        }
        case 'scSpecTypeU32': {
            const n = Number(String(rawVal).trim());
            if (!Number.isInteger(n) || n < 0 || n > 0xffff_ffff) {
                throw new Error(`Invalid u32 value '${String(rawVal)}'`);
            }
            return xdr.ScVal.scvU32(n);
        }
        case 'scSpecTypeI32': {
            const n = Number(String(rawVal).trim());
            if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647) {
                throw new Error(`Invalid i32 value '${String(rawVal)}'`);
            }
            return xdr.ScVal.scvI32(n);
        }
        case 'scSpecTypeU64':
        case 'scSpecTypeI64':
        case 'scSpecTypeTimepoint':
        case 'scSpecTypeDuration':
        case 'scSpecTypeU128':
        case 'scSpecTypeI128':
        case 'scSpecTypeU256':
        case 'scSpecTypeI256': {
            const str = String(rawVal ?? '').trim();
            if (!/^-?\d+$/.test(str)) {
                throw new Error(`Invalid integer value '${str}' for ${formatTypeDef(spec, typeDef)}`);
            }
            return spec.nativeToScVal(BigInt(str), typeDef);
        }
        case 'scSpecTypeString':
            return xdr.ScVal.scvString(String(rawVal ?? ''));
        case 'scSpecTypeSymbol':
            return xdr.ScVal.scvSymbol(String(rawVal ?? '').trim());
        case 'scSpecTypeAddress':
        case 'scSpecTypeMuxedAddress': {
            const addr = String(rawVal ?? '').trim();
            return Address.fromString(addr).toScVal();
        }
        case 'scSpecTypeBytes':
            return xdr.ScVal.scvBytes(Buffer.from(parseBytesValue(rawVal)));
        case 'scSpecTypeBytesN':
            return xdr.ScVal.scvBytes(Buffer.from(parseBytesValue(rawVal, typeDef.bytesN().n())));
        case 'scSpecTypeVec': {
            const parsed = parseJsonIfString(rawVal, formatTypeDef(spec, typeDef));
            if (!Array.isArray(parsed)) {
                throw new Error(`Expected JSON array for ${formatTypeDef(spec, typeDef)}`);
            }
            const elemType = typeDef.vec().elementType();
            return xdr.ScVal.scvVec(parsed.map((item) => convertValueToScVal(spec, item, elemType)));
        }
        case 'scSpecTypeTuple': {
            const parsed = parseJsonIfString(rawVal, formatTypeDef(spec, typeDef));
            const valTypes = typeDef.tuple().valueTypes();
            if (!Array.isArray(parsed) || parsed.length !== valTypes.length) {
                throw new Error(`Tuple expects JSON array of length ${valTypes.length}`);
            }
            return xdr.ScVal.scvVec(parsed.map((item, i) => convertValueToScVal(spec, item, valTypes[i])));
        }
        case 'scSpecTypeMap': {
            const parsed = parseJsonIfString(rawVal, formatTypeDef(spec, typeDef));
            const m = typeDef.map();
            const keyType = m.keyType();
            const valType = m.valueType();
            let pairs: Array<[unknown, unknown]>;
            if (Array.isArray(parsed)) {
                pairs = parsed.map((entry) => {
                    if (!Array.isArray(entry) || entry.length !== 2) {
                        throw new Error('Map array entries must be [key, value] pairs');
                    }
                    return [entry[0], entry[1]];
                });
            } else if (parsed && typeof parsed === 'object') {
                pairs = Object.entries(parsed as Record<string, unknown>);
            } else {
                throw new Error(`Expected JSON object or [[key, val], ...] array for ${formatTypeDef(spec, typeDef)}`);
            }
            return xdr.ScVal.scvMap(
                pairs.map(
                    ([k, v]) =>
                        new xdr.ScMapEntry({
                            key: convertValueToScVal(spec, k, keyType),
                            val: convertValueToScVal(spec, v, valType),
                        }),
                ),
            );
        }
        case 'scSpecTypeUdt': {
            const name = bytesToString(typeDef.udt().name());
            const entry = findEntrySafe(spec, name);
            if (!entry) {
                throw new Error(`Unknown UDT type '${name}' in contract spec`);
            }
            const ek = entry.switch().name;
            if (ek === 'scSpecEntryUdtEnumV0') {
                const cases = entry.udtEnumV0().cases();
                if (typeof rawVal === 'number') {
                    const hit = cases.find((c) => c.value() === rawVal);
                    if (!hit) throw new Error(`Invalid enum value ${rawVal} for ${name}`);
                    return xdr.ScVal.scvU32(hit.value());
                }
                const str = String(rawVal ?? '').trim();
                const byName = cases.find((c) => bytesToString(c.name()) === str);
                if (byName) return xdr.ScVal.scvU32(byName.value());
                if (/^\d+$/.test(str)) {
                    const n = Number(str);
                    const byNum = cases.find((c) => c.value() === n);
                    if (byNum) return xdr.ScVal.scvU32(byNum.value());
                }
                throw new Error(`Invalid enum case '${str}' for ${name}`);
            }
            if (ek === 'scSpecEntryUdtStructV0') {
                const parsed = parseJsonIfString(rawVal, name);
                const fields = entry.udtStructV0().fields();
                if (fields.length > 0 && fields.every((f) => isNumericFieldName(bytesToString(f.name())))) {
                    if (!Array.isArray(parsed) || parsed.length !== fields.length) {
                        throw new Error(`Tuple struct ${name} expects array of length ${fields.length}`);
                    }
                    return xdr.ScVal.scvVec(
                        fields.map((f, i) => convertValueToScVal(spec, parsed[i], f.type())),
                    );
                }
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error(`Struct ${name} expects a JSON object`);
                }
                const obj = parsed as Record<string, unknown>;
                return xdr.ScVal.scvMap(
                    fields.map((f) => {
                        const fname = bytesToString(f.name());
                        if (!(fname in obj)) {
                            throw new Error(`Missing field '${fname}' on struct ${name}`);
                        }
                        return new xdr.ScMapEntry({
                            key: xdr.ScVal.scvSymbol(fname),
                            val: convertValueToScVal(spec, obj[fname], f.type()),
                        });
                    }),
                );
            }
            if (ek === 'scSpecEntryUdtUnionV0') {
                const unionDef = entry.udtUnionV0();
                const parsed =
                    typeof rawVal === 'string' && !rawVal.trim().startsWith('{') && !rawVal.trim().startsWith('"')
                        ? rawVal.trim()
                        : parseJsonIfString(rawVal, name);
                let tag: string;
                let values: unknown[] | undefined;
                if (typeof parsed === 'string') {
                    tag = parsed;
                } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    const obj = parsed as Record<string, unknown>;
                    if (typeof obj.tag !== 'string') {
                        throw new Error(`Union ${name} expects { "tag": "Variant", "values": [...] } or "VoidVariant"`);
                    }
                    tag = obj.tag;
                    values = Array.isArray(obj.values) ? obj.values : undefined;
                } else {
                    throw new Error(`Invalid value for union ${name}`);
                }

                const matched = unionDef.cases().find((c) => {
                    const cName =
                        c.switch().name === 'scSpecUdtUnionCaseVoidV0'
                            ? bytesToString(c.voidCase().name())
                            : bytesToString(c.tupleCase().name());
                    return cName === tag;
                });
                if (!matched) {
                    throw new Error(`Unknown union variant '${tag}' on ${name}`);
                }
                const key = xdr.ScVal.scvSymbol(tag);
                if (matched.switch().name === 'scSpecUdtUnionCaseVoidV0') {
                    return xdr.ScVal.scvVec([key]);
                }
                const tupleTypes = matched.tupleCase().type();
                const provided = values ?? [];
                if (provided.length !== tupleTypes.length) {
                    throw new Error(`Union ${name}::${tag} expects ${tupleTypes.length} value(s) (got ${provided.length})`);
                }
                return xdr.ScVal.scvVec([
                    key,
                    ...tupleTypes.map((t, i) => convertValueToScVal(spec, provided[i], t)),
                ]);
            }
            throw new Error(`Unsupported UDT kind '${ek}' for ${name}`);
        }
        case 'scSpecTypeVal': {
            if (typeof rawVal === 'string') {
                const t = rawVal.trim();
                if (!t) return xdr.ScVal.scvVoid();
                if (StrKey.isValidContract(t) || StrKey.isValidEd25519PublicKey(t)) {
                    return Address.fromString(t).toScVal();
                }
                try {
                    const parsed = JSON.parse(t);
                    return sdk.nativeToScVal(parsed);
                } catch {
                    return xdr.ScVal.scvString(t);
                }
            }
            return sdk.nativeToScVal(rawVal);
        }
        default:
            return spec.nativeToScVal(rawVal, typeDef);
    }
}

export function safeJsonStringify(value: unknown, space = 2): string {
    return JSON.stringify(
        value,
        (_key, v) => {
            if (typeof v === 'bigint') return v.toString();
            if (v instanceof Uint8Array) return `0x${bytesToHex(v)}`;
            if (v instanceof Map) return Object.fromEntries(v.entries());
            return v;
        },
        space,
    );
}

export async function inspectContractSpec(contractIdInput: string): Promise<LoadedContractSpec> {
    const contractId = assertContractAddress(contractIdInput);
    const cfg = getActiveNetworkConfig();
    const srv = getRpcServer(cfg.rpcUrl);

    const instanceKey = xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
            contract: new Address(contractId).toScAddress(),
            key: xdr.ScVal.scvLedgerKeyContractInstance(),
            durability: xdr.ContractDataDurability.persistent(),
        }),
    );

    const instanceRes = await srv.getLedgerEntries(instanceKey);
    const entry = instanceRes.entries?.[0];
    if (!entry) {
        throw new Error(`Contract ${contractId} not found on ${cfg.label}`);
    }

    const val = entry.val.contractData().val();
    if (val.switch().name !== 'scvContractInstance') {
        throw new Error(`Unexpected ledger entry type '${val.switch().name}' for ${contractId}`);
    }

    const executable = val.instance().executable();
    const execKind = executable.switch().name;

    if (execKind === 'contractExecutableStellarAsset') {
        const spec = buildSep41SacSpec();
        const { functions, udtEntries } = extractSpecFunctions(spec);
        return {
            contractId,
            kind: 'sac',
            spec,
            functions,
            udtEntries,
        };
    }

    if (execKind === 'contractExecutableWasm') {
        const wasmHashBytes = Uint8Array.from(executable.wasmHash());
        const wasmHash = bytesToHex(wasmHashBytes);
        const codeKey = xdr.LedgerKey.contractCode(
            new xdr.LedgerKeyContractCode({
                hash: Buffer.from(wasmHashBytes),
            }),
        );
        const codeRes = await srv.getLedgerEntries(codeKey);
        const codeEntry = codeRes.entries?.[0];
        if (!codeEntry) {
            throw new Error(`Contract WASM ${wasmHash.slice(0, 12)}... not found on ${cfg.label}`);
        }
        const wasmBytes = Uint8Array.from(codeEntry.val.contractCode().code());
        const spec = contract.Spec.fromWasm(Buffer.from(wasmBytes));
        const { functions, udtEntries } = extractSpecFunctions(spec);
        return {
            contractId,
            kind: 'wasm',
            wasmHash,
            spec,
            functions,
            udtEntries,
        };
    }

    throw new Error(`Unsupported contract executable type '${execKind}'`);
}

function countSubInvocations(inv: XdrTypes.SorobanAuthorizedInvocation): number {
    const children = inv.subInvocations() || [];
    let total = children.length;
    for (const c of children) {
        total += countSubInvocations(c);
    }
    return total;
}

export async function simulateContractCall(params: {
    contractId: string;
    spec: SpecInstance;
    funcName: string;
    argScVals: XdrTypes.ScVal[];
}): Promise<SimulatedCallResult> {
    const cfg = getActiveNetworkConfig();
    const targetId = assertContractAddress(params.contractId);
    const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '0'), {
        fee: BASE_FEE,
        networkPassphrase: cfg.networkPassphrase,
    })
        .addOperation(
            Operation.invokeContractFunction({
                contract: targetId,
                function: params.funcName,
                args: params.argScVals,
            }),
        )
        .setTimeout(30)
        .build();

    const sim = await getRpcServer(cfg.rpcUrl).simulateTransaction(tx);
    if (!sdk.rpc.Api.isSimulationSuccess(sim)) {
        throw new Error(`Simulation failed: ${'error' in sim ? sim.error : 'unknown error'}`);
    }

    let retvalDisplay = '()';
    if (sim.result?.retval) {
        try {
            const decoded = params.spec.funcResToNative(params.funcName, sim.result.retval);
            retvalDisplay = decoded === undefined ? '()' : safeJsonStringify(decoded, 2);
        } catch {
            try {
                retvalDisplay = safeJsonStringify(scValToNative(sim.result.retval), 2);
            } catch {
                retvalDisplay = sim.result.retval.toXDR('base64');
            }
        }
    }

    const requiredAuth = (sim.result?.auth ?? []).map((entry) => {
        const cred = entry.credentials();
        const address =
            cred.switch().name === 'sorobanCredentialsAddress'
                ? Address.fromScAddress(cred.address().address()).toString()
                : '(source account)';
        const root = entry.rootInvocation();
        const fn = root.function();
        const fnName =
            fn.switch().name === 'sorobanAuthorizedFunctionTypeContractFn'
                ? bytesToString(fn.contractFn().functionName())
                : fn.switch().name;
        return {
            address,
            fnName,
            subInvocations: countSubInvocations(root),
        };
    });

    const simAny = sim as any;
    const cost = simAny.cost ?? simAny.transactionData?.build?.().resources?.();
    const cpuInsns =
        cost?.cpuInsns !== undefined
            ? String(cost.cpuInsns)
            : typeof cost?.instructions === 'function'
              ? String(cost.instructions())
              : undefined;
    const memBytes =
        cost?.memBytes !== undefined
            ? String(cost.memBytes)
            : undefined;

    return {
        retvalDisplay,
        minResourceFeeStroops: String(sim.minResourceFee ?? '0'),
        requiredAuth,
        cpuInsns,
        memBytes,
    };
}

export async function prepareContractCall(
    params: {
        contractId: string;
        targetContractId: string;
        funcName: string;
        argScVals: XdrTypes.ScVal[];
        ledgerBuffer?: number;
    },
    log?: ClientLogger,
): Promise<PrepareResponse> {
    const contractId = assertContractAddress(params.contractId);
    const targetContractId = assertContractAddress(params.targetContractId);
    const outer = await resolveOuterFeePayer(log);

    return prepareUnsignedOp({
        feePayerPublicKey: outer.publicKey,
        contractId,
        op: Operation.invokeContractFunction({
            contract: targetContractId,
            function: params.funcName,
            args: params.argScVals,
        }),
        summary: `Called ${params.funcName}() on ${targetContractId.slice(0, 4)}...${targetContractId.slice(-4)}`,
        ledgerBuffer: params.ledgerBuffer,
        log,
    });
}
