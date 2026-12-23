// Helpers for declaring fields.
/** Options for a size or zoom: each value with its percentage as the label. */
export const pct = (vals: number[]) => vals.map((v) => ({ value: v, label: `${Math.round(v * 100)}%` }));
