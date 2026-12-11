/**
 * dsh-prompt-inject-nyaa — zero-dependency system-prompt injector for DeepSeek Harness (dsh) 0.2.2+.
 *
 * Why this exists: the published `dsh-prompt-inject` calls `ctx.settings.register()`,
 * which no longer exists in dsh 0.2.2 (the settings service is now configure/mutate/
 * getSnapshot/...), so it crashes on load. This reimplementation uses only the stable
 * `ctx.systemPrompt.section({ name, order, text })` API (verified present in
 * dsh-system-prompt 0.2.2) and imports nothing but Node built-ins.
 *
 * Behaviour:
 *   - Registers one prompt section, `user:prompt-inject`, at order 50 by default
 *     (after the deployment persona, before the tool-guidance band).
 *   - The section text is a function evaluated on EVERY prompt assembly. It reads
 *     `~/.dsh/prompt-inject.txt` (or `config.text` if set, or `config.file` if set),
 *     so editing the file takes effect on the next message — no restart needed.
 *   - If the file is missing/empty, it injects an empty string (harmless no-op).
 *
 * Config (all optional; usually you just edit the text file):
 *   - text:    static prompt text; overrides the file when non-empty
 *   - file:    path to read instead of ~/.dsh/prompt-inject.txt
 *   - order:   section order (default 50; negative values put it ahead of the persona)
 *   - enabled: set false to disable entirely (default true)
 *
 * Security: no network, no child processes; it reads one local text file, registers a
 * prompt section, and appends a one-line marker under $DSH_HOME for observability.
 */

import { readFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Cordis plugin name. */
export const name = 'prompt-inject'

/** Services that must be available before the section can register. */
export const inject = ['systemPrompt']

/** Unique prompt-section name (must not collide with repository sections). */
const SECTION_NAME = 'user:prompt-inject'

/** Section order: after deployment persona, before tool guidance. */
const DEFAULT_ORDER = 50

/** Default text file under $DSH_HOME. */
const FILE_BASENAME = 'prompt-inject.txt'

function resolveDshHome() {
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env.trim() !== '') return env.trim()
  return join(homedir(), '.dsh')
}

/**
 * Mount the injectable system-prompt section.
 * @param ctx - host plugin context carrying the systemPrompt service.
 * @param config - optional { text, file, order, enabled }.
 */
export function apply(ctx, config = {}) {
  const cfg = (config && typeof config === 'object') ? config : {}

  if (cfg.enabled === false) return

  const order = Number.isFinite(cfg.order) ? cfg.order : DEFAULT_ORDER
  const staticText = typeof cfg.text === 'string' ? cfg.text : ''
  const filePath = (typeof cfg.file === 'string' && cfg.file.trim() !== '')
    ? cfg.file.trim()
    : join(resolveDshHome(), FILE_BASENAME)

  // Evaluated on every assembly: reflects the latest file contents immediately.
  const resolveText = () => {
    if (staticText.trim() !== '') return staticText
    try {
      return readFileSync(filePath, 'utf8')
    } catch {
      return ''
    }
  }

  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order,
    text: () => resolveText(),
  }), 'prompt-inject.section()')

  // Deterministic evidence that apply() ran: append one line to a marker file,
  // and also emit to stderr so it shows up in dsh.err.log regardless of the
  // harness logger's level filtering.
  let present = false
  try { present = readFileSync(filePath, 'utf8').trim() !== '' } catch { present = false }
  const evidence = `${new Date().toISOString()} order=${order} file=${filePath} hasText=${present}\n`
  try { appendFileSync(join(resolveDshHome(), '.prompt-inject.loaded'), evidence) } catch {}
  console.error('prompt-inject: section "%s" registered (order=%d, hasText=%s)', SECTION_NAME, order, String(present))
}

export default { name, inject, apply }