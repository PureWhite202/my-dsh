/**
 * lazy-skills — 懒加载技能（hidden 模式）。
 *
 * 目录里的技能不注册进 `ctx.skills`，所以模型技能目录、`/` 菜单、`skills/list`
 * 都看不到它们；插件自己在 `agent/pre-step` 上识别用户打出的 `/名字`，
 * 当场读盘、当场把正文注入本轮。
 *
 * 三个设计取舍：
 *   1. 手势与宿主同形（`/(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g`），
 *      用户不用记第二套语法；名字撞上宿主命令时客户端会先按命令处理，所以技能名要避开它们；
 *   2. 注入体与宿主 `renderSkillContent()` 逐字一致，消息源用原生 `skill-invocation`，
 *      模型侧和转写区都当普通技能注入；
 *   3. 每次触发都重新读文件，改 SKILL.md 立即生效，不需要重载插件或刷新页面。
 *
 * 不导入任何 @deepseek-ai 包：消息对象按 `createUserMessage` 的形状手写
 * （`{ id, role, content, source }`），和 readonly-guard 保持同一套做法。
 */

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

/** 插件根目录（解析相对的 `dir` 配置用）。 */
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))

/** 插件名；宿主按 cordis 约定读取。 */
export const name = 'lazy-skills'

/** 只要有 Agent 循环就能工作；commands / skills 都是可选依赖。 */
export const inject = ['agents']

/** 技能名语法，与宿主 `isSkillName` 一致。 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 用户手势正则，与 `@deepseek-ai/dsh-tool-skill` 的 `SKILL_GESTURE` 逐字一致。 */
const GESTURE = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g

/** 命令输出协议的首行标识，客户端按这个版本解析。 */
export const PROTOCOL = 'lazy-skills/1'

/** 正文超过这个字节数仍然注入，只在日志里记一条（spec §3.5）。 */
const MAX_INJECT_BYTES = 1024 * 1024

/**
 * 解析 SKILL.md 的 YAML frontmatter。
 *
 * 只支持这里真正用得到的子集：顶格 `key: value`、双引号/单引号标量、
 * `|` / `>` 块标量。技能名和描述之外的多层结构直接忽略，不影响正文。
 *
 * @param raw 文件全文。
 * @returns `{ data, body }`；没有首尾 `---` 分隔时返回 undefined。
 */
export function parseFrontmatter(raw) {
  if (typeof raw !== 'string') return undefined
  const text = raw.replace(/^\uFEFF/, '')
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines[0] !== '---') return undefined

  const data = {}
  let index = 1
  let closed = false
  while (index < lines.length) {
    const line = lines[index]
    if (line === '---') {
      closed = true
      index += 1
      break
    }
    const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(line)
    if (match === null) {
      index += 1
      continue
    }
    const key = match[1]
    const rest = match[2].trim()
    if (rest === '|' || rest === '>') {
      const block = []
      index += 1
      while (index < lines.length) {
        const inner = lines[index]
        if (inner === '---' || /^[A-Za-z0-9_-]+:/.test(inner)) break
        if (inner !== '' && !inner.startsWith(' ') && !inner.startsWith('\t')) break
        block.push(inner.trim())
        index += 1
      }
      while (block.length > 0 && block[block.length - 1] === '') block.pop()
      data[key] = rest === '|' ? block.join('\n') : block.join(' ').replace(/\s+/g, ' ').trim()
      continue
    }
    data[key] = unquote(rest)
    index += 1
  }
  if (!closed) return undefined
  return { data, body: lines.slice(index).join('\n') }
}

/**
 * 去掉标量两端的引号并还原转义。
 * @param value 已 trim 的原始值。
 * @returns 去引号后的字符串。
 */
