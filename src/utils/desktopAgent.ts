export type DesktopAction =
  | { type: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle' }
  | { type: 'double_click'; x: number; y: number }
  | { type: 'move'; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; amount: number }
  | { type: 'drag'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'type'; text: string }
  | { type: 'key'; keys: string[] }
  | { type: 'focus_window'; handle: string }
  | { type: 'launch_app'; app: 'notepad' | 'calculator' | 'paint' | 'explorer' | 'edge' | 'chrome' | 'firefox' }
  | { type: 'wait'; milliseconds: number };

export interface DesktopAgentPlan {
  done: boolean;
  message: string;
  actions: DesktopAction[];
}

function asInteger(value: unknown, label: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || Math.abs(number) > 20000) {
    throw new Error('Invalid ' + label + ' in desktop action.');
  }
  return number;
}

export function parseDesktopAgentPlan(raw: string): DesktopAgentPlan {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Cairn returned an empty desktop plan.');
  const fence = String.fromCharCode(96).repeat(3);
  const cleaned = raw.trim()
    .replace(new RegExp('^' + fence + '(?:json)?\\s*', 'i'), '')
    .replace(new RegExp('\\s*' + fence + '$'), '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Cairn did not return the required JSON desktop plan.');
  let value: unknown;
  try { value = JSON.parse(cleaned.slice(start, end + 1)); }
  catch { throw new Error('Cairn returned invalid JSON for the desktop plan.'); }
  if (!value || typeof value !== 'object') throw new Error('Desktop plan must be a JSON object.');
  const record = value as Record<string, unknown>;
  if (typeof record.done !== 'boolean') throw new Error('Desktop plan is missing the done flag.');
  const message = typeof record.message === 'string' ? record.message.slice(0, 1200) : '';
  if (!Array.isArray(record.actions) || record.actions.length > 5) {
    throw new Error('A desktop plan must contain at most five actions.');
  }

  const actions = record.actions.map((rawAction): DesktopAction => {
    if (!rawAction || typeof rawAction !== 'object') throw new Error('Invalid desktop action entry.');
    const action = rawAction as Record<string, unknown>;
    const type = String(action.type || '');
    switch (type) {
      case 'click': {
        const button = action.button === undefined ? 'left' : String(action.button);
        if (!['left', 'right', 'middle'].includes(button)) throw new Error('Unsupported mouse button.');
        return { type, x: asInteger(action.x, 'x'), y: asInteger(action.y, 'y'), button: button as 'left' | 'right' | 'middle' };
      }
      case 'double_click':
      case 'move':
        return { type, x: asInteger(action.x, 'x'), y: asInteger(action.y, 'y') };
      case 'scroll': {
        const amount = asInteger(action.amount, 'scroll amount');
        if (amount === 0 || Math.abs(amount) > 10) throw new Error('Scroll amount must be from -10 to 10.');
        return { type, x: asInteger(action.x, 'x'), y: asInteger(action.y, 'y'), amount };
      }
      case 'drag':
        return { type, x1: asInteger(action.x1, 'start x'), y1: asInteger(action.y1, 'start y'), x2: asInteger(action.x2, 'end x'), y2: asInteger(action.y2, 'end y') };
      case 'type': {
        const text = typeof action.text === 'string' ? action.text : '';
        if (!text || text.length > 2000) throw new Error('Typing action must contain 1 to 2,000 characters.');
        return { type, text };
      }
      case 'key': {
        const keys = Array.isArray(action.keys) ? action.keys.map((key) => String(key).toUpperCase()) : [];
        if (keys.length < 1 || keys.length > 3) throw new Error('Keyboard shortcut must contain 1 to 3 keys.');
        const allowed = /^(CTRL|CONTROL|SHIFT|ALT|ENTER|RETURN|ESC|ESCAPE|TAB|SPACE|BACKSPACE|DELETE|DEL|HOME|END|PAGEUP|PAGEDOWN|UP|DOWN|LEFT|RIGHT|INSERT|F([1-9]|1[0-2])|[A-Z0-9])$/;
        if (keys.some((key) => !allowed.test(key))) throw new Error('Keyboard shortcut contains an unsupported key.');
        if ((keys.includes('CTRL') || keys.includes('CONTROL')) && keys.includes('ALT')) throw new Error('Ctrl+Alt system shortcuts are blocked.');
        if (keys.includes('ALT') && keys.includes('F4')) throw new Error('Alt+F4 is blocked.');
        if ((keys.includes('CTRL') || keys.includes('CONTROL')) && keys.includes('SHIFT') && keys.includes('ESC')) throw new Error('Task Manager shortcut is blocked.');
        return { type, keys };
      }
      case 'launch_app': {
        const app = String(action.app || '').toLowerCase();
        const allowedApps = ['notepad', 'calculator', 'paint', 'explorer', 'edge', 'chrome', 'firefox'];
        if (!allowedApps.includes(app)) throw new Error('This app is not in Cairn’s launch allowlist.');
        return { type, app: app as 'notepad' | 'calculator' | 'paint' | 'explorer' | 'edge' | 'chrome' | 'firefox' };
      }
      case 'focus_window': {
        const handle = String(action.handle || '');
        if (!/^\d+$/.test(handle)) throw new Error('Invalid window handle.');
        return { type, handle };
      }
      case 'wait': {
        const milliseconds = asInteger(action.milliseconds, 'wait');
        if (milliseconds < 100 || milliseconds > 3000) throw new Error('Wait must be from 100 to 3,000 milliseconds.');
        return { type, milliseconds };
      }
      default:
        throw new Error('Unsupported desktop action: ' + type);
    }
  });

  if (actions.some((action) => action.type === 'launch_app') && actions.length > 1) {
    throw new Error('Launch one approved app at a time, then inspect the desktop before the next action.');
  }
  if (!record.done && actions.length === 0) {
    throw new Error('The desktop plan must have an action unless done is true.');
  }
  return { done: record.done, message, actions };
}
