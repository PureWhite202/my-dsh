/**
 * dsh-purewhite-toolkit — 纯白莱茵自用 DSH 工具集。
 *
 * 提供一个工具：
 *   machine_env  查询本机常用开发环境（只读）；实现拆在 machine-env.js。
 *
 * 设计要点：
 *   - 宿主侧插件，纯对象注册工具（`ctx.tools.register`），不依赖任何 @deepseek-ai 包；
 *   - 工具实现在 machine-env.js，这里只负责注册与插件自带技能；
 *   - 内置技能从 skills/ 目录自动发现，注册进宿主技能表。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createMachineEnvTool, normalizeEnvConfig } from './machine-env.js'

export {
  COMMON_TOOLS,
  buildWindowsScript,
  collectEnvironment,
  createMachineEnvTool,
  normalizeEnvConfig,
  renderEnvValue,
} from './machine-env.js'

/** Cordis 插件名，与 cordis.patch.yml 里的 name 一致。 */
export const name = 'dsh-purewhite-toolkit'

/** 需要的宿主服务：工具运行时。技能服务在 apply 里按需注入。 */
export const inject = ['tools']

const PLUGIN_ROOT = fileURLToPath(new URL('.', import.meta.url))
const SKILLS_DIR = join(PLUGIN_ROOT, 'skills')

/**
 * 插件入口。
 * @param ctx Cordis 上下文。
 * @param config 见 README 的配置表，全部可省略。
 */
export function apply(ctx, config = {}) {
  const options = normalizeConfig(config ?? {})
  if (!options.enabled) return
  if (ctx === null || typeof ctx !== 'object') return

  if (ctx.tools !== undefined && typeof ctx.tools.register === 'function') {
    // machine_env 是只读工具；采集本身失败只降级成告警，不阻断注册。
    const envConfig = normalizeEnvConfig(config ?? {})
    if (envConfig.enabled) {
      // 传原始 config：createMachineEnvTool 内部同样走 normalizeEnvConfig，
      // 这样 envToolName / envTtlMs 才读得到（传选项对象会因为键名不同而静默回退默认值）。
      const envDefinition = createMachineEnvTool(ctx, config ?? {})
      const registerEnv = () => ctx.tools.register(envDefinition)
      if (typeof ctx.effect === 'function') {
        ctx.effect(registerEnv, 'dsh-purewhite-toolkit: machine_env')
      } else {
        registerEnv()
      }
    }
  }

  if (options.skills) registerBundledSkills(ctx)
}

/**
 * 把插件自带的技能（skills/<名字>/SKILL.md）注册进宿主技能表。
 * 技能服务不存在或单个技能解析失败时跳过该技能，绝不影响 machine_env 工具。
 * @param ctx Cordis 上下文。
 */
