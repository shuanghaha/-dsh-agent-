import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import test from 'node:test'
import { createGzip } from 'node:zlib'
import { httpJson, pool } from '../src/util/http.ts'

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      assert.ok(address && typeof address === 'object')
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

test('httpJson 解析 200 的 JSON 响应', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ name: 'requests', stars: 42 }))
  })
  const base = await listen(server)
  try {
    const data = await httpJson<{ name: string; stars: number }>(`${base}/pypi/requests/json`)
    assert.deepEqual(data, { name: 'requests', stars: 42 })
  } finally {
    await close(server)
  }
})

test('httpJson 解压 gzip 响应', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
    const gzip = createGzip()
    gzip.pipe(res)
    gzip.end(JSON.stringify({ ok: true, payload: 'x'.repeat(500) }))
  })
  const base = await listen(server)
  try {
    const data = await httpJson<{ ok: boolean; payload: string }>(`${base}/gzip`)
    assert.equal(data.ok, true)
    assert.equal(data.payload.length, 500)
  } finally {
    await close(server)
  }
})

test('httpJson 对 404 抛错且不吞状态码', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(404)
    res.end('missing')
  })
  const base = await listen(server)
  try {
    await assert.rejects(() => httpJson(`${base}/missing`, { retries: 0 }), /HTTP 404/)
  } finally {
    await close(server)
  }
})

test('httpJson 对非 JSON 响应抛错', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<html>not json</html>')
  })
  const base = await listen(server)
  try {
    await assert.rejects(() => httpJson(`${base}/html`, { retries: 0 }), /invalid JSON/)
  } finally {
    await close(server)
  }
})

test('pool 保持结果顺序且并发不超过上限', async () => {
  let running = 0
  let peak = 0
  const items = [30, 10, 20, 5, 15]
  const results = await pool(items, 2, async (ms) => {
    running++
    peak = Math.max(peak, running)
    await new Promise((resolve) => setTimeout(resolve, ms))
    running--
    return ms * 2
  })
  assert.deepEqual(results, items.map((ms) => ms * 2))
  assert.ok(peak <= 2, `并发峰值 ${peak} 超过上限 2`)
})

test('pool 在任务抛错时中断', async () => {
  await assert.rejects(
    () =>
      pool([1, 2, 3], 2, async (n) => {
        if (n === 2) throw new Error('boom')
        return n
      }),
    /boom/,
  )
})

test('httpJson 跟随 301 重定向', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/old') {
      res.writeHead(301, { location: '/new' })
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ moved: true }))
  })
  const base = await listen(server)
  try {
    const data = await httpJson<{ moved: boolean }>(`${base}/old`)
    assert.equal(data.moved, true)
  } finally {
    await close(server)
  }
})

test('httpJson 在 maxRedirects=0 时拒绝跟随', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/old') {
      res.writeHead(301, { location: '/new' })
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{}')
  })
  const base = await listen(server)
  try {
    await assert.rejects(() => httpJson(`${base}/old`, { maxRedirects: 0, retries: 0 }), /HTTP 301/)
  } finally {
    await close(server)
  }
})
