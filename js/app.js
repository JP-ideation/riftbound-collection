import { parseCollection, parseDeckList, serializeCollection } from './parser.js';
import { loadCards, buildInventory, resolve, key } from './db.js';
import { suggestDecks, substituteBuild, deckToText, deckToArena, deckTitle, checkDeck, championOf, groupByDomain, RULES, evaluateList, checkSide, mergeSide } from './deckbuilder.js';
import { buildGuide } from './guide.js';
import { isBanned, BANNED, BANNED_AS_OF } from './banlist.js';
import { SECTIONS, KEYWORDS, keywordsIn } from './rules.js';

const KEY = { coll: 'rb.collection.v1', meta: 'rb.metadecks.v1', friends: 'rb.friends.v1', deckView: 'rb.deckview.v1', pins: 'rb.pins.v1', trash: 'rb.metatrash.v1', favs: 'rb.favs.v1' };
const DOMAINS = ['calm', 'mind', 'body', 'fury', 'order', 'chaos', 'colorless'];

const state = {
  db: null, entries: [], inv: null, decks: null, unmatched: [],
  view: 'sammlung', deckIdx: null, pinOpen: null, swap: { from: '', to: '' },
  filter: { q: '', set: '', domain: '', type: '', rarity: '' },
};

/* ------------------------------------------------------------------ Helfer */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (c, w = 320) => c.img ? esc(c.img + '&w=' + w) : '';
// Antippbar: öffnet das Kartenbild (siehe showCard)
const cv = c => (c ? ` data-cardview="${esc((c.fullName ?? c.name).toLowerCase())}"` : '');
// Anzeigename ist IMMER Name + Beiname. "Kennen" allein bezeichnet zwei
// verschiedene Spielkarten und ist als Beschriftung unbrauchbar.
const cname = c => c.fullName ?? c.name;
const dots = ds => (ds ?? []).map(d => `<span class="dom ${d}" title="${d}"></span>`).join('');
/** Farbleiste einer Deck-Karte in den Domain-Farben (CSS-Variablen für .dk). */
const domVars = ids => { const d = (ids ?? []).filter(x => x && x !== 'colorless'); return d.length ? `--d1:var(--${d[0]});--d2:var(--${d[1] ?? d[0]});` : ''; };

// Domain als lesbares Wort, nicht nur als Farbpunkt: zwei Karten desselben
// Champions koennen in verschiedenen Domains liegen und voellig
// unterschiedliche Effekte haben. Ein winziger Punkt reicht dafuer nicht.
const DOM_LABEL = { calm: 'Calm', mind: 'Mind', body: 'Body', fury: 'Fury',
                    order: 'Order', chaos: 'Chaos', colorless: 'farblos' };
const domLabel = ds => (ds ?? []).map(d => DOM_LABEL[d] ?? d).join(' + ') || '–';
// "VEN-135/166" -> "VEN-135" : eindeutige Kennung zum Nachschlagen
const shortCode = c => (c.code ?? '').split('/')[0] || `${c.set}-${c.num}`;
// Domain + Kennung + Kosten, die vollstaendige Identitaet einer Karte
const ident = c => `${dots(c.domains)} ${esc(domLabel(c.domains))} · ${esc(shortCode(c))}`
  + (c.energy != null ? ` · ${c.energy}E` : '');
const pct = (a, b) => Math.round((a / Math.max(b, 1)) * 100);

function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function read(k, dflt) { try { return JSON.parse(localStorage.getItem(k)) ?? dflt; } catch { return dflt; } }

/* -------------------------------------------------------------- Sammlung */
function applyCollection(text, persist = true) {
  const { entries, errors } = parseCollection(text);
  state.entries = entries;
  const { owned, unmatched } = buildInventory(state.db, entries);
  state.inv = { owned };
  state.unmatched = unmatched;
  state.decks = state.imported = state.lists = state.events = state.variants = null;                       // wird beim Öffnen des Deck-Tabs berechnet
  state.parseErrors = errors;
  if (persist) store(KEY.coll, text);
  renderHead();
}

function decks() {
  if (!state.decks) state.decks = [...suggestDecks(state.inv, state.db.cards, metaDecks(), state.community), ...importedDecks()];
  return state.decks;
}

/**
 * Hochgeladene Listen als eigene Decks – genau so, wie sie hochgeladen
 * wurden, mit Bestand je Karte und Ersatzvorschlägen für das, was fehlt.
 */
function importedDecks() {
  if (state.imported) return state.imported;
  const saved = read(KEY.meta, []);
  const meta = saved.length ? metaDecks() : [];
  state.importSkipped = [];
  state.imported = saved.map(m => {
    // Eine kaputte Liste darf die anderen nicht mitreißen – sie wird gemeldet, nicht versteckt.
    try {
      const { legend, main, battlefields, runes, side } = parseMetaList(m.text, m.legend);
      if (!legend || !main.length) { state.importSkipped.push({ m, why: !legend ? 'keine Legende erkannt' : 'keine Hauptdeck-Karten erkannt' }); return null; }
      const d = evaluateList(state.inv, legend, { name: m.name, main, runes, battlefields, side }, state.db.cards, state.community, meta);
      Object.assign(d.imported, { id: m.id, own: !!m.own });
      return d;
    } catch (err) {
      console.warn('Liste nicht auswertbar:', m.name, err);
      state.importSkipped.push({ m, why: 'Auswertung fehlgeschlagen' });
      return null;
    }
  }).filter(Boolean);
  return state.imported;
}
const importedById = id => importedDecks().find(d => d.imported.id === id);

/**
 * Mitgelieferte Turnier- und Community-Listen für eigene Legenden als Decks –
 * unverändert, mit Bestand je Karte und Ersatzvorschlägen (wie hochgeladene).
 */
const listId = name => 'L' + [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36);
function listDecks() {
  if (state.lists) return state.lists;
  const comDate = state.community ? new Date(state.community.updated).toLocaleDateString('de-DE') : '';
  const meta = metaDecks();
  state.lists = builtinMeta().filter(m => state.inv.owned.has(m.legendKey)).map(m => {
    const legend = state.db.byName.get(m.legendKey);
    const main = [...m.cards].map(([k, count]) => ({ card: state.db.byName.get(k), count })).filter(x => x.card);
    try {
      const d = evaluateList(state.inv, legend, { name: m.name, main, ...listExtras(m.builtin) }, state.db.cards, state.community, meta);
      d.listDeck = { id: listId(m.name), name: m.name, missing: d.imported.missing, kind: m.community ? 'Community-Liste' : 'Turnierliste', banned: bannedIn(main),
        info: m.community ? `Piltover Archive, Stand ${comDate}` : `${m.builtin?.placement ?? ''} · ${m.builtin?.date ?? ''} · ${m.builtin?.source ?? ''}`,
        group: m.builtin?.group ?? null, placement: parseInt(m.builtin?.placement) || 99, player: /\(([^)]+)\)/.exec(m.builtin?.event ?? '')?.[1] ?? '' };
      delete d.imported;
      return d;
    } catch (err) { console.warn('Liste nicht auswertbar:', m.name, err); return null; }
  }).filter(Boolean);
  return state.lists;
}
/**
 * Turnierlisten nach Turnier gruppiert (Feld „group“ in data/meta.json) – auch
 * für Legenden, die du nicht besitzt. Grundlage der Turnier-Reiter im Decks-Tab.
 */
function eventDecks() {
  if (state.events) return state.events;
  const meta = metaDecks();
  state.events = tournamentMeta().filter(m => m.builtin?.group).map(m => {
    const legend = state.db.byName.get(m.legendKey);
    const main = [...m.cards].map(([k, count]) => ({ card: state.db.byName.get(k), count })).filter(x => x.card);
    try {
      const d = evaluateList(state.inv, legend, { name: m.name, main, ...listExtras(m.builtin) }, state.db.cards, state.community, meta);
      const b = m.builtin;
      d.listDeck = { id: listId(m.name), name: m.name, missing: d.imported.missing, kind: 'Turnierliste', banned: bannedIn(main),
        info: `${b.placement} · ${b.date} · ${b.source}`, group: b.group, placement: parseInt(b.placement) || 99,
        player: /\(([^)]+)\)/.exec(b.event)?.[1] ?? '', date: b.date, players: +(/(\d+) Spieler/.exec(b.event)?.[1] ?? 0),
        legendOwned: state.inv.owned.has(m.legendKey) };
      delete d.imported;
      return d;
    } catch (err) { console.warn('Turnierliste nicht auswertbar:', m.name, err); return null; }
  }).filter(Boolean);
  return state.events;
}
/** Gebannte Karten einer Liste als „3× Name“ (Liste = Paare [Karte, Anzahl]). */
const bannedIn = main => main.filter(x => x.card && isBanned(x.card)).map(x => `${x.count}× ${cname(x.card)}`);
const banDate = () => new Date(BANNED_AS_OF).toLocaleDateString('de-DE');
const listById = id => listDecks().find(d => d.listDeck.id === id) ?? eventDecks().find(d => d.listDeck.id === id)
  ?? (id.startsWith('cons:') ? variantsOf(id.slice(5))?.consensus : [...(state.variants?.values() ?? [])].flatMap(v => v.lists).find(d => d.listDeck.id === id)) ?? null;
/** Nachbau einer Liste mit deiner Sammlung (bei automatisch gebauten Decks: das Deck selbst). */
const buildCache = new WeakMap();
function buildOf(d) {
  if (!d.imported && !d.listDeck) return d;
  if (!buildCache.has(d)) buildCache.set(d, substituteBuild(d, state.inv, decks().find(x => !x.imported && key(x.legend) === key(d.legend))));
  return buildCache.get(d);
}
/** Das gerade offene Deck (Decks-Tab oder eine Liste aus dem Meta-Tab). */
function detailDeck() {
  if ((state.view === 'meta' || state.view === 'decks') && state.openList) return listById(state.openList) ?? null;
  if (state.view === 'decks' && state.deckIdx != null) return decks()[state.deckIdx] ?? null;
  return null;
}

/** Eindeutige Kennung eines Decks: Legende, bei importierten Listen deren ID. */
const deckId = d => (d.imported ? 'imp:' + d.imported.id : d.listDeck ? 'list:' + d.listDeck.id : key(d.legend));

/**
 * Gespeicherte Meta-Decklisten in eine Form bringen, die der Deckbau nutzen
 * kann: welche Legende, welche Karten. Listen ohne erkennbare Legende helfen
 * dem Deckbau nicht, werden im Meta-Tab aber trotzdem ausgewertet.
 */
function parseMetaList(text, legendKey = null) {
  const { entries, sideboard } = parseDeckList(text);
  const rows = entries.map(e => {
    const found = resolve(state.db, e);
    return { e, card: found ? (state.db.byName.get(key(found)) ?? found) : null };
  });
  const main = rows.filter(r => r.card && ['unit', 'spell', 'gear'].includes(r.card.type))
    .map(r => ({ card: r.card, count: r.e.qty }));
  // Legende: von Hand gewählt > in der Liste > aus dem Champion abgeleitet
  const listed = rows.find(r => r.card?.type === 'legend')?.card ?? null;
  const chosen = legendKey ? state.db.byName.get(legendKey) ?? null : null;
  const legend = chosen ?? listed ?? guessLegend(main);
  const guessed = !chosen && !listed && !!legend;
  const battlefields = rows.filter(r => r.card?.type === 'battlefield').map(r => r.card);
  const runes = rows.filter(r => r.card?.type === 'rune').map(r => ({ card: r.card, count: r.e.qty }));
  const sideRows = sideboard.map(e => { const f = resolve(state.db, e); return { e, card: f ? (state.db.byName.get(key(f)) ?? f) : null }; });
  const side = mergeSide(sideRows.filter(r => r.card).map(r => ({ card: r.card, count: r.e.qty })));
  const unknown = [...rows, ...sideRows].filter(r => !r.card).map(r => r.e.raw);
  return { legend, guessed, main, battlefields, runes, side, unknown };
}

/**
 * Liste ohne Legendenzeile: Legende aus der Champion-Einheit ableiten – die
 * Legende dieses Champions, deren Farben die Karten der Liste abdecken.
 */
function guessLegend(main) {
  const champs = new Set(main.filter(m => m.card.type === 'unit' && m.card.subtitle).map(m => m.card.name));
  const doms = new Set(main.flatMap(m => m.card.domains ?? []).filter(d => d !== 'colorless'));
  const fits = state.db.cards.filter(c => c.type === 'legend' && !c.variant && champs.has(championOf(c, state.db.cards)))
    .map(c => {
      // Bei mehreren passenden Legenden: Wessen Community-Decks gleicht die Liste am meisten?
      const com = new Map((state.community?.legends?.[c.fullName ?? c.name]?.cards ?? []).map(([n, sh]) => [n.toLowerCase(), sh]));
      const fit = main.reduce((s, m) => s + m.count * (com.get(key(m.card)) ?? 0), 0);
      return { c, fit, miss: [...doms].filter(d => !(c.domains ?? []).includes(d)).length };
    })
    .sort((a, b) => a.miss - b.miss || b.fit - a.fit);
  return fits.length && fits[0].miss === 0 ? (state.db.byName.get(key(fits[0].c)) ?? fits[0].c) : null;
}

function metaDecks() {
  // "Nur prüfen" (eigenes Deck) fließt nicht ein – sonst würde ein schwaches
  // eigenes Deck den Deckbau in seine eigene Richtung ziehen.
  const own = read(KEY.meta, []).filter(d => !d.own).map(d => {
    const { legend, main } = parseMetaList(d.text, d.legend);
    if (!legend) return null;
    // Selbst hochgeladene Listen sind meist die aktuellsten – sie werden Vorbild.
    return { name: d.name, weight: 3, legendKey: key(legend), champion: championOf(legend, state.db.cards), cards: countMap(main) };
  }).filter(Boolean);
  return [...builtinMeta(), ...own];
}

const countMap = main => {
  const m = new Map();
  for (const { card, count } of main) m.set(key(card), (m.get(key(card)) ?? 0) + count);
  return m;
};

/**
 * Mitgelieferte Turnierlisten (data/meta.json) in dieselbe Form bringen wie
 * eingefügte Meta-Decks. Karten, die es nicht (mehr) gibt, fallen still raus.
 */
function builtinMeta() {
  return [...tournamentMeta(), ...communityMeta()];
}

/**
 * Community-Kernliste je Legende aus data/community.json: die Karten, die
 * die meisten der beliebten Piltover-Archive-Decks spielen, in ihrer
 * üblichen Kopienzahl, bis 40 Karten. Gilt für Legenden ohne Turnierliste
 * als Vorbild; wo es Turnierlisten gibt, haben diese Vorrang (Gewicht).
 */
function communityMeta() {
  const legends = state.community?.legends;
  if (!legends) return [];
  return Object.entries(legends).map(([legendName, c]) => {
    const legend = state.db.byName.get(legendName.toLowerCase());
    if (!legend) return null;
    const cards = new Map();
    let total = 0;
    for (const [name, share, copies] of c.cards) {
      if (share < 0.25 || total >= 40) break;
      const card = state.db.byName.get(name.toLowerCase());
      if (!card || isBanned(card)) continue;
      const n = Math.min(Math.max(1, Math.round(copies)), 3, 40 - total);
      cards.set(key(card), n);
      total += n;
    }
    if (total < 20) return null;
    return { name: `${championOf(legend, state.db.cards) ?? ''} – ${legend.name} · Community-Kern aus ${c.decks} Decks${c.fresh ? `, ${c.fresh} seit Radiance` : ''} (Piltover Archive)`.replace(/^ – /, ''),
      // Mindestens 8 Decks aus dem aktuellen Set: aktueller als jede Vendetta-Turnierliste → Vorrang
      weight: (c.fresh ?? 0) >= 8 ? 1 : 0.6, legendKey: key(legend), champion: championOf(legend, state.db.cards), cards, community: true };
  }).filter(Boolean);
}

/** Schlachtfelder, Runen und Sideboard einer mitgelieferten Liste (nur neuere Listen haben sie). */
function listExtras(b) {
  const card = n => state.db.byName.get(String(n).toLowerCase());
  const rows = xs => (xs ?? []).map(([n, c]) => ({ card: card(n), count: c })).filter(x => x.card);
  return {
    battlefields: (b?.battlefields ?? []).map(card).filter(Boolean),
    runes: rows(b?.runes),
    side: rows(b?.side),
  };
}
function tournamentMeta() {
  if (!state.meta) return [];
  return state.meta.decks.map(d => {
    const legend = state.db.byName.get(d.legend.toLowerCase());
    if (!legend) return null;
    const main = d.cards.map(([n, c]) => ({ card: state.db.byName.get(n.toLowerCase()), count: c })).filter(x => x.card);
    return { name: d.name, weight: d.weight ?? 1, legendKey: key(legend), champion: championOf(legend, state.db.cards), cards: countMap(main), builtin: d };
  }).filter(Boolean);
}

function renderHead() {
  const total = state.entries.reduce((s, e) => s + e.qty, 0);
  const uniq = state.inv?.owned.size ?? 0;
  const all = state.db.cards.filter(c => !c.variant).length;
  $('#headStat').innerHTML = total
    ? `<b>${total}</b> Karten<span class="long"> · <b>${uniq}</b> verschiedene · <b>${pct(uniq, all)}%</b> der Datenbank</span>`
    : 'Keine Sammlung geladen';
}

