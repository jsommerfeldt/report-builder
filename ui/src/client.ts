export type Entity = string;
export interface ModelChoice {id:string;label:string}
export interface DateRange {from:string;through:string}
export interface RunOptions {dateRange?:DateRange;exactTotal?:boolean}
export type Mode = 'summary' | 'detail';
export const numericAggregations = ['sum','avg','median','min','max','count','unique'] as const;
export type NumericAggregation = typeof numericAggregations[number];
export type Aggregation = NumericAggregation | 'first' | 'last';
export type AggregateTerm = {field:string; aggregation:NumericAggregation};
export type MeasureOperator = '+' | '-' | '*' | '/';
export type MeasureFormat = 'currency' | 'quantity' | 'percent';
export type Measure = {name:string; format:MeasureFormat; left:AggregateTerm} & (
  {operator?:undefined;right?:undefined} | {operator:MeasureOperator;right:AggregateTerm | {constant:string}}
);
export type CustomField = {name:string; format:Field['kind']; expression:string; aggregate:boolean; sourceFields?:string[]; compatibleSources?:string[]};
export type Formula = Measure | CustomField;
export type Measures = Record<string,Formula>;
export function summarizes(formula:Formula|undefined) {
  return !!formula && (!('expression' in formula) || formula.aggregate);
}
export type Aggregations = Partial<Record<string, Aggregation>>;
export type ColumnNames = Partial<Record<string,string>>;
export const aggregationLabels:Record<Aggregation,string>={
  sum:'Sum',avg:'Average',median:'Median',min:'Minimum',max:'Maximum',count:'Count',first:'First',last:'Last',unique:'Count distinct',
};
export type FilterOp = 'in' | 'neq' | 'contains' | 'not_contains' | 'starts_with' | 'ends_with' |
  'gt' | 'gte' | 'lt' | 'lte' | 'blank' | 'relative';
