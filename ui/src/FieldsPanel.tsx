import React from 'react';
import {Catalog,ColumnNames,Field,Order,sourceColumn} from './client';
import {Icon} from './Icon';
import {DropField,useFieldDrag} from './useFieldDrag';
import {EditableColumnName} from './EditableColumnName';
import {FieldSortControls} from './FieldSortControls';

interface Props {
  fields:Field[]; outputIds:string[]; order:Order[]; drop:DropField;
  onInteraction(field:string|null):void;
  onPreviewHover(active:boolean):void;
  columnNames?:ColumnNames; entities:Catalog['entities']; rename(field:Field,name:string):void;
  remove(id:string):void; sort(setting:Order):void;
  groupBy:string[]; summary:boolean; canSummarize:boolean;
  onSummaryChange(value:boolean):void;
  onMeasure(id:string):void; editingMeasure:boolean;
}

export function FieldsPanel({fields,outputIds,order,drop,onInteraction,onPreviewHover,remove,sort,columnNames,entities,rename,
  groupBy,summary,canSummarize,onSummaryChange,onMeasure,editingMeasure}:Props) {
  const {begin,beginRow,moved}=useFieldDrag(drop,'fields',onInteraction,onPreviewHover);
  const settings=new Map(order.map(item=>[item.field,item]));
  const priorities=order.filter(item=>item.enabled!==false).map((_,i)=>i+1);
  return <>
    {fields.length===0 ? <p className="hint">Drag a field here or select one in Objects.</p> :
    <div className="configuration-scroll" tabIndex={0} role="group" aria-label="Field order and sorting">
    <div className="field-control-grid field-headings" aria-hidden="true">
      <span>Order</span><span className="field-sort-control">Sort</span>
      <span className="field-sort-control">Priority</span><span className="field-sort-control">Direction</span><span/>
    </div>
    <div className="field-stack" id="ordered-fields">{fields.map((f,i)=>{
      const included=outputIds.includes(f.id);
      const label=columnNames?.[f.id]??f.label;
      const source=sourceColumn(f,entities);
      const isMeasure=f.entity==='measure';
      const fieldType=isMeasure?'Measure':'Column';
      const action=isMeasure?'Edit formula':'Convert to measure';
      return <div className={'field-control-grid field-line '+f.entity} key={f.id} data-column={f.id}
        onPointerDown={e=>beginRow(e,f.id)}>
        <div className="column-order">
          <button type="button" className="move-field" aria-label={'Move '+label+', position '+(i+1)}
            title={source} aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowDown"
            onPointerDown={e=>begin(e,f.id)} onKeyDown={e=>{
              if(e.shiftKey && e.key==='ArrowDown'){e.preventDefault();drop(f.id,'filters','fields',{copy:e.ctrlKey});return;}
              const up=e.key==='ArrowUp'||(e.altKey && e.key==='ArrowLeft');
              const down=e.key==='ArrowDown'||(e.altKey && e.key==='ArrowRight');
              if(!up && !down)return;
              e.preventDefault();const next=i+(down?1:-1);
              if(!fields[next])return;
              drop(f.id,'fields','fields',{anchor:fields[next].id,after:down});
            }}>
            <span className="column-ordinal" aria-hidden="true">{i+1}</span>
          </button>
          <div className="field-name">
            <EditableColumnName name={label} itemType={fieldType} source={source} onRename={name=>rename(f,name)}
              dragged={moved} onPointerDown={e=>begin(e,f.id)}/>
            <div className="field-meta">
              <span className="field-kind"><Icon name={isMeasure?'measure':'columns'} size={13}/>{fieldType}</span>
              <button type="button" className="field-measure-action" aria-label={action+' ('+label+')'}
                disabled={editingMeasure} onClick={()=>onMeasure(f.id)}>{action}</button>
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
