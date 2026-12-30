// Номер версии — один: package.json. node test/version.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const { version, scripts } = JSON.parse(read('../package.json'));
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(JSON.parse(read('../package-lock.json')).version, version, 'package-lock.json отстал от package.json');
assert.ok(!/const VERSION = '\d/.test(read('../src/main.js')), 'в main.js номер версии не пишется руками — его подставляет сборка');
assert.ok(scripts.build.includes('__APP_VERSION__'), 'сборка подставляет номер версии из package.json');
const readme = read('../../README.md');
const short = version.replace(/\.0$/, '');
assert.ok(readme.includes(`**${short} — `) || readme.includes(`**${version} — `), `в README нет записи об изменениях версии ${version}`);
assert.ok(!/версия \d+\.\d+\. /.test(readme.split('## Приложение для телефона')[1].split('\n**')[0]), 'в описании приложения номер версии не пишется руками');
console.log(`✓ версия ${version}: package.json, сборка и README согласованы`);
