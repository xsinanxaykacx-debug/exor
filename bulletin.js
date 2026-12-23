import { exorAnalizTopluGecmisineEkle } from "../ui/render-history.js";
import { firoMarketTone, firoProbabilityTone } from "../ui/render-cards.js";
import { showProgress, updateProgress, hideProgress, showSkeleton, hideSkeleton } from "../ui/progress.js?v=20261210-2";
import { fetchBulletin, getMarketDisplayName as bulletinMarketDisplayName, getMarketOutcomeName as bulletinMarketOutcomeName, getMarketOddsKey } from "../iddaa/provider.js?v=20261223-combo-market-lines";
import { referansCek, durumMesajiGoster, mackolikSayi } from "./scraper.js";
import { applyBulkRefCheckSnapshot } from "../filters/bulk-selection.js";
import { startLiveUpdate, stopLiveUpdate, isLiveUpdateActive, compareOddsChanges } from "./live-update.js";
import { applyBulletinMatchOdds } from "../data/rust-archive.js?v=20261217-combo-filter-fix1";
import { buildBulkResultRow, buildBulkResultsExportRows, renderBulkResultsTable } from "../ui/render-bulk-results.js";
import { CSV_ROWS } from "../data/csv-loader.js?v=20261216-delimiter-auto2";
import { predictMultiMarketMatch } from "../analysis/multi-market-walk-forward.js?v=20261216-production-ai";

/* ===== DOSYA SEVİYESİNDE ÜLKE / BAYRAK YARDIMCILARI ===== */
const COUNTRY_CODE = {
  "Türkiye": "TR", "İngiltere": "GB", "Birleşik Krallık": "GB", "İskoçya": "GB-SCT",
  "Galler": "GB-WLS", "Kuzey İrlanda": "GB-NIR", "Almanya": "DE", "Fransa": "FR",
  "İtalya": "IT", "İspanya": "ES", "Portekiz": "PT", "Hollanda": "NL",
  "Belçika": "BE", "Yunanistan": "GR", "Rusya": "RU", "Ukrayna": "UA",
  "Polonya": "PL", "Çekya": "CZ", "Avusturya": "AT", "İsviçre": "CH",
  "İsveç": "SE", "Norveç": "NO", "Danimarka": "DK", "Finlandiya": "FI",
  "Hırvatistan": "HR", "Sırbistan": "RS", "Romanya": "RO", "Bulgaristan": "BG",
  "Macaristan": "HU", "Slovakya": "SK", "Slovenya": "SI", "İrlanda": "IE",
  "ABD": "US", "Brezilya": "BR", "Arjantin": "AR", "Meksika": "MX",
  "Şili": "CL", "Kolombiya": "CO", "Uruguay": "UY", "Peru": "PE",
  "Japonya": "JP", "Güney Kore": "KR", "Çin": "CN", "Avustralya": "AU",
  "Suudi Arabistan": "SA", "Mısır": "EG", "Fas": "MA", "Tunus": "TN",
  "Cezayir": "DZ", "Güney Afrika": "ZA", "İsrail": "IL", "İran": "IR",
  "Katar": "QA", "Birleşik Arap Emirlikleri": "AE", "Hindistan": "IN",
  "Endonezya": "ID", "Tayland": "TH", "Vietnam": "VN", "Malezya": "MY",
  "Avrupa": "EU", "Dünya": "UN", "Uluslararası": "UN",
  "ENG": "GB", "SCO": "GB-SCT", "WAL": "GB-WLS", "NIR": "GB-NIR",
  "USA": "US", "GER": "DE", "FRA": "FR", "ITA": "IT", "ESP": "ES",
  "POR": "PT", "TUR": "TR", "NED": "NL", "BEL": "BE", "GRE": "GR", "RUS": "RU"
};

function countryDisplay(name) {
  const key = String(name || "Diğer");
  if (COUNTRY_CODE[key] === "GB" && key !== "Birleşik Krallık") return "Birleşik Krallık";
  return key;
}

function flagImg(name) {
  const code = COUNTRY_CODE[countryDisplay(name)];
  if (!code) return null;
  const cc = code.includes("-") ? code.split("-")[0] : code;
  const img = document.createElement("img");
  img.className = "bulletin-flag";
  img.alt = countryDisplay(name);
  img.loading = "lazy";
  img.width = 20;
  img.height = 14;
  img.src = "https://flagcdn.com/w40/" + cc.toLowerCase() + ".png";
  img.srcset = "https://flagcdn.com/w80/" + cc.toLowerCase() + ".png 2x";
  img.onerror = () => {
    const fallback = document.createElement("span");
    fallback.className = "bulletin-flag bulletin-flag-fallback";
    fallback.textContent = cc;
    img.replaceWith(fallback);
  };
  return img;
}

export let MACKOLIK_BULTEN_MACLARI = [];
export function mackolikOranDegisimleriniHesapla(previousMatches, nextMatches) {
  const previous = new Map((Array.isArray(previousMatches) ? previousMatches : []).map(match => [String(match.id), match.odds || {}]));
  return (Array.isArray(nextMatches) ? nextMatches : []).map(match => {
    const oldOdds = previous.get(String(match.id)) || {};
    const newOdds = match.odds && typeof match.odds === "object" ? match.odds : {};
    return { ...match, oddsChanges: compareOddsChanges(oldOdds, newOdds) };
  });
}
function mackolikCanliDurumunuGuncelle() {
  const button = document.getElementById("bulletinLiveToggle");
  const badge = document.getElementById("bulletinLiveBadge");
  if (button) button.textContent = isLiveUpdateActive() ? "Durdur" : "Başlat";
  if (badge) { badge.classList.toggle("is-paused", !isLiveUpdateActive()); const label = badge.querySelector(".bulletin-live-label"); if (label) label.textContent = isLiveUpdateActive() ? "Canlı" : "Duraklatıldı"; }
}
export function mackolikCanliGuncellemeyiDurdur() { stopLiveUpdate(); mackolikCanliDurumunuGuncelle(); }
export function mackolikCanliGuncellemeyiBaslat() {
  if (!MACKOLIK_BULTEN_MACLARI.length) { mackolikBulteniniCek(); return; }
  startLiveUpdate(() => mackolikBulteniniCek({ silent: true }), 60000);
  mackolikCanliDurumunuGuncelle();
}
export function mackolikCanliGuncellemeyiDegistir() { if (isLiveUpdateActive()) mackolikCanliGuncellemeyiDurdur(); else mackolikCanliGuncellemeyiBaslat(); }

export let MACKOLIK_SECILI_MACLAR = new Set();
let MACKOLIK_SECILI_LIGLER = new Set();
export let MACKOLIK_TOPLU_ANALIZ_SONUCLARI = [];

export function setMackolikBultenMaclari(maclar) { MACKOLIK_BULTEN_MACLARI = maclar; }
export function setMackolikSeciliMaclar(maclar) { MACKOLIK_SECILI_MACLAR = maclar; }
export function setMackolikTopluAnalizSonuclari(sonuclar) { MACKOLIK_TOPLU_ANALIZ_SONUCLARI = sonuclar; }

for (const key of ["MACKOLIK_BULTEN_MACLARI", "MACKOLIK_SECILI_MACLAR", "MACKOLIK_TOPLU_ANALIZ_SONUCLARI"]) {
  Object.defineProperty(window, key, {
    configurable: true, enumerable: true,
    get: () => key === "MACKOLIK_BULTEN_MACLARI" ? MACKOLIK_BULTEN_MACLARI : key === "MACKOLIK_SECILI_MACLAR" ? MACKOLIK_SECILI_MACLAR : MACKOLIK_TOPLU_ANALIZ_SONUCLARI,
    set: value => { if (key === "MACKOLIK_BULTEN_MACLARI") setMackolikBultenMaclari(value); else if (key === "MACKOLIK_SECILI_MACLAR") setMackolikSeciliMaclar(value); else setMackolikTopluAnalizSonuclari(value); }
  });
}

