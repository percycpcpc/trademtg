export type ImportMode = "add" | "replace" | "diff";
export type ImportParseOptions = {
  ignoreBasics?: boolean;
  mode?: ImportMode;
};
export type ParsedLine={lineNo:number;rawText:string;state:"ignored"|"unresolved";parsedName?:string;qty?:number;op?:"add"|"remove";setCode?:string;collectorNo?:string;reason?:string;code?:string};
const headings=/^(deck|mainboard|sideboard|commander|companion|maybeboard):?$/i;
const BASIC_LANDS=new Set(["plains","island","swamp","mountain","forest","wastes"].flatMap(n=>[n,`snow-covered ${n}`]));
export function nameKey(name:string){return name.trim().replace(/\s+/g," ").toLowerCase()}
export function frontFaceName(name:string){const idx=name.indexOf(" // ");return idx===-1?name:name.slice(0,idx)}
export function importNamesMatch(parsedName:string,foundName:string){const parsed=nameKey(parsedName),found=nameKey(foundName);return found===parsed||found.startsWith(`${parsed} // `)}
export function isBasicLand(name:string){return BASIC_LANDS.has(nameKey(name))}
export function parseImport(text:string,opts:ImportParseOptions={}):ParsedLine[]{
 const mode=opts.mode??"add";
 const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/);
 return lines.map((rawText,i)=>{
  let s=rawText.trim(); const base={lineNo:i+1,rawText};
  if(!s||s.startsWith("#")||s.startsWith("//")||headings.test(s)) return {...base,state:"ignored" as const,reason:"Ignored heading, comment, or blank line"};
  let qty=1,op:"add"|"remove"|undefined,invalid=false;
  if(mode==="diff"){
   const d=s.match(/^([+-]?)(\d+)(?:[xX])?[ \t]+(.+)$/);
   if(d){op=d[1]==="-"?"remove":"add";qty=Number(d[2]);s=d[3].trim();invalid=!Number.isInteger(qty)||qty<1||qty>9999}
   else if(/^(?:[+-]|\d|\.\d)/.test(s)) invalid=true;
  }else{
   const q=s.match(/^(\d+)(?:[xX])?[ \t]+(.+)$/);
   if(!q&&/^[+-]?(?:\d|\.\d)/.test(s)) invalid=true;
   if(q){qty=Number(q[1]);s=q[2].trim();invalid=!Number.isInteger(qty)||qty<1||qty>9999}
  }
  if(invalid) return {...base,state:"unresolved" as const,code:"INVALID_LINE",reason:"Quantity must be a whole number between 1 and 9999"};
  let changed=true; while(changed){changed=false;const n=s.replace(/[ \t]+(?:\[[^\[\]]*\]|\*[fFeE]\*)$/u,"").trimEnd();if(n!==s){s=n;changed=true}}
  let setCode:string|undefined,collectorNo:string|undefined;
  const p=s.match(/^(.*?)[ \t]+\(([A-Za-z0-9]{2,16})\)(?:[ \t]+([0-9][A-Za-z0-9*\-]*))?$/u);
  if(p){s=p[1].trim();setCode=p[2].toLowerCase();collectorNo=p[3]}
  if(!s||/^\[[^\]]+\]$/.test(s)) return {...base,state:"unresolved" as const,qty,code:"INVALID_LINE",reason:"Card name is missing"};
  if(opts.ignoreBasics&&isBasicLand(s)) return {...base,state:"ignored" as const,parsedName:s,qty,reason:"Ignored basic land"};
  return {...base,state:"unresolved" as const,parsedName:s,qty,...(op?{op}:{}),setCode,collectorNo};
 });
}
export function mergeResolved(current:Record<string,number>,lines:{scryfallId:string;qty:number}[]){const out={...current};for(const l of lines)out[l.scryfallId]=(out[l.scryfallId]??0)+l.qty;return out}
