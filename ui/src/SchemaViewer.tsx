import React,{useState} from 'react';
import {Icon} from './Icon';
import {SalesModel3D} from './SalesModel3D';
import {dimensions,joins,salesGrain,TableId,tableIds,tables} from './schemaModel';
import {WorkspaceBar} from './WorkspaceBar';
import './schema.css';

const mapPositions:Record<TableId,readonly [number,number]>={
  sales:[50,50],customer:[21,24],product:[79,24],warehouse:[21,76],trip:[79,76],
};
interface Selection {selected:TableId; select(id:TableId):void}

function RelationshipMap({selected,select}:Selection) {
  return <div className="relationship-map" role="group" aria-label="Sales relationship map">
    <svg className="schema-wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {dimensions.map(id=>{
        const [x,y]=mapPositions[id];
        const bend=(x+50)/2;
        const path='M50 50 C'+bend+' 50 '+bend+' '+y+' '+x+' '+y;
        return <g key={id} data-active={selected==='sales' || selected===id}>
          <path className="schema-wire" d={path} vectorEffect="non-scaling-stroke"/>
          <path className="schema-wire-hit" d={path} vectorEffect="non-scaling-stroke" onClick={()=>select(id)}/>
        </g>;
      })}
    </svg>
    {tableIds.map(id=>{
      const table=tables[id], [x,y]=mapPositions[id];
      return <button key={id} type="button" className="schema-node" data-table={id} aria-pressed={selected===id}
        aria-label={'Explore '+table.name} style={{left:x+'%',top:y+'%'}} onClick={()=>select(id)}>
        <span className="schema-node-icon"><Icon name={id} size={20}/></span>
        <span className="schema-node-copy"><strong>{table.name}</strong><small>{table.caption}</small></span>
      </button>;
    })}
  </div>;
}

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

function TableDetails({selected,select,technical}:Selection & {technical:boolean}) {
  const table=tables[selected];
  const tableType=selected==='sales'?'Fact table':'Dimension table';
  return <aside className="schema-details" aria-labelledby="schema-detail-name">
    <header className="schema-detail-header">
      <span className="schema-detail-icon"><Icon name={selected} size={22}/></span>
      <div>
        <span className="schema-detail-type">{technical?tableType:'Table details'}</span>
        <h2 id="schema-detail-name" aria-live="polite">{technical?table.relation:table.name}</h2>
      </div>
    </header>
    <p className="schema-description">{table.description}</p>
    {technical && <section>
      <h3>{selected==='sales'?'Composite row key':'Primary key'}</h3>
      <div className="schema-key-list">{(selected==='sales'?salesGrain:[joins[selected].key]).map(key=><code key={key}>{key}</code>)}</div>
    </section>}
    <section>
      <h3>{technical?'Example columns':'Example record'}</h3>
      <dl className={'schema-attributes'+(technical?' technical':'')}>
        {table.columns.map(([label,column,type,example])=><div key={column}>
          <dt>{technical?<code>{column}</code>:label}</dt><dd>{technical?type:example}</dd>
        </div>)}
      </dl>
    </section>
    {technical?<JoinDetails selected={selected} select={select}/>:<section className="schema-question">
      <h3>A question you can answer</h3><p>{table.question}</p>
    </section>}
  </aside>;
}

export function SchemaViewer() {
  const [technical,setTechnical]=useState(false);
  const [selected,select]=useState<TableId>('sales');
  return <div className="schema-page">
    <WorkspaceBar/>
    <main className="schema-main">
      <header className="schema-intro">
        <div><h1>Schema viewer</h1><p>An illustrative sales model with fictional example records.</p></div>
        <div className="schema-modes" role="group" aria-label="Schema view">
          <button type="button" aria-pressed={!technical} onClick={()=>setTechnical(false)}><Icon name="schema" size={15}/>Simple</button>
          <button type="button" aria-pressed={technical} onClick={()=>setTechnical(true)}><Icon name="product" size={16}/>Technical 3D</button>
        </div>
      </header>
      <div className="schema-workbench">
        <section className="schema-map-panel" aria-labelledby="schema-map-title">
          <header className="schema-map-header">
            <div><h2 id="schema-map-title">{technical?'3D relationship model':'Sales relationships'}</h2>
              <p>{technical?'Drag to orbit. Scroll to zoom.':'Select a table or connection to explore it.'}</p></div>
            <label className="schema-picker">Table
              <select value={selected} onChange={e=>select(e.target.value as TableId)}>
                {tableIds.map(id=><option key={id} value={id}>{tables[id].name}</option>)}
              </select>
            </label>
          </header>
          {technical?<SalesModel3D selected={selected} select={select}/>:<>
            <RelationshipMap selected={selected} select={select}/>
            <div className="schema-map-note"><Icon name="schema" size={17}/>
              <p>{selected==='sales'?'Many sales can share the same customer, product, trip or warehouse.':joins[selected].description}</p>
            </div>
          </>}
        </section>
        <TableDetails selected={selected} select={select} technical={technical}/>
      </div>
    </main>
  </div>;
}
