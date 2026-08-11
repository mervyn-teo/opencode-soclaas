/**
 * Repopulates the `soclaas` provider from GET /v1/models every time opencode
 * starts, so the model list always reflects what the gateway currently exposes
 * to your API key.
 *
 * The catalog reports id / context length / display name / capabilities. It does
 * NOT report max output tokens, tool-call support, or reasoning support, so
 * those are derived below (see notes on each).
 *
 * On any failure (offline, VPN down, bad or missing key) the static model list
 * in opencode.jsonc is left untouched, so opencode still works.
 */

const DEFAULT_BASE_URL = "https://soclaas-api.comp.nus.edu.sg/v1"
const FETCH_TIMEOUT_MS = 5000

/** Resolve the API key, handling opencode's {env:VAR} template form. */
function resolveKey(options) {
  const raw = options?.apiKey
  if (typeof raw === "string" && raw.length > 0) {
    const m = raw.match(/^\{env:(.+)\}$/)
    return m ? process.env[m[1]] : raw
  }
  return process.env.SOCLAAS_API_KEY
}

/**
 * The gateway reports only total context, never a separate output cap.
 * Scale output to 1/8 of context, clamped to a sane range.
 */
function outputLimit(context) {
  return Math.max(4096, Math.min(32768, Math.floor(context / 8)))
}

function toModel(entry) {
  const id = entry.id
  const context =
    entry.max_model_len ?? entry.context_length ?? entry.context_window ?? entry.max_context_tokens ?? 32768

  // Vision is not flagged in the catalog; infer from the id. Verified working
  // for qwen3-vl:32b. A non-vision model marked here would just reject images.
  const vision = /(-|^)vl(:|-|$)|vision/i.test(id)

  return {
    name: entry.soclaas?.display_name || id,
    // Not reported by the catalog. Every chat model on the gateway returned
    // well-formed tool_calls when probed, and opencode needs tools to be
    // useful, so default to true.
    tool_call: true,
    // Reasoning models populate a `reasoning` field; others return null there,
    // so declaring this is inert for non-reasoning models.
    reasoning: true,
    attachment: vision,
    limit: { context, output: outputLimit(context) },
  }
}

export const SoclaasModels = async () => {
  return {
    async config(config) {
      const provider = config?.provider?.soclaas
      if (!provider) return

      const baseURL = provider.options?.baseURL ?? DEFAULT_BASE_URL
      const key = resolveKey(provider.options)
      if (!key) return // no key: keep the config fallback list

      try {
        const res = await fetch(`${baseURL}/models`, {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        })
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)

        const body = await res.json()
        const entries = Array.isArray(body?.data) ? body.data : []

        const models = {}
        for (const entry of entries) {
          if (!entry?.id) continue
          // Skip non-chat models (e.g. bge-m3 is embeddings-only); opencode
          // cannot drive them as chat models.
          const caps = entry.soclaas?.capabilities
          if (Array.isArray(caps) && caps.length > 0 && !caps.includes("chat")) continue
          models[entry.id] = toModel(entry)
        }

        // Only replace the fallback list if the gateway actually returned models.
        if (Object.keys(models).length > 0) provider.models = models
      } catch (err) {
        console.error(`[soclaas] live model fetch failed (${err?.message ?? err}); using opencode.jsonc fallback`)
      }
    },
  }
}
