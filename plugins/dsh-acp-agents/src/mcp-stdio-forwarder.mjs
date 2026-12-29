/* MCP stdio-to-loopback-HTTP forwarder. Protocol output is stdout; diagnostics stay on stderr. */
const url = process.env.DSH_MCP_URL
const token = process.env.DSH_MCP_TOKEN
if (!url || !token) {
  console.error('DSH_MCP_URL and DSH_MCP_TOKEN are required')
  process.exit(2)
}

const headers = {
  authorization: `Bearer ${token}`,
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

function write(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

async function post(message) {
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(message) })
  if (message.id === undefined) return
  if (!response.ok) {
    write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: `MCP bridge HTTP ${response.status}` } })
    return
  }
  const text = await response.text()
  if (!text.trim()) return
  try { write(JSON.parse(text)) }
  catch (error) { write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } }) }
}

const notifications = new AbortController()
let retryTimer
let delay = 250

async function listenSse(reconnecting = false) {
  try {
    const response = await fetch(url, { method: 'GET', signal: notifications.signal, headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' } })
    if (!response.ok || !response.body) return
    if (reconnecting) write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let dataLines = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      delay = 250
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '')
        buffer = buffer.slice(index + 1)
        if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
        else if (line === '' && dataLines.length) {
          try { write(JSON.parse(dataLines.join('\n'))) } catch { /* ignore malformed notification */ }
          dataLines = []
        }
      }
    }
  } catch {
    // The POST path remains available while notifications reconnect.
  } finally {
    if (!notifications.signal.aborted) {
      retryTimer = setTimeout(() => void listenSse(true), delay)
      delay = Math.min(10000, delay * 2)
    }
  }
}

void listenSse()
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  input += chunk
  let index
  while ((index = input.indexOf('\n')) >= 0) {
    const line = input.slice(0, index).trim()
    input = input.slice(index + 1)
    if (!line) continue
    try {
      const message = JSON.parse(line)
      void post(message).catch(error => {
        if (message.id !== undefined) write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } })
      })
    } catch { /* ignore malformed client input */ }
  }
})
process.stdin.on('end', () => {
  clearTimeout(retryTimer)
  notifications.abort()
  process.exit(0)
})
