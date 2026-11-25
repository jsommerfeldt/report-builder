import React from 'react';
import {ColumnNames, Field, Order} from './client';
import {FieldSortControls} from './FieldSortControls';
import {Icon} from './Icon';
import {DropField, useFieldDrag} from './useFieldDrag';

interface Props {
  fields:Field[];
  outputIds:string[];
  columnNames?:ColumnNames;
  order:Order[];
  canCreate:boolean;
  onCreate():void;
  onEdit(id:string):void;
  onToggle(id:string):void;
  sort(setting:Order):void;
  drop:DropField;
  onInteraction(id:string|null):void;
  onPreviewHover(active:boolean):void;
}

export function MeasuresPanel({fields,outputIds,columnNames,order,canCreate,onCreate,onEdit,onToggle,sort,
  drop,onInteraction,onPreviewHover}:Props) {
  const {begin,beginRow,moved}=useFieldDrag(drop,'measures',onInteraction,onPreviewHover);
  const settings=new Map(order.map(item=>[item.field,item]));
  const priorities=order.filter(item=>item.enabled!==false).map((_,i)=>i+1);
  return <>
    <button type="button" className="secondary-btn new-measure" aria-label="New measure" disabled={!canCreate}
      onClick={onCreate}><Icon name="plus" size={13}/>Measure</button>
    {fields.length>0 && <div className="configuration-scroll">
      <div className="measure-grid field-headings" aria-hidden="true">
        <span>Measure</span><span className="field-sort-control">Sort</span><span className="field-sort-control">Priority</span>
        <span className="field-sort-control">Direction</span><span>Show</span>
      </div>
      <ul className="field-stack" aria-label="Dataset measures">
        {fields.map(field=>{
          const id=field.id;
          const label=columnNames?.[id]??field.label;
          const included=outputIds.includes(id);
          return <li className="measure-grid measure-row" key={id} data-measure={id} onPointerDown={e=>beginRow(e,id)}>
            <button type="button" className="measure-edit" aria-label={'Edit formula for '+label} title={label+' · Edit formula'}
              aria-keyshortcuts="Shift+ArrowDown" onPointerDown={e=>begin(e,id)} onKeyDown={e=>{
                if(e.shiftKey && e.key==='ArrowDown'){e.preventDefault();drop(id,'filters','measures');}
              }} onClick={e=>{if(!e.detail || !moved.current)onEdit(id);}}>
              <span>{label}</span><Icon name="edit" size={13}/>
            </button>
            <FieldSortControls id={id} label={label} included={included} setting={settings.get(id)} priorities={priorities} sort={sort}/>
            <button type="button" className="switch measure-show" role="switch" aria-checked={included}
              aria-label={'Show '+label+' in Preview'} title={included?'Hide from Preview':'Show in Preview'} onClick={()=>onToggle(id)}><span/></button>
          </li>;
        })}
      </ul>
    </div>}
  </>;
}
