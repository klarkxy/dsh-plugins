// The in-sandbox half of the runtime SDK: one `<script>` that defines
// `window.dv` inside the opaque card document. It never touches the host DOM
// and never loads anything: every call becomes one nonce-tagged postMessage the
// host routes, and every answer or push must come from `parent` with the same
// nonce. String lines keep `{name:` patterns out of template literals
// (stylesheet scope guard) — the assembled text is JavaScript inside the
// sandboxed iframe.
import { DV_REQUEST_EVENT, DV_RESPONSE_EVENT } from './dv-protocol.ts'

export type DvRuntimeOptions = {
  /** Message type the host uses to refresh the bridged theme tokens. */
  readonly themeEvent: string
  /** Initial bridged declarations (`color-scheme:dark;--dsw-…:…`). */
  readonly themeDeclarations?: string
  /** Distinct host→sandbox token checked on incoming host messages. */
  readonly hostNonce?: string
}

/**
 * Build the script that installs `window.dv` in a sandboxed card.
 *
 * `dv.ask` only fills the composer draft (with optional compact context state),
 * `dv.getState` / `dv.setState` persist prototype-safe per-card UI state across
 * hot-reloads, `dv.theme` / `dv.onThemeChange` expose the bridged host theme,
 * `dv.openSidebar` asks the host to expand the card, and `dv.reportError` sends
 * a message to the card's error bar. Every promise rejects with an Error
 * carrying the host's `code`.
 * @param nonce - per-load token both sides check before trusting a message.
 * @param options - theme event name and initial theme declarations.
 * @returns the complete `<script>` element text.
 */
export function createDvRuntimeScript(nonce: string, options: DvRuntimeOptions): string {
  const hostNonce = options.hostNonce ?? nonce
  return [
    '<script>(function(nonce,requestEvent,responseEvent,themeEvent,initTheme,hostNonce){',
    'var host=parent;',
    'var seq=0;',
    'var pending={};',
    'var themeSubs=[];',
    'function parseTheme(raw){',
    'var out={scheme:"light",tokens:{}};',
    'if(typeof raw!=="string")return out;',
    'var parts=raw.split(";");',
    'for(var i=0;i<parts.length;i++){',
    'var at=parts[i].indexOf(":");',
    'if(at<1)continue;',
    'var name=parts[i].slice(0,at).trim();',
    'var value=parts[i].slice(at+1).trim();',
    'if(!name||!value)continue;',
    'if(name==="color-scheme"){out.scheme=value==="dark"?"dark":"light"}',
    'else if(name.charAt(0)==="-"){out.tokens[name]=value}',
    '}',
    'return out;',
    '}',
    'function clone(value){try{return JSON.parse(JSON.stringify(value))}catch(e){return {}}}',
    'var theme=parseTheme(initTheme);',
    'function post(method,params){',
    'var id="dv"+(++seq);',
    'var promise=new Promise(function(resolve,reject){pending[id]={resolve:resolve,reject:reject}});',
    'try{host.postMessage({type:requestEvent,nonce:nonce,id:id,method:method,params:params||{}},"*")}',
    'catch(e){var entry=pending[id];delete pending[id];if(entry)entry.reject(e)}',
    'return promise;',
    '}',
    'function setTheme(next){',
    'theme=next;',
    'var list=themeSubs.slice();',
    'for(var i=0;i<list.length;i++){try{list[i](clone(theme))}catch(e){}}',
    '}',
    'addEventListener("message",function(ev){',
    'var d=ev&&ev.data;',
    'if(!d||typeof d!=="object"||d.nonce!==hostNonce)return;',
    'if(ev.source!==host)return;',
    'if(d.type===responseEvent){',
    'var entry=typeof d.id==="string"?pending[d.id]:undefined;',
    'if(!entry)return;',
    'delete pending[d.id];',
    'if(d.ok===true){entry.resolve(d.value);return}',
    'var err=new Error((d.error&&d.error.message)||"Deep View request failed");',
    'err.code=(d.error&&d.error.code)||"failed";',
    'entry.reject(err);',
    'return;',
    '}',
    'if(d.type===themeEvent){if(typeof d.declarations==="string"){setTheme(parseTheme(d.declarations))}return}',
    '});',
    'var dv={};',
    'Object.defineProperty(dv,"theme",{enumerable:true,get:function(){return clone(theme)}});',
    'dv.ask=function(text,state){var params={text:String(text===null||text===undefined?"":text)};if(arguments.length>=2&&state!==undefined)params.state=state;return post("ask",params)};',
    'dv.getState=function(){return post("getState",{})};',
    'dv.setState=function(patch){return post("setState",{patch:patch})};',
    'dv.openSidebar=function(){return post("openSidebar",{})};',
    'dv.onThemeChange=function(cb){',
    'if(typeof cb!=="function")return function(){};',
    'themeSubs.push(cb);',
    'return function(){var at=themeSubs.indexOf(cb);if(at!==-1)themeSubs.splice(at,1)};',
    '};',
    'dv.reportError=function(error){',
    'var message="";var stack="";',
    'if(error&&typeof error==="object"){message=String(error.message||error);stack=String(error.stack||"")}',
    'else{message=String(error===null||error===undefined?"":error)}',
    'try{host.postMessage({type:requestEvent,nonce:nonce,id:"dv-report-"+(++seq),method:"reportError",params:{message:message,stack:stack}},"*")}catch(e){}',
    '};',
    'try{window.dv=dv}catch(e){}',
    '})(',
    JSON.stringify(nonce), ',',
    JSON.stringify(DV_REQUEST_EVENT), ',',
    JSON.stringify(DV_RESPONSE_EVENT), ',',
    JSON.stringify(options.themeEvent), ',',
    JSON.stringify(options.themeDeclarations ?? ''), ',',
    JSON.stringify(hostNonce),
    ');</script>',
  ].join('')
}
