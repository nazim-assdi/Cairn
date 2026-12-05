import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight, Check, ChevronRight, Code2, File, Folder, FolderOpen,
  LoaderCircle, Play, RefreshCw, Save, Terminal, X, FolderCog, Monitor, Camera, Send,
} from 'lucide-react';
import { extractSuggestedCode, extractSuggestedFiles } from '../utils/agentCode';
import { resolveWorkspaceEntryPath } from '../utils/workspacePath';

type WorkspaceEntry = { name: string; path: string; type: 'file' | 'dir'; size: number };

interface ComputerPanelProps {
  open: boolean;
  latestAssistantContent: string;
  onUseInChat: (context: { path: string; content: string; kind: 'file' | 'folder' }) => void;
  onClose: () => void;
  onRunDesktopTask: (task: string) => void;
  onStopDesktopTask: () => void;
  agentBusy: boolean;
}

export const ComputerPanel: React.FC<ComputerPanelProps> = ({
  open, latestAssistantContent, onUseInChat, onClose, onRunDesktopTask, onStopDesktopTask, agentBusy,
}) => {
  const [workspacePath, setWorkspacePath] = useState('');
  const [folder, setFolder] = useState('');
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [command, setCommand] = useState('git status --short');
  const [terminalOutput, setTerminalOutput] = useState('');
  const [terminalCode, setTerminalCode] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [desktopTask, setDesktopTask] = useState('');
  const [desktopImage, setDesktopImage] = useState('');
  const [desktopInfo, setDesktopInfo] = useState<Awaited<ReturnType<NonNullable<Window['cairnDesktop']>['inspect']>> | null>(null);
  const [desktopBusy, setDesktopBusy] = useState(false);
  const [desktopError, setDesktopError] = useState('');
  const [newFolderPath, setNewFolderPath] = useState('');

  const breadcrumbs = useMemo(() => folder.split('/').filter(Boolean), [folder]);
  const suggestedCode = useMemo(() => extractSuggestedCode(latestAssistantContent), [latestAssistantContent]);
  const suggestedFiles = useMemo(() => extractSuggestedFiles(latestAssistantContent), [latestAssistantContent]);

  const loadDirectory = async (relativePath = '') => {
    if (!window.cairnComputer) throw new Error('Computer bridge is unavailable. Reinstall Cairn.');
    const list = await window.cairnComputer.listFiles(relativePath);
    setEntries(list);
    setFolder(relativePath);
    setSelectedPath('');
    setFileContent('');
  };

  useEffect(() => {
    let live = true;
    window.cairnComputer?.getStatus().then(async (status) => {
      if (!live) return;
      setWorkspacePath(status.path || '');
      if (status.selected) {
        const list = await window.cairnComputer?.listFiles('');
        if (live) setEntries(list || []);
      }
    }).catch((err) => { if (live) setError(err instanceof Error ? err.message : 'Could not load workspace.'); });
    return () => { live = false; };
  }, []);

  const createFolder = async () => {
    let relativePath = '';
    try {
      relativePath = resolveWorkspaceEntryPath(folder, newFolderPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a safe relative folder path.');
      return;
    }
    if (!window.cairnComputer) return;
    setBusy(true); setBusyLabel('Waiting for folder approval…'); setError(''); setNotice('');
    try {
      const result = await window.cairnComputer.createDirectory(relativePath);
      if (result.created) {
        setNewFolderPath('');
        await loadDirectory(folder);
        setNotice('Created folder ' + relativePath);
      } else {
        setNotice('Folder creation cancelled.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const useFolderInChat = async () => {
    if (!workspacePath || !window.cairnComputer) return;
    setBusy(true); setBusyLabel('Collecting safe project context…'); setError('');
    try {
      const context = await window.cairnComputer.readProjectContext(folder);
      onUseInChat({ path: context.root, content: context.content, kind: 'folder' });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the selected folder.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const chooseWorkspace = async () => {
    if (!window.cairnComputer) return;
    setBusy(true); setBusyLabel('Choose workspace folder…'); setError(''); setNotice('');
    try {
      const result = await window.cairnComputer.chooseWorkspace();
      setWorkspacePath(result.path || '');
      if (result.selected) await loadDirectory('');
      setNotice(result.selected ? 'Workspace is ready. File writes and terminal commands require approval.' : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not select workspace.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const openEntry = async (entry: WorkspaceEntry) => {
    if (!window.cairnComputer) return;
    setBusy(true); setBusyLabel(entry.type === 'dir' ? 'Opening folder…' : 'Reading file…'); setError('');
    try {
      if (entry.type === 'dir') {
        await loadDirectory(entry.path);
      } else {
        const file = await window.cairnComputer.readFile(entry.path);
        setSelectedPath(file.path);
        setFileContent(file.content);
        setNotice('Loaded ' + file.path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this item.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const createFile = () => {
    let relativePath = '';
    try {
      relativePath = resolveWorkspaceEntryPath(folder, newFilePath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a safe relative file path.');
      return;
    }
    if (relativePath.endsWith('/')) {
      setError('Enter a file name, not a folder path.');
      return;
    }
    setSelectedPath(relativePath);
    setFileContent('');
    setNewFilePath('');
    setNotice('New file ready. Add content, then click Save and approve the write.');
    setError('');
  };

  const applyLatestCode = () => {
    if (!suggestedCode) {
      setError('The latest Cairn answer has no fenced code block to apply.');
      return;
    }
    setFileContent(suggestedCode);
    setNotice('AI code copied into the editor. Review it, then select Save to computer.');
    setError('');
  };

  const applySuggestedFiles = async () => {
    if (!workspacePath || !window.cairnComputer || !suggestedFiles.length) return;
    setBusy(true);
    setBusyLabel('Applying AI file changes — approve each file…');
    setError('');
    setNotice('');
    let saved = 0;
    try {
      for (const file of suggestedFiles) {
        const relativePath = resolveWorkspaceEntryPath('', file.path);
        const result = await window.cairnComputer.writeFile({
          path: relativePath,
          content: file.content,
        });
        if (!result.saved) {
          setNotice('Stopped after saving ' + saved + ' of ' + suggestedFiles.length + ' files. The remaining changes were not applied.');
          break;
        }
        saved += 1;
      }
      const refreshed = await window.cairnComputer.listFiles(folder);
      setEntries(refreshed);
      if (saved === suggestedFiles.length) {
        setNotice('Saved all ' + saved + ' AI file change(s). Review the project before running it.');
      } else if (saved > 0) {
        setNotice('Saved ' + saved + ' of ' + suggestedFiles.length + ' AI file change(s).');
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Could not apply the AI file changes.';
      setError(saved ? 'Saved ' + saved + ' file(s), then stopped: ' + detail : detail);
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const saveFile = async () => {
    if (!selectedPath || !window.cairnComputer) return;
    setBusy(true); setBusyLabel('Waiting for file approval…'); setError(''); setNotice('');
    try {
      const result = await window.cairnComputer.writeFile({ path: selectedPath, content: fileContent });
      if (result.saved) {
        setNotice('Saved ' + selectedPath);
        const parentFolder = selectedPath.includes('/') ? selectedPath.slice(0, selectedPath.lastIndexOf('/')) : '';
        if (parentFolder === folder) {
          const refreshed = await window.cairnComputer.listFiles(folder);
          setEntries(refreshed);
        }
      }
      else setNotice('File save cancelled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save file.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const runCommand = async () => {
    if (!command.trim() || !window.cairnComputer) return;
    setBusy(true); setBusyLabel('Waiting for command approval…'); setError(''); setNotice('');
    setTerminalOutput('');
    try {
      const result = await window.cairnComputer.runCommand(command);
      setTerminalOutput(result.output);
      setTerminalCode(result.code);
      if (result.cancelled) setNotice('Command cancelled.');
      else if (result.timedOut) setNotice('Command stopped at the 2-minute limit.');
      else setNotice('Command finished with exit code ' + result.code + '.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Command failed.');
    } finally { setBusy(false); setBusyLabel(''); }
  };

  const openWorkspace = async () => {
    try { await window.cairnComputer?.openWorkspace(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not open the folder.'); }
  };

  const useInChat = () => {
    if (selectedPath) {
      onUseInChat({ path: selectedPath, content: fileContent, kind: 'file' });
      onClose();
    }
  };

  const refreshDesktop = async () => {
    if (!window.cairnDesktop) { setDesktopError('Windows desktop control is unavailable. The folder workspace can still be used.'); return; }
    setDesktopBusy(true); setDesktopError('');
    try {
      const [infoResult, screenshotResult] = await Promise.allSettled([
        window.cairnDesktop.inspect(),
        window.cairnDesktop.screenshot(),
      ]);
      if (infoResult.status === 'fulfilled') setDesktopInfo(infoResult.value);
      if (screenshotResult.status === 'fulfilled') setDesktopImage(screenshotResult.value.imageBase64);
      if (infoResult.status === 'rejected' && screenshotResult.status === 'rejected') {
        throw infoResult.reason;
      }
      if (infoResult.status === 'rejected') {
        setDesktopError(infoResult.reason instanceof Error ? infoResult.reason.message : 'Could not inspect desktop controls.');
      } else if (screenshotResult.status === 'rejected') {
        setNotice('Windows controls inspected, but screenshot capture was unavailable.');
      } else {
        setNotice('Desktop inspected. Cairn can use the accessible controls and window titles shown here.');
      }
    } catch (err) {
      setDesktopError(err instanceof Error ? err.message : 'Could not inspect the Windows desktop.');
    } finally { setDesktopBusy(false); }
  };

  const focusWindow = async (handle: string) => {
    if (!window.cairnDesktop) return;
    try {
      await window.cairnDesktop.performActions([{ type: 'focus_window', handle }]);
      const info = await window.cairnDesktop.inspect();
      setDesktopInfo(info);
    } catch (err) {
      setDesktopError(err instanceof Error ? err.message : 'Could not focus this window.');
    }
  };

  const submitDesktopTask = () => {
    const task = desktopTask.trim();
    if (!task || agentBusy) return;
    onRunDesktopTask(task);
    setDesktopTask('');
  };

  const closePanel = () => {
    if (agentBusy) onStopDesktopTask();
    onClose();
  };

  return (
    <div className={open ? "fixed inset-0 z-50 flex justify-end bg-slate-950/40" : "hidden"} role="dialog" aria-modal="true" aria-hidden={!open} aria-label="Computer workspace">
      <button type="button" aria-label="Close computer panel" className="absolute inset-0 cursor-default" onClick={closePanel}/>
      <section className="relative flex h-full w-full max-w-4xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-slate-950 text-white dark:bg-white dark:text-slate-950"><FolderCog className="h-5 w-5"/></div>
            <div><h2 className="text-sm font-semibold text-slate-900 dark:text-white">Computer workspace</h2><p className="text-xs text-slate-500">Browse files · review AI code · run approved commands</p></div>
          </div>
          <button type="button" onClick={closePanel} aria-label="Close" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-4 w-4"/></button>
        </header>

        {error && <div role="alert" className="mx-5 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</div>}
        {notice && <div className="mx-5 mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</div>}

        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2"><Monitor className="h-4 w-4 text-slate-600 dark:text-slate-300"/><div><p className="text-xs font-semibold text-slate-900 dark:text-white">Windows Desktop Agent</p><p className="text-[10px] text-slate-500">Mouse · keyboard · windows · screen inspection</p></div></div>
            <button type="button" onClick={() => void refreshDesktop()} disabled={desktopBusy || agentBusy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">{desktopBusy ? <LoaderCircle className="h-3 w-3 animate-spin"/> : <Camera className="h-3 w-3"/>}Inspect screen</button>
          </div>
          {desktopError && <p role="alert" className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Desktop Agent unavailable: {desktopError} Folder browsing, file editing and approved terminal commands remain available below.</p>}
          {desktopImage && <div className="mt-3 overflow-hidden rounded-lg border border-slate-300 bg-slate-950 dark:border-slate-700"><img src={'data:image/jpeg;base64,' + desktopImage} alt="Current Windows desktop screenshot" className="max-h-52 w-full object-contain"/></div>}
          {desktopInfo?.foregroundWindow && <p className="mt-2 truncate text-[11px] text-slate-600 dark:text-slate-300">Active window: <span className="font-semibold">{desktopInfo.foregroundWindow.title}</span> · {desktopInfo.screen.width} × {desktopInfo.screen.height}</p>}
          {desktopInfo?.windows?.length ? <div className="mt-2 flex max-h-16 flex-wrap gap-1 overflow-y-auto">{desktopInfo.windows.slice(0,8).map((win) => <button key={win.handle} type="button" onClick={() => void focusWindow(win.handle)} title={'Focus ' + win.title + ' (requires approval)'} className={'max-w-[220px] truncate rounded border px-2 py-1 text-[10px] ' + (win.handle === desktopInfo.foregroundHandle ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200' : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300')}>{win.title}</button>)}</div> : null}
          <form onSubmit={(event) => { event.preventDefault(); submitDesktopTask(); }} className="mt-3 flex gap-2">
            <textarea value={desktopTask} onChange={(event) => setDesktopTask(event.target.value)} rows={2} disabled={agentBusy} placeholder="Tell Cairn what to do on your PC… e.g. Open Notepad and write a short note" className="min-h-12 min-w-0 flex-1 resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs leading-5 text-slate-900 outline-none focus:border-slate-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"/>
            <button type="submit" disabled={!desktopTask.trim() || agentBusy} className="inline-flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-slate-950">{agentBusy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <Send className="h-4 w-4"/>}{agentBusy ? 'Working' : 'Run task'}</button>
            {agentBusy && <button type="button" onClick={onStopDesktopTask} className="shrink-0 rounded-lg border border-red-300 px-3 py-2 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40">Stop</button>}
          </form>
          <p className="mt-1.5 text-[10px] leading-4 text-slate-500">Cairn reads Windows accessibility labels, plans actions, and asks your approval before every action batch. It will not type into password fields.</p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <button type="button" onClick={() => void chooseWorkspace()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white dark:bg-white dark:text-slate-950"><FolderOpen className="h-3.5 w-3.5"/>Choose folder</button>
            <button type="button" onClick={() => void useFolderInChat()} disabled={busy || !workspacePath} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 disabled:opacity-40 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200"><Code2 className="h-3.5 w-3.5"/>Attach current folder</button>
            {suggestedFiles.length > 0 && <button type="button" onClick={() => void applySuggestedFiles()} disabled={busy || !workspacePath} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 disabled:opacity-40 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"><Save className="h-3.5 w-3.5"/>Apply AI files ({suggestedFiles.length})</button>}
            <button type="button" onClick={() => void openWorkspace()} disabled={!workspacePath} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"><ArrowUpRight className="h-3.5 w-3.5"/>Open in Explorer</button>
            <span className="min-w-0 flex-1 truncate text-[11px] text-slate-500" title={workspacePath}>{workspacePath || 'No folder selected'}</span>
          </div>

          {workspacePath ? (
            <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[230px_minmax(0,1fr)]">
              <aside className="flex min-h-0 flex-col border-b border-slate-200 md:border-b-0 md:border-r dark:border-slate-800">
                <div className="flex items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><span>Workspace files</span><button type="button" onClick={() => void loadDirectory(folder).catch((err) => setError(err.message))} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"><RefreshCw className="h-3.5 w-3.5"/></button></div>
                <div className="flex flex-wrap items-center gap-1 px-3 pb-2 text-[11px] text-slate-500">
                  <button type="button" onClick={() => void loadDirectory('')} className="hover:text-slate-900 dark:hover:text-white">root</button>
                  {breadcrumbs.map((crumb, index) => <React.Fragment key={index}><ChevronRight className="h-3 w-3"/><button type="button" onClick={() => void loadDirectory(breadcrumbs.slice(0,index+1).join('/'))} className="hover:text-slate-900 dark:hover:text-white">{crumb}</button></React.Fragment>)}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                  {entries.map((entry) => <button type="button" key={entry.path} onClick={() => void openEntry(entry)} className={'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-900 ' + (selectedPath === entry.path ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200' : 'text-slate-700 dark:text-slate-300')}>
                    {entry.type === 'dir' ? <Folder className="h-3.5 w-3.5 text-amber-500"/> : <File className="h-3.5 w-3.5 text-slate-400"/>}
                    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    {entry.type === 'dir' && <ChevronRight className="h-3 w-3"/>}
                  </button>)}
                  {!entries.length && !busy && <p className="px-2 py-3 text-xs text-slate-400">This folder is empty.</p>}
                </div>
                <div className="space-y-2 border-t border-slate-200 p-2 dark:border-slate-800">
                  <div className="flex gap-1"><input value={newFilePath} onChange={(event) => setNewFilePath(event.target.value)} placeholder={folder ? 'New file in ' + folder + '…' : 'New file path…'} className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] outline-none dark:border-slate-700 dark:bg-slate-900"/><button type="button" onClick={createFile} className="rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-slate-950">New file</button></div>
                  <div className="flex gap-1"><input value={newFolderPath} onChange={(event) => setNewFolderPath(event.target.value)} placeholder={folder ? 'New folder in ' + folder + '…' : 'New folder path…'} className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] outline-none dark:border-slate-700 dark:bg-slate-900"/><button type="button" onClick={() => void createFolder()} disabled={busy || !newFolderPath.trim()} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200">Folder</button></div>
                </div>
              </aside>

              <div className="flex min-h-0 flex-col">
                {selectedPath ? (
                  <>
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                      <div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{selectedPath}</p><p className="text-[10px] text-slate-500">Text file · max 1 MB</p></div>
                      <div className="flex shrink-0 gap-2">
                        <button type="button" onClick={useInChat} className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:text-slate-200">Ask AI to edit</button>
                        <button type="button" onClick={applyLatestCode} disabled={!suggestedCode} className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 disabled:opacity-40 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">Apply AI code</button>
                        <button type="button" onClick={() => void saveFile()} disabled={busy} className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-slate-950"><Save className="h-3 w-3"/>Save</button>
                      </div>
                    </div>
                    <div className="min-h-0 flex-1 p-3">
                      <textarea value={fileContent} onChange={(event) => setFileContent(event.target.value)} spellCheck={false} className="h-full min-h-[220px] w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 text-slate-900 outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"/>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
                    <Code2 className="mb-3 h-9 w-9 text-slate-300"/>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Choose a file to work on</p>
                    <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">Open a file, choose Ask AI to edit, request a change in chat, then return here, select Apply AI code, review it and Save with approval. Attach current folder to share a read-only snapshot.</p>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center"><div><FolderOpen className="mx-auto mb-3 h-10 w-10 text-slate-300"/><p className="text-sm font-semibold text-slate-900 dark:text-white">Select a workspace folder</p><p className="mt-1 text-xs text-slate-500">Cairn can only access the folder you choose here.</p></div></div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200"><Terminal className="h-3.5 w-3.5"/>Workspace terminal</div>
          <form onSubmit={(event) => { event.preventDefault(); void runCommand(); }} className="flex gap-2">
            <input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="git status --short" disabled={!workspacePath || busy} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"/>
            <button type="submit" disabled={!workspacePath || busy || !command.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-slate-950">{busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin"/> : <Play className="h-3.5 w-3.5"/>}Run</button>
          </form>
          <p className="mt-1 text-[10px] text-slate-500">Each command needs Windows approval · one command at a time · 2-minute limit · git, npm, node, Python</p>
          {terminalOutput && <pre className="mt-2 max-h-32 overflow-auto rounded-lg bg-slate-950 p-3 text-[11px] leading-5 text-slate-200">{'$ ' + command + '\n' + terminalOutput + '\n' + (terminalCode === null ? '' : 'exit code: ' + terminalCode)}</pre>}
          {busy && <p className="mt-2 flex items-center gap-2 text-[11px] text-slate-500"><LoaderCircle className="h-3 w-3 animate-spin"/>{busyLabel}</p>}
        </div>
      </section>
    </div>
  );
};
