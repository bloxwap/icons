import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validateRelease} from '../scripts/release-ui-icons.mjs';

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
  const dir = mkdtempSync(join(tmpdir(), 'icons-release-'));
  const output = join(dir, 'github-output');
  const env = {...process.env, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'icons-v0.1.2'};
  try {
    const withoutOutput = spawnSync(process.execPath, ['scripts/release-ui-icons.mjs'], {encoding: 'utf8', env});
    assert.equal(withoutOutput.status, 0, withoutOutput.stderr);
    assert.match(withoutOutput.stdout, /"dist_tag":"latest"/);

    const withOutput = spawnSync(process.execPath, ['scripts/release-ui-icons.mjs'], {encoding: 'utf8', env: {...env, GITHUB_OUTPUT: output}});
    assert.equal(withOutput.status, 0, withOutput.stderr);
    const written = readFileSync(output, 'utf8');
    assert.match(written, /^version=0\.1\.2$/m);
    assert.match(written, /^dist_tag=latest$/m);
    assert.match(written, /^archive=\.\/artifacts\/bloxwap-icons-0\.1\.2\.tgz$/m);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('invalid versions cannot become release filenames or workflow outputs', () => {
  for (const version of ['01.1.0', '0.1.1-01', '0.1.1+build', '../other', '0.1.1\n', '0.1.1\ndist_tag=latest']) {
    assert.throws(() => validateRelease({...pkg, version}, 'tag', `icons-v${version}`));
  }
});