/* ----------------------------------------------------------------- Views */
function render() {
  document.querySelectorAll('#nav button[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === state.view));
  // „Mehr“ (Handy): leuchtet, wenn eine der ausgelagerten Seiten offen ist
  $('#navMore')?.classList.toggle('on', ['wunsch', 'regeln', 'teilen', 'import'].includes(state.view));
  $('#moreSheet')?.classList.add('hidden');
  const v = $('#view');
  // Regeln brauchen keine Sammlung – die sollen auch ohne Import nachschlagbar sein.
  if (!state.entries.length && !['import', 'regeln'].includes(state.view)) { v.innerHTML = viewImport(true); return; }
  v.innerHTML = ({
    sammlung: viewSammlung, decks: viewDecks, meine: viewMeine, meta: viewMeta,
    wunsch: viewWunsch, teilen: viewTeilen, import: viewImport, regeln: viewRegeln,
  }[state.view] ?? viewSammlung)();
  window.scrollTo({ top: 0 });
}

/**
 * Startkarte der Sammlung: Kartenzahl, Verteilung nach Domain (in den Riftbound-Farben)
 * und der direkte Weg zum stärksten Deck und zu den Favoriten.
 */
function collectionHero(owned, total) {
  const per = {};
  for (const o of owned) for (const d of (o.card.domains ?? []).filter(x => x !== 'colorless')) per[d] = (per[d] ?? 0) + o.qty;
  const sum = Object.values(per).reduce((a, b) => a + b, 0) || 1;
  const order = ['fury', 'calm', 'mind', 'body', 'chaos', 'order'];
  const NAME = { fury: 'Fury', calm: 'Calm', mind: 'Mind', body: 'Body', chaos: 'Chaos', order: 'Order' };
  const best = state.decks?.find(d => d.complete) ?? state.decks?.[0];
  // Decks werden erst bei Bedarf berechnet: nachladen und nur die Startkarte austauschen
  if (!state.decks) setTimeout(() => {
    decks();
    const el = document.querySelector('.hero');
    if (el && state.view === 'sammlung') el.outerHTML = collectionHero(owned, total);
  }, 60);
  return `<section class="hero">
    <div class="hero-top">
      <div><h2 class="hero-k">Deine Sammlung</h2><div class="hero-n">${total}<small> Karten</small></div>
        <div class="hero-s">${state.inv.owned.size} verschiedene · ${owned.filter(o => o.card.type === 'legend').length} Legenden</div></div>
      <div class="hero-actions">
        <button class="btn primary sm" data-view="decks">🃏 Decks</button>
        <button class="btn sm" data-goto="favs">⭐ Favoriten</button>
      </div>
    </div>
    <div class="dombar">${order.filter(d => per[d]).map(d => `<span class="${d}" style="flex:${per[d]}" title="${NAME[d]}: ${per[d]}"></span>`).join('')}</div>
    <div class="domlegend">${order.filter(d => per[d]).map(d => `<span><i class="dom ${d}"></i>${NAME[d]} ${Math.round(per[d] / sum * 100)}%</span>`).join('')}</div>
    ${best ? `<button class="hero-best dk" data-goto="best" style="${domVars(best.identity)}">
      <span>★ Dein stärkstes Deck</span><b>${esc(best.champion ?? best.legend.name)} – ${esc(best.legend.name)}</b>
      <em>${num(best.rating)}</em></button>` : ''}
  </section>`;
}

/* --- Import --- */
function viewImport(first = false) {
  const errs = state.parseErrors?.length
    ? `<div class="notice" style="margin-top:12px">${state.parseErrors.length} Zeile(n) nicht erkannt: ${state.parseErrors.slice(0, 3).map(e => esc(e.text)).join(' · ')}</div>` : '';
  const un = state.unmatched.length
    ? `<div class="notice" style="margin-top:12px"><b>${state.unmatched.length}</b> Einträge ohne Treffer in der offiziellen Datenbank (meist Spielmarken):<br>${state.unmatched.map(u => esc(u.raw)).join('<br>')}</div>` : '';
  return `
    <h2>Sammlung importieren</h2>
    <p class="sub">${first ? 'Leg los: exportiere deine Sammlung aus deiner Scanner-App und füge sie hier ein.' : 'Ersetzt die aktuelle Sammlung.'}
       Erwartetes Format – eine Karte pro Zeile:</p>
    <div class="card">
      <pre style="margin:0 0 14px;color:var(--dim);font-size:12.5px">2 Onslaught (VEN) #081
1 Sett - Kingpin (alt) (OGN) #240a *F*
16 Calm Rune (VEN) #R02</pre>
      <textarea id="importText" placeholder="Sammlung hier einfügen…"></textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn primary" id="doImport">Sammlung laden</button>
        <label class="btn">Datei wählen<input type="file" id="importFile" accept=".txt,.csv,text/plain" hidden></label>
        ${state.entries.length ? '<button class="btn" id="clearColl">Sammlung löschen</button>' : ''}
      </div>
      ${errs}${un}
    </div>
    <h3>Datenstand</h3>
    <p class="sub">${state.db.count} Karten aus ${state.db.sets.join(', ')} · Quelle: ${esc(state.db.source)} ·
       aktualisiert ${new Date(state.db.updated).toLocaleDateString('de-DE')}</p>`;
}

/* --- Sammlung --- */
function viewSammlung() {
  const f = state.filter;
  const owned = [...state.inv.owned.values()];
  const hit = owned.filter(o => {
    const c = o.card;
    return (!f.q || cname(c).toLowerCase().includes(f.q.toLowerCase()) || (c.text ?? '').toLowerCase().includes(f.q.toLowerCase()))
      && (!f.set || c.set === f.set) && (!f.domain || (c.domains ?? []).includes(f.domain))
      && (!f.type || c.type === f.type) && (!f.rarity || c.rarity === f.rarity);
  }).sort((a, b) => a.card.set.localeCompare(b.card.set) || (a.card.num ?? 0) - (b.card.num ?? 0));

  const total = state.entries.reduce((s, e) => s + e.qty, 0);
  const foils = state.entries.filter(e => e.foil).reduce((s, e) => s + e.qty, 0);
  const byType = t => owned.filter(o => o.card.type === t).length;

  return `
    ${collectionHero(owned, total)}
    <div class="chips" style="margin:0 0 14px">
      ${[[byType('unit'), 'Einheiten'],
        [byType('spell'), 'Zauber'], [byType('battlefield'), 'Schlachtfelder'], [foils, 'Foils']]
        .filter(([n]) => n).map(([n, l]) => `<span class="chip"><b>${n}</b> ${l}</span>`).join('')}
    </div>
    <div class="card filters" style="margin-bottom:12px">
      <div class="row">
        <input type="search" id="fq" placeholder="🔍 Name oder Kartentext…" value="${esc(f.q)}" style="flex:2;min-width:180px">
        ${sel('fset', 'Alle Sets', state.db.sets, f.set)}
        ${sel('fdomain', 'Alle Domains', DOMAINS, f.domain)}
        ${sel('ftype', 'Alle Typen', ['legend', 'unit', 'spell', 'gear', 'battlefield', 'rune'], f.type)}
        ${sel('frarity', 'Alle Seltenheiten', ['common', 'uncommon', 'rare', 'epic', 'legendary'], f.rarity)}
      </div>
    </div>
    <p class="sub" style="margin-bottom:10px">${hit.length} Karten · Foils, Alt-Arts und Nachdrucke zählen als dieselbe Karte</p>
    <div class="cards">${hit.map(o => tile(o.card, o.qty)).join('')}</div>`;
}

const kpi = (n, l) => `<div class="kpi"><div class="n">${n}</div><div class="l">${l}</div></div>`;
const sel = (id, label, opts, val) =>
  `<select id="${id}" style="width:auto;min-width:130px"><option value="">${label}</option>` +
  opts.map(o => `<option ${o === val ? 'selected' : ''}>${o}</option>`).join('') + '</select>';

function tile(c, qty, missing = false) {
  return `<div class="tile ${missing ? 'miss' : ''}" data-card="${esc(c.id)}">
    <img loading="lazy" src="${img(c)}" alt="${esc(cname(c))}">
    <span class="qty">${missing ? '−' : ''}${qty}</span>
    <div class="nm">${dots(c.domains)} ${esc(cname(c))}</div></div>`;
}

/* --- Decks --- */
/** Filter und Sortierung der Deckliste – gemerkt pro Gerät. */
const DECK_FILTERS = [
  ['alle', 'Alle'],
  ['importiert', 'Meine importierten Decks'],
  ['komplett', 'Komplett spielbar'],
  ['turnier', 'Mit Vorbild-Liste (Turnier oder Community)'],
  ['nurturnier', 'Nur mit Turnierliste'],
  ['turnier-nah', 'Nah an Turnierliste (≥ 75 % besessen)'],
  ['ohne', 'Ohne Vorbild-Liste'],
  ['tier12', 'Tier 1 und 2 (Tierliste)'],
  ['community', 'Beste Community-Decks (Top 5 / ≥ 50 %)'],
  ['leicht', 'Schwierigkeit: Einsteiger'],
  ['mittel', 'Schwierigkeit: Mittel'],
  ['schwer', 'Schwierigkeit: Fortgeschritten'],
];
const DECK_SORTS = [
  ['bewertung', 'Bewertung'],
  ['turnier', 'Nähe zur Turnierliste'],
  ['besitz', 'Anteil Turnierkarten im Besitz'],
  ['staerke', 'Stärke der Karten'],
  ['tier', 'Tierliste (Tier 1 zuerst)'],
  ['community', 'Nähe zu Community-Decks'],
  ['schwierigkeit', 'Schwierigkeit (leicht zuerst)'],
  ['name', 'Name'],
];
const DECK_FILTER_FN = {
  alle: () => true,
  komplett: d => d.complete,
  importiert: d => !!d.imported,
  turnier: d => !!d.metaRef && !d.imported,
  nurturnier: d => !!d.metaRef && !d.metaRef.community && !d.imported,
  'turnier-nah': d => (d.metaRef?.owned ?? 0) >= 0.75,
  ohne: d => !d.metaRef,
  tier12: d => (tierOf(d) ?? 9) <= 2,
  community: d => comFit(d) != null && comFit(d) >= comThreshold(),
  leicht: d => d.difficulty.level === 0,
  mittel: d => d.difficulty.level === 1,
  schwer: d => d.difficulty.level === 2,
};
// Einsteiger-Modus: leichte Decks rücken in der Bewertung etwas nach vorn,
// schwere etwas nach hinten – ausgeblendet wird nichts.
const beginnerBonus = d => (deckView().beginner ? (1 - d.difficulty.level) * 1.2 : 0);
const DECK_SORT_FN = {
  bewertung: (a, b) => (b.rating + beginnerBonus(b)) - (a.rating + beginnerBonus(a)),
  schwierigkeit: (a, b) => a.difficulty.score - b.difficulty.score || b.rating - a.rating,
  tier: (a, b) => (tierOf(a) ?? 9) - (tierOf(b) ?? 9) || b.rating - a.rating,
  community: (a, b) => (comFit(b) ?? -1) - (comFit(a) ?? -1) || b.rating - a.rating,
  turnier: (a, b) => (b.metaRef?.coverage ?? -1) - (a.metaRef?.coverage ?? -1) || b.rating - a.rating,
  besitz: (a, b) => (b.metaRef?.owned ?? -1) - (a.metaRef?.owned ?? -1) || b.rating - a.rating,
  staerke: (a, b) => b.score - a.score,
  name: (a, b) => (a.champion ?? a.legend.name).localeCompare(b.champion ?? b.legend.name),
};
/**
 * Wie sehr ein Deck den Community-Decks seiner Legende gleicht (0–1):
 * Ø-Anteil der Community-Decks (Piltover Archive), in denen jede Karte des
 * Hauptdecks steckt, nach Kopien gewichtet. Nur bei mindestens 10 Decks.
 */
const fitCache = new WeakMap();
function comFit(d) {
  if (fitCache.has(d)) return fitCache.get(d);
  const c = state.community?.legends?.[d.legend.fullName ?? d.legend.name];
  let fit = null;
  if (c && c.decks >= 10) {
    const share = new Map(c.cards.map(([n, sh]) => [n.toLowerCase(), sh]));
    let n = 0, sum = 0;
    for (const { card, count } of d.main) { n += count; sum += count * (share.get(key(card)) ?? 0); }
    fit = n ? sum / n : null;
  }
  fitCache.set(d, fit);
  return fit;
}
/** Grenze für „Beste Community-Decks“: die 5 ähnlichsten Decks, mindestens aber alle ab 50 %. */
function comThreshold() {
  const fits = decks().map(comFit).filter(f => f != null).sort((a, b) => b - a);
  return fits.length ? Math.min(0.5, fits[Math.min(4, fits.length - 1)]) : Infinity;
}
const pinRank = d => ({ spiele: 0, baue: 1 })[pinOf(deckId(d))?.status] ?? 2;
const pinBadge = d => { const p = pinOf(deckId(d)); return p ? `<span class="badge ${p.status === 'spiele' ? 'ok' : 'warn'}">${p.status === 'spiele' ? '📌 Spiele ich' : '🔧 Baue ich'}</span>` : ''; };
const deckView = () => ({ filter: 'alle', sort: 'bewertung', beginner: false, ...read(KEY.deckView, {}) });
const DIFF_CLS = ['ok', 'warn', 'bad'];
/** Tier der Legende laut mitgelieferter Tierliste (data/meta.json), sonst undefined. */
const tierOf = d => state.meta?.tiers?.legends?.[d.legend.fullName ?? d.legend.name];
const tiersPreBan = () => (state.meta?.tiers?.date ?? '') < BANNED_AS_OF;
const tierBadge = d => (tierOf(d) ? `<span class="badge tier t${tierOf(d)}" title="Tierliste ${esc(state.meta.tiers.source)}, Stand ${esc(state.meta.tiers.date)}${tiersPreBan() ? ` – vor der Bannwelle vom ${banDate()}` : ''}">Tier ${tierOf(d)}${tiersPreBan() ? '*' : ''}</span>` : '');
const diffBadge = d => `<span class="badge ${DIFF_CLS[d.difficulty.level]}" title="Schwierigkeit ${num(d.difficulty.score)}/10">${esc(d.difficulty.label)}</span>`;
const num = x => (Math.round(x * 10) / 10).toString().replace('.', ',');

/** Aufklappbarer Abschnitt – hält lange Seiten übersichtlich. */
const fold = (title, html, open = false) => (html && html.trim()
  ? `<details class="fold"${open ? ' open' : ''}><summary>${title}</summary><div class="fold-body">${html}</div></details>` : '');

/** Umschalter oben im Decks-Tab: deine Decks oder die Top-Decks der Turniere. */
const deckModeBar = () => `<div class="seg" style="margin-bottom:14px">
  <button class="btn sm ${!['events', 'favs'].includes(state.deckMode) ? 'primary' : ''}" data-deckmode="mine">Deine Decks</button>
  <button class="btn sm ${state.deckMode === 'favs' ? 'primary' : ''}" data-deckmode="favs">⭐ Favoriten</button>
  <button class="btn sm ${state.deckMode === 'events' ? 'primary' : ''}" data-deckmode="events">🏆 Turniere</button></div>`;

/* ---------- Favoriten: Lieblings-Legenden mit allen Varianten und Konsens-Vorschlag ---------- */
const favs = () => read(KEY.favs, []);
const favButton = k => `<button class="btn sm${favs().includes(k) ? ' primary' : ''}" data-fav="${esc(k)}">${favs().includes(k) ? '⭐ Favorit' : '☆ Als Favorit'}</button>`;
const eraOf = m => m.builtin?.era ?? (m.community ? 'Community' : 'Vendetta');
const ERA_LABEL = { 'Post-Bann': 'nach dem Bann', Radiance: 'Radiance, vor dem Bann', Vendetta: 'Vendetta (altes Set)', Community: 'Community' };
const ERA_RANK = { 'Post-Bann': 0, Community: 1, Radiance: 2, Vendetta: 3 };

/**
 * Alle Listen einer Legende (Turnierlisten jeder Zeit + Community-Kernliste), bewertet
 * mit deiner Sammlung, dazu Kern-/Flex-Karten und ein Konsens-Vorschlag.
 * Grundlage für Kern/Flex/Vorschlag sind die neuesten Listen: nach dem Bann, sonst
 * Radiance, sonst alle.
 */
function variantsOf(legendKey) {
  state.variants ??= new Map();
  if (state.variants.has(legendKey)) return state.variants.get(legendKey);
  const legend = state.db.byName.get(legendKey);
  if (!legend) return null;
  const meta = metaDecks();
  const sources = builtinMeta().filter(m => m.legendKey === legendKey);
  const lists = sources.map(m => {
    const main = [...m.cards].map(([k, count]) => ({ card: state.db.byName.get(k), count })).filter(x => x.card);
    try {
      const d = evaluateList(state.inv, legend, { name: m.name, main, ...listExtras(m.builtin) }, state.db.cards, state.community, meta);
      const b = m.builtin;
      d.listDeck = { id: listId(m.name), name: m.name, missing: d.imported.missing, kind: m.community ? 'Community-Liste' : 'Turnierliste',
        banned: bannedIn(main), era: eraOf(m), weight: m.weight,
        info: m.community ? 'Piltover Archive' : `${b.placement} · ${b.date} · ${b.source}`,
        group: b?.group ?? null, placement: parseInt(b?.placement) || 99, player: /\(([^)]+)\)/.exec(b?.event ?? '')?.[1] ?? '',
        event: b?.event?.replace(/\s*\([^)]*\)/, '').split(' – ')[0] ?? 'Community-Kernliste', date: b?.date ?? '' };
      delete d.imported;
      return d;
    } catch (err) { console.warn('Variante nicht auswertbar:', m.name, err); return null; }
  }).filter(Boolean)
    .sort((a, b) => (ERA_RANK[a.listDeck.era] - ERA_RANK[b.listDeck.era]) || b.listDeck.date.localeCompare(a.listDeck.date) || a.listDeck.placement - b.listDeck.placement);
  const tourn = lists.filter(d => d.listDeck.kind === 'Turnierliste');
  const base = ['Post-Bann', 'Radiance'].map(e => tourn.filter(d => d.listDeck.era === e)).find(x => x.length >= 2)
    ?? (tourn.length ? tourn : lists);
  const v = { legend, lists, base, ...cardStats(base) };
  v.consensus = base.length >= 2 ? consensusDeck(legend, v) : null;
  state.variants.set(legendKey, v);
  return v;
}

/** Wie oft steckt jede Karte in den Listen (Anteil, Ø Kopien) – Haupt- und Side Deck. */
function cardStats(base) {
  const count = (pick) => {
    const m = new Map();
    for (const d of base) for (const x of pick(d)) {
      const e = m.get(key(x.card)) ?? { card: x.card, lists: 0, copies: 0 };
      e.lists += 1; e.copies += x.count; m.set(key(x.card), e);
    }
    return [...m.values()].map(e => ({ ...e, share: e.lists / base.length, avg: e.copies / e.lists }))
      .sort((a, b) => b.share - a.share || b.avg - a.avg);
  };
  const bf = new Map();
  for (const d of base) for (const b of d.battlefields) if (!b.auto) bf.set(key(b.card), { card: b.card, n: (bf.get(key(b.card))?.n ?? 0) + 1 });
  const runes = new Map();
  for (const d of base) if (!d.runes[0]?.auto) for (const r of d.runes) runes.set(key(r.card), { card: r.card, n: (runes.get(key(r.card))?.n ?? 0) + r.count });
  return { main: count(d => d.main), side: count(d => d.side ?? []), bfs: [...bf.values()].sort((a, b) => b.n - a.n),
    runeTotals: [...runes.values()].sort((a, b) => b.n - a.n) };
}

/**
 * Konsens-Vorschlag: die Karten, die die meisten Listen spielen, in ihrer üblichen
 * Kopienzahl, bis 40 – plus die häufigsten Schlachtfelder, Runen im Durchschnitts-
 * verhältnis und ein Side Deck aus den häufigsten Sideboard-Karten.
 */
