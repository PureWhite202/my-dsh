// 客户端模块冒烟：验证 bundle 的浏览器模块能加载、能注册侧边栏图标与面板。
// 运行：node test/client-module.test.mjs
//
// 浏览器侧模块不是 ESM，靠 window.__ModuleLoader__ 取到 factory；这里用假的
// window/require/ctx 模拟宿主，锁三件事：
//   1. factory 能跑完，返回 { inject, apply }；
//   2. apply 注册了会话头部徽标、sidebar.panellist 行、main 面板，id 与 order 正确；
//   3. 图标与面板组件在「加载中」状态下能渲染，不抛错。

import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** 极简 React 桩：够跑通渲染调用，不做真实协调。 */
const React = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect() {},
}

const loaded = []
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded.push(definition)
    },
  },
}

await import(pathToFileURL(join(ROOT, 'client.js')).href)

const tests = []

tests.push({
  name: '模块通过 __ModuleLoader__ 注册，id 正确',
  run() {
    assert.equal(loaded.length, 1)
    assert.equal(loaded[0].id, 'dsh-purewhite-toolkit')
    assert.equal(typeof loaded[0].factory, 'function')
  },
})

/** 用假宿主跑一次 apply，返回捕获到的注册项。 */
function runApply(options = {}) {
  const registrations = []
  const resources = []
  const tabTypes = []
  const ctx = {
    effect(factory) {
      return factory()
    },
    inject(_names, callback) {
      callback({
        resources: {
          register(spec) {
            resources.push(spec)
            return () => {}
          },
        },
        sidebarRightTabs: {
          register(spec) {
            tabTypes.push(spec)
            return () => {}
          },
        },
        sessions: options.sessions ?? {
          list: { getSnapshot: () => ({ byId: {}, projectionsBySession: {} }) },
          retain: () => ({ release() {} }),
          refreshProjections: async () => undefined,
        },
      })
    },
    locale: {
      register() {
        return () => {}
      },
      bind() {
        return (key) => key
      },
    },
    slots: {
      inject(_slotName, callback) {
        const dispose = callback()
        return () => {
          if (typeof dispose === 'function') dispose()
        }
      },
      register(spec, component) {
        registrations.push({ spec, component })
        return () => {}
      },
    },
    get() {
      return undefined
    },
  }
  const factory = loaded[0].factory
  const module = factory((name) => {
    if (name === 'react') return options.react ?? React
    throw new Error(`unexpected require: ${name}`)
  })
  module.apply(ctx)
  return { module, registrations, resources, tabTypes }
}

tests.push({
  name: 'apply 注册徽标、侧边栏行与 main 面板',
  run() {
    const { module, registrations } = runApply()
    assert.ok(module.inject.includes('slots'))
    assert.ok(module.inject.includes('locale'))
    assert.ok(module.inject.includes('remote.commands'), '访问命令通道必须声明 remote.commands')

    const badge = registrations.find((item) => item.spec.name === 'conversation.session.header.actions')
    assert.ok(badge !== undefined, '应注册会话头部徽标')
    assert.equal(badge.spec.id, 'readonly-switched')

    const row = registrations.find((item) => item.spec.name === 'sidebar.panellist')
    assert.ok(row !== undefined, '应注册侧边栏行')
    assert.equal(row.spec.id, 'lazy-skills')
    assert.equal(row.spec.order, 40)
    assert.equal(typeof row.spec.label, 'function')
    assert.equal(row.spec.label(), 'label')
    assert.equal(typeof row.component, 'function')

    const panel = registrations.find((item) => item.spec.name === 'main')
    assert.ok(panel !== undefined, '应注册 main 面板')
    assert.equal(panel.spec.key, 'lazy-skills')
    assert.equal(typeof panel.component, 'function')
  },
})

