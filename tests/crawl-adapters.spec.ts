import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import test from 'node:test'
import {
  canonical,
  createAdapter,
  findRepoUrl,
  lastRelease,
  maintainerCount,
  parseDeps,
  toRecord,
} from '../src/crawl/crawl-deps-pypi/index.ts'

const FIXTURE = {
  info: {
    name: 'Requests',
    version: '2.34.2',
    license: 'Apache-2.0',
    maintainer: null,
    maintainer_email: 'Ian <ian@example.com>, Nate <nate@example.com>',
    requires_dist: [
      'charset_normalizer<4,>=2',
      'idna<4,>=2.5',
      'urllib3<3,>=1.26',
      'certifi>=2023.5.7',
      'PySocks!=1.5.7,>=1.5.6; extra == "socks"',
      'chardet<8,>=3.0.2; extra == "use-chardet-on-py3"',
    ],
    project_urls: {
      Documentation: 'https://requests.readthedocs.io',
      Source: 'https://github.com/psf/requests',
    },
  },
  releases: {
    '2.34.1': [{ upload_time: '2026-05-13T19:20:22' }],
    '2.34.2': [{ upload_time: '2026-05-14T19:25:26' }, { upload_time: '2026-05-14T19:25:27' }],
  },
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      assert.ok(address && typeof address === 'object')
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

test('canonical 按 PyPI 规范规范化包名', () => {
  assert.equal(canonical('charset_normalizer'), 'charset-normalizer')
  assert.equal(canonical('  Zope.Interface '), 'zope-interface')
  assert.equal(canonical('a--b'), 'a-b')
})

test('parseDeps 过滤 extra 依赖并去掉版本约束', () => {
  const deps = parseDeps(FIXTURE.info.requires_dist)
  assert.deepEqual(deps, ['charset-normalizer', 'idna', 'urllib3', 'certifi'])
})

test('findRepoUrl 从 project_urls 提取 GitHub 地址', () => {
  assert.equal(findRepoUrl(FIXTURE.info.project_urls), 'https://github.com/psf/requests')
  assert.equal(findRepoUrl({ Source: 'https://gitlab.com/a/b' }), undefined)
  assert.equal(findRepoUrl(null), undefined)
})

test('findRepoUrl 把 blob 文件路径还原成仓库根，并优先 Source', () => {
  assert.equal(
    findRepoUrl({ Changelog: 'https://github.com/a/b/blob/main/CHANGELOG.md' }),
    'https://github.com/a/b',
  )
  assert.equal(
    findRepoUrl({ Changelog: 'https://github.com/a/wrong/blob/main/x.md', Source: 'https://github.com/a/right' }),
    'https://github.com/a/right',
  )
})

test('lastRelease 取所有版本中的最大上传时间', () => {
  assert.equal(lastRelease(FIXTURE.releases), '2026-05-14T19:25:27')
  assert.equal(lastRelease({}), undefined)
})

test('maintainerCount 在 maintainer 为 null 时数邮箱', () => {
  assert.equal(maintainerCount(FIXTURE.info), 2)
  assert.equal(maintainerCount({ maintainer: 'A, B, C' }), 3)
  assert.equal(maintainerCount({ maintainer: null, maintainer_email: '' }), 0)
})

test('maintainerCount 回退到 author_email（单人项目只填作者）', () => {
  assert.equal(
    maintainerCount({ maintainer: null, maintainer_email: null, author: 'Kim Davies', author_email: 'kim@example.com' }),
    1,
  )
  assert.equal(
    maintainerCount({ maintainer: null, maintainer_email: 'a@x.com, b@x.com', author_email: 'c@x.com' }),
    2,
  )
})

test('toRecord 产出 PRD 约定的字段', () => {
  const record = toRecord(FIXTURE as never, 'https://pypi.org/pypi/requests/json')
  assert.equal(record.package, 'requests')
  assert.equal(record.version, '2.34.2')
  assert.equal(record.license, 'Apache-2.0')
  assert.equal(record.maintainers, 2)
  assert.equal(record.lastRelease, '2026-05-14T19:25:27')
  assert.equal(record.repoUrl, 'https://github.com/psf/requests')
  assert.deepEqual(record.deps, ['charset-normalizer', 'idna', 'urllib3', 'certifi'])
  assert.match(String(record.fetchedAt), /^\d{4}-\d{2}-\d{2}T/)
})

test('createAdapter 通过 HTTP 拉取并展开子节点', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/pypi/requests/json') {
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
    assert.equal(adapter.name, 'pypi')
    assert.equal(adapter.primary, true)
    assert.equal(adapter.key({ label: 'Charset_Normalizer' }), 'charset-normalizer')

    const outcome = await adapter.expand({ label: 'Requests' }, {})
    assert.equal(outcome.extractedBy, 'adapter')
    assert.equal(outcome.record.package, 'requests')
    assert.deepEqual(
      outcome.children.map((child) => child.label),
      ['charset-normalizer', 'idna', 'urllib3', 'certifi'],
    )
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('createAdapter 对 404 抛错（由引擎记录为 error 节点）', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(404)
    res.end('not found')
  })
  const endpoint = await listen(server)
  try {
    const adapter = createAdapter({ endpoint, timeoutMs: 5000 })
    await assert.rejects(() => adapter.expand({ label: 'no-such-package' }, {}), /HTTP 404/)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

// ── GitHub 核验适配器 ─────────────────────────────────────────

test('parseRepo 从多种 GitHub URL 解析 owner/repo', async () => {
  const { parseRepo } = await import('../src/crawl/crawl-deps-github/index.ts')
  assert.deepEqual(parseRepo('https://github.com/psf/requests'), { owner: 'psf', repo: 'requests' })
  assert.deepEqual(parseRepo('https://github.com/psf/requests.git'), { owner: 'psf', repo: 'requests' })
  assert.deepEqual(parseRepo('https://github.com/a/b/issues/1'), { owner: 'a', repo: 'b' })
  assert.equal(parseRepo('https://gitlab.com/a/b'), null)
  assert.equal(parseRepo(''), null)
})

test('GitHub 适配器按 repoUrl 核验 license，无仓库时返回空记录', async () => {
  const { createAdapter } = await import('../src/crawl/crawl-deps-github/index.ts')
  const server = createServer((req, res) => {
    if (req.url === '/repos/psf/requests') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ license: { spdx_id: 'Apache-2.0' }, stargazers_count: 53000, pushed_at: '2026-11-01T00:00:00Z', archived: false }))
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  const endpoint = await listen(server)
  try {
    const adapter = createAdapter({ endpoint, tokenEnv: 'NO_SUCH_TOKEN_ENV', timeoutMs: 5000 })
    assert.equal(adapter.name, 'github')
    assert.equal(adapter.primary, undefined)

    const verified = await adapter.expand({ label: 'requests' }, {
      context: { repoUrl: 'https://github.com/psf/requests' },
    })
    assert.equal(verified.record.license, 'Apache-2.0')
    assert.equal(verified.record.stars, 53000)

    const skipped = await adapter.expand({ label: 'requests' }, { context: {} })
    assert.deepEqual(skipped.record, {})
    assert.deepEqual(skipped.children, [])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('summarize 统计核验与冲突数量', async () => {
  const { summarize, toJsonl } = await import('../src/crawl/tool-crawl/index.ts')
  const result = {
    records: [
      { package: 'a', verifiedBy: ['pypi', 'github'], conflicts: [] },
      { package: 'b', verifiedBy: ['pypi', 'github'], conflicts: ['license'] },
      { package: 'c', verifiedBy: ['pypi'], conflicts: [], error: 'HTTP 404' },
    ],
    truncated: false,
    visited: 3,
    failed: 1,
  }
  const text = summarize(result as never, 5)
  assert.match(text, /nodes: 3/)
  assert.match(text, /verifiedBy>=2: 2/)
  assert.match(text, /conflicts: 1/)
  assert.match(text, /- b: license/)
  assert.match(text, /! c: HTTP 404/)

  const lines = toJsonl(result.records).trim().split('\n')
  assert.equal(lines.length, 3)
  assert.equal(JSON.parse(lines[1]!).package, 'b')
})
