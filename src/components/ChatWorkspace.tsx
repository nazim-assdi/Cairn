import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp, Check, Code2, Copy, Github, LoaderCircle, RefreshCw, Square, Terminal, Monitor,
} from 'lucide-react';
import { ChatMessage, NeuralModelStatus } from '../types/workspace';
import { MarkdownMessage } from './MarkdownMessage';

interface ChatWorkspaceProps {
  messages: ChatMessage[];
  isGenerating: boolean;
  streamingText: string | null;
  neuralStatus: NeuralModelStatus;
  neuralProgress: number;
  neuralStatusMessage: string;
  activeRuntimeLabel: string;
  githubConnected: boolean;
  githubContextLabel: string;
  computerContextLabel: string;
  onSendQuery: (query: string) => void;
  onStopGeneration: () => void;
  onRetryModel: () => void;
  onOpenGitHub: () => void;
  onOpenComputer: () => void;
}

const STARTERS = [
  'Write a Python script to organize files by extension.',
  'Build a responsive React login form with validation.',
  'Explain this JavaScript error and show a corrected example.',
  'Create a REST API in Node.js with input validation.',
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  messages, isGenerating, streamingText, neuralStatus, neuralProgress,
  neuralStatusMessage, activeRuntimeLabel, githubConnected, githubContextLabel, computerContextLabel,
  onSendQuery, onStopGeneration, onRetryModel, onOpenGitHub, onOpenComputer,
}) => {
  const [input, setInput] = useState('');
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamingText, isGenerating]);

  const submit = () => {
    const prompt = input.trim();
    if (!prompt || isGenerating || neuralStatus !== 'ready') return;
    setInput('');
    onSendQuery(prompt);
    requestAnimationFrame(() => {
      if (inputRef.current) inputRef.current.style.height = 'auto';
    });
  };

  const copyConversation = async () => {
    try {
      await navigator.clipboard.writeText(messages.map((m) => (m.role === 'user' ? 'You' : 'Cairn') + ':\n' + m.content).join('\n\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard can be blocked by system policy.
    }
  };

  return (
    <main className="flex min-h-0 flex-1 flex-col bg-slate-50 dark:bg-slate-950">
      <header className="flex min-h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-950 text-white dark:bg-white dark:text-slate-950"><Code2 className="h-4 w-4"/></div>
          <div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900 dark:text-white">Chat & Coding</p><p className="truncate text-[11px] text-slate-500">{activeRuntimeLabel}</p></div>
        </div>
        <div className="flex items-center gap-2">
          {messages.length > 0 && <button type="button" onClick={() => void copyConversation()} className="hidden items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-900 sm:inline-flex">{copied ? <Check className="h-3.5 w-3.5"/> : <Copy className="h-3.5 w-3.5"/>}{copied ? 'Copied' : 'Copy chat'}</button>}
          <button type="button" onClick={onOpenComputer} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"><Monitor className="h-3.5 w-3.5"/>Computer</button>
          <button type="button" onClick={onOpenGitHub} className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${githubConnected ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'}`}><Github className="h-3.5 w-3.5"/>{githubConnected ? 'GitHub connected' : 'Connect GitHub'}</button>
        </div>
      </header>

      <section className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-7">
        {neuralStatus !== 'ready' && (
          <div className="mx-auto mb-5 max-w-3xl rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              {neuralStatus === 'loading' ? <LoaderCircle className="h-4 w-4 animate-spin text-blue-600"/> : <Terminal className="h-4 w-4 text-slate-500"/>}
              {neuralStatus === 'loading' ? 'Loading Qwen2.5 Coder 1.5B' : neuralStatus === 'error' ? 'Local model needs attention' : 'Starting offline AI'}
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">{neuralStatusMessage || 'Qwen2.5 Coder 1.5B Q4_K_M will run locally on your CPU.'}</p>
            {neuralStatus === 'loading' && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: neuralProgress + '%' }}/></div>}
            {neuralStatus === 'error' && <button type="button" onClick={onRetryModel} className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white dark:bg-white dark:text-slate-950"><RefreshCw className="h-3.5 w-3.5"/>Retry model</button>}
          </div>
        )}

        {githubContextLabel && (
          <div className="mx-auto mb-5 flex max-w-3xl items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
            <Github className="h-3.5 w-3.5 shrink-0"/><span className="min-w-0 truncate">Coding context: {githubContextLabel}</span><span className="ml-auto shrink-0">Attached</span>
          </div>
        )}

        {computerContextLabel && (
          <div className="mx-auto mb-5 flex max-w-3xl items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
            <Monitor className="h-3.5 w-3.5 shrink-0"/><span className="min-w-0 truncate">Computer file context: {computerContextLabel}</span><span className="ml-auto shrink-0">Attached</span>
          </div>
        )}

        {messages.length === 0 && streamingText === null ? (
          <div className="mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center py-12 text-center">
            <div className="mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-slate-950 text-white shadow-lg dark:bg-white dark:text-slate-950"><Code2 className="h-8 w-8"/></div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">What are we building today?</h1>
            <p className="mt-2 max-w-lg text-sm leading-6 text-slate-500 dark:text-slate-400">Chat naturally, write code, debug errors, plan changes, and work with GitHub repositories. Everything runs locally with Qwen2.5 Coder 1.5B.</p>
            <div className="mt-7 grid w-full max-w-2xl gap-2 sm:grid-cols-2">
              {STARTERS.map((prompt) => <button key={prompt} type="button" onClick={() => setInput(prompt)} className="rounded-xl border border-slate-200 bg-white p-3 text-left text-xs leading-5 text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-600">{prompt}</button>)}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.map((message) => (
              <article key={message.id} className={`flex gap-3 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}>
                <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${message.role === 'assistant' ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950' : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200'}`}>{message.role === 'assistant' ? <Code2 className="h-4 w-4"/> : 'You'}</div>
                <div className={`min-w-0 max-w-[88%] rounded-2xl px-4 py-3 ${message.role === 'user' ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100'}`}>
                  {message.role === 'assistant' ? <MarkdownMessage content={message.content}/> : <p className="whitespace-pre-wrap text-sm leading-6">{message.content}</p>}
                </div>
              </article>
            ))}
            {streamingText !== null && (
              <article className="flex gap-3">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-950 text-white dark:bg-white dark:text-slate-950"><Code2 className="h-4 w-4"/></div>
                <div className="min-w-0 max-w-[88%] rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400" role="status" aria-live="polite"><LoaderCircle className="h-3.5 w-3.5 animate-spin text-blue-600"/><span>Thinking…</span></div>
                  {streamingText ? <MarkdownMessage content={streamingText}/> : <p className="text-xs text-slate-400 dark:text-slate-500">Cairn is preparing your response.</p>}
                </div>
              </article>
            )}
          </div>
        )}
        <div ref={bottomRef}/>
      </section>

      <footer className="border-t border-slate-200 bg-white px-4 py-4 dark:border-slate-800 dark:bg-slate-950 sm:px-7">
        <div className="mx-auto max-w-3xl">
          <form onSubmit={(event) => { event.preventDefault(); submit(); }} className="flex items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-slate-500 dark:border-slate-700 dark:bg-slate-900">
            <textarea ref={inputRef} rows={1} value={input} disabled={neuralStatus !== 'ready' || isGenerating} onChange={(event) => { setInput(event.target.value); event.target.style.height = 'auto'; event.target.style.height = Math.min(event.target.scrollHeight, 180) + 'px'; }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); } }} placeholder={neuralStatus === 'ready' ? 'Message Cairn… Ask a question or write code' : 'Chat is available when Qwen finishes loading…'} className="max-h-44 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-50 dark:text-white"/>
            {isGenerating ? <button type="button" onClick={onStopGeneration} aria-label="Stop generation" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-600 text-white hover:bg-red-700"><Square className="h-4 w-4"/></button> : <button type="submit" disabled={!input.trim() || neuralStatus !== 'ready'} aria-label="Send message" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-950 text-white hover:bg-slate-700 disabled:opacity-40 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"><ArrowUp className="h-5 w-5"/></button>}
          </form>
          <p className="mt-2 text-center text-[10px] text-slate-400">Qwen2.5 Coder 1.5B · Offline CPU inference · Shift + Enter for a new line</p>
        </div>
      </footer>
    </main>
  );
};
