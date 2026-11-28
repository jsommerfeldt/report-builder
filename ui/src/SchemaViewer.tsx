import React,{useRef,useState} from 'react';
import type {SchemaTable,TableId} from './client';
import {Icon} from './Icon';
import {SalesModel3D} from './SalesModel3D';
import './schema.css';

function TableDetails({table,tables,select}:{table:SchemaTable;tables:SchemaTable[];select(id:TableId):void}) {
  const heading=useRef<HTMLHeadingElement>(null);
  return <aside className="schema-details" aria-labelledby="schema-detail-name">
    <header className="schema-detail-header">
      <Icon name={table.id} size={18}/>
      <h2 ref={heading} id="schema-detail-name" tabIndex={-1} aria-live="polite">{table.relation}</h2>
      <span className="schema-column-count">{table.columns.length} columns</span>
    </header>
    <table className="schema-columns" aria-label={'Columns in '+table.relation}>
      <thead><tr><th scope="col">Column</th><th scope="col">Type</th></tr></thead>
      <tbody>{table.columns.map(column=>{
        const target=column.references && tables.find(item=>item.id===column.references);
        return <tr key={column.name}>
          <td><div className="schema-column-name">
            <code>{column.name}</code>
            {column.primaryKey && <abbr className="schema-key" title={table.id==='sales'?'Part of the composite primary key':'Primary key'}>PK</abbr>}
            {target && <button type="button" className="schema-key" title={'Foreign key to '+target.relation}
              aria-label={'Inspect join to '+target.relation} onClick={()=>{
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
  const selected=tables.find(table=>table.id===selectedId)??tables[0];
  return <div className="schema-main">
    {title && <h1 className="schema-title">{title}</h1>}
    <div className="schema-workbench">
      <section className="schema-map-panel" aria-labelledby="schema-map-title">
        <header className="schema-map-header">
          <div><h2 id="schema-map-title">3D relationship model</h2>
            <p>Drag to orbit. Scroll to zoom.</p></div>
          <label className="schema-picker">Table
            <select value={selected.id} onChange={e=>select(e.target.value as TableId)}>
              {tables.map(table=><option key={table.id} value={table.id}>{table.label}</option>)}
            </select>
          </label>
        </header>
        <SalesModel3D tables={tables} selected={selected.id} select={select}/>
      </section>
      <TableDetails table={selected} tables={tables} select={select}/>
    </div>
  </div>;
}
