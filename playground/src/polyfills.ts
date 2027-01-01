import { Buffer } from 'buffer';

const g = globalThis as any;
g.Buffer ??= Buffer;
g.global ??= globalThis;
