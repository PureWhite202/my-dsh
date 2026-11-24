/**
 * machine_env — 把本机「常用开发环境」按需喂给模型。
 *
 * 解决的问题：模型默认会假设 `rg`、`jq`、`docker` 之类命令一定存在，实际常常没有，
 * 于是写出跑不通的命令。这个工具一次性回答「这台机器上有什么、什么版本、在哪个路径、
 * 还有什么常见工具是没有的」，并且只收常用开发环境，不碰注册表里那几百条应用。
 *
 * 设计要点：
 *   - 只读：不写文件、不改配置，`isConcurrencySafe` 为 true；
 *   - 一次子进程批量探测（Windows 走 PowerShell，macOS 走 /bin/sh），不是每个工具 spawn 一次；
 *   - 进程内缓存，默认 120 秒，`refresh: true` 强制重采；
 *   - 环境变量只取白名单，带 TOKEN / PASSWORD / KEY 之类字样的变量一律跳过；
 *   - 探测失败降级成「全部未找到 + 一条 warning」，不抛错、不影响其他工具。
 */

import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

/**
 * 常用开发环境清单。
 * 分四类：运行时、包管理器、工具链、Shell。
 * 清单外的工具用 scope=tool 现查，不受这里限制。
 */
export const COMMON_TOOLS = [
  { name: 'node', category: 'runtime' },
  { name: 'npm', category: 'runtime' },
  { name: 'pnpm', category: 'runtime' },
  { name: 'yarn', category: 'runtime' },
  { name: 'bun', category: 'runtime' },
  { name: 'deno', category: 'runtime' },
  { name: 'python', category: 'runtime' },
  { name: 'pip', category: 'runtime' },
  { name: 'uv', category: 'runtime' },
  { name: 'poetry', category: 'runtime' },
  { name: 'conda', category: 'runtime' },
  { name: 'go', category: 'runtime' },
  { name: 'rustc', category: 'runtime' },
  { name: 'cargo', category: 'runtime' },
  { name: 'java', category: 'runtime' },
  { name: 'dotnet', category: 'runtime' },
  { name: 'ruby', category: 'runtime' },
  { name: 'php', category: 'runtime' },
  { name: 'winget', category: 'package-manager' },
  { name: 'scoop', category: 'package-manager' },
  { name: 'choco', category: 'package-manager' },
  { name: 'brew', category: 'package-manager' },
  { name: 'git', category: 'tool' },
  { name: 'gh', category: 'tool' },
  { name: 'docker', category: 'tool' },
  { name: 'podman', category: 'tool' },
  { name: 'kubectl', category: 'tool' },
  { name: 'terraform', category: 'tool' },
  { name: 'code', category: 'tool' },
  { name: 'cursor', category: 'tool' },
  { name: 'rg', category: 'tool' },
  { name: 'fd', category: 'tool' },
  { name: 'jq', category: 'tool' },
  { name: 'yq', category: 'tool' },
  { name: 'curl', category: 'tool' },
  { name: 'wget', category: 'tool' },
  { name: 'ffmpeg', category: 'tool' },
  { name: '7z', category: 'tool' },
  { name: 'nvidia-smi', category: 'tool' },
  { name: 'wsl', category: 'tool' },
  { name: 'pwsh', category: 'shell' },
  { name: 'bash', category: 'shell' },
  { name: 'zsh', category: 'shell' },
]

const CATEGORY_ORDER = ['runtime', 'package-manager', 'tool', 'shell']

const CATEGORY_LABELS = {
  runtime: '运行时',
  'package-manager': '包管理器',
  tool: '工具链',
  shell: 'Shell',
}

/**
 * 允许出现在 vars 里的环境变量。白名单而不是黑名单：
 * 没列出来的一律不采集，避免哪天新增的密钥变量被顺手带出去。
 */
const ALLOWED_ENV_VARS = [
  'JAVA_HOME',
  'GOROOT',
  'GOPATH',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'PNPM_HOME',
  'NVM_HOME',
  'NVM_SYMLINK',
  'CONDA_PREFIX',
  'DOTNET_ROOT',
  'MAVEN_HOME',
  'GRADLE_HOME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'PYTHONPATH',
  'VIRTUAL_ENV',
  'NODE_PATH',
  'HOMEBREW_PREFIX',
  'XDG_CONFIG_HOME',
]

/** 兜底拦截：即使以后有人把敏感变量加进白名单，名字命中这里也会被丢掉。 */
const SENSITIVE_NAME = /(TOKEN|SECRET|PASSW|PASSWORD|CREDENTIAL|API[_-]?KEY|PRIVATE[_-]?KEY|AUTH)/iu

