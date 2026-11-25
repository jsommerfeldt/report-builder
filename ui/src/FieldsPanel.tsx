import React from 'react';
import {Aggregation,aggregationLabels,Catalog,ColumnNames,Definition,Field,numericAggregations,Order,sourceColumn} from './client';
import {Icon} from './Icon';
import {DropField,useFieldDrag} from './useFieldDrag';
import {EditableColumnName} from './EditableColumnName';
import {FieldSortControls} from './FieldSortControls';

interface Props {
  fields:Field[]; outputIds:string[]; order:Order[]; drop:DropField; showDropTarget:boolean;
  onAdd:React.MouseEventHandler<HTMLButtonElement>;
  onInteraction(field:string|null):void;
  onPreviewHover(active:boolean):void;
  columnNames?:ColumnNames; entities:Catalog['entities']; rename(field:Field,name:string):void;
  remove(id:string):void; sort(setting:Order):void;
  groupBy:string[]; summary:boolean; canSummarize:boolean; aggregations?:Definition['aggregations'];
  onSummaryChange(value:boolean):void;
  onAggregationChange(id:string,value:Aggregation|'none'):void;
}

export function FieldsPanel({fields,outputIds,order,drop,onInteraction,onPreviewHover,onAdd,remove,sort,showDropTarget,columnNames,entities,rename,
  groupBy,summary,canSummarize,onSummaryChange,aggregations,onAggregationChange}:Props) {
  const {begin,beginRow,moved}=useFieldDrag(drop,'fields',onInteraction,onPreviewHover);
  const settings=new Map(order.map(item=>[item.field,item]));
  const priorities=order.filter(item=>item.enabled!==false).map((_,i)=>i+1);
  return <>
    {fields.length===0 ? <div className="field-stack">
      <button type="button" className="query-add" aria-controls="library-contents" onClick={onAdd}>
        <Icon name="plus" size={14}/>Add column{showDropTarget && <span className="hint" aria-hidden="true">Drop a field here</span>}
      </button>
    </div> : <div className="configuration-scroll" tabIndex={0} role="group" aria-label="Column order, grouping and sorting">
    <div className="field-control-grid field-headings" aria-hidden="true">
      <span>Column Order</span><span/><span className="field-sort-control">Sort</span>
      <span className="field-sort-control">Priority</span><span className="field-sort-control">Direction</span><span/>
    </div>
    <div className="field-stack" id="ordered-fields">{fields.map((f,i)=>{
      const included=outputIds.includes(f.id);
      const method=aggregations?.[f.id];
      const label=columnNames?.[f.id]??f.label;
      const source=sourceColumn(f,entities);
      return <div className={'field-control-grid field-line '+f.entity} key={f.id} data-column={f.id}
        onPointerDown={e=>beginRow(e,f.id)}>
        <div className="column-order">
          <button type="button" className="move-field" aria-label={'Move '+label+', column '+(i+1)}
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
            <EditableColumnName name={label} source={source} onRename={name=>rename(f,name)}
              dragged={moved} onPointerDown={e=>begin(e,f.id)}/>
            {!included && <small className="hint field-hidden">Hidden by grouping</small>}
          </div>
        </div>
        <div className="field-setting field-calculation">
          {f.measure ? <>
            <select className="field-grouping" aria-label={'Aggregation for '+label}
              title="Choose a calculation or keep this column for detail rows" value={method??'sum'}
              onChange={e=>onAggregationChange(f.id,e.target.value as Aggregation|'none')}>
              <option value="none">None</option>
              {numericAggregations.map(value=><option key={value} value={value}>{aggregationLabels[value]}</option>)}
            </select>
          </> : <span className="hint">{method && method!=='none'?aggregationLabels[method]:null}</span>}
        </div>
        <FieldSortControls id={f.id} label={label} included={included} setting={settings.get(f.id)} priorities={priorities} sort={sort}/>
        <button type="button" className="remove-field" aria-label={'Remove '+label} onClick={()=>remove(f.id)}><Icon name="close" size={12}/></button>
      </div>;
    })}</div>
    </div>}
    {canSummarize && !groupBy.length && <label className="totals-option">
      <input type="checkbox" checked={summary} onChange={e=>onSummaryChange(e.target.checked)}/>Totals only
    </label>}
  </>;
}
