export const plans = [{"name": "Maker Plus", "weekly": 499, "monthly": 1699, "benefit": "Design resource library, maker checklists, saved project collections"}, {"name": "Creator Pro", "weekly": 999, "monthly": 3499, "benefit": "Creator portfolio, listing tools, project organization and priority review queue"}];
export function grossCents(plan, interval, subscribers) {
  if (!['weekly','monthly'].includes(interval)) throw new RangeError('Invalid billing interval');
  if (!Number.isSafeInteger(subscribers) || subscribers < 0 || subscribers > 1000000) throw new RangeError('Invalid subscriber count');
  if (!plan || !Number.isSafeInteger(plan[interval]) || plan[interval] < 0) throw new RangeError('Invalid plan');
  return plan[interval] * subscribers;
}
export function annualCents(plan, interval, subscribers) { return grossCents(plan,interval,subscribers) * (interval === 'weekly' ? 52 : 12); }
export function savingsPercent(plan) { return Math.round(100*(1-annualCents(plan,'monthly',1)/annualCents(plan,'weekly',1))); }
