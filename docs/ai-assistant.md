# AI assistant

The assistant panel lets you chat about the open document(s), re-template a CV
and run quick tools. It works with the same provider catalogue as Interview
Assistant and streams responses over SSE.

## Tools (quick actions) & editable prompts

The panel ships prompt tools plus free-form chat. Each tool has a **main prompt
the user can edit** (✎ button in the assistant header → “Assistant prompts”):

| Tool | What it does | Placeholder |
| --- | --- | --- |
| **Summarize** | Short summary of the document | — |
| **Outline** | Structured outline | — |
| **Stats** | Word / character / reading-time statistics | — |
| **Translate** | Translate into a chosen language (19 languages) — structure and facts stay exact | `{language}` |
| **Adapt to job ad** | Paste an HR advertisement; the CV is adapted **without lying** — no fabricated skills/employers/dates/titles; genuine gaps are reported in a “Gaps” note | `{jobAd}` |
| **Apply template** | Re-layout the CV using one of the built-in CV templates (Classic, Modern, Minimal, Academic, LaTeX, HTML) while keeping every fact exact | `{template}` |
| **Improve** | Polish wording, structure and impact without inventing facts | — |
| **Cover letter** | Draft a cover letter from the CV for a pasted job advertisement | `{jobAd}` |
| **ATS check** | Review formatting/keywords for applicant-tracking systems (suggestions, not invented facts) | — |

