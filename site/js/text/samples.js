// One plain sentence for each language that Supertonic 3, Kokoro and PocketTTS speak, for the speak check and
// Listen; and the texts to read aloud when a person records their voice.
/** @type {Record<string, string>} */
export const SAMPLES = {
  en: "The lighthouse keeper climbed the narrow stairs each evening and lit the great lamp.",
  fr: "Chaque soir, le gardien du phare montait l'étroit escalier et allumait la grande lampe.",
  de: "Jeden Abend stieg der Leuchtturmwärter die schmale Treppe hinauf und zündete die große Lampe an.",
  es: "Cada tarde, el farero subía por la estrecha escalera y encendía la gran lámpara del faro.",
  it: "Ogni sera il guardiano del faro saliva la stretta scala e accendeva la grande lampada.",
  pt: "Todas as tardes, o faroleiro subia a escada estreita e acendia a grande lâmpada do farol.",
  nl: "Elke avond klom de vuurtorenwachter de smalle trap op en stak de grote lamp aan.",
  pl: "Każdego wieczoru latarnik wchodził po wąskich schodach i zapalał wielką lampę latarni.",
  cs: "Každý večer vystoupal strážce majáku po úzkých schodech a rozsvítil velkou lampu.",
  sk: "Každý večer vystúpil strážca majáka po úzkych schodoch a zapálil veľkú lampu majáka.",
  sl: "Vsak večer se je čuvaj svetilnika povzpel po ozkih stopnicah in prižgal veliko svetilko.",
  hr: "Svake večeri svjetioničar se penjao uskim stepenicama i palio veliku svjetiljku svjetionika.",
  bg: "Всяка вечер пазачът на фара изкачваше тясното стълбище и палеше голямата лампа на фара.",
  ru: "Каждый вечер смотритель маяка поднимался по узкой лестнице и зажигал большую лампу.",
  uk: "Щовечора доглядач маяка піднімався вузькими сходами і запалював велику лампу маяка.",
  el: "Κάθε βράδυ ο φαροφύλακας ανέβαινε τα στενά σκαλιά και άναβε τον μεγάλο λύχνο του φάρου.",
  tr: "Fener bekçisi her akşam dar merdivenleri tırmanır ve büyük fenerin lambasını yakardı.",
  ro: "În fiecare seară, paznicul farului urca scara îngustă și aprindea lampa cea mare a farului.",
  hu: "A világítótorony őre minden este felmászott a keskeny lépcsőn, és meggyújtotta a nagy lámpát.",
  fi: "Majakanvartija nousi joka ilta kapeita portaita ylös ja sytytti suuren lampun majakan huipulla.",
  sv: "Varje kväll gick fyrvaktaren uppför den smala trappan och tände den stora lampan i fyren.",
  da: "Hver aften gik fyrvogteren op ad den smalle trappe og tændte den store lampe i fyret.",
  et: "Iga õhtu ronis tuletorni vaht mööda kitsast treppi üles ja süütas suure laterna.",
  lt: "Kiekvieną vakarą švyturio sargas lipo siaurais laiptais ir uždegdavo didžiąją lempą.",
  lv: "Katru vakaru bākas uzraugs kāpa augšā pa šaurajām kāpnēm un iedega lielo lampu bākā.",
  id: "Setiap malam penjaga mercusuar menaiki tangga yang sempit dan menyalakan lampu besar itu.",
  vi: "Mỗi buổi tối, người gác hải đăng leo lên cầu thang hẹp và thắp sáng ngọn đèn lớn.",
  hi: "हर शाम बत्तीघर का रखवाला तंग सीढ़ियों पर चढ़ता था और बड़ा दीपक जलाता था, ताकि नावें लौट सकें।",
  ar: "كل مساء كان حارس المنارة يصعد السلم الضيق ويشعل المصباح الكبير لتهتدي به قوارب الصيد.",
  ko: "등대지기는 매일 저녁 좁은 계단을 올라가서 커다란 등불을 켜고, 어부들의 배가 안전하게 돌아오기를 기다렸습니다.",
  ja: "灯台守は毎晩、狭い階段を上って大きな灯りをともし、漁に出た船が無事に港へ帰ってくるのを、静かに待ち続けていました。夜は深く、霧が出ていました。",
  zh: "灯塔看守每天傍晚都会爬上狭窄的楼梯，点亮那盏巨大的灯，然后静静地等待出海的渔船在浓雾中平安地回到港口。夜深了，海面上一片寂静。",
};

const primaryTag = (language) => String(language).toLowerCase().split(/[-_]/)[0];

/** @param {string} language @returns {string} the sample of the language; the English one when there is none */
export const sampleFor = (language) => SAMPLES[primaryTag(language)] ?? SAMPLES.en;

/**
 * A text of three sentences to read aloud for "Add your voice", in PocketTTS's languages: about 25 words, about
 * 10 seconds at a normal pace, so a 15 second recording holds all of it.
 * @type {Record<string, string>}
 */
export const READ_ALOUD = {
  en: "The lighthouse keeper climbed the narrow stairs at dusk. He lit the great lamp above the sea. " +
    "Its warm light guided the fishing boats safely home.",
  fr: "Le gardien du phare montait l'étroit escalier au crépuscule. Il allumait la grande lampe au-dessus de la mer. " +
    "Sa lumière guidait les bateaux jusqu'au port.",
  de: "Der Leuchtturmwärter stieg in der Dämmerung die schmale Treppe hinauf. Er zündete die große Lampe über dem Meer an. " +
    "Ihr Licht führte die Fischerboote nach Hause.",
  el: "Ο φαροφύλακας ανέβαινε τα στενά σκαλιά το σούρουπο. Άναβε τον μεγάλο λύχνο πάνω από τη θάλασσα. " +
    "Το ζεστό φως του οδηγούσε τις βάρκες στο λιμάνι.",
  it: "Il guardiano del faro saliva la stretta scala al tramonto. Accendeva la grande lampada sopra il mare. " +
    "La sua luce guidava le barche verso il porto.",
  pt: "O faroleiro subia a escada estreita ao entardecer. Acendia a grande lâmpada sobre o mar. " +
    "A sua luz guiava os barcos de pesca até ao porto.",
  es: "El farero subía por la estrecha escalera al atardecer. Encendía la gran lámpara sobre el mar. " +
    "Su luz guiaba a los barcos de pesca hasta el puerto.",
};

/** @param {string} language @returns {string} the text to read aloud in the language; the English one when there is none */
export const readAloudFor = (language) => READ_ALOUD[primaryTag(language)] ?? READ_ALOUD.en;
