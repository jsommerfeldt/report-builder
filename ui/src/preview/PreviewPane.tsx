import React, {useEffect,useRef,useState} from 'react';
import {Aggregation,Aggregations,Catalog,ColumnNames,Field,fieldValueLabel,fieldValueSource,Preview,resultLabel,sourceColumn} from '../client';
import {Icon} from '../shared/Icon';
import {ReorderMotion} from '../shared/ReorderMotion';
import {showPreviewInsertionLine} from './previewInsertionLine';
import {EditableColumnName} from '../shared/EditableColumnName';
import {HistoryButton,RunError,RunTime} from './PreviewControls';
import {DropField,fieldDropTarget} from '../editor/useFieldDrag';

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
interface MembershipTotalProps {
  values:Record<string,string|null>;fields:Field[];aggregations?:Aggregations;numbered?:boolean;
}
function MembershipTotalRow({values,fields,aggregations,numbered=false}:MembershipTotalProps) {
  const label=fields.find(f=>f.membership)?.id;
  return <tr className="membership-total">{numbered && <td className="preview-row-number"/>}{fields.map(f=>f.id===label?
    <th key={f.id} scope="row">Total before output filters</th>:
    <td key={f.id} className={numericResult(f,aggregations?.[f.id])?'numeric':''}>
      {Object.prototype.hasOwnProperty.call(values,f.id)?resultCell(values[f.id],f,aggregations?.[f.id]):null}
    </td>)}</tr>;
}
export function MembershipTotal(props:MembershipTotalProps) {
  return <tfoot><MembershipTotalRow {...props}/></tfoot>;
}
interface Props { data: Preview | null; outputIds:string[]; byId: Record<string, Field>; busy: boolean; error:Error|null;
  ranAt?:string;stale:boolean;cancelled:boolean;canRun:boolean;run():void;cancel():void;
  onUndo?:()=>void;onRedo?:()=>void;
  catalog:Catalog; columnNames?:ColumnNames; active:boolean;
  timeout?:React.ReactNode;
  rename(field:Field,name:string):void;
  move(id:string,anchor:string,after:boolean):void;
  drop:DropField;
  hasFields: boolean; }

const PreviewRows=React.memo(function PreviewRows({data,outputIds,byId}:Pick<Props,'data'|'outputIds'|'byId'>) {
  return <tbody>{data && !data.rows.length && <tr><td colSpan={outputIds.length+1}>
    No rows match the current filters.</td></tr>}{data?.rows.map((row,i)=><tr key={i}>
    <td className="preview-row-number">{i+1}</td>{row.map((value,j)=>{
      const field=byId[outputIds[j]],aggregation=data.aggregations?.[field.id];
      return <td key={field.id} title={fieldValueSource(field,value)} className={numericResult(field,aggregation)?'numeric':''}>
        {resultCell(value,field,aggregation)}</td>;
    })}</tr>)}</tbody>;
});

