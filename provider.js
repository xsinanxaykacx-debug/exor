import { MARKET_CATALOG_NAMES } from "./market-catalog.js?v=20261223-combo-market-lines";
const API = "/iddaa-api?path=";
const BASE = "/sportsbook";
const cache = new Map();
const MARKET_CATALOG = new Map(Object.entries(MARKET_CATALOG_NAMES).map(([code, name]) => [code, { name, description: "", sportType: null, live: false }]));
const MATCH_RESULT_TOTAL_COMBO_GROUP_LINES = new Map([[80, 1.5], [82, 2.5], [83, 3.5]]);
const MATCH_RESULT_TOTAL_COMBO_CODES = new Set([
  "2/7", "2/884", "2/887", "4/779", "4/780",
  "2/875", "2/877", "4/903", "4/904"
]);
const MATCH_RESULT_TOTAL_COMBO_CODE_LINES = new Map();
let competitionsPromise = null;
let currentBulletin = [];

export function getCurrentBulletin() {
  return currentBulletin.slice();
}

function countryName(code) {
  const value = String(code || "").trim().toUpperCase();
  if (!value) return "";
  if (value === "INT") return "Uluslaras\u0131";
  if (value === "EUR") return "Avrupa";
  if (value === "WW") return "D\u00fcnya";
  if (value === "ENG") return "Birleşik Krallık";
  try { return new Intl.DisplayNames(["tr"], { type: "region" }).of(value) || value; }
  catch { return value; }
}

async function request(path, params = {}) {
  const query = new URLSearchParams(params);
  const url = API + encodeURIComponent(path + (query.size ? "?" + query.toString() : ""));
  const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
  if (!response.ok) throw new Error("\u0130ddaa API HTTP " + response.status);
  const json = await response.json();
  if (!json || json.isSuccess !== true) throw new Error(json?.message || "\u0130ddaa API ge\u00e7ersiz yan\u0131t verdi.");
  return json.data;
}

async function competitions() {
  if (!competitionsPromise) {
    competitionsPromise = request(BASE + "/competitions").then(rows => {
      const map = new Map();
      for (const item of Array.isArray(rows) ? rows : []) {
        map.set(Number(item.i), {
          name: String(item.n || item.sn || "Di\u011fer Lig"),
          country: countryName(item.cid)
        });
      }
      return map;
    }).catch(error => { competitionsPromise = null; throw error; });
  }
  return competitionsPromise;
}

// İddaa /sportsbook/events yanıtındaki data.m sözlüğü resmî market adlarını ve açıklamalarını taşır.
// Anahtar mt_mst biçimindedir; event marketleri t/st alanlarıyla aynı kimliğe bağlanır.
function isGenericMarketName(value) {
  const name = String(value || "").trim();
  return !name || /^(?:tanımlanmamış\s+bahis\s+türü|diğer\s+market|market\s+\d+\s*\/\s*\d+)$/iu.test(name);
}

function isMatchResultTotalComboName(value) {
  const token = marketToken(value);
  const isMatchResult = token.includes("macsonucu") || /^ms(?:ve|au|a)/.test(token);
  return isMatchResult && (token.includes("altust") || token.includes("au"));
}

function comboLineFromDefinition(definition, suffixLine = NaN) {
  if ([1.5, 2.5, 3.5].includes(suffixLine)) return suffixLine;
  const groupLine = MATCH_RESULT_TOTAL_COMBO_GROUP_LINES.get(Number(definition?.mg));
  if (groupLine) return groupLine;
  const name = String(definition?.n || "");
  const match = name.match(/(?:^|[^0-9])([123][,.]5)(?:$|[^0-9])/);
  const namedLine = match ? Number(match[1].replace(",", ".")) : NaN;
  return [1.5, 2.5, 3.5].includes(namedLine) ? namedLine : null;
}