tests.push({
  name: '图标与面板在加载态能渲染',
  run() {
    const { registrations } = runApply()
    const row = registrations.find((item) => item.spec.name === 'sidebar.panellist')
    const icon = row.component({ size: 16, active: false })
    assert.equal(icon.type, 'svg')

    const panel = registrations.find((item) => item.spec.name === 'main')
    const tree = panel.component({ t: (key) => key })
    assert.ok(tree !== null && typeof tree === 'object', '面板应返回节点')
    assert.equal(tree.type, 'div')
  },
})

/** 取模块内部的命令通道函数（只给测试用）。 */
function internals() {
  const factory = loaded[0].factory
  const module = factory((name) => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  })
  assert.ok(module.__internals !== undefined, '模块应暴露 __internals')
  return module.__internals
}

tests.push({
  name: 'runHostCommand：无命令通道 / 无会话时给出 stage',
  async run() {
    const { runHostCommand } = internals()
    assert.deepEqual(
      await runHostCommand({ commands: undefined, sessions: undefined, sessionId: 'S1', line: '/x' }),
      { stage: 'no-channel' },
    )
    assert.deepEqual(
      await runHostCommand({ commands: { execute() {} }, sessions: undefined, sessionId: undefined, line: '/x' }),
      { stage: 'no-session' },
    )
  },
})

tests.push({
  name: 'runHostCommand：先拿会话引用再发命令',
  async run() {
    const { runHostCommand } = internals()
    const calls = []
    const result = await runHostCommand({
      commands: {
        execute(id, line, attachments) {
          calls.push(['execute', id, line, attachments.length])
          return Promise.resolve({ ok: true, value: { result: { kind: 'success', text: 'x' } } })
        },
      },
      sessions: {
        async using(id, options, operation) {
          calls.push(['using', id, options.source])
          return await operation({ sessionId: id })
        },
      },
      sessionId: 'S1',
      line: '/lazy-skill list',
    })
    assert.equal(result.stage, 'ok')
    assert.equal(result.result.ok, true)
    assert.deepEqual(calls, [
      ['using', 'S1', 'commandCatalog'],
      ['execute', 'S1', '/lazy-skill list', 0],
    ])
  },
})

tests.push({
  name: 'runHostCommand：引用拉不起来时退回直发',
  async run() {
    const { runHostCommand } = internals()
    let executed = 0
    const result = await runHostCommand({
      commands: {
        execute() {
          executed += 1
          return Promise.resolve({ ok: true, value: undefined })
        },
      },
      sessions: {
        using() {
          return Promise.reject(new Error('session is not a root session'))
        },
      },
      sessionId: 'S1',
      line: '/lazy-skill list',
    })
    assert.equal(executed, 1, '引用失败后应直发一次')
    assert.equal(result.stage, 'ok')
  },
})

tests.push({
  name: 'runHostCommand：using 超时直接报错，不再叠加一次直发',
  async run() {
    const { runHostCommand } = internals()
    let executed = 0
    await assert.rejects(
      runHostCommand({
        commands: {
          execute() {
            executed += 1
            return Promise.resolve({ ok: true })
          },
        },
        sessions: { using: () => new Promise(() => {}) },
        sessionId: 'S1',
        line: '/lazy-skill list',
        retainTimeoutMs: 20,
      }),
      /timeout/,
    )
    assert.equal(executed, 0)
  },
})

tests.push({
  name: 'parseListing：空描述、含 :: 的描述、坏条目',
  run() {
    const { parseListing } = internals()
    const parsed = parseListing([
      'lazy-skills/1 D:/x',
      '- demo ::  :: D:/x/demo/SKILL.md',
      '- multi :: a :: b :: D:/x/multi/SKILL.md',
      '- !bad :: 缺 SKILL.md :: D:/x/bad/SKILL.md',
      '不是条目',
    ].join('\n'))
    assert.equal(parsed.dir, 'D:/x')
    assert.equal(parsed.entries.length, 3)
    assert.equal(parsed.entries[0].description, '')
    assert.equal(parsed.entries[1].description, 'a :: b')
    assert.equal(parsed.entries[1].file, 'D:/x/multi/SKILL.md')
    assert.equal(parsed.entries[2].broken, true)
    assert.equal(parsed.entries[2].description, '缺 SKILL.md')
  },
})