export function mackolikTopluOranOku(market, choice) {
  const secim = String(choice || "").trim();
  const keyMap = {
    "MS · Maç Sonucu": { "1":"MS1", "X":"MSX", "2":"MS2" },
    "İY · İlk Yarı Sonucu": { "1":"IY1", "X":"IYX", "2":"IY2" },
    "KG · Karşılıklı Gol": { "Var":"KGVar", "Yok":"KGYok" },
    "0,5 Alt / Üst": { "Alt":"A05Alt", "Üst":"A05Ust" },
    "1,5 Alt / Üst": { "Alt":"A15Alt", "Üst":"A15Ust" },
    "2,5 Alt / Üst": { "Alt":"A25Alt", "Üst":"A25Ust" },
    "3,5 Alt / Üst": { "Alt":"A35Alt", "Üst":"A35Ust" },
    "4,5 Alt / Üst": { "Alt":"A45Alt", "Üst":"A45Ust" },
    "5,5 Alt / Üst": { "Alt":"A55Alt", "Üst":"A55Ust" },
    "İY 0,5 Alt / Üst": { "Alt":"IY05Alt", "Üst":"IY05Ust" },
    "İY 1,5 Alt / Üst": { "Alt":"IY15Alt", "Üst":"IY15Ust" },
    "TG01 · 0-1 Gol": { "0-1 Gol":"TGA01" },
    "TG23 · 2-3 Gol": { "2-3 Gol":"TGA23" },
    "TG45 · 4-5 Gol": { "4-5 Gol":"TGA45" },
    "TG6+ · 6+ Gol": { "6+ Gol":"TGA6" },
    "Toplam Gol Aralığı": { "0-1 Gol":"TGA01", "2-3 Gol":"TGA23", "4-5 Gol":"TGA45", "6+ Gol":"TGA6" }
  };
  let inputKey = keyMap[market]?.[secim] || "";
  if (market === "İY / MS") inputKey = "IYMS" + secim.replace("/", "");
  if (market === "MS + 3,5 Alt / Üst" || market === "MS + 2,5 Alt / Üst" || market === "MS + 1,5 Alt / Üst") {
    const prefix = market.includes("3,5") ? "MS35_" : market.includes("2,5") ? "MS25_" : "MS15_";
    const match = secim.match(/^([1X2]) ve (Alt|Üst)$/);
    if (match) inputKey = prefix + match[1] + (match[2] === "Üst" ? "Ust" : "Alt");
  }
  if (!inputKey) return null;
  const input = document.getElementById("ref" + inputKey);
  const value = String(input?.value || "").trim().replace(",", ".");
  const number = Number(value);
  return value && Number.isFinite(number) && number > 1 ? number : null;
}

export function firoOrneklemDegerlendir(count) {
  const n=Number(count);
  if(!Number.isFinite(n)||n<1)return {label:"Yetersiz veri",level:"insufficient",note:"1–29 maç"};
  if(n<30)return {label:"Yetersiz veri",level:"insufficient",note:"1–29 maç"};
  if(n<100)return {label:"Düşük güven",level:"low",note:"30–99 maç"};
  if(n<300)return {label:"Orta güven",level:"medium",note:"100–299 maç"};
  if(n<1000)return {label:"İyi örneklem",level:"good",note:"300–999 maç"};
  return {label:"Güçlü örneklem",level:"strong",note:"1.000+ maç"};
}

export function mackolikTopluXlsxIndir() {
  const groups = MACKOLIK_TOPLU_ANALIZ_SONUCLARI;
  if (!Array.isArray(groups) || !groups.length) { alert("İndirilecek toplu analiz sonucu bulunamadı."); return; }
  if (typeof XLSX === "undefined") { alert("Excel dışa aktarma bileşeni yüklenemedi. İnternet bağlantısını kontrol edip sayfayı yenileyin."); return; }

  const { rows, merges } = buildBulkResultsExportRows(groups);
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!merges"] = merges;
  sheet["!cols"] = [ { wch: 13 }, { wch: 9 }, { wch: 25 }, { wch: 22 }, { wch: 22 }, ...Array.from({ length: 48 }, () => ({ wch: 16 })) ];
  sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 1, c: 0 }, e: { r: rows.length - 1, c: 52 } }) };
  sheet["!freeze"] = { xSplit: 5, ySplit: 2, topLeftCell: "F3", activePane: "bottomRight", state: "frozen" };

  const notes = [
    ["Açıklama", "Bilgi"],
    ["ANALİZ", "Arşivdeki benzer oran eşleşmelerinin geçmiş gerçekleşme yüzdesi."],
    ["EXOR AI", "İY 1X2, KG Var/Yok ve maç 0,5 / 1,5 / 2,5 / 3,5 Alt-Üst marketleri için ayrı tahminler."],
    ["ORTALAMA", "Her sonuç için ANALİZ ve EXOR AI yüzdelerinin eşit ağırlıklı ortalaması."],
    ["Boş hücre", "İlgili kaynak için geçerli tahmin verisi bulunmuyor; sıfır anlamına gelmez."],
    ["Tarihsel yüzde", "Geçmiş eşleşmelerin gerçekleşme sıklığıdır; gelecek maç için garanti veya kesin olasılık değildir."]
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Toplu Analiz");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(notes), "Açıklamalar");
  const now = new Date();
  const pad = value => String(value).padStart(2, "0");
  const date = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
  const time = pad(now.getHours()) + "-" + pad(now.getMinutes()) + "-" + pad(now.getSeconds()) + "-" + String(now.getMilliseconds()).padStart(3, "0");
  const filename = "toplu_mac_analizi_" + date + "_" + time + ".xlsx";
  if (!EXORStorage.ready) { alert("Excel dosyasını KAYITLAR\\EXCEL klasörüne kaydetmek için önce üstteki Kayıt klasörünü bağla."); return; }
  const bytes = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  EXORStorage.writeBlob("KAYITLAR/EXCEL/" + filename, new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
    .then(() => EXORStorage.status("Excel kaydedildi: KAYITLAR/EXCEL/" + filename))
    .catch(error => alert("Excel kaydedilemedi: " + error.message));
}

export function mackolikSatirMaciniHazirla(row) {
  if (!Array.isArray(row) || row.length < 37 || !row[0] || !row[2] || !row[4]) return null;
  if (Number(row[23]) !== 1) return null;

  const leagueRow = Array.isArray(row[36]) ? row[36] : [];
  const league = String(leagueRow[3] || leagueRow[9] || "Diğer Lig");
  const country = String(leagueRow[1] || "");
  const dateText = String(row[35] || "");
  const timeText = String(row[16] || "");
  const state = Number(row[5]);
  const statusText = String(row[6] || "").trim();
  const finished = state === 4 || ["MS", "Ert.", "İpt.", "Tatil", "Hük."].includes(statusText);
  const live = [1, 2, 3].includes(state) || (!!statusText && !finished);

  return {
    id: String(row[0]), home: String(row[2]), away: String(row[4]),
    country,
    league: country && !league.toLocaleLowerCase("tr-TR").includes(country.toLocaleLowerCase("tr-TR")) ? country + " · " + league : league,
    date: dateText, time: timeText,
    state: finished ? "Bitti" : live ? (statusText || "Canlı") : "Başlamadı",
    live, finished,
    odds: { MS1: mackolikSayi(row[18]), MSX: mackolikSayi(row[19]), MS2: mackolikSayi(row[20]), A25Alt: mackolikSayi(row[21]), A25Ust: mackolikSayi(row[22]) }
  };
}

export function mackolikSaatNormalize(value) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
  return match ? String(Number(match[1])).padStart(2,"0") + ":" + match[2] : "";
}

