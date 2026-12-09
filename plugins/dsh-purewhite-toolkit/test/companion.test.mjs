// companion.js 的纯函数：命令解析、主会话记录渲染、模式提示词。
// 运行：node test/companion.test.mjs

import assert from 'node:assert/strict'
import {
  COMPANION_LINKS_PROJECTION,
  COMPANION_STATE_PROJECTION,
  COMPANION_TURNS_PROJECTION,
  LINK_EVENT,
  MAX_HISTORY_TURNS,
  MAX_LINKS,
  SPAWN_EVENT,
  apply,
  companionLabel,
  handshakePrompt,
  modeFromLabel,
  modeName,
  parseCommand,
  renderDigest,
} from '../companion.js'

const tests = []

tests.push({
  name: 'parseCommand：两个子命令',
  run() {
    assert.deepEqual(parseCommand('new plan'), { kind: 'new', mode: 'plan' })
    assert.deepEqual(parseCommand('  NEW ask  '), { kind: 'new', mode: 'ask' })
  },
})

tests.push({
  name: 'parseCommand：缺参与未知子命令都是 error',
  run() {
    for (const input of ['', 'new', 'new fast', 'plan', 'delete plan']) {
      assert.equal(parseCommand(input).kind, 'error', input)
    }
    assert.ok(parseCommand('new').message.includes('new plan'))
  },
})

tests.push({
  name: 'label 往返',
  run() {
    assert.equal(companionLabel('plan'), 'companion-plan')
    assert.equal(companionLabel('ask'), 'companion-ask')
    assert.equal(companionLabel('fast'), null)
    assert.equal(modeFromLabel('companion-ask'), 'ask')
    assert.equal(modeFromLabel('companion-x'), null)
    assert.equal(modeFromLabel(undefined), null)
    assert.equal(modeFromLabel('other'), null)
    assert.equal(modeName('ask'), '询问模式')
    assert.equal(modeName('plan'), '计划模式')
  },
})

const user = (text) => ({ role: 'user', content: [{ type: 'text', text }] })
const assistant = (...blocks) => ({ role: 'assistant', content: blocks })

tests.push({
  name: 'renderDigest：跳过思考块与系统消息',
  run() {
    const text = renderDigest([
      { role: 'system', content: [{ type: 'text', text: '系统提示' }] },
      user('改一下导出'),
      assistant({ type: 'reasoning', text: '内部推理' }, { type: 'text', text: '好的' }),
    ], { sessionId: 'abcdef12-3456' })
    assert.ok(text.includes('[用户] 改一下导出'))
    assert.ok(text.includes('[助手] 好的'))
    assert.ok(!text.includes('内部推理'), '思考块不能进摘要')
    assert.ok(!text.includes('系统提示'))
    assert.ok(text.startsWith('<main_session_record session="abcdef12"'))
    assert.ok(text.includes('truncated="false"'))
    assert.ok(text.trimEnd().endsWith('</main_session_record>'))
  },
})

tests.push({
  name: 'renderDigest：单条截断带原长',
  run() {
    const long = 'x'.repeat(700)
    const text = renderDigest([assistant({ type: 'text', text: long })], { perMessageChars: 600 })
    assert.ok(text.includes('…（已截断，原长 700 字符）'))
    assert.ok(text.length < 900)
  },
})

tests.push({
  name: 'renderDigest：总量截断丢最旧并标 truncated',
  run() {
    const many = Array.from({ length: 40 }, (_, index) => user(`第 ${index} 条 ${'y'.repeat(300)}`))
    const text = renderDigest(many, { window: 40, maxChars: 2000 })
    assert.ok(text.includes('truncated="true"'))
    assert.ok(text.includes('第 39 条'), '最新一条必须保留')
    assert.ok(!text.includes('第 0 条'), '最旧的必须被丢掉')
  },
})

