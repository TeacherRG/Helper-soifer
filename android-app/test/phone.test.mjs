// Проверка по фото так, как она идёт в телефоне: Python в WebAssembly (Pyodide) с файлами из www/check/
// (сначала npm run build:check). Сверяет настоящую мезузу и дообучение на большой «ד».
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPyodide } from 'pyodide';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = path.join(APP, 'www', 'check');
assert.ok(fs.existsSync(path.join(CHECK, 'manifest.json')), 'нет www/check — сначала npm run build:check');
const man = JSON.parse(fs.readFileSync(path.join(CHECK, 'manifest.json'), 'utf8'));
for (const f of man.files) assert.ok(fs.existsSync(path.join(CHECK, f)), `нет файла ${f}`);

const py = await loadPyodide({ indexURL: path.join(CHECK, 'pyodide') + path.sep });
await py.loadPackage(man.packages, { messageCallback: () => {} });
for (const d of ['/app', '/learned']) py.FS.mkdirTree(d);
for (const f of man.py) py.FS.writeFile(`/app/${f}`, fs.readFileSync(path.join(CHECK, 'py', f)));
for (const f of ['reference.json', 'ktav.npz']) py.FS.writeFile(`/app/${f}`, fs.readFileSync(path.join(CHECK, f)));
py.runPython("import sys; sys.path.insert(0, '/app')");
const api = py.pyimport('phone');
const init = (learned = []) => JSON.parse(api.init('/app/reference.json', '/app/ktav.npz', py.toPy(learned)));

const cov = init();
assert.equal(cov.coverage.length, 27);
assert.ok(cov.total > 3000 && cov.target === 30);

const photo = new Uint8Array(fs.readFileSync(path.join(APP, '..', 'tests', 'data', 'mezuzah_photo.jpg')));
const check = () => JSON.parse(api.check(py.toPy(photo), ''));
const r = check();
assert.equal(r.kind, 'mezuzah');
assert.equal(r.lines, 22);
assert.equal(r.letters, 713);
assert.ok(r.ok >= 707, `подтверждено ${r.ok}`);
assert.ok(r.found.every((f) => f.code && f.level));
assert.ok(r.found.filter((f) => f.level === 'hard').length <= 2);
assert.ok(r.marks.length >= 700 && r.marks.every((m) => m[0] < m[2] && m[1] < m[3] && m[2] <= r.w + 1 && m[3] <= r.h + 1));
const jpeg = api.image().toJs();
assert.ok(jpeg[0] === 0xff && jpeg[1] === 0xd8, 'размеченный снимок — не JPEG');

// большая ד в «אחד»: программа сомневается -> софер подтверждает -> при следующей проверке узнаёт сама
const dalet = r.doubtful.find((d) => d.word === 'אחד' && d.letter === 'ד' && d.large);
assert.ok(dalet, 'большой ד нет среди сомнительных');
assert.equal(api.glyph(dalet.i).toJs()[1], 0x50, 'образец — не PNG');
const learned = JSON.parse(api.learn(JSON.stringify([dalet.i]), 'T'));
assert.equal(learned.added, 1);
assert.equal(learned.files[0].letter, 'ד');
const png = py.FS.readFile(learned.files[0].path);
const again = check();
assert.ok(!again.doubtful.some((d) => d.word === 'אחד'), 'после подтверждения ד всё ещё сомнительная');
assert.equal(again.ok, r.ok + 1);
// после перезапуска приложения образец приходит из памяти телефона
assert.equal(init([['ד', png]]).total, cov.total + 1);
assert.ok(!check().doubtful.some((d) => d.word === 'אחד'));
// без него — снова сомнительная
assert.equal(init().total, cov.total);
assert.ok(check().doubtful.some((d) => d.word === 'אחד'));
console.log(`phone: мезуза в Pyodide — ${r.ok} из ${r.letters}, дообучение на большой ד — OK`);