tests.push({
  name: 'companion 地址往返',
  run() {
    const { companionAddress, parseCompanionAddress } = internals()
    const address = companionAddress('P 1', 'S-1 2', 'plan')
    assert.equal(address, 'dsh-resource://companion/session/S-1%202?parent=P%201&mode=plan&kind=session')
    assert.deepEqual(parseCompanionAddress(address), {
      parentSessionId: 'P 1', childSessionId: 'S-1 2', mode: 'plan', kind: 'session',
    })

    const legacy = companionAddress('P 1', 'S-1 2', 'ask', 'subagent')
    assert.equal(legacy, 'dsh-resource://companion/session/S-1%202?parent=P%201&mode=ask')
    assert.equal(parseCompanionAddress(legacy).kind, 'subagent', '没有 kind 的是老式子会话')

    assert.equal(parseCompanionAddress('dsh-resource://companion/session/x?mode=ask'), undefined, '缺 parent 算非法')
    assert.equal(parseCompanionAddress('dsh-resource://companion/session/x?parent=p&mode=fast'), undefined)
    assert.equal(parseCompanionAddress('dsh-resource://subagentchat/session/x?parent=p&mode=ask'), undefined)
    assert.equal(parseCompanionAddress('not a url'), undefined)
  },
})

tests.push({
  name: 'apply 注册 companion 资源与标签类型',
  run() {
    const { resources, tabTypes } = runApply()
    assert.equal(resources.length, 1)
    assert.equal(resources[0].protocol, 'companion')
    assert.equal(typeof resources[0].open, 'function')

    assert.equal(tabTypes.length, 1)
    const tab = tabTypes[0]
    assert.equal(tab.id, 'dsh-purewhite-toolkit/companion')
    assert.equal(tab.kind, 'companion')
    assert.equal(tab.multiple, true)
    assert.deepEqual(tab.patterns, ['dsh-resource://companion/session/**'])
    assert.equal(tab.guide.length, 1)
    assert.equal(tab.guide[0].id, 'new')
    assert.equal(typeof tab.title, 'function')
    assert.equal(tab.canOpen('dsh-resource://companion/session/x?parent=p&mode=ask'), true)
    assert.equal(tab.canOpen('dsh-resource://companion/session/x?parent=p&mode=nope'), false)
  },
})

tests.push({
  name: '陪伴资源 retain：独立会话按会话 id 保留，且声明 conversation facet',
  async run() {
    const calls = []
    const { resources } = runApply({
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, projectionsBySession: {} }) },
        retain(target, options) {
          calls.push({ target, options })
          return { release() {} }
        },
        refreshProjections: async () => undefined,
      },
    })
    const provider = resources[0]
    assert.equal(provider.protocol, 'companion')

    const controller = new AbortController()
    const iterator = provider.open(
      'dsh-resource://companion/session/C-1?parent=P-1&mode=ask&kind=session',
      { signal: controller.signal },
    )[Symbol.asyncIterator]()
    const first = await iterator.next()
    await iterator.return()

    assert.equal(first.done, false)
    assert.equal(first.value.ok, true)
    assert.equal(first.value.value.childSessionId, 'C-1')
    assert.equal(calls[0].target, 'C-1', '独立会话直接按 id 保留')
    assert.equal(calls[0].options.source, 'companionTab')
    // 客户端对话装配器只在有人 retain 了 conversation facet 时才跟随事件流；
    // 少了它，标签体里会是一个没有消息也没有输入框的空对话区。
    assert.deepEqual(calls[0].options.facets, { conversation: true })
  },
})