function consensusDeck(legend, v) {
  const main = [], used = new Map();
  let total = 0;
  const champName = championOf(legend, state.db.cards);
  const isChamp = c => c.type === 'unit' && c.name === champName && c.subtitle;
  const add = (card, n) => { n = Math.min(n, 3 - (used.get(key(card)) ?? 0), 40 - total); if (n <= 0) return;
    const hit = main.find(m => key(m.card) === key(card)); if (hit) hit.count += n; else main.push({ card, count: n });
    used.set(key(card), (used.get(key(card)) ?? 0) + n); total += n; };
  const champ = v.main.find(e => isChamp(e.card) && !isBanned(e.card));
  if (champ) add(champ.card, 1);
  for (const e of v.main) if (!isBanned(e.card) && total < 40) add(e.card, Math.max(1, Math.round(e.avg)) - (e === champ ? 1 : 0));
  const battlefields = v.bfs.filter(b => !isBanned(b.card)).slice(0, 3).map(b => b.card);
  const sum = v.runeTotals.reduce((s, r) => s + r.n, 0);
  let runes = v.runeTotals.map(r => ({ card: r.card, count: Math.round(12 * r.n / Math.max(sum, 1)) })).filter(r => r.count > 0);
  const rs = runes.reduce((s, r) => s + r.count, 0);
  if (runes.length && rs !== 12) runes[0].count += 12 - rs;
  const side = []; let sideN = 0;
  for (const e of v.side) {
    if (isBanned(e.card) || sideN >= RULES.SIDE) continue;
    const n = Math.min(Math.max(1, Math.round(e.avg)), 3 - (used.get(key(e.card)) ?? 0), RULES.SIDE - sideN);
    if (n > 0) { side.push({ card: e.card, count: n }); sideN += n; used.set(key(e.card), (used.get(key(e.card)) ?? 0) + n); }
  }
  const name = `Vorschlag: ${champName ?? ''} – ${legend.name} (Konsens aus ${v.base.length} Listen)`.replace(': –', ':');
  const d = evaluateList(state.inv, legend, { name, main, battlefields, runes, side }, state.db.cards, state.community, metaDecks());
  d.listDeck = { id: 'cons:' + key(legend), name, missing: d.imported.missing, kind: 'Vorschlag', banned: [],
    info: `Konsens aus ${v.base.length} Listen (${ERA_LABEL[v.base[0]?.listDeck.era] ?? ''})`, era: 'Vorschlag' };
  delete d.imported;
  return d;
}

/** Unterschied einer Variante zum Vorschlag: „+2 X · −1 Y“ (die größten Abweichungen). */
function diffToConsensus(d, cons) {
  if (!cons) return '';
  const a = new Map(cons.main.map(m => [key(m.card), m])), b = new Map(d.main.map(m => [key(m.card), m]));
  const out = [];
  for (const [k, m] of b) { const n = m.count - (a.get(k)?.count ?? 0); if (n > 0) out.push([n, `+${n} ${cname(m.card)}`]); }
  for (const [k, m] of a) { const n = m.count - (b.get(k)?.count ?? 0); if (n > 0) out.push([n, `−${n} ${cname(m.card)}`]); }
  return out.sort((x, y) => y[0] - x[0]).slice(0, 5).map(x => x[1]).join(' · ') || 'wie der Vorschlag';
}

function viewFavs() {
  const f = favs();
  const all = [...new Set(builtinMeta().map(m => m.legendKey))].map(k => state.db.byName.get(k)).filter(Boolean);
  const tier = L => state.meta?.tiers?.legends?.[L.fullName ?? L.name] ?? 9;
  const label = L => `${championOf(L, state.db.cards) ?? ''} – ${L.name}`.replace(/^ – /, '');
  const picker = all.filter(L => !f.includes(key(L))).sort((a, b) => tier(a) - tier(b) || label(a).localeCompare(label(b)));
  const quick = picker.filter(L => tier(L) === 1);
  const add = `<div class="row" style="gap:6px;margin:8px 0 14px">
      <select id="favPick" style="flex:1;min-width:0">${picker.map(L => `<option value="${esc(key(L))}">${esc(label(L))}${tier(L) < 9 ? ` · Tier ${tier(L)}` : ''}${state.inv.owned.has(key(L)) ? ' · hast du' : ''}</option>`).join('')}</select>
      <button class="btn sm primary" id="favAdd">☆ Hinzufügen</button></div>`;
  const head = `${deckModeBar()}<h2>⭐ Favoriten</h2>
    <p class="sub">Deine Lieblings-Legenden mit allen Varianten aus Turnieren und Community, was alle Listen gemeinsam spielen
      (Kern) und worin sie sich unterscheiden (Flex) – und ein <b>Vorschlag</b>, der die häufigsten Karten zu einer Liste zusammenführt.</p>`;
  if (!f.length) return `${head}<div class="empty">Noch keine Favoriten. Wähle eine Legende – oder tippe in einem Deck auf „☆ Als Favorit“.</div>
    ${add}${quick.length ? `<p class="sub" style="margin:0 0 6px">Aktuell Tier 1:</p><div class="row" style="gap:6px;flex-wrap:wrap">${quick.map(L =>
      `<button class="btn sm" data-fav="${esc(key(L))}">☆ ${esc(label(L))}</button>`).join('')}</div>` : ''}`;
  return `${head}${add}<div class="decklist">${f.map(k => favCard(k)).join('')}</div>`;
}

function favCard(k) {
  const v = variantsOf(k);
  if (!v) return '';
  const L = v.legend, open = state.favOpen === k;
  const champ = championOf(L, state.db.cards);
  const t = state.meta?.tiers?.legends?.[L.fullName ?? L.name];
  const owned = state.inv.owned.has(k);
  const post = v.lists.filter(d => d.listDeck.era === 'Post-Bann').length;
  const headHtml = `<div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><div class="t">${esc(champ ? `${champ} – ${L.name}` : L.name)}</div>
        <div class="m">${dots((L.domains ?? []).filter(x => x !== 'colorless'))} ${v.lists.length} Varianten${post ? ` · ${post} nach dem Bann` : ''}</div></div>
      <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">
        ${t ? `<span class="badge tier t${t}">Tier ${t}</span>` : ''}
        ${owned ? '' : '<span class="badge bad">Legende fehlt dir</span>'}
      </div></div>`;
  const dv = domVars((L.domains ?? []));
  if (!open) return `<div class="deckcard dk" style="cursor:default;${dv}">${headHtml}
    <div class="row" style="gap:6px;margin-top:10px"><button class="btn sm primary" data-favopen="${esc(k)}">Varianten ansehen</button>
      <button class="btn sm" data-fav="${esc(k)}">Entfernen</button></div></div>`;
  const C = v.consensus;
  const mark = e => { const own = ownedQty(key(e.card)); const need = Math.max(1, Math.round(e.avg));
    return own >= need ? '' : ` <small class="warn">du hast ${own}</small>`; };
  const statRow = e => `<div class="line"${cv(e.card)}><span class="c">${String(Math.round(e.avg * 10) / 10).replace('.', ',')}×</span>
    <span class="n">${esc(cname(e.card))}${isBanned(e.card) ? ' <small class="warn">⛔ gebannt</small>' : mark(e)}</span>
    <span class="e">in ${pct(e.share, 1)}%</span></div>`;
  const core = v.main.filter(e => e.share >= 0.75), flex = v.main.filter(e => e.share < 0.75 && e.share >= 0.25);
  const rare = v.main.filter(e => e.share < 0.25);
  const sideCore = v.side.filter(e => e.share >= 0.4);
  const varRow = d => `<button class="deckcard dk" data-openlist="${esc(d.listDeck.id)}" style="margin:0;${domVars(d.identity)}">
      <div class="row" style="justify-content:space-between;align-items:flex-start">
        <div><div class="t" style="font-size:15px">${d.listDeck.kind === 'Turnierliste' ? `${d.listDeck.placement < 99 ? d.listDeck.placement + '. ' : ''}${esc(d.listDeck.event)}` : esc(d.listDeck.kind)}</div>
          <div class="m">${esc([d.listDeck.player, d.listDeck.date].filter(Boolean).join(' · '))}</div>
          ${C ? `<div class="m" style="margin-top:4px"><small>${esc(diffToConsensus(d, C))}</small></div>` : ''}</div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">
          <span class="badge${d.listDeck.era === 'Post-Bann' ? ' ok' : ''}">${esc(ERA_LABEL[d.listDeck.era] ?? d.listDeck.era)}</span>
          <span class="badge ${d.metaRef.owned >= 0.9 ? 'ok' : d.metaRef.owned >= 0.6 ? 'warn' : 'bad'}">du besitzt ${pct(d.metaRef.owned, 1)}%</span>
          ${d.side?.length ? `<span class="badge">Side ${d.side.reduce((s, m) => s + m.count, 0)}</span>` : ''}
          ${d.listDeck.banned.length ? `<span class="badge bad">⛔ ${d.listDeck.banned.length} gebannt</span>` : ''}
        </div></div></button>`;
  const groups = ['Post-Bann', 'Community', 'Radiance', 'Vendetta'].map(e => [e, v.lists.filter(d => d.listDeck.era === e)]).filter(([, xs]) => xs.length);
  return `<div class="deckcard dk" style="cursor:default;${dv}">${headHtml}
    <div class="row" style="gap:6px;margin:10px 0"><button class="btn sm" data-favopen="${esc(k)}">Zuklappen</button>
      <button class="btn sm" data-fav="${esc(k)}">Entfernen</button></div>
    ${C ? `<button class="deckcard dk best" data-openlist="${esc(C.listDeck.id)}" style="margin:0 0 10px;${domVars(C.identity)}">
        <div class="row" style="justify-content:space-between;align-items:flex-start">
          <div><div class="t" style="font-size:15px">💡 Vorschlag: Konsens-Liste</div>
            <div class="m">Die häufigsten Karten aus ${v.base.length} Listen (${esc(ERA_LABEL[v.base[0].listDeck.era] ?? '')}), 40 Karten${C.side?.length ? ` + Side Deck ${C.side.reduce((s, m) => s + m.count, 0)}` : ''}.
              Antippen: Liste, Nachbau mit deiner Sammlung, Kopieren, anpinnen.</div></div>
          <span class="badge ${C.metaRef.owned >= 0.9 ? 'ok' : C.metaRef.owned >= 0.6 ? 'warn' : 'bad'}">du besitzt ${pct(C.metaRef.owned, 1)}%</span>
        </div></button>` : ''}
    ${fold(`Kern · ${core.length} Karten, die fast alle Listen spielen`, `<div class="lines">${core.map(statRow).join('')}</div>`, true)}
    ${fold(`Flex · ${flex.length} Karten, bei denen sich die Varianten unterscheiden`, `<div class="lines">${flex.map(statRow).join('')}</div>`)}
    ${rare.length ? fold(`Einzelne Ideen · ${rare.length} Karten in wenigen Listen`, `<div class="lines">${rare.map(statRow).join('')}</div>`) : ''}
    ${sideCore.length ? fold(`Side Deck · häufig im Sideboard`, `<div class="lines">${sideCore.map(statRow).join('')}</div>`) : ''}
    <p class="sub" style="margin:6px 0">Kern, Flex und Vorschlag beruhen auf ${v.base.length} Listen (${esc(ERA_LABEL[v.base[0]?.listDeck.era] ?? '')}). „in 75%“ = so viele der Listen spielen die Karte, Zahl vorn = übliche Kopien.</p>
    ${groups.map(([e, xs]) => fold(`${esc(ERA_LABEL[e])} · ${xs.length} ${xs.length === 1 ? 'Liste' : 'Listen'}`,
      `<div class="decklist" style="gap:8px">${xs.map(varRow).join('')}</div>`, e === groups[0][0])).join('')}
  </div>`;
}

/** Turnier-Reiter: Top-Decks eines Turniers nach Platz, jedes zum Öffnen wie ein Deck. */
function viewEvents() {
  const all = eventDecks();
  const newest = g => all.filter(d => d.listDeck.group === g).reduce((m, d) => (d.listDeck.date > m ? d.listDeck.date : m), '');
  const groups = [...new Set(all.map(d => d.listDeck.group))].sort((a, b) => newest(b).localeCompare(newest(a)));
  if (!groups.length) return `${deckModeBar()}<div class="empty">Noch keine Turnierlisten.</div>`;
  const g = groups.includes(state.eventGroup) ? state.eventGroup : groups[0];
  const ds = all.filter(d => d.listDeck.group === g).sort((a, b) => a.listDeck.placement - b.listDeck.placement);
  const players = Math.max(...ds.map(d => d.listDeck.players));
  const count = {};
  for (const d of ds) count[d.champion ?? d.legend.name] = (count[d.champion ?? d.legend.name] ?? 0) + 1;
  return `${deckModeBar()}
    <div class="seg scroll" style="margin-bottom:12px">${groups.map(x =>
      `<button class="btn sm ${x === g ? 'primary' : ''}" data-eventgroup="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <h2>${esc(g)}</h2>
    <p class="sub">${players ? `${players} Spieler · ` : ''}${new Date(newest(g)).toLocaleDateString('de-DE')} ·
      ${Object.entries(count).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)} ${n}×`).join(', ')}.
      Tippe ein Deck an: Liste, was dir fehlt, Nachbau mit deinen Karten und Kopieren für TCG Arena.</p>
    ${ds.some(d => d.listDeck.banned.length) ? `<div class="notice" style="margin-bottom:12px"><b>⛔ Bannliste ab ${banDate()}:</b>
      ${ds.filter(d => d.listDeck.banned.length).length} von ${ds.length} Listen enthalten Karten, die inzwischen gebannt sind.
      Die Listen zeigen, was damals gespielt wurde; der Nachbau ersetzt die gebannten Karten.</div>` : ''}
    <div class="decklist">${ds.map(d => `
      <button class="deckcard dk" data-openlist="${esc(d.listDeck.id)}" style="${domVars(d.identity)}">
        <div class="row" style="justify-content:space-between;align-items:flex-start">
          <div><div class="t">${d.listDeck.placement}. ${esc(d.champion ?? d.legend.name)}</div>
            <div class="m">${esc(d.legend.name)} · ${esc(d.listDeck.player)}<br>${dots(d.identity)} ${d.identity.join(' + ')}</div></div>
          <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">
            ${tierBadge(d)}
            <span class="badge ${d.metaRef.owned >= 0.9 ? 'ok' : d.metaRef.owned >= 0.6 ? 'warn' : 'bad'}">du besitzt ${pct(d.metaRef.owned, 1)}%</span>
            ${d.listDeck.legendOwned ? '' : '<span class="badge bad">Legende fehlt dir</span>'}
            ${d.listDeck.banned.length ? `<span class="badge bad" title="${esc(d.listDeck.banned.join(', '))}">⛔ ${d.listDeck.banned.length} gebannt</span>` : ''}
          </div>
        </div>
      </button>`).join('')}</div>`;
}

