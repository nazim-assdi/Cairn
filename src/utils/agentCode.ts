export function extractSuggestedCode(text: string): string | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const blocks = Array.from(text.matchAll(/```[^\r\n`]*\r?\n([\s\S]*?)```/g));
  if (!blocks.length) return null;
  const code = blocks[blocks.length - 1][1];
  return typeof code === 'string' && code.trim() ? code.replace(/^\r?\n/, '').replace(/\r?\n$/, '') : null;
}
