import React,{useRef,useState} from 'react';
import {SchemaTable,schemaTableName,TableId} from './client';
import {Icon} from './Icon';
import {SalesModel3D} from './SalesModel3D';
import './schema.css';

function TableDetails({table,tables,select,technicalNames}:{
  table:SchemaTable;tables:SchemaTable[];select(id:TableId):void;technicalNames:boolean;
}) {
  const heading=useRef<HTMLHeadingElement>(null);
  const name=schemaTableName(table,technicalNames);
  return <aside className="schema-details" aria-labelledby="schema-detail-name">
    <header className="schema-detail-header">
      <Icon name={table.id} size={18}/>
      <h2 ref={heading} id="schema-detail-name" tabIndex={-1} aria-live="polite" title={table.relation}>{name}</h2>
      <span className="schema-column-count">{table.columns.length} columns</span>
    </header>
    <table className="schema-columns" aria-label={'Columns in '+name}>
      <thead><tr><th scope="col">Column</th><th scope="col">Type</th></tr></thead>
      <tbody>{table.columns.map(column=>{
        const target=column.references && tables.find(item=>item.id===column.references);
        const targetName=target && schemaTableName(target,technicalNames);
        return <tr key={column.name}>
          <td><div className="schema-column-name">
            <span className="schema-column-label" title={`[${table.relation}].[${column.name}]`}>
              {technicalNames?column.name:column.label}
            </span>
            {column.primaryKey && <abbr className="schema-key" title={table.id==='sales'?'Part of the composite primary key':'Primary key'}>PK</abbr>}
            {target && <button type="button" className="schema-key" title={'Foreign key to '+targetName}
              aria-label={'Inspect join to '+targetName} onClick={()=>{
                select(target.id);heading.current?.focus({preventScroll:true});
              }}>FK<Icon name="arrow" size={10}/></button>}
          </div></td>
          <td>{column.type}</td>
        </tr>;
      })}</tbody>
    </table>
  </aside>;
}

export function SchemaViewer({tables,title}:{tables:SchemaTable[];title?:string}) {
  const [selectedId,select]=useState<TableId>('sales');
  const [technicalNames,setTechnicalNames]=useState(false);
  const selected=tables.find(table=>table.id===selectedId)??tables[0];
  return <div className="schema-main" data-technical-names={technicalNames}>
    {title && <h1 className="schema-title">{title}</h1>}
    <div className="schema-workbench">
      <section className="schema-map-panel" aria-labelledby="schema-map-title">
        <header className="schema-map-header">
          <div><h2 id="schema-map-title">Sales Data Model</h2>
            <p>Select a table to review its columns, data types, and keys.</p></div>
          <div className="schema-controls">
            <label className="schema-picker">Table
              <select value={selected.id} onChange={e=>select(e.target.value as TableId)}>
                {tables.map(table=><option key={table.id} value={table.id}>{schemaTableName(table,technicalNames)}</option>)}
              </select>
            </label>
            <label className="schema-name-toggle">Technical names
              <button type="button" role="switch" className="switch" aria-label="Technical names" aria-checked={technicalNames}
                onClick={()=>setTechnicalNames(on=>!on)}><span/></button>
            </label>
          </div>
        </header>
        <SalesModel3D tables={tables} selected={selected.id} select={select} technicalNames={technicalNames}/>
      </section>
      <TableDetails table={selected} tables={tables} select={select} technicalNames={technicalNames}/>
    </div>
  </div>;
}
