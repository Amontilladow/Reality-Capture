/* Mujax deterministic, zero-dependency matcher. Browser + Node ESM. */
// Strip accents, keep letters and digits only. Mujax is English only.
const clean = (value = '') => String(value)
  .toLocaleLowerCase()
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .replace(/\s+/g, ' ');

// Common question words carry no topic, so they must not count as a match on their own
// ("what is an NCR" must not match every entry that contains "what" and "is").
const STOP = new Set(('a an the is are was were be do does did can could should would will i me my we our you your it its this that these those ' +
  'to of in on at for from with by and or not what whats how where when why which who whom there here about please show tell give need want ' +
  'have has had get got use using make find open go').split(' '));

const words = (value) => clean(value).split(' ').filter(Boolean);
const contentWords = (value) => words(value).filter((w) => w.length > 1 && !STOP.has(w));
// True when `phrase` appears in `text` as whole words (never inside another word: "hi" is not in "this").
const hasPhrase = (text, phrase) => !!phrase && ` ${text} `.includes(` ${phrase} `);
const PRIORITY = { glossary: 0, faq: 1, flow: 2, page: 3 };
const HOW_TO = /^(how (do|can|to|should|would) |how i |steps to |walk me through )/;
const get = (obj, path) => String(path || '').split('.').reduce((v, k) => (v == null ? undefined : v[/^\d+$/.test(k) ? Number(k) : k]), obj);
const fill = (template, values = {}) => String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => values[k] ?? '');
const list = (v) => (Array.isArray(v) ? v : []);
function detectLang() { return 'en'; }

// Score one entry against the question. A whole-phrase hit scores high; otherwise each shared topic
// word adds 2 and each synonym adds 1.
function scoreEntry(query, entry, synonyms = {}) {
  const q = clean(query);
  const tokens = new Set(contentWords(q));
  let score = 0;
  const terms = [entry.name, entry.term, entry.question, entry.title, ...list(entry.variants), ...list(entry.keywords)];
  for (const term of terms) {
    const t = clean(term);
    if (!t) continue;
    if (q === t) score = Math.max(score, 10);
    else if (hasPhrase(q, t)) score = Math.max(score, t.length > 3 ? 7 : 5);
    else if (hasPhrase(t, q) && q.length > 3) score = Math.max(score, 6);
  }
  const seen = new Set();
  for (const term of terms) {
    for (const w of contentWords(term)) {
      if (seen.has(w)) continue;
      if (tokens.has(w)) { score += 2; seen.add(w); }
      else for (const syn of list(synonyms[w])) if (tokens.has(clean(syn))) { score += 1; seen.add(w); break; }
    }
  }
  return score;
}

// Words that change what is being asked, so matching the topic alone is not an answer
// ("why can't I create an RFI" is not "how to create an RFI").
const TWIST = /\b(why|cannot|can t|won t|don t|doesn t|didn t|isn t|unable|not|instead|without|difference|vs|versus)\b/;

// True when the entry covers everything the question asks about. A match on one word of a longer question
// ("why can't my subcontractor see the RFI" against the RFI definition) is not covered.
function covers(query, entry, synonyms) {
  const q = clean(query);
  const terms = [entry.name, entry.term, entry.question, entry.title, ...list(entry.variants), ...list(entry.keywords)];
  if (terms.some((t) => clean(t) === q)) return true;
  if (TWIST.test(q)) return false;
  const known = new Set(terms.flatMap(contentWords));
  const near = (w) => list(synonyms[w]).some((s) => known.has(clean(s))) || [...known].some((k) => list(synonyms[k]).map(clean).includes(w));
  return contentWords(q).every((w) => known.has(w) || near(w));
}

