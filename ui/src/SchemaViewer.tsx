import React,{useState} from 'react';
import {Icon} from './Icon';
import {SalesModel3D} from './SalesModel3D';
import {dimensions,joins,salesGrain,TableId,tableIds,tables} from './schemaModel';
import './schema.css';

interface Selection {selected:TableId; select(id:TableId):void}

function JoinDetails({selected,select}:Selection) {
  if(selected==='sales')return <section>
    <h3>Foreign keys</h3>
    <ul className="schema-join-list">{dimensions.map(id=><li key={id}>
      <button type="button" onClick={()=>select(id)} aria-label={'Inspect join to '+tables[id].relation}>
        <code>{joins[id].key}</code><span>{tables[id].relation}</span><Icon name="arrow" size={12}/>
      </button>
    </li>)}</ul>
  </section>;
  const key=joins[selected].key;
  return <section>
    <h3>Join to Sales</h3>
    <pre className="schema-sql">{'FROM fact_sales s\nLEFT JOIN '+tables[selected].relation+' d\n  ON s.'+key+' = d.'+key}</pre>
    <p className="schema-cardinality">{joins[selected].description}</p>
  </section>;
}

function TableDetails({selected,select}:Selection) {
  const table=tables[selected];
  const tableType=selected==='sales'?'Fact table':'Dimension table';
  return <aside className="schema-details" aria-labelledby="schema-detail-name">
    <header className="schema-detail-header">
      <span className="schema-detail-icon"><Icon name={selected} size={22}/></span>
      <div>
        <span className="schema-detail-type">{tableType}</span>
        <h2 id="schema-detail-name" aria-live="polite">{table.relation}</h2>
      </div>
    </header>
    <p className="schema-description">{table.description}</p>
    <section>
      <h3>{selected==='sales'?'Composite row key':'Primary key'}</h3>
      <div className="schema-key-list">{(selected==='sales'?salesGrain:[joins[selected].key]).map(key=><code key={key}>{key}</code>)}</div>
    </section>
    <section>
      <h3>Example columns</h3>
      <dl className="schema-attributes">
        {table.columns.map(([column,type])=><div key={column}>
          <dt><code>{column}</code></dt><dd>{type}</dd>
        </div>)}
      </dl>
    </section>
    <JoinDetails selected={selected} select={select}/>
  </aside>;
}

export function SchemaViewer({title}:{title?:string}) {
  const [selected,select]=useState<TableId>('sales');
  return <div className="schema-main">
    <header className="schema-intro">
      {title && <h1>{title}</h1>}
      <p>Illustrative sales model</p>
    </header>
    <div className="schema-workbench">
      <section className="schema-map-panel" aria-labelledby="schema-map-title">
        <header className="schema-map-header">
          <div><h2 id="schema-map-title">3D relationship model</h2>
            <p>Drag to orbit. Scroll to zoom.</p></div>
          <label className="schema-picker">Table
            <select value={selected} onChange={e=>select(e.target.value as TableId)}>
              {tableIds.map(id=><option key={id} value={id}>{tables[id].name}</option>)}
            </select>
          </label>
        </header>
        <SalesModel3D selected={selected} select={select}/>
      </section>
      <TableDetails selected={selected} select={select}/>
    </div>
  </div>;
}
