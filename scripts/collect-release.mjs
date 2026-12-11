import { readdir, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve, basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [platform, folder, flag] = process.argv.slice(2);
const apkOnly = flag === '--apk-only';

if (!platform || !folder) throw new Error('Usage: collect-release.mjs platform folder');

const output = resolve('release-assets');

await mkdir(output, { recursive: true });

async function visit(path) {
  const entries = await readdir(path, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const file = resolve(path, entry.name);

    if (entry.isDirectory()) files.push(...(await visit(file)));
    else if (/\.(dmg|exe|msi|deb|rpm|AppImage|pkg\.tar\.zst|apk|aab|ipa|zip)$/.test(entry.name))
      files.push(file);
  }

  return files;
}

const androidRelease = platform === 'android' && process.env.RELEASE_BUILD === 'true';
const files = (await visit(resolve(folder))).filter(
  file => !androidRelease || basename(file) !== 'app-universal-release.apk'
);

if (!files.length) throw new Error(`No ${platform} installers found in ${folder}`);

const required = {
  'macos-arm64': ['dmg'],
  'macos-intel': ['dmg'],
  'windows-x64': ['exe', 'msi'],
  'linux-x64': ['deb', 'rpm', 'AppImage', 'pkg.tar.zst'],
  android: androidRelease && !apkOnly ? ['apk', 'aab'] : ['apk'],
  ios: ['ipa'],
  'ios-simulator': ['zip'],
}[platform];

if (!required) throw new Error(`Unknown release platform: ${platform}`);
for (const extension of required)
  if (!files.some(file => file.endsWith(`.${extension}`)))
    throw new Error(`Missing ${platform} .${extension} installer`);
const { version } = androidRelease ? JSON.parse(await readFile('package.json', 'utf8')) : {};
const androidNames = new Map();
if (androidRelease) {
  const tools = process.env.ANDROID_BUILD_TOOLS;
  if (!tools) throw new Error('Set ANDROID_BUILD_TOOLS to the Android SDK build-tools directory');
  const run = (command, ...args) =>
    execFileSync(command, args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  const expectedAbis = ['arm64-v8a', 'armeabi-v7a'];
  const foundAbis = new Set();
  const apkIdentity = file => {
    const badging = run(join(tools, 'aapt'), 'dump', 'badging', file);
    const signature = run(join(tools, 'apksigner'), 'verify', '--print-certs', file);
    const signer = signature.match(/certificate SHA-256 digest: ([a-f0-9]+)/i)?.[1];
    if (
      !signer ||
      !badging.includes("name='app.yumiwatch.desktop'") ||
      !badging.includes(`versionName='${version}'`) ||
      !badging.includes('launchable-activity:')
    )
      throw new Error(`Unexpected Android phone signature, identity, version or launcher: ${file}`);
    return { signer, versionCode: badging.match(/\bversionCode='(\d+)'/)?.[1] };
  };
  let identity = process.env.ANDROID_REFERENCE_APK
    ? apkIdentity(process.env.ANDROID_REFERENCE_APK)
    : undefined;
  for (const file of files) {
    const apk = file.endsWith('.apk');
    if (!apk && (!file.endsWith('.aab') || apkOnly))
      throw new Error(`Unexpected file in Android build outputs: ${file}`);
    const contents = new Set(run('unzip', '-Z1', file).trim().split('\n'));
    const root = apk ? '' : 'base/';
    const abis = new Set(
      [...contents]
        .filter(name => name.startsWith(`${root}lib/`) && name.endsWith('.so'))
        .map(name => name.slice(root.length).split('/')[1])
    );
    if (
      abis.size !== (apk ? 1 : expectedAbis.length) ||
      [...abis].some(abi => !expectedAbis.includes(abi))
    )
      throw new Error(`Unexpected architectures in ${file}: ${[...abis].join(', ')}`);
    for (const abi of abis) {
      for (const library of ['libyummywatch_lib.so', 'libmpv.so', 'libavcodec.so']) {
        if (!contents.has(`${root}lib/${abi}/${library}`))
          throw new Error(`${file} is missing ${library} for ${abi}`);
      }
    }
    if (!contents.has(`${root}assets/upscaling/FSR.glsl`))
      throw new Error(`Android phone package is missing upscaling shaders: ${file}`);
    if (apk) {
      const actual = apkIdentity(file);
      identity ??= actual;
      if (
        identity.signer !== actual.signer ||
        !actual.versionCode ||
        identity.versionCode !== actual.versionCode
      )
        throw new Error(`Android APKs must share the signing key and version code: ${file}`);
      const [abi] = abis;
      foundAbis.add(abi);
      androidNames.set(file, `YummyWatch-${version}-Android-${abi}.apk`);
    } else if (!run('jarsigner', '-verify', file).includes('jar verified.')) {
      throw new Error(`Android phone bundle has no verified signature: ${file}`);
    } else {
      androidNames.set(file, `YummyWatch-${version}-Android.aab`);
    }
  }
  if (foundAbis.size !== expectedAbis.length)
    throw new Error(
      `Missing phone APKs for ${expectedAbis.filter(abi => !foundAbis.has(abi)).join(', ')}`
    );
}

const names = new Set(),
  sums = [];

for (const file of files) {
  const name = androidNames.get(file) ?? `${platform}-${basename(file)}`;

  if (names.has(name)) throw new Error(`Duplicate installer name: ${name}`);
  names.add(name);
  await copyFile(file, resolve(output, name));
  sums.push(
    `${createHash('sha256')
      .update(await readFile(file))
      .digest('hex')}  ${name}`
  );
}
await writeFile(resolve(output, `${platform}-SHA256SUMS.txt`), `${sums.sort().join('\n')}\n`);
console.log(`Collected ${files.length} ${platform} installers`);