export type FilterScope = 'input' | 'output';
export interface RelativePeriod {amount:number; unit:'hours'|'days'|'weeks'; direction:'last'|'next'}
export interface ReportFilter {
  field:string; op:FilterOp; value:string|string[]|RelativePeriod; enabled:boolean; caseSensitive?:boolean; scope?:FilterScope;
}
export interface Order {field:string; direction:'asc'|'desc'; enabled?:boolean; priority?:number}
export interface Definition {
  version:1|2|3; source:string; mode:Mode; fields:string[]; filters?:ReportFilter[]; order?:Order[];
  groupBy?:string[];
  aggregations?:Partial<Record<string,Aggregation|'none'>>;
  columnNames?:ColumnNames;
  measures?:Measures;
  catalogRevision?:string;
  fieldBindings?:Record<string,string>;
}
export interface Field {
  id:string; entity:Entity; label:string; outputLabel?:string; kind:MeasureFormat | 'date' | 'datetime' | 'text'; measure:boolean;
  aliasOf?:string;
  replacedBy?:string;
  aggregations?:NumericAggregation[]|null; membership?:boolean;
  valueLabels?:Record<string,string>; valueSources?:Record<string,string>;
  valueSuggestions?:boolean;
  technical?:{table:string;column:string};
  sqlReference?:string; custom?:boolean;
}
export function objectPickerFields(fields:Field[]) {
  return fields.filter(field=>!field.aliasOf && !field.replacedBy);
}
export function datasetFields(fields:Field[],measures?:Measures):Field[] {
  if(!measures)return fields;
  return fields.concat(Object.entries(measures).map(([id,m])=>({id,entity:'measure',label:m.name,kind:m.format,
    measure:m.format==='quantity' || m.format==='currency' || m.format==='percent',custom:'expression' in m,
    valueSuggestions:false})));
}
export interface Catalog {
  id?:string; label?:string; revision?:string;
  sourceLabel?:string;
  previewTimeoutSeconds?:number;
  entityIcons?:Record<Entity,string>;
  models?:ModelChoice[];
  entities: Record<Entity, string>; fields: Field[]; counts?: Partial<Record<Entity, number>>;
  scope?: {company?: string; companies?: string[]; from: string; through: string}; starter: Definition;
}
export type CatalogLoader=(modelId?:string)=>Promise<Catalog>;
export function fieldValueLabel(field:Field,value:string) {
  const labels=field.valueLabels;
  return labels && Object.prototype.hasOwnProperty.call(labels,value)?labels[value]:value;
}
export function fieldValueSource(field:Field,value:string|null) {
  if(value===null)return undefined;
  const sources=field.valueSources;
  return sources && Object.prototype.hasOwnProperty.call(sources,value)?sources[value]:value;
}
export function sourceColumn(field:Field,entities:Catalog['entities']) {
  return `[${entities[field.entity]}].[${field.label}]`;
}
export function resultLabel(field:Field, aggregation?:Aggregation, name?:string) {
  if(name)return name;
  const label=field.outputLabel??field.label;
  if(aggregation==='unique')return 'Unique count of '+label;
  return aggregation && aggregation!=='sum'?aggregationLabels[aggregation]+' of '+label:label;
}
export interface Preview {
  fields:string[]; rows:(string|null)[][]; total?:number; limit:number; sourceRows?:number; hasMore?:boolean;
  ranAt?:string; dateRange?:DateRange;
  aggregations?:Aggregations; columnNames?:ColumnNames; measures?:Measures; modelId?:string; catalogRevision?:string;
  grandTotal?:Record<string,string|null>;
}
export interface SavedInfo { id: string; name: string; updated: string; revision: number; folderId?:string|null; deletedAt?:string }
export interface SavedReport extends SavedInfo {
  definition:Definition; repair?:{message:string;fields:string[];formulas?:Record<string,string>}; repairPending?:boolean;
}
export type Overwrite = Pick<SavedInfo,'id'|'revision'>;
export type Collision = Overwrite & {name:string};
export interface Choices {values:string[]; total?:number; hasMore?:boolean}
export type SqlToken=[text:string,kind:string|null];
export type ValueLookup=(field:string,query:string,offset:number,signal?:AbortSignal)=>Promise<Choices>;
export interface ReportClient {
  canSave?:boolean;
  publish?(report:SavedInfo):Promise<{datasetId:number;revision:number;aliases:Record<string,string>;exploreUrl:string}>;
  validateCustom(payload:Pick<Definition,'source'|'catalogRevision'> & Pick<CustomField,'name'|'format'|'expression'>,
    signal?:AbortSignal):Promise<CustomField>;
  values(field:string, query:string, offset:number, version?:Definition['version'],
    model?:Pick<Definition,'source'|'catalogRevision'|'filters'> & Pick<RunOptions,'dateRange'>,signal?:AbortSignal):Promise<Choices>;
  preview(d: Definition,options?:RunOptions,signal?:AbortSignal): Promise<Preview>;
  previewSql?(definition:Definition,signal:AbortSignal):Promise<{sql:string;tokens?:SqlToken[]}>;
  list(): Promise<SavedInfo[]>;
  open(id: string): Promise<SavedReport>;
  repair(report:SavedReport,replacements:Record<string,string>,formulaEdits?:Record<string,string|null>):Promise<SavedReport>;
  save(name: string, d: Definition, existing: SavedInfo | null, overwrite?:Overwrite, folderId?:string|null): Promise<SavedReport>;
}
export class RequestError extends Error {
  constructor(public status: number, message: string, public overwriteTarget?:Collision,
    public action?:'retry'|'range',public code?:string) { super(message); }
}
export function apiTransport(base:string,csrf?:string) {
  return async function send<T>(path:string,method='GET',body?:unknown,signal?:AbortSignal,keepalive=false):Promise<T> {
    const headers:Record<string,string>={};
    if(body!==undefined)headers['Content-Type']='application/json';
    if(csrf && method!=='GET')headers['X-CSRFToken']=csrf;
    const res=await fetch(base+path,{
      method,credentials:'same-origin',cache:'no-store',signal,keepalive,headers,
      body:body===undefined?undefined:JSON.stringify(body),
    });
    if(!res.ok){
      const payload=await res.json().catch(()=>({}));
      throw new RequestError(res.status,payload.error || payload.message || 'The request could not be completed.',
        payload.overwriteTarget,payload.action,payload.code);
    }
    return res.json();
  };
}
export const request=apiTransport('/api/');
async function cancellableRead<T>(cancelPath:string,send:(id:string)=>Promise<T>,signal?:AbortSignal,transport=request):Promise<T> {
  signal?.throwIfAborted();
  const requestId=crypto.randomUUID();
  const cancel=()=>{void transport(cancelPath,'POST',{requestId},undefined,true).catch(()=>{});};
  signal?.addEventListener('abort',cancel,{once:true});
  try{return await send(requestId);}
  finally{signal?.removeEventListener('abort',cancel);}
}
export function createReportClient(send:typeof request):ReportClient {
  return {
    validateCustom:(payload,signal)=>send('custom-field','POST',payload,signal),
    values: (field,query,offset,version,model,signal) => cancellableRead('values/cancel',
      requestId=>send<Choices>('values','POST',{field,query,offset,version,requestId,...model},signal),signal,send),
    preview: (definition,options,signal) => cancellableRead('preview/cancel',
      requestId=>send<Preview>('preview','POST',{definition,...options,requestId},signal),signal,send),
    list: async () => (await send<{reports: SavedInfo[]}>('reports')).reports,
    open: id => send('reports/' + id + '?view=editor'),
    repair: (report,replacements,formulaEdits) => send('reports/'+report.id+'/repair','POST',{revision:report.revision,replacements,formulaEdits}),
    save: (name, definition, existing, overwrite, folderId) => existing
      ? send('reports/' + existing.id, 'PUT', {name, definition, revision: existing.revision,overwrite})
      : send('reports', 'POST', {name, definition,overwrite,folderId}),
  };
}
export const pilotClient:ReportClient={
  ...createReportClient(request),
  previewSql:(definition,signal)=>request('preview/sql','POST',definition,signal),
};

