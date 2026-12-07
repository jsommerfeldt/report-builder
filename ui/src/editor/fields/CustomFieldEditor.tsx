import React,{useEffect,useRef,useState} from 'react';
import {AggregateTerm,aggregationLabels,Catalog,CustomField,Formula,MeasureFormat,MeasureOperator,ReportClient,resultLabel} from '../../client';
import {Icon} from '../../shared/Icon';
import {isNumericFilterValue} from '../filters/ValuePicker';
import {DisplayFormatChoices} from './DisplayFormatChoices';
import {defaultAggregation,defaultMeasureFormat,measureAggregations} from './measureConversion';

const numericFormats:Record<MeasureFormat,string>={
  quantity:'Number',currency:'Currency ($)',percent:'Percent (%)',
};
const sqlFormats:Record<CustomField['format'],string>={
  ...numericFormats,text:'Text',date:'Date',datetime:'Date and time',
};
const operations:Record<MeasureOperator,string>={
  '+':'+ Add','-':'− Subtract','*':'× Multiply by','/':'÷ Divide by',
};

export function CustomFieldEditor({catalog,client,initial,allowSql,formatLocked,onApply,onCancel}:{
  catalog:Catalog; client:Pick<ReportClient,'validateCustom'>; initial?:Formula; allowSql:boolean;
  formatLocked:boolean; onApply(field:Formula):void; onCancel():void;
}) {
  const savedSql=initial && 'expression' in initial?initial:undefined;
  const savedMeasure=initial && !('expression' in initial)?initial:undefined;
  const savedRight=savedMeasure?.right;
  const retained=[savedMeasure?.left.field,savedRight && 'field' in savedRight?savedRight.field:undefined];
  const fields=catalog.fields.filter(field=>((!field.aliasOf && !field.replacedBy) || retained.includes(field.id)) &&
    measureAggregations(field).length);
  const tables=[...new Set(fields.map(field=>field.entity))];
  const defaultField=fields.find(field=>field.measure)??fields[0];
  const [sqlMode,setSqlMode]=useState(!!savedSql);
  const [name,setName]=useState(initial?.name??'');
  const [expression,setExpression]=useState(savedSql?.expression??'');
  const [format,setFormat]=useState(initial?.format);
  const [left,setLeft]=useState<AggregateTerm|undefined>(savedMeasure?.left??
    (defaultField && {field:defaultField.id,aggregation:defaultAggregation(defaultField)}));
  const [withOperation,setWithOperation]=useState(!!savedMeasure?.operator);
  const [operator,setOperator]=useState<MeasureOperator>(savedMeasure?.operator??'+');
  const [right,setRight]=useState<AggregateTerm|undefined>(savedRight && 'field' in savedRight?savedRight:undefined);
  const [useNumber,setUseNumber]=useState(!!savedRight && 'constant' in savedRight);
  const [number,setNumber]=useState(savedRight && 'constant' in savedRight?savedRight.constant:'');
  const [error,setError]=useState('');
  const [checking,setChecking]=useState(false);
  const input=useRef<HTMLTextAreaElement>(null);
  const requestRef=useRef<AbortController|null>(null);
  useEffect(()=>()=>requestRef.current?.abort(),[]);

  const firstField=fields.find(field=>field.id===left?.field);
  const defaultFormat=firstField && left?defaultMeasureFormat(firstField,left.aggregation):'quantity';
  const guidedFormat=format==='quantity' || format==='currency' || format==='percent'?format:defaultFormat;
  const sqlFormat=format??guidedFormat;
  const validNumber=isNumericFilterValue(number);
  const operand=useNumber?(validNumber?{constant:number.trim()}:undefined):fields.some(field=>field.id===right?.field)?right:undefined;
  const valid=!!name.trim() && (sqlMode?!!expression.trim():!!firstField && (!withOperation || !!operand));
  const sqlFields=sqlMode?catalog.fields.filter(field=>field.sqlReference && !field.replacedBy):[];
  const example=sqlFields.find(field=>field.measure && (field.aggregations?.includes('sum')??true))?.sqlReference;

  function termInputs(term:AggregateTerm|undefined,change:(term:AggregateTerm)=>void,second=false) {
    const field=fields.find(item=>item.id===term?.field);
    return <div className="measure-input-pair">
      <label>{second?'Second field':'Field'}
        <select value={field?.id??''} onChange={event=>{
          const next=fields.find(item=>item.id===event.currentTarget.value);
          if(next)change({field:next.id,aggregation:term && measureAggregations(next).includes(term.aggregation)?
            term.aggregation:defaultAggregation(next)});
        }}>
          <option value="" disabled>Choose a field</option>
          {tables.map(table=><optgroup key={table} label={catalog.entities[table]??table}>
            {fields.filter(item=>item.entity===table).map(item=><option key={item.id} value={item.id}>{resultLabel(item)}</option>)}
          </optgroup>)}
        </select>
      </label>
      <label>Summarize by
        <select aria-label={second?'Summarize second field by':undefined} disabled={!field} value={term?.aggregation??''}
          onChange={event=>{if(term)change({...term,aggregation:event.currentTarget.value as AggregateTerm['aggregation']});}}>
          {!field && <option value="">Choose a field</option>}
          {field && measureAggregations(field).map(method=><option key={method} value={method}>{aggregationLabels[method]}</option>)}
        </select>
      </label>
    </div>;
  }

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

  async function apply(event:React.FormEvent) {
    event.preventDefault();
    if(!valid || checking)return;
    if(!sqlMode){
      if(!left)return;
      const measure={name:name.trim(),format:guidedFormat,left};
      onApply(withOperation && operand?{...measure,operator,right:operand}:measure);
      return;
    }
    const controller=new AbortController();
    requestRef.current=controller;
    setChecking(true);
    setError('');
    try {
      const field=await client.validateCustom({source:catalog.id??catalog.starter.source,
        catalogRevision:catalog.revision,name,format:sqlFormat,expression},controller.signal);
      if(!controller.signal.aborted)onApply(field);
    } catch (e) {
      if(!controller.signal.aborted)setError(e instanceof Error?e.message:'The expression could not be checked.');
    } finally {
      if(!controller.signal.aborted)setChecking(false);
    }
  }

  return <form className="measure-editor custom-field-editor" aria-label="Custom column" onSubmit={event=>{void apply(event);}}
    onKeyDown={event=>{if(event.key==='Escape' && !event.nativeEvent.isComposing){event.preventDefault();onCancel();}}}>
    <div className="measure-form-body">
      <div className="measure-identity">
        <div className="measure-identity-heading">
          <label htmlFor="custom-field-name">Field name</label>
          {allowSql && !initial && <button type="button" className="text-action" disabled={checking}
            onClick={()=>{setSqlMode(!sqlMode);setError('');}}>{sqlMode?'Build formula':'Write SQL'}</button>}
        </div>
        <input id="custom-field-name" autoFocus required value={name} maxLength={80} placeholder="New custom field"
          onChange={event=>setName(event.currentTarget.value)}/>
      </div>
      {sqlMode?<DisplayFormatChoices formats={sqlFormats} value={sqlFormat} onChange={setFormat}
        disabledReason={formatLocked?'Remove filters on this field to change its format.':undefined}/>:
        <DisplayFormatChoices formats={numericFormats} value={guidedFormat} onChange={setFormat}/>}
      {sqlMode ? <>
        <label className="custom-field-expression">SQL expression
          <textarea ref={input} required spellCheck={false} rows={5} maxLength={2000} value={expression}
            onChange={event=>setExpression(event.currentTarget.value)} aria-describedby="custom-sql-hint"/>
        </label>
        <label className="custom-field-insert"><span className="sr-only">Insert a column</span>
          <select value="" onChange={event=>insert(event.currentTarget.value)}>
            <option value="">Insert a column…</option>
            {sqlFields.map(field=><option key={field.id} value={field.sqlReference}>
              {catalog.entities[field.entity]} · {field.label} ({field.technical?.column})
            </option>)}
          </select>
        </label>
        <p id="custom-sql-hint" className="hint">Enter one PostgreSQL expression.
          {example && <> Use <code>{example} * 2</code> to calculate each row or <code>SUM({example})</code> to summarize.</>}
        </p>
      </> : <>
        {termInputs(left,setLeft)}
        <button type="button" className="text-action calculation-operation" aria-expanded={withOperation}
          aria-controls={withOperation?'calculation-operation':undefined} onClick={()=>setWithOperation(!withOperation)}>
          <Icon name={withOperation?'close':'plus'} size={14}/>{withOperation?'Remove operation':'Add operation'}
        </button>
        {withOperation && <div className="measure-combination" id="calculation-operation">
          <div className="measure-operation-row">
            <label>Operation<select value={operator} onChange={event=>setOperator(event.currentTarget.value as MeasureOperator)}>
              {Object.entries(operations).map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select></label>
            <fieldset><legend>Value type</legend>
              <div className="filter-scope-options">{(['Field','Number'] as const).map(kind=><label key={kind}>
                <input className="sr-only" type="radio" name="measure-operand" checked={useNumber===(kind==='Number')}
                  onChange={()=>setUseNumber(kind==='Number')}/>{kind}</label>)}</div>
            </fieldset>
          </div>
          {useNumber?<label>Number<input inputMode="decimal" placeholder="Enter a number" maxLength={160} value={number}
            aria-invalid={!!number && !validNumber} aria-describedby={number && !validNumber?'measure-number-hint':undefined}
            onChange={event=>setNumber(event.currentTarget.value)}/>
            {number && !validNumber && <small id="measure-number-hint">Enter a number such as 2.5.</small>}
          </label>:termInputs(right,setRight,true)}
        </div>}
      </>}
      {error && <p className="alert" role="alert">{error}</p>}
    </div>
    <div className="field-pane-actions measure-editor-actions">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={!valid || checking}>
        {checking?'Checking…':initial?'Apply changes':'Add field'}
      </button>
    </div>
  </form>;
}
