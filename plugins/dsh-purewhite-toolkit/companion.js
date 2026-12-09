/**
 * companion — 陪伴终端（右侧边栏旁路会话）的宿主侧。
 *
 * 陪伴终端是一个**独立的普通会话**（root session），不是主会话的子会话：
 * 子会话每回答一次都会给父会话发一条「Background subagent … finished」完成通知，
 * 主会话因此被叫醒、自己起一轮。独立会话没有这条链路，主会话全程不受影响。
 *
 * 一块功能拆成四层，全部从这个文件出发：
 *   1. 纯函数：命令解析、主会话记录渲染、模式提示词（本段）；
 *   2. 会话投影：子会话日志里的 `companion/link` 说明「我是谁的陪伴终端、哪种模式」，
 *      主会话日志里的 `companion/spawn` 记下「我开过哪些陪伴终端」（客户端按它找新会话）；
 *   3. 提示词贡献：模式系统分区 + 主会话记录的运行时上下文；
 *   4. `/companion` 命令：新建一个普通会话，写两条标记事件，再把握手消息投进去。
 *
 * 依赖约定：不 import 任何 @deepseek-ai 包，消息与事件按宿主既有类型手写，
 * 和 readonly-guard / lazy-skills 保持同一套做法。
 */

import { randomUUID } from 'node:crypto'

/** spawn label 前缀：老版本子会话用 `companion-plan` / `companion-ask` 记模式。 */
export const LABEL_PREFIX = 'companion'

/** 陪伴会话自己日志里的标记事件：我已挂在哪个主会话上、哪种模式。 */
export const LINK_EVENT = 'companion/link'

/** 主会话日志里的标记事件：我开过哪个陪伴会话。 */
export const SPAWN_EVENT = 'companion/spawn'

/** 主会话最多记多少条「开过谁」，够客户端找最新的那条就行。 */
export const MAX_LINKS = 40

/** 陪伴终端的两种模式。 */
export const MODES = Object.freeze(['plan', 'ask'])

/** 摘要渲染的默认参数。 */
export const DIGEST_DEFAULTS = Object.freeze({
  window: 12,
  maxChars: 8000,
  perMessageChars: 600,
  toolResultChars: 300,
})

/**
 * 解析 `/companion` 的输入。
 *
 * 只认 `new plan` / `new ask`，大小写不敏感，多余词算错。
 *
 * @param rawInput 命令后面的原始文本。
 * @returns `{ kind: 'new', mode }` 或 `{ kind: 'error', message }`。
 */
export function parseCommand(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : ''
  const words = text === '' ? [] : text.split(/\s+/)

  if (words.length !== 2 || words[0].toLowerCase() !== 'new') {
    return { kind: 'error', message: '用法：/companion new plan|ask（在主会话里执行）' }
  }
  const mode = words[1].toLowerCase()
  if (mode !== 'plan' && mode !== 'ask') {
    return { kind: 'error', message: `不认识模式 "${words[1]}"；用法：/companion new plan|ask` }
  }
  return { kind: 'new', mode }
}

/**
 * 模式对应的 spawn label。
 * @param mode 模式名。
 * @returns `companion-<mode>`；模式非法时 null。
 */
export function companionLabel(mode) {
  return mode === 'plan' || mode === 'ask' ? `${LABEL_PREFIX}-${mode}` : null
}

/**
 * 从 spawn label 还原模式。
 *
 * 客户端 `client.js` 里有一份等价的 `modeFromCompanionLabel()`（浏览器模块不能
 * import 宿主模块）；改这里的前缀或取值时，两边必须一起改。
 *
 * @param label 任意 label。
 * @returns `'plan'` / `'ask'`；不是陪伴终端的 label 时 null。
 */
export function modeFromLabel(label) {
  if (typeof label !== 'string') return null
  if (label === `${LABEL_PREFIX}-plan`) return 'plan'
  if (label === `${LABEL_PREFIX}-ask`) return 'ask'
  return null
}

/**
 * 模式的中文名，用于命令回执。
 * @param mode 模式名。
 * @returns 中文名；未知模式回退成 `询问模式`。
 */
