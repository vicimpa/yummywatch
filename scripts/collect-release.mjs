import { readdir, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve, basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [platform, folder] = process.argv.slice(2);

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

const files = await visit(resolve(folder));

if (!files.length) throw new Error(`No ${platform} installers found in ${folder}`);

const required = {
  'macos-arm64': ['dmg'],
  'macos-intel': ['dmg'],
  'windows-x64': ['exe', 'msi'],
  'linux-x64': ['deb', 'rpm', 'AppImage', 'pkg.tar.zst'],
  android: process.env.RELEASE_BUILD === 'true' ? ['apk', 'aab'] : ['apk'],
  ios: ['ipa'],
  'ios-simulator': ['zip'],
}[platform];

if (!required) throw new Error(`Unknown release platform: ${platform}`);
for (const extension of required)
  if (!files.some(file => file.endsWith(`.${extension}`)))
    throw new Error(`Missing ${platform} .${extension} installer`);
const androidRelease = platform === 'android' && process.env.RELEASE_BUILD === 'true';
const { version } = androidRelease ? JSON.parse(await readFile('package.json', 'utf8')) : {};
if (androidRelease) {
  const tools = process.env.ANDROID_BUILD_TOOLS;
  if (!tools) throw new Error('Set ANDROID_BUILD_TOOLS to the Android SDK build-tools directory');
  const run = (command, ...args) =>
    execFileSync(command, args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  for (const file of files) {
    const apk = file.endsWith('.apk');
    const contents = new Set(run('unzip', '-Z1', file).trim().split('\n'));
    const root = apk ? '' : 'base/';
    for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) {
      for (const library of ['libyummywatch_lib.so', 'libmpv.so', 'libavcodec.so']) {
        if (!contents.has(`${root}lib/${abi}/${library}`))
          throw new Error(`${file} is missing ${library} for ${abi}`);
      }
    }
    if (!contents.has(`${root}assets/upscaling/FSR.glsl`))
      throw new Error(`Android phone package is missing upscaling shaders: ${file}`);
    if (apk) {
      run(join(tools, 'apksigner'), 'verify', file);
      const badging = run(join(tools, 'aapt'), 'dump', 'badging', file);
      if (
        !badging.includes(`versionName='${version}'`) ||
        !badging.includes('launchable-activity:')
      )
        throw new Error(`Unexpected Android phone version or launcher: ${file}`);
    } else if (!run('jarsigner', '-verify', file).includes('jar verified.')) {
      throw new Error(`Android phone bundle has no verified signature: ${file}`);
    }
  }
}

const names = new Set(),
  sums = [];

for (const file of files) {
  const name = androidRelease
    ? `YummyWatch-${version}-Android.${file.endsWith('.apk') ? 'apk' : 'aab'}`
    : `${platform}-${basename(file)}`;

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
