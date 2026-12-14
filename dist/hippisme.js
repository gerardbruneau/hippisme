'use strict';
// Version mono-fichier generee par build-single.js. Ne pas modifier a la main.
const __sources = {"./lib/pmu":"'use strict';\n\n// Connecteur PMU : API publique utilisee par le site pmu.fr (TurfInfo).\n// Aucune cle, aucun compte. Usage personnel, cadence moderee.\n\nconst BASE = 'https://online.turfinfo.api.pmu.fr/rest/client/1/programme';\nconst UA = 'Hippisme/1.0 (usage personnel)';\n\nconst cache = new Map(); // url -> { exp, data }\n\nasync function getJson(url, ttlMs, timeoutMs = 12000) {\n  const hit = cache.get(url);\n  const now = Date.now();\n  if (hit && hit.exp > now) return hit.data;\n  const ctrl = new AbortController();\n  const timer = setTimeout(() => ctrl.abort(), timeoutMs);\n  try {\n    const res = await fetch(url, {\n      signal: ctrl.signal,\n      headers: { 'User-Agent': UA, Accept: 'application/json' },\n    });\n    if (!res.ok) throw new Error(`PMU ${res.status} sur ${url}`);\n    const text = await res.text();\n    if (!text) return null;\n    const data = JSON.parse(text);\n    cache.set(url, { exp: now + ttlMs, data });\n    return data;\n  } finally {\n    clearTimeout(timer);\n  }\n}\n\n// JJMMAAAA attendu par le PMU\nfunction toPmuDate(isoDate) {\n  const [y, m, d] = isoDate.split('-');\n  return `${d}${m}${y}`;\n}\n\nasync function programme(isoDate) {\n  const data = await getJson(`${BASE}/${toPmuDate(isoDate)}`, 5 * 60 * 1000);\n  if (!data || !data.programme) return null;\n  const reunions = data.programme.reunions || [];\n  const courses = [];\n  for (const reu of reunions) {\n    for (const c of reu.courses || []) {\n      courses.push({\n        date: isoDate,\n        reunion: reu.numOfficiel,\n        course: c.numOrdre,\n        hippodrome: reu.hippodrome ? reu.hippodrome.libelleCourt : '',\n        hippodromeLong: reu.hippodrome ? reu.hippodrome.libelleLong : '',\n        pays: reu.pays ? reu.pays.code : '',\n        nature: reu.nature || '',\n        heureDepart: c.heureDepart || null,\n        libelle: c.libelle || '',\n        libelleCourt: c.libelleCourt || '',\n        discipline: c.discipline || '',\n        specialite: c.specialite || '',\n        distance: c.distance || null,\n        parcours: c.parcours || '',\n        partantsDeclares: c.nombreDeclaresPartants || 0,\n        statut: c.statut || '',\n        categorieStatut: c.categorieStatut || '',\n        paris: (c.paris || []).map((p) => (typeof p === 'string' ? p : p.typePari)),\n      });\n    }\n  }\n  return {\n    courses,\n    datesDisponibles: data.programme.datesProgrammesDisponibles || [],\n  };\n}\n\nasync function participants(isoDate, reunion, course) {\n  const url = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}/participants`;\n  const data = await getJson(url, 4 * 60 * 1000);\n  const list = (data && data.participants) || [];\n  return list.map((p) => ({\n    num: p.numPmu,\n    nom: p.nom,\n    statut: p.statut,\n    jockey: p.driver || p.jockey || '',\n    entraineur: p.entraineur || '',\n    musique: p.musique || '',\n  }));\n}\n\nasync function rapportsSimpleGagnant(isoDate, reunion, course) {\n  const url = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}/rapports/SIMPLE_GAGNANT`;\n  const data = await getJson(url, 20 * 1000);\n  const out = {};\n  const list = (data && data.rapportsParticipant) || [];\n  for (const r of list) {\n    const num = r.numPmu;\n    if (!num) continue;\n    out[num] = {\n      sg: typeof r.rapportDirect === 'number' ? r.rapportDirect : null,\n      reference: typeof r.rapportReference === 'number' ? r.rapportReference : null,\n      tendance: typeof r.tendance === 'number' ? r.tendance : null,\n      favoris: !!r.favoris,\n    };\n  }\n  return { nbParticipants: (data && data.nbParticipants) || 0, cotes: out };\n}\n\n// Cotes de couplé gagnant publiees par le PMU avant la course.\n// Liste souvent partielle : on renvoie ce qui existe, sans rien inventer.\nasync function rapportsCoupleGagnant(isoDate, reunion, course) {\n  const url = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}/rapports/E_COUPLE_GAGNANT`;\n  const data = await getJson(url, 45 * 1000);\n  const out = {};\n  const list = (data && data.rapportsParticipant) || [];\n  for (const r of list) {\n    const nums = r.numerosParticipant || [];\n    if (nums.length !== 2) continue;\n    const rapport = typeof r.rapportDirect === 'number' ? r.rapportDirect : null;\n    if (!rapport) continue;\n    const cle = [...nums].sort((a, b) => a - b).join('-');\n    out[cle] = rapport;\n  }\n  return out;\n}\n\n// Arrivee officielle et rapports definitifs d'une course courue.\n// Attention a la forme de l'adresse : /R{n}/C{n} avec des barres obliques.\n// La forme collee (/R{n}C{n}) repond 420 sur rapports-definitifs.\nconst PARIS_AFFICHES = ['SIMPLE_GAGNANT', 'SIMPLE_PLACE', 'COUPLE_GAGNANT', 'COUPLE_PLACE', 'TRIO'];\n\nasync function arriveeEtRapports(isoDate, reunion, course) {\n  const base = `${BASE}/${toPmuDate(isoDate)}/R${reunion}/C${course}`;\n  const detail = await getJson(base, 12 * 60 * 60 * 1000);\n  if (!detail) return null;\n\n  const incidents = (detail.incidents || []).map((i) => ({\n    type: i.type,\n    numeros: i.numeroParticipants || [],\n  }));\n  const nums = (type) =>\n    incidents.filter((i) => i.type === type).reduce((t, i) => t.concat(i.numeros), []);\n\n  let rapports = {};\n  try {\n    const brut = await getJson(`${base}/rapports-definitifs`, 12 * 60 * 60 * 1000);\n    for (const pari of brut || []) {\n      if (!PARIS_AFFICHES.includes(pari.typePari)) continue;\n      const lignes = (pari.rapports || []).map((r) => ({\n        libelle: r.libelle || '',\n        combinaison: r.combinaison || '',\n        euros: typeof r.dividendePourUnEuro === 'number' ? r.dividendePourUnEuro / 100 : null,\n        rembourse: /remboursement/i.test(r.libelle || ''),\n      }));\n      if (lignes.length) rapports[pari.typePari] = lignes;\n    }\n  } catch (e) {\n    rapports = {};\n  }\n\n  return {\n    arrivee: (detail.ordreArrivee || []).map((x) => (Array.isArray(x) ? x[0] : x)),\n    definitive: !!detail.arriveeDefinitive,\n    nonPartants: nums('NON_PARTANT'),\n    disqualifies: incidents.filter((i) => i.type !== 'NON_PARTANT').reduce((t, i) => t.concat(i.numeros), []),\n    incidents,\n    rapports,\n  };\n}\n\nmodule.exports = { programme, participants, rapportsSimpleGagnant, rapportsCoupleGagnant, arriveeEtRapports, toPmuDate };\n","./lib/zeturf":"'use strict';\n\n// Connecteur Zeturf : pages publiques uniquement (aucune session, aucune API privee).\n// Le robots.txt de zeturf.fr laisse les pages de courses accessibles et interdit /*/api/ :\n// on ne touche donc jamais a l'endpoint temps reel interne.\n\nconst UA =\n  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';\nconst ORIGIN = 'https://www.zeturf.fr';\n// Certains reseaux resolvent « www.zeturf.fr » et « zeturf.fr » differemment : l'un peut\n// repondre une page vide. On essaie les deux formes, dans cet ordre, et on garde celle\n// qui vient de marcher pour les appels suivants. C'est la meme page publique.\nconst ORIGINES = (process.env.ZETURF_ORIGINES || 'https://www.zeturf.fr,https://zeturf.fr')\n  .split(',')\n  .map((o) => o.trim())\n  .filter(Boolean);\n\nconst cache = new Map(); // url -> { exp, data }\nlet origineActive = ORIGINES[0];\n\nasync function lireUne(origine, chemin, timeoutMs) {\n  const url = origine + chemin;\n  const ctrl = new AbortController();\n  const timer = setTimeout(() => ctrl.abort(), timeoutMs);\n  try {\n    const res = await fetch(url, {\n      signal: ctrl.signal,\n      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },\n    });\n    if (!res.ok) throw new Error(`Zeturf ${res.status} sur ${url}`);\n    const text = await res.text();\n    if (text.length < 5000) throw new Error(`reponse vide (${text.length} octets) sur ${url}`);\n    return { text, url };\n  } finally {\n    clearTimeout(timer);\n  }\n}\n\n// Lit une page, en essayant la forme d'adresse qui a marche en dernier puis l'autre.\nasync function getText(chemin, ttlMs, timeoutMs = 15000) {\n  const cle = chemin;\n  const hit = cache.get(cle);\n  const now = Date.now();\n  if (hit && hit.exp > now) return hit.data;\n  const ordre = [origineActive, ...ORIGINES.filter((o) => o !== origineActive)];\n  let derniereErreur = null;\n  for (const origine of ordre) {\n    try {\n      const { text } = await lireUne(origine, chemin, timeoutMs);\n      origineActive = origine;\n      cache.set(cle, { exp: now + ttlMs, data: text });\n      return text;\n    } catch (e) {\n      derniereErreur = e;\n    }\n  }\n  throw derniereErreur || new Error('Zeturf injoignable');\n}\n\n// Programme d'une journee : une seule page liste toutes les courses avec leur heure de depart.\n// Aujourd'hui, c'est la page \"programmes et pronostics du jour\". Pour une journee passee, les pages\n// /fr/reunion-du-jour/{date}/R1-... renvoient la meme liste complete (toutes reunions confondues),\n// quel que soit le nom d'hippodrome mis dans l'adresse.\nfunction parserProgramme(html, isoDate, url) {\n  const reunions = {};\n  const reReunion = /\\/fr\\/reunion-du-jour\\/(\\d{4}-\\d{2}-\\d{2})\\/R(\\d+)-([a-z0-9-]+)/g;\n  let m;\n  while ((m = reReunion.exec(html))) {\n    reunions[Number(m[2])] = { hippodromeSlug: m[3] };\n  }\n\n  const courses = [];\n  const reCourse =\n    /data-depart=\"(\\d+)\"[\\s\\S]{0,800}?href=\"\\/fr\\/course-du-jour\\/(\\d{4}-\\d{2}-\\d{2})\\/R(\\d+)C(\\d+)-([a-z0-9-]+)\"/g;\n  while ((m = reCourse.exec(html))) {\n    const date = m[2];\n    if (date !== isoDate) continue;\n    courses.push({\n      reunion: Number(m[3]),\n      course: Number(m[4]),\n      slug: m[5],\n      departMs: Number(m[1]) * 1000,\n      url: `${ORIGIN}/fr/course-du-jour/${date}/R${m[3]}C${m[4]}-${m[5]}`,\n      hippodromeSlug: (reunions[Number(m[3])] || {}).hippodromeSlug || '',\n    });\n  }\n  return { url, reunions, courses };\n}\n\nfunction aujourdhuiParis() {\n  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());\n}\n\nasync function programmeDuJour(isoDate) {\n  const estAujourdhui = isoDate === aujourdhuiParis();\n  const chemin = estAujourdhui\n    ? '/fr/programmes-et-pronostics-du-jour'\n    : `/fr/reunion-du-jour/${isoDate}/R1-courses`;\n  // Une journee passee ne bouge plus : on garde la page en cache longtemps.\n  const html = await getText(chemin, estAujourdhui ? 5 * 60 * 1000 : 12 * 60 * 60 * 1000);\n  return parserProgramme(html, isoDate, origineActive + chemin);\n}\n\nfunction extractCotesInfos(html) {\n  const idx = html.indexOf('cotesInfos:');\n  if (idx < 0) return null;\n  const start = html.indexOf('{', idx);\n  if (start < 0) return null;\n  let depth = 0;\n  let end = -1;\n  for (let i = start; i < html.length; i++) {\n    const ch = html[i];\n    if (ch === '{') depth++;\n    else if (ch === '}') {\n      depth--;\n      if (depth === 0) {\n        end = i;\n        break;\n      }\n    }\n  }\n  if (end < 0) return null;\n  try {\n    return JSON.parse(html.slice(start, end + 1));\n  } catch {\n    return null;\n  }\n}\n\n// Cotes d'une course : SG, SP (min/max), ZC = Zecouillon, ZS = Zeshow.\nasync function cotesCourse(url) {\n  const chemin = (() => {\n    try {\n      const u = new URL(url);\n      return u.pathname + u.search;\n    } catch (e) {\n      return url;\n    }\n  })();\n  const html = await getText(chemin, 40 * 1000);\n  const blob = extractCotesInfos(html);\n  if (!blob) return { ok: false, raison: 'bloc cotes introuvable dans la page', url };\n\n  const cols = blob.displayedColumns || {};\n  const cotes = {};\n  for (const key of Object.keys(blob)) {\n    if (!/^\\d+$/.test(key)) continue;\n    const entry = blob[key] || {};\n    const o = entry.odds || {};\n    const num = (v) => (typeof v === 'number' && v > 0 ? v : null);\n    cotes[Number(key)] = {\n      sg: num(o.SG),\n      spMin: num(o.SPMin),\n      spMax: num(o.SPMax),\n      zc: num(o.ZC),\n      zs: num(o.ZS),\n      reference: num(o.reference),\n      progression: entry.oddsprogress_single || null,\n    };\n  }\n  return {\n    ok: true,\n    url,\n    referenceDateTime: blob.referenceDateTime || null,\n    colonnes: { sg: !!cols.hasSG, sp: !!cols.hasSP, zc: !!cols.hasZC, zs: !!cols.hasZS },\n    meilleureCoteSG: blob.meilleureCoteSG || null,\n    cotes,\n  };\n}\n\n// Test d'acces brut : sert a savoir si Zeturf repond depuis cette machine, et avec quel\n// code. C'est ce qui distingue un blocage d'adresse IP d'un probleme d'application.\n// Teste les deux formes d'adresse et dit laquelle repond.\nasync function testerAcces() {\n  const chemin = '/fr/programmes-et-pronostics-du-jour';\n  const resultats = [];\n  for (const origine of ORIGINES) {\n    const debut = Date.now();\n    const ctrl = new AbortController();\n    const timer = setTimeout(() => ctrl.abort(), 15000);\n    try {\n      const res = await fetch(origine + chemin, {\n        signal: ctrl.signal,\n        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },\n      });\n      const texte = await res.text();\n      resultats.push({\n        origine,\n        ok: res.ok && texte.length > 5000,\n        statut: res.status,\n        ms: Date.now() - debut,\n        octets: texte.length,\n      });\n    } catch (e) {\n      resultats.push({ origine, ok: false, statut: null, ms: Date.now() - debut, erreur: e.message });\n    } finally {\n      clearTimeout(timer);\n    }\n  }\n  const bon = resultats.find((r) => r.ok);\n  if (bon) origineActive = bon.origine;\n  return {\n    ok: !!bon,\n    origineOk: bon ? bon.origine : null,\n    origineUtilisee: origineActive,\n    resultats,\n    heure: new Date().toISOString(),\n  };\n}\n\n// ---- Rapports definitifs ----------------------------------------------------\n// La page publique d'une course courue porte les rapports definitifs : des tableaux\n// « rapports-table--NN », une colonne par type de pari, une ligne par combinaison, un\n// montant pour 1 EUR. Le robots.txt de zeturf.fr laisse ces pages ouvertes (seuls\n// /*/api/, /*/state, /*/dermins, /*/ia/*, /api et les pages de compte sont interdits) :\n// on les lit comme un visiteur, sans session et sans toucher a l'API des cotes.\nconst PARIS_RAPPORTS = {\n  'Simple gagnant': 'SIMPLE_GAGNANT',\n  'Simple placé': 'SIMPLE_PLACE',\n  'Jumelé gagnant': 'COUPLE_GAGNANT',\n  'Jumelé placé': 'COUPLE_PLACE',\n  Trio: 'TRIO',\n  Triordre: 'TRIO_ORDRE',\n};\n\n// Chaque ligne d'un tableau est faite de cellules ; une cellule vide n'a pas de\n// montant. C'est la position de la cellule qui donne le type de pari : un montant lu\n// dans l'ordre de la ligne se tromperait de colonne des qu'une case est vide.\nfunction parserRapports(html) {\n  const tables = {};\n  for (const bloc of String(html).split('data-turbo-stream-id=\"rapports-table--').slice(1)) {\n    const labels = [...bloc.matchAll(/<span class=\"categoryGroupLabel\">([^<]+)<\\/span>/g)].map((m) =>\n      m[1].trim()\n    );\n    if (!labels.length) continue;\n    for (const morceau of bloc.split('<div class=\"table-row\">').slice(1)) {\n      const cellules = morceau.split('<div class=\"table-cell\">').slice(1);\n      if (cellules.length < 2) continue;\n      const combinaison = (cellules[0].match(/<strong>([^<]+)<\\/strong>/) || [])[1];\n      if (!combinaison) continue;\n      cellules.slice(1).forEach((cellule, i) => {\n        const type = PARIS_RAPPORTS[labels[i]];\n        if (!type) return;\n        const m = cellule.match(/<b class=\"montant\">\\s*([0-9]+),([0-9]{2})\\s*€/);\n        if (!m) return;\n        const euros = Number(`${m[1]}.${m[2]}`);\n        if (!tables[type]) tables[type] = {};\n        const cle = combinaison.trim();\n        if (!(cle in tables[type])) tables[type][cle] = euros;\n      });\n    }\n  }\n  return tables;\n}\n\n// Rapports d'une course, lus sur son adresse publique. Le cache de getText (6 h par\n// defaut) evite de relire la page a chaque rafraichissement : les rapports definitifs\n// ne changent plus une fois publies.\nasync function rapportsCourse(url, ttlMs = 6 * 60 * 60 * 1000) {\n  const chemin = String(url || '').replace(/^https?:\\/\\/[^/]+/, '');\n  if (!chemin) throw new Error('adresse de course manquante');\n  return parserRapports(await getText(chemin, ttlMs));\n}\n\nmodule.exports = { programmeDuJour, cotesCourse, testerAcces, parserRapports, rapportsCourse };\n","./lib/selection":"'use strict';\n\n// Regle de selection appliquee par l'application (validee le 13 decembre 2026,\n// corrigee le 14 decembre 2026 sur sa facon de jouer reelle) :\n//   - courses francaises, a partir de 10 partants declares (en dessous, on ne joue pas)\n//   - 10 partants ou moins -> 5 chevaux ; 11 a 14 -> 6 chevaux ; 15 et plus -> 7 chevaux\n//   - on retient les 7 cotes les plus basses du champ, puis on joue les N plus basses\n//     parmi ces sept (N = 5, 6 ou 7 selon le nombre de partants)\n//   - le cout de la selection est donc de 10, 15 ou 21 EUR : il ne joue jamais 8 chevaux\n//   - la cote qui decide est celle de Zeturf ; celle du PMU s'affiche a cote, pour comparaison\n\nfunction normalizeName(str) {\n  return String(str || '')\n    .normalize('NFD')\n    .replace(/[\\u0300-\\u036f]/g, '')\n    .toLowerCase()\n    .replace(/[^a-z0-9]+/g, '-')\n    .replace(/^-+|-+$/g, '')\n    .replace(/-{2,}/g, '-');\n}\n\n// Le minimum de partants est reglable dans les parametres ; les paliers 5 / 6 / 7\n// chevaux, eux, ne changent pas. Il n'y a plus de palier a 8 : 10 partants ou moins\n// donnent 5 chevaux (10 EUR de couverture), 11 a 14 en donnent 6 (15 EUR), 15 et plus\n// en donnent 7 (21 EUR).\nfunction seuilPour(partants, minimum = 10) {\n  const min = Number.isFinite(minimum) ? minimum : 10;\n  if (!Number.isFinite(partants) || partants < min) {\n    return { nb: 0, libelle: `moins de ${min} partants : on ne joue pas` };\n  }\n  if (partants <= 10) return { nb: 5, libelle: `${partants} partants : 5 chevaux (10 € de couverture)` };\n  if (partants <= 14) return { nb: 6, libelle: `${partants} partants : 6 chevaux (15 € de couverture)` };\n  return { nb: 7, libelle: `${partants} partants : 7 chevaux (21 € de couverture)` };\n}\n\n// Rapprochement PMU / Zeturf : le numero R/C differe souvent entre les deux operateurs.\n// On note chaque course Zeturf sur trois indices (nom du prix, hippodrome present dans\n// l'adresse de la course, heure de depart a 3 minutes) et on ne retient qu'un accord net.\n// Un simple numero de course ne suffit jamais : mieux vaut aucune cote qu'une cote d'une\n// autre course.\n// Abreviations courantes d'un operateur a l'autre : le PMU ecrit « GR A », Zeturf\n// « groupe a » ; le PMU ecrit « PX », Zeturf « prix ».\nconst SYNONYMES = new Map([\n  ['gr', 'groupe'],\n  ['px', 'prix'],\n  ['st', 'saint'],\n  ['ste', 'sainte'],\n]);\n\n// Jetons d'un nom, sans les mots trop courts pour etre discriminants.\nfunction jetons(str) {\n  return normalizeName(str)\n    .split('-')\n    .filter((t) => t.length > 1)\n    .map((t) => SYNONYMES.get(t) || t);\n}\n\n// Part des mots du nom PMU qu'on retrouve dans l'adresse Zeturf. Le PMU abrege parfois\n// un mot (« PX » pour « PRIX ») et Zeturf ajoute ou omet les parentheses : on tolere\n// donc un mot manquant, mais pas deux.\nfunction partDuNom(nom, slug) {\n  const mots = jetons(nom);\n  if (!mots.length) return 0;\n  const cibles = new Set(jetons(slug));\n  let trouves = 0;\n  for (const mot of mots) if (cibles.has(mot)) trouves += 1;\n  return trouves / mots.length;\n}\n\n// Hippodrome : « CAGNES/MER » chez le PMU, « cagnes-sur-mer » chez Zeturf. On compare\n// donc les mots, pas la chaine entiere.\nfunction hippodromeDansSlug(hippo, slug) {\n  const mots = jetons(hippo);\n  if (!mots.length) return false;\n  const cibles = new Set(jetons(slug));\n  return mots.some((mot) => mot.length >= 4 && cibles.has(mot)) || slug.includes(normalizeName(hippo));\n}\n\nfunction rapprocherCourse(pmuCourse, coursesZeturf) {\n  const nomPmu = pmuCourse.libelle;\n  if (!nomPmu && !pmuCourse.heureDepart) return { z: null, methode: null, score: 0 };\n\n  let meilleur = null;\n  for (const z of coursesZeturf) {\n    const slug = normalizeName(z.slug);\n    const part = partDuNom(nomPmu, slug);\n    const nomOk = part >= 0.8;\n    const nomPartiel = !nomOk && part >= 0.5;\n    const hippoOk = hippodromeDansSlug(pmuCourse.hippodrome, slug);\n    const ecart = pmuCourse.heureDepart ? Math.abs(z.departMs - pmuCourse.heureDepart) : Infinity;\n    const tempsOk = ecart <= 180000;\n    const score = (nomOk ? 2 : nomPartiel ? 1 : 0) + (hippoOk ? 1 : 0) + (tempsOk ? 2 : 0);\n    const methodes = [];\n    if (nomOk) methodes.push('nom du prix');\n    else if (nomPartiel) methodes.push('nom du prix (partiel)');\n    if (tempsOk) methodes.push('heure de départ');\n    if (hippoOk) methodes.push('hippodrome');\n    const candidat = { z, score, methode: methodes.join(' + ') || null, ecart };\n    if (!meilleur || candidat.score > meilleur.score || (candidat.score === meilleur.score && candidat.ecart < meilleur.ecart)) {\n      meilleur = candidat;\n    }\n  }\n  // Un accord net seulement : au moins trois points, et jamais sur le seul hippodrome.\n  if (meilleur && meilleur.score >= 3 && meilleur.methode && /nom du prix|heure de depart/.test(meilleur.methode)) {\n    return { z: meilleur.z, methode: meilleur.methode, score: meilleur.score };\n  }\n  return { z: null, methode: null, score: meilleur ? meilleur.score : 0 };\n}\n\n// source : « zeturf » (par defaut) ou « pmu » quand Zeturf est injoignable. La regle ne\n// change pas, seule la source des cotes change.\nfunction construireSelection(partantsDeclares, runners, minimum, source = 'zeturf') {\n  const champ = source === 'pmu' ? 'cotePmu' : 'coteZeturf';\n  const seuil = seuilPour(partantsDeclares, minimum);\n  const jouables = runners.filter(\n    (r) => r.statut === 'PARTANT' && typeof r[champ] === 'number' && r[champ] > 0\n  );\n  const classement = [...jouables].sort((a, b) => a[champ] - b[champ]);\n  const sept = classement.slice(0, 7).map((r) => r.num);\n  const retenus = sept.slice(0, seuil.nb);\n\n  const parNum = new Map();\n  classement.forEach((r, i) => parNum.set(r.num, i + 1));\n\n  const enrichis = runners.map((r) => ({\n    ...r,\n    rang: parNum.get(r.num) || null,\n    dansLes7: sept.includes(r.num),\n    retenu: retenus.includes(r.num),\n  }));\n  enrichis.sort((a, b) => {\n    if (a.rang && b.rang) return a.rang - b.rang;\n    if (a.rang) return -1;\n    if (b.rang) return 1;\n    return a.num - b.num;\n  });\n\n  return {\n    seuil,\n    sept,\n    retenus,\n    runners: enrichis,\n    cotesOuvertes: jouables.length > 0,\n    nbCotes: jouables.length,\n    source,\n  };\n}\n\nmodule.exports = { normalizeName, seuilPour, rapprocherCourse, construireSelection };\n","./lib/pastille":"'use strict';\n\n// Pastille de rapport estime : le calcul vit ici, pour que le serveur (qui ecrit\n// aussi le journal) et la page affichent exactement la meme chose.\n//\n// Principe : on estime ce que paierait le couple gagnant si les deux favoris de la\n// course finissaient 1er et 2e, et on le compare au cout reel de sa selection : 10 EUR\n// pour 5 chevaux, 15 EUR pour 6, 21 EUR pour 7 (il ne joue jamais 8 chevaux).\n//\n// Les deux favoris sont ceux de la regle appliquee par l'application : les deux\n// cotes Zeturf les plus basses (ou les deux cotes PMU les plus basses quand Zeturf\n// est injoignable et que la selection se fait sur le PMU). Le rapport, lui, se\n// calcule sur leurs cotes PMU : c'est sur les cotes PMU et les rapports PMU que le\n// coefficient a ete mesure.\n//\n// Le coefficient 0,47 vient de 60 jours de courses (1 339 courses du 15 octobre au\n// 13 decembre 2026, fichier « Analyse 60 jours - couverture complete.csv ») : sur\n// les 174 courses ou les deux favoris ont fini 1er et 2e, le rapport reel du couple\n// gagnant vaut 0,47 fois le produit des deux cotes, avec 12 % d'erreur mediane et\n// 18 % d'erreur moyenne. La formule theorique (1 - prelevement) / (p1 x p2) a ete\n// essayee puis ecartee : elle annonce le double du rapport reel.\nconst COEF_RAPPORT_COUPLE = 0.47;\nconst SEUIL_ORANGE = 0.6; // part du cout de la selection\nconst SEUIL_VERT = 1.0;\n\nfunction coutCouverture(nbChevaux) {\n  if (!Number.isFinite(nbChevaux) || nbChevaux < 2) return 0;\n  return (nbChevaux * (nbChevaux - 1)) / 2;\n}\n\n// runners : les partants avec leurs cotes ; nbChevaux : taille de la selection.\nfunction profilPastille(runners, nbChevaux, sourceCotes) {\n  const cout = coutCouverture(nbChevaux);\n  if (!cout) return null;\n  const champ = sourceCotes === 'pmu' ? 'cotePmu' : 'coteZeturf';\n  const jouables = (runners || []).filter(\n    (r) =>\n      r &&\n      r.statut === 'PARTANT' &&\n      typeof r[champ] === 'number' &&\n      r[champ] > 0 &&\n      typeof r.cotePmu === 'number' &&\n      r.cotePmu > 0\n  );\n  if (jouables.length < 2) return null;\n  const deux = [...jouables].sort((a, b) => a[champ] - b[champ]).slice(0, 2);\n  const rapport = COEF_RAPPORT_COUPLE * deux[0].cotePmu * deux[1].cotePmu;\n  const part = rapport / cout;\n  const couleur = part >= SEUIL_VERT ? 'vert' : part >= SEUIL_ORANGE ? 'orange' : 'rouge';\n  return {\n    couleur,\n    rapport,\n    cout,\n    part,\n    source: sourceCotes === 'pmu' ? 'pmu' : 'zeturf',\n    coteFavori: deux[0].cotePmu,\n    coteDeuxieme: deux[1].cotePmu,\n    favoris: deux.map((r) => ({\n      num: r.num,\n      coteZeturf: typeof r.coteZeturf === 'number' ? r.coteZeturf : null,\n      cotePmu: r.cotePmu,\n    })),\n  };\n}\n\nmodule.exports = { profilPastille, coutCouverture, COEF_RAPPORT_COUPLE, SEUIL_ORANGE, SEUIL_VERT };\n"};
const __caches = {};
function __module(nom) {
  if (__caches[nom]) return __caches[nom].exports;
  const module = { exports: {} };
  __caches[nom] = module;
  new Function('module', 'exports', 'require', __sources[nom])(module, module.exports, () => {
    throw new Error('require inattendu dans ' + nom);
  });
  return module.exports;
}
global.__ASSETS__ = {"/index.html":"<!DOCTYPE html>\n<html lang=\"fr\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <meta name=\"color-scheme\" content=\"only light\" />\n    <title>Hippisme — sélection du jour</title>\n    <link rel=\"stylesheet\" href=\"/style.css\" />\n  </head>\n  <body>\n    <header class=\"entete\">\n      <div class=\"titre\">\n        <h1>Hippisme</h1>\n        <p class=\"sous-titre\" id=\"sous-titre\">Sélection selon les cotes Zeturf · courses françaises · 10 partants et plus</p>\n        <p class=\"jour\" id=\"date-jour\"></p>\n        <p class=\"version\" id=\"version\">version —</p>\n      </div>\n      <div class=\"horloges\">\n        <div><span class=\"etiquette\">Paris</span><strong id=\"horloge-paris\">--:--</strong></div>\n        <div><span class=\"etiquette\">Mexico</span><strong id=\"horloge-mexico\">--:--</strong></div>\n        <div><span class=\"etiquette\">Relevé</span><strong id=\"dernier-releve\">—</strong></div>\n      </div>\n    </header>\n\n    <section class=\"bandeau\">\n      <div class=\"compteurs\" id=\"compteurs\"></div>\n      <div class=\"actions\">\n        <label class=\"champ\">\n          <span>Jour</span>\n          <select id=\"filtre-date\"></select>\n        </label>\n        <label class=\"champ large\">\n          <span>Filtre</span>\n          <select id=\"filtre-etat\">\n            <option value=\"a_venir\">À venir et cotes ouvertes</option>\n            <option value=\"toutes\">Toutes les courses éligibles</option>\n            <option value=\"cotes\">Cotes ouvertes seulement</option>\n            <option value=\"parties\">Courses parties</option>\n          </select>\n        </label>\n        <label class=\"champ\">\n          <span>Hippodrome</span>\n          <select id=\"filtre-hippodrome\"><option value=\"\">Tous</option></select>\n        </label>\n        <div class=\"champ filtre-couleurs\" id=\"filtre-couleurs\">\n          <span>Pastille</span>\n          <div class=\"filtre-couleurs-liste\">\n            <label class=\"filtre-couleur vert\" title=\"Rapport attendu au niveau du coût de la couverture\">\n              <input type=\"checkbox\" value=\"vert\" checked />\n              <span>Vert (<strong data-compte=\"vert\">0</strong>)</span>\n            </label>\n            <label class=\"filtre-couleur orange\" title=\"Rapport attendu proche du coût de la couverture\">\n              <input type=\"checkbox\" value=\"orange\" checked />\n              <span>Orange (<strong data-compte=\"orange\">0</strong>)</span>\n            </label>\n            <label class=\"filtre-couleur rouge\" title=\"Rapport attendu loin sous le coût de la couverture\">\n              <input type=\"checkbox\" value=\"rouge\" checked />\n              <span>Rouge (<strong data-compte=\"rouge\">0</strong>)</span>\n            </label>\n          </div>\n        </div>\n        <button id=\"bouton-refresh\" type=\"button\">Rafraîchir maintenant</button>\n        <button id=\"bouton-test-zeturf\" class=\"secondaire\" type=\"button\">Tester Zeturf</button>\n        <button id=\"bouton-analyse\" class=\"secondaire\" type=\"button\">Analyse</button>\n        <button id=\"bouton-parametres\" class=\"secondaire\" type=\"button\">Paramètres</button>\n        <button id=\"bouton-theme\" class=\"secondaire\" type=\"button\">Passer en thème sombre</button>\n      </div>\n    </section>\n\n    <p id=\"contexte-hippodrome\" class=\"contexte\"></p>\n    <p id=\"resultat-test-zeturf\" class=\"resultat-test\" hidden></p>\n\n    <details class=\"legende-rapport\" id=\"legende-rapport\" open>\n      <summary>La pastille de chaque course : comment la lire</summary>\n      <div class=\"legende-corps\">\n        <p class=\"legende-intro\">\n          Elle compare le rapport estimé du couplé gagnant, si les deux favoris passent, au coût réel de sa\n          sélection : 10 € pour 5 chevaux, 15 € pour 6, 21 € pour 7 (il ne joue jamais 8 chevaux).\n        </p>\n        <p class=\"legende-note\">\n          Les deux favoris sont ceux de la règle, les deux cotes Zeturf les plus basses ; le rapport se calcule sur\n          leurs cotes PMU. La précision de 12 % en médiane et 18 % en moyenne a été mesurée sur 60 jours avec les deux\n          favoris du PMU : l'application note maintenant chaque course pour la remesurer avec ceux de la règle. Une\n          fois la course courue, les rapports Zeturf (pour 1 €) s'affichent à côté de ceux du PMU, et le rapport réel\n          du couplé gagnant apparaît sous la pastille.\n        </p>\n        <ul>\n          <li>\n            <span class=\"pastille-rapport rouge\"><span class=\"pastille-libelle\">loin du coût</span></span>\n            <span>Rouge : le rapport attendu reste loin sous le coût de la couverture.</span>\n          </li>\n          <li>\n            <span class=\"pastille-rapport orange\"><span class=\"pastille-libelle\">proche du coût</span></span>\n            <span>Orange : le rapport attendu approche le coût de la couverture.</span>\n          </li>\n          <li>\n            <span class=\"pastille-rapport vert\"><span class=\"pastille-libelle\">au niveau du coût</span></span>\n            <span>Vert : le rapport attendu atteint le coût de la couverture.</span>\n          </li>\n        </ul>\n        <p class=\"legende-avertissement\">\n          Le vert ne veut pas dire que la course est gagnante : il dit seulement que le rapport attendu couvre la\n          mise. Sur les 60 derniers jours, aucune des trois couleurs n'a rendu 100 € pour 100 € misés.\n        </p>\n      </div>\n    </details>\n\n    <div id=\"messages\" class=\"messages\"></div>\n\n    <div id=\"progression\" class=\"progression\" hidden>\n      <p class=\"progression-texte\" id=\"progression-texte\">Chargement des courses…</p>\n      <div class=\"progression-fond\"><div class=\"progression-barre\" id=\"progression-barre\"></div></div>\n    </div>\n\n    <section class=\"analyse\" id=\"analyse\" hidden>\n      <div class=\"analyse-entete\">\n        <h2>Analyse du journal</h2>\n        <div class=\"analyse-onglets\" id=\"analyse-onglets\">\n          <button type=\"button\" data-portee=\"jour\" class=\"actif\">La journée</button>\n          <button type=\"button\" data-portee=\"tout\">Tout le journal</button>\n        </div>\n        <button type=\"button\" class=\"analyse-fermer\" id=\"analyse-fermer\">Fermer</button>\n      </div>\n      <p class=\"analyse-resume\" id=\"analyse-resume\"></p>\n      <div id=\"analyse-corps\"></div>\n    </section>\n\n    <main id=\"courses\" class=\"courses\"></main>\n\n    <footer class=\"pied\">\n      <div class=\"regle\">\n        <h2>La règle appliquée</h2>\n        <ul>\n          <li>\n            Pays et nombre minimum de partants : réglables dans le bouton « Paramètres » (par défaut, courses\n            françaises et 10 partants déclarés et plus).\n          </li>\n          <li>10 partants ou moins : 5 chevaux. 11 à 14 partants : 6 chevaux. 15 partants et plus : 7 chevaux.</li>\n          <li>\n            Dans chaque course, on retient les 7 cotes les plus basses du champ, puis on joue les 5, 6 ou 7 plus\n            basses parmi ces sept.\n          </li>\n          <li>\n            La cote qui décide est celle de Zeturf (simple gagnant). La cote du PMU est affichée à côté pour\n            comparaison, elle n'entre pas dans la règle.\n          </li>\n          <li>\n            Le nombre de partants peut changer jusqu'au départ : la sélection est recalculée à chaque relevé, et le\n            seuil appliqué est affiché sur chaque course.\n          </li>\n        </ul>\n      </div>\n      <div class=\"sources\">\n        <h2>Sources</h2>\n        <p>\n          Programme, partants et cotes PMU : API publique TurfInfo du PMU. Cotes Zeturf (SG, placé, ZEcouillon,\n          ZEshow) : page publique de chaque course sur zeturf.fr. Relevé toutes les 45 secondes, page rafraîchie\n          toutes les 30 secondes. Les cotes sont mutuelles et bougent jusqu'au départ.\n        </p>\n      </div>\n    </footer>\n\n    <div id=\"modale\" class=\"voile\" hidden>\n      <div class=\"fenetre\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"titre-modale\">\n        <h2 id=\"titre-modale\">Paramètres</h2>\n        <p class=\"fenetre-intro\">\n          Ces réglages sont gardés d'un lancement à l'autre. Ils changent les compteurs et les courses retenues.\n        </p>\n\n        <fieldset class=\"reglage\">\n          <legend>Quelles courses prendre</legend>\n          <label class=\"choix\">\n            <input type=\"radio\" name=\"portee\" value=\"francaises\" id=\"portee-francaises\" />\n            <span>Courses françaises seulement</span>\n          </label>\n          <label class=\"choix\">\n            <input type=\"radio\" name=\"portee\" value=\"toutes\" id=\"portee-toutes\" />\n            <span>Toutes les courses, étrangères comprises</span>\n          </label>\n        </fieldset>\n\n        <fieldset class=\"reglage\">\n          <legend>Nombre minimum de partants</legend>\n          <div class=\"ligne-seuil\">\n            <select id=\"reglage-partants\"></select>\n            <span>partants déclarés et plus</span>\n          </div>\n        </fieldset>\n\n        <div class=\"rappel\">\n          <h3>La règle des chevaux à jouer ne change pas</h3>\n          <ul>\n            <li>10 partants ou moins : 5 chevaux, 10 € de couverture.</li>\n            <li>11 à 14 partants : 6 chevaux, 15 € de couverture.</li>\n            <li>15 partants et plus : 7 chevaux, 21 € de couverture.</li>\n            <li>On retient les 7 cotes Zeturf les plus basses, puis on joue les 5, 6 ou 7 plus basses parmi ces sept.</li>\n          </ul>\n          <p class=\"rappel-note\">\n            Le minimum de partants décide seulement si la course est retenue. Il ne change pas la règle des 5, 6 ou 7\n            chevaux.\n          </p>\n        </div>\n\n        <div class=\"fenetre-actions\">\n          <button id=\"reglage-enregistrer\" type=\"button\">Enregistrer</button>\n          <button id=\"reglage-annuler\" class=\"secondaire\" type=\"button\">Annuler</button>\n        </div>\n        <p id=\"reglage-message\" class=\"reglage-message\" hidden></p>\n      </div>\n    </div>\n\n    <script src=\"/app.js\"></script>\n  </body>\n</html>\n","/app.js":"'use strict';\n\nconst TZ_PARIS = 'Europe/Paris';\nconst TZ_MEXICO = 'America/Mexico_City';\n\nlet etatCourant = null;\nlet chargement = false;\nlet dateAffichee = '';\n\nconst el = {\n  compteurs: document.getElementById('compteurs'),\n  courses: document.getElementById('courses'),\n  messages: document.getElementById('messages'),\n  filtreEtat: document.getElementById('filtre-etat'),\n  filtreHippodrome: document.getElementById('filtre-hippodrome'),\n  filtreCouleurs: document.getElementById('filtre-couleurs'),\n  filtreDate: document.getElementById('filtre-date'),\n  contexte: document.getElementById('contexte-hippodrome'),\n  bouton: document.getElementById('bouton-refresh'),\n  horlogeParis: document.getElementById('horloge-paris'),\n  horlogeMexico: document.getElementById('horloge-mexico'),\n  dernierReleve: document.getElementById('dernier-releve'),\n  boutonAnalyse: document.getElementById('bouton-analyse'),\n  analyse: document.getElementById('analyse'),\n  analyseCorps: document.getElementById('analyse-corps'),\n  analyseResume: document.getElementById('analyse-resume'),\n  analyseOnglets: document.getElementById('analyse-onglets'),\n  analyseFermer: document.getElementById('analyse-fermer'),\n};\n\nfunction echappe(valeur) {\n  return String(valeur == null ? '' : valeur).replace(/[&<>\"']/g, (c) => ({\n    '&': '&amp;',\n    '<': '&lt;',\n    '>': '&gt;',\n    '\"': '&quot;',\n    \"'\": '&#39;',\n  })[c]);\n}\n\nfunction heure(ms, tz) {\n  if (!ms) return '—';\n  return new Intl.DateTimeFormat('fr-FR', {\n    hour: '2-digit',\n    minute: '2-digit',\n    timeZone: tz,\n  }).format(new Date(ms));\n}\n\nfunction heureLongue(iso) {\n  if (!iso) return '—';\n  return new Intl.DateTimeFormat('fr-FR', {\n    hour: '2-digit',\n    minute: '2-digit',\n    second: '2-digit',\n    timeZone: TZ_MEXICO,\n  }).format(new Date(iso));\n}\n\nfunction compteARebours(ms, passe) {\n  // Sur une journee passee, le badge d'etat dit deja « Arrivee » : pas de compte a rebours.\n  if (passe) return '';\n  if (!ms) return '';\n  const diff = ms - Date.now();\n  if (diff <= 0) return 'partie';\n  const min = Math.floor(diff / 60000);\n  if (min < 60) return `dans ${min} min`;\n  const h = Math.floor(min / 60);\n  return `dans ${h} h ${String(min % 60).padStart(2, '0')}`;\n}\n\nfunction formateCote(v) {\n  // Une cote a 0 n'existe pas : c'est une absence de cote chez le PMU.\n  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;\n  return v >= 10 ? v.toFixed(1) : v.toFixed(2).replace(/0$/, '');\n}\n\nfunction sparkline(serie) {\n  if (!serie || serie.length < 2) return '';\n  const valeurs = serie.map((p) => p.v);\n  const min = Math.min(...valeurs);\n  const max = Math.max(...valeurs);\n  const largeur = 74;\n  const hauteur = 22;\n  const etendue = max - min || 1;\n  const points = valeurs\n    .map((v, i) => {\n      const x = (i / (valeurs.length - 1)) * (largeur - 2) + 1;\n      const y = hauteur - 2 - ((v - min) / etendue) * (hauteur - 4);\n      return `${x.toFixed(1)},${y.toFixed(1)}`;\n    })\n    .join(' ');\n  const baisse = valeurs[valeurs.length - 1] <= valeurs[0];\n  return `<svg class=\"sparkline\" viewBox=\"0 0 ${largeur} ${hauteur}\" aria-hidden=\"true\">\n    <polyline class=\"trait ${baisse ? 'baisse' : 'hausse'}\" points=\"${points}\" fill=\"none\" stroke-width=\"2\" stroke-linejoin=\"round\" stroke-linecap=\"round\" />\n  </svg>`;\n}\n\nfunction evolution(runner, serie) {\n  let points = serie || [];\n  // Avant d'avoir deux releves, on montre l'ecart entre la cote de reference Zeturf et la cote du moment.\n  if (points.length < 2 && runner.coteReference && runner.coteZeturf) {\n    points = [{ t: 0, v: runner.coteReference }, { t: 1, v: runner.coteZeturf }];\n  }\n  if (points.length < 2) return '<span class=\"flèche\">—</span>';\n  const premier = points[0].v;\n  const dernier = points[points.length - 1].v;\n  const delta = dernier - premier;\n  if (Math.abs(delta) < 0.05) return `${sparkline(points)}<span class=\"flèche\">stable</span>`;\n  const classe = delta > 0 ? 'hausse' : 'baisse';\n  const signe = delta > 0 ? '+' : '−';\n  return `${sparkline(points)}<span class=\"flèche ${classe}\">${signe}${Math.abs(delta).toFixed(1)}</span>`;\n}\n\nconst LIBELLES_ETAT = {\n  a_venir: 'Cotes ouvertes',\n  imminent: 'Départ imminent',\n  partie: 'Course partie',\n  cotes_non_ouvertes: 'Cotes pas encore ouvertes',\n  zeturf_indisponible: 'Zeturf indisponible',\n};\n\nfunction ligneRunner(runner, series) {\n  const classes = [];\n  if (runner.retenu) classes.push('retenu');\n  else if (runner.dansLes8) classes.push('dans-les-8');\n  if (runner.statut !== 'PARTANT') classes.push('non-partant');\n\n  const coteZ = formateCote(runner.coteZeturf);\n  const coteP = formateCote(runner.cotePmu);\n  const zc = formateCote(runner.zc);\n  const zs = formateCote(runner.zs);\n  const place =\n    runner.spMin || runner.spMax\n      ? `${formateCote(runner.spMin) || '—'} – ${formateCote(runner.spMax) || '—'}`\n      : '—';\n\n  return `<tr class=\"${classes.join(' ')}\">\n    <td class=\"num\">${runner.rang || '·'}</td>\n    <td class=\"num\">${runner.num}</td>\n    <td>\n      <div class=\"cheval\">${echappe(runner.nom)}</div>\n      ${runner.musique ? `<div class=\"musique\">${echappe(runner.musique)}</div>` : ''}\n    </td>\n    <td class=\"cote zeturf ${coteZ ? '' : 'absente'}\">${coteZ || 'non ouverte'}</td>\n    <td class=\"col-large\"><div class=\"evolution\">${evolution(runner, series && series.zeturf)}</div></td>\n    <td class=\"cote pmu col-pmu ${coteP ? '' : 'absente'}\">${coteP || '—'}</td>\n    <td class=\"cote col-option ${zc ? '' : 'absente'}\">${zc || '—'}</td>\n    <td class=\"cote col-option ${zs ? '' : 'absente'}\">${zs || '—'}</td>\n    <td class=\"cote col-option ${place === '—' ? 'absente' : ''}\">${place}</td>\n  </tr>`;\n}\n\nconst REGLAGES_DEFAUT = { coursesFrancaisesSeulement: true, partantsMinimum: 10 };\n\nfunction reglages() {\n  const r = (etatCourant && etatCourant.resume && etatCourant.resume.reglages) || {};\n  return {\n    coursesFrancaisesSeulement:\n      r.coursesFrancaisesSeulement === undefined\n        ? REGLAGES_DEFAUT.coursesFrancaisesSeulement\n        : !!r.coursesFrancaisesSeulement,\n    partantsMinimum: Number.isFinite(r.partantsMinimum) ? r.partantsMinimum : REGLAGES_DEFAUT.partantsMinimum,\n  };\n}\n\nfunction libellePortee(r) {\n  return r.coursesFrancaisesSeulement ? 'courses françaises' : 'toutes les courses';\n}\n\nfunction combinaisons(n, k) {\n  if (k === 2) return (n * (n - 1)) / 2;\n  if (k === 3) return (n * (n - 1) * (n - 2)) / 6;\n  return 0;\n}\n\n// ---- Pastille de rapport estime -----------------------------------------\n// Le calcul vit cote serveur (lib/pastille.js) : la page lit le resultat, pour que\n// la pastille affichee et le journal tenu par le serveur disent exactement la meme\n// chose. Rappel du principe : on estime ce que paierait le couple gagnant si les\n// deux favoris de la regle passaient, a partir de leurs cotes PMU (coefficient\n// 0,47 mesure sur 60 jours), et on le compare au cout de la couverture complete.\n\nconst PROFILS_MESURES = {\n  rouge: { gagnant: 71, rendu: 81, courses: 988 },\n  orange: { gagnant: 55, rendu: 82, courses: 322 },\n  vert: { gagnant: 62, rendu: 93, courses: 29 },\n};\n\nconst LIBELLE_RAPPORT = {\n  rouge: 'loin du coût',\n  orange: 'proche du coût',\n  vert: 'au niveau du coût',\n};\n\nconst SENS_RAPPORT = {\n  rouge: 'le rapport attendu reste loin sous le coût de sa sélection',\n  orange: 'le rapport attendu approche le coût de sa sélection',\n  vert: 'le rapport attendu atteint le coût de sa sélection',\n};\n\nfunction eurosArrondis(valeur) {\n  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(valeur)) + ' €';\n}\n\nfunction profilRapport(course) {\n  return course && course.profil ? course.profil : null;\n}\n\n// La pastille de l'en-tete : la couleur d'abord, les deux montants ensuite.\nfunction pastilleRapport(course) {\n  const p = profilRapport(course);\n  if (!p) {\n    return `<span class=\"pastille-rapport inconnue\">\n        <span class=\"pastille-libelle\">rapport estimé</span>\n        <span class=\"pastille-valeur\">cotes pas encore ouvertes</span>\n      </span>`;\n  }\n  return `<span class=\"pastille-rapport ${p.couleur}\" title=\"Rapport estimé du couplé gagnant si les deux favoris passent : ${eurosArrondis(\n    p.rapport\n  )} pour ${eurosArrondis(p.cout)} misés.\">\n        <span class=\"pastille-libelle\">${LIBELLE_RAPPORT[p.couleur]}</span>\n        <span class=\"pastille-valeur\">${eurosArrondis(p.rapport)} / ${eurosArrondis(p.cout)}</span>\n      </span>`;\n}\n\n// Le rapport réel du couplé gagnant, chez Zeturf et au PMU, quand la course est courue :\n// c'est ce qui permet de comparer l'estimation aux deux opérateurs.\nfunction reelCouple(course) {\n  const a = course.arrivee && course.arrivee.arrivee;\n  if (!a || a.length < 2) return null;\n  const z = ((course.rapportsZeturf || {}).COUPLE_GAGNANT || [])[0];\n  const pmu = ((course.arrivee.rapports || {}).COUPLE_GAGNANT || []).find(\n    (l) => !l.rembourse && l.euros != null\n  );\n  if (!z && !pmu) return null;\n  return { paire: `${a[0]}-${a[1]}`, zeturf: z ? z.euros : null, pmu: pmu ? pmu.euros : null };\n}\n\nfunction ligneRapportReel(course, p) {\n  const r = reelCouple(course);\n  if (!r) return '';\n  const morceaux = [];\n  if (r.zeturf != null) morceaux.push(`<strong>${euros(r.zeturf)}</strong> chez Zeturf`);\n  if (r.pmu != null) morceaux.push(`<strong>${euros(r.pmu)}</strong> au PMU`);\n  let sens = '';\n  if (r.zeturf != null && r.pmu != null) {\n    sens =\n      r.zeturf > r.pmu\n        ? 'Zeturf a payé plus que le PMU.'\n        : r.zeturf < r.pmu\n        ? 'Le PMU a payé plus que Zeturf.'\n        : 'Les deux ont payé la même chose.';\n  }\n  const favoris = (p && p.favoris) || [];\n  const passes = favoris.length === 2 && favoris.every((f) => r.paire.split('-').includes(String(f.num)));\n  return `<p class=\"bloc-rapport-reel\">Couplé gagnant ${r.paire}, rapport réel pour 1 € : ${morceaux.join(\n    ' · '\n  )}. ${sens} ${passes ? 'Les deux favoris sont passés.' : 'Les deux favoris ne sont pas passés.'}</p>`;\n}\n\n// Le detail, sous la pastille : ce que la couleur veut dire, puis les chiffres\n// mesures sur 60 jours pour ce profil.\nfunction blocRapport(course) {\n  const p = profilRapport(course);\n  if (!p) return '';\n  const mesure = PROFILS_MESURES[p.couleur];\n  return `<div class=\"bloc-rapport ${p.couleur}\">\n      <p class=\"bloc-rapport-titre\">Pastille ${p.couleur} : ${SENS_RAPPORT[p.couleur]}.</p>\n      <p>Rapport estimé si les deux favoris ${p.source === 'pmu' ? '' : 'Zeturf '}passent (n° ${(p.favoris || [])\n        .map((f) => f.num)\n        .join(' et ')}, cotes PMU ${formateCote(p.coteFavori)} et ${formateCote(p.coteDeuxieme)}) : <strong>${eurosArrondis(\n    p.rapport\n  )}</strong> pour <strong>${eurosArrondis(p.cout)}</strong> misés.</p>\n      <p>Sur 60 jours, ce profil de course a été gagnant <strong>${mesure.gagnant} fois sur 100</strong> et a rendu <strong>${\n    mesure.rendu\n  } € pour 100 €</strong> misés (${mesure.courses} courses, 5, 6 ou 7 chevaux, rapports du PMU).</p>\n      ${ligneRapportReel(course, p)}\n    </div>`;\n}\n\nfunction euros(valeur) {\n  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(valeur) + ' €';\n}\n\nfunction ligneAJouer(course) {\n  if (!course.cotesOuvertes) {\n    return `<span class=\"entete-a-jouer attente\"><span class=\"entete-a-jouer-libelle\">À jouer</span>\n      <span class=\"entete-a-jouer-numeros\">cotes pas encore ouvertes</span></span>`;\n  }\n  const n = course.retenus.length;\n  if (!n) {\n    return `<span class=\"entete-a-jouer attente\"><span class=\"entete-a-jouer-libelle\">À jouer</span>\n      <span class=\"entete-a-jouer-numeros\">pas de sélection : cotes Zeturf manquantes</span></span>`;\n  }\n  return `<span class=\"entete-a-jouer\">\n      <span class=\"entete-a-jouer-libelle\">À jouer</span>\n      <span class=\"entete-a-jouer-numeros\">${echappe(course.retenus.join(' - '))}</span>\n      <span class=\"entete-a-jouer-detail\">${n} chevaux</span>\n    </span>`;\n}\n\nfunction blocCombinaisons(course) {\n  if (!course.cotesOuvertes) return '';\n  const n = course.retenus.length;\n  if (n < 2) return '';\n  const jumele = combinaisons(n, 2);\n  const trio = combinaisons(n, 3);\n  return `<div class=\"combinaisons\">\n      <span><strong>Les 2 premiers, quel que soit l'ordre</strong> (jumelé gagnant) : ${jumele} combinaison${\n        jumele > 1 ? 's' : ''\n      } · couverture <strong>${jumele} €</strong> · rentable si le rapport dépasse <strong>${jumele} €</strong></span>\n      <span><strong>Les 3 premiers, quel que soit l'ordre</strong> (trio) : ${trio} combinaison${\n        trio > 1 ? 's' : ''\n      } · couverture <strong>${trio} €</strong> · rentable si le rapport dépasse <strong>${trio} €</strong></span>\n      <span class=\"combinaisons-moyenne\">Moyenne sur 14 jours (406 courses) : il faudrait en moyenne 25 € en couplé gagnant et 68 € en trio pour couvrir la mise.</span>\n    </div>`;\n}\n\nfunction couplesPmu(course) {\n  const retenus = new Set(course.retenus || []);\n  const couples = course.couplesPmu || {};\n  const lignes = [];\n  for (const [cle, rapport] of Object.entries(couples)) {\n    const [a, b] = cle.split('-').map(Number);\n    if (!retenus.has(a) || !retenus.has(b)) continue;\n    lignes.push({ cle: `${a}-${b}`, rapport });\n  }\n  if (!lignes.length) return '';\n  lignes.sort((x, y) => x.rapport - y.rapport);\n  const affichees = lignes.slice(0, 12);\n  const reste = lignes.length - affichees.length;\n  return `<div class=\"couples-pmu\">\n    <span class=\"couples-pmu-titre\">Repère PMU, couplé gagnant</span>\n    ${affichees\n      .map((l) => `<span class=\"couple\">${l.cle} <strong>${formateCote(l.rapport)}</strong></span>`)\n      .join('<span class=\"couple-sep\">·</span>')}\n    ${reste > 0 ? `<span class=\"couple\">+ ${reste} autre${reste > 1 ? 's' : ''}</span>` : ''}\n    <span class=\"couples-pmu-note\">cotes du PMU, pas de Zeturf</span>\n  </div>`;\n}\n\n// Etat deplie / replie des courses : garde d'un rendu a l'autre et d'un lancement\n// a l'autre, pour qu'une course ouverte le reste apres un rafraichissement.\n// La legende de la pastille s'ouvre la premiere fois, puis reste dans l'etat ou\n// il l'a laissee : fermee, elle tient sur une ligne au-dessus des courses.\nconst CLE_LEGENDE = 'hippisme-legende-ouverte';\nconst legendeRapport = document.getElementById('legende-rapport');\nif (legendeRapport) {\n  try {\n    if (localStorage.getItem(CLE_LEGENDE) === 'fermee') legendeRapport.open = false;\n  } catch {}\n  legendeRapport.addEventListener('toggle', () => {\n    try {\n      localStorage.setItem(CLE_LEGENDE, legendeRapport.open ? 'ouverte' : 'fermee');\n    } catch {}\n  });\n}\n\nconst CLE_OUVERTES = 'hippisme-courses-ouvertes';\nlet coursesOuvertes = new Set();\ntry {\n  const brut = JSON.parse(localStorage.getItem(CLE_OUVERTES) || '[]');\n  if (Array.isArray(brut)) coursesOuvertes = new Set(brut);\n} catch {\n  coursesOuvertes = new Set();\n}\n\nfunction estOuverte(cle) {\n  return coursesOuvertes.has(cle);\n}\n\nfunction basculerCourse(carte) {\n  const cle = carte.dataset.cle;\n  const ouverte = carte.classList.toggle('ouverte');\n  carte.classList.toggle('repliee', !ouverte);\n  const bouton = carte.querySelector('.carte-entete');\n  if (bouton) bouton.setAttribute('aria-expanded', ouverte ? 'true' : 'false');\n  const bascule = carte.querySelector('.bascule');\n  if (bascule) bascule.textContent = ouverte ? 'Replier' : 'Déplier';\n  if (ouverte) coursesOuvertes.add(cle);\n  else coursesOuvertes.delete(cle);\n  try {\n    localStorage.setItem(CLE_OUVERTES, JSON.stringify([...coursesOuvertes]));\n  } catch {}\n}\n\nfunction euros(valeur) {\n  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valeur) + ' €';\n}\n\nconst LIBELLES_PARI = {\n  SIMPLE_GAGNANT: 'Simple gagnant',\n  SIMPLE_PLACE: 'Simple placé',\n  COUPLE_GAGNANT: 'Couplé gagnant',\n  COUPLE_PLACE: 'Couplé placé',\n  TRIO: 'Trio',\n};\n\nfunction blocArrivee(course) {\n  const a = course.arrivee;\n  if (!a) return '';\n  const places = ['1er', '2e', '3e', '4e', '5e'];\n  const cinq = (a.arrivee || []).slice(0, 5);\n  const gagnantOk = course.retenus.includes(cinq[0]);\n  const coupleOk = cinq.length > 1 && course.retenus.includes(cinq[0]) && course.retenus.includes(cinq[1]);\n  const trioOk = cinq.length > 2 && coupleOk && course.retenus.includes(cinq[2]);\n  const notes = [];\n  if (a.nonPartants && a.nonPartants.length) notes.push(`Non-partant${a.nonPartants.length > 1 ? 's' : ''} : ${a.nonPartants.join(' - ')}`);\n  if (a.disqualifies && a.disqualifies.length) notes.push(`Disqualifié${a.disqualifies.length > 1 ? 's' : ''} : ${a.disqualifies.join(' - ')}`);\n\n  const rapports = Object.entries(a.rapports || {}).map(([type, lignes]) => {\n    const texte = lignes\n      .map((l) => {\n        if (l.rembourse) {\n          return `<span class=\"rapport-valeur\">remboursé${\n            l.euros != null ? ' (' + euros(l.euros) + ' pour 1 €)' : ''\n          }</span>`;\n        }\n        const combi = l.combinaison ? `${l.combinaison} : ` : '';\n        const montant = l.euros != null ? `<strong>${euros(l.euros)}</strong>` : 'non communiqué';\n        const nonPartant = /NP/.test(l.combinaison || '')\n          ? ' <span class=\"rapport-note\">(non-partant)</span>'\n          : '';\n        return `<span class=\"rapport-valeur\">${combi}${montant}${nonPartant}</span>`;\n      })\n      .join(' · ');\n    return `<span class=\"rapport-ligne\"><span class=\"rapport-type\">${LIBELLES_PARI[type] || type}</span> ${texte}</span>`;\n  });\n\n  return `<div class=\"arrivee\">\n      <span class=\"arrivee-titre\">Arrivée${a.definitive ? ' officielle' : ''}</span>\n      <span class=\"arrivee-chevaux\">${cinq\n        .map((n, i) => `<span class=\"arrivee-place\">${places[i]} <strong>${n}</strong></span>`)\n        .join('')}</span>\n      <span class=\"arrivee-selection\">Dans la sélection : gagnant <strong class=\"${gagnantOk ? 'oui' : 'non'}\">${\n        gagnantOk ? 'oui' : 'non'\n      }</strong> · les 2 premiers <strong class=\"${coupleOk ? 'oui' : 'non'}\">${\n        coupleOk ? 'oui' : 'non'\n      }</strong> · les 3 premiers <strong class=\"${trioOk ? 'oui' : 'non'}\">${trioOk ? 'oui' : 'non'}</strong></span>\n      ${notes.length ? `<span class=\"arrivee-notes\">${echappe(notes.join(' · '))}</span>` : ''}\n    </div>\n    ${\n      rapports.length\n        ? `<div class=\"rapports\">\n      <span class=\"rapports-titre\">Rapports PMU, pour 1 €</span>\n      ${rapports.join('')}\n    </div>`\n        : `<div class=\"rapports\"><span class=\"rapports-titre\">Rapports PMU</span><span class=\"rapport-ligne\">Rapports pas encore publiés pour cette course.</span></div>`\n    }\n    ${blocRapportsZeturf(course)}`;\n}\n\n// Les rapports Zeturf de la course courue, à côté de ceux du PMU : même base, pour 1 €.\nfunction blocRapportsZeturf(course) {\n  const z = course.rapportsZeturf;\n  if (!z || !Object.keys(z).length) return '';\n  const lignes = Object.entries(z).map(([type, liste]) => {\n    const texte = liste\n      .map(\n        (l) =>\n          `<span class=\"rapport-valeur\">${l.combinaison ? l.combinaison + ' : ' : ''}<strong>${euros(\n            l.euros\n          )}</strong></span>`\n      )\n      .join(' · ');\n    return `<span class=\"rapport-ligne\"><span class=\"rapport-type\">${LIBELLES_PARI[type] || type}</span> ${texte}</span>`;\n  });\n  return `<div class=\"rapports rapports-zeturf\">\n      <span class=\"rapports-titre\">Rapports Zeturf, pour 1 €</span>\n      ${lignes.join('')}\n    </div>`;\n}\n\n// Ligne de diagnostic : d'ou vient la cote Zeturf de cette course, et a quelle heure\n// elle a ete relevee. Sert a verifier en un coup d'oeil si l'appariement a marche.\nfunction ligneDiagnosticZeturf(course) {\n  if (course.sourceCotes === 'pmu') {\n    const releve = course.cotesPmuReleveesA ? heure(Date.parse(course.cotesPmuReleveesA), TZ_PARIS) : null;\n    return `<p class=\"diag-zeturf secours\">Zeturf injoignable pour cette course : la sélection est calculée avec les cotes PMU${\n      releve ? ', relevées à ' + echappe(releve) : ''\n    }.</p>`;\n  }\n  if (course.zeturf) {\n    const releve = course.zeturf.releveA ? heure(Date.parse(course.zeturf.releveA), TZ_PARIS) : null;\n    const methode = course.zeturf.methodeRapprochement || 'appariement';\n    return `<p class=\"diag-zeturf\">Zeturf : page R${course.zeturf.reunion}C${course.zeturf.course} appariée (${\n      echappe(methode)\n    })${releve ? ', cotes relevées à ' + echappe(releve) : ''}.</p>`;\n  }\n  return `<p class=\"diag-zeturf manque\">Zeturf : aucune page appariée pour cette course, donc pas de cote Zeturf. Les cotes du PMU restent affichées pour comparaison.</p>`;\n}\n\nfunction carteCourse(course, passe) {\n  const lignes = course.runners\n    .map((r) => ligneRunner(r, course.series ? course.series[r.num] : null))\n    .join('');\n\n  const retenus = course.retenus.length ? course.retenus.join(' · ') : 'aucun (cotes pas encore ouvertes)';\n  const sept = course.sept.length ? course.sept.join(' · ') : '—';\n  const lien = course.zeturf\n    ? `<a href=\"${echappe(course.zeturf.url)}\" target=\"_blank\" rel=\"noreferrer\">Voir la course sur Zeturf</a>`\n    : '<span>Course Zeturf non rapprochée</span>';\n  const fraicheur = course.zeturf && course.zeturf.referenceDateTime\n    ? `Cotes Zeturf de ${heure(Date.parse(course.zeturf.referenceDateTime), TZ_PARIS)}`\n    : '';\n  const nbCotes = course.nbCotes\n    ? `${course.nbCotes} chevaux cotés sur ${course.partantsDeclares}`\n    : (course.raisonSansCotes || 'aucune cote');\n\n  const cle = `${course.date || ''}|R${course.reunion}C${course.course}`;\n  const ouvert = estOuverte(cle);\n  return `<article class=\"carte${ouvert ? ' ouverte' : ' repliee'}\" data-etat=\"${course.etatCourse}\" data-hippodrome=\"${echappe(course.hippodrome)}\" data-cle=\"${echappe(cle)}\">\n    <button class=\"carte-entete\" type=\"button\" aria-expanded=\"${ouvert ? 'true' : 'false'}\">\n      <div class=\"carte-titre\">\n        <span class=\"numero-course\">R${course.reunion}C${course.course}</span>\n        <span class=\"titre-course\">${echappe(course.hippodrome)} · ${echappe(course.libelle)}</span>\n        <span class=\"details-course\">\n          ${heure(course.heureDepart, TZ_PARIS)} Paris · ${heure(course.heureDepart, TZ_MEXICO)} Mexico ·${\n            course.pays && course.pays !== 'FRA' ? ' ' + echappe(course.pays) + ' ·' : ''\n          }\n          ${echappe(course.discipline)} ${course.distance ? course.distance + ' m' : ''} ·\n          ${course.partantsDeclares} partants déclarés\n        </span>\n      </div>\n      <div class=\"badges\">\n        ${passe ? '' : pastilleRapport(course)}\n        <span class=\"badge ${course.etatCourse}\">${\n          passe && course.etatCourse === 'partie' ? 'Arrivée' : LIBELLES_ETAT[course.etatCourse] || course.etatCourse\n        }</span>\n        <span class=\"badge seuil${course.retenus.length ? '' : ' sans-selection'}\">${\n          course.retenus.length ? course.retenus.length + ' chevaux' : 'pas de sélection'\n        }</span>\n        <span class=\"compte-a-rebours\">${compteARebours(course.heureDepart, passe)}</span>\n        ${\n          course.arrivee && course.arrivee.arrivee && course.arrivee.arrivee.length\n            ? `<span class=\"badge arrivee-badge\">Arrivée ${course.arrivee.arrivee.slice(0, 3).join(' - ')}</span>`\n            : ''\n        }\n      </div>\n      ${ligneAJouer(course)}\n      <span class=\"bascule\">${ouvert ? 'Replier' : 'Déplier'}</span>\n    </button>\n    <div class=\"carte-corps\">\n    ${passe ? '' : blocRapport(course)}\n    ${ligneDiagnosticZeturf(course)}\n    ${blocArrivee(course)}\n    ${blocCombinaisons(course)}\n    ${couplesPmu(course)}\n    <div class=\"tableau\">\n    <table>\n      <thead>\n        <tr>\n          <th>Rang</th>\n          <th>N°</th>\n          <th>Cheval</th>\n          <th>${course.sourceCotes === 'pmu' ? 'Cote Zeturf SG' : 'Cote Zeturf SG (décide)'}</th>\n          <th class=\"col-large\">Évolution</th>\n          <th class=\"col-pmu\">${course.sourceCotes === 'pmu' ? 'PMU SG (décide)' : 'PMU SG'}</th>\n          <th class=\"col-option\">ZEcouillon</th>\n          <th class=\"col-option\">ZEshow</th>\n          <th class=\"col-option\">Placé</th>\n        </tr>\n      </thead>\n      <tbody>${lignes}</tbody>\n    </table>\n    </div>\n    <div class=\"pied-course\">\n      <span>Seuil appliqué : <strong>${echappe(course.seuil.libelle)}</strong></span>\n      ${\n        course.cotesOuvertes\n          ? `<span>Les 7 plus basses : <strong>${echappe(sept)}</strong></span>\n      <span>Retenus (${course.retenus.length}) : <strong>${echappe(retenus)}</strong></span>\n      <span>${echappe(nbCotes)}${fraicheur ? ' · ' + echappe(fraicheur) : ''}</span>`\n          : course.cotesOuvertes\n          ? `<span>Pas de sélection : ${echappe(course.raisonSansCotes || 'cotes Zeturf indisponibles')}. Les cotes du PMU restent affichées à titre indicatif.</span>`\n          : `<span>Aucune cote pour l'instant : la sélection se calculera dès l'ouverture des paris</span>`\n      }\n      ${lien}\n    </div>\n    </div>\n  </article>`;\n}\n\n// Meme regle de tri que le serveur : heure de depart croissante, puis hippodrome et\n// numero de course. La liste affichee reste chronologique quel que soit le filtre.\nfunction comparerParDepart(a, b) {\n  const ta = Number.isFinite(a.heureDepart) ? a.heureDepart : Infinity;\n  const tb = Number.isFinite(b.heureDepart) ? b.heureDepart : Infinity;\n  if (ta !== tb) return ta - tb;\n  const ha = String(a.hippodrome || '');\n  const hb = String(b.hippodrome || '');\n  if (ha !== hb) return ha.localeCompare(hb, 'fr');\n  if ((a.reunion || 0) !== (b.reunion || 0)) return (a.reunion || 0) - (b.reunion || 0);\n  return (a.course || 0) - (b.course || 0);\n}\n\n// Les trois cases de la pastille : vert, orange, rouge. Toutes cochees au depart,\n// donc aucun filtrage tant qu'il n'en decoche pas une.\nlet jourPasseCourant = false;\n\nfunction casesCouleur() {\n  return el.filtreCouleurs ? [...el.filtreCouleurs.querySelectorAll('input[type=checkbox]')] : [];\n}\n\nfunction couleursChoisies() {\n  const cases = casesCouleur();\n  const cochees = cases.filter((c) => c.checked).map((c) => c.value);\n  return { cochees, toutes: cases.length > 0 && cochees.length === cases.length };\n}\n\nfunction couleurDeCourse(course) {\n  const p = profilRapport(course);\n  return p ? p.couleur : null;\n}\n\nfunction filtreEtatHippodrome(course) {\n  const choix = el.filtreEtat.value;\n  if (choix === 'a_venir' && (!course.cotesOuvertes || course.etatCourse === 'partie')) return false;\n  if (choix === 'cotes' && !course.cotesOuvertes) return false;\n  if (choix === 'parties' && course.etatCourse !== 'partie') return false;\n  const hippo = el.filtreHippodrome.value;\n  if (hippo && course.hippodrome !== hippo) return false;\n  return true;\n}\n\nfunction filtre(course) {\n  if (!filtreEtatHippodrome(course)) return false;\n  // Sur un jour passe il n'y a pas de pastille : le filtre de couleur ne s'applique pas.\n  if (jourPasseCourant) return true;\n  const { cochees, toutes } = couleursChoisies();\n  if (toutes) return true;\n  const couleur = couleurDeCourse(course);\n  return !!couleur && cochees.includes(couleur);\n}\n\n// Le compte affiche dans chaque case : combien de courses de cette couleur avec les\n// autres filtres en cours. Il se met a jour a chaque rendu.\nfunction majComptesCouleurs(courses) {\n  if (!el.filtreCouleurs) return;\n  const comptes = { vert: 0, orange: 0, rouge: 0 };\n  for (const c of courses) {\n    const couleur = couleurDeCourse(c);\n    if (couleur && comptes[couleur] !== undefined) comptes[couleur] += 1;\n  }\n  for (const [couleur, nombre] of Object.entries(comptes)) {\n    const cible = el.filtreCouleurs.querySelector(`[data-compte=\"${couleur}\"]`);\n    if (cible) cible.textContent = String(nombre);\n  }\n}\n\nfunction libelleFiltreEtat() {\n  const option = el.filtreEtat.options[el.filtreEtat.selectedIndex];\n  return option ? option.textContent.trim() : '';\n}\n\nfunction infoHippodrome(etat, nom) {\n  return ((etat.resume && etat.resume.hippodromes) || []).find((h) => h.nom === nom) || null;\n}\n\nfunction messageVide(etat) {\n  const hippo = el.filtreHippodrome.value;\n  if (hippo) {\n    const info = infoHippodrome(etat, hippo);\n    const jouables = info ? info.eligibles : 0;\n    if (info && jouables === 0) {\n      return `<p class=\"vide\"><strong>${echappe(hippo)}</strong> : ${info.coursesJour} course${\n        info.coursesJour > 1 ? 's' : ''\n      } aujourd'hui, mais aucune avec ${reglages().partantsMinimum} partants déclarés ou plus. Votre règle ne prévoit rien sur cet hippodrome.</p>`;\n    }\n    return `<p class=\"vide\"><strong>${echappe(hippo)}</strong> : ${jouables} course${\n      jouables > 1 ? 's' : ''\n    } avec ${reglages().partantsMinimum} partants ou plus, mais aucune ne correspond au filtre « ${echappe(\n      libelleFiltreEtat()\n    )} ».<br /><button type=\"button\" id=\"bouton-tout-voir\">Voir toutes les courses de ${echappe(hippo)}</button></p>`;\n  }\n  const { cochees, toutes } = couleursChoisies();\n  if (!toutes && cochees.length === 0) {\n    return '<p class=\"vide\">Aucune couleur n\\'est cochée dans le filtre <strong>Pastille</strong> : cochez au moins une couleur, ou les trois, pour revoir les courses.</p>';\n  }\n  const couleurActive = !toutes\n    ? ` Seules les courses dont la pastille est ${cochees.map((c) => LIBELLE_RAPPORT[c]).join(' ou ')} sont gardées.`\n    : '';\n  return `<p class=\"vide\">Aucune course ne correspond au filtre. Essayez « Toutes les courses éligibles », ou attendez l\\'ouverture des cotes.${couleurActive}</p>`;\n}\n\nlet derniereDateRendue = '';\n\nfunction rendre() {\n  if (!etatCourant) return;\n  const etat = etatCourant;\n  const passe = !!(etat.resume && etat.resume.jourPasse);\n  jourPasseCourant = passe;\n  // Pas de pastille sur un jour passe : la case de filtre disparait avec elle.\n  if (el.filtreCouleurs) el.filtreCouleurs.hidden = passe;\n  majComptesCouleurs((etat.courses || []).filter(filtreEtatHippodrome));\n  // Sur une journee passee, le filtre « a venir » ne montrerait rien : on bascule une fois sur\n  // « toutes les courses » quand on arrive sur ce jour.\n  if (passe && etat.date !== derniereDateRendue && el.filtreEtat.value === 'a_venir') {\n    el.filtreEtat.value = 'toutes';\n  }\n  derniereDateRendue = etat.date || '';\n  const courses = (etat.courses || []).filter(filtre).sort(comparerParDepart);\n\n  el.compteurs.innerHTML = [\n    `<span class=\"pastille\">Courses au programme <strong>${etat.resume?.coursesDuJour ?? 0}</strong></span>`,\n    `<span class=\"pastille\">Retenues par les filtres (${reglages().coursesFrancaisesSeulement ? 'France' : 'toutes'}, ${reglages().partantsMinimum}+) <strong>${etat.resume?.coursesEligibles ?? 0}</strong></span>`,\n    `<span class=\"pastille\">Cotes ouvertes <strong>${etat.resume?.coursesAvecCotes ?? 0}</strong></span>`,\n    `<span class=\"pastille\">Affichées <strong>${courses.length}</strong></span>`,\n    `<span class=\"pastille\">Relevé PMU/Zeturf en <strong>${etat.dureeMs ? (etat.dureeMs / 1000).toFixed(1) + ' s' : '—'}</strong></span>`,\n  ].join('');\n\n  const dates = (etat.resume && etat.resume.datesDisponibles) || [];\n  const datesIso = dates.map((d) => `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`);\n  const joursPasses = (etat.resume && etat.resume.joursPasses) || [];\n  const jourCourant = etat.date || '';\n  const optionJour = (d) => {\n    const libelle = new Intl.DateTimeFormat('fr-FR', {\n      weekday: 'short',\n      day: 'numeric',\n      month: 'short',\n      timeZone: TZ_PARIS,\n    }).format(new Date(d + 'T12:00:00'));\n    return `<option value=\"${d}\"${d === jourCourant ? ' selected' : ''}>${libelle}</option>`;\n  };\n  el.filtreDate.innerHTML =\n    (joursPasses.length\n      ? `<optgroup label=\"Jours passés (cotes figées)\">${joursPasses.map(optionJour).join('')}</optgroup>`\n      : '') + `<optgroup label=\"Aujourd'hui et à venir\">${datesIso.map(optionJour).join('')}</optgroup>`;\n\n  const listeHippo = (etat.resume && etat.resume.hippodromes) || [];\n  const valeurActuelle = el.filtreHippodrome.value || el.filtreHippodrome.dataset.demande || '';\n  if (el.filtreHippodrome.dataset.demande) delete el.filtreHippodrome.dataset.demande;\n  el.filtreHippodrome.innerHTML =\n    '<option value=\"\">Tous les hippodromes</option>' +\n    listeHippo\n      .map((h) => {\n        const detail = String(h.eligibles);\n        return `<option value=\"${echappe(h.nom)}\"${h.nom === valeurActuelle ? ' selected' : ''}>${echappe(h.nom)} (${detail})</option>`;\n      })\n      .join('');\n  if (valeurActuelle) el.filtreHippodrome.value = valeurActuelle;\n\n  const hippoChoisi = el.filtreHippodrome.value;\n  const info = hippoChoisi ? infoHippodrome(etat, hippoChoisi) : null;\n  if (info) {\n    const eligiblesIci = (etat.courses || []).filter((c) => c.hippodrome === info.nom);\n    const sansCotes = eligiblesIci.filter((c) => !c.cotesOuvertes).length;\n    const masquees = eligiblesIci.length - courses.length;\n    const morceaux = [\n      `<strong>${echappe(info.nom)}</strong>`,\n      `${info.coursesJour} course${info.coursesJour > 1 ? 's' : ''} aujourd'hui`,\n      `${info.eligibles} avec ${reglages().partantsMinimum} partants ou plus`,\n      `${courses.length} affichée${courses.length > 1 ? 's' : ''} (filtre « ${echappe(libelleFiltreEtat())} »)`,\n    ];\n    if (masquees > 0) {\n      morceaux.push(\n        `${masquees} masquée${masquees > 1 ? 's' : ''}${sansCotes ? ` dont ${sansCotes} sans cotes ouvertes` : ''}`\n      );\n    }\n    el.contexte.innerHTML = morceaux.join(' · ');\n  } else {\n    el.contexte.innerHTML = '';\n  }\n\n  const messages = [];\n  if (etat.resume && etat.resume.jourPasse) {\n    messages.push(\n      `<div class=\"message jour-passe\"><strong>Journée passée.</strong> Les cotes affichées sont les cotes finales, figées à l'arrivée : la sélection est celle que la règle donnait au départ. Pas de rafraîchissement automatique sur un jour passé.</div>`\n    );\n  }\n  const source = etat.resume && etat.resume.sourceCotes;\n  if (source === 'pmu' || source === 'mixte') {\n    const dernier = etat.resume.dernierZeturfOk;\n    const quand = dernier\n      ? `Dernier relevé Zeturf réussi : ${echappe(heure(Date.parse(dernier), TZ_PARIS))} (heure de Paris).`\n      : 'Aucun relevé Zeturf réussi depuis le démarrage.';\n    const combien =\n      source === 'pmu'\n        ? 'Toutes les sélections sont calculées avec les cotes PMU.'\n        : `${etat.resume.coursesSourcePmu} course(s) sur ${etat.resume.coursesEligibles} calculée(s) avec les cotes PMU, les autres avec Zeturf.`;\n    // Combien de courses Zeturf a vraiment listees : c'est ce qui mesure une page tronquee.\n    const listees = etat.resume.zeturfCoursesListees;\n    const eligibles = etat.resume.coursesEligibles;\n    const apparies = Math.round((etat.resume.tauxApparies || 0) * eligibles);\n    const detailListe =\n      typeof listees !== 'number'\n        ? ''\n        : listees === 0\n        ? \"Zeturf n'a listé aucune course.\"\n        : `Zeturf n'a listé que ${listees} course${listees > 1 ? 's' : ''} sur ${eligibles} éligibles au PMU, et ${apparies} ont pu être rapprochées.`;\n    messages.push(\n      `<div class=\"message cotes-pmu\"><strong>Cotes PMU — Zeturf injoignable.</strong> ${echappe(\n        combien\n      )} ${echappe(detailListe)} La règle ne change pas : les 7 cotes les plus basses, puis 6 ou 7 chevaux selon le nombre de partants. ${quand} Le bouton « Tester Zeturf » ci-dessus donne le code de réponse exact.</div>`\n    );\n  } else if (etat.resume && etat.resume.zeturfOk === false) {\n    messages.push(\n      `<div class=\"message zeturf-ko\"><strong>Zeturf ne répond pas depuis cet ordinateur.</strong> Aucune cote n'est disponible, ni chez Zeturf ni chez le PMU, pour l'instant.</div>`\n    );\n  }\n  const avertissements = (etat.avertissements || []).filter((a) => {\n    // Le badge « Cotes PMU » dit deja, mieux, que Zeturf est injoignable.\n    if (source === 'pmu' || source === 'mixte') {\n      return !/^(programme Zeturf indisponible|cotes Zeturf indisponibles pour cette journee)/.test(a);\n    }\n    return true;\n  });\n  for (const a of avertissements) messages.push(`<div class=\"message avertissement\">${echappe(a)}</div>`);\n  for (const e of (etat.erreurs || []).slice(-4)) messages.push(`<div class=\"message\">${echappe(e)}</div>`);\n  el.messages.innerHTML = messages.join('');\n\n  el.courses.innerHTML = courses.length ? courses.map((c) => carteCourse(c, passe)).join('') : messageVide(etat);\n  const boutonToutVoir = document.getElementById('bouton-tout-voir');\n  if (boutonToutVoir) {\n    boutonToutVoir.addEventListener('click', () => {\n      el.filtreEtat.value = 'toutes';\n      rendre();\n    });\n  }\n\n  const r = reglages();\n  const sousTitre = document.getElementById('sous-titre');\n  if (sousTitre) {\n    sousTitre.textContent = `Sélection selon les cotes Zeturf · ${libellePortee(r)} · ${r.partantsMinimum} partants et plus`;\n  }\n\n  el.dernierReleve.textContent = heureLongue(etat.genere);\n  if (etat.resume && etat.resume.version) {\n    const v = document.getElementById('version');\n    if (v) v.textContent = `version ${etat.resume.version}`;\n  }\n  if (etat.date) {\n    const jour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ_PARIS }).format(new Date(etat.date + 'T12:00:00'));\n    document.getElementById('date-jour').textContent = jour;\n  }\n}\n\nlet minuterieProgression = null;\n\nfunction arreterProgression() {\n  if (minuterieProgression) clearInterval(minuterieProgression);\n  minuterieProgression = null;\n  const zone = document.getElementById('progression');\n  if (zone) zone.hidden = true;\n}\n\nfunction demarrerProgression() {\n  const zone = document.getElementById('progression');\n  if (!zone) return;\n  const debut = Date.now();\n  let visible = false;\n  const peindre = (p) => {\n    if (!p || !p.actif || !p.total) return;\n    // Ne montrer que l'avancement de la journee demandee : au demarrage, le serveur\n    // peut encore finir le releve du jour en cours.\n    if (dateAffichee && p.date && p.date !== dateAffichee) return;\n    if (!visible && Date.now() - debut < 400) return;\n    visible = true;\n    zone.hidden = false;\n    const pct = Math.max(2, Math.round((p.fait / p.total) * 100));\n    document.getElementById('progression-texte').textContent = `Chargement des courses : ${p.fait} sur ${p.total}`;\n    document.getElementById(\"progression-barre\").style.width = `${pct}%`;\n  };\n  const boucle = () => {\n    fetch('/api/progression', { cache: 'no-store' })\n      .then((r) => r.json())\n      .then(peindre)\n      .catch(() => {});\n  };\n  boucle();\n  arreterProgression();\n  minuterieProgression = setInterval(boucle, 500);\n}\n\nasync function charger(forcer = false) {\n  if (chargement) return;\n  chargement = true;\n  el.bouton.disabled = true;\n  demarrerProgression();\n  try {\n    const params = new URLSearchParams();\n    if (forcer) params.set('refresh', '1');\n    if (dateAffichee) params.set('date', dateAffichee);\n    const requete = params.toString();\n    const reponse = await fetch(`/api/state${requete ? '?' + requete : ''}`, { cache: 'no-store' });\n    etatCourant = await reponse.json();\n    rendre();\n  } catch (e) {\n    el.messages.innerHTML = `<div class=\"message\">Connexion au serveur impossible : ${echappe(e.message)}</div>`;\n  } finally {\n    chargement = false;\n    el.bouton.disabled = false;\n    arreterProgression();\n  }\n}\n\nfunction horloges() {\n  const maintenant = new Date();\n  const fmt = (tz) =>\n    new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz }).format(maintenant);\n  el.horlogeParis.textContent = fmt(TZ_PARIS);\n  el.horlogeMexico.textContent = fmt(TZ_MEXICO);\n}\n\n// Fenetre Parametres\nconst modale = document.getElementById('modale');\nconst boutonParametres = document.getElementById('bouton-parametres');\nconst selectPartants = document.getElementById('reglage-partants');\nconst messageReglage = document.getElementById('reglage-message');\n\nfor (let n = 6; n <= 24; n += 1) {\n  const option = document.createElement('option');\n  option.value = String(n);\n  option.textContent = String(n);\n  selectPartants.appendChild(option);\n}\n\nfunction ouvrirParametres() {\n  const r = reglages();\n  document.getElementById('portee-francaises').checked = r.coursesFrancaisesSeulement;\n  document.getElementById('portee-toutes').checked = !r.coursesFrancaisesSeulement;\n  selectPartants.value = String(r.partantsMinimum);\n  messageReglage.hidden = true;\n  messageReglage.textContent = '';\n  modale.hidden = false;\n  document.getElementById('reglage-enregistrer').focus();\n}\n\nfunction fermerParametres() {\n  modale.hidden = true;\n}\n\nasync function enregistrerReglages() {\n  const bouton = document.getElementById('reglage-enregistrer');\n  const voulu = {\n    coursesFrancaisesSeulement: document.getElementById('portee-francaises').checked,\n    partantsMinimum: Number(selectPartants.value),\n  };\n  bouton.disabled = true;\n  messageReglage.hidden = false;\n  messageReglage.textContent = 'Enregistrement, nouveau relevé en cours…';\n  try {\n    const reponse = await fetch('/api/reglages', {\n      method: 'POST',\n      headers: { 'Content-Type': 'application/json' },\n      body: JSON.stringify(voulu),\n    });\n    const resultat = await reponse.json();\n    if (!resultat.ok) throw new Error('refusé par le serveur');\n    messageReglage.textContent = 'Réglages enregistrés. Nouveau relevé en cours…';\n    const limite = Date.now() + 40000;\n    while (Date.now() < limite) {\n      await new Promise((res) => setTimeout(res, 2000));\n      const etat = await fetch(\"/api/state\", { cache: \"no-store\" }).then((reponse2) => reponse2.json());\n      const r2 = etat.resume && etat.resume.reglages;\n      if (r2 && r2.partantsMinimum === voulu.partantsMinimum && r2.coursesFrancaisesSeulement === voulu.coursesFrancaisesSeulement) {\n        etatCourant = etat;\n        rendre();\n        messageReglage.textContent = 'Réglages appliqués.';\n        bouton.disabled = false;\n        setTimeout(fermerParametres, 700);\n        return;\n      }\n    }\n    messageReglage.textContent = 'Réglages enregistrés. Le prochain relevé les appliquera dans un instant.';\n  } catch (e) {\n    messageReglage.textContent = `Enregistrement impossible : ${e.message}`;\n  } finally {\n    bouton.disabled = false;\n  }\n}\n\nboutonParametres.addEventListener('click', ouvrirParametres);\ndocument.getElementById('reglage-annuler').addEventListener('click', fermerParametres);\ndocument.getElementById('reglage-enregistrer').addEventListener('click', enregistrerReglages);\nmodale.addEventListener('click', (evenement) => {\n  if (evenement.target === modale) fermerParametres();\n});\ndocument.addEventListener('keydown', (evenement) => {\n  if (evenement.key === 'Escape' && !modale.hidden) fermerParametres();\n});\n\n// Theme : clair par defaut, sombre si l'utilisateur l'a choisi\nconst CLE_THEME = 'hippisme-theme';\nfunction appliquerTheme(sombre) {\n  document.body.classList.toggle('sombre', sombre);\n  document.getElementById('bouton-theme').textContent = sombre ? 'Passer en thème clair' : 'Passer en thème sombre';\n}\nconst themeDemande = new URLSearchParams(location.search).get('theme');\nappliquerTheme(themeDemande ? themeDemande === 'sombre' : localStorage.getItem(CLE_THEME) === 'sombre');\ndocument.getElementById('bouton-theme').addEventListener('click', () => {\n  const sombre = !document.body.classList.contains('sombre');\n  localStorage.setItem(CLE_THEME, sombre ? 'sombre' : 'clair');\n  appliquerTheme(sombre);\n});\n\nel.courses.addEventListener('click', (evenement) => {\n  const bouton = evenement.target.closest('.carte-entete');\n  if (!bouton) return;\n  const carte = bouton.closest('article.carte');\n  if (carte) basculerCourse(carte);\n});\n\nel.bouton.addEventListener('click', () => charger(true));\nel.filtreEtat.addEventListener('change', rendre);\n\n// Cases de la pastille : on garde la classe « cochee » pour l'affichage, et on\n// redessine aussitot.\nfor (const c of casesCouleur()) {\n  c.closest('.filtre-couleur').classList.toggle('cochee', c.checked);\n  c.addEventListener('change', () => {\n    c.closest('.filtre-couleur').classList.toggle('cochee', c.checked);\n    rendre();\n  });\n}\nconst boutonTestZeturf = document.getElementById('bouton-test-zeturf');\nif (boutonTestZeturf) {\n  boutonTestZeturf.addEventListener('click', async () => {\n    const zone = document.getElementById('resultat-test-zeturf');\n    zone.hidden = false;\n    zone.textContent = 'Test de Zeturf en cours…';\n    try {\n      const r = await fetch('/api/zeturf-test', { cache: 'no-store' }).then((x) => x.json());\n      const morceaux = (r.resultats || []).map((t) => {\n        const forme = t.origine.replace('https://', '');\n        return t.statut\n          ? `${forme} : ${t.statut} en ${t.ms} ms (${t.octets} octets)`\n          : `${forme} : pas de réponse (${t.erreur || 'erreur'})`;\n      });\n      const fin = r.ok\n        ? `Zeturf répond, l'application utilise ${r.origineUtilisee.replace('https://', '')}.`\n        : \"Aucune des deux formes ne répond : Zeturf est injoignable depuis cet ordinateur.\";\n      zone.textContent = `${morceaux.join(' · ')} — ${fin} Test fait à ${heure(Date.parse(r.heure), TZ_PARIS)} (heure de Paris).`;\n    } catch (e) {\n      zone.textContent = `Test impossible : ${e.message}`;\n    }\n  });\n}\n\nel.filtreDate.addEventListener('change', () => {\n  dateAffichee = el.filtreDate.value;\n  // Pas de refresh force : le serveur sert son cache disque pour une journee passee.\n  charger(false);\n});\nel.filtreHippodrome.addEventListener('change', rendre);\n\n// Filtre choisi dans l'adresse : /?filtre=toutes ou /?filtre=cotes&hippodrome=VINCENNES\nconst parametres = new URLSearchParams(location.search);\nif (parametres.get('filtre')) el.filtreEtat.value = parametres.get('filtre');\nif (parametres.get('date')) dateAffichee = parametres.get('date');\nconst hippoDemande = parametres.get('hippodrome');\nif (hippoDemande) el.filtreHippodrome.dataset.demande = hippoDemande;\n\n// Le selecteur de jour est rempli tout de suite, sans attendre le premier releve :\n// sinon il s'affiche vide pendant le chargement d'une journee passee.\nfunction remplirJourProvisoire() {\n  const aujourdhui = new Intl.DateTimeFormat('fr-CA', {\n    timeZone: TZ_PARIS,\n    year: 'numeric',\n    month: '2-digit',\n    day: '2-digit',\n  }).format(new Date());\n  const base = new Date(aujourdhui + 'T12:00:00Z');\n  const passes = [];\n  for (let i = 1; i <= 14; i += 1) {\n    passes.push(new Date(base.getTime() - i * 24 * 3600 * 1000).toISOString().slice(0, 10));\n  }\n  passes.reverse();\n  const choisi = dateAffichee || aujourdhui;\n  const libelle = (d) =>\n    new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ_PARIS }).format(\n      new Date(d + 'T12:00:00')\n    );\n  const option = (d) => `<option value=\"${d}\"${d === choisi ? ' selected' : ''}>${libelle(d)}</option>`;\n  el.filtreDate.innerHTML =\n    `<optgroup label=\"Jours passés (cotes figées)\">${passes.map(option).join('')}</optgroup>` +\n    `<optgroup label=\"Aujourd'hui et à venir\">${option(aujourdhui)}</optgroup>`;\n}\n\nhorloges();\nsetInterval(horloges, 1000);\nremplirJourProvisoire();\nif (parametres.get('parametres') === '1') ouvrirParametres();\nsetInterval(() => {\n  if (etatCourant) {\n    rendre();\n  }\n}, 5000);\ncharger();\nsetInterval(() => {\n  if (etatCourant && etatCourant.resume && etatCourant.resume.jourPasse) return;\n  charger(false);\n}, 30000);\n\n\n// ---- Page Analyse -----------------------------------------------------------\n// Deux portees : la journee affichee, et tout ce que le journal contient. Chaque\n// ligne porte son nombre de courses. Sous ANALYSE_MIN_COURSES courses, la ligne est\n// signalee comme trop mince pour conclure : un hippodrome vu quatre fois ne se\n// classe pas comme un hippodrome vu cent fois.\nconst ANALYSE_MIN_COURSES = 20;\n\nconst TRANCHES_PARTANTS = [\n  { libelle: '10 partants ou moins', test: (p) => p <= 10 },\n  { libelle: '11 à 14 partants', test: (p) => p > 10 && p <= 14 },\n  { libelle: '15 à 16 partants', test: (p) => p > 14 && p <= 16 },\n  { libelle: '17 partants et plus', test: (p) => p > 16 },\n];\n\nconst TRANCHES_COTE = [\n  { libelle: '2,0 et moins', test: (c) => c <= 2 },\n  { libelle: '2,1 à 3,0', test: (c) => c > 2 && c <= 3 },\n  { libelle: '3,1 à 4,0', test: (c) => c > 3 && c <= 4 },\n  { libelle: '4,1 à 6,0', test: (c) => c > 4 && c <= 6 },\n  { libelle: 'plus de 6,0', test: (c) => c > 6 },\n];\n\nlet journalAnalyse = null;\nlet porteeAnalyse = 'jour';\n\nfunction lignesAnalyse() {\n  const toutes = (journalAnalyse || []).filter((l) => l.arrivee && l.arrivee.length >= 2);\n  if (porteeAnalyse === 'tout') return toutes;\n  const date = (etatCourant && etatCourant.date) || '';\n  return toutes.filter((l) => !date || l.date === date);\n}\n\nfunction agreger(lignes, cleDe) {\n  const groupes = new Map();\n  for (const l of lignes) {\n    const cle = cleDe(l);\n    if (cle == null || cle === '') continue;\n    let a = groupes.get(cle);\n    if (!a) {\n      a = { n: 0, g: 0, cout: 0, gain: 0 };\n      groupes.set(cle, a);\n    }\n    a.n += 1;\n    a.cout += Number(l.cout) || 0;\n    if (l.couvertureGagnante) {\n      a.g += 1;\n      a.gain += Number(l.gainCouverture) || 0;\n    }\n  }\n  return groupes;\n}\n\nfunction renduDe(a) {\n  return a.cout > 0 ? (100 * a.gain) / a.cout : null;\n}\n\nfunction tableauAnalyse(groupes, titre, titreColonne) {\n  const lignes = [...groupes.entries()].map(([libelle, a]) => ({ libelle, a }));\n  if (!lignes.length) return `<h3>${echappe(titre)}</h3><p class=\"analyse-vide\">Rien à mesurer pour l'instant.</p>`;\n  lignes.sort((x, y) => (renduDe(y.a) || 0) - (renduDe(x.a) || 0) || y.a.n - x.a.n);\n  const corps = lignes\n    .map(({ libelle, a }) => {\n      const mince = a.n < ANALYSE_MIN_COURSES;\n      const r = renduDe(a);\n      return `<tr class=\"${mince ? 'mince' : ''}\">\n      <td>${echappe(libelle)}${mince ? ' <span class=\"badge-mince\">peu de courses</span>' : ''}</td>\n      <td class=\"nombre\">${a.n}</td>\n      <td class=\"nombre\">${Math.round((100 * a.g) / a.n)} %</td>\n      <td class=\"nombre\">${r == null ? '—' : Math.round(r) + ' €'}</td>\n    </tr>`;\n    })\n    .join('');\n  return `<h3>${echappe(titre)}</h3>\n    <table class=\"tableau-analyse\">\n      <thead><tr><th>${echappe(titreColonne || titre)}</th><th>Courses</th><th>Couple trouvé</th><th>Rendu pour 100 €</th></tr></thead>\n      <tbody>${corps}</tbody>\n    </table>`;\n}\n\nfunction blocCoursesPayees(lignes) {\n  const payees = lignes\n    .filter((l) => l.couvertureGagnante && Number(l.gainCouverture) > Number(l.cout))\n    .sort((a, b) => (Number(b.gainCouverture) || 0) - (Number(a.gainCouverture) || 0))\n    .slice(0, 8);\n  if (!payees.length) {\n    return `<h3>Les courses qui ont payé</h3><p class=\"analyse-vide\">Aucune course n'a payé plus que sa mise sur cette portée.</p>`;\n  }\n  const corps = payees\n    .map(\n      (l) => `<tr>\n      <td>R${l.reunion}C${l.course} · ${echappe(l.hippodrome || '')}</td>\n      <td>${(l.arrivee || []).slice(0, 3).join(' - ')}</td>\n      <td class=\"nombre\">${l.cout} €</td>\n      <td class=\"nombre\">${(Number(l.gainCouverture) || 0).toFixed(2).replace('.', ',')} €</td>\n      <td class=\"nombre\">+${Math.round((Number(l.gainCouverture) || 0) - Number(l.cout))} €</td>\n    </tr>`\n    )\n    .join('');\n  return `<h3>Les courses qui ont payé</h3>\n    <table class=\"tableau-analyse\">\n      <thead><tr><th>Course</th><th>Arrivée</th><th>Mise</th><th>Rapport du couple</th><th>Bénéfice</th></tr></thead>\n      <tbody>${corps}</tbody>\n    </table>`;\n}\n\nfunction rendreAnalyse() {\n  if (!el.analyse || !el.analyseCorps) return;\n  const lignes = lignesAnalyse();\n  let cout = 0;\n  let gain = 0;\n  let gagne = 0;\n  for (const l of lignes) {\n    cout += Number(l.cout) || 0;\n    if (l.couvertureGagnante) {\n      gagne += 1;\n      gain += Number(l.gainCouverture) || 0;\n    }\n  }\n  const rendu = cout ? Math.round((100 * gain) / cout) : null;\n  const mince = lignes.length < ANALYSE_MIN_COURSES;\n  el.analyseResume.innerHTML = lignes.length\n    ? `<strong>${lignes.length} course${lignes.length > 1 ? 's' : ''}</strong> avec arrivée · couple trouvé <strong>${gagne}</strong> fois (${Math.round(\n        (100 * gagne) / lignes.length\n      )} %) · <strong>${cout.toFixed(0)} €</strong> misés · <strong>${rendu} € pour 100 €</strong>${\n        mince ? ' · <span class=\"badge-mince\">trop peu de courses pour conclure</span>' : ''\n      }`\n    : `Aucune course avec arrivée dans le journal pour cette portée.`;\n\n  const passes = lignes.filter((l) => l.favorisPasses && l.rapportEstime && l.rapportCoupleReel);\n  let noteErreur = '';\n  if (passes.length) {\n    const erreurs = passes\n      .map((l) => Math.abs(l.rapportEstime - l.rapportCoupleReel) / l.rapportCoupleReel)\n      .sort((a, b) => a - b);\n    const mediane = erreurs[Math.floor(erreurs.length / 2)];\n    noteErreur = `<p class=\"analyse-note\">Sur les ${passes.length} course${passes.length > 1 ? 's' : ''} où les deux favoris sont passés, l'estimation s'est trompée de <strong>${Math.round(\n      mediane * 100\n    )} %</strong> en médiane${passes.length < ANALYSE_MIN_COURSES ? \", mais c'est trop peu pour en tirer une règle\" : ''}.</p>`;\n  }\n\n  el.analyseCorps.innerHTML = [\n    tableauAnalyse(agreger(lignes, (l) => l.hippodrome), 'Hippodrome'),\n    tableauAnalyse(\n      agreger(lignes, (l) => {\n        const p = Number(l.partants);\n        if (!p) return null;\n        const t = TRANCHES_PARTANTS.find((x) => x.test(p));\n        return t ? t.libelle : null;\n      }),\n      'Nombre de partants'\n    ),\n    tableauAnalyse(\n      agreger(lignes, (l) => {\n        const f = (l.favoris || [])[0];\n        const c = f && Number(f.cotePmu);\n        if (!c) return null;\n        const t = TRANCHES_COTE.find((x) => x.test(c));\n        return t ? `Favori à ${t.libelle}` : null;\n      }),\n      'Tranche de cote du favori'\n    ),\n    tableauAnalyse(agreger(lignes, (l) => (l.couleur ? `Pastille ${l.couleur}` : null)), 'La pastille avait-elle raison ?', 'Pastille'),\n    noteErreur,\n    blocCoursesPayees(lignes),\n  ].join('');\n}\n\nasync function chargerJournalAnalyse() {\n  try {\n    const reponse = await fetch('/api/journal-pastille', { cache: 'no-store' });\n    const donnees = await reponse.json();\n    journalAnalyse = (donnees.journal || []).map((entree) => (Array.isArray(entree) ? entree[1] : entree));\n  } catch (e) {\n    journalAnalyse = [];\n  }\n  rendreAnalyse();\n}\n\nfunction ouvrirAnalyse(ouvrir) {\n  if (!el.analyse) return;\n  const dejaOuverte = !el.analyse.hidden;\n  const doitOuvrir = ouvrir == null ? !dejaOuverte : ouvrir;\n  el.analyse.hidden = !doitOuvrir;\n  if (doitOuvrir) {\n    el.analyse.scrollIntoView({ block: 'start' });\n    if (!journalAnalyse) chargerJournalAnalyse();\n    else rendreAnalyse();\n  }\n}\n\nif (el.boutonAnalyse) el.boutonAnalyse.addEventListener('click', () => ouvrirAnalyse());\nif (el.analyseFermer) el.analyseFermer.addEventListener('click', () => ouvrirAnalyse(false));\nif (el.analyseOnglets) {\n  el.analyseOnglets.addEventListener('click', (evenement) => {\n    const bouton = evenement.target.closest('button[data-portee]');\n    if (!bouton) return;\n    porteeAnalyse = bouton.dataset.portee === 'tout' ? 'tout' : 'jour';\n    for (const b of el.analyseOnglets.querySelectorAll('button[data-portee]')) {\n      b.classList.toggle('actif', b === bouton);\n    }\n    if (journalAnalyse) rendreAnalyse();\n    else chargerJournalAnalyse();\n  });\n}\n","/style.css":"/* Thème clair par défaut, contraste élevé, texte large.\n   Le mode sombre s'active avec la classe .sombre sur <body>. */\n\n:root {\n  --fond: #ffffff;\n  --fond-2: #f2f5f8;\n  --carte: #ffffff;\n  --carte-entete: #eaf1f6;\n  --bord: #b9c8d6;\n  --bord-fort: #7c93a8;\n  --texte: #0d1b26;\n  --texte-2: #3f5567;\n  --accent: #0a6b60;\n  --accent-clair: #e2f4f1;\n  --rouge: #b3261e;\n  --vert: #16643a;\n  --or: #8a5a00;\n}\n\nbody.sombre {\n  --fond: #0a1420;\n  --fond-2: #0f1e2e;\n  --carte: #122436;\n  --carte-entete: #16304a;\n  --bord: #2c4d6b;\n  --bord-fort: #4d7799;\n  --texte: #f2f7fb;\n  --texte-2: #b7cbdc;\n  --accent: #46e0cf;\n  --accent-clair: #123a3c;\n  --rouge: #ff8f85;\n  --vert: #7ee2a8;\n  --or: #f2c14e;\n}\n\n* {\n  box-sizing: border-box;\n}\n\nhtml {\n  background: var(--fond);\n  color-scheme: only light;\n}\n\nbody.sombre {\n  color-scheme: dark;\n}\n\nbody {\n  margin: 0;\n  padding: 0 0 44px;\n  background: var(--fond);\n  color: var(--texte);\n  font-family: \"Segoe UI\", Roboto, Helvetica, Arial, sans-serif;\n  font-size: 16px;\n  line-height: 1.5;\n}\n\nh1,\nh2 {\n  margin: 0;\n  font-weight: 700;\n}\n\n.entete {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 20px;\n  align-items: flex-end;\n  justify-content: space-between;\n  padding: 22px 28px 16px;\n  border-bottom: 3px solid var(--accent);\n  background: var(--carte);\n}\n\n.titre h1 {\n  font-size: 28px;\n  letter-spacing: 0.3px;\n  color: var(--accent);\n}\n\n.sous-titre {\n  margin: 5px 0 0;\n  color: var(--texte-2);\n  font-size: 14px;\n}\n\n.jour {\n  margin: 5px 0 0;\n  font-size: 14px;\n  font-weight: 600;\n  color: var(--texte);\n  text-transform: capitalize;\n}\n\n.horloges {\n  display: flex;\n  gap: 24px;\n  align-items: flex-end;\n}\n\n.horloges > div {\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.etiquette {\n  font-size: 12px;\n  text-transform: uppercase;\n  letter-spacing: 0.9px;\n  color: var(--texte-2);\n  font-weight: 600;\n}\n\n.horloges strong {\n  font-size: 19px;\n  font-variant-numeric: tabular-nums;\n}\n\n.bandeau {\n  display: flex;\n  flex-direction: column;\n  gap: 14px;\n  align-items: stretch;\n  padding: 16px 28px;\n  background: var(--fond-2);\n  border-bottom: 1px solid var(--bord);\n}\n\n.compteurs {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 10px;\n}\n\n.pastille {\n  background: var(--carte);\n  border: 1px solid var(--bord);\n  border-radius: 8px;\n  padding: 6px 13px;\n  font-size: 14px;\n  color: var(--texte-2);\n}\n\n.pastille strong {\n  color: var(--texte);\n  font-variant-numeric: tabular-nums;\n  font-size: 15px;\n}\n\n.actions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n  align-items: flex-end;\n  justify-content: flex-start;\n}\n\n.champ {\n  display: flex;\n  flex-direction: column;\n  gap: 5px;\n  width: 200px;\n  font-size: 12px;\n  text-transform: uppercase;\n  letter-spacing: 0.8px;\n  color: var(--texte-2);\n  font-weight: 600;\n}\n\nselect,\nbutton {\n  background: var(--carte);\n  color: var(--texte);\n  border: 1px solid var(--bord-fort);\n  border-radius: 8px;\n  padding: 9px 13px;\n  font-size: 15px;\n  font-family: inherit;\n}\n\n/* Selecteur neutre : le rendu natif change de largeur entre theme clair et sombre,\n   ce qui decalait la barre de filtres. On dessine la fleche nous-memes. */\nselect {\n  appearance: none;\n  -webkit-appearance: none;\n  width: 100%;\n  padding-right: 34px;\n  background-image: url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%236b7f92' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  background-repeat: no-repeat;\n  background-position: right 12px center;\n}\n\nbody.sombre select {\n  background-image: url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%23b7cbdc' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n}\n\n.champ.large {\n  width: 240px;\n}\n\nbutton {\n  cursor: pointer;\n  background: var(--accent);\n  border-color: var(--accent);\n  color: #ffffff;\n  font-weight: 700;\n}\n\nbody.sombre button {\n  color: #04141a;\n}\n\nbutton:hover {\n  filter: brightness(1.08);\n}\n\nbutton:disabled {\n  opacity: 0.65;\n  cursor: default;\n}\n\nbutton.secondaire {\n  background: var(--carte);\n  color: var(--texte);\n  border: 2px solid var(--bord-fort);\n}\n\nbody.sombre button.secondaire {\n  background: var(--carte);\n  color: var(--texte);\n  border-color: var(--bord-fort);\n}\n\n.contexte {\n  margin: 0;\n  padding: 12px 28px 0;\n  font-size: 15px;\n  color: var(--texte);\n}\n\n.contexte:empty {\n  display: none;\n}\n\n.messages {\n  padding: 10px 28px 0;\n}\n\n.message {\n  margin: 6px 0;\n  padding: 11px 14px;\n  border-radius: 8px;\n  font-size: 14px;\n  background: #fdeceb;\n  border: 1px solid #d9514a;\n  color: #7a1410;\n}\n\n.message.avertissement {\n  background: #fff6e0;\n  border-color: #b8860b;\n  color: #5c4200;\n}\n\nbody.sombre .message {\n  background: #3a1a18;\n  border-color: #8c3b34;\n  color: #ffd7d3;\n}\n\nbody.sombre .message.avertissement {\n  background: #33290f;\n  border-color: #7d6420;\n  color: #ffe9b3;\n}\n\n.courses {\n  display: grid;\n  gap: 20px;\n  padding: 20px 28px 0;\n}\n\n.carte {\n  background: var(--carte);\n  border: 1px solid var(--bord);\n  border-radius: 12px;\n  overflow: hidden;\n}\n\n.carte-entete {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px 12px;\n  align-items: center;\n  justify-content: space-between;\n  width: 100%;\n  padding: 13px 18px;\n  background: var(--carte-entete);\n  border: 0;\n  border-bottom: 2px solid var(--bord);\n  border-radius: 0;\n  color: var(--texte);\n  font: inherit;\n  text-align: left;\n  cursor: pointer;\n}\n\n.carte-entete:hover {\n  background: var(--fond-2);\n}\n\n.carte.repliee .carte-entete {\n  border-bottom: 0;\n}\n\n/* Le mot Deplier / Replier : plus lisible qu'une icone seule. */\n.bascule {\n  flex: none;\n  padding: 6px 14px;\n  border: 2px solid var(--bord-fort);\n  border-radius: 999px;\n  font-size: 15px;\n  font-weight: 800;\n  color: var(--texte);\n  background: var(--carte);\n  white-space: nowrap;\n}\n\n.carte.ouverte .bascule {\n  background: var(--accent);\n  border-color: var(--accent);\n  color: #ffffff;\n}\n\nbody.sombre .carte.ouverte .bascule {\n  color: #04141a;\n}\n\n.carte-corps {\n  display: block;\n}\n\n.carte.repliee .carte-corps {\n  display: none;\n}\n\n.carte-titre {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 10px;\n  align-items: baseline;\n  order: 1;\n  flex: 1 1 420px;\n  min-width: 0;\n}\n\n.carte-entete .badges {\n  order: 2;\n}\n\n.carte-entete .bascule {\n  order: 3;\n}\n\n.carte-entete .entete-a-jouer {\n  order: 4;\n}\n\n.carte-titre .titre-course {\n  margin: 0;\n  font-size: 22px;\n  font-weight: 800;\n  color: var(--texte);\n  letter-spacing: 0.2px;\n}\n\n.numero-course {\n  font-weight: 800;\n  color: var(--accent);\n  font-weight: 800;\n  font-size: 17px;\n}\n\n.details-course {\n  color: var(--texte-2);\n  font-size: 14px;\n}\n\n.badges {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n  align-items: center;\n}\n\n.badge {\n  border-radius: 6px;\n  padding: 4px 10px;\n  font-size: 13px;\n  font-weight: 700;\n  border: 1px solid transparent;\n}\n\n.badge.sans-selection {\n  background: var(--fond-2);\n  color: var(--texte-2);\n  border-color: var(--bord-fort);\n}\n\n.badge.seuil {\n  background: var(--accent-clair);\n  border-color: var(--accent);\n  color: var(--accent);\n}\n\n.badge.a_venir {\n  background: var(--carte);\n  border-color: var(--bord-fort);\n  color: var(--texte);\n}\n\n.badge.imminent {\n  background: #fff2cf;\n  border-color: var(--or);\n  color: var(--or);\n}\n\n.badge.partie {\n  background: var(--carte);\n  border-color: var(--rouge);\n  color: var(--rouge);\n}\n\n.badge.cotes_non_ouvertes,\n.badge.zeturf_indisponible {\n  background: #fff6e0;\n  border-color: var(--or);\n  color: var(--or);\n}\n\nbody.sombre .badge.imminent,\nbody.sombre .badge.cotes_non_ouvertes,\nbody.sombre .badge.zeturf_indisponible {\n  background: #33290f;\n}\n\n.compte-a-rebours {\n  font-variant-numeric: tabular-nums;\n  font-size: 14px;\n  font-weight: 600;\n  color: var(--texte);\n}\n\n.entete-a-jouer {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  gap: 2px 14px;\n  flex-basis: 100%;\n  margin-top: -2px;\n}\n\n.entete-a-jouer-libelle {\n  font-size: 14px;\n  font-weight: 800;\n  text-transform: uppercase;\n  letter-spacing: 0.9px;\n  color: var(--texte-2);\n}\n\n.entete-a-jouer-numeros {\n  font-size: 24px;\n  font-weight: 800;\n  letter-spacing: 1px;\n  color: var(--texte);\n  font-variant-numeric: tabular-nums;\n}\n\n.entete-a-jouer.attente .entete-a-jouer-numeros {\n  font-size: 17px;\n  font-weight: 700;\n  letter-spacing: 0;\n  color: var(--texte-2);\n}\n\n.entete-a-jouer-detail {\n  font-size: 15px;\n  font-weight: 700;\n  color: var(--texte);\n}\n\n.a-jouer {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  gap: 6px 16px;\n  padding: 14px 18px;\n  background: var(--accent-clair);\n  border-bottom: 2px solid var(--accent);\n  color: var(--texte);\n}\n\n.a-jouer.attente {\n  background: var(--fond-2);\n  border-bottom-color: var(--bord-fort);\n}\n\n.a-jouer-libelle {\n  font-size: 15px;\n  font-weight: 800;\n  text-transform: uppercase;\n  letter-spacing: 0.9px;\n  color: var(--texte);\n}\n\n.a-jouer-numeros {\n  font-size: 27px;\n  font-weight: 800;\n  letter-spacing: 1px;\n  color: var(--texte);\n  font-variant-numeric: tabular-nums;\n}\n\n.a-jouer.attente .a-jouer-numeros {\n  font-size: 18px;\n  font-weight: 700;\n}\n\n.a-jouer-detail {\n  font-size: 15px;\n  font-weight: 600;\n  color: var(--texte);\n}\n\n.combinaisons {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px 26px;\n  padding: 12px 18px;\n  background: var(--accent-clair);\n  border-bottom: 2px solid var(--accent);\n  font-size: 16px;\n  font-weight: 600;\n  color: var(--texte);\n}\n\n.combinaisons strong {\n  font-size: 19px;\n  font-weight: 800;\n}\n\n.couples-pmu {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  gap: 6px 14px;\n  padding: 11px 18px;\n  background: var(--carte);\n  border-bottom: 1px solid var(--bord);\n  font-size: 15px;\n  color: var(--texte);\n}\n\n.couples-pmu-titre {\n  font-weight: 800;\n  text-transform: uppercase;\n  font-size: 13px;\n  letter-spacing: 0.8px;\n}\n\n.couple {\n  font-variant-numeric: tabular-nums;\n  font-weight: 600;\n}\n\n.couple-sep {\n  color: var(--bord-fort);\n  font-weight: 700;\n}\n\n.couple strong {\n  color: var(--accent);\n  font-size: 17px;\n}\n\n.couples-pmu-note {\n  font-size: 13px;\n  font-weight: 600;\n  color: var(--texte-2);\n}\n\n.tableau {\n  overflow-x: auto;\n}\n\ntable {\n  width: 100%;\n  border-collapse: collapse;\n  font-size: 15.5px;\n}\n\nthead th {\n  text-align: left;\n  font-size: 12px;\n  text-transform: uppercase;\n  letter-spacing: 0.7px;\n  color: var(--texte-2);\n  font-weight: 700;\n  padding: 11px 12px;\n  border-bottom: 2px solid var(--bord);\n  background: var(--carte);\n  white-space: nowrap;\n}\n\ntbody td {\n  padding: 9px 12px;\n  border-bottom: 1px solid var(--bord);\n  vertical-align: middle;\n}\n\ntbody tr:last-child td {\n  border-bottom: none;\n}\n\ntbody tr.retenu {\n  background: var(--accent-clair);\n  box-shadow: inset 5px 0 0 var(--accent);\n}\n\ntbody tr.retenu .num,\ntbody tr.retenu .cheval {\n  font-weight: 800;\n}\n\n.num {\n  font-weight: 700;\n  color: var(--texte-2);\n  font-variant-numeric: tabular-nums;\n  width: 42px;\n}\n\ntr.retenu .num {\n  color: var(--accent);\n}\n\n.cheval {\n  font-weight: 700;\n  font-size: 16px;\n}\n\n.musique {\n  color: var(--texte-2);\n  font-size: 13px;\n  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;\n}\n\n.cote {\n  font-variant-numeric: tabular-nums;\n  font-weight: 700;\n}\n\n.cote.zeturf {\n  color: var(--accent);\n  font-size: 17px;\n}\n\n.cote.pmu {\n  color: var(--texte);\n}\n\n.cote.absente {\n  color: var(--texte-2);\n  font-weight: 500;\n}\n\n.evolution {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n\n.flèche {\n  font-size: 14px;\n  font-weight: 700;\n  font-variant-numeric: tabular-nums;\n  color: var(--texte-2);\n}\n\n.flèche.hausse {\n  color: var(--rouge);\n}\n\n.flèche.baisse {\n  color: var(--vert);\n}\n\n.sparkline {\n  width: 84px;\n  height: 26px;\n}\n\n.sparkline .trait.baisse {\n  stroke: var(--vert);\n}\n\n.sparkline .trait.hausse {\n  stroke: var(--rouge);\n}\n\n.non-partant td {\n  opacity: 0.55;\n}\n\n.pied-course {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px 22px;\n  justify-content: space-between;\n  padding: 13px 18px;\n  border-top: 2px solid var(--bord);\n  background: var(--fond-2);\n  font-size: 14px;\n  color: var(--texte-2);\n}\n\n.pied-course strong {\n  color: var(--texte);\n  font-variant-numeric: tabular-nums;\n}\n\n.pied-course a {\n  color: var(--accent);\n  font-weight: 700;\n  text-decoration: underline;\n}\n\n.vide {\n  padding: 32px 28px;\n  color: var(--texte);\n  font-size: 16px;\n  line-height: 1.6;\n}\n\n.vide button {\n  margin-top: 14px;\n}\n\n.pied {\n  display: grid;\n  gap: 26px;\n  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);\n  padding: 36px 28px 0;\n  color: var(--texte-2);\n  font-size: 14px;\n}\n\n.pied h2 {\n  font-size: 14px;\n  text-transform: uppercase;\n  letter-spacing: 0.9px;\n  color: var(--accent);\n  margin-bottom: 10px;\n}\n\n.pied ul {\n  margin: 0;\n  padding-left: 20px;\n}\n\n.pied li {\n  margin-bottom: 7px;\n}\n\n@media (max-width: 560px) {\n  thead th.col-pmu,\n  tbody td.col-pmu {\n    display: none;\n  }\n  thead th,\n  tbody td {\n    padding-left: 9px;\n    padding-right: 9px;\n  }\n  .cheval {\n    font-size: 15.5px;\n  }\n  .a-jouer-numeros {\n    font-size: 22px;\n  }\n  .a-jouer {\n    padding: 12px 14px;\n  }\n  .combinaisons {\n    font-size: 15px;\n    gap: 6px 18px;\n    padding: 11px 14px;\n  }\n  .combinaisons strong {\n    font-size: 17px;\n  }\n  .entete-a-jouer-numeros {\n    font-size: 23px;\n  }\n  .bascule {\n    padding: 6px 12px;\n    font-size: 14px;\n  }\n  /* Sur telephone, le bouton passe apres les numeros a jouer, aligne a droite. */\n  .carte-entete .bascule {\n    order: 5;\n    margin-left: auto;\n  }\n  .couples-pmu {\n    padding: 10px 14px;\n    font-size: 14px;\n  }\n  /* Sur telephone, les points separateurs tombent en fin de ligne : on garde\n     seulement l'espacement entre les couples. */\n  .couple-sep {\n    display: none;\n  }\n}\n\n@media (max-width: 900px) {\n  .entete,\n  .bandeau,\n  .courses,\n  .messages,\n  .pied {\n    padding-left: 14px;\n    padding-right: 14px;\n  }\n  .pied {\n    grid-template-columns: 1fr;\n  }\n  .horloges {\n    gap: 16px;\n  }\n  .titre h1 {\n    font-size: 24px;\n  }\n  .carte-titre .titre-course {\n    font-size: 18px;\n  }\n  thead th.col-option,\n  tbody td.col-option,\n  thead th.col-large,\n  tbody td.col-large {\n    display: none;\n  }\n}\n\n/* Fenetre Parametres */\n.voile {\n  position: fixed;\n  inset: 0;\n  background: rgba(4, 12, 20, 0.62);\n  display: flex;\n  align-items: flex-start;\n  justify-content: center;\n  padding: 40px 16px;\n  overflow-y: auto;\n  z-index: 50;\n}\n\n.voile[hidden] {\n  display: none;\n}\n\n.fenetre {\n  background: var(--carte);\n  color: var(--texte);\n  border: 2px solid var(--bord-fort);\n  border-radius: 12px;\n  box-shadow: 0 18px 50px rgba(4, 12, 20, 0.35);\n  width: 100%;\n  max-width: 760px;\n  padding: 22px 26px 20px;\n}\n\n.fenetre h2 {\n  margin: 0 0 6px;\n  font-size: 26px;\n  color: var(--accent);\n}\n\n.fenetre-intro {\n  margin: 0 0 18px;\n  font-size: 17px;\n  color: var(--texte-2);\n}\n\n.reglage {\n  border: 1px solid var(--bord);\n  border-radius: 10px;\n  padding: 12px 16px 14px;\n  margin: 0 0 16px;\n}\n\n.reglage legend {\n  font-size: 17px;\n  font-weight: 800;\n  padding: 0 6px;\n}\n\n.choix {\n  display: flex;\n  align-items: center;\n  gap: 12px;\n  font-size: 18px;\n  font-weight: 600;\n  padding: 9px 2px;\n  cursor: pointer;\n}\n\n.choix input {\n  width: 22px;\n  height: 22px;\n  accent-color: var(--accent);\n  margin: 0;\n  flex: none;\n}\n\n.ligne-seuil {\n  display: flex;\n  align-items: center;\n  gap: 14px;\n  flex-wrap: wrap;\n  font-size: 18px;\n  font-weight: 600;\n}\n\n.ligne-seuil select {\n  width: auto;\n  flex: 0 0 auto;\n  font-size: 19px;\n  font-weight: 700;\n  padding: 9px 38px 9px 16px;\n  min-width: 110px;\n}\n\n.rappel {\n  border: 2px solid var(--accent);\n  border-radius: 10px;\n  padding: 12px 18px 14px;\n  background: var(--accent-clair);\n  margin: 0 0 18px;\n}\n\n.rappel h3 {\n  margin: 0 0 8px;\n  font-size: 18px;\n}\n\n.rappel ul {\n  margin: 0;\n  padding-left: 22px;\n  font-size: 17px;\n  line-height: 1.55;\n}\n\n.rappel-note {\n  margin: 10px 0 0;\n  font-size: 16px;\n  font-weight: 600;\n}\n\n.fenetre-actions {\n  display: flex;\n  gap: 12px;\n  flex-wrap: wrap;\n}\n\n.fenetre-actions button {\n  font-size: 17px;\n  padding: 11px 22px;\n}\n\n.reglage-message {\n  margin: 14px 0 0;\n  font-size: 16px;\n  font-weight: 700;\n  color: var(--accent);\n}\n\n@media (max-width: 640px) {\n  .voile {\n    padding: 16px 10px;\n  }\n  .fenetre {\n    padding: 18px 16px 16px;\n  }\n  .fenetre h2 {\n    font-size: 23px;\n  }\n  .choix {\n    font-size: 17px;\n  }\n  .rappel ul {\n    font-size: 16px;\n  }\n}\n\n/* Bandeau d'une journee passee */\n.message.jour-passe {\n  border: 2px solid var(--or);\n  border-left-width: 6px;\n  background: var(--fond-2);\n  color: var(--texte);\n  font-size: 16px;\n  font-weight: 600;\n  padding: 12px 16px;\n  border-radius: 8px;\n  margin: 0 0 14px;\n}\n\n.message.jour-passe strong {\n  color: var(--or);\n}\n\n/* Arrivee et rapports d'une course courue */\n.arrivee {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  gap: 6px 20px;\n  padding: 13px 18px;\n  background: var(--fond-2);\n  border-bottom: 2px solid var(--bord-fort);\n  color: var(--texte);\n  font-size: 16px;\n  font-weight: 600;\n}\n\n.arrivee-titre {\n  font-size: 13px;\n  font-weight: 800;\n  text-transform: uppercase;\n  letter-spacing: 0.9px;\n  color: var(--texte-2);\n}\n\n.arrivee-chevaux {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px 18px;\n}\n\n.arrivee-place {\n  font-size: 15px;\n  font-weight: 700;\n  color: var(--texte-2);\n}\n\n.arrivee-place strong {\n  font-size: 24px;\n  font-weight: 800;\n  color: var(--texte);\n  margin-left: 4px;\n  font-variant-numeric: tabular-nums;\n}\n\n.arrivee-selection {\n  font-size: 16px;\n  font-weight: 700;\n}\n\n.arrivee-selection .oui {\n  color: var(--vert);\n  font-weight: 800;\n}\n\n.arrivee-selection .non {\n  color: var(--rouge);\n  font-weight: 800;\n}\n\n.arrivee-notes {\n  flex-basis: 100%;\n  font-size: 15px;\n  font-weight: 700;\n  color: var(--rouge);\n}\n\n.badge.arrivee-badge {\n  background: var(--texte);\n  color: var(--fond);\n  border-color: var(--texte);\n  font-weight: 800;\n  font-variant-numeric: tabular-nums;\n}\n\n.rapports {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  gap: 4px 0;\n  padding: 12px 18px;\n  border-bottom: 1px solid var(--bord);\n  background: var(--carte);\n  font-size: 16px;\n  color: var(--texte);\n}\n\n.rapports-titre {\n  flex-basis: 100%;\n  font-size: 13px;\n  font-weight: 800;\n  text-transform: uppercase;\n  letter-spacing: 0.9px;\n  color: var(--texte-2);\n}\n\n.rapport-ligne {\n  flex-basis: 100%;\n  font-weight: 600;\n  padding: 2px 0;\n}\n\n.rapport-type {\n  display: inline-block;\n  min-width: 150px;\n  font-weight: 800;\n  color: var(--texte);\n}\n\n.rapport-ligne strong {\n  font-size: 18px;\n  font-weight: 800;\n  color: var(--accent);\n}\n\n.rapport-valeur {\n  white-space: nowrap;\n}\n\n.rapport-note {\n  font-size: 14px;\n  font-weight: 700;\n  color: var(--texte-2);\n}\n\n@media (max-width: 640px) {\n  .arrivee,\n  .rapports {\n    padding: 11px 14px;\n    font-size: 15px;\n  }\n  .arrivee-place strong {\n    font-size: 21px;\n  }\n  .rapport-ligne strong {\n    font-size: 17px;\n  }\n  .rapport-type {\n    display: block;\n    min-width: 0;\n    margin-bottom: 1px;\n  }\n}\n\n/* Barre de progression pendant le chargement d'une journee */\n.progression {\n  margin: 0 0 14px;\n  padding: 14px 18px;\n  border: 1px solid var(--bord);\n  border-left: 6px solid var(--accent);\n  border-radius: 10px;\n  background: var(--carte);\n}\n\n.progression-texte {\n  margin: 0 0 9px;\n  font-size: 17px;\n  font-weight: 800;\n  color: var(--texte);\n}\n\n.progression-fond {\n  height: 12px;\n  border-radius: 7px;\n  background: #ccd4da;\n  overflow: hidden;\n}\n\n.progression-barre {\n  height: 100%;\n  width: 2%;\n  border-radius: 7px;\n  background: var(--accent);\n  transition: width 0.25s linear;\n}\n\n.combinaisons-moyenne {\n  display: block;\n  margin-top: 4px;\n  font-size: 15px;\n  font-weight: 600;\n  color: var(--texte-2);\n}\n\n/* Ligne de diagnostic Zeturf, en haut du corps de la course */\n.diag-zeturf {\n  margin: 0;\n  padding: 8px 18px;\n  border-bottom: 1px solid var(--bord);\n  background: var(--carte);\n  font-size: 14px;\n  font-weight: 600;\n  color: var(--texte-2);\n}\n\n.diag-zeturf.manque {\n  color: #a3231b;\n  font-weight: 700;\n}\n\n/* Bandeau quand Zeturf ne repond pas, et resultat du test d'acces */\n.message.zeturf-ko {\n  border-left: 6px solid #a3231b;\n  background: #fdeceb;\n  color: #7d1a14;\n  font-size: 17px;\n}\n\n.resultat-test {\n  margin: 0 0 12px;\n  padding: 10px 14px;\n  border: 1px solid var(--bord);\n  border-radius: 8px;\n  background: var(--carte);\n  font-size: 16px;\n  font-weight: 700;\n  color: var(--texte);\n}\n\n.version {\n  margin: 2px 0 0;\n  font-size: 13px;\n  font-weight: 600;\n  color: var(--texte-2);\n}\n\n/* Badge de source des cotes : le PMU decide quand Zeturf est injoignable */\n.message.cotes-pmu {\n  border-left: 6px solid #b8860b;\n  background: #fff4d6;\n  color: #4a3600;\n  font-size: 17px;\n}\n\n.diag-zeturf.secours {\n  color: #4a3600;\n  background: #fff4d6;\n  font-weight: 700;\n}\n\n/* ---- Pastille de rapport estime, dans l'en-tete de chaque course -------- */\n/* Couleur pleine et texte blanc : la couleur se lit avant le texte, et le\n   libelle (loin / proche / au niveau du cout) se comprend sans la couleur. */\n.pastille-rapport {\n  display: inline-flex;\n  align-items: baseline;\n  gap: 8px;\n  padding: 5px 12px;\n  border: 2px solid transparent;\n  border-radius: 999px;\n  font-size: 14px;\n  font-weight: 800;\n  line-height: 1.25;\n  white-space: nowrap;\n}\n\n.pastille-rapport .pastille-valeur {\n  font-variant-numeric: tabular-nums;\n}\n\n.pastille-rapport.rouge {\n  background: #b3261e;\n  border-color: #7c130d;\n  color: #ffffff;\n}\n\n.pastille-rapport.orange {\n  background: #a94d05;\n  border-color: #7a3703;\n  color: #ffffff;\n}\n\n.pastille-rapport.vert {\n  background: #14603a;\n  border-color: #0c4227;\n  color: #ffffff;\n}\n\n.pastille-rapport.inconnue {\n  background: var(--fond-2);\n  border-color: var(--bord-fort);\n  color: var(--texte-2);\n  font-weight: 700;\n}\n\n/* Le detail, sous la pastille : ce que la couleur veut dire, puis les chiffres\n   mesures sur 60 jours pour ce profil. */\n.bloc-rapport {\n  margin: 14px 18px 0;\n  padding: 12px 16px 12px 14px;\n  border-left: 8px solid var(--bord-fort);\n  border-radius: 8px;\n  background: var(--fond-2);\n  color: var(--texte);\n  font-size: 15px;\n}\n\n.bloc-rapport p {\n  margin: 0 0 6px;\n}\n\n.bloc-rapport p:last-child {\n  margin-bottom: 0;\n}\n\n.bloc-rapport .bloc-rapport-titre {\n  font-weight: 800;\n}\n\n.bloc-rapport.rouge {\n  border-left-color: #b3261e;\n  background: #fbe9e7;\n}\n\n.bloc-rapport.orange {\n  border-left-color: #a94d05;\n  background: #fdf0de;\n}\n\n.bloc-rapport.vert {\n  border-left-color: #14603a;\n  background: #e6f4ec;\n}\n\nbody.sombre .bloc-rapport.rouge {\n  background: #3b1512;\n}\n\nbody.sombre .bloc-rapport.orange {\n  background: #3a2810;\n}\n\nbody.sombre .bloc-rapport.vert {\n  background: #10301f;\n}\n\n/* La legende, une seule fois, en haut de la page. */\n.legende-rapport {\n  margin: 16px 28px 0;\n  padding: 14px 18px 16px;\n  border: 2px solid var(--bord-fort);\n  border-radius: 12px;\n  background: var(--carte);\n  color: var(--texte);\n}\n\n.legende-rapport h2 {\n  margin: 0 0 6px;\n  font-size: 18px;\n  color: var(--accent);\n}\n\n.legende-rapport p {\n  margin: 0 0 8px;\n  font-size: 15px;\n}\n\n.legende-rapport ul {\n  list-style: none;\n  margin: 0 0 10px;\n  padding: 0;\n  display: grid;\n  gap: 8px;\n}\n\n.legende-rapport li {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 10px;\n  align-items: baseline;\n  font-size: 15px;\n}\n\n.legende-rapport .pastille-rapport {\n  flex: none;\n}\n\n.legende-rapport .legende-avertissement {\n  margin: 0;\n  padding-top: 10px;\n  border-top: 2px solid var(--bord);\n  font-weight: 700;\n}\n\n@media (max-width: 900px) {\n  .legende-rapport {\n    margin-left: 14px;\n    margin-right: 14px;\n  }\n  .bloc-rapport {\n    margin-left: 12px;\n    margin-right: 12px;\n  }\n}\n\n@media (max-width: 560px) {\n  .pastille-rapport {\n    font-size: 13px;\n    padding: 4px 10px;\n  }\n}\n\n.legende-rapport .legende-note {\n  color: var(--texte-2);\n  font-size: 14px;\n}\n\n/* La legende est repliable : une seule ligne fermee, pour laisser les courses\n   en haut de page. Elle s'ouvre la premiere fois, puis garde son etat. */\n.legende-rapport summary {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  cursor: pointer;\n  font-size: 17px;\n  font-weight: 800;\n  color: var(--accent);\n  list-style: none;\n}\n\n.legende-rapport summary::-webkit-details-marker {\n  display: none;\n}\n\n.legende-rapport summary::after {\n  content: \"Ouvrir\";\n  margin-left: auto;\n  padding: 3px 12px;\n  border: 2px solid var(--bord-fort);\n  border-radius: 999px;\n  font-size: 13px;\n  font-weight: 800;\n  color: var(--texte);\n  background: var(--carte);\n}\n\n.legende-rapport[open] summary::after {\n  content: \"Fermer\";\n}\n\n.legende-rapport[open] summary {\n  margin-bottom: 10px;\n}\n\n.legende-rapport .legende-corps {\n  border-top: 2px solid var(--bord);\n  padding-top: 10px;\n}\n\n@media (max-width: 560px) {\n  .legende-rapport summary {\n    font-size: 16px;\n  }\n  .legende-rapport summary::after {\n    font-size: 12px;\n    padding: 3px 10px;\n  }\n}\n\n/* ---- Filtre par couleur de pastille ------------------------------------- */\n/* Trois cases : vert, orange, rouge, avec le nombre de courses de chaque\n   couleur. Cocher garde la couleur, decocher la retire. */\n.filtre-couleurs {\n  width: auto;\n}\n\n.filtre-couleurs-liste {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n}\n\n.filtre-couleur {\n  display: inline-flex;\n  align-items: center;\n  gap: 8px;\n  padding: 7px 13px;\n  border: 2px solid var(--bord-fort);\n  border-radius: 999px;\n  background: var(--carte);\n  color: var(--texte);\n  font-size: 14px;\n  font-weight: 800;\n  letter-spacing: 0;\n  text-transform: none;\n  cursor: pointer;\n}\n\n.filtre-couleur input {\n  width: 16px;\n  height: 16px;\n  margin: 0;\n  cursor: pointer;\n}\n\n.filtre-couleur strong {\n  font-variant-numeric: tabular-nums;\n}\n\n.filtre-couleur.vert {\n  border-color: var(--vert);\n  color: var(--vert);\n}\n\n.filtre-couleur.orange {\n  border-color: var(--or);\n  color: var(--or);\n}\n\n.filtre-couleur.rouge {\n  border-color: var(--rouge);\n  color: var(--rouge);\n}\n\n.filtre-couleur.cochee.vert {\n  background: #14603a;\n  border-color: #0c4227;\n  color: #ffffff;\n}\n\n.filtre-couleur.cochee.orange {\n  background: #a94d05;\n  border-color: #7a3703;\n  color: #ffffff;\n}\n\n.filtre-couleur.cochee.rouge {\n  background: #b3261e;\n  border-color: #7c130d;\n  color: #ffffff;\n}\n\n@media (max-width: 560px) {\n  .filtre-couleur {\n    font-size: 13px;\n    padding: 6px 11px;\n  }\n}\n\n/* Rapports Zeturf, affiches a cote de ceux du PMU */\n.rapports-zeturf {\n  border-top: 3px solid var(--bord);\n}\n\n.rapports-zeturf .rapport-ligne strong {\n  color: var(--texte);\n}\n\n/* Rapport reel du couple gagnant, sous la pastille */\n.bloc-rapport-reel {\n  margin-top: 10px;\n  padding-top: 10px;\n  border-top: 1px solid var(--bord);\n  font-weight: 600;\n}\n\n/* Page Analyse : deux portees, chaque ligne avec son nombre de courses */\n.analyse {\n  margin: 18px 18px 6px;\n  padding: 18px 20px 22px;\n  background: var(--carte);\n  border: 1px solid var(--bord);\n  border-radius: 12px;\n}\n\n.analyse-entete {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 12px;\n  margin-bottom: 8px;\n}\n\n.analyse-entete h2 {\n  margin: 0;\n  font-size: 20px;\n}\n\n.analyse-onglets {\n  display: flex;\n  gap: 6px;\n}\n\n.analyse-onglets button,\n.analyse-fermer {\n  font: inherit;\n  font-weight: 700;\n  padding: 7px 14px;\n  border-radius: 999px;\n  border: 1px solid var(--bord);\n  background: transparent;\n  color: var(--texte);\n  cursor: pointer;\n}\n\n.analyse-onglets button.actif {\n  background: var(--accent);\n  border-color: var(--accent);\n  color: #fff;\n}\n\n.analyse-fermer {\n  margin-left: auto;\n}\n\n.analyse-resume {\n  font-size: 17px;\n  font-weight: 600;\n  margin: 6px 0 14px;\n}\n\n.analyse h3 {\n  font-size: 16px;\n  margin: 20px 0 6px;\n  color: var(--texte-2);\n  text-transform: uppercase;\n  letter-spacing: 0.6px;\n}\n\n.tableau-analyse {\n  width: 100%;\n  border-collapse: collapse;\n  font-size: 16px;\n}\n\n.tableau-analyse th,\n.tableau-analyse td {\n  text-align: left;\n  padding: 7px 10px;\n  border-bottom: 1px solid var(--bord);\n}\n\n.tableau-analyse th {\n  font-size: 13px;\n  text-transform: uppercase;\n  letter-spacing: 0.5px;\n  color: var(--texte-2);\n}\n\n.tableau-analyse td.nombre,\n.tableau-analyse th:nth-child(n + 2) {\n  text-align: right;\n  font-variant-numeric: tabular-nums;\n  font-weight: 700;\n}\n\n.tableau-analyse tr.mince td {\n  color: var(--texte-2);\n  font-weight: 500;\n}\n\n.badge-mince {\n  display: inline-block;\n  font-size: 12px;\n  font-weight: 800;\n  text-transform: none;\n  letter-spacing: 0;\n  padding: 2px 8px;\n  border-radius: 999px;\n  background: #f6e2c8;\n  color: #6b4310;\n  border: 1px solid #d9a86a;\n  white-space: nowrap;\n}\n\n.analyse-note,\n.analyse-vide {\n  font-size: 16px;\n  color: var(--texte-2);\n  margin: 10px 0 0;\n}\n"};

