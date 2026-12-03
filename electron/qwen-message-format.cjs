function normalizeQwenMessages(input) {
  const source = Array.isArray(input) ? input : [];
  const systemParts = [];
  const normalized = [];

  for (const item of source.slice(-30)) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role;
    const text = typeof item.content === 'string' ? item.content.trim() : '';
    if (!text) continue;

    if (role === 'system' || role === 'developer') {
      systemParts.push(text);
      continue;
    }
    if (role !== 'user' && role !== 'assistant') continue;

    const previous = normalized[normalized.length - 1];
    if (previous && previous.role === role) {
      previous.content += '\n\n' + text;
    } else {
      normalized.push({ role, content: text });
    }
  }

  const systemPrompt = systemParts.join('\n\n');
  if (systemPrompt) normalized.unshift({ role: 'system', content: systemPrompt });
  if (normalized.length && normalized[0].role === 'assistant') {
    normalized.unshift({
      role: 'user',
      content: 'Continue the conversation using the context that follows.',
    });
  } else if (normalized.length === 1 && normalized[0].role === 'system') {
    normalized.push({ role: 'user', content: 'Please respond to the next user message.' });
  }
  return normalized;
}

module.exports = { normalizeQwenMessages };
