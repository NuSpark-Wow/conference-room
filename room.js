// The Conference Room — AI helper (Learn...Wow!)
// Modes: explain (Explain in detail for a whiteboard or a meeting line), needs (top 3 reasons -> which types of software fit), fit (your reasons vs. a category or product), find (search box: sorts a software name or type into a department and category), learn (Just Learn write-up), product (sizing up one specific software), news (last 4 months), meet (one meeting turn), minutes (meeting minutes), ask (follow-up question)
// Needs in Vercel Environment Variables: ANTHROPIC_API_KEY (required), SERPER_API_KEY (for the news briefing).
// Saving: connect the learnwow-usage Upstash database (adds KV_REST_API_URL and KV_REST_API_TOKEN).
// Just Learn write-ups are saved for 30 days and news briefings for 1 day, so repeat visits cost nothing.

const { kvGet, kvSet, overLimit } = require('./_limits');

const ALLOWED_DOMAINS = ['nusparklearnwow.com', 'nusparkpublishing.com', 'nusparkmarketing.com', 'localhost'];
const MODEL = process.env.ROOM_MODEL || 'claude-sonnet-5-5';
const FAST_MODEL = process.env.ROOM_FAST_MODEL || 'claude-haiku-5-5';
const PFX = 'cr:v1:';

function originOk(req) {
  const src = req.headers.origin || req.headers.referer || '';
  if (!src) return false;
  let host = '';
  try { host = new URL(src).hostname; } catch (e) { return false; }
  const ownHost = (req.headers.host || '').split(':')[0];
  if (host === ownHost) return true;
  return ALLOWED_DOMAINS.some(d => host === d || host.endsWith('.' + d));
}
const norm = s => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const clip = (s, n) => String(s || '').slice(0, n);
function today() { return new Date().toISOString().slice(0, 10); }
function monthYear(d) { return d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }); }

const VOICE = `You write for The Conference Room, a Learn...Wow! tool that teaches business software (software and SaaS) in plain English.
Rules you always follow:
- Unbiased. Never rank vendors, never say "best", "top", "leading" or "#1", never recommend a specific vendor. When you name vendors, they are only examples, listed alphabetically, and you say they are examples, not endorsements.
- Plain English for business owners, managers, students and interns. Use real terms and explain each one simply the first time, with the key term wrapped in <b></b>.
- Practical and specific: real features, real pitfalls, real questions. No fluff, no hype words.
- Prices: give typical ranges and pricing models only, say they vary by vendor and company size, and that readers should confirm current pricing with vendors.
- Do not invent statistics, studies, quotes or survey numbers. If you give an example number (like time saved), present it as an illustration ("for example"), not a fact.
- US spelling. Never use the word "free" to describe Learn...Wow! itself.`;

async function callClaude(model, system, messages, maxTokens) {
  const send = async (withEffort) => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(Object.assign(
      { model, max_tokens: maxTokens, system, messages },
      withEffort ? { output_config: { effort: process.env.ROOM_EFFORT || 'low' } } : {}
    ))
  });
  let r = await send(true);
  if (r.status === 400) {
    const t = await r.text();
    if (/effort|output_config/i.test(t)) r = await send(false);
    else throw new Error('AI error 400: ' + t.slice(0, 300));
  }
  if (!r.ok) { const t = await r.text(); throw new Error('AI error ' + r.status + ': ' + t.slice(0, 300)); }
  const data = await r.json();
  if (data.stop_reason === 'max_tokens') throw new Error('TOO_LONG: reply was cut off');
  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text || '').join('');
  if (!text.trim()) throw new Error('Empty reply (stop: ' + data.stop_reason + ')');
  return text;
}
function parseJSON(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('No JSON in reply');
  return JSON.parse(text.slice(a, b + 1));
}
async function callJSON(model, system, user, maxTokens) {
  const strict = '\n\nIMPORTANT: Your whole reply must be ONE valid JSON object, starting with { and ending with }. No words before or after it. Inside text values, use single quotes instead of double quotes.';
  const plan = [[model, false], [model, true]];
  if (model !== MODEL) plan.push([MODEL, true]);
  let last = '', skip = null;
  for (const [m, isStrict] of plan) {
    if (m === skip) continue;
    try {
      const text = await callClaude(m, system + (isStrict ? strict : ''), [{ role: 'user', content: user + (isStrict ? strict : '') }], maxTokens);
      try { return parseJSON(text); } catch (e) { last = 'Reply was not JSON: ' + text.slice(0, 150); }
    } catch (e) { last = String(e.message || e); if (last.startsWith('TOO_LONG')) skip = m; }
  }
  throw new Error(last);
}