export function PreviewPane({data,outputIds:ids,byId,catalog,columnNames,active,busy,error,hasFields,move,rename,drop,
  ranAt,stale,cancelled,canRun,run,cancel,timeout,onUndo,onRedo}:Props) {
  const canvas=useRef<HTMLDivElement>(null);
  const table=useRef<HTMLTableElement>(null);
  const [widths,setWidths]=useState<Record<string,number>>({});
  const drag=useRef<{pointer:number; x:number; id:string; width:number}|null>(null);
  const moving=useRef<{pointer:number;x:number;y:number;id:string;grip:number;motion:ReorderMotion|null}|null>(null);
  const dragged=useRef(false);
  const insertion=useRef<HTMLDivElement|null>(null);
  const objectsDrop=useRef<HTMLElement|null>(null);
  const membership=ids.some(id=>byId[id].membership);
  function clearInsertion(){
    insertion.current?.remove();
    insertion.current=null;
  }
  function highlightObjects(target:HTMLElement|null){
    if(target===objectsDrop.current)return;
    objectsDrop.current?.classList.remove('library-drop-hover');
    objectsDrop.current=target;
    target?.classList.add('library-drop-hover');
  }
  function cancelMove(){
    moving.current?.motion?.finish(true);moving.current=null;
    clearInsertion();
    highlightObjects(null);
  }
  const canMove=ids.length>1;
  useEffect(()=>{
    const abortMove=()=>{
      if(moving.current)dragged.current=true;
      cancelMove();
    };
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')abortMove();};
    window.addEventListener('keydown',key);window.addEventListener('blur',abortMove);
    return ()=>{window.removeEventListener('keydown',key);window.removeEventListener('blur',abortMove);abortMove();};
  },[ids]);
  function trackHeader(e:React.PointerEvent,scrollEdges:boolean) {
    const start=moving.current,t=table.current,scroll=canvas.current;
    if(!start || start.pointer!==e.pointerId || !t?.tHead || !scroll)return;
    const movedSideways=Math.abs(e.clientX-start.x)>=5;
    if(movedSideways || Math.abs(e.clientY-start.y)>=5)dragged.current=true;
    if(!dragged.current)return;
    const target=fieldDropTarget(e.clientX,e.clientY);
    highlightObjects(target?.dataset.libraryZone==='objects'?target:null);
    if(!canMove || (!start.motion && !movedSideways))return;
    const bounds=scroll.getBoundingClientRect();
    const heads=Array.from(t.tHead.querySelectorAll<HTMLTableCellElement>('th[data-preview-field]'));
    const rect=heads[0].getBoundingClientRect();
    if(objectsDrop.current || e.clientY<Math.max(rect.top,bounds.top) || e.clientY>Math.min(rect.bottom,bounds.bottom) ||
        e.clientX<bounds.left || e.clientX>bounds.right){
      start.motion?.finish(false);start.motion=null;clearInsertion();return;
    }
    if(scrollEdges){
      if(e.clientX<bounds.left+24)scroll.scrollLeft-=12;
      else if(e.clientX>bounds.right-24)scroll.scrollLeft+=12;
    }
    if(!start.motion){
      const rows=Array.from(t.tBodies[0].rows).filter(row=>row.cells.length===heads.length+1);
      start.motion=new ReorderMotion(t.tHead,'x',heads,start.id,start.grip,i=>rows.map(row=>row.cells[i+1]));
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
    const headers=Array.from(table.current?.tHead?.querySelectorAll<HTMLElement>('th[data-preview-field]')??[]);
    return Object.fromEntries(headers.map(th=>[th.dataset.previewField!,Math.round(th.getBoundingClientRect().width)]));
  }
  function resizeKey(e:React.KeyboardEvent,id:string) {
    if(e.key!=='ArrowRight' && e.key!=='ArrowLeft')return;
    e.preventDefault();
    const current=measure();
    setWidths(prev=>({...prev,...current,[id]:clamp(current[id]+(e.key==='ArrowRight'?16:-16))}));
  }
  const showAutoFit=active && manual;
  const hasMore=data && (data.hasMore??((data.total??0)>data.rows.length));
  const lastRun=active?ranAt:undefined;
  const showRun=active || busy || Boolean(timeout);
  const previewAction=busy?'Cancel preview':'Run preview';
  const previewStatus=busy?'Running preview…':cancelled?'Preview canceled':stale?'Needs refresh':'Up to date';
  const preview=<>
    {error && <RunError error={error} stale={Boolean(data)} retry={run}/>}
    {ids.length>0 && !data && !busy && !error && !cancelled &&
      <p className="muted preview-scope-note">Run preview to load rows.</p>}
    {stale && data && !error && !cancelled && <p className="muted preview-scope-note">Showing the last successful run. Run Preview to update.</p>}
    {membership && <p className="membership-note">A source row can appear in multiple categories. Totals count each matching source row once.</p>}
    {ids.length>0 ? <div className="preview-table-wrap"><table ref={table} aria-label="Preview table"
      className={manual?'manual-widths':undefined}
      style={manual?{width:'calc(var(--preview-row-number-width) + '+ids.reduce((sum,id)=>sum+widths[id],0)+'px)'}:undefined}>
      {manual && <colgroup><col className="preview-row-number"/>{ids.map(id=><col key={id} style={{width:widths[id]}}/>)}</colgroup>}
      <thead><tr><th scope="col" className="preview-row-number" aria-label="Row number">#</th>{ids.map(id => {
      const field=byId[id];
      const source=sourceColumn(field,catalog.entities);
      return <th scope="col" key={id} data-preview-field={id} title={source} className={numericResult(field,data?.aggregations?.[id])?'numeric':''}
        onPointerDown={e=>{
          if(!e.isPrimary || e.button!==0)return;
          const handle=(e.target as Element).closest('.column-name-button');
          if(!handle)return;
          dragged.current=false;
          moving.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,id,
            grip:e.clientX-e.currentTarget.getBoundingClientRect().left,motion:null};
          handle.setPointerCapture(e.pointerId);
        }} onPointerMove={e=>trackHeader(e,true)} onPointerUp={e=>{
          const start=moving.current;
          if(!start || start.pointer!==e.pointerId)return;
          trackHeader(e,false);
          const remove=objectsDrop.current!==null,slot=start.motion?.destination();
          cancelMove();
          if(remove)drop(start.id,'objects','preview');
          else if(canMove && slot?.anchor)move(start.id,slot.anchor,slot.after);
        }} onLostPointerCapture={cancelMove}>
        <div className="preview-column-heading">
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
    })}</tr></thead><PreviewRows data={data} outputIds={ids} byId={byId}/>{data && (data.grandTotal || hasMore) && <tfoot>
      {data.grandTotal && <MembershipTotalRow numbered values={data.grandTotal} fields={ids.map(id=>byId[id])}
        aggregations={data.aggregations}/>}
      {hasMore && <tr className="preview-more-rows"><td colSpan={ids.length+1}>
        <span role="status">{data.rows.length.toLocaleString()}+ rows</span>
      </td></tr>}
    </tfoot>}</table></div> :
      <div className="empty-preview"><span className="empty-icon"><Icon name="grid" size={26}/></span><strong>{busy?'Running preview':hasFields?'No results to display':'Choose your first field'}</strong>
        {!busy && <span>{hasFields?'Choose a column to group by or add a measure.':
          'Select a field in Objects or drag it here.'}</span>}</div>}
  </>;
  return <>
    <div className="preview-submenu" role="group" aria-label={showRun?'Preview controls':'Dataset controls'}>
      <div className="preview-submenu-status">
        {showAutoFit && <button type="button" className="secondary-btn" title="Auto-fit columns"
          aria-label="Auto-fit columns" onClick={()=>setWidths({})}><Icon name="resize" size={16}/></button>}
        {lastRun && <RunTime ranAt={lastRun} stale={stale}/>}
      </div>
      <div className="preview-submenu-actions">
        {timeout}
        {showRun && <button type="button" className="primary-btn preview-run" data-current={!stale && !busy} data-running={busy}
          aria-label={previewAction} aria-describedby="preview-run-status" aria-controls="report-preview"
          title={previewAction+' · '+previewStatus} disabled={!busy && (!active || !canRun)} onClick={busy?cancel:run}>
          <Icon key={busy?'stop':'play'} name={busy?'stop':'play'} size={16}/>
        </button>}
        <span id="preview-run-status" className="sr-only" role="status">{previewStatus}</span>
        <div className="editor-history" role="group" aria-label="Edit history">
          <HistoryButton action="undo" onClick={onUndo}/>
          <HistoryButton action="redo" onClick={onRedo}/>
        </div>
      </div>
    </div>
    <div ref={canvas} id="report-preview" className="preview" role="tabpanel" aria-labelledby="view-tab-preview"
      hidden={!active} tabIndex={0} aria-busy={busy} data-library-zone="preview">
      {preview}
    </div>
  </>;
}
