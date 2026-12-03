export {};

declare global {
  interface Window {
    cairnLlm?: {
      load(): Promise<void>;
      generate(payload: {
        requestId: string;
        messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
        maxNewTokens: number;
        temperature: number;
      }): Promise<string>;
      interrupt(): void;
      onEvent(listener: (event: {
        type: 'status' | 'progress' | 'ready' | 'error' | 'token';
        progress?: number;
        message?: string;
        error?: string;
        runtimeLabel?: string;
        requestId?: string;
        text?: string;
      }) => void): () => void;
    };
    cairnComputer?: {
      getStatus(): Promise<{ selected: boolean; path: string | null }>;
      chooseWorkspace(): Promise<{ selected: boolean; path: string | null }>;
      listFiles(path?: string): Promise<Array<{ name: string; path: string; type: 'file' | 'dir'; size: number }>>;
      readFile(path: string): Promise<{ path: string; content: string; size: number }>;
      writeFile(input: { path: string; content: string }): Promise<{ saved: boolean; cancelled?: boolean; path?: string; size?: number }>;
      runCommand(command: string): Promise<{ cancelled: boolean; code: number | null; output: string; timedOut?: boolean; signal?: string }>;
      openWorkspace(): Promise<{ opened: boolean }>;
    };
    cairnGitHub?: {
      getStatus(): Promise<{ connected: boolean; user?: { login: string; name?: string; avatarUrl?: string } }>;
      connect(token: string): Promise<{ connected: true; user: { login: string; name?: string; avatarUrl?: string } }>;
      disconnect(): Promise<void>;
      listRepos(): Promise<Array<{ id: number; fullName: string; name: string; owner: string; private: boolean; defaultBranch: string; description?: string; htmlUrl: string }>>;
      listFiles(owner: string, repo: string, path: string, branch: string): Promise<Array<{ name: string; path: string; type: 'file' | 'dir'; sha: string; size: number }>>;
      readFile(owner: string, repo: string, path: string, branch: string): Promise<{ path: string; sha: string; content: string; size: number; htmlUrl: string }>;
      saveFile(input: { owner: string; repo: string; path: string; branch: string; message: string; content: string; sha?: string }): Promise<{ sha: string; htmlUrl: string; message: string }>;
    };
  }
}
