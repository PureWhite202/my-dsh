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
      __internals: { parseListing, runHostCommand, withTimeout },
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

          const service = (name) => {
            try {
              return typeof ctx.get === 'function' ? ctx.get(name) : undefined
            } catch {
              return undefined
            }
          }

          const sessionId = () => {
            try {
              const current = service('uiSession')?.adapter?.current
              if (current === undefined || typeof current.getSnapshot !== 'function') return undefined
              const key = current.getSnapshot()?.key
              return typeof key === 'string' && key !== '' ? key : undefined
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

          /** 出错时附在消息后面的诊断：哪一环没接上。 */
          const diagnostics = () => {
            try {
              const commands = remoteCommands()
              const id = sessionId()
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
            sessionId: sessionId(),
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
