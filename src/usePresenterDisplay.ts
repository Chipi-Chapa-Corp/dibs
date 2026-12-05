import {useCallback,useEffect,useRef,useState} from 'react';
import type {GameView,PresenterStatus} from '../shared/model';
import {GameSounds} from './sound';
import {audioAnalysis,resumeAudioAnalysis,closeAudioAnalysis} from './audio-analysis';
import {applyMediaRequest} from './media-playback';
import type {MediaRequest} from './media-playback';

const sameUrl=(a:string,b:string)=>{try{return new URL(a,location.href).href===new URL(b,location.href).href;}catch{return false;}};

/** Apply host requests without adding any interaction to the display. */
export function usePresenterDisplay(g:GameView,report:(status:Omit<PresenterStatus,'id'>)=>void){
  const root=useRef<HTMLDivElement>(null),videoRef=useRef<HTMLVideoElement>(null),progressRef=useRef<HTMLDivElement>(null);
  const sounds=useRef<GameSounds|null>(null),requests=useRef(new WeakMap<HTMLMediaElement,MediaRequest>());
  const loadedVideoUrl=useRef(''),scopeRef=useRef(''),retryRef=useRef<()=>void>(()=>{});
  const[blocked,setBlocked]=useState(false),[videoActive,setVideoActive]=useState(false);
  if(!sounds.current)sounds.current=new GameSounds();
  useEffect(()=>{sounds.current!.update(g,!!g.presenter?.sound);},[g]);
  useEffect(()=>{
    let disposed=false,last='',fullscreenError:string|undefined,mediaError:string|undefined,raf=0;
    const audio=sounds.current!,desired=g.presenter,container=root.current,cinema=videoRef.current;
    if(desired?.sound)audio.unlock();
    const scope=`${g.id}:${g.current?.questionId||''}:${g.current?.phase||''}:${g.current?.revealed?'a':'q'}`;
    if(scopeRef.current!==scope){
      scopeRef.current=scope;
      if(cinema){
        cinema.pause();
        try{cinema.currentTime=0;}catch{}
        requests.current.delete(cinema);
      }
      if(progressRef.current)progressRef.current.style.width='0%';
      setVideoActive(false);
    }
    const active=()=>g.current?.revealed?container?.querySelector('.stage-answer')||container:container?.querySelector('.stage-question-body')||container;
    const source=(media:HTMLMediaElement)=>media.currentSrc||media.src||media.querySelector('source')?.src||'';
    const inlineVideos=()=>Array.from(active()?.querySelectorAll<HTMLVideoElement>('video')||[]).filter(v=>!v.closest('.stage-video-cinema'));
    const inlineAudios=()=>Array.from(active()?.querySelectorAll<HTMLAudioElement>('audio')||[]);
    const matchesAudio=(media:HTMLAudioElement)=>{
      if(!active()?.contains(media))return false;
      if(!desired?.mediaSource)return true;
      return sameUrl(source(media),desired.mediaSource);
    };
    const syncCinemaSource=()=>{
      if(!cinema)return;
      const videos=inlineVideos();
      const target=desired?.mediaSource?videos.find(v=>sameUrl(source(v),desired.mediaSource!))||videos[0]:videos[0];
      const targetSrc=target?new URL(source(target),location.href).href:'';
      if(targetSrc!==loadedVideoUrl.current){
        loadedVideoUrl.current=targetSrc;
        cinema.pause();
        requests.current.delete(cinema);
        if(progressRef.current)progressRef.current.style.width='0%';
        if(targetSrc)cinema.src=targetSrc;
      }
    };
    const updateProgress=()=>{
      if(disposed||!cinema)return;
      const canShow=!!loadedVideoUrl.current&&(g.status==='playing'||g.status==='finished')&&!!g.current&&!g.paused;
      const activeNow=canShow&&!cinema.ended&&(!cinema.paused||cinema.currentTime>0);
      setVideoActive(activeNow);
      if(progressRef.current){
        const pct=cinema.duration>0&&Number.isFinite(cinema.duration)?Math.min(100,Math.max(0,(cinema.currentTime/cinema.duration)*100)):0;
        progressRef.current.style.width=`${activeNow?pct:0}%`;
      }
      if(!cinema.paused&&!cinema.ended&&!disposed){
        cancelAnimationFrame(raf);
        raf=requestAnimationFrame(updateProgress);
      }
    };
    const currentMedia=():HTMLMediaElement|undefined=>{
      if(cinema&&loadedVideoUrl.current&&(!desired?.mediaSource||sameUrl(loadedVideoUrl.current,desired.mediaSource)))return cinema;
      return inlineAudios().find(matchesAudio);
    };
    const emit=()=>{
      if(disposed)return;
      const media=currentMedia();
      const graph=media?.tagName==='AUDIO'?audioAnalysis(media):null;
      const analysisBlocked=!!desired?.mediaPlaying&&!!graph&&graph.context.state!=='running';
      const soundBlocked=!!desired?.sound&&audio.state!=='running';
      setBlocked(!!mediaError||analysisBlocked);
      const mediaState:PresenterStatus['mediaState']=media?.error||mediaError||analysisBlocked?'blocked':media?.ended?'ended':media&&!media.paused?'playing':media&&media.currentTime>0?'paused':'idle';
      const status:Omit<PresenterStatus,'id'>={fullscreen:!!document.fullscreenElement,sound:!!desired?.sound&&audio.state==='running',fullscreenError:document.fullscreenElement?undefined:fullscreenError,
        mediaError:analysisBlocked?'Display browser blocked audio. Click the presenter screen once to enable sound.':mediaError,
        mediaState,mediaSource:media?source(media):'',mediaTime:media?Math.round(media.currentTime*10)/10:0,mediaDuration:media&&Number.isFinite(media.duration)?Math.round(media.duration*10)/10:0,
        soundError:soundBlocked?'Display browser blocked sound. Click the presenter screen once to enable sound.':undefined};
      const key=JSON.stringify(status);
      if(key!==last){last=key;report(status);}
    };
    if(desired?.fullscreen&&!document.fullscreenElement){
      if(!document.documentElement.requestFullscreen)fullscreenError='Fullscreen is not supported by this display browser.';
      else void document.documentElement.requestFullscreen().catch(()=>{fullscreenError='Display browser blocked fullscreen. Allow automatic fullscreen for this site, or start the display browser in kiosk mode.';emit();});
    }else if(desired&&!desired.fullscreen&&document.fullscreenElement){
      void document.exitFullscreen().catch(()=>{fullscreenError='The display browser could not exit fullscreen.';emit();});
    }
    const iframes=new Set<HTMLIFrameElement>();
    const onFrameLoad=()=>applyMedia();
    const runMedia=(media:HTMLMediaElement,shouldPlay:boolean,forceRetry:boolean)=>{
      media.controls=false;media.muted=!desired?.sound;
      if(shouldPlay&&media.tagName==='AUDIO')resumeAudioAnalysis(media);
      if(forceRetry&&shouldPlay&&media.paused){
        const prev=requests.current.get(media);
        if(prev)requests.current.set(media,{...prev,play:false});
      }
      const result=applyMediaRequest(media,desired,shouldPlay,requests.current.get(media));
      requests.current.set(media,result.request);
      if(result.playing)void result.playing.then(()=>{mediaError=undefined;updateProgress();emit();}).catch((err:unknown)=>{
        if(err instanceof DOMException&&err.name==='AbortError')return;
        requests.current.set(media,{...result.request,play:false});
        mediaError='Display browser blocked media playback. Click the presenter screen once to enable sound.';
        updateProgress();emit();
      });
    };
    const applyMedia=(forceRetry=false)=>{
      syncCinemaSource();
      const playing=!!desired?.mediaPlaying&&!g.paused&&(g.status==='playing'||g.status==='finished');
      container?.querySelectorAll<HTMLVideoElement>('video').forEach(video=>{
        if(video===cinema)return;
        video.pause();video.controls=false;video.muted=true;
      });
      if(cinema&&loadedVideoUrl.current){
        const shouldPlay=playing&&(!desired?.mediaSource||sameUrl(loadedVideoUrl.current,desired.mediaSource));
        runMedia(cinema,shouldPlay,forceRetry);
      }
      container?.querySelectorAll<HTMLAudioElement>('audio').forEach(el=>{
        runMedia(el,playing&&matchesAudio(el),forceRetry);
      });
      container?.querySelectorAll<HTMLIFrameElement>('iframe').forEach(frame=>{
        if(!iframes.has(frame)){iframes.add(frame);frame.addEventListener('load',onFrameLoad);}
        try{
          const url=new URL(frame.src);
          if(url.hostname!=='www.youtube-nocookie.com')return;
          for(const func of [desired?.sound?'unMute':'mute',playing&&active()?.contains(frame)?'playVideo':'pauseVideo'])frame.contentWindow?.postMessage(JSON.stringify({event:'command',func,args:[]}),url.origin);
        }catch{/* A missing embedded frame does not interrupt the game. */}
      });
      updateProgress();
    };
    const unlockNow=()=>{
      audio.unlock();
      mediaError=undefined;
      applyMedia(true);
      emit();
    };
    retryRef.current=unlockNow;
    const onMediaEvent=()=>{updateProgress();emit();};
    const observer=new MutationObserver(()=>{applyMedia();emit();});
    if(container)observer.observe(container,{childList:true,subtree:true});
    const events=['play','pause','ended','timeupdate','loadedmetadata','seeked','error'];
    for(const event of events)container?.addEventListener(event,onMediaEvent,true);
    window.addEventListener('pointerdown',unlockNow,true);
    window.addEventListener('keydown',unlockNow,true);
    applyMedia();emit();document.addEventListener('fullscreenchange',emit);
    const timer=setInterval(emit,300);
    return()=>{disposed=true;cancelAnimationFrame(raf);clearInterval(timer);observer.disconnect();window.removeEventListener('pointerdown',unlockNow,true);window.removeEventListener('keydown',unlockNow,true);document.removeEventListener('fullscreenchange',emit);for(const event of events)container?.removeEventListener(event,onMediaEvent,true);for(const frame of iframes)frame.removeEventListener('load',onFrameLoad);};
  },[g.id,g.presenter?.version,g.paused,g.current?.questionId,g.current?.phase,g.current?.revealed,g.status,report]);
  useEffect(()=>()=>{sounds.current?.close();closeAudioAnalysis();},[]);
  const unlock=useCallback(()=>{retryRef.current();},[]);
  return{root,blocked,unlock,videoCinema:{active:videoActive,videoRef,progressRef}};
}
