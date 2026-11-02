import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer, type Server } from 'node:http'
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
    const { stdout } = await run(process.execPath, ['--import', 'tsx/esm', 'src/bin.ts', 'say hello'], {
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
