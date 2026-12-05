import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnswerReliabilityInstructions,
  createAnswerReviewMessages,
  detectAnswerRisks,
  getAnswerOutputBudget,
  shouldRunAnswerReview,
} from './answerReliability';

test('detects Banglish name-meaning questions for factual review', () => {
  const flags = detectAnswerRisks('Faizan namer ortho ki?');
  assert.ok(flags.includes('factual'));
  assert.equal(shouldRunAnswerReview('Faizan namer ortho ki?', 'Faizan means happiness.'), true);
});

test('detects Bengali religious and high-impact topics', () => {
  const flags = detectAnswerRisks('এই নামের কুরআন বা হাদিসে প্রমাণ আছে কি?');
  assert.ok(flags.includes('factual'));
  assert.ok(flags.includes('high-impact'));
});

test('detects numerical calculations', () => {
  const flags = detectAnswerRisks('১৫০০ টাকার ১২% কত?');
  assert.ok(flags.includes('calculation'));
});

test('detects code tasks but keeps long code out of the rewrite pass', () => {
  const flags = detectAnswerRisks('Fix this TypeScript error and test the function.');
  assert.ok(flags.includes('code'));
  assert.equal(shouldRunAnswerReview('Fix this TypeScript error', 'x'.repeat(7000)), false);
});

test('flags current information that cannot be verified offline', () => {
  const flags = detectAnswerRisks('What is the latest price today?');
  assert.ok(flags.includes('current'));
  assert.equal(shouldRunAnswerReview('What is the latest price today?', 'It costs 100.'), true);
});

test('does not second-review simple greetings', () => {
  assert.equal(shouldRunAnswerReview('Hello!', 'Hello! How can I help?'), false);
});

test('reliability prompt includes the relevant calculation checks', () => {
  const instructions = buildAnswerReliabilityInstructions('এই হিসাবটা করে দাও: ২৫০ এর ১০%');
  assert.match(instructions, /NUMERICAL CHECK/);
  assert.match(instructions, /independently recompute/i);
});

test('review request contains both the original question and draft', () => {
  const messages = createAnswerReviewMessages('Question?', 'Draft answer');
  assert.equal(messages.length, 2);
  assert.match(messages[1].content, /Question\?/);
  assert.match(messages[1].content, /Draft answer/);
});


test('allocates more output when a project workspace is attached', () => {
  assert.equal(getAnswerOutputBudget('Add a feature to this project.', true), 3072);
  assert.equal(getAnswerOutputBudget('What does this word mean?'), 1536);
  assert.equal(getAnswerOutputBudget('Write a TypeScript function.'), 3072);
});
