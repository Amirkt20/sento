import { readConfig } from '../src/config.ts';
import { prepare } from '../src/prepare.ts';

await prepare(readConfig(), (line) => console.log(line));
console.log('Databases are up to date.');