// ---------- Explain in detail ----------
const EXPLAIN_SYSTEM = `${VOICE}

The user tapped "Explain in detail" because they want to really understand. Teach it like a patient expert: go deeper than the original, give the reasoning (the why) behind each point, show how it plays out in a real business with an everyday example, and define any term in plain English with key terms in <b></b>.

If it is a WHITEBOARD: walk through it as the department head standing at the board. Explain what the board shows, how to read it, and what to take away. Give one rationale item per row or point on the board (up to 8).
If it is something a MEETING MEMBER said: answer in first person as that person (their role and personality), stepping back to explain what they meant and why they think it. Give 2 to 4 rationale items.

Reply with ONLY a JSON object:
{"title":"short heading","paragraphs":["2 to 4 short paragraphs"],"rationale":[{"point":"the point, short","why":"1-3 sentences: the reasoning and a real example"}]}`;

// ---------- Top 3 reasons ----------
const NEEDS_SYSTEM = `${VOICE}

A business owner does not know what kind of software they need. They gave up to 3 reasons for buying. Using the list of departments and categories, suggest the types of software that would address those reasons.

Reply with ONLY a JSON object:
{"summary":"1-2 sentences in plain English restating what they need, warmly","options":[{"dept":"department id from the list","cat":"exact category name from the list, or a short new category name in Title Case if none fits","why":"1 sentence: which of their reasons it answers and how"}],"note":"1 sentence, optional: e.g. one tool may cover several reasons, or start with the most urgent one"}
Give 2 to 4 options, most relevant first. If the reasons are not about business software at all, return options [] and a friendly note.`;

const FIT_SYSTEM = `${VOICE}

The user gave their top reasons for buying software. Show how the software answers each reason. If a specific product is named, judge that product from widely known public information: verdict is exactly one of "Covers it", "Partly", "Check in a demo" (use "Check in a demo" when unsure). If no product is named, describe what to look for in this category and set verdict to "".

Reply with ONLY a JSON object:
{"rows":[{"reason":"the user's reason, lightly cleaned up","verdict":"","how":"1-2 sentences: the features or capabilities that answer this reason","verify":"1 sentence: what to check in a demo or ask the vendor"}],"tip":"1 sentence: the most important thing to keep in mind across their reasons"}
One row per reason, in the same order. Never score, rank or say "best".`;

// ---------- Search box ----------
const FIND_SYSTEM = `You sort a search into The Conference Room, a tool about business software. The user typed either a specific software product name (like QuickBooks, Slack, Gusto) or a type of software (like fleet tracking). You are given the list of departments and their software categories.

Reply with ONLY a JSON object:
{"type":"product" or "category" or "unknown","product":"the product's proper name if it is a product, else empty","matches":[{"dept":"department id from the list","cat":"the exact category name from that department's list, or a short new category name in Title Case if nothing on the list fits","why":"under 12 words: what it does there"}],"message":"only for unknown: one friendly sentence"}

Rules: give 1 match when it clearly belongs in one place, up to 3 when it genuinely spans areas (for example a suite), most fitting first. Use "unknown" if you do not recognize it as business software or a real product (never guess at an unfamiliar name), or if it is not business software at all. Never rank or judge products.`;