const http = require('http');
const fs = require('fs');
const path = require('path');
const pmu = __module('./lib/pmu');
const zeturf = __module('./lib/zeturf');
const { rapprocherCourse, construireSelection } = __module('./lib/selection');
const pastille = __module('./lib/pastille');

// Marque de version, affichee dans la page : permet de verifier d'un coup d'oeil
// quelle version tourne sur la machine, sans ouvrir de fichier.
const VERSION = '2026-12-14 14:05';

const PORT = Number(process.env.PORT || 8099);
const REFRESH_MS = Number(process.env.REFRESH_MS || 45000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const CONCURRENCE = Number(process.env.CONCURRENCE || 4);

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---- Journal de la pastille -------------------------------------------------
// Une ligne par course et par jour : les deux favoris de la regle, leurs cotes
// Zeturf et PMU, l'estimation, puis l'arrivee et le rapport reel du couple. Il sert
// a remesurer le coefficient dans quelques semaines, et a verifier que la couleur
// colle au rapport reel.
const FICHIER_JOURNAL = path.join(DATA_DIR, 'journal-pastille.json');
let journalPastille = {};
let journalModifie = false;

function chargerJournalPastille() {
  try {
    journalPastille = JSON.parse(fs.readFileSync(FICHIER_JOURNAL, 'utf8')) || {};
  } catch (e) {
    journalPastille = {};
  }
}

function ecrireJournalPastille() {
  if (!journalModifie) return;
  try {
    fs.writeFileSync(FICHIER_JOURNAL, JSON.stringify(journalPastille));
    journalModifie = false;
  } catch (e) {
    // un journal non ecrit ne doit jamais empecher l'affichage
  }
}

// Les lignes de rapports Zeturf qui correspondent a l'arrivee, dans la meme forme que
// celles du PMU : une entree par type de pari affiche dans l'application.
function lignesRapportsZeturf(tables, arrivee) {
  if (!tables || !arrivee || arrivee.length < 2) return null;
  const out = {};
  const prend = (type, combis) => {
    const table = tables[type];
    if (!table) return;
    const lignes = [];
    for (const combi of combis) {
      if (table[combi] != null) lignes.push({ combinaison: combi, euros: table[combi] });
    }
    if (lignes.length) out[type] = lignes;
  };
  const [a, b, c3] = arrivee;
  prend('SIMPLE_GAGNANT', [String(a)]);
  if (c3 != null) prend('SIMPLE_PLACE', [String(a), String(b), String(c3)]);
  prend('COUPLE_GAGNANT', [`${a}-${b}`, `${b}-${a}`]);
  if (c3 != null) prend('TRIO', [`${a}-${b}-${c3}`]);
  return Object.keys(out).length ? out : null;
}

// Les favoris et l'estimation se figent au depart : apres, les cotes ne veulent
// plus dire la meme chose. L'arrivee et le rapport, eux, arrivent apres.
function noterAuJournal(cle, infos) {
  const ancien = journalPastille[cle] || {};
  const rec = { ...ancien, ...infos };
  if (ancien.figes) {
    for (const champ of ['favoris', 'rapportEstime', 'cout', 'couleur', 'source', 'heureDepart', 'hippodrome', 'reunion', 'course', 'date']) {
      if (ancien[champ] !== undefined) rec[champ] = ancien[champ];
    }
  }
  if (infos.etatCourse === 'partie' || infos.arrivee) rec.figes = true;
  journalPastille[cle] = rec;
  journalModifie = true;
}

// Reglages choisis dans la fenetre Parametres, gardes d'un lancement a l'autre.
const CHEMIN_REGLAGES = path.join(DATA_DIR, 'reglages.json');
const REGLAGES_DEFAUT = { coursesFrancaisesSeulement: true, partantsMinimum: 10 };

function normaliserReglages(brut) {
  const r = brut || {};
  const min = Number(r.partantsMinimum);
  return {
    coursesFrancaisesSeulement:
      r.coursesFrancaisesSeulement === undefined
        ? REGLAGES_DEFAUT.coursesFrancaisesSeulement
        : !!r.coursesFrancaisesSeulement,
    partantsMinimum: Number.isFinite(min)
      ? Math.min(24, Math.max(4, Math.round(min)))
      : REGLAGES_DEFAUT.partantsMinimum,
  };
}

function cheminEtatJour(date) {
  return path.join(DATA_DIR, `etat-${date}.json`);
}

function lireEtatJour(date) {
  try {
    const brut = JSON.parse(fs.readFileSync(cheminEtatJour(date), 'utf8'));
    if (brut && brut.ok && brut.date === date) return brut;
  } catch (e) {
    // pas de cache, ou cache illisible : on refera le releve
  }
  return null;
}

function chargerReglages() {
  try {
    return normaliserReglages(JSON.parse(fs.readFileSync(CHEMIN_REGLAGES, 'utf8')));
  } catch {
    return { ...REGLAGES_DEFAUT };
  }
}

function sauverReglages() {
  try {
    fs.writeFileSync(CHEMIN_REGLAGES, JSON.stringify(reglages, null, 2));
  } catch (e) {
    console.error('reglages non sauves :', e.message);
  }
}

let reglages = chargerReglages();
chargerJournalPastille();

function lireCorps(req) {
  return new Promise((resolve) => {
    let brut = '';
    req.on('data', (morceau) => {
      brut += morceau;
      if (brut.length > 20000) req.destroy();
    });
    req.on('end', () => resolve(brut));
    req.on('error', () => resolve(brut));
  });
}

let etat = {
  ok: false,
  date: null,
  genere: null,
  dureeMs: null,
  courses: [],
  resume: {},
  erreurs: [],
  avertissements: [],
};
let historique = {}; // cle -> [{t, v}]
let historiqueDate = null;
let enCours = null;
let dernierRefresh = 0;
let dateVoulue = null;
// Compteur d'appels reseau du dernier releve, pour surveiller la charge envoyee au PMU.
const appels = { pmu: 0, zeturf: 0 };

// Cache par course : on ne redemande au PMU que ce qui a pu changer. Sans cela, un releve
// toutes les 45 s envoyait plus de 150 requetes au PMU, qui finissait par bloquer l'acces.
// Avancement du releve en cours, lu par la page pour afficher une barre de progression.
const progression = { actif: false, date: null, fait: 0, total: 0 };

// Heure du dernier succes Zeturf, pour pouvoir le dire clairement quand ca ne repond plus.
let dernierZeturfOk = null;

const cacheCourses = new Map(); // cle -> { participants, tParticipants, cotes, tCotes, couples, tCouples, zCotes, tZCotes }

// Cadence de relevé selon l'heure du départ : plus la course approche, plus on rafraîchit.
// Une course partie ne bouge plus : plus aucune requête pour elle.
function delaiReleve(heureDepart, maintenant) {
  if (!heureDepart) return 5 * 60 * 1000;
  const avant = heureDepart - maintenant;
  if (avant <= 0) return Infinity;
  if (avant <= 20 * 60 * 1000) return 60 * 1000;
  if (avant <= 90 * 60 * 1000) return 3 * 60 * 1000;
  return 10 * 60 * 1000;
}

function dateParis(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
}

function cheminHistorique(date) {
  return path.join(DATA_DIR, `historique-${date}.json`);
}

function chargerHistorique(date) {
  if (historiqueDate === date) return;
  historiqueDate = date;
  historique = {};
  try {
    const brut = fs.readFileSync(cheminHistorique(date), 'utf8');
    historique = JSON.parse(brut) || {};
  } catch {
    historique = {};
  }
}

function sauverHistorique() {
  if (!historiqueDate) return;
  try {
    fs.writeFileSync(cheminHistorique(historiqueDate), JSON.stringify(historique));
  } catch (e) {
    console.error('historique non sauve:', e.message);
  }
}

function ajouterHistorique(cle, valeur) {
  if (typeof valeur !== 'number' || !Number.isFinite(valeur)) return;
  const serie = historique[cle] || (historique[cle] = []);
  const t = Date.now();
  const dernier = serie[serie.length - 1];
  if (dernier && Math.abs(dernier.v - valeur) < 0.001 && t - dernier.t < 60000) return;
  serie.push({ t, v: valeur });
  if (serie.length > 300) serie.splice(0, serie.length - 300);
}

async function enSeries(items, limite, worker) {
  const resultats = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limite, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      resultats[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return resultats;
}

// Ordre garanti de la liste : heure de depart croissante, la course qui part le
// plus tot en haut. L'horodatage est absolu, donc l'ordre est le meme en heure de
// Paris qu'en heure de Mexico. Une course sans heure connue passe a la fin au lieu
// de remonter en tete, et a heure egale on tranche par hippodrome puis par numero
// de course : l'ordre ne bouge plus d'un releve a l'autre.
function comparerParDepart(a, b) {
  const ta = Number.isFinite(a.heureDepart) ? a.heureDepart : Infinity;
  const tb = Number.isFinite(b.heureDepart) ? b.heureDepart : Infinity;
  if (ta !== tb) return ta - tb;
  const ha = String(a.hippodrome || '');
  const hb = String(b.hippodrome || '');
  if (ha !== hb) return ha.localeCompare(hb, 'fr');
  if ((a.reunion || 0) !== (b.reunion || 0)) return (a.reunion || 0) - (b.reunion || 0);
  return (a.course || 0) - (b.course || 0);
}

// Les journees passees proposees dans le selecteur : les 14 jours qui precedent aujourd'hui (Paris).
// La profondeur est une simple constante, pour pouvoir remonter plus loin plus tard.
const JOURS_PASSES_PROPOSES = Number(process.env.JOURS_PASSES || 14);

function joursPasses(isoAujourdhui) {
  const liste = [];
  const base = new Date(`${isoAujourdhui}T12:00:00Z`);
  for (let i = 1; i <= JOURS_PASSES_PROPOSES; i += 1) {
    const d = new Date(base.getTime() - i * 24 * 3600 * 1000);
    liste.push(d.toISOString().slice(0, 10));
  }
  return liste.reverse(); // du plus ancien au plus recent
}

async function construireEtat(date) {
  const debut = Date.now();
  // On fige les reglages du releve : si l'utilisateur les change pendant le releve,
  // le resultat reste coherent avec ce qui est annonce.
  const reglagesReleve = { ...reglages };
  const erreurs = [];
  const avertissements = [];

  appels.pmu = 0;
  appels.zeturf = 0;
  progression.actif = true;
  progression.date = date;
  progression.fait = 0;
  progression.total = 0;
  const prog = await pmu.programme(date);
  appels.pmu += 1;
  if (!prog) throw new Error('programme PMU indisponible');

  const jourPasse = date < dateParis();
  let zet = null;
  try {
    zet = await zeturf.programmeDuJour(date);
    appels.zeturf += 1;
    dernierZeturfOk = new Date().toISOString();
  } catch (e) {
    avertissements.push(`programme Zeturf indisponible : ${e.message}`);
  }
  if (!zet) avertissements.push('cotes Zeturf indisponibles pour cette journee');

  const porteePays = reglagesReleve.coursesFrancaisesSeulement ? 'FRA' : null;
  const eligibles = prog.courses.filter(
    (c) => (!porteePays || c.pays === porteePays) && c.partantsDeclares >= reglagesReleve.partantsMinimum
  );
  const coursesZeturf = zet ? zet.courses : [];

  // On apparie d'abord toutes les courses sans appel reseau : si Zeturf ne renvoie qu'une
  // liste tronquee ou vide, on sait tout de suite qu'il faut passer aux cotes PMU.
  const appariements = new Map();
  for (const c of eligibles) appariements.set(`R${c.reunion}C${c.course}`, rapprocherCourse(c, coursesZeturf));
  const nbApparies = [...appariements.values()].filter((a) => a.z).length;
  const tauxApparies = eligibles.length ? nbApparies / eligibles.length : 0;
  const zeturfInutilisable = !zet || eligibles.length === 0 || tauxApparies < 0.5;

  progression.total = eligibles.length;
  const traitees = await enSeries(eligibles, jourPasse ? Math.min(4, CONCURRENCE) : CONCURRENCE, async (c) => {
    const appariement = appariements.get(`R${c.reunion}C${c.course}`) || { z: null, methode: null, score: 0 };
    const z = appariement.z;

    const cle = `${date}|R${c.reunion}C${c.course}`;
    const cache = cacheCourses.get(cle) || {};
    const maintenant0 = Date.now();
    const delai = delaiReleve(c.heureDepart, maintenant0);

    let partants = cache.participants || [];
    const partantsPerimes = !cache.participants || maintenant0 - (cache.tParticipants || 0) > 10 * 60 * 1000;
    if (partantsPerimes && (delai !== Infinity || !cache.participants)) {
      try {
        partants = await pmu.participants(date, c.reunion, c.course);
        appels.pmu += 1;
        cache.participants = partants;
        cache.tParticipants = maintenant0;
      } catch (e) {
        erreurs.push(`partants PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    let cotesPmu = cache.cotes || { cotes: {} };
    const cotesPerimees = !cache.cotes || maintenant0 - (cache.tCotes || 0) > delai;
    if (cotesPerimees && (delai !== Infinity || !cache.cotes)) {
      try {
        cotesPmu = await pmu.rapportsSimpleGagnant(date, c.reunion, c.course);
        appels.pmu += 1;
        cache.cotes = cotesPmu;
        cache.tCotes = maintenant0;
      } catch (e) {
        erreurs.push(`cotes PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    let couplesPmu = cache.couples || {};
    const delaiCouples = Math.max(delai, 5 * 60 * 1000);
    const couplesPerimes = !cache.couples || maintenant0 - (cache.tCouples || 0) > delaiCouples;
    if (couplesPerimes && (delai !== Infinity || !cache.couples)) {
      try {
        couplesPmu = await pmu.rapportsCoupleGagnant(date, c.reunion, c.course);
        appels.pmu += 1;
        cache.couples = couplesPmu;
        cache.tCouples = maintenant0;
      } catch (e) {
        erreurs.push(`couplé PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    let cotesZ = cache.zCotes || { ok: false, cotes: {} };
    const zPerimees = !cache.zCotes || maintenant0 - (cache.tZCotes || 0) > delai;
    if (z && !zeturfInutilisable && zPerimees && (delai !== Infinity || !cache.zCotes)) {
      try {
        cotesZ = await zeturf.cotesCourse(z.url);
        appels.zeturf += 1;
        cache.zCotes = cotesZ;
        cache.tZCotes = maintenant0;
        if (cotesZ.ok) dernierZeturfOk = new Date().toISOString();
      } catch (e) {
        erreurs.push(`cotes Zeturf R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    const parNum = new Map();
    for (const p of partants) {
      parNum.set(p.num, {
        num: p.num,
        nom: p.nom,
        statut: p.statut,
        jockey: p.jockey,
        entraineur: p.entraineur,
        musique: p.musique,
        coteZeturf: null,
        coteReference: null,
        zc: null,
        zs: null,
        spMin: null,
        spMax: null,
        progression: null,
        cotePmu: null,
        tendancePmu: null,
      });
    }
    if (cotesZ.ok) {
      for (const [numStr, cz] of Object.entries(cotesZ.cotes)) {
        const num = Number(numStr);
        const runner = parNum.get(num) || {
          num,
          nom: `N°${num}`,
          statut: 'PARTANT',
          jockey: '',
          entraineur: '',
          musique: '',
        };
        runner.coteZeturf = cz.sg;
        runner.coteReference = cz.reference;
        runner.zc = cz.zc;
        runner.zs = cz.zs;
        runner.spMin = cz.spMin;
        runner.spMax = cz.spMax;
        runner.progression = cz.progression;
        parNum.set(num, runner);
      }
    }
    for (const [numStr, cp] of Object.entries(cotesPmu.cotes || {})) {
      const num = Number(numStr);
      const runner = parNum.get(num);
      if (!runner) continue;
      runner.cotePmu = cp.sg;
      runner.tendancePmu = cp.tendance;
    }

    const runners = [...parNum.values()].sort((a, b) => a.num - b.num);
    // Source des cotes pour cette course : Zeturf s'il en donne, PMU sinon. Aucune cote
    // n'est inventee : si le PMU n'en donne pas non plus, la course reste sans selection.
    const aCotesZeturf =
      !zeturfInutilisable &&
      cotesZ.ok &&
      Object.values(cotesZ.cotes || {}).some((x) => typeof x.sg === 'number' && x.sg > 0);
    const sourceCotes = aCotesZeturf ? 'zeturf' : 'pmu';
    const selection = construireSelection(
      c.partantsDeclares,
      runners,
      reglagesReleve.partantsMinimum,
      sourceCotes
    );

    const cleBase = `${date}|R${c.reunion}C${c.course}|${z ? z.slug : 'sans-zeturf'}`;
    for (const r of selection.runners) {
      if (typeof r.coteZeturf === 'number') {
        ajouterHistorique(`${cleBase}|${r.num}|zeturf`, r.coteZeturf);
      }
      if (typeof r.cotePmu === 'number') {
        ajouterHistorique(`${cleBase}|${r.num}|pmu`, r.cotePmu);
      }
    }
    const series = {};
    for (const r of selection.runners) {
      series[r.num] = {
        zeturf: (historique[`${cleBase}|${r.num}|zeturf`] || []).slice(-60),
        pmu: (historique[`${cleBase}|${r.num}|pmu`] || []).slice(-60),
      };
    }

    const maintenant = Date.now();
    const aDesCotesPmu = Object.keys(cotesPmu.cotes || {}).length > 0;
    const cotesDisponibles = selection.cotesOuvertes || aDesCotesPmu;
    let etatCourse = 'a_venir';
    let raisonSansCotes = null;
    if (!cotesDisponibles) {
      etatCourse = 'cotes_non_ouvertes';
      raisonSansCotes = 'les cotes ne sont pas encore ouvertes';
    } else if (!z) {
      etatCourse = 'zeturf_indisponible';
      raisonSansCotes = 'course non rapprochee chez Zeturf';
    } else if (!cotesZ.ok) {
      etatCourse = 'zeturf_indisponible';
      raisonSansCotes = cotesZ.raison || 'cotes Zeturf illisibles';
    } else if (!selection.cotesOuvertes) {
      etatCourse = 'zeturf_indisponible';
      raisonSansCotes = 'cotes Zeturf pas encore publiees';
    }
    if (c.heureDepart && maintenant >= c.heureDepart) etatCourse = 'partie';
    else if (etatCourse === 'a_venir' && c.heureDepart && c.heureDepart - maintenant < 10 * 60 * 1000) {
      etatCourse = 'imminent';
    }

    // Arrivee et rapports officiels : une seule fois, deux minutes apres le depart.
    let arrivee = cache.arrivee || null;
    if (!arrivee && c.heureDepart && maintenant0 > c.heureDepart + 2 * 60 * 1000) {
      try {
        arrivee = await pmu.arriveeEtRapports(date, c.reunion, c.course);
        appels.pmu += 2;
        cache.arrivee = arrivee;
      } catch (e) {
        erreurs.push(`arrivée PMU R${c.reunion}C${c.course} : ${e.message}`);
      }
    }

    // Rapports Zeturf definitifs : la page publique de la course les porte une fois
    // l'arrivee connue. On ne la lit qu'apres le depart, et le cache de lib/zeturf
    // (6 h) evite de la relire a chaque rafraichissement.
    let rapportsZeturf = cache.rapportsZeturf || null;
    if (
      !rapportsZeturf &&
      z &&
      z.url &&
      arrivee &&
      arrivee.arrivee &&
      arrivee.arrivee.length >= 2 &&
      c.heureDepart &&
      maintenant0 > c.heureDepart + 3 * 60 * 1000
    ) {
      try {
        const tables = await zeturf.rapportsCourse(z.url);
        if (tables && Object.keys(tables).length) {
          rapportsZeturf = tables;
          cache.rapportsZeturf = tables;
        }
        appels.zeturf += 1;
      } catch (e) {
        erreurs.push(`rapports Zeturf R${c.reunion}C${c.course} : ${e.message}`);
      }
    }
    const lignesZeturf = lignesRapportsZeturf(rapportsZeturf, arrivee && arrivee.arrivee);

    cacheCourses.set(cle, cache);
    progression.fait += 1;

    // Pastille de rapport estime : meme calcul ici et dans la page (lib/pastille.js).
    const profil = pastille.profilPastille(selection.runners, selection.retenus.length, sourceCotes);

    // Journal : ce qu'il faut pour remesurer le coefficient plus tard.
    const infosJournal = {
      date,
      reunion: c.reunion,
      course: c.course,
      hippodrome: c.hippodrome,
      libelle: c.libelle,
      partants: c.partantsDeclares,
      discipline: c.discipline,
      heureDepart: c.heureDepart,
      etatCourse,
      source: profil ? profil.source : sourceCotes,
      favoris: profil ? profil.favoris : null,
      rapportEstime: profil ? Number(profil.rapport.toFixed(2)) : null,
      cout: profil ? profil.cout : null,
      couleur: profil ? profil.couleur : null,
    };
    if (arrivee && arrivee.arrivee && arrivee.arrivee.length >= 2) {
      const [premier, deuxieme] = arrivee.arrivee;
      const paire = [premier, deuxieme].sort((x, y) => x - y).join('-');
      const lignes = (arrivee.rapports && arrivee.rapports.COUPLE_GAGNANT) || [];
      const ligne =
        lignes.find((l) => !l.rembourse && String(l.combinaison || '').replace(/\s/g, '') === paire) ||
        lignes.find((l) => !l.rembourse) ||
        null;
      const rapportReel = ligne && typeof ligne.euros === 'number' ? ligne.euros : null;
      const numsFavoris = profil && profil.favoris ? profil.favoris.map((f) => f.num) : [];
      const favorisPasses = numsFavoris.length === 2 && numsFavoris.includes(premier) && numsFavoris.includes(deuxieme);
      const couvertureGagnante = selection.retenus.includes(premier) && selection.retenus.includes(deuxieme);
      Object.assign(infosJournal, {
        arrivee: arrivee.arrivee.slice(0, 3),
        coupleGagnant: paire,
        rapportCoupleReel: rapportReel,
        favorisPasses,
        rapportFavoris: favorisPasses ? rapportReel : null,
        couvertureGagnante,
        gainCouverture: couvertureGagnante ? rapportReel : 0,
        rapportCoupleZeturf:
          lignesZeturf && lignesZeturf.COUPLE_GAGNANT ? lignesZeturf.COUPLE_GAGNANT[0].euros : null,
      });
    }
    noterAuJournal(`${date}|R${c.reunion}C${c.course}`, infosJournal);

    return {
      profil,
      ...c,
      heureDepartZeturf: z ? z.departMs : null,
      zeturf: z
        ? {
            url: z.url,
            reunion: z.reunion,
            course: z.course,
            slug: z.slug,
            methodeRapprochement: appariement.methode,
            confiance: appariement.score,
            releveA: cache.tZCotes ? new Date(cache.tZCotes).toISOString() : null,
            referenceDateTime: cotesZ.referenceDateTime || null,
            colonnes: cotesZ.colonnes || null,
          }
        : null,
      raisonSansCotes,
      sourceCotes,
      cotesPmuReleveesA: cache.tCotes ? new Date(cache.tCotes).toISOString() : null,
      couplesPmu,
      arrivee,
      etatCourse,
      seuil: selection.seuil,
      sept: selection.sept,
      rapportsZeturf: lignesZeturf,
      retenus: selection.retenus,
      cotesOuvertes: cotesDisponibles,
      nbCotes: selection.nbCotes,
      runners: selection.runners,
      series,
    };
  });

  const courses = traitees.filter(Boolean).sort(comparerParDepart);
  const parHippodrome = new Map();
  for (const c of prog.courses) {
    if (porteePays && c.pays !== porteePays) continue;
    const entree = parHippodrome.get(c.hippodrome) || {
      nom: c.hippodrome,
      coursesJour: 0,
      eligibles: 0,
    };
    entree.coursesJour += 1;
    if (c.partantsDeclares >= reglagesReleve.partantsMinimum) entree.eligibles += 1;
    parHippodrome.set(c.hippodrome, entree);
  }
  const hippodromes = [...parHippodrome.values()].sort((a, b) => a.nom.localeCompare(b.nom));

  const avecCotes = courses.filter((c) => c.cotesOuvertes).length;
  const retenues = courses.filter((c) => c.cotesOuvertes && c.etatCourse !== 'partie').length;
  const sansRapprochement = courses.filter((c) => !c.zeturf).length;

  return {
    ok: true,
    date,
    genere: new Date().toISOString(),
    dureeMs: Date.now() - debut,
    courses,
    resume: {
      coursesDuJour: prog.courses.length,
      coursesEligibles: eligibles.length,
      coursesAvecCotes: avecCotes,
      coursesARetour: retenues,
      coursesSansRapprochement: sansRapprochement,
      datesDisponibles: prog.datesDisponibles,
      hippodromes,
      zeturfCoursesListees: coursesZeturf.length,
      jourPasse,
      appels: { ...appels },
      version: VERSION,
      zeturfOk: !!zet,
      zeturfInutilisable,
      tauxApparies,
      coursesSourcePmu: traitees.filter((x) => x && x.sourceCotes === 'pmu').length,
      sourceCotes:
        traitees.filter((x) => x && x.sourceCotes === 'pmu').length === 0
          ? 'zeturf'
          : traitees.every((x) => !x || x.sourceCotes === 'pmu')
          ? 'pmu'
          : 'mixte',
      dernierZeturfOk,
      joursPasses: joursPasses(dateParis()),
      reglages: reglagesReleve,
    },
    erreurs,
    avertissements,
  };
}

async function rafraichir(force = false) {
  if (enCours) return enCours;
  if (!force && Date.now() - dernierRefresh < 15000) return etat;
  // Une journee passee ne bouge plus : on ne relance pas de releve automatique.
  const dateDemandee = dateVoulue || dateParis();
  if (!force && dateDemandee < dateParis() && etat.ok && etat.date === dateDemandee) return etat;
  enCours = (async () => {
    const date = dateVoulue || dateParis();
    chargerHistorique(date);
    try {
      const nouveau = await construireEtat(date);
      etat = nouveau;
      dernierRefresh = Date.now();
      sauverHistorique();
      ecrireJournalPastille();
      // Une journee passee ne bouge plus : on garde le releve sur disque pour que la
      // deuxieme visite soit instantanee, sans aucun appel a PMU ni a Zeturf.
      if (date < dateParis() && nouveau.ok) {
        try {
          fs.writeFileSync(cheminEtatJour(date), JSON.stringify(nouveau));
        } catch (e) {
          // un cache non ecrit ne doit jamais empecher l'affichage
        }
      }
    } catch (e) {
      etat = {
        ...etat,
        ok: false,
        genere: new Date().toISOString(),
        erreurs: [...(etat.erreurs || []).slice(-4), `${new Date().toISOString()} : ${e.message}`],
      };
      dernierRefresh = Date.now();
    } finally {
      progression.actif = false;
      enCours = null;
    }
    return etat;
  })();
  return enCours;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// En version mono-fichier, les pages sont embarquées dans le script (global.__ASSETS__).
const ASSETS = global.__ASSETS__ || null;

function servirStatique(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let chemin = decodeURIComponent(url.pathname);
  if (chemin === '/') chemin = '/index.html';
  if (ASSETS) {
    const contenu = ASSETS[chemin];
    if (contenu === undefined) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('introuvable');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(chemin)] || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(contenu);
    return;
  }
  const fichier = path.join(PUBLIC_DIR, path.normalize(chemin).replace(/^(\.\.[/\\])+/, ''));
  if (!fichier.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('interdit');
    return;
  }
  fs.readFile(fichier, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('introuvable');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fichier)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const serveur = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/state') {
      const demandee = url.searchParams.get('date');
      if (!demandee && dateVoulue) {
        // Sans date dans l'adresse, on revient a la journee en cours.
        dateVoulue = null;
        dernierRefresh = 0;
        if (enCours) await enCours.catch(() => {});
        await rafraichir(true);
      }
      if (demandee && /^\d{4}-\d{2}-\d{2}$/.test(demandee) && demandee !== dateVoulue) {
        dateVoulue = demandee;
        dernierRefresh = 0;
        const garde = demandee < dateParis() && url.searchParams.get('refresh') !== '1' ? lireEtatJour(demandee) : null;
        if (garde) {
          if (enCours) await enCours.catch(() => {});
          etat = garde;
          dernierRefresh = Date.now();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ...etat, ageMs: 0 }));
          return;
        }
        // Si un relevé tourne encore sur l'ancienne date (au demarrage par exemple), on le laisse
        // finir puis on relance : sinon la reponse melangerait deux journees.
        if (enCours) await enCours.catch(() => {});
        await rafraichir(true);
      }
      if (url.searchParams.get('refresh') === '1') await rafraichir(true);
      const corps = JSON.stringify({ ...etat, ageMs: Date.now() - dernierRefresh });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(corps);
      return;
    }
    if (url.pathname === '/api/reglages') {
      if (req.method === 'POST') {
        const brut = await lireCorps(req);
        let recu = {};
        try {
          recu = JSON.parse(brut || '{}');
        } catch {
          recu = {};
        }
        reglages = normaliserReglages({ ...reglages, ...recu });
        sauverReglages();
        dernierRefresh = 0;
        const relancer = () => rafraichir(true).catch(() => {});
        // Si un releve tourne deja avec les anciens reglages, on en enchaine un second.
        if (enCours) enCours.then(relancer, relancer);
        else relancer();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, reglages, genere: etat.genere }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, reglages }));
      return;
    }
    if (url.pathname === '/api/zeturf-test') {
      const resultat = await zeturf.testerAcces();
      if (resultat.ok) dernierZeturfOk = resultat.heure;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(resultat));
      return;
    }
    if (url.pathname === '/api/progression') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(progression));
      return;
    }
    if (url.pathname === '/api/journal-pastille') {
      const lignes = Object.entries(journalPastille)
        .map(([cle, rec]) => ({ cle, ...rec }))
        .sort((a, b) => String(a.cle).localeCompare(String(b.cle)));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, fichier: FICHIER_JOURNAL, courses: lignes.length, journal: lignes }));
      return;
    }
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: etat.ok, genere: etat.genere, ageMs: Date.now() - dernierRefresh }));
      return;
    }
    servirStatique(req, res);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, erreur: e.message }));
  }
});

serveur.listen(PORT, () => {
  console.log(`Hippisme en ecoute sur http://localhost:${PORT}`);
  rafraichir(true);
  setInterval(() => rafraichir(false).catch(() => {}), REFRESH_MS);
});