tests.push({
  name: 'renderDigest：工具调用与工具结果',
  run() {
    const text = renderDigest([
      assistant({ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"a"}' }),
      { role: 'tool', content: [{ type: 'text', text: 'z'.repeat(900) }] },
    ], { toolResultChars: 300 })
    assert.ok(text.includes('[工具调用] read'))
    assert.ok(text.includes('z'.repeat(300)))
    assert.ok(!text.includes('z'.repeat(301)), '工具结果要截到 300 字符')
    assert.ok(!text.includes('{"path":"a"}'), '不能把工具参数带进摘要')
  },
})

tests.push({
  name: 'renderDigest：没有可渲染消息返回空串',
  run() {
    assert.equal(renderDigest([]), '')
    assert.equal(renderDigest([{ role: 'developer', content: [] }]), '')
    assert.equal(renderDigest([{ role: 'user', content: [] }]), '')
  },
})

tests.push({
  name: 'handshakePrompt：说明身份并要求先读记录后等提问',
  run() {
    const text = handshakePrompt('ask')
    assert.ok(text.includes('陪伴终端'))
    assert.ok(text.includes('询问模式'))
    assert.ok(text.includes('等待'))
  },
})

const fold = (definition, events) => events.reduce(
  (state, event) => definition.apply(state, event),
  definition.init({}, 0),
)

tests.push({
  name: 'companionState：新式会话从 link 事件取模式与主会话',
  run() {
    const state = fold(COMPANION_STATE_PROJECTION, [
      { type: 'turn/start', data: { turn: 1 } },
      { type: LINK_EVENT, data: { parentSessionId: 'session-main', mode: 'plan' } },
    ])
    assert.deepEqual(state, { label: 'companion-plan', mode: 'plan', parentSessionId: 'session-main' })
  },
})

tests.push({
  name: 'companionState：老式子会话只补 label，不动别的',
  run() {
    const state = fold(COMPANION_STATE_PROJECTION, [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'subagent/descriptor', data: { version: 3, mode: 'continuable', provider: 'spawn', label: 'companion-plan' } },
    ])
    assert.deepEqual(state, { label: 'companion-plan', mode: null, parentSessionId: null })
  },
})

tests.push({
  name: 'companionState：无关事件返回同一引用',
  run() {
    const init = COMPANION_STATE_PROJECTION.init({}, 0)
    assert.deepEqual(init, { label: null, mode: null, parentSessionId: null })
    assert.equal(COMPANION_STATE_PROJECTION.apply(init, { type: 'turn/start', data: {} }), init)
    assert.equal(
      COMPANION_STATE_PROJECTION.apply(init, { type: 'subagent/descriptor', data: { mode: 'continuable' } }),
      init,
      '没有 label 时不该换引用',
    )
    assert.equal(
      COMPANION_STATE_PROJECTION.apply(init, { type: LINK_EVENT, data: { mode: 'nope' } }),
      init,
      '没有父会话 id 时不换引用',
    )
  },
})

tests.push({
  name: 'companionLinks：主会话记下开过哪些陪伴会话',
  run() {
    const state = fold(COMPANION_LINKS_PROJECTION, [
      { type: SPAWN_EVENT, data: { childSessionId: 'c1', mode: 'ask' } },
      { type: 'turn/start', data: {} },
      { type: SPAWN_EVENT, data: { childSessionId: '', mode: 'ask' } },
      { type: SPAWN_EVENT, data: { childSessionId: 'c2', mode: 'plan' } },
    ])
    assert.deepEqual(state.items.map((item) => [item.childSessionId, item.mode]), [['c1', 'ask'], ['c2', 'plan']])
  },
})

tests.push({
  name: 'companionLinks：只留最近 MAX_LINKS 条',
  run() {
    const state = Array.from({ length: MAX_LINKS + 5 }, (_, index) => ({
      type: SPAWN_EVENT,
      data: { childSessionId: `c${index}`, mode: 'ask' },
    })).reduce((current, event) => COMPANION_LINKS_PROJECTION.apply(current, event), COMPANION_LINKS_PROJECTION.init({}, 0))
    assert.equal(state.items.length, MAX_LINKS)
    assert.equal(state.items.at(-1).childSessionId, `c${MAX_LINKS + 4}`)
  },
})

tests.push({
  name: 'companionTurns：只收用户与助手文本',
  run() {
    const state = fold(COMPANION_TURNS_PROJECTION, [
      { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '问题一' }] } },
      { type: 'user/message', data: { id: 'u2', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '上下文' }] } },
      { type: 'assistant/message', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'reasoning', text: '想' }, { type: 'tool-call', id: 'c1', name: 'read', arguments: '{}' }, { type: 'text', text: '回答一' }] } } },
    ])
    assert.deepEqual(state.turns, [
      { id: 'u1', role: 'user', text: '问题一' },
      { id: 'a1', role: 'assistant', text: '回答一' },
    ])
  },
})

tests.push({
  name: 'companionTurns：空白文本丢弃、超上限丢最旧',
  run() {
    const many = Array.from({ length: 130 }, (_, index) => ({
      type: 'user/message',
      data: { id: `u${index}`, source: { kind: 'user' }, content: [{ type: 'text', text: `问 ${index}` }] },
    }))
    const state = fold(COMPANION_TURNS_PROJECTION, [
      ...many,
      { type: 'user/message', data: { id: 'blank', source: { kind: 'user' }, content: [] } },
    ])
    assert.equal(state.turns.length, MAX_HISTORY_TURNS)
    assert.equal(state.turns[0].id, 'u10')
    assert.equal(state.turns.at(-1).id, 'u129')
  },
})

