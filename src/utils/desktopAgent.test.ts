import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDesktopAgentPlan } from './desktopAgent';

const fence = String.fromCharCode(96).repeat(3);

test('parses a fenced JSON plan with mouse and keyboard actions', () => {
  const source = fence + 'json\n{"done":false,"message":"Open the browser tab","actions":[{"type":"click","x":120,"y":80},{"type":"key","keys":["CTRL","L"]},{"type":"launch_app","app":"notepad"}]}\n' + fence;
  const plan = parseDesktopAgentPlan(source);
  assert.equal(plan.done, false);
  assert.equal(plan.actions.length, 3);
  assert.deepEqual(plan.actions[1], { type: 'key', keys: ['CTRL', 'L'] });
  assert.deepEqual(plan.actions[2], { type: 'launch_app', app: 'notepad' });
});

test('accepts a final plan without actions', () => {
  assert.deepEqual(parseDesktopAgentPlan('{"done":true,"message":"Finished","actions":[]}'), {
    done: true, message: 'Finished', actions: [],
  });
});

test('rejects malformed JSON and unsupported actions', () => {
  assert.throws(() => parseDesktopAgentPlan('not json'), /required JSON/);
  assert.throws(() => parseDesktopAgentPlan('{"done":false,"actions":[{"type":"shell","command":"format c:"}]}'), /Unsupported desktop action/);
  assert.throws(() => parseDesktopAgentPlan('{"done":false,"actions":[{"type":"launch_app","app":"powershell"}]}'), /not in Cairn/);
  assert.throws(() => parseDesktopAgentPlan('{"done":false,"actions":[{"type":"launch_app","app":"notepad"},{"type":"wait","milliseconds":500}]}'), /Launch one approved app at a time/);
});

test('rejects unsafe system shortcuts and too many actions', () => {
  assert.throws(() => parseDesktopAgentPlan('{"done":false,"actions":[{"type":"key","keys":["CTRL","ALT","DELETE"]}]}'), /system shortcuts are blocked/);
  const actions = Array.from({ length: 6 }, () => ({ type: 'wait', milliseconds: 100 }));
  assert.throws(() => parseDesktopAgentPlan(JSON.stringify({ done: false, actions })), /at most five/);
});

test('rejects invalid coordinates and window handles', () => {
  assert.throws(() => parseDesktopAgentPlan('{"done":false,"actions":[{"type":"click","x":"NaN","y":12}]}'), /Invalid x/);
  assert.throws(() => parseDesktopAgentPlan('{"done":false,"actions":[{"type":"focus_window","handle":"not-a-handle"}]}'), /Invalid window handle/);
});
