import React from 'react';
import {Icon} from '../shared/Icon';

const views=[
  {id:'preview',label:'Preview Dataset',icon:'grid'},
  {id:'data-model',label:'Data Model',icon:'schema'},
] as const;
export type BuilderView = typeof views[number]['id'];

export function BuilderViewTabs({view,onViewChange}:{view:BuilderView;onViewChange(view:BuilderView):void}) {
  function navigateTabs(event:React.KeyboardEvent<HTMLDivElement>) {
    if(event.altKey || event.ctrlKey || event.metaKey)return;
    let next:BuilderView;
    switch(event.key){
      case 'Home':next='preview';break;
      case 'End':next='data-model';break;
      case 'ArrowLeft':
      case 'ArrowRight':next=view==='preview'?'data-model':'preview';break;
      default:return;
    }
    event.preventDefault();
    onViewChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>('#view-tab-'+next)?.focus();
  }

  return <div className="builder-view-tabs" role="tablist" aria-label="Dataset view" onKeyDown={navigateTabs}>
    {views.map(({id,label,icon})=><button key={id} type="button" id={'view-tab-'+id} role="tab"
      aria-controls={'report-'+id} aria-selected={view===id} tabIndex={view===id?0:-1} onClick={()=>onViewChange(id)}>
      <Icon name={icon} size={16}/>{label}
    </button>)}
  </div>;
}
