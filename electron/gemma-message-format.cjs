function normalizeGemmaMessages(input) {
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
  if (normalized.length && normalized[0].role === 'user') {
    if (systemPrompt) {
      normalized[0].content = systemPrompt + '\n\nUSER MESSAGE AND CONVERSATION:\n' + normalized[0].content;
    }
  } else if (normalized.length && normalized[0].role === 'assistant') {
    normalized.unshift({
      role: 'user',
      content: (systemPrompt ? systemPrompt + '\n\n' : '') + 'Continue the conversation using the context that follows.',
    });
  } else if (systemPrompt) {
    normalized.push({ role: 'user', content: systemPrompt + '\n\nPlease respond to the next user message.' });
  }

  return normalized;
}

module.exports = { normalizeGemmaMessages };