function registerMarketCatalog(payload) {
  const root = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  const catalog = root?.m && typeof root.m === "object" && !Array.isArray(root.m) ? root.m : null;

  const registerCode = (code, definition, name) => {
    const isMatchResultTotal = isMatchResultTotalComboName(name);
    const current = MARKET_CATALOG.get(code) || {
      name: "", description: "", sportType: null, live: false
    };
    MARKET_CATALOG.set(code, {
      ...current,
      name: isGenericMarketName(name) ? current.name : name,
      description: String(definition.d || current.description || "").trim(),
      sportType: Number(definition.st) || current.sportType || null,
      live: definition.il === true || current.live === true
    });
    if (isMatchResultTotal) MATCH_RESULT_TOTAL_COMBO_CODES.add(code);
  };

  for (const [rawKey, definition] of Object.entries(catalog || {})) {
    if (!definition || typeof definition !== "object") continue;
    const name = String(definition.n || "").trim();

    // data.m sözlüğünde kayıtlar i/mg ve m:["4_779", ...] biçiminde gelir.
    // Event marketinin t/st kodu, tanımın m dizisindeki mt_mst kodudur.
    const marketCodes = Array.isArray(definition.m) ? definition.m : [];
    for (const rawCode of marketCodes) {
      const match = String(rawCode).trim().match(/^(\d+)_(\d+)(?:_([0-9]+(?:[.,][0-9]+)?))?$/);
      if (!match) continue;
      const code = Number(match[1]) + "/" + Number(match[2]);
      registerCode(code, definition, name);

      if (marketToken(name).includes("macsonucu") &&
          (marketToken(name).includes("altust") || marketToken(name).includes("au"))) {
        const suffixLine = match[3] ? Number(match[3].replace(",", ".")) : NaN;
        const line = comboLineFromDefinition(definition, suffixLine);
        if (line) {
          if (!MATCH_RESULT_TOTAL_COMBO_CODE_LINES.has(code)) {
            MATCH_RESULT_TOTAL_COMBO_CODE_LINES.set(code, new Set());
          }
          MATCH_RESULT_TOTAL_COMBO_CODE_LINES.get(code).add(line);
        }
      }
    }

    // Eski formatta mt/mst doğrudan tanımın üzerinde bulunuyorsa onu da koru.
    const parts = rawKey.split("_");
    const mt = Number(definition.mt ?? parts[0]);
    const mst = Number(definition.mst ?? parts[1]);
    if (Number.isFinite(mt) && Number.isFinite(mst)) {
      registerCode(mt + "/" + mst, definition, name);
    }
  }

  // Birleşik marketlerin çizgisi event marketinde her zaman sov/line/mg
  // alanında bulunmuyor. İddaa'nın grup sözlükleri (msg/dmsg), aynı mt/mst
  // kodunu ilgili Alt/Üst çizgisine bağlayan asıl kaynaktır.
  const groupSources = [root?.dmsg, root?.msg]
    .filter(source => source && typeof source === "object");
  const seenGroups = new Set();
  for (const groups of groupSources) {
    for (const definition of Object.values(groups)) {
      if (!definition || typeof definition !== "object" || seenGroups.has(definition)) continue;
      seenGroups.add(definition);

      const isMatchResultTotal = isMatchResultTotalComboName(definition.n);
      if (!isMatchResultTotal || !Array.isArray(definition.m)) continue;

      for (const rawCode of definition.m) {
        const match = String(rawCode).trim().match(/^(\d+)_(\d+)(?:_([0-9]+(?:[.,][0-9]+)?))?$/);
        if (!match) continue;
        const code = Number(match[1]) + "/" + Number(match[2]);
        MATCH_RESULT_TOTAL_COMBO_CODES.add(code);
        const suffixLine = match[3] ? Number(match[3].replace(",", ".")) : NaN;
        const line = comboLineFromDefinition(definition, suffixLine);
        if (!line) continue;
        if (!MATCH_RESULT_TOTAL_COMBO_CODE_LINES.has(code)) {
          MATCH_RESULT_TOTAL_COMBO_CODE_LINES.set(code, new Set());
        }
        MATCH_RESULT_TOTAL_COMBO_CODE_LINES.get(code).add(line);
      }
    }
  }
}

function resolveCatalogMarketName(market, definition) {
  let name = String(definition?.name || "").trim();
  if (!name) return "";
  const line = String(market?.sov ?? market?.line ?? "").trim();
  const handicap = String(market?.h ?? market?.handicap ?? market?.hv ?? line).trim();
  if (line) name = name.replace(/\{0\}/g, line);
  if (handicap) name = name.replace(/\{h\}/g, handicap);
  return name;
}

