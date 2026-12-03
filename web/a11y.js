// Accessibility settings: free, no account needed, stored only in this browser.
// Text size, high contrast, reduced motion, extra spacing, and opt-in read-aloud for D-Bot replies.
const KEY = 'socleansocial_a11y';
const root = document.documentElement;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } };

function apply(s) {
  root.classList.remove('a11y-text-115', 'a11y-text-130');
  if (s.text === '115' || s.text === '130') root.classList.add(`a11y-text-${s.text}`);
  root.classList.toggle('a11y-contrast', !!s.contrast);
  root.classList.toggle('a11y-reduce-motion', !!s.motion);
  root.classList.toggle('a11y-spacing', !!s.spacing);
}

const state = load();
apply(state);

document.querySelectorAll('[data-a11y]').forEach(el => {
  const key = el.dataset.a11y;
  if (el.type === 'radio') el.checked = (state.text || '100') === el.value;
  else el.checked = !!state[key];
  el.addEventListener('change', () => {
    if (el.type === 'radio') state.text = el.value; else state[key] = el.checked;
    save(state); apply(state);
    document.dispatchEvent(new CustomEvent('a11y-change', { detail: { ...state } }));
  });
});

export const a11yState = () => ({ ...state });
