# AI assistant

The assistant panel lets you chat about the open document. It works with three
providers and streams responses over SSE.

## Tools (quick actions) & editable prompts

The panel ships five prompt tools plus free-form chat. Each tool has a **main
prompt the user can edit** (✎ button in the assistant header → “Assistant
prompts”):

| Tool | What it does | Placeholder |
| --- | --- | --- |
| **Summarize** | Short summary of the document | — |
| **Outline** | Structured outline | — |
| **Stats** | Word / character / reading-time statistics | — |
| **Translate** | Translate the document into a chosen language (19 languages incl. English, Spanish, French, German, Chinese, Japanese, Arabic, …) — structure and facts stay exact | `{language}` |
| **Adapt to job ad** | Paste an HR advertisement; the CV is adapted to match its requirements **as closely as possible without lying** — no fabricated skills/employers/dates/titles; existing content is reworded/reordered and genuine gaps are reported honestly in a “Gaps” note | `{jobAd}` |

Edits persist per browser (`localStorage`, `cvgood.prompts`), each tool can be
reset to its default, and the placeholders are filled in automatically when the
tool is used. The document (content + outline) is attached to every request
automatically (see [Document context](#document-context)).

> Note: translation / adaptation are LLM tasks — the **internal** (offline)
> provider answers them with its local heuristics; connect an
> OpenAI-compatible or Gemini provider for real results.

## Providers

| id | Name | Key needed | Use cases |
| --- | --- | --- | --- |
| `internal` | Internal (offline) | no | Works out of the box, no network, no key |
| `openai` | OpenAI-compatible | yes (any base URL) | OpenAI, **Ollama**, LM Studio, vLLM, Together, DeepSeek, ... |
| `gemini` | Google Gemini | yes | Google Generative Language API |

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

It routes your message to the right capability by keywords
(`summar`, `outline`/`structure`/`sections`, `keyword`/`topic`,
`stat`/`word`/`read`/`char`, otherwise "answer").

### OpenAI-compatible

Any endpoint implementing `POST {baseUrl}/chat/completions` with `stream: true`
works: OpenAI, Ollama (`http://localhost:11434/v1`), LM Studio, vLLM, and
others. Config: **Base URL**, **API key**, **Model**.

### Google Gemini

Uses the Generative Language API:
`POST https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse&key={key}`.

## Document context

Each chat request automatically includes the open document:

```
Document name: X
Format: Y
---
{content (truncated to 30 000 chars)}
---
Outline:
- Section 1
  - Subsection 1.1
```

The truncation happens both client-side and server-side, so very large
documents stay within model limits.

## Using the result

- **Match document format** — the checkbox above Send appends a
  “output the result as a complete `{format}` document” instruction to every
  request, so the reply is a ready-to-save document in the open file's format
  (Markdown / LaTeX / HTML).
- **💾 Save as version** — after a reply, replaces the open document with the
  result and saves it through the normal save path, so it becomes a new
  entry in the version history (append-only — previous versions stay
  restorable in History).
- **📄 New document** — creates a new project from the result (same format as
  the current document; you pick the name) and opens it.

## API

### `GET /api/ai/providers`

Returns `AiSettingsPublic` — the current settings with **API keys masked**
(replaced by a `configured`/`apiKeySet` boolean). The UI never receives keys.

### `PUT /api/ai/settings`

Persists provider settings to `data/settings.json`. Sending an **empty
`apiKey`** keeps the existing key (so saving a form that leaves the key field
blank doesn't wipe it). Keys can also be pre-seeded via env vars
(`AI_OPENAI_API_KEY`, `AI_GEMINI_API_KEY`, ...).

### `POST /api/ai/chat`

Body: `ChatRequest` (`provider`, optional `model`, `messages`, optional
`document`). Response is an SSE stream of `ChatChunk` JSON:

```
data: {"delta":"Hello","provider":"internal"}
data: {"delta":"","done":true,"provider":"internal"}
```

Errors are streamed as `{"error":"...","done":true}` rather than breaking the
HTTP connection. The provider is chosen from the request or falls back to the
active provider in settings.

## Security notes

- Keys live only on the server (`data/settings.json`, git-ignored) or in env
  vars. `GET /api/ai/providers` never serializes them.
- Outbound calls have a 120-second timeout and abort when the client
  disconnects.
- The internal provider makes **no network calls** — everything runs locally.

## Example: connect a local model via Ollama

1. Install Ollama: `brew install ollama` (or https://ollama.com), then
   `ollama pull llama3.2`.
2. In CVgood: **Settings → AI Providers → OpenAI-compatible**:
   - Base URL: `http://localhost:11434/v1`
   - API key: `ollama` (any non-empty string)
   - Model: `llama3.2`
3. Select the provider and save. Chat now streams from your local model.
