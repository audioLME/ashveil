// Keybinds by PHYSICAL key position (KeyboardEvent.code), like League does.
// On AZERTY the ability row is automatically A Z E R, on QWERTZ Q W E R, etc.
// Labels shown in the UI come from the real keyboard layout.

export const ACTIONS = [
  ['Q', 'Ability 1', 'abilities'], ['W', 'Ability 2', 'abilities'], ['E', 'Ability 3', 'abilities'], ['R', 'Ultimate', 'abilities'],
  ['D', 'Flash', 'abilities'], ['F', 'Ember Flask', 'abilities'],
  ['amove', 'Attack-move', 'combat'], ['stop', 'Stop', 'combat'], ['recall', 'Recall', 'combat'],
  ['item1', 'Item 1', 'items'], ['item2', 'Item 2', 'items'], ['item3', 'Item 3', 'items'], ['item4', 'Item 4', 'items'], ['item5', 'Item 5', 'items'], ['item6', 'Item 6', 'items'],
  ['inv', 'Inventory', 'interface'], ['char', 'Character', 'interface'], ['party', 'Party', 'interface'], ['help', 'Help', 'interface'], ['chat', 'Chat', 'interface'],
];
export const DEFAULT_BINDS = {
  Q: 'KeyQ', W: 'KeyW', E: 'KeyE', R: 'KeyR', D: 'KeyD', F: 'KeyF',
  amove: 'KeyA', stop: 'KeyS', recall: 'KeyB',
  item1: 'Digit1', item2: 'Digit2', item3: 'Digit3', item4: 'Digit4', item5: 'Digit5', item6: 'Digit6',
  inv: 'KeyI', char: 'KeyC', party: 'KeyP', help: 'KeyH', chat: 'Enter',
};

// Fallback label tables when the Keyboard Layout API isn't available (Firefox/Safari).
const AZERTY = { KeyQ: 'A', KeyA: 'Q', KeyW: 'Z', KeyZ: 'W', KeyM: ',', Semicolon: 'M', Comma: ';', Period: ':', Slash: '!' };
const QWERTZ = { KeyY: 'Z', KeyZ: 'Y' };

let layoutMap = null;
let fallback = {};
export let layoutName = 'QWERTY';

export async function initKeyboardLayout() {
  try {
    if (navigator.keyboard && navigator.keyboard.getLayoutMap) {
      layoutMap = await navigator.keyboard.getLayoutMap();
      const q = layoutMap.get('KeyQ'), y = layoutMap.get('KeyY');
      layoutName = q === 'a' ? 'AZERTY' : y === 'z' ? 'QWERTZ' : 'QWERTY';
      return layoutName;
    }
  } catch { /* ignore */ }
  const lang = (navigator.language || 'en').toLowerCase();
  if (lang.startsWith('fr') || lang.startsWith('be')) { fallback = AZERTY; layoutName = 'AZERTY'; }
  else if (lang.startsWith('de') || lang.startsWith('cs') || lang.startsWith('hu') || lang.startsWith('sk')) { fallback = QWERTZ; layoutName = 'QWERTZ'; }
  return layoutName;
}

const SPECIAL = { Space: 'Space', Enter: 'Enter', Escape: 'Esc', Tab: 'Tab', Backquote: '`', ShiftLeft: 'Shift', ShiftRight: 'R-Shift', ControlLeft: 'Ctrl', AltLeft: 'Alt', CapsLock: 'Caps' };
export function keyLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
  if (code.startsWith('F') && /^F\d+$/.test(code)) return code;
  if (SPECIAL[code]) return SPECIAL[code];
  const m = layoutMap && layoutMap.get(code);
  if (m) return m.toUpperCase();
  if (fallback[code]) return fallback[code];
  if (code.startsWith('Key')) return code.slice(3);
  return code;
}

export function bindsFrom(settings) { return { ...DEFAULT_BINDS, ...(settings.binds || {}) }; }
export function actionForCode(binds, code) {
  for (const k in binds) if (binds[k] === code) return k;
  return null;
}
