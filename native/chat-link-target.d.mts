export function chatLinkTarget(url:string,root?:string|null):{kind:'url';url:string}|{kind:'file';path:string;name:string}|null;
export function attachmentLinkTarget(source:string,href:string):{path:string;name:string}|undefined;
