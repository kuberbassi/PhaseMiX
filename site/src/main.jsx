import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { motion, useReducedMotion } from 'framer-motion';
import Lenis from 'lenis';
import { ArrowDown, ArrowUpRight, SpeakerHigh, SlidersHorizontal, Microphone, Waveform, GithubLogo, EnvelopeSimple, Broadcast } from '@phosphor-icons/react';
import './style.css';
const repo='https://github.com/kuberbassi/PhaseMiX';
const releaseSlug='kuberbassi/PhaseMiX';
const releasesFallback=repo+'/releases/latest';
const cableInstaller='https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip';
function trustedReleaseAssetUrl(asset){
  if(!asset||typeof asset.browser_download_url!=='string')return '';
  try{
    const url=new URL(asset.browser_download_url);
    return url.origin==='https://github.com'&&url.pathname.startsWith(`/${releaseSlug}/releases/download/`)?url.href:'';
  }catch{return '';}
}
function useLatestInstaller(){
  const [installer,setInstaller]=useState(releasesFallback);
  useEffect(()=>{
    let active=true;
    fetch(`https://api.github.com/repos/${releaseSlug}/releases/latest`,{headers:{Accept:'application/vnd.github+json'}})
      .then((res)=>(res.ok?res.json():null))
      .then((data)=>{
        if(!active||!data||!Array.isArray(data.assets))return;
        const patterns=[/-windows-x64-setup\.exe$/i,/[_-]setup\.exe$/i];
        let match=null;
        for(const p of patterns){
          match=data.assets.find((a)=>p.test(a.name||'')&&trustedReleaseAssetUrl(a));
          if(match)break;
        }
        if(match)setInstaller(trustedReleaseAssetUrl(match));
        else if(typeof data.html_url==='string'&&data.html_url.startsWith(`${repo}/releases/`))setInstaller(data.html_url);
      })
      .catch(()=>{});
    return()=>{active=false;};
  },[]);
  return installer;
}
function Windows11Icon(){return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M2 2h9v9H2zM13 2h9v9h-9zM2 13h9v9H2zM13 13h9v9h-9z"/></svg>}
const features=[
  [SpeakerHigh,'More than one output','Route a selected Windows loopback source to primary, built-in and optional third outputs.'],
  [Waveform,'Timing that adapts','Per-device delay and continuous drift correction help bring independent playback paths closer together.'],
  [Microphone,'Listen to the room','Auto-Align plays calibration chirps and uses your default microphone to estimate relative delay.'],
  [SlidersHorizontal,'Shape each speaker','Adjust per-output EQ, filters, gain, phase and channels. Master controls and PeakGuard work separately.'],
];
function Reveal({children,className=''}){const reduce=useReducedMotion();return <motion.div className={className} initial={reduce?false:{opacity:0,y:22}} whileInView={{opacity:1,y:0}} viewport={{once:true,amount:.12}} transition={{duration:.65,ease:[.22,1,.36,1]}}>{children}</motion.div>}
function App(){const reduce=useReducedMotion();const lenisRef=useRef(null);const [scrolled,setScrolled]=useState(false);const installer=useLatestInstaller();useEffect(()=>{if(reduce)return;const lenis=new Lenis({autoRaf:true,duration:1.05,anchors:true});lenisRef.current=lenis;return()=>{lenisRef.current=null;lenis.destroy()}},[reduce]);useEffect(()=>{const update=()=>setScrolled(window.scrollY>100);update();window.addEventListener('scroll',update,{passive:true});return()=>window.removeEventListener('scroll',update)},[]);const goTop=(e)=>{e.preventDefault();if(lenisRef.current)lenisRef.current.scrollTo(0);else window.scrollTo({top:0,behavior:reduce?'auto':'smooth'})};const year=new Date().getFullYear();return <>
<div className="nav-space"><header className={`nav ${scrolled?'nav-scrolled':''}`}><a className="brand" href="#top" onClick={goTop} aria-label="PhaseMiX, scroll to top"><img src="./icon.png" alt=""/>PhaseMiX</a><nav aria-label="Main navigation" inert={scrolled?true:undefined}><a href="#features">Features</a><a href="#how">How it works</a><a href="#setup">Setup</a></nav><div className="nav-action" inert={scrolled?true:undefined}><a className="nav-download" href={installer}><GithubLogo size={17}/> Download <ArrowUpRight size={16}/></a></div></header></div>
<main id="top"><section className="hero wrap"><Reveal className="hero-copy"><p className="eyebrow"><span/> Windows audio, in sync</p><h1>One sound.<br/><em>More room.</em></h1><p className="hero-lede">Bring your speakers together. PhaseMiX routes Windows audio to multiple outputs and gives you the tools to align their timing.</p><div className="actions"><a className="button primary" href={installer}><Windows11Icon/> Download for Windows <ArrowUpRight size={16}/></a><a className="text-link" href="#how">See how it works <ArrowDown size={16}/></a></div><p className="hero-foot">Windows 10 &amp; 11 <span/> Open source <span/> Rust + WASAPI</p></Reveal>
<Reveal className="hero-art"><div className="stage"><div className="stage-head"><span>OUTPUT STAGE</span><span><i/> ACTIVE ROUTING</span></div><div className="speaker-field"><div className="wave wave-a"/><div className="wave wave-b"/><div className="speaker small"><div/><div/></div><div className="stage-center"><Broadcast size={26}/><span>WINDOWS AUDIO</span></div><div className="speaker"><div/><div/></div></div><div className="stage-bottom"><div><small>PRIMARY OUTPUT</small><strong>Speaker 01</strong></div><div><small>SECONDARY OUTPUT</small><strong>Speaker 02</strong></div><div className="meter" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div></div></div><p className="art-caption">An illustration of multi-output routing</p></Reveal></section>
<div className="strip wrap"><span>CAPTURE</span><span>ALIGN</span><span>PROCESS</span><span>PLAY</span></div>
<section id="features" className="section wrap"><Reveal className="section-heading"><p className="eyebrow">The experience</p><h2>Different speakers.<br/><em>A shared direction.</em></h2><p>Independent devices have their own latency and clocks. PhaseMiX gives each output its own path, with controls to help them play together.</p></Reveal><div className="feature-grid">{features.map(([Icon,title,copy],i)=><Reveal key={title} className="feature"><div className="feature-top"><Icon size={25}/><span>0{i+1}</span></div><h3>{title}</h3><p>{copy}</p></Reveal>)}</div></section>
<section id="how" className="architecture"><div className="wrap"><Reveal className="section-heading"><p className="eyebrow">Under the hood</p><h2>One capture.<br/><em>Independent paths.</em></h2><p>Built in Rust, PhaseMiX captures audio with WASAPI loopback, writes it to a shared ring buffer and sends it through per-output processing.</p></Reveal><div className="flow">{[['01','Capture','WASAPI loopback reads the selected Windows audio source.'],['02','Buffer','A shared four-second ring buffer supplies independent output threads.'],['03','Align & shape','Each output applies timing, drift correction and its own DSP settings.'],['04','Play','Audio reaches your assigned devices through their individual output paths.']].map(([n,t,d])=><Reveal className="flow-item" key={n}><span>{n}</span><h3>{t}</h3><p>{d}</p></Reveal>)}</div><p className="note">Timing depends on your devices, room and connection. PhaseMiX improves alignment; sample-perfect synchronization is not guaranteed.</p></div></section>
<section className="section wrap split"><Reveal><p className="eyebrow">Microphone calibration</p><h2>Measure the delay.<br/><em>Then listen.</em></h2></Reveal><Reveal className="split-copy"><p>Auto-Align plays two chirps through each assigned output and records them with your default microphone. A matched filter estimates arrival times and checks their agreement before saving a delay.</p><p>For the best chance of a useful estimate, calibrate in a quiet room and verify the result by listening. Echoes and microphone placement can affect the measurement.</p><a className="text-link" href={repo+'#microphone-calibration'}>Read the calibration details <ArrowUpRight size={16}/></a></Reveal></section>
<section id="setup" className="setup wrap"><Reveal className="section-heading"><p className="eyebrow">Get started</p><h2>Set up your sound.</h2><p>PhaseMiX runs on Windows. The recommended setup uses VB-Audio Virtual Cable as the capture source.</p></Reveal><div className="steps">{[['01','Install Virtual Cable','Install VB-Audio Virtual Cable and set CABLE Input as the default Windows playback device.'],['02','Choose your outputs','Open PhaseMiX and assign your primary and built-in speakers.'],['03','Align and adjust','Run Auto-Align with your microphone, or set delay manually. Fine-tune each speaker to your room.']].map(([n,t,d])=><Reveal key={n} className="step"><span>{n}</span><h3>{t}</h3><p>{d}</p></Reveal>)}</div><a className="cable-link" href={cableInstaller}><ArrowDown size={16}/> Download VB-Audio Virtual Cable <span>(Windows ZIP)</span></a><p className="note">Extract the downloaded ZIP and run the installer as administrator, then restart Windows. A virtual cable is recommended for system-wide capture. Keep your real microphone selected as the default recording device for calibration.</p></section>
<section className="section wrap details"><Reveal><p className="eyebrow">Made for your desktop</p><h2>Control without<br/><em>the clutter.</em></h2></Reveal><Reveal className="detail-list"><div><strong>Stay in the tray</strong><p>The main WebView is deferred until needed, with visual activity reduced while minimized.</p></div><div><strong>Make it yours</strong><p>Use sound presets, per-speaker processing, a 3D soundstage and a compact dock mode.</p></div><div><strong>Keep up to date</strong><p>The native updater checks GitHub Releases and verifies the downloaded update with SHA-256.</p></div></Reveal></section>
<section className="closing"><Reveal><p className="eyebrow">Make room for sound</p><h2>Let your speakers<br/><em>play together.</em></h2><div className="actions"><a className="button primary" href={installer}><Windows11Icon/> Download PhaseMiX <ArrowUpRight size={16}/></a><a className="text-link" href={repo}>Explore the source <ArrowUpRight size={16}/></a></div></Reveal></section></main>
<footer className="wrap footer"><span>© {year<=2026?'2026':`2026-${String(year).slice(-2)}`} <a href="https://kuberbassi.com">Kuber Bassi</a></span><div><a href="./privacy/" style={{fontSize:'13px'}}>Privacy</a><a href="./terms/" style={{fontSize:'13px'}}>Terms</a><a href={repo} aria-label="PhaseMiX on GitHub"><GithubLogo size={21}/></a><a href="mailto:me@kuberbassi.com" aria-label="Email Kuber Bassi"><EnvelopeSimple size={21}/></a></div></footer></>}
createRoot(document.getElementById('root')).render(<App/>);
