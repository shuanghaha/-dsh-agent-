import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
