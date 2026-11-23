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
function runApply() {
  const registrations = []
  const ctx = {
    effect(factory) {
      return factory()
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
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  })
  module.apply(ctx)
  return { module, registrations }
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