/** 等一个宏任务，让 projection 注册的 promise 落定。 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 只带 id、header、日志与 append 的假会话。 */
function fakeSession(meta) {
  const appended = []
  const session = {
    id: meta.id,
    header: {
      id: meta.id,
      ...(meta.cwd === undefined ? {} : { cwd: meta.cwd }),
      ...(meta.agentPreset === undefined ? {} : { agentPreset: meta.agentPreset }),
      ...(meta.parentSession === undefined ? {} : { parentSession: meta.parentSession }),
    },
    fakeEvents: meta.events ?? [],
    appended,
    append(type, data) {
      appended.push({ type, data })
    },
    deriveMessages: meta.messages === undefined ? () => [] : () => meta.messages,
  }
  return session
}

/**
 * 假宿主：只实现 apply 用到的那些面。
 * @param options `{ sessions, pendingProjection, without, createdId, registerCreated, failCreate, failPrompt }`。
 */
function fakeHost(options = {}) {
  const sections = {}
  const contexts = {}
  const commands = {}
  const created = []
  const prompts = []
  const sessionsById = new Map(options.sessions ?? [])

  const scopeFor = (names) => {
    const scope = {}
    for (const name of names) {
      if (Array.isArray(options.without) && options.without.includes(name)) continue
      if (name === 'systemPrompt') {
        scope.systemPrompt = {
          section: (spec) => { sections[spec.name] = spec; return () => {} },
          context: (spec) => { contexts[spec.name] = spec; return () => {} },
          getContextOrder: () => 115,
        }
      }
      if (name === 'sessionProjections') {
        scope.sessionProjections = {
          register: (definition) => (options.pendingProjection === true
            ? new Promise(() => {})
            : Promise.resolve({
              stateOf: (session) => [...(session?.fakeEvents ?? []), ...(session?.appended ?? [])].reduce(
                (state, event) => definition.apply(state, event),
                definition.init({}, 0),
              ),
              dispose: async () => {},
            })),
        }
      }
      if (name === 'sessionController') {
        scope.sessionController = {
          create: async (request) => {
            if (options.failCreate !== undefined) throw options.failCreate
            created.push(request)
            const id = options.createdId ?? 'child-1'
            if (options.registerCreated !== false) sessionsById.set(id, fakeSession({ id }))
            return { sessionId: id, agentPreset: request.agentPreset }
          },
          prompt: async (request) => {
            if (options.failPrompt !== undefined) throw options.failPrompt
            prompts.push(request)
            return { accepted: true }
          },
        }
      }
    }
    return scope
  }

  const ctx = {
    effect: (factory) => factory(),
    inject: (names, callback) => { callback(scopeFor(names)) },
    on() {},
    logger: { warn() {}, info() {} },
    commands: { register: (spec) => { commands[spec.name] = spec; return () => {} } },
    sessions: { get: (id) => sessionsById.get(id) },
  }
  return { ctx, sections, contexts, commands, created, prompts, sessionsById }
}

const DESCRIPTOR = (label) => ({ type: 'subagent/descriptor', data: { version: 3, mode: 'continuable', provider: 'spawn', label } })

tests.push({
  name: 'apply：只给陪伴会话注入模式与主会话记录',
  async run() {
    const main = fakeSession({ id: 'main-1', messages: [{ role: 'user', content: [{ type: 'text', text: '在主会话里改导出' }] }] })
    const host = fakeHost({ sessions: [['main-1', main]] })
    apply(host.ctx, {})
    await flush()

    const companion = fakeSession({ id: 'child-1', parentSession: 'main-1', events: [DESCRIPTOR('companion-plan')] })
    const other = fakeSession({ id: 'other' })

    assert.ok(host.sections['companion:mode'].text({ agent: { session: companion } }).includes('陪伴终端'))
    assert.equal(host.sections['companion:mode'].text({ agent: { session: other } }), '')
    assert.equal(host.contexts['companion:record'].text({ agent: { session: other } }), '')

    const record = host.contexts['companion:record'].text({ agent: { session: companion } })
    assert.ok(record.includes('在主会话里改导出'), '应带上主会话记录')
    assert.ok(record.startsWith('<main_session_record'))
  },
})

tests.push({
  name: 'apply：投影没就绪时两个分区都返回空串，不抛错',
  async run() {
    const host = fakeHost({ pendingProjection: true })
    apply(host.ctx, {})
    await flush()
    const companion = fakeSession({ id: 'child-1', parentSession: 'main-1', events: [DESCRIPTOR('companion-ask')] })
    assert.equal(host.sections['companion:mode'].text({ agent: { session: companion } }), '')
    assert.equal(host.contexts['companion:record'].text({ agent: { session: companion } }), '')
  },
})

