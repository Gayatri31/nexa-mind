'use client';

import { createClient, type Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Passage, Progress, Result, Run, Source, Stage } from '@/lib/contracts';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const auth = url && key ? createClient(url,key) : null;
const stages: [Stage,string,string][] = [
  ['retrieve','Retrieve','hybrid search'], ['research','Research','gather evidence'],
  ['analyze','Analyze','synthesize'], ['validate','Validate','check claims'],
];
const tabs = ['Streamed answer','Findings','Structured JSON'] as const;
type Tab = typeof tabs[number];
type StreamEvent =
  {type:'data-progress';data:Progress} |
  {type:'data-result';data:{id:string;result:Result}} |
  {type:'text-delta';delta:string} |
  {type:'text-end'} |
  {type:'error';errorText:string};

async function readStream(response:Response, onEvent:(event:StreamEvent)=>void) {
  if(!response.body) throw new Error('No response stream was received.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while(true) {
      const {done,value} = await reader.read();
      if(done) break;
      buffer += decoder.decode(value,{stream:true});
      let boundary = buffer.indexOf('\n\n');
      while(boundary !== -1) {
        const line = buffer.slice(0,boundary);
        buffer = buffer.slice(boundary+2);
        if(line.startsWith('data: ') && line !== 'data: [DONE]') onEvent(JSON.parse(line.slice(6)));
        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const message = (error:unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

export default function Home() {
  const [session,setSession] = useState<Session|null>(null);
  const [loading,setLoading] = useState(Boolean(auth));
  const [email,setEmail] = useState('');
  const [authStatus,setAuthStatus] = useState('');
  const [authBusy,setAuthBusy] = useState(false);
  const [question,setQuestion] = useState('');
  const [title,setTitle] = useState('');
  const [body,setBody] = useState('');
  const [sources,setSources] = useState<Source[]>([]);
  const [history,setHistory] = useState<Run[]>([]);
  const [search,setSearch] = useState('');
  const [historyRevision,setHistoryRevision] = useState(0);
  const [currentId,setCurrentId] = useState('');
  const [progress,setProgress] = useState<Progress[]>([]);
  const [result,setResult] = useState<Result|null>(null);
  const [streamed,setStreamed] = useState('');
  const [tab,setTab] = useState<Tab>(tabs[0]);
  const [busy,setBusy] = useState(false);
  const [indexing,setIndexing] = useState(false);
  const [problem,setProblem] = useState('');
  const [sourceProblem,setSourceProblem] = useState('');
  const [historyProblem,setHistoryProblem] = useState('');
  const [citation,setCitation] = useState<Passage|null>(null);
  const request = useRef<AbortController|null>(null);
  const field = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const account = session?.user.id;
  const hasPending = sources.some(source => source.status === 'pending');

  useEffect(() => {
    if(!auth) return;
    const {data:{subscription}} = auth.auth.onAuthStateChange((_,value) => {
      setSession(value);
      setLoading(false);
    });
    return () => subscription.unsubscribe();
  },[]);

  useEffect(() => {
    setSources([]);
    setHistory([]);
    setResult(null);
    setCurrentId('');
    setQuestion('');
    setProgress([]);
    setStreamed('');
    setBusy(false);
    setIndexing(false);
    setCitation(null);
    setProblem('');
    setSourceProblem('');
    setHistoryProblem('');
    setTitle('');
    setBody('');
    setSearch('');
    return () => request.current?.abort();
  },[account]);

  const api = useCallback(async (path:string,init?:RequestInit) => {
    const token = (await auth?.auth.getSession())?.data.session?.access_token;
    if (!token) throw new Error('Sign in to continue.');
    const response = await fetch(path,{...init,cache:'no-store',headers:{
      'Content-Type':'application/json',Authorization:`Bearer ${token}`,...init?.headers,
    }});
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'The request failed.');
    return response;
  },[]);

  useEffect(() => {
    if(!account) return;
    const controller = new AbortController();
    const refresh = () => api('/api/documents',{signal:controller.signal}).then(r => r.json()).then(value => {
      if(!controller.signal.aborted) setSources(value);
    }).catch(error => {
      if(!controller.signal.aborted) setSourceProblem(message(error));
    });
    void refresh();
    const timer = hasPending ? setInterval(refresh,3000) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  },[account,api,hasPending]);

  useEffect(() => {
    if(!account) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api(`/api/history?q=${encodeURIComponent(search)}`,{signal:controller.signal}).then(r => r.json()).then(data => {
        if(!controller.signal.aborted) { setHistory(data); setHistoryProblem(''); }
      }).catch(error => {
        if(!controller.signal.aborted) setHistoryProblem(message(error));
      });
    },200);
    return () => { clearTimeout(timer); controller.abort(); };
  },[account,api,search,historyRevision]);

  function showCitation(item:Passage) {
    setCitation(item);
    dialog.current?.showModal();
  }

  function reset() {
    request.current?.abort();
    setQuestion('');
    setResult(null);
    setProgress([]);
    setStreamed('');
    setCurrentId('');
    setTab(tabs[0]);
    setProblem('');
    setBusy(false);
    field.current?.focus();
  }

  async function run(value:string) {
    const clean = value.trim();
    if(!clean) return;
    reset();
    const controller = new AbortController();
    request.current = controller;
    setQuestion(clean);
    setBusy(true);
    let completed = false;
    try {
      const response = await api('/api/ask',{method:'POST',body:JSON.stringify({question:clean}),signal:controller.signal});
      await readStream(response,event => {
        if(controller.signal.aborted) return;
        if(event.type === 'data-progress') setProgress(entries => [...entries,event.data]);
        if(event.type === 'text-delta') setStreamed(text => text+event.delta);
        if(event.type === 'data-result') {
          completed = true;
          setResult(event.data.result);
          setCurrentId(event.data.id);
          setHistoryRevision(revision => revision+1);
        }
        if(event.type === 'error') throw new Error(event.errorText);
      });
      if(!completed && !controller.signal.aborted) throw new Error('The stream ended early. Run the question again or check recent sessions.');
    } catch(error) {
      if(!controller.signal.aborted) setProblem(message(error));
    } finally {
      if(!controller.signal.aborted) setBusy(false);
    }
  }

  async function openRun(run:Run) {
    reset();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const response = await api(`/api/history?id=${encodeURIComponent(run.id)}`,{signal:controller.signal});
      const saved:Run = await response.json();
      if(controller.signal.aborted) return;
      setQuestion(saved.question);
      setResult(saved.result || null);
      setCurrentId(saved.id);
    } catch(error) {
      if(!controller.signal.aborted) setProblem(message(error));
    } finally {
      if(!controller.signal.aborted) setBusy(false);
    }
  }

  async function addDocument(event:FormEvent) {
    event.preventDefault();
    setIndexing(true);
    setSourceProblem('');
    try {
      const response = await api('/api/documents',{method:'POST',body:JSON.stringify({title,body})});
      const source:Source = await response.json();
      setSources(items => [source,...items.filter(item => item.id !== source.id)]);
      setTitle('');
      setBody('');
    } catch(error) { setSourceProblem(message(error)); }
    finally { setIndexing(false); }
  }

  async function retry(id:string) {
    setSourceProblem('');
    try {
      await api('/api/documents',{method:'PATCH',body:JSON.stringify({id})});
      setSources(items => items.map(item => item.id === id ? {...item,status:'pending'} : item));
    } catch(error) { setSourceProblem(message(error)); }
  }

  async function signIn(event:FormEvent) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthStatus('');
    try {
      const {error} = await auth!.auth.signInWithOtp({email,options:{
        emailRedirectTo:window.location.origin,shouldCreateUser:false,
      }});
      setAuthStatus(error ? 'Sign-in could not start. Use an invited email address and try again.' : 'Check your email for a sign-in link.');
    } catch { setAuthStatus('Sign-in is temporarily unavailable.'); }
    finally { setAuthBusy(false); }
  }

  function download() {
    if(!result) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));
    link.download = 'nexamind-answer.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),1000);
  }

  return <>
    <header><div className="brand"><span className="logo" aria-hidden>N</span><div><h1>NexaMind</h1><p>Retrieve first. Generate second. Validate always.</p></div></div>
      {session && <div className="header-actions"><button className="soft" onClick={() => void auth?.auth.signOut()}>Sign out</button><button className="primary" onClick={reset}>New session</button></div>}
    </header>
    {(!session || loading) ? <main className="signin"><section className="panel">
      <h2>Knowledge workspace</h2>
      {loading ? <p>Checking your session…</p> : !auth ? <p>The workspace needs configuration before sign-in is available.</p> : <form onSubmit={signIn}>
        <label htmlFor="email">Email address</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)}/>
        <button className="primary" disabled={authBusy}>{authBusy ? 'Sending…' : 'Email a sign-in link'}</button>
        <p role="status">{authStatus}</p>
      </form>}
    </section></main> : <main>
      <aside className="stack">
        <section className="panel"><h2><label htmlFor="search">Recent sessions</label></h2>
          <input id="search" type="search" placeholder="Search questions…" value={search} maxLength={120} onChange={e => setSearch(e.target.value)}/>
          <div id="session-list" className="documents">{history.map(run => <button key={run.id} className="document session-item" aria-current={currentId === run.id} onClick={() => void openRun(run)}>
            <strong>{run.question}</strong><small>{new Date(run.created_at).toLocaleString()}</small>
          </button>)}{!history.length && <p className="session-message">{historyProblem || (search ? 'No matching sessions.' : 'Completed runs appear here.')}</p>}</div>
        </section>
        <section className="panel"><h2>Knowledge base</h2><div className="documents">
          {sources.map(source => <div key={source.id} className="document"><strong>{source.title}</strong>
            <small>{{ready:'Indexed',pending:'Indexing…',failed:'Indexing failed'}[source.status]}</small>
            {source.status === 'failed' && <button className="soft retry" onClick={() => void retry(source.id)}>Retry indexing</button>}
          </div>)}
          {!sources.length && <p className="session-message">Add a document to begin.</p>}
        </div></section>
        <section className="panel"><h2>Add a document</h2>
          <form id="index-form" onSubmit={addDocument}>
            <input type="text" aria-label="Document title" placeholder="Title" required maxLength={150} value={title} onChange={e => setTitle(e.target.value)}/>
            <textarea aria-label="Document text" placeholder="Paste text to index…" required rows={4} maxLength={30_000} value={body} onChange={e => setBody(e.target.value)}/>
            <button className="soft" disabled={indexing}>{indexing ? 'Queuing…' : 'Index document'}</button>
            {sourceProblem && <p role="alert" className="problem">{sourceProblem}</p>}
          </form>
        </section>
      </aside>
      <div className="stack">
        <section className="panel"><h2><label htmlFor="question">Ask NexaMind</label></h2>
          <form onSubmit={event => {event.preventDefault();void run(question);}}>
            <input id="question" ref={field} required maxLength={500} placeholder="Ask about your knowledge base…" value={question} onChange={e => setQuestion(e.target.value)}/>
            <div className="actions"><button className="primary" disabled={busy}>{busy ? 'Running…' : 'Run agents'}</button></div>
          </form>
          {problem && <p role="alert" className="problem">{problem}</p>}
        </section>
        <section className="panel"><h2>Agent pipeline</h2><div className="pipeline">
          {stages.map(([stage,label,description],index) => {
            const reached = progress.some(item => item.stage === stage);
            const active = busy && !result && progress.at(-1)?.stage === stage;
            const done = reached && !active && (Boolean(result) || progress.some(item => stages.findIndex(entry => entry[0] === item.stage) > index));
            return <div className={`stage${active?' active':done?' done':''}`} key={stage}>
              <strong>{label}{(done || active) && <span className="stage-indicator">{done ? ' ✓' : ' …'}</span>}</strong><small>{description}</small>
            </div>;
          })}
        </div>
        <ul className="log" aria-live="polite">{progress.map((entry,index) => <li key={index}>{entry.message}</li>)}
          {result && <li>{result.message}</li>}
        </ul></section>
        <section className="panel" aria-label="Results">
          <div className="tabs" aria-label="Result views">{tabs.map(name => <button key={name} aria-pressed={tab === name} className={tab === name ? 'current-tab' : ''} onClick={() => setTab(name)}>{name}</button>)}</div>
          <div className="output">
            {tab === 'Streamed answer' && (!result ? <p>{busy ? 'The agents are working on your question…' : 'Ask a question to start this session.'}</p>
              : busy && streamed ? <p className="stream">{streamed}</p>
              : busy ? <p>Preparing the verified answer…</p>
              : result.claims.length ? result.claims.map((claim,index) => <p key={index}>{claim.text}{' '}{[...new Set(claim.citations)].map(id => {
                const index = result.findings.findIndex(passage => passage.id === id);
                const passage = result.findings[index];
                return passage && <button className="cite" key={id} aria-label={`Open source ${index+1}, ${passage.title}`} onClick={() => showCitation(passage)}>{index+1}</button>;
              })}</p>) : <p>{result.message}</p>)}
            {tab === 'Findings' && (result?.findings.length ? result.findings.map(item => <div className="finding" key={item.id}>
              <button className="soft" onClick={() => showCitation(item)}>{item.title}</button><p>{item.excerpt}</p>
            </div>) : <p>No cited passages for this session.</p>)}
            {tab === 'Structured JSON' && (result ? <><pre>{JSON.stringify(result,null,2)}</pre><button className="soft" onClick={download}>Download JSON</button></> : <p>The structured result will appear here.</p>)}
          </div>
        </section>
      </div>
    </main>}
    <dialog ref={dialog} onClose={() => setCitation(null)}>
      <form method="dialog"><button aria-label="Close source">×</button></form>
      <h3>{citation?.title}</h3><p>{citation?.excerpt}</p>
    </dialog>
  </>;
}
