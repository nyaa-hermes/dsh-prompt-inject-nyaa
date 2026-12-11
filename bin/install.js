#!/usr/bin/env node
/**
 * dsh-prompt-inject-nyaa installer.
 *
 *   npx -y dsh-prompt-inject-nyaa
 *
 * What it does:
 *   1. copies this package into  $DSH_HOME/profiles/node_modules/dsh-prompt-inject-nyaa
 *   2. drops a default prompt at $DSH_HOME/prompt-inject.txt (only if it is absent/empty)
 *   3. adds the plugin to each profile's cordis.patch.yml (stopping/starting dsh under
 *      宝塔 supervisor when that is how dsh runs here, so the patch is not clobbered)
 *
 * Flags:
 *   --profile <name>   profile to patch (default: auto-detect, prefers "web")
 *   --prompt <file>    use this text file as the default prompt instead of the bundled one
 *   --no-prompt        do not create $DSH_HOME/prompt-inject.txt
 *   --order <n>        prompt-section order (default: -2000, i.e. ahead of the persona)
 *   --dry-run          print what would happen, change nothing
 *   --no-restart       never touch the supervisor, even when dsh is managed by it
 *   -h, --help         this text
 */

import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const PKG = 'dsh-prompt-inject-nyaa'
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT_HEAD = 'dsh-prompt-inject-nyaa installer'

const SUPERVISORCTL_CANDIDATES = [
  '/www/server/panel/pyenv/bin/supervisorctl',
  '/usr/bin/supervisorctl',
]
const SUPERVISOR_CONF_CANDIDATES = [
  '/etc/supervisor/supervisord.conf',
  '/etc/supervisord.conf',
]
const SUPERVISOR_PROGRAM = 'dsh:dsh_00'

// ---------------------------------------------------------------- argv

function parseArgs(argv) {
  const out = { profile: '', prompt: '', noPrompt: false, order: -2000, dryRun: false, noRestart: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) fail(`missing value for ${a}`)
      return v
    }
    switch (a) {
      case '--profile': out.profile = next(); break
      case '--prompt': out.prompt = next(); break
      case '--no-prompt': out.noPrompt = true; break
      case '--order': {
        const n = Number(next())
        if (!Number.isFinite(n)) fail('--order must be a number')
        out.order = n
        break
      }
      case '--dry-run': out.dryRun = true; break
      case '--no-restart': out.noRestart = true; break
      case '-h': case '--help': printHelp(); process.exit(0); break
      default: fail(`unknown argument: ${a}`)
    }
  }
  return out
}

function fail(msg) {
  console.error(`\n  ✗ ${msg}\n`)
  process.exit(2)
}

function printHelp() {
  console.log(`
${SCRIPT_HEAD}

  Usage: npx -y ${PKG} [options]

  Options:
    --profile <name>   dsh profile to patch (default: auto-detect, prefers "web")
    --prompt <file>    use this file as the default prompt instead of the bundled one
    --no-prompt        do not create/keep $DSH_HOME/prompt-inject.txt
    --order <n>        prompt-section order (default: -2000, ahead of the persona)
    --dry-run          show what would change, change nothing
    --no-restart       never touch 宝塔 supervisor, even if dsh runs under it
    -h, --help         show this help

  After install, edit $DSH_HOME/prompt-inject.txt — the next message uses the new
  text, no restart required.
`)
}

// ---------------------------------------------------------------- paths

function dshHome() {
  const env = process.env.DSH_HOME
  return (typeof env === 'string' && env.trim() !== '') ? resolve(env.trim()) : join(homedir(), '.dsh')
}

function detectProfile(root, wanted) {
  const profilesRoot = join(root, 'profiles')
  if (wanted) {
    const p = join(profilesRoot, wanted)
    if (!existsSync(p)) fail(`profile "${wanted}" not found at ${p}`)
    return wanted
  }
  if (!existsSync(profilesRoot)) fail(`${profilesRoot} does not exist — is DeepSeek Harness installed here?`)
  const names = execFileSync('ls', ['-1', profilesRoot], { encoding: 'utf8' })
    .split('\n').map(s => s.trim())
    .filter(n => n && n !== 'node_modules' && existsSync(join(profilesRoot, n)))
  if (names.includes('web')) return 'web'
  if (names.length === 1) return names[0]
  if (names.length === 0) fail(`no profiles found under ${profilesRoot}`)
  return names[0]
}

// ---------------------------------------------------------------- supervisor