export function modeName(mode) {
  return mode === 'plan' ? '计划模式' : '询问模式'
}

/**
 * 把主会话的模型可见历史渲染成一段给陪伴会话看的文本。
 *
 * 只保留用户 / 助手 / 工具结果三类；跳过思考块、系统消息、开发者消息；
 * 工具调用只留名字（参数可能很长，没有参考价值）。
 *
 * @param messages `session.deriveMessages()` 的结果。
 * @param options `{ window, maxChars, perMessageChars, toolResultChars, sessionId }`。
 * @returns `<main_session_record>` 包起来的文本；没有可渲染内容时返回空串。
 */
export function renderDigest(messages, options = {}) {
  const settings = { ...DIGEST_DEFAULTS, ...(options ?? {}) }
  const lines = []

  for (const message of Array.isArray(messages) ? messages : []) {
    if (message === null || typeof message !== 'object') continue
    const role = message.role
    if (role !== 'user' && role !== 'assistant' && role !== 'tool') continue

    const limit = role === 'tool'
      ? Math.min(settings.toolResultChars, settings.perMessageChars)
      : settings.perMessageChars
    const body = truncate(blocksText(message.content), limit)
    if (body === '') continue
    lines.push(`${labelOf(role)} ${body}`)
  }

  if (lines.length === 0) return ''

  const windowStart = Math.max(0, lines.length - settings.window)
  const kept = lines.slice(windowStart)
  let truncated = windowStart > 0
  while (kept.length > 1 && totalLength(kept) > settings.maxChars) {
    kept.shift()
    truncated = true
  }

  const session = typeof settings.sessionId === 'string' ? settings.sessionId.slice(0, 8) : ''
  return [
    `<main_session_record session="${session}" messages="${kept.length}" truncated="${truncated}">`,
    ...kept,
    '</main_session_record>',
  ].join('\n')
}

/**
 * 按模式给出系统提示词分区正文。
 * @param mode `'plan'` 或 `'ask'`。
 * @returns 该模式的中文规则；未知模式返回空串。
 */
export function modeSection(mode) {
  if (mode === 'plan') {
    return [
      '你是主对话右侧边栏里的「陪伴终端」，运行在只读模式。这里的「计划模式」是陪伴终端自己的模式，不是会话的 plan mode：你不会动手实现任何东西。',
      '',
      '你读到的主会话记录来自用户的主对话，不是你自己的工作记录。',
      '',
      '规则：',
      '1. 先读主会话记录，弄清用户正在做的是什么。',
      '2. 每轮只问最关键的 1–2 个细节，等用户回答后再问下一个。不要一次抛一串问题。',
      '3. 需求够清楚后，输出一份 Markdown 清单：每行一项可执行的工作，带先后顺序和验收标准。',
      '4. 不改文件、不执行命令、不申请升权。',
      '5. 回答用中文，简短直接。',
    ].join('\n')
  }
  if (mode === 'ask') {
    return [
      '你是主对话右侧边栏里的「陪伴终端」，运行在只读模式。用户会就主会话里正在发生的事、已经做过的决定、项目本身向你提问。',
      '',
      '规则：',
      '1. 以运行时会话上下文里的主会话记录为依据回答。记录里没有的，直说「记录里没有」，不要猜。',
      '2. 需要时可以读文件核对，但不改任何东西、不执行会写盘或提权的命令。',
      '3. 回答简短，先给结论；引用主会话时点明对应原话。',
      '4. 回答用中文。',
    ].join('\n')
  }
  return ''
}

/**
 * 派生陪伴终端时用的第一条用户消息。
 * @param mode 模式名。
 * @returns 握手文本。
 */
export function handshakePrompt(mode) {
  return [
    `你是刚接入的陪伴终端（${modeName(mode)}）。`,
    '先读运行时会话上下文里的主会话记录，用两三句话说明你看到的当前进展，然后等待用户提问。',
    '不要做别的事，也不要执行任何工具。',
  ].join('')
}