export const loadCatalog:CatalogLoader=modelId=>request(modelId?'catalog?model='+encodeURIComponent(modelId):'catalog');

export interface Folder {id:string; name:string; parentId:string|null; revision:number}
export interface Library {reports:SavedInfo[]; folders:Folder[]}
export interface LibraryClient {
  load():Promise<Library>;
  createFolder(name:string, parentId:string|null):Promise<Folder>;
  updateFolder(folder:Folder, name:string, parentId:string|null):Promise<Folder>;
  deleteFolder(folder:Folder):Promise<unknown>;
  move(report:SavedInfo, folderId:string|null):Promise<SavedInfo>;
  trash(report:SavedInfo):Promise<SavedInfo>;
  restore(report:SavedInfo):Promise<SavedInfo>;
  deleteTrashedReport(report:SavedInfo):Promise<{ok:boolean}>;
  results(report:SavedInfo, offset:number, options?:RunOptions,signal?:AbortSignal):Promise<Preview>;
}
export const pilotLibrary:LibraryClient = {
  load:()=>request('library'),
  createFolder:(name,parentId)=>request('folders','POST',{name,parentId}),
  updateFolder:(f,name,parentId)=>request('folders/'+f.id,'PATCH',{revision:f.revision,name,parentId}),
  deleteFolder:f=>request('folders/'+f.id,'DELETE',{revision:f.revision}),
  move:(r,folderId)=>request('reports/'+r.id,'PATCH',{revision:r.revision,folderId}),
  trash:r=>request('reports/'+r.id,'DELETE',{revision:r.revision}),
  restore:r=>request('reports/'+r.id+'/restore','POST',{revision:r.revision}),
  deleteTrashedReport:r=>request('trash/'+r.id,'DELETE',{revision:r.revision}),
  results:(r,offset,options,signal)=>cancellableRead('preview/cancel',requestId=>{
    const params=new URLSearchParams({revision:String(r.revision),offset:String(offset),requestId});
    if(options?.dateRange)for(const [key,value] of Object.entries(options.dateRange))params.set(key,value);
    if(options?.exactTotal)params.set('exact','1');
    return request<Preview>('reports/'+r.id+'/results?'+params,'GET',undefined,signal);
  },signal),
};
