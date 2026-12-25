import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateRelease} from '../scripts/release-ui-icons.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const pkg = {name: '@bloxwap/icons', version: '0.1.1'};
test('a matching stable release tag publishes the versioned archive to latest', () => {
  assert.deepEqual(validateRelease(pkg, 'tag', 'icons-v0.1.1'), {
    version: '0.1.1', dist_tag: 'latest', archive: './artifacts/bloxwap-icons-0.1.1.tgz',
  });
});
test('prereleases use next without advancing latest', () => {
  assert.equal(validateRelease({...pkg, version: '0.2.0-rc.1'}, 'tag', 'icons-v0.2.0-rc.1').dist_tag, 'next');
});
test('branches, mismatched tags, other packages, and private packages cannot publish', () => {
  for (const [candidate, type, ref] of [
    [pkg, 'branch', 'icons-v0.1.1'], [pkg, 'tag', 'icons-v0.1.0'], [pkg, 'tag', 'v0.1.1'],
    [{...pkg, name: 'icons-v2'}, 'tag', 'icons-v0.1.1'], [{...pkg, private: true}, 'tag', 'icons-v0.1.1'],
  ]) assert.throws(() => validateRelease(candidate, type, ref));
});
test('the CLI validates the tag and writes GitHub outputs when configured', () => {
  const {version: currentVersion} = JSON.parse(readFileSync(join(repoRoot, 'packages/icons/package.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'icons-release-'));
  const output = join(dir, 'github-output');
  const {GITHUB_OUTPUT: _ignored, ...baseEnv} = process.env;
  const env = {...baseEnv, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: `icons-v${currentVersion}`};
  try {
    const withoutOutput = spawnSync(process.execPath, ['scripts/release-ui-icons.mjs'], {cwd: repoRoot, encoding: 'utf8', env});
    assert.equal(withoutOutput.status, 0, withoutOutput.stderr);
    assert.match(withoutOutput.stdout, /"dist_tag":"latest"/);

    const withOutput = spawnSync(process.execPath, ['scripts/release-ui-icons.mjs'], {cwd: repoRoot, encoding: 'utf8', env: {...env, GITHUB_OUTPUT: output}});
    assert.equal(withOutput.status, 0, withOutput.stderr);
    const written = readFileSync(output, 'utf8');
    assert.equal(written.includes(`version=${currentVersion}\n`), true);
    assert.match(written, /^dist_tag=latest$/m);
    assert.equal(written.includes(`archive=./artifacts/bloxwap-icons-${currentVersion}.tgz\n`), true);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('invalid versions cannot become release filenames or workflow outputs', () => {
  for (const version of ['01.1.0', '0.1.1-01', '0.1.1+build', '../other', '0.1.1\n', '0.1.1\ndist_tag=latest']) {
    assert.throws(() => validateRelease({...pkg, version}, 'tag', `icons-v${version}`));
  }
  // Valid prerelease identifiers with alphanumeric leading zeros or hyphens remain accepted
  assert.equal(validateRelease({...pkg, version: '1.0.0-01a'}, 'tag', 'icons-v1.0.0-01a').dist_tag, 'next');
  assert.equal(validateRelease({...pkg, version: '1.0.0-0'}, 'tag', 'icons-v1.0.0-0').dist_tag, 'next');
  assert.equal(validateRelease({...pkg, version: '1.0.0--'}, 'tag', 'icons-v1.0.0--').dist_tag, 'next');
});

function measureCpuMs(fn) {
  const start = process.cpuUsage();
  fn();
  const usage = process.cpuUsage(start);
  return (usage.user + usage.system) / 1000;
}

test('validateRelease rejects null/non-object pkg cleanly and resists ReDoS on long prerelease strings', () => {
  for (const badPkg of [null, undefined, 'not-an-object']) {
    assert.throws(
      () => validateRelease(badPkg, 'tag', 'icons-v1.0.0'),
      err => !(err instanceof TypeError) && /@bloxwap\/icons/.test(err.message),
    );
  }
  for (const ch of ['a', '1']) {
    const version = `1.0.0-${ch.repeat(10000)}!`;
    const cpuMs = measureCpuMs(() => {
      assert.throws(() => validateRelease({...pkg, version}, 'tag', `icons-v${version}`), /semantic version/);
    });
    assert(cpuMs < 500, `validateRelease used too much CPU (${cpuMs.toFixed(1)}ms) on repeated '${ch}'`);
  }
  // Also test just under MAX_VERSION_LENGTH to ensure the regex itself is linear-time
  const nearCap = `1.0.0-${'a'.repeat(240)}!`;
  const nearCpuMs = measureCpuMs(() => {
    assert.throws(() => validateRelease({...pkg, version: nearCap}, 'tag', `icons-v${nearCap}`), /semantic version/);
  });
  assert(nearCpuMs < 500, `validateRelease used too much CPU (${nearCpuMs.toFixed(1)}ms) near MAX_VERSION_LENGTH`);
});
