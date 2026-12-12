// ✨ Magic Write (v2.3, like Canva's): words for titles, hooks, captions, calls to action and descriptions from a
// short prompt. Offline by default: a built-in writer fills tested patterns with the prompt's topic (English or
// Tagalog), so it works anywhere with no download. When the local AI is already loaded, or Claude is set up with
// your own key (and offline-only mode is off), it asks that instead, and falls back to the built-in writer.
import { offlineOnly } from './offline.js';

export const KINDS = { title: 'Title', hook: 'Hook (first 3 seconds)', caption: 'Social caption', cta: 'Call to action', description: 'Description' };
export const TONES = { friendly: 'Friendly', professional: 'Professional', fun: 'Fun', bold: 'Bold', inspiring: 'Inspiring' };
export const LANGS = { en: 'English', tl: 'Tagalog' };

const STOP = new Set('a an the and or but of for to in on at by with about my our your this that these those is are was were be make create write video videos title titles caption captions hook hooks cta description some please me us i we it its for into from how what why'.split(' '));
/** The topic of a prompt: its meaningful words, in their original order (keeps a quoted phrase as it is). */
export function topicOf(prompt) {
  const q = String(prompt || '').match(/["“]([^"”]+)["”]/); if (q) return q[1].trim();
  // trim filler from both ends only, so 'beach trip to Palawan' keeps its 'to'
  const words = String(prompt || '').replace(/[^\p{L}\p{N}\s'’-]/gu, ' ').split(/\s+/).filter(Boolean);
  while (words.length && STOP.has(words[0].toLowerCase())) words.shift();
  while (words.length && STOP.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.slice(0, 6).join(' ') || 'your story';
}
// title case, with the small words in lower case (except the first)
const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'with', 'ng', 'sa', 'at', 'ang', 'mga']);
const cap = (s) => s.split(' ').map((w, i) => (i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
const pick = (arr, seed, n) => { const out = [], a = arr.slice(); let s = seed; while (a.length && out.length < n) { s = (s * 9301 + 49297) % 233280; out.push(a.splice(s % a.length, 1)[0]); } return out; };

const EN = {
  title: { friendly: ['{T}', 'All About {T}', 'Our {T} Story', 'A Day of {T}', '{T}, Made Simple'], professional: ['{T}: What You Need to Know', 'The Complete Guide to {T}', '{T} Explained', '5 Key Facts About {T}', '{T} in 60 Seconds'], fun: ['{T} Like Never Before! 🎉', 'Wait… {T}?! 😲', 'Best {T} Ever 🙌', '{T} Time! ✨', 'Okay but {T} 😍'], bold: ['{TU}', 'THE {TU} YOU NEED', 'NO MORE BORING {TU}', '{TU}. DONE RIGHT.', 'THIS IS {TU}'], inspiring: ['The Beauty of {T}', 'Why {T} Matters', 'Finding Joy in {T}', '{T}: A New Beginning', 'Dream Big with {T}'] },
  hook: { friendly: ['Here’s something you’ll love about {t}…', 'Can I show you my favourite {t}?', 'You have to see this {t}'], professional: ['Most people get {t} wrong. Here’s why.', 'In the next minute you’ll learn {t}.', 'One thing about {t} nobody tells you'], fun: ['Stop scrolling if you love {t} 🛑', 'POV: you just discovered {t} 😳', 'Wait for it… {t} 👀'], bold: ['You’re doing {t} wrong.', 'Forget everything you know about {t}.', 'This {t} changes everything.'], inspiring: ['What if {t} could change your day?', 'This is your sign to try {t}.', 'Every great story starts with {t}.'] },
  caption: { friendly: ['Sharing a little {t} with you today 💛', 'Had the best time with {t}! Which part is your favourite?', '{T} vibes all day ☀️'], professional: ['A quick look at {t}: the essentials in one video.', 'Everything you need to know about {t}, in under a minute.', 'Save this for later: {t}, step by step.'], fun: ['{T} hits different 😎✨', 'Not me obsessing over {t} again 🙈', 'Tag someone who needs this {t} 👇'], bold: ['{TU}. That’s it. That’s the post.', 'The {t} you didn’t know you needed.', 'Level up your {t}. Now.'], inspiring: ['Small steps, big dreams: {t} 🌱', 'Here’s to more {t} and less worry ✨', 'Let {t} remind you how far you’ve come.'] },
  cta: { friendly: ['Follow for more {t}!', 'Tell me what you think in the comments 💬', 'Share this with a friend who loves {t}'], professional: ['Subscribe for weekly {t} tips', 'Visit the link in bio to learn more', 'Book your {t} today'], fun: ['Smash that like if you love {t} 💥', 'Follow for daily {t} ✨', 'Don’t forget to share! 🙌'], bold: ['SHOP {TU} NOW', 'GET YOURS TODAY', 'JOIN NOW'], inspiring: ['Start your {t} journey today', 'Join us and make it happen', 'Your next chapter starts here'] },
  description: { friendly: ['In this video I share {t}: the fun parts, the surprises and what I learned. Let me know your favourite moment in the comments!'], professional: ['This video covers {t}: what it is, why it matters and how to get started. Timestamps and links are below.'], fun: ['{T} but make it fun 🎉 Watch till the end for the best part!'], bold: ['{T}. No fluff, just what works. Watch now.'], inspiring: ['A short film about {t}, and the moments that make it worth it. Thank you for watching.'] },
};
const TL = {
  title: ['{T}', 'Ang Aming {T}', 'Tungkol sa {T}', '{T}: Ang Kuwento', 'Isang Araw ng {T}'],
  hook: ['Huwag munang mag-scroll, panoorin ito: {t}!', 'Alam mo ba ito tungkol sa {t}?', 'Hintayin mo ang dulo, {t} 👀'],
  caption: ['Masayang {t} kasama kayo 💛', 'Ang ganda ng {t} ngayon! ✨', 'I-tag ang kaibigang mahilig sa {t} 👇'],
  cta: ['I-follow para sa iba pang {t}!', 'Mag-subscribe at i-share!', 'Bisitahin ang link sa bio'],
  description: ['Sa video na ito, ibinabahagi namin ang {t}. Salamat sa panonood, at i-comment ang paborito mong bahagi!'],
};

/** Built-in writer: n options for a prompt (deterministic for the same prompt, so "Try again" moves on with seed). */
export function writeRules(prompt, { kind = 'title', tone = 'friendly', lang = 'en', n = 5, seed = 1 } = {}) {
  const T = topicOf(prompt), t = T.toLowerCase();
  const pool = lang === 'tl' ? TL[kind] || TL.title : (EN[kind] || EN.title)[tone] || EN[kind].friendly;
  const extra = lang === 'tl' ? [] : Object.entries(EN[kind] || EN.title).filter(([k]) => k !== tone).flatMap(([, v]) => v);
  const base = pick(pool, seed + T.length, Math.min(n, pool.length));
  const more = base.length < n ? pick(extra, seed * 7 + 3, n - base.length) : [];
  return [...base, ...more].map((s) => s.replaceAll('{TU}', T.toUpperCase()).replaceAll('{T}', cap(T)).replaceAll('{t}', t));
}

const ask = (prompt, kind, tone, lang, n) => `Write ${n} different ${KINDS[kind].toLowerCase()} options for a short video, in ${LANGS[lang] || 'English'}, ${TONES[tone].toLowerCase()} tone. ${kind === 'description' ? 'Each 1–3 sentences.' : 'Each short (under 12 words).'} Topic / brief: ${prompt}`;
/**
 * n options for the prompt. provider: 'auto' (Claude if set up and allowed → local AI if loaded → built-in), or 'rules'.
 * @returns {Promise<{options: string[], provider: string}>}
 */
export async function magicWrite(prompt, { kind = 'title', tone = 'friendly', lang = 'en', n = 5, seed = 1, provider = 'auto' } = {}) {
  if (provider === 'auto') {
    try {
      const D = await import('./director.js');
      if (D.claudeKey.get() && navigator.onLine && !offlineOnly()) {
        const { default: Anthropic } = await import(/* @vite-ignore */ 'https://esm.sh/@anthropic-ai/sdk');
        const client = new Anthropic({ apiKey: D.claudeKey.get(), dangerouslyAllowBrowser: true });
        const res = await client.messages.create({ model: D.claudeKey.model(), max_tokens: 1200, messages: [{ role: 'user', content: ask(prompt, kind, tone, lang, n) }],
          output_config: { format: { type: 'json_schema', schema: { type: 'object', properties: { options: { type: 'array', items: { type: 'string' } } }, required: ['options'], additionalProperties: false } } } });
        const txt = res.content.find((b) => b.type === 'text')?.text || '{}'; const opts = JSON.parse(txt).options?.filter(Boolean) || [];
        if (opts.length) return { options: opts.slice(0, n), provider: 'claude' };
      }
      if (D.localEngineLoaded()) {
        const e = await D.localEngine();
        const r = await e.chat.completions.create({ messages: [{ role: 'user', content: ask(prompt, kind, tone, lang, n) + '\nAnswer as JSON: {"options": ["…"]}' }], response_format: { type: 'json_object' }, temperature: 0.8, max_tokens: 600 });
        const m = (r.choices?.[0]?.message?.content || '').match(/\{[\s\S]*\}/); const opts = m ? JSON.parse(m[0]).options?.filter(Boolean) || [] : [];
        if (opts.length) return { options: opts.slice(0, n), provider: 'local' };
      }
    } catch (err) { console.warn('Magic Write: falling back to the built-in writer', err); }
  }
  return { options: writeRules(prompt, { kind, tone, lang, n, seed }), provider: 'built-in' };
}
