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


function estimateGemmaPromptTokens(messages) {
  let bytes = 0;
  for (const item of Array.isArray(messages) ? messages : []) {
    if (!item || typeof item !== 'object') continue;
    bytes += Buffer.byteLength(String(item.role || ''), 'utf8');
    bytes += Buffer.byteLength(typeof item.content === 'string' ? item.content : '', 'utf8');
    bytes += 16;
  }
  // Conservative byte-based estimate, with room for Gemma chat-template tokens.
  return Math.ceil(bytes / 2.5) + 48;
}

function compactPromptText(text, maxChars) {
  if (text.length <= maxChars) return text;
  const marker = '\n\n[Middle project context omitted to fit Gemma’s active context window.]\n\n';
  const available = Math.max(0, maxChars - marker.length);
  const headLength = Math.ceil(available * 0.58);
  const tailLength = Math.max(0, available - headLength);
  return text.slice(0, headLength) + marker + (tailLength ? text.slice(-tailLength) : '');
}

function fitGemmaMessagesToContext(input, maxPromptTokens) {
  const source = Array.isArray(input) ? input.slice(-40) : [];
  let systemText = '';
  let conversation = [];

  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role;
    const text = typeof item.content === 'string' ? item.content.trim() : '';
    if (!text) continue;
    if (role === 'system' || role === 'developer') {
      systemText += (systemText ? '\n\n' : '') + text;
    } else if (role === 'user' || role === 'assistant') {
      conversation.push({ role, content: text });
    }
  }

  // Keep recent dialogue only; coding context and the newest request have priority.
  conversation = conversation.slice(-12);
  while (conversation.length && conversation[0].role === 'assistant') conversation.shift();

  const build = () => normalizeGemmaMessages([
    ...(systemText ? [{ role: 'system', content: systemText }] : []),
    ...conversation,
  ]);

  let normalized = build();
  while (estimateGemmaPromptTokens(normalized) > maxPromptTokens && conversation.length > 1) {
    conversation.shift();
    while (conversation.length && conversation[0].role === 'assistant') conversation.shift();
    normalized = build();
  }

  // If a selected folder/repository snapshot is still too large, retain the
  // beginning (instructions and file headers) and end (latest code/request context).
  if (estimateGemmaPromptTokens(normalized) > maxPromptTokens && systemText) {
    const originalSystemText = systemText;
    let maxChars = originalSystemText.length;
    while (estimateGemmaPromptTokens(normalized) > maxPromptTokens && maxChars > 1600) {
      maxChars = Math.max(1600, Math.floor(maxChars * 0.82));
      systemText = compactPromptText(originalSystemText, maxChars);
      normalized = build();
    }
  }

  if (estimateGemmaPromptTokens(normalized) > maxPromptTokens) {
    throw new Error(
      'This request is still larger than Gemma’s available context after automatic history and project-context trimming. Select a smaller folder snapshot or send the task in smaller parts.'
    );
  }
  return normalized;
}

module.exports = {
  normalizeGemmaMessages,
  estimateGemmaPromptTokens,
  fitGemmaMessagesToContext,
};
