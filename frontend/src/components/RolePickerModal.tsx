import React, { useState } from 'react';
import { Shield, Ambulance, Building2, Settings, Lock } from 'lucide-react';
import { ADMIN_ENABLED, ADMIN_PASSCODE } from '../lib/firebase';
import type { UserRole } from '../types/domain';

interface RolePickerModalProps {
  open: boolean;
  currentRole: UserRole | null;
  onSelectRole: (role: UserRole) => void;
  onClose?: () => void;
}

export default function RolePickerModal({
  open,
  currentRole,
  onSelectRole,
  onClose,
}: RolePickerModalProps) {
  const [askAdminCode, setAskAdminCode] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);

  if (!open) return null;

  const roles: Array<{
    id: UserRole;
    title: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    iconBg: string;
    hidden?: boolean;
  }> = [
    {
      id: 'operator',
      title: 'Operator (Control Room)',
      desc: 'Monitor active emergency vehicles, live map, hospitals, and alerts in one calm view.',
      icon: Shield,
      iconBg: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300',
    },
    {
      id: 'driver',
      title: 'Emergency Driver',
      desc: 'Large, clear next-turn route, hospital ETA, and simulated signals for your vehicle only.',
      icon: Ambulance,
      iconBg: 'bg-red-50 text-red-600 dark:bg-red-500/20 dark:text-red-300',
    },
    {
      id: 'hospital',
      title: 'Hospital Staff',
      desc: 'Track incoming ambulances, update available ED beds, and confirm arrival with one tap.',
      icon: Building2,
      iconBg: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300',
    },
    {
      id: 'admin',
      title: 'Admin (Data & Models)',
      desc: 'Manage Data Studio, Model Manager, class registry, and multi-vehicle simulator.',
      icon: Settings,
      iconBg: 'bg-amber-50 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300',
      hidden: !ADMIN_ENABLED,
    },
  ];

  const handleChoose = (roleId: UserRole) => {
    if (roleId === 'admin' && ADMIN_PASSCODE && ADMIN_PASSCODE !== 'change_me_before_deploy') {
      setAskAdminCode(true);
      setCodeError(null);
      return;
    }
    onSelectRole(roleId);
    onClose?.();
  };

  const handleVerifyAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode === ADMIN_PASSCODE) {
      setAskAdminCode(false);
      setPasscode('');
      onSelectRole('admin');
      onClose?.();
    } else {
      setCodeError('Incorrect admin passcode. Ask the system owner or choose another role.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="role-picker-title"
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 sm:p-8 space-y-6 shadow-2xl border border-slate-200 dark:border-slate-800">
        <div className="text-center space-y-2">
          <div className="flex justify-center pb-1">
            <img
              src={`${import.meta.env.BASE_URL}intellicross-logo.png`}
              alt="IntelliCross Emergency Vehicle Routing"
              className="w-20 h-20 rounded-2xl object-cover shadow-lg shadow-sky-500/25 ring-1 ring-slate-200 dark:ring-white/15"
            />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-semibold">
            Prototype, not for real traffic control
          </span>
          <h2 id="role-picker-title" className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white pt-1">
            Welcome to IntelliCross
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No login or password required. Choose your role to begin immediately:
          </p>
        </div>

        {!askAdminCode ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {roles
              .filter((r) => !r.hidden)
              .map((r) => {
                const Icon = r.icon;
                const selected = currentRole === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => handleChoose(r.id)}
                    className={`touch-target text-left p-4 rounded-2xl border transition-all space-y-2.5 bg-slate-50/70 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800 hover:shadow-md ${
                      selected
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${r.iconBg}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      <span className="text-base font-bold text-slate-900 dark:text-white">
                        {r.title}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {r.desc}
                    </p>
                  </button>
                );
              })}
          </div>
        ) : (
          <form onSubmit={handleVerifyAdmin} className="space-y-4">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-semibold text-sm">
              <Lock className="w-4 h-4" />
              <span>Enter Shared Admin Passcode</span>
            </div>
            <input
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Admin passcode"
              className="touch-target w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
            />
            {codeError && <p className="text-sm text-red-600 dark:text-red-400">{codeError}</p>}
            <div className="flex gap-3">
              <button
                type="submit"
                className="touch-target flex-1 px-4 py-3 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white font-semibold"
              >
                Unlock Admin
              </button>
              <button
                type="button"
                onClick={() => setAskAdminCode(false)}
                className="touch-target px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
              >
                Back
              </button>
            </div>
          </form>
        )}

        {onClose && currentRole && (
          <div className="text-center">
            <button
              type="button"
              onClick={onClose}
              className="touch-target px-5 py-2 rounded-xl text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
            >
              Stay as {currentRole.charAt(0).toUpperCase() + currentRole.slice(1)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
