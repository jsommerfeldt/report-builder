import React,{useState} from 'react';
import {AggregateTerm,aggregationLabels,Field,Measure,MeasureFormat,MeasureOperator,numericAggregations,NumericAggregation} from './client';
import {isNumericFilterValue} from './ValuePicker';
import {defaultAggregation,defaultMeasureFormat,measureAggregations} from './measureConversion';

interface Props {
  fields:Field[];
  source?:Field;
  initial?:Measure;
  replaceLabel?:string;
  groupingNotice?:string;
  onApply(measure:Measure):void;
  onCancel():void;
}

export function MeasureEditor({fields,source,initial,replaceLabel,groupingNotice,onApply,onCancel}:Props) {
  const numericFields=fields.filter(field=>field.measure);
  const startingField=source??numericFields[0]??fields[0];
  const [name,setName]=useState(initial?.name??source?.label??'New measure');
  const [left,setLeft]=useState<AggregateTerm>(initial?.left??{field:startingField.id,aggregation:defaultAggregation(startingField)});
  const [chosenFormat,setFormat]=useState<MeasureFormat|undefined>(initial?.format);
  const firstField=fields.find(f=>f.id===left.field)!;
  const format=chosenFormat??defaultMeasureFormat(firstField,left.aggregation);
  const [operator,setOperator]=useState<MeasureOperator|''>(initial?.operator??'');
  const second=initial?.right;
  const defaultRight:AggregateTerm=firstField.measure?left:{field:numericFields[0]?.id??'',aggregation:'sum'};
  const [right,setRight]=useState<AggregateTerm>(second && 'field' in second?second:defaultRight);
  const [useConstant,setUseConstant]=useState(!!second && 'constant' in second);
  const [constant,setConstant]=useState(second && 'constant' in second?second.constant:'');
  const valid=name.trim().length>0 && (!operator || !useConstant || isNumericFilterValue(constant));
  const submitLabel=replaceLabel?'Replace '+replaceLabel:initial?'Apply changes':'Add measure';
  const option=(value:NumericAggregation)=><option key={value} value={value}>{aggregationLabels[value]}</option>;
  function chooseFirst(id:string) {
    const field=fields.find(f=>f.id===id)!;
    const aggregation=field.measure===firstField.measure?left.aggregation:defaultAggregation(field);
    setLeft({field:id,aggregation});
    if(!field.measure)setOperator('');
  }
  function apply(e:React.FormEvent) {
    e.preventDefault();
    if(!valid)return;
    const base={name:name.trim(),format,left};
    onApply(operator?{...base,operator,right:useConstant?{constant:constant.trim()}:right}:base);
  }
  return <form className="measure-editor" aria-label="Measure formula" onSubmit={apply}
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();onCancel();}}}>
    <div className="measure-form-body">
      <h4 className="measure-heading" aria-label={name.trim() || 'Measure name'}>
        <input aria-label="Measure name" placeholder="Measure name" autoFocus required maxLength={80} value={name}
          onFocus={e=>e.currentTarget.select()} onChange={e=>setName(e.target.value)}/>
      </h4>
      <fieldset><legend>Calculation</legend>
        <div className="measure-term">
          <select aria-label="First aggregation" value={left.aggregation}
            onChange={e=>setLeft({...left,aggregation:e.target.value as NumericAggregation})}>
            {measureAggregations(firstField).map(option)}
          </select>
          <select aria-label="First field" title={firstField.label} value={left.field} onChange={e=>chooseFirst(e.target.value)}>
            {fields.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </div>
        {firstField.measure && <select aria-label="Operation" value={operator} onChange={e=>setOperator(e.target.value as MeasureOperator|'')}>
          <option value="">Single aggregate</option><option value="+">+ Add</option><option value="-">− Subtract</option>
          <option value="*">× Multiply</option><option value="/">÷ Divide</option>
        </select>}
        {operator && <div className="measure-term">
          <select aria-label="Second aggregation or constant" value={useConstant?'constant':right.aggregation} onChange={e=>{
            setUseConstant(e.target.value==='constant');
            if(e.target.value!=='constant')setRight({...right,aggregation:e.target.value as NumericAggregation});
          }}>{numericAggregations.map(option)}<option value="constant">Constant</option></select>
          {useConstant?<input aria-label="Constant value" placeholder="Enter a number" inputMode="decimal" maxLength={160}
            value={constant} onChange={e=>setConstant(e.target.value)}/>:
            <select aria-label="Second numeric field" title={numericFields.find(f=>f.id===right.field)?.label}
              value={right.field} onChange={e=>setRight({...right,field:e.target.value})}>
              {numericFields.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}
            </select>}
        </div>}
      </fieldset>
      <label>Display format<select value={format} onChange={e=>setFormat(e.target.value as MeasureFormat)}>
        <option value="quantity">Number</option><option value="currency">Currency ($)</option><option value="percent">Percentage (%)</option>
      </select></label>
      {groupingNotice && <p className="hint">{groupingNotice}</p>}
    </div>
    <div className="field-pane-actions measure-editor-actions">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={!valid} title={submitLabel}><span>{submitLabel}</span></button>
    </div>
  </form>;
}
