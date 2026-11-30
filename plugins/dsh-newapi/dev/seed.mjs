#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const username = process.env.NEWAPI_ADMIN_USER || 'dshdev'
const password = process.env.NEWAPI_ADMIN_PASSWORD || 'dshdev12345'
const defaultOut = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.scratch/newapi-dev/creds.json')
const outFile = resolve(process.env.NEWAPI_CREDS_OUT || defaultOut)
const scopes = ['api_key:read', 'api_key:reveal', 'api_key:write', 'profile:read']

const sitePlans = [
  {
    label: 'site-a', baseUrl: process.env.NEWAPI_BASE_URL_A || 'http://127.0.0.1:13300',
    groups: { default: 1, vip: 0.5 }, groupText: { default: 'Default group', vip: 'VIP half-price group' },
    models: ['mock-gpt', 'mock-reasoner'], ratios: { 'mock-gpt': 1, 'mock-reasoner': 2 }, channelKey: 'mock-key-site-a',
  },
  {
    label: 'site-b', baseUrl: process.env.NEWAPI_BASE_URL_B || 'http://127.0.0.1:13301',
    groups: { default: 1, cheap: 0.3 }, groupText: { default: 'Default group', cheap: 'Cheap group' },
    models: ['mock-gpt', 'mock-vision'], ratios: { 'mock-gpt': 1, 'mock-vision': 1 }, channelKey: 'mock-key-site-b',
  },
]

async function request(baseUrl, path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch {}
  return { status: res.status, json, text }
}
function ok(result, label) {
  if (!result.json?.success) throw new Error(`${label} failed: HTTP ${result.status} ${result.text.slice(0, 300)}`)
  return result.json.data
}
async function waitReady(baseUrl) {
  const deadline = Date.now() + 90_000
  let last = 'not started'
  while (Date.now() < deadline) {
    try {
      const res = await request(baseUrl, '/api/setup')
      if (res.json?.success) return res.json.data
      last = res.text.slice(0, 120)
    } catch (error) { last = error.message }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  throw new Error(`New API ${baseUrl} did not become ready: ${last}`)
}
async function login(baseUrl) {
  const result = await request(baseUrl, '/api/user/login', { method: 'POST', body: { username, password } })
  const data = ok(result, 'login')
  if (!data?.access_token) throw new Error(`login did not return access_token: ${JSON.stringify(data).slice(0, 300)}`)
  return data
}
async function createScopedPat(baseUrl, sessionToken) {
  const expiresAt = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
  const context = { scopes: [...scopes].sort(), expires_at: expiresAt }
  const verify = await request(baseUrl, '/api/verify', {
    method: 'POST', token: sessionToken,
    body: { method: 'password', scope: 'access_token.generate', context, password },
  })
  const proof = ok(verify, 'security verification')
  if (!proof?.proof_token) throw new Error('security verification did not return proof_token')
  const created = await request(baseUrl, '/api/user/access_tokens', {
    method: 'POST', token: sessionToken, headers: { 'x-security-proof': proof.proof_token },
    body: { name: 'dsh-local-dev', scopes, expires_at: expiresAt },
  })
  const data = ok(created, 'create access token')
  const token = data?.token
  if (!token || !token.startsWith('nap_')) throw new Error(`access token response did not contain a nap_ token: ${created.text.slice(0, 300)}`)
  return token
}
async function putOption(baseUrl, token, key, value) {
  const result = await request(baseUrl, '/api/option/', { method: 'PUT', token, body: { key, value } })
  if (!result.json?.success) throw new Error(`option ${key} failed: ${result.text.slice(0, 300)}`)
}
async function ensureChannel(baseUrl, token, plan) {
  const list = await request(baseUrl, '/api/channel/?page=1&page_size=100', { token })
  const data = list.json?.success ? list.json.data : null
  const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []
  const existing = items.find(row => row?.name === 'dsh-mock-upstream')
  if (existing) await request(baseUrl, `/api/channel/${existing.id}`, { method: 'DELETE', token })
  const channel = {
    type: 1, key: plan.channelKey, status: 1, name: 'dsh-mock-upstream', weight: 0,
    base_url: 'http://mock-upstream:8080', other: '', balance: 0, balance_updated_time: 0,
    models: plan.models.join(','), group: Object.keys(plan.groups).join(','), used_quota: 0,
    model_mapping: '', status_code_mapping: '', priority: 0, auto_ban: 0, other_info: '', test_model: plan.models[0],
  }
  const result = await request(baseUrl, '/api/channel/', { method: 'POST', token, body: { mode: 'single', channel } })
  if (!result.json?.success) throw new Error(`create channel failed: ${result.text.slice(0, 400)}`)
}
async function seedSite(plan) {
  const setup = await waitReady(plan.baseUrl)
  if (!setup.status) {
    const result = await request(plan.baseUrl, '/api/setup', {
      method: 'POST',
      body: { username, password, confirmPassword: password, SelfUseModeEnabled: true, DemoSiteEnabled: false },
    })
    if (!result.json?.success && !/initialized/i.test(result.json?.message || '')) throw new Error(`setup failed: ${result.text.slice(0, 400)}`)
  }
  const loginData = await login(plan.baseUrl)
  const sessionToken = loginData.access_token
  const pat = await createScopedPat(plan.baseUrl, sessionToken)
  const userId = String(loginData.user?.id ?? loginData.user?.Id ?? 1)
  await putOption(plan.baseUrl, sessionToken, 'GroupRatio', JSON.stringify(plan.groups))
  await putOption(plan.baseUrl, sessionToken, 'UserUsableGroups', JSON.stringify(plan.groupText))
  await putOption(plan.baseUrl, sessionToken, 'ModelRatio', JSON.stringify(plan.ratios))
  await putOption(plan.baseUrl, sessionToken, 'CompletionRatio', JSON.stringify(Object.fromEntries(plan.models.map(model => [model, 1]))))
  await putOption(plan.baseUrl, sessionToken, 'CacheRatio', JSON.stringify(Object.fromEntries(plan.models.map(model => [model, 0.5]))))
  await ensureChannel(plan.baseUrl, sessionToken, plan)
  return { baseUrl: plan.baseUrl, pat, userId, label: plan.label }
}

const sites = []
for (const plan of sitePlans) sites.push(await seedSite(plan))
await mkdir(dirname(outFile), { recursive: true })
await writeFile(outFile, `${JSON.stringify({ sites, note: 'local disposable New API development credentials' }, null, 2)}\n`, 'utf8')
console.log(`seeded ${sites.length} New API sites; credential written to ${outFile}; token prefixes ${sites.map(site => `${site.label}:${site.pat.slice(0, 6)}…`).join(' ')}`)
