/**
 * dsh doctor —— 交互式环境诊断。
 *
 * 检查：Node 版本、API keys、四数据源连通性、.local 目录可写、插件域装载。
 * 失败/警告项提供交互式修复指引（回车逐条查看，q 跳过）。
 *
 * @module dsh-mini/doctor
 */

import { createInterface } from 'node:readline/promises'
import { mkdir, writeFile } from 'node:fs/promises'

export interface CheckResult {
  name: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
  fix?: string
}

const ICON: Record<CheckResult['status'], string> = { ok: '[ ok ]', warn: '[warn]', fail: '[FAIL]' }
const COLOR: Record<CheckResult['status'], string> = {
  ok: '\x1b[32m',
  warn: '\x1b[33m',
  fail: '\x1b[31m',
}
const RESET = '\x1b[0m'

function render(result: CheckResult): string {
  const color = COLOR[result.status]
  return `${color}${ICON[result.status]}${RESET} ${result.name.padEnd(22)} ${result.detail}`
}

function nodeAtLeast(major: number, minor: number): boolean {
  const [m, n] = process.versions.node.split('.').map(Number)
  return m! > major || (m === major && n! >= minor)
}

async function reachable(url: string, ms = 3000): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(ms) })
    return res.status < 500
  } catch {
    return false
  }
}

interface DoctorContext {
  agents?: unknown
  sessions?: unknown
  llm?: unknown
  fs?: unknown
  web?: unknown
  crawl?: unknown
}

/** 执行全部检查并输出；返回退出码（有 fail → 1）。 */
export async function runDoctor(ctx: unknown): Promise<number> {
  const results: CheckResult[] = []

  // 1) Node 版本（pi-tui 要求 ≥22.19）
  const nodeOk = nodeAtLeast(22, 19)
  results.push({
    name: 'node',
    status: nodeOk ? 'ok' : 'fail',
    detail: `v${process.versions.node}${nodeOk ? '' : '（pi-tui 需要 ≥22.19）'}`,
    ...(nodeOk ? {} : { fix: '升级 .local/bin/node：下载 nodejs.org v22.19+ 二进制替换（或用 npmmirror 镜像）' }),
  })

  // 2) API keys
  const deepseek = Boolean(process.env.DEEPSEEK_API_KEY)
  results.push({
    name: 'DEEPSEEK_API_KEY',
    status: deepseek ? 'ok' : 'fail',
    detail: deepseek ? '已配置' : '缺失',
    ...(deepseek ? {} : { fix: '写入 .env：DEEPSEEK_API_KEY=sk-...（模型、搜索、抓取都依赖它）' }),
  })
  const github = Boolean(process.env.GITHUB_TOKEN)
  results.push({
    name: 'GITHUB_TOKEN',
    status: github ? 'ok' : 'warn',
    detail: github ? '已配置（5000 req/h）' : '未配置（GitHub 未认证限流 60 req/h）',
    ...(github ? {} : { fix: '可选：github.com/settings/tokens 生成 fine-grained token（Public repos read-only），写进 .env' }),
  })
  const tavily = Boolean(process.env.TAVILY_API_KEY)
  results.push({
    name: 'TAVILY_API_KEY',
    status: tavily ? 'ok' : 'warn',
    detail: tavily ? '已配置（failover 备用通道）' : '未配置（搜索仅剩 DeepSeek 主通道）',
    ...(tavily ? {} : { fix: '可选：app.tavily.com 注册（GitHub 登录，免费 1000 次/月），写进 .env' }),
  })
  const serper = Boolean(process.env.SERPER_API_KEY)
  results.push({
    name: 'SERPER_API_KEY',
    status: serper ? 'ok' : 'warn',
    detail: serper ? '已配置（failover 备用通道）' : '未配置（Google 搜索通道不可用）',
    ...(serper ? {} : { fix: '可选：serper.dev 注册（免费 2500 次），写进 .env' }),
  })

  // 3) 四数据源 + 模型 API 连通性
  const targets: Array<[string, string]> = [
    ['network:PyPI', 'https://pypi.org'],
    ['network:npm', 'https://registry.npmjs.org'],
    ['network:GitHub API', 'https://api.github.com'],
    ['network:DeepSeek API', 'https://api.deepseek.com'],
  ]
  for (const [name, url] of targets) {
    const ok = await reachable(url)
    results.push({
      name,
      status: ok ? 'ok' : 'fail',
      detail: ok ? url : `${url} 不可达（超时/拒绝）`,
      ...(ok ? {} : { fix: '该源不可达时对应工具会失败；检查服务器网络出口。Wikipedia/IMDb 类站点不受此检查覆盖（由 DeepSeek 服务端代抓）' }),
    })
  }

  // 4) .local 目录可写
  try {
    await mkdir('.local/sessions', { recursive: true })
    await mkdir('.local/crawl-cache', { recursive: true })
    await mkdir('.local/crawl', { recursive: true })
    await writeFile('.local/sessions/.doctor-probe', 'probe')
    results.push({ name: 'local dirs', status: 'ok', detail: '.local/{sessions,crawl-cache,crawl} 可写' })
  } catch (error) {
    results.push({
      name: 'local dirs',
      status: 'fail',
      detail: `.local 目录不可写：${error instanceof Error ? error.message.slice(0, 60) : String(error)}`,
      fix: '检查磁盘空间与目录权限（root 下一般无问题）',
    })
  }

  // 5) 插件域装载（由调用方传入已 mount 的 ctx）
  const services = (ctx ?? {}) as DoctorContext
  const missing = (['agents', 'sessions', 'llm', 'fs', 'web', 'crawl'] as const).filter(
    (key) => !services[key],
  )
  results.push({
    name: 'plugin domains',
    status: missing.length ? 'fail' : 'ok',
    detail: missing.length ? `缺失：${missing.join(', ')}` : 'agents/sessions/llm/fs/web/crawl 全部就绪',
    ...(missing.length ? { fix: '检查 cordis.patch.yml 与 package.json exports 是否对齐（AGENTS.md 第 7 条）' } : {}),
  })

  // 输出
  let fails = 0
  let warns = 0
  for (const result of results) {
    if (result.status === 'fail') fails++
    if (result.status === 'warn') warns++
    console.log(render(result))
  }
  console.log(
    `\n${fails} fail · ${warns} warn · ${results.length - fails - warns} ok  （共 ${results.length} 项）`,
  )

  // 交互式修复指引
  const needsFix = results.filter((result) => result.fix && result.status !== 'ok')
  if (needsFix.length) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    console.log(`\n${needsFix.length} 项有修复指引——按回车逐条查看，输入 q 跳过：`)
    for (const result of needsFix) {
      const answer = await rl.question(`  ↳ ${result.name}（回车=查看，q=跳过）`)
      if (answer.trim().toLowerCase() === 'q') break
      console.log(`    → ${result.fix}`)
    }
    rl.close()
  }

  return fails > 0 ? 1 : 0
}