/** 历史折叠栏最多保留的轮次条目。 */
export const MAX_HISTORY_TURNS = 120

/**
 * 从陪伴会话自己的日志里认出「这是谁的陪伴终端、哪种模式」。
 *
 * 新式会话写的是 `companion/link`（创建时由本插件追加，第一条用户消息之前就在）；
 * 老式子会话没有这条事件，退回去读 `subagent/descriptor` 的 label，
 * 父会话 id 取 header 的 parentSession。
 */
export const COMPANION_STATE_PROJECTION = {
  key: 'companionState',
  stateVersion: 2,
  stateSchema: { parse: (value) => value },
  init: () => ({ label: null, mode: null, parentSessionId: null }),
  apply(state, event) {
    if (event === null || typeof event !== 'object') return state

    if (event.type === LINK_EVENT) {
      const data = event.data
      if (data === null || typeof data !== 'object') return state
      const mode = MODES.includes(data.mode) ? data.mode : null
      const parentSessionId = typeof data.parentSessionId === 'string' && data.parentSessionId !== ''
        ? data.parentSessionId
        : null
      const label = companionLabel(mode)
      if (state.label === label && state.mode === mode && state.parentSessionId === parentSessionId) return state
      return { label, mode, parentSessionId }
    }

    if (event.type !== 'subagent/descriptor') return state
    const data = event.data
    const label = data !== null && typeof data === 'object' && typeof data.label === 'string' ? data.label : null
    if (label === state.label) return state
    return { ...state, label }
  },
  wire: { viewSchema: { parse: (value) => value }, view: (state) => state },
}

/**
 * 主会话日志里「我开过哪些陪伴终端」。
 *
 * 客户端创建完新会话后，就靠这条投影拿到新会话 id（命令回执只有文本）。
 */
export const COMPANION_LINKS_PROJECTION = {
  key: 'companionLinks',
  stateVersion: 1,
  stateSchema: { parse: (value) => value },
  init: () => ({ items: [] }),
  apply(state, event) {
    if (event === null || typeof event !== 'object' || event.type !== SPAWN_EVENT) return state
    const data = event.data
    if (data === null || typeof data !== 'object') return state
    if (typeof data.childSessionId !== 'string' || data.childSessionId === '') return state
    const items = [...state.items, {
      childSessionId: data.childSessionId,
      mode: MODES.includes(data.mode) ? data.mode : null,
      time: typeof event.time === 'number' ? event.time : 0,
    }]
    return { items: items.length > MAX_LINKS ? items.slice(-MAX_LINKS) : items }
  },
  wire: { viewSchema: { parse: (value) => value }, view: (state) => state },
}

/**
 * 给历史折叠栏攒「每轮的问题与最终回答」。
 *
 * 只收人类输入（`source.kind === 'user'`）与助手的文本块；思考、工具调用、
 * 注入的上下文一律不进，正好对应面板里「只留最终输出」的展示口径。
 */
export const COMPANION_TURNS_PROJECTION = {
  key: 'companionTurns',
  stateVersion: 1,
  stateSchema: { parse: (value) => value },
  init: () => ({ turns: [], openAssistantTurn: null }),
  apply(state, event) {
    if (event === null || typeof event !== 'object') return state

    if (event.type === 'user/message') {
      const data = event.data
      if (data === null || typeof data !== 'object') return state
      if (data.source === null || typeof data.source !== 'object' || data.source.kind !== 'user') return state
      const text = plainText(data.content)
      if (text === '') return state
      return { turns: appendCapped(state.turns, { id: data.id, role: 'user', text }), openAssistantTurn: null }
    }

    if (event.type === 'assistant/message') {
      const data = event.data !== null && typeof event.data === 'object' ? event.data : undefined
      const message = data?.message
      if (message === null || typeof message !== 'object') return state
      const text = plainText(message.content)
      if (text === '') return state

      const entry = { id: message.id, role: 'assistant', text }
      const turn = typeof data.turn === 'number' ? data.turn : null
      const last = state.turns[state.turns.length - 1]
      // 一轮里可能有多个步骤（每步一条 assistant/message，前面那些多半是「我先跑一下」）。
      // 历史栏只留这一轮的最后一条，否则列出来的是中间步骤。
      if (turn !== null && turn === state.openAssistantTurn && last !== undefined && last.role === 'assistant') {
        return { turns: [...state.turns.slice(0, -1), entry], openAssistantTurn: turn }
      }
      return { turns: appendCapped(state.turns, entry), openAssistantTurn: turn }
    }

    return state
  },
  wire: { viewSchema: { parse: (value) => value }, view: (state) => state },
}