Edits persist per browser (`localStorage`, `cvgood.prompts`), each tool can be
reset to its default, and the placeholders are filled in automatically when the
tool is used. The open documents (up to **4**) are attached to every request
automatically (see [Document context](#document-context)).

> Note: translation / adaptation / templating are LLM tasks — the **internal**
> (offline) provider answers them with its local heuristics; connect any hosted
> or local provider for real results.

## Providers

`GET /api/ai/providers` returns the same provider set, ordering, model lists
and Settings layout as Interview Assistant — plus CV Plus's built-in offline
provider. The picker is grouped exactly like Interview Assistant:

| Group | id | Name | Key needed | Suggested models |
| --- | --- | --- | --- | --- |
| Built-in | `internal` | Internal (offline) | no | — |
| Hosted APIs | `deepseek` | DeepSeek API | yes | `deepseek-chat`, `deepseek-reasoner` |
| Hosted APIs | `gemini` | Google Gemini API | yes | `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-2.5-flash-lite` |
| Hosted APIs | `openai` | OpenAI API | yes | `gpt-4o-mini`, `gpt-4o`, `gpt-4.1`, `gpt-4.1-mini`, `o4-mini` |
| Hosted APIs | `anthropic` | Anthropic Claude API | yes | `claude-sonnet-4-5`, `claude-haiku-4-5`, `claude-opus-4-1` |
| Hosted APIs | `openrouter` | OpenRouter | yes | `openai/gpt-4o-mini`, `anthropic/claude-sonnet-4.5`, `google/gemini-2.5-flash`, `deepseek/deepseek-chat` |
| Hosted APIs | `groq` | Groq | yes | `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`, `qwen/qwen3-32b` |
| Hosted APIs | `mistral` | Mistral AI | yes | `mistral-large-latest`, `mistral-small-latest`, `codestral-latest` |
| Hosted APIs | `xai` | xAI Grok | yes | `grok-3-mini`, `grok-3`, `grok-2-1212` |
| Local / custom | `ollama` | Ollama (local) | no | `llama3.2`, `qwen2.5-coder:7b`, `deepseek-r1:8b`, `mistral` |
| Local / custom | `lmstudio` | LM Studio (local) | no | `local-model` |
| Local / custom | `custom` | Custom OpenAI-compatible | optional | `local-model` |
| Browser | `browser` | Browser (Gemini web) | no | `gemini-web` |

**Google online** is available in two ways: `gemini` (**Google Gemini API**,
hosted with an API key) and `browser` (**Browser (Gemini web)**, Google online
through your signed-in Chromium profile — no API key required).

Each provider remembers its own **base URL**, **API key** and **model**;
Settings → **Model & AI** mirrors Interview Assistant: a grouped provider
picker, provider summary/hint, key + model field with suggested-model menu,
base URL only for local/custom endpoints, a “Get a … API key” link, browser
settings (Chat URL, automation, Chromium status + **Install Chromium**, Test
browser, Open to sign in) and Test connection. The active provider is selected
from the assistant header (also grouped the same way). Browser (Gemini web) is
labelled as free / no API key in both pickers.

### Browser (Gemini web / Google online)

Mirrors Interview Assistant's browser mode. The API launches an installed
Chromium-based browser (Chrome, Chromium, Brave, Edge, Vivaldi, Opera — or
Playwright's Chromium cache, or a custom executable) with a dedicated profile
under `DATA_DIR/browser-profile`, drives `gemini.google.com` over the Chrome
DevTools Protocol (types the prompt, sends it, extracts the rendered answer),
and returns it as the chat reply. Google sign-in is completed once via
**Open to sign in**; the profile is reused. The **Chat URL** defaults to
`https://gemini.google.com/app` with a Reset button. `POST /api/ai/browser/open`
opens the browser visibly for sign-in; `POST /api/ai/test` with
`{ provider: "browser" }` probes the editor/sign-in state.

**Managed Chromium (same as Interview Assistant):** Settings shows which
browser will be driven (`GET /api/ai/browser/status`) and an **Install
Chromium** button (`POST /api/ai/browser/install`). When no system
Chrome/Chromium is found, the API runs
`npx --yes playwright@<pinned> install chromium` (Node/npx required) and then
uses the Playwright-managed Chromium from the platform cache
(`~/Library/Caches/ms-playwright` on macOS, `%LOCALAPPDATA%\ms-playwright` on
Windows, `~/.cache/ms-playwright` on Linux). A custom executable or `.app`
bundle can still be set under advanced options.

### Background AI tasks (PDF import & auto-tags)

PDF import and automatic tagging reuse the **active provider** from Settings —
the same set as chat, including Browser (Gemini web):

- **PDF structuring** — after the converter extracts raw text, the active
  provider rewrites it into clean Markdown (`# Name`, `## Section` headings,
  bullet entries) while preserving every fact, repairing broken PDF line
  breaks and removing page headers/footers.
- **Tag generation** — the active provider produces 5–8 concise tags (role,
  seniority, skills, languages, industry) as a JSON array for the imported
  document.
- **Offline fallback** — when the active provider is `internal`, has no API
  key, has browser automation off, or errors/times out, PDF structuring and
  tags fall back to the converter's local heuristic, so imports never fail.

### Internal (offline) mode

A built-in, rule-based assistant that runs entirely in the Node API:

- **Summarize** — extractive summary: sentences scored by word frequency
  (stopwords removed), top picks re-ordered by position. Prefixed
  `Summary (extractive, local):`.
- **Outline** — prints the document's section tree.
- **Stats** — words, characters and estimated reading time.
- **Keywords** — top terms by frequency.
- **Ask about the doc** — best-effort Q&A: sections are scored by keyword
  overlap with the question and the best-matching excerpt is returned with a
  disclaimer that it is a local heuristic (not an LLM).

### OpenAI-compatible providers (`openai`, `deepseek`, `openrouter`, `groq`, `mistral`, `xai`, `ollama`, `lmstudio`, `custom`)

Any endpoint implementing `POST {baseUrl}/chat/completions` with `stream: true`
works. Base URLs are validated like Interview Assistant: HTTP is allowed only
for loopback/private hosts; remote endpoints must be HTTPS; embedded
credentials/query strings are rejected.

### Google Gemini and Anthropic Claude

- Gemini: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse&key=...`
- Anthropic: `POST https://api.anthropic.com/v1/messages` with
  `anthropic-version: 2023-06-01` and SSE `content_block_delta` events.

## Custom system prompt & Test connection

Settings → **AI Providers** has a **System prompt** box: anything entered
replaces the built-in document-assistant rules on every chat request (leave
empty to restore the default). **Test connection** saves the form and sends a
short `Reply with exactly: OK` request to the active provider, showing the
result inline.

## Document context (multi-document)

Each chat request automatically includes up to **4** open documents:

```
<document>
Document 1: X (markdown)

---
{content (truncated to 30 000 chars)}
---

Outline:
- Section 1
  - Subsection 1.1
</document>
```

The active document is taken from live editor state; the other open tabs are
taken from their preserved snapshots (including unsaved edits). Truncation
happens both client-side and server-side so large documents stay within model
limits.

## Using the result

- **Match document format** — appends a “output the result as a complete
  `{format}` document” instruction to every request.
- **💾 Save as version** — replaces the open document with the result through
  the normal save path (a new entry in version history).
- **📄 New document** — creates a new project from the result (same format as
  the current document) and opens it.

## API

### `GET /api/ai/providers`

Returns `AiSettingsPublic` — provider catalogue (`providers`), masked
per-provider configs (`providerConfigs`), `customSystemPrompt` and
`defaultSystemPrompt`. API keys are **never** returned (`apiKeySet` boolean).

### `PUT /api/ai/settings`

Persists provider settings to `data/settings.json`. Sending an **empty
`apiKey`** keeps the existing key. Keys can also be pre-seeded via env vars:
`AI_<ID>_API_KEY`, `AI_<ID>_BASE_URL`, `AI_<ID>_MODEL` (e.g.
`AI_DEEPSEEK_API_KEY`).

### `POST /api/ai/test`

Body `{ provider?, model? }` → `{ ok, reply?, error?, provider, model }`.
Used by Settings → Test connection (and **Test browser** for the browser
provider, which reports sign-in/editor status).

### `POST /api/ai/browser/open`

Opens the dedicated Gemini-web browser profile visibly so you can complete
Google sign-in once → `{ ok, message? | error? }`. The profile lives under
`DATA_DIR/browser-profile` and is reused by automated requests.

### `GET /api/ai/browser/status`

Returns `{ available, name?, path?, managed? }` — which Chromium Browser
(Gemini web) mode will drive (system Chrome/Chromium/Brave/Edge, the
Playwright-managed Chromium, or a custom executable).

### `POST /api/ai/browser/install`

Installs the Playwright-managed Chromium (or reports that it is already
present) → `{ ok, message?, error?, logTail?, status? }`.

`PUT /api/ai/settings` also accepts `browser: { chatUrl?, automation?,
background?, includeImage?, autoOpen?, executablePath? }`.

### `POST /api/ai/chat`

Body: `ChatRequest` (`provider`, optional `model`, `messages`, optional
`document`, optional `documents` array of up to 4). Response is an SSE stream
of `ChatChunk` JSON:

```
data: {"delta":"Hello","provider":"internal"}
data: {"delta":"","done":true,"provider":"internal"}
```

Errors are streamed as `{"error":"...","done":true}` rather than breaking the
HTTP connection.

## Security notes

- Keys live only on the server (`data/settings.json`, git-ignored) or in env
  vars. `GET /api/ai/providers` never serializes them.
- Outbound calls have a 120-second timeout and abort when the client
  disconnects.
- The internal provider makes **no network calls** — everything runs locally.

## Example: connect a local model via Ollama

1. Install Ollama: `brew install ollama` (or https://ollama.com), then
   `ollama pull llama3.2`.
2. In CV Plus: **Settings → AI Providers → Ollama (local)**:
   - Base URL: `http://127.0.0.1:11434/v1`
   - Model: `llama3.2`
3. Click **Test connection**, then Save. Chat now streams from your local model.