function findSupervisor() {
  const ctl = SUPERVISORCTL_CANDIDATES.find(p => existsSync(p))
  if (!ctl) return null
  const conf = SUPERVISOR_CONF_CANDIDATES.find(p => existsSync(p))
  if (!conf) return null
  try {
    const status = execFileSync(ctl, ['-c', conf, 'status', SUPERVISOR_PROGRAM], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    if (!/RUNNING|STARTING|STOPPED|BACKOFF|FATAL/.test(status)) return null
  } catch (e) {
    // `status` exits 3 when the program is stopped — still ours to manage
    const msg = `${e.stdout || ''}${e.stderr || ''}`
    if (!/dsh_00/.test(msg)) return null
  }
  return { ctl, conf }
}

function supervisor(sup, action) {
  const out = execFileSync(sup.ctl, ['-c', sup.conf, action, SUPERVISOR_PROGRAM], { encoding: 'utf8' })
  return out.trim()
}

// ---------------------------------------------------------------- patch layer

function insertBlock(pkgName, order) {
  return [
    `- insert:`,
    `    - id: prompt-inject`,
    `      name: ${pkgName}`,
    `      config:`,
    `        order: ${order}`,
    ``,
  ].join('\n')
}

/**
 * Add our insert entry to a cordis.patch.yml body.
 * Returns { text, action: 'added' | 'already' | 'conflict' }.
 */
function patchText(body, pkgName, order) {
  if (new RegExp(`name:\\s*["']?${pkgName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?`).test(body)) {
    return { action: 'already', text: body }
  }
  // Another prompt-inject plugin would collide on the section name — refuse to add a second.
  if (/name:\s*["']?[^\s"']*prompt-inject/.test(body)) {
    return { action: 'conflict', text: body }
  }
  const trimmed = body.replace(/\s*$/, '')
  const head = trimmed === '' ? '# dsh patch layer\n\n' : trimmed + '\n'
  return { action: 'added', text: `${head}${insertBlock(pkgName, order)}\n` }
}

// ---------------------------------------------------------------- main

const opts = parseArgs(process.argv.slice(2))
const root = dshHome()
const profile = detectProfile(root, opts.profile)
const profilesRoot = join(root, 'profiles')
const pluginDir = join(profilesRoot, 'node_modules', PKG)
const patchFile = join(profilesRoot, profile, 'cordis.patch.yml')
const promptFile = join(root, 'prompt-inject.txt')

const bundledPrompt = join(PKG_ROOT, 'prompt', 'prompt.example.txt')
const defaultPromptSrc = opts.prompt ? resolve(opts.prompt) : bundledPrompt
if (!opts.noPrompt && !existsSync(defaultPromptSrc)) fail(`prompt file not found: ${defaultPromptSrc}`)

console.log(`\n  ${SCRIPT_HEAD}`)
console.log(`  ${'-'.repeat(SCRIPT_HEAD.length)}`)
console.log(`  DSH_HOME   ${root}`)
console.log(`  profile    ${profile}`)
console.log(`  plugin     ${pluginDir}`)
console.log(`  patch      ${patchFile}`)
console.log(`  prompt     ${opts.noPrompt ? '(skipped)' : promptFile}${opts.dryRun ? '\n  MODE       dry-run' : ''}`)

// --- 1. prompt text (must exist before dsh restarts so it is injected immediately)
let promptState = 'kept'
if (!opts.noPrompt) {
  const existing = existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : ''
  if (existing.trim() === '') {
    promptState = 'created'
    if (!opts.dryRun) writeFileSync(promptFile, readFileSync(defaultPromptSrc, 'utf8'), 'utf8')
  }
}

// --- 2. patch layer
let patchBody = existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : ''
const patch = patchText(patchBody, PKG, opts.order)

// --- 3. stop dsh before touching its files (it rewrites cordis.patch.yml at runtime)
const sup = opts.noRestart ? null : findSupervisor()
const willRestart = Boolean(sup) && patch.action === 'added'
if (willRestart && !opts.dryRun) {
  console.log(`  supervisor stopping ${SUPERVISOR_PROGRAM} ...`)
  try { supervisor(sup, 'stop') } catch (e) { console.log(`  ! stop failed (continuing): ${e.message}`) }
}

// --- 4. plugin files
if (!opts.dryRun) {
  mkdirSync(pluginDir, { recursive: true })
  cpSync(join(PKG_ROOT, 'lib', 'index.js'), join(pluginDir, 'lib', 'index.js'), { recursive: true, force: true })
  cpSync(join(PKG_ROOT, 'package.json'), join(pluginDir, 'package.json'), { force: true })
  if (existsSync(bundledPrompt)) {
    mkdirSync(join(pluginDir, 'prompt'), { recursive: true })
    cpSync(bundledPrompt, join(pluginDir, 'prompt', 'prompt.example.txt'), { force: true })
  }
}

// --- 5. write patch layer
if (patch.action === 'added') {
  if (!opts.dryRun) {
    mkdirSync(dirname(patchFile), { recursive: true })
    if (existsSync(patchFile)) cpSync(patchFile, `${patchFile}.bak_${new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)}`)
    writeFileSync(patchFile, patch.text, 'utf8')
  }
  console.log(`  ✓ patch: ${patchFile} updated`)
} else if (patch.action === 'already') {
  console.log(`  = patch already contains ${PKG} — left untouched`)
} else {
  console.log(`  ! another prompt-inject plugin is already registered in ${patchFile};`)
  console.log(`    remove that insert block first (two sections named user:prompt-inject collide).`)
}

console.log(promptState === 'created' ? `  ✓ prompt: default text written to ${promptFile}` : `  = prompt: ${promptFile} left as-is`)
console.log(`  ✓ plugin files: ${pluginDir}`)

// --- 6. start dsh again
if (willRestart) {
  if (!opts.dryRun) {
    console.log(`  supervisor starting ${SUPERVISOR_PROGRAM} ...`)
    try {
      supervisor(sup, 'start')
      console.log(`  ✓ ${supervisor(sup, 'status').split('\n')[0]}`)
    } catch (e) {
      console.log(`  ! start failed: ${e.message}`)
    }
  }
} else if (sup === null) {
  console.log(`  restart dsh yourself so the plugin loads (e.g. supervisorctl restart ${SUPERVISOR_PROGRAM}).`)
}

console.log(`
  Done. Edit ${promptFile} and the next message picks it up — no restart needed.
  Verify the plugin mounted:  ${join(root, '.prompt-inject.loaded')}
`)