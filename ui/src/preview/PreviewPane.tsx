import React, {useEffect,useRef,useState} from 'react';
import {Aggregation,Aggregations,Catalog,ColumnNames,DateRange,Field,fieldValueLabel,fieldValueSource,Preview,resultLabel,sourceColumn} from '../client';
import {Icon} from '../shared/Icon';
import {ReorderMotion} from '../shared/ReorderMotion';
import {showPreviewInsertionLine} from './previewInsertionLine';
import {EditableColumnName} from '../shared/EditableColumnName';
import {SchemaViewer} from '../data-model/SchemaViewer';
import {PreviewRangeButton,rangeLabel,RunError,RunTime} from './PreviewControls';

const views=[
  {id:'preview',label:'Preview Dataset',icon:'grid'},
  {id:'data-model',label:'Data Model',icon:'schema'},
] as const;
export type BuilderView = typeof views[number]['id'];

const dollars = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'});
const quantity = new Intl.NumberFormat('en-US', {maximumFractionDigits:4});
const percent = new Intl.NumberFormat('en-US', {style:'percent',maximumFractionDigits:2});
export function numericResult(field:Field,aggregation?:Aggregation) {
  return field.measure || aggregation==='count' || aggregation==='unique';
}
export function resultCell(value: string | null, field: Field, aggregation?:Aggregation) {
  if (value === null || value === '') return <span className="empty-value" aria-label="Blank">—</span>;
  if (aggregation === 'count' || aggregation === 'unique') return quantity.format(Number(value));
  if (field.kind === 'currency') return dollars.format(Number(value));
  if (field.kind === 'percent') return percent.format(Number(value));
  if (field.kind === 'quantity') return quantity.format(Number(value));
  return fieldValueLabel(field,value);
}
export function MembershipTotal({values,fields,aggregations}:{values:Record<string,string|null>;fields:Field[];aggregations?:Aggregations}) {
  const label=fields.find(f=>f.membership)?.id;
  return <tfoot className="membership-total"><tr>{fields.map(f=>f.id===label?
    <th key={f.id} scope="row">Total before output filters</th>:
    <td key={f.id} className={numericResult(f,aggregations?.[f.id])?'numeric':''}>
      {Object.prototype.hasOwnProperty.call(values,f.id)?resultCell(values[f.id],f,aggregations?.[f.id]):null}
    </td>)}</tr></tfoot>;
}
interface Props { data: Preview | null; outputIds:string[]; byId: Record<string, Field>; busy: boolean; error:Error|null;
  dateRange?:DateRange;ranAt?:string;stale:boolean;openRange():void;retry():void;count():void;
  catalog:Catalog; columnNames?:ColumnNames; paneRef:React.Ref<HTMLElement>;
  view:BuilderView; onViewChange(view:BuilderView):void;
  rename(field:Field,name:string):void;
  move(id:string,anchor:string,after:boolean):void;
  hasFields: boolean; }
