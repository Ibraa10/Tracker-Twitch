// Radar à codes Gil2 – écoute le chat Twitch (lecture seule, anonyme)
// et envoie chaque nouveau code sur ton téléphone via ntfy.
// Aucune dépendance : nécessite Node 22+ (WebSocket intégré).

const CHANNELS  = (process.env.CHANNELS || process.env.CHANNEL || "gil2_, edouardotv")
                    .toLowerCase().split(",").map(s => s.trim().replace(/^#/, "")).filter(Boolean);
// jolis noms pour les notifications
const NAMES = { "gil2_": "Gil2", "edouardotv": "Edouardo" };
const nameOf = ch => NAMES[ch] || ch;
const TOPIC     = process.env.NTFY_TOPIC;                       // secret GitHub
const NTFY      = process.env.NTFY_SERVER || "https://ntfy.sh";
const MINUTES   = Number(process.env.DURATION_MINUTES || 330);  // durée d'écoute
const SITE      = process.env.SITE_URL || "https://www.gil2-cards.com/";
const KEYWORDS  = (process.env.KEYWORDS || "code, gil2-cards, gil2cards, gil2 cards")
                    .toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
const EXTRA     = (process.env.EXTRA_USERS || "nightbot, streamelements, moobot, fossabot, wizebot")
                    .toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
const START_PING = (process.env.NOTIFY_START || "true") === "true";
const DEBUG = (process.env.DEBUG || "true") === "true";   // journalise les messages de staff + badges (logs only)

const DISCORD_WEBHOOK = process.env.DISCORD_WEBHOOK;        // optionnel : URL de webhook Discord
const DISCORD_USER    = process.env.DISCORD_USER_ID;       // optionnel : pour un @mention sur les codes

if (!TOPIC && !DISCORD_WEBHOOK) { console.error("❌ Aucun canal configuré (NTFY_TOPIC ou DISCORD_WEBHOOK)."); process.exit(1); }

// ---------- envoi des notifications (ntfy + Discord en parallèle) ----------
async function push(opts) {
  await Promise.all([pushNtfy(opts), pushDiscord(opts)]);
}
async function pushNtfy({ title, message, priority = "high", tags = "rotating_light", click = SITE }) {
  if (!TOPIC) return;
  try {
    const r = await fetch(`${NTFY}/${encodeURIComponent(TOPIC)}`, {
      method: "POST",
      body: message,
      signal: AbortSignal.timeout(10000),
      headers: {
        "Title": encodeHeader(title),
        "Priority": priority,
        "Tags": tags,
        "Click": click,
        "Cache": "yes",   // le serveur garde le message ~12h → livré quand le téléphone retrouve du réseau
      },
    });
    if (!r.ok) console.error("ntfy a répondu", r.status, await r.text());
  } catch (e) { console.error("Échec envoi ntfy :", e.message); }
}
async function pushDiscord({ title, message, priority = "high" }) {
  if (!DISCORD_WEBHOOK) return;
  // @mention seulement sur les alertes de code (priorité max) si un user id est fourni
  const mention = (priority === "max" && DISCORD_USER) ? `<@${DISCORD_USER}> ` : "";
  const content = `${mention}**${title}**\n${message}`.slice(0, 1900);
  try {
    const r = await fetch(DISCORD_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content,
        allowed_mentions: DISCORD_USER ? { users: [DISCORD_USER] } : { parse: [] },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) console.error("Discord a répondu", r.status, await r.text().catch(() => ""));
  } catch (e) { console.error("Échec envoi Discord :", e.message); }
}
// les en-têtes HTTP n'acceptent pas les accents tels quels → encodage RFC 2047
function encodeHeader(s) {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

// ---------- détection ----------
const STOP = new Set(["CODE","CODES","PACK","PACKS","GG","GGWP","LOL","MDR","PTDR","OK","LIVE","TWITCH","HTTP","HTTPS","WWW","COM","RLCS","LCQ","COACH","SUB","SUBS","FREE","GIL2","GIL","CARDS","LE","LA","LES","UN","UNE","DES","ET","EST","POUR","SUR","AVEC","DANS","VOICI","NOUVEAU","CHAT","VITE"]);
// Emotes très courantes (BTTV/7TV/FFZ) qui ne sont pas signalées par Twitch dans le message
["LUL","LULW","KEKW","OMEGALUL","POG","POGU","POGGERS","POGCHAMP","PEPEGA","MONKAS","SADGE","COPIUM","HOPIUM","AYAYA","EZ","EZCLAP","GIGACHAD","CLAP","KAPPA","PEPELAUGH","WIDEPEEPOHAPPY","CATJAM","NOWAY","BASED","MALDING","PEEPOHAPPY","DANSGAME","KEKL"].forEach(e => STOP.add(e));
// mots français courants parfois écrits en majuscules (évite de les prendre pour des codes)
["VRAIMENT","EXACTEMENT","SERIEUX","TOUJOURS","JAMAIS","PERSONNE","PUTAIN","BORDEL","MESSIEURS","BONSOIR","BONJOUR","MERCI","BRAVO","FELICITATIONS","INCROYABLE","MAGNIFIQUE","ENSEMBLE","ATTENTION","DÉSOLÉ","DESOLE","ARRETE","ARRÊTE","ENCORE","GENEREUX","GÉNÉREUX","APPELEZ","STREAM","DEDOUARDO","NASS","PERE","ATTENDENT","DOMMAGE","MAINTENANT","ABONNE","ABONNEZ","HEIN","PEUR","OUAIS","OUAIP","GENRE","GRAVE","CARREMENT","BINGO","BOOSTER","MARBLES","VENIR","SETTILE","TIKTOK","ESWAP","COACHING","SCHOOL","VITALITY","CARDS","BOOSTERS","HORUS"].forEach(e => STOP.add(e));
// les noms des chaînes elles-mêmes ne sont pas des codes (ex. « mon code Gil2_ » dans une pub partenaire)
CHANNELS.forEach(c => { const U = c.toUpperCase(); STOP.add(U); STOP.add(U.replace(/_+$/, "")); });

// Twitch indique les emotes natives/sub dans le tag `emotes` (id:début-fin,...). On les efface du texte.
function stripEmotes(text, emotesTag) {
  if (!emotesTag) return text;
  const chars = Array.from(text);   // indices en points de code, comme Twitch
  emotesTag.split("/").forEach(part => {
    const i = part.indexOf(":"); if (i === -1) return;
    part.slice(i + 1).split(",").forEach(r => {
      const [a, b] = r.split("-").map(Number);
      if (Number.isInteger(a) && Number.isInteger(b)) for (let k = a; k <= b && k < chars.length; k++) chars[k] = " ";
    });
  });
  return chars.join("");
}

export function extractCodes(text) {
  const found = [];
  const re = /\bcodes?\b([^\n]{0,60})/gi;
  let m;
  while ((m = re.exec(text))) {
    const toks = m[1].match(/[A-Za-z0-9][A-Za-z0-9_\-]{2,31}/g) || [];
    const afterSep = /^\s*(?:promo\s*)?[:：=>»\-–]/i.test(m[1]);   // « code : xxx »
    for (const [i, c] of toks.slice(0, 5).entries()) {
      // un mot normal (sans chiffre, pas en MAJUSCULES) n'est un code que s'il suit directement « code : »
      if (/^[A-Za-zÀ-ÿ_\-]+$/.test(c) && c !== c.toUpperCase() && !(afterSep && i === 0)) continue;
      if (/^\d+$/.test(c)) continue;   // un nombre seul n'est pas un code (ex. « code 1000 packs »)
      const U = c.toUpperCase();
      if (STOP.has(U) || /^GIL2-?CARDS?$/.test(U) || /^(PROMO|EST|IS|CEST|VOICI|NOUVEAU|DISPO|ACTIF|SUR|POUR)$/.test(U)) continue;
      if (/^[a-zà-ÿ]+$/.test(c) && c.length < 6 && !(afterSep && i === 0)) continue; // petit mot français
      found.push(c); break;
    }
  }
  // Note : on ne ramasse volontairement PAS tous les mots en majuscules du message.
  // Un code brut (sans le mot « code ») est géré plus bas, et seulement pour Gil/Edouardo.
  return [...new Set(found)];
}

function trusted(user, tags) {
  const badges = tags.badges || "";
  if (/(^|,)(broadcaster|moderator|vip)\//.test(badges)) return true;
  if (tags.mod === "1") return true;
  const u = (user || "").toLowerCase();
  return CHANNELS.includes(u) || EXTRA.includes(u);
}

// Anti-doublon à fenêtre glissante : un même code n'est re-signalé qu'après DEDUP_MS.
// Évite le spam quand plusieurs modos répètent le code, sans « consommer » définitivement
// un code qui aurait été écrit en passant plus tôt dans la session.
const DEDUP_MS = 10 * 60 * 1000;
const seen = new Map();   // CODE (majuscules) -> horodatage de la dernière fois vu
function pickFresh(codes) {
  const now = Date.now();
  const out = [];
  for (const c of codes) {
    const U = c.toUpperCase();
    const last = seen.get(U);
    if (last === undefined || now - last > DEDUP_MS) out.push(c);
    seen.set(U, now);
  }
  return out;
}
export function analyse(user, text, tags = {}, isAnnouncement = false) {
  // On analyse le propriétaire du chat (broadcaster) ET les modérateurs de la chaîne — car sur le
  // stream de Gil les codes semblent postés par un modo, pas par Gil lui-même. Les simples VIP et
  // les spectateurs restent ignorés (c'était la source de « evatop1 »). Les filtres plus bas enlèvent le bruit.
  const isStreamer = /(^|,)(broadcaster|moderator)\//.test(tags.badges || "") || tags.mod === "1";
  if (!isStreamer) return null;
  console.log(`· ${user}: ${text}`);   // trace des messages des streamers dans les logs
  const original = text;
  if (original.trim().startsWith("!")) return null;   // message = commande de chat (!settile, !bingo…)
  if (/\bpartenaire\b/i.test(original)) return null;  // pub sponsor (ex. « avec mon lien partenaire »)
  text = stripEmotes(text, tags.emotes);   // on efface les emotes natives/sub signalées par Twitch
  text = text.replace(/[@＠][^\s]+/g, " ");           // @mentions = pseudos, pas des codes (ex. @footgam38)
  text = text.replace(/(^|\s)![^\s]*/g, " ");         // commandes de chat (!bingo, !kc, !setcommand…)
  text = text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ").replace(/\b[\w-]+\.(?:com|fr|gg|tv|be)\b\S*/gi, " "); // on ignore les liens
  const low = text.toLowerCase();
  const hasKw = KEYWORDS.some(k => low.includes(k));
  let codes = extractCodes(text);
  if (!hasKw) codes = codes.filter(c => new RegExp("\\bcodes?\\b[^A-Za-z0-9]{0,12}" + c.replace(/-/g, "\\-"), "i").test(text));
  // Codes bruts d'un streamer. On coupe aussi sur / , | pour gérer plusieurs codes.
  if (isStreamer) {
    const tokens = text.split(/[\s/,|]+/).filter(w => /[A-Za-z0-9]/.test(w));
    const clean = w => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9_\-]+$/g, "");
    const rejected = c => c.length < 3 || c.length > 32 || STOP.has(c.toUpperCase())
                         || /^\d+$/.test(c) || /^\d[vV]\d$/.test(c) || /^\d{1,2}[hH]\d{0,2}$/.test(c)   // 1v1, 2v2, 17h…
                         || /^\d+[kmb]$/i.test(c);   // abréviations de nombres : 10k, 5m…
    // 1) mot mêlant lettres ET chiffres, AVEC au moins une MAJUSCULE (WIN7, GTA6, TOP37, NOEL50) :
    //    signal fort → détecté partout. On exige la majuscule pour écarter « 10k », « faib3 », etc.
    for (const w of tokens) {
      const c = clean(w);
      if (!rejected(c) && /[A-Z]/.test(c) && /\d/.test(c)) codes.push(c);
    }
    // 2) mot tout en MAJUSCULES sans chiffre (NASSGOAT, GCSOON, EDOUARDOGOAT) : ambigu, car plein
    //    de mots français s'écrivent en majuscules. On ne le détecte donc QUE dans un message court
    //    (≤4 mots), là où un streamer balance le code seul — pas au milieu d'une phrase.
    if (codes.length === 0 && tokens.length <= 4) {
      for (const w of tokens) {
        const c = clean(w);
        // ≥6 lettres : tes vrais codes font tous 6+ (GCSOON, NASSGOAT…), ça écarte HEIN, PEUR, STOP…
        if (!rejected(c) && /[A-Z]/.test(c) && c === c.toUpperCase() && c.length >= 6 && !/(.)\1\1/.test(c)) codes.push(c);
      }
    }
    codes = [...new Set(codes)];
  }
  const fresh = pickFresh(codes);
  // On ne notifie QUE les codes (plus de transfert du bavardage, qui faisait trop de bruit).
  if (fresh.length === 0) return null;
  return { user, text: original, codes: fresh };
}

async function onHit(hit) {
  const codes = hit.codes || [];
  const label = codes.length > 1 ? "Codes" : "Code";
  const joined = codes.join("   ");
  console.log(`🚨 ${new Date().toISOString()} ${hit.user}: ${hit.text}  →  ${codes.join(", ") || "(pas de code isolé)"}`);
  await push({
    title: codes.length ? `🚨 ${label} : ${joined}` : `💬 ${hit.user} dans le chat`,
    message: codes.length ? `${joined}\n\n${hit.user} : ${hit.text}` : `${hit.user} : ${hit.text}`,
    tags: codes.length ? "rotating_light" : "speech_balloon",
    priority: codes.length ? "max" : "default",   // code = notification la plus insistante
  });
}

// ---------- Twitch IRC ----------
function parseTags(raw) {
  const o = {};
  raw.split(";").forEach(p => { const i = p.indexOf("="); o[p.slice(0, i)] = p.slice(i + 1); });
  return o;
}

let ws, retry = 0, stopping = false, msgCount = 0;
function connect() {
  ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
  ws.onopen = () => {
    retry = 0;
    ws.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
    ws.send("PASS SCHMOOPIIE");
    ws.send("NICK justinfan" + Math.floor(10000 + Math.random() * 80000));
    CHANNELS.forEach(ch => ws.send("JOIN #" + ch));
    console.log("Connecté, salons : " + CHANNELS.map(c => "#" + c).join(", "));
  };
  ws.onmessage = e => String(e.data).split("\r\n").filter(Boolean).forEach(handleLine);
  ws.onclose = () => {
    if (stopping) return;
    retry++; const wait = Math.min(30, 2 ** retry);
    console.log(`Déconnecté, reconnexion dans ${wait}s`);
    setTimeout(connect, wait * 1000);
  };
  ws.onerror = e => console.error("Erreur WebSocket", e.message || "");
}

function handleLine(line) {
  if (line.startsWith("PING")) { ws.send("PONG :tmi.twitch.tv"); return; }
  let tags = {}, rest = line;
  if (rest.startsWith("@")) { const sp = rest.indexOf(" "); tags = parseTags(rest.slice(1, sp)); rest = rest.slice(sp + 1); }
  const m = rest.match(/^:(\S+?)(?:!\S+)? (\S+) (#\S+)(?: :(.*))?$/);
  if (!m) return;
  const [, prefix, cmd, , text = ""] = m;
  let hit = null;
  if (cmd === "PRIVMSG") {
    msgCount++;
    let t = text; if (t.startsWith("\u0001ACTION ")) t = t.slice(8, -1);
    const name = tags["display-name"] || prefix.split("!")[0];
    // DIAGNOSTIC : journalise tout message de staff (streamer/modo/VIP) avec ses badges, même sans code.
    const b = tags.badges || "";
    if (DEBUG && (/(^|,)(broadcaster|moderator|vip)\//.test(b) || tags.mod === "1" || CHANNELS.includes(name.toLowerCase())))
      console.log(`[DBG] ${name} badges="${b}" mod=${tags.mod || "0"} : ${t}`);
    hit = analyse(name, t, tags, false);
  } else if (cmd === "USERNOTICE" && text) {
    msgCount++;
    hit = analyse(tags["display-name"] || tags.login || "annonce", text, tags, tags["msg-id"] === "announcement");
  }
  if (hit) onHit(hit);
}

// ---------- qui est en live ? ----------
// Pour une chaîne : { live: true/false/null, uptimeMin: nombre|null }
// live=null = impossible de savoir ; uptimeMin = depuis combien de minutes le live tourne (si connu).
async function isLiveOne(channel) {
  // 1) API publique utilisée par le site Twitch lui-même (donne aussi l'heure de début)
  try {
    const r = await fetch("https://gql.twitch.tv/gql", {
      method: "POST",
      headers: { "Client-Id": "kimne78kx3ncx6brgo4mv6wki5h1ko", "Content-Type": "application/json" },
      body: JSON.stringify({ query: `query{user(login:"${channel}"){stream{id createdAt}}}` }),
      signal: AbortSignal.timeout(10000),
    });
    if (r.ok) {
      const j = await r.json();
      if (j?.data?.user !== undefined) {
        const s = j.data.user?.stream;
        if (!s) return { live: false, uptimeMin: null };
        const t = s.createdAt ? Date.parse(s.createdAt) : NaN;
        return { live: true, uptimeMin: Number.isFinite(t) ? (Date.now() - t) / 60000 : null };
      }
    }
  } catch {}
  // 2) Secours : decapi.me (live/offline, sans l'heure de début)
  try {
    const r = await fetch(`https://decapi.me/twitch/uptime/${channel}`, { signal: AbortSignal.timeout(10000) });
    if (r.ok) { const t = (await r.text()).toLowerCase(); if (t.includes("offline")) return { live: false, uptimeMin: null }; if (/\d/.test(t)) return { live: true, uptimeMin: null }; }
  } catch {}
  return { live: null, uptimeMin: null };
}

// Toutes les chaînes : { live: [en live], known: au moins une réponse, fresh: [live depuis <15 min] }
async function liveChannels() {
  const live = [], fresh = new Set();
  let known = false;
  for (const ch of CHANNELS) {
    const s = await isLiveOne(ch);
    if (s.live !== null) known = true;
    if (s.live === true) { live.push(ch); if (s.uptimeMin !== null && s.uptimeMin < 15) fresh.add(ch); }
  }
  return { live, known, fresh };
}

// ---------- lancement ----------
// MODE=auto  : vérifie le live, n'écoute que s'il est en live, s'arrête à la fin du live
// MODE=manual: écoute pendant DURATION_MINUTES quoi qu'il arrive
const MODE = process.env.MODE || "manual";
function stop(reason) {
  stopping = true; try { ws.close(); } catch {}
  console.log(`Fin de l'écoute : ${reason} (${msgCount} messages lus).`);
  process.exit(0);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  if (MODE === "auto") {
    // Vérifications planifiées : seulement dans la plage horaire choisie (heure de Bruxelles)
    if (process.env.EVENT === "schedule" && process.env.HOURS) {
      const [from, to] = process.env.HOURS.split("-").map(Number);
      const h = parseInt(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "numeric", hourCycle: "h23" }).format(new Date()), 10);
      if (h < from || h >= to) { console.log(`Il est ${h}h à Bruxelles, hors de la plage ${from}h-${to}h : rien à faire.`); process.exit(0); }
    }
    // On écoute pendant TOUTE la fenêtre, que le live soit détecté ou non (dépôt public = minutes illimitées).
    // La détection de live ne sert plus qu'à envoyer la notif « en live » — si elle rate, les codes passent quand même.
    const { live, fresh } = await liveChannels();
    const notified = new Set();   // chaînes pour lesquelles on a déjà envoyé « en live »
    async function announce(ch) {
      notified.add(ch);
      console.log(`🔴 En live : ${nameOf(ch)}`);
      await push({ title: `🔴 ${nameOf(ch)} en live`, message: "Le radar écoute le chat, tu seras prévenu dès qu'un code tombe.", priority: "high", tags: "red_circle", click: `https://www.twitch.tv/${ch}` });
    }
    // Au démarrage : on notifie seulement un live qui vient de commencer (<15 min).
    // Un live déjà en cours depuis des heures a déjà été annoncé par un run précédent → on le note sans re-notifier.
    for (const ch of live) { if (fresh.has(ch)) await announce(ch); else notified.add(ch); }
    if (live.length === 0) console.log("Personne détecté en live pour l'instant — on écoute quand même.");
    // Surveille les passages hors-ligne → en-ligne pour notifier, SANS jamais couper l'écoute.
    setInterval(async () => {
      const r = await liveChannels();
      if (!r.known) return;
      for (const ch of r.live) if (!notified.has(ch)) await announce(ch);          // vient de passer en live
      for (const ch of [...notified]) if (!r.live.includes(ch)) notified.delete(ch); // repassé hors ligne → re-notifiable
    }, 3 * 60 * 1000);
  } else {
    console.log(`Radar démarré pour ${MINUTES} min sur ${CHANNELS.map(c => "#" + c).join(", ")}`);
    // Lancement manuel = test de livraison : notification à priorité MAX, comme une vraie alerte de code
    if (START_PING) await push({
      title: "✅ Test radar — notifications OK",
      message: `Si tu vois cette notification, les codes arriveront pareil.\nJ'écoute ${CHANNELS.map(nameOf).join(" et ")}.`,
      priority: "max",
      tags: "white_check_mark",
    });
  }
  connect();
  setInterval(() => console.log(`… ${msgCount} messages lus`), 10 * 60 * 1000);
  setTimeout(() => stop("durée maximale atteinte"), MINUTES * 60 * 1000);
}
