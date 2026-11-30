import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Catalog, Collision, ColumnNames, datasetFields, Definition, Field, Formula, Order, Preview, ReportClient, ReportFilter,
  RequestError, resultLabel, SavedInfo, SavedReport, summarizes} from '../client';
import {Modal} from '../shared/Modal';
import {ObjectsPane} from './ObjectsPane';
import {Icon} from '../shared/Icon';
import {PreviewPane} from '../preview/PreviewPane';
import {BuilderView,BuilderViewTabs} from '../preview/BuilderViewTabs';
import {FilterEditor,FiltersPanel,newFilterRule} from './filters/FiltersPanel';
import {EditorLayout} from './EditorLayout';
import {FieldsPanel} from './fields/FieldsPanel';
import {MeasureEditor} from './fields/MeasureEditor';
import {CustomFieldEditor} from './fields/CustomFieldEditor';
import {convertColumn,editorDefinition,measureAggregations} from './fields/measureConversion';
import {Destination,DragSource,DropField} from './useFieldDrag';
import {WorkspaceBar} from '../workspace/WorkspaceBar';
import {PreviewTimeout} from '../preview/PreviewControls';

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
    const m=definitions[id];
    if('expression' in m)return [id,preview?null:m.name,m.format,m.expression,m.aggregate];
    const right=m.right;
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
// A presentation change or an inactive rule can reuse the last calculated rows.
function previewKey(d:Definition,outputIds:string[]) {
  return definitionKey({...d,fields:[...outputIds].sort(),groupBy:d.mode==='summary'?d.groupBy?.filter(id=>outputIds.includes(id)):undefined,columnNames:undefined,
    filters:d.filters?.filter(rule=>rule.enabled),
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
  const mode=fields.some(id=>summarizes(d.measures?.[id]))?'summary':d.mode;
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
  const blank=useMemo<Definition>(()=>({version:sourceCatalog.starter.version,source:sourceCatalog.starter.source,
    catalogRevision:sourceCatalog.starter.catalogRevision,mode:'summary',fields:[]}),[sourceCatalog.starter]);
  const rawInitial=initialReport?.definition ?? (onReports ? blank : sourceCatalog.starter);
  const initial=useMemo(()=>editorDefinition(rawInitial,sourceCatalog.fields),[rawInitial,sourceCatalog.fields]);
  const newReport=Boolean(onReports && !initialReport);
  const initialTitle=initialReport?.name ?? (onReports || sourceCatalog.revision?'Untitled dataset':'Sales by state and product');
  const [history,setHistory]=useState<EditHistory>(()=>({entries:[{definition:initial,title:initialTitle}],index:0}));
  const {definition,title}=history.entries[history.index];
  const catalog=useMemo(()=>({...sourceCatalog,fields:datasetFields(sourceCatalog.fields,definition.measures)}),[sourceCatalog,definition.measures]);
  const [measureEditor,setMeasureEditor]=useState<{id?:string;source?:string;replace?:boolean;custom?:boolean}|null>(null);
  const fieldsListScroll=useRef(0);
  const [baseTitle,setBaseTitle]=useState(title);
  const [renaming,setRenaming]=useState(false);
  const [collision,setCollision]=useState<Collision|null>(null);
  const [saved, setSaved] = useState<SavedInfo | null>(initialReport??null);
  const [baseline, setBaseline] = useState(definitionKey(initial));
  const [result, setResult] = useState<{data:Preview; key:string} | null>(null);
  const [previewStartedAt,setPreviewStartedAt]=useState<number|null>(null);
  const busy=previewStartedAt!==null;
  const previewTimeout=sourceCatalog.previewTimeoutSeconds;
  const [previewCancelled,setPreviewCancelled]=useState(false);
  const [previewFailure,setPreviewFailure]=useState<{key:string;error:Error}|null>(null);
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
  const canvasRef=useRef<HTMLElement>(null);
  const [view,setView]=useState<BuilderView>('preview');
  const [pickedField,setPickedField]=useState<{source:DragSource;id:string}|null>(null);
  const [fieldsHint,setFieldsHint]=useState('');
  const fieldsOpen=openPanels.includes('fields');
  const filtersOpen=openPanels.includes('filters');
  const byId = useMemo(() => Object.fromEntries(catalog.fields.map(f => [f.id, f])) as Record<string,Field>, [catalog]);
  const fieldsTarget=!!pickedField && pickedField.source!=='fields';
  const filtersTarget=!!pickedField && pickedField.source!=='filters';
  const filtersAcceptDrop=!filterEditor;
  const historyLocked=renaming || !!dialog || !!pickedField || !!measureEditor || (filtersOpen && !!filterEditor);
  const [notice,setNotice] = useState('');
  const previewRequest=useRef<AbortController|null>(null);
  const selectedFields=definition.fields.filter(id=>id!==pendingMove);
  const columns=selectedFields.map(id=>byId[id]);
  const hasSelectedMeasure=definition.fields.some(id=>summarizes(definition.measures?.[id]));
  const supportsCustom=sourceCatalog.starter.version===3;
  const groupBy=definition.fields.filter(id=>definition.measures?.[id]?!summarizes(definition.measures[id]):
    !definition.aggregations?.[id] && includesDimension(definition,id));
  const grouped=definition.mode==='summary';
  function describeGrouping(ids:string[]) {
    if(!ids.length)return 'This measure summarizes all matching rows in one result.';
    return 'This measure groups rows by '+ids.map(id=>resultLabel(byId[id],undefined,definition.columnNames?.[id])).join(', ')+'.';
  }
  const groupingNotice=grouped?undefined:describeGrouping(groupBy);
  const sourceField=measureEditor?.source?byId[measureEditor.source]:undefined;
  const editingFormula=measureEditor?.id?definition.measures?.[measureEditor.id]:undefined;
  const replaceField=measureEditor?.replace && sourceField && definition.fields.includes(sourceField.id)?sourceField:undefined;
  const summaryIds=useMemo(()=>summaryFields(definition,byId),[definition,byId]);
  const outputIds=grouped?summaryIds:definition.fields;
  const hasOutput=outputIds.length>0;
  const lookup=useCallback((field:string,query:string,offset:number,signal?:AbortSignal)=>
    client.values(field,query,offset,definition.version,{source:definition.source,catalogRevision:definition.catalogRevision},signal),
  [client,definition.version,definition.source,definition.catalogRevision]);
  const key = definitionKey(definition);
  const dirty = key !== baseline || title!==baseTitle || Boolean(initialReport?.repairPending && saved?.revision===initialReport.revision);
  const saveStatus=dirty?'Unsaved changes':saved?'Saved':'Draft';
  const queryKey=previewKey(definition,outputIds);
  const error=previewFailure?.key===queryKey?previewFailure.error:null;
  const shown = hasOutput && result?.key===queryKey ? result : null;
  const lastCompatible=hasOutput && result && result.data.fields.length===outputIds.length &&
    outputIds.every(id=>result.data.fields.includes(id))?result:null;
  const visibleResult=shown??lastCompatible;
  const previewCurrent=Boolean(shown && !error && !previewCancelled);
  const previewStatus=busy?'Running preview…':previewCancelled?'Preview canceled':previewCurrent?'Up to date':'Needs refresh';
  const previewAction=busy?'Cancel preview':'Run preview';
  const displayData=useMemo(()=>{
    if(!visibleResult)return null;
    const original=visibleResult.data;
    const indexes=outputIds.map(id=>original.fields.indexOf(id));
    return {...original,fields:outputIds,rows:original.rows.map(row=>indexes.map(i=>i<0?null:row[i]))};
  },[visibleResult,outputIds]);

  const abortPreview=useCallback(()=>{
    previewRequest.current?.abort();
    previewRequest.current=null;
  },[]);
  useEffect(()=>abortPreview,[abortPreview]);

  async function run(d:Definition,exactTotal=false) {
    abortPreview();
    const request=new AbortController();
    previewRequest.current=request;
    const requestedKey=previewKey(d,d.mode==='summary'?summaryFields(d,byId):d.fields);
    setPreviewStartedAt(performance.now());setPreviewFailure(null);setPreviewCancelled(false);
    try {
      const data=await client.preview(d,{exactTotal},request.signal);
      if(!request.signal.aborted)setResult({data,key:previewKey(d,data.fields)});
    } catch(e) {
      if(!request.signal.aborted)setPreviewFailure({key:requestedKey,error:e instanceof Error?e:new Error(message(e))});
    } finally {
      if(previewRequest.current===request){previewRequest.current=null;setPreviewStartedAt(null);}
    }
  }
  function cancelPreview() {
    abortPreview();
    setPreviewStartedAt(null);setPreviewCancelled(true);
  }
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
    setFieldsHint('');
    setNotice('');
  }
  function keepOutputColumn(id:string) {
    const name=definition.columnNames?.[id]??byId[id].label;
    if(definition.measures?.[id])explainFieldsAction('Remove the output filter for '+name+' before hiding this measure.');
    else explainFieldsAction('Change the output filter for '+name+' to Input rows or remove it before hiding this column.');
  }
  function changeFields(fields:string[]) {
    const dependent=definition.filters?.find(rule=>rule.scope==='output' && !fields.includes(rule.field));
    if(dependent){
      keepOutputColumn(dependent.field);
      return;
    }
    const summarize=!!groupingNotice && fields.some(id=>summarizes(definition.measures?.[id]));
    if(summarize && !window.confirm(groupingNotice+' Add the measure?'))return;
    changeDefinition(prev=>updateFieldSelection(prev,fields,prev.filters,byId));
    setNotice('');
  }
  function changeFilters(filters:ReportFilter[]) {
    changeDefinition(prev=>withFilters(prev,filters,byId,pendingMove));
    setFieldsHint('');
    setNotice('');
  }
  function renameColumn(field:Field,value:string) {
    changeDefinition(prev=>{
      const measure=prev.measures?.[field.id];
      if(measure)return {...prev,measures:{...prev.measures,[field.id]:{...measure,name:value}}};
      const columnNames={...prev.columnNames};
      if(value===resultLabel(field))delete columnNames[field.id];
      else columnNames[field.id]=value;
      return {...prev,columnNames};
    });
  }
  function applyMeasure(measure:Formula) {
    if(!measureEditor)return;
    const editing=measureEditor.id;
    const replacing=replaceField?.id;
    const id=editing??'measure.'+crypto.randomUUID();
    changeDefinition(prev=>{
      if(replacing && !('expression' in measure)){
        if(!prev.fields.includes(replacing))return prev;
        const converted=convertColumn(prev,replacing,id,measure);
        return updateFieldSelection(converted,converted.fields,converted.filters,byId);
      }
      const next={...prev,measures:{...prev.measures,[id]:measure}};
      return updateFieldSelection(next,editing?prev.fields:[...prev.fields,id],prev.filters,byId);
    });
    if(replacing && filterEditor?.rule.field===replacing && filterEditor.rule.scope==='output'){
      setFilterEditor({...filterEditor,moveField:undefined,rule:{...filterEditor.rule,field:id}});
    }
    setFieldsHint('');setNotice('');
    closeMeasureEditor(id);
  }
  function openMeasureEditor(id?:string) {
    if(measureEditor || (!id && !supportsCustom) || (id && (id===pendingMove ||
        (!definition.measures?.[id] && !measureAggregations(byId[id]).length))))return;
    fieldsListScroll.current=document.querySelector<HTMLElement>('#fields-pane > .query-scroll')?.scrollTop??0;
    const formula=id?definition.measures?.[id]:undefined;
    if(!id || formula && 'expression' in formula)setMeasureEditor({id,custom:true});
    else if(formula)setMeasureEditor({id});
    else setMeasureEditor({source:id,replace:definition.fields.includes(id)});
    revealDestination('fields');
  }
  function focusFieldsPane(id?:string,scrollTop?:number) {
    requestAnimationFrame(()=>{
      const pane=document.getElementById('fields-pane');
      const list=pane?.querySelector<HTMLElement>('.query-scroll');
      if(list && scrollTop!==undefined)list.scrollTop=scrollTop;
      const row=id && pane?.querySelector<HTMLButtonElement>('[data-column="'+id+'"] .field-open');
      (row || pane?.querySelector<HTMLElement>('.measure-heading input, .add-custom'))?.focus();
    });
  }
  function closeMeasureEditor(id=measureEditor?.id??measureEditor?.source) {
    setMeasureEditor(null);
    focusFieldsPane(id,fieldsListScroll.current);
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
    setNotice('');
  }
  function setSummary(summary:boolean) {
    if(!summary && hasSelectedMeasure)return;
    const hidden=summary && definition.filters?.find(rule=>rule.scope==='output' && definition.aggregations?.[rule.field]==='none');
    if(hidden){
      keepOutputColumn(hidden.field);
      return;
    }
    changeDefinition(prev=>({...prev,mode:summary?'summary':'detail'}));
    setNotice('');
  }
  function activatePanel(panel:Destination) {
    setOpenPanels(prev=>prev[prev.length-1]===panel?prev:[...prev.filter(item=>item!==panel),panel]);
  }
  function revealDestination(panel:Destination) {
    activatePanel(panel);
    setFieldsHint('');
  }
  function togglePanel(panel:Destination) {
    if(openPanels.includes(panel))closePanel(panel);
    else activatePanel(panel);
  }
  function closePanel(panel:Destination) {
    if(panel==='filters')setFilterEditor(null);
    if(panel==='fields'){setMeasureEditor(null);setFieldsHint('');}
    setOpenPanels(prev=>prev.filter(item=>item!==panel));
    requestAnimationFrame(()=>panelButtons.current[panel]?.focus({preventScroll:true}));
  }
  function explainFieldsAction(message:string) {
    setFieldsHint(message);
    activatePanel('fields');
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
    if(source==='filters'){
      changeDefinition(prev=>{
        const fields=prev.fields.includes(id) && (copy || !anchor)?prev.fields:placeField(prev.fields,id,anchor,after);
        const filters=copy?prev.filters:(prev.filters??[]).filter((_,i)=>i!==filterIndex);
        return updateFieldSelection(prev,fields,filters,byId);
      });
      setNotice('');
      focusFieldsPane(id);
    }else if(zone==='fields' && source==='fields' && anchor){
      changeFields(reorderFields(definition.fields,selectedFields,id,anchor,after));
    }else if(zone==='fields' || anchor || !definition.fields.includes(id)){
      changeFields(placeField(definition.fields,id,anchor,after));
    }
    revealDestination('fields');
  };
  function selectObjectField(id:string) {
    if(id===pendingMove)return;
    const inColumns=definition.fields.includes(id);
    const inFilters=definition.filters?.some(rule=>rule.field===id);
    if(!inColumns && inFilters){
      explainFieldsAction('Drag this field onto the Fields sidebar button, or hold Ctrl while dragging it between Fields and Filters, to use it in both.');
      return;
    }
    setFieldsHint('');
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
      if(r.definition.source!==sourceCatalog.starter.source || (r.definition.catalogRevision &&
          r.definition.catalogRevision!==sourceCatalog.revision))throw new Error('Open this dataset from the Datasets library to load its data model.');
      const opened=editorDefinition(r.definition,sourceCatalog.fields);
      setEditorSession(n=>n+1);setFilterEditor(null);setPickedField(null);setFieldsHint('');
      setOpenPanels([]);
      setMeasureEditor(null);
      setView('preview');
      setHistory({entries:[{definition:opened,title:r.name}],index:0});
      setSaved(r); setBaseTitle(r.name); setRenaming(false); setBaseline(definitionKey(opened));
      abortPreview();
      setPreviewStartedAt(null);setPreviewFailure(null);setPreviewCancelled(false);setResult(null);
      setDialog(null);setNotice('Dataset opened');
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
  return <div className="shell" onKeyDown={e=>{
    const target=e.target as HTMLElement;
    if(openPanels.length && !pickedField && e.key==='Escape' && !e.defaultPrevented && !target.closest('dialog[open]')){
      e.preventDefault();
      const panel=target.closest<HTMLElement>('[data-builder-popup]')?.dataset.builderPopup as Destination|undefined;
      closePanel(panel??openPanels[openPanels.length-1]);
    }
  }}>
    <div className="editor-header">
    <WorkspaceBar sourceLabel={sourceCatalog.sourceLabel} onReports={onReports && (()=>{if(discardOK())onReports();})}/>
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
        {!renaming && sourceCatalog.revision && <span className="dataset-model-label" title="Data model">
          <Icon name="schema" size={15}/>{sourceCatalog.label}</span>}
        {previewStartedAt!==null && previewTimeout!==undefined && previewTimeout>0 &&
          <PreviewTimeout startedAt={previewStartedAt} seconds={previewTimeout}/>}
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
        <div className="editor-dataset-actions" role="group" aria-label="Dataset actions">
          <button type="button" className="primary-btn save-dataset" data-dirty={dirty}
            aria-label="Save dataset" title={'Save dataset · '+saveStatus}
            aria-describedby="dataset-save-status" disabled={!hasOutput || renaming || !!pendingMove || !!measureEditor}
            onClick={()=>{setCollision(null);setModalError('');setName(title);setDialog('save');}}>
            <Icon name="save" size={16}/>
          </button>
          <span id="dataset-save-status" className="sr-only" role="status">{saveStatus}</span>
          <button type="button" className="primary-btn preview-run" data-current={previewCurrent && !busy}
            aria-label={previewAction} aria-describedby="preview-run-status" aria-controls="report-preview"
            title={previewAction+' · '+previewStatus} disabled={!busy && (!hasOutput || !!pendingMove)}
            onClick={busy?cancelPreview:()=>{setView('preview');void run(definition);}}>
            <Icon name={busy?'stop':'play'} size={16}/>
          </button>
          <span id="preview-run-status" className="sr-only" role="status">{previewStatus}</span>
        </div>
        <BuilderViewTabs view={view} onViewChange={setView}/>
      </div>
    </header>
    </div>
    <main className="editor-content">
      <EditorLayout newReport={newReport} editorSession={editorSession} openPanels={openPanels}
        togglePanel={togglePanel} closePanel={closePanel} activatePanel={activatePanel} panelButtons={panelButtons}
        canvasRef={canvasRef}
        objectsCollapsed={objectsCollapsed} toggleObjects={()=>setObjectsCollapsed(!objectsCollapsed)}
        library={<ObjectsPane key={editorSession} catalog={catalog} fields={selectedFields} selectField={selectObjectField}
          drop={dropField} onInteraction={id=>trackField('objects',id)}/>}
        panels={{
          fields:{visible:fieldsOpen,highlight:fieldsTarget,acceptsDrop:!measureEditor,content:<>
            {fieldsHint && <p className="query-drag-hint" role="status">{fieldsHint}</p>}
            {measureEditor?.custom?
              <CustomFieldEditor catalog={sourceCatalog}
                initial={editingFormula && 'expression' in editingFormula?editingFormula:undefined}
                formatLocked={!!measureEditor.id && !!definition.filters?.some(rule=>rule.field===measureEditor.id)}
                onApply={applyMeasure} onCancel={()=>closeMeasureEditor()}/>:
              measureEditor?<MeasureEditor catalog={sourceCatalog}
                source={sourceField && {...sourceField,label:resultLabel(sourceField,undefined,definition.columnNames?.[sourceField.id])}}
                initial={editingFormula && !('expression' in editingFormula)?editingFormula:undefined}
                replaceLabel={replaceField && resultLabel(replaceField,undefined,definition.columnNames?.[replaceField.id])}
                groupingFields={groupBy.filter(id=>id!==replaceField?.id).map(id=>resultLabel(byId[id],undefined,definition.columnNames?.[id]))}
                onApply={applyMeasure} onCancel={()=>closeMeasureEditor()}/>:
              <FieldsPanel fields={columns} outputIds={outputIds}
                entities={catalog.entities} columnNames={definition.columnNames} rename={renameColumn}
                order={definition.order??[]} drop={dropField} onInteraction={id=>trackField('fields',id)}
                remove={toggle} sort={changeSort} onMeasure={openMeasureEditor}
                groupBy={groupBy} summary={grouped} canSummarize={summaryIds.length>0 && !hasSelectedMeasure} onSummaryChange={setSummary}/>}
          </>,footer:!measureEditor && <div className="field-pane-actions">
            <button type="button" className="primary-btn add-custom" disabled={!supportsCustom}
              title={supportsCustom?undefined:'Custom SQL is available for PostgreSQL datasets.'} onClick={()=>openMeasureEditor()}>
              <Icon name="plus" size={14}/>Add Custom
            </button>
          </div>},
          filters:{visible:filtersOpen,highlight:filtersTarget,acceptsDrop:filtersAcceptDrop,content:
            <FiltersPanel fields={catalog.fields} entities={catalog.entities} lookup={lookup} rules={definition.filters??[]}
              columnNames={definition.columnNames} rename={renameColumn} open={filtersOpen}
              editor={filterEditor} setEditor={setFilterEditor} drop={dropField} onInteraction={id=>trackField('filters',id)}
              selectedFields={definition.fields} mode={definition.mode} groupingNotice={groupingNotice} aggregations={definition.aggregations} onChange={changeFilters}/>},
        }}/>
      <PreviewPane key={editorSession} paneRef={canvasRef} view={view}
        data={displayData} outputIds={outputIds} byId={byId} error={error} stale={!previewCurrent}
        ranAt={result?.data.ranAt} cancelled={previewCancelled}
        retry={()=>void run(definition)} count={()=>void run(definition,true)}
        catalog={sourceCatalog} columnNames={definition.columnNames} move={moveOutputColumn}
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
