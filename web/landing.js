// Landing page: weekly/monthly price toggle. Prices in the HTML are the fallback; /api/catalog is the source of truth.
const fmt = cents => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;
let interval = 'monthly';

function render() {
  document.querySelectorAll('[data-interval]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.interval === interval)));
  document.querySelectorAll('[data-tier]').forEach(card => {
    const price = card.querySelector('[data-price]');
    price.textContent = fmt(Number(price.dataset[interval]));
    card.querySelector('[data-per]').textContent = interval === 'weekly' ? '/ week' : '/ month';
    const link = card.querySelector('[data-plan-link]');
    if (link) link.href = `/app?plan=${card.dataset.tier}&interval=${interval}#plans`;
  });
}

document.querySelectorAll('[data-interval]').forEach(b => b.addEventListener('click', () => { interval = b.dataset.interval; render(); }));

fetch('/api/catalog').then(r => (r.ok ? r.json() : null)).then(cat => {
  if (!cat) return;
  for (const t of cat.tiers) {
    const card = document.querySelector(`[data-tier="${t.id}"]`);
    if (!card) continue;
    const price = card.querySelector('[data-price]');
    price.dataset.weekly = String(t.prices.weekly);
    price.dataset.monthly = String(t.prices.monthly);
    const s = card.querySelector('[data-savings]');
    if (s) s.textContent = `Monthly saves ${t.monthlySavingsPercent}% compared with paying weekly.`;
  }
  render();
}).catch(() => { /* offline: keep the HTML prices */ });

render();
