// Закат и зажигание свечей по городу (алгоритм NOAA, точность ±1–2 мин). Без сети и без библиотек.
// Отступ зажигания — по обычаю города: Иерусалим 40 мин, Хайфа 30, остальные 18 (Петах-Тиква 22).
export const CITIES = [
  // Израиль
  { id: 'jerusalem', il: true, lat: 31.778, lon: 35.235, off: 40, ru: 'Иерусалим', he: 'ירושלים', en: 'Jerusalem' },
  { id: 'bneibrak', il: true, lat: 32.083, lon: 34.833, off: 18, ru: 'Бней-Брак', he: 'בני ברק', en: 'Bnei Brak' },
  { id: 'telaviv', il: true, lat: 32.085, lon: 34.781, off: 18, ru: 'Тель-Авив', he: 'תל אביב', en: 'Tel Aviv' },
  { id: 'haifa', il: true, lat: 32.794, lon: 34.99, off: 30, ru: 'Хайфа', he: 'חיפה', en: 'Haifa' },
  { id: 'petahtikva', il: true, lat: 32.087, lon: 34.887, off: 22, ru: 'Петах-Тиква', he: 'פתח תקווה', en: 'Petah Tikva' },
  { id: 'beitshemesh', il: true, lat: 31.747, lon: 34.988, off: 30, ru: 'Бейт-Шемеш', he: 'בית שמש', en: 'Beit Shemesh' },
  { id: 'modiinilit', il: true, lat: 31.932, lon: 35.043, off: 20, ru: 'Модиин-Илит', he: 'מודיעין עילית', en: 'Modiin Illit' },
  { id: 'beitarilit', il: true, lat: 31.697, lon: 35.115, off: 40, ru: 'Бейтар-Илит', he: 'ביתר עילית', en: 'Beitar Illit' },
  { id: 'elad', il: true, lat: 32.052, lon: 34.951, off: 20, ru: 'Эльад', he: 'אלעד', en: 'Elad' },
  { id: 'ashdod', il: true, lat: 31.804, lon: 34.655, off: 20, ru: 'Ашдод', he: 'אשדוד', en: 'Ashdod' },
  { id: 'netanya', il: true, lat: 32.329, lon: 34.857, off: 20, ru: 'Нетания', he: 'נתניה', en: 'Netanya' },
  { id: 'rishon', il: true, lat: 31.973, lon: 34.789, off: 20, ru: 'Ришон-ле-Цион', he: 'ראשון לציון', en: 'Rishon LeZion' },
  { id: 'rehovot', il: true, lat: 31.894, lon: 34.812, off: 20, ru: 'Реховот', he: 'רחובות', en: 'Rehovot' },
  { id: 'beersheva', il: true, lat: 31.252, lon: 34.791, off: 20, ru: 'Беэр-Шева', he: 'באר שבע', en: 'Beersheba' },
  { id: 'tzfat', il: true, lat: 32.965, lon: 35.496, off: 30, ru: 'Цфат', he: 'צפת', en: 'Safed' },
  { id: 'tiberias', il: true, lat: 32.795, lon: 35.531, off: 20, ru: 'Тверия', he: 'טבריה', en: 'Tiberias' },
  { id: 'kiryatgat', il: true, lat: 31.61, lon: 34.764, off: 20, ru: 'Кирьят-Гат', he: 'קריית גת', en: 'Kiryat Gat' },
  { id: 'nazarethilit', il: true, lat: 32.7, lon: 35.32, off: 20, ru: 'Ноф-а-Галиль', he: 'נוף הגליל', en: 'Nof HaGalil' },
  // за границей
  { id: 'moscow', lat: 55.756, lon: 37.617, off: 18, ru: 'Москва', he: 'מוסקבה', en: 'Moscow' },
  { id: 'spb', lat: 59.939, lon: 30.316, off: 18, ru: 'Санкт-Петербург', he: 'סנקט פטרבורג', en: 'St Petersburg' },
  { id: 'kyiv', lat: 50.45, lon: 30.523, off: 18, ru: 'Киев', he: 'קייב', en: 'Kyiv' },
  { id: 'dnipro', lat: 48.465, lon: 35.046, off: 18, ru: 'Днепр', he: 'דניפרו', en: 'Dnipro' },
  { id: 'minsk', lat: 53.9, lon: 27.567, off: 18, ru: 'Минск', he: 'מינסק', en: 'Minsk' },
  { id: 'berlin', lat: 52.52, lon: 13.405, off: 18, ru: 'Берлин', he: 'ברלין', en: 'Berlin' },
  { id: 'antwerp', lat: 51.219, lon: 4.402, off: 18, ru: 'Антверпен', he: 'אנטוורפן', en: 'Antwerp' },
  { id: 'london', lat: 51.507, lon: -0.128, off: 18, ru: 'Лондон', he: 'לונדון', en: 'London' },
  { id: 'paris', lat: 48.857, lon: 2.352, off: 18, ru: 'Париж', he: 'פריז', en: 'Paris' },
  { id: 'vienna', lat: 48.208, lon: 16.373, off: 18, ru: 'Вена', he: 'וינה', en: 'Vienna' },
  { id: 'newyork', lat: 40.678, lon: -73.944, off: 18, ru: 'Нью-Йорк (Бруклин)', he: 'ניו יורק (ברוקלין)', en: 'New York (Brooklyn)' },
  { id: 'lakewood', lat: 40.096, lon: -74.217, off: 18, ru: 'Лейквуд', he: 'לייקווד', en: 'Lakewood' },
  { id: 'montreal', lat: 45.502, lon: -73.567, off: 18, ru: 'Монреаль', he: 'מונטריאול', en: 'Montreal' },
  { id: 'toronto', lat: 43.653, lon: -79.383, off: 18, ru: 'Торонто', he: 'טורונטו', en: 'Toronto' },
];
export const cityById = (id) => CITIES.find((c) => c.id === id) ?? null;

const rad = Math.PI / 180;
/** момент заката (мс, UTC) для даты iso; null — полярный день/ночь */
export function sunset(iso, lat, lon) {
  const [y, m, d] = iso.split('-').map(Number);
  const jd = Date.UTC(y, m - 1, d, 12) / 86400000 + 2440587.5;
  let t = (jd - 2451545) / 36525;
  let minutes = 720 - 4 * lon; // первое приближение — полдень
  for (let k = 0; k < 2; k++) {
    const jc = t + (minutes - 720) / 1440 / 36525;
    const L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
    const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
    const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
    const C = Math.sin(M * rad) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * jc) + Math.sin(3 * M * rad) * 0.000289;
    const omega = 125.04 - 1934.136 * jc;
    const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * rad);
    const eps0 = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
    const eps = eps0 + 0.00256 * Math.cos(omega * rad);
    const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad));
    const yv = Math.tan((eps / 2) * rad) ** 2;
    const eqTime = 4 / rad * (yv * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad) + 4 * e * yv * Math.sin(M * rad) * Math.cos(2 * L0 * rad) - 0.5 * yv * yv * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad));
    const cosH = (Math.cos(90.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
    if (cosH < -1 || cosH > 1) return null;
    const H = Math.acos(cosH) / rad;
    minutes = 720 - 4 * (lon - H) - eqTime;
  }
  return Date.UTC(y, m - 1, d) + Math.round(minutes * 60000);
}
/** зажигание свечей (мс) в городе для даты iso */
export function candles(iso, city) {
  const c = typeof city === 'string' ? cityById(city) : city;
  if (!c) return null;
  const s = sunset(iso, c.lat, c.lon);
  return s === null ? null : s - c.off * 60000;
}