export function PreviewPane({data,outputIds:ids,byId,catalog,columnNames,paneRef,view,onViewChange,busy,error,hasFields,move,rename,
  dateRange,ranAt,stale,openRange,retry,count}:Props) {
  const table=useRef<HTMLTableElement>(null);
  const [widths,setWidths]=useState<Record<string,number>>({});
  const drag=useRef<{pointer:number; x:number; id:string; width:number}|null>(null);
  const moving=useRef<{pointer:number;x:number;id:string;grip:number;motion:ReorderMotion|null}|null>(null);
  const dragged=useRef(false);
  const insertion=useRef<HTMLDivElement|null>(null);
  const previewActive=view==='preview';
  const membership=ids.some(id=>byId[id].membership);
  function clearInsertion(){
    insertion.current?.remove();
    insertion.current=null;
  }
  function cancelMove(){
    moving.current?.motion?.finish(true);moving.current=null;
    clearInsertion();
  }
  const canMove=ids.length>1;
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')cancelMove();};
    window.addEventListener('keydown',key);window.addEventListener('blur',cancelMove);
    return ()=>{window.removeEventListener('keydown',key);window.removeEventListener('blur',cancelMove);cancelMove();};
  },[ids,canMove]);
  function trackHeader(e:React.PointerEvent,scrollEdges:boolean) {
    const start=moving.current,t=table.current;
    if(!start || start.pointer!==e.pointerId || !t?.tHead || !t.parentElement)return;
    if(!start.motion && Math.abs(e.clientX-start.x)<5)return;
    dragged.current=true;
    const scroll=t.parentElement,bounds=scroll.getBoundingClientRect();
    const heads=Array.from(t.tHead.rows[0].cells);
    const rect=heads[0].getBoundingClientRect();
    if(e.clientY<rect.top || e.clientY>rect.bottom || e.clientX<bounds.left || e.clientX>bounds.right){
      start.motion?.finish(false);start.motion=null;clearInsertion();return;
    }
    if(scrollEdges){
      if(e.clientX<bounds.left+24)scroll.scrollLeft-=12;
      else if(e.clientX>bounds.right-24)scroll.scrollLeft+=12;
    }
    if(!start.motion){
      const rows=Array.from(t.tBodies[0].rows).filter(row=>row.cells.length===heads.length);
      start.motion=new ReorderMotion(t.tHead,'x',heads,start.id,start.grip,i=>rows.map(row=>row.cells[i]));
    }
    start.motion.update(e.clientX,e.clientY);
    const slot=start.motion.destination();
    const from=ids.indexOf(start.id);
    const anchor=slot?heads.find(head=>head.dataset.previewField===slot.anchor):heads[from+1]??heads[from-1];
    if(anchor)insertion.current=showPreviewInsertionLine(insertion.current,scroll,anchor,slot?.after??from===ids.length-1);
  }
  const manual=ids.length>0 && ids.every(id=>widths[id]!==undefined);
  const label=(id:string)=>resultLabel(byId[id],data?.aggregations?.[id],columnNames?.[id]);
  const clamp=(n:number)=>Math.max(72,Math.min(2000,Math.round(n)));
  function measure() {
    const headers=Array.from(table.current?.tHead?.rows[0]?.cells??[]);
    return Object.fromEntries(headers.map((th,i)=>[ids[i],Math.round(th.getBoundingClientRect().width)]));
  }
  function resizeKey(e:React.KeyboardEvent,id:string) {
    if(e.key!=='ArrowRight' && e.key!=='ArrowLeft')return;
    e.preventDefault();
    const current=measure();
    setWidths(prev=>({...prev,...current,[id]:clamp(current[id]+(e.key==='ArrowRight'?16:-16))}));
  }
  function navigateTabs(event:React.KeyboardEvent<HTMLDivElement>) {
    if(event.altKey || event.ctrlKey || event.metaKey)return;
    let next:BuilderView;
    switch(event.key){
      case 'Home':next='preview';break;
      case 'End':next='data-model';break;
      case 'ArrowLeft':
      case 'ArrowRight':next=previewActive?'data-model':'preview';break;
      default:return;
    }
    event.preventDefault();
    onViewChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>('#view-tab-'+next)?.focus();
  }
  const preview=<>
    {error && <RunError error={error} stale={Boolean(data)} retry={retry} narrow={dateRange?openRange:undefined}/>}
    {stale && data && !error && <p className="muted preview-scope-note">Showing the last successful run. Run Preview to update.</p>}
    {stale && data?.dateRange && <p className="muted preview-scope-note">Displayed rows cover {rangeLabel(data.dateRange)}.</p>}
    {membership && <p className="membership-note">A source row can appear in multiple categories. Totals count each matching source row once.</p>}
    {ids.length>0 ? <div className="table-scroll" tabIndex={0} aria-label="Preview table"><table ref={table}
      className={manual?'manual-widths':undefined} style={manual?{width:ids.reduce((sum,id)=>sum+widths[id],0)}:undefined}>
      {manual && <colgroup>{ids.map(id=><col key={id} style={{width:widths[id]}}/>)}</colgroup>}<thead><tr>{ids.map(id => {
      const field=byId[id];
      const source=sourceColumn(field,catalog.entities);
      return <th scope="col" key={id} data-preview-field={id} title={source} className={numericResult(field,data?.aggregations?.[id])?'numeric':''}
        onPointerDown={e=>{
          if(!e.isPrimary || e.button!==0)return;
          dragged.current=false;
          if(!canMove)return;
          moving.current={pointer:e.pointerId,x:e.clientX,id,grip:e.clientX-e.currentTarget.getBoundingClientRect().left,motion:null};
          const handle=(e.target as Element).closest('.column-name-button')??e.currentTarget;
          handle.setPointerCapture(e.pointerId);
        }} onPointerMove={e=>trackHeader(e,true)} onPointerUp={e=>{
          const start=moving.current;
          if(!start || start.pointer!==e.pointerId)return;
          trackHeader(e,false);const slot=start.motion?.destination();
          cancelMove();
          if(canMove && slot?.anchor)move(start.id,slot.anchor,slot.after);
        }} onLostPointerCapture={cancelMove}>
        <div className="preview-column-heading">
          {canMove && <Icon name="grip" size={12}/>}
          <EditableColumnName name={label(id)} source={source} onRename={name=>rename(field,name)} dragged={dragged}
            onKeyDown={canMove?e=>{
              if(e.key!=='ArrowLeft' && e.key!=='ArrowRight')return;
              e.preventDefault();const right=e.key==='ArrowRight',other=ids[ids.indexOf(id)+(right?1:-1)];
              if(other)move(id,other,right);
            }:undefined}/>
        </div>
        <span className="column-resize" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={'Resize '+label(id)}
          aria-valuemin={72} aria-valuemax={2000} aria-valuenow={manual?widths[id]:undefined}
          aria-valuetext={manual?widths[id]+' pixels':'Automatic width'}
          title="Drag to resize, or use the left and right arrow keys" onKeyDown={e=>resizeKey(e,id)}
          onPointerDown={e=>{
            if(e.button!==0 || !e.isPrimary)return;
            e.stopPropagation();e.preventDefault();const current=measure();
            drag.current={pointer:e.pointerId,x:e.clientX,id,width:current[id]};
            e.currentTarget.setPointerCapture(e.pointerId);setWidths(prev=>({...prev,...current}));
          }}
          onPointerMove={e=>{
            const start=drag.current;if(!start || start.pointer!==e.pointerId)return;
            const updated=clamp(start.width+e.clientX-start.x);setWidths(prev=>({...prev,[start.id]:updated}));
          }}
          onLostPointerCapture={()=>{drag.current=null;}}/></th>;
    })}</tr></thead><tbody>{data && !data.rows.length && <tr><td colSpan={ids.length}>
      {data.dateRange?'No rows match this run’s filters and date range.':'No rows match the current filters.'}</td></tr>}{data?.rows.map((row,i) => <tr key={i}>{row.map((value,j) => {
      const f=byId[ids[j]]; return <td key={f.id} title={fieldValueSource(f,value)} className={numericResult(f,data.aggregations?.[f.id])?'numeric':''}>
        {resultCell(value,f,data.aggregations?.[f.id])}</td>;
    })}</tr>)}</tbody>{data?.grandTotal && <MembershipTotal values={data.grandTotal} fields={ids.map(id=>byId[id])}
      aggregations={data.aggregations}/>}</table></div> :
      <div className="empty-preview"><span className="empty-icon"><Icon name="grid" size={26}/></span><strong>{busy?'Running preview':hasFields?'No results to display':'Choose your first field'}</strong>
        {!busy && <span>{hasFields?'Choose a column to group by or add a measure.':
          'Select a field in Objects or drag it here.'}</span>}</div>}
  </>;
  return <section ref={paneRef} className="builder-canvas" aria-label="Dataset workspace">
    <div className="builder-view-header">
      <div className="builder-view-tabs" role="tablist" aria-label="Dataset view" onKeyDown={navigateTabs}>
        {views.map(({id,label,icon})=><button key={id} type="button" id={'view-tab-'+id} role="tab"
          aria-controls={'report-'+id} aria-selected={view===id} tabIndex={view===id?0:-1} onClick={()=>onViewChange(id)}>
          <Icon name={icon} size={16}/>{label}
        </button>)}
      </div>
      {previewActive && <div className="preview-actions">
        {ranAt && <RunTime ranAt={ranAt} stale={stale}/>}
        {dateRange && catalog.previewDate && <PreviewRangeButton date={catalog.previewDate} range={dateRange} open={openRange}/>}
        {manual && <button className="text-action" onClick={()=>setWidths({})}>Auto-fit columns</button>}
      </div>}
    </div>
    <div id="report-preview" className="preview" role="tabpanel" aria-labelledby="view-tab-preview"
      hidden={!previewActive} tabIndex={ids.length?undefined:0} data-library-zone="preview">
      {data && !stale && (data.hasMore!==undefined || data.total!==undefined) && <div className="preview-count">
        <span className="muted">{data.total===undefined?`${data.rows.length.toLocaleString()} rows shown`:
          `${data.rows.length.toLocaleString()} of ${data.total.toLocaleString()} rows`}</span>
        {data.total===undefined && <button type="button" className="text-action" disabled={busy} onClick={count}>Count results</button>}
      </div>}
      {preview}
    </div>
    <div id="report-data-model" className="builder-model" role="tabpanel" aria-labelledby="view-tab-data-model"
      hidden={previewActive} tabIndex={0}>
      <SchemaViewer catalog={catalog}/>
    </div>
  </section>;
}