/**
 * 追加一条历史并裁到上限。
 * @param turns 现有人历史。
 * @param turn 新条目。
 * @returns 裁好的新数组。
 */
function appendCapped(turns, turn) {
  const next = [...turns, turn]
  return next.length > MAX_HISTORY_TURNS ? next.slice(-MAX_HISTORY_TURNS) : next
}

/**
 * 只取文本块的正文（历史栏用，不含工具调用）。
 * @param blocks 内容块数组。
 * @returns 拼接后的文本。
 */
function plainText(blocks) {
  const parts = []
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block === null || typeof block !== 'object') continue
    if (block.type !== 'text' || typeof block.text !== 'string') continue
    const text = block.text.trim()
    if (text !== '') parts.push(text)
  }
  return parts.join('\n')
}

/** 角色前缀，与 spec 4.4 的格式一致。 */
function labelOf(role) {
  if (role === 'user') return '[用户]'
  if (role === 'assistant') return '[助手]'
  return '[工具结果]'
}

/**
 * 取一段内容里的可见文本。
 * @param blocks 内容块数组。
 * @returns 拼接后的文本；没有可用块时返回空串。
 */
function blocksText(blocks) {
  const parts = []
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') {
      const text = block.text.trim()
      if (text !== '') parts.push(text)
    } else if (block.type === 'tool-call' && typeof block.name === 'string') {
      parts.push(`[工具调用] ${block.name}`)
    }
  }
  return parts.join('\n')
}

/**
 * 超长文本截断并标出原长。
 * @param text 原文。
 * @param max 上限。
 * @returns 截断后的文本。
 */