const BULLETIN_COMBO_MARKETS = [
  ["MS1","MS 1"],["MSX","MS X"],["MS2","MS 2"],["IY1","İY 1"],["IYX","İY X"],["IY2","İY 2"],
  ["KGVar","KG Var"],["KGYok","KG Yok"],["A05Alt","0,5 Alt"],["A05Ust","0,5 Üst"],
  ["A15Alt","1,5 Alt"],["A15Ust","1,5 Üst"],["A25Alt","2,5 Alt"],["A25Ust","2,5 Üst"],
  ["A35Alt","3,5 Alt"],["A35Ust","3,5 Üst"],
  ["TGA01","0-1 Gol"],["TGA23","2-3 Gol"],["TGA45","4-5 Gol"],["TGA6","6+ Gol"],
  ["MS15_1Alt","MS + 1,5 · 1 ve Alt"],["MS15_XAlt","MS + 1,5 · X ve Alt"],["MS15_2Alt","MS + 1,5 · 2 ve Alt"],
  ["MS15_1Ust","MS + 1,5 · 1 ve Üst"],["MS15_XUst","MS + 1,5 · X ve Üst"],["MS15_2Ust","MS + 1,5 · 2 ve Üst"],
  ["MS25_1Alt","MS + 2,5 · 1 ve Alt"],["MS25_XAlt","MS + 2,5 · X ve Alt"],["MS25_2Alt","MS + 2,5 · 2 ve Alt"],
  ["MS25_1Ust","MS + 2,5 · 1 ve Üst"],["MS25_XUst","MS + 2,5 · X ve Üst"],["MS25_2Ust","MS + 2,5 · 2 ve Üst"],
  ["MS35_1Alt","MS + 3,5 · 1 ve Alt"],["MS35_XAlt","MS + 3,5 · X ve Alt"],["MS35_2Alt","MS + 3,5 · 2 ve Alt"],
  ["MS35_1Ust","MS + 3,5 · 1 ve Üst"],["MS35_XUst","MS + 3,5 · X ve Üst"],["MS35_2Ust","MS + 3,5 · 2 ve Üst"]
];
function bulletinComboToken(value) {
  return String(value || "").toLocaleLowerCase("tr-TR").replace(/ı/g,"i").replace(/ü/g,"u").replace(/ş/g,"s").replace(/ğ/g,"g").replace(/ö/g,"o").replace(/ç/g,"c").replace(/[^a-z0-9]/g,"");
}
function bulletinComboMarketOptions() {
  const matches = Array.isArray(MACKOLIK_BULTEN_MACLARI) ? MACKOLIK_BULTEN_MACLARI : [];
  const hasCurrentOdds = key => matches.some(match => {
    const value = Number(String(match?.odds?.[key] ?? "").replace(",", "."));
    return Number.isFinite(value) && value > 1;
  });
  // Bilinen market anahtarlarını yalnızca güncel bültende oranı varsa göster.
  // Böylece bulunmayan MS+1.5 / MS+3.5 çizgileri tarama menüsünde hayalet seçenek olmaz.
  const options = new Map(BULLETIN_COMBO_MARKETS.filter(([key]) => hasCurrentOdds(key) || /^(?:MS15_|MS25_|MS35_)/.test(key)));
  for (const match of matches) {
    const odds = match?.odds && typeof match.odds === "object" ? match.odds : {};
    const rawMarkets = Array.isArray(match?.markets) ? match.markets : [];
    for (const market of rawMarkets) {
      const title = bulletinMarketDisplayName(market);
      const line = String(market.sov ?? market.line ?? market.handicap ?? market.h ?? market.hv ?? "").replace(/\.0$/,"").trim();
      for (const outcome of Array.isArray(market.o) ? market.o : []) {
        const name = String(outcome.n || "").trim();
        const key = getMarketOddsKey(market, outcome);
        if (odds[key]) options.set(key, title + (line ? " · " + line : "") + (name ? " · " + bulletinMarketOutcomeName(market, outcome) : ""));
      }
    }
    for (const key of Object.keys(odds)) {
      if (!key.startsWith("MKT_") || options.has(key)) continue;
      const parts = key.slice(4).split("_");
      const code = parts.length >= 2 ? parts[0] + "/" + parts[1] : "bilinmiyor";
      const details = parts.slice(2).filter(Boolean).join(" · ");
      options.set(key, "Market türü doğrulanmadı (" + code + ")" + (details ? " · " + details : ""));
    }
  }
  return [...options.entries()];
}
function bulletinComboMarketLabel(key) {
  return bulletinComboMarketOptions().find(([value]) => value === key)?.[1] || key;
}
let bulletinComboConditionId = 0;
let bulletinComboBound = false;
const BULLETIN_EXPANDED_MATCH_IDS = new Set();
function bulletinComboNumber(value) {
  const number = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(number) && number > 1 ? number : null;
}
function bulletinComboConditions() {
  const host = document.getElementById("bulletinComboConditions");
  if (!host) return [];
  return [...host.querySelectorAll(".bulletin-combo-condition")].map(row => ({
    id: row.dataset.conditionId, market: row.querySelector("[data-combo-market]")?.value || "MS1",
    odds: bulletinComboNumber(row.querySelector("[data-combo-odds]")?.value),
    tolerance: Number(row.querySelector("[data-combo-tolerance]")?.value || 0)
  })).filter(item => item.odds !== null);
}
function bulletinComboMatches(match, condition) {
  const actual = bulletinComboNumber(match?.odds?.[condition.market]);
  return actual !== null && Math.abs(actual - condition.odds) <= condition.tolerance + 1e-9;
}
function bulletinComboCreateCondition() {
  const host = document.getElementById("bulletinComboConditions");
  if (!host) return;
  const row = document.createElement("div");
  row.className = "bulletin-combo-condition";
  row.dataset.conditionId = String(++bulletinComboConditionId);
  const market = document.createElement("select");
  market.dataset.comboMarket = "1"; market.setAttribute("aria-label","Market");
  for (const [key,label] of bulletinComboMarketOptions()) {
    const option=document.createElement("option"); option.value=key; option.textContent=label; market.appendChild(option);
  }
  const oddsLabel=document.createElement("label"); oddsLabel.textContent="Hedef oran";
  const odds=document.createElement("input"); odds.type="text"; odds.inputMode="decimal"; odds.placeholder="Örn. 1,65"; odds.dataset.comboOdds="1"; odds.setAttribute("aria-label","Hedef oran"); oddsLabel.appendChild(odds);
  const tolLabel=document.createElement("label"); tolLabel.textContent="Tolerans";
  const tolerance=document.createElement("select"); tolerance.dataset.comboTolerance="1";
  for (const [value,label] of [["0","Tam eşleşme"],["0.01","±0,01"],["0.05","±0,05"],["0.10","±0,10"]]) {
    const option=document.createElement("option"); option.value=value; option.textContent=label; tolerance.appendChild(option);
  }
  tolLabel.appendChild(tolerance);
  const remove=document.createElement("button"); remove.type="button"; remove.className="bulletin-combo-remove"; remove.textContent="Kaldır"; remove.setAttribute("aria-label","Koşulu kaldır");
  remove.addEventListener("click",()=>{ if(host.querySelectorAll(".bulletin-combo-condition").length<=1){odds.value="";market.value="MS1";tolerance.value="0";}else row.remove(); renderBulletinCombinationSearch(); });
  row.append(market,oddsLabel,tolLabel,remove); host.appendChild(row);
}
function bulletinComboResultRow(match, conditions) {
  const row=document.createElement("article"); row.className="bulletin-combo-result";
  const info=document.createElement("div"); info.className="bulletin-combo-result-info";
  const league=document.createElement("small"); league.textContent=match.league||"Diğer Lig";
  const teams=document.createElement("strong"); teams.textContent=(match.home||"—")+" - "+(match.away||"—");
  const meta=document.createElement("span"); meta.textContent=[match.date,match.time,match.live?"Canlı":""].filter(Boolean).join(" · ");
  info.append(league,teams,meta);
  const odds=document.createElement("div"); odds.className="bulletin-combo-result-odds";
  for(const condition of conditions){const item=document.createElement("span");const label=bulletinComboMarketLabel(condition.market);item.textContent=label+" "+(match.odds?.[condition.market]||"—");odds.appendChild(item);}
  const actions=document.createElement("div");actions.className="bulletin-combo-result-actions";
  const analyze=document.createElement("button");analyze.type="button";analyze.className="btn-primary btn-sm";analyze.textContent="Tekli Analiz";analyze.addEventListener("click",()=>mackolikBultenMaciniSec(match,analyze));
  const compare=document.createElement("button");compare.type="button";compare.className="btn-secondary btn-sm";compare.textContent="Arşivde Ara";compare.addEventListener("click",()=>void applyBulletinMatchOdds(match));
  actions.append(analyze,compare);row.append(info,odds,actions);return row;
}
export function renderBulletinCombinationSearch() {
  const results=document.getElementById("bulletinComboResults"); if(!results)return;
  const count=document.getElementById("bulletinComboCount");
  const mode=document.getElementById("bulletinComboMode")?.value||"same";
  const logic=document.getElementById("bulletinComboLogic")?.value||"AND";
  const logicWrap=document.getElementById("bulletinComboLogicWrap");if(logicWrap)logicWrap.hidden=mode!=="same";
  const matches=Array.isArray(MACKOLIK_BULTEN_MACLARI)?MACKOLIK_BULTEN_MACLARI:[];
  const marketOptions=bulletinComboMarketOptions();
  for (const select of document.querySelectorAll("#bulletinComboConditions [data-combo-market]")) {
    const selected=select.value;
    select.replaceChildren();
    for (const [key,label] of marketOptions) { const option=document.createElement("option"); option.value=key; option.textContent=label; select.appendChild(option); }
    if (marketOptions.some(([key])=>key===selected)) select.value=selected;
  }
  const conditions=bulletinComboConditions();
  if(count)count.textContent=matches.length.toLocaleString("tr-TR")+" maç taranıyor";
  results.replaceChildren();
  if(!conditions.length){const empty=document.createElement("div");empty.className="bulletin-combo-empty";empty.textContent="En az bir hedef oran gir. Tam eşleşme varsayılandır.";results.appendChild(empty);return;}
  const groups=mode==="separate"
    ? conditions.map(condition=>({conditions:[condition],matches:matches.filter(match=>bulletinComboMatches(match,condition))}))
    : [{conditions,matches:matches.filter(match=>logic==="OR"?conditions.some(c=>bulletinComboMatches(match,c)):conditions.every(c=>bulletinComboMatches(match,c)))}];
  const total=groups.reduce((sum,group)=>sum+group.matches.length,0);
  if(count)count.textContent=total.toLocaleString("tr-TR")+" eşleşme · "+matches.length.toLocaleString("tr-TR")+" maç";
  for(const groupData of groups){
    const group=document.createElement("section");group.className="bulletin-combo-result-group";
    const heading=document.createElement("div");heading.className="bulletin-combo-result-heading";
    const description=groupData.conditions.map(c=>{const label=bulletinComboMarketLabel(c.market);return label+" = "+c.odds.toFixed(2).replace(".",",")+(c.tolerance?" ±"+c.tolerance.toFixed(2).replace(".",","):" tam");}).join(mode==="same"?(logic==="AND"?" + ":" / "):"");
    heading.textContent=(mode==="separate"?"Koşul: ":"Kombinasyon: ")+description+" · "+groupData.matches.length+" maç";group.appendChild(heading);
    if(!groupData.matches.length){const empty=document.createElement("div");empty.className="bulletin-combo-empty";empty.textContent="Bu koşulla eşleşen maç bulunamadı.";group.appendChild(empty);}
    else{const fragment=document.createDocumentFragment();for(const match of groupData.matches.slice(0,100))fragment.appendChild(bulletinComboResultRow(match,groupData.conditions));group.appendChild(fragment);if(groupData.matches.length>100){const more=document.createElement("div");more.className="bulletin-combo-empty";more.textContent="İlk 100 maç gösteriliyor. Toplam eşleşme: "+groupData.matches.length.toLocaleString("tr-TR");group.appendChild(more);}}
    results.appendChild(group);
  }
}
function initBulletinCombinationSearch() {
  const host=document.getElementById("bulletinComboConditions");if(!host||bulletinComboBound)return;bulletinComboBound=true;
  bulletinComboCreateCondition();
  document.getElementById("bulletinComboAdd")?.addEventListener("click",()=>{if(host.querySelectorAll(".bulletin-combo-condition").length>=8)return;bulletinComboCreateCondition();renderBulletinCombinationSearch();});
  for(const id of ["bulletinComboMode","bulletinComboLogic"])document.getElementById(id)?.addEventListener("change",renderBulletinCombinationSearch);
  host.addEventListener("input",renderBulletinCombinationSearch);host.addEventListener("change",renderBulletinCombinationSearch);
}

