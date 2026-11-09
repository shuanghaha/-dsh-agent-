import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import test from 'node:test'
import {
  createAdapter,
  depsOf,
  lastRelease,
  licenseOf,
  normalize,
  packagePath,
  repoUrlOf,
  toRecord,
} from '../src/crawl/crawl-deps-npm/index.ts'

const FIXTURE = {
  name: 'Express',
  'dist-tags': { latest: '5.1.0' },
  versions: {
    '4.21.2': {
      license: 'MIT',
      dependencies: { accepts: '~1.3.8' },
    },
    '5.1.0': {
      license: 'MIT',
      dependencies: { qs: '^6.16.0', depd: '^2.0.0', etag: '^1.8.1', once: '^1.4.0', send: '^1.1.0' },
      repository: { url: 'git+https://github.com/expressjs/express.git' },
    },
  },
  time: {
    created: '2010-12-29T19:38:25.450Z',
    modified: '2026-10-09T12:56:55.078Z',
    '4.21.2': '2026-08-01T00:00:00.000Z',
    '5.1.0': '2026-09-15T00:00:00.000Z',
  },
  maintainers: [
    { name: 'wesleytodd', email: 'wes@example.com' },
    { name: 'jonchurch', email: 'npm@example.com' },
    { name: 'sheplu', email: 'jb@example.com' },
  ],
}

test('normalize / packagePath 处理 scoped 包名', () => {
  assert.equal(normalize(' Express '), 'express')
  assert.equal(packagePath('@types/node'), '%40types%2Fnode')
  assert.equal(packagePath('express'), 'express')
})

test('lastRelease 排除 created / modified', () => {
  assert.equal(lastRelease(FIXTURE), '2026-09-15T00:00:00.000Z')
  assert.equal(lastRelease({ time: { created: '2020-01-01T00:00:00.000Z' } }), undefined)
})

test('licenseOf 从最新版本取，兼容字符串与对象形式', () => {
  assert.equal(licenseOf(FIXTURE), 'MIT')
  assert.equal(licenseOf({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { license: { type: 'Apache-2.0' } } } }), 'Apache-2.0')
  assert.equal(licenseOf({ license: 'BSD-3-Clause' }), 'BSD-3-Clause')
  assert.equal(licenseOf({}), null)
})

test('depsOf 只取 dependencies 的键', () => {
  assert.deepEqual(depsOf(FIXTURE), ['qs', 'depd', 'etag', 'once', 'send'])
  assert.deepEqual(depsOf({}), [])
})

test('repoUrlOf 从多种 repository 形式提取 GitHub 地址', () => {
  assert.equal(repoUrlOf(FIXTURE), 'https://github.com/expressjs/express')
  assert.equal(
    repoUrlOf({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { repository: 'github:owner/repo' } } }),
    undefined,
  )
  assert.equal(
    repoUrlOf({ repository: { url: 'https://github.com/a/b.git' } }),
    'https://github.com/a/b',
  )
})

test('toRecord 产出与 PyPI 对齐的字段', () => {
  const record = toRecord(FIXTURE as never, 'https://registry.npmjs.org/express')
  assert.equal(record.package, 'express')
  assert.equal(record.version, '5.1.0')
  assert.equal(record.license, 'MIT')
  assert.equal(record.maintainers, 3)
  assert.equal(record.lastRelease, '2026-09-15T00:00:00.000Z')
  assert.deepEqual(record.deps, ['qs', 'depd', 'etag', 'once', 'send'])
  assert.equal(record.repoUrl, 'https://github.com/expressjs/express')
})

test('createAdapter 通过 HTTP 拉取并展开子节点', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/express') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(FIXTURE))
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  const endpoint = await listen(server)
  try {
    const adapter = createAdapter({ endpoint, timeoutMs: 5000 })
    assert.equal(adapter.name, 'npm')
    assert.equal(adapter.primary, true)
    assert.equal(adapter.key({ label: 'Express' }), 'express')

    const outcome = await adapter.expand({ label: 'express' }, {})
    assert.equal(outcome.record.package, 'express')
    assert.equal(outcome.children.length, 5)
    assert.deepEqual(outcome.children.map((child) => child.label), ['qs', 'depd', 'etag', 'once', 'send'])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('createAdapter 对 404 抛错', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(404)
    res.end('not found')
  })
  const endpoint = await listen(server)
  try {
    const adapter = createAdapter({ endpoint, timeoutMs: 5000 })
    await assert.rejects(() => adapter.expand({ label: 'missing' }, {}), /HTTP 404/)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      assert.ok(address && typeof address === 'object')
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}
