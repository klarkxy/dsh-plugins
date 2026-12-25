// Stable shell for an inline sandboxed HTML card. One opaque document stays
// mounted while the author HTML arrives: each prefix is parsed detached and
// patched into the live container with a DOM diff (vendored morphdom) instead
// of replacing the document, so there is no white flash and scroll, focus and
// input state survive. Author <script> elements and inline `on*` handlers are
// held inert while the body streams, so nothing executes prematurely and script
// source never renders as text; scripts run once in document order after the
// final body arrives, followed by activating inline event attributes. Every
// pass strips `javascript:` URLs, `srcdoc`, refresh `<meta>` tags, and embedded
// frame/plugin elements so the card cannot navigate away. Nothing here reads a
// workspace file.
import { INLINE_SELF_CONTAINED_CSP } from './bootstrap.ts'
import { CANVAS_HTML_EVENT, CANVAS_HTML_PING_EVENT, CANVAS_HTML_READY_EVENT, createCaptureScript } from './capture.ts'
import { SANDBOX_DESIGN_SYSTEM_CSS, SANDBOX_DESIGN_SYSTEM_STYLE_ID, SANDBOX_SANS_FONT_STACK } from './design-system.ts'
import { MORPHDOM_SOURCE } from './vendor-morphdom.ts'

/** Element id of the live container the author HTML is morphed into. */
export const INLINE_HTML_ROOT_ID = 'dvui-inline-html-root'
/** Clamped range for optional initial height hints (`<meta name="dv-height">` or fence `height=`). */
export const INLINE_HTML_MIN_HEIGHT_HINT = 80
export const INLINE_HTML_MAX_HEIGHT_HINT = 1200

/** Clamp a positive finite height hint to `80..1200` px; invalid values return undefined. */
export function clampInitialHeightHint(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return Math.round(Math.min(INLINE_HTML_MAX_HEIGHT_HINT, Math.max(INLINE_HTML_MIN_HEIGHT_HINT, value)))
}

/** Parse an optional `height=360` (or `height=360px`) hint from a fence info/meta string. */
export function parseFenceHeightHint(info: string | undefined): number | undefined {
  if (typeof info !== 'string' || info.trim() === '') return undefined
  const match = /(?:^|[\s,])height\s*=\s*(\d+(?:\.\d+)?)(?:px)?(?=$|[\s,])/iu.exec(info)
  if (!match) return undefined
  return clampInitialHeightHint(Number(match[1]))
}