function unquote(value) {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value
      .slice(1, -1)
      .replace(/\\(["\\])/g, '$1')
      .replace(/\\n/g, '\n')
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

/**
 * 读一个技能文件并解析成技能对象。
 * @param file SKILL.md 绝对路径。
 * @param fallbackName frontmatter 没写 name 时用的目录名。
 * @returns `{ skill }` 或 `{ reason }`。
 */
function readEntry(file, fallbackName) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return { reason: '缺 SKILL.md' }
  }
  const parsed = parseFrontmatter(raw)
  if (parsed === undefined) return { reason: '无法解析 frontmatter' }

  const declared = typeof parsed.data.name === 'string' ? parsed.data.name.trim() : ''
  const name = declared === '' ? fallbackName : declared
  if (!SKILL_NAME.test(name)) return { reason: '名字不合法' }

  const content = parsed.body.trim()
  if (content === '') return { reason: '正文为空' }

  // 描述只用于面板显示；折叠换行，避免命令输出的「一行一条」协议被拆行。
  const description = typeof parsed.data.description === 'string'
    ? parsed.data.description.replace(/\s*\r?\n\s*/g, ' ').trim()
    : ''
  return { skill: { name, description, file, dir: dirname(file), content } }
}

/**
 * 列出目录下的技能条目（含坏条目）。
 * @param dir 懒加载根目录。
 * @returns 按名字排序的条目；目录不存在时返回空数组。
 */
export function listSkills(dir) {
  const entries = []
  for (const entryName of skillEntries(dir)) {
    const file = join(dir, entryName, 'SKILL.md')
    const result = readEntry(file, entryName)
    if (result.skill !== undefined) {
      entries.push({ ...result.skill, ok: true })
    } else {
      entries.push({ name: entryName, description: '', file, ok: false, reason: result.reason })
    }
  }
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return entries
}

/**
 * 按名字读一个技能：先试同名目录，再按 frontmatter 的 name 扫描。
 * @param dir 懒加载根目录。
 * @param name 用户打出来的名字。
 * @returns 技能对象，找不到返回 undefined。
 */
export function readSkill(dir, name) {
  if (typeof name !== 'string' || !SKILL_NAME.test(name)) return undefined

  const direct = readEntry(join(dir, name, 'SKILL.md'), name)
  if (direct.skill !== undefined && direct.skill.name === name) return direct.skill

  for (const entryName of skillEntries(dir)) {
    if (entryName === name) continue
    const result = readEntry(join(dir, entryName, 'SKILL.md'), entryName)
    if (result.skill !== undefined && result.skill.name === name) return result.skill
  }
  return undefined
}

/**
 * 列出一级子目录名（跳过隐藏目录）。
 * @param dir 根目录。
 * @returns 目录名数组；读不到时返回空数组。
 */
function skillEntries(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort()
}

/**
 * 按宿主的 `renderSkillContent()` 渲染技能，模型侧看不出与原生注入的区别。
 * @param skill `{ name, dir, content }`。
 * @returns `<skill_content>` 整段文本。
 */
export function renderSkillContent(skill) {
  return [
    `<skill_content name="${escapeAttr(skill.name)}">`,
    '<skill_resources>',
    `Base directory for this skill: ${escapeText(skill.dir)}`,
    'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
    '</skill_resources>',
    '',
    '<skill_instructions>',
    skill.content,
    '</skill_instructions>',
    '</skill_content>',
  ].join('\n')
}

/** 转义属性值里的 `&`、`"`、`<`。 */
function escapeAttr(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

/** 转义嵌入位置里的 `&`、`<`、`>`。 */
function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * 从本轮的用户消息里取 `/名字` 手势。
 * @param messages pre-step 决策消息数组。
 * @returns 按首次出现排序、去重后的名字数组。
 */
export function gestureNames(messages) {
  const names = []
  if (!Array.isArray(messages)) return names
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue
    if (message.source === undefined || message.source.kind !== 'user') continue
    if (!Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (block === null || typeof block !== 'object') continue
      if (block.type !== 'text' || typeof block.text !== 'string') continue
      for (const match of block.text.matchAll(GESTURE)) {
        const name = match[2]
        if (name !== undefined && !names.includes(name)) names.push(name)
      }
    }
  }
  return names
}

/**
 * 构造注入用的 user 消息，字段形状与宿主 `createUserMessage` 一致。
 * @param skill `{ name, dir, content }`。
 * @returns 冻结的 user 消息。
 */
export function buildInjectedMessage(skill) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text: renderSkillContent(skill) })]),
    source: Object.freeze({ kind: 'skill-invocation', name: skill.name, form: 'instructions' }),
  })
}

