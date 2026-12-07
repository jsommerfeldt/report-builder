import React, {useCallback,useEffect,useLayoutEffect,useMemo,useReducer,useRef,useState} from 'react';
import {Catalog,datasetFields,Definition,Field,Formula,Order,Overwrite,ReportClient,ReportFilter,
  resultLabel,SavedInfo,SavedReport,summarizes} from '../client';
import {Modal} from '../shared/Modal';
import {ObjectsPane} from './ObjectsPane';
import {Icon} from '../shared/Icon';
import {PreviewPane} from '../preview/PreviewPane';
import {FilterEditor,FiltersPanel,newFilterRule} from './filters/FiltersPanel';
import {EditorLayout} from './EditorLayout';
import {PopupPanel} from './FloatingPane';
import {useSqlPane} from './SqlPane';
import {SaveDatasetPane} from './SaveDatasetPane';
import {FieldsPanel} from './fields/FieldsPanel';
import {MeasureEditor} from './fields/MeasureEditor';
import {CustomFieldEditor} from './fields/CustomFieldEditor';
import {defaultSumForField,measureAggregations,originalColumnId} from './fields/measureConversion';
import {definitionKey,DraftAction,draftReducer,EditHistory,includesDimension,placeField,reorderFields,startDraft,summaryFields} from './draftReducer';
import {useDatasetPreview} from './useDatasetPreview';
import {Destination,DragSource,DropField} from './useFieldDrag';
import {WorkspaceBar} from '../workspace/WorkspaceBar';
import {PreviewTimeout} from '../preview/PreviewControls';
import {compatibleFactModels,switchFactModel} from './factModels';
import {showObjectReturn} from './objectDropFeedback';

const message = (e: unknown) => e instanceof Error ? e.message : 'The operation failed.';
interface BuilderProps {catalog:Catalog; facts?:Catalog[]; client:ReportClient; initialReport?:SavedReport; folderId?:string|null; onReports?():void}