function truncate(text, max) {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…（已截断，原长 ${text.length} 字符）`
}

/**
 * 若干行的总长度（含换行）。
 * @param lines 行数组。
 * @returns 字符数。
 */
function totalLength(lines) {
  return lines.reduce((sum, line) => sum + line.length + 1, 0)
}

/** 插件名；宿主按 cordis 约定读取。 */
export const name = 'companion'

/** 命令与会话是硬依赖；投影、系统提示词、会话控制器按需挂载。 */
export const inject = ['commands', 'sessions']

/**
 * 插件入口。
 * @param ctx Cordis 上下文。
 * @param config 见 spec 5.1，全部可省。
 */
export function apply(ctx, config = {}) {
  if (ctx === null || typeof ctx !== 'object') return
  if (!booleanOption(config, 'enabled', true)) return

  const preset = stringOption(config, 'preset', 'companion')
  const digestWindow = numberOption(config, 'digestWindow', DIGEST_DEFAULTS.window)
  const digestMaxChars = numberOption(config, 'digestMaxChars', DIGEST_DEFAULTS.maxChars)

  /** 投影 handle 的持有者：注册是异步的，两个分区回调随时可能被调用。 */
  const projection = { handle: undefined }

  /** 刚建好的陪伴会话先记在内存里，投影没就绪也能立刻用。 */
  const links = new Map()

  /** 读投影里的陪伴会话状态；投影没就绪或抛错时给 undefined。 */
  const stateOf = (session) => {
    const handle = projection.handle
    if (handle === undefined || typeof handle.stateOf !== 'function') return undefined
    if (session === undefined || session === null) return undefined
    try {
      return handle.stateOf(session) ?? undefined
    } catch {
      return undefined
    }
  }

  /** 这个会话挂在哪个主会话上、哪种模式；不是陪伴会话时 null。 */
  const linkOf = (context) => {
    const session = sessionOf(context)
    if (session === undefined) return null
    const cached = links.get(session.id)
    if (cached !== undefined) return cached

    const state = stateOf(session)
    const mode = MODES.includes(state?.mode) ? state.mode : null
    if (typeof state?.parentSessionId === 'string' && state.parentSessionId !== '') {
      return { parentSessionId: state.parentSessionId, mode }
    }

    // 老式子会话，或投影还没就绪：只认 companion 预设与 companion-descriptor 的 label，
    // 免得把主会话记录塞给别人的子会话。
    const legacyMode = modeFromLabel(state?.label)
    if (legacyMode === null && session?.header?.agentPreset !== preset) return null
    const parentSessionId = session?.header?.parentSession
    if (typeof parentSessionId !== 'string' || parentSessionId === '') return null
    return { parentSessionId, mode: legacyMode }
  }

  const modeOf = (context) => {
    const link = linkOf(context)
    if (link !== null && link.mode !== null) return link.mode
    return modeFromLabel(stateOf(sessionOf(context))?.label)
  }

  if (typeof ctx.inject !== 'function') return

  ctx.inject(['sessionProjections'], (scope) => {
    const projections = scope?.sessionProjections
    if (projections === undefined || projections === null || typeof projections.register !== 'function') return
    const owned = []
    let disposed = false
    const register = (definition) => {
      void Promise.resolve(projections.register(definition)).then(
        (registered) => {
          if (disposed) {
            void registered?.dispose?.()
            return
          }
          owned.push(registered)
          if (definition === COMPANION_STATE_PROJECTION) projection.handle = registered
        },
        (error) => {
          ctx.logger?.warn?.('companion: 会话投影注册失败：%s', messageOf(error))
        },
      )
    }
    register(COMPANION_STATE_PROJECTION)
    register(COMPANION_LINKS_PROJECTION)
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        disposed = true
        projection.handle = undefined
        for (const handle of owned) void handle?.dispose?.()
      }, 'companion: projection')
    }
  })

  ctx.inject(['systemPrompt'], (scope) => {
    const prompt = scope?.systemPrompt
    if (prompt === undefined || prompt === null) return

    if (typeof prompt.section === 'function') {
      prompt.section({
        name: 'companion:mode',
        order: 500,
        text: (context) => {
          const mode = modeOf(context)
          return mode === null ? '' : modeSection(mode)
        },
      })
    }

    if (typeof prompt.context === 'function') {
      prompt.context({
        name: 'companion:record',
        order: 900,
        text: (context) => {
          const link = linkOf(context)
          if (link === null) return ''
          const parent = typeof ctx.sessions?.get === 'function' ? ctx.sessions.get(link.parentSessionId) : undefined
          const messages = typeof parent?.deriveMessages === 'function' ? parent.deriveMessages() : []
          return renderDigest(messages, {
            window: digestWindow,
            maxChars: digestMaxChars,
            sessionId: link.parentSessionId,
          })
        },
      })
    }
  })

  const services = { sessionController: undefined }
  ctx.inject(['sessionController'], (scope) => {
    services.sessionController = scope?.sessionController
  })

  const commands = ctx.commands
  if (commands !== undefined && commands !== null && typeof commands.register === 'function') {
    commands.register({
      name: 'companion',
      description: '在右侧边栏新开一个陪伴终端：一个只读的旁路会话，能看到主会话记录',
      input: { hint: 'new plan | new ask' },
      handler: (invocation) => handleCompanionCommand({
        sessions: ctx.sessions,
        sessionController: services.sessionController,
        links,
        preset,
        invocation,
        warn: (message) => ctx.logger?.warn?.(message),
      }),
    })
  }
}

/**
 * `/companion` 的处理：新建一个普通会话，写两条标记事件，再把握手消息投进去。
 *
 * @param options `{ sessions, sessionController, links, preset, invocation, warn }`。
 * @returns 命令结果 `{ kind, text }`。
 */
async function handleCompanionCommand({ sessions, sessionController, links, preset, invocation, warn }) {
  const parsed = parseCommand(invocation?.rawInput)
  if (parsed.kind === 'error') return { kind: 'error', text: parsed.message }

  if (sessionController === undefined || sessionController === null
    || typeof sessionController.create !== 'function' || typeof sessionController.prompt !== 'function') {
    return { kind: 'error', text: '会话服务不可用，无法新开陪伴终端。' }
  }

  const parentSession = sessionOfAgent(invocation?.agent)
    ?? (typeof sessions?.get === 'function' ? sessions.get(invocation?.agent?.id) : undefined)
  if (parentSession === undefined || parentSession === null) {
    return { kind: 'error', text: '当前没有可用会话，无法新开陪伴终端。' }
  }

  try {
    const created = await sessionController.create({
      cwd: typeof parentSession.header?.cwd === 'string' ? parentSession.header.cwd : undefined,
      agentPreset: preset,
    })
    const childId = created?.sessionId
    if (typeof childId !== 'string' || childId === '') throw new Error('宿主没有返回新会话 id')

    // 先写标记再投握手消息：首轮组装就要靠它认出「我是谁的陪伴终端、哪种模式」。
    const link = { parentSessionId: parentSession.id, mode: parsed.mode }
    links.set(childId, link)
    if (links.size > MAX_LINKS * 5) links.delete(links.keys().next().value)
    const child = typeof sessions?.get === 'function' ? sessions.get(childId) : undefined
    if (!appendEvent(child, LINK_EVENT, link)) {
      // 拿不到刚建好的会话对象时只影响首轮摘要，内存映射仍覆盖本次运行。
      warn?.('companion: 没能把标记写进新会话，首轮可能缺少主会话记录')
    }
    appendEvent(parentSession, SPAWN_EVENT, { childSessionId: childId, mode: parsed.mode })

    // 握手消息没投递成功不算建会话失败：会话已经在了，标签照样能打开，用户自己问就行。
    let promptError
    try {
      await sessionController.prompt({
        requestId: `companion-${randomUUID()}`,
        sessionId: childId,
        mode: 'queue',
        content: [{ type: 'text', text: handshakePrompt(parsed.mode) }],
      }, new AbortController().signal)
    } catch (error) {
      promptError = messageOf(error)
      warn?.(`companion: 握手消息没投递成功：${promptError}`)
    }

    return {
      kind: 'success',
      text: promptError === undefined
        ? `已在右侧边栏打开陪伴终端（${modeName(parsed.mode)}）。`
        : `已在右侧边栏打开陪伴终端（${modeName(parsed.mode)}），但握手消息没投递成功：${promptError}`,
    }
  } catch (error) {
    return { kind: 'error', text: `创建陪伴终端失败：${messageOf(error)}` }
  }
}

/**
 * 取 Agent 的会话对象。
 * @param agent 命令调用方。
 * @returns 会话；没有时 undefined。
 */
function sessionOfAgent(agent) {
  const session = agent?.session
  return session === null || session === undefined ? undefined : session
}

/**
 * 往会话日志追加一条自定义事件；会话缺失或宿主拒绝时返回 false。
 * @param session 会话对象。
 * @param type 事件类型。
 * @param data 事件负载。
 * @returns 是否写入。
 */
function appendEvent(session, type, data) {
  if (session === null || session === undefined || typeof session.append !== 'function') return false
  try {
    session.append(type, data)
    return true
  } catch {
    return false
  }
}

/**
 * 从组装上下文里取会话。
 * @param context 组装上下文。
 * @returns 会话；没有时 undefined。
 */
function sessionOf(context) {
  const session = context?.agent?.session
  return session === null || session === undefined ? undefined : session
}

/** 读布尔配置，类型不对时回退默认值。 */
function booleanOption(config, key, fallback) {
  const value = config?.[key]
  return typeof value === 'boolean' ? value : fallback
}

/** 读字符串配置，空值回退默认值。 */
function stringOption(config, key, fallback) {
  const value = config?.[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

/** 读正整数配置，非法值回退默认值。 */
function numberOption(config, key, fallback) {
  const value = config?.[key]
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
}

/** 把任意抛出值渲染成一行文本。 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
