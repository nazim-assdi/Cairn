import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Github, MessageSquarePlus, Moon, Search, Sun, Trash2 } from 'lucide-react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { GitHubPanel } from './components/GitHubPanel';
import { ComputerPanel } from './components/ComputerPanel';
import { ChatMessage, ChatSession, GEMMA_MODEL_ID, NeuralModelStatus } from './types/workspace';
import { LocalLlmBridge } from './utils/localLlmClient';
import { createChatMessage, deleteChatSession, loadChatSessions, saveChatSession } from './utils/chatHistory';

type GitHubUser = { login: string; name?: string; avatarUrl?: string };
type GitHubContext = { repo: string; branch: string; path: string; content: string };

const THEME_KEY = 'cairn_chat_theme_v1';
const BASE_SYSTEM_PROMPT = [
  'You are Cairn, a capable offline chat and coding assistant powered by Gemma 3 4B Instruct.',
  'Understand and respond in the same language as the user. Support Bengali, English, and other languages you know.',
  'Your only tasks are conversation, software engineering, programming, debugging, explaining code, reviewing code, and helping work with GitHub repositories.',
  'When asked to change a selected local or GitHub file, provide a complete replacement for that file in one fenced code block using the correct language. Avoid partial snippets when the user needs an apply-ready file.',
  'Use the Computer workspace context and GitHub repository context when supplied. Clearly state which file the code is intended for, and never claim a change was saved or committed until the user approves it.',
  'When writing code, provide complete, runnable code where practical. Use correct syntax, sensible error handling, and explain important decisions briefly.',
  'Never invent files, test results, GitHub actions, or changes that were not actually performed. Be explicit when code has not been run.',
  'Do not offer or generate images, audio, video, media briefings, or unrelated document/media features.',
].join('\n');

function makeSession(title: string, messages: ChatMessage[]): ChatSession {
  const now = Date.now();
  return {
    id: 'session-' + now + '-' + Math.random().toString(36).slice(2, 7),
    title: title.trim().slice(0, 64) || 'New chat',
    createdAt: now,
    updatedAt: now,
    messages,
  };
}