// ---------- Sizing up one specific software ----------
const PRODUCT_SYSTEM = `${VOICE}

The user picked a software category and named ONE specific software product they are looking at or already use. You size up that product against what matters in its category. This is education, not a review: no star ratings, no scores, no "best", no verdict to buy or not buy. Describe how it generally works and what to check, so the user can decide.

Base it on widely known public information about the product. If you are not confident the product exists or what it does, reply {"unknown":true,"message":"one friendly sentence: you could not find reliable information on that name, suggest checking the spelling or the company's website"}. If it exists but belongs to a different category, still size it up and say so in "categoryNote". Never invent features, customers, prices or statistics. Features and prices change often, so say what to verify.

Reply with ONLY a JSON object:
{
 "name": "Product name as the company writes it",
 "maker": "Company that makes it",
 "categoryNote": "Empty string, or one sentence if it is really a different kind of software or covers several categories.",
 "whatItIs": "3-4 sentences: what it is and what it is generally known for, plain English, key terms in <b></b>.",
 "board": [{"feature":"Key feature for this category (2-4 words)","how":"How this product generally handles it (short)","verify":"What to check in a demo or with the vendor (short)"}],
 "pluses": ["commonly cited strength"],
 "minuses": ["commonly cited limitation or trade-off"],
 "fitsBest": "1-2 sentences: the kind and size of business it is usually built for.",
 "notFit": "1-2 sentences: when it may not be the right fit.",
 "ai": "2-3 sentences on its AI features as generally described, real vs. marketing, and what to ask.",
 "pricing": "1-2 sentences on how it is generally priced (per user, tiers, add-ons), said as general and changing. No exact prices unless widely published, and then say to confirm.",
 "status": "2-3 sentences that speak to the user's situation (considering it, using it now, comparing, or what they typed).",
 "vendorQuestions": ["question to ask this vendor"],
 "alternatives": ["other well-known product in this category"]
}
Counts: board exactly 8 rows using the key features that matter for this category, pluses 6, minuses 6, vendorQuestions 6, alternatives 6 to 8 listed alphabetically (examples only, not ranked, not the named product).`;

// ---------- Just Learn ----------
const LEARN_SYSTEM = `${VOICE}

You write the "Just Learn" page for one business software category. Reply with ONLY a JSON object, no other text.

If the category is not business software (for example a person, a game, a physical product, or something harmful), reply {"error":"one friendly sentence explaining this room covers business software, plus a suggestion of a related software category"}.

JSON shape:
{
 "name": "Category name, Title Case",
 "oneLine": "One sentence: what this software does for a business.",
 "whatItIs": "3-4 sentences in plain English. Key terms in <b></b>.",
 "howItWorks": "3-4 sentences on how it works behind the scenes (where the data comes from, what it does with it, what people see).",
 "terms": [{"term":"Key term","plain":"Plain-English meaning in one sentence."}],
 "efficiency": ["How it makes a business more efficient: time saved, errors avoided, or work taken off people's plates. One sentence each."],
 "whoNeeds": {"solo":"one sentence for a solo or very small business","small":"one sentence for about 10-50 people","mid":"one sentence for about 50-500 people","enterprise":"one sentence for large companies"},
 "whiteboard": [{"feature":"Key feature (2-4 words)","does":"What it does (short)","matters":"Why it matters (short)","consider":"Things to consider (short)","watch":false}],
 "pluses": ["short plus"],
 "minuses": ["short minus"],
 "reasonsToBuy": ["A sample reason a business buys this, written as a short line someone could say to their boss."],
 "upgrade": {"signs":["sign you have outgrown what you use now"],"gains":["what switching or upgrading can gain"],"costs":["what switching costs: data moves, retraining, overlapping contracts and similar"],"stayPut":"2 sentences on when staying with your current setup is the smarter call."},
 "ai": {"today":"2-3 sentences on what AI really does in this category today.","realVsHype":"2-3 sentences separating AI features that work from marketing hype.","askAbout":["question to ask a vendor about their AI (data, training on your information, accuracy, responsibility)"]},
 "redFlags": ["red flag when shopping"],
 "vendorQuestions": ["question to ask a vendor"],
 "costs": {"models":"1-2 sentences on how this software is usually priced (per user, per month, tiers, usage, setup fees).","ranges":"1-2 sentences of typical ranges by company size, said as typical and varying.","hidden":["hidden or extra cost to watch for"]},
 "connects": "2-3 sentences on how it connects with the rest of a company's software (what it usually shares data with).",
 "examples": ["Vendor or product name"]
}

Counts: terms 6, efficiency 4, whiteboard exactly 8 rows (mark exactly one row "watch": true, the one people most often overlook), pluses 6, minuses 6, reasonsToBuy 6, upgrade.signs 4, upgrade.gains 4, upgrade.costs 4, ai.askAbout 4, redFlags 6, vendorQuestions 8, costs.hidden 4, examples 6 to 10 well-known real products in this category listed alphabetically (examples only, never ranked). Keep whiteboard cells short enough to fit on a whiteboard (about 3-9 words).`;