// Yalnızca seçenek yapısı ve mevcut API örnekleriyle desteklenen kodlar adlandırılır.
// Kapsamı kesin olmayan kodlar açıkça belirsiz bırakılır; tahminî isim üretilmez.
const MARKET_LABELS = {
  "1/1": "Maç Sonucu",
  "2/36": "Sonuç (kapsamı doğrulanmadı)",
  "2/60": "İlk Yarı Toplam Gol Alt/Üst",
  "2/77": "Çifte Şans (kapsamı doğrulanmadı)",
  "2/88": "İlk Yarı Sonucu",
  "2/89": "Karşılıklı Gol",
  "2/91": "Toplam Gol Tek/Çift",
  "2/92": "Çifte Şans",
  "2/100": "Handikaplı Sonuç",
  "2/101": "Maç Toplam Gol Alt/Üst",
  "2/720": "Karşılıklı Gol (kapsamı doğrulanmadı)",
  "4/4": "Maç Sonucu",
  "4/14": "Maç Toplam Gol Alt/Üst",
  "4/23": "Handikaplı Maç Sonucu",
  "4/34": "Golü Kim Atar",
  "4/131": "Karşılıklı Gol"
};

function marketToken(value) {
  return String(value || "").toLocaleLowerCase("tr-TR")
    .replace(/ı/g,"i").replace(/ü/g,"u").replace(/ş/g,"s")
    .replace(/ğ/g,"g").replace(/ö/g,"o").replace(/ç/g,"c")
    .replace(/[^a-z0-9]/g,"");
}

export function getMarketDisplayName(market) {
  const explicit = [market?.marketName, market?.mn, market?.name, market?.n, market?.label, market?.title, market?.desc, market?.marketDescription]
    .map(value => String(value || "").trim())
    .find(value => !isGenericMarketName(value));
  if (explicit) return explicit;
  const code = Number(market?.t) + "/" + Number(market?.st);
  const catalogName = resolveCatalogMarketName(market, MARKET_CATALOG.get(code));
  if (catalogName) return catalogName;
  if (code === "4/34") {
    const goalNumber = Math.floor(Number(String(market?.sov ?? "").replace(",", ".")));
    if (Number.isFinite(goalNumber) && goalNumber > 0) return goalNumber + ". Golü Kim Atar";
  }
  if (MARKET_LABELS[code]) return MARKET_LABELS[code];
  const names = (Array.isArray(market?.o) ? market.o : [])
    .map(outcome => String(outcome?.n || "").trim().toLocaleLowerCase("tr-TR"));
  if (names.length && names.every(name => name === "alt" || name === "üst" || name === "ust")) {
    return "Alt/Üst (kapsamı doğrulanmadı)";
  }
  if (names.length && names.every(name => name === "var" || name === "yok")) {
    return "Var/Yok (kapsamı doğrulanmadı)";
  }
  if (names.length && names.every(name => ["1", "0", "2"].includes(name))) {
    return "Sonuç (kapsamı doğrulanmadı)";
  }
  if (names.length && names.every(name => /^(1 ve 0|1 ve 2|0 ve 2)$/.test(name))) {
    return "Çifte Şans (kapsamı doğrulanmadı)";
  }
  const group = String(market?.mg ?? "").trim();
  const line = String(market?.sov ?? market?.line ?? market?.handicap ?? market?.h ?? market?.hv ?? "").trim();
  return "Market " + code +
    (group ? " · Grup " + group : "") +
    (line ? " · " + line : "") +
    " (resmî adı katalogda yok)";
}

export function getMarketOutcomeName(market, outcome) {
  const name = String(outcome?.n || "Seçenek").trim();
  const code = Number(market?.t) + "/" + Number(market?.st);
  if (["1/1", "2/36", "2/88", "2/100", "4/4", "4/23"].includes(code) && name === "0") return "X";
  return name;
}

export function getMarketOddsKey(market, outcome) {
  const line = String(market?.sov ?? market?.line ?? market?.handicap ?? market?.h ?? market?.hv ?? "").replace(/\.0$/, "").trim();
  const group = String(market?.mg ?? "").trim();
  // Aynı t/st/çizgi altında farklı market grupları bulunabilir.
  // Grup kimliğini anahtara ekleyerek oranların birbirinin üzerine yazılmasını önle.
  // mg yoksa resmî market adını kullan; bu ad maçlar arasında kararlı kalır.
  const discriminator = group
    ? "_G" + marketToken(group)
    : "_N" + marketToken(getMarketDisplayName(market));
  return "MKT_" + Number(market?.t) + "_" + Number(market?.st) + "_" +
    marketToken(line) + "_" + marketToken(getMarketOutcomeName(market, outcome)) + discriminator;
}

