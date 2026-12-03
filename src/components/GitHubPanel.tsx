import React, { useEffect, useMemo, useState } from 'react';
import { extractSuggestedCode } from '../utils/agentCode';
import {
  ArrowLeft, ArrowUpRight, Check, ChevronRight, CircleAlert, Cloud, File, Folder,
  GitBranch, Github, LoaderCircle, LockKeyhole, Plug, RefreshCw, Save, ShieldCheck,
  Unplug, Upload, X,
} from 'lucide-react';

type GitHubUser = { login: string; name?: string; avatarUrl?: string };
type GitHubRepo = {
  id: number; fullName: string; name: string; owner: string; private: boolean;
  defaultBranch: string; description?: string; htmlUrl: string;
};
type GitHubEntry = { name: string; path: string; type: 'file' | 'dir'; sha: string; size: number };
type GitHubFile = { path: string; sha: string; content: string; size: number; htmlUrl: string };

interface GitHubPanelProps {
  connected: boolean;
  user: GitHubUser | null;
  onConnected: (user: GitHubUser) => void;
  onDisconnected: () => void;
  onClose: () => void;
  latestAssistantContent: string;
  onUseInChat: (context: { repo: string; branch: string; path: string; content: string }) => void;
}

export const GitHubPanel: React.FC<GitHubPanelProps> = ({
  connected, user, latestAssistantContent, onConnected, onDisconnected, onClose, onUseInChat,
}) => {
  const [token, setToken] = useState('');
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [repoName, setRepoName] = useState('');
  const [branch, setBranch] = useState('');
  const [repoSearch, setRepoSearch] = useState('');
  const [entries, setEntries] = useState<GitHubEntry[]>([]);
  const [folderPath, setFolderPath] = useState('');
  const [selectedPath, setSelectedPath] = useState('');
  const [fileSha, setFileSha] = useState<string | undefined>();
  const [fileContent, setFileContent] = useState('');
  const [commitMessage, setCommitMessage] = useState('Update with Cairn');
  const [newFilePath, setNewFilePath] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedRepo = repos.find((repo) => repo.fullName === repoName) ?? null;
  const suggestedCode = useMemo(() => extractSuggestedCode(latestAssistantContent), [latestAssistantContent]);
  const filteredRepos = useMemo(() => repos.filter((repo) =>
    repo.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase())
  ), [repos, repoSearch]);

  const loadRepos = async () => {
    if (!window.cairnGitHub) throw new Error('GitHub connector is unavailable. Reinstall Cairn.');
    const list = await window.cairnGitHub.listRepos();
    setRepos(list);
    if (!list.length) {
      setRepoName('');
      setBranch('');
      setEntries([]);
      setError('No repositories are accessible to this token. Check token repository selection and Metadata: Read permission, then refresh.');
      return;
    }
    if (!list.some((item) => item.fullName === repoName)) {
      setRepoName(list[0].fullName);
      setBranch(list[0].defaultBranch);
    }
  };

  useEffect(() => {
    if (connected) {
      setBusy(true);
      setBusyLabel('Loading repositories…');
      loadRepos().catch((err) => setError(err instanceof Error ? err.message : 'Could not load repositories.'))
        .finally(() => { setBusy(false); setBusyLabel(''); });
    }
  }, [connected]);

  const loadDirectory = async (path: string, targetRepo = selectedRepo, targetBranch = branch) => {
    if (!targetRepo || !window.cairnGitHub) return;
    setBusy(true); setBusyLabel('Loading files…'); setError('');
    try {
      const data = await window.cairnGitHub.listFiles(targetRepo.owner, targetRepo.name, path, targetBranch);
      setEntries(data);
      setFolderPath(path);
      setSelectedPath('');
      setFileSha(undefined);
      setFileContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load repository files.');
    } finally {
      setBusy(false); setBusyLabel('');
    }
  };

  useEffect(() => {
    if (selectedRepo && branch) void loadDirectory('', selectedRepo, branch);
  }, [repoName, branch]);

  const handleConnect = async () => {
    const value = token.trim();
    if (!value) { setError('Paste a GitHub Fine-grained Personal Access Token first.'); return; }
    if (!window.cairnGitHub) { setError('GitHub connector is unavailable. Reinstall Cairn.'); return; }
    setBusy(true); setBusyLabel('Verifying secure GitHub connection…'); setError(''); setNotice('');
    try {
      const result = await window.cairnGitHub.connect(value);
      setToken('');
      setRepos([]);
      setRepoName('');
      setBranch('');
      setEntries([]);
      setSelectedPath('');
      setFileContent('');
      onConnected(result.user);
      setNotice('GitHub connected. Loading accessible repositories…');
    } catch (err) {
      // Keep the entered token so the user can correct permissions and retry.
      setError(err instanceof Error ? err.message : 'GitHub connection failed.');
    } finally {
      setBusy(false); setBusyLabel('');
    }
  };

  const handleDisconnect = async () => {
    if (!window.cairnGitHub) return;
    setBusy(true); setBusyLabel('Disconnecting…'); setError('');
    try {
      await window.cairnGitHub.disconnect();
      setRepos([]); setRepoName(''); setEntries([]); setSelectedPath('');
      setFileContent(''); setFileSha(undefined); setBranch('');
      onDisconnected();
      setNotice('GitHub token removed from this PC.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect GitHub.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const handleOpenFile = async (entry: GitHubEntry) => {
    if (entry.type === 'dir') { await loadDirectory(entry.path); return; }
    if (!selectedRepo || !window.cairnGitHub) return;
    setBusy(true); setBusyLabel('Opening ' + entry.name + '…'); setError('');
    try {
      const file = await window.cairnGitHub.readFile(selectedRepo.owner, selectedRepo.name, entry.path, branch);
      setSelectedPath(file.path);
      setFileSha(file.sha);
      setFileContent(file.content);
      setNewFilePath('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this file.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const handleCreateFile = () => {
    const path = newFilePath.trim().replace(/^\/+/, '');
    if (!path || path.endsWith('/')) { setError('Enter a valid file path, for example src/index.ts.'); return; }
    setSelectedPath(path);
    setFileSha(undefined);
    setFileContent('');
    setNewFilePath('');
    setCommitMessage('Add ' + path);
    setError('');
  };

  const handleSaveFile = async () => {
    if (!selectedRepo || !selectedPath || !window.cairnGitHub) return;
    if (!commitMessage.trim()) { setError('Write a commit message before saving.'); return; }
    setBusy(true); setBusyLabel('Committing to GitHub…'); setError(''); setNotice('');
    try {
      const result = await window.cairnGitHub.saveFile({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        path: selectedPath,
        branch,
        message: commitMessage.trim(),
        content: fileContent,
        ...(fileSha ? { sha: fileSha } : {}),
      });
      setFileSha(result.sha);
      setNotice(result.message);
      const refreshed = await window.cairnGitHub.listFiles(selectedRepo.owner, selectedRepo.name, folderPath, branch);
      setEntries(refreshed);
      setSelectedPath(selectedPath);
      setFileSha(result.sha);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub commit failed.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const handleUseInChat = () => {
    if (!selectedRepo || !selectedPath) return;
    onUseInChat({ repo: selectedRepo.fullName, branch, path: selectedPath, content: fileContent });
    onClose();
  };

  const handleApplyLatestCode = () => {
    if (!suggestedCode) { setError('The latest Cairn answer has no fenced code block to apply.'); return; }
    setFileContent(suggestedCode);
    setNotice('AI code copied into the editor. Review it, then click Commit to GitHub.');
    setError('');
  };

  const crumbs = folderPath ? folderPath.split('/').filter(Boolean) : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/35" role="dialog" aria-modal="true" aria-label="GitHub integration">
      <button type="button" aria-label="Close GitHub panel" className="absolute inset-0 cursor-default" onClick={onClose} />
      <section className="relative flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-slate-950 text-white dark:bg-white dark:text-slate-950"><Github className="h-5 w-5"/></div>
            <div><h2 className="text-sm font-semibold text-slate-900 dark:text-white">GitHub</h2><p className="text-xs text-slate-500">Connect repositories · edit files · commit changes</p></div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close"><X className="h-4 w-4"/></button>
        </header>

        {error && <div role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/><span>{error}</span></div>}
        {notice && <div className="mx-5 mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"><Check className="mt-0.5 h-4 w-4 shrink-0"/><span>{notice}</span></div>}

        {!connected ? (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-md space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900">
                <ShieldCheck className="mb-3 h-7 w-7 text-emerald-600"/>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">Secure GitHub connection</h3>
                <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">Use a Fine-grained Personal Access Token. Cairn encrypts it using Windows secure storage. The token is never placed in chat, localStorage, or repository files.</p>
              </div>
              <div className="space-y-2">
                <label htmlFor="github-token" className="text-xs font-semibold text-slate-700 dark:text-slate-200">Personal Access Token</label>
                <input id="github-token" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void handleConnect(); }} placeholder="github_pat_…" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"/>
                <p className="text-[11px] leading-5 text-slate-500">Grant repository access with Contents: Read and write and Metadata: Read-only. Choose only the repositories Cairn should access.</p>
              </div>
              <button type="button" onClick={() => void handleConnect()} disabled={busy || !token.trim()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"><Plug className="h-4 w-4"/>{busy ? busyLabel || 'Connecting…' : 'Connect GitHub'}</button>
              <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 text-xs font-medium text-blue-700 hover:underline dark:text-blue-300">Create a Fine-grained token <ArrowUpRight className="h-3 w-3"/></a>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2"><div className="h-2 w-2 rounded-full bg-emerald-500"/><span className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user?.login || 'Connected'}</span><span className="text-xs text-slate-500">· encrypted token</span></div>
              <button type="button" onClick={() => void handleDisconnect()} disabled={busy} className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-red-600"><Unplug className="h-3.5 w-3.5"/>Disconnect</button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)]">
              <aside className="flex min-h-0 flex-col border-b border-slate-200 md:border-b-0 md:border-r dark:border-slate-800">
                <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
                  <label htmlFor="github-repo" className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Repository</label>
                  <input id="github-repo" value={repoSearch} onChange={(e) => setRepoSearch(e.target.value)} placeholder="Filter repositories…" className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-900"/>
                  <select value={repoName} onChange={(e) => { const next = repos.find((item) => item.fullName === e.target.value); setRepoName(e.target.value); setBranch(next?.defaultBranch || ''); }} className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900">
                    {filteredRepos.map((repo) => <option key={repo.id} value={repo.fullName}>{repo.fullName}{repo.private ? ' · private' : ''}</option>)}
                    {!filteredRepos.length && <option value="">No repositories found</option>}
                  </select>
                  <button type="button" onClick={() => void loadRepos().catch((err) => setError(err.message))} className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"><RefreshCw className="h-3 w-3"/>Refresh list</button>
                </div>
                <div className="flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><span>Files</span><span>{selectedRepo?.defaultBranch || ''}</span></div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                  <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                    <button type="button" onClick={() => void loadDirectory('')} className="hover:text-slate-900 dark:hover:text-white">root</button>
                    {crumbs.map((crumb, index) => <React.Fragment key={index}><ChevronRight className="h-3 w-3"/><button type="button" onClick={() => void loadDirectory(crumbs.slice(0,index+1).join('/'))} className="hover:text-slate-900 dark:hover:text-white">{crumb}</button></React.Fragment>)}
                  </div>
                  {entries.map((entry) => <button key={entry.path} type="button" onClick={() => void handleOpenFile(entry)} className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-900 ${selectedPath === entry.path ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200' : 'text-slate-700 dark:text-slate-300'}`}>
                    {entry.type === 'dir' ? <Folder className="h-3.5 w-3.5 text-amber-500"/> : <File className="h-3.5 w-3.5 text-slate-400"/>}
                    <span className="truncate">{entry.name}</span>
                    {entry.type === 'dir' && <ChevronRight className="ml-auto h-3 w-3 shrink-0"/>}
                  </button>)}
                  {!entries.length && !busy && <p className="px-2 py-3 text-xs text-slate-400">This folder is empty.</p>}
                </div>
                <div className="space-y-2 border-t border-slate-200 p-3 dark:border-slate-800">
                  <label htmlFor="github-new-file" className="text-[11px] font-semibold text-slate-500">Create a file</label>
                  <div className="flex gap-1"><input id="github-new-file" value={newFilePath} onChange={(e) => setNewFilePath(e.target.value)} placeholder="src/new-file.ts" className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"/><button type="button" onClick={handleCreateFile} className="rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-slate-950">New</button></div>
                </div>
              </aside>

              <div className="flex min-h-0 flex-col">
                {selectedPath ? (
                  <>
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                      <div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{selectedPath}</p><p className="text-[10px] text-slate-500">Branch: {branch}</p></div>
                      <a href={`https://github.com/${selectedRepo?.fullName}/blob/${branch}/${selectedPath}`} target="_blank" rel="noreferrer" className="shrink-0 text-slate-500 hover:text-blue-600"><ArrowUpRight className="h-4 w-4"/></a>
                    </div>
                    <div className="min-h-0 flex-1 p-3">
                      <textarea aria-label="GitHub file editor" value={fileContent} onChange={(e) => setFileContent(e.target.value)} spellCheck={false} className="h-full min-h-[260px] w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 text-slate-900 outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"/>
                    </div>
                    <div className="space-y-2 border-t border-slate-200 p-3 dark:border-slate-800">
                      <input value={commitMessage} onChange={(e) => setCommitMessage(e.target.value)} aria-label="Commit message" placeholder="Commit message" className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-900"/>
                      <div className="flex gap-2">
                        <button type="button" onClick={handleUseInChat} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"><Cloud className="h-3.5 w-3.5"/>Use in chat</button>
                        <button type="button" onClick={handleApplyLatestCode} disabled={!suggestedCode} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 disabled:opacity-40 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200"><Check className="h-3.5 w-3.5"/>Apply AI code</button>
                        <button type="button" onClick={() => void handleSaveFile()} disabled={busy || !commitMessage.trim()} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-white dark:text-slate-950"><Save className="h-3.5 w-3.5"/>{busy ? busyLabel || 'Saving…' : 'Commit to GitHub'}</button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                    <GitBranch className="h-9 w-9 text-slate-300"/>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Choose a repository file</p>
                    <p className="max-w-xs text-xs leading-5 text-slate-500">Open a file to edit and commit it, or load it into Cairn chat as coding context.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {busy && <div className="absolute bottom-0 left-0 right-0 flex items-center gap-2 border-t border-slate-200 bg-white/95 px-5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/95 dark:text-slate-300"><LoaderCircle className="h-3.5 w-3.5 animate-spin"/>{busyLabel || 'Working…'}</div>}
      </section>
    </div>
  );
};
