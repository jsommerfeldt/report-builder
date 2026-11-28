import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Catalog, Collision, ColumnNames, datasetFields, Definition, Field, Measure, NumericAggregation, Order, Preview, ReportClient, ReportFilter,
  RequestError, SavedInfo, SavedReport} from './client';
import {Modal} from './Modal';
import {FieldLibrary} from './FieldLibrary';
import {Icon} from './Icon';
import {PreviewPane} from './PreviewPane';
import {FilterEditor,FiltersPanel,newFilterRule} from './FiltersPanel';
import {LibraryLayout} from './LibraryLayout';
import {FieldsPanel} from './FieldsPanel';
import {MeasureEditor} from './MeasureEditor';
import {convertColumn,defaultMeasureFormat,editorDefinition,MeasureSide} from './measureConversion';
import {MeasuresPanel} from './MeasuresPanel';
import {Destination,DragSource,DropField} from './useFieldDrag';
import {WorkspaceBar} from './WorkspaceBar';

function numberSorts(order:Order[]):Order[] {
  let rank=0;
  return order.map(item=>item.enabled===false?item:{...item,priority:++rank});
}

function placeField(fields:string[],id:string,anchor?:string,after?:boolean) {
  const reordered=fields.filter(field=>field!==id);
  const at=anchor?reordered.indexOf(anchor):-1;
  reordered.splice(at<0?reordered.length:at+(after?1:0),0,id);
  return reordered;
}

function reorderFields(fields:string[],subset:string[],id:string,anchor:string,after?:boolean) {
  const reordered=placeField(subset,id,anchor,after);
  let next=0;
  return fields.map(field=>subset.includes(field)?reordered[next++]:field);
}

function definitionKey(d:Definition,preview=false) {
  const definitions=d.measures??{};
  const measures=Object.keys(definitions).sort().filter(id=>!preview || d.fields.includes(id)).map(id=>{
    const m=definitions[id], right=m.right;
    return [id,preview?null:m.name,preview?null:m.format,m.left.field,m.left.aggregation,m.operator??null,
      right && ('constant' in right?right.constant:[right.field,right.aggregation])];
  });
  return JSON.stringify([d.version,d.source,d.mode,d.fields,d.groupBy?[...d.groupBy].sort():null,(d.filters ?? []).map(r=>{
    const value=r.value;
    const operand=typeof value==='object' && !Array.isArray(value)?[value.direction,value.amount,value.unit]:value;
    return [r.field,r.op,operand,r.enabled,r.caseSensitive??false,r.scope??'input'];
  }),
    d.fields.map(id=>{const o=d.order?.find(item=>item.field===id);return [id,o?.direction??'asc',!!o && o.enabled!==false,o?.priority??null,d.aggregations?.[id]??'sum'];}),
    Object.entries(d.columnNames??{}).sort(),measures]);
}
const message = (e: unknown) => e instanceof Error ? e.message : 'The operation failed.';
// Display names and output column order do not change the calculated rows.
function previewKey(d:Definition,outputIds:string[]) {
  return definitionKey({...d,fields:[...outputIds].sort(),groupBy:d.mode==='summary'?d.groupBy?.filter(id=>outputIds.includes(id)):undefined,columnNames:undefined,
    aggregations:d.mode==='summary'?d.aggregations:undefined},true);
}
function includesDimension(d:Definition,id:string) {
  return d.groupBy?.includes(id)??true;
}
function summaryFields(d:Definition,byId:Record<string,Field>) {
  return d.fields.filter(id=>d.measures?.[id] ||
    (byId[id].measure?d.aggregations?.[id]!=='none':!!d.aggregations?.[id] || includesDimension(d,id)));
}
function withOutputMode(d:Definition,byId:Record<string,Field>):Definition {
  return d.mode==='summary' && d.fields.length>0 && !summaryFields(d,byId).length?{...d,mode:'detail'}:d;
}
function namesInUse(names:ColumnNames|undefined,fields:string[],filters:ReportFilter[]|undefined) {
  if(!names)return undefined;
  const used=new Set([...fields,...(filters??[]).map(rule=>rule.field)]);
  return Object.fromEntries(Object.entries(names).filter(([id])=>used.has(id)));
}
function updateFieldSelection(d:Definition,fields:string[],filters:ReportFilter[]|undefined,byId:Record<string,Field>) {
  const mode=fields.some(id=>d.measures?.[id])?'summary':d.mode;
  const aggregations=d.aggregations && Object.fromEntries(Object.entries(d.aggregations).filter(([id])=>fields.includes(id)));
  if(mode==='summary' && aggregations){
    for(const rule of filters??[]){
      if(rule.scope==='output' && aggregations[rule.field]==='none')delete aggregations[rule.field];
    }
  }
  const groupBy=fields.filter(id=>!d.measures?.[id] && !aggregations?.[id] &&
    (includesDimension(d,id) || !d.fields.includes(id) || d.aggregations?.[id]==='none'));
  return withOutputMode({...d,mode,fields,filters,groupBy,aggregations,
    columnNames:namesInUse(d.columnNames,fields,filters),
    order:d.order && numberSorts(d.order.filter(o=>fields.includes(o.field)))},byId);
}
function withFilters(d:Definition,filters:ReportFilter[],byId:Record<string,Field>,moveField?:string) {
  const required=new Set(filters.filter(rule=>rule.scope==='output').map(rule=>rule.field));
  const fields=d.fields.filter(id=>id!==moveField || required.has(id));
  for(const id of required)if(!fields.includes(id))fields.push(id);
  return updateFieldSelection(d,fields,filters,byId);
}
interface BuilderProps {catalog:Catalog; client:ReportClient; initialReport?:SavedReport; folderId?:string|null; onReports?():void}
interface Draft {definition:Definition;title:string}
interface EditHistory {entries:Draft[];index:number}

