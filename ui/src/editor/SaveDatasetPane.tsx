import React,{useState} from 'react';
import {Collision,Overwrite,RequestError} from '../client';

interface Props {
  active:boolean; title:string; savedName?:string; dirty:boolean; saving:boolean; blocked?:string;
  onSave(name:string,overwrite?:Overwrite):Promise<void>;
}

export function SaveDatasetPane({active,title,savedName,dirty,saving,blocked,onSave}:Props) {
  const [nameDraft,setNameDraft]=useState<string|null>(null);
  const [collision,setCollision]=useState<Collision|null>(null);
  const [error,setError]=useState('');
  const [savedHere,setSavedHere]=useState(false);
  const name=nameDraft??title;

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

  return <div id="report-save" className="builder-save" role="tabpanel" aria-labelledby="view-tab-save"
    hidden={!active} tabIndex={0}>
    <form className="dataset-save-form" onSubmit={submit}>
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
        <button className="primary-btn" type="submit" disabled={saving || !!blocked || !name.trim()}>
          {saving?'Saving…':collision?'Replace dataset':'Save dataset'}
        </button>
        {savedHere && !dirty && <span className="dataset-save-success" role="status">Dataset saved.</span>}
      </div>
    </form>
  </div>;
}