const TOOL_DESCRIPTION = [
  '返回本机「常用开发环境」清单：运行时、包管理器、工具链的版本与安装路径，以及 PATH 上找不到的常用工具。',
  'scope=summary（默认）一次拿到全貌；scope=tool 查单个工具（不限于常用清单）；scope=path 看 PATH 逐项与白名单环境变量。',
  '「缺失」只代表 PATH 上没有对应命令，不排除装了但没进 PATH。',
  '只读，不写任何文件；结果进程内缓存约 2 分钟，需要最新数据传 refresh=true。',
].join(' ')

const PARAMETERS = {
  type: 'object',
  properties: {
    scope: {
      type: 'string',
      enum: ['summary', 'tool', 'path'],
      description: 'summary（默认）总览；tool 查单个工具；path 看 PATH 与环境变量。',
    },
    name: {
      type: 'string',
      description: 'scope=tool 时必填：工具命令名，如 node、git、docker；不限于常用清单。',
    },
    refresh: {
      type: 'boolean',
      description: '跳过缓存重新采集，默认 false。',
    },
  },
  required: [],
}

const ENV_TOOL_VALUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    category: { type: 'string' },
    // 未找到时这两个字段是 null。宿主工具 schema 子集只接受单一 type 字符串，
    // 类型数组会被整插件拒收，可空字段改用恰好一个的 oneOf 表达。
    path: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    version: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    found: { type: 'boolean' },
  },
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ok', 'scope'],
  properties: {
    ok: { type: 'boolean' },
    scope: { type: 'string', enum: ['summary', 'tool', 'path'] },
    code: { type: 'string' },
    message: { type: 'string' },
    cached: { type: 'boolean' },
    tool: ENV_TOOL_VALUE_SCHEMA,
    report: {
      type: 'object',
      additionalProperties: false,
      properties: {
        generatedAt: { type: 'string' },
        host: { type: 'object', additionalProperties: true },
        tools: { type: 'array', items: { type: 'object', additionalProperties: true } },
        groups: { type: 'array', items: { type: 'object', additionalProperties: true } },
        missing: { type: 'array', items: { type: 'string' } },
        pathEntries: { type: 'array', items: { type: 'string' } },
        // additionalProperties 在宿主 schema 子集里只能是布尔，写对象会被整插件拒收；
        // vars 是「变量名 → 字符串」的宽松映射，用 true 放行未知键。
        vars: { type: 'object', additionalProperties: true },
        warnings: { type: 'array', items: { type: 'string' } },
      },
    },
  },
}

// ---------- 采集 ----------

/**
 * 采集一份环境快照。所有外部依赖都可注入，便于测试不碰真机。
 * @param {object} [deps]
 * @param {string} [deps.platform] 平台，默认 process.platform。
 * @param {Function} [deps.runProbe] 探针，签名 (names, platform) => Promise<Map<string, {path, version}|null>>。
 * @param {object} [deps.env] 环境变量表，默认 process.env。
 * @param {object} [deps.host] 主机信息，默认读 os。
 * @param {Function} [deps.now] 取时间，默认 Date.now。
 * @returns {Promise<object>} 快照。
 */