export function mackolikBultenFiltreleriniKur() {
  const wrap = document.getElementById("bulletinFilters");
  const leagueSelect = document.getElementById("bulletinLeagueFilter");
  if (!wrap || !leagueSelect) return;

  const leagues = [...new Set(MACKOLIK_BULTEN_MACLARI.map(match => match.league).filter(Boolean))].sort((a,b) => a.localeCompare(b,"tr"));
  MACKOLIK_SECILI_LIGLER = new Set([...MACKOLIK_SECILI_LIGLER].filter(league => leagues.includes(league)));
  leagueSelect.replaceChildren();

  const allOption = document.createElement("option");
  allOption.value = ""; allOption.textContent = "Tüm ligler (" + leagues.length + ")";
  leagueSelect.appendChild(allOption);
  for (const leagueName of leagues) {
    const option = document.createElement("option");
    option.value = leagueName; option.textContent = leagueName;
    leagueSelect.appendChild(option);
  }

  leagueSelect.value = "";
  wrap.style.display = "flex";

  const toggle = document.getElementById("bulletinLeagueToggle");
  const menu = document.getElementById("bulletinLeagueMenu");
  const search = document.getElementById("bulletinLeagueSearch");
  const options = document.getElementById("bulletinLeagueOptions");
  const label = document.getElementById("bulletinLeagueLabel");
  if (toggle && menu && search && options && label) {
    const updateLabel = () => {
      if (!MACKOLIK_SECILI_LIGLER.size) label.textContent = "Tüm ligler (" + leagues.length + ")";
      else if (MACKOLIK_SECILI_LIGLER.size === 1) label.textContent = [...MACKOLIK_SECILI_LIGLER][0];
      else label.textContent = MACKOLIK_SECILI_LIGLER.size + " lig seçildi";
    };
    const renderOptions = () => {
      const query = search.value.trim().toLocaleLowerCase("tr");
      options.replaceChildren();
      for (const leagueName of leagues) {
        if (query && !leagueName.toLocaleLowerCase("tr").includes(query)) continue;
        const option = document.createElement("label");
        option.className = "bulletin-league-option";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox"; checkbox.value = leagueName;
        checkbox.checked = MACKOLIK_SECILI_LIGLER.has(leagueName);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) MACKOLIK_SECILI_LIGLER.add(leagueName);
          else MACKOLIK_SECILI_LIGLER.delete(leagueName);
          updateLabel(); mackolikBulteniniGoster();
        });
        const text = document.createElement("span");
        text.textContent = leagueName;
        option.append(checkbox, text); options.appendChild(option);
      }
    };
    renderOptions(); updateLabel();

    toggle.onclick = null;
    toggle.onclick = () => {
      const open = menu.hidden;
      menu.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) { search.value = ""; renderOptions(); search.focus(); }
    };
    search.oninput = renderOptions;
    const selectAll = document.getElementById("bulletinLeagueSelectAll");
    const clear = document.getElementById("bulletinLeagueClear");
    if (selectAll) selectAll.onclick = () => { MACKOLIK_SECILI_LIGLER = new Set(leagues); renderOptions(); updateLabel(); mackolikBulteniniGoster(); };
    if (clear) clear.onclick = () => { MACKOLIK_SECILI_LIGLER.clear(); renderOptions(); updateLabel(); mackolikBulteniniGoster(); };
  }
  if (!wrap.dataset.bound) {
    leagueSelect.addEventListener("change", () => {
      MACKOLIK_SECILI_LIGLER = leagueSelect.value ? new Set([leagueSelect.value]) : new Set();
      mackolikBulteniniGoster();
    });
    document.addEventListener("click", event => {
      const picker = event.target.closest(".bulletin-league-picker");
      if (!picker) {
        const menu = document.getElementById("bulletinLeagueMenu");
        const toggle = document.getElementById("bulletinLeagueToggle");
        if (menu && toggle && !menu.hidden) { menu.hidden = true; toggle.setAttribute("aria-expanded", "false"); }
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      const menu = document.getElementById("bulletinLeagueMenu");
      const toggle = document.getElementById("bulletinLeagueToggle");
      if (menu && toggle && !menu.hidden) { menu.hidden = true; toggle.setAttribute("aria-expanded", "false"); toggle.focus(); }
    });
    wrap.dataset.bound = "1";
  }
}

/* =========================================================
   BÜLTEN GÖSTERİMİ — ÜLKEYE GÖRE AÇILIR KAPANIR AKORDEON
   ========================================================= */
