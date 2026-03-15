const { addonBuilder, serveHTTP } = require("stremio-addon-sdk");
const axios = require("axios");
const srt = require("srt-parser-2");
const NodeCache = require("node-cache");

const cache = new NodeCache({ stdTTL: 3600 });
const LT = ["https://lt.vern.cc","https://translate.terraprint.co","https://libretranslate.com"];
const OS_KEY = process.env.OS_KEY || "uyFLGGGud04f0Uxfh7CrlWMgeXbz0wEi";

const manifest = {
  id: "tr.subtitle.translator",
  version: "1.0.0",
  name: "🇹🇷 Türkçe Altyazı",
  description: "İngilizce altyazıları Türkçeye çevirir",
  logo: "https://upload.wikimedia.org/wikipedia/commons/b/b4/Flag_of_Turkey.svg",
  resources: ["subtitles"],
  types: ["movie","series"],
  idPrefixes: ["tt"],
  catalogs: []
};

const builder = new addonBuilder(manifest);

async function translate(text) {
  if (!text || !text.trim()) return text;
  for (const url of LT) {
    try {
      const r = await axios.post(`${url}/translate`, { q: text.slice(0,1000), source:"en", target:"tr", format:"text" }, { timeout: 10000 });
      if (r.data?.translatedText) return r.data.translatedText;
    } catch {}
  }
  return text;
}

async function translateAll(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i++) {
    out.push(await translate(texts[i]));
    if ((i+1) % 3 === 0) await new Promise(r => setTimeout(r, 150));
  }
  return out;
}

async function getFileId(imdbId, season, episode) {
  try {
    const p = { imdb_id: imdbId.replace("tt",""), languages:"en" };
    if (season) p.season_number = season;
    if (episode) p.episode_number = episode;
    const r = await axios.get("https://api.opensubtitles.com/api/v1/subtitles", { params: p, headers: { "Api-Key": OS_KEY, "Content-Type":"application/json", "User-Agent":"StremioTR v1" }, timeout: 10000 });
    const best = (r.data?.data||[]).find(s => s.attributes?.language==="en" && s.attributes?.files?.[0]?.file_id);
    return best?.attributes?.files?.[0]?.file_id || null;
  } catch { return null; }
}

async function downloadSrt(fileId) {
  try {
    const r = await axios.post("https://api.opensubtitles.com/api/v1/download", { file_id: fileId }, { headers: { "Api-Key": OS_KEY, "Content-Type":"application/json", "User-Agent":"StremioTR v1" }, timeout: 10000 });
    const url = r.data?.link;
    if (!url) return null;
    const dl = await axios.get(url, { responseType:"text", timeout: 15000 });
    return dl.data;
  } catch { return null; }
}

builder.defineSubtitlesHandler(async ({ id }) => {
  try {
    const [imdbId, season, episode] = id.split(":");
    const key = `${imdbId}_${season}_${episode}`;
    const cached = cache.get(key);
    if (cached) return { subtitles: cached };

    const fileId = await getFileId(imdbId, season, episode);
    if (!fileId) return { subtitles: [] };
    const srtContent = await downloadSrt(fileId);
    if (!srtContent) return { subtitles: [] };

    const parser = new srt.default();
    const entries = parser.fromSrt(srtContent);
    if (!entries?.length) return { subtitles: [] };

    const texts = entries.map(e => e.text.replace(/<[^>]+>/g,"").trim());
    const translated = await translateAll(texts);

    const lines = ["WEBVTT",""];
    entries.forEach((e,i) => {
      lines.push(String(e.id));
      lines.push(`${e.startTime.replace(",",".")} --> ${e.endTime.replace(",",".")}`);
      lines.push(translated[i]||e.text);
      lines.push("");
    });

    const vtt = lines.join("\n");
    const dataUrl = `data:text/vtt;base64,${Buffer.from(vtt,"utf-8").toString("base64")}`;
    const result = [{ id:`tr-${key}`, url: dataUrl, lang:"tur" }];
    cache.set(key, result);
    return { subtitles: result };
  } catch(e) {
    console.error(e.message);
    return { subtitles: [] };
  }
});

const PORT = process.env.PORT || 7000;
serveHTTP(builder.getInterface(), { port: PORT });
console.log(`Çalışıyor: ${PORT}`);
