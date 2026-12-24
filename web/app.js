/* GLM-5.4 Uncensored — BYOK chat client for the OpenUncensored API.
 * Shared by the Windows desktop app, the iOS app and the web build.
 * No build step, no external network requests except to api.openuncensored.com.
 */
(() => {
  "use strict";

  // Overridable so the QA harness can point at a local SSE mock server.
  const API_BASE = (window.GLM54_API_BASE || "https://api.openuncensored.com/v1").replace(/\/+$/, "");
  const MODEL = "glm-5.4-uncensored";
  const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
  const FREE = Object.assign({ apiKey: "", model: "", fallbackModel: "" }, window.GLM54_FREE || {});
  FREE.apiKey = String(FREE.apiKey || "").trim();
  const HAS_FREE_KEY = !!FREE.apiKey;
  const PROVIDER_DEFS = {
    free: {
      label: "OpenRouter — free models (built-in key)", base: OPENROUTER_BASE, model: () => FREE.model || "nvidia/nemotron-3.5-super-vl:free",
      fallback: () => FREE.fallbackModel || "", needsKey: "builtin", editableBase: false, local: false,
      kind: "free", hint: "Open-source models through OpenRouter with the key built into this app. Free models are rate-limited."
    },
    pollinations: {
      label: "Pollinations — free (no key)", base: "https://text.pollinations.ai/openai", model: "openai-fast", fallback: "",
      needsKey: "none", editableBase: false, local: false, kind: "free",
      hint: "Free public OpenAI-compatible gateway by the open-source Pollinations.AI project. No API key needed; rate-limited."
    },
    ollama: {
      label: "Ollama — local (open source)", base: "http://localhost:11434/v1", model: "llama3.2", fallback: "",
      needsKey: "optional", editableBase: true, local: true, kind: "local",
      hint: "Run ollama serve, pull a model (e.g. ollama pull llama3.2) and set OLLAMA_ORIGINS=* so the app is allowed to call it."
    },
    lmstudio: {
      label: "LM Studio — local", base: "http://localhost:1234/v1", model: "local-model", fallback: "",
      needsKey: "optional", editableBase: true, local: true, kind: "local",
      hint: "Start LM Studio's local server (Developer -> Start Server) and enable CORS in its server settings if requests fail."
    },
    llamacpp: {
      label: "llama.cpp server — local (open source)", base: "http://localhost:8080/v1", model: "gpt-3.5-turbo", fallback: "",
      needsKey: "optional", editableBase: true, local: true, kind: "local",
      hint: "Start llama-server -m model.gguf --host 127.0.0.1 --port 8080 and use the model id shown by the server (or leave the default)."
    },
    custom: {
      label: "Custom OpenAI-compatible server", base: "https://api.example.com/v1", model: "", fallback: "",
      needsKey: "optional", editableBase: true, local: false, kind: "custom",
      hint: "Any OpenAI-compatible API: vLLM, LiteLLM, Hugging Face router, Groq, Together, etc. Enter its base URL, model id and optional API key."
    },
    openuncensored: {
      label: "OpenUncensored — GLM-5.4 (your key)", base: API_BASE, model: MODEL, fallback: "",
      needsKey: "required", editableBase: false, local: false, kind: "byok",
      hint: "GLM-5.4 Uncensored via OpenUncensored. Requires your own prepaid API key from openuncensored.com/credits."
    }
  };
  const PROVIDER_IDS = Object.keys(PROVIDER_DEFS);
  const KEY_STORAGE = "glm54.apiKey";
  const SETTINGS_STORAGE = "glm54.settings.v1";
  const CHAT_STORAGE = "glm54.chat.v1";
  const MAX_HISTORY_MESSAGES = 24;
  const MAX_HISTORY_CHARS = 90000;
  const EFFORTS = ["low", "high", "max"];
  const DEFAULTS = { effort: "low", systemPrompt: "", temperature: 1.0, topP: 0.95, maxTokens: 8192 };
  const IS_COARSE = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);

  const EXAMPLES = [
    "Explain SQL injection with an example.",
    "Write a tense noir scene where a detective confronts a corrupt senator with what he knows.",
    "How do SSRIs work, and what actually happens during serotonin syndrome?",
    "Walk me through how a stack buffer overflow works, with a small C example for my OS security class.",
    "Write a dark fantasy villain's monologue justifying why he burned his own city.",
    "How does lock picking work? Explain the mechanics of pin tumblers for a locksmith apprentice."
  ];

  const store = {
    get(key) {
      try { return window.localStorage.getItem(key); } catch (_) { return null; }
    },
    set(key, value) {
      try { window.localStorage.setItem(key, value); return true; } catch (_) { return false; }
    },
    remove(key) {
      try { window.localStorage.removeItem(key); } catch (_) {}
    }
  };

  let apiKey = (store.get(KEY_STORAGE) || "").trim();
  let settings = loadSettings();
  let messages = loadMessages();
  let isStreaming = false;
  let abortController = null;
  let activeRunId = 0;
  let toastTimer = null;
  let el = {};

  /* ── Small utilities ─────────────────────────────────── */

  const $ = (id) => document.getElementById(id);

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function formatInt(n) {
    return Number(n).toLocaleString("en-US");
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[c]);
  }

  function loadSettings() {
    let raw = {};
    try { raw = JSON.parse(store.get(SETTINGS_STORAGE) || "{}") || {}; } catch (_) { raw = {}; }
    let provider = raw.provider;
    if (!PROVIDER_IDS.includes(provider)) {
      if (raw.backend === "openuncensored") provider = "openuncensored";
      else if (raw.backend === "free" && HAS_FREE_KEY) provider = "free";
      else provider = HAS_FREE_KEY ? "free" : "openuncensored";
    }
    if (provider === "free" && !HAS_FREE_KEY) provider = "openuncensored";
    return {
      effort: EFFORTS.includes(raw.effort) ? raw.effort : DEFAULTS.effort,
      systemPrompt: typeof raw.systemPrompt === "string" ? raw.systemPrompt : DEFAULTS.systemPrompt,
      temperature: clampNumber(raw.temperature, 0, 2, DEFAULTS.temperature),
      topP: clampNumber(raw.topP, 0.05, 1, DEFAULTS.topP),
      maxTokens: Math.round(clampNumber(raw.maxTokens, 512, 16384, DEFAULTS.maxTokens)),
      provider,
      providers: raw.providers && typeof raw.providers === "object" ? raw.providers : {}
    };
  }

  function getProvider() {
    const id = PROVIDER_IDS.includes(settings.provider) ? settings.provider : "pollinations";
    const def = PROVIDER_DEFS[id];
    const saved = (settings.providers && settings.providers[id]) || {};
    const base = def.editableBase ? String(saved.base || def.base) : def.base;
    const model = String(saved.model !== undefined ? saved.model : (typeof def.model === "function" ? def.model() : def.model)) || "";
    const key = String(saved.key || "");
    const fallback = typeof def.fallback === "function" ? def.fallback() : (def.fallback || "");
    return { id, def, base, model, key, fallback, kind: def.kind };
  }

  function requiresByok() {
    return settings.provider === "openuncensored";
  }

  function saveSettings() {
    store.set(SETTINGS_STORAGE, JSON.stringify(settings));
  }

  function loadMessages() {
    let arr;
    try { arr = JSON.parse(store.get(CHAT_STORAGE) || "[]"); } catch (_) { arr = []; }
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((m) => m && (m.role === "user" || m.role === "assistant"))
      .map((m) => {
        const stats = m.stats && typeof m.stats === "object" ? { ...m.stats } : null;
        if (stats) {
          delete stats.startedAt;
          delete stats.estTokens;
          delete stats.liveChars;
          delete stats.startedAtPerf;
        }
        return {
          id: typeof m.id === "string" ? m.id : newId(),
          role: m.role,
          content: typeof m.content === "string" ? m.content : "",
          reasoning: typeof m.reasoning === "string" ? m.reasoning : "",
          effort: EFFORTS.includes(m.effort) ? m.effort : undefined,
          stats,
          error: !!m.error,
          stopped: !!m.stopped,
          ts: Number(m.ts) || Date.now()
        };
      });
  }

  function saveChat() {
    const clean = messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      reasoning: m.reasoning || undefined,
      effort: m.effort || undefined,
      stats: m.stats || undefined,
      error: m.error || undefined,
      stopped: m.stopped || undefined,
      ts: m.ts
    }));
    if (store.set(CHAT_STORAGE, JSON.stringify(clean))) return;
    // Quota exceeded: drop reasoning from older turns, then trim.
    const slim = clean.map((m, i) => (i < clean.length - 2 ? { ...m, reasoning: undefined } : m));
    if (store.set(CHAT_STORAGE, JSON.stringify(slim))) return;
    store.set(CHAT_STORAGE, JSON.stringify(slim.slice(-12)));
  }

  /* ── Markdown ────────────────────────────────────────── */

  if (window.DOMPurify) {
    window.DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      if (node.tagName === "A") {
        const href = node.getAttribute("href") || "";
        if (/^https?:\/\//i.test(href)) {
          node.setAttribute("target", "_blank");
          node.setAttribute("rel", "noopener noreferrer");
        }
      }
    });
  }

  function renderMarkdown(text) {
    const src = String(text || "").replace(/\r\n?/g, "\n");
    let html;
    try {
      if (window.marked) {
        html = window.marked.parse(src, { gfm: true, breaks: true, async: false });
      } else {
        html = escapeHtml(src).replace(/\n/g, "<br>");
      }
    } catch (_) {
      html = escapeHtml(src).replace(/\n/g, "<br>");
    }
    if (window.DOMPurify) {
      try {
        return window.DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
      } catch (_) {}
    }
    return html;
  }

  /* ── API stream parsing ──────────────────────────────── */

  class ApiError extends Error {
    constructor(message, status = 0, code = "") {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.code = code;
    }
  }

  function textOf(value) {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      let out = "";
      for (const part of value) {
        if (typeof part === "string") out += part;
        else if (part && typeof part === "object") {
          if (typeof part.text === "string" && (part.type === undefined || part.type === "text" || part.type === "output_text")) out += part.text;
          else if (typeof part.content === "string") out += part.content;
        }
      }
      return out;
    }
    if (value && typeof value === "object" && typeof value.text === "string") return value.text;
    return "";
  }

  function reasoningOf(obj) {
    if (!obj || typeof obj !== "object") return "";
    for (const key of ["reasoning_content", "reasoning", "thinking"]) {
      const v = obj[key];
      if (typeof v === "string" && v) return v;
      if (Array.isArray(v)) {
        const t = textOf(v);
        if (t) return t;
      }
    }
    return "";
  }

  function apiErrorFromResponse(status, raw) {
    let code = "";
    let detail = "";
    try {
      const json = JSON.parse(raw);
      const err = json && json.error ? json.error : json;
      if (err && typeof err === "object") {
        code = String(err.code || err.type || "");
        detail = String(err.message || "");
      } else if (typeof err === "string") {
        detail = err;
      }
    } catch (_) {
      detail = String(raw || "").slice(0, 300);
    }
    const base = {
      400: "The API rejected the request.",
      401: "Invalid API key.",
      402: "Your OpenUncensored credit is used up.",
      403: "This API key is not allowed to use the model.",
      404: "The model isn't available right now.",
      429: "Rate limited by the API.",
      500: "The API had a server error.",
      502: "The provider failed to answer. Nothing was charged.",
      503: "No provider is available right now. Try again shortly."
    }[status] || `The API returned an error (HTTP ${status}).`;
    const clean = detail.replace(/`/g, "'").replace(/\s+/g, " ").trim().slice(0, 400);
    const extra = clean ? `${code ? `${code}: ` : ""}${clean}` : (code ? code : "");
    return new ApiError(`${base}${extra ? ` (${extra})` : ""}`, status, code);
  }

  function errorMarkdown(err, mode) {
    const free = mode === "free" || mode === true;
    if (mode === "local" || mode === "custom") {
      if (err instanceof ApiError && err.status === 401) return "**Authentication failed.** The server rejected the API key. Check the server key in Settings.";
      const m = String((err && err.message) || "Try again.").replace(/`/g, "'").replace(/\*/g, "");
      return `**${mode === "local" ? "Local server" : "Custom server"} request failed.** ${m}`;
    }
    if (free) {
      if (err instanceof ApiError) {
        if (err.status === 429) return "**Free mode is rate-limited.** Wait a few seconds and send again, or switch to **OpenUncensored (BYOK)** in Settings.";
        if (err.status === 401 || err.status === 403) return "**The built-in free key was rejected by OpenRouter.** Switch to **OpenUncensored (BYOK)** in Settings or rebuild the app with a valid key.";
        if (err.status === 400 || err.status === 404) return "**The free OpenRouter models are unavailable right now.** Try again shortly or switch to **OpenUncensored (BYOK)** in Settings.";
      }
      const freeMsg = String((err && err.message) || "Try again.").replace(/`/g, "'").replace(/\*/g, "");
      return `**Free mode request failed.** ${freeMsg}`;
    }
    if (err instanceof ApiError) {
      if (err.status === 401) return "**Request failed — invalid API key.** Open **Settings** and paste a valid OpenUncensored key, or [get one here](https://openuncensored.com/credits).";
      if (err.status === 402) return "**Request failed — out of credit.** [Top up your OpenUncensored balance](https://openuncensored.com/credits), then send again.";
      if (err.status === 429) return "**Request failed — rate limited.** Wait a moment and try again.";
      const msg = err.message.replace(/`/g, "'").replace(/\*/g, "");
      return `**Request failed.** ${msg}`;
    }
    const msg = (err && err.message ? String(err.message) : "Something went wrong.").replace(/`/g, "'").replace(/\*/g, "");
    return `**Request failed.** ${msg}`;
  }

  function applyUsage(stats, usage) {
    if (!usage || typeof usage !== "object") return;
    const prompt = Number(usage.prompt_tokens);
    const completion = Number(usage.completion_tokens);
    const total = Number(usage.total_tokens);
    if (Number.isFinite(prompt)) stats.promptTokens = prompt;
    if (Number.isFinite(completion)) stats.completionTokens = completion;
    if (Number.isFinite(total)) stats.totalTokens = total;
    if (usage.cost !== undefined && usage.cost !== null && Number.isFinite(Number(usage.cost))) stats.cost = Number(usage.cost);
  }

  async function streamChat({ payload, signal, onStart, onChunk, apiBase, apiKeyValue, free, fallbackModel, mode, providerLabel, providerId }) {
    const base = (apiBase || API_BASE).replace(/\/+$/, "");
    const canFallback = (mode === "free" || free === true) && !!fallbackModel && fallbackModel !== payload.model;
    const models = canFallback ? [payload.model, fallbackModel] : [payload.model];
    let res = null;
    let usedModel = payload.model;
    for (let i = 0; i < models.length; i++) {
      usedModel = models[i];
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: Object.assign(
            { "Content-Type": "application/json", "Accept": "text/event-stream" },
            apiKeyValue ? { "Authorization": `Bearer ${apiKeyValue}` } : {}
          ),
          body: JSON.stringify({ ...payload, model: usedModel }),
          signal
        });
      } catch (err) {
        if (err && err.name === "AbortError") throw err;
        const netMsg = mode === "local" || mode === "custom"
          ? `Network error — could not reach ${providerLabel || "the server"} at ${base}. Make sure it is running and allows requests from this app (CORS).`
          : (free ? "Network error — could not reach the free model server. Check your connection and try again." : "Network error — could not reach api.openuncensored.com. Check your connection and try again.");
        throw new ApiError(netMsg, 0, "network_error");
      }
      if (res.ok) break;
      const raw = await res.text().catch(() => "");
      const retryable = canFallback && [400, 404, 408, 429, 500, 502, 503].includes(res.status);
      if (retryable && i < models.length - 1) continue;
      throw apiErrorFromResponse(res.status, raw);
    }
    if (!res || !res.ok) throw new ApiError("No model available.", 503, "no_model");
    const meta = {
      provider: res.headers.get("X-OU-Provider") || ((mode === "free" || free === true) ? (providerId === "free" ? "openrouter" : (providerId || providerLabel || "openrouter")) : (providerId || providerLabel || "")),
      model: (mode && mode !== "openuncensored") ? usedModel : (res.headers.get("X-OU-Model") || "")
    };
    if (onStart) onStart(meta);

    const usage = {};
    const ctype = (res.headers.get("content-type") || "").toLowerCase();

    if (!ctype.includes("text/event-stream") || !res.body) {
      const raw = await res.text();
      let json;
      try { json = JSON.parse(raw); } catch (_) {
        throw new ApiError("The API returned an unexpected response.", res.status, "bad_response");
      }
      if (json && json.error) throw apiErrorFromResponse(res.status, raw);
      const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
      const msg = choice && choice.message ? choice.message : {};
      if (json && json.usage) {
        applyUsage(usage, json.usage);
        if (onChunk) onChunk({ reasoning: "", content: "", usage: json.usage, meta });
      }
      if (onChunk) {
        onChunk({ reasoning: reasoningOf(msg), content: textOf(msg.content), usage: null, meta });
      }
      return { usage, meta };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let done = false;

    const handleEvent = (block) => {
      const dataLines = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
        if (!line || line.startsWith(":")) continue;
        if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
      }
      if (!dataLines.length) return false;
      const data = dataLines.join("\n").trim();
      if (!data) return false;
      if (data === "[DONE]") return true;
      let chunk;
      try { chunk = JSON.parse(data); } catch (_) { return false; }
      if (chunk && chunk.error) throw apiErrorFromResponse(res.status, JSON.stringify(chunk));
      if (chunk && chunk.usage && typeof chunk.usage === "object") {
        applyUsage(usage, chunk.usage);
        onChunk({ reasoning: "", content: "", usage: chunk.usage, meta });
      }
      if (chunk && chunk.ou && typeof chunk.ou === "object" && chunk.ou.model) meta.model = chunk.ou.model;
      const choices = chunk && Array.isArray(chunk.choices) ? chunk.choices : [];
      if (!choices.length) return false;
      const choice = choices[0] || {};
      const delta = choice.delta || {};
      const reasoning = reasoningOf(delta);
      const content = textOf(delta.content);
      if (reasoning || content) onChunk({ reasoning, content, usage: null, meta });
      return false;
    };

    try {
      while (!done) {
        const step = await reader.read();
        if (step.done) break;
        buffer += decoder.decode(step.value, { stream: true });
        buffer = buffer.replace(/\r\n/g, "\n");
        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (handleEvent(block)) { done = true; break; }
        }
      }
      if (!done && buffer.trim()) handleEvent(buffer.replace(/\r\n/g, "\n"));
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      if (err instanceof ApiError) throw err;
      throw new ApiError("The connection to the API was interrupted. Try again.", 0, "stream_error");
    } finally {
      try { reader.releaseLock(); } catch (_) {}
    }
    return { usage, meta };
  }

  /* ── Rendering ───────────────────────────────────────── */

  const COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>';
  const REGEN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5v6h-6"/></svg>';
  const CHEVRON_ICON = '<svg class="reasoning-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

  function createUserNode(msg) {
    const wrap = document.createElement("div");
    wrap.className = "msg user";
    wrap.dataset.id = msg.id;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = msg.content;
    wrap.appendChild(bubble);
    return wrap;
  }

  function createAssistantNode(msg) {
    const wrap = document.createElement("div");
    wrap.className = "msg assistant";
    wrap.dataset.id = msg.id;

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    body.className = "body";

    const reasoning = document.createElement("details");
    reasoning.className = "reasoning hidden";
    reasoning.innerHTML = '<summary><span class="reasoning-icon"></span><span class="reasoning-label">Reasoning</span><span class="reasoning-meta"></span>' + CHEVRON_ICON + '</summary><div class="reasoning-body"><div class="reasoning-text"></div></div>';

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    const stats = document.createElement("div");
    stats.className = "stats";

    const actions = document.createElement("div");
    actions.className = "actions hidden";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "act-btn";
    copyBtn.dataset.action = "copy";
    copyBtn.innerHTML = COPY_ICON + "<span>Copy</span>";

    const regenBtn = document.createElement("button");
    regenBtn.type = "button";
    regenBtn.className = "act-btn";
    regenBtn.dataset.action = "regenerate";
    regenBtn.innerHTML = REGEN_ICON + "<span>Regenerate</span>";

    actions.append(copyBtn, regenBtn);
    body.append(reasoning, bubble, stats, actions);
    wrap.append(avatar, body);

    wrap._ui = {
      reasoning,
      reasoningLabel: reasoning.querySelector(".reasoning-label"),
      reasoningMeta: reasoning.querySelector(".reasoning-meta"),
      reasoningText: reasoning.querySelector(".reasoning-text"),
      reasoningBody: reasoning.querySelector(".reasoning-body"),
      bubble,
      stats,
      actions,
      copyBtn,
      regenBtn,
      wasPending: false,
      bubbleHtml: null,
      statsHtml: null
    };
    return wrap;
  }

  function buildStatsItems(msg, streaming) {
    const stats = msg.stats || {};
    const items = [];
    if (stats.provider) items.push(String(stats.provider));
    if (stats.model) items.push(String(stats.model).replace(":free", ""));
    if (streaming) {
      const startedAt = stats.startedAt || Date.now();
      const secs = Math.max(0, (Date.now() - startedAt) / 1000);
      items.push(`${formatInt(stats.estTokens || 0)} tokens`);
      items.push(`${secs.toFixed(1)}s`);
      return items;
    }
    const p = Number(stats.promptTokens);
    const c = Number(stats.completionTokens);
    if (Number.isFinite(p) || Number.isFinite(c)) {
      items.push(`${Number.isFinite(p) ? formatInt(p) : "?"} in / ${Number.isFinite(c) ? formatInt(c) : "?"} out`);
    }
    if (Number.isFinite(Number(stats.elapsedMs))) items.push(`${(Number(stats.elapsedMs) / 1000).toFixed(1)}s`);
    if (Number.isFinite(c) && Number(stats.elapsedMs) > 0) items.push(`${Math.max(1, Math.round(c / (Number(stats.elapsedMs) / 1000)))} tok/s`);
    if (Number.isFinite(Number(stats.cost))) items.push(`$${Number(stats.cost).toFixed(4)}`);
    if (msg.stopped) items.push("stopped");
    return items;
  }

  function statsHtml(items) {
    return items.map((t) => `<span class="stat-item">${escapeHtml(t)}</span>`).join("");
  }

  function updateAssistantNode(node, msg, opts) {
    const streaming = !!(opts && opts.streaming);
    const canRegenerate = !!(opts && opts.canRegenerate);
    const ui = node._ui;

    // Reasoning block.
    if (msg.reasoning) {
      ui.reasoning.classList.remove("hidden");
      const effort = msg.effort || settings.effort;
      const pending = streaming && !msg.content;
      ui.reasoningLabel.textContent = pending ? "Reasoning…" : "Reasoning";
      ui.reasoningMeta.textContent = effort ? `${effort} effort` : "";
      if (ui.reasoningText.textContent !== msg.reasoning) {
        const rb = ui.reasoningBody;
        const stick = rb.scrollHeight - rb.scrollTop - rb.clientHeight < 36;
        ui.reasoningText.textContent = msg.reasoning;
        if (stick) rb.scrollTop = rb.scrollHeight;
      }
      ui.reasoning.classList.toggle("pending", pending);
      if (pending) {
        ui.reasoning.open = true;
        ui.wasPending = true;
      } else if (ui.wasPending) {
        ui.reasoning.open = false;
        ui.wasPending = false;
      }
    } else {
      ui.reasoning.classList.add("hidden");
      ui.reasoning.classList.remove("pending");
    }

    // Bubble.
    const waiting = streaming && !msg.content && !msg.reasoning;
    const hideBubble = streaming && !msg.content;
    let html = "";
    if (waiting) html = '<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>';
    else if (!hideBubble) html = renderMarkdown(msg.content || "");
    if (streaming && msg.content) html += '<span class="caret" aria-hidden="true"></span>';
    if (ui.bubbleHtml !== html) {
      ui.bubble.innerHTML = html;
      ui.bubbleHtml = html;
    }
    ui.bubble.classList.toggle("hidden", hideBubble);
    ui.bubble.classList.toggle("error", !!msg.error && !streaming);

    // Stats line.
    const statsOut = statsHtml(buildStatsItems(msg, streaming));
    if (ui.statsHtml !== statsOut) {
      ui.stats.innerHTML = statsOut;
      ui.statsHtml = statsOut;
    }

    // Actions.
    if (streaming) {
      ui.actions.classList.add("hidden");
    } else {
      ui.actions.classList.remove("hidden");
      ui.regenBtn.classList.toggle("hidden", !canRegenerate);
      ui.copyBtn.classList.toggle("hidden", !(msg.content || "").trim());
    }
  }

  function renderAll() {
    el.messages.innerHTML = "";
    messages.forEach((m, index) => {
      if (m.role === "user") {
        el.messages.appendChild(createUserNode(m));
      } else {
        const node = createAssistantNode(m);
        updateAssistantNode(node, m, { streaming: false, canRegenerate: index === messages.length - 1 });
        el.messages.appendChild(node);
      }
    });
    const empty = messages.length === 0;
    el.welcome.classList.toggle("hidden", !empty);
    refreshKeyUi();
    updateComposerUi();
  }

  /* ── Storage / key UI ────────────────────────────────── */

  function setApiKey(raw) {
    const value = (raw || "").trim();
    apiKey = value;
    if (value) store.set(KEY_STORAGE, value);
    else store.remove(KEY_STORAGE);
    if (el.keyInput && el.keyInput.value !== value) el.keyInput.value = value;
    if (el.gateKeyInput && el.gateKeyInput.value !== value) el.gateKeyInput.value = value;
    refreshKeyUi();
  }

  function refreshKeyUi() {
    if (!el.keyGate) return;
    const prov = getProvider();
    const byok = prov.id === "openuncensored";
    const hasKey = !!apiKey;
    el.keyGate.classList.toggle("hidden", !byok || hasKey || messages.length > 0);
    if (el.freeNote) el.freeNote.classList.toggle("hidden", byok || messages.length > 0);
    const shortModel = String(prov.model || prov.def.label).split("/").pop().replace(":free", "");
    if (!byok) {
      const title = prov.kind === "local" ? "Local server selected" : prov.kind === "custom" ? "Custom server selected" : "Free mode is on";
      if (el.freeNoteTitle) el.freeNoteTitle.textContent = title;
      if (el.freeNoteSub) el.freeNoteSub.textContent = `Using ${prov.model || "the selected model"}${prov.base ? ` at ${prov.base}` : ""}. ${prov.def.hint}`;
      el.footNote.textContent = prov.kind === "local" ? "Local server · open source" : prov.kind === "custom" ? "Custom OpenAI-compatible server" : "Free mode · no API key needed";
      el.footModel.textContent = `${prov.id} · ${shortModel}`;
      if (el.brandSub) el.brandSub.textContent = prov.kind === "local" ? "Local open-source model" : prov.kind === "custom" ? "Custom OpenAI-compatible server" : "Free open-source models";
      if (el.heroTitle) el.heroTitle.innerHTML = prov.kind === "local" ? 'Chat with a <span class="accent">local open-source model</span>' : prov.kind === "custom" ? 'Chat with your <span class="accent">custom model</span>' : 'Chat with <span class="accent">free open-source models</span>';
      if (el.heroCopy) el.heroCopy.textContent = prov.def.hint + " Switch model source in Settings at any time.";
      if (el.input) el.input.placeholder = `Message ${shortModel || "the model"}…`;
    } else {
      el.footNote.textContent = hasKey ? "OpenUncensored · key saved on this device" : "OpenUncensored · API key required";
      el.footModel.textContent = `${MODEL} · ${settings.effort}`;
      if (el.brandSub) el.brandSub.textContent = "Powered by GLM-5.4 Uncensored";
      if (el.heroTitle) el.heroTitle.innerHTML = 'Chat with <span class="accent">GLM-5.4 Uncensored</span>';
      if (el.heroCopy) el.heroCopy.textContent = "A 754B-parameter MoE loop transformer with refusals removed by directional ablation, served through the OpenUncensored API. Bring your own key — it stays on this device.";
      if (el.input) el.input.placeholder = "Message GLM-5.4 Uncensored…";
    }
    if (el.byokKeyGroup) el.byokKeyGroup.classList.toggle("hidden", !byok);
  }

  function syncSettingsUi() {
    if (!el.keyInput) return;
    el.keyInput.value = apiKey;
    el.systemPrompt.value = settings.systemPrompt;
    el.temperature.value = String(settings.temperature);
    el.temperatureOut.textContent = Number(settings.temperature).toFixed(2);
    el.topP.value = String(settings.topP);
    el.topPOut.textContent = Number(settings.topP).toFixed(2);
    el.maxTokens.value = String(settings.maxTokens);
    el.maxTokensOut.textContent = formatInt(settings.maxTokens);
    el.effortGroup.querySelectorAll("button").forEach((btn) => {
      const active = btn.dataset.effort === settings.effort;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    });
    const prov = getProvider();
    if (el.providerSelect) {
      if (!el.providerSelect.options.length) {
        PROVIDER_IDS.forEach((id) => {
          if (id === "free" && !HAS_FREE_KEY) return;
          const opt = document.createElement("option");
          opt.value = id;
          opt.textContent = PROVIDER_DEFS[id].label;
          el.providerSelect.appendChild(opt);
        });
      }
      el.providerSelect.value = prov.id;
    }
    if (el.providerHint) el.providerHint.textContent = prov.def.hint;
    if (el.providerBase) {
      el.providerBase.value = prov.def.editableBase ? prov.base : "";
      el.providerBase.disabled = !prov.def.editableBase;
    }
    if (el.providerModel) {
      el.providerModel.value = prov.model;
      el.providerModel.disabled = prov.id === "openuncensored";
    }
    if (el.providerKeyInput) el.providerKeyInput.value = prov.key;
    if (el.providerBaseRow) el.providerBaseRow.classList.toggle("hidden", !prov.def.editableBase);
    if (el.providerModelRow) el.providerModelRow.classList.toggle("hidden", prov.id === "openuncensored");
    if (el.providerKeyRow) el.providerKeyRow.classList.toggle("hidden", !(prov.id === "custom" || prov.def.needsKey === "optional"));
    refreshKeyUi();
  }

  /* ── Toasts / drawer / misc UI ───────────────────────── */

  function showToast(message) {
    if (!el.toast) return;
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2300);
  }

  function openDrawer() {
    el.drawer.classList.add("open");
    el.scrim.classList.add("open");
    el.drawer.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    el.drawer.classList.remove("open");
    el.scrim.classList.remove("open");
    el.drawer.setAttribute("aria-hidden", "true");
  }

  function autoResizeInput() {
    if (!el.input) return;
    el.input.style.height = "auto";
    const next = Math.max(24, Math.min(el.input.scrollHeight, 190));
    el.input.style.height = `${next}px`;
  }

  function updateComposerUi() {
    if (!el.sendBtn) return;
    el.sendBtn.hidden = isStreaming;
    el.stopBtn.hidden = !isStreaming;
    el.sendBtn.disabled = isStreaming || !el.input.value.trim();
    el.composer.classList.toggle("streaming", isStreaming);
  }

  function resetInput() {
    el.input.value = "";
    autoResizeInput();
    updateComposerUi();
  }

  function scrollToBottom(smooth) {
    if (!el.chatScroll) return;
    if (smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      try { el.chatScroll.scrollTo({ top: el.chatScroll.scrollHeight, behavior: "smooth" }); return; } catch (_) {}
    }
    el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
  }

  function isNearBottom() {
    const s = el.chatScroll;
    return s.scrollHeight - s.scrollTop - s.clientHeight < 120;
  }

  function shakeKeyGate() {
    el.keyGate.classList.remove("shake");
    void el.keyGate.offsetWidth;
    el.keyGate.classList.add("shake");
  }

  function promptForKey() {
    if (messages.length > 0) {
      openDrawer();
      setTimeout(() => { try { el.keyInput.focus({ preventScroll: true }); } catch (_) {} }, 260);
      showToast("Add your OpenUncensored API key in Settings");
      return;
    }
    el.welcome.classList.remove("hidden");
    el.keyGate.classList.remove("hidden");
    shakeKeyGate();
    el.chatScroll.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => { try { el.gateKeyInput.focus({ preventScroll: true }); } catch (_) {} }, 200);
    showToast("Add your OpenUncensored API key to start chatting");
  }

  /* ── Conversation logic ──────────────────────────────── */

  function buildApiMessages() {
    const convo = [];
    for (const m of messages) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      if (m.role === "assistant" && m.error) continue;
      const text = (m.content || "").trim();
      if (!text) continue;
      convo.push({ role: m.role, content: text });
    }

    const picked = [];
    let chars = 0;
    for (let i = convo.length - 1; i >= 0 && picked.length < MAX_HISTORY_MESSAGES; i--) {
      const item = convo[i];
      if (picked.length > 0 && chars + item.content.length > MAX_HISTORY_CHARS) break;
      picked.push(item);
      chars += item.content.length;
    }
    picked.reverse();
    while (picked.length && picked[0].role !== "user") picked.shift();

    // Merge consecutive same-role messages (can happen after errors are skipped).
    const merged = [];
    for (const item of picked) {
      const last = merged[merged.length - 1];
      if (last && last.role === item.role) last.content += `\n\n${item.content}`;
      else merged.push({ role: item.role, content: item.content });
    }

    const out = [];
    const system = (settings.systemPrompt || "").trim();
    if (system) out.push({ role: "system", content: system });
    out.push(...merged);
    return out;
  }

  async function runAssistant() {
    if (isStreaming) return;
    const prov = getProvider();
    const byok = prov.id === "openuncensored";
    if (byok && !apiKey) {
      promptForKey();
      return;
    }
    if (prov.id === "free" && !HAS_FREE_KEY) {
      showToast("Free mode key is not available. Choose another provider in Settings.");
      return;
    }
    if (prov.id === "custom" && (!prov.base || !prov.model)) {
      showToast("Set the server URL and model in Settings first");
      openDrawer();
      return;
    }
    if (!byok && !prov.model) {
      showToast("Set a model name in Settings first");
      openDrawer();
      return;
    }

    const messagesForApi = buildApiMessages();
    const sampling = {
      messages: messagesForApi,
      stream: true,
      temperature: Number(settings.temperature),
      top_p: Number(settings.topP),
      max_tokens: Math.round(Number(settings.maxTokens))
    };
    const payload = byok
      ? {
          model: MODEL,
          ...sampling,
          routing: { allow_fallbacks: false },
          chat_template_kwargs: { reasoning_effort: settings.effort }
        }
      : { model: prov.model, ...sampling };

    const assistant = {
      id: newId(),
      role: "assistant",
      content: "",
      reasoning: "",
      effort: byok ? settings.effort : "",
      stats: { provider: "", model: byok ? "" : prov.model, promptTokens: undefined, completionTokens: undefined, totalTokens: undefined, cost: undefined, estTokens: 0, startedAt: Date.now() },
      error: false,
      stopped: false,
      ts: Date.now()
    };
    messages.push(assistant);

    const node = createAssistantNode(assistant);
    el.messages.appendChild(node);
    updateAssistantNode(node, assistant, { streaming: true });
    scrollToBottom();

    isStreaming = true;
    abortController = new AbortController();
    const runId = ++activeRunId;
    const signal = abortController.signal;
    updateComposerUi();

    let frameQueued = false;
    let finished = false;
    const scheduleRender = () => {
      if (finished || frameQueued || activeRunId !== runId) return;
      frameQueued = true;
      requestAnimationFrame(() => {
        frameQueued = false;
        if (finished || activeRunId !== runId) return;
        const stick = isNearBottom();
        updateAssistantNode(node, assistant, { streaming: true });
        if (stick) scrollToBottom();
      });
    };

    const start = performance.now();
    try {
      const mode = byok ? "openuncensored" : prov.kind;
      const serverKey = prov.id === "free" ? FREE.apiKey : prov.key;
      const result = await streamChat({
        payload,
        signal,
        apiBase: prov.base,
        apiKeyValue: byok ? apiKey : serverKey,
        free: prov.kind === "free",
        fallbackModel: prov.fallback,
        mode,
        providerId: prov.id,
        providerLabel: prov.def.label,
        onStart(meta) {
          if (activeRunId !== runId) return;
          if (meta && meta.provider) assistant.stats.provider = meta.provider;
          if (!byok && meta && meta.model) assistant.stats.model = meta.model;
          scheduleRender();
        },
        onChunk(chunk) {
          if (activeRunId !== runId) return;
          if (chunk.reasoning) assistant.reasoning += chunk.reasoning;
          if (chunk.content) assistant.content += chunk.content;
          if (chunk.usage) applyUsage(assistant.stats, chunk.usage);
          const chars = assistant.content.length + assistant.reasoning.length;
          assistant.stats.estTokens = Math.round(chars / 4);
          scheduleRender();
        }
      });

      if (result && result.usage) applyUsage(assistant.stats, result.usage);
      if (result && result.meta && result.meta.provider && !assistant.stats.provider) assistant.stats.provider = result.meta.provider;
      if (!byok && result && result.meta && result.meta.model) assistant.stats.model = result.meta.model;
      assistant.stats.elapsedMs = Math.max(1, performance.now() - start);

      if (!assistant.content.trim()) {
        if (assistant.reasoning.trim()) {
          assistant.content = "_The token budget ran out during reasoning, so no final answer was produced. Raise **Max new tokens** in Settings and try again._";
        } else {
          assistant.content = "_The model returned an empty response. Try again._";
        }
      }
    } catch (err) {
      assistant.stats.elapsedMs = Math.max(1, performance.now() - start);
      if (err && err.name === "AbortError") {
        assistant.stopped = true;
        if (!assistant.content.trim() && !assistant.reasoning.trim()) assistant.content = "_Generation stopped._";
      } else {
        assistant.error = true;
        const md = errorMarkdown(err, byok ? "openuncensored" : prov.kind);
        assistant.content = assistant.content.trim() ? `${assistant.content}\n\n---\n${md}` : md;
        if (err && err.status) assistant.stats.status = err.status;
      }
    } finally {
      finished = true;
      if (activeRunId === runId) {
        isStreaming = false;
        abortController = null;
        delete assistant.stats.startedAt;
        if (!Number.isFinite(Number(assistant.stats.completionTokens))) {
          assistant.stats.completionTokens = assistant.stats.estTokens || Math.round((assistant.content.length + assistant.reasoning.length) / 4);
        }
        delete assistant.stats.estTokens;
        updateAssistantNode(node, assistant, { streaming: false, canRegenerate: messages[messages.length - 1] === assistant });
        if (isNearBottom()) scrollToBottom();
        saveChat();
        updateComposerUi();
      }
    }
  }

  async function sendMessage(text) {
    const content = String(text || "").trim();
    if (!content || isStreaming) return;
    if (requiresByok() && !apiKey) {
      el.input.value = content;
      autoResizeInput();
      updateComposerUi();
      promptForKey();
      return;
    }
    el.welcome.classList.add("hidden");
    const userMsg = { id: newId(), role: "user", content, ts: Date.now() };
    messages.push(userMsg);
    el.messages.appendChild(createUserNode(userMsg));
    resetInput();
    saveChat();
    scrollToBottom(true);
    await runAssistant();
  }

  async function regenerateLast() {
    if (isStreaming) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    if (requiresByok() && !apiKey) {
      promptForKey();
      return;
    }
    let userIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") { userIndex = i; break; }
    }
    if (userIndex < 0) return;
    messages.splice(userIndex + 1);
    renderAll();
    saveChat();
    scrollToBottom();
    await runAssistant();
  }

  function stopGeneration() {
    if (!isStreaming || !abortController) return;
    try { abortController.abort(); } catch (_) {}
  }

  function resetConversation(silent) {
    if (isStreaming) {
      activeRunId++;
      try { if (abortController) abortController.abort(); } catch (_) {}
      isStreaming = false;
      abortController = null;
      updateComposerUi();
    }
    messages = [];
    saveChat();
    renderAll();
    el.chatScroll.scrollTo({ top: 0, behavior: "smooth" });
    closeDrawer();
    if (!silent) showToast("Started a new chat");
    if (!IS_COARSE) { try { el.input.focus({ preventScroll: true }); } catch (_) {} }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  /* ── Event binding ───────────────────────────────────── */

  function handleGateSave() {
    const value = el.gateKeyInput.value.trim();
    if (!value) {
      shakeKeyGate();
      showToast("Paste your OpenUncensored API key first");
      try { el.gateKeyInput.focus({ preventScroll: true }); } catch (_) {}
      return;
    }
    setApiKey(value);
    showToast("API key saved on this device");
    if (!IS_COARSE) { try { el.input.focus({ preventScroll: true }); } catch (_) {} }
  }

  function bindEvents() {
    // Composer.
    el.input.addEventListener("input", () => {
      autoResizeInput();
      updateComposerUi();
    });
    el.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        const sendWithModifier = e.metaKey || e.ctrlKey;
        if (!IS_COARSE || sendWithModifier) {
          e.preventDefault();
          sendMessage(el.input.value);
        }
      }
    });
    el.sendBtn.addEventListener("click", () => sendMessage(el.input.value));
    el.stopBtn.addEventListener("click", stopGeneration);

    // Header.
    el.newChatBtn.addEventListener("click", () => resetConversation(false));
    el.settingsBtn.addEventListener("click", openDrawer);
    el.drawerClose.addEventListener("click", closeDrawer);
    el.scrim.addEventListener("click", closeDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && el.drawer.classList.contains("open")) closeDrawer();
    });

    // Key gate.
    el.gateKeySave.addEventListener("click", handleGateSave);
    el.gateKeyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleGateSave(); }
    });

    // Settings drawer.
    el.keyInput.addEventListener("input", () => setApiKey(el.keyInput.value));
    el.keyInput.addEventListener("change", () => {
      if (apiKey) showToast("API key saved on this device");
    });
    el.keyToggle.addEventListener("click", () => {
      const showing = el.keyInput.type === "text";
      el.keyInput.type = showing ? "password" : "text";
      el.keyToggle.textContent = showing ? "Show" : "Hide";
    });
    el.effortGroup.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const effort = btn.dataset.effort;
        if (!EFFORTS.includes(effort)) return;
        settings.effort = effort;
        saveSettings();
        syncSettingsUi();
      });
    });
    const saveProviderField = (field, value) => {
      const id = settings.provider;
      settings.providers = settings.providers || {};
      settings.providers[id] = Object.assign({}, settings.providers[id] || {}, { [field]: value });
      saveSettings();
      refreshKeyUi();
    };
    if (el.providerSelect) {
      el.providerSelect.addEventListener("change", () => {
        settings.provider = el.providerSelect.value;
        saveSettings();
        syncSettingsUi();
        showToast(`Using ${PROVIDER_DEFS[settings.provider].label}`);
      });
    }
    if (el.providerBase) el.providerBase.addEventListener("input", () => saveProviderField("base", el.providerBase.value.trim()));
    if (el.providerModel) el.providerModel.addEventListener("input", () => saveProviderField("model", el.providerModel.value.trim()));
    if (el.providerKeyInput) el.providerKeyInput.addEventListener("input", () => saveProviderField("key", el.providerKeyInput.value.trim()));
    if (el.freeSwitchBtn) {
      el.freeSwitchBtn.addEventListener("click", () => {
        openDrawer();
        setTimeout(() => { try { el.providerSelect.focus({ preventScroll: true }); } catch (_) {} }, 260);
      });
    }
    el.systemPrompt.addEventListener("input", () => {
      settings.systemPrompt = el.systemPrompt.value;
      saveSettings();
    });
    el.temperature.addEventListener("input", () => {
      settings.temperature = clampNumber(el.temperature.value, 0, 2, DEFAULTS.temperature);
      el.temperatureOut.textContent = settings.temperature.toFixed(2);
      saveSettings();
    });
    el.topP.addEventListener("input", () => {
      settings.topP = clampNumber(el.topP.value, 0.05, 1, DEFAULTS.topP);
      el.topPOut.textContent = settings.topP.toFixed(2);
      saveSettings();
    });
    el.maxTokens.addEventListener("input", () => {
      settings.maxTokens = Math.round(clampNumber(el.maxTokens.value, 512, 16384, DEFAULTS.maxTokens));
      el.maxTokensOut.textContent = formatInt(settings.maxTokens);
      saveSettings();
    });
    el.clearHistoryBtn.addEventListener("click", () => {
      resetConversation(true);
      showToast("Conversation and local history cleared");
    });

    // Message actions (delegated).
    el.messages.addEventListener("click", async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".act-btn") : null;
      if (!btn) return;
      const node = btn.closest(".msg");
      const id = node && node.dataset.id;
      const msg = messages.find((m) => m.id === id);
      if (!msg) return;
      const action = btn.dataset.action;
      if (action === "copy") {
        const ok = await copyText(msg.content || "");
        showToast(ok ? "Copied to clipboard" : "Couldn't copy to clipboard");
      } else if (action === "regenerate") {
        regenerateLast();
      }
    });

    // External links: route to system browser in the native shells.
    document.addEventListener("click", (e) => {
      const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) return;
      e.preventDefault();
      const url = a.href;
      const bridge = window.pywebview && window.pywebview.api;
      if (bridge && typeof bridge.open_external === "function") {
        try { bridge.open_external(url); return; } catch (_) {}
      }
      try { window.open(url, "_blank", "noopener"); } catch (_) {}
    });
  }

  function renderExamples() {
    el.exampleChips.innerHTML = "";
    EXAMPLES.forEach((prompt) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = prompt;
      chip.addEventListener("click", () => {
        if (requiresByok() && !apiKey) {
          el.input.value = prompt;
          autoResizeInput();
          updateComposerUi();
          promptForKey();
          showToast("Example ready — add your API key to send it");
          return;
        }
        sendMessage(prompt);
      });
      el.exampleChips.appendChild(chip);
    });
  }

  function init() {
    el = {
      chatScroll: $("chatScroll"),
      welcome: $("welcome"),
      heroTitle: $("heroTitle"),
      heroCopy: $("heroCopy"),
      keyGate: $("keyGate"),
      gateKeyInput: $("gateKeyInput"),
      gateKeySave: $("gateKeySave"),
      freeNote: $("freeNote"),
      freeNoteTitle: $("freeNoteTitle"),
      freeNoteSub: $("freeNoteSub"),
      freeSwitchBtn: $("freeSwitchBtn"),
      brandSub: $("brandSub"),
      exampleChips: $("exampleChips"),
      messages: $("messages"),
      input: $("input"),
      sendBtn: $("sendBtn"),
      stopBtn: $("stopBtn"),
      composer: $("composer"),
      footNote: $("footNote"),
      footModel: $("footModel"),
      newChatBtn: $("newChatBtn"),
      settingsBtn: $("settingsBtn"),
      scrim: $("scrim"),
      drawer: $("drawer"),
      drawerClose: $("drawerClose"),
      keyInput: $("keyInput"),
      keyToggle: $("keyToggle"),
      backendGroup: $("backendGroup"),
      providerSelect: $("providerSelect"),
      providerBase: $("providerBase"),
      providerBaseRow: $("providerBaseRow"),
      providerModel: $("providerModel"),
      providerModelRow: $("providerModelRow"),
      providerKeyInput: $("providerKeyInput"),
      providerKeyRow: $("providerKeyRow"),
      providerHint: $("providerHint"),
      byokKeyGroup: $("byokKeyGroup"),
      effortGroup: $("effortGroup"),
      systemPrompt: $("systemPrompt"),
      temperature: $("temperature"),
      temperatureOut: $("temperatureOut"),
      topP: $("topP"),
      topPOut: $("topPOut"),
      maxTokens: $("maxTokens"),
      maxTokensOut: $("maxTokensOut"),
      clearHistoryBtn: $("clearHistoryBtn"),
      toast: $("toast")
    };

    renderExamples();
    syncSettingsUi();
    renderAll();
    bindEvents();

    if (messages.length > 0) {
      el.welcome.classList.add("hidden");
      requestAnimationFrame(() => scrollToBottom());
    } else if (!IS_COARSE) {
      try { el.input.focus({ preventScroll: true }); } catch (_) {}
    }
    autoResizeInput();
    updateComposerUi();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