/** Parse an optional `<meta name="dv-height" content="360">` hint from author HTML. */
export function parseMetaHeightHint(html: string): number | undefined {
  if (!html || !/dv-height/iu.test(html)) return undefined
  const stripped = html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/giu, '')
  const metaPattern = /<meta\b([^>]*)>/giu
  let match: RegExpExecArray | null
  while ((match = metaPattern.exec(stripped)) !== null) {
    const attrs = match[1] ?? ''
    if (!/(?:^|\s)name\s*=\s*(?:"dv-height"|'dv-height'|dv-height(?=\s|\/|$))/iu.test(attrs)) continue
    const contentMatch = /(?:^|\s)content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`\/]+))/iu.exec(attrs)
    const raw = (contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '').trim()
    const numMatch = /^(\d+(?:\.\d+)?)(?:px)?$/iu.exec(raw)
    if (!numMatch) continue
    const clamped = clampInitialHeightHint(Number(numMatch[1]))
    if (clamped !== undefined) return clamped
  }
  return undefined
}

const SNAPSHOT_URL_ATTRS = new Set([
  'href', 'src', 'srcset', 'action', 'formaction', 'data', 'poster',
  'background', 'cite', 'longdesc', 'ping', 'xlink:href',
])
const SNAPSHOT_BLOCKED_TAGS = new Set([
  'IFRAME', 'OBJECT', 'EMBED', 'APPLET', 'BASE', 'FRAME', 'FRAMESET',
])
const SNAPSHOT_SMIL_TAGS = new Set([
  'SET', 'ANIMATE', 'ANIMATEMOTION', 'ANIMATETRANSFORM',
])
const SNAPSHOT_INTERNAL_ATTRS = new Set([
  'data-dvui-handlers', 'data-dvui-held', 'data-dvui-type',
  'data-dvui-src', 'data-dvui-srcset', 'data-dvui-href', 'data-dvui-fouc-hold', 'data-dvui-rendered',
])

function isSnapshotScriptUrl(name: string, value: string): boolean {
  if (!SNAPSHOT_URL_ATTRS.has(name)) return false
  return /^javascript:/iu.test(value.replace(/[\u0000-\u0020]+/gu, ''))
}

function isSnapshotUnsafeSmil(el: Element): boolean {
  const attrName = (el.getAttribute('attributeName') ?? '').trim().toLowerCase()
  if (attrName === 'href' || attrName === 'xlink:href' || attrName.startsWith('on')) return true
  for (const key of ['to', 'from', 'values', 'by']) {
    const value = el.getAttribute(key)
    if (value && /(?:javascript|data):/iu.test(value.replace(/[\u0000-\u0020]+/gu, ''))) return true
  }
  return false
}

function sanitizeThemeDeclarations(raw: string | undefined): string {
  if (!raw) return ''
  return raw.replace(/[<>{}\\]/gu, '').trim()
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/"/gu, '&quot;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
}

function extractHtmlTitle(html: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html)
  return (match?.[1] ?? '').trim()
}

/** Suggest a safe `.html` filename from an optional `<title>` in the author HTML. */
export function standaloneHtmlFilename(html: string): string {
  const raw = extractHtmlTitle(html)
  const slug = raw
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .trim()
    .replace(/\s+/gu, '-')
    .slice(0, 64)
  return slug !== '' ? `${slug}.html` : 'deep-view-card.html'
}

function buildScrubbedStandaloneInnerDocument(html: string, safeTheme: string): string {
  // Keep `html` first so `ui-scope.spec.mjs` recognizes this string as an in-document sheet rather than host DOM CSS.
  const baseCss = 'html{font-family:' + SANDBOX_SANS_FONT_STACK + ';font-size:14px;line-height:1.5;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);-webkit-text-size-adjust:100%}'
    + 'html :where(*,*::before,*::after){box-sizing:border-box}'
    + 'body{margin:0;padding:16px}'
  const Parser = typeof DOMParser === 'function'
    ? DOMParser
    : (typeof window !== 'undefined' && typeof window.DOMParser === 'function' ? window.DOMParser : undefined)
  if (!Parser) {
    const themeBlock = safeTheme !== '' ? '<style id="dvui-theme-bridge">html{' + safeTheme + '}</style>' : ''
    const fallbackScrubbed = html
      .replace(/<(iframe|object|applet|frameset)\b[\s\S]*?<\/\1\s*>/giu, '')
      .replace(/<(?:iframe|object|embed|applet|base|frame|frameset)\b[^>]*>/giu, '')
      .replace(/<\/(?:iframe|object|embed|applet|base|frame|frameset)\s*>/giu, '')
      .replace(/<meta\b[^>]*http-equiv\s*=\s*(?:"refresh"|'refresh'|refresh(?=\s|\/|>))[^>]*>/giu, '')
      .replace(/\b(?:href|src|srcset|action|formaction|data|poster|background|cite|longdesc|ping|xlink:href)\s*=\s*(?:"[\s\u0000-\u0020]*javascript:[^"]*"|'[\s\u0000-\u0020]*javascript:[^']*'|javascript:[^\s>]+)/giu, '')
      .replace(/\bsrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, '')
    return [
      '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
      INLINE_SELF_CONTAINED_CSP,
      themeBlock,
      '<style id="dvui-sizing-bridge">', baseCss, '</style>',
      '<style id="', SANDBOX_DESIGN_SYSTEM_STYLE_ID, '">', SANDBOX_DESIGN_SYSTEM_CSS, '</style>',
      '</head><body>', fallbackScrubbed, '</body></html>',
    ].join('')
  }
  const doc = new Parser().parseFromString(html, 'text/html')
  for (const el of [...doc.querySelectorAll('*')]) {
    const tag = el.nodeName.toUpperCase()
    if (SNAPSHOT_BLOCKED_TAGS.has(tag)) { el.remove(); continue }
    if (SNAPSHOT_SMIL_TAGS.has(tag) && isSnapshotUnsafeSmil(el)) { el.remove(); continue }
    if (tag === 'META' && /^\s*refresh\s*$/iu.test(el.getAttribute('http-equiv') ?? '')) { el.remove(); continue }
    const id = el.getAttribute('id')
    if (id === 'dvui-theme-bridge' || id === 'dvui-sizing-bridge' || id === SANDBOX_DESIGN_SYSTEM_STYLE_ID) {
      el.remove()
      continue
    }
    for (const attr of [...el.attributes]) {
      const lower = attr.name.toLowerCase()
      if (SNAPSHOT_INTERNAL_ATTRS.has(lower) || lower === 'srcdoc' || isSnapshotScriptUrl(lower, attr.value)) {
        el.removeAttribute(attr.name)
      }
    }
  }
  const head = doc.head ?? doc.documentElement.insertBefore(doc.createElement('head'), doc.documentElement.firstChild)
  const injected: Element[] = []
  if (!head.querySelector('meta[charset]')) {
    const metaCharset = doc.createElement('meta')
    metaCharset.setAttribute('charset', 'utf-8')
    injected.push(metaCharset)
  }
  if (!head.querySelector('meta[name="viewport" i]')) {
    const metaViewport = doc.createElement('meta')
    metaViewport.setAttribute('name', 'viewport')
    metaViewport.setAttribute('content', 'width=device-width, initial-scale=1')
    injected.push(metaViewport)
  }
  const cspContent = /content="([^"]*)"/u.exec(INLINE_SELF_CONTAINED_CSP)?.[1]
  if (cspContent) {
    const metaCsp = doc.createElement('meta')
    metaCsp.setAttribute('http-equiv', 'Content-Security-Policy')
    metaCsp.setAttribute('content', cspContent)
    injected.push(metaCsp)
  }
  if (safeTheme !== '') {
    const themeStyle = doc.createElement('style')
    themeStyle.id = 'dvui-theme-bridge'
    themeStyle.textContent = 'html{' + safeTheme + '}'
    injected.push(themeStyle)
  }
  const sizingStyle = doc.createElement('style')
  sizingStyle.id = 'dvui-sizing-bridge'
  sizingStyle.textContent = baseCss
  injected.push(sizingStyle)
  const designStyle = doc.createElement('style')
  designStyle.id = SANDBOX_DESIGN_SYSTEM_STYLE_ID
  designStyle.textContent = SANDBOX_DESIGN_SYSTEM_CSS
  injected.push(designStyle)
  const firstChild = head.firstChild
  for (const node of injected) head.insertBefore(node, firstChild)
  return `<!doctype html>\n${doc.documentElement.outerHTML}`
}

/**
 * Build a standalone offline `.html` snapshot for download wrapped in a
 * full-viewport `<iframe sandbox="allow-scripts" srcdoc="...">` shell so
 * locally opened files stay interactive offline while remaining isolated from
 * `file://` origin, popups, and top-level navigation. Contains the bridged
 * `--dsw-*` theme declarations, the `.dvui-root` preset design system, offline
 * CSP, and scrubbed author HTML — with zero host nonces or `dv` runtime scripts.
 */
export function createStandaloneHtmlSnapshot(html: string, themeDeclarations?: string): string {
  const safeTheme = sanitizeThemeDeclarations(themeDeclarations)
  const innerDocument = buildScrubbedStandaloneInnerDocument(html, safeTheme)
  const title = extractHtmlTitle(html) || 'Deep View Card'
  const themeStyle = safeTheme !== '' ? '<style id="dvui-theme-bridge">html{' + safeTheme + '}</style>' : ''
  // Keep `html` first so `ui-scope.spec.mjs` recognizes this string as an exported standalone sheet.
  const shellCss = 'html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:var(--dsw-alias-bg-base)}'
    + 'iframe{display:block;width:100%;height:100%;border:0}'
  return [
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>', escapeHtmlText(title), '</title>',
    themeStyle,
    '<style>', shellCss, '</style>',
    '</head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="',
    escapeHtmlAttr(title),
    '" srcdoc="',
    escapeHtmlAttr(innerDocument),
    '"></iframe></body></html>',
  ].join('')
}

export type StreamDocumentOptions = {
  readonly nonce: string
  /** Distinct host→sandbox token so host messages never expose the sandbox→host nonce. */
  readonly hostNonce?: string
  readonly themeDeclarations?: string
}

/**
 * Build the outer iframe document for a streaming inline card.
 * @param options - per-load nonces and initial bridged theme tokens.
 * @returns the complete shell document; the author HTML arrives later through `dvui-canvas-html` messages.
 */
export function createStreamingHtmlDocument(options: StreamDocumentOptions): string {
  const hostNonce = options.hostNonce ?? options.nonce
  const capture = createCaptureScript(options.nonce, {
    sizing: 'content',
    hostNonce,
    ...(options.themeDeclarations !== undefined ? { themeDeclarations: options.themeDeclarations } : {}),
  })
  return [
    '<!doctype html><meta charset="utf-8">',
    INLINE_SELF_CONTAINED_CSP,
    '<script>', MORPHDOM_SOURCE, '</script>',
    capture,
    '<body><div id="', INLINE_HTML_ROOT_ID, '"></div><script>',
    streamRuntime(options.nonce, hostNonce),
    '</script>',
  ].join('')
}

/**
 * The in-sandbox stream runtime. String lines keep `{name:` patterns out of
 * template literals (stylesheet scope guard) — the assembled text is HTML/JS
 * inside the sandboxed iframe.
 */
function streamRuntime(nonce: string, hostNonce: string): string {
  return [
    '(function(nonce,hostNonce,rootId,htmlEvent,readyEvent,pingEvent){',
    'var root=document.getElementById(rootId);',
    'if(!root)return;',
    'var touched=[];',
    'function isControl(el){return !!el&&(el.nodeName==="INPUT"||el.nodeName==="TEXTAREA"||el.nodeName==="SELECT");}',
    'function mark(ev){var t=ev&&ev.target;if(isControl(t)&&touched.indexOf(t)===-1)touched.push(t);}',
    "root.addEventListener('input',mark,true);",
    "root.addEventListener('change',mark,true);",
    "root.addEventListener('click',function(ev){",
    'var t=ev&&ev.target;',
    'while(t&&t!==root){',
    'var tag=t.nodeName&&t.nodeName.toUpperCase();',
    'if(tag==="A"||tag==="AREA"){',
    'var href=(t.getAttribute("href")||t.getAttribute("xlink:href")||"").trim();',
    'if(href&&href.charAt(0)!=="#"){if(ev.preventDefault)ev.preventDefault();return;}',
    'return;',
    '}',
    't=t.parentNode;',
    '}',
    '},true);',
    'var URL_ATTRS=["href","src","srcset","action","formaction","data","poster","background","cite","longdesc","ping","xlink:href"];',
    'var BLOCKED_TAGS=["IFRAME","OBJECT","EMBED","APPLET","BASE","FRAME","FRAMESET"];',
    'var SMIL_TAGS=["SET","ANIMATE","ANIMATEMOTION","ANIMATETRANSFORM"];',
    'function isScriptUrl(name,value){',
    'if(URL_ATTRS.indexOf(name)===-1)return false;',
    'return /^javascript:/i.test(String(value).replace(/[\\u0000-\\u0020]+/g,""));',
    '}',
    'function isUnsafeSmil(el){',
    'var attrName=String(el.getAttribute("attributeName")||"").trim().toLowerCase();',
    'if(attrName==="href"||attrName==="xlink:href"||attrName.indexOf("on")===0)return true;',
    'var vals=["to","from","values","by"];',
    'for(var k=0;k<vals.length;k++){',
    'var v=el.getAttribute(vals[k]);',
    'if(v&&/(?:javascript|data):/i.test(String(v).replace(/[\\u0000-\\u0020]+/g,"")))return true;',
    '}',
    'return false;',
    '}',
    'function extractBodyShell(html){',
    'if(!/<body\\b/i.test(html)||typeof DOMParser!=="function")return{cls:"",style:""};',
    'try{',
    'var doc=new DOMParser().parseFromString(html,"text/html");',
    'var b=doc&&doc.body;',
    'return{cls:(b&&b.getAttribute("class"))||"",style:(b&&b.getAttribute("style"))||""};',
    '}catch(e){return{cls:"",style:""};}',
    '}',
    'function syncRootShell(shell){',
    'if(shell.cls)root.setAttribute("class",shell.cls);else root.removeAttribute("class");',
    'if(shell.style)root.setAttribute("style",shell.style);else root.removeAttribute("style");',
    '}',
    'function scrub(node,final){',
    'var all=node.querySelectorAll("*");',
    'for(var i=0;i<all.length;i++){',
    'var el=all[i];',
    'var tag=String(el.nodeName||"").toUpperCase();',
    'if(BLOCKED_TAGS.indexOf(tag)!==-1){if(el.parentNode)el.parentNode.removeChild(el);continue;}',
    'if(SMIL_TAGS.indexOf(tag)!==-1&&isUnsafeSmil(el)){if(el.parentNode)el.parentNode.removeChild(el);continue;}',
    'if(tag==="META"&&/^\\s*refresh\\s*$/i.test(el.getAttribute("http-equiv")||"")){if(el.parentNode)el.parentNode.removeChild(el);continue;}',
    'var attrs=el.attributes;',
    'var heldHandlers=null;',
    'for(var a=attrs.length-1;a>=0;a--){',
    'var at=attrs[a];',
    'var name=(at.name||"").toLowerCase();',
    'if(name==="data-dvui-handlers"){el.removeAttribute(at.name);continue;}',
    'if(name==="srcdoc"||isScriptUrl(name,at.value)){el.removeAttribute(at.name);continue;}',
    'if(name.indexOf("on")===0){',
    'if(final){if(!heldHandlers)heldHandlers=[];heldHandlers.push([name,at.value]);}',
    'el.removeAttribute(at.name);',
    '}',
    '}',
    'if(heldHandlers)el.setAttribute("data-dvui-handlers",JSON.stringify(heldHandlers));',
    '}',
    '}',
    'function restoreHandlers(){',
    'var list=root.querySelectorAll("[data-dvui-handlers]");',
    'for(var i=0;i<list.length;i++){',
    'var el=list[i];',
    'var raw=el.getAttribute("data-dvui-handlers");',
    'el.removeAttribute("data-dvui-handlers");',
    'if(!raw)continue;',
    'try{',
    'var pairs=JSON.parse(raw);',
    'if(Array.isArray(pairs)){for(var j=0;j<pairs.length;j++){var p=pairs[j];if(Array.isArray(p)&&typeof p[0]==="string"&&p[0].indexOf("on")===0&&typeof p[1]==="string")el.setAttribute(p[0],p[1]);}}',
    '}catch(e){}',
    '}',
    '}',
    'function hold(node,attr,held){if(node.hasAttribute(attr)){node.setAttribute(held,node.getAttribute(attr));node.removeAttribute(attr);}}',
    'function deferLoads(node){',
    'var imgs=node.querySelectorAll("img,source,video,audio");',
    'for(var i=0;i<imgs.length;i++){hold(imgs[i],"src","data-dvui-src");hold(imgs[i],"srcset","data-dvui-srcset");}',
    'var links=node.querySelectorAll("link[rel]");',
    'for(var j=0;j<links.length;j++){var l=links[j];if(/(?:^|\\s)stylesheet(?:\\s|$)/i.test(l.getAttribute("rel")||""))hold(l,"href","data-dvui-href");}',
    '}',
    'function neutralize(node){',
    'var scripts=node.querySelectorAll("script");',
    'for(var i=0;i<scripts.length;i++){',
    'var s=scripts[i];',
    'var ph=document.createElement("script");',
    'for(var a=0;a<s.attributes.length;a++){var at=s.attributes[a];var lower=(at.name||"").toLowerCase();if(lower!=="type"&&lower.indexOf("data-dvui-")!==0)ph.setAttribute(at.name,at.value);}',
    'ph.setAttribute("type","text/plain");',
    'ph.setAttribute("data-dvui-held","");',
    'ph.setAttribute("data-dvui-type",s.getAttribute("type")||"");',
    'ph.textContent=s.textContent;',
    'if(s.parentNode)s.parentNode.replaceChild(ph,s);',
    '}',
    '}',
    'function hasUnclosedStyle(html){',
    'var s=html.replace(/<!--[\\s\\S]*?-->/g,"").replace(/<(script|textarea|title)\\b[\\s\\S]*?(?:<\\/\\1\\s*>|$)/gi,"");',
    'var inStyle=false,i=0,n=s.length;',
    'while(i<n){',
    'var lt=s.indexOf("<",i);',
    'if(lt===-1)break;',
    'if(inStyle){',
    'var close=/^<\\/style\\s*>/i.exec(s.slice(lt));',
    'if(close){inStyle=false;i=lt+close[0].length;continue;}',
    'i=lt+1;continue;',
    '}',
    'var open=/^<style(?=[\\s\\/>]|$)/i.exec(s.slice(lt));',
    'if(open){',
    'inStyle=true;',
    'var gt=s.indexOf(">",lt+open[0].length);',
    'if(gt===-1)return true;',
    'i=gt+1;continue;',
    '}',
    'var j=lt+1,q="";',
    'while(j<n){',
    'var ch=s.charAt(j);',
    'if(q){if(ch===q)q="";}',
    'else if(ch==="\\""||ch==="\'"){q=ch;}',
    'else if(ch===">"){j++;break;}',
    'j++;',
    '}',
    'i=j;',
    '}',
    'return inStyle;',
    '}',
    'var META_TAGS=["STYLE","META","LINK","TITLE","SCRIPT","TEMPLATE","NOSCRIPT"];',
    'var VISUAL_TAGS=["SVG","CANVAS","IMG","INPUT","TEXTAREA","SELECT","BUTTON","HR","TABLE","VIDEO","AUDIO","PROGRESS","METER"];',
    'function hasVisibleContent(node){',
    'for(var i=0;i<node.childNodes.length;i++){',
    'var c=node.childNodes[i];',
    'if(c.nodeType===3&&/\\S/.test(c.nodeValue||""))return true;',
    'if(c.nodeType===1){',
    'var tag=String(c.nodeName||"").toUpperCase();',
    'if(META_TAGS.indexOf(tag)!==-1)continue;',
    'if(VISUAL_TAGS.indexOf(tag)!==-1)return true;',
    'if(hasVisibleContent(c))return true;',
    '}',
    '}',
    'return false;',
    '}',
    'function parse(html,final){',
    'var tpl=document.createElement("template");',
    'tpl.innerHTML=html;',
    'neutralize(tpl.content);',
    'scrub(tpl.content,final);',
    'if(!final)deferLoads(tpl.content);',
    'var holder=document.createElement("div");',
    'holder.appendChild(tpl.content);',
    'return holder;',
    '}',
    'function runScripts(){',
    'var list=root.querySelectorAll("script[data-dvui-held]");',
    'for(var i=0;i<list.length;i++){',
    'var ph=list[i];',
    'var s=document.createElement("script");',
    'for(var a=0;a<ph.attributes.length;a++){var at=ph.attributes[a];if(at.name!=="type"&&at.name.indexOf("data-dvui-")!==0)s.setAttribute(at.name,at.value);}',
    'var t=ph.getAttribute("data-dvui-type");',
    'if(t)s.setAttribute("type",t);',
    's.textContent=ph.textContent;',
    'if(ph.parentNode)ph.parentNode.replaceChild(s,ph);',
    '}',
    '}',
    'var finalized=false,pending=null,scheduled=false;',
    'function apply(html,final){',
    'var holdHidden=!final&&hasUnclosedStyle(html);',
    'var shell=extractBodyShell(html);',
    'var holder=parse(html,final);',
    'if(holdHidden){syncRootShell(shell);root.style.visibility="hidden";root.setAttribute("data-dvui-fouc-hold","1");}',
    'morphdom(root,holder,{childrenOnly:true,onBeforeElUpdated:function(fromEl,toEl){',
    'if(isControl(fromEl)&&(touched.indexOf(fromEl)!==-1||fromEl===document.activeElement)){',
    'if(final&&toEl&&toEl.hasAttribute("data-dvui-handlers"))fromEl.setAttribute("data-dvui-handlers",toEl.getAttribute("data-dvui-handlers"));',
    'return false;',
    '}',
    'return true;',
    '}});',
    'if(final){',
    'finalized=true;',
    'syncRootShell(shell);',
    'root.removeAttribute("data-dvui-fouc-hold");',
    'runScripts();',
    'restoreHandlers();',
    'root.setAttribute("data-dvui-rendered","1");',
    'if(typeof window.__dvuiSyncSize==="function")window.__dvuiSyncSize();',
    '}else if(!holdHidden){',
    'syncRootShell(shell);',
    'root.removeAttribute("data-dvui-fouc-hold");',
    'if(hasVisibleContent(root)){',
    'root.setAttribute("data-dvui-rendered","1");',
    'if(typeof window.__dvuiSyncSize==="function")window.__dvuiSyncSize();',
    '}',
    '}',
    '}',
    'function schedule(html,final){',
    'if(finalized)return;',
    'if(final){pending=null;apply(html,true);return;}',
    'pending=html;',
    'if(scheduled)return;',
    'scheduled=true;',
    'var raf=typeof requestAnimationFrame==="function"?requestAnimationFrame:function(cb){return setTimeout(cb,16)};',
    'raf(function(){scheduled=false;var h=pending;pending=null;if(h!==null)apply(h,false);});',
    '}',
    "addEventListener('message',function(ev){",
    'var d=ev&&ev.data;',
    'if(!d||d.nonce!==hostNonce)return;',
    'if(ev.source&&ev.source!==parent)return;',
    'if(d.type===pingEvent){var reply={type:readyEvent,nonce:nonce};if(typeof d.pingId==="string")reply.pingId=d.pingId;try{parent.postMessage(reply,"*")}catch(e){}return;}',
    'if(d.type!==htmlEvent||typeof d.html!=="string")return;',
    'schedule(d.html,d.final===true);',
    '});',
    "try{parent.postMessage({type:readyEvent,nonce:nonce},'*')}catch(e){}",
    '})(',
    JSON.stringify(nonce), ',',
    JSON.stringify(hostNonce), ',',
    JSON.stringify(INLINE_HTML_ROOT_ID), ',',
    JSON.stringify(CANVAS_HTML_EVENT), ',',
    JSON.stringify(CANVAS_HTML_READY_EVENT), ',',
    JSON.stringify(CANVAS_HTML_PING_EVENT),
    ');',
  ].join('')
}
