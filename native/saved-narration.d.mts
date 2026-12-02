type Entry={role:string;isError?:boolean;toolName?:string;text:string};
export function savedNarrationPages(entries:Entry[]):{pageId:string;pageNumber:number;teachingRevision:string}[];
export function savedNarrationKey(entries:Entry[]):string;
