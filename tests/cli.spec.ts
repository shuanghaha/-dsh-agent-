import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('CLI 通过 loader 装配组合并流式输出模型回答', async () => {
  let requestBody: Record<string, unknown> | undefined
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        'data: {"choices":[{"delta":{"content":"hello from fake"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          'data: [DONE]\n\n',
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const childEnv = {
      ...process.env,
      DEEPSEEK_API_KEY: 'test-key',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${address.port}`,
      DEEPSEEK_MODEL: 'fake-model',
      TAVILY_API_KEY: '',
    }
    const { stdout } = await run(process.execPath, ['--import', 'tsx/esm', 'src/cli/bin.ts', 'say hello'], {
      cwd: root,
      env: childEnv,
      timeout: 20_000,
    })

    assert.equal(stdout.trim(), 'hello from fake')
    assert.equal(requestBody?.model, 'fake-model')
    const messages = requestBody?.messages as Array<{ role: string; content: string }>
    assert.equal(messages[0]?.role, 'system')
    assert.equal(messages[1]?.role, 'user')
    assert.equal(messages[1]?.content, 'say hello')
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
})

test('CLI --session 跨进程恢复历史', async () => {
  const requests: Array<Record<string, unknown>> = []
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        'data: {"choices":[{"delta":{"content":"hello from fake"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          'data: [DONE]\n\n',
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  const dir = await mkdtemp(join(tmpdir(), 'dsh-session-'))
  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const env = {
      ...process.env,
      DEEPSEEK_API_KEY: 'test-key',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${address.port}`,
      DEEPSEEK_MODEL: 'fake-model',
      TAVILY_API_KEY: '',
    }
    const cli = [
      '--import', 'tsx/esm', 'src/cli/bin.ts',
      '--session', 'resume-test',
      '--session-dir', dir,
    ]
    for (const prompt of ['first', 'second']) {
      const { stdout } = await run(process.execPath, [...cli, prompt], { cwd: root, env, timeout: 20_000 })
      assert.equal(stdout.trim(), 'hello from fake')
    }

    assert.deepEqual(
      await readFile(join(dir, 'resume-test.jsonl'), 'utf8').then((text) => text.trim().split('\n').length),
      4,
    )
    const messages = requests[1]?.messages as Array<{ role: string; content: string }>
    assert.equal(messages.length, 4)
    assert.equal(messages[1]?.content, 'first')
    assert.equal(messages[2]?.content, 'hello from fake')
    assert.equal(messages[3]?.content, 'second')
  } finally {
    await rm(dir, { recursive: true, force: true })
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
})

test('CLI -p 把后面的词当作 one-shot 提示词', async () => {
  let requestBody: Record<string, unknown> | undefined
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      requestBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          'data: [DONE]\n\n',
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const { stdout } = await run(
      process.execPath,
      ['--import', 'tsx/esm', 'src/cli/bin.ts', '-p', 'say hello'],
      {
        cwd: root,
        env: {
          ...process.env,
          DEEPSEEK_API_KEY: 'test-key',
          DEEPSEEK_BASE_URL: `http://127.0.0.1:${address.port}`,
          DEEPSEEK_MODEL: 'fake-model',
          TAVILY_API_KEY: '',
        },
        timeout: 20_000,
      },
    )

    assert.equal(stdout.trim(), 'pong')
    const messages = requestBody?.messages as Array<{ role: string; content: string }>
    assert.equal(messages[1]?.content, 'say hello')
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
})

test('--dump-config 打印解析后的组合，不启动运行时', async () => {
  const { stdout } = await run(process.execPath, ['--import', 'tsx/esm', 'src/cli/bin.ts', '--dump-config'], {
    cwd: root,
    timeout: 20_000,
  })
  assert.match(stdout, /组合来源 {2}standard（默认组合）/)
  assert.match(stdout, /插件 {6}23/)
  assert.match(stdout, /dsh-mini\/tool-web/)
  assert.match(stdout, /dsh-mini\/tool-crawl/)
})

