import {aggregationLabels,Catalog,Definition,Field,objectPickerFields,Preview,SavedInfo} from '../../client';
import type {IconName} from '../../shared/Icon';
import {pprodwObjectView} from '../ObjectGroups';
import {defaultSumSource,measureAggregations} from '../fields/measureConversion';

export const lessons={
  objects:{label:'Objects',icon:'layers',task:'Add a column'},
  search:{label:'Search fields',icon:'search',task:'Find a field by name'},
  groups:{label:'Expand and collapse groups',icon:'layers',task:'Browse the field groups'},
  fields:{label:'Fields',icon:'columns',task:'Group and summarize values'},
  sort:{label:'Simple view and sorting',icon:'sort',task:'Sort a saved dataset'},
  filters:{label:'Filters',icon:'filter',task:'Keep only matching rows'},
  preview:{label:'Preview Dataset',icon:'grid',task:'Change the column order'},
  run:{label:'Run preview',icon:'play',task:'See results for the selected fields'},
  history:{label:'Undo and Redo',icon:'undo',task:'Undo and redo a change'},
  title:{label:'Dataset title',icon:'edit',task:'Rename the draft'},
  save:{label:'Save Dataset',icon:'save',task:'Save this dataset for later'},
  datasets:{label:'Datasets library',icon:'folder',task:'Open a saved dataset'},
} satisfies Record<string,{label:string;icon:IconName;task:string}>;
export type Topic=keyof typeof lessons;
export const topicIds=Object.keys(lessons) as Topic[];

export interface GuideState {
  catalog:Catalog;definition:Definition;outputIds:string[];title:string;saved:SavedInfo|null;dirty:boolean;
  historyIndex:number;preview:{data:Preview}|null;busy:boolean;previewCurrent:boolean;
}
export interface Session {
  editor:HTMLElement;workspace:HTMLElement;opener:HTMLButtonElement;state:{current:GuideState};currentEditor():Session|null;
}
export interface Context {
  session:Session;state:GuideState;before:GuideState;marks:Set<string>;
}
export interface Hint {
  text:string;targets:HTMLElement[];action?:{mark:string;event:'click'|'keydown'|'submit';key?:string};
}
export type Step=(context:Context)=>Hint|null;
export interface Walk {steps:Step[];result:string}

