/** Matches a name, a property or part of a phone number. An empty search matches everything. */
export function matchesSearch(search: string, item: { name: string | null; phone?: string; projectName: string | null }): boolean {
  const text = search.trim().toLowerCase();
  if (!text || item.name?.toLowerCase().includes(text) || item.projectName?.toLowerCase().includes(text)) return true;
  // Only something typed like a phone number is matched against phone numbers.
  const digits = /^[+\d\s()-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  return digits !== "" && Boolean(item.phone?.includes(digits));
}

/** Kept in the address, so coming back from another page shows the same list. */
export function rememberFilter(path: string, show: string | undefined, search: string) {
  const next = new URLSearchParams();
  if (show) next.set("show", show);
  if (search.trim()) next.set("q", search.trim());
  window.history.replaceState(null, "", next.size ? `${path}?${next}` : path);
}

export function SearchBox({ label, placeholder = "Search by name, phone or property", value, onChange }: { label: string; placeholder?: string; value: string; onChange: (value: string) => void }) {
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={placeholder}
      className="field mb-3 min-h-[44px] sm:max-w-sm"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function FilterTabs<T extends string | undefined>({ label, tabs, active, onChange }: { label: string; tabs: Array<{ id: T; label: string; count?: number }>; active: T; onChange: (id: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.label}
          type="button"
          aria-pressed={tab.id === active}
          onClick={() => onChange(tab.id)}
          className={`inline-flex items-center gap-2 rounded-full border px-3.5 min-h-[40px] text-sm font-medium transition-colors ${
            tab.id === active ? "bg-brand-600 border-brand-600 text-white" : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"
          }`}
        >
          {tab.label}
          {tab.count !== undefined && <span className={`tabular-nums ${tab.id === active ? "text-white/80" : "text-slate-500"}`}>{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}
