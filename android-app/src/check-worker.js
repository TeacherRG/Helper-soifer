// Фоновый исполнитель проверки по фото: Python (Pyodide) с кодом проверки из check/py/.
// Работает отдельно от экрана — приложение не «замирает», пока идёт разбор снимка.
// Сообщения: {id, op: 'init'|'check'|'sheets'|'learn'|'coverage'|'setupFit', ...} -> {id, ok, ...} и {stage} по ходу загрузки.
import { loadPyodide } from './pyodide/pyodide.mjs';

let py = null;
let api = null;
const bytes = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

async function boot() {
  const man = await (await fetch('manifest.json')).json();
  postMessage({ stage: 'python' });
  py = await loadPyodide({ indexURL: new URL('pyodide/', self.location.href).href });
  postMessage({ stage: 'packages' });
  await py.loadPackage(man.packages, { messageCallback: () => {} });
  postMessage({ stage: 'data' });
  for (const d of ['/app', '/learned']) py.FS.mkdirTree(d);
  for (const f of man.py) py.FS.writeFile(`/app/${f}`, await bytes(`py/${f}`));
  py.FS.writeFile('/app/reference.json', await bytes('reference.json'));
  py.FS.writeFile('/app/ktav.npz', await bytes('ktav.npz'));
  py.runPython("import sys; sys.path.insert(0, '/app')");
  api = py.pyimport('phone');
}

const OPS = {
  async init({ learned }) {
    if (!api) await boot();
    return JSON.parse(api.init('/app/reference.json', '/app/ktav.npz', py.toPy(learned.map((s) => [s.letter, s.png, !!s.large]))));
  },
  coverage: () => JSON.parse(api.coverage()),
  setupFit: () => JSON.parse(api.setup_fit()),
  check({ data, what }) {
    const res = JSON.parse(api.check(py.toPy(data), what || ''));
    const copy = (proxy) => {
      const out = proxy.toJs().slice();
      proxy.destroy?.();
      return out;
    };
    res.image = copy(api.image());
    for (const d of res.doubtful) d.png = copy(api.glyph(d.i));
    return res;
  },
  // полный отчёт: лист вырезок на каждую букву алфавита
  sheets() {
    const res = JSON.parse(api.sheets());
    for (const l of res.letters) {
      const proxy = api.sheet(l.letter);
      l.jpg = proxy.toJs().slice();
      proxy.destroy?.();
    }
    return res;
  },
  learn({ which, tag }) {
    const r = JSON.parse(api.learn(typeof which === 'string' ? which : JSON.stringify(which), tag));
    r.files = r.files.map((f) => ({ letter: f.letter, large: !!f.large, png: py.FS.readFile(f.path) }));
    return { ...r, ...JSON.parse(api.coverage()) };
  },
};

self.onmessage = async ({ data }) => {
  const { id, op } = data;
  try {
    postMessage({ id, ok: true, result: await OPS[op](data) });
  } catch (e) {
    postMessage({ id, ok: false, error: String(e?.message ?? e).split('\n').filter(Boolean).pop() });
  }
};
