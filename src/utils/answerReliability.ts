export type AnswerRiskFlag = 'factual' | 'calculation' | 'code' | 'current' | 'high-impact';

const patterns: Record<AnswerRiskFlag, RegExp[]> = {
  factual: [
    /\b(meaning|define|definition|history|difference|compare|capital|population|distance|origin|etymology|who is|when did|where is|why does)\b/iu,
    /(নামের অর্থ|অর্থ কী|মানে কী|সংজ্ঞা|ইতিহাস|পার্থক্য|উৎপত্তি|কে ছিলেন|কবে হয়েছিল|কোথায় অবস্থিত|কত জন|কত দূর|কুরআন|কোরআন|হাদিস|হাদীস|আয়াত|আয়াত|সূরা|সুরা)/u,
    /\b(namer|name|ortho|mane|keno|kokhon|kothay|koto|ke|kar)\b/iu,
  ],
  calculation: [
    /\d[\d,]*(?:\.\d+)?\s*[+×÷*/%-]\s*\d[\d,]*(?:\.\d+)?/u,
    /[০-৯][০-৯,]*(?:\.[০-৯]+)?\s*[+×÷*/%-]\s*[০-৯][০-৯,]*(?:\.[০-৯]+)?/u,
    /[0-9০-৯][0-9০-৯,]*(?:\.[0-9০-৯]+)?\s*%/u,
    /\b(calculat|math|percentage|percent|profit|loss|interest|ratio|average|convert|unit|formula|solve|equation)\b/iu,
    /(হিসাব|গণিত|শতকরা|শতাংশ|লাভ|ক্ষতি|গড়|গড়|অনুপাত|সূত্র|সমাধান|রূপান্তর)/u,
  ],
  code: [
    /\b(code|coding|program|programming|script|function|class|debug|bug|error|exception|compile|build|npm|node|python|javascript|typescript|react|api|sql|html|css|git|github|command|terminal|regex|json)\b/iu,
    /(?:\x60{3}|\b(const|let|var|import|export|return|async|await)\b)/u,
    /(কোড|প্রোগ্রাম|প্রোগ্রামিং|বাগ|এরর|সমস্যা|ফাংশন|স্ক্রিপ্ট|কম্পাইল|বিল্ড)/u,
  ],
  current: [
    /\b(current|currently|latest|today|now|recent|this week|this month|price|rate|schedule|available|updated)\b/iu,
    /(আজ|এখন|বর্তমান|সর্বশেষ|সাম্প্রতিক|এই সপ্তাহে|এই মাসে|দাম|রেট|সময়সূচি|সময়সূচি)/u,
  ],
  'high-impact': [
    /\b(medical|medicine|medication|health|symptom|diagnosis|treatment|legal|law|court|tax|investment|invest|loan|bank|finance|religion|islam|quran|qur'an|hadith|fiqh|fatwa)\b/iu,
    /(স্বাস্থ্য|রোগ|ওষুধ|ঔষধ|চিকিৎসা|লক্ষণ|রোগনির্ণয়|রোগনির্ণয়|আইন|আদালত|কর|বিনিয়োগ|বিনিয়োগ|ঋণ|ব্যাংক|অর্থনীতি|ইসলাম|কুরআন|কোরআন|হাদিস|ফিকহ|ফতোয়া|ফতোয়া|আল্লাহ|নবী)/u,
  ],
};

export function detectAnswerRisks(query: string, draft = ''): AnswerRiskFlag[] {
  const input = (String(query || '') + '\n' + String(draft || '')).trim();
  if (!input) return [];
  return (Object.keys(patterns) as AnswerRiskFlag[]).filter((flag) =>
    patterns[flag].some((pattern) => pattern.test(input))
  );
}

export function buildAnswerReliabilityInstructions(query: string): string {
  const flags = detectAnswerRisks(query);
  const instructions = [
    'ANSWER RELIABILITY CHECKLIST (apply silently before writing):',
    '1. Answer the exact question. Do not guess what the user meant when wording is materially ambiguous; state the assumption or ask one brief clarification.',
    '2. Separate confirmed facts from estimates, interpretations, opinions, and uncertain recollections. Do not turn a plausible guess into a fact or invent details to fill gaps.',
    '3. Check names, spellings, dates, units, quantities, definitions, and cause/effect claims. Be precise about what you know and what you cannot verify offline.',
    '4. Check that every sentence is relevant and internally consistent. Remove unsupported precision, invented examples presented as real, fake quotations, fake references, and fabricated source checks.',
    '5. If the question includes a false premise or user-provided suggested answer, evaluate it independently and respectfully correct it. Do not agree just to be agreeable.',
    '6. If you notice a previous answer was wrong, acknowledge the specific error and give the correction plainly.',
    '7. Do not claim to have browsed the internet, opened a file, run code, tested an app, checked a database, or consulted a book unless that action actually happened in this conversation.',
    '8. Prefer a short correct answer over a long speculative one. Never make up a confidence percentage. If evidence is insufficient, say what is uncertain and stop there.',
  ];
  if (flags.includes('factual')) {
    instructions.push(
      'FACTUAL QUESTION: Identify the key claim needed to answer. Check whether the wording could refer to multiple people, places, terms, spellings, or time periods. Do not add extra facts unless you are confident they are correct.'
    );
  }
  if (flags.includes('calculation')) {
    instructions.push(
      'NUMERICAL CHECK: Work the calculation step by step internally, keep units attached, and independently recompute the result using a second method where practical. Check decimal places, signs, percentages, rounding, and whether the requested units match the answer. Do not invent a precise result when inputs are missing.'
    );
  }
  if (flags.includes('code')) {
    instructions.push(
      'CODE CHECK: Before returning code, inspect syntax, imports, identifiers, types, control flow, edge cases, error handling, and compatibility with the versions or environment actually provided. Do not invent APIs, package names, files, command output, or test results. Label unexecuted code as untested; do not claim it compiles unless it was run.'
    );
  }
  if (flags.includes('current')) {
    instructions.push(
      'CURRENT INFORMATION: This assistant is running offline. Do not pretend to know live prices, schedules, availability, breaking news, current office-holders, or recent version changes. Clearly say live verification is unavailable and give a date-qualified answer only when the date is grounded in the conversation.'
    );
  }
  if (flags.includes('high-impact')) {
    instructions.push(
      'HIGH-IMPACT TOPIC: Use cautious language and avoid unsupported diagnoses, legal conclusions, religious rulings, or financial promises. Distinguish general information from professional advice. For religious evidence, never invent Quran verses, Hadith wording, grading, scholarly consensus, or rulings.'
    );
  }
  return instructions.join('\n');
}

export function shouldRunAnswerReview(query: string, draft: string): boolean {
  const flags = detectAnswerRisks(query);
  const isHighAccuracyRequest = flags.some((flag) =>
    flag === 'factual' || flag === 'calculation' || flag === 'current' || flag === 'high-impact'
  );
  // Avoid a costly second inference for ordinary chat, code generation, or long answers.
  // The main prompt always includes the accuracy checklist; this pass is reserved for
  // short, higher-risk factual answers on a CPU-only 4B model.
  return isHighAccuracyRequest &&
    !flags.includes('code') &&
    String(draft || '').length > 0 &&
    String(draft || '').length <= 3600;
}

export function getAnswerOutputBudget(query: string, hasAttachedWorkspace = false): number {
  const flags = detectAnswerRisks(query);
  if (flags.includes('code') || hasAttachedWorkspace) return 3072;
  if (flags.includes('high-impact') || flags.includes('calculation')) return 1536;
  return 1536;
}

export function createAnswerReviewMessages(query: string, draft: string) {
  return [
    {
      role: 'system' as const,
      content: [
        'You are Cairn’s final answer accuracy reviewer. You are offline and have no external sources or tools.',
        'Review the draft against the exact user request. Check for factual contradictions, false assumptions, unsupported specifics, incorrect name meanings, fabricated religious/source claims, calculation and unit errors, date confusion, and language mismatch.',
        'Do not invent replacement facts or citations. If a claim cannot be verified from your reliable knowledge, remove it or clearly qualify it. Preserve correct information, useful detail, and the user’s language.',
        'Do not add a disclaimer that you reviewed the answer. Do not reveal private reasoning or a checklist.',
        'Return only the complete corrected answer. If the draft is already sound, return it unchanged.',
      ].join('\n'),
    },
    {
      role: 'user' as const,
      content: 'USER QUESTION:\n' + String(query || '').slice(0, 5000) + '\n\nDRAFT ANSWER TO REVIEW:\n' + String(draft || '').slice(0, 24000),
    },
  ];
}
