import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AMO_BASE = 'https://addons.mozilla.org/api/v5';

function base64Url(input) {
    return Buffer.from(input)
        .toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

function createAmoJwt(issuer, secret) {
    const issuedAt = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = base64Url(
        JSON.stringify({
            iss: issuer,
            jti: crypto.randomBytes(16).toString('hex'),
            iat: issuedAt,
            exp: issuedAt + 300,
        }),
    );
    const signingInput = `${header}.${payload}`;
    const signature = crypto
        .createHmac('sha256', secret)
        .update(signingInput)
        .digest('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
    return `${signingInput}.${signature}`;
}

function loadEnvFile(envPath) {
    if (!existsSync(envPath)) return;
    const raw = readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        let val = trimmed.slice(eq + 1).trim();
        if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
        ) {
            val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
            process.env[key] = val;
        }
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function amoFetch(urlPathOrFull, { issuer, secret, method = 'GET', body, headers = {} }) {
    const url = urlPathOrFull.startsWith('http') ? urlPathOrFull : `${AMO_BASE}${urlPathOrFull}`;
    const jwt = createAmoJwt(issuer, secret);
    const res = await fetch(url, {
        method,
        body,
        headers: {
            Authorization: `JWT ${jwt}`,
            ...headers,
        },
    });
    const text = await res.text();
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        // non-JSON response
    }
    return { ok: res.ok, status: res.status, text, json };
}

async function downloadSignedFile(initialUrl, issuer, secret) {
    let currentUrl = initialUrl;
    const amoOrigin = new URL(AMO_BASE).origin;

    for (let hop = 0; hop < 6; hop++) {
        const targetOrigin = new URL(currentUrl).origin;
        const headers = {};
        if (targetOrigin === amoOrigin) {
            headers.Authorization = `JWT ${createAmoJwt(issuer, secret)}`;
        }
        const res = await fetch(currentUrl, { headers, redirect: 'manual' });
        if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get('location');
            if (!location) {
                throw new Error(`Redirect (${res.status}) without Location header from ${currentUrl}`);
            }
            currentUrl = new URL(location, currentUrl).toString();
            continue;
        }
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            throw new Error(`Download failed (${res.status}) from ${currentUrl}: ${body}`);
        }
        return Buffer.from(await res.arrayBuffer());
    }
    throw new Error(`Too many redirects downloading signed XPI from ${initialUrl}`);
}

const DEFAULT_APPROVAL_NOTES = [
    'Unlisted beta build of Stellar PQ Wallet (ML-DSA / FIPS 204 Soroban smart-account wallet).',
    'Build steps (Node.js 22+): run `npm install && npm run build` inside the extracted source archive.',
    'Outputs unpacked Firefox MV2 extension in `build/firefox/` and zip in `build/stellar-pq-wallet-firefox.zip` (esbuild, minify: false).',
    'Validator warnings for innerHTML/eval/Function originate from standard pinned npm dependencies (react-dom, @stellar/stellar-sdk -> get-intrinsic/function-bind).',
    'See README.md in the source archive for details.',
].join('\n');

function parsePatchSourceArg(argv) {
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--patch-source') {
            const val = argv[i + 1];
            if (!val || val.startsWith('-')) {
                throw new Error('Missing version ID after --patch-source');
            }
            return val.trim();
        }
        if (arg.startsWith('--patch-source=')) {
            const val = arg.slice('--patch-source='.length).trim();
            if (!val) {
                throw new Error('Missing version ID in --patch-source=<versionId>');
            }
            return val;
        }
    }
    return null;
}

function appendSourceFields(form, sourceZipPath) {
    form.append(
        'source',
        new Blob([readFileSync(sourceZipPath)], { type: 'application/zip' }),
        path.basename(sourceZipPath),
    );
    form.append('approval_notes', DEFAULT_APPROVAL_NOTES);
}

