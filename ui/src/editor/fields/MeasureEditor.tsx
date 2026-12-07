import React, {useState} from 'react';
import {AggregateTerm, aggregationLabels, Catalog, Field, Measure, MeasureFormat, NumericAggregation,resultLabel,sourceColumn} from '../../client';
import {Icon} from '../../shared/Icon';
import {aggregateName, defaultAggregation, defaultMeasureFormat, measureAggregations} from './measureConversion';
import {DisplayFormatChoices} from './DisplayFormatChoices';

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

const displayFormats:Record<MeasureFormat,string>={quantity:'Number',currency:'Currency ($)',percent:'Percent (%)'};

export function MeasureEditor({catalog,source,initial,replaceLabel,onRestore,restoreBlocked,onApply,onCancel}:Props) {
  const startingField=source??catalog.fields.find(field=>field.id===initial?.left.field)!;
  const [name,setName]=useState(initial?.name??source?.label??'New measure');
  const [left,setLeft]=useState<AggregateTerm>(initial?.left??{field:startingField.id,aggregation:defaultAggregation(startingField)});
  const [chosenFormat,setFormat]=useState<MeasureFormat|undefined>(initial?.format);
  const firstField=catalog.fields.find(field=>field.id===left.field)!;
  const format=chosenFormat??defaultMeasureFormat(firstField,left.aggregation);
  const [summarize,setSummarize]=useState(!!initial || !!onRestore);
  const valid=!summarize || !!name.trim();
  const submitLabel=!summarize?'Apply changes':replaceLabel?'Replace '+replaceLabel:initial?'Apply changes':'Add measure';

  function chooseMethod(method:NumericAggregation) {
    if(name===aggregateName(firstField,left.aggregation))setName(aggregateName(firstField,method));
    setLeft({...left,aggregation:method});
  }

  function apply(event:React.FormEvent) {
    event.preventDefault();
    if(!valid)return;
    if(!summarize){
      if(!restoreBlocked)(onRestore??onCancel)();
      return;
    }
    onApply({name:name.trim(),format,left});
  }

  return <form className="measure-editor" data-measure-layout="simple" aria-label="Measure formula" onSubmit={apply}
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();onCancel();}}}>
    <div className="measure-form-body">
      <div className="measure-identity">
        <div className="measure-identity-heading">
          <label htmlFor="measure-name">Measure name</label>
          <span className="measure-source" data-measure-source={firstField.id}>{sourceColumn(firstField,catalog.entities)}</span>
        </div>
        <input id="measure-name" name="measure-name" autoFocus={!!restoreBlocked}
          required disabled={!summarize} maxLength={80} value={name} onChange={event=>setName(event.target.value)}/>
      </div>
      <div className="measure-toggle">
        <span id="measure-summary-label">Summarize</span>
        <button type="button" role="switch" className="switch" aria-labelledby="measure-summary-label"
          aria-checked={summarize} autoFocus={!restoreBlocked} disabled={!!restoreBlocked} aria-describedby={restoreBlocked?'measure-summary-hint':undefined}
          onClick={()=>setSummarize(value=>!value)}><span/></button>
      </div>
      {restoreBlocked && <p id="measure-summary-hint" className="hint">{restoreBlocked}</p>}
      {summarize && <>
        <fieldset className="measure-methods">
          <legend className="sr-only">Aggregation method</legend>
          <div>{measureAggregations(firstField).map(method=><label key={method} data-method={method}>
            <input className="sr-only" type="radio" name="measure-summary" value={method} checked={left.aggregation===method}
              onChange={()=>chooseMethod(method)}/>
            {aggregationLabels[method]}
            {left.aggregation===method && <Icon name="check" size={12}/>}
          </label>)}</div>
        </fieldset>
        <DisplayFormatChoices formats={displayFormats} value={format} onChange={setFormat}/>
      </>}
    </div>
    <div className="field-pane-actions measure-editor-actions">
      <button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-btn" disabled={!valid} title={submitLabel}><span>{submitLabel}</span></button>
    </div>
  </form>;
}
