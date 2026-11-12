/**
 * Sub-agent tool: spawn a fresh agent for one self-contained subtask.
 *
 * 隔离来自 session 的天然独立性（新 AgentHandle = 新事件日志）；防递归来自
 * `depth` 守卫（主代理 depth 0 派发的工具 depth=1，其子代理的工具 depth=2 → 拒绝）。
 *
 * @module dsh-mini/tool-task
 */

import type { Context } from 'cordis'
import z from 'schemastery'
import type { ToolDefinition } from '../tools/index.ts'

export const name = 'tool-task'

export const inject = ['tools', 'agents', 'sessions']

export interface Config {
  /** 允许的子代理嵌套深度，默认 1（只许一层）。 */
  maxDepth?: number
}

export const Config = z.object({
  maxDepth: z.number().default(1),
})

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createTool(ctx: Context, maxDepth: number): ToolDefinition {
  return {
    name: 'task',
    description:
      'Spawn a sub-agent to complete one self-contained subtask and return its final answer. ' +
      'Use for independent work that benefits from a clean context — e.g. crawling several packages ' +
      'in parallel, researching a topic, or producing a document. The sub-agent has access to all ' +
      'tools but cannot spawn further sub-agents.',
    parameters: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          minLength: 1,
          description:
            'Self-contained instructions for the sub-agent. It cannot see this conversation, ' +
            'so include everything it needs.',
        },
      },
      required: ['task'],
      additionalProperties: false,
    },
    async execute(args, context) {
      const depth = context?.depth ?? 0
      if (depth > maxDepth) {
        return { content: 'nested sub-agents are not allowed (depth limit reached)', isError: true }
      }
      const taskText = typeof args.task === 'string' ? args.task : ''
      if (!taskText.trim()) {
        return { content: 'task must be a non-empty string', isError: true }
      }

      const child = ctx.agents.create()
      try {
        for await (const _event of ctx.agents.run(child, taskText, {
          depth,
          ...(context?.signal ? { signal: context.signal } : {}),
        })) {
          // 驱动子代理跑完；事件不透传给主代理（摘要才是契约）
        }
        const messages = ctx.sessions.messages(child.session)
        const last = [...messages].reverse().find((m) => m.role === 'assistant')
        return { content: last?.content ?? '(sub-agent produced no text output)' }
      } catch (error) {
        return { content: `sub-agent failed: ${errorMessage(error)}`, isError: true }
      }
    },
  }
}

export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => ctx.tools.register(createTool(ctx, config.maxDepth ?? 1)))
}
