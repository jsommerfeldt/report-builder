import React from 'react';
import {Icon} from '../shared/Icon';

const views=[
  {id:'preview',label:'Preview Dataset',icon:'grid'},
  {id:'data-model',label:'Data Model',icon:'schema'},
  {id:'save',label:'Save Dataset',icon:'save'},
] as const;
export type BuilderView = typeof views[number]['id'];

export function BuilderViewTabs({view,onViewChange,dirty,saveStatus}:{
  view:BuilderView; onViewChange(view:BuilderView):void; dirty:boolean; saveStatus:string;
}) {
  function navigateTabs(event:React.KeyboardEvent<HTMLDivElement>) {
    if(event.altKey || event.ctrlKey || event.metaKey)return;
    const current=views.findIndex(tab=>tab.id===view);
    let index:number;
    switch(event.key){
      case 'Home':index=0;break;
      case 'End':index=views.length-1;break;
      case 'ArrowLeft':index=(current+views.length-1)%views.length;break;
      case 'ArrowRight':index=(current+1)%views.length;break;
      default:return;
    }
    const next=views[index].id;
    event.preventDefault();
    onViewChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>('#view-tab-'+next)?.focus();
  }

  return <><div className="builder-view-tabs" role="tablist" aria-label="Dataset view" onKeyDown={navigateTabs}>
    {views.map(({id,label,icon})=><button key={id} type="button" id={'view-tab-'+id} role="tab"
      aria-controls={'report-'+id} aria-selected={view===id} tabIndex={view===id?0:-1} onClick={()=>onViewChange(id)}
      data-dirty={id==='save' && dirty || undefined}
      aria-describedby={id==='save'?'dataset-save-status':undefined}
      title={id==='save'?label+' · '+saveStatus:undefined}>
      <Icon name={icon} size={16}/>{label}
    </button>)}
  </div><span id="dataset-save-status" className="sr-only" role="status">{saveStatus}</span></>;
}
