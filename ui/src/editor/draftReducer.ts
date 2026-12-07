import {ColumnNames,Definition,Field,Formula,Measure,Order,ReportFilter,resultLabel,summarizes} from '../client';
import {convertColumn,restoreColumn} from './fields/measureConversion';

export interface Draft {definition:Definition;title:string}
export interface EditHistory {entries:Draft[];index:number}

type DefinitionAction =
  | {type:'fields';fields:string[]}
  | {type:'filters';filters:ReportFilter[];moveField?:string}
  | {type:'dropToFields';id:string;measure?:Measure;removeFilter?:number;anchor?:string;after?:boolean}
  | {type:'restoreColumn';id:string;field:Field}
  | {type:'renameColumn';field:Field;name:string}
  | {type:'measure';id:string;formula:Formula;replace?:string}
  | {type:'sort';setting:Order}
  | {type:'mode';mode:Definition['mode']};

export type DraftAction = (DefinitionAction & {base?:Definition})
  | {type:'open';draft:Draft}
  | {type:'history';step:-1|1}
  | {type:'title';title:string;expectedTitle?:string};

export function startDraft(draft:Draft):EditHistory {
  return {entries:[draft],index:0};
}

function numberSorts(order:Order[]):Order[] {
  let rank=0;
  return order.map(item=>item.enabled===false?item:{...item,priority:++rank});
}

export function placeField(fields:string[],id:string,anchor?:string,after?:boolean) {
  const reordered=fields.filter(field=>field!==id);
  const at=anchor?reordered.indexOf(anchor):-1;
  reordered.splice(at<0?reordered.length:at+(after?1:0),0,id);
  return reordered;
}

export function reorderFields(fields:string[],subset:string[],id:string,anchor:string,after?:boolean) {
  const reordered=placeField(subset,id,anchor,after);
  let next=0;
  return fields.map(field=>subset.includes(field)?reordered[next++]:field);
}

export function definitionKey(d:Definition,preview=false) {
  const definitions=d.measures??{};
  const measures=Object.keys(definitions).sort().filter(id=>!preview || d.fields.includes(id)).map(id=>{
    const m=definitions[id];
    if('expression' in m)return [id,preview?null:m.name,m.format,m.expression,m.aggregate];
    const right=m.right;
    return [id,preview?null:m.name,preview?null:m.format,m.left.field,m.left.aggregation,m.operator??null,
      right && ('constant' in right?right.constant:[right.field,right.aggregation])];
  });
  const filters=(d.filters??[]).map(rule=>{
    const value=rule.value;
    const operand=typeof value==='object' && !Array.isArray(value)?[value.direction,value.amount,value.unit]:value;
    return [rule.field,rule.op,operand,rule.enabled,rule.caseSensitive??false,rule.scope??'input'];
  });
  const fieldSettings=d.fields.map(id=>{
    const sort=d.order?.find(item=>item.field===id);
    return [id,sort?.direction??'asc',!!sort && sort.enabled!==false,sort?.priority??null,d.aggregations?.[id]??'sum'];
  });
  return JSON.stringify([d.version,d.source,d.mode,d.fields,d.groupBy?[...d.groupBy].sort():null,
    filters,fieldSettings,Object.entries(d.columnNames??{}).sort(),measures]);
}

