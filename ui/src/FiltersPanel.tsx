import React, {useLayoutEffect,useRef} from 'react';
import {aggregationLabels,Catalog,ColumnNames,Definition,Field,FilterOp,Mode,RelativePeriod,ReportClient,ReportFilter,sourceColumn} from './client';
import {FieldOptions} from './FieldOptions';
import {Icon} from './Icon';
import {EditableColumnName} from './EditableColumnName';
import {MatchCaseButton,ValuePicker} from './ValuePicker';
import {DropField,useFieldDrag} from './useFieldDrag';

const labels:Record<FilterOp,string> = {
  in:'is',neq:'is not',contains:'contains',not_contains:'does not contain',starts_with:'starts with',ends_with:'ends with',
  gt:'greater than',gte:'greater than or equal to',lt:'less than',lte:'less than or equal to',blank:'is blank',relative:'relative to now',
};
const scopes=['input','output'] as const;
const scopeLabels={input:'Input rows',output:'Output rows'};
const scopeHints={
  input:'Filter individual source rows before calculating results.',
  output:'Filter result rows using the values shown in Preview.',
};
const defaultPeriod:RelativePeriod={direction:'last',amount:7,unit:'days'};
export function newFilterRule(field?:Field,enabled=true):ReportFilter {
  return {field:field?.id??'',enabled,op:'in',value:[]};
}
function temporal(field:Field) {return field.kind==='date' || field.kind==='datetime';}
function label(op:FilterOp, field:Field) {
  if(temporal(field)){
    if(op==='gt')return 'after';
    if(op==='gte')return 'on or after';
    if(op==='lt')return 'before';
    if(op==='lte')return 'on or before';
  }
  return labels[op];
}
function conditions(field:Field):FilterOp[] {
  if(field.kind==='text')return ['in','neq','contains','not_contains','starts_with','ends_with','blank'];
  if(temporal(field))return ['in','neq','lt','lte','gt','gte','relative','blank'];
  return ['in','neq','gt','gte','lt','lte','blank'];
}
const textPatterns:FilterOp[]=['contains','not_contains','starts_with','ends_with'];
function isPeriod(value:ReportFilter['value']):value is RelativePeriod {
  return typeof value==='object' && !Array.isArray(value);
}
function allowsMultiple(op:FilterOp) {return op==='in' || op==='neq';}
function selectedValues(value:ReportFilter['value']|undefined) {
  return Array.isArray(value)?value:typeof value==='string' && value?[value]:[];
}
function summarize(rule:ReportFilter,field:Field) {
  const value=rule.value;
  if(isPeriod(value))return (value.direction==='last'?'Last':'Next')+' '+value.amount+' '+(value.amount===1?value.unit.slice(0,-1):value.unit);
  const count=selectedValues(value).length;
  const selection=textPatterns.includes(rule.op)?'1 value':count?count+' selected':'';
  return [label(rule.op,field),selection,field.measure?scopeLabels[rule.scope??'input']:'',
    rule.caseSensitive?'Match case':''].filter(Boolean).join(' · ');
}
function changeCondition(rule:ReportFilter,op:FilterOp):ReportFilter {
  const sameEntryMode=textPatterns.includes(rule.op)===textPatterns.includes(op);
  const selected=sameEntryMode?selectedValues(rule.value):[];
  const next=op==='relative'?defaultPeriod:op==='blank'?'':allowsMultiple(op)?selected:selected[0]??'';
  return {...rule,op,value:next,caseSensitive:op!=='blank'?rule.caseSensitive:undefined};
}
export type FilterEditor = {index:number;rule:ReportFilter;moveField?:string}|null;
interface Props { fields:Field[]; entities:Catalog['entities']; rules:ReportFilter[]; lookup:ReportClient['values']; onChange(rules:ReportFilter[]):void;
  columnNames?:ColumnNames; rename(field:Field,name:string):void;
  drop:DropField; onInteraction(field:string|null):void; onPreviewHover(active:boolean):void;
  selectedFields:string[]; mode:Mode; aggregations?:Definition['aggregations'];
  editor:FilterEditor;setEditor(value:FilterEditor):void;open:boolean }
