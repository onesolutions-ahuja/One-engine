// On-screen keyboard for the till's touch screen (the till has no physical
// keyboard). It opens when a text box is touched and types into it the way a
// keyboard would, so the app sees normal typing. Shown over the bottom of the page.
(() => {
  if (window.__tillKeyboard) return;
  window.__tillKeyboard = true;
  const rows = {
    letters: [['1','2','3','4','5','6','7','8','9','0'], ['q','w','e','r','t','y','u','i','o','p'],
      ['a','s','d','f','g','h','j','k','l','@'], ['shift','z','x','c','v','b','n','m','.','back'], ['sym','-','space','_','done']],
    symbols: [['1','2','3','4','5','6','7','8','9','0'], ['!','#','£','$','%','&','*','(',')','/'],
      ['+','=','?',':',';',"'",'"',',','<','>'], ['[',']','{','}','~','|','\\','^','`','back'], ['abc','-','space','_','done']],
    numbers: [['1','2','3'], ['4','5','6'], ['7','8','9'], ['.','0','back'], ['done']],
  };
  const typable = (el) => el && ((el.tagName === 'TEXTAREA') || (el.tagName === 'INPUT' &&
    /^(text|email|password|search|tel|number|url|)$/i.test(el.type || ''))) && !el.readOnly && !el.disabled &&
    !el.closest('[data-numpad-id]'); // a number pad has its own keys: this keyboard would lie over them
  let target = null, shift = false, layout = 'letters';
  const panel = document.createElement('div');
  panel.setAttribute('data-till-keyboard', '');
  panel.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#d1d5db;padding:6px;' +
    'display:none;flex-direction:column;gap:6px;box-shadow:0 -2px 10px rgba(0,0,0,.25);touch-action:manipulation;user-select:none;font:500 22px system-ui,sans-serif';
  const label = (key) => ({shift: '⇧', back: '⌫', space: ' ', done: 'Done', sym: '?123', abc: 'ABC'})[key] ??
    (shift && key.length === 1 ? key.toUpperCase() : key);
  function draw() {
    panel.textContent = '';
    for (const row of rows[layout]) {
      const line = document.createElement('div');
      line.style.cssText = 'display:flex;gap:6px;justify-content:center';
      for (const key of row) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label(key);
        const wide = key === 'space' ? 5 : ['done', 'back', 'shift', 'sym', 'abc'].includes(key) ? 1.6 : 1;
        button.style.cssText = `flex:${wide} 1 0;max-width:${layout === 'numbers' ? 160 : 90 * wide}px;height:58px;border:0;border-radius:8px;` +
          `background:${key === 'done' ? '#2563eb' : ['shift', 'back', 'sym', 'abc'].includes(key) ? '#9ca3af' : '#fff'};` +
          `color:${key === 'done' ? '#fff' : '#111827'};font:inherit;${key === 'shift' && shift ? 'outline:3px solid #2563eb;' : ''}`;
        // Pressing a key must not take the focus from the text box.
        button.addEventListener('pointerdown', (event) => { event.preventDefault(); press(key); });
        button.addEventListener('mousedown', (event) => event.preventDefault());
        line.appendChild(button);
      }
      panel.appendChild(line);
    }
  }
  function put(text) {
    if (!target) return;
    const prototype = target.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
    let start = target.value.length, end = start;
    try { start = target.selectionStart ?? start; end = target.selectionEnd ?? end; } catch { /* number boxes have no selection */ }
    let value = target.value, caret;
    if (text === null) { // backspace
      if (start === end && start > 0) start--;
      value = value.slice(0, start) + value.slice(end); caret = start;
    } else {
      value = value.slice(0, start) + text + value.slice(end); caret = start + text.length;
    }
    setter.call(target, value);
    try { target.setSelectionRange(caret, caret); } catch { /* as above */ }
    target.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: text === null ? 'deleteContentBackward' : 'insertText', data: text}));
  }
  function press(key) {
    if (key === 'shift') { shift = !shift; draw(); return; }
    if (key === 'sym') { layout = 'symbols'; draw(); return; }
    if (key === 'abc') { layout = 'letters'; draw(); return; }
    if (key === 'back') { put(null); return; }
    if (key === 'done') {
      const box = target;
      hide();
      if (box && box.tagName === 'INPUT') {
        for (const type of ['keydown', 'keypress', 'keyup']) box.dispatchEvent(new KeyboardEvent(type, {key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true}));
        box.blur();
      }
      return;
    }
    put(key === 'space' ? ' ' : shift ? key.toUpperCase() : key);
    if (shift) { shift = false; draw(); }
  }
  function show(el) {
    target = el;
    const numeric = /^(number|tel)$/i.test(el.type || '') || /^(numeric|decimal|tel)$/i.test(el.inputMode || '');
    layout = numeric ? 'numbers' : 'letters';
    shift = false;
    draw();
    // An open dialog lets nothing outside it be touched: the keyboard goes inside it.
    const home = el.closest('dialog[open]') || document.body;
    if (panel.parentNode !== home) home.appendChild(panel);
    panel.style.display = 'flex';
    document.documentElement.style.paddingBottom = panel.offsetHeight + 'px';
    setTimeout(() => el.scrollIntoView({block: 'center', behavior: 'smooth'}), 50);
  }
  function hide() {
    target = null;
    panel.style.display = 'none';
    document.documentElement.style.paddingBottom = '';
  }
  document.addEventListener('focusin', (event) => { if (typable(event.target)) show(event.target); }, true);
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!typable(document.activeElement)) hide();
  }, 150), true);
  // A box already focused (autofocus), or touched again after Done.
  document.addEventListener('pointerdown', (event) => { if (typable(event.target) && event.target !== target) show(event.target); }, true);
  const mount = () => {
    if (!document.body) { setTimeout(mount, 50); return; }
    document.body.appendChild(panel);
    if (typable(document.activeElement)) show(document.activeElement);
  };
  mount();
})();
