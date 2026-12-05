export function extractSuggestedCode(text: string): string | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const blocks = Array.from(text.matchAll(/```[^\r\n`]*\r?\n([\s\S]*?)```/g));
  if (!blocks.length) return null;
  const code = blocks[blocks.length - 1][1];
  return typeof code === 'string' && code.trim() ? code.replace(/^\r?\n/, '').replace(/\r?\n$/, '') : null;
}


export interface SuggestedFileChange {
  path: string;
  content: string;
}

export function extractSuggestedFiles(text: string): SuggestedFileChange[] {
  if (typeof text !== 'string' || !text.trim()) return [];
  const matches = Array.from(text.matchAll(/(?:^|\r?\n)\s*#{1,6}\s*FILE:\s*([^\r\n]+)\r?\n\s*\x60{3}[^\r\n]*\r?\n([\s\S]*?)\x60{3}/gi));
  const files: SuggestedFileChange[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const path = String(match[1] || '').trim().replace(/^\x60|\x60$/g, '');
    const content = String(match[2] || '').replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    if (!path || !content.trim() || seen.has(path)) continue;
    seen.add(path);
    files.push({ path, content });
    if (files.length >= 5) break;
  }
  return files;
}