export function FiltersPanel({fields,entities,rules,onChange,lookup,editor,setEditor,open,columnNames,rename,
  drop,onInteraction,onPreviewHover,selectedFields,mode,aggregations}:Props) {
  const editing = editor && fields.find(f=>f.id===editor.rule.field);
  const {begin,beginRow,moved}=useFieldDrag(drop,'filters',onInteraction,onPreviewHover);
  const overview=useRef<HTMLDivElement>(null);
  const formRef=useRef<HTMLFormElement>(null);
  const editorIndex=editor?.index;
  const editorField=editor?.rule.field;
  const editorCondition=editor?.rule.op;
  const outputScope=editor?.rule.scope==='output';
  const showValues=editorCondition!==undefined && editorCondition!=='blank' && editorCondition!=='relative';
  const multiple=editorCondition!==undefined && allowsMultiple(editorCondition);
  useLayoutEffect(()=>{
    if(open && editorIndex!==undefined){
      formRef.current?.querySelector<HTMLSelectElement>('select:not(:disabled)')?.focus({preventScroll:true});
    }
  },[open,editorIndex]);
  useLayoutEffect(()=>{
    if(open && editorIndex!==undefined)formRef.current?.closest('.query-scroll')?.scrollTo({top:0});
  },[open,editorIndex,editorField,editorCondition]);
  const value=editor?.rule.value;
  const relative=value!==undefined && isPeriod(value)?value:null;
  const selected=selectedValues(value);
  const valid=relative?Number.isInteger(relative.amount) && relative.amount>=1 && relative.amount<=365:
    selected.some(v=>v.trim().length>0);
  const canApply=!!editor && !!editing && (editor.rule.op==='blank' || valid);
  function updateRule(rule:ReportFilter) {if(editor)setEditor({...editor,rule});}
  function changeCase(enabled:boolean) {
    if(editor)updateRule({...editor.rule,caseSensitive:enabled || undefined});
  }
  function outputHint(field:Field) {
    const name=columnNames?.[field.id]??field.label;
    const method=aggregations?.[field.id]??'sum';
    const result=mode==='summary'?aggregationLabels[method==='none'?'sum':method]+' of '+name:name;
    const changes=!selectedFields.includes(field.id)?' Adds '+name+' to Columns.'
      :mode==='summary' && method==='none'?' Sets its aggregation to Sum.'
      :editor?.moveField?' Keeps it in Columns.':'';
    return 'Filters each result row by '+result+'.'+changes;
  }
  function closeEditor() {
    const index=editor?.index;
    setEditor(null);
    requestAnimationFrame(()=>{
      const editButtons=overview.current?.querySelectorAll<HTMLButtonElement>('.filter-edit');
      (index===undefined?overview.current:editButtons?.[index]??overview.current)?.focus();
    });
  }
  function commit(e:React.FormEvent) {
    e.preventDefault();
    if(!editor || !canApply)return;
    const next = rules.slice();
    const value=editor.rule.value;
    next[editor.index] = {...editor.rule,value:editor.rule.op==='blank'?'':typeof value==='string'?value.trim():value};
    onChange(next);closeEditor();
  }
  return <>
    {editor ? <form id="filter-editor" ref={formRef} className="filter-editor" onSubmit={commit}>
      <h4>{editor.index<rules.length?'Edit Filter':'New Filter'}</h4>
      {editor.moveField && !outputScope && <p className="hint">Apply the filter to finish the move. Cancel to restore the column.</p>}
      <div className="filter-editor-selects">
        <div className="filter-control"><label htmlFor="filter-field">Field</label>
          <select id="filter-field" required disabled={Boolean(editor.moveField)} value={editor.rule.field} title={editing?sourceColumn(editing,entities):undefined}
            onChange={e=>{
              const field=fields.find(field=>field.id===e.target.value);
              updateRule({...newFilterRule(field,editor.rule.enabled),scope:field?.measure?editor.rule.scope:undefined});
            }}>
            <option value="" disabled>Choose a field</option>
            <FieldOptions fields={fields} entities={entities} columnNames={columnNames}/>
          </select>
        </div>
        <div className="filter-control"><label htmlFor="filter-condition">Condition</label>
          <select id="filter-condition" disabled={!editing} value={editing?editor.rule.op:''}
            onChange={e=>updateRule(changeCondition(editor.rule,e.target.value as FilterOp))}>
            {editing?conditions(editing).map(op=><option key={op} value={op}>{label(op,editing)}</option>):
              <option value="">Choose a condition</option>}
          </select>
        </div>
      </div>
      {editing && <>
        {(showValues || editing.measure) && <div className="filter-value-control">
          <div className="filter-value-heading">
            {showValues && <label className="filter-value-label" htmlFor="filter-value-search">{multiple?'Values':'Value'}</label>}
            {editing.measure && <div className="filter-scope-control">
              <span id="filter-scope-label">Apply to</span>
              <div className="filter-scope-options" role="radiogroup" aria-labelledby="filter-scope-label"
                aria-describedby={outputScope?'filter-output-hint':undefined}>
                {scopes.map(scope=><label key={scope} title={scopeHints[scope]}>
                  <input type="radio" className="sr-only" name="filter-scope" value={scope}
                    checked={(editor.rule.scope??'input')===scope}
                    onChange={()=>updateRule({...editor.rule,scope:scope==='output'?'output':undefined})}/>
                  {scopeLabels[scope]}
                </label>)}
              </div>
            </div>}
          </div>
          {outputScope && <p className="hint" id="filter-output-hint">{outputHint(editing)}</p>}
          {showValues && (textPatterns.includes(editor.rule.op)?<div className="filter-value-search">
            <input id="filter-value-search" type="text" maxLength={160} placeholder="Enter text" value={selected[0]??''}
              onChange={e=>updateRule({...editor.rule,value:e.target.value})}/>
            <MatchCaseButton enabled={editor.rule.caseSensitive} change={changeCase}/>
          </div>:<ValuePicker key={editing.id+'-'+editor.rule.op+'-'+outputScope} field={editing} lookup={lookup}
            selected={selected} multiple={multiple} caseSensitive={editor.rule.caseSensitive}
            changeCase={editing.kind==='text'?changeCase:undefined}
            change={values=>updateRule({...editor.rule,value:multiple?values:values[0]??''})}/>)}
        </div>}
        {editor.rule.op==='relative' && relative && <div className="relative-period">
          <div className="filter-control period-direction"><label htmlFor="relative-direction">Direction</label>
            <select id="relative-direction" value={relative.direction}
              onChange={e=>updateRule({...editor.rule,value:{...relative,direction:e.target.value as RelativePeriod['direction']}})}>
              <option value="last">Last</option><option value="next">Next</option>
            </select>
          </div>
          <label className="filter-control">Amount<input type="number" min={1} max={365} required value={relative.amount || ''}
            onChange={e=>updateRule({...editor.rule,value:{...relative,amount:Number(e.target.value)}})}/></label>
          <div className="filter-control"><label htmlFor="relative-unit">Unit</label>
            <select id="relative-unit" value={relative.unit}
              onChange={e=>updateRule({...editor.rule,value:{...relative,unit:e.target.value as RelativePeriod['unit']}})}>
              {editing.kind==='datetime' && <option value="hours">Hours</option>}
              <option value="days">Days</option><option value="weeks">Weeks</option>
            </select>
          </div>
          <p className="hint">{relative.unit==='hours'?'Counts from the current local time.':'Includes today. Weeks count as seven days.'}</p>
        </div>}
      </>}
      <div className="filter-buttons">
        <button type="button" className="secondary-btn" onClick={closeEditor}>Cancel</button>
        <button type="submit" className="primary-btn" disabled={!canApply}>Apply filter</button>
      </div>
    </form> : <div ref={overview} tabIndex={-1}>
      {rules.length ? <ul className="filter-list" aria-label="Filter rules">{rules.map((r,i)=>{
        const f=fields.find(field=>field.id===r.field)!;
        const name=columnNames?.[f.id]??f.label;
        const summary=summarize(r,f);
        return <li key={i} className={'filter-rule-grid'+(!r.enabled?' rule-off':'')} onPointerDown={e=>beginRow(e,f.id,i)}>
          <button type="button" className="move-field" aria-label={'Move '+name+' to Columns'} aria-keyshortcuts="Shift+ArrowUp"
            title="Drag to Columns or press Shift+Up" onPointerDown={e=>begin(e,f.id,i)}
            onKeyDown={e=>{
              if(e.shiftKey && e.key==='ArrowUp'){e.preventDefault();drop(f.id,'fields','filters',{filterIndex:i,copy:e.ctrlKey});}
            }}
            onClick={e=>{if(e.detail===0)drop(f.id,'fields','filters',{filterIndex:i,copy:e.ctrlKey});}}><span className="column-ordinal" aria-hidden="true">{i+1}</span></button>
          <div className="filter-content">
            <div className="filter-name" id={'filter-name-'+i}>
              <EditableColumnName name={name} source={sourceColumn(f,entities)} onRename={next=>rename(f,next)}
                dragged={moved} onPointerDown={e=>begin(e,f.id,i)}/>
            </div>
            <span className="filter-summary" title={summary}>{summary}</span>
          </div>
          <button type="button" className="icon-button filter-edit" aria-label={'Edit filter '+(i+1)} aria-describedby={'filter-name-'+i}
            title="Edit filter" onPointerDown={e=>begin(e,f.id,i)} onClick={e=>{
              if(moved.current && e.detail>0){moved.current=false;return;}
              setEditor({index:i,rule:{...r}});
            }}><Icon name="edit" size={14}/></button>
          <button type="button" role="switch" className="switch" aria-checked={r.enabled}
            aria-label={'Enable filter '+(i+1)+' on '+name}
            onClick={()=>onChange(rules.map((x,j)=>j===i?{...x,enabled:!x.enabled}:x))}><span/></button>
          <button type="button" className="remove-field" aria-label={'Remove filter '+(i+1)} onClick={()=>onChange(rules.filter((_,j)=>j!==i))}><Icon name="close" size={12}/></button>
        </li>;
      })}</ul> : <p className="hint">Drag a field here from Objects.</p>}
    </div>}
  </>;
}