/**
 * 插件入口。
 * @param ctx Cordis 上下文。
 * @param config `{ enabled, dir }`，全部可省略。
 */
export function apply(ctx, config = {}) {
  if (ctx === null || typeof ctx !== 'object') return
  if (!booleanOption(config, 'enabled', true)) return

  const dir = directoryOption(config, 'dir', defaultDir())

  if (typeof ctx.on === 'function') {
    ctx.on('agent/pre-step', async (props, next) => {
      const decision = await next()
      if (decision === null || typeof decision !== 'object' || decision.kind === 'reject') return decision
      try {
        return await injectSkills(ctx, dir, props, decision)
      } catch (error) {
        ctx.logger?.warn?.('lazy-skills: 注入失败，本轮按原文处理：%s', messageOf(error))
        return decision
      }
    })
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['commands'], (scope) => {
      const commands = scope?.commands
      if (commands === undefined || commands === null || typeof commands.register !== 'function') return
      commands.register({
        name: 'lazy-skill',
        description: '列出懒加载技能目录里的技能，或打开该目录（这些技能不进 DSH 技能目录，只在输入 /名字 时按需加载）',
        input: { hint: 'list | open' },
        handler: (invocation) => handleCommand({ dir, invocation }),
      })
    })
  }
}

/**
 * 把目录内容渲染成命令输出。
 *
 * 首行是协议标识与绝对目录，之后每条一行：`- 名字 :: 描述 :: 文件`；
 * 坏条目以 `- !目录名 :: 原因 :: 文件` 的形式保留，面板据此显示警告。
 *
 * @param dir 懒加载根目录。
 * @param skills 已扫描的条目（省略时现场扫描）。
 * @returns 完整文本。
 */
export function formatListing(dir, skills = listSkills(dir)) {
  const lines = [`${PROTOCOL} ${dir}`]
  for (const entry of skills) {
    if (entry.ok) {
      lines.push(`- ${entry.name} :: ${entry.description} :: ${entry.file}`)
    } else {
      lines.push(`- !${entry.name} :: ${entry.reason} :: ${entry.file}`)
    }
  }
  return lines.join('\n')
}

/**
 * 用系统文件管理器打开懒加载目录（不存在就先建）。
 * @param dir 目录。
 * @param spawnImpl 可注入的子进程工厂（测试用）。
 * @returns 实际调用的命令名。
 */
export function openDirectory(dir, spawnImpl = spawn) {
  mkdirSync(dir, { recursive: true })
  const platform = process.platform
  const command = platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawnImpl(command, [dir], { detached: true, stdio: 'ignore' })
  if (child !== null && typeof child === 'object' && typeof child.unref === 'function') child.unref()
  return command
}

/**
 * `/lazy-skill` 的子命令处理。
 * @param options `{ dir, invocation, spawn }`。
 * @returns 命令结果 `{ kind, text }`。
 */
export function handleCommand(options = {}) {
  const { dir, invocation, spawn: spawnImpl } = options
  const raw = typeof invocation?.rawInput === 'string' ? invocation.rawInput.trim() : ''
  const verb = raw === '' ? 'list' : raw.split(/\s+/)[0]

  if (verb === 'list') return { kind: 'success', text: formatListing(dir) }
  if (verb === 'open') {
    try {
      openDirectory(dir, spawnImpl)
      return { kind: 'success', text: `已打开 ${dir}` }
    } catch (error) {
      return { kind: 'error', text: `打开目录失败：${messageOf(error)}` }
    }
  }
  return { kind: 'error', text: `未知子命令 "${verb}"；可用：list、open` }
}

