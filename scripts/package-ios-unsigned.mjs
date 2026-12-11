import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const archive = resolve(process.argv[2] || 'src-tauri/gen/apple/build/yummywatch_iOS.xcarchive');
const applications = join(archive, 'Products', 'Applications');
const [app, ...others] = (await readdir(applications)).filter(name => name.endsWith('.app'));
if (!app || others.length) throw new Error(`Expected one app in ${archive}`);

const source = join(applications, app);
const plist = join(source, 'Info.plist');
const value = key =>
  execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', plist], {
    encoding: 'utf8',
  }).trim();
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
if (value('CFBundleShortVersionString') !== version || value('DTPlatformName') !== 'iphoneos')
  throw new Error(`Expected an iOS device archive of YummyWatch ${version}`);

const work = await mkdtemp(join(tmpdir(), 'yummywatch-unsigned-ios-'));
const output = resolve('release-assets', `YummyWatch-${version}-iOS-unsigned.ipa`);
try {
  const payload = join(work, 'Payload');
  const copy = join(payload, app);
  const bundle = join(work, 'unsigned.ipa');
  await mkdir(payload);
  execFileSync('ditto', [source, copy]);
  const signature = spawnSync('codesign', ['--display', copy], { stdio: 'ignore' });
  if (signature.error) throw signature.error;
  if (signature.status === 0) execFileSync('codesign', ['--remove-signature', copy]);
  await rm(join(copy, '_CodeSignature'), { recursive: true, force: true });
  await rm(join(copy, 'embedded.mobileprovision'), { force: true });
  execFileSync('ditto', ['-c', '-k', '--norsrc', '--keepParent', payload, bundle]);
  await mkdir(resolve('release-assets'), { recursive: true });
  await rename(bundle, output);
  console.log(output);
} finally {
  await rm(work, { recursive: true, force: true });
}