export function mackolikBulteniniGoster() {
  const list = document.getElementById("bulletinList");
  const status = document.getElementById("bulletinStatus");
  const leagueSelect = document.getElementById("bulletinLeagueFilter");
  if (!list || !status) return;

  const selectedLeague = leagueSelect?.value || "";
  const hasLeaguePicker = Boolean(document.getElementById("bulletinLeagueOptions"));
  const visible = MACKOLIK_BULTEN_MACLARI.filter(match => {
    if (hasLeaguePicker) return !MACKOLIK_SECILI_LIGLER.size || MACKOLIK_SECILI_LIGLER.has(match.league);
    return !selectedLeague || match.league === selectedLeague;
  }).slice().sort((a, b) => {
    const ca = countryDisplay(a.country || "Diğer");
    const cb = countryDisplay(b.country || "Diğer");
    const countryOrder = String(ca).localeCompare(String(cb), "tr");
    if (countryOrder) return countryOrder;
    const leagueOrder = String(a.league || "").localeCompare(String(b.league || ""), "tr");
    if (leagueOrder) return leagueOrder;
    return (mackolikSaatNormalize(a.time) || "99:99").localeCompare(mackolikSaatNormalize(b.time) || "99:99");
  });

  list.replaceChildren();
  const bulkHint = document.createElement("div");
  bulkHint.className = "bulk-selection-hint";
  bulkHint.textContent = "Toplu analiz için maç kutularını seçin.";
  list.appendChild(bulkHint);

  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "bulletin-empty";
    empty.textContent = MACKOLIK_BULTEN_MACLARI.length
      ? "Seçilen lig ve saat aralığında maç bulunamadı."
      : "Seçilen tarihte listelenecek futbol maçı bulunamadı.";
    list.appendChild(empty);
  } else {
    const byCountry = new Map();
    for (const match of visible) {
      const country = countryDisplay(match.country || "Diğer");
      if (!byCountry.has(country)) byCountry.set(country, []);
      byCountry.get(country).push(match);
    }

    const fragment = document.createDocumentFragment();

    for (const [country, matches] of byCountry) {
      const liveCount = matches.filter(m => m.live).length;
      const isOpen = liveCount > 0 || byCountry.size === 1;

      const countryItem = document.createElement("div");
      countryItem.className = "acc-item bulletin-country" + (isOpen ? " open" : "");
      countryItem.dataset.country = country;

      const header = document.createElement("button");
      header.type = "button";
      header.className = "acc-header";
      header.setAttribute("aria-expanded", String(isOpen));

      const left = document.createElement("span");
      left.className = "acc-left";
      const arrow = document.createElement("span");
      arrow.className = "acc-arrow";
      arrow.textContent = "▸";
      const flag = flagImg(country);
      const name = document.createElement("span");
      name.className = "bulletin-country-name";
      name.textContent = country;
      left.append(arrow);
      if (flag) left.append(flag);
      left.append(name);

      const meta = document.createElement("span");
      meta.className = "acc-meta";
      meta.textContent = matches.length + " maç" + (liveCount ? " · " + liveCount + " canlı" : "");

      header.append(left, meta);

      header.addEventListener("click", () => {
        const open = countryItem.classList.toggle("open");
        header.setAttribute("aria-expanded", String(open));
      });

      const body = document.createElement("div");
      body.className = "acc-body";

      const byLeague = new Map();
      for (const match of matches) {
        if (!byLeague.has(match.league)) byLeague.set(match.league, []);
        byLeague.get(match.league).push(match);
      }

      for (const [leagueName, leagueMatches] of byLeague) {
        const group = document.createElement("section");
        group.className = "bulletin-group";
        const league = document.createElement("div");
        league.className = "bulletin-league";
        league.textContent = leagueName + " · " + leagueMatches[0].date;
        group.appendChild(league);

        for (const match of leagueMatches) {
          const matchRow = buildBulletinMatchRow(match);
          group.appendChild(matchRow);
          if (matchRow._marketDetails) group.appendChild(matchRow._marketDetails);
        }
        body.appendChild(group);
      }

      countryItem.append(header, body);
      fragment.appendChild(countryItem);
    }

    list.appendChild(fragment);
  }

  const total = MACKOLIK_BULTEN_MACLARI.length.toLocaleString("tr-TR");
  const shown = visible.length.toLocaleString("tr-TR");
  status.textContent = "İddaa.com bülteni alındı · " + total + " futbol maçı · Gösterilen " + shown;
  initBulletinCombinationSearch();
  renderBulletinCombinationSearch();
}

function buildBulletinMatchRow(match) {
  const row = document.createElement("article");
  row.className = "bulletin-match";
  const meta = document.createElement("div");
  meta.className = "bulletin-meta";
  meta.textContent = match.time || "—";
  if (match.live) {
    row.classList.add("is-live");
    const live = document.createElement("span");
    live.className = "bulletin-match-live";
    live.textContent = "Canlı";
    meta.appendChild(live);
  }

  const teams = document.createElement("div");
  teams.className = "bulletin-teams bulletin-teams-expand";
  teams.textContent = match.home + " - " + match.away;
  teams.title = "Tüm maç oranlarını göster";
  teams.setAttribute("role", "button");
  teams.setAttribute("tabindex", "0");
  teams.setAttribute("aria-expanded", String(BULLETIN_EXPANDED_MATCH_IDS.has(String(match.id))));
  teams.setAttribute("aria-label", teams.textContent + " · Tüm oranları göster");
  const marketDetails = buildBulletinMatchMarkets(match);
  const toggleMarketDetails = () => {
    const opening = marketDetails.hidden;
    marketDetails.hidden = !opening;
    if (opening) BULLETIN_EXPANDED_MATCH_IDS.add(String(match.id));
    else BULLETIN_EXPANDED_MATCH_IDS.delete(String(match.id));
    teams.setAttribute("aria-expanded", String(opening));
    teams.title = opening ? "Maç oranlarını gizle" : "Tüm maç oranlarını göster";
  };
  teams.addEventListener("click", toggleMarketDetails);
  teams.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggleMarketDetails(); }
  });

  const matchOdds = match.odds && typeof match.odds === "object" ? match.odds : {};
  const hasOdds = [matchOdds.MS1, matchOdds.MSX, matchOdds.MS2].some(Boolean);
  let odds;
  if (hasOdds) {
    odds = document.createElement("div");
    odds.className = "bulletin-odds";
    for (const [index, value] of [matchOdds.MS1, matchOdds.MSX, matchOdds.MS2].entries()) {
      const key = ["MS1", "MSX", "MS2"][index];
      const item = document.createElement("div");
      item.className = "bulletin-odd";
      const itemValue = document.createElement("strong");
      itemValue.className = "bulletin-odd-value";
      itemValue.textContent = value || "—";
      item.appendChild(itemValue);
      const change = match.oddsChanges?.[key];
      if (change) {
        const indicator = document.createElement("span");
        indicator.className = "bulletin-odds-change odds-" + change.direction;
        indicator.textContent = (change.direction === "up" ? "↑ " : "↓ ") + change.from + " → " + change.to;
        item.appendChild(indicator);
      }
      odds.appendChild(item);
    }
  } else {
    odds = document.createElement("div");
    odds.className = "bulletin-no-odds";
    odds.textContent = "Oran yok";
  }

  const pick = document.createElement("input");
  pick.type = "checkbox";
  pick.className = "bulletin-pick";
  pick.setAttribute("aria-label", match.home + " - " + match.away + " maçını toplu analize ekle");
  pick.title = "Toplu analize ekle";
  pick.checked = MACKOLIK_SECILI_MACLAR.has(String(match.id));
  pick.addEventListener("change", () => mackolikBultenSecimDegistir(match, pick));

  const select = document.createElement("button");
  select.type = "button";
  select.className = "btn-primary btn-sm bulletin-single-analyze";
  select.textContent = "Tekli Analiz";
  select.title = "Bu maçın oranlarını analiz et";
  select.addEventListener("click", () => mackolikBultenMaciniSec(match, select));

  const compare = document.createElement("button");
  compare.type = "button";
  compare.className = "btn-secondary btn-sm compare-match-button";
  compare.dataset.matchId = String(match.id);
  compare.textContent = "Arşivde Ara";
  compare.setAttribute("aria-pressed", "false");
  compare.addEventListener("click", () => void applyBulletinMatchOdds(match));

  const selectWrap = document.createElement("div");
  selectWrap.className = "bulletin-select-wrap";
  selectWrap.append(select, compare, pick);
  row.append(meta, teams, odds, selectWrap);
  row._marketDetails = marketDetails;
  return row;
}