const one=<T extends HTMLElement=HTMLElement>(root:ParentNode,selector:string)=>root.querySelector<T>(selector);
const all=(root:ParentNode,selector:string)=>Array.from(root.querySelectorAll<HTMLElement>(selector));
const attr=(name:string,value:string)=>'['+name+'="'+CSS.escape(value)+'"]';
function hint(text:string,...targets:(HTMLElement|null)[]):Hint {
  return {text,targets:targets.filter((t):t is HTMLElement=>!!t)};
}
function click(text:string,target:HTMLElement|null,mark:string):Hint {
  return {...hint(text,target),action:{event:'click',mark}};
}
function openPane(c:Context,pane:'objects'|'fields'|'filters'){
  const trigger=one(c.session.editor,'.builder-rail '+attr('data-help-topic',pane));
  return trigger?.getAttribute('aria-expanded')==='true'?null:hint('Open '+lessons[pane].label+' from the sidebar.',trigger);
}
function fieldPicker(c:Context,field:Field,task:(row:HTMLElement)=>Hint):Hint {
  const closed=openPane(c,'objects');
  if(closed)return closed;
  const root=c.session.editor;
  const row=all(root,attr('data-object-field',field.id)).find(item=>!item.closest('[inert]'));
  if(row)return task(row);
  const view=pprodwObjectView(field.entity);
  const viewButton=one(root,attr('data-object-view',view)+'[aria-pressed="false"]');
  if(viewButton)return hint('Select '+view+' in Objects to find '+field.label+'.',viewButton);
  const group=all(root,attr('data-object-group',field.entity)+' .group-title').find(item=>!item.closest('[inert]'));
  if(group?.getAttribute('aria-expanded')==='false'){
    const label=one(group,'strong')?.textContent??c.state.catalog.entities[field.entity];
    return hint('Expand '+label+' in Objects.',group);
  }
  return hint('Search for “'+field.label+'” in Objects.',one(root,'.library-search'));
}
function selectedSources(state:GuideState) {
  const ids=new Set(state.definition.fields);
  for(const id of state.definition.fields){
    const source=defaultSumSource(state.definition.measures?.[id]);
    if(source)ids.add(source);
  }
  for(const field of state.catalog.fields)if(field.aliasOf && ids.has(field.id))ids.add(field.aliasOf);
  return ids;
}
function addField(c:Context,field:Field):Hint {
  return fieldPicker(c,field,row=>!(field.measure && measureAggregations(field).includes('sum')) &&
    c.state.definition.filters?.some(f=>f.field===field.id) && !selectedSources(c.state).has(field.id)?
    hint('Drag '+field.label+' onto Fields to keep it as a column and a filter. In Filters, Ctrl+Shift+Up on its rule number also copies it to Fields.',row,one(c.session.editor,'[aria-controls="fields-pane"]')):
    hint('Select '+field.label+' to add it to your dataset.',row));
}
function sources(state:GuideState){return objectPickerFields(state.catalog.fields).filter(f=>f.entity!=='measure');}
function needColumns(c:Context,count:number,preferred?:Field):Hint|null {
  if(c.state.outputIds.length>=count)return null;
  const selected=selectedSources(c.state);
  const available=sources(c.state).filter(f=>!selected.has(f.id));
  const field=available.find(f=>f.id===preferred?.id)??available[0];
  if(field)return addField(c,field);
  return hint('This task needs '+count+' output '+(count===1?'column':'columns')+'. Review the fields included in the preview.',one(c.session.editor,'[aria-controls="fields-pane"]'));
}
function pendingForm(c:Context):Hint|null {
  const editor=c.session.editor;
  const form=one(editor,'[data-builder-popup]:not([hidden]) form, .title-edit');
  return form?hint('Apply or cancel your current edit to continue.',...all(form,'button[type="submit"], button.secondary-btn').filter(n=>n.getClientRects().length)):null;
}

const runPreview:Step=c=>{
  const root=c.session.editor;
  const setup=needColumns(c,1);
  if(setup)return setup;
  if(c.state.busy)return hint('The preview is running. Its rows will appear here.',one(root,'#report-preview'));
  if(c.marks.has('run') && c.state.previewCurrent && c.state.preview && c.state.preview!==c.before.preview)return null;
  const button=one<HTMLButtonElement>(root,'.preview-run');
  if(button?.disabled)return pendingForm(c)??hint('Finish the pending edit to enable Run preview.',one(root,'.preview-submenu'));
  return click('Choose Run preview to load the rows for your current fields and filters.',button,'run');
};
const saveDataset:Step=c=>{
  if(c.state.saved && (c.state.saved.id!==c.before.saved?.id || c.state.saved.revision!==c.before.saved?.revision) && !c.state.dirty)return null;
  const root=c.session.editor,setup=needColumns(c,1);
  if(setup)return setup;
  const trigger=one(root,'#save-dataset-button');
  if(trigger?.getAttribute('aria-expanded')!=='true')return hint('Choose Save Dataset to the left of Preview Dataset.',trigger);
  const form=one(root,'.dataset-save-form')!;
  const input=one<HTMLInputElement>(form,'.name-input'),submit=one<HTMLButtonElement>(form,'[type="submit"]');
  if(!input)return hint('That name is already in use. Choose Go back to pick another name, or Replace dataset to confirm.',...all(form,'button'));
  if(submit?.disabled && input.value.trim())return pendingForm(c)??hint(one(form,'.dataset-save-note')?.textContent??'Wait for the save to finish.',form);
  return hint('Enter or keep a name, then choose Save dataset to write this definition to your library.',input,submit);
};