tests.push({
  name: '陪伴资源 retain：老式子会话地址按父会话地址保留',
  async run() {
    const calls = []
    const { resources } = runApply({
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, projectionsBySession: {} }) },
        retain(target, options) {
          calls.push({ target, options })
          return { release() {} }
        },
        refreshProjections: async () => undefined,
      },
    })
    const controller = new AbortController()
    const iterator = resources[0].open(
      'dsh-resource://companion/session/C-1?parent=P-1&mode=ask',
      { signal: controller.signal },
    )[Symbol.asyncIterator]()
    await iterator.next()
    await iterator.return()

    assert.deepEqual(calls[0].target, { parentSessionId: 'P-1', childSessionId: 'C-1', mode: 'continuable' })
  },
})

tests.push({
  name: '失效地址不进 retain',
  async run() {
    let retained = 0
    const { resources } = runApply({
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, projectionsBySession: {} }) },
        retain() {
          retained += 1
          return { release() {} }
        },
        refreshProjections: async () => undefined,
      },
    })
    const provider = resources[0]
    await assert.rejects(async () => {
      const iterator = provider.open('dsh-resource://companion/session/C-1?parent=&mode=ask', {
        signal: new AbortController().signal,
      })[Symbol.asyncIterator]()
      await iterator.next()
    }, /invalid resource address/)
    assert.equal(retained, 0, '地址解析失败时不应拉引用')
  },
})

tests.push({
  name: '作用域样式只作用于 think/ok',
  run() {
    const { COMPANION_STYLE } = internals()
    assert.ok(COMPANION_STYLE.includes("[data-companion-transcript] [data-variant='think'][data-state='ok']"))
    assert.ok(COMPANION_STYLE.includes('display: none'))
  },
})

/** 递归遍历渲染树里的每个节点。 */
function collectNodes(node, visit) {
  if (node === null || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, visit)
    return
  }
  visit(node)
  for (const child of node.children ?? []) collectNodes(child, visit)
}

/** 递归收集按钮节点。 */function collectButtons(node, out = []) {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collectButtons(child, out)
    return out
  }
  if (node.type === 'button') {
    out.push({ label: typeof node.children?.[0] === 'string' ? node.children[0] : '' })
  }
  for (const child of node.children ?? []) collectButtons(child, out)
  return out
}

tests.push({
  name: '引导卡片注册在 sidebar.right.tab.guide.entry 下',
  run() {
    const { registrations } = runApply()
    const card = registrations.find((item) => item.spec.name === 'sidebar.right.tab.guide.entry')
    assert.ok(card !== undefined, '应注册陪伴终端引导卡片')
    assert.equal(card.spec.key, 'dsh-purewhite-toolkit/companion')
    assert.equal(card.spec.locale, 'companion')
    assert.equal(typeof card.component, 'function')
  },
})

tests.push({
  name: '引导卡片渲染出两个模式按钮',
  run() {
    const { registrations } = runApply()
    const card = registrations.find((item) => item.spec.name === 'sidebar.right.tab.guide.entry')
    const tree = card.component({
      title: '陪伴终端',
      description: '就主会话提问',
      kind: 'companion',
      t: (key) => key,
      useTabInfo: () => ({ tab: { actions: { openResource() {} } } }),
    })
    assert.equal(tree.type, 'div')
    const buttons = collectButtons(tree)
    assert.deepEqual(buttons.map((button) => button.label), ['ask', 'plan'])
  },
})

tests.push({
  name: 'groupHistory：相邻 user/assistant 配对，缺回答也保留',
  run() {
    const { groupHistory } = internals()
    assert.deepEqual(groupHistory([
      { id: 'u1', role: 'user', text: '问一' },
      { id: 'a1', role: 'assistant', text: '答一' },
      { id: 'u2', role: 'user', text: '问二' },
    ]), [{ question: '问一', answer: '答一' }, { question: '问二', answer: '' }])
    assert.deepEqual(groupHistory([]), [])
  },
})

