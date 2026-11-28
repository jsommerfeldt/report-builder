import React,{useState} from 'react';
import {AggregateTerm,aggregationLabels,Field,Measure,MeasureFormat,MeasureOperator,numericAggregations,NumericAggregation} from './client';
import {isNumericFilterValue} from './ValuePicker';

interface Props {
  fields:Field[];
  initial?:Measure;
  groupingNotice?:string;
  onApply(measure:Measure):void;
  onCancel():void;
}

export function MeasureEditor({fields,initial,groupingNotice,onApply,onCancel}:Props) {
  const [name,setName]=useState(initial?.name??'New measure');
  const [left,setLeft]=useState<AggregateTerm>(initial?.left??{field:fields[0].id,aggregation:'sum'});
  const [chosenFormat,setFormat]=useState<MeasureFormat|undefined>(initial?.format);
  const firstField=fields.find(f=>f.id===left.field);
  const format=chosenFormat??(left.aggregation!=='count' && firstField?.kind==='currency'?'currency':'quantity');
  const [operator,setOperator]=useState<MeasureOperator|''>(initial?.operator??'');
  const second=initial?.right;
  const [right,setRight]=useState<AggregateTerm>(second && 'field' in second?second:{...left});
  const [useConstant,setUseConstant]=useState(!!second && 'constant' in second);
  const [constant,setConstant]=useState(second && 'constant' in second?second.constant:'');
  const valid=name.trim().length>0 && (!operator || !useConstant || isNumericFilterValue(constant));
  const aggregationOptions=numericAggregations.map(value=><option key={value} value={value}>{aggregationLabels[value]}</option>);
  const fieldOptions=fields.map(f=><option key={f.id} value={f.id}>{f.label}</option>);
  function apply(e:React.FormEvent) {
    e.preventDefault();
    if(!valid)return;
    const base={name:name.trim(),format,left};
    onApply(operator?{...base,operator,right:useConstant?{constant:constant.trim()}:right}:base);
  }
  return <form className="measure-editor" aria-label="Measure formula" onSubmit={apply}
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();onCancel();}}}>
    <h4 className="measure-heading" aria-label={name.trim() || 'Measure name'}>
      <input aria-label="Measure name" placeholder="Measure name" autoFocus required maxLength={80} value={name}
        onFocus={e=>e.currentTarget.select()} onChange={e=>setName(e.target.value)}/>
    </h4>
    <fieldset><legend>Calculation</legend>
      <div className="measure-term">
        <select aria-label="First aggregation" value={left.aggregation}
          onChange={e=>setLeft({...left,aggregation:e.target.value as NumericAggregation})}>{aggregationOptions}</select>
        <select aria-label="First numeric field" value={left.field} onChange={e=>setLeft({...left,field:e.target.value})}>{fieldOptions}</select>
      </div>
      <select aria-label="Operation" value={operator} onChange={e=>setOperator(e.target.value as MeasureOperator|'')}>
        <option value="">Single aggregate</option><option value="+">+ Add</option><option value="-">− Subtract</option>
        <option value="*">× Multiply</option><option value="/">÷ Divide</option>
      </select>
      {operator && <div className="measure-term">
        <select aria-label="Second aggregation or constant" value={useConstant?'constant':right.aggregation} onChange={e=>{
          setUseConstant(e.target.value==='constant');
          if(e.target.value!=='constant')setRight({...right,aggregation:e.target.value as NumericAggregation});
        }}>{aggregationOptions}<option value="constant">Constant</option></select>
        {useConstant?<input aria-label="Constant value" placeholder="Enter a number" inputMode="decimal" maxLength={160}
          value={constant} onChange={e=>setConstant(e.target.value)}/>:
          <select aria-label="Second numeric field" value={right.field} onChange={e=>setRight({...right,field:e.target.value})}>{fieldOptions}</select>}
      </div>}
    </fieldset>
    <label>Display format<select value={format} onChange={e=>setFormat(e.target.value as MeasureFormat)}>
      <option value="quantity">Number</option><option value="currency">Currency ($)</option><option value="percent">Percentage (%)</option>
    </select></label>
    {groupingNotice && <p className="hint">{groupingNotice}</p>}
    <div className="filter-buttons">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={!valid}>{initial?'Apply changes':'Add measure'}</button>
    </div>
  </form>;
}
