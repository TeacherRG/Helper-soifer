// Собирает www/check/ — всё, что нужно приложению для проверки по фото без интернета и без компьютера:
//   pyodide/   Python для WebAssembly (из пакета npm) + numpy и OpenCV (скачиваются, сверяются по sha256)
//   py/        код проверки — те же файлы, что работают на компьютере, и связка py/phone.py
//   reference.json, ktav.npz   эталон и база почерка (ktav.npz собирает tools/build_ktav.py из my_ktav/)
//   worker.js  фоновый исполнитель
// Запуск: npm run build:check  (нужны python3 с numpy и opencv — только чтобы собрать ktav.npz).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(APP, '..');
const OUT = path.join(APP, 'www', 'check');
const PYO = path.join(APP, 'node_modules', 'pyodide');
const PACKAGES = ['numpy', 'opencv-python'];
const CORE = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];
const PY = ['ktav_core.py', 'build_ktav_db.py', 'check_photo.py', 'reference.py'];

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const version = JSON.parse(fs.readFileSync(path.join(PYO, 'package.json'), 'utf8')).version;
const lock = JSON.parse(fs.readFileSync(path.join(PYO, 'pyodide-lock.json'), 'utf8'));

fs.mkdirSync(path.join(OUT, 'pyodide'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'py'), { recursive: true });
for (const f of CORE) fs.copyFileSync(path.join(PYO, f), path.join(OUT, 'pyodide', f));

async function download(url, to) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  fs.writeFileSync(to, Buffer.from(await r.arrayBuffer()));
}
const need = PACKAGES.map((p) => lock.packages[p]).filter((p) => {
  const f = path.join(OUT, 'pyodide', p.file_name);
  return !(fs.existsSync(f) && sha256(f) === p.sha256);
});
for (const p of need) {
  const to = path.join(OUT, 'pyodide', p.file_name);
  try {
    await download(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${p.file_name}`, to);
  } catch (e) {
    console.log(`${p.file_name}: с CDN не скачалось (${e.message}) — беру из выпуска Pyodide на GitHub`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pyodide-'));
    const tar = path.join(tmp, 'pyodide.tar.bz2');
    execFileSync('curl', ['-fsSL', '-o', tar, `https://github.com/pyodide/pyodide/releases/download/${version}/pyodide-${version}.tar.bz2`], { stdio: 'inherit' });
    execFileSync('tar', ['-xjf', tar, '-C', tmp, ...need.map((x) => `pyodide/${x.file_name}`)], { stdio: 'inherit' });
    for (const x of need) fs.copyFileSync(path.join(tmp, 'pyodide', x.file_name), path.join(OUT, 'pyodide', x.file_name));
    fs.rmSync(tmp, { recursive: true, force: true });
    break;
  }
}
for (const p of PACKAGES.map((x) => lock.packages[x])) {
  if (sha256(path.join(OUT, 'pyodide', p.file_name)) !== p.sha256) throw new Error(`${p.file_name}: не та контрольная сумма`);
}

for (const f of PY) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, 'py', f));
fs.copyFileSync(path.join(APP, 'py', 'phone.py'), path.join(OUT, 'py', 'phone.py'));
fs.copyFileSync(path.join(ROOT, 'reference.json'), path.join(OUT, 'reference.json'));
fs.copyFileSync(path.join(APP, 'src', 'check-worker.js'), path.join(OUT, 'worker.js'));
execFileSync(process.env.PYTHON || 'python3', [path.join(APP, 'tools', 'build_ktav.py')], { stdio: 'inherit' });

const files = [...CORE, ...PACKAGES.map((p) => lock.packages[p].file_name)].map((f) => `pyodide/${f}`)
  .concat([...PY, 'phone.py'].map((f) => `py/${f}`), ['reference.json', 'ktav.npz', 'worker.js']);
const size = files.reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ pyodide: version, packages: PACKAGES, py: [...PY, 'phone.py'], files, size }));
console.log(`www/check: ${files.length} файлов, ${(size / 1048576).toFixed(1)} МБ`);