export function ReportBuilder({catalog:initialCatalog,facts,client,initialReport,folderId,onReports}:BuilderProps) {
  const blank=useMemo<Definition>(()=>({version:initialCatalog.starter.version,source:initialCatalog.starter.source,
    catalogRevision:initialCatalog.starter.catalogRevision,mode:'summary',fields:[]}),[initialCatalog.starter]);
  const initial=initialReport?.definition ?? (onReports ? blank : initialCatalog.starter);
  const newReport=Boolean(onReports && !initialReport);
  const initialTitle=initialReport?.name ?? (onReports || initialCatalog.revision?'Untitled dataset':'Sales by state and product');
  const [history,dispatch]=useReducer((state:EditHistory,action:DraftAction)=>{
    const source=state.entries[state.index].definition.source;
    const base= 'base' in action ? action.base : undefined;
    const model=facts?.find(fact=>fact.starter.source===(base?.source??source))??initialCatalog;
    return draftReducer(state,action,Object.fromEntries(model.fields.map(field=>[field.id,field])));
  },
    {definition:initial,title:initialTitle},startDraft);
  const {definition,title}=history.entries[history.index];
  const sourceCatalog=facts?.find(fact=>fact.starter.source===definition.source)??initialCatalog;
  const sourceById=useMemo(()=>Object.fromEntries(sourceCatalog.fields.map(field=>[field.id,field])),[sourceCatalog.fields]);
  const catalog=useMemo(()=>({
    ...sourceCatalog,
    entities:{...sourceCatalog.entities,measure:'Custom Fields'},
    fields:datasetFields(sourceCatalog.fields,definition.measures),
  }),[sourceCatalog,definition.measures]);
  const pickerCatalog=useMemo(()=>{
    if(!facts)return catalog;
    const fields=new Map([...facts.flatMap(fact=>fact.fields),...catalog.fields].map(field=>[field.id,field]));
    return {...catalog,fields:Array.from(fields.values()),
      entities:Object.assign({},...facts.map(fact=>fact.entities),catalog.entities),
      entityIcons:Object.assign({},...facts.map(fact=>fact.entityIcons),catalog.entityIcons)};
  },[catalog,facts]);
  const [measureEditor,setMeasureEditor]=useState<{id?:string;source?:string;replace?:boolean;custom?:boolean}|null>(null);
  const fieldsListScroll=useRef(0);
  const [baseTitle,setBaseTitle]=useState(title);
  const [renaming,setRenaming]=useState(false);
  const [name,setName]=useState('');
  const renameTitleButton=useRef<HTMLButtonElement>(null);
  const titleMeasure=useRef<HTMLSpanElement>(null);
  const updateTitleWidth=useCallback(()=>{
    const measure=titleMeasure.current;
    if(measure)measure.parentElement?.style.setProperty('--title-text-width',Math.ceil(measure.getBoundingClientRect().width)+'px');
  },[]);
  useLayoutEffect(updateTitleWidth,[renaming,name,updateTitleWidth]);
  useLayoutEffect(()=>{
    const measure=titleMeasure.current;
    if(!measure)return;
    const observer=new ResizeObserver(updateTitleWidth);
    observer.observe(measure);
    return ()=>observer.disconnect();
  },[renaming,updateTitleWidth]);
  const [saved, setSaved] = useState<SavedInfo | null>(initialReport??null);
  const [saving,setSaving]=useState(false);
  const [baseline, setBaseline] = useState(()=>definitionKey(initial));
  const previewTimeout=sourceCatalog.previewTimeoutSeconds;
  const [savedListOpen,setSavedListOpen]=useState(false);
  const [listing,setListing] = useState<SavedInfo[]>([]);
  const [working,setWorking] = useState(false);
  const [modalError,setModalError] = useState('');
  const [editorSession,setEditorSession] = useState(0);
  const [filterEditor,setFilterEditor]=useState<FilterEditor>(null);
  const pendingMove=filterEditor?.moveField;
  const [objectsCollapsed,setObjectsCollapsed]=useState(false);
  const [{open:openPanels},setPanels]=useState<{open:PopupPanel[];temporary:Destination[]}>({open:[],temporary:[]});
  const panelButtons=useRef<Partial<Record<PopupPanel,HTMLButtonElement|null>>>({});
  const canvasRef=useRef<HTMLElement>(null);
  const previewProgressSlot=useRef<HTMLSpanElement>(null);
  const [saveOpen,setSaveOpen]=useState(false);
  const saveButton=useRef<HTMLButtonElement>(null);
  const [pickedField,setPickedField]=useState<{source:DragSource;id:string}|null>(null);
  const pendingHover=useRef<{panel:Destination;timer:number}|null>(null);
  useEffect(()=>()=>window.clearTimeout(pendingHover.current?.timer),[]);
  const [fieldsHint,setFieldsHint]=useState('');
  const fieldsOpen=openPanels.includes('fields');
  const filtersOpen=openPanels.includes('filters');
  const sqlOpen=openPanels.includes('sql');
  const previewSql=client.previewSql;
  const byId = useMemo(() => Object.fromEntries(pickerCatalog.fields.map(f => [f.id, f])) as Record<string,Field>, [pickerCatalog]);
  const availableFacts=useMemo(()=>facts?compatibleFactModels(definition,facts):undefined,[definition,facts]);
  const blockedFields=useMemo(()=>{
    if(!availableFacts || availableFacts.length!==1)return new Set<string>();
    const available=new Set(availableFacts[0].fields.map(field=>field.id));
    return new Set(pickerCatalog.fields.filter(field=>!available.has(field.id) && !definition.measures?.[field.id]).map(field=>field.id));
  },[availableFacts,definition.measures,pickerCatalog.fields]);
  const lockedModel=availableFacts?.length===1?availableFacts[0].label:undefined;
  const fieldsTarget=!!pickedField && pickedField.source!=='fields';
  const filtersTarget=!!pickedField && pickedField.source!=='filters';
  const filtersAcceptDrop=!filterEditor;
  const historyLocked=renaming || saving || savedListOpen || !!pickedField || !!measureEditor || (filtersOpen && !!filterEditor);
  const [notice,setNotice] = useState('');
  const selectedFields=definition.fields.filter(id=>id!==pendingMove);
  const columns=selectedFields.map(id=>byId[id]);
  const hasSelectedMeasure=definition.fields.some(id=>summarizes(definition.measures?.[id]));
  const supportsCustom=sourceCatalog.starter.version===3;
  const canAddColumn=supportsCustom || sourceCatalog.fields.some(f=>f.measure && measureAggregations(f).length>0);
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
  const restoreId=measureEditor?.id??measureEditor?.source;
  const originalId=originalColumnId(definition,restoreId);
  const originalField=originalId?sourceById[originalId]:undefined;
  const restoreBlocked=originalField && !originalField.measure && (filterEditor?.rule.field===restoreId && filterEditor?.rule.scope==='output' ||
    definition.filters?.some(rule=>rule.field===restoreId && rule.scope==='output'))?'Remove the output filter on this measure before restoring its source column.':undefined;
  const replaceField=measureEditor?.replace && sourceField && definition.fields.includes(sourceField.id)?sourceField:undefined;
  const summaryIds=useMemo(()=>summaryFields(definition,byId),[definition,byId]);
  const outputIds=grouped?summaryIds:definition.fields;
  const hasOutput=outputIds.length>0;
  const sqlPane=useSqlPane({active:sqlOpen,definition,hasOutput,previewSql});
  const saveBlocked=client.canSave===false?'Your Superset role can preview datasets. Saving requires author access.':
    !hasOutput?'Choose a field in Objects before saving.':
    renaming || pendingMove || measureEditor?'Finish the current edit before saving.':undefined;
  const lookup=useCallback((field:string,query:string,offset:number,signal?:AbortSignal)=>{
    const alternate=Object.prototype.hasOwnProperty.call(sourceById,field)?undefined:
      facts?.find(fact=>fact.fields.some(candidate=>candidate.id===field));
    return client.values(field,query,offset,definition.version,{source:alternate?alternate.starter.source:definition.source,
      catalogRevision:alternate?alternate.revision:definition.catalogRevision},signal);
  },[client,definition.version,definition.source,definition.catalogRevision,facts,sourceById]);
  const key=useMemo(()=>definitionKey(definition),[definition]);
  const dirty = key !== baseline || title!==baseTitle || Boolean(initialReport?.repairPending && saved?.revision===initialReport.revision);
  const saveStatus=dirty?'Unsaved changes':saved?'Saved':'Draft';
  const publish=client.publish?.bind(client);
  const preview=useDatasetPreview(client,definition,outputIds,previewTimeout);
  useEffect(() => {
    if (!dirty) return;
    const warn=(e:BeforeUnloadEvent) => { e.preventDefault(); e.returnValue=''; };
    window.addEventListener('beforeunload',warn);
    return () => window.removeEventListener('beforeunload',warn);
  }, [dirty]);
  function moveHistory(step:-1|1) {
    if(historyLocked)return;
    dispatch({type:'history',step});
    setFilterEditor(null);
    setFieldsHint('');
    setNotice('');
  }
  function keepOutputColumn(id:string) {
    const name=definition.columnNames?.[id]??byId[id].label;
    if(definition.measures?.[id])explainFieldsAction('Remove the output filter for '+name+' before hiding this measure.');
    else explainFieldsAction('Change the output filter for '+name+' to Input rows or remove it before hiding this column.');
  }
  function prepareSource(id:string,applyingFilter=false) {
    if(blockedFields.has(id))return null;
    if(!facts || sourceById[id] || definition.measures?.[id])return definition;
    const target=availableFacts?.find(fact=>fact.fields.some(field=>field.id===id));
    if(!target)return null;
    if(measureEditor || (filterEditor && !applyingFilter)){
      setNotice('Finish the current edit before changing the fact table.');
      return null;
    }
    return switchFactModel(definition,target);
  }
  function changeFields(fields:string[],base=definition) {
    const dependent=base.filters?.find(rule=>rule.scope==='output' && !fields.includes(rule.field));
    if(dependent){
      keepOutputColumn(dependent.field);
      return false;
    }
    const summarize=!!groupingNotice && fields.some(id=>summarizes(base.measures?.[id]));
    if(summarize && !window.confirm(groupingNotice+' Add the measure?'))return false;
    dispatch({type:'fields',fields,base:base!==definition?base:undefined});
    setNotice('');
    return true;
  }
  function changeFilters(filters:ReportFilter[]) {
    const applied=filterEditor?.rule.field;
    const base=applied?prepareSource(applied,true):definition;
    if(!base)return false;
    dispatch({type:'filters',filters,moveField:pendingMove,base:base!==definition?base:undefined});
    setFieldsHint('');
    setNotice('');
    return true;
  }
  function renameColumn(field:Field,value:string) {
    dispatch({type:'renameColumn',field,name:value});
  }
  function applyMeasure(measure:Formula) {
    if(!measureEditor)return;
    const editing=measureEditor.id;
    const replacing=replaceField?.id;
    const id=editing??'measure.'+crypto.randomUUID();
    dispatch({type:'measure',id,formula:measure,replace:replacing});
    if(replacing && filterEditor?.rule.field===replacing && filterEditor.rule.scope==='output'){
      setFilterEditor({...filterEditor,moveField:undefined,rule:{...filterEditor.rule,field:id}});
    }
    setFieldsHint('');setNotice('');
    closeMeasureEditor(id);
  }
  function openMeasureEditor(id?:string) {
    if(measureEditor || (!id && !canAddColumn) || (id && (id===pendingMove ||
        (!definition.measures?.[id] && !measureAggregations(byId[id]).length))))return;
    fieldsListScroll.current=document.querySelector<HTMLElement>('#fields-pane > .query-scroll')?.scrollTop??0;
    const formula=id?definition.measures?.[id]:undefined;
    if(!id)setMeasureEditor({custom:supportsCustom});
    else if(formula)setMeasureEditor({id,custom:'expression' in formula});
    else setMeasureEditor({source:id,replace:definition.fields.includes(id)});
    revealDestination('fields');
  }
  function restoreOriginal() {
    if(!restoreId || !originalField || restoreBlocked)return;
    dispatch({type:'restoreColumn',id:restoreId,field:originalField});
    if(filterEditor?.rule.field===restoreId)setFilterEditor({...filterEditor,rule:{...filterEditor.rule,field:originalField.id}});
    setFieldsHint('');setNotice('');
    closeMeasureEditor(originalField.id);
  }
  function focusFieldsPane(id?:string,scrollTop?:number) {
    requestAnimationFrame(()=>{
      const pane=document.getElementById('fields-pane');
      const list=pane?.querySelector<HTMLElement>('.query-scroll');
      if(list && scrollTop!==undefined)list.scrollTop=scrollTop;
      const row=id && pane?.querySelector<HTMLButtonElement>('[data-column="'+id+'"] .field-open');
      (row || pane?.querySelector<HTMLElement>('input[name="measure-name"], .add-custom'))?.focus();
    });
  }
  function closeMeasureEditor(id=measureEditor?.id??measureEditor?.source) {
    setMeasureEditor(null);
    focusFieldsPane(id,fieldsListScroll.current);
  }
  function toggle(id:string) {
    return changeFields(definition.fields.includes(id) ? definition.fields.filter(f => f !== id) : [...definition.fields,id]);
  }
  function changeSort(setting:Order) {
    dispatch({type:'sort',setting});
    setNotice('');
  }
  function setSummary(summary:boolean) {
    if(!summary && hasSelectedMeasure)return;
    const hidden=summary && definition.filters?.find(rule=>rule.scope==='output' && definition.aggregations?.[rule.field]==='none');
    if(hidden){
      keepOutputColumn(hidden.field);
      return;
    }
    dispatch({type:'mode',mode:summary?'summary':'detail'});
    setNotice('');
  }
  function activatePanel(panel:PopupPanel,keepTemporary=false) {
    setPanels(state=>{
      const temporary=state.temporary.filter(item=>keepTemporary || item!==panel);
      const open=state.open[state.open.length-1]===panel?state.open:[...state.open.filter(item=>item!==panel),panel];
      return open===state.open && temporary.length===state.temporary.length?state:{open,temporary};
    });
  }
  function revealDestination(panel:Destination,keepTemporary=false) {
    activatePanel(panel,keepTemporary);
    setFieldsHint('');
  }
  function hoverDestination(panel:Destination|null) {
    if(panel===pendingHover.current?.panel)return;
    window.clearTimeout(pendingHover.current?.timer);
    pendingHover.current=panel?{panel,timer:window.setTimeout(()=>{
      setPanels(state=>state.open.includes(panel)?state:{
        open:[...state.open,panel],temporary:[...state.temporary,panel],
      });
    },240)}:null;
  }
  function togglePanel(panel:PopupPanel) {
    if(openPanels.includes(panel))closePanel(panel);
    else activatePanel(panel);
  }
  function closePanel(panel:PopupPanel) {
    const previousFocus=document.activeElement;
    if(panel==='filters')setFilterEditor(null);
    if(panel==='fields'){setMeasureEditor(null);setFieldsHint('');}
    setPanels(state=>({open:state.open.filter(item=>item!==panel),temporary:state.temporary.filter(item=>item!==panel)}));
    requestAnimationFrame(()=>{
      const trigger=panelButtons.current[panel];
      if(trigger?.getAttribute('aria-expanded')==='false' &&
          (document.activeElement===document.body || document.activeElement===previousFocus))
        trigger.focus({preventScroll:true});
    });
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
  const dropField:DropField=(id,zone,source,{anchor,after,copy=false,filterIndex,objectDrop}={})=>{
    if(!byId[id] || blockedFields.has(id) || id===anchor || id===pendingMove)return;
    if(zone==='objects'){
      let removed=false;
      if(source==='filters'){
        const rules=definition.filters??[];
        if(filterIndex!==undefined && rules[filterIndex]?.field===id)removed=changeFilters(rules.filter((_,i)=>i!==filterIndex));
      }else if(source!=='objects' && definition.fields.includes(id))removed=toggle(id);
      if(removed){
        const label=resultLabel(byId[id],undefined,definition.columnNames?.[id]);
        setNotice(source==='filters'?'Removed the '+label+' filter.':'Removed '+label+' from the dataset.');
        if(objectDrop)showObjectReturn(objectDrop,label);
      }
      return;
    }
    if(zone==='filters'){startFilter(id,source,copy);return;}
    const base=prepareSource(id);
    if(!base)return;
    const sum=(source==='objects' || source==='filters') && !base.measures?.[id]?defaultSumForField(base,byId[id]):undefined;
    if(sum || source==='filters'){
      const output=sum??{id};
      dispatch({type:'dropToFields',base:base!==definition?base:undefined,...output,removeFilter:source==='filters' && !copy?filterIndex:undefined,
        anchor:source==='filters' && copy && definition.fields.includes(output.id)?undefined:anchor,after});
      setNotice('');
      focusFieldsPane(output.id);
    }else if(zone==='fields' && source==='fields' && anchor){
      changeFields(reorderFields(definition.fields,selectedFields,id,anchor,after));
    }else if((zone==='fields' && source!=='preview') || anchor || !definition.fields.includes(id)){
      changeFields(placeField(base.fields,id,anchor,after),base);
    }
    revealDestination('fields',zone==='preview');
  };
  function selectObjectField(id:string) {
    if(id===pendingMove)return;
    const base=prepareSource(id);
    if(!base)return;
    const sum=base.measures?.[id]?undefined:defaultSumForField(base,byId[id]);
    if(sum){
      setFieldsHint('');
      if(definition.fields.includes(sum.id))toggle(sum.id);
      else {
        dispatch({type:'dropToFields',base:base!==definition?base:undefined,...sum});
        setNotice('');
      }
      return;
    }
    const inColumns=definition.fields.includes(id);
    const inFilters=definition.filters?.some(rule=>rule.field===id);
    if(!inColumns && inFilters){
      explainFieldsAction('Drag this field onto the Fields sidebar button, or hold Ctrl while dragging it between Fields and Filters, to use it in both.');
      return;
    }
    setFieldsHint('');
    if(base===definition)toggle(id);
    else changeFields([...base.fields,id],base);
  }
  function trackField(source:DragSource,id:string|null) {
    setPickedField(id===null?null:{source,id});
    if(id===null)setPanels(state=>state.temporary.length?{
      open:state.open.filter(panel=>!state.temporary.some(temporary=>temporary===panel)),temporary:[],
    }:state);
  }
  function moveOutputColumn(id:string,anchor:string,after:boolean) {
    if(id===anchor)return;
    // Leave the positions of columns hidden by grouping alone.
    changeFields(reorderFields(definition.fields,outputIds,id,anchor,after));
  }
  function discardOK() { return !dirty || window.confirm('Discard unsaved dataset changes?'); }
  async function openList() {
    setModalError(''); setListing([]); setSavedListOpen(true); setWorking(true);
    try { setListing(await client.list()); } catch(e) { setModalError(message(e)); } finally {setWorking(false);}
  }
  async function openReport(id:string) {
    if (!discardOK()) return;
    setWorking(true); setModalError('');
    try { const r=await client.open(id);
      if(r.repair)throw new Error(r.repair.message+' Open this dataset from the Datasets library to review it.');
      if(r.definition.source!==sourceCatalog.starter.source || (r.definition.catalogRevision &&
          r.definition.catalogRevision!==sourceCatalog.revision))throw new Error('Open this dataset from the Datasets library to load its data model.');
      const opened=r.definition;
      setEditorSession(n=>n+1);setFilterEditor(null);setPickedField(null);setFieldsHint('');
      setPanels({open:[],temporary:[]});
      setMeasureEditor(null);
      setSaveOpen(false);
      dispatch({type:'open',draft:{definition:opened,title:r.name}});
      setSaved(r); setBaseTitle(r.name); setRenaming(false); setBaseline(definitionKey(opened));
      preview.reset();
      setSavedListOpen(false);setNotice('Dataset opened');
    } catch(e) {setModalError(message(e));} finally {setWorking(false);}
  }
  async function saveDataset(datasetName:string,overwrite?:Overwrite) {
    setSaving(true);
    try {
      const report=await client.save(datasetName,definition,saved,overwrite,folderId);
      setSaved(report);
      dispatch({type:'title',title:report.name,expectedTitle:title});
      setBaseTitle(report.name);
      setBaseline(definitionKey(report.definition));
    } finally {setSaving(false);}
  }
  function closeTitleEditor() {
    setRenaming(false);
    requestAnimationFrame(()=>renameTitleButton.current?.focus({preventScroll:true}));
  }
  return <div className="shell" onKeyDown={e=>{
    const target=e.target as HTMLElement;
    if(openPanels.length && !pickedField && e.key==='Escape' && !e.defaultPrevented && !target.closest('dialog[open]')){
      e.preventDefault();
      const panel=target.closest<HTMLElement>('[data-builder-popup]')?.dataset.builderPopup as PopupPanel|undefined;
      closePanel(panel??openPanels[openPanels.length-1]);
    }
  }}>
    <div className="editor-header">
    <WorkspaceBar sourceLabel={sourceCatalog.sourceLabel} onReports={onReports && (()=>{if(discardOK())onReports();})}/>
    <header className="editor-bar">
      <div className="bar-title" data-help-topic="title">
        {renaming ? <form className="title-edit" aria-label="Edit dataset title"
          onKeyDown={e=>{
            if(e.key==='Escape' && !e.nativeEvent.isComposing){e.preventDefault();closeTitleEditor();}
          }} onSubmit={e=>{
            e.preventDefault();
            const next=name.trim();
            if(next){dispatch({type:'title',title:next});closeTitleEditor();}
          }}>
          <input autoFocus aria-label="Dataset title" maxLength={80} required value={name} onFocus={e=>e.target.select()}
            onChange={e=>setName(e.target.value)}/>
          <span ref={titleMeasure} className="title-edit-measure" aria-hidden="true">{name}</span>
          <div className="title-edit-actions">
            <button type="submit" className="secondary-btn" aria-label="Apply title" title="Apply title" disabled={!name.trim()}>
              <Icon name="check" size={16}/>
            </button>
            <button type="button" className="secondary-btn" aria-label="Cancel" title="Cancel" onClick={closeTitleEditor}>
              <Icon name="close" size={16}/>
            </button>
          </div>
        </form> : <h1><button ref={renameTitleButton} type="button" className="rename-title" title="Rename dataset"
          aria-label={'Rename dataset: '+title} onClick={()=>{setName(title);setRenaming(true);}}>
          <span>{title}</span><span className="rename-title-pencil"><Icon name="edit" size={17}/></span>
        </button></h1>}
      </div>
      <div className="editor-actions">
        {!onReports && <button type="button" className="secondary-btn" disabled={saving} onClick={openList}>
          <Icon name="folder" size={16}/>Saved datasets</button>}
        <div className="preview-heading-group">
          <button ref={saveButton} id="save-dataset-button" type="button" className="secondary-btn"
            data-help-topic="save" data-dirty={dirty || undefined} aria-expanded={saveOpen} aria-controls="report-save"
            aria-label="Save Dataset" aria-describedby="dataset-save-status" title={'Save Dataset · '+saveStatus} onClick={()=>setSaveOpen(open=>!open)}>
            <Icon name="save" size={16}/>
          </button>
          <span id="preview-heading" className="pane-title preview-heading" data-help-topic="preview">
            <Icon name="grid" size={16}/>Preview Dataset
            <span ref={previewProgressSlot} className="preview-heading-progress" aria-hidden="true"/>
          </span>
        </div>
        <span id="dataset-save-status" className="sr-only" role="status">{saveStatus}</span>
      </div>
    </header>
    </div>
    <main className="editor-content">
      <EditorLayout newReport={newReport} editorSession={editorSession} openPanels={openPanels}
        guide={{catalog,definition,outputIds,title,saved,dirty,historyIndex:history.index,preview:preview.shown,
          busy:preview.busy,previewCurrent:preview.current}}
        togglePanel={togglePanel} closePanel={closePanel} activatePanel={activatePanel} panelButtons={panelButtons}
        canvasRef={canvasRef}
        objectsCollapsed={objectsCollapsed} toggleObjects={()=>setObjectsCollapsed(!objectsCollapsed)}
        library={<ObjectsPane key={editorSession} catalog={pickerCatalog} facts={facts} fields={selectedFields} measures={definition.measures} selectField={selectObjectField}
          blockedFields={blockedFields} lockedModel={lockedModel}
          drop={dropField} onInteraction={id=>trackField('objects',id)} onHover={hoverDestination}/>}
        panels={{
          fields:{visible:fieldsOpen,highlight:fieldsTarget,acceptsDrop:!measureEditor,content:<>
            {fieldsHint && <p className="query-drag-hint" role="status">{fieldsHint}</p>}
            {measureEditor?.custom?
              <CustomFieldEditor catalog={sourceCatalog} client={client}
                initial={editingFormula && 'expression' in editingFormula?editingFormula:undefined}
                formatLocked={!!measureEditor.id && !!definition.filters?.some(rule=>rule.field===measureEditor.id)}
                onApply={applyMeasure} onCancel={()=>closeMeasureEditor()}/>:
              measureEditor?<MeasureEditor catalog={sourceCatalog}
                source={sourceField && {...sourceField,label:resultLabel(sourceField,undefined,definition.columnNames?.[sourceField.id])}}
                initial={editingFormula && !('expression' in editingFormula)?editingFormula:undefined}
                replaceLabel={replaceField && resultLabel(replaceField,undefined,definition.columnNames?.[replaceField.id])}
                onRestore={originalField?restoreOriginal:undefined} restoreBlocked={restoreBlocked}
                onApply={applyMeasure} onCancel={()=>closeMeasureEditor()}/>:
              <FieldsPanel fields={columns} outputIds={outputIds}
                entities={catalog.entities} columnNames={definition.columnNames} rename={renameColumn}
                order={definition.order??[]} drop={dropField} onInteraction={id=>trackField('fields',id)} onHover={hoverDestination}
                remove={toggle} sort={changeSort} onMeasure={openMeasureEditor}
                groupBy={groupBy} summary={grouped} canSummarize={summaryIds.length>0 && !hasSelectedMeasure} onSummaryChange={setSummary}/>}
          </>,footer:!measureEditor && <div className="field-pane-actions single-action">
            <button type="button" className="primary-btn add-custom" disabled={!canAddColumn} onClick={()=>openMeasureEditor()}>
              <Icon name="plus" size={14}/>Custom Column
            </button>
          </div>},
          filters:{visible:filtersOpen,highlight:filtersTarget,acceptsDrop:filtersAcceptDrop,content:
            <FiltersPanel fields={pickerCatalog.fields} entities={pickerCatalog.entities} lookup={lookup} rules={definition.filters??[]}
              columnNames={definition.columnNames} rename={renameColumn} open={filtersOpen}
              blocked={!!filterEditor && blockedFields.has(filterEditor.rule.field)}
              editor={filterEditor} setEditor={setFilterEditor} drop={dropField} onInteraction={id=>trackField('filters',id)} onHover={hoverDestination}
              selectedFields={definition.fields} mode={definition.mode} groupingNotice={groupingNotice} aggregations={definition.aggregations} onChange={changeFilters}/>},
          sql:previewSql?{visible:sqlOpen,highlight:false,acceptsDrop:false,...sqlPane}:undefined,
        }}/>
      <section key={editorSession} ref={canvasRef} className="builder-canvas" aria-label="Dataset workspace">
        <SaveDatasetPane active={saveOpen} title={title} savedName={saved?.name} dirty={dirty}
          onClose={()=>{setSaveOpen(false);saveButton.current?.focus({preventScroll:true});}}
          saving={saving} blocked={saveBlocked} onSave={saveDataset} publish={saved && !dirty && publish?()=>publish(saved):undefined}/>
        <PreviewPane
          data={preview.data} outputIds={outputIds} byId={byId} error={preview.error} stale={!preview.current}
          cancelled={preview.cancelled}
          canRun={hasOutput && !pendingMove} run={preview.run} cancel={preview.cancel}
          onUndo={!historyLocked && history.index>0?()=>moveHistory(-1):undefined}
          onRedo={!historyLocked && history.index<history.entries.length-1?()=>moveHistory(1):undefined}
          timeout={preview.timer && previewTimeout!==undefined && previewTimeout>0?
            <PreviewTimeout key={preview.timer.startedAt} startedAt={preview.timer.startedAt} seconds={previewTimeout}
              running={preview.busy} headingSlot={previewProgressSlot.current} onDismiss={preview.dismissTimer}/>:undefined}
          catalog={sourceCatalog} columnNames={definition.columnNames} move={moveOutputColumn}
          rename={renameColumn} drop={dropField} onInteraction={id=>trackField('preview',id)} onHover={hoverDestination}
          busy={preview.busy} hasFields={Boolean(definition.fields.length)}/>
      </section>
      <p className="sr-only" role="status">{notice}</p>
    </main>
    {savedListOpen && <Modal title="Saved datasets" close={()=>{if(!working)setSavedListOpen(false);}}>
      {working && <p role="status" className="modal-note">Loading…</p>}
      {!!modalError && <p role="alert" className="alert">{modalError}</p>}
      {!working && !modalError && !listing.length && <p className="modal-note">Your saved datasets will appear here.</p>}
      <div className="saved-list">{listing.map(r => <button key={r.id} disabled={working} onClick={() => void openReport(r.id)}>
        <span className="saved-icon"><Icon name="document"/></span><span><strong>{r.name}</strong>
        <small>{new Date(r.updated).toLocaleString()}</small></span><Icon name="arrow" size={15}/></button>)}</div>
    </Modal>}
  </div>;
}
