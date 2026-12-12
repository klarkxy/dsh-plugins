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
import { MORPHDOM_SOURCE } from './vendor-morphdom.ts'

/** Element id of the live container the author HTML is morphed into. */
export const INLINE_HTML_ROOT_ID = 'dvui-inline-html-root'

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
    'function parse(html,final){',
    'syncRootShell(extractBodyShell(html));',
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
    'var holder=parse(html,final);',
    'morphdom(root,holder,{childrenOnly:true,onBeforeElUpdated:function(fromEl,toEl){',
    'if(isControl(fromEl)&&(touched.indexOf(fromEl)!==-1||fromEl===document.activeElement)){',
    'if(final&&toEl&&toEl.hasAttribute("data-dvui-handlers"))fromEl.setAttribute("data-dvui-handlers",toEl.getAttribute("data-dvui-handlers"));',
    'return false;',
    '}',
    'return true;',
    '}});',
    'if(final){finalized=true;runScripts();restoreHandlers();}',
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