export function includesDimension(d:Definition,id:string) {
  return d.groupBy?.includes(id)??true;
}
export function summaryFields(d:Definition,byId:Record<string,Field>) {
  return d.fields.filter(id=>d.measures?.[id] ||
    (byId[id].measure?d.aggregations?.[id]!=='none':!!d.aggregations?.[id] || includesDimension(d,id)));
}
function withOutputMode(d:Definition,byId:Record<string,Field>):Definition {
  return d.mode==='summary' && d.fields.length>0 && !summaryFields(d,byId).length?{...d,mode:'detail'}:d;
}
function namesInUse(names:ColumnNames|undefined,fields:string[],filters:ReportFilter[]|undefined) {
  if(!names)return undefined;
  const used=new Set([...fields,...(filters??[]).map(rule=>rule.field)]);
  return Object.fromEntries(Object.entries(names).filter(([id])=>used.has(id)));
}
function updateFieldSelection(d:Definition,fields:string[],filters:ReportFilter[]|undefined,byId:Record<string,Field>) {
  const mode=fields.some(id=>summarizes(d.measures?.[id]))?'summary':d.mode;
  const aggregations=d.aggregations && Object.fromEntries(Object.entries(d.aggregations).filter(([id])=>fields.includes(id)));
  if(mode==='summary' && aggregations){
    for(const rule of filters??[]){
      if(rule.scope==='output' && aggregations[rule.field]==='none')delete aggregations[rule.field];
    }
  }
  const groupBy=fields.filter(id=>!d.measures?.[id] && !aggregations?.[id] &&
    (includesDimension(d,id) || !d.fields.includes(id) || d.aggregations?.[id]==='none'));
  return withOutputMode({...d,mode,fields,filters,groupBy,aggregations,
    columnNames:namesInUse(d.columnNames,fields,filters),
    order:d.order && numberSorts(d.order.filter(o=>fields.includes(o.field)))},byId);
}
function withFilters(d:Definition,filters:ReportFilter[],byId:Record<string,Field>,moveField?:string) {
  const required=new Set(filters.filter(rule=>rule.scope==='output').map(rule=>rule.field));
  const fields=d.fields.filter(id=>id!==moveField || required.has(id));
  for(const id of required)if(!fields.includes(id))fields.push(id);
  return updateFieldSelection(d,fields,filters,byId);
}

function editDefinition(d:Definition,action:DefinitionAction,byId:Record<string,Field>):Definition {
  switch(action.type){
    case 'fields':
      return updateFieldSelection(d,action.fields,d.filters,byId);
    case 'filters':
      return withFilters(d,action.filters,byId,action.moveField);
    case 'dropToFields': {
      const {id,anchor,after,measure,removeFilter}=action;
      const next=measure?{...d,measures:{...d.measures,[id]:measure}}:d;
      const fields=d.fields.includes(id) && (!anchor || anchor===id)?d.fields:placeField(d.fields,id,anchor,after);
      const filters=removeFilter===undefined?d.filters:d.filters?.filter((_,i)=>i!==removeFilter);
      return updateFieldSelection(next,fields,filters,byId);
    }
    case 'restoreColumn': {
      const next=restoreColumn(d,action.id,action.field);
      return next===d?d:updateFieldSelection(next,next.fields,next.filters,byId);
    }
    case 'renameColumn': {
      const {field,name}=action;
      const measure=d.measures?.[field.id];
      if(measure)return {...d,measures:{...d.measures,[field.id]:{...measure,name}}};
      const columnNames={...d.columnNames};
      if(name===resultLabel(field))delete columnNames[field.id];
      else columnNames[field.id]=name;
      return {...d,columnNames};
    }
    case 'measure': {
      const {id,formula,replace}=action;
      if(replace && !('expression' in formula)){
        if(!d.fields.includes(replace))return d;
        const converted=convertColumn(d,replace,id,formula);
        return updateFieldSelection(converted,converted.fields,converted.filters,byId);
      }
      const next={...d,measures:{...d.measures,[id]:formula}};
      const fields=d.measures?.[id]?d.fields:[...d.fields,id];
      return updateFieldSelection(next,fields,d.filters,byId);
    }
    case 'sort': {
      const {setting}=action;
      const current=d.order??[];
      const old=current.find(item=>item.field===setting.field);
      const rest=current.filter(item=>item.field!==setting.field);
      const active=rest.filter(item=>item.enabled!==false);
      const inactive=rest.filter(item=>item.enabled===false);
      if(setting.enabled===false)inactive.push(setting);
      else {
        const priority=setting.priority??old?.priority??(active.length+1);
        active.splice(priority-1,0,setting);
      }
      return {...d,order:numberSorts([...active,...inactive])};
    }
    case 'mode':
      return {...d,mode:action.mode};
  }
}

export function draftReducer(history:EditHistory,action:DraftAction,byId:Record<string,Field>):EditHistory {
  if(action.type==='open')return startDraft(action.draft);
  if(action.type==='history'){
    const index=history.index+action.step;
    return history.entries[index]?{...history,index}:history;
  }
  const current=history.entries[history.index];
  if(action.type==='title' && action.expectedTitle!==undefined && current.title!==action.expectedTitle)return history;
  const next=action.type==='title'
    ? {...current,title:action.title}
    : {...current,definition:editDefinition(action.base??current.definition,action,byId)};
  if(next.title===current.title &&
      (next.definition===current.definition || definitionKey(next.definition)===definitionKey(current.definition)))return history;
  return {entries:[...history.entries.slice(0,history.index+1),next],index:history.index+1};
}
