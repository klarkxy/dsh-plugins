import http from 'node:http'

const models = [
  { id: 'mock-gpt', object: 'model', created: 0, owned_by: 'mock' },
  { id: 'mock-reasoner', object: 'model', created: 0, owned_by: 'mock' },
  { id: 'mock-vision', object: 'model', created: 0, owned_by: 'mock' },
]

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(part => typeof part?.text === 'string' ? part.text : '').join('\n')
  return ''
}

function usage(promptTokens, completionTokens) {
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    prompt_tokens_details: { cached_tokens: Math.min(3, promptTokens) },
    completion_tokens_details: { reasoning_tokens: 2 },
  }
}

function sse(res, value) {
  res.write(`data: ${JSON.stringify(value)}\n\n`)
}

function imageCount(messages) {
  let count = 0
  for (const message of messages || []) if (Array.isArray(message.content)) count += message.content.filter(part => part?.type === 'image_url').length
  return count
}

function siteOf(req) {
  const key = String(req.headers.authorization || '')
  return key.includes('site-b') ? 'site-b' : 'site-a'
}

function replyText(reqBody, req) {
  const model = reqBody.model || 'mock-gpt'
  const images = imageCount(reqBody.messages)
  return `Hello from ${model} via ${siteOf(req)}${images ? `; saw ${images} image(s)` : ''}`
}

function streamChat(reqBody, res, req) {
  const model = reqBody.model || 'mock-gpt'
  const promptTokens = 18
  const wantsTool = Array.isArray(reqBody.tools) && reqBody.tools.length > 0
    && textOf([...reqBody.messages].reverse().find(message => message.role === 'user')?.content).includes('call tool')
  const completionText = wantsTool ? '' : replyText(reqBody, req)
  const completionTokens = wantsTool ? 7 : 9
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  const frame = { id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 0, model }
  const writeDelta = (delta, finishReason = null, extra = {}) => {
    sse(res, { ...frame, choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra })
  }
  writeDelta({ role: 'assistant' })
  if (model === 'mock-reasoner' && !wantsTool) {
    writeDelta({ reasoning_content: 'thinking ' })
    writeDelta({ reasoning_content: 'deeply' })
  }
  if (wantsTool) {
    const callId = 'call_mock_tool'
    const pieces = ['{"city":"Sha', 'nghai","unit":"c', 'elsius"}']
    writeDelta({ tool_calls: [{ index: 0, id: callId, type: 'function', function: { name: 'get_weather', arguments: '' } }] })
    for (const piece of pieces) writeDelta({ tool_calls: [{ index: 0, function: { arguments: piece } }] })
    writeDelta({}, 'tool_calls')
  } else {
    const pieces = model === 'mock-reasoner' ? ['Hello', ' from ', `mock-reasoner via ${siteOf(req)}`] : [completionText]
    for (const piece of pieces) writeDelta({ content: piece })
    writeDelta({}, 'stop')
  }
  sse(res, { ...frame, choices: [], usage: usage(promptTokens, completionTokens) })
  res.write('data: [DONE]\n\n')
  res.end()
}

function completeChat(reqBody, res, req) {
  const model = reqBody.model || 'mock-gpt'
  const content = replyText(reqBody, req)
  sendJson(res, 200, {
    id: 'chatcmpl-mock', object: 'chat.completion', created: 0, model,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: usage(18, 9),
  })
}

export function createMockUpstreamServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://mock')
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      sendJson(res, 200, { object: 'list', data: models })
      return
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      let raw = ''
      req.on('data', chunk => { raw += chunk })
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(raw || '{}') } catch {}
        if (body.stream) streamChat(body, res, req)
        else completeChat(body, res, req)
      })
      return
    }
    sendJson(res, 404, { error: { message: 'not found' } })
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8080)
  createMockUpstreamServer().listen(port, '0.0.0.0', () => console.log(`mock upstream listening on ${port}`))
}