function validOdd(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 1 && n < 10000 ? n.toFixed(2) : "";
}
export function normalizeMarkets(markets) {
  const odds = {};
  const put = (key, value) => { const n = validOdd(value); if (n) odds[key] = n; };
  for (const market of Array.isArray(markets) ? markets : []) {
    const t = Number(market.t), st = Number(market.st);
    const line = String(market.sov ?? "").replace(/\.0$/, "");
    for (const outcome of Array.isArray(market.o) ? market.o : []) {
      const name = String(outcome.n || "").trim();
      const normalizedName = name.replace(/\uFFFD/g, "\u00dc");
      // Marketin kendi oran anahtarını her durumda koru; 3,5 ve diğer
      // çizgiler bu aşamada filtrelenmez.
      const marketLabel = getMarketDisplayName(market);
      if (marketLabel) put(getMarketOddsKey(market, outcome), outcome.odd);

      // Birleşik MS sonucu (1/0/2 ve Alt/Üst) 1,5 / 2,5 / 3,5 çizgileriyle eşleştirilir.
      // Çizgi bazen sov/line alanlarında değil, marketin resmî adında bulunur.
      // Örn. "Maç Sonucu ve Alt/Üst 1.5" adı, MS15_* anahtarını üretmek için
      // yeterli bilgiyi taşır. Boş sov alanının diğer kaynakları gölgelemesini önle.
      const comboLineCandidates = [
        market?.sov, market?.line, market?.handicap, market?.h, market?.hv, marketLabel
      ].map(value => String(value ?? "").trim()).filter(Boolean);
      const explicitComboLine = comboLineCandidates.map(value => {
        const match = value.match(/(?:^|[^0-9])([123][,.]5)(?:$|[^0-9])/);
        return match ? Number(match[1].replace(",", ".")) : Number(value.replace(",", "."));
      }).find(value => [1.5, 2.5, 3.5].includes(value)) ?? NaN;
      // İddaa birleşik market tanımlarında çizgi mg alanıyla kodlanır:
      // mg 80 = 1,5; mg 82 = 2,5; mg 83 = 3,5.
      const marketCode = t + "/" + st;
      const marketGroup = Number(market?.mg);
      const catalogComboLines = MATCH_RESULT_TOTAL_COMBO_CODE_LINES.get(marketCode);
      const catalogComboLine = catalogComboLines?.size === 1 ? [...catalogComboLines][0] : null;
      const comboLine = [1.5, 2.5, 3.5].includes(explicitComboLine)
        ? explicitComboLine
        : MATCH_RESULT_TOTAL_COMBO_GROUP_LINES.get(marketGroup) ?? catalogComboLine;
      const labelToken = marketToken(marketLabel);
      const isMatchResultTotalCombo = MATCH_RESULT_TOTAL_COMBO_CODES.has(marketCode) ||
        MATCH_RESULT_TOTAL_COMBO_GROUP_LINES.has(marketGroup) ||
        (labelToken.includes("macsonucu") && (labelToken.includes("altust") || labelToken.includes("au")));
      if (isMatchResultTotalCombo && [1.5, 2.5, 3.5].includes(comboLine)) {
        const comboOutcome = normalizedName.toLocaleLowerCase("tr-TR")
          .match(/^([10x2])\s*ve\s*(alt|üst|ust)$/);
        if (comboOutcome) {
          const result = comboOutcome[1] === "0" ? "X" : comboOutcome[1].toUpperCase();
          const side = comboOutcome[2] === "alt" ? "Alt" : "Ust";
          const prefix = comboLine === 1.5 ? "MS15_" : comboLine === 2.5 ? "MS25_" : "MS35_";
          put(prefix + result + side, outcome.odd);
        }
      }
      if ((t === 1 && st === 1) || (t === 4 && st === 4)) {
        const key = ({ "1": "MS1", "0": "MSX", "2": "MS2" })[name];
        if (key) put(key, outcome.odd);
      }
      if (t === 4 && (st === 14 || st === 203)) {
        // Maç toplam gol marketleri: 0.5 / 1.5 / 2.5 / 3.5 Alt-Üst.
        const totalLine = Number(line.replace(",", "."));
        const lineCode = Number.isFinite(totalLine) && totalLine >= 0.5 && totalLine <= 9.5 && Number.isInteger(totalLine * 2) ? String(Math.round(totalLine * 10)).padStart(2, "0") : "";
        const side = normalizedName.replace(/Üost/gi, "Üst").toLocaleLowerCase("tr-TR").replace(/ü/g, "u");
        if (lineCode && side === "alt" && (st === 14 || !odds["A" + lineCode + "Alt"])) put("A" + lineCode + "Alt", outcome.odd);
        if (lineCode && side === "ust" && (st === 14 || !odds["A" + lineCode + "Ust"])) put("A" + lineCode + "Ust", outcome.odd);
      }
      if (t === 2 && st === 60 && line === "0.5") {
        if (name === "Alt") put("IY05Alt", outcome.odd);
        if (normalizedName === "\u00dcst" || normalizedName === "Ust") put("IY05Ust", outcome.odd);
      }
      if (t === 2 && st === 89) {
        if (name === "Var") put("KGVar", outcome.odd);
        if (name === "Yok") put("KGYok", outcome.odd);
      }
      if (t === 2 && st === 88) {
        const key = ({ "1": "IY1", "0": "IYX", "2": "IY2" })[name];
        if (key) put(key, outcome.odd);
      }
      if (t === 2 && st === 90 && name.includes("/")) put("IYMS" + name.replace(/\s/g, "").replace("/", ""), outcome.odd);
      if (t === 2 && st === 4) {
        const key = ({ "0-1 gol": "TGA01", "2-3 gol": "TGA23", "4-5 gol": "TGA45", "6+ gol": "TGA6" })[name.toLocaleLowerCase("tr-TR")];
        if (key) put(key, outcome.odd);
      }
    }
  }
  return odds;
}
function normalizeEvent(event, leagueMap) {
  if (!event || Number(event.sid) !== 1 || !event.i || !event.hn || !event.an) return null;
  const markets = Array.isArray(event.m) ? event.m : (Array.isArray(event.markets) ? event.markets : []);
  const timestamp = Number(event.d) * 1000;
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  const dateText = [String(date.getDate()).padStart(2, "0"), String(date.getMonth() + 1).padStart(2, "0"), date.getFullYear()].join("/");
  const time = [String(date.getHours()).padStart(2, "0"), String(date.getMinutes()).padStart(2, "0")].join(":");
  const competition = leagueMap.get(Number(event.ci)) || {};
  const live = Number(event.s) === 1;
  return {
    id: String(event.i), home: String(event.hn), away: String(event.an),
    league: competition.name || "Di\u011fer Lig", country: competition.country || "",
    date: dateText, time, timestamp, live, finished: false,
    state: live ? "Canl\u0131" : "Ba\u015flamad\u0131", score: "",
    odds: normalizeMarkets(markets), markets, marketCount: markets.length,
    source: "iddaa.com", mbs: Number(event.mbc) || null
  };
}

