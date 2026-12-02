// Types for original helpers used by the native composer.
type Binding={id:string;alias?:string;thinkingLevels?:string[];defaultThinkingLevel?:string};
type Provider={id:string;name:string;oauthAccountLabel?:string;defaultModelId?:string;models?:Binding[]};
export function composerModelsForProvider(provider:Provider,discovered:any[]|undefined):any[];
export function composerProviderDisplayName(provider:Provider):string;
export function composerModelBinding(provider:Provider,modelId:string):Binding|undefined;

export function modelIdsMatch(left:string,right:string):boolean;
export function initialThinkingLevelForBinding(binding:Binding|undefined,fallback?:readonly string[]):string;
export function thinkingLevelForProvider(provider:any,current:string):string;

export function composerProviderSearchText(provider:Provider):string;
export function composerModelMatchesQuery(model:any,providerName:string,query:string):boolean;
export function composerModelBadges(model:any,provider?:Provider):string[];
export function formatTokenCount(tokens:number):string;
export function thinkingProviderForModel(provider:any,modelId:string,catalog:any[]|undefined):any;
export function bindingForCustomModel(id:string):any;
export function bindingFromModelInfo(model:any):any;

export const NAMED_ENDPOINT_PRESETS:readonly {id:string;vendorKey:string;name:string;baseUrl:string;apiStyle:string}[];