tests.push({
  name: '标签体在无资源时只渲染壳，且带作用域样式',
  run() {
    const { registrations } = runApply()
    const body = registrations.find((item) => item.spec.name === 'sidebar.right.pane.tab')
    assert.ok(body !== undefined, '应注册标签体')
    assert.equal(body.spec.key, 'dsh-purewhite-toolkit/companion')
    assert.deepEqual(body.spec.children, { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } })

    const tree = body.component({
      t: (key) => key,
      useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/x?parent=p&mode=ask' } }),
      useResource: () => ({ value: undefined }),
      SessionProvider: (props) => props.children,
      renderSlot: () => null,
      useSessions: () => undefined,
    })
    assert.equal(tree.type, 'div')
    assert.ok(tree.props['data-companion-transcript'] !== undefined)
    assert.ok(JSON.stringify(tree).includes("[data-variant='think'][data-state='ok']"), '应渲染作用域样式')
    assert.ok(JSON.stringify(tree).includes('mode.badge.ask'), '无投影时用地址里的模式兜底')
    assert.ok(JSON.stringify(tree).includes('connecting'), '资源还没就绪时要说明正在打开，不能留空白')
  },
})

/** 取标签体组件（已注册的 sidebar.right.pane.tab）。 */
function companionTab() {
  const { registrations } = runApply()
  const body = registrations.find((item) => item.spec.name === 'sidebar.right.pane.tab')
  assert.ok(body !== undefined, '应注册标签体')
  return body.component
}

tests.push({
  name: '标签体：拿到引用后用宿主的 conversation.content 工厂渲染',
  run() {
    const component = companionTab()
    const reference = { sessionId: 'C-1' }
    const provider = (props) => props.children
    const calls = []
    const factoryNode = { type: 'factory-outlet' }
    const tree = component({
      t: (key) => key,
      useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/C-1?parent=P-1&mode=ask' } }),
      useResource: () => ({ status: 'live', value: { reference, childSessionId: 'C-1' } }),
      SessionProvider: provider,
      renderFactorySlot(name, props, options) {
        calls.push({ name, props, options })
        return factoryNode
      },
      renderSlot() {
        throw new Error('不应再借 sidebar.chat.conversation')
      },
      useSessions: () => undefined,
    })

    const holders = []
    collectNodes(tree, (node) => {
      if (node.type === provider) holders.push(node)
    })
    assert.equal(holders.length, 1, '应渲染一个 SessionProvider')
    assert.equal(holders[0].props.session, reference, 'SessionProvider 应收到 retain 出来的引用')

    const conversation = holders[0].children[0]
    assert.equal(typeof conversation.type, 'function', 'SessionProvider 里应是插件自己的对话组件')
    const rendered = conversation.type(conversation.props)
    assert.equal(rendered.type, 'div')

    assert.equal(calls.length, 1)
    assert.equal(calls[0].name, 'conversation.content')
    assert.equal(calls[0].props.variant, 'embedded')
    assert.equal(calls[0].props.phase, 'active')
    assert.equal(calls[0].props.hero, false)
    assert.equal(typeof calls[0].props.onWorkspaceSelected, 'function')
    assert.equal(typeof calls[0].options.slots.views, 'function')
    assert.ok(calls[0].options.fallback !== undefined, '工厂缺失时要有提示，不能留空白')
  },
})