/**
 * 把命中的懒加载技能追加到本轮声明消息末尾。
 * @param ctx Cordis 上下文。
 * @param dir 懒加载根目录。
 * @param props pre-step 参数 `{ agent, messages, signal }`。
 * @param decision 下游已给出的决策。
 * @returns 追加后的决策；没有可注入内容时原样返回。
 */
async function injectSkills(ctx, dir, props, decision) {
  const options = props !== null && typeof props === 'object' ? props : {}
  const names = gestureNames(options.messages)
  if (names.length === 0) return decision

  const injections = []
  for (const name of names) {
    if (options.signal?.aborted === true) break
    try {
      const skill = readSkill(dir, name)
      if (skill === undefined) continue
      if (await registeredElsewhere(ctx, options.agent, name, options.signal)) continue
      const bytes = Buffer.byteLength(skill.content, 'utf8')
      if (bytes > MAX_INJECT_BYTES) {
        ctx.logger?.warn?.('lazy-skills: 技能 "%s" 正文 %d 字节，超过 1 MiB，仍然注入', name, bytes)
      }
      injections.push(buildInjectedMessage(skill))
    } catch (error) {
      // 一条技能出问题只跳过它自己，同一批里的其它名字照常处理。
      ctx.logger?.warn?.('lazy-skills: 技能 "%s" 注入失败，已跳过：%s', name, messageOf(error))
    }
  }
  if (injections.length === 0) return decision

  const base = Array.isArray(decision.messages) ? decision.messages : []
  return { ...decision, messages: [...base, ...injections] }
}

/**
 * 这个名字是否已经被 DSH 的正常技能注册表接管。
 *
 * 两边同名时宿主会自己注入一次，插件必须让路；注册表服务缺失或查询失败时
 * 当作"没有"，因为用户明确打出了这个手势，注入比漏注入更符合预期。
 *
 * @param ctx Cordis 上下文。
 * @param agent 当前 Agent（做 scope 用，可为 undefined）。
 * @param name 技能名。
 * @param signal 本轮的取消信号。
 * @returns 注册表中存在同名技能时为 true。
 */
async function registeredElsewhere(ctx, agent, name, signal) {
  try {
    const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
    if (skills === undefined || skills === null || typeof skills.get !== 'function') return false
    const cwd = await workingDirectoryOf(ctx, agent, signal)
    const found = await skills.get(name, {
      ...(cwd === undefined ? {} : { cwd }),
      ...(agent === undefined ? {} : { scope: agent }),
      ...(signal === undefined ? {} : { signal }),
    })
    return found !== undefined && found !== null
  } catch {
    return false
  }
}

/**
 * 取当前 Agent 的工作目录（注册表按 cwd 解析项目级技能）。
 * @returns 绝对路径，取不到时 undefined。
 */
async function workingDirectoryOf(ctx, agent, signal) {
  if (agent === undefined || typeof ctx.get !== 'function') return undefined
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined || workingDirectory === null) return undefined
  if (typeof workingDirectory.ensure !== 'function') return undefined
  try {
    return await workingDirectory.ensure(agent, signal)
  } catch {
    return undefined
  }
}

/**
 * 默认目录：`$DSH_HOME/lazy-skills`，没有 DSH_HOME 时 `~/.dsh/lazy-skills`。
 * @returns 绝对路径。
 */
function defaultDir() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(expandHome(home), 'lazy-skills')
}

/** 展开开头的 `~`。 */
function expandHome(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

/** 读布尔配置，类型不对时回退默认值。 */
function booleanOption(config, key, fallback) {
  const value = config?.[key]
  return typeof value === 'boolean' ? value : fallback
}

/** 读目录配置；相对路径按插件目录解析，支持 `~/` 前缀。 */
function directoryOption(config, key, fallback) {
  const value = config?.[key]
  if (typeof value !== 'string' || value.trim() === '') return fallback
  const expanded = expandHome(value.trim())
  return isAbsolute(expanded) ? expanded : resolve(PLUGIN_DIR, expanded)
}

/** 把任意抛出值渲染成一行文本。 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

