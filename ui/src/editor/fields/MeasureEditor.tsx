import React, {useState} from 'react';
import {AggregateTerm, aggregationLabels, Catalog, Field, Measure, MeasureFormat, MeasureOperator, numericAggregations, NumericAggregation,resultLabel,sourceColumn} from '../../client';
import {Icon} from '../../shared/Icon';
import {aggregateName, defaultAggregation, defaultMeasureFormat, measureAggregations} from './measureConversion';
import {DisplayFormatChoices} from './DisplayFormatChoices';
import {isNumericFilterValue} from '../filters/ValuePicker';

interface Props {
  catalog:Catalog;
  source?:Field;
  initial?:Measure;
  replaceLabel?:string;
  onRestore?():void;
  restoreBlocked?:string;
  onApply(measure:Measure):void;
  onCancel():void;
}

const operations:Record<MeasureOperator, string>={
  '+':'+ Add',
  '-':'− Subtract',
  '*':'× Multiply by',
  '/':'÷ Divide by',
};
const displayFormats:Record<MeasureFormat,string>={quantity:'Number',currency:'Currency ($)',percent:'Percent (%)'};

export function MeasureEditor({catalog,source,initial,replaceLabel,onRestore,restoreBlocked,onApply,onCancel}:Props) {
  const original=initial?.right;
  const retained=[source?.id,initial?.left.field,original && 'field' in original?original.field:undefined];
  const fields=catalog.fields.filter(field=>((!field.aliasOf && !field.replacedBy) || retained.includes(field.id)) && measureAggregations(field).length);
  const numericFields=fields.filter(field=>field.measure);
  const startingField=source??numericFields[0]??fields[0];
  const [name,setName]=useState(initial?.name??source?.label??'New measure');
  const [left,setLeft]=useState<AggregateTerm>(initial?.left??{field:startingField.id,aggregation:defaultAggregation(startingField)});
  const [chosenFormat,setFormat]=useState<MeasureFormat|undefined>(initial?.format);
  const firstField=fields.find(field=>field.id===left.field)!;
  const format=chosenFormat??defaultMeasureFormat(firstField,left.aggregation);
  const compound=!!initial?.operator || (!initial && !source);
  const [summarize,setSummarize]=useState(compound || !!initial || !!onRestore);
  const tables=[...new Set(numericFields.map(field=>field.entity))];
  const [operator,setOperator]=useState<MeasureOperator>(initial?.operator??'+');
  const second=initial?.right;
  const [right,setRight]=useState<AggregateTerm>(second && 'field' in second?second:{field:'',aggregation:'sum'});
  const [useNumber,setUseNumber]=useState(!!second && 'constant' in second);
  const [number,setNumber]=useState(second && 'constant' in second?second.constant:'');
  const rightField=numericFields.find(field=>field.id===right.field);
  const validNumber=isNumericFilterValue(number);
  const validOperand=useNumber?validNumber:!!rightField;
  const valid=!summarize || !!name.trim() && (!compound || validOperand);
  const submitLabel=!summarize?'Apply changes':replaceLabel?'Replace '+replaceLabel:initial?'Apply changes':'Add measure';

  function chooseField(id:string) {
    const field=fields.find(item=>item.id===id)!;
    setLeft({field:id,aggregation:measureAggregations(field).includes(left.aggregation)?left.aggregation:defaultAggregation(field)});
  }

  function chooseMethod(method:NumericAggregation) {
    if(!compound && name===aggregateName(firstField,left.aggregation))setName(aggregateName(firstField,method));
    setLeft({...left,aggregation:method});
  }

  function apply(event:React.FormEvent) {
    event.preventDefault();
    if(!valid)return;
    if(!summarize){
      if(!restoreBlocked)(onRestore??onCancel)();
      return;
    }
    const base={name:name.trim(),format,left};
    onApply(compound?{...base,operator,right:useNumber?{constant:number.trim()}:right}:base);
  }

  const nameInput=<input id="measure-name" name="measure-name" autoFocus={compound || !!restoreBlocked}
    required disabled={!summarize} maxLength={80} value={name} onChange={event=>setName(event.target.value)}/>;

  return <form className="measure-editor" data-measure-layout={compound?'compound':'simple'} aria-label="Measure formula" onSubmit={apply}
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();onCancel();}}}>
    <div className="measure-form-body">
      {compound ? <label className="measure-field">Field<select value={left.field} title={resultLabel(firstField)} onChange={event=>chooseField(event.target.value)}>
          {tables.map(table=><optgroup key={table} label={catalog.entities[table]}>
            {numericFields.filter(field=>field.entity===table).map(field=><option key={field.id} value={field.id}>{field.label}</option>)}
          </optgroup>)}
        </select></label> : <>
        <div className="measure-identity">
          <div className="measure-identity-heading">
            <label htmlFor="measure-name">Measure name</label>
            <span className="measure-source" data-measure-source={firstField.id}>{sourceColumn(firstField,catalog.entities)}</span>
          </div>
          {nameInput}
        </div>
        <div className="measure-toggle">
          <span id="measure-summary-label">Summarize</span>
          <button type="button" role="switch" className="switch" aria-labelledby="measure-summary-label"
            aria-checked={summarize} autoFocus={!restoreBlocked} disabled={!!restoreBlocked} aria-describedby={restoreBlocked?'measure-summary-hint':undefined}
            onClick={()=>setSummarize(value=>!value)}><span/></button>
        </div>
        {restoreBlocked && <p id="measure-summary-hint" className="hint">{restoreBlocked}</p>}
      </>}
      {summarize && <>
        <fieldset className="measure-methods">
          <legend className={compound?undefined:'sr-only'}>{compound?'Summarize':'Aggregation method'}</legend>
          <div>{measureAggregations(firstField).map(method=><label key={method} data-method={method}>
            <input className="sr-only" type="radio" name="measure-summary" value={method} checked={left.aggregation===method}
              onChange={()=>chooseMethod(method)}/>
            {aggregationLabels[method]}
            {!compound && left.aggregation===method && <Icon name="check" size={12}/>}
          </label>)}</div>
        </fieldset>
        {compound && <div className="measure-combination">
          <div className="measure-operation-row">
            <label>Operation<select value={operator} onChange={event=>setOperator(event.target.value as MeasureOperator)}>
              {Object.entries(operations).map(([op,label])=><option key={op} value={op}>{label}</option>)}
            </select></label>
            <fieldset><legend>Value type</legend>
              <div className="filter-scope-options">{(['Field','Number'] as const).map(kind=><label key={kind}>
                <input className="sr-only" type="radio" name="measure-operand" checked={useNumber===(kind==='Number')}
                  onChange={()=>setUseNumber(kind==='Number')}/>{kind}
              </label>)}</div>
            </fieldset>
          </div>
          {useNumber?<label>Number<input inputMode="decimal" placeholder="Enter a number" maxLength={160} value={number}
            aria-invalid={!!number && !validNumber} aria-describedby={number && !validNumber?'measure-number-hint':undefined}
            onChange={event=>setNumber(event.target.value)}/>
            {number && !validNumber && <small id="measure-number-hint">Enter a number such as 2.5.</small>}
          </label>:<div className="measure-input-pair">
            <label>Second field<select value={right.field} title={rightField && resultLabel(rightField)} onChange={event=>{
              const field=numericFields.find(f=>f.id===event.target.value)!;
              const aggregation=measureAggregations(field).includes(right.aggregation)?right.aggregation:defaultAggregation(field);
              setRight({field:field.id,aggregation});
            }}>
              <option value="" disabled>Choose a field</option>
              {numericFields.map(field=><option key={field.id} value={field.id}>{resultLabel(field)}</option>)}
            </select></label>
            <label>Summarize by<select value={right.aggregation} onChange={event=>setRight({...right,aggregation:event.target.value as NumericAggregation})}>
              {(rightField?measureAggregations(rightField):numericAggregations).map(method=><option key={method} value={method}>{aggregationLabels[method]}</option>)}
            </select></label>
          </div>}
        </div>}
        {compound && <label className="measure-field" htmlFor="measure-name">Measure name{nameInput}</label>}
        <DisplayFormatChoices formats={displayFormats} value={format} onChange={setFormat}/>
      </>}
    </div>
    <div className="field-pane-actions measure-editor-actions">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={!valid} title={submitLabel}><span>{submitLabel}</span></button>
    </div>
  </form>;
}
