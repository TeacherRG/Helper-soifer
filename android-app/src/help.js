// Тексты помощи и «О программе» на трёх языках. Отдельно от i18n.js: это длинные абзацы, а не подписи.
export const HELP = {
  ru: {
    tabs: [
      ['🏠 Главная', [
        'Четыре плитки: «Мой рабочий день» — письмо, перерывы и зарядка; «Учёт работ» — все изделия и заказы; «Моя витрина» — портал изделий и заявки покупателей; «Инструменты» — проверка по фото, сетка, свет, QR, учёба и статистика. Нажатие на название в шапке из любого экрана возвращает сюда.',
      ]],
      ['☀️ День', [
        'Сверху — дата и еврейская дата; в канун Шабата и праздника — время зажигания свечей и до скольких работаем.',
        '«Моя работа»: «Начать мезузу» или «Начать тфилин» — выберите размер, номер присвоится сам, и письмо началось. Идёт таймер; «Пауза» останавливает его и напоминания, «Завершить» сохраняет время, заметку и фото. Этап работы сессия не меняет.', '«Здоровье»: когда следующий перерыв и какая тема упражнений. «Перерыв сейчас» — занятие на 3–5 минут, «20 секунд» — отдых для глаз. В перерывах только упражнения; советы о рабочем месте — ниже, в этой «Помощи».',
        'Перерывы считаются от начала письма и идут, только пока вы пишете (вернуть «по часам рабочего дня» — Настройки → «Рабочий день и перерывы»); перед первой сессией дня открывается чек-лист. «Закончил на сегодня» и «Сегодня не пишу» убирают напоминания до завтра.',
        '«Что требует внимания»: две-три работы — просроченные, с близким сроком, ждущие проверки, передачи или оплаты.',
        'Пишете дольше конца рабочего дня — приложение спросит «Вы ещё пишете?»: «Да» — время считается дальше, «Нет» — сессия остановится на конце дня. Нажатие на название в шапке из любого экрана возвращает на «Главную».',
      ]],
      ['✍️ Работы', [
        'Витрину изделий открывает плитка «Моя витрина» на «Главной»; на странице работы карточка «Портал изделий» публикует работу для покупателей (ключ софера — Настройки → «Портал изделий»), статус на портале меняется вместе с этапом, заявки видны на главном экране.', '«Начать мезузу» и «Начать тфилин» — новая работа в два касания; «Другая работа» — с размером, заказчиком и сроком.',
        'Кнопка этапа на карточке переводит работу дальше: начато → проверено → отдано → продано. Каждый шаг попадает в историю.',
        'На странице работы — фото (камера или галерея), паспорт (заказчик, магиа, цена, клаф, чернила, срок) и QR-код для наклейки.',
        '«Календарь»: что просрочено, сроки на 30 дней, что ждёт проверки и выдачи, сетка месяца с этапами.',
        'У Сефер Торы перед письмом приложение спросит номер амуда, у тфилина — часть (шель яд или одна из четырёх паршиот шель рош). В паспорте работы видно, какие амудим уже написаны.',
      ]],
      ['🧰 Инструменты', [
        '«Проверка по фото» сверяет готовую мезузу с тикуном прямо в телефоне. Сначала — один раз — 4 мезузы своего письма и выбор ктава (подробно — в разделе «Проверка по фото» ниже).',
        '«Сетка и линейка» — сетка в ширину буквы на снимке: измерить пробел и шиур букв. «Свет на столе» — хватает ли света для письма (по датчику телефона). «Светящийся экран» — посмотреть пергамент или тфилин на просвет.',
        '«Сканировать QR» открывает работу по наклейке на футляре.',
        '«Лист наклеек» печатает QR-наклейки для работ. «Форум: навигатор по буквам» — разборы сомнительных букв. Здесь же — «Учёба» и «Статистика».',
      ]],
      ['📖 Учёба', [
        'Каждый рабочий день — небольшой отрывок «Кесет а-Софер»: 77 дней на весь курс, у каждого с первого дня. Отметьте «Прочитано», когда закончите; после 77 дней — «Курс пройден» и «Начать заново».',
        '«Буква дня» — от алефа до тава за год: фото и объяснение с hebrewstam.blogspot.com.',
      ]],
      ['📊 Статистика', [
        'Сколько работ начато, проверено, отдано и продано за период; суммы по полю «Цена»; перерывы и учёба.',
        '«Период…» — любые даты с — по и быстрые 7 / 30 / 90 / 365 дней.',
      ]],
      ['⚙️ Настройки', [
        'Настройки разбиты на разделы: «Вид и язык» (в том числе крупный шрифт), «Рабочий день и перерывы», «Календарь и Шабат», «Программа здоровья», «Работы и заказчики», «Учёба», «Архив и данные». Под каждым разделом — коротко, что в нём сейчас выбрано.',
      ]],
    ],
    faq: [
      ['Не приходят напоминания', 'Проверьте, что уведомления для «Кабинета софера» разрешены. На Android 12+ включите «Будильники и напоминания» (кнопка появится на экране «День»). Если телефон «экономит батарею», добавьте приложение в исключения: Настройки телефона → Приложения → Кабинет софера → Батарея → Без ограничений.'],
      ['Где хранятся мои данные?', 'Только на этом телефоне (в веб-версии — в этом браузере). Ничего не отправляется в интернет. Поэтому раз в несколько недель сохраняйте архив.'],
      ['Как перенести всё на новый телефон?', 'Настройки → «Архив и данные» → «Сохранить архив»: получится ZIP-файл. Отправьте его себе (почта, WhatsApp, Google Drive), на новом телефоне установите приложение и нажмите «Восстановить из архива».'],
      ['Как обновить приложение?', 'Настройки → «О программе» → «Проверить обновления». Если есть новая версия — скачайте APK и установите поверх старой: данные сохранятся. Веб-версия обновляется сама.'],
      ['Как наклеить QR-код на работу?', 'Откройте работу → «QR-код» → «Сохранить картинку» и распечатайте. Для всех работ сразу: «Инструменты» → «Лист наклеек» (A4, 12 штук). В коде нет имён и цен.'],
      ['Почему в праздник нет перерывов?', 'В Шабат, праздники и 9 Ава напоминаний нет. В Израиле второй день праздника — рабочий: проверьте Настройки → «Календарь и Шабат» → «Праздники».'],
      ['Упражнение болит или неудобно', 'Пропустите его и выключите в Настройки → «Программа здоровья». Упражнения — профилактика, не лечение; при постоянной боли обратитесь к врачу.'],
      ['Чек-лист мешает', 'Его можно пропустить кнопкой «Пропустить» или выключить: Настройки → «Работы и заказчики» → «Чек-лист перед письмом». Пункты можно убирать и добавлять свои.'],
      ['Как работают напоминания о проверке мезуз?', 'Когда мезуза отдана заказчику, через 3,5 года от выдачи (или последней проверки) приходит напоминание — за неделю и в сам день. Каждый Элуль, 1-го и 15-го, приложение напоминает предложить проверку всем заказчикам мезуз и тфилин (обычай Хабада), а в календаре работ появляется список «Элуль». На странице работы: «Проверено у заказчика» и «Написать заказчику» — готовый текст для WhatsApp. Срок меняется в паспорте: для тфилин, общественных мезуз или «не напоминать».'],
    ],
    project: {
      intro: '«Кабинет софера» — часть проекта «Помощник софера»: набора бесплатных инструментов для соферов СТаМ. Всё работает на трёх языках — русском, иврите и английском.',
      parts: [
        ['✍️ Кабинет софера', 'это приложение: рабочие сессии, перерывы для здоровья, работы и заказы, проверка мезузы по фото, ежедневная учёба.'],
        ['🏷 Портал изделий', 'витрина готовых мезуз, тфилин и свитков с паспортом работы; покупатель оставляет заявку соферу напрямую.'],
        ['א Навигатор по буквам', 'поиск разборов сомнительных букв на форуме р. Моше Вайнера: буква, часть буквы, вид дефекта.'],
        ['🖥 Помощник софера на компьютере', 'проверка амуда и мезузы по фото, эталон тикуна, своя база почерка.'],
      ],
      authorTitle: 'Автор',
      author: [
        '«Кабинет софера» создал софер Реувен Гринберг — софер СТаМ с многолетним стажем.',
        'Сдал экзамены на софера и на магиа у рава Моше Вайнера. Учился в онлайн-махоне — ешиве «Вешинантам» (ושננתם), где также получил сертификаты софера и прошёл обучение магиа.',
        'Написал много мезуз и тфилин, писал свитки Торы, проверял и исправлял Торы — большой опыт во всех областях СТаМ. Приложение выросло из его ежедневной работы за столом софера.',
      ],
      link: 'Все страницы проекта',
      motto: 'Сделано софером для соферов.',
      contactTitle: 'Замечания и пожелания',
      contact: 'Если есть замечания, пожелания или нашли ошибку — пишите:',
    },
    about: {
      what: '«Кабинет софера» — помощник для соферов СТаМ: перерывы и упражнения для глаз, шеи, спины и рук; учёт работ с фото, сроками и QR-кодами; ежедневная учёба. Часть проекта «Помощник софера».',
      sources: [
        'Шрифт СТаМ в шапке — Stam Ashkenaz CLM (Йорам Гнат, проект Culmus, GPL-2 с исключением для шрифтов).',
        'Учёба — «Кесет а-Софер», план и тексты из проекта «Нифлаот».',
        '«Буква дня» — hebrewstam.blogspot.com, с разрешения автора.',
        'Упражнения составлены как профилактика при сидячей работе; иллюстрации — к каждой теме.',
        'Время зажигания свечей считается в приложении по формуле заката (точность около минуты).',
      ],
      privacy: 'Все данные — работы, фото, заметки, статистика — хранятся только на вашем телефоне. Приложение не собирает сведений о вас, нет рекламы и аналитики. В интернет оно обращается за учебными текстами, «Буквой дня» и проверкой обновлений, а также отправляет в общую базу почерков 4 снимка настроечных мезуз с выбранным ктавом — без имени и контактов.',
      disclaimer: 'Упражнения не заменяют врача. Памятки по галахе — напоминание, а не псак: следуйте указаниям своего раввина.',
    },
  },
  he: {
    tabs: [
      ['🏠 ראשי', [
        'ארבעה אריחים: ״יום העבודה שלי״ — כתיבה, הפסקות והתעמלות; ״מעקב עבודות״ — כל המוצרים וההזמנות; ״החנות שלי״ — פורטל המוצרים ופניות הקונים; ״כלים״ — בדיקה לפי תמונה, רשת, תאורה, QR, לימוד וסטטיסטיקה. לחיצה על השם בכותרת מכל מסך מחזירה לכאן.',
      ]],
      ['☀️ יום', [
        'למעלה — התאריך הלועזי והעברי; בערב שבת וחג — זמן הדלקת נרות ועד מתי עובדים.',
        '״העבודה שלי״: ״להתחיל מזוזה״ או ״להתחיל תפילין״ — בוחרים גודל, המספר ניתן לבד, והכתיבה התחילה. השעון רץ; ״הפסקה״ עוצרת אותו ואת התזכורות, ״לסיים״ שומר זמן, הערה ותמונה. שלב העבודה לא משתנה.', '״בריאות״: מתי ההפסקה הבאה ומה נושא התרגילים. ״הפסקה עכשיו״ — אימון של 3–5 דקות, ״20 שניות״ — מנוחה לעיניים. בהפסקות יש רק תרגילים; העצות על מקום העבודה — למטה, ב״עזרה״ הזאת.',
        'ההפסקות נספרות מתחילת הכתיבה ופועלות רק בזמן כתיבה (להחזיר ״לפי שעות יום העבודה״ — הגדרות → ״יום העבודה והפסקות״); לפני הכתיבה הראשונה ביום נפתחת הרשימה. ״סיימתי להיום״ ו״היום לא כותב״ מבטלים תזכורות עד מחר.',
        '״מה דורש טיפול״: שתיים־שלוש עבודות — שמועדן עבר או קרוב, וממתינות להגהה, למסירה או לתשלום.',
        'כותבים אחרי סוף יום העבודה — האפליקציה תשאל ״אתם עדיין כותבים?״: ״כן״ — הזמן ממשיך להיספר, ״לא״ — הכתיבה תיעצר בסוף היום. לחיצה על השם בכותרת מכל מסך מחזירה למסך ״ראשי״.',
      ]],
      ['✍️ עבודות', [
        'את חלון הראווה פותח האריח ״החנות שלי״ במסך ״ראשי״; בדף העבודה הכרטיס ״פורטל המוצרים״ מפרסם אותה לקונים (מפתח הסופר — הגדרות → ״פורטל המוצרים״), הסטטוס בפורטל משתנה עם שלב העבודה, והפניות נראות במסך הראשי.', '״להתחיל מזוזה״ ו״להתחיל תפילין״ — עבודה חדשה בשתי נגיעות; ״עבודה אחרת״ — עם גודל, לקוח ומועד.',
        'כפתור השלב בכרטיס מקדם את העבודה: התחיל ← הוגה ← נמסר ← נמכר. כל שלב נרשם בהיסטוריה.',
        'בדף העבודה — תמונות (מצלמה או גלריה), כרטיס עבודה (לקוח, מגיה, מחיר, קלף, דיו, מועד) וקוד QR למדבקה.',
        '״לוח שנה״: מה באיחור, מועדים ל־30 יום, מה ממתין להגהה ולמסירה, וטבלת החודש.',
        'בספר תורה האפליקציה שואלת לפני הכתיבה איזה עמוד, בתפילין — איזה חלק (של יד או אחת מארבע הפרשיות של ראש). בכרטיס העבודה רואים אילו עמודים כבר נכתבו.',
      ]],
      ['🧰 כלים', [
        '״בדיקה בתמונה״ משווה מזוזה גמורה לתיקון ישירות בטלפון. קודם — פעם אחת — 4 מזוזות בכתב ידכם ובחירת הכתב (בפירוט — בפרק ״בדיקה בתמונה״ למטה).',
        '״רשת וסרגל״ — רשת ברוחב אות על התמונה: למדוד רווח ושיעור אותיות. ״תאורה על השולחן״ — האם יש די אור לכתיבה (לפי חיישן הטלפון). ״מסך מאיר״ — להסתכל על הקלף או התפילין מול האור.',
        '״סריקת QR״ פותחת את העבודה לפי המדבקה על הנרתיק.',
        '״דף מדבקות״ מדפיס מדבקות QR לעבודות. ״פורום: מנווט האותיות״ — דיונים באותיות מסופקות. כאן גם ״לימוד״ ו״סטטיסטיקה״.',
      ]],
      ['📖 לימוד', [
        'בכל יום עבודה — קטע קצר מ״קסת הסופר״: 77 ימים לכל הקורס, לכל אחד מהיום הראשון. סמן ״נקרא״ בסיום; אחרי 77 ימים — ״הקורס הושלם״ ו״להתחיל מחדש״.',
        '״אות היום״ — מאל״ף ועד תי״ו בשנה: תמונה והסבר מ־hebrewstam.blogspot.com.',
      ]],
      ['📊 סטטיסטיקה', [
        'כמה עבודות התחילו, הוגהו, נמסרו ונמכרו בתקופה; סכומים לפי שדה ״מחיר״; הפסקות ולימוד.',
        '״תקופה…״ — כל טווח תאריכים וכפתורים מהירים 7 / 30 / 90 / 365 ימים.',
      ]],
      ['⚙️ הגדרות', [
        'ההגדרות מחולקות למדורים: ״תצוגה ושפה״ (כולל גופן גדול), ״יום עבודה והפסקות״, ״לוח ושבת״, ״תכנית הבריאות״, ״עבודות ולקוחות״, ״לימוד״, ״ארכיון ונתונים״. מתחת לכל מדור — בקצרה מה נבחר בו כעת.',
      ]],
    ],
    faq: [
      ['התזכורות לא מגיעות', 'ודא שההתראות של ״חדר הסופר״ מותרות. באנדרואיד 12 ומעלה הפעל ״שעונים מעוררים ותזכורות״ (הכפתור יופיע במסך הראשי). אם הטלפון ״חוסך סוללה״, הוסף את האפליקציה לחריגים: הגדרות הטלפון ← אפליקציות ← חדר הסופר ← סוללה ← ללא הגבלה.'],
      ['איפה נשמרים הנתונים שלי?', 'רק בטלפון הזה (בגרסת האינטרנט — בדפדפן הזה). שום דבר לא נשלח לאינטרנט. לכן שמור ארכיון פעם בכמה שבועות.'],
      ['איך מעבירים הכול לטלפון חדש?', 'הגדרות ← ״ארכיון ונתונים״ ← ״שמור ארכיון״: נוצר קובץ ZIP. שלח אותו לעצמך (מייל, וואטסאפ, Google Drive), התקן את האפליקציה בטלפון החדש ולחץ ״שחזור מארכיון״.'],
      ['איך מעדכנים את האפליקציה?', 'הגדרות ← ״אודות״ ← ״בדוק עדכונים״. אם יש גרסה חדשה — הורד את ה־APK והתקן מעל הישנה: הנתונים יישמרו. גרסת האינטרנט מתעדכנת לבד.'],
      ['איך מדביקים קוד QR על עבודה?', 'פתח את העבודה ← ״קוד QR״ ← ״שמור תמונה״ והדפס. לכל העבודות יחד: ״כלים״ ← ״דף מדבקות״ (A4, 12 מדבקות). בקוד אין שמות ומחירים.'],
      ['למה אין הפסקות בחג?', 'בשבת, בחגים ובתשעה באב אין תזכורות. בארץ ישראל יום טוב שני הוא יום עבודה: בדוק בהגדרות ← ״לוח ושבת״ ← ״חגים״.'],
      ['תרגיל כואב או לא נוח', 'דלג עליו וכבה אותו בהגדרות ← ״תכנית הבריאות״. התרגילים הם מניעה ולא טיפול; בכאב מתמשך פנה לרופא.'],
      ['הרשימה לפני הכתיבה מפריעה', 'אפשר לדלג בכפתור ״דלג״ או לכבות: הגדרות ← ״עבודות ולקוחות״ ← ״לפני הכתיבה״. אפשר להסיר סעיפים ולהוסיף משלך.'],
      ['איך פועלות התזכורות לבדיקת מזוזות?', 'כשמזוזה נמסרה ללקוח, אחרי 3.5 שנים מהמסירה (או מהבדיקה האחרונה) מגיעה תזכורת — שבוע לפני וביום עצמו. בכל אלול, בא׳ ובט״ו, האפליקציה מזכירה להציע בדיקה לכל לקוחות המזוזות והתפילין (מנהג חב״ד), ובלוח העבודות מופיעה רשימת ״אלול״. בדף העבודה: ״נבדק אצל הלקוח״ ו״כתוב ללקוח״ — טקסט מוכן לוואטסאפ. את המועד משנים בכרטיס העבודה: לתפילין, למזוזות ציבוריות או ״לא להזכיר״.'],
    ],
    project: {
      intro: '״חדר הסופר״ הוא חלק מהפרויקט ״עוזר הסופר״: אוסף כלים חינמיים לסופרי סת״ם. הכול עובד בשלוש שפות — רוסית, עברית ואנגלית.',
      parts: [
        ['✍️ חדר הסופר', 'האפליקציה הזאת: זמני כתיבה, הפסקות לבריאות, עבודות והזמנות, בדיקת מזוזה בתמונה, לימוד יומי.'],
        ['🏷 פורטל המוצרים', 'חלון ראווה של מזוזות, תפילין וספרים מוכנים עם כרטיס העבודה; הקונה פונה ישירות לסופר.'],
        ['א מורה דרך לאותיות', 'חיפוש שאלות בצורת האותיות בפורום של הרב משה וינר: אות, חלק האות, סוג הבעיה.'],
        ['🖥 עוזר הסופר במחשב', 'בדיקת עמוד ומזוזה בתמונה, תיקון לדוגמה, מאגר כתב אישי.'],
      ],
      authorTitle: 'המחבר',
      author: [
        'את ״חדר הסופר״ יצר הסופר ראובן גרינברג — סופר סת״ם בעל ותק של שנים רבות.',
        'עבר מבחני סופר ומגיה אצל הרב משה וינר. למד במכון־ישיבה המקוון ״ושננתם״, ושם גם קיבל תעודות סופר ולמד הגהה.',
        'כתב מזוזות ותפילין רבים, כתב ספרי תורה, בדק ותיקן ספרי תורה — ניסיון רב בכל תחומי הסת״ם. האפליקציה צמחה מתוך עבודתו היומיומית ליד שולחן הסופר.',
      ],
      link: 'כל דפי הפרויקט',
      motto: 'נעשה על ידי סופר — בשביל סופרים.',
      contactTitle: 'הערות ובקשות',
      contact: 'יש הערות, בקשות או מצאתם טעות — כתבו:',
    },
    about: {
      what: '״חדר הסופר״ — עוזר לסופרי סת״ם: הפסקות ותרגילים לעיניים, לצוואר, לגב ולידיים; מעקב עבודות עם תמונות, מועדים וקודי QR; לימוד יומי. חלק מפרויקט ״עוזר הסופר״.',
      sources: [
        'גופן הסת״ם בכותרת — Stam Ashkenaz CLM (יורם גנת, פרויקט Culmus, GPL-2 עם חריגה לגופנים).',
        'הלימוד — ״קסת הסופר״, התכנית והטקסטים מפרויקט ״נפלאות״.',
        '״אות היום״ — hebrewstam.blogspot.com, ברשות המחבר.',
        'התרגילים נבנו כמניעה לעבודה בישיבה; איורים לכל נושא.',
        'זמן הדלקת נרות מחושב באפליקציה לפי נוסחת השקיעה (דיוק של כדקה).',
      ],
      privacy: 'כל הנתונים — עבודות, תמונות, הערות, סטטיסטיקה — נשמרים רק בטלפון שלך. האפליקציה לא אוספת מידע עליך, אין פרסומות ואין אנליטיקה. היא פונה לאינטרנט בשביל טקסטי הלימוד, ״אות היום״ ובדיקת עדכונים, וגם שולחת למאגר הכתבים המשותף 4 תמונות של מזוזות ההתאמה עם הכתב שנבחר — בלי שם ופרטי קשר.',
      disclaimer: 'התרגילים אינם תחליף לרופא. התזכורות ההלכתיות הן תזכורת ולא פסק: נהג לפי הוראת רבך.',
    },
  },
  en: {
    tabs: [
      ['🏠 Home', [
        'Four tiles: “My working day” — writing, breaks and exercises; “Works register” — every item and order; “My storefront” — the items portal and buyer requests; “Tools” — photo check, grid, light, QR, study and stats. Tapping the title in the header from any screen brings you back here.',
      ]],
      ['☀️ Day', [
        'At the top — the date and Hebrew date; on Erev Shabbat and Yom Tov — candle-lighting time and when work ends.',
        '“My work”: “Start a mezuzah” or “Start tefillin” — pick a size, the number is assigned for you, and writing has begun. A timer runs; “Pause” stops it and the reminders, “Finish” saves the time, a note and a photo. A session never changes the stage.', '“Health”: when the next break is and its exercise topic. “Break now” is a 3–5 minute session, “20 seconds” rests the eyes. Breaks contain exercises only; workplace advice is below, in this Help.',
        'Breaks are counted from when you start writing and run only while you write (to return to “by working-day hours”: Settings → “Working day and breaks”); the checklist opens before the first session of the day. “Done for today” and “Not writing today” stop reminders until tomorrow.',
        '“Needs attention”: two or three works — overdue, due soon, or awaiting check, delivery or payment.',
        'Writing past the end of the work day — the app asks “Are you still writing?”: “Yes” keeps counting, “No” stops the session at the end of the day. Tapping the title in the header from any screen opens Home.',
      ]],
      ['✍️ Works', [
        'The showcase opens from the “My storefront” tile on Home; on a work page the “Items portal” card publishes it for buyers (sofer key: Settings → “Items portal”), the portal status follows the work stage, and requests show on the main screen.', '“Start a mezuzah” and “Start tefillin” add a work in two taps; “Other work” lets you set size, client and due date.',
        'The stage button on a card moves the work on: started → checked → handed over → sold. Every step goes into its history.',
        'The work page has photos (camera or gallery), a passport (client, checker, price, parchment, ink, due date) and a QR code to stick on.',
        '“Calendar”: what is overdue, due dates for 30 days, what waits for checking and handover, and the month grid.',
        'For a Sefer Torah the app asks the amud number before writing, for tefillin — the part (shel yad or one of the four parshiot of shel rosh). The work passport shows which amudim are written.',
      ]],
      ['🧰 Tools', [
        '“Photo check” compares a finished mezuzah with the tikkun right on the phone. First, once — 4 mezuzot in your own hand and your ktav (see “Photo check” below).',
        '“Grid & ruler” — a letter-wide grid over the photo: measure gaps and letter size. “Light on the desk” — is there enough light to write (phone sensor). “Light screen” — look at the parchment or tefillin against the light.',
        '“Scan QR” opens a work from the sticker on its case.',
        '“Label sheet” prints QR stickers for the works. “Forum: letter navigator” — rulings on questionable letters. “Study” and “Stats” are here too.',
      ]],
      ['📖 Study', [
        'Each work day — a short portion of Keset HaSofer: 77 days for the whole course, everyone from day one. Tap “Read” when done; after 77 days — “Course completed” and “Start again”.',
        '“Letter of the day” — alef to tav over a year: photo and explanation from hebrewstam.blogspot.com.',
      ]],
      ['📊 Stats', [
        'How many works were started, checked, handed over and sold in a period; sums from the “Price” field; breaks and study.',
        '“Period…” — any from–to dates and quick 7 / 30 / 90 / 365 days.',
      ]],
      ['⚙️ Settings', [
        'Settings are grouped into sections: “Look & language” (including large text), “Work day & breaks”, “Calendar & Shabbat”, “Health program”, “Works & clients”, “Study”, “Archive & data”. Under each section you see what is currently chosen.',
      ]],
    ],
    faq: [
      ['Reminders don’t arrive', 'Make sure notifications for Sofer’s Studio are allowed. On Android 12+ turn on “Alarms & reminders” (a button appears on the home screen). If the phone is “saving battery”, exempt the app: phone Settings → Apps → Sofer’s Studio → Battery → Unrestricted.'],
      ['Where is my data stored?', 'Only on this phone (in the web version — in this browser). Nothing is sent online. So save an archive every few weeks.'],
      ['How do I move everything to a new phone?', 'Settings → “Archive & data” → “Save archive”: you get a ZIP file. Send it to yourself (email, WhatsApp, Google Drive), install the app on the new phone and tap “Restore from archive”.'],
      ['How do I update the app?', 'Settings → “About” → “Check for updates”. If there is a new version, download the APK and install it over the old one: your data stays. The web version updates itself.'],
      ['How do I put a QR code on a work?', 'Open the work → “QR code” → “Save image” and print it. For all works at once: “Tools” → “Label sheet” (A4, 12 labels). The code holds no names or prices.'],
      ['Why are there no breaks on Yom Tov?', 'There are no reminders on Shabbat, Yom Tov and Tisha B’Av. In Israel the second day is a work day: check Settings → “Calendar & Shabbat” → “Holidays”.'],
      ['An exercise hurts or is awkward', 'Skip it and turn it off in Settings → “Health program”. The exercises are prevention, not treatment; for ongoing pain see a doctor.'],
      ['The checklist gets in the way', 'Tap “Skip” or turn it off: Settings → “Works & clients” → “Before writing”. You can remove items and add your own.'],
      ['How do mezuzah check reminders work?', 'Once a mezuzah is handed to a client, 3.5 years after handover (or the last check) you get a reminder — a week before and on the day. Every Elul, on the 1st and 15th, the app reminds you to offer a check to all mezuzah and tefillin clients (Chabad custom), and an “Elul” list appears in the works calendar. On the work page: “Checked at the client” and “Message the client” — ready text for WhatsApp. Change the interval in the passport: for tefillin, public mezuzot or “don’t remind”.'],
    ],
    project: {
      intro: 'Sofer’s Studio is part of the Sofer’s Helper project — a set of free tools for STaM scribes. Everything works in three languages: Russian, Hebrew and English.',
      parts: [
        ['✍️ Sofer’s Studio', 'this app: writing sessions, health breaks, works and orders, mezuzah photo check, daily study.'],
        ['🏷 Items portal', 'a showcase of finished mezuzot, tefillin and scrolls with a work certificate; buyers contact the sofer directly.'],
        ['א Letter navigator', 'search of rulings on questionable letters from Rabbi Moshe Weiner’s forum: letter, part of the letter, kind of defect.'],
        ['🖥 Sofer’s Helper for the computer', 'amud and mezuzah photo check, the tikkun reference, your own handwriting base.'],
      ],
      authorTitle: 'Author',
      author: [
        'Sofer’s Studio was created by Reuven Grinberg — a STaM sofer with many years of experience.',
        'He passed the sofer and magiah exams with Rabbi Moshe Weiner, and studied at Veshinantam (ושננתם), an online machon and yeshiva, where he also received sofer certificates and trained as a magiah.',
        'He has written many mezuzot and tefillin, written Sifrei Torah, and checked and repaired Torah scrolls — broad experience in every area of STaM. The app grew out of his daily work at the sofer’s desk.',
      ],
      link: 'All project pages',
      motto: 'Made by a sofer, for sofrim.',
      contactTitle: 'Comments and wishes',
      contact: 'Comments, wishes or found a mistake? Write to:',
    },
    about: {
      what: 'Sofer’s Studio is a helper for STaM scribes: breaks and exercises for the eyes, neck, back and hands; tracking works with photos, due dates and QR codes; daily study. Part of the Helper-soifer project.',
      sources: [
        'STaM font in the header — Stam Ashkenaz CLM (Yoram Gnat, Culmus project, GPL-2 with font exception).',
        'Study — Keset HaSofer, plan and texts from the Niflaot project.',
        '“Letter of the day” — hebrewstam.blogspot.com, with the author’s permission.',
        'The exercises are designed as prevention for desk work; illustrated for each topic.',
        'Candle-lighting time is computed in the app from a sunset formula (accurate to about a minute).',
      ],
      privacy: 'All data — works, photos, notes, statistics — stays only on your phone. The app collects no information about you, has no ads and no analytics. It goes online for study texts, the letter of the day and the update check, and sends the 4 setup mezuzah photos with the chosen ktav to the shared handwriting database — no name or contacts.',
      disclaimer: 'The exercises don’t replace a doctor. The halachic reminders are reminders, not rulings: follow your rabbi.',
    },
  },
};