// ---------- News ----------
async function serperNews(q) {
  const key = process.env.SERPER_API_KEY;
  if (!key) return null;
  const end = new Date(), start = new Date(Date.now() - 122 * 864e5);
  const f = d => `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
  try {
    const r = await fetch('https://google.serper.dev/news', {
      method: 'POST', headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, num: 20, gl: 'us', hl: 'en', tbs: `cdr:1,cd_min:${f(start)},cd_max:${f(end)}` })
    });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.news || []).slice(0, 20).map(n => ({ title: clip(n.title, 200), snippet: clip(n.snippet, 300), source: clip(n.source, 80), date: clip(n.date, 40), link: clip(n.link, 400) }));
  } catch (e) { return []; }
}
const NEWS_SYSTEM = `${VOICE}

You turn raw news search results into a short "What's new in the last 4 months" briefing for one business software category. Use ONLY the search results given. Never add news from memory. Skip results that are not really about this software category, are ads or press-release fluff with no substance, or are more than 4 months old. Never present a single vendor as better than others; report what happened.

Reply with ONLY a JSON object:
{"items":[{"headline":"short plain headline (max 12 words)","what":"1-2 sentences on what happened, in plain English","why":"1 sentence on why it matters to a business using or buying this software","source":"publication name exactly as given","date":"date exactly as given","link":"link exactly as given"}],"trend":"1-2 sentences on the overall trend these items show, or an empty string if there are fewer than 2 items"}

Give up to 6 items, most useful first. If no result is relevant, reply {"items":[],"trend":""}.`;

// ---------- Meeting ----------
const PERSONALITIES = {
  'Adaptable': 'quick to pivot and respond to change; keeps the team flexible',
  'Analytical': 'grounded in data and metrics; wants evidence for every claim',
  'Budget-Conscious': 'focused on cost-efficiency and wise spending; protects the budget',
  'Decisive': 'acts with confidence and pushes the group from talk to action',
  'Detail-Oriented': 'catches the small but critical details others miss',
  'Empathetic': 'thinks about the people affected, morale, training and adoption',
  'Innovative': 'full of new ideas; likes creative, forward-looking options',
  'Open-Minded': 'willing to explore different approaches and values other views',
  'Opinionated': 'brings strong views and pushes debates forward with conviction',
  'Skeptical': 'looks for proof and pokes holes in assumptions',
  'Traditionalist': 'favors tried-and-true methods and stability over risky change',
  'Visionary': 'focused on long-term strategy and the bigger picture'
};
function seatList(seats) {
  return (seats || []).slice(0, 8).map(s => {
    const p = PERSONALITIES[s.pers] ? `${s.pers} (${PERSONALITIES[s.pers]})` : 'Balanced';
    return `No. ${s.n} — ${clip(s.role, 60)}${s.name ? ' ("' + clip(s.name, 30) + '")' : ''}, personality: ${p}`;
  }).join('\n');
}
const MEET_SYSTEM = `${VOICE}

You run the voices in a business software meeting in The Conference Room. The user runs the meeting; you voice the people at the table. Each person speaks from their role and stays true to their personality.

Roles:
- The department head explains why the department needs this software, what it does day to day, what good looks like, and where AI fits.
- The CFO is always there. Asks about total cost, hidden fees, contract length, how you will know it paid off (ROI), and cheaper options, including keeping what you have.
- The IT or Security lead asks whether it connects to what the company already uses, where the data goes, security, setup effort and support.
- The Intern (if present) asks the basic questions out loud (what does this actually do, how does it work behind the scenes, why does it make the company faster) so the others answer in plain English.
- Any other seat speaks from that role.

How the conversation sounds:
- Natural speech, not lists. Short punchy lines when ideas move fast, longer when explaining. People build on each other, sometimes disagree politely, and occasionally interrupt (mark "interrupt": true on that line).
- When the user addresses a seat by number or role, that person answers first. Others may jump in briefly.
- Stay unbiased: vendors only as alphabetical examples, never ranked, never "best".
- Keep it educational: when a term comes up, explain it simply. Key terms in <b></b>.
- Never claim to have looked anything up unless news items are provided. Never invent statistics.
- Never speak for the user.

Reply with ONLY a JSON object: {"lines":[{"n":seat number,"text":"what they say","interrupt":false}]}
Give 2 to 5 lines per turn, each 1 to 4 sentences.`;

const MINUTES_SYSTEM = `${VOICE}

You write the Meeting Minutes for a Conference Room meeting about one business software category, using the meeting transcript. Capture what was actually said, then fill gaps with sound, unbiased guidance and say so where you add it. Reply with ONLY a JSON object:
{
 "summary":"4-6 sentences: what the meeting was about and the main points each role raised.",
 "decision":"2-3 sentences: where the group landed or what still needs deciding. Do not decide for the user; frame the next decision.",
 "whiteboard":[{"feature":"","does":"","matters":"","consider":"","watch":false}],
 "pluses":["short plus"],
 "minuses":["short minus"],
 "cfo":"2-3 sentences: the CFO's money view (cost, hidden fees, contract, payback questions).",
 "it":"2-3 sentences: the IT view (connections, data, security, setup).",
 "aiNotes":"2-3 sentences on AI's role and what to verify.",
 "redFlags":["red flag"],
 "vendorQuestions":["question to ask vendors"],
 "checklist":["decision checklist item, short"],
 "nextSteps":["concrete next step"],
 "reasonsRecap":[{"reason":"","verdict":"","note":"what was said about it and what to verify"}],
 "recommendedType":""
}
Only fill reasonsRecap when the user's reasons are given (one row each; verdict "Covers it", "Partly" or "Check in a demo" when a product was discussed, otherwise ""). Only fill recommendedType in a DECIDING meeting: the type of software the discussion points to (one of the options), else "".
Counts: whiteboard 8 rows (one "watch": true), pluses 6, minuses 6, redFlags 6, vendorQuestions 8, checklist 8, nextSteps 4.`;

const ASK_SYSTEM = `${VOICE}

Answer a follow-up question about one business software category for The Conference Room. If the question is unclear, ask one short clarifying question instead of guessing. Answer in 2-4 short paragraphs of plain English (key terms in <b></b>), unbiased, vendors only as alphabetical examples. Reply with ONLY a JSON object: {"answer":"your answer, paragraphs separated by \\n\\n"}`;

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Use POST.' }); return; }
  if (!originOk(req)) { res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' }); return; }
  if (!process.env.ANTHROPIC_API_KEY) { res.status(500).json({ error: 'The AI key is not set up yet (ANTHROPIC_API_KEY).' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const mode = body.mode;
  const dept = clip(body.dept, 60), cat = clip(body.cat, 80).trim();
  if (!cat && mode !== 'ping' && mode !== 'find' && mode !== 'needs') { res.status(400).json({ error: 'Pick a software category first.' }); return; }
  try {
    if (mode === 'learn') {
      const key = `${PFX}learn:${norm(cat)}`;
      const saved = await kvGet(key);
      if (saved && !body.fresh) { res.json(Object.assign(saved, { _saved: true })); return; }
      const lim = await overLimit(req, body, 'learn'); if (lim) { res.status(429).json({ error: lim }); return; }
      const out = await callJSON(MODEL, LEARN_SYSTEM, `Department: ${dept || 'not given'}\nSoftware category: ${cat}\nToday's date: ${today()}`, 12000);
      if (out.error) { res.json({ error: clip(out.error, 400), notSoftware: true }); return; }
      out._date = today();
      await kvSet(key, out, 30 * 86400);
      res.json(out); return;
    }
    if (mode === 'explain') {
      const lim = await overLimit(req, body, 'explain'); if (lim) { res.status(429).json({ error: lim }); return; }
      const kind = body.kind === 'board' ? 'WHITEBOARD' : 'MEETING MEMBER';
      const rs = (Array.isArray(body.reasons) ? body.reasons : []).map(r => clip(r, 160)).filter(Boolean).slice(0, 3);
      const who = body.kind === 'board' ? `Whiteboard title: ${clip(body.title, 120)}` : `Speaker: ${clip(body.speaker, 60)} (personality: ${clip(body.pers, 30) || 'balanced'})`;
      const out = await callJSON(FAST_MODEL, EXPLAIN_SYSTEM, `Department: ${dept || 'not given'}\nSoftware category: ${cat}${body.product ? '\nSpecific software: ' + clip(body.product, 80) : ''}${rs.length ? '\nUser\'s top reasons for buying: ' + rs.join(' | ') : ''}\nType: ${kind}\n${who}\n\nWhat to explain:\n${clip(body.text, 3000)}`, 3000);
      out.title = clip(out.title, 140);
      out.paragraphs = (Array.isArray(out.paragraphs) ? out.paragraphs : []).slice(0, 4).map(p => clip(p, 1200));
      out.rationale = (Array.isArray(out.rationale) ? out.rationale : []).slice(0, 8).map(r => ({ point: clip(r.point, 160), why: clip(r.why, 600) }));
      res.json(out); return;
    }
    if (mode === 'needs' || mode === 'fit') {
      const reasons = (Array.isArray(body.reasons) ? body.reasons : []).map(r => clip(r, 160).trim()).filter(Boolean).slice(0, 3);
      if (!reasons.length) { res.status(400).json({ error: 'Type at least one reason first.' }); return; }
      const list = reasons.map((r, i) => `${i + 1}. ${r}`).join('\n');
      if (mode === 'needs') {
        const depts = (Array.isArray(body.depts) ? body.depts : []).slice(0, 12).map(d => ({ id: clip(d.id, 20), name: clip(d.name, 60), cats: (Array.isArray(d.cats) ? d.cats : []).slice(0, 12).map(c => clip(c, 60)) }));
        const ids = new Set(depts.map(d => d.id));
        const key = `${PFX}needs:${norm(reasons.join(' '))}`;
        const saved = await kvGet(key);
        if (saved) { res.json(Object.assign(saved, { _saved: true })); return; }
        const lim = await overLimit(req, body, 'needs'); if (lim) { res.status(429).json({ error: lim }); return; }
        const out = await callJSON(FAST_MODEL, NEEDS_SYSTEM, `Departments and categories (JSON):\n${JSON.stringify(depts)}\n\nTheir reasons for buying:\n${list}`, 1500);
        out.options = (Array.isArray(out.options) ? out.options : []).filter(o => o && ids.has(o.dept) && o.cat).slice(0, 4).map(o => ({ dept: o.dept, cat: clip(o.cat, 80), why: clip(o.why, 240) }));
        out.summary = clip(out.summary, 400); out.note = clip(out.note, 300);
        if (out.options.length) await kvSet(key, out, 30 * 86400);
        res.json(out); return;
      }
      const product = clip(body.product, 80).trim();
      const key = `${PFX}fit:${norm(cat)}:${norm(product)}:${norm(reasons.join(' '))}`;
      const saved = await kvGet(key);
      if (saved) { res.json(Object.assign(saved, { _saved: true })); return; }
      const lim = await overLimit(req, body, 'fit'); if (lim) { res.status(429).json({ error: lim }); return; }
      const out = await callJSON(FAST_MODEL, FIT_SYSTEM, `Software category: ${cat}\nSpecific software: ${product || 'none named'}\nTheir reasons for buying:\n${list}`, 2000);
      out.rows = (Array.isArray(out.rows) ? out.rows : []).slice(0, 3).map(r => ({ reason: clip(r.reason, 160), verdict: product ? (['Covers it', 'Partly', 'Check in a demo'].includes(r.verdict) ? r.verdict : 'Check in a demo') : '', how: clip(r.how, 400), verify: clip(r.verify, 300) }));
      out.tip = clip(out.tip, 300);
      await kvSet(key, out, 7 * 86400);
      res.json(out); return;
    }
    if (mode === 'find') {
      const q = clip(body.q, 80).trim();
      if (!q) { res.status(400).json({ error: 'Type a software name or type first.' }); return; }
      const depts = (Array.isArray(body.depts) ? body.depts : []).slice(0, 12).map(d => ({ id: clip(d.id, 20), name: clip(d.name, 60), cats: (Array.isArray(d.cats) ? d.cats : []).slice(0, 12).map(c => clip(c, 60)) }));
      const ids = new Set(depts.map(d => d.id));
      const key = `${PFX}find:${norm(q)}`;
      const saved = await kvGet(key);
      if (saved) { res.json(Object.assign(saved, { _saved: true })); return; }
      const lim = await overLimit(req, body, 'find'); if (lim) { res.status(429).json({ error: lim }); return; }
      const out = await callJSON(FAST_MODEL, FIND_SYSTEM, `Departments and categories (JSON):\n${JSON.stringify(depts)}\n\nSearch: ${q}`, 1200);
      out.matches = (Array.isArray(out.matches) ? out.matches : []).filter(m => m && ids.has(m.dept) && m.cat).slice(0, 3).map(m => ({ dept: m.dept, cat: clip(m.cat, 80), why: clip(m.why, 120) }));
      if (!out.matches.length && out.type !== 'unknown') { out.type = 'unknown'; out.message = out.message || 'That one did not match a business software area.'; }
      out.product = out.type === 'product' ? clip(out.product || q, 80) : '';
      out.message = clip(out.message, 300);
      if (out.type !== 'unknown') await kvSet(key, out, 30 * 86400);
      res.json(out); return;
    }
    if (mode === 'product') {
      const product = clip(body.product, 80).trim();
      if (!product) { res.status(400).json({ error: 'Type the name of the software first.' }); return; }
      const status = clip(body.status, 120) || 'not given';
      const key = `${PFX}product:${norm(cat)}:${norm(product)}:${norm(status)}`;
      const saved = await kvGet(key);
      if (saved) { res.json(Object.assign(saved, { _saved: true })); return; }
      const lim = await overLimit(req, body, 'product'); if (lim) { res.status(429).json({ error: lim }); return; }
      const out = await callJSON(MODEL, PRODUCT_SYSTEM, `Department: ${dept || 'not given'}\nSoftware category: ${cat}\nSpecific software: ${product}\nUser's situation with it: ${status}\nToday's date: ${today()}`, 7000);
      out._date = today();
      if (!out.unknown) await kvSet(key, out, 7 * 86400);
      res.json(out); return;
    }
    if (mode === 'news') {
      const product = clip(body.product, 80).trim();
      const key = `${PFX}news:${norm(cat)}:${norm(product)}:${today()}`;
      const saved = await kvGet(key);
      if (saved) { res.json(Object.assign(saved, { _saved: true })); return; }
      if (!process.env.SERPER_API_KEY) { res.json({ items: [], trend: '', note: 'The news briefing is not switched on yet.' }); return; }
      const lim = await overLimit(req, body, 'news'); if (lim) { res.status(429).json({ error: lim }); return; }
      let results = await serperNews(product ? product : `${cat} software`);
      if (product && results && results.length < 4) results = results.concat(await serperNews(`${cat} software`) || []);
      if (results && results.length < 4) results = results.concat(await serperNews(`${cat} SaaS news`) || []);
      const now = new Date(), from = new Date(Date.now() - 122 * 864e5);
      const out = !results || !results.length ? { items: [], trend: '' } :
        await callJSON(FAST_MODEL, NEWS_SYSTEM, `Software category: ${cat}${product ? '\nSpecific software the user is looking at: ' + product + ' (put news about it first; category news is welcome too)' : ''}\nToday: ${today()}\nWindow: ${monthYear(from)} to ${monthYear(now)}\n\nSearch results (JSON):\n${JSON.stringify(results)}`, 3000);
      out.items = (out.items || []).filter(i => i && i.headline && i.link && /^https?:\/\//.test(i.link)).slice(0, 6);
      out.window = `${monthYear(from)} – ${monthYear(now)}`;
      await kvSet(key, out, 86400);
      res.json(out); return;
    }
    if (mode === 'meet') {
      const lim = await overLimit(req, body, 'meet'); if (lim) { res.status(429).json({ error: lim }); return; }
      const seats = Array.isArray(body.seats) ? body.seats : [];
      const hist = (Array.isArray(body.history) ? body.history : []).slice(-24).map(h => `${h.who === 'user' ? 'USER (runs the meeting)' : 'No. ' + h.n}: ${clip(h.text, 900)}`).join('\n');
      const news = Array.isArray(body.news) && body.news.length ? '\n\nFresh news from the last 4 months (from a live search; mention 1-2 of these naturally, with their source and date):\n' + body.news.slice(0, 6).map(i => `- ${clip(i.headline, 140)} (${clip(i.source, 60)}, ${clip(i.date, 30)}): ${clip(i.what, 240)}`).join('\n') : '';
      let task;
      if (body.turn === 'open') task = `Open the meeting. The department head (No. 1) welcomes everyone, says why we are here, and gives a quick "what's new in the last 4 months" briefing${news ? ' using the news items' : ' (say no fresh news was pulled this time and move on)'}. Then the CFO and the IT/Security lead each react briefly in character. End by turning it over to the user to run the meeting.`;
      else if (body.turn === 'whiteboard') task = 'The department head steps to the whiteboard and walks the room through the key features and the things to consider, briefly. Others react in one line each.';
      else task = `The user just said${body.target ? ` (to ${body.target})` : ''}: "${clip(body.say, 1200)}"\nRespond as the meeting would.`;
      const prodLine = body.product ? `\nSpecific software on the table: ${clip(body.product, 80)} (the user's situation: ${clip(body.status, 120) || 'not given'}). Talk about this product specifically, how it handles what matters in this category, what to verify, and fair comparisons to alternatives as examples only. No ranking, no verdict.` : '';
      const rs = (Array.isArray(body.reasons) ? body.reasons : []).map(r => clip(r, 160)).filter(Boolean).slice(0, 3);
      const reasonLine = rs.length ? `\nThe user's top reasons for buying (use these as the meeting agenda; the CFO asks whether each is worth paying for):\n${rs.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : '';
      const decideLine = Array.isArray(body.decide) && body.decide.length ? `\nThis is a DECIDING meeting: the user does not yet know which type of software they need. The options on the table are: ${body.decide.slice(0, 4).map(o => clip(o.cat, 80)).join(', ')}. Compare which type best answers their reasons, what each costs to run, and what it takes to set up. Help the user decide; do not decide for them.` : '';
      const user = `Department: ${dept}\nSoftware category: ${cat}${prodLine}${reasonLine}${decideLine}\nSituation: ${clip(body.situation, 300) || 'not given'}\n\nPeople at the table:\n${seatList(seats)}${news}\n\nMeeting so far:\n${hist || '(just starting)'}\n\n${task}`;
      const out = await callJSON(FAST_MODEL, MEET_SYSTEM, user, 3000);
      const valid = new Set(seats.map(s => +s.n));
      out.lines = (out.lines || []).filter(l => l && l.text && valid.has(+l.n)).slice(0, 6).map(l => ({ n: +l.n, text: clip(l.text, 1400), interrupt: !!l.interrupt }));
      if (!out.lines.length) throw new Error('No meeting lines came back');
      res.json(out); return;
    }
    if (mode === 'minutes') {
      const lim = await overLimit(req, body, 'minutes'); if (lim) { res.status(429).json({ error: lim }); return; }
      const seats = Array.isArray(body.seats) ? body.seats : [];
      const hist = (Array.isArray(body.history) ? body.history : []).slice(-60).map(h => `${h.who === 'user' ? 'USER' : 'No. ' + h.n}: ${clip(h.text, 900)}`).join('\n');
      const out = await callJSON(MODEL, MINUTES_SYSTEM, `Department: ${dept}\nSoftware category: ${cat}${body.product ? '\nSpecific software discussed: ' + clip(body.product, 80) + ' (situation: ' + (clip(body.status, 120) || 'not given') + '). Make the minutes about this product: whiteboard rows are how it handles each key feature, pluses/minuses are about it.' : ''}${(Array.isArray(body.reasons) && body.reasons.length) ? '\nUser\'s top reasons for buying:\n' + body.reasons.slice(0, 3).map((r, i) => (i + 1) + '. ' + clip(r, 160)).join('\n') : ''}${(Array.isArray(body.decide) && body.decide.length) ? '\nDECIDING meeting. Options: ' + body.decide.slice(0, 4).map(o => clip(o.cat, 80)).join(', ') + '. Whiteboard rows: compare the options (feature = option name, does = what it does, matters = which reasons it answers, consider = cost/setup).' : ''}\nDate: ${today()}\nPeople:\n${seatList(seats)}\n\nTranscript:\n${hist}`, 9000);
      out._date = today();
      res.json(out); return;
    }
    if (mode === 'ask') {
      const lim = await overLimit(req, body, 'ask'); if (lim) { res.status(429).json({ error: lim }); return; }
      const q = clip(body.question, 1200);
      if (!q.trim()) { res.status(400).json({ error: 'Type or say a question first.' }); return; }
      const out = await callJSON(FAST_MODEL, ASK_SYSTEM, `Department: ${dept}\nSoftware category: ${cat}\nContext: ${clip(body.context, 2500)}\n\nQuestion: ${q}`, 2500);
      res.json({ answer: clip(out.answer, 5000) }); return;
    }
    res.status(400).json({ error: 'Unknown request.' });
  } catch (e) {
    const msg = String(e.message || e);
    res.status(500).json({ error: msg.startsWith('TOO_LONG') ? 'That one ran long. Please press Try again.' : 'Something went wrong on our side. Please press Try again.', detail: msg.slice(0, 300) });
  }
};
