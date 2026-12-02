export function candidateReceipts(entries: readonly {role:string;text:string;toolName?:string;isError?:boolean}[]): {candidateId:string;kind:string;projectId:string}[];
