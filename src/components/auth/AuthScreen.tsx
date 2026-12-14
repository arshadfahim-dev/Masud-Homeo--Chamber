import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Leaf, Mail, Moon, ShieldCheck, Stethoscope, Sun, UserCheck } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';

const REMEMBER_EMAIL_KEY = 'mhc_remembered_email';

type AuthViewMode = 'signin' | 'register' | 'forgot';
type RegisterRole = 'doctor' | 'receptionist';
type ForgotMethod = 'recovery_key' | 'email_link';

function GoogleGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AuthScreen() {
  const {
    chamber,
    hasDoctor,
    hasAssistant,
    authProvider,
    missingEnvVars,
    supabaseConfigured,
    signingIn,
    recoveryMode,
    authError,
    clearAuthError,
    signInWithPassword,
    registerDoctor,
    registerAssistant,
    sendPasswordResetEmail,
    resetPasswordWithRecoveryKey,
    completePasswordRecovery,
    signInWithGoogle,
    refreshStatus,
  } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const [mode, setMode] = useState<AuthViewMode>('signin');
  const [registerRole, setRegisterRole] = useState<RegisterRole>('doctor');
  const [forgotMethod, setForgotMethod] = useState<ForgotMethod>('recovery_key');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberEmail, setRememberEmail] = useState(true);

  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasDoctor) {
      setRegisterRole('doctor');
    } else if (!hasAssistant) {
      setRegisterRole('receptionist');
    }
  }, [hasDoctor, hasAssistant]);

  const chamberTitle =
    lang === 'bn' ? chamber?.chamber_name_bn || t.app.chamberName : chamber?.chamber_name || t.app.chamberName;
  const doctorName =
    lang === 'bn' ? chamber?.doctor_name_bn || t.app.doctorName : chamber?.doctor_name || t.app.doctorName;

  const switchMode = (nextMode: AuthViewMode) => {
    clearAuthError();
    setLocalError(null);
    setInfoMsg(null);
    setMode(nextMode);
  };

  const persistRememberedEmail = (cleanEmail: string) => {
    try {
      if (rememberEmail && cleanEmail) {
        localStorage.setItem(REMEMBER_EMAIL_KEY, cleanEmail);
      } else {
        localStorage.removeItem(REMEMBER_EMAIL_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError(null);
    setInfoMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setLocalError(lang === 'bn' ? 'ইমেইল ও পাসওয়ার্ড দিন।' : 'Please enter your email and password.');
      return;
    }
    persistRememberedEmail(cleanEmail);
    await signInWithPassword(cleanEmail, password);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError(null);
    setInfoMsg(null);

    const cleanName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanName.length < 2) {
      setLocalError(lang === 'bn' ? 'পূর্ণ নাম লিখুন (কমপক্ষে ২ অক্ষর)।' : 'Full name must be at least 2 characters.');
      return;
    }
    if (!cleanEmail) {
      setLocalError(lang === 'bn' ? 'সঠিক ইমেইল লিখুন।' : 'Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setLocalError(
        lang === 'bn' ? 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।' : 'Password must be at least 8 characters.'
      );
      return;
    }

    persistRememberedEmail(cleanEmail);
    if (registerRole === 'doctor') {
      await registerDoctor(cleanName, cleanEmail, password);
    } else {
      await registerAssistant(cleanName, cleanEmail, password);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError(null);
    setInfoMsg(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setLocalError(lang === 'bn' ? 'আপনার নিবন্ধিত ইমেইল লিখুন।' : 'Please enter your registered email.');
      return;
    }

    if (forgotMethod === 'email_link') {
      const ok = await sendPasswordResetEmail(cleanEmail);
      if (ok) {
        setInfoMsg(
          lang === 'bn'
            ? `${cleanEmail} ঠিকানায় পাসওয়ার্ড রিসেট লিংক পাঠানো হয়েছে। ইনবক্স বা স্প্যাম ফোল্ডার দেখুন।`
            : `Password reset link sent to ${cleanEmail}. Check your inbox or spam folder.`
        );
      }
      return;
    }

    if (recoveryKeyInput.trim().length < 6) {
      setLocalError(lang === 'bn' ? 'আপনার রিকভারি কী দিন।' : 'Please enter your Recovery Key.');
      return;
    }
    if (newPassword.length < 8) {
      setLocalError(
        lang === 'bn' ? 'নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।' : 'New password must be at least 8 characters.'
      );
      return;
    }

    await resetPasswordWithRecoveryKey(cleanEmail, recoveryKeyInput, newPassword);
  };

  const handleRecoveryCallbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError(null);
    if (newPassword.length < 8) {
      setLocalError(
        lang === 'bn' ? 'নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।' : 'New password must be at least 8 characters.'
      );
      return;
    }
    await completePasswordRecovery(newPassword);
  };

  const activeError = localError || authError;
  const slotTaken =
    (registerRole === 'doctor' && hasDoctor) || (registerRole === 'receptionist' && hasAssistant);

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full max-w-4xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-teal-600/10 dark:bg-teal-400/10 text-teal-700 dark:text-teal-400 flex items-center justify-center">
            <Leaf className="h-5 w-5" />
          </div>
          <span className="font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            {chamberTitle}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                lang === 'en'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setLang('bn')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 font-bengali ${
                lang === 'bn'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              বাংলা
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? t.common.lightMode : t.common.darkMode}
            className="h-9 w-9"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-[440px] space-y-5">
          <div className="text-center space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {doctorName}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.app.qualifications} · {t.app.clinicSubtitle}
            </p>
          </div>

          <Card>
            {recoveryMode ? (
              <>
                <CardHeader className="space-y-1.5 pb-4">
                  <CardTitle className="text-lg">{t.auth.forgotTitle}</CardTitle>
                  <CardDescription>
                    {lang === 'bn'
                      ? 'আপনার অ্যাকাউন্টের জন্য নতুন পাসওয়ার্ড সেট করুন।'
                      : 'Choose a new password for your chamber account.'}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleRecoveryCallbackSubmit} className="space-y-4">
                    {activeError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                      >
                        {activeError}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label htmlFor="rec-new-pass">{t.auth.newPasswordLabel}</Label>
                      <div className="relative">
                        <Input
                          id="rec-new-pass"
                          type={showNewPassword ? 'text' : 'password'}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder={t.auth.passwordHint}
                          minLength={8}
                          required
                          className="pr-10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword((v) => !v)}
                          aria-label={showNewPassword ? t.auth.hidePassword : t.auth.showPassword}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                        >
                          {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <Button type="submit" disabled={signingIn} className="w-full h-10">
                      {signingIn ? t.auth.resettingPassword : t.auth.resetPasswordBtn}
                    </Button>
                  </form>
                </CardContent>
              </>
            ) : mode === 'forgot' ? (
              <>
                <CardHeader className="space-y-1.5 pb-4">
                  <CardTitle className="text-lg">{t.auth.forgotTitle}</CardTitle>
                  <CardDescription>{t.auth.forgotSubtitleWithEmail}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {supabaseConfigured && (
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => {
                          setForgotMethod('recovery_key');
                          setLocalError(null);
                          setInfoMsg(null);
                        }}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          forgotMethod === 'recovery_key'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>{t.auth.methodRecoveryKey}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotMethod('email_link');
                          setLocalError(null);
                          setInfoMsg(null);
                        }}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          forgotMethod === 'email_link'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <Mail className="h-3.5 w-3.5" />
                        <span>{lang === 'bn' ? 'ইমেইল লিংক' : 'Email Link'}</span>
                      </button>
                    </div>
                  )}

                  {activeError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                    >
                      {activeError}
                    </div>
                  )}

                  {infoMsg && (
                    <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/50 px-3.5 py-2.5 text-sm text-teal-800 dark:text-teal-200">
                      {infoMsg}
                    </div>
                  )}

                  <form onSubmit={handleForgotSubmit} className="space-y-3.5" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="forgot-email">{t.auth.emailLabel}</Label>
                      <Input
                        id="forgot-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="doctor@example.com"
                        required
                      />
                    </div>

                    {forgotMethod === 'recovery_key' && (
                      <>
                        <div className="space-y-1.5">
                          <Label htmlFor="forgot-key">{t.auth.recoveryKeyLabel}</Label>
                          <Input
                            id="forgot-key"
                            type="text"
                            value={recoveryKeyInput}
                            onChange={(e) => setRecoveryKeyInput(e.target.value)}
                            placeholder={t.auth.recoveryKeyPlaceholder}
                            className="font-mono uppercase"
                            required
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="forgot-new-pass">{t.auth.newPasswordLabel}</Label>
                          <div className="relative">
                            <Input
                              id="forgot-new-pass"
                              type={showNewPassword ? 'text' : 'password'}
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder={t.auth.passwordHint}
                              minLength={8}
                              required
                              className="pr-10"
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPassword((v) => !v)}
                              aria-label={showNewPassword ? t.auth.hidePassword : t.auth.showPassword}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                            >
                              {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    <Button type="submit" disabled={signingIn} className="w-full h-10">
                      {forgotMethod === 'recovery_key'
                        ? signingIn
                          ? t.auth.resettingPassword
                          : t.auth.resetPasswordBtn
                        : signingIn
                          ? t.auth.sendingResetCode
                          : lang === 'bn'
                            ? 'রিসেট লিংক পাঠান'
                            : 'Send Reset Link'}
                    </Button>
                  </form>

                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      {t.auth.backToSignIn}
                    </button>
                  </div>
                </CardContent>
              </>
            ) : (
              <>
                <CardHeader className="space-y-3 pb-4">
                  {/* Sign In / Register Switcher */}
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className={`py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                        mode === 'signin'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {t.auth.tabSignIn}
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className={`py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                        mode === 'register'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {t.auth.tabRegister}
                    </button>
                  </div>

                  <div>
                    <CardTitle className="text-lg">
                      {mode === 'signin'
                        ? t.auth.loginTitle
                        : registerRole === 'doctor'
                          ? t.auth.doctorRegTitle
                          : t.auth.assistantRegTitle}
                    </CardTitle>
                    <CardDescription className="mt-1">
                      {mode === 'signin'
                        ? t.auth.loginSubtitle
                        : registerRole === 'doctor'
                          ? t.auth.doctorRegSubtitle
                          : t.auth.assistantRegSubtitle}
                    </CardDescription>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  {authProvider === 'unconfigured' && (
                    <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-2 text-xs text-amber-950 dark:text-amber-100">
                      <p className="font-semibold">
                        {lang === 'bn'
                          ? 'Vercel-এ Supabase ডেটাবেজ সেটআপ বাকি আছে'
                          : 'Vercel Database Setup Required'}
                      </p>
                      <p className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                        {lang === 'bn'
                          ? 'Vercel-এ স্থায়ীভাবে রোগীর তথ্য ও লগইন সংরক্ষণের জন্য Vercel Project Settings → Environment Variables-এ Supabase কী যোগ করে Redeploy করুন।'
                          : 'Add your Supabase credentials in Vercel Project Settings → Environment Variables and redeploy so accounts and patient data persist.'}
                      </p>
                      {missingEnvVars.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {missingEnvVars.map((envName) => (
                            <code
                              key={envName}
                              className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 border border-amber-300/70 dark:border-amber-700 text-[11px] font-mono"
                            >
                              {envName}
                            </code>
                          ))}
                        </div>
                      )}
                      <div className="pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            clearAuthError();
                            void refreshStatus();
                          }}
                          className="h-7 text-xs border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900"
                        >
                          {lang === 'bn' ? 'কানেকশন পুনরায় চেক করুন' : 'Check Connection'}
                        </Button>
                      </div>
                    </div>
                  )}

                  {!hasDoctor && mode === 'signin' && (
                    <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50/70 dark:bg-teal-950/30 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <span className="text-teal-900 dark:text-teal-200">{t.auth.firstTimePrompt}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setRegisterRole('doctor');
                          switchMode('register');
                        }}
                        className="font-semibold text-teal-700 dark:text-teal-400 hover:underline shrink-0 cursor-pointer"
                      >
                        {t.auth.firstTimeCta}
                      </button>
                    </div>
                  )}

                  {activeError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                    >
                      {activeError}
                    </div>
                  )}

                  {mode === 'signin' ? (
                    <form onSubmit={handleSignInSubmit} className="space-y-3.5" noValidate>
                      <div className="space-y-1.5">
                        <Label htmlFor="signin-email">{t.auth.emailLabel}</Label>
                        <Input
                          id="signin-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="doctor@example.com"
                          autoComplete="email"
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="signin-password">{t.auth.passwordLabel}</Label>
                          <button
                            type="button"
                            onClick={() => switchMode('forgot')}
                            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                          >
                            {t.auth.forgotPasswordLink}
                          </button>
                        </div>
                        <div className="relative">
                          <Input
                            id="signin-password"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            autoComplete="current-password"
                            required
                            className="pr-10"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberEmail}
                          onChange={(e) => setRememberEmail(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 text-teal-600 focus:ring-teal-500"
                        />
                        <span>{t.auth.rememberEmailLabel}</span>
                      </label>

                      <Button type="submit" disabled={signingIn} className="w-full h-10">
                        {signingIn ? t.auth.signingIn : t.auth.signInBtn}
                      </Button>
                    </form>
                  ) : (
                    <div className="space-y-4">
                      {/* Role Selector (Doctor / Assistant) */}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setRegisterRole('doctor');
                            setLocalError(null);
                            clearAuthError();
                          }}
                          className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                            registerRole === 'doctor'
                              ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 dark:border-teal-500'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <Stethoscope className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                              {t.auth.tabRegisterDoctor}
                            </span>
                            <span
                              className={`text-[10px] font-medium ${
                                hasDoctor ? 'text-slate-500' : 'text-teal-700 dark:text-teal-400'
                              }`}
                            >
                              {hasDoctor ? t.auth.slotRegistered : t.auth.slotAvailable}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            {t.auth.doctorRoleDesc}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setRegisterRole('receptionist');
                            setLocalError(null);
                            clearAuthError();
                          }}
                          className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                            registerRole === 'receptionist'
                              ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 dark:border-teal-500'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <UserCheck className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                              {t.auth.tabRegisterAssistant}
                            </span>
                            <span
                              className={`text-[10px] font-medium ${
                                hasAssistant ? 'text-slate-500' : 'text-teal-700 dark:text-teal-400'
                              }`}
                            >
                              {hasAssistant ? t.auth.slotRegistered : t.auth.slotAvailable}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            {t.auth.assistantRoleDesc}
                          </p>
                        </button>
                      </div>

                      {slotTaken ? (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2 text-xs">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {registerRole === 'doctor' ? t.auth.doctorReplaceTitle : t.auth.assistantSlotTakenTitle}
                          </p>
                          <p className="text-slate-600 dark:text-slate-400">
                            {registerRole === 'doctor'
                              ? lang === 'bn'
                                ? 'ডাক্তার অ্যাকাউন্ট ইতিমধ্যে নিবন্ধিত আছে। সাইন ইন করুন।'
                                : 'A primary Doctor account is already registered. Please sign in.'
                              : lang === 'bn'
                                ? '১ জন অ্যাসিস্ট্যান্ট ইতিমধ্যে নিবন্ধিত আছেন। সাইন ইন করুন বা ডাক্তারের সেটিংস থেকে পরিবর্তন করুন।'
                                : '1 Assistant account is already registered. Sign in or manage it from Doctor Settings.'}
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => switchMode('signin')}
                          >
                            {t.auth.tabSignIn}
                          </Button>
                        </div>
                      ) : registerRole === 'receptionist' && !hasDoctor ? (
                        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2 text-xs">
                          <p className="text-amber-900 dark:text-amber-200">{t.auth.assistantRequiresDoctor}</p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setRegisterRole('doctor')}
                          >
                            {t.auth.goToDoctorReg}
                          </Button>
                        </div>
                      ) : (
                        <form onSubmit={handleRegisterSubmit} className="space-y-3.5" noValidate>
                          <div className="space-y-1.5">
                            <Label htmlFor="reg-name">
                              {registerRole === 'doctor' ? t.auth.fullNameLabel : t.auth.assistantFullNameLabel}
                            </Label>
                            <Input
                              id="reg-name"
                              type="text"
                              value={fullName}
                              onChange={(e) => setFullName(e.target.value)}
                              placeholder={
                                registerRole === 'doctor' ? 'Dr. Mazharul Islam Masud' : 'Sadia Rahman'
                              }
                              required
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="reg-email">{t.auth.emailLabel}</Label>
                            <Input
                              id="reg-email"
                              type="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="name@example.com"
                              autoComplete="email"
                              required
                            />
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <Label htmlFor="reg-password">{t.auth.passwordLabel}</Label>
                              <span
                                className={`text-[11px] ${
                                  password.length >= 8
                                    ? 'text-teal-600 dark:text-teal-400'
                                    : 'text-slate-400'
                                }`}
                              >
                                {password.length >= 8 ? t.auth.passwordReady : t.auth.passwordHint}
                              </span>
                            </div>
                            <div className="relative">
                              <Input
                                id="reg-password"
                                type={showPassword ? 'text' : 'password'}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder={t.auth.passwordHint}
                                autoComplete="new-password"
                                minLength={8}
                                required
                                className="pr-10"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPassword((v) => !v)}
                                aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                              >
                                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                              </button>
                            </div>
                          </div>

                          <Button type="submit" disabled={signingIn} className="w-full h-10">
                            {registerRole === 'doctor'
                              ? signingIn
                                ? t.auth.registeringDoctor
                                : t.auth.registerDoctorBtn
                              : signingIn
                                ? t.auth.registeringAssistant
                                : t.auth.registerAssistantBtn}
                          </Button>
                        </form>
                      )}
                    </div>
                  )}

                  {supabaseConfigured && (
                    <>
                      <div className="relative py-1">
                        <div className="absolute inset-0 flex items-center">
                          <span className="w-full border-t border-slate-200 dark:border-slate-800" />
                        </div>
                        <div className="relative flex justify-center text-[11px] uppercase">
                          <span className="bg-white dark:bg-slate-950 px-2 text-slate-400">
                            {lang === 'bn' ? 'অথবা' : 'or'}
                          </span>
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={signInWithGoogle}
                        disabled={signingIn}
                        className="w-full h-10 text-sm font-medium bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700"
                      >
                        <GoogleGlyph />
                        <span>{lang === 'bn' ? 'Google দিয়ে সাইন ইন করুন' : 'Continue with Google'}</span>
                      </Button>
                    </>
                  )}

                  <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                    <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                    <p>{t.auth.securityNote}</p>
                  </div>
                </CardContent>
              </>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}
