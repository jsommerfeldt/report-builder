import React, {useMemo,useState} from 'react';
import {Catalog, Entity, Field, objectPickerFields} from '../client';
import {DropField, useFieldDrag} from './useFieldDrag';
import {entityIcon,Icon} from '../shared/Icon';

export function ObjectsPane({catalog,fields,selectField,drop,onInteraction}: {
  catalog:Catalog; fields:string[]; selectField(id:string):void; drop:DropField; onInteraction(field:string|null):void;
}) {
  const {begin,moved}=useFieldDrag(drop,'objects',onInteraction);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Entity[]>([]);
  const [collapsedMatches,setCollapsedMatches]=useState<Entity[]>([]);
  const terms=search.toLowerCase().split(/[\s._\[\]"]+/).filter(Boolean);
  const searchable=useMemo(()=>objectPickerFields(catalog.fields).map(field=>({
    field,text:[catalog.entities[field.entity],field.label,field.id,field.technical?.table,field.technical?.column].join(' ').toLowerCase(),
  })),[catalog.entities,catalog.fields]);
  const activeIds=new Map(catalog.fields.flatMap(field=>field.aliasOf && fields.includes(field.id)?[[field.aliasOf,field.id] as const]:[]));
  const groups=new Map<Entity,Field[]>();
  for(const {field,text} of searchable){
    if(!terms.every(term=>text.includes(term)))continue;
    const items=groups.get(field.entity);
    if(items)items.push(field);
    else groups.set(field.entity,[field]);
  }
  const entities=Array.from(groups.keys());
  const isExpanded=(entity:Entity)=>terms.length>0?!collapsedMatches.includes(entity):open.includes(entity);
  const allExpanded=entities.length>0 && entities.every(isExpanded);
  function toggleAll() {
    if(terms.length)setCollapsedMatches(allExpanded?entities:[]);
    else setOpen(allExpanded?[]:entities);
  }
  function toggleGroup(entity:Entity) {
    const update=terms.length?setCollapsedMatches:setOpen;
    update(previous=>previous.includes(entity)?previous.filter(key=>key!==entity):[...previous,entity]);
  }
  return <div className="library-body">
      <div className="builder-pane-heading library-toolbar">
        <label className="search library-search"><Icon name="search" size={15}/><input type="search" placeholder="Search fields"
          aria-label="Find a field" value={search}
          onChange={e=>{setSearch(e.target.value);setCollapsedMatches([]);}}/></label>
        <button type="button" className="secondary-btn objects-toggle-all" disabled={!groups.size}
          aria-controls="object-field-groups" onClick={toggleAll}>{allExpanded?'Collapse all':'Expand all'}</button>
      </div>
      <div className="field-groups" id="object-field-groups">{Array.from(groups,([entity,items]) => {
        const expanded = isExpanded(entity);
        return <section className={'field-group ' + entity} key={entity}>
          <button type="button" className="group-title" aria-expanded={expanded} onClick={()=>toggleGroup(entity)}>
            <span className="entity-icon"><Icon name={entityIcon(catalog.entityIcons?.[entity]??entity)} size={16}/></span>
            <strong>{catalog.entities[entity]}</strong><span className="group-count">{items.length}</span>
            <span className={expanded ? 'twist' : 'twist closed'}><Icon name="chevron" size={15}/></span>
          </button>
          {expanded && <div className="field-list">{items.map(f=>{
            const selectedId=activeIds.get(f.id)??f.id;
            const rowEvents={
              onPointerDown:(e:React.PointerEvent<HTMLElement>)=>begin(e,selectedId),
              onClickCapture:(e:React.MouseEvent<HTMLElement>)=>{
                if(moved.current && e.detail>0){e.preventDefault();moved.current=false;}
              },
            };
            const caption=<><span className="field-type" aria-hidden="true">{f.measure?'#':f.kind==='date'?<Icon name="date" size={13}/>:
              f.kind==='datetime'?<Icon name="clock" size={13}/>:'ABC'}</span><span>{f.label}</span></>;
            return <label key={f.id} className="field-row" {...rowEvents}>
              <input type="checkbox" checked={fields.includes(selectedId)} onChange={()=>selectField(selectedId)}
                aria-keyshortcuts="Shift+ArrowDown" onKeyDown={e=>{
                  if(e.shiftKey && e.key==='ArrowDown'){e.preventDefault();drop(selectedId,'filters','objects');}
                }}/>
              {caption}<span className="tick"><Icon name="check" size={12}/></span>
            </label>;
          })}</div>}
        </section>;
      })}{!groups.size && <p className="muted search-empty">No matching fields.</p>}</div>
  </div>;
}
