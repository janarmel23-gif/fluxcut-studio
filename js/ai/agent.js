// Ask AI agent: when the built-in command parser doesn't understand a request, a language model turns it
// into a plan of commands the editor already knows ("remove silences", "add captions", …) and a short
// reply. The editor then runs that plan step by step; destructive steps still ask first.
//
// Providers (AI → Ask AI agent settings):
//   claude – Claude via the Anthropic API with YOUR OWN key (stored only in this browser). Only text is
//            sent: your request, the list of commands and a short project summary — never media.
//   local  – a small language model on your GPU (WebLLM, ~2 GB once, then offline).
//   off    – only the built-in parser.
import { store } from '../core/store.js';
import { claudeKey, CLAUDE_MODELS, localEngine, localEngineLoaded } from './director.js';
import { offlineOnly } from './offline.js';

const PKEY = 'fluxcut.agentProvider';
export const AGENT_PROVIDERS = { off: 'Off — built-in commands only', claude: 'Claude (your Anthropic API key)', local: 'On-device AI (WebGPU, ~2 GB once, then offline)' };
export const agentProvider = () => { try { const v = localStorage.getItem(PKEY); if (v && AGENT_PROVIDERS[v]) return v; } catch {} return claudeKey.get() ? 'claude' : 'off'; };
export const setAgentProvider = (v) => { try { localStorage.setItem(PKEY, v); } catch {} };
export const agentEnabled = () => agentProvider() !== 'off';

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['reply', 'steps'],
  properties: {
    reply: { type: 'string', description: 'One or two friendly sentences for the user: what you will do, or why it cannot be done.' },
    steps: { type: 'array', description: 'Commands to run in order. Empty if nothing fits.', items: { type: 'object', additionalProperties: false, required: ['command'], properties: { command: { type: 'string', description: 'One command phrased like the examples, with concrete values (seconds, dB, language, quoted text).' } } } },
  },
};
const SYSTEM = `You are the assistant inside FluxCut Studio, a browser video editor. The user types a request in any language. Turn it into a short plan using ONLY the editor's commands listed below.

Rules:
- Each step is one command written like its example, filled with concrete values (e.g. "speed 1.5x", "make the music quieter by 6 db", "add title \\"Day 1\\"", "translate captions to spanish").
- Use the fewest steps that do what was asked, in a sensible order. Never invent commands that are not listed.
- If the request cannot be done with these commands, return no steps and explain briefly in reply what the user can do instead (menus: File, Edit, Clip, View, Window, AI).
- reply is shown to the user: one or two short sentences, in the user's language.`;

function projectSummary() {
  const p = store.project, clips = Object.values(p.clips);
  const count = (t) => clips.filter((c) => c.type === t).length;
  const sel = store.selectedClips.map((c) => `${c.type} "${c.name}" ${c.duration.toFixed(1)}s`).join('; ');
  const dur = clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  return `Project "${p.name}", ${p.settings.width}x${p.settings.height}, ${dur.toFixed(1)} s long. Clips: ${count('video')} video, ${count('image')} photo, ${count('audio')} audio, ${count('text')} text, ${count('caption')} caption. Playhead at ${store.ui.time.toFixed(1)} s. Selected: ${sel || 'nothing'}.`;
}
const userPrompt = (text, commands) => `EDITOR COMMANDS (title — example):\n${commands.map((c) => `- ${c.title} — ${c.example}`).join('\n')}\n\nPROJECT: ${projectSummary()}\n\nUSER REQUEST: ${text}`;

async function claudePlan(text, commands, log) {
  const key = claudeKey.get(); if (!key) throw new Error('Add your Anthropic API key in AI → Ask AI agent settings');
  if (offlineOnly()) throw new Error('Offline-only mode is on — turn it off in ✨ AI → Built-in AI to use Claude, or set the agent to On-device');
  const model = claudeKey.model();
  const { default: Anthropic } = await import(/* @vite-ignore */ 'https://esm.sh/@anthropic-ai/sdk').catch(() => { throw new Error('Could not load the Claude library (no internet?)'); });
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const req = {
    model, max_tokens: 4000, system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: userPrompt(text, commands) }],
  };
  // Opus / Sonnet: if a request is declined, the API retries it on a fallback model automatically
  if (model !== 'claude-haiku-5-5') { req.betas = ['server-side-fallback-2026-07-01']; req.fallbacks = 'default'; }
  log(`Asking ${CLAUDE_MODELS[model] || model}…`);
  let res;
  try { res = await client.beta.messages.stream(req).finalMessage(); }
  catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Your Anthropic API key was rejected — check it in AI → Ask AI agent settings');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit hit — wait a moment and try again');
    if (e instanceof Anthropic.APIConnectionError) throw new Error('Could not reach Claude: ' + e.message);
    if (e instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${e.status ?? ''}: ${e.message}`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error(`Claude declined this request${res.stop_details?.explanation ? ': ' + res.stop_details.explanation : ''}`);
  if (res.stop_reason === 'max_tokens') throw new Error('The plan was cut off — try a shorter request');
  return JSON.parse(res.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
}
async function localPlan(text, commands, log, onProgress) {
  if (!navigator.onLine && !localEngineLoaded()) log('Offline: using the saved on-device model if it is downloaded…');
  const eng = await localEngine(onProgress);
  log('Thinking on your GPU…');
  const r = await eng.chat.completions.create({
    messages: [{ role: 'system', content: SYSTEM + '\nAnswer with JSON only: {"reply": string, "steps": [{"command": string}]}' }, { role: 'user', content: userPrompt(text, commands) }],
    response_format: { type: 'json_object' }, temperature: 0.2, max_tokens: 700,
  });
  const txt = r.choices?.[0]?.message?.content || '{}'; const m = txt.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : txt);
}

/** → { reply, steps: string[] } */
export async function planRequest(text, commands, { log = () => {}, onProgress = () => {} } = {}) {
  const prov = agentProvider(); if (prov === 'off') throw new Error('The AI agent is off');
  const raw = prov === 'claude' ? await claudePlan(text, commands, log) : await localPlan(text, commands, log, onProgress);
  const steps = (Array.isArray(raw?.steps) ? raw.steps : []).map((s) => String(s?.command || s || '').trim()).filter(Boolean).slice(0, 8);
  return { reply: String(raw?.reply || '').trim(), steps };
}
