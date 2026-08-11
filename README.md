# opencode + SoCLaaS

[opencode](https://opencode.ai) configuration for **SoCLaaS**, the NUS School of Computing
LLM gateway at `https://soclaas-api.comp.nus.edu.sg`.

The gateway is OpenAI-compatible, so it plugs in as a custom provider. The one thing
plain config can't do is keep the model list current — so a small plugin re-queries the
gateway's catalog on every startup.

## What's here

| File | Purpose |
| --- | --- |
| `opencode.jsonc` | Provider definition, plus a model list used only as an offline fallback |
| `plugin/soclaas-models.js` | Fetches `GET /v1/models` at startup and replaces the model list with the live catalog |

## Install

Clone into your opencode config directory:

```bash
git clone https://github.com/mervyn-teo/opencode-soclaas.git ~/.config/opencode
```

Then set your API key. SoCLaaS keys look like `clsk_<prefix>_<secret>`:

```bash
echo 'export SOCLAAS_API_KEY=clsk_...' >> ~/.bashrc && source ~/.bashrc
```

Verify:

```bash
opencode models | grep soclaas
```

You should see the models your key currently has access to. Pick one with `/models`
in the TUI, or `opencode run -m soclaas/<model> "..."` from the CLI.

To set a default, add this at the top level of `opencode.jsonc`:

```jsonc
"model": "soclaas/qwen3-coder-next"
```

## How model discovery works

`opencode.jsonc` declares the provider; the plugin keeps its `models` block current.

On every opencode startup the plugin calls `GET /v1/models` with your key and rebuilds
the list from the response. Add or remove a model on the gateway, restart opencode, and
the change shows up with no config edit.

It hooks `config`, which runs during bootstrap — **not** `provider.models`, which despite
its name is never invoked for providers defined in config.

**Refresh timing.** Once per startup, not continuously. A model added mid-session won't
appear until you restart.

**Fallback.** If the fetch fails — no key, off-VPN, gateway down — the model list already
in `opencode.jsonc` is left in place and a warning is logged, so opencode still runs. That
list is a safety net only; it does not need hand-updating when the catalog changes.

**Startup cost.** One HTTP call, capped at a 5s timeout. Off-VPN starts pause up to that
long before falling back.

## What the plugin infers

`GET /v1/models` reports each model's id, context length, display name, and a coarse
`capabilities` array. It does not report everything opencode needs, so the plugin fills
the gaps:

| Field | How it's determined |
| --- | --- |
| `tool_call` | Always `true`. Not in the catalog; every chat model on the gateway returned well-formed `tool_calls` when probed, and opencode needs tool calling to function. |
| `limit.output` | `context / 8`, clamped to 4096–32768. The API reports only total context, never a separate output cap. |
| `attachment` | Inferred from the model id matching `vl`/`vision`. Verified against `qwen3-vl:32b`. |
| `reasoning` | Always `true`. Reasoning models populate a `reasoning` field; others return `null` there, so this is inert for them. |
| *(excluded)* | Models whose `capabilities` lack `chat` are skipped — e.g. `bge-m3` is embeddings-only and can't be driven as a chat model. |

If a future model breaks one of these assumptions, adjust `toModel()` in the plugin.

## API notes

Full reference: [SoC DocHub → soclaas:api](https://dochub.comp.nus.edu.sg/cf/guides/soclaas/api)

- Auth is `Authorization: Bearer <key>`.
- Endpoints are `GET /v1/models`, `POST /v1/chat/completions`, `POST /v1/responses`.
- opencode uses `/v1/chat/completions`, which the docs recommend for plain
  chat-completions clients. The `/v1/responses` shim is a compatibility layer whose
  response state is non-durable (15-minute in-memory TTL, lost on gateway restart).
- The model catalog is filtered per key, so two people may see different lists.
- `429` covers both rate limits and budget limits; spend windows reset on UTC boundaries.

## Security

No credentials are committed. `opencode.jsonc` references the key only as
`{env:SOCLAAS_API_KEY}`, and the plugin reads it from the environment, resolving
opencode's `{env:VAR}` template form.
