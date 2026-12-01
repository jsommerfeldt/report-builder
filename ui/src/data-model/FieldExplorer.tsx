import React,{useMemo,useRef,useState} from 'react';
import {Catalog,Relationship} from '../client';
import {Icon} from '../shared/Icon';
import {indexFields,joinKeys,ModelField,rolePath,searchFields} from './fieldIndex';

export interface DatasetActions {
  fields:string[]; editingFilter:boolean; addField(id:string):void; addFilter(id:string):void;
}

function SqlReference({value}:{value:string}) {
  const input=useRef<HTMLInputElement>(null);
  const [feedback,setFeedback]=useState('');
  async function copy(){
    const element=input.current;
    try {
      await navigator.clipboard.writeText(value);
      if(element?.isConnected)setFeedback('Copied');
    } catch {
      if(!element?.isConnected)return;
      element.focus();element.select();
      setFeedback('Press Ctrl+C or ⌘C to copy the selected reference.');
    }
  }
  return <section className="model-detail-section">
    <h4>SQL reference for Add Custom</h4>
    <div className="model-reference">
      <input ref={input} readOnly value={value} aria-label="SQL reference" onFocus={e=>e.currentTarget.select()}/>
      <button type="button" className="secondary-btn" onClick={copy} aria-label="Copy SQL reference">Copy</button>
    </div>
    <span className="model-copy-feedback" role="status">{feedback}</span>
  </section>;
}

function JoinSteps({steps,catalog}:{steps:Relationship[];catalog:Catalog}) {
  return <ol className="model-join-path">{steps.map(step=><li key={step.id}>
    <div className="model-join-heading"><strong>{catalog.entities[step.fromRole??step.from]}</strong>
      <span aria-hidden="true">→</span><strong>{step.label}</strong></div>
    <code>{joinKeys(step,catalog.tables)??'Join keys unavailable'}</code>
  </li>)}</ol>;
}

function FieldDetails({entry,catalog,root,relationships,editor}:{
  entry:ModelField;catalog:Catalog;root:string;relationships:Relationship[];editor?:DatasetActions;
}) {
  const {name,source,table,column,field}=entry;
  const tableLabel=table?.label??entry.group;
  const [chosenRole,setChosenRole]=useState('');
  const tableRoles=relationships.filter(r=>r.to===table?.id).map(r=>({id:r.id,label:r.label}));
  if(table?.id===root)tableRoles.unshift({id:root,label:table.label});
  const role=field?field.role:chosenRole || tableRoles[0]?.id;
  const path=role?rolePath(role,root,relationships):undefined;
  const outgoing=relationships.filter(step=>(step.fromRole??step.from)===role && step.pairs.some(([left])=>left===column?.name));
  const rootLabel=catalog.tables.find(t=>t.id===root)?.label??root;
  const alias=field && catalog.fields.find(f=>f.aliasOf===field.id && editor?.fields.includes(f.id));
  const fieldId=alias?.id??field?.id;
  const added=!!fieldId && !!editor?.fields.includes(fieldId);
  return <article className="model-field-details" aria-label="Field details">
    <header>
      {tableLabel!==name && <span className="model-group">{tableLabel}</span>}
      <h3>{name}</h3>
      {source && <code>{source}</code>}
      <div className="model-field-meta">
        {column && <span>Source type · {column.type}</span>}
        {column?.nullable!==undefined && <span>{column.nullable?'Nullable at source':'Required at source'}</span>}
        {column?.primaryKey && <span>Primary key</span>}
        {column?.reportingKey && <span>Reporting key</span>}
        {!field && <span>Source only</span>}
      </div>
    </header>
    {editor && fieldId && <div className="model-field-actions">
      <button type="button" className="primary-btn" disabled={added} onClick={()=>editor.addField(fieldId)}>
        <Icon name={added?'check':'plus'} size={15}/>{added?'In Fields':'Add to Fields'}
      </button>
      <button type="button" className="secondary-btn" disabled={editor.editingFilter}
        title={editor.editingFilter?'Apply or cancel your current filter first.':undefined}
        onClick={()=>editor.addFilter(fieldId)}><Icon name="filter" size={15}/>Add to Filters</button>
    </div>}
    <section className="model-detail-section">
      <h4>Join path</h4>
      {!field && tableRoles.length>1 && <label className="schema-picker">Relationship role
        <select value={role} onChange={e=>setChosenRole(e.target.value)}>
          {tableRoles.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>}
      {path && path.length>0?<JoinSteps steps={path} catalog={catalog}/>:
        <p>{path?'Stored directly on '+rootLabel+'.':!table && field?'Resolved through an internal lookup.':'Join path unavailable.'}</p>}
      {path?.some(step=>step.kind==='membership') && <p>Filtering checks membership. When grouping, one source row can appear in several groups.</p>}
    </section>
    {outgoing.length>0 && <section className="model-detail-section"><h4>Joins using this column</h4>
      <JoinSteps steps={outgoing} catalog={catalog}/>
    </section>}
    {field?.sqlReference && <SqlReference value={field.sqlReference}/>}
  </article>;
}

const pageSize=60;
export function FieldExplorer({catalog,relationships,root,editor}:{
  catalog:Catalog;relationships:Relationship[];root:string;editor?:DatasetActions;
}) {
  const [search,setSearch]=useState('');
  const [selected,setSelected]=useState('');
  const [limit,setLimit]=useState(pageSize);
  const results=useRef<HTMLDivElement>(null);
  const entries=useMemo(()=>indexFields(catalog),[catalog]);
  const matches=useMemo(()=>searchFields(entries,search),[entries,search]);
  const current=matches.find(entry=>entry.id===selected)??matches[0];
  const visible=matches.slice(0,limit);
  function navigate(e:React.KeyboardEvent<HTMLButtonElement>,index:number){
    const next=e.key==='ArrowDown'?index+1:e.key==='ArrowUp'?index-1:e.key==='Home'?0:e.key==='End'?visible.length-1:undefined;
    if(next===undefined)return;
    e.preventDefault();
    const target=Math.max(0,Math.min(next,visible.length-1));
    setSelected(visible[target].id);
    results.current?.querySelectorAll<HTMLButtonElement>('[role=option]')[target]?.focus();
  }
  return <div className="model-explorer">
    <div className="model-browser">
      <div className="model-search">
        <label className="search"><Icon name="search" size={15}/><input type="search" aria-label="Search model fields"
          placeholder="Search fields or database names" value={search} onChange={e=>{
            setSearch(e.target.value);setSelected('');setLimit(pageSize);
            if(results.current)results.current.scrollTop=0;
          }}/></label>
        <span className="model-match-count" role="status">{matches.length===1?'1 result':matches.length+' results'}</span>
      </div>
      <div ref={results} className="model-results">
        <div role="listbox" aria-label="Model fields">
          {visible.map((entry,index)=><button key={entry.id} type="button" role="option" aria-selected={entry===current}
            tabIndex={entry===current?0:-1} onClick={()=>setSelected(entry.id)} onKeyDown={e=>navigate(e,index)}>
            <span className="model-result-name">{entry.name}{!entry.field && <small>Source only</small>}</span>
            <span className="model-result-source">{entry.source||entry.group}</span>
          </button>)}
        </div>
        {visible.length<matches.length && <button type="button" className="text-action model-more"
          onClick={()=>setLimit(n=>n+pageSize)}>Show more results</button>}
      </div>
    </div>
    {current?<FieldDetails key={current.id} entry={current} catalog={catalog} root={root} relationships={relationships} editor={editor}/>:
      <p className="model-no-results">No matching fields. Try a field, table, or column name.</p>}
  </div>;
}