export async function collectEnvironment(deps = {}) {
  const platform = deps.platform ?? process.platform
  const env = deps.env ?? process.env
  const host = deps.host ?? readHost(platform)
  const runProbe = deps.runProbe ?? defaultRunProbe
  const warnings = []
  const names = COMMON_TOOLS.map((entry) => entry.name)

  let found = new Map()
  try {
    const probed = await runProbe(names, platform)
    if (probed instanceof Map) found = probed
    else if (probed !== null && typeof probed === 'object') found = new Map(Object.entries(probed))
  } catch (error) {
    warnings.push(`环境探测失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const tools = COMMON_TOOLS.map((spec) => {
    const hit = found.get(spec.name) ?? null
    const hasPath = hit !== null && typeof hit === 'object' && typeof hit.path === 'string' && hit.path !== ''
    return {
      name: spec.name,
      category: spec.category,
      path: hasPath ? hit.path : null,
      version: hasPath && typeof hit.version === 'string' && hit.version !== '' ? cleanVersion(hit.version) : null,
      found: hasPath,
    }
  })

  const missing = tools.filter((tool) => !tool.found).map((tool) => tool.name)
  const groups = CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    items: tools.filter((tool) => tool.category === category && tool.found),
  })).filter((group) => group.items.length > 0)

  const { pathEntries, vars } = readEnvDetails(env)

  return {
    generatedAt: new Date(deps.now?.() ?? Date.now()).toISOString(),
    host,
    tools,
    groups,
    missing,
    pathEntries,
    vars,
    warnings,
  }
}

/** 读 PATH 与白名单环境变量。PATH 变量名在 Windows 上可能叫 Path。 */
function readEnvDetails(env) {
  const source = env ?? {}
  const rawPath = typeof source.PATH === 'string' ? source.PATH : (typeof source.Path === 'string' ? source.Path : '')
  const pathEntries = rawPath
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')

  const vars = {}
  for (const name of ALLOWED_ENV_VARS) {
    const value = source[name]
    if (typeof value !== 'string' || value === '') continue
    if (SENSITIVE_NAME.test(name)) continue
    vars[name] = value
  }
  return { pathEntries, vars }
}

/** 读主机信息。不用 PowerShell：Node 自带的信息够用，还能少开一次子进程。 */
function readHost(platform) {
  return {
    platform,
    osVersion: typeof os.version === 'function' ? os.version() : os.type(),
    release: os.release(),
    arch: os.arch(),
    memoryGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    hostname: os.hostname(),
  }
}

/** 版本号可能带换行或整段帮助文本，只留第一行并限长。 */
function cleanVersion(value) {
  const first = String(value).split(/\r?\n/u)[0].trim()
  return first.length > 80 ? `${first.slice(0, 77)}…` : first
}

// ---------- 探针 ----------

/**
 * 默认探针：Windows 用 PowerShell，其余用 /bin/sh，一次跑完所有工具。
 * @param {string[]} names 工具名列表。
 * @param {string} [platform] 平台。
 * @returns {Promise<Map<string, {path: string, version: string|null}|null>>} 名字到探测结果的映射。
 */
async function defaultRunProbe(names, platform = process.platform) {
  return platform === 'win32' ? probeWindows(names) : probePosix(names)
}

async function probeWindows(names) {
  const { stdout } = await runCommand(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', buildWindowsScript(names)], {
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  })
  const text = String(stdout).replace(/^\uFEFF/u, '').trim()
  if (text === '') return new Map()
  const parsed = JSON.parse(text)
  const rows = Array.isArray(parsed) ? parsed : [parsed]
  const found = new Map()
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || typeof row.name !== 'string') continue
    const hasPath = typeof row.path === 'string' && row.path !== ''
    found.set(row.name, hasPath ? { path: row.path, version: row.version ?? null } : null)
  }
  return found
}

async function probePosix(names) {
  const { stdout } = await runCommand('/bin/sh', ['-c', buildPosixScript(names)], { timeout: 30000, maxBuffer: 8 * 1024 * 1024 })
  const found = new Map()
  for (const line of String(stdout).split(/\r?\n/u)) {
    if (line === '') continue
    const [name, toolPath = '', version = ''] = line.split('\t')
    if (typeof name !== 'string' || name === '') continue
    found.set(name, toolPath !== '' ? { path: toolPath, version: version === '' ? null : version } : null)
  }
  return found
}

/**
 * PowerShell 探针脚本。`Get-Command -CommandType Application` 避免把 curl 之类的别名当成真命令。
 *
 * 版本捕获必须经 `cmd /c` 合并 stderr，理由是两条踩过的坑：
 *   1. `$ErrorActionPreference = "SilentlyContinue"` 下，`2>&1` 的 stderr 记录会被吞
 *      （java、npm 的版本就打这里出来，直接 `& java -version 2>&1` 拿到 0 行）；
 *   2. 用 `| Select-Object -First 1` 截断管道会提前终止上游进程，把 `$LASTEXITCODE`
 *      污染成 -1，还会让 `$raw` 保留上一轮的值，导致 npm 报出 git 的版本号。
 * 所以改成 `@(& cmd /c "...")` 收集全部输出、每轮重置变量，再自行取第一行。
 */
export function buildWindowsScript(names) {
  const list = names.map((name) => `'${String(name).replace(/'/gu, "''")}'`).join(',')
  return [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$ErrorActionPreference = "SilentlyContinue"',
    `$names = @(${list})`,
    '$out = @()',
    'foreach ($n in $names) {',
    '  $cmd = Get-Command -Name $n -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1',
    '  if ($null -eq $cmd) { $out += [pscustomobject]@{ name = $n; path = $null; version = $null }; continue }',
    '  $exe = $cmd.Source',
    '  $ver = $null',
    '  $flags = @("--version", "-version", "-v")',
    '  if ($n -eq "go") { $flags = @("version") }',
    '  foreach ($f in $flags) {',
    '    $lines = @(& cmd /c "`"$exe`" $f 2>&1")',
    '    if ($LASTEXITCODE -eq 0 -and $lines.Count -gt 0) {',
    '      $line = ([string]$lines[0]).Trim()',
    '      if ($line -ne "") { $ver = $line; break }',
    '    }',
    '  }',
    '  $out += [pscustomobject]@{ name = $n; path = $exe; version = $ver }',
    '}',
    '$out | ConvertTo-Json -Compress -Depth 3',
  ].join('\n')
}

