import React from 'react';
import { HelpCircle, Volume2, PhoneCall, X } from 'lucide-react';
import { speakText, TRANSLATIONS } from '../i18n/translations';
import type { AppLanguage } from '../types/domain';

interface HelpDrawerProps {
  open: boolean;
  onClose: () => void;
  pageKey: string;
  language: AppLanguage;
}

export default function HelpDrawer({ open, onClose, pageKey, language }: HelpDrawerProps) {
  if (!open) return null;
  const t = TRANSLATIONS[language];
  const helpText = t.pageHelp[pageKey] ?? t.pageHelp.dashboard;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-drawer-title"
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 space-y-5 border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="help-drawer-title" className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HelpCircle className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <span>{t.help} — Quick Guide</span>
          </h2>
          <button
            type="button"
            aria-label="Close help"
            onClick={onClose}
            className="touch-target w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-200 flex items-center justify-center hover:bg-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{helpText}</p>

        <button
          type="button"
          onClick={() => speakText(helpText, language)}
          className="touch-target w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white font-semibold hover:opacity-90"
        >
          <Volume2 className="w-5 h-5" />
          <span>{t.listenHelp}</span>
        </button>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
            Real Emergency Numbers (India)
          </p>
          <div className="grid grid-cols-2 gap-3">
            <a
              href="tel:108"
              className="touch-target inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-500"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{t.call108}</span>
            </a>
            <a
              href="tel:112"
              className="touch-target inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold text-sm hover:opacity-90"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{t.call112}</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
