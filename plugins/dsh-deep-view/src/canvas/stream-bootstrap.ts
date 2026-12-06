// Stable shell for an inline sandboxed HTML card. One opaque document stays
// mounted while the author HTML arrives: each prefix is parsed detached and
// patched into the live container with a DOM diff (vendored morphdom) instead
// of replacing the document, so there is no white flash and scroll, focus and
// input state survive. Author <script> elements are held inert as
// <script type="text/plain" data-dvui-held> placeholders while the body streams,
// so their source never renders as text in the card, and run once, in document
// order, after the final body arrives. Nothing here reads a workspace file.
import { INLINE_SELF_CONTAINED_CSP } from './bootstrap.ts'
import { CANVAS_HTML_EVENT, CANVAS_HTML_READY_EVENT, createCaptureScript } from './capture.ts'
import { MORPHDOM_SOURCE } from './vendor-morphdom.ts'

/** Element id of the live container the author HTML is morphed into. */
export const INLINE_HTML_ROOT_ID = 'dvui-inline-html-root'

export type StreamDocumentOptions = {
  readonly nonce: string
  readonly themeDeclarations?: string
}

/**
 * Build the outer iframe document for a streaming inline card.
 * @param options - per-load nonce the parent checks before accepting a report, and initial bridged theme tokens.
 * @returns the complete shell document; the author HTML arrives later through `dvui-canvas-html` messages.
 */
export function createStreamingHtmlDocument(options: StreamDocumentOptions): string {
  const capture = createCaptureScript(options.nonce, {
    sizing: 'content',
    ...(options.themeDeclarations !== undefined ? { themeDeclarations: options.themeDeclarations } : {}),
  })
  return [
    '<!doctype html><meta charset="utf-8">',
    INLINE_SELF_CONTAINED_CSP,
    '<script>', MORPHDOM_SOURCE, '</script>',
    capture,
    '<body><div id="', INLINE_HTML_ROOT_ID, '"></div><script>',
    streamRuntime(options.nonce),
    '</script>',
  ].join('')
}

/**
 * The in-sandbox stream runtime. String lines keep `{name:` patterns out of
 * template literals (stylesheet scope guard) — the assembled text is HTML/JS
 * inside the sandboxed iframe.
 */
function streamRuntime(nonce: string): string {
  return [
    '(function(nonce,rootId,htmlEvent,readyEvent){',
    'var root=document.getElementById(rootId);',
    'if(!root)return;',
    'var touched=[];',
    'function isControl(el){return !!el&&(el.nodeName==="INPUT"||el.nodeName==="TEXTAREA"||el.nodeName==="SELECT");}',
    'function mark(ev){var t=ev&&ev.target;if(isControl(t)&&touched.indexOf(t)===-1)touched.push(t);}',
    "root.addEventListener('input',mark,true);",
    "root.addEventListener('change',mark,true);",
    'function neutralize(node){',
    'var scripts=node.querySelectorAll("script");',
    'for(var i=0;i<scripts.length;i++){',
    'var s=scripts[i];',
    'var ph=document.createElement("script");',
    'ph.setAttribute("type","text/plain");',
    'ph.setAttribute("data-dvui-held","");',
    'ph.setAttribute("data-dvui-type",s.getAttribute("type")||"");',
    'for(var a=0;a<s.attributes.length;a++){var at=s.attributes[a];if(at.name!=="type")ph.setAttribute(at.name,at.value);}',
    'ph.textContent=s.textContent;',
    'if(s.parentNode)s.parentNode.replaceChild(ph,s);',
    '}',
    '}',
    'function parse(html){',
    'var tpl=document.createElement("template");',
    'tpl.innerHTML=html;',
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
    'var holder=parse(html);',
    'neutralize(holder);',
    'morphdom(root,holder,{childrenOnly:true,onBeforeElUpdated:function(fromEl){',
    'if(isControl(fromEl)&&(touched.indexOf(fromEl)!==-1||fromEl===document.activeElement))return false;',
    'return true;',
    '}});',
    'if(final){finalized=true;runScripts();}',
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
    'if(!d||d.type!==htmlEvent||d.nonce!==nonce||typeof d.html!=="string")return;',
    'if(ev.source&&ev.source!==parent)return;',
    'schedule(d.html,d.final===true);',
    '});',
    "try{parent.postMessage({type:readyEvent,nonce:nonce},'*')}catch(e){}",
    '})(',
    JSON.stringify(nonce), ',',
    JSON.stringify(INLINE_HTML_ROOT_ID), ',',
    JSON.stringify(CANVAS_HTML_EVENT), ',',
    JSON.stringify(CANVAS_HTML_READY_EVENT),
    ');',
  ].join('')
}