function buildBulletinMatchMarkets(match) {
  const panel = document.createElement("section");
  panel.className = "bulletin-match-markets";
  panel.hidden = !BULLETIN_EXPANDED_MATCH_IDS.has(String(match.id));
  panel.setAttribute("aria-label", match.home + " - " + match.away + " tüm oranları");
  const heading = document.createElement("div");
  heading.className = "bulletin-match-markets-heading";
  const title = document.createElement("strong");
  title.textContent = "Tüm maç oranları";
  const source = document.createElement("span");
  source.textContent = "İddaa.com · " + (Array.isArray(match.markets) ? match.markets.length : 0) + " market";
  heading.append(title, source);
  panel.appendChild(heading);

  const rawMarkets = Array.isArray(match.markets) ? match.markets : [];
  const groups = [];
  for (const market of rawMarkets) {
    const marketTitle = bulletinMarketDisplayName(market);
    const line = String(market.sov ?? market.line ?? market.handicap ?? market.h ?? market.hv ?? "").replace(/\.0$/,"").trim();
    const displayTitle = line && marketTitle.includes(line) ? marketTitle : marketTitle + (line ? " · " + line : "");
    const outcomes = (Array.isArray(market.o) ? market.o : []).map(outcome => {
      const value = Number(String(outcome.odd ?? "").replace(",", "."));
      return { name: bulletinMarketOutcomeName(market, outcome), odd: Number.isFinite(value) && value > 1 ? value.toFixed(2) : "" };
    }).filter(outcome => outcome.odd);
    if (outcomes.length) groups.push({ title: displayTitle, outcomes });
  }

  if (!groups.length) {
    const odds = match.odds && typeof match.odds === "object" ? match.odds : {};
    for (const [key, value] of Object.entries(odds)) {
      const number = Number(String(value ?? "").replace(",", "."));
      if (Number.isFinite(number) && number > 1) groups.push({ title: bulletinComboMarketLabel(key), outcomes: [{ name: "Oran", odd: number.toFixed(2) }] });
    }
  }
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.className = "bulletin-match-markets-empty";
    empty.textContent = "Bu maç için market oranı bulunamadı.";
    panel.appendChild(empty);
    return panel;
  }
  const grid = document.createElement("div");
  grid.className = "bulletin-match-markets-grid";
  for (const group of groups) {
    const card = document.createElement("section");
    card.className = "bulletin-market-card";
    const marketName = document.createElement("h4");
    marketName.textContent = group.title;
    const outcomes = document.createElement("div");
    outcomes.className = "bulletin-market-outcomes";
    for (const outcome of group.outcomes) {
      const item = document.createElement("div");
      item.className = "bulletin-market-outcome";
      const name = document.createElement("span");
      name.textContent = outcome.name;
      const odd = document.createElement("strong");
      odd.textContent = outcome.odd;
      item.append(name, odd);
      outcomes.appendChild(item);
    }
    card.append(marketName, outcomes);
    grid.appendChild(card);
  }
  panel.appendChild(grid);
  return panel;
}

