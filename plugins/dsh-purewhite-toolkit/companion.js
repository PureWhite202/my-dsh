/**
 * companion — 陪伴终端（右侧边栏旁路会话）的宿主侧。
 *
 * 一块功能拆成四层，全部从这个文件出发：
 *   1. 纯函数：命令解析、主会话记录渲染、模式提示词（本段）；
 *   2. 会话投影：从子会话日志里认出「这是不是陪伴终端、哪种模式」，并给客户端
 *      攒一份「每轮问题 + 最终回答」的历史；
 *   3. 提示词贡献：模式系统分区 + 主会话记录的运行时上下文；
 *   4. `/companion` 命令：在主会话上派生一个新的只读子会话。
 *
 * 依赖约定：不 import 任何 @deepseek-ai 包，消息与事件按宿主既有类型手写，
 * 和 readonly-guard / lazy-skills 保持同一套做法。
 */

/** spawn label 前缀：`companion-plan` / `companion-ask`。模式就靠它持久化。 */
export const LABEL_PREFIX = 'companion'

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
 * 从子会话自己的日志里认出「这是不是陪伴终端、哪种模式」。
 *
 * `subagent/descriptor` 由子会话的建立方写在首轮第一个请求之前，必带 label，
 * 所以宿主重启、刷新页面、冷恢复都不需要额外的内存状态。
 */
export const COMPANION_STATE_PROJECTION = {
  key: 'companionState',
  stateVersion: 1,
  stateSchema: { parse: (value) => value },
  init: () => ({ label: null }),
  apply(state, event) {
    if (event === null || typeof event !== 'object' || event.type !== 'subagent/descriptor') return state
    const data = event.data
    const label = data !== null && typeof data === 'object' && typeof data.label === 'string' ? data.label : null
    if (label === state.label) return state
    return { label }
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

/** 命令与会话是硬依赖；投影、系统提示词、子会话服务按需挂载。 */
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

  const modeOf = (context) => {
    const session = sessionOf(context)
    if (session === undefined) return null
    const handle = projection.handle
    if (handle === undefined || typeof handle.stateOf !== 'function') return null
    try {
      return modeFromLabel(handle.stateOf(session)?.label)
    } catch {
      return null
    }
  }

  const isCompanion = (context, mode) => {
    if (mode !== null) return true
    const session = sessionOf(context)
    return session?.header?.agentPreset === preset
  }

  if (typeof ctx.inject !== 'function') return

  ctx.inject(['sessionProjections'], (scope) => {
    const projections = scope?.sessionProjections
    if (projections === undefined || projections === null || typeof projections.register !== 'function') return
    let handle
    let disposed = false
    void Promise.resolve(projections.register(COMPANION_STATE_PROJECTION)).then(
      (registered) => {
        if (disposed) {
          void registered?.dispose?.()
          return
        }
        projection.handle = registered
      },
      (error) => {
        ctx.logger?.warn?.('companion: 会话投影注册失败：%s', messageOf(error))
      },
    )
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        disposed = true
        projection.handle = undefined
        if (handle !== undefined) void handle.dispose?.()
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
          const mode = modeOf(context)
          if (!isCompanion(context, mode)) return ''
          const session = sessionOf(context)
          const parentId = session?.header?.parentSession
          if (typeof parentId !== 'string' || parentId === '') return ''
          const parent = typeof ctx.sessions?.get === 'function' ? ctx.sessions.get(parentId) : undefined
          const messages = typeof parent?.deriveMessages === 'function' ? parent.deriveMessages() : []
          return renderDigest(messages, { window: digestWindow, maxChars: digestMaxChars, sessionId: parentId })
        },
      })
    }
  })

  const services = { subagents: undefined }
  ctx.inject(['subagents'], (scope) => {
    services.subagents = scope?.subagents
  })

  // 命令自己的取消通道：命令结算时宿主可能 abort 掉 invocation.signal，
  // 直接用它会把刚建好的子会话一起杀掉。
  const activationLifetime = new AbortController()
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { activationLifetime.abort() }, 'companion: activations')
  }

  const commands = ctx.commands
  if (commands !== undefined && commands !== null && typeof commands.register === 'function') {
    commands.register({
      name: 'companion',
      description: '在右侧边栏新开一个陪伴终端：一个只读的旁路会话，能看到主会话记录',
      input: { hint: 'new plan | new ask' },
      handler: (invocation) => handleCompanionCommand({
        subagents: services.subagents,
        preset,
        signal: activationLifetime.signal,
        invocation,
      }),
    })
  }
}

/**
 * `/companion` 的处理。
 * @param options `{ subagents, preset, signal, invocation }`。
 * @returns 命令结果 `{ kind, text }`。
 */
async function handleCompanionCommand({ subagents, preset, signal, invocation }) {
  const parsed = parseCommand(invocation?.rawInput)
  if (parsed.kind === 'error') return { kind: 'error', text: parsed.message }

  if (subagents === undefined || subagents === null || typeof subagents.startActivation !== 'function') {
    return { kind: 'error', text: '子会话服务不可用，无法新开陪伴终端。' }
  }

  const parent = invocation?.agent
  if (parent === undefined || parent === null) {
    return { kind: 'error', text: '当前没有可用会话，无法新开陪伴终端。' }
  }

  try {
    const activation = await subagents.startActivation({
      provider: 'spawn',
      agentPreset: preset,
      label: companionLabel(parsed.mode),
      prompt: [{ type: 'text', text: handshakePrompt(parsed.mode) }],
      parent,
      signal,
      delivery: 'caller',
    })
    // 子会话自己的结果不进入主会话，也不 await：这里只负责把它建起来。
    void Promise.resolve(activation?.result).catch(() => {})
    return { kind: 'success', text: `已在右侧边栏打开陪伴终端（${modeName(parsed.mode)}）。` }
  } catch (error) {
    return { kind: 'error', text: `创建陪伴终端失败：${messageOf(error)}` }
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
