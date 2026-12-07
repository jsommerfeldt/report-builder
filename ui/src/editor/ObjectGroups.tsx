import React, {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Catalog, Entity, Field} from '../client';
import {entityIcon, Icon, IconName} from '../shared/Icon';
import {ObjectPickerTooltip,pickerHint} from './ObjectPickerTooltip';
import './objectGroups.css';

type ObjectItem=Entity | {id:string;label:string;icon:IconName;children:ObjectItem[]};
const objectViews=['Measures','Attributes'] as const;
type ObjectView=(typeof objectViews)[number];
const objectViewDetails:Record<ObjectView,string>={
  Measures:'Browse calculations from Sales and Purchasing.',
  Attributes:'Browse fields to group or filter your results.',
};
const objectLabelOrder=new Intl.Collator('en',{sensitivity:'base',numeric:true});
const pprodwFacts:Entity[]=['sales','purchasing'];
const salesCategoryRoles=Array.from({length:9},(_,index)=>'sales_category_'+(index+1));
const pprodwLabels:Partial<Record<Entity,string>>={
  customer:'Customers',ship_to_customer:'Ship-to Customers',
};
export const pprodwObjectDetails:Partial<Record<Entity,string>>={
  sales:'Measures from sales lines, including sales, credits, cost, and shipped quantity.',
  purchasing:'Measures from purchase order lines, including ordered and received quantity.',
  customer:'The customer account on the sale.',
  ship_to_customer:'The customer associated with the delivery address on the sale.',
  subcustomer:'The subcustomer recorded on the sale, including its name and assigned group.',
  customer_category:'Produce category memberships for the customer on the sale.',
  ship_to_category:'Produce category memberships for the ship-to customer on the sale.',
  ...Object.fromEntries(salesCategoryRoles.map((role,index)=>[role,`The customer’s assigned code and description for Sales Category ${index+1}.`])),
  customer_incentive_program:'Incentive program memberships assigned to the customer on the sale.',
  product:'Product identifiers, full descriptions, packaging, and other product attributes.',
  department:'The department assigned to the product, with its code and description.',
  commodity:'The commodity assigned to the product, with its code and description.',
  class:'The class assigned to the product, with its code and description.',
  salesperson:'Salesperson recorded on the sales line.',
  buyer:'Buyer recorded on the sales line.',
  purchaser:'Purchaser recorded on the sale or purchase.',
  entered_by:'Employee recorded as entering the transaction.',
  order_entered_by:'Employee recorded as entering the purchase order.',
  customer_salesperson_1:'First salesperson assignment on the customer account.',
  customer_salesperson_2:'Second salesperson assignment on the customer account.',
  ship_to_salesperson_1:'First salesperson assignment on the ship-to customer account.',
  ship_to_salesperson_2:'Second salesperson assignment on the ship-to customer account.',
  reporting_date:'Calendar and fiscal periods for the date used in sales reporting.',
  ship_date:'Calendar fields based on the ship date recorded on the sale.',
  actual_ship_date:'Calendar fields based on the recorded actual shipment date.',
  delivery_date:'Calendar fields based on the delivery date recorded on the sale.',
  header_create_date:'When the transaction header was created.',
  line_create_date:'When the transaction line was created.',
  order_date:'When the purchase order was placed.',
  receive_date:'When goods were recorded as received.',
  expected_date:'Expected date on the purchase.',
  create_date:'When the purchasing record was created.',
  trip:'The trip recorded on the sales line.',
  second_trip:'The separate second-trip reference on the sales line.',
  transaction:'Sales order and transaction identifiers, including transaction source.',
  purchase_order:'Purchase order number, line, and status.',
  vendor:'The vendor recorded on the sale or purchase.',
  shipping_vendor:'The vendor recorded in the shipping role on the purchase.',
  origin:'The origin recorded on the sale or purchase.',
  processing_origin:'The processing origin recorded on the purchase.',
  company:'Company codes and names linked to sales and purchases.',
  warehouse:'Warehouse identifiers and names linked to sales and purchases.',
  lot:'Lot and sublot details, including lot identifiers, warehouse, and condition.',
  freight_code:'Freight codes, descriptions, and freight types recorded on purchases.',
  load:'Purchasing loads, including carrier, shipment dates, and load status.',
  measure:'Calculations defined for this dataset.',
};
const pprodwIcons:Partial<Record<Entity,IconName>>={
  sales:'sales',purchasing:'cart',measure:'calculator',
  ship_to_customer:'pin',subcustomer:'users',customer_category:'users',ship_to_category:'users',
  customer_incentive_program:'badge',department:'schema',commodity:'tag',
  transaction:'receipt',purchase_order:'clipboard',vendor:'storefront',shipping_vendor:'storefront',
  origin:'pin',processing_origin:'pin',entered_by:'badge',order_entered_by:'badge',purchaser:'badge',
  company:'building',lot:'boxes',freight_code:'tag',trip:'trip',second_trip:'trip',
};
const pprodwDimensions:ObjectItem[]=[
  {id:'customers',label:'Customers',icon:'users',children:[
    'customer','subcustomer','ship_to_customer',
    {id:'produce_categories',label:'Produce Categories',icon:'users',children:['customer_category','ship_to_category']},
    {id:'sales_categories',label:'Sales Categories',icon:'tag',children:salesCategoryRoles},
    'customer_incentive_program',
  ]},
  {id:'products',label:'Products',icon:'product',children:['product','department','commodity','class']},
  {id:'time',label:'Time',icon:'date',children:['reporting_date','ship_date','actual_ship_date','delivery_date','header_create_date','line_create_date',
    'order_date','receive_date','expected_date','create_date']},
  'transaction','purchase_order',
  {id:'vendors',label:'Vendors',icon:'storefront',children:['vendor','shipping_vendor']},
  {id:'origins',label:'Origins',icon:'pin',children:['origin','processing_origin']},
  {id:'employees',label:'Employees',icon:'badge',children:[
    'salesperson','buyer','customer_salesperson_1','customer_salesperson_2','ship_to_salesperson_1','ship_to_salesperson_2',
    'purchaser','entered_by','order_entered_by',
  ]},
  'company','warehouse','lot','freight_code','load',
  {id:'trips',label:'Trips',icon:'trip',children:['trip','second_trip']},
];