async function patchVersionSource({ issuer, secret, encodedGuid, versionId, sourceZipPath }) {
    console.log(
        `Uploading source archive ${path.basename(sourceZipPath)} to AMO version id=${versionId}...`,
    );
    const form = new FormData();
    appendSourceFields(form, sourceZipPath);
    const patchRes = await amoFetch(`/addons/addon/${encodedGuid}/versions/${versionId}/`, {
        issuer,
        secret,
        method: 'PATCH',
        body: form,
    });
    if (!patchRes.ok) {
        throw new Error(`AMO source PATCH failed (${patchRes.status}): ${patchRes.text}`);
    }
    console.log(`Source archive attached to version id=${versionId}.`);
    return patchRes.json;
}

async function main() {
    const argv = process.argv.slice(2);
    const skipBuild = argv.includes('--skip-build');
    const patchVersionId = parsePatchSourceArg(argv);
    loadEnvFile(path.join(__dirname, '.env.amo'));
    loadEnvFile(path.resolve(__dirname, '../.env.amo'));

    const issuer = process.env.AMO_JWT_ISSUER?.trim();
    const secret = process.env.AMO_JWT_SECRET?.trim();
    if (!issuer || !secret) {
        throw new Error(
            'Missing AMO_JWT_ISSUER / AMO_JWT_SECRET. Set them in environment or extension/.env.amo',
        );
    }

    if (!skipBuild) {
        console.log('Building extension bundles...');
        execFileSync('node', [path.join(__dirname, 'build-esbuild.js')], { stdio: 'inherit' });
    }

    const ffManifestPath = existsSync(path.join(__dirname, 'build/firefox/manifest.json'))
        ? path.join(__dirname, 'build/firefox/manifest.json')
        : path.join(__dirname, 'manifest.json.ff');
    const manifest = JSON.parse(readFileSync(ffManifestPath, 'utf8'));
    const guid = manifest?.browser_specific_settings?.gecko?.id;
    const version = manifest?.version;
    if (!guid || !version) {
        throw new Error(`Missing gecko.id or version in ${ffManifestPath}`);
    }

    const buildDir = path.join(__dirname, 'build');
    const downloadsDir = path.resolve(__dirname, '../playground/public/downloads');
    const sourceZipPath = path.join(buildDir, 'stellar-pq-wallet-firefox-source.zip');
    const zipPath = existsSync(path.join(buildDir, 'stellar-pq-wallet-firefox.zip'))
        ? path.join(buildDir, 'stellar-pq-wallet-firefox.zip')
        : path.join(downloadsDir, 'stellar-pq-wallet-firefox.zip');
    const xpiPath = path.join(downloadsDir, 'stellar-pq-wallet-firefox.xpi');
    if (!existsSync(sourceZipPath)) {
        throw new Error(`Source archive not found at ${sourceZipPath}. Run build first.`);
    }

    const encodedGuid = encodeURIComponent(guid);

    if (patchVersionId) {
        await patchVersionSource({
            issuer,
            secret,
            encodedGuid,
            versionId: patchVersionId,
            sourceZipPath,
        });
        return;
    }

    if (!existsSync(zipPath)) {
        throw new Error(`Firefox zip not found at ${zipPath}. Run build first.`);
    }

    console.log(`Uploading ${path.basename(zipPath)} to AMO v5 (${guid} v${version}, channel=unlisted)...`);
    const form = new FormData();
    form.append(
        'upload',
        new Blob([readFileSync(zipPath)], { type: 'application/zip' }),
        path.basename(zipPath),
    );
    form.append('channel', 'unlisted');

    const uploadRes = await amoFetch('/addons/upload/', {
        issuer,
        secret,
        method: 'POST',
        body: form,
    });
    if (!uploadRes.ok || !uploadRes.json?.uuid) {
        throw new Error(`AMO upload failed (${uploadRes.status}): ${uploadRes.text}`);
    }

    const uploadUuid = uploadRes.json.uuid;
    console.log(`Upload created: uuid=${uploadUuid}. Waiting for validation...`);

    let uploadDetail = uploadRes.json;
    for (let i = 0; i < 60 && !uploadDetail.processed; i++) {
        await sleep(2000);
        const poll = await amoFetch(`/addons/upload/${uploadUuid}/`, { issuer, secret });
        if (!poll.ok || !poll.json) {
            throw new Error(`Failed polling upload ${uploadUuid} (${poll.status}): ${poll.text}`);
        }
        uploadDetail = poll.json;
    }
    if (!uploadDetail.processed) {
        throw new Error(`Timed out waiting for AMO validation of upload ${uploadUuid}`);
    }
    if (!uploadDetail.valid) {
        throw new Error(
            `AMO validation failed:\n${JSON.stringify(uploadDetail.validation ?? uploadDetail, null, 2)}`,
        );
    }
    console.log('AMO validation passed.');

    const addonCheck = await amoFetch(`/addons/addon/${encodedGuid}/`, { issuer, secret });

    let versionId = null;
    let sourceAttached = false;
    if (addonCheck.status === 404) {
        console.log(`Creating new unlisted add-on ${guid} on AMO...`);
        const createRes = await amoFetch('/addons/addon/', {
            issuer,
            secret,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ version: { upload: uploadUuid } }),
        });
        if (!createRes.ok) {
            throw new Error(`AMO create add-on failed (${createRes.status}): ${createRes.text}`);
        }
        versionId = createRes.json?.latest_unlisted_version?.id ?? null;
    } else if (addonCheck.ok) {
        console.log(`Adding new unlisted version ${version} with source archive to ${guid}...`);
        const verForm = new FormData();
        verForm.append('upload', uploadUuid);
        appendSourceFields(verForm, sourceZipPath);
        const verCreateRes = await amoFetch(`/addons/addon/${encodedGuid}/versions/`, {
            issuer,
            secret,
            method: 'POST',
            body: verForm,
        });
        if (!verCreateRes.ok) {
            throw new Error(
                `AMO create version failed (${verCreateRes.status}): ${verCreateRes.text}`,
            );
        }
        versionId = verCreateRes.json?.id ?? null;
        sourceAttached = true;
    } else {
        throw new Error(`AMO add-on lookup failed (${addonCheck.status}): ${addonCheck.text}`);
    }

    if (!versionId) {
        const listRes = await amoFetch(
            `/addons/addon/${encodedGuid}/versions/?filter=all_with_unlisted`,
            { issuer, secret },
        );
        if (listRes.ok && Array.isArray(listRes.json?.results)) {
            const match =
                listRes.json.results.find((v) => v.version === version) ?? listRes.json.results[0];
            versionId = match?.id ?? null;
        }
    }
    if (!versionId) {
        throw new Error(`Could not determine AMO version ID for ${guid} v${version}`);
    }

    if (!sourceAttached) {
        await patchVersionSource({
            issuer,
            secret,
            encodedGuid,
            versionId,
            sourceZipPath,
        });
    }

    console.log(`Submitted version id=${versionId}. Polling for signed XPI...`);
    let signedUrl = null;
    let lastStatus = '';
    for (let i = 0; i < 180; i++) {
        const verRes = await amoFetch(`/addons/addon/${encodedGuid}/versions/${versionId}/`, {
            issuer,
            secret,
        });
        if (!verRes.ok || !verRes.json) {
            throw new Error(`Failed polling version ${versionId} (${verRes.status}): ${verRes.text}`);
        }
        const file = verRes.json.file ?? verRes.json.files?.[0];
        const status = file?.status ?? 'pending';
        if (status !== lastStatus) {
            console.log(`AMO version file status: ${status}`);
            lastStatus = status;
        }
        if (status === 'disabled' || status === 'rejected') {
            throw new Error(
                `AMO signing rejected version ${versionId}: ${JSON.stringify(verRes.json, null, 2)}`,
            );
        }
        if (file?.url && (status === 'public' || file?.signed === true || verRes.json.reviewed)) {
            signedUrl = file.url;
            break;
        }
        await sleep(3000);
    }

    if (!signedUrl) {
        throw new Error(`Timed out waiting for AMO to sign ${guid} v${version} (id=${versionId})`);
    }

    console.log(`Downloading signed XPI from ${signedUrl}...`);
    const xpiBytes = await downloadSignedFile(signedUrl, issuer, secret);
    writeFileSync(xpiPath, xpiBytes);
    console.log(`Signed XPI saved: ${xpiPath} (${xpiBytes.length} bytes)`);
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
});
