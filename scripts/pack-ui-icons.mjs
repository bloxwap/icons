import {existsSync, mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {dirname, join, resolve} from 'node:path';
mkdirSync('artifacts', {recursive: true});
const bundledNpm = join(dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm');
const npmBin = existsSync(bundledNpm) ? bundledNpm : 'npm';
execFileSync(npmBin, ['pack', './packages/icons', '--ignore-scripts', '--pack-destination', resolve('artifacts')], {stdio: 'inherit'});