export function ReportBuilder({catalog:sourceCatalog,client,initialReport,folderId,onReports}:BuilderProps) {
  const blank=useMemo<Definition>(()=>({version:sourceCatalog.starter.version,source:'sales',mode:'summary',fields:[]}),[sourceCatalog.starter.version]);
  const rawInitial=initialReport?.definition ?? (onReports ? blank : sourceCatalog.starter);
  const initial=useMemo(()=>editorDefinition(rawInitial,sourceCatalog.fields),[rawInitial,sourceCatalog.fields]);
  const newReport=Boolean(onReports && !initialReport);
  const initialTitle=initialReport?.name ?? (onReports ? 'Untitled dataset' : 'Sales by state and product');
  const [history,setHistory]=useState<EditHistory>(()=>({entries:[{definition:initial,title:initialTitle}],index:0}));
  const {definition,title}=history.entries[history.index];
  const catalog=useMemo(()=>({...sourceCatalog,fields:datasetFields(sourceCatalog.fields,definition.measures)}),[sourceCatalog,definition.measures]);
  const [measureEditor,setMeasureEditor]=useState<{id?:string;source?:string;replace?:boolean}|null>(null);
  const [baseTitle,setBaseTitle]=useState(title);
  const [renaming,setRenaming]=useState(false);
  const [collision,setCollision]=useState<Collision|null>(null);
  const [saved, setSaved] = useState<SavedInfo | null>(initialReport??null);
  const [baseline, setBaseline] = useState(definitionKey(initial));
  const [result, setResult] = useState<{data:Preview; key:string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'save' | 'open' | null>(null);
  const [name, setName] = useState('');
  const [listing,setListing] = useState<SavedInfo[]>([]);
  const [working,setWorking] = useState(false);
  const [modalError,setModalError] = useState('');
  const [editorSession,setEditorSession] = useState(0);
  const [filterEditor,setFilterEditor]=useState<FilterEditor>(null);
  const pendingMove=filterEditor?.moveField;
  const [objectsCollapsed,setObjectsCollapsed]=useState(false);
  const [openPanels,setOpenPanels]=useState<Destination[]>([]);
  const panelButtons=useRef<Partial<Record<Destination,HTMLButtonElement|null>>>({});
  const previewPane=useRef<HTMLElement>(null);
  const [pickedField,setPickedField]=useState<{source:DragSource;id:string}|null>(null);
  const [popupHint,setPopupHint]=useState<{panel:Destination;message:string}|null>(null);
  const [previewDropActive,setPreviewDropActive]=useState(false);
  const fieldsOpen=openPanels.includes('fields');
  const filtersOpen=openPanels.includes('filters');
  const measuresOpen=openPanels.includes('measures');
  const byId = useMemo(() => Object.fromEntries(catalog.fields.map(f => [f.id, f])) as Record<string,Field>, [catalog]);
  const draggingMeasure=!!pickedField && !!definition.measures?.[pickedField.id];
  const fieldsTarget=!!pickedField && pickedField.source!=='fields';
  const numericObject=pickedField?.source==='objects' && byId[pickedField.id]?.measure;
  const measuresTarget=!!pickedField && pickedField.source!=='measures' && !measureEditor && (draggingMeasure || !!numericObject);
  const filtersTarget=!!pickedField && pickedField.source!=='filters';
  const filtersAcceptDrop=!filterEditor;
  const historyLocked=renaming || !!dialog || !!pickedField || !!measureEditor || (filtersOpen && !!filterEditor);
  const [notice,setNotice] = useState('');
  const generation = useRef(0);
  const selectedFields=definition.fields.filter(id=>id!==pendingMove);
  const columns=selectedFields.map(id=>byId[id]);
  const measures=catalog.fields.filter(field=>field.entity==='measure');
  const hasSelectedMeasure=definition.fields.some(id=>definition.measures?.[id]);
  const groupBy=definition.fields.filter(id=>!definition.measures?.[id] && !definition.aggregations?.[id] && includesDimension(definition,id));
  const grouped=definition.mode==='summary';
  function describeGrouping(ids:string[]) {
    if(!ids.length)return 'This measure summarizes all matching sales in one row.';
    return 'This measure summarizes sales by '+ids.map(id=>definition.columnNames?.[id]??byId[id].label).join(', ')+'.';
  }
  const groupingNotice=grouped?undefined:describeGrouping(groupBy);
  const sourceField=measureEditor?.source?byId[measureEditor.source]:undefined;
  const replaceField=measureEditor?.replace && sourceField && definition.fields.includes(sourceField.id)?sourceField:undefined;
  const measureNotice=replaceField?
    'Applying replaces '+(definition.columnNames?.[replaceField.id]??replaceField.label)+' in Fields. '+
      describeGrouping(groupBy.filter(id=>id!==replaceField.id)):
    groupingNotice;
  const summaryIds=useMemo(()=>summaryFields(definition,byId),[definition,byId]);
  const outputIds=grouped?summaryIds:definition.fields;
  const hasOutput=outputIds.length>0;
  const lookup=useCallback((field:string,query:string,offset:number)=>
    client.values(field,query,offset,definition.version),[client,definition.version]);
  const key = definitionKey(definition);
  const dirty = key !== baseline || title!==baseTitle;
  const saveStatus=dirty?'Unsaved changes':saved?'Saved':'Draft';
  const shown = hasOutput ? result : null;
  const previewCurrent=Boolean(shown && !error && shown.key===previewKey(definition,outputIds));
  const previewStatus=busy?'Running preview…':previewCurrent?'Up to date':'Needs refresh';
  const displayData=useMemo(()=>{
    if(!shown)return null;
    const original=shown.data;
    const indexes=outputIds.map(id=>original.fields.indexOf(id));
    return {...original,fields:outputIds,rows:original.rows.map(row=>indexes.map(i=>i<0?null:row[i]))};
  },[shown,outputIds]);

  async function run(d:Definition) {
    const ticket = ++generation.current;
    setBusy(true); setError('');
    try { const data = await client.preview(d);
      if (ticket === generation.current) setResult({data, key:previewKey(d,data.fields)});
    } catch (e) { if (ticket === generation.current) setError(message(e)); }
    finally { if (ticket === generation.current) setBusy(false); }
  }
  useEffect(() => { if(initial.fields.length)void run(initial); return () => { generation.current++; }; }, [initial,client]);
  useEffect(() => {
    if (!dirty) return;
    const warn=(e:BeforeUnloadEvent) => { e.preventDefault(); e.returnValue=''; };
    window.addEventListener('beforeunload',warn);
    return () => window.removeEventListener('beforeunload',warn);
  }, [dirty]);
  function changeDraft(update:(draft:Draft)=>Draft) {
    setHistory(prev=>{
      const current=prev.entries[prev.index];
      const next=update(current);
      if(next.title===current.title && definitionKey(next.definition)===definitionKey(current.definition))return prev;
      return {entries:[...prev.entries.slice(0,prev.index+1),next],index:prev.index+1};
    });
  }
  function changeDefinition(update:(d:Definition)=>Definition) {
    changeDraft(draft=>({...draft,definition:update(draft.definition)}));
  }
  function changeTitle(title:string) {
    changeDraft(draft=>({...draft,title}));
  }
  function moveHistory(step:-1|1) {
    if(historyLocked)return;
    setHistory(prev=>{
      const index=prev.index+step;
      return prev.entries[index]?{...prev,index}:prev;
    });
    setFilterEditor(null);
    setPopupHint(null);
    setError('');
    setNotice('');
  }
  function keepOutputColumn(id:string) {
    const name=definition.columnNames?.[id]??byId[id].label;
    if(definition.measures?.[id])explainQueryAction('measures','Remove the output filter for '+name+' before hiding this measure.');
    else explainQueryAction('fields','Change the output filter for '+name+' to Input rows or remove it before hiding this column.');
  }
  function changeFields(fields:string[]) {
    const dependent=definition.filters?.find(rule=>rule.scope==='output' && !fields.includes(rule.field));
    if(dependent){
      keepOutputColumn(dependent.field);
      return;
    }
    const summarize=!!groupingNotice && fields.some(id=>definition.measures?.[id]);
    if(summarize && !window.confirm(groupingNotice+' Add the measure?'))return;
    changeDefinition(prev=>updateFieldSelection(prev,fields,prev.filters,byId));
    setNotice('');setError('');
  }
  function changeFilters(filters:ReportFilter[]) {
    changeDefinition(prev=>withFilters(prev,filters,byId,pendingMove));
    setPopupHint(null);
    setNotice('');setError('');
  }
  function renameColumn(field:Field,value:string) {
    changeDefinition(prev=>{
      const measure=prev.measures?.[field.id];
      if(measure)return {...prev,measures:{...prev.measures,[field.id]:{...measure,name:value}}};
      const columnNames={...prev.columnNames};
      if(value===field.label)delete columnNames[field.id];
      else columnNames[field.id]=value;
      return {...prev,columnNames};
    });
  }
  function storeMeasure(measure:Measure,{editing,replacing}:{editing?:string;replacing?:string}) {
    const id=editing??'measure.'+crypto.randomUUID();
    changeDefinition(prev=>{
      if(replacing){
        if(!prev.fields.includes(replacing))return prev;
        const converted=convertColumn(prev,replacing,id,measure);
        return updateFieldSelection(converted,converted.fields,converted.filters,byId);
      }
      const next={...prev,measures:{...prev.measures,[id]:measure}};
      return editing?next:updateFieldSelection(next,[...prev.fields,id],prev.filters,byId);
    });
    if(replacing && filterEditor?.rule.field===replacing && filterEditor.rule.scope==='output'){
      setFilterEditor({...filterEditor,moveField:undefined,rule:{...filterEditor.rule,field:id}});
    }
    setPopupHint(null);setNotice('');setError('');
    return id;
  }
  function applyMeasure(measure:Measure) {
    if(!measureEditor)return;
    const id=storeMeasure(measure,{editing:measureEditor.id,replacing:replaceField?.id});
    closeMeasureEditor(id);
  }
  function chooseAggregation(id:string,side:MeasureSide,aggregation:NumericAggregation) {
    if(measureEditor || pendingMove===id)return;
    const current=definition.measures?.[id];
    let resultId=id;
    if(!current){
      const field=byId[id];
      const measure:Measure={name:definition.columnNames?.[id]??field.label,format:defaultMeasureFormat(field,aggregation),
        left:{field:id,aggregation}};
      resultId=storeMeasure(measure,{replacing:id});
    }else if(side==='right'){
      if(!current.right || !('field' in current.right))return;
      storeMeasure({...current,right:{...current.right,aggregation}},{editing:id});
    }else{
      const source=byId[current.left.field];
      const usesDefault=!current.operator && current.format===defaultMeasureFormat(source,current.left.aggregation);
      const format=usesDefault?defaultMeasureFormat(source,aggregation):current.format;
      storeMeasure({...current,format,left:{...current.left,aggregation}},{editing:id});
    }
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('[data-column="'+resultId+'"] .field-kind')?.focus({preventScroll:true}));
  }
  function openMeasureForField(id:string) {
    if(measureEditor || pendingMove===id)return;
    setMeasureEditor(definition.measures?.[id]?{id}:{source:id,replace:definition.fields.includes(id)});
    revealDestination('measures');
  }
  function closeMeasureEditor(id?:string) {
    setMeasureEditor(null);
    requestAnimationFrame(()=>{
      const edit=id && document.querySelector<HTMLButtonElement>('[data-measure="'+id+'"] .measure-edit');
      (edit || document.querySelector<HTMLButtonElement>('.new-measure'))?.focus();
    });
  }
  function toggle(id:string) {
    changeFields(definition.fields.includes(id) ? definition.fields.filter(f => f !== id) : [...definition.fields,id]);
  }
  function changeSort(setting:Order) {
    changeDefinition(prev=>{
      const current=prev.order??[];
      const old=current.find(item=>item.field===setting.field);
      const rest=current.filter(item=>item.field!==setting.field);
      const active=rest.filter(item=>item.enabled!==false);
      const inactive=rest.filter(item=>item.enabled===false);
      if(setting.enabled===false) inactive.push(setting);
      else {
        const priority=setting.priority??old?.priority??(active.length+1);
        active.splice(priority-1,0,setting);
      }
      return {...prev,order:numberSorts([...active,...inactive])};
    });
    setError('');setNotice('');
  }
  function setSummary(summary:boolean) {
    if(!summary && hasSelectedMeasure)return;
    const hidden=summary && definition.filters?.find(rule=>rule.scope==='output' && definition.aggregations?.[rule.field]==='none');
    if(hidden){
      keepOutputColumn(hidden.field);
      return;
    }
    changeDefinition(prev=>({...prev,mode:summary?'summary':'detail'}));
    setNotice('');setError('');
  }
  function activatePanel(panel:Destination) {
    setOpenPanels(prev=>prev[prev.length-1]===panel?prev:[...prev.filter(item=>item!==panel),panel]);
  }
  function revealDestination(panel:Destination) {
    activatePanel(panel);
    setPopupHint(null);
  }
  function togglePanel(panel:Destination) {
    if(openPanels.includes(panel))closePanel(panel);
    else activatePanel(panel);
  }
  function closePanel(panel:Destination) {
    if(panel==='filters' && pendingMove)setFilterEditor(null);
    if(panel==='measures')setMeasureEditor(null);
    setPopupHint(prev=>prev?.panel===panel?null:prev);
    setOpenPanels(prev=>prev.filter(item=>item!==panel));
    requestAnimationFrame(()=>panelButtons.current[panel]?.focus({preventScroll:true}));
  }
  function explainQueryAction(panel:Destination,message:string) {
    setPopupHint({panel,message});
    activatePanel(panel);
  }
  function startFilter(id:string,source:DragSource,copy:boolean) {
    const count=definition.filters?.length??0;
    const field=byId[id];
    if(!field || filterEditor)return;
    const required=definition.filters?.some(rule=>rule.field===id && rule.scope==='output');
    const moving=source==='fields' && !copy && !required && field.entity!=='measure';
    setFilterEditor({index:count,rule:newFilterRule(field),moveField:moving?id:undefined});
    revealDestination('filters');
  }
  const dropField:DropField=(id,zone,source,{anchor,after,copy=false,filterIndex}={})=>{
    if(!byId[id] || id===anchor || id===pendingMove)return;
    if(zone==='filters'){startFilter(id,source,copy);return;}
    const isMeasure=byId[id].entity==='measure';
    if(zone==='measures' && !isMeasure){
      if(source==='objects' && byId[id].measure)openMeasureForField(id);
      return;
    }
    const panel=zone==='preview'?(isMeasure?'measures':'fields'):zone;
    if(source==='filters'){
      changeDefinition(prev=>{
        const fields=prev.fields.includes(id) && (copy || !anchor)?prev.fields:placeField(prev.fields,id,anchor,after);
        const filters=copy?prev.filters:(prev.filters??[]).filter((_,i)=>i!==filterIndex);
        return updateFieldSelection(prev,fields,filters,byId);
      });
      setNotice('');setError('');
      const selector=panel==='measures'?'[data-measure="'+id+'"] .measure-edit':'[data-column="'+id+'"] .move-field';
      requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(selector)?.focus());
    }else if(zone==='fields' && source==='fields' && anchor){
      changeFields(reorderFields(definition.fields,selectedFields,id,anchor,after));
    }else if(zone==='fields' || anchor || !definition.fields.includes(id)){
      changeFields(placeField(definition.fields,id,anchor,after));
    }
    revealDestination(panel);
  };
  function selectObjectField(id:string) {
    if(id===pendingMove)return;
    const inColumns=definition.fields.includes(id);
    const inFilters=definition.filters?.some(rule=>rule.field===id);
    if(!inColumns && inFilters){
      explainQueryAction('fields','Drag this field onto the sidebar button, or hold Ctrl while dragging it between Fields and Filters, to use it in both.');
      return;
    }
    setPopupHint(null);
    toggle(id);
  }
  function trackField(source:DragSource,id:string|null) {
    setPickedField(id===null?null:{source,id});
  }
  function moveOutputColumn(id:string,anchor:string,after:boolean) {
    if(id===anchor)return;
    // Leave the positions of columns hidden by grouping alone.
    changeFields(reorderFields(definition.fields,outputIds,id,anchor,after));
  }
  function discardOK() { return !dirty || window.confirm('Discard unsaved dataset changes?'); }
  async function openList() {
    setModalError(''); setListing([]); setDialog('open'); setWorking(true);
    try { setListing(await client.list()); } catch(e) { setModalError(message(e)); } finally {setWorking(false);}
  }
  async function openReport(id:string) {
    if (!discardOK()) return;
    setWorking(true); setModalError('');
    try { const r=await client.open(id);
      const opened=editorDefinition(r.definition,sourceCatalog.fields);
      setEditorSession(n=>n+1);setFilterEditor(null);setPickedField(null);setPreviewDropActive(false);setPopupHint(null);
      setOpenPanels([]);
      setMeasureEditor(null);
      setHistory({entries:[{definition:opened,title:r.name}],index:0});
      setSaved(r); setBaseTitle(r.name); setRenaming(false); setBaseline(definitionKey(opened));
      setResult(null); setDialog(null); setNotice('Dataset opened'); void run(opened);
    } catch(e) {setModalError(message(e));} finally {setWorking(false);}
  }
  async function save(e:React.FormEvent) {
    e.preventDefault(); if (working || !name.trim() || !hasOutput) return;
    setWorking(true); setModalError('');
    try { const overwrite=collision?{id:collision.id,revision:collision.revision}:undefined;
      const r=await client.save(name.trim(),definition,saved,overwrite,folderId);
      setSaved(r); changeTitle(r.name); setBaseTitle(r.name); setBaseline(definitionKey(r.definition)); setDialog(null); setCollision(null); setNotice('Dataset saved');
    } catch(e) {
      setCollision(e instanceof RequestError && e.overwriteTarget ? e.overwriteTarget : null);
      if (!(e instanceof RequestError && e.overwriteTarget)) setModalError(message(e));
    } finally {setWorking(false);}
  }
  const close=() => {if (!working) setDialog(null);};
  return <div className="shell">
    <div className="editor-header">
    <WorkspaceBar onReports={onReports && (()=>{if(discardOK())onReports();})}/>
    <header className="editor-bar">
      <div className="bar-title">
        {renaming ? <form className="title-edit" onSubmit={e=>{e.preventDefault();if(name.trim()){changeTitle(name.trim());setRenaming(false);}}}>
          <input autoFocus aria-label="Dataset title" maxLength={80} required value={name} onFocus={e=>e.target.select()}
            onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();setRenaming(false);}}}/>
          <div className="title-edit-actions">
            <button type="submit" className="primary-btn" disabled={!name.trim()}>Apply title</button>
            <button type="button" className="secondary-btn" onClick={()=>setRenaming(false)}>Cancel</button>
          </div>
        </form> : <h1><button className="rename-title" title="Rename dataset" aria-label={'Rename dataset: '+title} onClick={()=>{setName(title);setRenaming(true);}}>
          <span>{title}</span><Icon name="edit" size={15}/></button></h1>}
      </div>
      <div className="editor-actions">
        {!onReports && <button type="button" className="secondary-btn" onClick={openList}>
          <Icon name="folder" size={16}/>Saved datasets</button>}
        <div className="editor-history" role="group" aria-label="Edit history">
          <button type="button" className="secondary-btn" aria-label="Undo" title="Undo"
            disabled={historyLocked || history.index===0} onClick={()=>moveHistory(-1)}><Icon name="undo" size={16}/></button>
          <button type="button" className="secondary-btn" aria-label="Redo" title="Redo"
            disabled={historyLocked || history.index===history.entries.length-1} onClick={()=>moveHistory(1)}><Icon name="redo" size={16}/></button>
        </div>
      </div>
    </header>
    </div>
    <main className="editor-content" onKeyDown={e=>{
      const target=e.target as HTMLElement;
      if(openPanels.length && !pickedField && e.key==='Escape' && !e.defaultPrevented && !target.closest('dialog[open]')){
        e.preventDefault();
        const panel=target.closest<HTMLElement>('[data-builder-popup]')?.dataset.builderPopup as Destination|undefined;
        closePanel(panel??openPanels[openPanels.length-1]);
      }
    }}>
      <LibraryLayout newReport={newReport} editorSession={editorSession} openPanels={openPanels}
        togglePanel={togglePanel} closePanel={closePanel} activatePanel={activatePanel} panelButtons={panelButtons}
        previewPane={previewPane}
        sidebarActions={<>
          <button type="button" className="primary-btn preview-run" data-current={previewCurrent}
            aria-label="Run preview" aria-describedby="preview-run-status" aria-controls="report-preview"
            aria-busy={busy} title={'Run preview · '+previewStatus} disabled={busy || !hasOutput || !!pendingMove}
            onClick={()=>void run(definition)}><Icon name="play" size={16}/></button>
          <span id="preview-run-status" className="sr-only" role="status">{previewStatus}</span>
          <button type="button" className="primary-btn save-dataset" data-dirty={dirty}
            aria-label="Save dataset" title={'Save dataset · '+saveStatus}
            aria-describedby="dataset-save-status" disabled={!hasOutput || renaming || !!pendingMove || !!measureEditor}
            onClick={()=>{setCollision(null);setModalError('');setName(title);setDialog('save');}}>
            <Icon name="save" size={16}/>
          </button>
          <span id="dataset-save-status" className="sr-only" role="status">{saveStatus}</span>
        </>}
        objectsCollapsed={objectsCollapsed} toggleObjects={()=>setObjectsCollapsed(!objectsCollapsed)}
        library={<FieldLibrary key={editorSession} catalog={catalog} fields={selectedFields} selectField={selectObjectField}
          drop={dropField} onInteraction={id=>trackField('objects',id)} onPreviewHover={setPreviewDropActive}/>}
        panels={{
          fields:{visible:fieldsOpen && !previewDropActive,highlight:fieldsTarget,acceptsDrop:true,content:<>
            {popupHint?.panel==='fields' && <p className="query-drag-hint" role="status">{popupHint.message}</p>}
            <FieldsPanel fields={columns} outputIds={outputIds}
              entities={catalog.entities} columnNames={definition.columnNames} rename={renameColumn}
              order={definition.order??[]} drop={dropField} onInteraction={id=>trackField('fields',id)} onPreviewHover={setPreviewDropActive}
              remove={toggle} sort={changeSort}
              groupBy={groupBy} summary={grouped} canSummarize={summaryIds.length>0 && !hasSelectedMeasure} onSummaryChange={setSummary}
              byId={byId} measures={definition.measures} onAggregate={chooseAggregation}
              onMeasure={openMeasureForField} editingMeasure={!!measureEditor}/>
          </>},
          filters:{visible:filtersOpen && !previewDropActive,highlight:filtersTarget,acceptsDrop:filtersAcceptDrop,content:<>
            {popupHint?.panel==='filters' && <p className="query-drag-hint" role="status">{popupHint.message}</p>}
            <FiltersPanel fields={catalog.fields} entities={catalog.entities} lookup={lookup} rules={definition.filters??[]}
              columnNames={definition.columnNames} rename={renameColumn} open={filtersOpen}
              editor={filterEditor} setEditor={setFilterEditor} drop={dropField} onInteraction={id=>trackField('filters',id)} onPreviewHover={setPreviewDropActive}
              selectedFields={definition.fields} mode={definition.mode} groupingNotice={groupingNotice} aggregations={definition.aggregations} onChange={changeFilters}/>
          </>},
          measures:{visible:measuresOpen && !previewDropActive,highlight:measuresTarget,acceptsDrop:measuresTarget,content:<>
            {popupHint?.panel==='measures' && <p className="query-drag-hint" role="status">{popupHint.message}</p>}
            {measureEditor?<MeasureEditor key={measureEditor.id??measureEditor.source??'new'} fields={sourceCatalog.fields}
              source={sourceField && {...sourceField,label:definition.columnNames?.[sourceField.id]??sourceField.label}}
              initial={measureEditor.id?definition.measures?.[measureEditor.id]:undefined}
              replaceLabel={replaceField && (definition.columnNames?.[replaceField.id]??replaceField.label)}
              groupingNotice={measureEditor.id?undefined:measureNotice}
              onApply={applyMeasure} onCancel={()=>closeMeasureEditor(measureEditor.id)}/>:
              <MeasuresPanel fields={measures} outputIds={outputIds} columnNames={definition.columnNames}
                canCreate={sourceCatalog.fields.length>0} onCreate={()=>setMeasureEditor({})} onEdit={id=>setMeasureEditor({id})}
                onToggle={toggle} drop={dropField}
                onInteraction={id=>trackField('measures',id)} onPreviewHover={setPreviewDropActive}/>}
          </>},
        }}/>
      <PreviewPane paneRef={previewPane} data={displayData} outputIds={outputIds} byId={byId} error={error}
        entities={catalog.entities} columnNames={definition.columnNames} move={moveOutputColumn}
        rename={renameColumn} busy={busy} hasFields={Boolean(definition.fields.length)}/>
      <p className="sr-only" role="status">{notice}</p>
    </main>
    {dialog==='save' && <Modal title={collision?'Replace saved dataset?':'Save dataset'} close={close}><form onSubmit={save}>
      {collision ? <p className="modal-note">Replace the saved definition of <strong>{collision.name}</strong> with this dataset?
        {saved && <> Your previously saved dataset, <strong>{saved.name}</strong>, will keep its own definition.</>}</p> : <>
      <label className="input-label" htmlFor="report-name">Dataset name</label><input className="name-input" id="report-name" maxLength={80} required autoFocus
        value={name} onFocus={e => e.target.select()} onChange={e => setName(e.target.value)}/></>}
      {modalError && <p role="alert" className="alert">{modalError}</p>}
      <footer><button type="button" className="secondary-btn" onClick={collision?()=>setCollision(null):close} disabled={working}>{collision?'Go back':'Cancel'}</button>
        <button className="primary-btn" type="submit" disabled={working || !name.trim()}>{working?'Saving…':collision?'Replace dataset':'Save'}</button></footer>
    </form></Modal>}
    {dialog==='open' && <Modal title="Saved datasets" close={close}>
      {working && <p role="status" className="modal-note">Loading…</p>}
      {!!modalError && <p role="alert" className="alert">{modalError}</p>}
      {!working && !modalError && !listing.length && <p className="modal-note">Your saved datasets will appear here.</p>}
      <div className="saved-list">{listing.map(r => <button key={r.id} disabled={working} onClick={() => void openReport(r.id)}>
        <span className="saved-icon"><Icon name="document"/></span><span><strong>{r.name}</strong>
        <small>{new Date(r.updated).toLocaleString()}</small></span><Icon name="arrow" size={15}/></button>)}</div>
    </Modal>}
  </div>;
}
