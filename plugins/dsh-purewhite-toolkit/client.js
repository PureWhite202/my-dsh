/**
 * dsh-purewhite-toolkit 的 Web 客户端模块。
 *
 * 两块内容：
 *   1. 会话头部「已切换」徽标：只读预设解除只读后显示（依据 Host 侧 readonly-guard
 *      注册的 `readonlyGuard` 投影）；
 *   2. 侧边栏「懒加载技能」入口 + 面板：列出 ~/.dsh/lazy-skills 里的技能、复制
 *      `/名字`、打开目录。数据与动作都走宿主命令 `/lazy-skill`（`lazy-skills/1` 协议），
 *      不为这个面板单造 RPC 命名空间。
 *
 * 浏览器侧模块格式：window.__ModuleLoader__.load({ id, factory })，React 由页面模块表提供。
 * 不 require 任何宿主前端包，样式只用 --dsw-alias-* token。
 */
window.__ModuleLoader__.load({
  id: 'dsh-purewhite-toolkit',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const BADGE_NS = 'readonly-badge'
    const badgeZh = {
      badge: '已切换',
      hint: '本会话已从只读模式切换到标准模式，可以写文件。',
    }
    const badgeEn = {
      badge: 'Switched',
      hint: 'This session switched from read-only to standard mode and can write files.',
    }

    const NS = 'lazy-skills'
    const PANEL_ID = 'lazy-skills'
    const LIST_COMMAND = '/lazy-skill list'
    const OPEN_COMMAND = '/lazy-skill open'
    const PROTOCOL_PREFIX = 'lazy-skills/1 '

    const zh = {
      label: '懒加载技能',
      title: '懒加载技能',
      intro: '这些技能不进 DSH 技能目录，模型看不到也调不到；只在输入框打 /名字 时按需读取，改完文件立即生效。',
      dir: '目录',
      refresh: '刷新',
      open: '打开目录',
      copy: '复制 /名字',
      copied: '已复制',
      empty: '目录里还没有技能。放一个 <目录>/名字/SKILL.md 进去，然后点刷新。',
      loading: '读取中…',
      preparing: '准备中…',
      timeout: '命令通道 10 秒没有回应（宿主可能没加载 /lazy-skill，或者会话还没就绪）。',
      noSession: '先打开一个会话，这个面板需要借当前会话来读宿主目录。',
      noChannel: '当前界面拿不到命令通道，无法读取目录。',
      failed: '读取失败：{message}',
      commandFailed: '命令没有执行成功：/lazy-skill 可能没有加载。',
      broken: '跳过',
      hint: '/名字 后面要跟空格或行尾（和 DSH 原生技能手势一致）。',
    }
    const en = {
      label: 'Lazy skills',
      title: 'Lazy skills',
      intro: 'These skills never enter the DSH skill catalog; the model cannot see or call them. A typed /name reads one on demand, and edits take effect immediately.',
      dir: 'Directory',
      refresh: 'Refresh',
      open: 'Open folder',
      copy: 'Copy /name',
      copied: 'Copied',
      empty: 'No skills yet. Drop a <dir>/name/SKILL.md folder in, then refresh.',
      loading: 'Loading…',
      preparing: 'Preparing…',
      timeout: 'The command channel did not answer within 10s (the Host may not have loaded /lazy-skill, or the session is not ready).',
      noSession: 'Open a session first: this panel reads the Host directory through the current session.',
      noChannel: 'The command channel is unavailable in this client.',
      failed: 'Failed to read: {message}',
      commandFailed: 'The command did not run; /lazy-skill may not be loaded.',
      broken: 'Skipped',
      hint: 'A /name gesture needs a space or the end of the line after it, same as DSH built-in skills.',
    }

    const COMPANION_NS = 'companion'
    const COMPANION_TAB_ID = 'dsh-purewhite-toolkit/companion'
    const COMPANION_PREFIX = 'dsh-resource://companion/session/'
    const COMPANION_MODES = ['plan', 'ask']
    /** 陪伴终端的定位属性 + 只隐藏「已结束」的思考行（生成中的 data-state 是 running）。 */
    const COMPANION_STYLE = "[data-companion-transcript] [data-variant='think'][data-state='ok'] { display: none !important; }"

    const companionZh = {
      title: '陪伴终端',
      new: '陪伴终端',
      description: '就主会话正在做的事提问，只读，不动文件',
      ask: '询问模式',
      plan: '计划模式',
      creating: '创建中…',
      failed: '没能新建陪伴终端：{message}',
      commandFailed: '命令没有执行成功：/companion 可能没加载。',
      timeout: '8 秒内没等到新会话出现：它可能已经建好，只是没拿到 id。去会话列表里看最新一条，或重试。',
      retry: '重试',
      noSession: '先打开一个会话，陪伴终端要挂在这个会话上。',
      noChannel: '当前界面拿不到命令通道，无法新建陪伴终端。',
      history: '历史',
      historyEmpty: '还没有历史输出。',
      expand: '展开全文',
      collapse: '收起',
      connecting: '正在打开陪伴会话…',
      openFailed: '陪伴会话没能打开：{message}',
      noHostRenderer: '这个 DSH 版本没有可用的对话渲染工厂，标签里暂时显示不了对话。',
      'mode.badge.ask': '陪伴·询问',
      'mode.badge.plan': '陪伴·计划',
    }
    const companionEn = {
      title: 'Companion',
      new: 'Companion',
      description: 'Ask about what the main conversation is doing — read-only, no file changes',
      ask: 'Ask mode',
      plan: 'Plan mode',
      creating: 'Creating…',
      failed: 'Could not start the companion terminal: {message}',
      commandFailed: 'The command did not run; /companion may not be loaded.',
      timeout: 'No new session appeared within 8s; it may exist without an id being captured. Check the newest session in the list, or retry.',
      retry: 'Retry',
      noSession: 'Open a session first: the companion terminal attaches to it.',
      noChannel: 'The command channel is unavailable in this client.',
      history: 'History',
      historyEmpty: 'No earlier output yet.',
      expand: 'Show full text',
      collapse: 'Collapse',
      connecting: 'Opening the companion session…',
      openFailed: 'The companion session did not open: {message}',
      noHostRenderer: 'This DSH build has no conversation renderer, so the transcript cannot be shown here.',
      'mode.badge.ask': 'Companion · Ask',
      'mode.badge.plan': 'Companion · Plan',
    }

    /**
     * 解析陪伴终端标签的地址。
     *
     * 地址形如 `dsh-resource://companion/session/<child>?parent=<main>&mode=plan|ask&kind=session`：
     * `kind=session` 表示这是一个独立的普通会话（2026-12 之后的新形态），按会话 id
     * retain；没有 `kind` 的是老式子会话，要按直接父会话地址 retain。
     *
     * @param value 候选地址。
     * @returns `{ parentSessionId, childSessionId, mode, kind }`；不是陪伴终端地址时 undefined。
     */
    function parseCompanionAddress(value) {
      let url
      try {
        url = new URL(String(value))
      } catch {
        return undefined
      }
      if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== 'companion') return undefined
      const parts = url.pathname.split('/').filter(Boolean)
      if (parts.length !== 2 || parts[0] !== 'session') return undefined
      const parentSessionId = url.searchParams.get('parent')
      const mode = url.searchParams.get('mode')
      if (typeof parentSessionId !== 'string' || parentSessionId === '') return undefined
      if (COMPANION_MODES.includes(mode) === false) return undefined
      const rawKind = url.searchParams.get('kind')
      const kind = rawKind === 'session' ? 'session' : 'subagent'
      let childSessionId
      try {
        childSessionId = decodeURIComponent(parts[1])
      } catch {
        return undefined
      }
      if (childSessionId === '') return undefined
      return { parentSessionId, childSessionId, mode, kind }
    }

    /**
     * 拼陪伴终端标签的地址。
     * @param parentSessionId 主会话 id。
     * @param childSessionId 陪伴会话 id。
     * @param mode `'plan'` 或 `'ask'`。
     * @param kind `'session'`（独立会话，默认）或 `'subagent'`（老式子会话）。
     * @returns `dsh-resource://companion/session/...` 地址。
     */
    function companionAddress(parentSessionId, childSessionId, mode, kind = 'session') {
      const base = `${COMPANION_PREFIX}${encodeURIComponent(childSessionId)}`
        + `?parent=${encodeURIComponent(parentSessionId)}&mode=${encodeURIComponent(mode)}`
      return kind === 'subagent' ? base : `${base}&kind=session`
    }

    /** 等 signal abort；已经 abort 时立刻返回。 */
    function waitForAbort(signal) {
      if (signal === undefined || signal === null) return Promise.resolve()
      if (signal.aborted === true) return Promise.resolve()
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
    }

    /**
     * 陪伴终端的资源协议：标签打开期间持有一份会话引用。
     *
     * 新形态（`kind=session`）是普通会话，按会话 id retain；老式子会话要按
     * 直接父会话地址 retain，两种都保留，老标签还能打开。
     *
     * @param sessions 客户端会话服务。
     * @returns `ctx.resources.register` 需要的 provider。
     */
    function companionResource(sessions) {
      return {
        protocol: 'companion',
        async *open(address, options) {
          const parsed = parseCompanionAddress(address)
          if (parsed === undefined) throw new Error(`companion: invalid resource address "${address}"`)
          const signal = options?.signal
          if (signal?.aborted === true) return
          const target = parsed.kind === 'session'
            ? parsed.childSessionId
            : {
                parentSessionId: parsed.parentSessionId,
                childSessionId: parsed.childSessionId,
                mode: 'continuable',
              }
          const reference = sessions.retain(
            target,
            // 必须声明 conversation 这个 facet：客户端对话装配器只在「有引用持有
            // conversation facet」时才跟随会话的事件流（见 dsh-client-ui-conversation
            // 的 conversation/assembly.ts 的 follow()），少了它标签体里就是一个没有
            // 消息、也没有输入框的空对话区。ui-subagent 的侧边栏会话（facets:
            // { conversation: true }）和 sidebar-right 的会话视图都带这个字段。
            { source: 'companionTab', facets: { conversation: true }, signal },
          )
          try {
            yield { ok: true, value: { ...parsed, reference } }
            await waitForAbort(signal)
          } finally {
            reference.release()
          }
        },
      }
    }

    /**
     * 把「用户 / 助手」平铺的历史条目配成问答对。
     * @param turns `companionTurns` 投影的 turns。
     * @returns `[{ question, answer }]`；只有问题没有回答时 answer 为空串。
     */
    function groupHistory(turns) {
      const pairs = []
      let pending = ''
      const hasPending = () => pending !== ''
      for (const turn of Array.isArray(turns) ? turns : []) {
        if (turn === null || typeof turn !== 'object') continue
        if (turn.role === 'user') {
          if (hasPending()) pairs.push({ question: pending, answer: '' })
          pending = typeof turn.text === 'string' ? turn.text : ''
          continue
        }
        if (turn.role === 'assistant' && hasPending()) {
          pairs.push({ question: pending, answer: typeof turn.text === 'string' ? turn.text : '' })
          pending = ''
        }
      }
      if (hasPending()) pairs.push({ question: pending, answer: '' })
      return pairs
    }

    /**
     * 从陪伴终端的 spawn label 还原模式（客户端自己的一份，不能 import 宿主模块）。
     *
     * 宿主 `companion.js` 的 `modeFromLabel()` 是同一份契约；改前缀或取值时两边要一起改，
     * 否则标签标题会永远退回地址里的模式。
     *
     * @param label 投影里拿到的 label。
     * @returns `'plan'` / `'ask'`；其它情况 null。
     */
    function modeFromCompanionLabel(label) {
      if (label === 'companion-plan') return 'plan'
      if (label === 'companion-ask') return 'ask'
      return null
    }

    /**
     * 按字数截断并加省略号。
     * @param text 原文。
     * @param max 上限。
     * @returns 截断后的文本。
     */
    function truncateText(text, max) {
      const value = typeof text === 'string' ? text : ''
      return value.length <= max ? value : `${value.slice(0, max)}…`
    }

    /**
     * 把资源失败帧里的错误整理成一句话。
     *
     * `useResource` 的快照里 `failure` 是 RemoteError（有 `message` 与 `code`），
     * 这里只取能展示的部分，取不到就退回字符串形式，避免面板因为格式不认识又变成空的。
     *
     * @param failure 快照里的 failure。
     * @returns 可直接展示的文本；没有失败时返回空串。
     */
    function failureText(failure) {
      if (failure === undefined || failure === null) return ''
      if (typeof failure.message === 'string' && failure.message !== '') return failure.message
      if (typeof failure.code === 'string' && failure.code !== '') return failure.code
      return String(failure)
    }

    /**
     * 会话头部徽标：只读预设 + 投影 released 为 true 时显示。
     * @param props 插槽标准属性（useProjection、t）。
     * @returns 徽标节点或 null。
     */
    function ReadonlySwitchedBadge({ useProjection, t }) {
      const preset = useProjection('agentPreset')
      const guard = useProjection('readonlyGuard')
      if (preset !== 'readonly') return null
      if (guard === undefined || guard === null || guard.released !== true) return null
      return h(
        'span',
        {
          title: t('hint'),
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            height: 18,
            padding: '0 6px',
            borderRadius: 9,
            fontSize: 11,
            lineHeight: '18px',
            fontWeight: 500,
            whiteSpace: 'nowrap',
            color: 'var(--dsw-alias-label-secondary)',
            background: 'var(--dsw-alias-bg-module-platform)',
          },
        },
        t('badge'),
      )
    }

    /**
     * 侧边栏图标：三层堆叠的方片，表示「收起来的技能」。
     * @param props `{ size, active }`，颜色走 currentColor，跟随行状态。
     * @returns svg 节点。
     */
    function LazySkillsIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
          style: { display: 'block' },
        },
        h('path', {
          d: 'M8 1.6 14.4 4.9 8 8.2 1.6 4.9 8 1.6Z',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M1.6 7.9 8 11.2 14.4 7.9',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M1.6 10.9 8 14.2 14.4 10.9',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }),
      )
    }

    /**
     * 解析宿主命令的输出协议。
     * @param text `/lazy-skill list` 的返回文本。
     * @returns `{ dir, entries }`；格式不符时 dir 为空串。
     */
    function parseListing(text) {
      const lines = String(text ?? '').split('\n')
      const header = lines[0] ?? ''
      const dir = header.startsWith(PROTOCOL_PREFIX) ? header.slice(PROTOCOL_PREFIX.length) : ''
      const entries = []
      for (const line of lines.slice(1)) {
        if (!line.startsWith('- ')) continue
        let body = line.slice(2)
        const broken = body.startsWith('!')
        if (broken) body = body.slice(1)
        const parts = body.split(' :: ')
        if (parts.length < 2) continue
        const name = parts[0]
        const file = parts[parts.length - 1]
        const description = parts.length > 2 ? parts.slice(1, -1).join(' :: ') : ''
        entries.push({ name, description, file, broken })
      }
      return { dir, entries }
    }

    /** 小号按钮。 */
    function button(label, onClick, disabled = false) {
      return h(
        'button',
        {
          type: 'button',
          onClick,
          disabled,
          style: {
            height: 28,
            padding: '0 12px',
            borderRadius: 8,
            border: '0.5px solid var(--dsw-alias-border-l1)',
            background: 'var(--dsw-alias-card-fill)',
            color: 'var(--dsw-alias-label-primary)',
            fontSize: 13,
            lineHeight: '24px',
            cursor: disabled ? 'default' : 'pointer',
            opacity: disabled ? 0.55 : 1,
          },
        },
        label,
      )
    }

    /**
     * 命令通道不该无限等下去：超时就抛错，让调用方能把状态说出来。
     * @param promise 待等的 Promise。
     * @param ms 毫秒数。
     * @returns 原 Promise 的结果。
     */
    function withTimeout(promise, ms) {
      let timer
      const guard = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${ms}ms timeout`)), ms)
      })
      return Promise.race([promise, guard]).finally(() => clearTimeout(timer))
    }

    /**
     * 发一条宿主命令。
     *
     * 面板不是会话视图：切到主面板之后对话视图已经卸载，客户端手上可能没有这个会话
     * 的引用。宿主命令的 RPC 按会话发起，所以先 `sessions.using` 拿一份引用（它会等
     * history 打开）再发；引用拉不起来（例如不是主会话）时退回直发。
     *
     * @param options `{ commands, sessions, sessionId, line, retainTimeoutMs, directTimeoutMs }`。
     * @returns `{ stage: 'no-channel' | 'no-session' | 'ok', result? }`；超时直接抛错。
     */
    async function runHostCommand({
      commands,
      sessions,
      sessionId,
      line,
      retainTimeoutMs = 12000,
      directTimeoutMs = 6000,
    }) {
      if (commands === undefined || commands === null || typeof commands.execute !== 'function') {
        return { stage: 'no-channel' }
      }
      if (typeof sessionId !== 'string' || sessionId === '') return { stage: 'no-session' }

      const invoke = () => commands.execute(sessionId, line, [])
      if (sessions !== undefined && sessions !== null && typeof sessions.using === 'function') {
        try {
          const retained = await withTimeout(
            sessions.using(sessionId, { source: 'commandCatalog' }, invoke),
            retainTimeoutMs,
          )
          return { stage: 'ok', result: retained }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (/timeout/.test(message)) throw error
          // 引用拉不起来：退回直发，让错误自己浮上来。
        }
      }
      return { stage: 'ok', result: await withTimeout(invoke(), directTimeoutMs) }
    }

    return {
      // remote.commands 是嵌套服务：不 inject 就访问 ctx.remote.commands 会被 cordis 拒绝
      // （"cannot get property \"remote.commands\" without inject"），面板就拿不到命令通道。
      inject: ['slots', 'locale', 'remote.commands'],
      /** 只给测试用的内部函数，宿主侧不会读这两个字段。 */
      __internals: {
        parseListing,
        runHostCommand,
        withTimeout,
        parseCompanionAddress,
        companionAddress,
        groupHistory,
        modeFromCompanionLabel,
        truncateText,
        failureText,
        COMPANION_STYLE,
        COMPANION_TAB_ID,
      },
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(BADGE_NS, { zh: badgeZh, en: badgeEn }),
          'dsh-purewhite-toolkit: readonly badge locale',
        )
        ctx.effect(
          () => ctx.locale.register(NS, { zh, en }),
          'dsh-purewhite-toolkit: lazy skills locale',
        )

        const t = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : (key) => key

        ctx.effect(
          () => ctx.locale.register(COMPANION_NS, { zh: companionZh, en: companionEn }),
          'dsh-purewhite-toolkit: companion locale',
        )
        const tCompanion = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(COMPANION_NS) : (key) => key

        // 右侧边栏的陪伴终端：资源协议 + 标签类型 + 开始页卡片。
        /** 取一个客户端服务；拿不到时返回 undefined。 */
        const service = (name) => {
          try {
            return typeof ctx.get === 'function' ? ctx.get(name) : undefined
          } catch {
            return undefined
          }
        }

        /** 取命令通道：优先按完整服务名取，退一步再走 remote 的嵌套属性。 */
        const remoteCommands = () => {
          const direct = service('remote.commands')
          if (direct !== undefined && direct !== null && typeof direct.execute === 'function') return direct
          try {
            const nested = service('remote')?.commands
            if (nested !== undefined && nested !== null && typeof nested.execute === 'function') return nested
          } catch {
            // 没 inject 时 cordis 会拒绝这个属性访问，按「没有通道」处理。
          }
          return undefined
        }

        /** 当前主会话 id。 */
        const currentSessionId = () => {
          try {
            const current = service('uiSession')?.adapter?.current
            if (current === undefined || typeof current.getSnapshot !== 'function') return undefined
            const key = current.getSnapshot()?.key
            return typeof key === 'string' && key !== '' ? key : undefined
          } catch {
            return undefined
          }
        }

        const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

        /** 读主会话当前的 companionLinks 行（新式陪伴会话的登记表）。 */
        const linkEntries = async (sessions, parentId) => {
          try {
            await sessions.refreshProjections?.(parentId)
          } catch {
            // 刷不出来就按空处理，调用方自己超时。
          }
          const state = sessions.list?.getSnapshot?.()
          const values = state?.projectionsBySession?.[parentId]?.values
          const items = values?.companionLinks?.items
          return Array.isArray(items) ? items : []
        }

        /** 等新会话出现在主会话的 companionLinks 里。 */
        const pollLink = async (sessions, parentId, before, mode, deadlineMs = 8000) => {
          const started = Date.now()
          while (Date.now() - started < deadlineMs) {
            const items = await linkEntries(sessions, parentId)
            const hit = items.find((item) => item !== null && typeof item === 'object'
              && typeof item.childSessionId === 'string' && item.childSessionId !== ''
              && !before.has(item.childSessionId)
              && (item.mode === null || item.mode === undefined || item.mode === mode))
            if (hit !== undefined) return hit.childSessionId
            await sleep(150)
          }
          return undefined
        }

        if (typeof ctx.inject === 'function') {
          ctx.inject(['resources', 'sidebarRightTabs', 'sessions'], (scope) => {
            const resources = scope?.resources
            const tabs = scope?.sidebarRightTabs
            const sessions = scope?.sessions
            if (resources === undefined || resources === null || typeof resources.register !== 'function') return
            if (tabs === undefined || tabs === null || typeof tabs.register !== 'function') return
            if (sessions === undefined || sessions === null || typeof sessions.retain !== 'function') return

            ctx.effect(
              () => resources.register(companionResource(sessions)),
              'dsh-purewhite-toolkit: companion resource',
            )
            ctx.effect(
              () => tabs.register({
                id: COMPANION_TAB_ID,
                kind: 'companion',
                multiple: true,
                patterns: [`${COMPANION_PREFIX}**`],
                canOpen: (address) => parseCompanionAddress(address) !== undefined,
                title: () => tCompanion('title'),
                guide: [
                  {
                    id: 'new',
                    order: 30,
                    title: () => tCompanion('new'),
                    description: () => tCompanion('description'),
                  },
                ],
              }),
              'dsh-purewhite-toolkit: companion tab type',
            )

            /**
             * 开始页卡片：两个模式按钮，点一下就在当前主会话旁边开一个新的陪伴会话。
             * @param props 插槽标准属性（title、description、useTabInfo、t）。
             * @returns 卡片节点。
             */
            function CompanionGuide({ title, description, useTabInfo, t }) {
              const { tab } = useTabInfo()
              const [state, setState] = React.useState({ phase: 'idle', error: '', mode: 'ask' })

              const create = (mode) => {
                if (state.phase === 'creating') return
                setState({ phase: 'creating', error: '', mode })
                void (async () => {
                  try {
                    const parentSessionId = currentSessionId()
                    if (parentSessionId === undefined) throw new Error(t('noSession'))
                    const commands = remoteCommands()
                    if (commands === undefined) throw new Error(t('noChannel'))

                    const before = new Set((await linkEntries(sessions, parentSessionId))
                      .map((item) => (item === null || typeof item !== 'object' ? undefined : item.childSessionId)))
                    const outcome = await runHostCommand({
                      commands,
                      sessions,
                      sessionId: parentSessionId,
                      line: `/companion new ${mode}`,
                    })
                    if (outcome.stage !== 'ok' || outcome.result?.ok !== true) throw new Error(t('commandFailed'))
                    const receipt = outcome.result?.value?.result
                    if (receipt?.kind === 'error') throw new Error(receipt.text ?? t('commandFailed'))

                    const child = await pollLink(sessions, parentSessionId, before, mode)
                    if (child === undefined) throw new Error(t('timeout'))

                    tab.actions.openResource(companionAddress(parentSessionId, child, mode), { replaceTab: true })
                    setState({ phase: 'idle', error: '' })
                  } catch (error) {
                    const message = error instanceof Error ? error.message : String(error)
                    setState({ phase: 'error', error: t('failed').replace('{message}', message) })
                  }
                })()
              }

              const creating = state.phase === 'creating'
              return h(
                'div',
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: '12px 14px',
                    borderRadius: 12,
                    border: '0.5px solid var(--dsw-alias-border-l1)',
                    background: 'var(--dsw-alias-card-fill)',
                  },
                },
                h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
                  h('span', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, title),
                  h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, description),
                ),
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                  ...['ask', 'plan'].map((mode) => h(
                    'button',
                    {
                      key: mode,
                      type: 'button',
                      disabled: creating,
                      onClick: () => create(mode),
                      style: {
                        height: 28,
                        padding: '0 12px',
                        borderRadius: 8,
                        border: '0.5px solid var(--dsw-alias-border-l1)',
                        background: 'var(--dsw-alias-card-fill)',
                        color: 'var(--dsw-alias-label-primary)',
                        fontSize: 13,
                        lineHeight: '24px',
                        cursor: creating ? 'default' : 'pointer',
                        opacity: creating ? 0.55 : 1,
                      },
                    },
                    t(mode),
                  )),
                  creating
                    ? h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } }, t('creating'))
                    : null,
                ),
                state.phase === 'error'
                  ? h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                    h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-state-warn-label)' } }, state.error),
                    h(
                      'button',
                      {
                        type: 'button',
                        onClick: () => create(state.mode),
                        style: {
                          height: 24,
                          padding: '0 8px',
                          borderRadius: 6,
                          border: '0.5px solid var(--dsw-alias-border-l1)',
                          background: 'var(--dsw-alias-card-fill)',
                          color: 'var(--dsw-alias-label-secondary)',
                          fontSize: 12,
                          cursor: 'pointer',
                        },
                      },
                      t('retry'),
                    ),
                  )
                  : null,
              )
            }

            ctx.slots.inject('sidebar.right.tab.guide.entry', () => ctx.slots.register({
              name: 'sidebar.right.tab.guide.entry',
              key: COMPANION_TAB_ID,
              locale: COMPANION_NS,
            }, CompanionGuide))

            /**
             * 一条历史记录：问题 + 最终回答，长回答可展开。
             * @param props `{ item, t }`。
             * @returns 条目节点。
             */
            function HistoryItem({ item, t }) {
              const [open, setOpen] = React.useState(false)
              const long = item.answer.length > 600
              const answer = item.answer === ''
                ? '—'
                : open || !long ? item.answer : `${item.answer.slice(0, 600)}…`
              return h(
                'div',
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: 'var(--dsw-alias-bg-module-platform)',
                  },
                },
                h(
                  'div',
                  { style: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } },
                  truncateText(item.question, 120),
                ),
                h(
                  'div',
                  {
                    style: {
                      fontSize: 12,
                      lineHeight: '18px',
                      color: 'var(--dsw-alias-label-primary)',
                      whiteSpace: 'pre-wrap',
                    },
                  },
                  answer,
                ),
                long
                  ? h(
                    'button',
                    {
                      type: 'button',
                      onClick: () => setOpen((value) => !value),
                      style: {
                        alignSelf: 'flex-start',
                        padding: 0,
                        border: 'none',
                        background: 'none',
                        color: 'var(--dsw-alias-label-tertiary)',
                        fontSize: 12,
                        cursor: 'pointer',
                      },
                    },
                    open ? t('collapse') : t('expand'),
                  )
                  : null,
              )
            }

            /**
             * 历史折叠栏：只列每轮的问题与最终回答，最新的在上。
             * @param props `{ turns, t }`。
             * @returns 历史区节点。
             */
            function CompanionHistory({ turns, t }) {
              const items = groupHistory(turns).reverse()
              if (items.length === 0) {
                return h(
                  'p',
                  { style: { margin: 0, padding: '8px 12px', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } },
                  t('historyEmpty'),
                )
              }
              return h(
                'div',
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    maxHeight: 240,
                    overflowY: 'auto',
                    padding: '8px 12px',
                  },
                },
                ...items.map((item, index) => h(HistoryItem, {
                  key: `${index}-${item.question.slice(0, 12)}`,
                  item,
                  t,
                })),
              )
            }

            /**
             * 对话工厂的 `views` 位置：把视图固定成 Chat。
             *
             * 这次 `renderSlot` 由工厂自己的子插槽声明授权，和宿主 ui-subagent 里的
             * FixedChatConversationView 是同一份契约。
             *
             * @param props 工厂本地组件的属性（带 renderSlot）。
             * @returns `conversation.session` 的 Chat 视图节点。
             */
            function CompanionChatView(props) {
              return props.renderSlot('conversation.session', { view: 'chat' })
            }

            /**
             * 标签体里的对话：直接渲染宿主的 `conversation.content` 工厂。
             *
             * 不走 `sidebar.chat.conversation` 插槽：这个运行环境里那个插槽没有占用者
             * （宿主 ui-subagent 那段注册没生效），`renderSlot` 出来是空的，标签里就是
             * 一片空白。宿主自己的侧边栏会话面板内部也是直接调这个工厂的
             * （dsh-client-ui-subagent/src/client/sidebar-chat/index.tsx:239-256），
             * 在插件这边直接调能拿到同一套对话渲染、输入框和流式输出。
             *
             * @param props `{ renderFactorySlot, t }`。
             * @returns 对话节点（工厂没注册时退化成一句提示）。
             */
            function CompanionConversation({ renderFactorySlot, t }) {
              return h(
                'div',
                { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
                renderFactorySlot(
                  'conversation.content',
                  {
                    variant: 'embedded',
                    // 陪伴子会话建出来就带一轮握手消息，不会是「空白新会话」，
                    // 所以固定 active：不显示 Hero 和工作区选择。
                    phase: 'active',
                    hero: false,
                    onWorkspaceSelected: (workspaceId, adopt) => {
                      try {
                        const uiWorkspace = service('uiWorkspace')
                        if (uiWorkspace !== undefined && typeof uiWorkspace.openWorkspace === 'function') {
                          void uiWorkspace.openWorkspace(workspaceId, adopt)
                        }
                      } catch {
                        // 拿不到工作区服务就只忽略这次跳转，不影响对话本身。
                      }
                    },
                  },
                  {
                    slots: { views: CompanionChatView },
                    fallback: h(
                      'p',
                      {
                        style: {
                          margin: 0,
                          padding: '12px 14px',
                          fontSize: 12,
                          lineHeight: '18px',
                          color: 'var(--dsw-alias-label-tertiary)',
                        },
                      },
                      t('noHostRenderer'),
                    ),
                  },
                ),
              )
            }

            /**
             * 标签体：工具条（模式徽标 + 历史入口）+ 历史折叠栏 + 对话。
             * @param props 插槽标准属性。
             * @returns 标签节点。
             */
            function CompanionTab({ useTabInfo, useResource, useSessions, SessionProvider, renderFactorySlot, t }) {
              const { tab } = useTabInfo()
              const parsed = parseCompanionAddress(tab.contentId)
              const resource = useResource(tab.contentId)
              const [open, setOpen] = React.useState(false)
              const childId = parsed === undefined ? undefined : parsed.childSessionId
              const projection = useSessions((state) => (childId === undefined
                ? undefined
                : state?.projectionsBySession?.[childId]))

              React.useEffect(() => {
                if (childId === undefined) return
                try {
                  void sessions.refreshProjections?.(childId)
                } catch {
                  // 投影没刷出来就按「还没加载」处理。
                }
              }, [childId])

              const mode = modeFromCompanionLabel(projection?.values?.companionState?.label) ?? parsed?.mode ?? 'ask'
              const turns = projection?.values?.companionTurns?.turns ?? []
              const value = resource?.value

              return h(
                'div',
                {
                  'data-companion-transcript': '',
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    height: '100%',
                    minHeight: 0,
                    color: 'var(--dsw-alias-label-primary)',
                  },
                },
                h('style', null, COMPANION_STYLE),
                h(
                  'div',
                  {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 12px',
                      borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
                    },
                  },
                  h(
                    'span',
                    { style: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } },
                    t(`mode.badge.${mode}`),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      onClick: () => setOpen((value_) => !value_),
                      style: {
                        height: 24,
                        padding: '0 8px',
                        borderRadius: 6,
                        border: '0.5px solid var(--dsw-alias-border-l1)',
                        background: 'var(--dsw-alias-card-fill)',
                        color: 'var(--dsw-alias-label-secondary)',
                        fontSize: 12,
                        cursor: 'pointer',
                      },
                    },
                    t('history'),
                  ),
                ),
                open ? h(CompanionHistory, { turns, t }) : null,
                h(
                  'div',
                  { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
                  value === undefined || value === null
                    ? h(
                      'p',
                      {
                        style: {
                          margin: 0,
                          padding: '12px 14px',
                          fontSize: 12,
                          lineHeight: '18px',
                          color: 'var(--dsw-alias-label-tertiary)',
                          overflowWrap: 'anywhere',
                        },
                      },
                      resource?.status === 'failed'
                        ? t('openFailed').replace('{message}', failureText(resource?.failure))
                        : t('connecting'),
                    )
                    : h(
                      SessionProvider,
                      { session: value.reference },
                      h(CompanionConversation, { renderFactorySlot, t }),
                    ),
                ),
              )
            }

            /**
             * 标签标题：优先读投影里的 label，读不到就用地址里的模式。
             * @param props 插槽标准属性。
             * @returns 标题节点。
             */
            function CompanionTitle({ useTabInfo, useSessions, t }) {
              const { tab } = useTabInfo()
              const parsed = parseCompanionAddress(tab.contentId)
              const childId = parsed === undefined ? undefined : parsed.childSessionId
              const projection = useSessions((state) => (childId === undefined
                ? undefined
                : state?.projectionsBySession?.[childId]))
              const mode = modeFromCompanionLabel(projection?.values?.companionState?.label) ?? parsed?.mode
              return h(
                'span',
                {
                  style: {
                    fontSize: 12,
                    fontWeight: 500,
                    color: 'var(--dsw-alias-label-secondary)',
                    whiteSpace: 'nowrap',
                  },
                },
                mode === 'plan' || mode === 'ask' ? t(`mode.badge.${mode}`) : t('title'),
              )
            }

            ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: COMPANION_TAB_ID,
              locale: COMPANION_NS,
              children: { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } },
            }, CompanionTab))

            ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: COMPANION_TAB_ID,
              locale: COMPANION_NS,
            }, CompanionTitle))
          })
        }

        /** 面板：列表、复制、打开目录。 */
        function LazySkillsPanel() {
          // boot：还没跑 useEffect；loading：命令已经发出去在等回包。
          // 两者分开显示，卡住时能一眼看出是「没发起」还是「没回来」。
          const [state, setState] = React.useState({
            status: 'boot',
            dir: '',
            entries: [],
            error: '',
          })
          const [copied, setCopied] = React.useState('')

          /** 出错时附在消息后面的诊断：哪一环没接上。 */
          const diagnostics = () => {
            try {
              const commands = remoteCommands()
              const id = currentSessionId()
              const sessions = service('sessions')
              return [
                `remote=${commands === undefined ? 'no' : 'yes'}`,
                `session=${id === undefined ? 'none' : id.slice(0, 8)}`,
                `using=${sessions !== undefined && typeof sessions.using === 'function' ? 'yes' : 'no'}`,
              ].join(' ')
            } catch {
              return 'diag=unavailable'
            }
          }

          /** 执行一条宿主命令（逻辑在 runHostCommand，超时抛错）。 */
          const callCommand = (line) => runHostCommand({
            commands: remoteCommands(),
            sessions: service('sessions'),
            sessionId: currentSessionId(),
            line,
          })

          const refresh = async () => {
            setState((previous) => ({ ...previous, status: 'loading', error: '' }))
            try {
              const outcome = await callCommand(LIST_COMMAND)
              if (outcome.stage === 'no-channel') {
                setState({ status: 'no-channel', dir: '', entries: [], error: '' })
                return
              }
              if (outcome.stage === 'no-session') {
                setState({ status: 'no-session', dir: '', entries: [], error: '' })
                return
              }
              const text = outcome.result?.ok === true ? outcome.result.value?.result?.text : undefined
              if (typeof text !== 'string') {
                setState({
                  status: 'error',
                  dir: '',
                  entries: [],
                  error: `${t('commandFailed')} ${diagnostics()}`,
                })
                return
              }
              const parsed = parseListing(text)
              setState({ status: 'ready', dir: parsed.dir, entries: parsed.entries, error: '' })
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              const hint = /timeout/.test(message) ? t('timeout') : t('failed').replace('{message}', message)
              setState({
                status: 'error',
                dir: '',
                entries: [],
                error: `${hint} ${diagnostics()}`,
              })
            }
          }

          React.useEffect(() => {
            void refresh()
          }, [])

          const openDirectory = async () => {
            try {
              await callCommand(OPEN_COMMAND)
            } catch {
              // 打开目录失败不影响面板内容。
            }
          }

          const copy = async (name) => {
            try {
              await navigator.clipboard.writeText(`/${name}`)
              setCopied(name)
              setTimeout(() => setCopied(''), 1200)
            } catch {
              setCopied('')
            }
          }

          const header = h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
            h(
              'h1',
              { style: { margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } },
              t('title'),
            ),
          )

          const intro = h(
            'p',
            {
              style: {
                margin: '0 0 16px',
                maxWidth: 720,
                fontSize: 13,
                lineHeight: '20px',
                color: 'var(--dsw-alias-label-secondary)',
              },
            },
            t('intro'),
          )

          const toolbar = h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 16 } },
            button(t('refresh'), () => void refresh(), state.status === 'loading'),
            button(
              t('open'),
              () => void openDirectory(),
              state.status === 'no-session' || state.status === 'no-channel',
            ),
            state.dir !== ''
              ? h(
                'code',
                {
                  style: {
                    fontSize: 12,
                    padding: '2px 6px',
                    borderRadius: 6,
                    color: 'var(--dsw-alias-label-tertiary)',
                    background: 'var(--dsw-alias-bg-module-platform)',
                    overflowWrap: 'anywhere',
                  },
                },
                state.dir,
              )
              : null,
          )

          let body = null
          if (state.status === 'boot' || state.status === 'loading') {
            body = h(
              'p',
              { style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-label-tertiary)' } },
              state.status === 'boot' ? t('preparing') : t('loading'),
            )
          } else if (state.status === 'no-session') {
            body = h('p', { style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t('noSession'))
          } else if (state.status === 'no-channel') {
            body = h('p', { style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t('noChannel'))
          } else if (state.status === 'error') {
            body = h('p', { style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-state-warn-label)' } }, state.error)
          } else if (state.entries.length === 0) {
            body = h('p', { style: { margin: 0, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t('empty'))
          } else {
            body = h(
              'ul',
              { style: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 } },
              ...state.entries.map((entry) => h(
                'li',
                {
                  key: entry.name,
                  style: {
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '0.5px solid var(--dsw-alias-border-l1)',
                    background: 'var(--dsw-alias-card-fill)',
                  },
                },
                h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 } },
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                    h(
                      'code',
                      { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } },
                      `/${entry.name}`,
                    ),
                    entry.broken
                      ? h(
                        'span',
                        {
                          style: {
                            fontSize: 11,
                            padding: '0 6px',
                            borderRadius: 9,
                            lineHeight: '18px',
                            color: 'var(--dsw-alias-state-warn-label)',
                            background: 'var(--dsw-alias-state-warn-tertiary)',
                          },
                        },
                        t('broken'),
                      )
                      : null,
                  ),
                  entry.description !== ''
                    ? h(
                      'div',
                      { style: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' } },
                      entry.description,
                    )
                    : null,
                  h(
                    'div',
                    {
                      style: {
                        fontSize: 11,
                        lineHeight: '16px',
                        color: 'var(--dsw-alias-label-tertiary)',
                        overflowWrap: 'anywhere',
                      },
                    },
                    entry.file,
                  ),
                ),
                entry.broken
                  ? null
                  : button(copied === entry.name ? t('copied') : t('copy'), () => void copy(entry.name)),
              )),
            )
          }

          return h(
            'div',
            {
              style: {
                boxSizing: 'border-box',
                height: '100%',
                overflowY: 'auto',
                padding: '24px 28px 40px',
                color: 'var(--dsw-alias-label-primary)',
              },
            },
            header,
            intro,
            toolbar,
            body,
            h(
              'p',
              { style: { margin: '20px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } },
              t('hint'),
            ),
          )
        }

        ctx.slots.inject('conversation.session.header.actions', () =>
          ctx.slots.register(
            {
              name: 'conversation.session.header.actions',
              id: 'readonly-switched',
              order: -9,
              locale: BADGE_NS,
            },
            ReadonlySwitchedBadge,
          ),
        )

        ctx.slots.inject('main', () =>
          ctx.slots.inject('sidebar.panellist', () => {
            const stopIcon = ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 40,
                label: () => t('label'),
                locale: NS,
              },
              LazySkillsIcon,
            )
            const stopPanel = ctx.slots.register(
              { name: 'main', key: PANEL_ID, locale: NS },
              LazySkillsPanel,
            )
            return () => {
              stopPanel?.()
              stopIcon?.()
            }
          }),
        )
      },
    }
  },
})
