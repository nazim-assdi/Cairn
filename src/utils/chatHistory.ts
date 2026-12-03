import { ChatMessage, ChatSession } from '../types/workspace';

const DB_NAME = 'cairn_edge_vault_v1';
const DB_VERSION = 2;
const STORE_SESSIONS = 'sessions';

function openChatDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Local chat storage is unavailable in this environment.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('messages')) db.createObjectStore('messages', { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local chat storage.'));
  });
}

export async function loadChatSessions(): Promise<ChatSession[]> {
  const db = await openChatDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_SESSIONS, 'readonly').objectStore(STORE_SESSIONS).getAll();
      request.onsuccess = () => resolve((request.result as ChatSession[]).sort((a,b) => b.updatedAt - a.updatedAt));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function saveChatSession(session: ChatSession): Promise<void> {
  const db = await openChatDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).put(session);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not save chat.'));
      tx.onabort = () => reject(tx.error ?? new Error('Chat save was cancelled.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteChatSession(id: string): Promise<void> {
  const db = await openChatDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not delete chat.'));
    });
  } finally {
    db.close();
  }
}

export function createChatMessage(role: ChatMessage['role'], content: string): ChatMessage {
  return { id: 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), role, content, createdAt: Date.now() };
}
