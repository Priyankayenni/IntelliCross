import React from 'react';
import {
  Globe,
  Type,
  Volume2,
  Sun,
  Moon,
  Sparkles,
  UserCheck,
  ShieldCheck,
  RotateCcw,
} from 'lucide-react';
import { speakText, TRANSLATIONS } from '../i18n/translations';
import { localStore } from '../services/localStore';
import { getDataBackendMode } from '../services/trafficService';
import type { AppLanguage, UserRole } from '../types/domain';

type TextSizeOption = 'normal' | 'large' | 'xlarge';

interface HelpSettingsPageProps {
  language: AppLanguage;
  onChangeLanguage: (lang: AppLanguage) => void;
  textSize: TextSizeOption;
  onChangeTextSize: (size: TextSizeOption) => void;
  voiceHelp: boolean;
  onToggleVoiceHelp: (val: boolean) => void;
  theme: 'dark' | 'light';
  onToggleTheme: (val: 'dark' | 'light') => void;
  reduceMotion: boolean;
  onToggleReduceMotion: (val: boolean) => void;
  simpleMode: boolean;
  onToggleSimpleMode: (val: boolean) => void;
  role: UserRole;
  onOpenRolePicker: () => void;
}

export default function HelpSettingsPage({
  language,
  onChangeLanguage,
  textSize,
  onChangeTextSize,
  voiceHelp,
  onToggleVoiceHelp,
  theme,
  onToggleTheme,
  reduceMotion,
  onToggleReduceMotion,
  simpleMode,
  onToggleSimpleMode,
  role,
  onOpenRolePicker,
}: HelpSettingsPageProps) {
  const t = TRANSLATIONS[language];
  const backendMode = getDataBackendMode();

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-2">
        <h2 className="text-2xl font-bold text-white">{t.navSettings}</h2>
        <p className="text-sm text-slate-300">{t.pageHelp.settings}</p>
        <button
          type="button"
          onClick={() => speakText(t.pageHelp.settings, language)}
          className="touch-target mt-2 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500/20 border border-sky-500/40 text-sky-300 font-semibold text-sm"
        >
          <Volume2 className="w-4 h-4" />
          <span>{t.listenHelp}</span>
        </button>
      </div>

      {/* Language Picker */}
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
        <h3 className="font-bold text-white flex items-center gap-2">
          <Globe className="w-5 h-5 text-sky-400" />
          <span>Language / భాష / भाषा</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(
            [
              { id: 'en', label: 'English', native: 'English' },
              { id: 'te', label: 'Telugu', native: 'తెలుగు' },
              { id: 'hi', label: 'Hindi', native: 'हिन्दी' },
            ] as const
          ).map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => onChangeLanguage(l.id)}
              className={`touch-target p-4 rounded-2xl border-2 text-left transition-all ${
                language === l.id
                  ? 'border-sky-400 bg-sky-500/20 text-white'
                  : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600'
              }`}
            >
              <p className="text-lg font-bold">{l.native}</p>
              <p className="text-xs text-slate-400">{l.label}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Text Size & Display Preferences */}
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-5">
        <div className="space-y-3">
          <h3 className="font-bold text-white flex items-center gap-2">
            <Type className="w-5 h-5 text-emerald-400" />
            <span>Text Size</span>
          </h3>
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                { id: 'normal', label: 'Normal (16px)' },
                { id: 'large', label: 'Large (18px)' },
                { id: 'xlarge', label: 'Extra Large (20px)' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onChangeTextSize(s.id)}
                className={`touch-target p-3 rounded-xl border-2 font-semibold text-sm ${
                  textSize === s.id
                    ? 'border-emerald-400 bg-emerald-500/20 text-white'
                    : 'border-slate-800 bg-slate-900/70 text-slate-300'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
          {(role === 'operator' || role === 'admin') && (
            <button
              type="button"
              onClick={() => onToggleSimpleMode(!simpleMode)}
              className="touch-target p-4 rounded-2xl bg-slate-900/70 border border-slate-700 flex items-center justify-between text-left"
            >
              <div>
                <p className="font-bold text-white text-sm">Interface Mode</p>
                <p className="text-xs text-slate-400">
                  {simpleMode ? 'Simple Mode (Beginner-friendly default)' : 'Detailed Mode (All telemetry charts)'}
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-sky-500/20 text-sky-300">
                {simpleMode ? 'Simple' : 'Detailed'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onToggleVoiceHelp(!voiceHelp)}
            className="touch-target p-4 rounded-2xl bg-slate-900/70 border border-slate-700 flex items-center justify-between text-left"
          >
            <div>
              <p className="font-bold text-white text-sm flex items-center gap-1.5">
                <Volume2 className="w-4 h-4 text-sky-400" /> Voice Help
              </p>
              <p className="text-xs text-slate-400">Read screen instructions aloud automatically</p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold ${
                voiceHelp ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
              }`}
            >
              {voiceHelp ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onToggleTheme(theme === 'dark' ? 'light' : 'dark')}
            className="touch-target p-4 rounded-2xl bg-slate-900/70 border border-slate-700 flex items-center justify-between text-left"
          >
            <div>
              <p className="font-bold text-white text-sm flex items-center gap-1.5">
                {theme === 'dark' ? <Moon className="w-4 h-4 text-sky-400" /> : <Sun className="w-4 h-4 text-amber-400" />}
                <span>Color Theme</span>
              </p>
              <p className="text-xs text-slate-400">WCAG 2.2 AA contrast in both modes</p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-800 text-white uppercase">
              {theme}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onToggleReduceMotion(!reduceMotion)}
            className="touch-target p-4 rounded-2xl bg-slate-900/70 border border-slate-700 flex items-center justify-between text-left"
          >
            <div>
              <p className="font-bold text-white text-sm flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-400" /> Reduce Motion
              </p>
              <p className="text-xs text-slate-400">Disable pulsing and sliding animations</p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold ${
                reduceMotion ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
              }`}
            >
              {reduceMotion ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {/* Role Switch & Privacy / Licences */}
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-white flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-sky-400" />
              <span>Current Role: {role.toUpperCase()}</span>
            </h3>
            <p className="text-xs text-slate-400">Backend mode: {backendMode.toUpperCase()}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenRolePicker}
              className="touch-target px-4 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-bold text-sm"
            >
              {t.switchRole}
            </button>
            {backendMode === 'local' && role === 'admin' && (
              <button
                type="button"
                onClick={() => localStore.resetAll()}
                className="touch-target inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-sm"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset Local Seed Data</span>
              </button>
            )}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2 text-xs text-slate-300 leading-relaxed">
          <p className="font-bold text-white flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Safety, Privacy &amp; Licence Notice</span>
          </p>
          <p>
            • <strong>Prototype, not for real traffic control:</strong> All traffic signal timings are simulated for planning and demonstration only.
          </p>
          <p>
            • <strong>Camera &amp; Microphone Privacy:</strong> Camera frames and microphone audio are processed directly on your device. Raw audio or photos are saved only when you explicitly click Record &amp; Label or Upload with consent. Face &amp; number-plate blurring is enabled by default in Data Studio.
          </p>
          <p>
            • <strong>Training Licence:</strong> Offline YOLO training scripts use Ultralytics (AGPL-3.0). Check dataset licences before deploying commercial models.
          </p>
        </div>
      </div>
    </div>
  );
}
