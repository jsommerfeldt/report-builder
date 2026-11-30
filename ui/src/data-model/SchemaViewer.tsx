import React,{useRef,useState} from 'react';
import {Catalog,Relationship,SchemaTable,schemaTableName,TableId} from '../client';
import {entityIcon,Icon} from '../shared/Icon';
import {ModelGraph} from './ModelGraph';
import './schema.css';

function TableDetails({table,tables,relationships,select,technicalNames}:{
  table:SchemaTable;tables:SchemaTable[];relationships:Relationship[];select(id:TableId):void;technicalNames:boolean;
}) {
  const heading=useRef<HTMLHeadingElement>(null);
  const name=schemaTableName(table,technicalNames);
  const technicalName=schemaTableName(table,true);
  const nearby=relationships.filter(role=>role.from===table.id || role.to===table.id);
  const foreignKeys=nearby.filter(role=>role.kind==='membership'?role.to===table.id:role.from===table.id);
  const primaryCount=table.columns.filter(column=>column.primaryKey).length;
  function inspect(id:TableId) {
    select(id);
    heading.current?.focus({preventScroll:true});
  }
  return <aside className="schema-details" aria-labelledby="schema-detail-name">
    <header className="schema-detail-header">
      <Icon name={entityIcon(table.icon??table.id)} size={18}/>
      <h2 ref={heading} id="schema-detail-name" tabIndex={-1} aria-live="polite" title={technicalName}>{name}</h2>
      <span className="schema-column-count">{table.columns.length} columns</span>
    </header>
    {table.schema && nearby.length>0 && <details className="schema-roles">
      <summary>Relationships <span>{nearby.length}</span></summary>
      <ul>{nearby.map(role=>{
        const target=tables.find(t=>t.id===(role.from===table.id?role.to:role.from));
        if(!target)return null;
        const pairs=role.pairs.map(([left,right])=>left+' → '+right).join(', ');
        return <li key={role.id}><button type="button" className="text-action"
          aria-label={role.label+' relationship. Inspect '+schemaTableName(target,technicalNames)}
          onClick={()=>inspect(target.id)}>
          {role.label}<Icon name="arrow" size={12}/>
        </button><span title={pairs}>{role.kind==='membership'?'Membership':role.optional?'Many to zero or one':'Many to one'}</span></li>;
      })}</ul>
    </details>}
    <table className="schema-columns" aria-label={'Columns in '+name}>
      <thead><tr><th scope="col">Column</th><th scope="col">Type</th></tr></thead>
      <tbody>{table.columns.map(column=>{
        const keys=foreignKeys.filter(role=>role.pairs.some(pair=>pair[role.kind==='membership'?1:0]===column.name));
        const rawName=[table.schema,table.relation,column.name].filter(Boolean).map(part=>'['+part+']').join('.');
        return <tr key={column.name}>
          <td><div className="schema-column-name">
            <span className="schema-column-label" title={rawName}>{technicalNames?column.name:column.label}</span>
            {column.primaryKey && <abbr className="schema-key" title={primaryCount>1?'Part of the composite primary key':'Primary key'}>PK</abbr>}
            {column.reportingKey && <abbr className="schema-key" title="Reporting key checked for uniqueness">RK</abbr>}
            {keys.map(role=>{
              const target=tables.find(item=>item.id===(role.kind==='membership'?role.from:role.to));
              if(!target)return null;
              const targetName=schemaTableName(target,technicalNames);
              const roleName=table.schema?' ('+role.label+')':'';
              const keyTitle=role.evidence==='declared'?'Declared join to ':'Foreign key to ';
              return <button key={role.id} type="button" className="schema-key" title={keyTitle+targetName+roleName}
                aria-label={'Inspect join to '+targetName+roleName} onClick={()=>inspect(target.id)}>
                {role.evidence==='declared'?'Join':'FK'}<Icon name="arrow" size={10}/>
              </button>;
            })}
          </div></td>
          <td>{column.type}</td>
        </tr>;
      })}</tbody>
    </table>
  </aside>;
}

export function SchemaViewer({catalog,title}:{catalog:Catalog;title?:string}) {
  const tables=catalog.tables;
  const root=catalog.root??tables[0]?.id;
  const [selectedId,select]=useState<TableId>(root??'');
  const [technicalNames,setTechnicalNames]=useState(false);
  const selected=tables.find(table=>table.id===selectedId)??tables[0];
  if(!selected || !root)return <p className="schema-main muted">This model has no available tables.</p>;
  const label=catalog.label??tables.find(table=>table.id===root)?.label??'Dataset';
  const relationships=catalog.relationships??tables.flatMap(table=>table.columns.flatMap(column=>column.references?[{
    id:table.id+'.'+column.name,from:table.id,to:column.references,label:column.label,
    pairs:[[column.name,'']] as [string,string][],kind:'one' as const,optional:false,
  }]:[]));
  return <div className="schema-main" data-technical-names={technicalNames}>
    {title && <h1 className="schema-title">{title}</h1>}
    <div className="schema-workbench">
      <section className="schema-map-panel" aria-labelledby="schema-map-title">
        <header className="schema-map-header">
          <div><h2 id="schema-map-title">{label} Data Model</h2>
            <p>Select a table to review its columns, data types, and keys.</p></div>
          <div className="schema-controls">
            <label className="schema-picker">Table
              <select value={selected.id} title={schemaTableName(selected,technicalNames)} onChange={e=>select(e.target.value)}>
                {tables.map(table=><option key={table.id} value={table.id}>{schemaTableName(table,technicalNames)}</option>)}
              </select>
            </label>
            <label className="schema-name-toggle">Technical names
              <button type="button" role="switch" className="switch" aria-label="Technical names" aria-checked={technicalNames}
                onClick={()=>setTechnicalNames(on=>!on)}><span/></button>
            </label>
          </div>
        </header>
        <ModelGraph tables={tables} root={root} relationships={relationships} label={label}
          selected={selected.id} select={select} technicalNames={technicalNames}/>
      </section>
      <TableDetails table={selected} tables={tables} relationships={relationships} select={select} technicalNames={technicalNames}/>
    </div>
  </div>;
}
