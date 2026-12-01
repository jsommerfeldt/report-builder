import React,{useRef,useState} from 'react';
import {Catalog,Field,objectPickerFields,Relationship,SchemaTable,TableId} from '../client';
import {entityIcon,Icon} from '../shared/Icon';
import {ModelGraph} from './ModelGraph';
import {DatasetActions,FieldExplorer} from './FieldExplorer';
import {joinKeys} from './fieldIndex';
import './schema.css';

function TableDetails({table,tables,fields,relationships,select}:{
  table:SchemaTable;tables:SchemaTable[];fields:Field[];relationships:Relationship[];select(id:TableId):void;
}) {
  const heading=useRef<HTMLHeadingElement>(null);
  const name=table.label;
  const nearby=relationships.filter(role=>role.from===table.id || role.to===table.id);
  const foreignKeys=nearby.filter(role=>role.kind==='membership'?role.to===table.id:role.from===table.id);
  const primaryCount=table.columns.filter(column=>column.primaryKey).length;
  const labelsByColumn=new Map<string,Set<string>>();
  for(const field of objectPickerFields(fields)){
    const source=field.technical;
    if(source ? source.schema!==table.schema || source.table!==table.relation :
      table.schema!==undefined || field.entity!==table.id)continue;
    // Snapshot field IDs use the table ID followed by the CSV column name.
    const name=source?.column??field.id.slice(table.id.length+1);
    const labels=labelsByColumn.get(name)??new Set<string>();
    labels.add(field.label);
    labelsByColumn.set(name,labels);
  }
  function inspect(id:TableId) {
    select(id);
    heading.current?.focus({preventScroll:true});
  }
  return <aside className="schema-details" aria-labelledby="schema-detail-name">
    <header className="schema-detail-header">
      <Icon name={entityIcon(table.icon??table.id)} size={18}/>
      <h2 ref={heading} id="schema-detail-name" tabIndex={-1} aria-live="polite">{name}</h2>
      <code>{table.relation}</code>
      <span className="schema-column-count">{table.columns.length} columns</span>
    </header>
    {nearby.length>0 && <details className="schema-roles">
      <summary>Relationships <span>{nearby.length}</span></summary>
      <ul>{nearby.map(role=>{
        const target=tables.find(t=>t.id===(role.from===table.id?role.to:role.from));
        if(!target)return null;
        return <li key={role.id}><button type="button" className="text-action"
          aria-label={role.label+' relationship. Inspect '+target.label}
          onClick={()=>inspect(target.id)}>
          {role.label}<Icon name="arrow" size={12}/>
        </button><span>{role.kind==='membership'?'Membership':role.optional?'Many to zero or one':'Many to one'}</span>
          <code>{joinKeys(role,tables)}</code></li>;
      })}</ul>
    </details>}
    <table className="schema-columns" aria-label={'Columns in '+name}>
      <thead><tr><th scope="col">Column</th><th scope="col">Technical name</th><th scope="col">Type</th></tr></thead>
      <tbody>{table.columns.map(column=>{
        const keys=foreignKeys.filter(role=>role.pairs.some(pair=>pair[role.kind==='membership'?1:0]===column.name));
        return <tr key={column.name}>
          <td>{Array.from(labelsByColumn.get(column.name)??[]).join(', ')}</td>
          <td><div className="schema-column-name">
            <code>{column.name}</code>
            {column.primaryKey && <abbr className="schema-key" title={primaryCount>1?'Part of the composite primary key':'Primary key'}>PK</abbr>}
            {column.reportingKey && <abbr className="schema-key" title="Reporting key checked for uniqueness">RK</abbr>}
            {keys.map(role=>{
              const target=tables.find(item=>item.id===(role.kind==='membership'?role.from:role.to));
              if(!target)return null;
              const targetName=target.label;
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

export function SchemaViewer({catalog,title,editor}:{catalog:Catalog;title?:string;editor?:DatasetActions}) {
  const tables=catalog.tables;
  const root=catalog.root??tables[0]?.id;
  const [selectedId,select]=useState<TableId>(root??'');
  const [map,setMap]=useState(false);
  const selected=tables.find(table=>table.id===selectedId)??tables[0];
  if(!selected || !root)return <p className="schema-main muted">This model has no available tables.</p>;
  const label=catalog.label??tables.find(table=>table.id===root)?.label??'Dataset';
  const relationships=catalog.relationships??tables.flatMap(table=>table.columns.flatMap(column=>column.references?[{
    id:table.id+'.'+column.name,from:table.id,to:column.references,label:column.label,
    pairs:[[column.name,'']] as [string,string][],kind:'one' as const,optional:false,
  }]:[]));
  return <div className="schema-main">
    {title && <h1 className="schema-title">{title}</h1>}
    <header className="model-heading">
      <h2>{label} Data Model</h2>
      <div className="model-views" role="group" aria-label="Data Model views">
        <button type="button" aria-pressed={!map} onClick={()=>setMap(false)}><Icon name="fields" size={15}/>Field explorer</button>
        <button type="button" aria-pressed={map} onClick={()=>setMap(true)}><Icon name="schema" size={15}/>Table map</button>
      </div>
    </header>
    <div hidden={map}><FieldExplorer catalog={catalog} relationships={relationships} root={root} editor={editor}/></div>
    {map && <div className="schema-workbench">
      <section className="schema-map-panel" aria-labelledby="schema-map-title">
        <header className="schema-map-header">
          <div><h2 id="schema-map-title">Table relationships</h2>
            <p>Select a table to review its columns, data types, and keys.</p></div>
          <div className="schema-controls">
            <label className="schema-picker">Table
              <select value={selected.id} title={selected.relation} onChange={e=>select(e.target.value)}>
                {tables.map(table=><option key={table.id} value={table.id}>{table.label} ({table.relation})</option>)}
              </select>
            </label>
          </div>
        </header>
        <ModelGraph tables={tables} root={root} relationships={relationships} label={label}
          selected={selected.id} select={select}/>
      </section>
      <TableDetails table={selected} tables={tables} fields={catalog.fields} relationships={relationships} select={select}/>
    </div>}
  </div>;
}
