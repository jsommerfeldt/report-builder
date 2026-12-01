import {Catalog,Field,objectPickerFields,Relationship,SchemaTable} from '../client';

type Column = SchemaTable['columns'][number];
export interface ModelField {
  id:string; name:string; group:string; source:string; table?:SchemaTable; column?:Column; field?:Field;
  terms:string;
}

function normalize(value:string) {
  return value.toLowerCase().replace(/["\[\]]/g,'').replace(/[_\s-]+/g,' ').replace(/\s*\.\s*/g,'.').trim();
}

export function indexFields(catalog:Catalog) {
  const entries:ModelField[]=[];
  const published=new Set<Column>();
  function add(id:string,name:string,group:string,table?:SchemaTable,column?:Column,field?:Field) {
    const source=table && column?table.relation+'.'+column.name:'';
    const terms=normalize([name,group,group+'.'+(field?.label??name),column?.label,field?.id,field?.sqlReference,
      table?.label,table?.schema && table.schema+'.'+source,source].filter(Boolean).join(' '));
    entries.push({id,name,group,table,column,field,source,terms});
  }
  for(const field of objectPickerFields(catalog.fields)){
    const physical=field.technical;
    const table=physical && catalog.tables.find(t=>t.schema===physical.schema && t.relation===physical.table);
    const column=table?.columns.find(c=>c.name===physical?.column);
    if(column)published.add(column);
    add(field.id,field.outputLabel??field.label,catalog.entities[field.entity],table,column,field);
  }
  for(const table of catalog.tables){
    for(const column of table.columns){
      if(!published.has(column))add('source:'+table.id+':'+column.name,column.name,table.label,table,column);
    }
  }
  return entries;
}

export function searchFields(entries:ModelField[],search:string) {
  const query=normalize(search);
  if(!query)return entries;
  const terms=query.includes('.')?[query]:query.split(' ');
  const matches=entries.filter(entry=>terms.every(term=>entry.terms.includes(term)));
  const exact=(entry:ModelField)=>normalize(entry.name)===query || normalize(entry.source)===query;
  return matches.sort((a,b)=>Number(exact(b))-Number(exact(a)));
}

export function rolePath(roleId:string,root:string,relationships:Relationship[]):Relationship[]|undefined {
  const path:Relationship[]=[];
  while(roleId!==root){
    const role=relationships.find(r=>r.id===roleId);
    if(!role || path.includes(role))return undefined;
    path.unshift(role);
    roleId=role.fromRole??role.from;
  }
  return path;
}

export function joinKeys(role:Relationship,tables:SchemaTable[]) {
  const quote=(name:string)=>'"'+name.replace(/"/g,'""')+'"';
  const from=tables.find(t=>t.id===role.from),to=tables.find(t=>t.id===role.to);
  if(!from || !to || !role.pairs.length || role.pairs.some(([left,right])=>!left || !right))return undefined;
  return role.pairs.map(([left,right])=>quote(from.relation)+'.'+quote(left)+' = '+quote(to.relation)+'.'+quote(right)).join('\nAND ');
}