function openLibrary(c:Context):Hint|null {
  if(!c.session.editor.isConnected)return null;
  const editor=c.session.editor,nav=one(editor,'[data-help-topic="datasets"]');
  if(c.state.dirty){
    const trigger=one(editor,'#save-dataset-button');
    if(trigger?.getAttribute('aria-expanded')==='true')return saveDataset(c);
    return hint('Choose Save Dataset to keep your draft, or choose Datasets to leave it. The editor asks before discarding changes.',
      trigger,nav);
  }
  return hint('Choose Datasets to open your library.',nav);
}
function openResults(own:boolean):Step {
  return c=>{
    const root=c.session.workspace;
    if(one(root,'.results-panel')){
      if(!own || one(root,'.run-main h1')?.textContent===c.state.saved?.name)return null;
      return hint('Return to Datasets and select “'+c.state.saved?.name+'” to see its saved sort.',one(root,'.workspace-bar [data-help-topic="datasets"]'));
    }
    const current=c.session.currentEditor();
    if(current && current.editor!==c.session.editor){
      const next={...c,session:current,state:current.state.current};
      return next.state.saved && !next.state.dirty?openLibrary(next):saveDataset(next);
    }
    const run=one(root,'.run-main');
    if(run){
      const retry=one(run,'.preview-error-actions button, .saved-result-actions .text-action');
      return hint(retry?'The run did not finish. Use the result controls to try again.':'The dataset is opening. Wait for its results.',retry??run);
    }
    if(c.session.editor.isConnected)return openLibrary(c);
    const names=all(root,'.report-name button');
    const target=own?names.find(n=>n.textContent===c.state.saved?.name):names[0];
    if(target)return hint(own?'Select “'+c.state.saved?.name+'” to run the saved sort.':'Select a saved dataset name to open its results.',target);
    const location=one<HTMLSelectElement>(root,'#reports-location'),search=one<HTMLInputElement>(root,'#reports-search');
    if(location && location.value!=='all')return hint('Choose All datasets under Location to find the saved dataset.',location);
    if(search?.value)return hint('Clear the library search or enter the saved dataset name.',search);
    const retry=one(root,'.reports-content .alert button');
    if(retry)return hint('The library could not load. Choose Refresh library to try again.',retry);
    const model=one(root,'dialog[open] .model-options button');
    if(model)return hint('Choose the data model for your new dataset.',model);
    if(one(root,'.reports-empty'))return hint('Your library is empty. Choose New dataset to create and save the first one.',one(root,'.reports-tools .primary-btn'));
    return hint('Waiting for the library to load.',one(root,'.reports-content'));
  };
}
function converted(c:Context,field:Field,method:string) {
  const sourceIds=new Set([field.id,...c.state.catalog.fields.filter(f=>f.aliasOf===field.id).map(f=>f.id)]);
  return c.state.definition.fields.find(id=>{
    const formula=c.state.definition.measures?.[id];
    return formula && 'left' in formula && !formula.operator && sourceIds.has(formula.left.field) && formula.left.aggregation===method;
  });
}
function summary(field:Field):Step {
  const methods=measureAggregations(field),method=methods.includes('sum')?'sum':methods[0];
  return c=>{
    if(converted(c,field,method))return null;
    const selected=c.state.definition.fields.includes(field.id)?field.id:c.state.catalog.fields.find(f=>f.aliasOf===field.id && c.state.definition.fields.includes(f.id))?.id;
    if(!selected)return addField(c,field);
    const closed=openPane(c,'fields');if(closed)return closed;
    const root=c.session.editor,form=one(root,'.measure-editor');
    if(!form){
      const button=one(root,'#ordered-fields '+attr('data-column',selected)+' .field-calculation');
      return button?hint('Choose Summarize… beside '+field.label+'.',button):pendingForm(c)??hint('Select '+field.label+' in Fields.',one(root,'#fields-pane'));
    }
    const source=one<HTMLElement>(form,'[data-measure-source]');
    const submit=one<HTMLButtonElement>(form,'[type="submit"]');
    if(!source || ![field.id,selected].includes(source.dataset.measureSource??''))return pendingForm(c);
    const summarize=one(form,'.measure-toggle [role="switch"]');
    if(summarize?.getAttribute('aria-checked')==='false')return hint('Turn on Summarize to choose a calculation.',summarize);
    if(!submit?.textContent?.startsWith('Replace '))return pendingForm(c);
    const radio=one<HTMLInputElement>(form,'input[name="measure-summary"]'+attr('value',method));
    if(!radio?.checked || !c.marks.has('method'))return click('Choose '+aggregationLabels[method]+' under Summarize.',radio?.closest('label')??null,'method');
    return hint('Choose '+submit.textContent+' to use the calculation in your dataset.',submit);
  };
}
function filterRows(field:Field):Step {
  return c=>{
    const root=c.session.editor,form=one(root,'#filters-pane:not([hidden]) #filter-editor');
    if(c.marks.has('applied') && !form && c.state.definition.filters?.length)return null;
    if(form){
      const submit=one<HTMLButtonElement>(form,'[type="submit"]');
      if(submit && !submit.disabled)return {...hint('Review the condition and value, then choose Apply filter.',submit),action:{mark:'applied',event:'submit'}};
      return hint('Choose a condition and supply its value. For “is”, select a suggestion or type a value and press Enter.',
        one(form,'#filter-condition'),one(form,'#filter-value-search')??one(form,'.relative-period'));
    }
    return fieldPicker(c,field,row=>hint('Drag '+field.label+' onto Filters. With the field focused, Shift+Down does the same thing.',
      row,one(root,'.builder-rail [aria-controls="filters-pane"]')));
  };
}
function sortField(preferred:Field|undefined):Step {
  return c=>{
    const setup=needColumns(c,1,preferred)??openPane(c,'fields');if(setup)return setup;
    const root=c.session.editor,pane=one(root,'#fields-pane')!;
    const form=pendingForm(c);if(form)return form;
    if(pane.dataset.simple==='true')return hint('Turn off Simple in Fields to reveal the saved-run sort controls.',one(pane,'[aria-label="Simple"]'));
    const id=c.state.outputIds.find(id=>id===preferred?.id)??c.state.outputIds.find(id=>c.state.catalog.fields.find(f=>f.id===id)?.measure)??c.state.outputIds[0];
    const row=one(pane,attr('data-column',id)),setting=c.state.definition.order?.find(o=>o.field===id);
    const name=row&&one(row,'.field-open')?.textContent;
    if(!row)return hint('Choose a visible column in Fields to sort.',pane);
    if(!setting || setting.enabled===false)return hint('Turn on Sort for '+name+'.',one(row,'.field-sort'));
    if(setting.direction!=='desc')return hint('Choose descending order for '+name+'.',one(row,'.field-direction'));
    if(setting.priority!==1)return hint('Set Priority to 1 to sort by this field first.',one(row,'.field-priority'));
    return null;
  };
}

