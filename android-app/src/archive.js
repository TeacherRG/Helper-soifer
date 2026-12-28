// «Архив с фото»: один ZIP-файл со всеми данными и фотографиями работ.
// Телефон: файл пишется во временную папку и отдаётся в меню «Поделиться» (Google Диск, WhatsApp, почта, Файлы).
// Браузер: «Поделиться», если браузер умеет делиться файлами, иначе обычное скачивание.
// Внутри: data.json (та же копия, что текстовая), photos.json (подписи, категории, даты), photos/<id>.jpg.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { native } from './notify.js';
import { allPhotos, replaceAllPhotos } from './photos.js';
import { exportText, importText } from './store.js';

const FORMAT = 'sofer-day-archive';
export const shareFile = (bytes, name, title, type) => shareArchive(bytes, name, title, type);

export async function buildArchive(state) {
  const photos = await allPhotos().catch(() => []);
  const meta = photos.map(({ blob, ...m }) => m);
  const files = {
    'data.json': strToU8(exportText(state)),
    'photos.json': strToU8(JSON.stringify({ format: FORMAT, v: 1, created: Date.now(), photos: meta })),
    'README.txt': strToU8('Архив приложения «Кабинет софера». Восстановление: Настройки → «Восстановить из архива».\nphotos/ — фотографии работ (JPEG).\n'),
  };
  for (const p of photos) files[`photos/${p.id}.jpg`] = [new Uint8Array(await p.blob.arrayBuffer()), { level: 0 }]; // JPEG уже сжат
  return { bytes: zipSync(files, { level: 6 }), photos: photos.length };
}

export const archiveName = (iso) => `sofer-day-${iso}.zip`;

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** отдать файл: true — передан (сохранён/отправлен), false — пользователь отменил */
export async function shareArchive(bytes, name, title, type = 'application/zip') {
  if (native) {
    const path = name;
    const CH = 3 * 1024 * 1024; // кратно 3 — куски base64 склеиваются без разрывов
    for (let i = 0; i < bytes.length || i === 0; i += CH) {
      const data = b64(bytes.subarray(i, i + CH));
      if (i === 0) await Filesystem.writeFile({ path, data, directory: Directory.Cache });
      else await Filesystem.appendFile({ path, data, directory: Directory.Cache });
    }
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
    try {
      await Share.share({ title, files: [uri], dialogTitle: title });
      return true;
    } catch (e) {
      if (/cancel/i.test(String(e?.message ?? e))) return false;
      throw e;
    }
  }
  const file = new File([bytes], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (e) {
      if (e?.name === 'AbortError') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

/** прочитать архив; бросает 'bad-archive', если это не наш файл */
export async function readArchive(file) {
  let z;
  try {
    z = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error('bad-archive');
  }
  if (!z['data.json']) throw new Error('bad-archive');
  let state, meta;
  try {
    state = importText(strFromU8(z['data.json']));
    meta = z['photos.json'] ? JSON.parse(strFromU8(z['photos.json'])) : { photos: [] };
  } catch {
    throw new Error('bad-archive');
  }
  const photos = (meta.photos ?? [])
    .filter((m) => m?.id && z[`photos/${m.id}.jpg`])
    .map((m) => ({ ...m, blob: new Blob([z[`photos/${m.id}.jpg`]], { type: 'image/jpeg' }) }));
  return { state, photos, created: meta.created ?? null };
}

export async function applyArchivePhotos(photos) {
  await replaceAllPhotos(photos);
}
