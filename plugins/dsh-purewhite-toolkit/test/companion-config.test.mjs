// 陪伴终端的装配检查：没有 YAML 解析器，按行断言关键结构存在 / 不存在。
// 运行：node test/companion-config.test.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const yaml = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const tests = []

tests.push({
  name: 'cordis.patch.yml 有陪伴预设且不含被禁工具',
  run() {
    const start = yaml.indexOf('id: preset-companion')
    assert.ok(start > 0, '缺少 preset-companion')
    const end = yaml.indexOf('# 「智能体模式」Agent 预设', start)
    assert.ok(end > start, '预设块后面应该紧跟智能体模式预设的注释')
    const block = yaml.slice(start, end)

    assert.ok(block.includes('id: companion'), '预设 id 应为 companion')
    assert.ok(block.includes('name: 陪伴终端'))

    for (const banned of [
      'tool-subagent',
      'tool-workflow',
      'tool-schedule',
      'tool-jobs',
      'command-goal',
      'tool-goal',
      'tool-plugin-manager',
      'tool-plugin-market',
      'dsh-tool-present',
    ]) {
      assert.ok(!block.includes(banned), `陪伴预设里不该有 ${banned}`)
    }

    for (const kept of [
      'tool-fs',
      'tool-fs-search',
      'tool-skill',
      'tool-pwsh',
      'tool-ask-user',
      'tool-todo',
      'tool-web',
      'compaction-basic',
    ]) {
      assert.ok(block.includes(kept), `陪伴预设里应该有 ${kept}`)
    }
  },
})

tests.push({
  name: '插件行与守卫配置到位',
  run() {
    assert.ok(yaml.includes('name: dsh-purewhite-toolkit/companion'), '缺少 companion 插件行')
    assert.ok(
      /id: readonly-guard[\s\S]{0,240}preset:\s*\n\s*- readonly\s*\n\s*- companion/.test(yaml),
      'readonly-guard 的 preset 应该是 [readonly, companion]',
    )
  },
})

tests.push({
  name: 'package.json 暴露 companion 入口并注入客户端服务',
  run() {
    assert.equal(pkg.exports['./companion'], './companion.js')
    assert.ok(pkg.files.includes('companion.js'))
    for (const name of [
      '@deepseek-ai/dsh-client-resources',
      '@deepseek-ai/dsh-client-ui-sidebar-right',
      '@deepseek-ai/dsh-client-ui-conversation',
    ]) {
      assert.ok(pkg.dsh.client.inject.includes(name), `dsh.client.inject 缺 ${name}`)
    }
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