function groupPaths(items:ObjectItem[],parents:string[]=[]):[Entity,string[]][] {
  return items.flatMap(item=>typeof item==='string'?[[item,parents]]:groupPaths(item.children,[...parents,item.label]));
}
const pprodwPaths=new Map(groupPaths([...pprodwFacts,...pprodwDimensions]));

export function hasObjectTree(catalog:Catalog){
  return catalog.sourceLabel==='Live PPRODW' && catalog.id!==undefined && pprodwFacts.includes(catalog.id);
}

export function pprodwObjectView(entity:Entity):ObjectView {
  return pprodwFacts.includes(entity) || entity==='measure'?'Measures':'Attributes';
}

function ObjectBranch({expanded,children}:{expanded:boolean;children:React.ReactNode}) {
  const [present,setPresent]=useState(expanded);
  const previous=useRef(expanded);
  const container=useRef<HTMLDivElement>(null);
  const active=useRef<Animation|null>(null);

  useLayoutEffect(()=>()=>active.current?.cancel(),[]);
  useLayoutEffect(()=>{
    const branch=container.current;
    if(!branch || previous.current===expanded)return;
    previous.current=expanded;
    const start=active.current || !expanded?branch.getBoundingClientRect().height:0;
    active.current?.cancel();
    active.current=null;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      setPresent(expanded);
      return;
    }
    if(expanded)setPresent(true);
    const end=expanded?branch.getBoundingClientRect().height:0;
    const animation=branch.animate([
      {height:start+'px',overflow:'hidden'},
      {height:end+'px',overflow:'hidden'},
    ],{duration:250,easing:'cubic-bezier(.25,.65,.3,1)',fill:'both'});
    active.current=animation;
    animation.onfinish=()=>{
      active.current=null;
      animation.cancel();
      setPresent(expanded);
    };
  },[expanded]);

  if(!expanded && !present)return null;
  return <div ref={container} className="object-branch" {...{inert:expanded?undefined:''}}>
    {children}
  </div>;
}

