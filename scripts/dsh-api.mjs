// Small dependency-free client for the local DSH Web API, used by the optional smoke test.
export class DshApi {
  constructor(baseUrl, token) {
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.token = token
    this.cookie = ''
    this.nextRpc = 1
  }

  async connect() {
    const response = await fetch(`${this.baseUrl}/?token=${encodeURIComponent(this.token)}`, { redirect: 'manual' })
    const setCookie = response.headers.get('set-cookie')
    if (!setCookie) throw new Error(`authentication failed: HTTP ${response.status}`)
    this.cookie = setCookie.split(';', 1)[0]
    return this
  }

  async call(method, args = {}) {
    const rpcId = String(this.nextRpc++)
    const response = await fetch(`${this.baseUrl}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: this.cookie },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }),
    })
    const text = await response.text()
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error(`${method}: HTTP ${response.status}, non-JSON response: ${text.slice(0, 300)}`)
    }
    if (!parsed.result?.ok) {
      throw new Error(`${method}: ${JSON.stringify(parsed.result?.error ?? parsed)}`)
    }
    return parsed.result.value
  }
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href) {
  const [baseUrl, token, method, rawArgs = '{}'] = process.argv.slice(2)
  const { readFile } = await import('node:fs/promises')
  const api = await new DshApi(baseUrl, token).connect()
  const text = rawArgs.startsWith('@') ? await readFile(rawArgs.slice(1), 'utf8') : rawArgs
  const result = await api.call(method, JSON.parse(text))
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}
