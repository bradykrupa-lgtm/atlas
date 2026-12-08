// The "brain": either Claude through your API key, or a free model running in Ollama.
// Both go through complete(), so the rest of the app doesn't care which one is on.

const ANTHROPIC_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 6 * 60 * 1000); // local models can be slow

class AIError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

// Settings saved in the app win over environment variables.
function resolveConfig(saved = {}) {
  const env = process.env;
  const anthropicKey = saved.anthropicKey || env.ANTHROPIC_API_KEY || '';
  // Apple Intelligence is the default: free, on this Mac, nothing leaves it.
  const provider = saved.provider || env.AI_PROVIDER || 'apple';
  return {
    provider,
    anthropicKey,
    anthropicModel: saved.anthropicModel || env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    // Search summaries run on every search, so they use the fast, cheap model by default.
    summaryModel: saved.summaryModel || env.ANTHROPIC_SUMMARY_MODEL || 'claude-haiku-5-5',
    anthropicBaseUrl: (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, ''),
    ollamaUrl: (saved.ollamaUrl || env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    ollamaModel: saved.ollamaModel || env.OLLAMA_MODEL || '',
  };
}

function maskKey(key) {
  if (!key) return '';
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

async function request(url, options, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (e) {
    if (e.name === 'AbortError') throw new AIError('The AI took too long to answer. Try again, or pick a smaller model.', 504);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(cfg, { system, messages, maxTokens, model, timeoutMs }) {
  if (!cfg.anthropicKey) throw new AIError('No Claude API key yet. Add one in Settings.', 400);
  let res;
  try {
    res = await request(`${cfg.anthropicBaseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.anthropicKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model: model || cfg.anthropicModel, max_tokens: maxTokens, system, messages }),
    }, timeoutMs);
  } catch (e) {
    if (e instanceof AIError) throw e;
    throw new AIError("Couldn't reach the Claude API. Check your internet connection.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = body?.error?.message || res.statusText;
    if (res.status === 401) throw new AIError('Claude rejected the API key. Check it in Settings.', 400);
    if (res.status === 404) throw new AIError(`Claude doesn't recognize the model "${cfg.anthropicModel}". Pick another in Settings.`, 400);
    if (res.status === 429) throw new AIError(`Claude API rate limit hit: ${detail}`, 429);
    throw new AIError(`Claude API error (${res.status}): ${detail}`);
  }
  return (body.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

async function ollamaModels(cfg) {
  let res;
  try {
    res = await request(`${cfg.ollamaUrl}/api/tags`, { method: 'GET' });
  } catch (e) {
    throw new AIError(`Ollama isn't running at ${cfg.ollamaUrl}. Open the Ollama app, then try again.`);
  }
  if (!res.ok) throw new AIError(`Ollama answered with an error (${res.status}).`);
  const body = await res.json();
  return (body.models || []).map((m) => m.name);
}

// Prefer a chat model the person already downloaded.
async function pickOllamaModel(cfg) {
  if (cfg.ollamaModel) return cfg.ollamaModel;
  const names = await ollamaModels(cfg);
  const chat = names.filter((n) => !/embed|nomic|bge|minilm/i.test(n));
  if (!chat.length) {
    throw new AIError('Ollama has no models downloaded yet. In Terminal run: ollama pull qwen3.5:9b', 400);
  }
  return chat.find((n) => /qwen|gemma|llama|mistral|phi|gpt-oss/i.test(n)) || chat[0];
}

async function callOllama(cfg, { system, messages, json, timeoutMs }) {
  const model = await pickOllamaModel(cfg);
  let res;
  try {
    res = await request(`${cfg.ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: 'system', content: system }, ...messages],
        ...(json ? { format: 'json' } : {}),
        options: { num_ctx: 8192, temperature: 0.6 },
      }),
    }, timeoutMs);
  } catch (e) {
    if (e instanceof AIError) throw e;
    throw new AIError(`Ollama isn't running at ${cfg.ollamaUrl}. Open the Ollama app, then try again.`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = body?.error || res.statusText;
    if (res.status === 404 || /not found/i.test(detail)) {
      throw new AIError(`The model "${model}" isn't downloaded. In Terminal run: ollama pull ${model}`, 400);
    }
    throw new AIError(`Ollama error: ${detail}`);
  }
  return body?.message?.content || '';
}

// Apple's on-device model has a 4,096-token window shared by the question and the answer,
// so long inputs are trimmed to fit (about 3.3 characters per token).
const APPLE_WINDOW = 4096;

function fitApple(system, prompt, maxOut, scale = 1) {
  const budget = Math.floor((APPLE_WINDOW - maxOut - 250) * 3.3 * scale);
  let p = prompt;
  if (p.length > budget * 0.55) p = `${p.slice(0, Math.floor(budget * 0.4))}\n…\n${p.slice(-Math.floor(budget * 0.15))}`;
  let s = system;
  const room = budget - p.length;
  if (s.length > room) s = `${s.slice(0, Math.max(400, room - 40))}\n[cut to fit]`;
  return { s, p };
}

async function callApple(cfg, { system, messages, maxTokens, timeoutMs }) {
  if (!cfg.appleAI) throw new AIError('Apple Intelligence is not set up in this copy of Atlas.', 400);
  const maxOut = Math.min(maxTokens || 800, 1000);
  const turns = messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`);
  const prompt = messages.length === 1 ? messages[0].content : `${turns.join('\n\n')}\n\nAssistant:`;
  for (const scale of [1, 0.6]) {
    const { s, p } = fitApple(system, prompt, maxOut, scale);
    try {
      return await cfg.appleAI.ask({ instructions: s, prompt: p, maxTokens: maxOut, timeoutMs });
    } catch (e) {
      if (e.code === 'context' && scale === 1) continue; // try again, shorter
      throw new AIError(e.message, e.status || 502);
    }
  }
  throw new AIError('That was too long for Apple Intelligence, even shortened.', 413);
}

function stripThinking(text) {
  return String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

async function complete(cfg, { system, messages, maxTokens = 1500, json = false, model, timeoutMs }) {
  let raw;
  if (cfg.provider === 'apple') raw = await callApple(cfg, { system, messages, maxTokens, timeoutMs });
  else if (cfg.provider === 'anthropic') raw = await callAnthropic(cfg, { system, messages, maxTokens, model, timeoutMs });
  else raw = await callOllama(cfg, { system, messages, json, timeoutMs });
  return stripThinking(raw);
}

function extractJSON(text) {
  let t = stripThinking(text);
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1];
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object');
  return JSON.parse(t.slice(start, end + 1));
}

// Ask for JSON; if the model fumbles the format, ask once more.
async function completeJSON(cfg, { system, messages, maxTokens = 3000 }) {
  const first = await complete(cfg, { system, messages, maxTokens, json: true });
  try {
    return extractJSON(first);
  } catch {
    const retry = await complete(cfg, {
      system,
      maxTokens,
      json: true,
      messages: [
        ...messages,
        { role: 'assistant', content: first || '(empty)' },
        { role: 'user', content: 'That was not valid JSON. Reply with only the JSON object, nothing before or after it.' },
      ],
    });
    try {
      return extractJSON(retry);
    } catch {
      throw new AIError("The AI's answer came back garbled. Try again. If it keeps happening, switch to a bigger model in Settings.");
    }
  }
}

async function status(cfg) {
  const out = {
    provider: cfg.provider,
    model: cfg.provider === 'apple' ? 'Apple Intelligence' : cfg.provider === 'anthropic' ? cfg.anthropicModel : cfg.ollamaModel || '(auto)',
    ready: false,
    message: '',
  };
  if (cfg.provider === 'apple') {
    const st = cfg.appleAI?.state || { status: 'unknown', message: '' };
    out.ready = st.status === 'ready';
    out.apple = st.status;
    out.message = st.message || 'Checking Apple Intelligence…';
    return out;
  }
  if (cfg.provider === 'anthropic') {
    out.ready = Boolean(cfg.anthropicKey);
    out.message = out.ready ? 'Using your Claude API key.' : 'Add your Claude API key in Settings.';
    return out;
  }
  try {
    const model = await pickOllamaModel(cfg);
    out.model = model;
    out.ready = true;
    out.message = `Running ${model} on Ollama.`;
  } catch (e) {
    out.message = e.message;
  }
  return out;
}

module.exports = {
  ANTHROPIC_MODELS,
  AIError,
  resolveConfig,
  maskKey,
  complete,
  completeJSON,
  ollamaModels,
  status,
  extractJSON,
};
