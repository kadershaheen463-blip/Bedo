import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { formatMoney, getSearchMatchRank, normalizeSearchText } from '../store/erpStore';
import { Account } from '../types/erp';

interface SearchableAccountSelectProps {
  accounts: Account[];
  value: string;
  onChange: (accountId: string) => void;
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  showBalance?: boolean;
  currency?: string;
  showType?: boolean;
  className?: string;
}

export function SearchableAccountSelect({
  accounts,
  value,
  onChange,
  placeholder = 'اكتب أول حرف للبحث...',
  allowEmpty = false,
  emptyLabel = 'بدون حساب',
  showBalance = false,
  currency = '',
  showType = false,
  className = '',
}: SearchableAccountSelectProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === value) || null,
    [accounts, value]
  );

  const displayText = isTyping
    ? query
    : selectedAccount
      ? selectedAccount.name
      : allowEmpty
        ? ''
        : '';

  const filteredAccounts = useMemo(() => {
    const q = normalizeSearchText(isTyping ? query : '');
    if (!q) return accounts;
    return accounts
      .map((acc) => ({
        acc,
        rank: getSearchMatchRank(q, acc.name, [acc.phone, acc.address, acc.technicianName || '']),
      }))
      .filter((entry) => entry.rank !== -1)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.acc);
  }, [accounts, isTyping, query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        setIsTyping(false);
        setQuery('');
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  function selectAccount(id: string) {
    onChange(id);
    setOpen(false);
    setIsTyping(false);
    setQuery('');
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setOpen(false);
      setIsTyping(false);
      setQuery('');
      inputRef.current?.blur();
      return;
    }
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredAccounts.length === 0) return;
      setHighlightIdx((prev) => Math.min(prev + 1, filteredAccounts.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((prev) => Math.max(prev - 1, 0));
      return;
    }
    if (e.key === 'Enter' && open) {
      e.preventDefault();
      const target = filteredAccounts[highlightIdx] || filteredAccounts[0];
      if (target) {
        selectAccount(target.id);
      }
    }
  }

  function handleClear(e: React.MouseEvent) {
    e.stopPropagation();
    setQuery('');
    if (allowEmpty && !isTyping) {
      onChange('');
    }
    setIsTyping(true);
    setOpen(true);
    inputRef.current?.focus();
  }

  const showClearBtn = (isTyping && query.length > 0) || (allowEmpty && Boolean(value));

  return (
    <div ref={wrapperRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={displayText}
          placeholder={allowEmpty && !value ? emptyLabel : placeholder}
          onFocus={(e) => {
            setOpen(true);
            setIsTyping(false);
            setQuery('');
            const el = e.currentTarget;
            setTimeout(() => el.select(), 0);
          }}
          onChange={(e) => {
            setIsTyping(true);
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          className="w-full pr-8 pl-11 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#1E3A8A]"
        />
        <div className="absolute left-2 flex items-center gap-1">
          {showClearBtn && (
            <button
              type="button"
              onClick={handleClear}
              title="مسح"
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (open) {
                setOpen(false);
                setIsTyping(false);
                setQuery('');
              } else {
                setOpen(true);
                inputRef.current?.focus();
              }
            }}
            className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            tabIndex={-1}
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div className="absolute z-40 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 shadow-lg">
          {allowEmpty && !isTyping && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectAccount('')}
              className={`w-full text-right px-3 py-2 text-xs border-b border-black/5 dark:border-white/5 cursor-pointer ${
                !value
                  ? 'bg-[#1E3A8A]/10 text-[#1E3A8A] font-semibold'
                  : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800'
              }`}
            >
              {emptyLabel}
            </button>
          )}
          {filteredAccounts.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500 dark:text-zinc-400 text-center">
              لا توجد نتائج مطابقة
            </div>
          ) : (
            filteredAccounts.map((acc, idx) => {
              const isSelected = acc.id === value;
              const isHighlighted = idx === highlightIdx;
              return (
                <button
                  key={acc.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => selectAccount(acc.id)}
                  className={`w-full text-right px-3 py-2 text-xs flex items-center justify-between gap-2 border-b last:border-b-0 border-black/5 dark:border-white/5 cursor-pointer ${
                    isHighlighted
                      ? 'bg-[#1E3A8A]/15 text-slate-900 dark:text-white'
                      : isSelected
                        ? 'bg-[#1E3A8A]/10 text-[#1E3A8A] font-semibold'
                        : 'text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {acc.name}
                      {showType && (
                        <span className="mr-1.5 text-[10px] font-normal text-slate-500 dark:text-zinc-400">
                          ({acc.type === 'customer' ? 'عميل' : 'مورد'})
                        </span>
                      )}
                    </div>
                    {(acc.phone || (acc.type === 'customer' && acc.technicianName)) && (
                      <div className="text-[10px] text-slate-500 dark:text-zinc-400 flex items-center gap-2">
                        {acc.phone && <span className="font-mono-num">{acc.phone}</span>}
                        {acc.type === 'customer' && acc.technicianName && (
                          <span className="text-[#E67E22] dark:text-amber-400 truncate">
                            الصناعي: {acc.technicianName}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {showBalance && (
                    <span
                      className={`text-[11px] font-mono-num whitespace-nowrap shrink-0 ${
                        acc.balance > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : acc.balance < 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {currency ? formatMoney(acc.balance, currency) : acc.balance}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
