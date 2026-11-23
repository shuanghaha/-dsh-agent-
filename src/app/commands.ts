/**
 * 斜杠命令：注册表、解析与内置命令。
 *
 * 命令名不带斜杠（pi-tui `SlashCommand` 的约定），展示时补 `/`。
 * 本模块只描述「命令做什么」，副作用一律经 `CommandContext` 注入，便于单测。
 *
 * @module dsh-mini/app
 */

import { visibleWidth } from '@earendil-works/pi-tui'
import type { SlashCommand } from '@earendil-works/pi-tui'

/** 命令可用的副作用与只读状态；由 `startTui` 绑定到具体组件。 */
export interface CommandContext {
  /** 当前主题。 */
  scheme: string
  /** 当前模型名。 */
  model: string
  /** 是否有 turn 正在执行（/new、/session 切换在 busy 时必须拒绝）。 */
  busy(): boolean
  /** 当前会话名与事件条数。 */
  session(): { name: string; events: number }
  /** 全部会话：名字、事件数、最后活跃时间。 */
  listSessions(): Array<{ name: string; events: number; last: string }>
  /** 开新会话（新句柄 + 清屏复位 + 上下文归零）；busy 时返回空名表示未执行。 */
  newSession(): { name: string }
  /** 切换到已存在的会话并回放历史；不存在时返回 false。 */
  switchSession(id: string): boolean
  /** 已注册的工具名。 */
  tools(): string[]
  /** 往 transcript 打一行。 */
  print(text: string): void
  /** 退出（由调用方决定退出码）。 */
  exit(): void
  /** 清屏并复位统计。 */
  clear(): void
  /** 展开/收起第 n 条工具详情（从 1 数，1 = 最近）；没有可展开项时返回 false。 */
  expand(index?: number): boolean
}

export interface Command {
  /** 不带斜杠。 */
  name: string
  aliases?: readonly string[]
  description: string
  argumentHint?: string
  run(ctx: CommandContext, args: readonly string[]): void
}

export interface ParsedCommand {
  name: string
  args: string[]
}

/** 解析 `/name arg...`；不是斜杠命令时返回 undefined。 */
export function parseCommand(text: string): ParsedCommand | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return undefined
  const [head, ...rest] = trimmed.slice(1).split(/\s+/)
  if (!head) return undefined
  return { name: head.toLowerCase(), args: rest.filter(Boolean) }
}

/** 按名字或别名查找，容忍带前导斜杠与大小写。 */
export function findCommand(commands: readonly Command[], name: string): Command | undefined {
  const key = name.replace(/^\//, '').toLowerCase()
  return commands.find((command) => command.name === key || command.aliases?.includes(key))
}

/** `/help` 正文：命令名左对齐到同宽，后接描述。 */
export function formatHelp(commands: readonly Command[]): string[] {
  const labels = commands.map((command) => {
    const hint = command.argumentHint ? ` ${command.argumentHint}` : ''
    const alias = command.aliases?.length ? `（${command.aliases.map((name) => `/${name}`).join(' ')}）` : ''
    return `/${command.name}${hint}${alias}`
  })
  // 按显示列数对齐，不能按字符数：`（）` 与中文都是 2 列，padEnd 会算成 1
  const widths = labels.map((label) => visibleWidth(label))
  const width = Math.max(...widths)
  return commands.map(
    (command, index) => `  ${labels[index]!}${' '.repeat(width - widths[index]!)}  ${command.description}`,
  )
}

/** 投影成 Editor 补全菜单要的形状。 */
export function slashCommands(commands: readonly Command[]): SlashCommand[] {
  return commands.map((command) => ({
    name: command.name,
    description: command.description,
    ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
  }))
}

/** 内置命令。数组顺序即 `/help` 与补全菜单的顺序。 */
export function createCommands(): Command[] {
  const commands: Command[] = [
    {
      name: 'help',
      argumentHint: '[命令]',
      description: '列出全部命令；带命令名时只看这一条',
      run(ctx, args) {
        const target = args[0]
        if (target) {
          const command = findCommand(commands, target)
          ctx.print(command ? `/${command.name} — ${command.description}` : `未知命令 ${target}`)
          return
        }
        for (const line of formatHelp(commands)) ctx.print(line)
        ctx.print('  都是直接输入；Esc 清空输入，Ctrl+C 中断当前轮、连按两次退出')
      },
    },
    {
      name: 'exit',
      aliases: ['quit'],
      description: '退出（先落盘会话）',
      run(ctx) {
        ctx.exit()
      },
    },
    {
      name: 'clear',
      description: '清屏并复位统计（不改动会话历史）',
      run(ctx) {
        ctx.clear()
      },
    },
    {
      name: 'expand',
      argumentHint: '[序号]',
      description: '展开/收起工具详情，1 = 最近一条',
      run(ctx, args) {
        const raw = args[0]
        const index = raw === undefined ? 1 : Number(raw)
        if (!Number.isInteger(index) || index < 1) {
          ctx.print('用法：/expand [序号]，1 表示最近一条')
          return
        }
        if (!ctx.expand(index)) ctx.print('没有可展开的工具详情（工具尚未返回结果）')
      },
    },
    {
      name: 'session',
      argumentHint: '[会话名]',
      description: '无参数显示当前会话；带会话名则切换并回放历史',
      run(ctx, args) {
        const id = args[0]
        if (!id) {
          const { name, events } = ctx.session()
          ctx.print(`会话 ${name} · ${events} 条事件`)
          return
        }
        if (!ctx.switchSession(id)) ctx.print(`会话 ${id} 不存在（/sessions 查看全部）`)
      },
    },
    {
      name: 'sessions',
      description: '列出全部会话（▶ = 当前）',
      run(ctx) {
        const current = ctx.session().name
        const list = ctx.listSessions()
        if (!list.length) {
          ctx.print('还没有任何会话')
          return
        }
        for (const s of list) {
          const mark = s.name === current ? '▶ ' : '  '
          ctx.print(`${mark}${s.name}  ·  ${s.events} 条事件  ·  ${s.last}`)
        }
      },
    },
    {
      name: 'new',
      description: '结束当前对话，开一个全新会话（上下文归零）',
      run(ctx) {
        if (ctx.busy()) {
          ctx.print('⚠ 当前有任务在跑，先 Ctrl+C 中断再 /new')
          return
        }
        const { name } = ctx.newSession()
        ctx.print(`已开新会话 ${name}（上下文归零；旧会话用 /sessions 查看，/session <名字> 切回）`)
      },
    },
    {
      name: 'model',
      description: '显示当前模型',
      run(ctx) {
        ctx.print(`模型 ${ctx.model}`)
      },
    },
    {
      name: 'tools',
      description: '列出已注册的工具',
      run(ctx) {
        const names = ctx.tools()
        ctx.print(names.length ? `工具 ${names.length} 个：${names.join(' · ')}` : '没有已注册的工具')
      },
    },
    {
      name: 'theme',
      description: '显示当前配色方案',
      run(ctx) {
        ctx.print(`主题 ${ctx.scheme}（自动跟随终端背景；启动前设 DSH_THEME=dark|light 可强制）`)
      },
    },
  ]
  return commands
}