function registerBundledSkills(ctx) {
  if (typeof ctx.inject !== 'function') return
  try {
    ctx.inject(['skills'], (skillsCtx) => {
      let skills
      try {
        skills = skillsCtx.skills
      } catch {
        return
      }
      if (skills === undefined || skills === null || typeof skills.register !== 'function') return
      let entries
      try {
        entries = readdirSync(SKILLS_DIR, { withFileTypes: true })
      } catch {
        return
      }
      const pluginRoot = dirname(SKILLS_DIR)
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const filePath = join(SKILLS_DIR, entry.name, 'SKILL.md')
        let skill
        try {
          skill = readBundledSkill(filePath)
        } catch (error) {
          warnSafely(
            skillsCtx,
            `dsh-purewhite-toolkit: 技能 ${entry.name} 解析失败，已跳过：${error instanceof Error ? error.message : String(error)}`,
          )
          continue
        }
        if (skill === undefined) continue
        try {
          // DSH 的 skills.register 要求 source 是非空字符串，缺了会抛
          // 「loaded skill "x" source must be a string」并把整轮启动标记为失败。
          // 插件自带的技能属于 bundled（宿主据此视为受保护、不可在 UI 里禁用）。
          // resourceBase 指到插件根目录：模型加载技能时能看到
          // 「Base directory for this skill: <插件根>」，写文件不用猜路径。
          const register = () =>
            skills.register({
              ...skill,
              source: 'bundled',
              path: filePath,
              resourceBase: { kind: 'directory', path: pluginRoot },
            })
          if (typeof skillsCtx.effect === 'function') {
            skillsCtx.effect(register, `dsh-purewhite-toolkit: skill ${skill.name}`)
          } else {
            register()
          }
        } catch (error) {
          warnSafely(skillsCtx, `dsh-purewhite-toolkit: 技能 ${skill.name} 注册失败：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    })
  } catch (error) {
    warnSafely(ctx, `dsh-purewhite-toolkit: 无法注入 skills 服务：${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 读插件自带的 SKILL.md：frontmatter 取 name / description 与调用策略，正文原样。
 *
 * 调用策略与 DSH `skill-filesystem` 对齐：
 *   disable-model-invocation: true → modelInvocable: false（不进模型目录，skill 工具也加载不到）
 *   user-invocable: false          → userInvocable: false（连 `/名字` 手势也不注入）
 * 两个键都省略时保持宿主默认：模型与用户都能调用。
 * 布尔写错或用了旧的驼峰键时抛错，由调用方跳过该技能并告警，避免静默放开模型调用。
 *
 * @param filePath SKILL.md 绝对路径。
 * @returns {{name: string, description: string, invocation: {modelInvocable: boolean, userInvocable: boolean}, content: string}|undefined}
 */
export function readBundledSkill(filePath) {
  const raw = readFileSync(filePath, 'utf8')
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const frontmatter = match === null ? '' : match[1]
  const content = (match === null ? raw : raw.slice(match[0].length)).trim()
  const nameMatch = /^name:\s*(.+)$/mu.exec(frontmatter)
  const descriptionMatch = /^description:\s*(.+)$/mu.exec(frontmatter)
  if (nameMatch === null || descriptionMatch === null) return undefined
  const unquote = (value) => String(value).trim().replace(/^(["'])([\s\S]*)\1$/u, '$2')
  const name = unquote(nameMatch[1])
  const description = unquote(descriptionMatch[1])
  if (name === '' || description === '' || content === '') return undefined
  return {
    name,
    description,
    invocation: {
      modelInvocable: frontmatterBoolean(frontmatter, 'disable-model-invocation') !== true,
      userInvocable: frontmatterBoolean(frontmatter, 'user-invocable') !== false,
    },
    content,
  }
}

/** 旧驼峰键在 DSH 里已被拒绝；这里同样拒绝，免得静默忽略后放开模型调用。 */
const LEGACY_INVOCATION_KEYS = {
  'disable-model-invocation': ['disableModelInvocation', 'modelInvocable'],
  'user-invocable': ['userInvocable'],
}

/**
 * 解析 frontmatter 里的布尔键；键不存在返回 undefined，写法不认识就抛错。
 * 支持与 DSH skill-filesystem 相同的写法：true/false、yes/no、on/off、1/0，
 * 可加引号，行尾可跟 ` # 注释`。
 * @param frontmatter frontmatter 原文。
 * @param key 规范键名（kebab-case）。
 * @returns {boolean|undefined}
 */
function frontmatterBoolean(frontmatter, key) {
  for (const legacy of LEGACY_INVOCATION_KEYS[key] ?? []) {
    if (new RegExp(`^${legacy}\\s*:`, 'mu').test(frontmatter)) {
      throw new TypeError(`frontmatter 字段 ${legacy} 不受支持，请写 ${key}`)
    }
  }
  const match = new RegExp(`^${key}:[ \\t]*(.*?)[ \\t]*$`, 'mu').exec(frontmatter)
  if (match === null) return undefined
  let value = match[1].trim()
  if (!/^["']/u.test(value)) value = value.replace(/[ \t]+#.*$/u, '').trim()
  value = value.replace(/^(["'])([\s\S]*)\1$/u, '$2').trim().toLowerCase()
  if (value === 'true' || value === 'yes' || value === 'on' || value === '1') return true
  if (value === 'false' || value === 'no' || value === 'off' || value === '0') return false
  throw new TypeError(`frontmatter 字段 ${key} 必须是布尔值，收到「${match[1]}」`)
}

/** 宿主有 logger 就记一条警告，没有/不许访问就静默。 */
function warnSafely(ctx, message) {
  try {
    const logger = ctx?.logger
    if (logger !== undefined && logger !== null && typeof logger.warn === 'function') logger.warn(message)
  } catch {
    // 拿不到 logger 就算了
  }
}

// ---------- 杂项 ----------

function normalizeConfig(raw) {
  const config = raw ?? {}
  return {
    enabled: config.enabled !== false,
    skills: config.skills !== false,
  }
}