tests.push({
  name: '对话视图固定成 Chat',
  run() {
    const component = companionTab()
    const provider = (props) => props.children
    let views
    const tree = component({
      t: (key) => key,
      useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/C-1?parent=P-1&mode=ask' } }),
      useResource: () => ({ status: 'live', value: { reference: {}, childSessionId: 'C-1' } }),
      SessionProvider: provider,
      renderFactorySlot(_name, _props, options) {
        views = options.slots.views
        return null
      },
      useSessions: () => undefined,
    })

    const holders = []
    collectNodes(tree, (node) => {
      if (node.type === provider) holders.push(node)
    })
    const conversation = holders[0].children[0]
    conversation.type(conversation.props)

    const calls = []
    const node = views({
      renderSlot(key, props) {
        calls.push({ key, props })
        return { type: 'session-view' }
      },
    })
    assert.deepEqual(calls, [{ key: 'conversation.session', props: { view: 'chat' } }])
    assert.deepEqual(node, { type: 'session-view' })
  },
})

tests.push({
  name: '标签体：资源失败时显示失败原因',
  run() {
    const component = companionTab()
    const tree = component({
      t: (key) => (key === 'openFailed' ? '陪伴会话没能打开：{message}' : key),
      useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/C-1?parent=P-1&mode=ask' } }),
      useResource: () => ({ status: 'failed', value: undefined, failure: { code: 'gateway/internal', message: '未知子会话' } }),
      SessionProvider: (props) => props.children,
      renderSlot: () => null,
      useSessions: () => undefined,
    })
    const json = JSON.stringify(tree)
    assert.ok(json.includes('陪伴会话没能打开'), '应给出失败标题')
    assert.ok(json.includes('未知子会话'), '应带上失败原因')
  },
})

tests.push({
  name: 'failureText 认识 RemoteError、code 与其它值',
  run() {
    const { failureText } = internals()
    assert.equal(failureText({ code: 'gateway/internal', message: '未知子会话' }), '未知子会话')
    assert.equal(failureText({ code: 'gateway/cancelled' }), 'gateway/cancelled')
    assert.equal(failureText(undefined), '')
    assert.equal(failureText(null), '')
    assert.equal(failureText('boom'), 'boom')
  },
})

tests.push({
  name: '标题坐位以投影为准，地址只兜底',
  run() {
    const { registrations } = runApply()
    const title = registrations.find((item) => item.spec.name === 'sidebar.right.pane.tab.title')
    assert.ok(title !== undefined, '应注册标题坐位')

    const withProjection = title.component({
      t: (key) => key,
      useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/x?parent=p&mode=ask' } }),
      useSessions: () => ({ state: 'ready', values: { companionState: { label: 'companion-plan' } } }),
    })
    assert.ok(JSON.stringify(withProjection).includes('mode.badge.plan'), '投影说有 plan 就该是 plan')

    const withoutProjection = title.component({
      t: (key) => key,
      useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/x?parent=p&mode=ask' } }),
      useSessions: () => undefined,
    })
    assert.ok(JSON.stringify(withoutProjection).includes('mode.badge.ask'))
  },
})

tests.push({
  name: '引导卡片出错时显示错误与重试按钮',
  run() {
    // 这个 React 替身让卡片一上来就处在 error 相位，正好覆盖失败分支。
    const errorReact = {
      createElement: React.createElement,
      useState: () => [{ phase: 'error', error: 'boom', mode: 'plan' }, () => {}],
      useEffect() {},
    }
    const { registrations } = runApply({ react: errorReact })
    const card = registrations.find((item) => item.spec.name === 'sidebar.right.tab.guide.entry')
    const tree = card.component({
      title: '陪伴终端',
      description: '就主会话提问',
      kind: 'companion',
      t: (key) => key,
      useTabInfo: () => ({ tab: { actions: { openResource() {} } } }),
    })
    assert.deepEqual(collectButtons(tree).map((button) => button.label), ['ask', 'plan', 'retry'])
    assert.ok(JSON.stringify(tree).includes('boom'), '错误文本应显示出来')
  },
})

let failed = 0
for (const test of tests) {
  try {
    await test.run()
    console.log('ok   -', test.name)
  } catch (error) {
    failed += 1
    console.error('FAIL -', test.name)
    console.error(error)
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`)
process.exitCode = failed === 0 ? 0 : 1