export function makeWalk(topic:Topic,session:Session):Walk {
  const initial=session.state.current,fields=sources(initial);
  const company=fields.find(f=>f.id==='company.company' || f.label==='Sales Company')??fields.find(f=>!f.measure);
  const calculable=fields.filter(f=>measureAggregations(f).length);
  const amount=calculable.find(f=>f.label==='Sales' && f.measure)??calculable.find(f=>f.measure)??calculable[0];
  const selected=selectedSources(initial);
  const column=fields.find(f=>f.id===company?.id && !selected.has(f.id))??fields.find(f=>!selected.has(f.id));
  const filter=fields.find(f=>f.label==='Shipping State')??company??fields[0];
  const present=(steps:Step[],result:string)=>({steps,result});
  if(topic==='preview' && objectPickerFields(initial.catalog.fields).length<2){
    return present([],'Reordering needs two output columns. Add a second column or measure, then return to this task.');
  }
  switch(topic){
    case 'objects':return present([c=>column?(selectedSources(c.state).has(column.id)?null:addField(c,column)):null],
      column?column.label+' is selected in your dataset.':'All available source fields are already selected.');
    case 'search':return present([c=>{
      const closed=openPane(c,'objects');if(closed)return closed;
      const root=c.session.editor,input=one<HTMLInputElement>(root,'.library-search input')!;
      const matches=!!input.value.trim() && !!one(root,'.field-row');
      if(c.marks.has('searched') && matches)return null;
      return {...hint('Type part of a field or table name. When the matches look right, press Enter in the search box.',
        input),action:matches?{event:'keydown',key:'Enter',mark:'searched'}:undefined};
    }],'Objects shows the matching fields. Select one to add it to the dataset.');
    case 'groups':return present(['first','second'].map(mark=>c=>{
      const closed=openPane(c,'objects');if(closed)return closed;
      if(c.marks.has(mark))return null;
      const root=c.session.editor;
      const branch=one<HTMLButtonElement>(root,'.object-tree .field-groups > .field-group > .group-title:enabled');
      if(branch){
        const action=branch.getAttribute('aria-expanded')==='true'?'collapse':'expand';
        return click('Select '+branch.textContent+' to '+action+' the group.',branch,mark);
      }
      const button=one<HTMLButtonElement>(root,'.objects-toggle-all');
      if(!button || button.disabled)return hint('Clear the search to show the field groups.',one(root,'.library-search'));
      return click(button.textContent==='Expand all'?'Choose Expand all to see the fields in each group.':'Choose Collapse all to fold the groups back to their names.',button,mark);
    }),'Select a group name to open or close it.');
    case 'fields':return amount?present([
      ...(company && company.id!==amount.id?[(c:Context)=>selectedSources(c.state).has(company.id)?null:addField(c,company)]:[]),
      summary(amount),runPreview,
    ],'Your preview shows the calculation for each group in the dataset.'):present([],'This model has no field that supports a summary calculation.');
    case 'filters':return filter?present([c=>needColumns(c,1,filter),filterRows(filter),runPreview],
      'The preview now uses your filter. An empty result means no rows matched.'):present([],'This model has no available field to filter.');
    case 'preview':return present([c=>needColumns(c,2,amount),c=>{
      const setup=needColumns(c,2);if(setup)return setup;
      const common=c.before.outputIds.filter(id=>c.state.outputIds.includes(id));
      if(common.join()!==c.state.outputIds.filter(id=>common.includes(id)).join())return null;
      const headers=all(c.session.editor,'#report-preview th[data-preview-field]');
      if(headers.length<2)return hint('Wait for both column headings to appear.',one(c.session.editor,'#report-preview'));
      return hint('Drag the second heading to the left of the first. You can also focus its label and press Left Arrow.',
        one(headers[1],'.column-name-button'),one(headers[0],'.column-name-button'));
    }],'The headings and their values now follow your new column order.');
    case 'run':return present([runPreview],'The preview has finished. Review the returned rows or the no-matches message.');
    case 'history':return present([c=>{
      const root=c.session.editor;
      if(c.marks.has('undo') && one(root,'[data-history-action="redo"]:enabled'))return null;
      const undo=one<HTMLButtonElement>(root,'[data-history-action="undo"]');
      if(undo && !undo.disabled)return click('Choose Undo to reverse the most recent change in this draft.',undo,'undo');
      return pendingForm(c)??(column?addField(c,column):hint('Make a change to the draft, such as changing its title, so you can try Undo.',one(root,'.bar-title')));
    },c=>{
      if(c.marks.has('redo') && c.state.historyIndex>c.before.historyIndex)return null;
      return click('Choose Redo to restore the change.',one(c.session.editor,'[data-history-action="redo"]'),'redo');
    }],'The change you undid has been restored.');
    case 'title':return present([c=>{
      const root=c.session.editor,form=one(root,'.title-edit');
      if(c.marks.has('title') && !form)return null;
      if(!form)return hint('Select the title at the top of the editor.',one(root,'.rename-title'));
      return {...hint('Enter a title and select the checkmark, or press Enter.',one(form,'input'),one(form,'[type="submit"]')),
        action:{event:'submit',mark:'title'}};
    }],'Your draft has its title. Save Dataset keeps it in the library.');
    case 'save':return present([saveDataset],'Your dataset is saved in the library.');
    case 'sort':return present([sortField(amount),c=>c.state.saved && !c.state.dirty?null:saveDataset(c),...(one(session.editor,'[data-help-topic="datasets"]')?[openLibrary,openResults(true)]:[])],
      'The saved dataset uses your descending sort.');
    case 'datasets':return present([openLibrary,openResults(false)],'The saved dataset is open. To change it later, use its pencil in the library.');
  }
}