export default function App() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [neuralStatus, setNeuralStatus] = useState<NeuralModelStatus>('idle');
  const [neuralProgress, setNeuralProgress] = useState(0);
  const [neuralStatusMessage, setNeuralStatusMessage] = useState('Starting Gemma 3 4B…');
  const [runtimeLabel, setRuntimeLabel] = useState('Gemma 3 4B Instruct · Q4_K_M CPU');
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light');
  const [search, setSearch] = useState('');
  const [githubPanelOpen, setGithubPanelOpen] = useState(false);
  const [computerPanelOpen, setComputerPanelOpen] = useState(false);
  const [computerContext, setComputerContext] = useState<{ path: string; content: string } | null>(null);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [githubConnected, setGithubConnected] = useState(false);
  const [githubContext, setGithubContext] = useState<GitHubContext | null>(null);
  const bridgeRef = useRef<LocalLlmBridge | null>(null);
  const sessionsRef = useRef<ChatSession[]>([]);
  const activeIdRef = useRef<string | null>(null);

  const activeSession = useMemo(() => sessions.find((item) => item.id === activeSessionId) ?? null, [sessions, activeSessionId]);
  const messages = activeSession?.messages ?? [];
  const latestAssistantContent = [...messages].reverse().find((message) => message.role === 'assistant')?.content ?? '';
  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...sessions]
      .filter((session) => !q || session.title.toLowerCase().includes(q) || session.messages.some((message) => message.content.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [sessions, search]);

  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { activeIdRef.current = activeSessionId; }, [activeSessionId]);

  useEffect(() => {
    let live = true;
    loadChatSessions().then((loaded) => {
      if (!live) return;
      setSessions(loaded);
      sessionsRef.current = loaded;
      if (loaded[0]) {
        setActiveSessionId(loaded[0].id);
        activeIdRef.current = loaded[0].id;
      }
      setHydrated(true);
    }).catch((err) => {
      if (live) {
        setError(err instanceof Error ? err.message : 'Could not load chat history.');
        setHydrated(true);
      }
    });

    window.cairnGitHub?.getStatus().then((status) => {
      if (!live) return;
      setGithubConnected(status.connected);
      setGithubUser(status.user ?? null);
    }).catch(() => undefined);

    return () => { live = false; };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    let disposed = false;
    let loading = false;
    let ready = false;
    const bridge = new LocalLlmBridge((event) => {
      if (disposed) return;
      setNeuralStatus(event.status);
      setNeuralProgress(event.progress);
      if (event.message) setNeuralStatusMessage(event.message);
      if (event.runtimeLabel) setRuntimeLabel(event.runtimeLabel);
      if (event.status === 'loading') loading = true;
      if (event.status === 'ready') {
        loading = false;
        ready = true;
        setError('');
        setNeuralStatusMessage((event.runtimeLabel || 'Gemma 3 4B') + ' ready · offline CPU');
      }
      if (event.status === 'error') {
        loading = false;
        ready = false;
        setError(event.message || 'Gemma 3 4B could not start.');
      }
    });
    bridgeRef.current = bridge;
    const loadModel = () => {
      if (disposed || loading || ready) return;
      loading = true;
      setNeuralStatus('loading');
      setNeuralProgress(1);
      setNeuralStatusMessage('Loading Gemma 3 4B Instruct Q4_K_M on CPU…');
      bridge.loadModel(GEMMA_MODEL_ID);
    };
    loadModel();
    const retryOnline = () => { if (!ready && !loading) loadModel(); };
    window.addEventListener('online', retryOnline);
    return () => {
      disposed = true;
      window.removeEventListener('online', retryOnline);
      bridge.dispose();
      bridgeRef.current = null;
    };
  }, []);

  const persistSession = async (session: ChatSession) => {
    const next = [session, ...sessionsRef.current.filter((item) => item.id !== session.id)]
      .sort((a, b) => b.updatedAt - a.updatedAt);
    sessionsRef.current = next;
    setSessions(next);
    await saveChatSession(session);
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    activeIdRef.current = null;
    setStreamingText(null);
    setError('');
  };

  const handleSelectSession = (id: string) => {
    setActiveSessionId(id);
    activeIdRef.current = id;
    setStreamingText(null);
  };

  const handleDeleteSession = async (id: string) => {
    await deleteChatSession(id);
    const next = sessionsRef.current.filter((item) => item.id !== id);
    sessionsRef.current = next;
    setSessions(next);
    if (activeIdRef.current === id) {
      const nextId = next[0]?.id ?? null;
      setActiveSessionId(nextId);
      activeIdRef.current = nextId;
    }
  };

  const handleSendQuery = async (query: string) => {
    const prompt = query.trim();
    if (!prompt || isGenerating || neuralStatus !== 'ready' || !bridgeRef.current) return;
    setError('');
    const userMessage = createChatMessage('user', prompt);
    const existing = activeIdRef.current ? sessionsRef.current.find((item) => item.id === activeIdRef.current) : undefined;
    const previous = existing?.messages ?? [];
    const currentSession = existing
      ? { ...existing, updatedAt: Date.now(), messages: [...previous, userMessage] }
      : makeSession(prompt, [userMessage]);
    activeIdRef.current = currentSession.id;
    setActiveSessionId(currentSession.id);
    await persistSession(currentSession);

    const systemParts = [BASE_SYSTEM_PROMPT];
    if (computerContext) {
      const clipped = computerContext.content.length > 22000
        ? computerContext.content.slice(0, 22000) + '\n\n[Computer file context truncated at 22,000 characters.]'
        : computerContext.content;
      systemParts.push(
        'CURRENT LOCAL COMPUTER WORKSPACE FILE (read from the folder explicitly selected by the user; never claim to have edited it unless the user approves and saves a change):',
        'File: ' + computerContext.path,
        'File content:',
        clipped
      );
    }

    if (githubContext) {
      const clipped = githubContext.content.length > 22000
        ? githubContext.content.slice(0, 22000) + '\n\n[File context truncated at 22,000 characters.]'
        : githubContext.content;
      systemParts.push(
        'CURRENT GITHUB CODING CONTEXT (read from the connected repository; do not claim to have changed it unless the user explicitly commits through the GitHub panel):',
        'Repository: ' + githubContext.repo,
        'Branch: ' + githubContext.branch,
        'File: ' + githubContext.path,
        'File content:',
        clipped
      );
    }

    const history = [...previous, userMessage].slice(-12).map((message) => ({
      role: message.role,
      content: message.content,
    }));
    const requestMessages = [
      { role: 'system' as const, content: systemParts.join('\n\n') },
      ...history,
    ];

    setIsGenerating(true);
    setStreamingText('');
    try {
      const answer = await bridgeRef.current.generate(
        requestMessages,
        (partial) => setStreamingText(partial),
        { maxNewTokens: 384, temperature: 0.2 }
      );
      const assistantMessage = createChatMessage('assistant', answer || 'No response was generated.');
      const latest = sessionsRef.current.find((item) => item.id === currentSession.id) ?? currentSession;
      await persistSession({ ...latest, updatedAt: Date.now(), messages: [...latest.messages, assistantMessage] });
      setStreamingText(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemma could not generate a response.';
      setError(message);
      const latest = sessionsRef.current.find((item) => item.id === currentSession.id) ?? currentSession;
      await persistSession({ ...latest, updatedAt: Date.now(), messages: [...latest.messages, createChatMessage('assistant', 'Generation error: ' + message)] });
      setStreamingText(null);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRetryModel = () => {
    setError('');
    bridgeRef.current?.loadModel(GEMMA_MODEL_ID);
  };

  const handleStopGeneration = () => bridgeRef.current?.interrupt();

  const handleConnected = (user: GitHubUser) => {
    setGithubUser(user);
    setGithubConnected(true);
  };
  const handleDisconnected = () => {
    setGithubUser(null);
    setGithubConnected(false);
    setGithubContext(null);
  };
  const githubContextLabel = githubContext ? githubContext.repo + ' · ' + githubContext.path : '';

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950 max-sm:w-16">
        <div className="flex h-16 items-center gap-2 border-b border-slate-200 px-4 dark:border-slate-800 max-sm:justify-center max-sm:px-2">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-950 text-white dark:bg-white dark:text-slate-950"><Code2 className="h-5 w-5"/></div>
          <div className="min-w-0 max-sm:hidden"><p className="text-sm font-bold tracking-tight">Cairn</p><p className="text-[10px] text-slate-500">Chat + Code</p></div>
        </div>
        <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <button type="button" onClick={handleNewChat} className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-xs font-semibold text-white hover:bg-slate-700 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"><MessageSquarePlus className="h-4 w-4"/><span className="max-sm:hidden">New chat</span></button>
          <button type="button" onClick={() => setGithubPanelOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-900"><Github className="h-4 w-4"/><span className="max-sm:hidden">{githubConnected ? (githubUser?.login || 'GitHub connected') : 'Connect GitHub'}</span></button>
        </div>
        <div className="flex items-center gap-2 px-3 pb-2 pt-3 max-sm:hidden"><Search className="h-3.5 w-3.5 text-slate-400"/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search chats" className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"/></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2 max-sm:hidden">
          <p className="px-2 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Recent chats</p>
          {filteredSessions.map((session) => <div key={session.id} className={'group flex items-center gap-1 rounded-lg ' + (session.id === activeSessionId ? 'bg-slate-100 dark:bg-slate-900' : 'hover:bg-slate-50 dark:hover:bg-slate-900/70')}>
            <button type="button" onClick={() => handleSelectSession(session.id)} className="min-w-0 flex-1 truncate px-2.5 py-2.5 text-left text-xs text-slate-700 dark:text-slate-300">{session.title}</button>
            <button type="button" onClick={() => void handleDeleteSession(session.id)} aria-label="Delete chat" className="mr-1 rounded p-1.5 text-slate-400 opacity-0 hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 dark:hover:bg-red-950/40"><Trash2 className="h-3 w-3"/></button>
          </div>)}
          {!filteredSessions.length && <p className="px-2 py-3 text-xs text-slate-400">No chat history yet.</p>}
        </div>
        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="mb-2 flex items-center gap-2 px-1 max-sm:justify-center">
            <span className={'h-2 w-2 rounded-full ' + (neuralStatus === 'ready' ? 'bg-emerald-500' : neuralStatus === 'error' ? 'bg-red-500' : 'bg-amber-500')}/>
            <span className="truncate text-[10px] text-slate-500 max-sm:hidden">{neuralStatus === 'ready' ? 'Gemma ready · offline' : neuralStatus === 'loading' ? 'Loading Gemma…' : neuralStatus === 'error' ? 'Model error' : 'Starting…'}</span>
          </div>
          <button type="button" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme" className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900">{theme === 'dark' ? <Sun className="h-4 w-4"/> : <Moon className="h-4 w-4"/>}<span className="max-sm:hidden">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span></button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {error && <div role="alert" className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"><span>{error}</span><button type="button" onClick={() => setError('')} className="font-semibold">Dismiss</button></div>}
        {!hydrated ? <div className="grid flex-1 place-items-center text-xs text-slate-500">Loading local chat history…</div> : (
          <ChatWorkspace
            messages={messages}
            isGenerating={isGenerating}
            streamingText={streamingText}
            neuralStatus={neuralStatus}
            neuralProgress={neuralProgress}
            neuralStatusMessage={neuralStatusMessage}
            activeRuntimeLabel={runtimeLabel}
            githubConnected={githubConnected}
            githubContextLabel={githubContextLabel}
            computerContextLabel={computerContext?.path || ''}
            onSendQuery={handleSendQuery}
            onStopGeneration={handleStopGeneration}
            onRetryModel={handleRetryModel}
            onOpenGitHub={() => setGithubPanelOpen(true)}
            onOpenComputer={() => setComputerPanelOpen(true)}
          />
        )}
      </div>

      {computerPanelOpen && <ComputerPanel
        latestAssistantContent={latestAssistantContent}
        onUseInChat={(context) => setComputerContext(context)}
        onClose={() => setComputerPanelOpen(false)}
      />}
      {githubPanelOpen && <GitHubPanel
        connected={githubConnected}
        user={githubUser}
        latestAssistantContent={latestAssistantContent}
        onConnected={handleConnected}
        onDisconnected={handleDisconnected}
        onClose={() => setGithubPanelOpen(false)}
        onUseInChat={(context) => setGithubContext(context)}
      />}
    </div>
  );
}