function dateFilterText(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? match[3] + "/" + match[2] + "/" + match[1] : text;
}

export async function fetchLiveScoreboard() {
  const [payload, marketPayload] = await Promise.all([
    request("/sportsbook/live-events-for-widget"),
    request(BASE + "/events", { st: 1, type: 1, version: 0 })
  ]);
  const events = Array.isArray(payload) ? payload : (Array.isArray(payload?.events) ? payload.events : []);
  const liveEvents = events.filter(event => Number(event?.sid) === 1 && Number(event?.s) === 1 && event?.i);
  const byId = new Map(liveEvents.map(event => [String(event.i), event]));
  const marketEvents = Array.isArray(marketPayload?.events) ? marketPayload.events : [];
  const missing = marketEvents.filter(event => Number(event?.sid) === 1 && Number(event?.s) === 1 && event?.i && !byId.get(String(event.i))?.sc);
  const details = await Promise.all(missing.map(async event => {
    try {
      const payload = await request(BASE + "/event/" + encodeURIComponent(String(event.i)));
      const detail = payload?.event || payload;
      return detail?.sc ? { ...event, ...detail } : null;
    } catch { return null; }
  }));
  for (const detail of details) if (detail?.i) byId.set(String(detail.i), detail);
  return [...byId.values()];
}

