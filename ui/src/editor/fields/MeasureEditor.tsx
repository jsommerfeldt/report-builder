import React, {useState} from 'react';
import {AggregateTerm, aggregationLabels, Catalog, Field, Measure, MeasureFormat, MeasureOperator, numericAggregations, NumericAggregation,resultLabel} from '../../client';
import {Icon} from '../../shared/Icon';
import {defaultAggregation, defaultMeasureFormat, measureAggregations} from './measureConversion';
import {isNumericFilterValue} from '../filters/ValuePicker';

interface Props {
  catalog:Catalog;
  source?:Field;
  initial?:Measure;
  replaceLabel?:string;
  groupingFields:string[];
  onApply(measure:Measure):void;
  onCancel():void;
}

const operations:Record<MeasureOperator, {label:string; symbol:string; spoken:string}>={
  '+':{label:'Add',symbol:'+',spoken:'plus'},
  '-':{label:'Subtract',symbol:'−',spoken:'minus'},
  '*':{label:'Multiply by',symbol:'×',spoken:'times'},
  '/':{label:'Divide by',symbol:'÷',spoken:'divided by'},
};

function termLabel(field:Field, method:NumericAggregation) {
  const label=resultLabel(field);
  if(method==='unique')return 'Count of different '+label+' values';
  if(method==='count')return 'Count of nonblank '+label+' values';
  return aggregationLabels[method]+' of '+label;
}

export function MeasureEditor({catalog,source,initial,replaceLabel,groupingFields,onApply,onCancel}:Props) {
  const original=initial?.right;
  const retained=[source?.id,initial?.left.field,original && 'field' in original?original.field:undefined];
  const fields=catalog.fields.filter(field=>(!field.aliasOf || retained.includes(field.id)) && measureAggregations(field).length);
  const numericFields=fields.filter(field=>field.measure);
  const startingField=source??numericFields[0]??fields[0];
  const [name,setName]=useState(initial?.name??source?.label??'New measure');
  const [left,setLeft]=useState<AggregateTerm>(initial?.left??{field:startingField.id,aggregation:defaultAggregation(startingField)});
  const [chosenFormat,setFormat]=useState<MeasureFormat|undefined>(initial?.format);
  const firstField=fields.find(field=>field.id===left.field)!;
  const format=chosenFormat??defaultMeasureFormat(firstField,left.aggregation);
  const [combine,setCombine]=useState(!!initial?.operator);
  const selectableFields=combine?numericFields:fields;
  const tables=[...new Set(selectableFields.map(field=>field.entity))];
  const [operator,setOperator]=useState<MeasureOperator>(initial?.operator??'+');
  const second=initial?.right;
  const [right,setRight]=useState<AggregateTerm>(second && 'field' in second?second:{field:'',aggregation:'sum'});
  const [useNumber,setUseNumber]=useState(!!second && 'constant' in second);
  const [number,setNumber]=useState(second && 'constant' in second?second.constant:'');
  const rightField=numericFields.find(field=>field.id===right.field);
  const validNumber=isNumericFilterValue(number);
  const validOperand=useNumber?validNumber:!!rightField;
  const valid=!!name.trim() && (!combine || validOperand);
  const submitLabel=replaceLabel?'Replace '+replaceLabel:initial?'Apply changes':'Add measure';

  function chooseField(id:string) {
    const field=fields.find(item=>item.id===id)!;
    setLeft({field:id,aggregation:measureAggregations(field).includes(left.aggregation)?left.aggregation:defaultAggregation(field)});
  }

  function apply(event:React.FormEvent) {
    event.preventDefault();
    if(!valid)return;
    const base={name:name.trim(),format,left};
    onApply(combine?{...base,operator,right:useNumber?{constant:number.trim()}:right}:base);
  }

  return <form className="measure-editor" aria-label="Measure formula" onSubmit={apply}
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();onCancel();}}}>
    <div className="measure-workspace">
      <div className="measure-form-body">
        <h4 className="measure-heading" aria-label={name.trim() || 'Measure name'}>
          <label>
            <span className="measure-mark"><Icon name="measure" size={16}/></span>
            <input aria-label="Measure name" placeholder="Measure name" autoFocus required maxLength={80} value={name}
              onFocus={event=>event.currentTarget.select()} onChange={event=>setName(event.target.value)}/>
            <Icon name="edit" size={13}/>
          </label>
        </h4>
        <div className="measure-input-pair">
          <label>Field<select value={left.field} title={resultLabel(firstField)} onChange={event=>chooseField(event.target.value)}>
            {tables.map(table=><optgroup key={table} label={catalog.entities[table]}>
              {selectableFields.filter(field=>field.entity===table).map(field=><option key={field.id} value={field.id}>{field.label}</option>)}
            </optgroup>)}
          </select></label>
          <label>Display as<select value={format} onChange={event=>setFormat(event.target.value as MeasureFormat)}>
            <option value="quantity">Number</option><option value="currency">Currency ($)</option><option value="percent">Percent (%)</option>
          </select></label>
        </div>
        <fieldset className="measure-methods">
          <legend>Summarize by</legend>
          <div>{measureAggregations(firstField).map(method=><label key={method}>
            <input className="sr-only" type="radio" name="measure-summary" value={method} checked={left.aggregation===method}
              onChange={()=>setLeft({...left,aggregation:method})}/>
            {aggregationLabels[method]}
          </label>)}</div>
        </fieldset>
        {firstField.measure && <div className="measure-combination">
          <label className="measure-combine-heading">
            Combine with another value
            <button type="button" role="switch" className="switch" aria-label="Combine with another value"
              aria-checked={combine} onClick={()=>setCombine(!combine)}><span/></button>
          </label>
          {combine && <>
            <div className="measure-operation-row">
              <label>Operation<select value={operator} onChange={event=>setOperator(event.target.value as MeasureOperator)}>
                {Object.entries(operations).map(([op,{label,symbol}])=>
                  <option key={op} value={op}>{symbol} {label}</option>)}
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
          </>}
        </div>}
      </div>
      <div className="measure-readout">
        <span className="measure-readout-label" id="measure-formula-label">Formula</span>
        <output aria-labelledby="measure-formula-label" aria-live="polite" aria-atomic="true">
          {termLabel(firstField,left.aggregation)}
          {combine && <> <span aria-hidden="true" className="measure-math-symbol">{operations[operator].symbol}</span>
            <span className="sr-only">{' '+operations[operator].spoken+' '}</span>{' '}
            {validOperand?(useNumber?number.trim():termLabel(rightField!,right.aggregation)):
              <em>{useNumber?'Enter a number':'Choose a field'}</em>}
          </>}
        </output>
        <p title={groupingFields.join(', ')}>{!groupingFields.length?'Across all matching rows':
          'Grouped by '+(groupingFields.length>2?groupingFields.length+' fields':groupingFields.join(', '))}</p>
      </div>
    </div>
    <div className="field-pane-actions measure-editor-actions">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={!valid} title={submitLabel}><span>{submitLabel}</span></button>
    </div>
  </form>;
}
