import React,{useEffect,useRef,useState} from 'react';
import {Catalog,CustomField,request} from '../../client';

const formats:Record<CustomField['format'],string>={
  quantity:'Number',currency:'Currency',percent:'Percent',text:'Text',date:'Date',datetime:'Date and time',
};

export function CustomFieldEditor({catalog,initial,formatLocked,onApply,onCancel}:{
  catalog:Catalog; initial?:CustomField; formatLocked:boolean; onApply(field:CustomField):void; onCancel():void;
}) {
  const [name,setName]=useState(initial?.name??'');
  const [expression,setExpression]=useState(initial?.expression??'');
  const [format,setFormat]=useState<CustomField['format']>(initial?.format??'quantity');
  const [error,setError]=useState('');
  const [checking,setChecking]=useState(false);
  const input=useRef<HTMLTextAreaElement>(null);
  const requestRef=useRef<AbortController|null>(null);
  useEffect(()=>()=>requestRef.current?.abort(),[]);
  const fields=catalog.fields.filter(field=>field.sqlReference);
  const numeric=fields.find(field=>field.measure)?.sqlReference;
  function insert(reference:string) {
    const editor=input.current;
    if(!reference || !editor)return;
    const {selectionStart:start,selectionEnd:end}=editor;
    const next=expression.slice(0,start)+reference+expression.slice(end);
    if(next.length>2000)return;
    setExpression(next);
    requestAnimationFrame(()=>{
      editor.focus();
      editor.setSelectionRange(start+reference.length,start+reference.length);
    });
  }
  async function apply() {
    const controller=new AbortController();
    requestRef.current=controller;
    setChecking(true);
    setError('');
    try {
      const field=await request<CustomField>('custom-field','POST',{source:catalog.id??catalog.starter.source,
        catalogRevision:catalog.revision,name,format,expression},controller.signal);
      if(!controller.signal.aborted)onApply(field);
    } catch (e) {
      if(!controller.signal.aborted)setError(e instanceof Error?e.message:'The expression could not be checked.');
    } finally {
      if(!controller.signal.aborted)setChecking(false);
    }
  }
  return <form className="measure-editor custom-field-editor" onSubmit={e=>{e.preventDefault();if(!checking)void apply();}}>
    <div className="measure-form-body">
      <div className="custom-field-settings">
        <label>Field name<input autoFocus required value={name} maxLength={80} placeholder="New custom field"
          onChange={e=>setName(e.currentTarget.value)}/></label>
        <label>Result format<select value={format} disabled={formatLocked}
          title={formatLocked?'Remove filters on this field to change its format.':undefined}
          onChange={e=>setFormat(e.currentTarget.value as CustomField['format'])}>
          {Object.entries(formats).map(([value,label])=><option value={value} key={value}>{label}</option>)}
        </select></label>
      </div>
      <label className="custom-field-expression">SQL expression
        <textarea ref={input} required spellCheck={false} rows={5} maxLength={2000} value={expression}
          onChange={e=>setExpression(e.currentTarget.value)} aria-describedby="custom-sql-hint"/>
      </label>
      <label className="custom-field-insert"><span className="sr-only">Insert a column</span>
        <select value="" onChange={e=>insert(e.currentTarget.value)}>
          <option value="">Insert a column…</option>
          {fields.map(field=><option key={field.id} value={field.sqlReference}>
            {catalog.entities[field.entity]} · {field.label} ({field.technical?.column})
          </option>)}
        </select>
      </label>
      <p id="custom-sql-hint" className="hint">Enter one PostgreSQL expression.
        {numeric && <> Use <code>{numeric} * 2</code> to calculate each row or <code>SUM({numeric})</code> to summarize.</>}
      </p>
      {error && <p className="alert" role="alert">{error}</p>}
    </div>
    <div className="field-pane-actions measure-editor-actions">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={checking || !name.trim() || !expression.trim()}>
        {checking?'Checking…':initial?'Apply changes':'Add field'}
      </button>
    </div>
  </form>;
}
