import {useContext,useState} from 'react';
import {Play,Pause,Square,RotateCcw,AudioLines,Film} from 'lucide-react';
import {HostClueMedia,PresenterFeedback} from './media-context';

const time=(seconds:number)=>`${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
export function HostAudioControls({src,kind='audio'}:{src:string;kind?:'audio'|'video'}){
  const control=useContext(HostClueMedia),{connected,presenters}=useContext(PresenterFeedback);
  const[busy,setBusy]=useState(false);
  if(!control)return null;
  const{g,command}=control;
  const base=typeof location==='undefined'?'http://localhost':location.href;
  const status=presenters.find(p=>{try{return new URL(p.mediaSource||'',base).href===new URL(src,base).href;}catch{return false;}});
  const ended=!!control.clueOnly&&!!(g.current?.closed||g.current?.revealed||g.current?.revealAt);
  const waitingReveal=!!control.answerOnly&&!g.current?.revealed;
  const inactive=ended||waitingReveal;
  const playing=status?.mediaState==='playing';
  const pausedState=status?.mediaState==='paused';
  const blocked=status?.mediaState==='blocked';
  const answering=!!control.clueOnly&&!g.currentQuestion?.dailyDouble&&!!g.current?.answeringId&&!ended;
  const label=kind==='video'?'Presenter video':'Presenter audio';
  const state=waitingReveal?'Reveal answer first':ended?'Question ended':!presenters.length?'No presenter connected':playing?'Playing on presenter':status?.mediaState==='ended'?'Finished':blocked?'Playback blocked':pausedState?(answering?'Paused · team answering':'Paused'):'Ready';
  const mediaError=presenters.map(p=>p.mediaError||(blocked?p.soundError:undefined)).find(Boolean);
  const run=async(operation:'start'|'pause'|'stop'|'restart')=>{
    setBusy(true);
    try{await command('controlPresenterMedia',{questionId:g.current?.questionId,source:src,operation});}finally{setBusy(false);}
  };
  const disabled=busy||!connected||!presenters.length||!src;
  const progress=status?.mediaDuration?Math.min(100,Math.max(0,((status.mediaTime||0)/status.mediaDuration)*100)):0;
  return <section className="host-audio-controls" aria-label={label}>
    <div className="host-audio-heading">{kind==='video'?<Film size={24}/>:<AudioLines size={24}/>}<div><strong>{label}</strong><span role="status">{state}</span></div>{!!status?.mediaDuration&&<span className="host-audio-time">{time(status.mediaTime||0)} / {time(status.mediaDuration)}</span>}</div>
    {kind==='video'&&src&&<video className="host-video-preview" src={src} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true"/>}
    {!!status?.mediaDuration&&<div className="host-media-progress" aria-hidden="true"><div style={{width:`${progress}%`}}/></div>}
    <div className="host-audio-actions">
      {playing
        ?<button type="button" className="button primary" disabled={disabled||inactive} onClick={()=>void run('pause')}><Pause size={18}/>Pause</button>
        :<button type="button" className="button primary" disabled={disabled||g.paused||inactive} onClick={()=>void run('start')}><Play size={18}/>{pausedState?'Resume':kind==='video'?'Play':'Start'}</button>}
      <button type="button" className="button" disabled={disabled||inactive} onClick={()=>void run('stop')}><Square size={18}/>Stop</button>
      <button type="button" className="button" disabled={disabled||g.paused||inactive} onClick={()=>void run('restart')}><RotateCcw size={18}/>Restart</button>
    </div>
    {mediaError&&<p className="host-media-error" role="alert">{mediaError}</p>}
  </section>;
}