function viewDecks() {
  const list = decks();
  const openL = state.openList && listById(state.openList);
  if (openL) return viewDeckDetail(openL);
  if (state.deckMode === 'events') return viewEvents();
  if (state.deckMode === 'favs') return viewFavs();
  if (state.deckIdx != null && list[state.deckIdx]) return viewDeckDetail(list[state.deckIdx]);
  if (!list.length) return `<h2>Decks</h2><div class="empty">Keine Legende in der Sammlung – ohne Legende lässt sich kein Deck bauen.</div>`;

  const v = deckView();
  // Indizes beziehen sich immer auf die ungefilterte Liste – die Detailansicht greift darüber zu.
  const best = list.findIndex(d => d.complete);
  const shown = list.map((d, i) => ({ d, i }))
    .filter(x => (DECK_FILTER_FN[v.filter] ?? DECK_FILTER_FN.alle)(x.d))
    // Angepinnte Decks („Spiele ich“, „Baue ich“) stehen immer oben.
    .sort((x, y) => (pinRank(x.d) - pinRank(y.d)) || (y.d.complete - x.d.complete) || (DECK_SORT_FN[v.sort] ?? DECK_SORT_FN.bewertung)(x.d, y.d));
  const opts = (items, cur) => items.map(([k, l]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${l}</option>`).join('');

  return `
    ${deckModeBar()}
    <h2>Deine besten Decks</h2>
    <p class="sub">Nur aus Karten, die du besitzt – nach Turnierlisten als Vorbild gebaut.</p>
    <div class="card filters" style="margin-bottom:14px;padding:12px">
      <div class="row">
        <select id="deckFilter" aria-label="Filter">${opts(DECK_FILTERS, v.filter)}</select>
        <select id="deckSort" aria-label="Sortieren">${opts(DECK_SORTS, v.sort)}</select>
      </div>
      <label style="display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:13px;color:var(--dim)">
        <input type="checkbox" id="deckBeginner" style="width:auto;flex:none;margin-top:2px" ${v.beginner ? 'checked' : ''}>
        Ich bin Einsteiger – leichte Decks bei „Bewertung" etwas weiter nach vorn
      </label>
      <details style="margin-top:10px"><summary class="sub" style="cursor:pointer;margin:0;font-size:12px">Wie bewertet die App? (antippen)</summary>
      <p class="sub" style="margin:6px 0 0;font-size:12px"><b>Bewertung</b> = Stärke der Karten im Zusammenspiel (Motor der Legende,
        erfüllte Bedingungen, Kurve) + Bonus für den umgesetzten Teil der Turnierliste. <b>Schwierigkeit</b> = wie viel das
        Deck vom Spieler verlangt (Timing, Bedingungen, Legenden-Motor) – sie fließt nicht in die Bewertung ein. <b>Turnierliste %</b> = wie viel
        der Profi-Liste dein Deck enthält. <b>Besitz %</b> = wie viel der Profi-Liste du überhaupt hast. <b>Community %</b> = wie typisch deine Karten für die
        beliebtesten Community-Decks dieser Legende sind (Piltover Archive; 100 % = jede Karte steckt in allen diesen Decks).
        Regeln: 40 Karten, 12 Runen, 3 Schlachtfelder, max. 3 Kopien ([Unique] 1), Champion Pflicht, max. 3 Signature,
        Bannliste Stand ${new Date(BANNED_AS_OF).toLocaleDateString('de-DE')}.</p></details>
    </div>
    ${state.importSkipped?.length ? `<div class="notice" style="margin-bottom:12px"><b>${state.importSkipped.length} eigene Liste(n) nicht in der Deckliste:</b>
      ${state.importSkipped.map(x => `„${esc(x.m.name)}“ (${esc(x.why)})`).join(', ')}. Im Tab „Meta-Decks“ die Legende auswählen, dann erscheint sie hier.</div>` : ''}
    <p class="sub" style="margin-bottom:10px">${shown.length} von ${list.length} Decks</p>
    <div class="decklist">${shown.map(({ d, i }) => `
      <button class="deckcard dk${i === best ? ' best' : ''}" data-deck="${i}" style="${domVars(d.identity)}">
        ${i === best ? '<div class="ribbon">★ Dein stärkstes Deck</div>' : ''}
        <div class="row" style="justify-content:space-between;align-items:flex-start">
          <div><div class="t">${esc(d.imported ? d.imported.name : (d.champion ?? d.legend.name))}</div>
            <div class="m">${d.imported ? esc(deckTitle(d)) + ' · ' : d.champion ? esc(d.legend.name) + ' · ' : ''}${dots(d.identity)}</div></div>
          <div class="score" title="Bewertung"><b>${num(d.rating)}</b><small>Bewertung</small></div>
        </div>
        <div class="badges">
          ${pinBadge(d)}
          ${tierBadge(d)}
          ${d.imported ? '<span class="badge imp">importiert</span>' : ''}
          <span class="badge ${d.complete ? 'ok' : 'warn'}">${d.complete ? 'komplett' : d.imported ? `fehlen ${d.imported.missing}` : 'unvollständig'}</span>
          ${diffBadge(d)}
        </div>
        <div class="bar-row">
          <div class="bar-track"><div class="bar-fill ${d.metaRef ? (d.metaRef.coverage >= 0.75 ? '' : 'warn') : 'bad'}" style="width:${d.metaRef ? pct(d.metaRef.coverage, 1) : 100}%"></div></div>
          <span>${d.metaRef ? `${pct(d.metaRef.coverage, 1)}% ${d.metaRef.imported ? 'im Besitz' : d.metaRef.community ? 'der Community-Liste' : 'der Turnierliste'}` : 'ohne Vorbild-Liste'}</span>
        </div>
        <div class="m" style="margin-top:6px">Stärke ${num(d.score)}${d.metaRef && !d.imported ? ` · Besitz ${pct(d.metaRef.owned, 1)}%` : ''}${comFit(d) != null ? ` · Community ${pct(comFit(d), 1)}%` : ''} · Ø ${d.avgEnergy} Energie</div>
      </button>`).join('') || '<div class="empty">Kein Deck passt zu diesem Filter.</div>'}</div>`;
}

function viewDeckDetail(d) {
  const maxCurve = Math.max(...Object.values(d.curve), 1);
  const curve = [1, 2, 3, 4, 5, 6].map(b =>
    `<div style="height:${(d.curve[b] ?? 0) / maxCurve * 100}%"><span>${d.curve[b] ?? 0}</span><i>${b === 6 ? '6+' : b}</i></div>`).join('');

  const L = d.imported ?? d.listDeck;   // Deck aus einer Liste (hochgeladen oder Turnier/Community)
  // Automatisch gebautes Deck mit Vorbild-Liste: umschaltbar auf die Liste selbst oder ihren Nachbau
  const M = L ? null : modelListOf(d);
  const tab = M ? (state.deckTab ?? 'auto') : 'auto';
  if (tab !== 'auto') return `
    <div class="row" style="margin-bottom:14px"><button class="btn sm" id="backDecks">← Alle Decks</button></div>
    <h2>${esc(deckTitle(d))}</h2>
    ${deckTabs(d, M, tab)}
    ${tab === 'ideal' ? idealBlock(M) : `${buildBlock(M)}
      <div class="row" style="gap:6px">${M.listDeck ? `<button class="btn sm" data-pinlist="${esc(M.listDeck.id)}" data-status="baue">🔧 Baue ich (diese Fassung)</button>
        <button class="btn sm" data-pinlist="${esc(M.listDeck.id)}" data-status="spiele">📌 Spiele ich (diese Fassung)</button>`
        : `<button class="btn sm" data-pinimp="${esc(M.imported.id)}" data-status="baue">🔧 Baue ich (diese Fassung)</button>`}</div>`}`;
  return `
    <div class="row" style="margin-bottom:14px;gap:6px">${d.listDeck ? `<button class="btn sm" id="backMeta">${state.view !== 'decks' ? '← Meta-Decks' : state.deckMode === 'favs' ? '← Favoriten' : '← Turnier'}</button>`
      : '<button class="btn sm" id="backDecks">← Alle Decks</button>'}
      ${favButton(key(d.legend))}</div>
    <h2>${esc(d.listDeck?.group ? `${d.listDeck.placement}. ${deckTitle(d)}` : L ? L.name : deckTitle(d))} <span class="badge ${d.complete ? 'ok' : 'warn'}">${d.complete ? 'komplett spielbar' : L ? `dir fehlen ${L.missing} Karten` : 'unvollständig'}</span></h2>
    ${d.imported ? `<div class="row" style="margin:-4px 0 10px;gap:8px"><span class="badge imp">importiert</span>
      <button class="btn sm" data-renmeta="${esc(d.imported.id)}">✏️ Namen ändern</button>
      <span class="sub" style="margin:0">${esc(deckTitle(d))}</span></div>`
      : d.listDeck ? `<div class="row" style="margin:-4px 0 10px;gap:8px"><span class="badge">${esc(d.listDeck.kind)}</span>
      <span class="sub" style="margin:0">${d.listDeck.group ? `${esc(d.listDeck.group)} · ${esc(d.listDeck.player)}` : `${esc(deckTitle(d))} · ${esc(d.listDeck.info)}`}</span></div>` : ''}
    <div class="chips" style="margin:8px 0 6px">
      <span class="chip">${dots(d.identity)} ${d.identity.join(' + ')}</span>
      <span class="chip acc"><b>${num(d.rating)}</b> Bewertung</span>
      <span class="chip"><b>${num(d.score)}</b> Stärke</span>
      <span class="chip">Ø <b>${d.avgEnergy}</b> Energie</span>
      ${d.metaRef ? `<span class="chip ${(L ? d.metaRef.owned : d.metaRef.coverage) >= 0.9 ? 'ok' : (L ? d.metaRef.owned : d.metaRef.coverage) >= 0.6 ? 'warn' : 'bad'}"><b>${pct(L ? d.metaRef.owned : d.metaRef.coverage, 1)}%</b> ${L ? 'besitzt du' : 'der Turnierliste'}</span>` : ''}
      ${tierOf(d) ? `<span class="chip acc" title="${esc(state.meta.tiers.source)}, Stand ${new Date(state.meta.tiers.date).toLocaleDateString('de-DE')}"><b>Tier ${tierOf(d)}</b>${tiersPreBan() ? ' (vor dem Bann)' : ''}</span>` : ''}
    </div>
    <p class="sub" style="margin-bottom:12px">${d.imported ? 'Deine hochgeladene Liste, unverändert' : d.listDeck ? 'Die Liste, unverändert' : 'Nur Karten aus deinem Bestand'}${tierOf(d) ? ` · Tier laut ${esc(state.meta.tiers.source)}` : ''}
      ${d.complete || L ? '' : ` · es fehlen ${d.missingSlots.main} Hauptdeck-, ${d.missingSlots.runes} Runen- und ${d.missingSlots.battlefields} Schlachtfeldkarten`}
      ${L && d.counts.main !== 40 ? ` · <b>die Liste hat ${d.counts.main} statt 40 Hauptdeck-Karten</b>` : ''}
      ${d.hasChampion ? '' : L ? ` · <b>keine Champion-Einheit von ${esc(d.champion)} in der Liste</b> (Pflicht)` : ` · <b>keine Champion-Einheit von ${esc(d.champion)} im Bestand</b> (Pflicht)`}</p>
      ${d.listDeck?.banned?.length ? `<div class="notice" style="margin:8px 0"><b>⛔ Ab ${banDate()} gebannt:</b> ${esc(d.listDeck.banned.join(', '))}.
        Für Turniere ab dann musst du sie ersetzen – „Mit deiner Sammlung nachbauen“ und „Baue ich“ tauschen sie schon aus.</div>` : ''}

    ${M ? deckTabs(d, M, tab) : ''}
    ${pinButtons(d)}
    ${L ? buildBlock(d) : ''}
    ${d.metaRef && !L && d.metaRef.owned < 0.7 ? `<div class="notice" style="margin-bottom:16px"><b>Nur ${pct(d.metaRef.owned, 1)}% der
      Turnierliste im Besitz.</b> Das Deck folgt der Liste, so weit deine Karten reichen, und ersetzt den Rest durch Karten mit
      ähnlicher Rolle. Gegen echte Turnierdecks fehlt ihm aber die Kernausstattung – wichtigste fehlende Karten:
      ${d.metaRef.missing.slice(0, 5).map(x => `${x.missing}× ${esc(cname(x.card))}`).join(', ')}. Vollständig unter „Weg zur Turnierliste".</div>` : ''}
    ${d.metaRef || L ? '' : `<div class="notice" style="margin-bottom:16px"><b>Ohne Turnierliste gebaut.</b> Für diese Legende liegt keine
      Profi-Liste vor – das Deck folgt nur den Kartentexten (Regeln, Motor, Bedingungen). Spielbar, aber nicht turniererprobt.
      Mit einer eingefügten Turnierliste (Tab „Meta-Decks“) wählt die App aus deinen Karten gezielter aus.</div>`}
    ${fold(`Schwierigkeit · ${esc(d.difficulty.label)}`, difficultyBlock(d))}
    ${fold('So spielst du das Deck', guideBlock(d))}
    ${fold('Schlüsselwörter im Deck', deckKeywords(d))}

    <div class="cols">
      <div>
        <h3>${L ? 'Die Liste' : 'Hauptdeck'} · ${d.counts.main}/40</h3>
        ${groupByDomain(d).map(g => `<h4 class="domhead">${g.domains.map(x => `<span class="dom ${x}"></span>`).join('')} ${esc(g.label)} · ${g.count}</h4>
        <div class="lines">${g.cards.map(m => lineRow(m.count, m.card, null, (m.why ?? []).filter(w => w.ok === false).map(w => w.text), m.missing ?? 0)).join('')}</div>`).join('')}
        <h3>Energiekurve</h3>
        <div class="curve">${curve}</div>
      </div>
      <div>
        ${legendChampion(d.legend, d.main)}
        <h3>Runen · ${d.counts.runes}/12</h3>
        ${d.runes[0]?.auto ? '<p class="sub" style="margin:0 0 6px">Nicht in der Liste – aus deinem Bestand ergänzt.</p>' : ''}
        <div class="lines">${d.runes.map(m => lineRow(m.count, m.card, null, [], m.count - (m.have ?? m.count))).join('')}</div>
        <h3>Schlachtfelder · ${d.counts.battlefields}/3</h3>
        ${d.battlefields[0]?.auto ? '<p class="sub" style="margin:0 0 6px">Nicht in der Liste – aus deinem Bestand ergänzt.</p>' : ''}
        <div class="lines">${d.battlefields.map(m => lineRow(1, m.card, null, [], 1 - (m.have ?? 1))).join('')}</div>
        ${sideBlock(d)}
        ${d.metaRef && !L ? fold(`Was dir zur Vorbild-Liste fehlt · ${d.metaRef.missing.reduce((s, x) => s + x.missing, 0)} Karten`, pathBlock(d)) : pathBlock(d)}
        <div class="row" style="margin-top:14px">
          <button class="btn primary" id="copyArena">Für TCG Arena kopieren</button>
          <button class="btn" id="copyDeck">Deckliste kopieren (mit Set-Nummern)</button>
        </div>
      </div>
    </div>`;
}

/** Schwierigkeit mit Begründung und Hinweis für Einsteiger. */
function difficultyBlock(d) {
  const x = d.difficulty;
  const hint = [
    'Gut zum Lernen: Die Karten tun, was draufsteht, und verlangen wenig Timing.',
    'Braucht etwas Übung: Einige Karten wollen im richtigen Moment gespielt werden.',
    'Anspruchsvoll: Viele Entscheidungen pro Zug. Spiel es ein paar Mal locker, bevor du damit ins Turnier gehst – und lies vorher die Schlüsselwörter unten.',
  ][x.level];
  return `<div class="card" style="margin-bottom:16px">
    <div class="row" style="gap:10px"><h3 style="margin:0">Schwierigkeit</h3>${diffBadge(d)}
      <span class="sub" style="margin:0">${num(x.score)} von 10</span></div>
    <p style="margin:10px 0 6px">${esc(hint)}</p>
    <p class="sub" style="margin:0">Grund: ${esc(x.reasons.join(' · '))}${x.community ? ` · ${esc(x.community)}` : ''}</p>
  </div>`;
}

/** Schlüsselwörter, die in diesem Deck vorkommen – zum schnellen Nachlesen am Tisch. */
function deckKeywords(d) {
  const kws = keywordsIn([d.legend, ...d.main.map(m => m.card)]);
  if (!kws.length) return '';
  return `<details class="card" style="margin-bottom:24px">
    <summary><h3 style="display:inline">Schlüsselwörter in diesem Deck (${kws.length})</h3></summary>
    <div class="lines" style="margin-top:12px">${kws.map(kwRow).join('')}</div>
    <p class="sub" style="margin:10px 0 0">Zugablauf, Symbole und Kampfregeln: Tab „Regeln".</p>
  </details>`;
}

/**
 * Ausbauziel: Was fehlt dir zur Turnierliste dieser Legende? Das Deck oben
 * ist davon unabhängig – es ist schon jetzt komplett aus deinem Bestand.
 */
function communityNote(d) {
  const c = state.community?.legends?.[d.legend.fullName ?? d.legend.name];
  return c ? `<p class="sub" style="margin:10px 0 0;font-size:12px">Ersatzvorschläge auf Basis von ${c.decks} beliebten
    Community-Decks dieser Legende${c.fresh ? ` (${c.fresh} davon seit Radiance)` : ''} (Piltover Archive, Stand ${new Date(state.community.updated).toLocaleDateString('de-DE')})
    und der Rolle der Karte.</p>` : '';
}

/** Ersatzvorschläge unter einer fehlenden Karte: eigene Karten mit Begründung. */
/** Wie viele Kopien eines Ersatzes du noch frei hast (nicht schon im Deck). */
const freeText = s => `${s.free}× frei${s.inDeck ? `, ${s.inDeck}× schon im Deck` : ''}`;
const suggestLine = x => (x.suggest?.length
  ? `<br><small class="suggest">Ersatz aus deiner Sammlung: ${x.suggest.map(s =>
      `<span${cv(s.card)}><b>${esc(cname(s.card))}</b> (${freeText(s)} · ${esc(s.why.join(', '))})</span>`).join(' oder ')}</small>`
  : '');

function pathBlock(d) {
  const m = d.metaRef;
  if (!m) return '';
  return `<div class="wishbox">
    <h3 class="wishhead">${m.imported ? 'Fehlende Karten · Ersatz aus deiner Sammlung' : m.community ? 'Weg zur Community-Liste' : 'Weg zur Turnierliste'}</h3>
    <p class="sub" style="margin:0 0 10px">${m.imported
      ? `Du besitzt ${pct(m.owned, 1)}% der Hauptdeck-Karten${m.missing.length ? `, es fehlen ${m.missing.reduce((s, x) => s + x.missing, 0)}. Bis du sie hast, kannst du die vorgeschlagenen Karten aus deiner Sammlung spielen` : ''}.`
      : `Ausbauziel, kein Muss: Dein Deck oben ist schon spielbar. Vorbild ist
      <b>${esc(m.name)}</b> – davon besitzt du ${pct(m.owned, 1)}%${m.missing.length ? `, es fehlen ${m.missing.reduce((s, x) => s + x.missing, 0)} Karten` : ''}.`}</p>
    <div class="lines">${m.missing.map(x => `<div class="line missing"${cv(x.card)}><span class="c">${x.banned ? `⛔ ${x.missing}×` : `fehlt ${x.missing}×`}</span>
      <span class="n">${esc(cname(x.card))}${suggestLine(x)}</span><span class="e">${ident(x.card)} · ${x.banned ? `gebannt ab ${banDate()}` : `du hast ${x.have}`}</span></div>`).join('')
      || '<div class="line">Du besitzt alle Karten dieser Liste.</div>'}</div>
    ${communityNote(d)}
  </div>`;
}

/** Die Vorbild-Liste eines automatisch gebauten Decks als Listen-Deck (Turnier/Community oder hochgeladen). */
function modelListOf(d) {
  const name = d.metaRef?.name;
  if (!name) return null;
  return listDecks().find(x => x.listDeck.name === name && key(x.legend) === key(d.legend))
    ?? importedDecks().find(x => x.imported.name === name && key(x.legend) === key(d.legend)) ?? null;
}

/** Umschalter: dein frei gebautes Deck – die Vorbild-Liste – die Vorbild-Liste mit deinem Ersatz. */
function deckTabs(d, M, tab) {
  const btn = (k, label) => `<button class="btn sm ${tab === k ? 'primary' : ''}" data-decktab="${k}">${label}</button>`;
  const kind = M.listDeck?.kind ?? 'hochgeladene Liste';
  return `<div class="card" style="margin-bottom:14px;padding:10px">
    <div class="row" style="gap:6px">${btn('auto', 'Dein Deck')}${btn('ideal', `Vorbild-Liste (ideal)`)}${btn('subst', 'Vorbild mit deinem Ersatz')}</div>
    <p class="sub" style="margin:8px 0 0;font-size:12px">Vorbild: <b>${esc((M.listDeck ?? M.imported).name)}</b> (${esc(kind)}) – davon besitzt du
      ${pct(M.metaRef.owned, 1)}%. „Dein Deck“ ist frei aus deiner Sammlung gebaut, „Vorbild mit deinem Ersatz“ bleibt so nah wie
      möglich an der Liste.</p></div>`;
}

/** Die Vorbild-Liste unverändert – fehlende Karten markiert, kopierbar (z. B. für Rift Atlas oder TCG Arena). */
function idealBlock(M) {
  const miss = M.metaRef.missing.reduce((s, x) => s + x.missing, 0);
  return `<div class="wishbox" style="margin-bottom:16px">
    <h3 class="wishhead">Vorbild-Liste, unverändert · ${M.counts.main}/40</h3>
    <p class="sub" style="margin:0 0 10px">${miss ? `Rot: Dir fehlen ${miss} Karten – darunter steht, womit du sie ersetzen kannst.` : 'Du besitzt alle Karten dieser Liste.'}
      Runen und Schlachtfelder stehen nicht in der Liste und sind aus deinem Bestand ergänzt.</p>
    ${legendChampion(M.legend, M.main)}
    ${groupByDomain(M).map(g => `<h4 class="domhead">${g.domains.map(x => `<span class="dom ${x}"></span>`).join('')} ${esc(g.label)} · ${g.count}</h4>
      <div class="lines">${g.cards.map(m => {
        const mi = M.metaRef.missing.find(x => key(x.card) === key(m.card));
        return `<div class="line${m.missing ? ' missing' : ''}"${cv(m.card)}><span class="c">${m.count}×</span><span class="n">${esc(cname(m.card))}${m.missing ? ` <small class="warn">fehlt ${m.missing}×</small>` : ''}${mi ? suggestLine(mi) : ''}</span><span class="e">${ident(m.card)}</span></div>`;
      }).join('')}</div>`).join('')}
    <p class="sub" style="margin:8px 0 0">Runen: ${M.runes.map(r => `${r.count}× ${esc(r.card.name)}`).join(', ') || '–'} ·
      Schlachtfelder: ${M.battlefields.map(x => esc(x.card.name)).join(', ') || '–'}</p>
    <div class="row" style="margin-top:12px">
      <button class="btn primary" data-copyideal="arena" data-src="${esc(deckId(M))}">Vorbild-Liste kopieren (TCG Arena / Rift Atlas)</button>
      <button class="btn" data-copyideal="text" data-src="${esc(deckId(M))}">Mit Set-Nummern kopieren</button>
    </div>
  </div>`;
}

/**
 * Die Liste mit deiner Sammlung nachgebaut: fehlende Karten durch Ersatz aus
 * deinem Bestand ersetzt, Lücken aus deinem besten Deck dieser Legende gefüllt.
 * Kopierbar für TCG Arena oder als Text.
 */
function buildBlock(d) {
  const b = buildOf(d);
  const nRep = b.replaced.reduce((s, x) => s + x.n, 0), nFill = b.filled.reduce((s, x) => s + x.n, 0), nOpen = b.open.reduce((s, x) => s + x.n, 0);
  const row = m => `<div class="line"${cv(m.card)}><span class="c">${m.count}×</span><span class="n">${esc(cname(m.card))}
    ${m.notes.map(n => `<br><small class="suggest">↺ ${esc(n)}</small>`).join('')}</span><span class="e">${ident(m.card)}</span></div>`;
  return `<details class="fold">
    <summary>🔧 Mit deiner Sammlung nachbauen · ${nRep + nFill ? `${nRep + nFill} Karten ersetzt` : 'alle Karten vorhanden'}${b.complete ? ' · spielbar' : ''}</summary><div class="fold-body">
    <p class="sub" style="margin:8px 0 10px">${nRep || nFill ? `${nRep} fehlende Karten durch passende aus deiner Sammlung ersetzt${nFill ? `, ${nFill} Lücken mit Karten aus deinem besten ${esc(d.champion ?? d.legend.name)}-Deck gefüllt` : ''}.`
      : 'Du besitzt alle Karten – das ist die Liste, wie sie ist.'}
      ${nOpen && b.counts.main < 40 ? ` Für ${nOpen} Karten gibt es keinen Ersatz in deiner Sammlung.` : ''}
      Diese Fassung kannst du sofort bauen; mit „Baue ich“ wird genau sie gespeichert.</p>
    ${legendChampion(d.legend, b.main)}
    ${groupByDomain(b).map(g => `<h4 class="domhead">${g.domains.map(x => `<span class="dom ${x}"></span>`).join('')} ${esc(g.label)} · ${g.count}</h4>
      <div class="lines">${g.cards.map(row).join('')}</div>`).join('')}
    <p class="sub" style="margin:8px 0 0">Runen: ${b.runes.map(r => `${r.count}× ${esc(r.card.name)}`).join(', ') || '–'} ·
      Schlachtfelder: ${b.battlefields.map(x => esc(x.card.name)).join(', ') || '–'}</p>
    <div class="row" style="margin-top:12px">
      <button class="btn primary" data-copybuild="arena" data-src="${esc(deckId(d))}">Nachbau für TCG Arena kopieren</button>
      <button class="btn" data-copybuild="text" data-src="${esc(deckId(d))}">Nachbau als Liste kopieren</button>
    </div>
  </div></details>`;
}

/* --- Meine Decks (angepinnt) --- */
const PIN_LABEL = { spiele: 'Spiele ich', baue: 'Baue ich' };
const pins = () => read(KEY.pins, []);
const pinOf = id => pins().find(p => p.id === id);
const pinCard = k => state.db.byName.get(k);

/**
 * Momentaufnahme eines Decks. Angepinnte Decks ändern sich NICHT mehr von
 * selbst – ein Deck, das du gebaut hast, soll nicht nach einem Sammlungs- oder
 * Meta-Update still anders aussehen. Neuere Versionen werden nur angezeigt.
 */
function snapshot(d, status, old = null) {
  // Listen werden als Nachbau mit deiner Sammlung gespeichert – das ist das Deck, das du wirklich baust.
  const b = buildOf(d);
  // Side Deck: aus der Liste; sonst ein von Hand eingefügtes behalten (z. B. beim Aktualisieren).
  const side = (b.side ?? []).length ? b.side.map(m => [key(m.card), m.count]) : (old ?? pinOf(deckId(d)))?.side ?? [];
  return {
    side,
    id: deckId(d), legendKey: key(d.legend), title: (d.imported ?? d.listDeck)?.name ?? deckTitle(d), status, savedAt: Date.now(),
    identity: d.identity,
    main: b.main.map(m => [key(m.card), m.count]),
    runes: b.runes.map(r => [key(r.card), r.count]),
    battlefields: b.battlefields.map(x => key(x.card)),
    ...listInfo(d),
  };
}
/** Bei Listen-Decks: Original-Liste und was wodurch ersetzt wurde (für die Ziel-Ansicht in „Meine Decks“). */
const modelInfo = M => ({
  target: M.main.map(m => [key(m.card), m.count]),
  targetName: (M.listDeck ?? M.imported).name,
  sugg: M.metaRef.missing.map(x => [key(x.card), (x.suggest ?? []).map(s => key(s.card))]),
});
function listInfo(d) {
  if (!d.imported && !d.listDeck) {
    // Frei gebautes Deck: Vorbild-Liste als Ziel merken, dazu die Ersatzvorschläge je fehlender Karte
    const M = modelListOf(d);
    return M ? { ...modelInfo(M), auto: true } : {};
  }
  const b = buildOf(d);
  // Zusätzlich: die Vorbild-Liste der Legende (Community/Turnier), falls es eine andere Liste ist
  const auto = decks().find(x => !x.imported && key(x.legend) === key(d.legend));
  const M = auto && modelListOf(auto);
  const own = (d.imported ?? d.listDeck).name;
  return {
    model: M && (M.listDeck ?? M.imported).name !== own ? modelInfo(M) : null,
    target: d.main.map(m => [key(m.card), m.count]),
    replaced: b.replaced.map(x => [key(x.from), key(x.to), x.n]),
    filled: b.filled.map(x => [key(x.card), x.n]),
  };
}
const sig = list => list.map(([k, n]) => k + n).sort().join();
const currentDeck = id => (id.startsWith('imp:') ? importedById(id.slice(4)) : id.startsWith('list:') ? listById(id.slice(5))
  : decks().find(d => !d.imported && key(d.legend) === id));
const isOutdated = p => { const d = currentDeck(p.id); return d && sig(p.main) !== sig(buildOf(d).main.map(m => [key(m.card), m.count])); };

function pinButtons(d) {
  const p = pinOf(deckId(d));
  const btn = (status, label) => `<button class="btn sm ${p?.status === status ? 'primary' : ''}" data-pin="${status}">${label}</button>`;
  return `<div class="row" style="margin:0 0 16px;gap:8px">
    ${btn('spiele', '📌 Spiele ich')} ${btn('baue', '🔧 Baue ich')}
    ${p ? `<button class="btn sm" data-unpin="${esc(p.id)}">Nicht mehr anpinnen</button>
      ${isOutdated(p) ? '<button class="btn sm" data-pinupdate="' + esc(p.id) + '">Gespeicherte Version aktualisieren</button>' : ''}` : ''}
    ${p ? `<span class="sub" style="margin:0">Gespeichert in „Meine Decks“${isOutdated(p) ? ' – diese Ansicht ist neuer als deine gespeicherte Version' : ''}</span>` : ''}
  </div>`;
}

/** Wer braucht welche Karte wie oft? Über Hauptdeck, Runen und Schlachtfelder. */
function usage(list) {
  const use = new Map();
  const add = (p, k, n, kind) => {
    const u = use.get(k) ?? { k, kind, per: [], total: 0 };
    const same = u.per.find(x => x.p === p);   // Haupt- und Side Deck desselben Decks zusammen
    if (same) same.n += n; else u.per.push({ p, n });
    u.total += n; use.set(k, u);
  };
  for (const p of list) {
    p.main.forEach(([k, n]) => add(p, k, n, 'main'));
    p.runes.forEach(([k, n]) => add(p, k, n, 'rune'));
    p.battlefields.forEach(k => add(p, k, 1, 'bf'));
    (p.side ?? []).forEach(([k, n]) => add(p, k, n, 'side'));
  }
  return [...use.values()];
}
const ownedQty = k => state.inv.owned.get(k)?.qty ?? 0;

function viewMeine() {
  const list = pins();
  if (!list.length) return `<h2>Meine Decks</h2>
    <div class="empty">Noch kein Deck angepinnt. Öffne im Tab „Decks“ ein Deck und tippe auf
      <b>📌 Spiele ich</b> oder <b>🔧 Baue ich</b>.</div>`;

  const shared = usage(list).filter(u => u.per.length > 1);
  const conflict = shared.filter(u => u.total > ownedQty(u.k)).sort((a, b) => (b.total - ownedQty(b.k)) - (a.total - ownedQty(a.k)));
  const fine = shared.filter(u => u.total <= ownedQty(u.k));
  const kindLabel = { main: '', rune: ' (Rune)', bf: ' (Schlachtfeld)', side: ' (Side Deck)' };
  const row = (u, bad) => {
    const c = pinCard(u.k);
    return `<div class="line ${bad ? 'missing' : ''}" style="display:block"${cv(c)}>
      <b>${esc(c ? cname(c) : u.k)}</b>${kindLabel[u.kind]}
      <span class="e">${c ? ident(c) : ''}</span><br>
      <span class="sub" style="margin:0">${u.per.map(x => `${esc(x.p.title.split(' – ')[0])} ${x.n}×`).join(' · ')}
        · du hast ${ownedQty(u.k)}${bad ? ` · <b style="color:var(--bad)">${u.total - ownedQty(u.k)} zu wenig – beim Wechsel umstecken</b>` : ''}</span>
    </div>`;
  };

  const opts = sel => list.map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.title)}</option>`).join('');
  const sw = state.swap;
  const from = list.find(p => p.id === sw.from), to = list.find(p => p.id === sw.to);

  return `
    <h2>Meine Decks</h2>
    <p class="sub">Was du gerade spielst oder baust – gespeichert so, wie es beim Anpinnen war.</p>
    <div class="decklist">${list.map(p => {
      const n = p.main.reduce((s, [, c]) => s + c, 0);
      const open = state.pinOpen === p.id;
      const ban = [...p.main.filter(([k]) => BANNED.has(k)).map(([k, c]) => `${c}× ${pinCard(k) ? cname(pinCard(k)) : k}`),
        ...(p.battlefields ?? []).filter(k => BANNED.has(k)).map(k => pinCard(k) ? cname(pinCard(k)) : k)];
      return `<div class="deckcard dk" style="cursor:default;${domVars(p.identity)}">
        <div class="row" style="justify-content:space-between;align-items:flex-start">
          <div><div class="t">${esc(p.title.split(' · ')[0])}</div>
            ${p.title.includes(' · ') ? `<div class="m" style="margin:2px 0 4px">${esc(p.title.split(' · ').slice(1).join(' · '))}</div>` : ''}
            <div class="m">${p.id.startsWith('imp:') ? '<span class="badge imp">importiert</span> ' : ''}${dots(p.identity)} ${n} Karten · gespeichert ${new Date(p.savedAt).toLocaleDateString('de-DE')}</div></div>
          <span class="badge ${p.status === 'spiele' ? 'ok' : 'warn'}">${PIN_LABEL[p.status]}</span>
        </div>
        ${ban.length ? `<div class="m" style="margin-top:8px;color:var(--bad)"><b>⛔ Ab ${banDate()} gebannt:</b> ${esc(ban.join(', '))} – vor dem nächsten Turnier ersetzen.</div>` : ''}
        ${isOutdated(p) ? '<div class="m" style="margin-top:8px;color:var(--warn)">Es gibt eine neuere Version dieses Decks (Sammlung oder Turnierdaten haben sich geändert).</div>' : ''}
        <div class="row" style="margin-top:10px;gap:6px">
          <button class="btn sm" data-pinopen="${esc(p.id)}">${open ? 'Ausblenden' : 'Liste'}</button>
          <button class="btn sm" data-pinstatus="${esc(p.id)}">${p.status === 'spiele' ? '→ Baue ich' : '→ Spiele ich'}</button>
          ${isOutdated(p) ? `<button class="btn sm" data-pinupdate="${esc(p.id)}">Aktualisieren</button>` : ''}
          ${p.id.startsWith('imp:') ? `<button class="btn sm" data-renmeta="${esc(p.id.slice(4))}">Namen ändern</button>` : ''}
          <button class="btn sm" data-pinarena="${esc(p.id)}" title="Liste für TCG Arena / Rift Atlas kopieren">📋 Kopieren</button>
          <button class="btn sm" data-unpin="${esc(p.id)}">Entfernen</button>
        </div>
        ${open ? pinList(p) : ''}
      </div>`;
    }).join('')}</div>

    ${list.length > 1 ? `
    <details class="fold"><summary>Überschneidungen · ${conflict.length ? `${conflict.length} Karten umstecken` : 'keine Engpässe'}</summary><div class="fold-body">
    <p class="sub">Karten, die mehrere deiner Decks brauchen. Rot: Deine Kopien reichen nicht für alle gleichzeitig –
      diese Karten musst du beim Wechsel umstecken.</p>
    ${conflict.length ? `<h4 style="color:var(--bad)">Umstecken nötig · ${conflict.length} Karten</h4>
      <div class="lines">${conflict.map(u => row(u, true)).join('')}</div>` : '<div class="notice">Keine Engpässe – alle Decks lassen sich gleichzeitig gebaut halten.</div>'}
    ${fine.length ? `<h4>Geteilt, aber genug Kopien · ${fine.length} Karten</h4>
      <div class="lines">${fine.map(u => row(u, false)).join('')}</div>` : ''}
    </div></details>

    <details class="fold"><summary>Deck wechseln – was muss ich umstecken?</summary><div class="fold-body">
    <p class="sub">Welche Karten musst du aus einem Deck nehmen, um ein anderes zu bauen? Angenommen wird, dass alle
      anderen angepinnten Decks gebaut bleiben.</p>
    <div class="card"><div class="row">
      <label style="flex:1;min-width:150px;font-size:12px;color:var(--dim)">Von<select id="swapFrom"><option value="">–</option>${opts(sw.from)}</select></label>
      <label style="flex:1;min-width:150px;font-size:12px;color:var(--dim)">Zu<select id="swapTo"><option value="">–</option>${opts(sw.to)}</select></label>
    </div>${from && to && from !== to ? swapPlan(from, to, list) : ''}</div>
    </div></details>` : ''}`;
}

/** Angepinnte Fassung als Textliste – zum Wiederherstellen einer gelöschten Liste. */
function pinToText(p) {
  const name = k => cname(pinCard(k) ?? { name: k });
  return [`1 ${name(p.legendKey)}`, ...p.main.map(([k, n]) => `${n} ${name(k)}`),
    ...p.runes.map(([k, n]) => `${n} ${name(k)}`), ...p.battlefields.map(k => `1 ${name(k)}`)].join('\n');
}
/** Angepinnte importierte Decks, deren Liste nicht mehr gespeichert ist. */
const orphanPins = () => { const ids = new Set(read(KEY.meta, []).map(m => 'imp:' + m.id)); return pins().filter(p => p.id.startsWith('imp:') && !ids.has(p.id)); };

/** Angepinnte Momentaufnahme zurück in Deck-Form (für den Export). */
function pinAsDeck(p) {
  const legend = pinCard(p.legendKey);
  const rows = list => list.map(([k, count]) => ({ card: pinCard(k), count })).filter(m => m.card);
  return {
    legend, champion: championOf(legend, state.db.cards), identity: p.identity,
    main: rows(p.main), runes: rows(p.runes),
    battlefields: p.battlefields.map(k => ({ card: pinCard(k), count: 1 })).filter(m => m.card),
    side: rows(p.side ?? []),
  };
}

/**
 * Legende und gewählter Champion (Chosen Champion) eines Decks: die
 * Champion-Einheit mit den meisten Kopien – wie beim TCG-Arena-Export.
 */
function legendChampion(legend, main) {
  const champ = championOf(legend, state.db.cards);
  const unit = main.filter(m => m.card.type === 'unit' && m.card.name === champ && m.card.subtitle).sort((a, b) => b.count - a.count)[0];
  return `<h4 class="domhead">Legende &amp; Champion</h4><div class="lines">
    ${lineRow(1, legend, `${champ ? champ + ' – ' : ''}${legend.name} (Legende)`)}
    ${unit ? lineRow(1, unit.card, `${cname(unit.card)} (gewählter Champion)`)
      : `<div class="line missing"><span class="n">Keine Champion-Einheit von ${esc(champ ?? '?')} im Deck – Pflicht</span></div>`}</div>`;
}

/**
 * Gespeicherte Liste eines angepinnten Decks, nach Farbe gruppiert. Bei Decks
 * aus einer Liste umschaltbar: „Mit Ersatz“ (was du baust) und „Original-Liste“
 * (das Ziel – fehlende Karten markiert, mit dem Ersatz, der gerade einspringt).
 */
function pinList(p) {
  // Ältere Pins ohne gespeicherte Original-Liste: aus der aktuellen Liste ergänzen
  // Ältere Pins ohne gespeichertes Ziel: aus dem aktuellen Deck ergänzen
  const info = p.target ? p : currentDeck(p.id) ? listInfo(currentDeck(p.id)) : {};
  let mode = info.target ? (state.pinView?.[p.id] ?? 'build') : 'build';
  if (mode === 'model' && !info.model) mode = 'build';
  const card = k => pinCard(k);
  const nameOf = k => cname(card(k) ?? { name: k });
  const subFor = new Map(), subBy = new Map();         // Ersatz → wofür / Original → wodurch
  for (const [from, to, n] of info.replaced ?? []) {
    subFor.set(to, [...(subFor.get(to) ?? []), `${n}× statt ${nameOf(from)}`]);
    subBy.set(from, [...(subBy.get(from) ?? []), `${n}× ${nameOf(to)}`]);
  }
  for (const [k, n] of info.filled ?? []) subFor.set(k, [...(subFor.get(k) ?? []), `${n}× Lückenfüller`]);
  const sugg = new Map((mode === 'model' ? info.model?.sugg : info.sugg) ?? []);
  const inTarget = new Set((info.target ?? []).map(([k]) => k));
  const note = txt => `<br><small class="suggest">${esc(txt)}</small>`;
  const line = (count, c, extra = '', miss = 0) => `<div class="line${miss ? ' missing' : ''}"${cv(c)}><span class="c">${count}×</span>
    <span class="n">${esc(cname(c))}${miss ? ` <small class="warn">fehlt ${miss}×</small>` : ''}${extra}</span><span class="e">${ident(c)}</span></div>`;

  let main, rowsHtml;
  if (mode === 'target' || mode === 'model') {
    main = (mode === 'model' ? info.model.target : info.target).map(([k, count]) => ({ card: card(k), count })).filter(m => m.card);
    rowsHtml = m => {
      const miss = Math.max(0, m.count - ownedQty(key(m.card)));
      const by = mode === 'target' ? subBy.get(key(m.card)) : null;
      const alt = (sugg.get(key(m.card)) ?? []).map(nameOf);
      return line(m.count, m.card, miss ? (by ? note('ersetzt durch ' + by.join(', '))
        : alt.length ? note('Ersatz aus deiner Sammlung: ' + alt.join(' oder ')) : note('noch kein Ersatz')) : '', miss);
    };
  } else {
    main = p.main.map(([k, count]) => ({ card: card(k), count })).filter(m => m.card);
    rowsHtml = m => line(m.count, m.card, (subFor.get(key(m.card)) ?? []).map(t => note('↺ ' + t)).join('')
      + (info.auto && !inTarget.has(key(m.card)) ? note('nicht in der Vorbild-Liste – eigene Wahl der App') : ''));
  }
  const groups = groupByDomain({ main, identity: p.identity });
  const rows = (arr) => arr.map(m => lineRow(m.count, m.card)).join('');
  const legend = pinCard(p.legendKey);
  const missTotal = ((mode === 'model' ? info.model?.target : info.target) ?? []).reduce((s, [k, n]) => s + Math.max(0, n - ownedQty(k)), 0);
  const repTotal = (info.replaced ?? []).reduce((s, [, , n]) => s + n, 0);
  const toggle = info.target ? `<div class="row" style="gap:6px;margin-bottom:8px">
      <button class="btn sm ${mode === 'build' ? 'primary' : ''}" data-pinview="${esc(p.id)}" data-mode="build">${info.auto ? 'Dein Deck (gespeichert)' : 'Mit Ersatz (baust du jetzt)'}</button>
      <button class="btn sm ${mode === 'target' ? 'primary' : ''}" data-pinview="${esc(p.id)}" data-mode="target">${info.auto ? 'Vorbild-Liste (Ziel)' : 'Original-Liste (Ziel)'}</button>
      ${info.model ? `<button class="btn sm ${mode === 'model' ? 'primary' : ''}" data-pinview="${esc(p.id)}" data-mode="model">Vorbild-Liste (Community)</button>` : ''}
    </div>
    <p class="sub" style="margin:0 0 8px">${mode === 'model' ? `Vorbild: <b>${esc(info.model.targetName)}</b>. ` : info.auto ? `Vorbild: <b>${esc(info.targetName ?? '')}</b>. ` : ''}${missTotal ? `Dir fehlen ${missTotal} Karten der ${info.auto || mode === 'model' ? 'Vorbild' : 'Original'}-Liste${repTotal && mode === 'target' ? `, ${repTotal} davon sind durch eigene Karten ersetzt` : ''}.
      ${mode === 'build' ? (info.auto ? 'Grün markiert: Karten, die nicht in der Vorbild-Liste stehen.' : 'Grün markiert: was wofür einspringt.') : 'Rot: fehlt dir – darunter, womit du sie ersetzen kannst.'}` : 'Du besitzt alle Karten der Vorbild-Liste.'}</p>` : '';
  return `<div style="margin-top:12px">
    ${toggle}
    ${legend ? legendChampion(legend, main) : ''}
    ${groups.map(g => `<h4 class="domhead">${g.domains.map(x => `<span class="dom ${x}"></span>`).join('')} ${esc(g.label)} · ${g.count}</h4>
      <div class="lines">${g.cards.map(rowsHtml).join('')}</div>`).join('')}
    <h4 class="domhead">Runen</h4><div class="lines">${rows(p.runes.map(([k, count]) => ({ card: pinCard(k), count })).filter(m => m.card))}</div>
    <h4 class="domhead">Schlachtfelder</h4><div class="lines">${rows(p.battlefields.map(k => ({ card: pinCard(k), count: 1 })).filter(m => m.card))}</div>
    ${pinSide(p, legend, main)}
  </div>`;
}

/** Side Deck eines angepinnten Decks: Liste, Prüfung und Feld zum Einfügen/Ändern. */
function pinSide(p, legend, main) {
  const side = (p.side ?? []).map(([k, count]) => ({ card: pinCard(k), count })).filter(m => m.card);
  const n = side.reduce((s, m) => s + m.count, 0);
  const probs = legend ? checkSide(legend, p.main.map(([k, count]) => ({ card: pinCard(k), count })).filter(m => m.card), side) : [];
  const text = side.map(m => `${m.count} ${cname(m.card)}`).join('\n');
  const msg = state.sideNotice?.id === p.id ? `<div class="notice" style="margin:6px 0">${state.sideNotice.html}</div>` : '';
  return `<h4 class="domhead">Side Deck · ${n}/${RULES.SIDE}</h4>
    ${side.length ? `<div class="lines">${side.map(m => {
      const miss = Math.max(0, m.count - Math.max(0, ownedQty(key(m.card)) - (p.main.find(([x]) => x === key(m.card))?.[1] ?? 0)));
      return lineRow(m.count, m.card, null, [], miss);
    }).join('')}</div>` : '<p class="sub" style="margin:0 0 6px">Noch kein Side Deck.</p>'}
    ${probs.length ? `<div class="notice" style="margin:6px 0;color:var(--bad)">${probs.map(esc).join('<br>')}</div>` : ''}
    ${msg}
    <details class="fold"${msg ? ' open' : ''}><summary>${side.length ? '✏️ Side Deck ändern' : '➕ Side Deck einfügen'}</summary><div class="fold-body">
      <p class="sub" style="margin:0 0 6px">Eine Karte pro Zeile, z. B. „2 Rebuke“ oder „2x Rebuke (OGN) #172“. Du kannst auch die ganze Liste
        aus TCG Arena / Rift Atlas einfügen – dann zählt nur der Abschnitt „Sideboard:“. Bis ${RULES.SIDE} Karten; die Kopiengrenze von 3 gilt für Haupt- und Side Deck zusammen.</p>
      <textarea id="side-${esc(p.id)}" rows="6" style="width:100%">${esc(text)}</textarea>
      <div class="row" style="gap:6px;margin-top:6px">
        <button class="btn sm primary" data-sidesave="${esc(p.id)}">Side Deck speichern</button>
        ${side.length ? `<button class="btn sm" data-sideclear="${esc(p.id)}">Side Deck leeren</button>` : ''}
      </div></div></details>`;
}

/** Side Deck in der Deck-Ansicht (aus importierten Listen). */
function sideBlock(d) {
  if (!d.side?.length) return '';
  const n = d.side.reduce((s, m) => s + m.count, 0);
  const probs = checkSide(d.legend, d.main, d.side);
  return `<h3>Side Deck · ${n}/${RULES.SIDE}</h3>
    <div class="lines">${d.side.map(m => lineRow(m.count, m.card, null, [], m.count - (m.have ?? m.count))).join('')}</div>
    ${probs.length ? `<div class="notice" style="margin:6px 0;color:var(--bad)">${probs.map(esc).join('<br>')}</div>` : ''}`;
}

/**
 * Wechsel von A nach B: B wird neu gebaut, alle übrigen angepinnten Decks
 * (außer A) bleiben stehen. Was B dann noch fehlt, kommt aus A.
 */
function swapPlan(from, to, list) {
  const others = list.filter(p => p !== from && p !== to);
  const cnt = (p, k) => [...p.main, ...p.runes, ...(p.side ?? [])].filter(([x]) => x === k).reduce((s, [, n]) => s + n, 0)
    + (p.battlefields.includes(k) ? 1 : 0);
  const held = k => others.reduce((s, p) => s + cnt(p, k), 0);
  const inFrom = k => cnt(from, k);
  const need = [...[...to.main, ...to.runes, ...(to.side ?? [])].reduce((m, [k, n]) => m.set(k, (m.get(k) ?? 0) + n), new Map()),
    ...to.battlefields.map(k => [k, 1])];
  const move = [], blocked = [];
  for (const [k, n] of need) {
    const free = Math.max(0, ownedQty(k) - held(k) - inFrom(k));
    const short = n - free;
    if (short <= 0) continue;
    const take = Math.min(short, inFrom(k));
    // Mehr Decks brauchen die Karte, als du Exemplare hast: Wo sie gerade
    // physisch steckt, weiß die App nicht – dann ehrlich darauf hinweisen.
    const unsure = held(k) > 0 && held(k) + inFrom(k) > ownedQty(k);
    if (take > 0) move.push({ k, n: take, unsure });
    if (short > take) blocked.push({ k, n: short - take });
  }
  const line = (x, txt) => { const c = pinCard(x.k); return `<div class="line"${cv(c)}><span class="c">${x.n}×</span>
    <span class="n">${esc(c ? cname(c) : x.k)}${txt ? ` <small class="warn">${txt}</small>` : ''}</span><span class="e">${c ? ident(c) : ''}</span></div>`; };
  return `<h4>Aus „${esc(from.title)}“ herausnehmen → in „${esc(to.title)}“</h4>
    <div class="lines">${move.map(x => line(x, x.unsure ? 'oder aus dem Deck, in dem sie gerade steckt' : '')).join('') || '<div class="line">Nichts – alle Karten sind frei verfügbar.</div>'}</div>
    ${blocked.length ? `<h4 style="color:var(--bad)">Steckt in anderen angepinnten Decks</h4>
      <div class="lines">${blocked.map(x => line(x, 'aus einem anderen Deck holen')).join('')}</div>` : ''}`;
}

/** Fehlt die angetippte Karte im gerade offenen Deck? Dann ihr Eintrag mit Ersatzvorschlägen. */
function missingEntry(c, el) {
  const ctx = el.closest('[data-impctx]');
  const lc = el.closest('[data-listctx]');
  const d = ctx ? importedById(ctx.dataset.impctx) : lc ? listById(lc.dataset.listctx) : detailDeck();
  return d?.metaRef?.missing.find(x => key(x.card) === key(c)) ?? null;
}

/* --- Kartenansicht --- */
/** Großes Kartenbild mit Text – per Tipp auf eine Kartenzeile oder Kachel. */
function showCard(c, miss = null) {
  closeCard();
  // Fehlende Karte im Deck: gleich die passenden Ersatzkarten mit anzeigen
  const sub = miss ? `<div class="cm-sub"><b>Dir fehlen ${miss.missing}× – Ersatz aus deiner Sammlung</b>
    ${miss.suggest?.length ? `<div class="lines" style="margin-top:6px">${miss.suggest.map(s => `<div class="line"${cv(s.card)}>
      <span class="n"><b>${esc(cname(s.card))}</b><br><small class="suggest">${esc(freeText(s))} · ${esc(s.why.join(', '))}</small></span>
      <span class="e">${ident(s.card)}</span></div>`).join('')}</div>`
      : '<div class="e" style="margin-top:4px">Kein passender Ersatz in deiner Sammlung – alle ähnlichen Karten stecken schon im Deck.</div>'}</div>` : '';
  const own = state.inv?.owned.get((c.fullName ?? c.name).toLowerCase())?.qty ?? 0;
  const el = document.createElement('div');
  el.id = 'cardModal';
  el.innerHTML = `<div class="cm-box" role="dialog" aria-label="${esc(cname(c))}">
    <button class="cm-close" id="cardClose" aria-label="Schließen">×</button>
    ${c.img ? `<img src="${img(c, 640)}" alt="${esc(cname(c))}">` : ''}
    <div class="cm-info">
      <b>${esc(cname(c))}</b>
      <div class="e">${ident(c)}${c.might != null ? ` · ${c.might} Might` : ''} · ${esc(c.type)} · ${esc(c.rarity)}</div>
      <div class="e">Du besitzt ${own}×</div>
      ${c.text ? `<p class="cm-text">${esc(c.text)}</p>` : ''}
      ${sub}
    </div></div>`;
  document.body.appendChild(el);
}
function closeCard() { document.getElementById('cardModal')?.remove(); }

/* --- Spielhilfe --- */
function guideBlock(d) {
  const g = buildGuide(d);
  const mini = (c, n) => `<div class="minicard"${cv(c)}><img loading="lazy" src="${img(c, 220)}" alt="${esc(cname(c))}">
    <span class="qty">${n}</span><div class="nm">${esc(cname(c))}</div></div>`;
  const list = (items, cls) => items.length
    ? `<ul class="${cls}">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';

  return `<div class="card guide">
    <div class="row" style="gap:10px;margin-bottom:10px">
      <h3 style="margin:0">So spielst du das Deck</h3>
      <span class="badge ok">${esc(g.archetype.name)}</span>
    </div>
    <p style="margin:0 0 14px">${esc(g.archetype.text)}</p>
    ${list(g.plan, 'plan')}

    <h4>Schlüsselkarten</h4>
    <p class="sub" style="margin:0 0 10px">Darauf läuft das Deck hinaus – diese Karten willst du ausspielen und schützen.</p>
    <div class="minicards">${g.keyCards.map(k => mini(k.card, k.count)).join('')}</div>
    <div class="lines" style="margin-top:10px">${g.keyCards.map(k => `<div class="line" style="display:block"${cv(k.card)}>
      <b>${esc(cname(k.card))}</b><br><span class="e">${esc(k.why)}</span></div>`).join('')}</div>

    <h4>Bedingungen im Deck</h4>
    <p class="sub" style="margin:0 0 10px">Karten, deren Text etwas voraussetzt – und ob dieses Deck es liefert.</p>
    <div class="lines">${g.checks.map(c => `<div class="line ${c.ok ? '' : 'missing'}" style="display:block"${cv(c.card)}>
      <b>${c.ok ? '✓' : '✗'} ${c.count}× ${esc(cname(c.card))}</b><br><span class="e">${esc(c.text)}</span></div>`).join('')
      || '<div class="line">Keine Karte im Deck stellt Bedingungen.</div>'}</div>

    <h4>Startblatt</h4>
    <p class="sub" style="margin:0 0 10px">Günstige starke Karten, auf die du beim Mulligan hoffst.</p>
    <div class="lines">${g.mulligan.map(m => lineRow(m.count, m.card)).join('')}</div>

    <div class="cols" style="margin-top:20px">
      <div><h4 style="margin-top:0">Stärken</h4>${list(g.strengths, 'good') || '<p class="sub">Nichts, was heraussticht.</p>'}</div>
      <div><h4 style="margin-top:0">Schwächen</h4>${list(g.weaknesses, 'bad') || '<p class="sub">Keine auffälligen Lücken.</p>'}</div>
    </div>

    <h4>Was deine Legende macht</h4>
    <div class="lines"><div class="line" style="display:block">
      <b>${esc(deckTitle(d))}</b><br><span class="e">${esc(d.legend.text || 'Kein Fähigkeitstext hinterlegt.')}</span>
    </div></div>

    <h4>Deine Schlachtfelder</h4>
    <div class="lines">${d.battlefields.map(b => `<div class="line" style="display:block"${cv(b.card)}>
      <b>${esc(cname(b.card))}</b><br><span class="e">${esc(b.card.text || '–')}</span></div>`).join('')}</div>

    <p class="sub" style="margin:16px 0 0;font-size:12px">Aus den Kartentexten abgeleitet: Motor der Legende, Bedingungen und
      Zusatzkosten jeder Karte, Kurve, Kartentypen und Domains.
      ${d.metaDecks ? `Dazu ${d.metaDecks} gespeicherte Meta-Deck${d.metaDecks === 1 ? '' : 's'} dieser Legende.` : 'Mit gespeicherten Meta-Decks dieser Legende (Tab „Meta-Decks") wird der Deckbau genauer.'}</p>
  </div>`;
}

const lineRow = (n, c, label, warn = [], miss = 0) => `<div class="line${miss ? ' missing' : ''}"${cv(c)}><span class="c">${n}×</span><span class="n">${esc(label ?? cname(c))}${miss ? ` <small class="warn">fehlt ${miss}×</small>` : ''}
  ${warn.map(w => `<br><small class="warn">⚠ ${esc(w)}</small>`).join('')}</span>
  <span class="e">${ident(c)}</span></div>`;

/* --- Meta-Decks --- */
function analyzeDeck(text) {
  // Nur Hauptdeck (inkl. Champion) zählen – Legende, Runen und Schlachtfelder
  // stehen in Deckseiten-Listen mit drin, gehören aber nicht zu den 40.
  const { entries: all } = parseDeckList(text);
  const entries = all.filter(e => {
    const c = resolve(state.db, e);
    return !c || ['unit', 'spell', 'gear'].includes(c.type);
  });
  const rows = entries.map(e => {
    const found = resolve(state.db, e);
    const card = found ? (state.db.byName.get(key(found)) ?? found) : null;
    const have = card ? (state.inv.owned.get(key(card))?.qty ?? 0) : 0;
    return { need: e.qty, have: Math.min(have, e.qty), card, raw: e, missing: Math.max(0, e.qty - have) };
  });
  const need = rows.reduce((s, r) => s + r.need, 0);
  const have = rows.reduce((s, r) => s + r.have, 0);
  return { rows, need, have, missing: need - have, pct: pct(have, need) };
}

function viewMeta() {
  // Geöffnete Turnier-/Community-Liste: wie ein Deck anzeigen, mit Nachbau aus deiner Sammlung
  const open = state.openList && listById(state.openList);
  if (open) return viewDeckDetail(open);
  const saved = read(KEY.meta, []);
  const analyses = saved.map(d => ({ ...d, a: analyzeDeck(d.text) })).sort((x, y) => y.a.pct - x.a.pct);

  return `
    <h2>Meta-Decks</h2>
    <p class="sub">Eigene Listen (TCG Arena, Rift Atlas, riftbound.gg …) einfügen: Die App zeigt, was dir fehlt, und nimmt sie
       als bevorzugtes Vorbild für den Deckbau dieser Legende.</p>
    <details class="fold"${saved.length && !state.metaNotice ? '' : ' open'}><summary>➕ Liste hochladen</summary><div class="fold-body">
    <div class="card" style="margin-bottom:6px">
      <p class="sub" style="margin:0 0 10px;font-size:12px">Erkannt werden u. a. „3 Defy“, „3x Defy“, „Defy x3“,
        „2 Onslaught (VEN) #081“ und Abschnitte wie „Legend:“, „Champion:“, „MainDeck:“, „Battlefields:“, „Runes:“.
        Ein Side Deck (Abschnitt „Sideboard:“ oder „Side Deck:“, bis 10 Karten) wird mit übernommen. Ohne Namen benennt die App die Liste nach der Legende.</p>
      <div class="row" style="margin-bottom:10px">
        <input type="text" id="metaName" placeholder="Deckname, z. B. Kennen Tempest (Tier 1)" style="flex:1;min-width:200px">
      </div>
      <label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:10px;font-size:13px;color:var(--dim)">
        <input type="checkbox" id="metaOwn" style="width:auto;flex:none;margin-top:2px"> Mein eigenes Deck – nur prüfen, nicht in den Deckbau einbeziehen
      </label>
      <textarea id="metaText" placeholder="Deckliste hier einfügen …"></textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn primary" id="addMeta">Liste speichern &amp; auswerten</button>
        <label class="btn">Textdatei wählen<input type="file" id="metaFile" accept=".txt,.csv,.dek,text/plain" hidden></label>
      </div>
      ${state.metaNotice ? `<div class="notice" style="margin-top:12px">${state.metaNotice}</div>` : ''}
    </div></div></details>
    ${fold('Mitgelieferte Turnier- und Community-Listen', builtinBlock())}
    <h3>Eigene Listen</h3>
    ${orphanPins().length ? `<div class="notice" style="margin-bottom:12px"><b>Liste fehlt, ist aber in „Meine Decks“ gespeichert:</b>
      ${orphanPins().map(p => `<div class="row" style="margin-top:6px;gap:8px"><span>${esc(p.title)}</span>
        <button class="btn sm primary" data-restorepin="${esc(p.id)}">Wiederherstellen</button></div>`).join('')}</div>` : ''}
    ${analyses.length ? `<p class="sub">Jede Liste mit Legende steht auch im Tab <b>Decks</b> (Filter „Meine importierten Decks“) – mit Bewertung,
      Spielhilfe und Ersatzvorschlägen. Mit <b>📌 Spiele ich</b> oder <b>🔧 Baue ich</b> steht sie dort ganz oben und in „Meine Decks“.</p>` : ''}
    ${analyses.length ? analyses.map((d, i) => {
      const cls = d.a.pct >= 95 ? 'ok' : d.a.pct >= 75 ? 'warn' : 'bad';
      const deck = importedById(d.id);
      const missRaw = d.a.rows.filter(r => r.missing > 0);
      // Ersatzvorschläge kommen aus dem ausgewerteten Deck (gleiche Daten wie im Decks-Tab)
      const miss = deck ? deck.metaRef.missing.concat(missRaw.filter(r => !r.card)) : missRaw;
      return `<div class="card" style="margin-bottom:14px"${deck ? ` data-impctx="${esc(d.id)}"` : ''}>
        <div class="row" style="justify-content:space-between">
          <div><b>${esc(d.name)}</b>
            <div class="m" style="font-size:12px;color:var(--dim)">${d.a.have}/${d.a.need} Karten vorhanden</div></div>
          <span class="badge ${cls}">${d.a.pct}%</span>
        </div>
        <div class="bar-track"><div class="bar-fill ${cls === 'ok' ? '' : cls}" style="width:${d.a.pct}%"></div></div>
        ${deck ? `<div class="row" style="margin-top:10px;gap:6px;align-items:center">
          <span class="m" style="font-size:13px">Bewertung <b style="color:var(--accent)">${num(deck.rating)}</b> · Stärke ${num(deck.score)}${comFit(deck) != null ? ` · Community ${pct(comFit(deck), 1)}%` : ''}</span>
          ${pinBadge(deck)} ${tierBadge(deck)} ${diffBadge(deck)}</div>` : ''}
        <div class="row" style="margin-top:10px;gap:6px">
          ${deck ? `<button class="btn sm primary" data-openimp="${esc(d.id)}">Als Deck öffnen</button>
            <button class="btn sm" data-pinimp="${esc(d.id)}" data-status="spiele">📌 Spiele ich</button>
            <button class="btn sm" data-pinimp="${esc(d.id)}" data-status="baue">🔧 Baue ich</button>` : ''}
          <button class="btn sm" data-renmeta="${esc(d.id)}">✏️ Namen ändern</button>
          <button class="btn sm" data-delmeta="${esc(d.id)}">löschen</button>
        </div>
        <details style="margin-top:10px">
          <summary style="cursor:pointer;font-weight:600">Ganze Liste anzeigen · ${d.a.have}/${d.a.need} Karten vorhanden</summary>
          ${deck ? fullList(deck) : `<div class="lines" style="margin-top:8px">${d.a.rows.map(r => r.card ? lineRow(r.need, r.card, null, [], r.missing)
            : `<div class="line missing"><span class="c">${r.need}×</span><span class="n">${esc(r.raw.rawName)}</span><span class="e">unbekannte Karte</span></div>`).join('')}</div>`}
        </details>
        ${metaCheck(d)}
        ${miss.length ? `<h3>Dir fehlen ${d.a.missing} Karten</h3>
          <div class="lines">${miss.map(r => `<div class="line missing"${cv(r.card)}><span class="c">fehlt ${r.missing}×</span>
            <span class="n">${esc(r.card ? cname(r.card) : r.raw.rawName)}${suggestLine(r)}</span>
            <span class="e">${r.card ? ident(r.card) : 'unbekannte Karte'}</span></div>`).join('')}</div>`
          : '<div class="notice" style="margin-top:12px">Dieses Deck kannst du komplett bauen.</div>'}
      </div>`;
    }).join('') : '<div class="empty">Noch keine Meta-Decks gespeichert.</div>'}
    ${read(KEY.trash, []).length ? `<details class="card" style="margin-top:16px"><summary style="cursor:pointer;font-weight:600">Zuletzt gelöscht · ${read(KEY.trash, []).length}</summary>
      <div class="lines" style="margin-top:8px">${read(KEY.trash, []).map(m => `<div class="line"><span class="n">${esc(m.name)}
        <small class="sub">gelöscht ${new Date(m.deletedAt).toLocaleDateString('de-DE')}</small></span>
        <button class="btn sm" data-restoremeta="${esc(m.id)}">Wiederherstellen</button></div>`).join('')}</div></details>` : ''}`;
}

/**
 * Mitgelieferte Turnierlisten: wie viel davon besitzt du? Sortiert nach
 * Vollständigkeit – das Profi-Deck, das du am ehesten bauen kannst, steht oben.
 */
function builtinBlock() {
  // Turnierlisten immer, Community-Kernlisten nur für eigene Legenden
  const comDate = state.community ? new Date(state.community.updated).toISOString().slice(0, 10) : '';
  const source = [...tournamentMeta(), ...communityMeta().filter(m => state.inv.owned.has(m.legendKey))
    .map(m => ({ ...m, builtin: { name: m.name, placement: 'Community', date: comDate, source: 'piltoverarchive.com' } }))];
  const list = source.map(m => {
    const rows = [...m.cards].map(([k, need]) => {
      const card = state.db.byName.get(k);
      const have = Math.min(need, state.inv.owned.get(k)?.qty ?? 0);
      return { card, need, have, missing: need - have };
    });
    const legendOwned = state.inv.owned.has(m.legendKey);
    const need = rows.reduce((s, r) => s + r.need, 0), have = rows.reduce((s, r) => s + r.have, 0);
    // Für eigene Legenden: als Deck ausgewertet, mit Ersatzvorschlägen je fehlender Karte
    const deck = legendOwned ? listById(listId(m.name)) : null;
    const sugg = new Map((deck?.metaRef.missing ?? []).map(x => [key(x.card), x]));
    for (const r of rows) r.sugg = sugg.get(key(r.card));
    return { m, rows, legendOwned, need, have, pct: pct(have, need), deck };
  }).sort((a, b) => b.legendOwned - a.legendOwned || b.pct - a.pct);
  if (!list.length) return '';
  return `<h3>Turnierlisten · Regional Qualifiers ${esc(state.meta.updated?.slice(0, 7) ?? '')}</h3>
    <p class="sub">${esc(state.meta.note ?? '')} Diese Listen fließen automatisch in den Deckbau der jeweiligen Legende ein.</p>
    ${list.map(x => {
      const b = x.m.builtin, cls = x.pct >= 95 ? 'ok' : x.pct >= 75 ? 'warn' : 'bad';
      const miss = x.rows.filter(r => r.missing > 0);
      const id = x.deck?.listDeck.id;
      return `<details class="card" style="margin-bottom:10px"${id ? ` data-listctx="${esc(id)}"` : ''}>
        <summary class="row" style="justify-content:space-between;cursor:pointer">
          <div><b>${esc(b.name)}</b>
            <div class="m" style="font-size:12px;color:var(--dim)">${esc(b.placement)} · ${esc(b.date)} · ${esc(b.source)} ·
              ${x.have}/${x.need} Karten vorhanden${x.legendOwned ? '' : ' · <b>Legende fehlt dir</b>'}</div></div>
          <span class="badge ${cls}">${x.pct}%</span>
        </summary>
        ${id ? `<div class="row" style="margin-top:10px;gap:6px">
          <button class="btn sm primary" data-openlist="${esc(id)}">Öffnen &amp; mit deinen Karten nachbauen</button>
          <button class="btn sm" data-pinlist="${esc(id)}" data-status="baue">🔧 Baue ich</button>
          <button class="btn sm" data-pinlist="${esc(id)}" data-status="spiele">📌 Spiele ich</button>
          ${pinOf('list:' + id) ? `<span class="badge ${pinOf('list:' + id).status === 'spiele' ? 'ok' : 'warn'}">${PIN_LABEL[pinOf('list:' + id).status]}</span>` : ''}
        </div>` : ''}
        <div class="lines" style="margin-top:10px">${x.rows.map(r => `<div class="line ${r.missing ? 'missing' : ''}"${cv(r.card)}>
          <span class="c">${r.need}×</span><span class="n">${esc(cname(r.card))}${r.missing ? ` <small class="warn">fehlt ${r.missing}×</small>` : ''}${r.sugg ? suggestLine(r.sugg) : ''}</span>
          <span class="e">${ident(r.card)}</span></div>`).join('')}</div>
        ${miss.length ? '' : '<div class="notice" style="margin-top:10px">Alle gelisteten Karten vorhanden.</div>'}
      </details>`;
    }).join('')}`;
}

/** Komplette Liste eines (importierten) Decks: Legende, Hauptdeck nach Farbe, Runen, Schlachtfelder – mit Bestand. */
function fullList(d) {
  const rows = arr => arr.map(m => lineRow(m.count, m.card, null, [], m.count - (m.have ?? m.count))).join('');
  return `<div style="margin-top:8px">
    <h4 class="domhead">Legende</h4><div class="lines">${lineRow(1, d.legend, deckTitle(d))}</div>
    ${groupByDomain(d).map(g => `<h4 class="domhead">${g.domains.map(x => `<span class="dom ${x}"></span>`).join('')} ${esc(g.label)} · ${g.count}</h4>
      <div class="lines">${rows(g.cards)}</div>`).join('')}
    <h4 class="domhead">Runen${d.runes[0]?.auto ? ' (nicht in der Liste – aus deinem Bestand ergänzt)' : ''}</h4><div class="lines">${rows(d.runes)}</div>
    <h4 class="domhead">Schlachtfelder${d.battlefields[0]?.auto ? ' (nicht in der Liste – aus deinem Bestand ergänzt)' : ''}</h4><div class="lines">${rows(d.battlefields)}</div>
  </div>`;
}

/** Deck-Check einer eingefügten Liste: unspielbare Karten, Motor der Legende. */
function metaCheck(saved) {
  const own = saved.own;
  const { legend, guessed, main, battlefields } = parseMetaList(saved.text, saved.legend);
  // Legende wählen: wenn keine in der Liste steht oder die App sie nur abgeleitet hat
  const legends = [...new Map(state.db.cards.filter(c => c.type === 'legend' && !c.variant).map(c => [key(c), c])).values()]
    .sort((a, b) => (championOf(a, state.db.cards) ?? a.name).localeCompare(championOf(b, state.db.cards) ?? b.name));
  const picker = (guessed || !legend || saved.legend) ? `<label style="display:block;margin-top:10px;font-size:12px;color:var(--dim)">
    ${!legend ? '<b style="color:var(--bad)">Keine Legende erkannt</b> – bitte wählen:' : guessed ? 'Legende aus dem Champion abgeleitet – falsch? Hier ändern:' : 'Legende (von dir gewählt):'}
    <select data-legendfor="${esc(saved.id)}"><option value="">–</option>${legends.map(c =>
      `<option value="${esc(key(c))}" ${legend && key(c) === key(legend) ? 'selected' : ''}>${esc(`${championOf(c, state.db.cards) ?? ''} – ${c.name}`.replace(/^ – /, ''))}</option>`).join('')}</select></label>` : '';
  if (!legend) return picker;
  const r = checkDeck(legend, main, state.db.cards);
  const engine = r.engine.map(e => `<div class="line" style="display:block"><b>Motor: ${esc(e.text)}</b><br>
    <span class="e">${String(e.have).replace('.', ',')} im Deck (${esc(e.label)}) – ${e.sat >= 0.8 ? 'läuft zuverlässig' : e.sat >= 0.4 ? 'läuft teilweise' : 'zu wenig'}</span></div>`).join('');
  for (const b of battlefields) if (isBanned(b)) r.problems.push({ card: b, count: 1, text: 'Gebanntes Schlachtfeld – im Turnier (Standard) nicht erlaubt' });
  const probs = r.problems.map(p => `<div class="line missing" style="display:block"${cv(p.card)}><b>${p.count}× ${esc(cname(p.card))}</b><br>
    <span class="e">${esc(p.text)}</span></div>`).join('');
  return `${picker}<h3>Deck-Check · ${esc(legend.fullName ?? legend.name)} <span class="tag">${own ? 'nur geprüft' : 'fließt in den Deckbau ein'}</span></h3>
    <div class="lines">${engine}${probs || '<div class="line">Keine Karte mit unerfüllter Bedingung.</div>'}</div>`;
}

/* --- Regeln --- */
const kwRow = kw => `<div class="line kw" style="display:block" data-kw="${esc(kw.k.toLowerCase())}">
  <b>[${esc(kw.k)}]</b> <span class="e">${esc(kw.de)}</span>
  <div class="en">„${esc(kw.en)}" – z. B. ${esc(kw.card)}</div>
  ${kw.tip ? `<div class="tip">Tipp: ${esc(kw.tip)}</div>` : ''}</div>`;

function viewRegeln() {
  return `
    <h2>Regeln zum Nachschlagen</h2>
    <p class="sub">Zugablauf, Symbole, Kampf, Timing und alle Schlüsselwörter. Die englischen Texte sind die offiziellen
      Erinnerungstexte von den Karten, die Erklärungen und Tipps eigene Worte. Stand: Oktober 2026 (inkl. Set Radiance).</p>
    ${SECTIONS.map((sec, i) => `<details class="card rules-sec" ${i < 3 ? 'open' : ''}>
      <summary><h3 style="display:inline">${esc(sec.title)}</h3></summary>
      <div class="rules-body">${sec.html}</div></details>`).join('')}
    <details class="card rules-sec" open id="kwsec">
      <summary><h3 style="display:inline">Schlüsselwörter (${KEYWORDS.length})</h3></summary>
      <input type="search" id="kwq" placeholder="Schlüsselwort suchen, z. B. Hidden" style="margin:12px 0">
      <div class="lines" id="kwlist">${KEYWORDS.map(kwRow).join('')}</div>
    </details>`;
}

/* --- Wunschliste --- */
function viewWunsch() {
  // Ausbauziele: nur, was dir zu Turnierlisten fehlt. Deine Decks selbst
  // brauchen nichts davon – sie bestehen komplett aus deinem Bestand.
  const want = new Map();
  const add = (card, n, why) => {
    if (!card) return;
    const h = want.get(key(card)) ?? { card, n: 0, why: new Set() };
    h.n = Math.max(h.n, n); h.why.add(why); want.set(key(card), h);
  };
  const owned = new Set([...state.inv.owned.values()].filter(o => o.card.type === 'legend').map(o => key(o.card)));
  for (const m of metaDecks()) {
    // Nur Listen zu Legenden, die du hast – eine fehlende Legende ist kein Ausbau, sondern ein neues Deck.
    if (!owned.has(m.legendKey)) continue;
    const label = m.champion ?? m.name;
    for (const [k, need] of m.cards) {
      const card = state.db.byName.get(k);
      if (!card || isBanned(card)) continue;
      const have = state.inv.owned.get(k)?.qty ?? 0;
      if (have < need) add(card, need - have, label);
    }
  }

  const list = [...want.values()].sort((a, b) => b.why.size - a.why.size || b.n - a.n);
  const totalCards = list.reduce((s, x) => s + x.n, 0);

  return `
    <h2>Wunschliste</h2>
    <p class="sub">Ausbauziele: Karten, die dir zu Turnierlisten deiner Legenden fehlen. Deine Decks im Tab „Decks“
       brauchen davon nichts – das hier ist nur der Weg Richtung Profi-Liste. Karten, die mehrere Listen brauchen, stehen oben.</p>
    <div class="grid-stats">${kpi(list.length, 'verschiedene Karten')}${kpi(totalCards, 'Exemplare')}
      ${kpi(list.filter(x => x.why.size > 1).length, 'mehrfach gebraucht')}</div>
    ${list.length ? `<div class="lines">${list.map(x => `<div class="line missing"${cv(x.card)}>
        <span class="c">fehlt ${x.n}×</span><span class="n">${esc(cname(x.card))}
        <span class="tag" style="margin-left:6px">${[...x.why].slice(0, 3).map(esc).join(', ')}${x.why.size > 3 ? ' +' + (x.why.size - 3) : ''}</span></span>
        <span class="e">${ident(x.card)}</span></div>`).join('')}</div>
      <div class="row" style="margin-top:14px"><button class="btn" id="copyWish">Als Liste kopieren</button></div>`
    : '<div class="empty">Nichts offen – oder für deine Legenden liegen keine Turnierlisten vor.</div>'}`;
}

/* --- Teilen / Freunde --- */
function viewTeilen() {
  const friends = read(KEY.friends, []);
  return `
    <h2>Teilen &amp; Freunde</h2>
    <p class="sub">Deine Sammlung als Datei exportieren und Sammlungen von Freunden gegenprüfen –
       alles bleibt lokal auf deinem Gerät, es wird nichts hochgeladen.</p>
    <div class="cols">
      <div class="card">
        <h3 style="margin-top:0">Meine Sammlung exportieren</h3>
        <div class="row">
          <button class="btn primary" id="dlColl">Als .txt herunterladen</button>
          <button class="btn" id="copyColl">In Zwischenablage</button>
        </div>
      </div>
      <div class="card">
        <h3 style="margin-top:0">Eigene Decks sichern</h3>
        <p class="sub" style="margin:0 0 10px">Hochgeladene Listen und „Meine Decks“ liegen nur im Speicher dieses Browsers. Auf dem
          iPhone sind Safari und die App auf dem Homebildschirm getrennt, und Safari löscht Daten von Seiten, die man länger
          nicht geöffnet hat. Sichere deine Decks deshalb ab und zu als Datei.</p>
        <div class="row">
          <button class="btn primary" id="dlBackup">Sicherung herunterladen</button>
          <label class="btn">Sicherung laden<input type="file" id="backupFile" accept=".json,application/json" hidden></label>
        </div>
        ${state.backupNotice ? `<div class="notice" style="margin-top:10px">${state.backupNotice}</div>` : ''}
      </div>
      <div class="card">
        <h3 style="margin-top:0">Sammlung eines Freundes hinzufügen</h3>
        <input type="text" id="friendName" placeholder="Name" style="margin-bottom:10px">
        <textarea id="friendText" placeholder="Sammlung des Freundes einfügen…" style="min-height:120px"></textarea>
        <div class="row" style="margin-top:10px"><button class="btn primary" id="addFriend">Hinzufügen</button></div>
      </div>
    </div>
    ${friends.map(fr => {
      const { entries } = parseCollection(fr.text);
      const other = buildInventory(state.db, entries).owned;
      const theyHave = [...other.values()].filter(o => !state.inv.owned.has(key(o.card)));
      const youHave = [...state.inv.owned.values()].filter(o => !other.has(key(o.card)));
      return `<div class="card" style="margin-top:16px">
        <div class="row" style="justify-content:space-between">
          <b>${esc(fr.name)}</b>
          <div class="row"><span class="tag">${other.size} verschiedene Karten</span>
            <button class="btn sm" data-delfriend="${esc(fr.id)}">entfernen</button></div>
        </div>
        <div class="cols" style="margin-top:12px">
          <div><h3 style="margin-top:0">Hat ${theyHave.length} Karten, die dir fehlen</h3>
            <div class="lines">${theyHave.slice(0, 20).map(o => lineRow(o.qty, o.card)).join('') || '<div class="line">–</div>'}</div></div>
          <div><h3 style="margin-top:0">Du hast ${youHave.length} Karten, die ihm/ihr fehlen</h3>
            <div class="lines">${youHave.slice(0, 20).map(o => lineRow(o.qty, o.card)).join('') || '<div class="line">–</div>'}</div></div>
        </div></div>`;
    }).join('')}`;
}

/* ------------------------------------------------------------- Interaktion */
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); if (btn) { const t = btn.textContent; btn.textContent = 'Kopiert ✓'; setTimeout(() => btn.textContent = t, 1500); } }
  catch { download('riftbound.txt', text); }
}

document.addEventListener('click', async e => {
  // „Mehr“-Menü schließt bei Tipp daneben
  if (!e.target.closest('#moreSheet, #navMore')) $('#moreSheet')?.classList.add('hidden');
  // Kartenbild: schließen per ×, Tipp daneben; öffnen per Tipp auf eine Karte
  if (document.getElementById('cardModal')) {
    if (e.target.id === 'cardClose' || e.target.id === 'cardModal') return closeCard();
    // Tipp auf einen Ersatzvorschlag im Kartenfenster: dessen Bild zeigen
    const sv = e.target.closest('#cardModal [data-cardview]');
    const sc = sv && state.db.byName.get(sv.dataset.cardview);
    if (sc) showCard(sc);
    return;
  }
  const view = e.target.closest('[data-cardview]');
  if (view && !e.target.closest('button, a, input, select')) {
    const c = state.db.byName.get(view.dataset.cardview);
    if (c) return showCard(c, missingEntry(c, view));
  }
  const tileEl = e.target.closest('.tile[data-card]');
  if (tileEl) {
    const c = state.db.cards.find(x => x.id === tileEl.dataset.card);
    if (c) return showCard(c);
  }
  const t = e.target.closest('button, [data-card]');
  if (!t) return;

  if (t.id === 'navMore') {
    const sh = $('#moreSheet');
    sh.innerHTML = [...document.querySelectorAll('#nav button.more')].map(b =>
      `<button data-view="${b.dataset.view}" class="${b.dataset.view === state.view ? 'on' : ''}">${b.innerHTML}</button>`).join('');
    sh.classList.toggle('hidden');
    return;
  }
  if (t.dataset.view) { state.view = t.dataset.view; state.deckIdx = null; state.openList = null; state.metaNotice = null; return render(); }
  if (t.dataset.openlist) { state.openList = t.dataset.openlist; window.scrollTo(0, 0); return render(); }
  if (t.dataset.deckmode) { state.deckMode = t.dataset.deckmode; state.openList = null; state.deckIdx = null; return render(); }
  if (t.dataset.goto) {
    state.view = 'decks'; state.openList = null;
    if (t.dataset.goto === 'favs') { state.deckMode = 'favs'; state.deckIdx = null; }
    else { state.deckMode = 'mine'; const i = decks().findIndex(d => d.complete); state.deckIdx = i >= 0 ? i : 0; }
    return render();
  }
  if (t.dataset.eventgroup) { state.eventGroup = t.dataset.eventgroup; return render(); }
  if (t.dataset.fav) {
    const k = t.dataset.fav, f = favs();
    store(KEY.favs, f.includes(k) ? f.filter(x => x !== k) : [...f, k]);
    if (!f.includes(k)) state.favOpen = k;
    return render();
  }
  if (t.dataset.favopen) { state.favOpen = state.favOpen === t.dataset.favopen ? null : t.dataset.favopen; return render(); }
  if (t.id === 'favAdd') { const k = $('#favPick')?.value; if (k && !favs().includes(k)) { store(KEY.favs, [...favs(), k]); state.favOpen = k; } return render(); }
  if (t.id === 'backMeta') { state.openList = null; return render(); }
  if (t.dataset.pinlist) {
    const d = listById(t.dataset.pinlist);
    if (d) store(KEY.pins, [...pins().filter(p => p.id !== deckId(d)), snapshot(d, t.dataset.status)]);
    return render();
  }
  if (t.dataset.decktab) { state.deckTab = t.dataset.decktab; return render(); }
  if (t.dataset.copyideal) {
    const d = currentDeck(t.dataset.src);
    if (d) return copy(t.dataset.copyideal === 'arena' ? deckToArena(d) : deckToText(d), t);
  }
  if (t.dataset.copybuild) {
    const d = (t.dataset.src && currentDeck(t.dataset.src)) || detailDeck();
    if (d) return copy(t.dataset.copybuild === 'arena' ? deckToArena(buildOf(d)) : deckToText(buildOf(d)), t);
  }
  if (t.dataset.deck) { state.deckIdx = +t.dataset.deck; state.deckTab = 'auto'; return render(); }
  if (t.id === 'backDecks') { state.deckIdx = null; state.deckTab = 'auto'; return render(); }
  if (t.dataset.pin) {
    const d = detailDeck();
    if (d) store(KEY.pins, [...pins().filter(p => p.id !== deckId(d)), snapshot(d, t.dataset.pin)]);
    return render();
  }
  if (t.dataset.unpin) { store(KEY.pins, pins().filter(p => p.id !== t.dataset.unpin)); return render(); }
  if (t.dataset.pinupdate) {
    const d = currentDeck(t.dataset.pinupdate), old = pinOf(t.dataset.pinupdate);
    if (d && old) store(KEY.pins, pins().map(p => (p.id === old.id ? snapshot(d, old.status, old) : p)));
    return render();
  }
  if (t.dataset.pinstatus) {
    store(KEY.pins, pins().map(p => (p.id === t.dataset.pinstatus ? { ...p, status: p.status === 'spiele' ? 'baue' : 'spiele' } : p)));
    return render();
  }
  if (t.dataset.pinview) { state.pinView = { ...(state.pinView ?? {}), [t.dataset.pinview]: t.dataset.mode }; return render(); }
  if (t.dataset.pinopen) { state.pinOpen = state.pinOpen === t.dataset.pinopen ? null : t.dataset.pinopen; return render(); }

  if (t.id === 'doImport') {
    const txt = $('#importText').value.trim();
    if (!txt) return;
    applyCollection(txt); state.view = 'sammlung'; return render();
  }
  if (t.id === 'clearColl') {
    localStorage.removeItem(KEY.coll);
    state.entries = []; state.inv = { owned: new Map() }; state.decks = state.imported = state.lists = state.events = state.variants = null; state.unmatched = [];
    renderHead(); return render();
  }
  if (t.id === 'copyDeck') return copy(deckToText(detailDeck()), t);
  if (t.id === 'copyArena') return copy(deckToArena(detailDeck()), t);
  if (t.dataset.sidesave || t.dataset.sideclear) {
    const id = t.dataset.sidesave ?? t.dataset.sideclear;
    let side = [], html = 'Side Deck geleert.';
    if (t.dataset.sidesave) {
      const text = document.getElementById('side-' + id)?.value ?? '';
      const parsed = parseDeckList(text);
      // Ganze Deckliste eingefügt: nur den Sideboard-Abschnitt nehmen, sonst alle Zeilen
      const rowsIn = parsed.sideboard.length ? parsed.sideboard : parsed.entries;
      const unknown = [];
      const found = [];
      for (const e of rowsIn) {
        const c = resolve(state.db, e);
        const card = c ? (state.db.byName.get(key(c)) ?? c) : null;
        if (card) found.push({ card, count: e.qty }); else unknown.push(e.raw);
      }
      side = mergeSide(found).map(m => [key(m.card), m.count]);
      const n = side.reduce((s, [, c]) => s + c, 0);
      html = `Side Deck gespeichert: <b>${n} Karten</b>${unknown.length ? `. <b>Nicht erkannt:</b> ${unknown.slice(0, 5).map(esc).join(' · ')}` : ''}.`;
    }
    store(KEY.pins, pins().map(p => (p.id === id ? { ...p, side } : p)));
    state.sideNotice = { id, html };
    state.pinOpen = id;
    return render();
  }
  if (t.dataset.pinarena) {
    const p = pinOf(t.dataset.pinarena);
    if (p) return copy(deckToArena(pinAsDeck(p)), t);
  }
  if (t.id === 'dlColl') return download('riftbound-sammlung.txt', serializeCollection(state.entries));
  if (t.id === 'copyColl') return copy(serializeCollection(state.entries), t);
  if (t.id === 'copyWish') {
    return copy([...$('#view').querySelectorAll('.line.missing')].map(l =>
      l.querySelector('.c').textContent.replace('×', '') + ' ' + l.querySelector('.n').childNodes[0].textContent.trim()).join('\n'), t);
  }
  if (t.id === 'addMeta') {
    const text = $('#metaText').value.trim();
    if (!text) return;
    // Rückmeldung: was wurde erkannt? Ohne Namen nach der Legende benennen.
    const parsed = parseMetaList(text);
    const cnt = parsed.main.reduce((s, m) => s + m.count, 0);
    const name = $('#metaName').value.trim()
      || (parsed.legend ? `${championOf(parsed.legend, state.db.cards) ?? ''} – ${parsed.legend.name}`.replace(/^ – /, '') : 'Unbenanntes Deck');
    state.metaNotice = `Gespeichert: <b>${esc(name)}</b> – ${parsed.legend ? `Legende ${esc(parsed.legend.name)} ${parsed.guessed ? 'aus dem Champion abgeleitet (unten änderbar)' : 'erkannt'}` : '<b>keine Legende erkannt</b> – unten bei der Liste auswählen'},
      ${cnt} Hauptdeck-Karten${parsed.side.length ? `, Side Deck ${parsed.side.reduce((s, m) => s + m.count, 0)} Karten` : ''}${parsed.unknown.length ? `, <b>${parsed.unknown.length} Zeile(n) nicht erkannt:</b> ${parsed.unknown.slice(0, 5).map(esc).join(' · ')}` : ''}.`;
    const own = $('#metaOwn').checked;
    store(KEY.meta, [...read(KEY.meta, []), { id: String(Date.now()), name, text, own }]);
    state.decks = state.imported = state.lists = state.events = state.variants = null;
    return render();
  }
  if (t.dataset.renmeta) {
    const id = t.dataset.renmeta, saved = read(KEY.meta, []), m = saved.find(x => x.id === id);
    const name = m && prompt('Neuer Name für das Deck:', m.name)?.trim();
    if (!name) return;
    store(KEY.meta, saved.map(x => (x.id === id ? { ...x, name } : x)));
    store(KEY.pins, pins().map(p => (p.id === 'imp:' + id ? { ...p, title: name } : p)));
    state.decks = state.imported = state.lists = state.events = state.variants = null;
    return render();
  }
  if (t.dataset.pinimp) {
    const d = importedById(t.dataset.pinimp);
    if (d) store(KEY.pins, [...pins().filter(p => p.id !== deckId(d)), snapshot(d, t.dataset.status)]);
    return render();
  }
  if (t.dataset.openimp) {
    const i = decks().findIndex(d => d.imported?.id === t.dataset.openimp);
    if (i >= 0) { state.view = 'decks'; state.deckIdx = i; window.scrollTo(0, 0); }
    return render();
  }
  if (t.dataset.delmeta) {
    const saved = read(KEY.meta, []), m = saved.find(d => d.id === t.dataset.delmeta);
    if (!m || !confirm(`„${m.name}“ löschen? Du kannst sie danach unter „Zuletzt gelöscht“ wiederherstellen.`)) return;
    store(KEY.trash, [{ ...m, deletedAt: Date.now() }, ...read(KEY.trash, [])].slice(0, 30));
    store(KEY.meta, saved.filter(d => d.id !== m.id));
    state.decks = state.imported = state.lists = state.events = state.variants = null; return render();
  }
  if (t.dataset.restoremeta) {
    const trash = read(KEY.trash, []), m = trash.find(d => d.id === t.dataset.restoremeta);
    if (m) {
      const { deletedAt, ...list } = m;
      store(KEY.meta, [...read(KEY.meta, []).filter(d => d.id !== list.id), list]);
      store(KEY.trash, trash.filter(d => d.id !== list.id));
    }
    state.decks = state.imported = state.lists = state.events = state.variants = null; return render();
  }
  if (t.dataset.restorepin) {
    const p = pinOf(t.dataset.restorepin), id = p?.id.slice(4);
    // Original aus „Zuletzt gelöscht“ bevorzugen, sonst aus der angepinnten Fassung neu aufbauen
    const trash = read(KEY.trash, []), orig = trash.find(d => d.id === id);
    if (orig) { const { deletedAt, ...list } = orig; store(KEY.meta, [...read(KEY.meta, []), list]); store(KEY.trash, trash.filter(d => d.id !== id)); }
    else if (p) store(KEY.meta, [...read(KEY.meta, []), { id, name: p.title, text: pinToText(p), own: false, legend: p.legendKey }]);
    state.decks = state.imported = state.lists = state.events = state.variants = null; return render();
  }
  if (t.id === 'dlBackup') {
    const data = { app: 'riftbound-collection', version: 1, savedAt: new Date().toISOString(),
      lists: read(KEY.meta, []), pins: pins(), trash: read(KEY.trash, []) };
    return download(`riftbound-decks-${data.savedAt.slice(0, 10)}.json`, JSON.stringify(data, null, 1));
  }
  if (t.id === 'addFriend') {
    const name = $('#friendName').value.trim() || 'Freund';
    const text = $('#friendText').value.trim();
    if (!text) return;
    store(KEY.friends, [...read(KEY.friends, []), { id: String(Date.now()), name, text }]);
    return render();
  }
  if (t.dataset.delfriend) { store(KEY.friends, read(KEY.friends, []).filter(f => f.id !== t.dataset.delfriend)); return render(); }
});

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCard(); });

document.addEventListener('input', e => {
  if (e.target.id === 'kwq') {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#kwlist .kw').forEach(el => {
      el.style.display = !q || el.textContent.toLowerCase().includes(q) ? 'block' : 'none';
    });
    return;
  }
  const map = { fq: 'q', fset: 'set', fdomain: 'domain', ftype: 'type', frarity: 'rarity' };
  const k = map[e.target.id];
  if (!k) return;
  state.filter[k] = e.target.value;
  const box = $('.cards');
  if (!box) return render();
  const html = viewSammlung();
  $('#view').innerHTML = html;
  const el = $('#' + e.target.id);
  if (el) { el.focus(); if (el.setSelectionRange && el.type === 'search') el.setSelectionRange(el.value.length, el.value.length); }
});

document.addEventListener('change', e => {
  if (e.target.id === 'swapFrom' || e.target.id === 'swapTo') {
    state.swap[e.target.id === 'swapFrom' ? 'from' : 'to'] = e.target.value;
    return render();
  }
  if (e.target.id === 'deckBeginner') { store(KEY.deckView, { ...deckView(), beginner: e.target.checked }); return render(); }
  if (e.target.id === 'deckFilter' || e.target.id === 'deckSort') {
    store(KEY.deckView, { ...deckView(), [e.target.id === 'deckFilter' ? 'filter' : 'sort']: e.target.value });
    return render();
  }
  if (e.target.dataset?.legendfor) {
    const id = e.target.dataset.legendfor, legend = e.target.value || null;
    store(KEY.meta, read(KEY.meta, []).map(x => (x.id === id ? { ...x, legend } : x)));
    state.decks = state.imported = state.lists = state.events = state.variants = null;
    // Angepinnte Fassung auf die neue Legende umstellen
    const old = pinOf('imp:' + id), d = importedById(id);
    if (old && d) store(KEY.pins, pins().map(p => (p.id === old.id ? snapshot(d, old.status, old) : p)));
    return render();
  }
  if (e.target.id === 'backupFile') {
    const f = e.target.files?.[0];
    if (f) f.text().then(txt => {
      try {
        const data = JSON.parse(txt);
        if (data.app !== 'riftbound-collection' || !Array.isArray(data.lists)) throw new Error('keine Sicherung dieser App');
        // Zusammenführen statt Überschreiben: vorhandene Listen bleiben, fehlende kommen dazu.
        const lists = read(KEY.meta, []), ids = new Set(lists.map(m => m.id));
        const addLists = data.lists.filter(m => !ids.has(m.id));
        const pinIds = new Set(pins().map(p => p.id));
        const addPins = (data.pins ?? []).filter(p => !pinIds.has(p.id));
        store(KEY.meta, [...lists, ...addLists]);
        store(KEY.pins, [...pins(), ...addPins]);
        state.backupNotice = `Sicherung geladen: ${addLists.length} Liste(n) und ${addPins.length} angepinnte(s) Deck(s) hinzugefügt.`;
      } catch (err) { state.backupNotice = `Datei nicht lesbar: ${esc(err.message)}`; }
      state.decks = state.imported = state.lists = state.events = state.variants = null; render();
    });
    return;
  }
  if (e.target.id === 'metaFile') {
    const f = e.target.files?.[0];
    if (f) f.text().then(txt => { $('#metaText').value = txt; if (!$('#metaName').value) $('#metaName').value = f.name.replace(/\.[^.]+$/, ''); });
    return;
  }
  if (e.target.id !== 'importFile') return;
  const f = e.target.files?.[0];
  if (!f) return;
  f.text().then(txt => { applyCollection(txt); state.view = 'sammlung'; render(); });
});

/* -------------------------------------------------------------------- Start */
(async () => {
  state.db = await loadCards();
  // Turnierlisten sind optional: fehlt die Datei, baut die App ohne Meta-Daten.
  state.meta = await fetch('data/meta.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  // Community-Auswertung (Piltover Archive), ebenfalls optional
  state.community = await fetch('data/community.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  state.inv = { owned: new Map() };
  const saved = read(KEY.coll, null);
  if (saved) applyCollection(saved, false);
  renderHead();
  render();
  // Fehler nicht verschlucken: ohne Service Worker gibt es keinen Offline-
  // Betrieb und keine Installation auf dem Homebildschirm - das muss sichtbar
  // sein, statt still zu scheitern.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(err => {
      console.warn('Service Worker nicht registriert - App laeuft ohne Offline-Betrieb:', err.message);
    });
  }
})();
