import React from 'react';
import {Catalog,ColumnNames,Field,Order,resultLabel,sourceColumn} from '../../client';
import {Icon} from '../../shared/Icon';
import {Destination,DropField,useFieldDrag} from '../useFieldDrag';
import {EditableColumnName} from '../../shared/EditableColumnName';
import {FieldSortControls} from './FieldSortControls';
import {measureAggregations} from './measureConversion';

interface Props {
  fields:Field[]; outputIds:string[]; order:Order[]; drop:DropField;
  onInteraction(field:string|null):void;
  onHover(panel:Destination|null):void;
  columnNames?:ColumnNames; entities:Catalog['entities']; rename(field:Field,name:string):void;
  remove(id:string):void; sort(setting:Order):void;
  groupBy:string[]; summary:boolean; canSummarize:boolean;
  onSummaryChange(value:boolean):void;
  onMeasure(id:string):void;
}

export function FieldsPanel({fields,outputIds,order,drop,onInteraction,onHover,remove,sort,columnNames,entities,rename,
  groupBy,summary,canSummarize,onSummaryChange,onMeasure}:Props) {
  const {begin,beginRow,moved}=useFieldDrag(drop,'fields',onInteraction,onHover);
  const settings=new Map(order.map(item=>[item.field,item]));
  const priorities=order.filter(item=>item.enabled!==false).map((_,i)=>i+1);
  return <>
    {fields.length===0 ? <p className="hint">Drag a field here or select one in Objects.</p> :
    <div className="configuration-scroll" tabIndex={0} role="group" aria-label="Field position and sorting">
    <div className="field-control-grid field-headings" aria-hidden="true">
      <span>Position</span><span className="field-sort-control">Sort</span>
      <span className="field-sort-control">Direction</span><span className="field-sort-control">Priority</span><span/>
    </div>
    <div className="field-stack" id="ordered-fields">{fields.map((f,i)=>{
      const included=outputIds.includes(f.id);
      const label=resultLabel(f,undefined,columnNames?.[f.id]);
      const source=sourceColumn(f,entities);
      const isMeasure=f.entity==='measure';
      const type=f.custom?'Custom field':isMeasure?'Measure':'Column';
      const canSummarizeField=f.custom || measureAggregations(f).length>0;
      const actionLabel=f.custom?'Edit SQL':isMeasure?'Edit measure':'Summarize…';
      return <div className={'field-control-grid field-line '+f.entity} key={f.id} data-column={f.id}
        onPointerDown={e=>beginRow(e,f.id)}>
        <div className="column-order">
          <span className="column-ordinal" id={'position-'+f.id}><span className="sr-only">Position </span>{i+1}<span className="sr-only">{'. '+type}</span></span>
          <span className="field-role-icon"><Icon name={isMeasure?'measure':'columns'} size={13}/></span>
          <div className="field-name">
            <div className="field-title">
              <button type="button" className="field-open" title={source}
                aria-label={isMeasure?'Edit formula for '+label:canSummarizeField?'Convert '+label+' to a measure':label}
                data-calculable={canSummarizeField}
                aria-describedby={'position-'+f.id} aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowDown"
                onPointerDown={e=>begin(e,f.id)}
                onClick={e=>{if(canSummarizeField && (!e.detail || !moved.current))onMeasure(f.id);}}
                onKeyDown={e=>{
                  if(e.shiftKey && e.key==='ArrowDown'){e.preventDefault();drop(f.id,'filters','fields',{copy:e.ctrlKey});return;}
                  const up=e.key==='ArrowUp'||(e.altKey && e.key==='ArrowLeft');
                  const down=e.key==='ArrowDown'||(e.altKey && e.key==='ArrowRight');
                  if(!up && !down)return;
                  e.preventDefault();const next=i+(down?1:-1);
                  if(fields[next])drop(f.id,'fields','fields',{anchor:fields[next].id,after:down});
                }}>
                <span>{label}</span>
              </button>
              <EditableColumnName iconOnly name={label} itemType={type} source={source} onRename={name=>rename(f,name)}/>
              {canSummarizeField && <button type="button" className="secondary-btn field-calculation"
                aria-label={actionLabel+' '+label} onClick={()=>onMeasure(f.id)}>{actionLabel}</button>}
            </div>
            {!included && <small className="hint field-hidden">Hidden by grouping</small>}
          </div>
        </div>
        <FieldSortControls id={f.id} label={label} included={included} setting={settings.get(f.id)} priorities={priorities} sort={sort}/>
        <button type="button" className="remove-field" aria-label={'Remove '+label} onClick={()=>remove(f.id)}><Icon name="close" size={12}/></button>
      </div>;
    })}</div>
    </div>}
    {canSummarize && <label className="totals-option">
      <input type="checkbox" checked={summary} onChange={e=>onSummaryChange(e.target.checked)}/>{groupBy.length?'Group identical rows':'Totals only'}
    </label>}
  </>;
}
