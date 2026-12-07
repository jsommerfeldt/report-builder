import React,{useEffect,useRef,useState} from 'react';
import {Collision,Overwrite,RequestError} from '../client';

interface Props {
  active:boolean; title:string; savedName?:string; dirty:boolean; saving:boolean; blocked?:string;
  onClose():void;
  onSave(name:string,overwrite?:Overwrite):Promise<void>;
  publish?():Promise<{exploreUrl:string}>;
}

export function SaveDatasetPane({active,title,savedName,dirty,saving,blocked,onSave,onClose,publish}:Props) {
  const form=useRef<HTMLFormElement>(null);
  const [nameDraft,setNameDraft]=useState<string|null>(null);
  const [collision,setCollision]=useState<Collision|null>(null);
  const [error,setError]=useState('');
  const [savedHere,setSavedHere]=useState(false);
  const [publishing,setPublishing]=useState(false);
  const name=nameDraft??title;
  useEffect(()=>{
    if(active)form.current?.querySelector<HTMLElement>('input:enabled, button:enabled')?.focus({preventScroll:true});
  },[active]);

  async function openInExplore() {
    if(!publish || publishing)return;
    setError('');
    setPublishing(true);
    try {
      const result=await publish();
      const url=new URL(result.exploreUrl,window.location.origin);
      if(url.origin!==window.location.origin)throw new Error('Explore returned an unexpected host.');
      window.location.assign(url.href);
    } catch(e) {
      setError(e instanceof Error?e.message:'Publication failed. Retry this saved revision.');
    } finally {setPublishing(false);}
  }

  async function submit(event:React.FormEvent) {
    event.preventDefault();
    const requestedName=name.trim();
    if(saving || blocked || !requestedName)return;
    setError('');
    setSavedHere(false);
    try {
      await onSave(requestedName,collision?{id:collision.id,revision:collision.revision}:undefined);
      setNameDraft(null);
      setCollision(null);
      setSavedHere(true);
    } catch(e) {
      if(e instanceof RequestError && e.overwriteTarget){
        setNameDraft(requestedName);
        setCollision(e.overwriteTarget);
      }else{
        setCollision(null);
        setError(e instanceof Error?e.message:'The dataset could not be saved.');
      }
    }
  }

  return <section id="report-save" className="builder-save" aria-labelledby="save-dataset-button" data-help-topic="save" hidden={!active}>
    <form ref={form} className="dataset-save-form" onSubmit={submit} onKeyDown={e=>{
      if(e.key==='Escape' && !e.nativeEvent.isComposing){e.preventDefault();onClose();}
    }}>
      {collision ? <div>
        <h2>Replace saved dataset?</h2>
        <p className="dataset-save-note">Replace the saved definition of <strong>{collision.name}</strong> with this dataset?
          {savedName && <> Your previously saved dataset, <strong>{savedName}</strong>, will keep its own definition.</>}</p>
      </div> : <label>
        <span className="input-label">Dataset name</span>
        <input className="name-input" maxLength={80} required value={name} disabled={saving}
          onChange={event=>{setNameDraft(event.target.value);setError('');setSavedHere(false);}}/>
      </label>}
      {blocked && <p className="dataset-save-note">{blocked}</p>}
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="dataset-save-actions">
        {collision && <button type="button" className="secondary-btn" disabled={saving} onClick={()=>setCollision(null)}>Go back</button>}
        <button className="primary-btn" type="submit" disabled={saving || publishing || !!blocked || !name.trim()}>
          {saving?'Saving…':collision?'Replace dataset':'Save dataset'}
        </button>
        {publish && <button type="button" className="secondary-btn" disabled={publishing || saving || !!blocked || name!==title}
          onClick={openInExplore}>{publishing?'Publishing…':'Publish and open in Explore'}</button>}
        <button type="button" className="secondary-btn" aria-label="Close save form" onClick={onClose}>Close</button>
        {savedHere && !dirty && <span className="dataset-save-success" role="status">Dataset saved.</span>}
      </div>
    </form>
  </section>;
}