export async function mackolikBulteniniCek({ silent = false } = {}) {
  const button = document.getElementById("bulletinLoadBtn");
  const status = document.getElementById("bulletinStatus");
  const list = document.getElementById("bulletinList");
  const dateInput = document.getElementById("bulletinDate");
  if (button) button.disabled = true;
  if (status && !silent) status.textContent = "İddaa.com bülteni alınıyor...";
  if (list) { list.style.display = "grid"; if (!silent) list.replaceChildren(); }
  if (!dateInput || !list) { if (status) status.textContent = "Bülten alanları bulunamadı."; if (button) button.disabled = false; return; }
  if (!silent) {
    MACKOLIK_SECILI_MACLAR.clear();
    const bulkToolbar = document.getElementById("bulkToolbar");
    const bulkPanel = document.getElementById("bulkRecommendations");
    if (bulkToolbar) bulkToolbar.style.display = "none";
    if (bulkPanel) { bulkPanel.style.display = "none"; bulkPanel.replaceChildren(); }
  }
  try {
    if (!dateInput.value) {
      const now = new Date();
      dateInput.value = [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
    }
    const selectedDate = dateInput.value;
    const matches = await fetchBulletin({ date: selectedDate });
    const unique = new Map(matches.map(match => [String(match.id), match]));
    const updatedMatches = mackolikOranDegisimleriniHesapla(MACKOLIK_BULTEN_MACLARI, [...unique.values()]);
    setMackolikBultenMaclari(updatedMatches);
    if (!silent) mackolikBultenFiltreleriniKur();
    mackolikBulteniniGoster();
    const updatedAt = document.getElementById("bulletinLastUpdated");
    if (updatedAt) updatedAt.textContent = "Son güncelleme: " + new Date().toLocaleTimeString("tr-TR", { hour12: false });
    if (!isLiveUpdateActive()) startLiveUpdate(() => mackolikBulteniniCek({ silent: true }), 60000);
    mackolikCanliDurumunuGuncelle();
    if (status) status.textContent = "İddaa.com bülteni alındı · " + unique.size.toLocaleString("tr-TR") + " futbol maçı";
  } catch (error) {
    const empty = document.createElement("div");
    empty.className = "bulletin-empty";
    empty.textContent = "İddaa.com bülteni alınamadı: " + error.message;
    if (!silent) list.replaceChildren(empty);
    if (status) status.textContent = silent ? "Otomatik yenileme başarısız · Son veri korunuyor" : "İddaa bağlantı hatası";
  } finally {
    if (button) button.disabled = false;
  }
}

export function mackolikBultenSecimDegistir(match, checkbox) {
  const id = String(match.id);
  if (checkbox.checked && !MACKOLIK_SECILI_MACLAR.has(id) && MACKOLIK_SECILI_MACLAR.size >= 25) {
    checkbox.checked = false;
    const status = document.getElementById("bulkStatus");
    if (status) status.textContent = "En fazla 25 maç seçebilirsiniz.";
    return;
  }
  if (checkbox.checked) MACKOLIK_SECILI_MACLAR.add(id);
  else MACKOLIK_SECILI_MACLAR.delete(id);

  const toolbar = document.getElementById("bulkToolbar");
  const button = document.getElementById("bulkAnalyzeBtn");
  const status = document.getElementById("bulkStatus");
  const count = MACKOLIK_SECILI_MACLAR.size;
  if (toolbar) toolbar.style.display = count ? "flex" : "none";
  if (button) {
    button.disabled = count === 0;
    button.textContent = "Seçilenleri Toplu Analiz Et (" + count + ")";
  }
  if (status) status.textContent = count + " maç seçildi · En fazla 25 maç";
}

export function mackolikBultenSecimleriniTemizle({ clearResults = true } = {}) {
  MACKOLIK_SECILI_MACLAR.clear();
  document.querySelectorAll(".bulletin-pick").forEach(checkbox => { checkbox.checked = false; });

  const toolbar = document.getElementById("bulkToolbar");
  const runButton = document.getElementById("bulkAnalyzeBtn");
  const status = document.getElementById("bulkStatus");
  if (toolbar) toolbar.style.display = "none";
  if (runButton) { runButton.disabled = true; runButton.textContent = "Seçilenleri Toplu Analiz Et (0)"; }
  if (status) status.textContent = "0 maç seçildi · En fazla 25 maç";
  const progress = document.getElementById("bulkProgress");
  if (progress) progress.hidden = true;

  if (clearResults) {
    const output = document.getElementById("bulkRecommendations");
    if (output) { output.replaceChildren(); output.style.display = "none"; }
    setMackolikTopluAnalizSonuclari([]);
  }
}

export function mackolikTopluAnalizTemizle() {
  mackolikBultenSecimleriniTemizle();
  const status = document.getElementById("bulkStatus");
  if (status) status.textContent = "Toplu analiz sonuçları ve maç seçimleri temizlendi.";
}

export function formatMackolikTopluSure(startedAt, endedAt = performance.now()) {
  const elapsedMs = Math.max(0, Number(endedAt) - Number(startedAt));
  const totalSeconds = elapsedMs / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(1).replace(".", ",").padStart(4, "0");
  return minutes + " dk " + seconds + " sn";
}

export function bulkIlerlemeGuncelle(completed, total, label = "") {
  const progress = document.getElementById("bulkProgress");
  const track = progress?.querySelector(".bulk-progress-track");
  const bar = document.getElementById("bulkProgressBar");
  const text = document.getElementById("bulkProgressText");
  const percentText = document.getElementById("bulkProgressPercent");
  const safeTotal = Math.max(1, Number(total) || 1);
  const safeCompleted = Math.max(0, Math.min(safeTotal, Number(completed) || 0));
  const percent = Math.round((safeCompleted / safeTotal) * 100);
  if (progress) progress.hidden = false;
  if (bar) bar.style.width = percent + "%";
  if (track) track.setAttribute("aria-valuenow", String(percent));
  if (percentText) percentText.textContent = percent + "%";
  if (text) text.textContent = label || safeCompleted + " / " + safeTotal + " maç tamamlandı";
}

export async function mackolikSecilenleriTopluAnalizEt() {
  const secilenler=MACKOLIK_BULTEN_MACLARI.filter(match=>MACKOLIK_SECILI_MACLAR.has(String(match.id)));
  if(!secilenler.length)return;
  const analysisStartedAt = performance.now();
  const runButton=document.getElementById("bulkAnalyzeBtn");
  const status=document.getElementById("bulkStatus");
  const output=document.getElementById("bulkRecommendations");
  const results=[];
  window.FIRO_TOPLU_REF_CHECK_IDS=Array.from(document.querySelectorAll(".ref-check:checked")).map(box=>box.id);
  runButton.disabled=true;
  output.replaceChildren();
  output.style.display="block";

  const head=document.createElement("div");
  head.className="recommendation-head";
  const heading=document.createElement("div");
  heading.className="recommendation-title";
  heading.textContent="Toplu Analiz – Eşleşme Sayısına Göre Market Tercihleri";
  const subtitle=document.createElement("div");
  subtitle.className="recommendation-subtitle";
  subtitle.textContent="Her market kendi içinde taranır: önce seçili oranların tamamı, sonra bir eksik, ardından daha küçük kombinasyonlar. Her kombinasyon için birebir eşleşme önceliklidir; birebir yoksa ±0,05 tolerans kullanılır. Tercihler %95 Wilson alt sınırına göre karşılaştırılır.";
  head.append(heading,subtitle);
  output.appendChild(head);
  showSkeleton(output, Math.min(secilenler.length, 4));

  const wilsonAltSiniri = window.EXOR.stats.wilsonLower;

  window.FIRO_TOPLU_ANALIZ_AKTIF=true;
  showProgress("Toplu analiz başlıyor...", secilenler.length);
  bulkIlerlemeGuncelle(0, secilenler.length, "Toplu analiz hazırlanıyor...");
  try {
    for(let i=0;i<secilenler.length;i++) {
      const match=secilenler[i];
      await updateProgress(i, secilenler.length, "Hazırlanıyor: " + match.home + " - " + match.away);
      if(status)status.textContent=(i+1)+"/"+secilenler.length+" analiz ediliyor · "+match.home+" - "+match.away;
      bulkIlerlemeGuncelle(i, secilenler.length, (i + 1) + " / " + secilenler.length + " maç analiz ediliyor · " + match.home + " - " + match.away);
      const panel=document.getElementById("matchRecommendations");
      if(panel){panel.replaceChildren();panel.style.display="none";panel._bulkOneriler=[];panel._bulkOneriGruplari=[];}
      await mackolikBultenMaciniSec(match,{disabled:false},{silent:true});
      let aiPrediction = null;
      const predictionOdds = Object.fromEntries([
        "MS1","MSX","MS2","IY1","IYX","IY2",
        "IY05Alt","IY05Ust","A05Alt","A05Ust",
        "A15Alt","A15Ust","A25Alt","A25Ust",
        "A35Alt","A35Ust","KGVar","KGYok"
      ].map(key => [key, document.getElementById("ref" + key)?.value || ""]));

      try {
        const predict = window.EXOR?.mlModel?.predictMatch;
        if (typeof predict === "function") {
          aiPrediction = predict({ home: match.home, away: match.away, odds: predictionOdds });
        }
      } catch (predictionError) {
        console.warn("[EXOR AI] MS tahmini üretilemedi:", match.home, match.away, predictionError);
      }

      try {
        const multiMarketPrediction = await predictMultiMarketMatch(CSV_ROWS, {
          home: match.home,
          away: match.away,
          odds: { MS1: predictionOdds.MS1, MSX: predictionOdds.MSX, MS2: predictionOdds.MS2 }
        });
        aiPrediction = {
          ...(aiPrediction || {}),
          markets: multiMarketPrediction.markets,
          multiMarketStatus: "ready"
        };
      } catch (predictionError) {
        console.warn("[EXOR AI] Çok marketli toplu tahmin üretilemedi:", match.home, match.away, predictionError);
        aiPrediction = {
          ...(aiPrediction || {}),
          multiMarketStatus: "unavailable",
          multiMarketError: predictionError.message
        };
      }
      const panelAfter=document.getElementById("matchRecommendations");
      await updateProgress(i + 1, secilenler.length, "Tamamlandı: " + match.home + " - " + match.away);
      bulkIlerlemeGuncelle(i + 1, secilenler.length, (i + 1) + " / " + secilenler.length + " maç tamamlandı");
      const rawCohorts=panelAfter&&Array.isArray(panelAfter._bulkOneriGruplari)?panelAfter._bulkOneriGruplari:[];
      const cohorts=rawCohorts.map(cohort=>{
        const convert=item=>{
          const count=Number(item.count)||0;
          const percent=Number(item.percent);
          const hits=Number.isFinite(Number(item.hits))?Number(item.hits):Math.round(percent*count/100);
          const currentOdds=mackolikTopluOranOku(item.market||"",item.choice||"");
          const interval=window.EXOR.stats.wilsonInterval(hits,count);
          const lower=interval?interval[0].toFixed(1).replace(".",","):"";
          const upper=interval?interval[1].toFixed(1).replace(".",","):"";
          return {
            market:item.market||"",choice:item.choice||"",percent,count,hits,currentOdds,
            meta:hits.toLocaleString("tr-TR")+" isabet / "+count.toLocaleString("tr-TR")+" geçerli maç · "+(item.method||""),
            extra:[count?"Örneklem: "+firoOrneklemDegerlendir(count).label+" ("+firoOrneklemDegerlendir(count).note+") · %95 Wilson aralığı: %"+lower+"–%"+upper:"",Number.isFinite(item.noVigPercent)?"Marjsız piyasa: %"+item.noVigPercent.toFixed(1).replace(".",",")+" · Tarihsel fark: "+(item.edgePercent>0?"+":"")+item.edgePercent.toFixed(1).replace(".",",")+" yüzde puan":""] .filter(Boolean),
            matchType:cohort.matchedCount+"/"+cohort.selectedCount+" oran eşleşmesi",
            method:item.method||"",confidence:count?"%"+lower+"–%"+upper:"",
            noVigPercent:item.noVigPercent,edgePercent:item.edgePercent,matchLevel:cohort.matchedCount,selectedCount:cohort.selectedCount,cohortMatchCount:cohort.matchCount
          };
        };
        const valid=item=>Number.isFinite(Number(item.percent))&&Number.isFinite(Number(item.count))&&Number(item.count)>0;
        const hasCurrentOdds=item=>Number.isFinite(Number(item.currentOdds))&&Number(item.currentOdds)>1;
        return {
          matchedCount:cohort.matchedCount,selectedCount:cohort.selectedCount,matchCount:cohort.matchCount,
          subset:Array.isArray(cohort.subset)?cohort.subset.slice():[],
          scope:cohort.scope||"market",marketId:cohort.marketId||"",marketTitle:cohort.marketTitle||"",marketChoice:cohort.marketChoice||"",
          jointEligible:cohort.jointEligible!==false,
          validCount:Number(cohort.validCount)||0,jointHits:Number(cohort.jointHits)||0,jointPercent:Number(cohort.jointPercent)||0,
          recommendations:(Array.isArray(cohort.recommendations)?cohort.recommendations:[]).map(convert).filter(item=>valid(item)&&hasCurrentOdds(item)),
          allRecommendations:(Array.isArray(cohort.allRecommendations)?cohort.allRecommendations:[]).map(convert).filter(item=>valid(item)&&hasCurrentOdds(item))
        };
      }).filter(cohort=>cohort.recommendations.length>0);
      const recommendations=cohorts.flatMap(cohort=>cohort.recommendations);
      const allRecommendations=cohorts.flatMap(cohort=>cohort.allRecommendations);
      if(!recommendations.length) {
        results.push({match,failed:true,reason:"Seçilen oranlarla eşleşen geçmiş maçlarda güncel oranı bulunan geçerli market tercihi bulunamadı.",recommendations:[],allRecommendations:[],cohorts,aiPrediction});
      } else {
        results.push({match,failed:false,recommendations,allRecommendations,cohorts,aiPrediction});
      }
    }

    setMackolikTopluAnalizSonuclari(results.map(group=>({
      ...group,
      recommendations:(group.recommendations||[]).map(item=>({...item})),
      allRecommendations:(group.allRecommendations||group.recommendations||[]).map(item=>({...item})),
      aiPrediction:group.aiPrediction?{...group.aiPrediction,probabilities:Array.from(group.aiPrediction.probabilities||[])}:null,
      cohorts:(group.cohorts||[]).map(cohort=>({...cohort,recommendations:cohort.recommendations.map(item=>({...item})),allRecommendations:cohort.allRecommendations.map(item=>({...item}))}))
    })));

    const globalTopFive = results
      .filter(group => !group.failed)
      .flatMap(group => {
        const matchName = [group.match?.home, group.match?.away].filter(Boolean).join(" - ");
        return buildBulkResultRow(group).ranked.map(item => ({ ...item, matchName, match: group.match }));
      })
      .sort((a, b) => b.averagePercent - a.averagePercent || b.count - a.count || b.archivePercent - a.archivePercent)
      .slice(0, 5);

    const exportButton=document.createElement("button");
    exportButton.type="button";exportButton.className="btn-success btn-sm bulk-export-btn";
    exportButton.textContent="EXCEL KAYDET";exportButton.addEventListener("click",mackolikTopluXlsxIndir);head.appendChild(exportButton);
    const clearButton=document.createElement("button");
    clearButton.type="button";clearButton.className="btn-secondary btn-sm bulk-clear-btn";
    clearButton.textContent="Temizle";clearButton.addEventListener("click",mackolikTopluAnalizTemizle);head.appendChild(clearButton);

    let totalPicks=0,totalCohorts=0;
    for(const group of results) { totalCohorts += (group.cohorts || []).length; totalPicks += (group.recommendations || []).length; }
    hideSkeleton(output);
    const resultsTableHost=document.createElement("div");
    resultsTableHost.className="bulk-results-table-host";
    output.appendChild(resultsTableHost);
    renderBulkResultsTable(resultsTableHost,results);
    const completed=results.filter(group=>!group.failed).length;
    const summary=document.createElement("div");summary.className="recommendation-subtitle";summary.style.marginTop="12px";
    const durationText = formatMackolikTopluSure(analysisStartedAt);
    summary.textContent=secilenler.length+" maç analiz edildi · "+completed+" maçta eşleşme grubu bulundu · "+totalCohorts+" ayrı eşleşme grubu · "+totalPicks+" tercih gösterildi · Süre: "+durationText+". Her grubun örneklemi bağımsızdır.";
    output.appendChild(summary);

    const recommendationPanel=document.getElementById("matchRecommendations");
    if(recommendationPanel) {
      recommendationPanel.replaceChildren();
      recommendationPanel.style.display="block";
      const recHead=document.createElement("div"); recHead.className="recommendation-head";
      const recTitle=document.createElement("div"); recTitle.className="recommendation-title"; recTitle.textContent="Toplu Analizin Genel İlk 5 Tercihi";
      const recSubtitle=document.createElement("div"); recSubtitle.className="recommendation-subtitle"; recSubtitle.textContent="Sıralama, Arşiv ve EXOR AI olasılıklarının eşit ağırlıklı ortalamasına göredir. Her kartta iki kaynak ve ortalama ayrı gösterilir.";
      recHead.append(recTitle,recSubtitle); recommendationPanel.appendChild(recHead);

      if(!globalTopFive.length) {
        const empty=document.createElement("div"); empty.className="recommendation-empty"; empty.textContent="Arşiv ve EXOR AI verisi birlikte bulunan geçerli tercih yok."; recommendationPanel.appendChild(empty);
      } else {
        const recList=document.createElement("div"); recList.className="recommendation-list";
        globalTopFive.forEach((item,rank)=>{
          const card=document.createElement("article");
          card.className="recommendation-item rank-"+(rank+1)+" "+firoMarketTone(item.market)+" "+firoProbabilityTone(item.averagePercent);
          const matchName=document.createElement("div"); matchName.className="recommendation-match"; matchName.textContent=item.matchName;
          const marketName=document.createElement("div"); marketName.className="recommendation-market"; marketName.textContent=item.market;
          const choice=document.createElement("div"); choice.className="recommendation-choice"; choice.textContent=item.choice;
          const percent=document.createElement("div"); percent.className="recommendation-percent"; percent.textContent="ORTALAMA %"+item.averagePercent.toFixed(1).replace(".",",");
          const meta=document.createElement("div"); meta.className="recommendation-meta";
          meta.textContent="Arşiv %"+item.archivePercent.toFixed(1).replace(".",",")+" · EXOR AI %"+item.aiPercent.toFixed(1).replace(".",",")+" · "+item.count.toLocaleString("tr-TR")+" arşiv eşleşmesi";
          card.append(matchName,marketName,choice,percent,meta); recList.appendChild(card);
        });
        recommendationPanel.appendChild(recList);
      }
    }
    if(status)status.textContent="Toplu analiz tamamlandı · "+completed+"/"+secilenler.length+" maçta eşleşme grubu bulundu · "+totalCohorts+" eşleşme kartı · "+totalPicks+" tercih gösterildi · Süre: "+durationText;
    await exorAnalizTopluGecmisineEkle(secilenler,{completed,cohorts:totalCohorts,picks:totalPicks},globalTopFive);
  } catch(error) {
    hideSkeleton(output);
    if(status)status.textContent="Toplu analiz durdu: "+error.message+" · Geçen süre: "+formatMackolikTopluSure(analysisStartedAt);
  } finally {
    hideSkeleton(output);
    hideProgress();
    const completedLabel = document.getElementById("bulkProgressText");
    if (completedLabel) completedLabel.textContent = "Toplu analiz tamamlandı";
    window.FIRO_TOPLU_ANALIZ_AKTIF=false;
    window.FIRO_TOPLU_FILTR_KEYS=null;
    window.FIRO_TOPLU_REF_CHECK_IDS=null;
    runButton.disabled=false;
  }
}

export async function mackolikBultenMaciniSec(match, button, options = {}) {
  const status = document.getElementById("bulletinStatus");
  if (button) button.disabled = true;
  if (status) status.textContent = match.home + " - " + match.away + " İddaa.com oranları aktarılıyor...";
  try {
    const refCheckboxes = Array.from(document.querySelectorAll(".ref-check"));
    if (window.FIRO_TOPLU_ANALIZ_AKTIF && Array.isArray(window.FIRO_TOPLU_REF_CHECK_IDS)) {
      applyBulkRefCheckSnapshot(refCheckboxes, window.FIRO_TOPLU_REF_CHECK_IDS);
    }
    const selectedMarketKeys = new Set(Array.from(document.querySelectorAll(".market-fetch-check:checked")).map(box => box.dataset.marketId));
    const allowAllMarkets = selectedMarketKeys.size === 0;
    document.querySelectorAll('[id^="ref"]').forEach(input => {
      if (input && "value" in input && input.id !== "refEvSahibi" && input.id !== "refDeplasman") input.value = "";
    });
    const evInput = document.getElementById("refEvSahibi");
    const depInput = document.getElementById("refDeplasman");
    const urlInput = document.getElementById("url");
    if (evInput) evInput.value = match.home;
    if (depInput) depInput.value = match.away;
    if (urlInput) urlInput.value = "https://www.iddaa.com/program";
    const odds = match.odds && typeof match.odds === "object" ? match.odds : {};
    // Sabit ve birleşik market listesi tutmak yerine, eşleşmede gerçekten
    // oranı bulunan tüm anahtarları mevcut analiz alanlarına aktar.
    const inputKeys = Object.keys(odds).filter(key => {
      const input = document.getElementById("ref" + key);
      return input && "value" in input;
    });
    for (const key of inputKeys) {
      const input = document.getElementById("ref" + key);
      if (!input) continue;
      const allowed = allowAllMarkets || selectedMarketKeys.has(key);
      if (allowed && odds[key]) input.value = String(odds[key]);
    }
    if (window.FIRO_TOPLU_ANALIZ_AKTIF) window.FIRO_TOPLU_FILTR_KEYS = null;
    const available = inputKeys.filter(key => {
      const input = document.getElementById("ref" + key);
      return input && input.value && Number(input.value.replace(",", ".")) > 1;
    }).length;
    if (!available) throw new Error("İddaa.com bülteninde bu maç için seçili market oranı bulunamadı.");
    if (evInput) evInput.value = match.home;
    if (depInput) depInput.value = match.away;
    durumMesajiGoster("İddaa.com bülteninden " + available + " oran aktarıldı. Tarihsel analiz başlatılıyor...", "status-msg status-ok");
    if (status) status.textContent = "İddaa oranları aktarıldı · " + available + " oran · " + match.league;
    if (!options.silent) document.getElementById("macSonuclari")?.scrollIntoView({ behavior: "smooth", block: "start" });
    await eslestir(match);
  } catch (error) {
    const detail = error?.message || String(error || "Bilinmeyen hata");
    console.error("[EXOR Tekli Analiz] Bülten maçı seçilemedi:", error);
    if (status) status.textContent = "Tekli analiz başlatılamadı: " + detail;
    durumMesajiGoster("Tekli analiz başlatılamadı: " + detail, "status-msg status-err");
  } finally {
    if (button) button.disabled = false;
  }
}