export function ObjectGroups({catalog,searchable,renderField,blockedFields,lockedModel,usedBy}:{
  catalog:Catalog; searchable:{field:Field;text:string}[]; renderField(field:Field):React.ReactNode;
  blockedFields:Set<string>; lockedModel?:string; usedBy(entity:Entity):string;
}) {
  const [view,setView]=useState<ObjectView>('Measures');
  const [search,setSearch]=useState('');
  const searchInput=useRef<HTMLInputElement>(null);
  const fieldGroups=useRef<HTMLDivElement>(null);
  const tooltipRoot=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState<Entity[]>([]);
  const [collapsedMatches,setCollapsedMatches]=useState<Entity[]>([]);
  const terms=search.toLowerCase().split(/[\s._\[\]"-]+/).filter(Boolean);
  const searching=terms.length>0;
  const subjects=hasObjectTree(catalog)?(view==='Measures'?pprodwFacts:pprodwDimensions):undefined;
  const enabledGroups=useMemo(()=>new Set(searchable.filter(({field})=>!blockedFields.has(field.id))
    .map(({field})=>field.entity)),[blockedFields,searchable]);
  useLayoutEffect(()=>{
    if(!blockedFields.size)return;
    setOpen(previous=>{
      const next=previous.filter(entity=>entity.startsWith('subject:') || enabledGroups.has(entity));
      return next.length===previous.length?previous:next;
    });
  },[blockedFields,enabledGroups]);
  const parentPaths=subjects?pprodwPaths:undefined;
  const pickerLabel=(entity:Entity)=>(subjects?pprodwLabels[entity]:undefined)??catalog.entities[entity]??entity;
  const groups=new Map<Entity,Field[]>();
  for(const {field,text} of searchable){
    if(subjects && (field.entity==='accounting_period' || pprodwObjectView(field.entity)!==view))continue;
    if(searching && blockedFields.has(field.id))continue;
    const path=parentPaths?[...(parentPaths.get(field.entity)??[]),pickerLabel(field.entity)].join(' ').toLowerCase():'';
    if(!terms.every(term=>text.includes(term) || path.includes(term)))continue;
    const items=groups.get(field.entity);
    if(items)items.push(field);
    else groups.set(field.entity,[field]);
  }
  const all=Array.from(groups.keys());
  const extraGroups=all.filter(id=>!parentPaths?.has(id));
  const isExpanded=(entity:Entity)=>searching?!collapsedMatches.includes(entity):open.includes(entity);
  const allExpanded=all.length>0 && all.every(isExpanded);
  function toggleAll(){
    if(searching)setCollapsedMatches(allExpanded?all:[]);
    else setOpen(allExpanded?[]:all);
  }
  function toggleGroup(entity:Entity){
    const update=searching?setCollapsedMatches:setOpen;
    update(previous=>previous.includes(entity)?previous.filter(key=>key!==entity):[...previous,entity]);
  }
  function updateSearch(value:string){
    setSearch(value);
    setCollapsedMatches([]);
    fieldGroups.current?.scrollTo(0,0);
  }
  function changeView(next:ObjectView){
    if(view===next)return;
    setView(next);
    setCollapsedMatches([]);
    fieldGroups.current?.scrollTo(0,0);
  }
  function disclosure(label:string,icon:IconName,expanded:boolean,onClick:()=>void,disabled:boolean,hint?:ReturnType<typeof pickerHint>){
    return <button type="button" className="group-title" aria-expanded={expanded} onClick={onClick}
      disabled={disabled} title={disabled && !hint?'This dataset uses '+lockedModel:undefined} {...hint}>
      <span className={expanded?'twist':'twist closed'}><Icon name="chevron" size={15}/></span>
      <span className="entity-icon"><Icon name={icon} size={16}/></span>
      <strong>{label}</strong>
    </button>;
  }
  function group(entity:Entity){
    const items=groups.get(entity)!;
    const label=pickerLabel(entity);
    const disabled=!enabledGroups.has(entity);
    const expanded=!disabled && isExpanded(entity);
    const parents=parentPaths?.get(entity)??[];
    const path=(parents[parents.length-1]===label?parents:[...parents,label]).join(' › ');
    const icon=(subjects?pprodwIcons[entity]:undefined)??entityIcon(catalog.entityIcons?.[entity]??entity);
    const detail=subjects?pprodwObjectDetails[entity]:undefined;
    const measureNames=subjects && view==='Attributes'?usedBy(entity):undefined;
    const availability=disabled && lockedModel?'This dataset uses '+lockedModel+'.':undefined;
    const hint=detail || measureNames || availability?pickerHint({label,detail,usedBy:measureNames,availability}):undefined;
    const fields=<div className="field-list" role="group" aria-label={path}>{items.map(renderField)}</div>;
    return <section className={'field-group '+entity} key={entity} data-object-group={entity}>
      {subjects ? (searching?<div className="object-result-path" {...hint}><Icon name={icon} size={14}/>{path}</div>:
        disclosure(label,icon,expanded,()=>toggleGroup(entity),disabled,hint)) :
        <button type="button" className="group-title" aria-expanded={expanded} onClick={()=>toggleGroup(entity)} {...hint}>
          <span className="entity-icon"><Icon name={icon} size={16}/></span>
          <strong>{label}</strong><span className="group-count">{items.length}</span>
          <span className={expanded?'twist':'twist closed'}><Icon name="chevron" size={15}/></span>
        </button>}
      {subjects && !searching?<ObjectBranch expanded={expanded}>{fields}</ObjectBranch>:expanded && fields}
    </section>;
  }
  function browse(item:ObjectItem):{element:React.ReactElement;enabled:boolean}[] {
    if(typeof item==='string')return groups.has(item)?[{element:group(item),enabled:enabledGroups.has(item)}]:[];
    const {id,label,icon,children}=item;
    const available=children.flatMap(browse);
    if(!available.length)return [];
    // Subject IDs and entity IDs occupy separate namespaces.
    const branch='subject:'+id;
    const disabled=!available.some(child=>child.enabled);
    const expanded=!disabled && isExpanded(branch);
    return [{enabled:!disabled,element:<section className="field-group" key={branch}>
      {disclosure(label,icon,expanded,()=>toggleGroup(branch),disabled)}
      <ObjectBranch expanded={expanded}><div className="object-roles">{available.map(child=>child.element)}</div></ObjectBranch>
    </section>}];
  }
  const parentLabel=(item:ObjectItem)=>typeof item==='string'?pickerLabel(item):item.label;
  const results=searching?all.map(group):(subjects?[...subjects,...extraGroups]:all)
    .sort((a,b)=>objectLabelOrder.compare(parentLabel(a),parentLabel(b))).flatMap(browse).map(item=>item.element);
  const matchCount=Array.from(groups.values()).reduce((total,items)=>total+items.length,0);
  return <div ref={tooltipRoot} className={'library-body'+(subjects?' object-tree':'')+(searching?' object-searching':'')}>
    <ObjectPickerTooltip root={tooltipRoot}/>
    {subjects && <div className="object-views" role="group" aria-label="Object view" data-help-topic="groups">
      {objectViews.map(name=><button key={name} type="button" className="secondary-btn" aria-pressed={view===name}
        aria-controls="object-field-groups" data-object-view={name} onClick={()=>changeView(name)}
        {...pickerHint({label:name,detail:objectViewDetails[name]})}>
        {name}
      </button>)}
    </div>}
    <div className="builder-pane-heading library-toolbar">
      <label className="search library-search" data-help-topic="search"><Icon name="search" size={15}/>
        <input ref={searchInput} type="search" placeholder={subjects?'Search '+view.toLowerCase():'Search all fields'} aria-label="Find a field" value={search}
          onChange={event=>updateSearch(event.target.value)}/></label>
      {!subjects && <button type="button" className="secondary-btn objects-toggle-all" data-help-topic="groups" disabled={!all.length}
        aria-controls="object-field-groups" onClick={toggleAll}>{allExpanded?'Collapse all':'Expand all'}</button>}
    </div>
    {searching && <div className={subjects && matchCount?'sr-only':'object-match-count'} role="status">{matchCount===0?'No matching fields':
      matchCount+' '+(matchCount===1?'field':'fields')+' across '+all.length+' '+(all.length===1?'group':'groups')}</div>}
    <div ref={fieldGroups} className="field-groups" id="object-field-groups">{results}
      {!groups.size && (searching?<button type="button" className="secondary-btn" onClick={()=>{
        updateSearch('');searchInput.current?.focus();
      }}>Clear search</button>:<p className="muted search-empty">No fields available.</p>)}
    </div>
  </div>;
}