export async function fetchLiveMarkets() {
  const payload = await request(BASE + "/events", { st: 1, type: 1, version: 0 });
  registerMarketCatalog(payload);
  const events = Array.isArray(payload?.events) ? payload.events : [];
  return events.filter(event => Number(event?.sid) === 1 && Number(event?.s) === 1 && event?.i);
}

export function filterExpiredHalfMarkets(markets, minute, finished = false) {
  const elapsed = Number(minute);
  const expired = new Set(["2/36", "2/88", "4/47", "4/321", "4/707", "2/720", "2/722", "2/723", "4/790", "4/199"]);
  if (!finished && (!Number.isFinite(elapsed) || elapsed <= 45)) return Array.isArray(markets) ? markets : [];
  return (Array.isArray(markets) ? markets : []).filter(market => {
    const key = Number(market?.t) + "/" + Number(market?.st);
    const label = String(market?.marketName || market?.name || market?.mn || market?.n || "").trim();
    const secondHalf = /(?:2\.?\s*yar|ikinci\s*yar)/i.test(label);
    const firstHalfLabel = /yar/i.test(label) && !secondHalf;
    return !expired.has(key) && !firstHalfLabel;
  });
}

export function mergeMarketSnapshots(previousMarkets, nextMarkets) {
  const merged = new Map();
  // Aynı t/st altında farklı çizgiler bulunabilir. Bazı cevaplarda çizgi sov yerine
  // market kimliği (i) veya grup (mg) ile ayrılır; yalnız t/st/sov kullanmak
  // bu marketleri tek kayda indirip seçenekleri kaybettiriyordu.
  const marketKey = market => {
    const type = Number(market?.t);
    const subtype = Number(market?.st);
    const marketId = String(market?.i ?? market?.id ?? "").trim();
    const line = String(market?.sov ?? market?.line ?? market?.handicap ?? market?.h ?? market?.hv ?? "").trim();
    const group = String(market?.mg ?? "").trim();
    return [type, subtype, marketId, line, group].join("|");
  };
  const outcomeKey = outcome => String(outcome?.i ?? outcome?.id ?? outcome?.no ?? outcome?.n ?? "").trim();
  for (const market of Array.isArray(previousMarkets) ? previousMarkets : []) {
    const key = marketKey(market);
    const outcomes = new Map((Array.isArray(market?.o) ? market.o : []).map(item => [outcomeKey(item), item]));
    merged.set(key, { ...market, o: [...outcomes.values()] });
  }
  for (const market of Array.isArray(nextMarkets) ? nextMarkets : []) {
    const key = marketKey(market);
    const previous = merged.get(key);
    if (!previous) {
      merged.set(key, market);
      continue;
    }
    const incomingOutcomes = Array.isArray(market?.o) ? market.o : [];
    const previousOutcomes = new Map((Array.isArray(previous.o) ? previous.o : []).map(item => [outcomeKey(item), item]));
    // Kısmi canlı snapshot'lar bazı seçimleri (ör. KG Yok) göndermeyebilir.
    // Önceki tam marketteki seçimleri koru; gelen seçimlerin oranlarını güncelle.
    const outcomesByKey = new Map(previousOutcomes);
    for (const item of incomingOutcomes) {
      const id = outcomeKey(item);
      outcomesByKey.set(id, { ...(outcomesByKey.get(id) || {}), ...item });
    }
    merged.set(key, { ...previous, ...market, marketName: market?.marketName || previous?.marketName || "", o: [...outcomesByKey.values()] });
  }
  return [...merged.values()];
}
export async function fetchLiveBulletin() {
  const [scoreEvents, marketEvents] = await Promise.all([fetchLiveScoreboard(), fetchLiveMarkets()]);
  const merged = new Map();
  for (const event of marketEvents) merged.set(String(event.i), event);
  for (const event of scoreEvents) {
    const previous = merged.get(String(event.i));
    const scoreMarkets = Array.isArray(event.m) ? event.m : [];
    const marketMarkets = Array.isArray(previous?.m) ? previous.m : [];
    const preferredMarkets = filterExpiredHalfMarkets(
      mergeMarketSnapshots(marketMarkets, scoreMarkets), event?.sc?.min, Number(event?.sc?.s) === 3
    );
    merged.set(String(event.i), { ...previous, ...event, m: preferredMarkets });
  }
  return [...merged.values()];
}

