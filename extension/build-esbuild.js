import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, 'src');
const outDir = path.join(__dirname, 'dist');
const buildRoot = path.join(__dirname, 'build');
const bufferShim = path.join(__dirname, 'buffer-shim.js');

const STATIC_HTML = ['popup.html', 'connect.html', 'sign.html'];
const SOURCE_ENTRIES = [
    'README.md',
    'package.json',
    'tsconfig.json',
    'build-esbuild.js',
    'buffer-shim.js',
    'manifest.json',
    'manifest.json.ff',
    ...STATIC_HTML,
    'images',
    'src',
];

async function copyExtensionTarget(targetName, manifestFile) {
    const targetDir = path.join(buildRoot, targetName);
    await rm(targetDir, { recursive: true, force: true });
    await mkdir(targetDir, { recursive: true });

    await cp(path.join(__dirname, manifestFile), path.join(targetDir, 'manifest.json'));
    for (const html of STATIC_HTML) {
        await cp(path.join(__dirname, html), path.join(targetDir, html));
    }
    await cp(path.join(__dirname, 'images'), path.join(targetDir, 'images'), { recursive: true });
    await cp(outDir, path.join(targetDir, 'dist'), { recursive: true });
}

try {
    await rm(outDir, { recursive: true, force: true });

    await esbuild.build({
        entryPoints: [path.join(srcDir, 'realms/content.ts')],
        outdir: outDir,
        bundle: true,
        format: 'iife',
        platform: 'browser',
        sourcemap: true,
        target: 'esnext',
        minify: false,
    });

    await esbuild.build({
        entryPoints: [
            path.join(srcDir, 'realms/background.ts'),
            path.join(srcDir, 'realms/inpage.ts'),
        ],
        outdir: outDir,
        bundle: true,
        format: 'iife',
        platform: 'browser',
        sourcemap: true,
        target: 'esnext',
        define: {
            'global.Buffer': 'Buffer',
            global: 'globalThis',
        },
        inject: [bufferShim],
        minify: false,
    });

    await esbuild.build({
        entryPoints: [
            path.join(srcDir, 'pages/popup.tsx'),
            path.join(srcDir, 'pages/connect.tsx'),
            path.join(srcDir, 'pages/sign.tsx'),
        ],
        outdir: outDir,
        bundle: true,
        format: 'iife',
        platform: 'browser',
        jsx: 'automatic',
        sourcemap: true,
        target: 'esnext',
        define: {
            'global.Buffer': 'Buffer',
            global: 'globalThis',
        },
        inject: [bufferShim],
        minify: false,
    });

    await copyExtensionTarget('chrome', 'manifest.json');
    await copyExtensionTarget('firefox', 'manifest.json.ff');

    const chromeBuildZip = path.join(buildRoot, 'stellar-pq-wallet-chrome.zip');
    const firefoxBuildZip = path.join(buildRoot, 'stellar-pq-wallet-firefox.zip');
    const firefoxSourceZip = path.join(buildRoot, 'stellar-pq-wallet-firefox-source.zip');

    await rm(chromeBuildZip, { force: true });
    await rm(firefoxBuildZip, { force: true });
    await rm(firefoxSourceZip, { force: true });

    execFileSync('zip', ['-rq', chromeBuildZip, '.', '-x', '*.map', '*.DS_Store'], {
        cwd: path.join(buildRoot, 'chrome'),
    });
    execFileSync('zip', ['-rq', firefoxBuildZip, '.', '-x', '*.map', '*.DS_Store'], {
        cwd: path.join(buildRoot, 'firefox'),
    });

    const existingSourceEntries = SOURCE_ENTRIES.filter((entry) =>
        existsSync(path.join(__dirname, entry)),
    );
    execFileSync(
        'zip',
        [
            '-rq',
            firefoxSourceZip,
            ...existingSourceEntries,
            '-x',
            '*.DS_Store',
            '*.env*',
            'node_modules/*',
            'dist/*',
            'build/*',
            'sign-firefox.js',
        ],
        { cwd: __dirname },
    );

    const playgroundDir = path.resolve(__dirname, '../playground');
    const mirrored = [];
    if (existsSync(playgroundDir)) {
        const playgroundPublicDir = path.join(playgroundDir, 'public');
        const downloadsDir = path.join(playgroundPublicDir, 'downloads');
        await mkdir(downloadsDir, { recursive: true });

        await cp(
            path.join(__dirname, 'images/pq-shield-64.png'),
            path.join(playgroundPublicDir, 'pq-shield-64.png'),
        );
        await cp(
            path.join(__dirname, 'images/pq-shield-128.png'),
            path.join(playgroundPublicDir, 'pq-shield-128.png'),
        );

        const chromePublicZip = path.join(downloadsDir, 'stellar-pq-wallet-chrome.zip');
        const firefoxPublicZip = path.join(downloadsDir, 'stellar-pq-wallet-firefox.zip');
        await cp(chromeBuildZip, chromePublicZip);
        await cp(firefoxBuildZip, firefoxPublicZip);
        mirrored.push(chromePublicZip, firefoxPublicZip);
    }

    console.log('Extension build succeeded (Chrome MV3 + Firefox MV2, unminified)!');
    console.log(
        `Packaged zips:\n  - ${chromeBuildZip}\n  - ${firefoxBuildZip}\n  - ${firefoxSourceZip}`,
    );
    if (mirrored.length > 0) {
        console.log(`Mirrored to playground:\n  - ${mirrored.join('\n  - ')}`);
    }
} catch (error) {
    console.error('Extension build failed:', error);
    process.exit(1);
}