test('--preset minimal 只装文件工具，未知预设给出可选列表', async () => {
  const { stdout } = await run(
    process.execPath,
    ['--import', 'tsx/esm', 'src/cli/bin.ts', '--preset', 'minimal', '--dump-config'],
    { cwd: root, timeout: 20_000 },
  )
  assert.match(stdout, /presets\/minimal\.yml/)
  assert.match(stdout, /插件 {6}10/)
  assert.match(stdout, /dsh-mini\/tool-fs/)
  assert.doesNotMatch(stdout, /dsh-mini\/tool-web/, '最小预设不该装 web 工具')
  assert.doesNotMatch(stdout, /dsh-mini\/tool-task/, '最小预设不该装子代理')

  await assert.rejects(
    () => run(process.execPath, ['--import', 'tsx/esm', 'src/cli/bin.ts', '--preset', 'nope', '--dump-config'], { cwd: root, timeout: 20_000 }),
    (error: Error) => {
      assert.match(error.message, /未知预设 "nope"/)
      assert.match(error.message, /standard, minimal/)
      return true
    },
  )
})

test('--json 输出 NDJSON 事件流：stdout 只有事件，没有给人读的正文', async () => {
  const server: Server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        'data: {"choices":[{"delta":{"content":"hello json"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":11,"completion_tokens":2,"prompt_cache_hit_tokens":5}}\n\n' +
          'data: [DONE]\n\n',
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const childEnv = {
      ...process.env,
      DEEPSEEK_API_KEY: 'test-key',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${address.port}`,
      DEEPSEEK_MODEL: 'fake-model',
      TAVILY_API_KEY: '',
    }
    const { stdout } = await run(
      process.execPath,
      ['--import', 'tsx/esm', 'src/cli/bin.ts', '--json', '-p', 'hi'],
      { cwd: root, env: childEnv, timeout: 20_000 },
    )

    type JsonEvent = { type: string; text?: string; reason?: string; contextTokens?: number }
    const events = stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as JsonEvent)

    assert.deepEqual(events.map((event) => event.type), ['turn-start', 'text-delta', 'turn-end'])
    assert.equal(events[1]!.text, 'hello json')
    assert.equal(events[2]!.reason, 'stop')
    assert.equal(events[2]!.contextTokens, 11, '上下文取最后一步 prompt_tokens')
    assert.ok(!stdout.startsWith('hello json'), '正文不应单独出现在事件之前')
  } finally {
    server.close()
  }
})

test('--json 没有 prompt 时拒绝启动（TUI 无法输出 NDJSON）', async () => {
  // 用 spawn 而不是 execFile：后者不关 stdin，CLI 会一直等管道输入直到超时
  const child = spawn(process.execPath, ['--import', 'tsx/esm', 'src/cli/bin.ts', '--json'], {
    cwd: root,
    env: { ...process.env, DEEPSEEK_API_KEY: 'test-key' },
  })
  const stderr: Buffer[] = []
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
  child.stdin.end()

  const code = await new Promise<number | null>((resolve) => child.on('close', resolve))

  assert.equal(code, 1, '应当以退出码 1 拒绝')
  assert.match(Buffer.concat(stderr).toString('utf8'), /--json needs a prompt/)
})

test('--preset 支持 extends + disable：继承默认组合并摘掉爬虫插件', async () => {
  const { stdout } = await run(
    process.execPath,
    ['--import', 'tsx/esm', 'src/cli/bin.ts', '--preset', 'no-crawl', '--dump-config'],
    { cwd: root, timeout: 20_000 },
  )
  assert.match(stdout, /standard（默认组合） → presets\/no-crawl\.yml/, '链式来源要显示出来')
  assert.match(stdout, /插件 {6}18/, '23 条基座减去 5 个爬虫插件')
  assert.doesNotMatch(stdout, /dsh-mini\/tool-crawl/)
  assert.doesNotMatch(stdout, /dsh-mini\/crawl-deps-/)
  assert.match(stdout, /dsh-mini\/tool-web/, '其余插件保持不变')
  assert.match(stdout, /dsh-mini\/tool-task/)
})

test('extends 指向不存在的预设时给出可选列表', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-preset-'))
  const file = join(dir, 'broken.yml')
  await writeFile(file, 'extends: no-such-preset\ndisable: []\n', 'utf8')
  try {
    await assert.rejects(
      () =>
        run(process.execPath, ['--import', 'tsx/esm', 'src/cli/bin.ts', '--preset', file, '--dump-config'], {
          cwd: root,
          timeout: 20_000,
        }),
      (error: Error & { stderr?: string }) => {
        assert.match(error.stderr ?? '', /未知预设 "no-such-preset"/)
        return true
      },
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
