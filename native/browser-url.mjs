export function normalizeBrowserUrl(raw){
 const trimmed=raw.trim();if(!trimmed)return null;
 const value=/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)?trimmed:`http://${trimmed}`;
 try{const url=new URL(value);return url.protocol==='http:'||url.protocol==='https:'?url.toString():null;}catch{return null;}
}