export function createMascot(knowledge, options = {}) {
  const k = knowledge || {};
  const meta = k.meta || {};
  const synonyms = meta.synonyms || {};
  const threshold = Number(meta.confidence_threshold || 6);
  const suggestionThreshold = Number(meta.suggestion_threshold || 3);
  const mascotName = (lang) => meta.mascot_name?.[lang] || 'Mujax';
  const nameVar = options.userName ? ` ${options.userName}` : '';
  const copy = (key, lang, vars = {}) => fill(k.persona?.[key]?.[lang], { mascot: mascotName(lang), name: nameVar, support_email: meta.support_email || '', ...vars });
  const pathFor = (page, ctx = {}) => {
    const p = ctx.projectId ? (page.path_in_project || page.path) : page.path;
    if (!p) return null;
    return p.replace(':projectId', encodeURIComponent(ctx.projectId || ''));
  };
  const result = (kind, text, extra = {}) => ({ kind, text, ...extra });
  const open = (id, ctx = {}) => {
    const p = list(k.pages).find((x) => x.id === id);
    if (!p) return null;
    const url = pathFor(p, ctx);
    return url ? { id: p.id, name: p.name, url, group: p.group } : null;
  };
  const scoreAll = (q, entries) => entries.map((item) => ({ item, score: scoreEntry(q, item, synonyms) })).sort((a, b) => b.score - a.score);
  // Phrase-only match for small talk and intents: a loose word overlap must never trigger these.
  const phraseHit = (q, entry) => [...list(entry.keywords), ...list(entry.variants)].some((x) => hasPhrase(clean(q), clean(x)));
  const articleLink = (slug) => (slug && meta.help_article_link ? meta.help_article_link.replace('{slug}', slug) : null);

  async function live(item, ctx, lang) {
    if (item.needs_project && !ctx.projectId) return result('suggest', copy('need_project', lang, { page: item.page || 'this project' }), { link: '/projects', helpLink: meta.help_page });
    if (!options.fetchJson) return result('fallback', copy('live_error', lang));
    try {
      const endpoint = item.endpoint.replace('{projectId}', encodeURIComponent(ctx.projectId || ''));
      const data = await options.fetchJson(endpoint);
      const values = {};
      for (const [key, path] of Object.entries(item.values || {})) values[key] = get(data, path);
      const zero = item.zero_when && Number(values[item.zero_when] || 0) === 0;
      const template = zero ? (item.zero_template?.[lang] || item.template?.[lang]) : item.template?.[lang];
      return result('live', fill(template, values), { id: item.id, page: item.page, link: item.page ? open(item.page, ctx)?.url : null });
    } catch {
      return result('fallback', copy('live_error', lang));
    }
  }

  async function ask(question, ctx = {}) {
    const q = String(question || '').trim();
    const lang = detectLang(q, ctx.lang);
    if (!q) return result('fallback', copy('fallback', lang));
    const cq = clean(q);
    const intent = k.persona?.intents || {};
    const said = (type) => list(intent[type]).some((x) => cq === clean(x) || hasPhrase(cq, clean(x)));
    if (said('handoff')) return result('handoff', copy('handoff', lang), { link: meta.support_page });
    if (said('thanks')) return result('thanks', copy('thanks_reply', lang));
    if (said('goodbye')) return result('goodbye', copy('goodbye', lang));
    if (said('greeting') && words(cq).length <= 3) return this_greeting(lang);
    const small = list(k.persona?.smalltalk).find((e) => phraseHit(q, e));
    if (small) {
      const now = new Date();
      const clock = {
        time: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
        today: now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      };
      return result('smalltalk', fill(small[lang] || small.en, { mascot: mascotName(lang), ...clock }), { id: small.id });
    }
    // Live answers (counts from the user's own data) fire only on a whole-phrase variant, never on a loose keyword
    // such as "notifications" or "priority", which also appear in ordinary how-to questions.
    const liveHit = list(k.live_data).find((e) => list(e.variants).some((x) => hasPhrase(cq, clean(x))));
    if (liveHit) return live(liveHit, ctx, lang);
    const flows = scoreAll(q, list(k.flows));
    // "How do I …" asks for steps: give a matching step-by-step guide a lead over a definition or a page.
    if (HOW_TO.test(cq) && flows[0] && flows[0].score >= suggestionThreshold) flows[0].score += 3;
    const faqs = scoreAll(q, list(k.faq));
    const glossary = scoreAll(q, list(k.glossary));
    const pages = scoreAll(q, list(k.pages)).filter((x) => !(x.item.admin_only && !ctx.isAdmin));
    const best = [
      { kind: 'flow', top: flows[0] }, { kind: 'faq', top: faqs[0] },
      { kind: 'glossary', top: glossary[0] }, { kind: 'page', top: pages[0] },
    ].filter((x) => x.top && x.top.score >= threshold)
      // Equal scores: a defined term beats a how-to, a how-to beats a page ("what is RFI" explains it, not opens the RFI page).
      .sort((a, b) => b.top.score - a.top.score || PRIORITY[a.kind] - PRIORITY[b.kind])[0];
    // needsAi: this is the best built-in answer, but AI (when it is available) should answer instead.
    const unsure = best && !covers(q, best.top.item, synonyms) ? { needsAi: true } : {};
    if (best?.kind === 'flow') {
      const f = best.top.item;
      return result('flow', f.summary || f.title, { id: f.id, title: f.title, steps: f.steps || [], watchOut: f.watch_out || [], link: articleLink(f.help_article), helpLink: meta.help_page, page: f.page, ...unsure });
    }
    if (best?.kind === 'faq') {
      const f = best.top.item;
      return result('faq', (lang === 'ar' && f.answer_ar) || f.answer, { id: f.id, title: f.question, link: articleLink(f.help_article), helpLink: meta.help_page, page: f.page, ...unsure });
    }
    if (best?.kind === 'glossary') {
      const g = best.top.item;
      return result('glossary', g.definition, { id: g.id, title: g.term, ...unsure });
    }
    if (best?.kind === 'page') {
      const p = best.top.item;
      if (p.needs_project && !ctx.projectId) return result('suggest', copy('need_project', lang, { page: p.name }), { suggestions: [{ id: p.id, label: p.name }], helpLink: meta.help_page, ...unsure });
      return result('page', p.purpose || p.name, { id: p.id, title: p.name, link: pathFor(p, ctx), page: p.id, ...unsure });
    }
    const suggestions = [...flows.slice(0, 2), ...faqs.slice(0, 2), ...pages.slice(0, 2)]
      .filter((x) => x.score >= suggestionThreshold)
      .slice(0, 4)
      .map((x) => ({ id: x.item.id, label: x.item.title || x.item.question || x.item.name || x.item.term }));
    if (suggestions.length) return result('suggest', copy('did_you_mean', lang), { suggestions, helpLink: meta.help_page, needsAi: true });
    options.onUnanswered?.(q);
    return result('fallback', copy('fallback', lang), { helpLink: meta.help_page, needsAi: true });
  }

  function this_greeting(lang) {
    const variants = list(k.persona?.greeting?.[lang]);
    return result('greeting', fill(variants[0] || copy('fallback', lang), { name: nameVar, mascot: mascotName(lang) }));
  }

  return {
    ask,
    open,
    async greet(ctx = {}) {
      const lang = ctx.lang || 'en';
      if (ctx.returning) {
        const p = list(k.live_data).find((x) => x.id === 'workspace-summary');
        if (p) {
          const liveResult = await live(p, ctx, lang);
          return result('greeting', copy('greeting_returning', lang, { live_summary: liveResult.text }));
        }
      }
      return this_greeting(lang);
    },
    tip(pageId, ctx = {}) {
      const tips = list(k.persona?.tips).filter((x) => !pageId || x.page === pageId);
      const t = tips[Math.floor(Math.random() * tips.length)];
      return t ? { id: t.id, text: t[ctx.lang || 'en'], page: t.page } : null;
    },
    // Ids of the entries that best fit the question, for the AI to answer from.
    retrieve(query, n = 6) {
      return scoreAll(query, [...list(k.faq), ...list(k.flows), ...list(k.glossary)])
        .filter((x) => x.score > 0).slice(0, n).map((x) => x.item.id);
    },
    // An AI answer in the panel's own shape: with buttons for the pages it names.
    aiResult(text, ctx = {}) {
      const said = ` ${clean(text)} `;
      const suggestions = list(k.pages)
        .filter((p) => !(p.admin_only && !ctx.isAdmin) && said.includes(` ${clean(p.name)} `) && open(p.id, ctx) && !(p.needs_project && !ctx.projectId))
        .sort((a, b) => said.indexOf(` ${clean(a.name)} `) - said.indexOf(` ${clean(b.name)} `))
        .slice(0, 2).map((p) => ({ id: p.id, label: p.name }));
      return result('ai', text, { suggestions, helpLink: meta.help_page, watchOut: ['Written by AI from the M4OS guides. Check the Help Centre if it matters.'] });
    },
    search(query, _context, n = 5) {
      const tag = (kind, entries) => scoreAll(query, entries).map((x) => ({ ...x, kind }));
      return [...tag('page', k.pages || []), ...tag('faq', k.faq || []), ...tag('flow', k.flows || []), ...tag('glossary', k.glossary || [])]
        .filter((x) => x.score >= 3).sort((a, b) => b.score - a.score).slice(0, n)
        .map((x) => ({ id: x.item.id, score: x.score, title: x.item.name || x.item.title || x.item.question || x.item.term, kind: x.kind }));
    },
  };
}