/** /bin/sh 探针脚本，输出 name\tpath\tversion 三列。 */
function buildPosixScript(names) {
  const list = names.map((name) => `'${String(name).replace(/'/gu, "'\\''")}'`).join(' ')
  return [
    `for n in ${list}; do`,
    '  p=$(command -v "$n" 2>/dev/null)',
    '  if [ -n "$p" ]; then',
    '    case "$n" in',
    '      go) v=$(go version 2>&1 | head -n 1) ;;',
    '      *) v=$("$n" --version 2>&1 | head -n 1) ;;',
    '    esac',
    '    printf "%s\\t%s\\t%s\\n" "$n" "$p" "$v"',
    '  else',
    '    printf "%s\\t\\t\\n" "$n"',
    '  fi',
    'done',
  ].join('\n')
}

function powershellPath() {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function runCommand(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error !== null && error !== undefined) {
        reject(error)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

// ---------- 工具 ----------

/**
 * 构造 machine_env 工具定义。
 * @param {object} ctx Cordis 上下文（当前未用到，保留以与 screenshot 一致）。
 * @param {object} [options] 配置 + 测试注入点（probe / host / platform）。
 * @returns {object} 可直接交给 ctx.tools.register 的工具定义。
 */
export function createMachineEnvTool(ctx, options = {}) {
  const config = normalizeEnvConfig(options)
  const runProbe = options.probe ?? defaultRunProbe
  const platform = options.platform ?? process.platform
  const host = options.host ?? readHost(platform)
  let cache = null

  async function getReport(refresh) {
    if (refresh !== true && cache !== null && Date.now() - cache.at < config.ttlMs) {
      return { report: cache.report, cached: true }
    }
    const report = await collectEnvironment({ host, runProbe, platform })
    cache = { at: Date.now(), report }
    return { report, cached: false }
  }

  return {
    name: config.toolName,
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => renderEnvValue(value),
    },
    isConcurrencySafe: () => true,

    async execute(args = {}) {
      const refresh = args.refresh === true
      const scope = args.scope === 'tool' || args.scope === 'path' ? args.scope : 'summary'

      if (scope === 'tool') {
        const name = normalizeToolName(args.name)
        if (name === '') return { ok: false, scope, code: 'MISSING_NAME', message: 'scope=tool 需要传 name，例如 name=node' }
        const { report } = await getReport(refresh)
        const known = report.tools.find((tool) => tool.name === name)
        if (known !== undefined) return { ok: true, scope, tool: known, cached: false }
        let hit = null
        try {
          hit = (await runProbe([name], platform)).get(name) ?? null
        } catch {
          hit = null
        }
        if (hit === null || typeof hit.path !== 'string' || hit.path === '') {
          return { ok: false, scope, code: 'ToolNotFound', message: `PATH 上找不到 ${name}` }
        }
        return {
          ok: true,
          scope,
          tool: {
            name,
            category: 'tool',
            path: hit.path,
            version: typeof hit.version === 'string' && hit.version !== '' ? cleanVersion(hit.version) : null,
            found: true,
          },
        }
      }

      const { report, cached } = await getReport(refresh)
      return { ok: true, scope, report, cached }
    },
  }
}

/** 工具名只允许命令名常用字符，顺便挡住往 PowerShell 脚本里塞引号的路。 */
function normalizeToolName(value) {
  if (typeof value !== 'string') return ''
  const name = value.trim().toLowerCase()
  if (name === '' || name.length > 64) return ''
  return /^[a-z0-9._-]+$/u.test(name) ? name : ''
}

/**
 * 规范化配置。
 * @param {object} [raw] 插件 config。
 * @returns {{enabled: boolean, toolName: string, ttlMs: number}}
 */
export function normalizeEnvConfig(raw = {}) {
  const config = raw ?? {}
  const ttl = Number(config.envTtlMs)
  return {
    enabled: config.env !== false && config.envEnabled !== false,
    toolName: typeof config.envToolName === 'string' && config.envToolName.trim() !== '' ? config.envToolName.trim() : 'machine_env',
    ttlMs: Number.isFinite(ttl) && ttl >= 0 ? Math.trunc(ttl) : 120000,
  }
}

// ---------- 渲染 ----------

/**
 * 把工具返回值渲染成文本块。
 * @param {object} value 工具返回值。
 * @returns {Array<{type: 'text', text: string}>} 内容块。
 */
export function renderEnvValue(value) {
  if (value === null || value === undefined || value.ok !== true) {
    const code = value?.code ?? 'MACHINE_ENV_FAILED'
    const lines = [`<machine-env-error>${code}</machine-env-error>`]
    if (typeof value?.message === 'string' && value.message !== '') lines.push(value.message)
    return [{ type: 'text', text: lines.join('\n') }]
  }
  if (value.scope === 'tool') return [{ type: 'text', text: renderToolDetail(value.tool) }]
  if (value.scope === 'path') return [{ type: 'text', text: renderPathDetails(value.report) }]
  return [{ type: 'text', text: renderSummary(value.report, value.cached) }]
}

function renderSummary(report, cached) {
  const host = report?.host ?? {}
  const lines = ['# 本机环境']
  const header = [
    host.hostname,
    `${host.osVersion ?? host.platform ?? '未知系统'}${host.release ? ` (${host.release})` : ''}`,
    host.arch,
    Number.isFinite(host.memoryGB) ? `${host.memoryGB} GB` : null,
  ].filter((part) => typeof part === 'string' && part !== '')
  lines.push(header.join(' · '))
  lines.push(`生成于 ${formatTime(report?.generatedAt)}${cached === true ? ' · 缓存命中' : ''}`)
  lines.push('')

  for (const group of report?.groups ?? []) {
    lines.push(`## ${group.label}`)
    for (const item of group.items) {
      lines.push(`  ${pad(item.name, 12)}${pad(shortText(item.version ?? '版本未知', 30), 32)}${shortenPath(item.path, 60)}`)
    }
    lines.push('')
  }

  const missing = report?.missing ?? []
  if (missing.length > 0) {
    lines.push('## 常用但缺失（PATH 上找不到）')
    lines.push(...wrapList(missing, 76))
    lines.push('')
  }

  const warnings = report?.warnings ?? []
  if (warnings.length > 0) {
    lines.push('## 警告')
    for (const warning of warnings) lines.push(`- ${warning}`)
    lines.push('')
  }

  lines.push('## 提示')
  lines.push('- 「缺失」只表示 PATH 上没有，可能装了但没进 PATH。')
  lines.push('- 想查清单外的工具，传 scope=tool 和 name。')
  lines.push('- 需要最新数据传 refresh=true。')

  return lines.join('\n').replace(/\n{3,}/gu, '\n\n').trim()
}

function renderToolDetail(tool) {
  if (tool === null || tool === undefined) return '没有工具信息。'
  const lines = [`# ${tool.name}`]
  if (tool.found !== true || tool.path === null || tool.path === undefined) {
    lines.push('PATH 上找不到这个命令。')
    return lines.join('\n')
  }
  lines.push(`版本：${tool.version ?? '未知'}`)
  lines.push(`路径：${tool.path}`)
  lines.push(`分类：${tool.category ?? 'tool'}`)
  return lines.join('\n')
}

function renderPathDetails(report) {
  const lines = ['# PATH']
  const entries = report?.pathEntries ?? []
  if (entries.length === 0) lines.push('（空）')
  entries.forEach((entry, index) => lines.push(`${String(index + 1).padStart(2, ' ')}. ${entry}`))
  lines.push('')
  lines.push('# 环境变量（白名单）')
  const vars = Object.entries(report?.vars ?? {})
  if (vars.length === 0) lines.push('（无）')
  for (const [name, value] of vars) lines.push(`${name} = ${value}`)
  return lines.join('\n')
}

function formatTime(iso) {
  if (typeof iso !== 'string' || iso === '') return '未知时间'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { hour12: false })
}

/** 按字符数补空格。工具名与版本都是 ASCII，直接用 slice 截断即可。 */
function pad(text, width) {
  const value = String(text ?? '')
  if (value.length >= width) return `${value.slice(0, width - 1)} `
  return `${value}${' '.repeat(width - value.length)}`
}

function shortenPath(value, limit) {
  if (typeof value !== 'string' || value === '') return ''
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`
}

/** 版本号可能很长（curl 那行 200 多字符），渲染时再截一次，保证每行宽度可控。 */
function shortText(value, limit) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/** 把长清单折成多行，避免单行几千字符。 */
function wrapList(items, width) {
  const lines = []
  let current = ''
  for (const item of items) {
    if (current === '') {
      current = item
    } else if (current.length + 1 + item.length <= width) {
      current += ` ${item}`
    } else {
      lines.push(current)
      current = item
    }
  }
  if (current !== '') lines.push(current)
  return lines
}