// Bülten /events yanıtı bazı maçlarda birleşik MS+Alt/Üst marketlerinin
// yalnızca bir çizgisini (ör. 2.5) içeriyor. /event/{id} ayrıntısı ise
// 1.5, 2.5, 3.5 ve diğer çizgileri birlikte döndürüyor. Filtre ve oran
// görünümünün eksik kalmaması için maç detaylarını sınırlı eşzamanlılıkla al.
async function hydratePrematchEvents(events, concurrency = 6) {
  const source = Array.isArray(events) ? events : [];
  const hydrated = new Array(source.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < source.length) {
      const index = cursor++;
      const event = source[index];
      try {
        const detailPayload = await request(
          BASE + "/event/" + encodeURIComponent(String(event.i))
        );
        registerMarketCatalog(detailPayload);
        const detail = detailPayload?.event || detailPayload;
        registerMarketCatalog(detail);
        // API sürümüne göre market dizisi event.m veya markets alanında,
        // bazen de event sarmalayıcısının dışında gelebilir.
        const marketCandidates = [
          detail?.m, detail?.markets,
          detailPayload?.event?.m, detailPayload?.event?.markets,
          detailPayload?.markets, detailPayload?.m,
          event?.m, event?.markets
        ];
        const completeMarkets = marketCandidates.find(Array.isArray) || [];
        hydrated[index] = {
          ...event,
          ...detail,
          m: completeMarkets
        };
      } catch (error) {
        // Detay servisi tek bir maçta hata verirse diğer maçları düşürme;
        // o maç için /events yanıtındaki gerçek marketleri koru.
        console.warn(
          "Maç detay marketleri alınamadı:",
          event?.hn || event?.i,
          error?.message || error
        );
        hydrated[index] = event;
      }
    }
  };

  const workerCount = Math.min(
    Math.max(1, Number(concurrency) || 6),
    source.length
  );
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return hydrated;
}

export async function fetchBulletin({ date } = {}) {
  const [leagueMap, prematchPayload, liveEvents] = await Promise.all([
    competitions(),
    request(BASE + "/events", { st: 1, type: 0, version: 0 }),
    fetchLiveBulletin().catch(() => [])
  ]);
  registerMarketCatalog(prematchPayload);
  const prematchEvents = await hydratePrematchEvents(prematchPayload?.events);
  const events = [
    ...prematchEvents,
    ...(Array.isArray(liveEvents) ? liveEvents.filter(event => Number(event.s) === 1 || event.sc) : [])
  ];
  const unique = new Map();
  for (const event of events) {
    const match = normalizeEvent(event, leagueMap);
    if (!match) continue;
    if (date && match.date !== dateFilterText(date)) continue;
    const previous = unique.get(match.id);
    if (!previous || match.live) unique.set(match.id, match);
  }
  currentBulletin = [...unique.values()].sort((a, b) =>
    a.league.localeCompare(b.league, "tr") || a.timestamp - b.timestamp
  );
  return currentBulletin;
}
export async function fetchEvent(id) {
  const key = String(id);
  if (cache.has(key)) return cache.get(key);
  const [leagueMap, data] = await Promise.all([
    competitions(),
    request(BASE + "/event/" + encodeURIComponent(key))
  ]);
  registerMarketCatalog(data);
  const event = data?.event || data;
  const match = normalizeEvent(event, leagueMap);
  if (!match) throw new Error("\u0130ddaa ma\u00e7 detay\u0131 bulunamad\u0131.");
  cache.set(key, match);
  return match;
}

export function clearCache() { cache.clear(); }
// SADECE TEST \u0130\u00c7\u0130N. Canl\u0131 ma\u00e7 verisi geldi\u011finde bu fonksiyon kullan\u0131lmaz.
export async function fetchMockLiveMatch() {
  return [{
    id: "mock-1", home: "Galatasaray", away: "Fenerbah\u00e7e", league: "S\u00fcper Lig",
    date: "10.12.2026", time: "20:00", isLive: true,
    odds: { MS1: "2.10", MSX: "3.20", MS2: "2.80", A25Alt: "1.85", A25Ust: "1.95" }
  }];
}