tests.push({
  name: '命令：新建独立会话并写两条标记事件',
  async run() {
    const main = fakeSession({ id: 'main-1', cwd: 'D:/work' })
    const host = fakeHost({ sessions: [['main-1', main]] })
    apply(host.ctx, {})
    await flush()

    const result = await host.commands.companion.handler({ agent: { session: main }, rawInput: 'new plan' })
    assert.equal(result.kind, 'success')
    assert.ok(result.text.includes('计划模式'))

    assert.equal(host.created.length, 1)
    assert.deepEqual(host.created[0], { cwd: 'D:/work', agentPreset: 'companion' })
    assert.equal(host.prompts.length, 1)
    assert.equal(host.prompts[0].sessionId, 'child-1')
    assert.equal(host.prompts[0].mode, 'queue')
    assert.equal(host.prompts[0].content[0].type, 'text')
    assert.ok(host.prompts[0].content[0].text.includes('陪伴终端'))

    const child = host.sessionsById.get('child-1')
    assert.deepEqual(child.appended, [{ type: LINK_EVENT, data: { parentSessionId: 'main-1', mode: 'plan' } }])
    assert.deepEqual(main.appended, [{ type: SPAWN_EVENT, data: { childSessionId: 'child-1', mode: 'plan' } }])
  },
})

tests.push({
  name: '命令：新会话立刻能认出模式（不依赖投影就绪）',
  async run() {
    const main = fakeSession({ id: 'main-1' })
    const host = fakeHost({ sessions: [['main-1', main]], pendingProjection: true })
    apply(host.ctx, {})
    await flush()

    await host.commands.companion.handler({ agent: { session: main }, rawInput: 'new plan' })
    const child = host.sessionsById.get('child-1')
    assert.ok(
      host.sections['companion:mode'].text({ agent: { session: child } }).includes('陪伴终端'),
      '刚建好的会话应立刻拿到模式分区',
    )
  },
})

tests.push({
  name: '命令：会话服务缺失时报错且不建会话',
  async run() {
    const main = fakeSession({ id: 'main-1' })
    const host = fakeHost({ sessions: [['main-1', main]], without: ['sessionController'] })
    apply(host.ctx, {})
    const result = await host.commands.companion.handler({ agent: { session: main }, rawInput: 'new ask' })
    assert.equal(result.kind, 'error')
    assert.ok(result.text.includes('会话服务'))
    assert.equal(host.created.length, 0)
  },
})

tests.push({
  name: '命令：建会话抛错时返回 error 文本',
  async run() {
    const main = fakeSession({ id: 'main-1' })
    const host = fakeHost({ sessions: [['main-1', main]], failCreate: new Error('PRESET_UNAVAILABLE') })
    apply(host.ctx, {})
    const result = await host.commands.companion.handler({ agent: { session: main }, rawInput: 'new ask' })
    assert.equal(result.kind, 'error')
    assert.ok(result.text.includes('创建陪伴终端失败'))
    assert.ok(result.text.includes('PRESET_UNAVAILABLE'))
  },
})

tests.push({
  name: '命令：拿不到父会话时报错',
  async run() {
    const host = fakeHost()
    apply(host.ctx, {})
    const result = await host.commands.companion.handler({ agent: { id: 'ghost' }, rawInput: 'new ask' })
    assert.equal(result.kind, 'error')
    assert.ok(result.text.includes('没有可用会话'))
    assert.equal(host.created.length, 0)
  },
})
tests.push({
  name: '命令：参数非法时返回用法',
  async run() {
    const main = fakeSession({ id: 'main-1' })
    const host = fakeHost({ sessions: [['main-1', main]] })
    apply(host.ctx, {})
    const result = await host.commands.companion.handler({ agent: { session: main }, rawInput: 'new fast' })
    assert.equal(result.kind, 'error')
    assert.ok(result.text.includes('new plan'))
    assert.equal(host.created.length, 0)
  },
})

tests.push({
  name: 'companionTurns：同一轮多个 assistant 只留最后一条',
  run() {
    const state = fold(COMPANION_TURNS_PROJECTION, [
      { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '跑测试' }] } },
      { type: 'assistant/message', data: { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'text', text: '我先跑一下' }] } } },
      { type: 'assistant/message', data: { turn: 1, step: 2, message: { id: 'a2', content: [{ type: 'text', text: '通过了' }] } } },
      { type: 'assistant/message', data: { turn: 2, step: 1, message: { id: 'a3', content: [{ type: 'text', text: '第二轮' }] } } },
    ])
    assert.deepEqual(state.turns.map((turn) => turn.id), ['u1', 'a2', 'a3'])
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
