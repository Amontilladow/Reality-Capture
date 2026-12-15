/* Mujax deterministic, zero-dependency matcher. Browser + Node ESM. */
const clean = (value='') => String(value).toLocaleLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[ً-ٰٟ]/g,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/[^\\p{L}\\p{N}]+/gu,' ').trim().replace(/\\s+/g,' ');
const words = value => clean(value).split(' ').filter(Boolean);
const get = (obj,path) => String(path||'').split('.').reduce((v,k)=>v==null?undefined:v[ /^\\d+$/.test(k) ? Number(k) : k ],obj);
const fill = (template, values={}) => String(template||'').replace(/\\{([a-zA-Z0-9_]+)\\}/g,(_,k)=>values[k] ?? '—');
const list = v => Array.isArray(v) ? v : [];
function detectLang(text, forced) { if(forced==='ar'||forced==='en') return forced; return /[\\u0600-\\u06ff]/.test(text) ? 'ar' : 'en'; }
function scoreEntry(query, entry, synonyms={}) {
  const q=clean(query), tokens=new Set(words(q)); let score=0;
  const terms=[entry.name,entry.term,entry.question,entry.title,entry.id,...list(entry.variants),...list(entry.keywords)];
  for(const term of terms){const t=clean(term);if(!t)continue;if(q===t)score=Math.max(score,10);else if(q.includes(t)||t.includes(q))score=Math.max(score, t.length>3?7:5);for(const w of words(t)){if(tokens.has(w))score+=2;for(const syn of list(synonyms[w]))if(tokens.has(clean(syn)))score+=1;}}
  return score;
}
export function createMascot(knowledge, options={}) {
  const k=knowledge||{}, meta=k.meta||{}, synonyms=meta.synonyms||{};
  const langOf=(q,ctx={})=>detectLang(q,ctx.lang);
  const copy=(key,lang,vars={})=>fill(k.persona?.[key]?.[lang],{mascot:meta.mascot_name?.[lang]||'Mujax',support_email:meta.support_email||'',...vars});
  const pathFor=(page,ctx={})=>{let p=ctx.projectId?(page.path_in_project||page.path):page.path;if(!p)return null;return p.replace(':projectId',encodeURIComponent(ctx.projectId||''));};
  const result=(kind,text,extra={})=>({kind,text,...extra});
  const open=(id,ctx={})=>{const p=list(k.pages).find(x=>x.id===id);if(!p)return null;const url=pathFor(p,ctx);return url?{id:p.id,name:p.name,url,group:p.group}:null;};
  const scoreAll=(q,entries)=>entries.map(item=>({item,score:scoreEntry(q,item,synonyms)})).sort((a,b)=>b.score-a.score);
  async function live(item,ctx,lang){
    if(item.needs_project&&!ctx.projectId)return result('suggest',copy('need_project',lang,{page:item.page||'this project'}),{link:'/projects',helpLink:meta.help_page});
    if(!options.fetchJson)return result('fallback',copy('live_error',lang));
    try{const endpoint=item.endpoint.replace('{projectId}',encodeURIComponent(ctx.projectId||''));const data=await options.fetchJson(endpoint);const values={};for(const [key,path] of Object.entries(item.values||{}))values[key]=get(data,path);const zero=item.zero_when&&Number(values[item.zero_when]||0)===0;return result('live',fill(zero?(item.zero_template?.[lang]||item.template?.[lang]):item.template?.[lang],values),{page:item.page,link:item.page?open(item.page,ctx)?.url:null});}
    catch{return result('fallback',copy('live_error',lang));}
  }
  async function ask(question,ctx={}){
    const q=String(question||'').trim();const lang=langOf(q,ctx);if(!q)return result('fallback',copy('fallback',lang));
    const intent=k.persona?.intents||{};
    for(const type of ['greeting','thanks','goodbye','handoff'])if(list(intent[type]).some(x=>clean(q)===clean(x)||clean(q).includes(clean(x))))return result(type==='handoff'?'handoff':type, type==='handoff'?copy('handoff',lang):copy(type==='thanks'?'thanks_reply':type,lang),{link:type==='handoff'?meta.support_page:undefined});
    const small=scoreAll(q,list(k.persona?.smalltalk));if(small[0]?.score>=6)return result('smalltalk',fill(small[0].item[lang],{mascot:meta.mascot_name?.[lang]||'Mujax'}));
    const liveMatches=scoreAll(q,list(k.live_data));if(liveMatches[0]?.score>=Number(meta.confidence_threshold||6))return live(liveMatches[0].item,ctx,lang);
    const flows=scoreAll(q,list(k.flows));if(flows[0]?.score>=Number(meta.confidence_threshold||6)){const f=flows[0].item;return result('flow',f.title||f.question||f.id,{steps:f.steps||[],watchOut:f.watch_out||[],link:f.help_article?meta.help_article_link?.replace('{slug}',f.help_article):null,helpLink:meta.help_page,page:f.page});}
    const faqs=scoreAll(q,list(k.faq));if(faqs[0]?.score>=Number(meta.confidence_threshold||6)){const f=faqs[0].item;return result('faq',f.answer||f.summary||f.question,{title:f.question||f.title,link:f.help_article?meta.help_article_link?.replace('{slug}',f.help_article):null,helpLink:meta.help_page,page:f.page});}
    const glossary=scoreAll(q,list(k.glossary));if(glossary[0]?.score>=Number(meta.confidence_threshold||6)){const g=glossary[0].item;return result('glossary',g.definition||g.meaning,{title:g.term});}
    const pages=scoreAll(q,list(k.pages)).filter(x=>!(x.item.admin_only&&!ctx.isAdmin));if(pages[0]?.score>=Number(meta.confidence_threshold||6)){const p=pages[0].item;const url=pathFor(p,ctx);if(p.needs_project&&!ctx.projectId)return result('suggest',copy('need_project',lang,{page:p.name}),{suggestions:[{id:p.id,label:p.name}],helpLink:meta.help_page});return result('page',p.purpose||p.name,{title:p.name,link:url,page:p.id});}
    const suggestions=[...flows.slice(0,2),...faqs.slice(0,2),...pages.slice(0,2)].filter(x=>x.score>=Number(meta.suggestion_threshold||3)).slice(0,4).map(x=>({id:x.item.id,label:x.item.title||x.item.question||x.item.name||x.item.term}));
    if(suggestions.length)return result('suggest',copy('did_you_mean',lang),{suggestions,helpLink:meta.help_page});
    options.onUnanswered?.(q);return result('fallback',copy('fallback',lang),{helpLink:meta.help_page});
  }
  return {
    ask,
    open,
    async greet(ctx={}){const lang=ctx.lang||'en';if(ctx.returning){const p=list(k.live_data).find(x=>x.id==='workspace-summary');if(p){const liveResult=await live(p,ctx,lang);return result('greeting',copy('greeting_returning',lang,{live_summary:liveResult.text}));}}const variants=list(k.persona?.greeting?.[lang]);return result('greeting',fill(variants[0]||copy('fallback',lang),{name:options.userName?' '+options.userName:'',mascot:meta.mascot_name?.[lang]||'Mujax'}));},
    tip(pageId,ctx={}){const tips=list(k.persona?.tips).filter(x=>!pageId||x.page===pageId);const t=tips[Math.floor(Math.random()*tips.length)];return t?{id:t.id,text:t[ctx.lang||'en'],page:t.page}:null;},
    search(query,ctx={},n=5){return [...scoreAll(query,k.pages||[]),...scoreAll(query,k.faq||[]),...scoreAll(query,k.flows||[]),...scoreAll(query,k.glossary||[])].filter(x=>x.score>=3).sort((a,b)=>b.score-a.score).slice(0,n).map(x=>({id:x.item.id,score:x.score,title:x.item.name||x.item.title||x.item.question||x.item.term,kind:(k.pages||[]).includes(x.item)?'page':(k.faq||[]).includes(x.item)?'faq':(k.flows||[]).includes(x.item)?'flow':'glossary'}));}
  };
}
