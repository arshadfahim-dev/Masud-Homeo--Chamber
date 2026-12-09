import React, { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Leaf,
  Lock,
  MailCheck,
  Moon,
  ShieldCheck,
  Stethoscope,
  Sun,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { useAuth, type VerificationChallenge } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';

const REMEMBERED_EMAIL_KEY = 'mhc_remembered_email';

const loginFormSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const doctorRegisterSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  currentDoctorPassword: z.string().optional(),
});

const assistantRegisterSchema = z.object({
  fullName: z.string().trim().min(2, 'Assistant full name is required'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const forgotFormSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

const resetFormSchema = z.object({
  newPassword: z.string().min(8, 'Password must be at least 8 characters'),
});

type LoginValues = z.infer<typeof loginFormSchema>;
type DoctorRegisterValues = z.infer<typeof doctorRegisterSchema>;
type AssistantRegisterValues = z.infer<typeof assistantRegisterSchema>;
type ForgotValues = z.infer<typeof forgotFormSchema>;
type ResetValues = z.infer<typeof resetFormSchema>;

type TopTab = 'login' | 'register';
type RegisterRole = 'doctor' | 'assistant';
type ActiveStep = 'main' | 'verify' | 'forgot' | 'reset';

interface OtpBoxesProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  idPrefix: string;
}

function OtpBoxes({ value, onChange, disabled, idPrefix }: OtpBoxesProps) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');

  useEffect(() => {
    inputsRef.current[0]?.focus();
  }, []);

  const handleDigitChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const nextArr = [...digits];
      nextArr[index] = '';
      onChange(nextArr.join(''));
      return;
    }

    if (cleaned.length > 1) {
      const pasted = cleaned.slice(0, 6);
      onChange(pasted);
      const nextFocus = Math.min(pasted.length, 5);
      inputsRef.current[nextFocus]?.focus();
      return;
    }

    const nextArr = [...digits];
    nextArr[index] = cleaned;
    const joined = nextArr.join('').slice(0, 6);
    onChange(joined);
    if (index < 5) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const nextArr = [...digits];
        nextArr[index] = '';
        onChange(nextArr.join(''));
      } else if (index > 0) {
        const nextArr = [...digits];
        nextArr[index - 1] = '';
        onChange(nextArr.join(''));
        inputsRef.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    onChange(pasted);
    const nextFocus = Math.min(pasted.length, 5);
    inputsRef.current[nextFocus]?.focus();
  };

  return (
    <div className="grid grid-cols-6 gap-2">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputsRef.current[index] = el;
          }}
          id={`${idPrefix}-${index}`}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          disabled={disabled}
          value={digit}
          onChange={(e) => handleDigitChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          aria-label={`Digit ${index + 1}`}
          className="h-12 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-center font-mono-tabular text-lg font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 focus:border-transparent transition-colors"
        />
      ))}
    </div>
  );
}

function getStoredEmail(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function AuthScreen() {
  const {
    initialized,
    hasPendingDoctor,
    hasAssistant,
    hasPendingAssistant,
    doctorEmailHint,
    assistantEmailHint,
    chamber,
    login,
    registerDoctor,
    registerAssistant,
    verifyEmail,
    resendVerification,
    forgotPassword,
    resetPassword,
  } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const savedEmail = getStoredEmail();
  const [topTab, setTopTab] = useState<TopTab>(initialized === false ? 'register' : 'login');
  const [registerRole, setRegisterRole] = useState<RegisterRole>('doctor');
  const [activeStep, setActiveStep] = useState<ActiveStep>('main');
  const [showDoctorReplace, setShowDoctorReplace] = useState(false);

  const [showPassword, setShowPassword] = useState(false);
  const [rememberEmail, setRememberEmail] = useState<boolean>(Boolean(savedEmail));
  const [serverError, setServerError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  const [pendingChallenge, setPendingChallenge] = useState<VerificationChallenge | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpSubmitting, setOtpSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  const hasSyncedInitRef = useRef(false);
  useEffect(() => {
    if (initialized === null || hasSyncedInitRef.current) return;
    hasSyncedInitRef.current = true;
    if (!initialized && !savedEmail) {
      setTopTab('register');
      setRegisterRole('doctor');
    }
  }, [initialized, savedEmail]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const loginForm = useForm<LoginValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { email: savedEmail, password: '' },
  });

  const doctorForm = useForm<DoctorRegisterValues>({
    resolver: zodResolver(doctorRegisterSchema),
    defaultValues: {
      fullName: 'Dr. Mazharul Islam Masud',
      email: '',
      password: '',
      currentDoctorPassword: '',
    },
  });

  const assistantForm = useForm<AssistantRegisterValues>({
    resolver: zodResolver(assistantRegisterSchema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const forgotForm = useForm<ForgotValues>({
    resolver: zodResolver(forgotFormSchema),
    defaultValues: { email: savedEmail },
  });

  const resetForm = useForm<ResetValues>({
    resolver: zodResolver(resetFormSchema),
    defaultValues: { newPassword: '' },
  });

  const docPasswordVal = doctorForm.watch('password') ?? '';
  const asstPasswordVal = assistantForm.watch('password') ?? '';
  const resetPasswordVal = resetForm.watch('newPassword') ?? '';

  const persistEmailPreference = (email: string, shouldRemember: boolean) => {
    try {
      if (shouldRemember) {
        window.localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim().toLowerCase());
      } else {
        window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }
    } catch {
      // ignore storage failure
    }
  };

  const enterVerifyStep = (challenge: VerificationChallenge) => {
    setPendingChallenge(challenge);
    setOtpCode('');
    setResendCooldown(30);
    setServerError(null);
    setInfoNotice(null);
    setActiveStep('verify');
  };

  const resetToMain = (tab?: TopTab, role?: RegisterRole) => {
    setActiveStep('main');
    setPendingChallenge(null);
    setOtpCode('');
    setServerError(null);
    setInfoNotice(null);
    if (tab) setTopTab(tab);
    if (role) setRegisterRole(role);
  };

  const onLoginSubmit = async (values: LoginValues) => {
    setServerError(null);
    setInfoNotice(null);
    persistEmailPreference(values.email, rememberEmail);
    try {
      const challenge = await login(values.email, values.password);
      if (challenge) {
        enterVerifyStep(challenge);
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to sign in.');
    }
  };

  const onDoctorRegisterSubmit = async (values: DoctorRegisterValues) => {
    setServerError(null);
    setInfoNotice(null);
    if (initialized && !values.currentDoctorPassword?.trim()) {
      doctorForm.setError('currentDoctorPassword', {
        type: 'manual',
        message: 'Current doctor password is required',
      });
      return;
    }
    try {
      const challenge = await registerDoctor({
        fullName: values.fullName,
        email: values.email,
        password: values.password,
        currentDoctorPassword: initialized ? values.currentDoctorPassword : undefined,
      });
      persistEmailPreference(values.email, true);
      loginForm.setValue('email', values.email.trim().toLowerCase());
      setShowDoctorReplace(false);
      enterVerifyStep(challenge);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Doctor registration failed.');
    }
  };

  const onAssistantRegisterSubmit = async (values: AssistantRegisterValues) => {
    setServerError(null);
    setInfoNotice(null);
    try {
      const challenge = await registerAssistant(values);
      persistEmailPreference(values.email, true);
      loginForm.setValue('email', values.email.trim().toLowerCase());
      enterVerifyStep(challenge);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Assistant registration failed.');
    }
  };

  const onVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingChallenge) return;
    const cleaned = otpCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setServerError('Enter the 6-digit verification code.');
      return;
    }
    setServerError(null);
    setInfoNotice(null);
    setOtpSubmitting(true);
    try {
      await verifyEmail(pendingChallenge.email, cleaned);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setOtpSubmitting(false);
    }
  };

  const handleResendCode = async () => {
    if (!pendingChallenge || resendCooldown > 0 || resending) return;
    setServerError(null);
    setInfoNotice(null);
    setResending(true);
    try {
      const result = await resendVerification(pendingChallenge.email);
      setPendingChallenge({
        email: result.email,
        deliveryMode: result.deliveryMode,
        previewCode: result.previewCode,
      });
      setResendCooldown(30);
      if (result.message) setInfoNotice(result.message);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to resend code.');
    } finally {
      setResending(false);
    }
  };

  const onForgotSubmit = async (values: ForgotValues) => {
    setServerError(null);
    setInfoNotice(null);
    try {
      const result = await forgotPassword(values.email);
      setPendingChallenge({
        email: result.email,
        deliveryMode: result.deliveryMode,
        previewCode: result.previewCode,
      });
      setOtpCode('');
      setResendCooldown(30);
      setActiveStep('reset');
      if (result.message) setInfoNotice(result.message);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not send reset code.');
    }
  };

  const onResetSubmit = async (values: ResetValues) => {
    if (!pendingChallenge) return;
    const cleaned = otpCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setServerError('Enter the 6-digit reset code.');
      return;
    }
    setServerError(null);
    setInfoNotice(null);
    try {
      await resetPassword({
        email: pendingChallenge.email,
        code: cleaned,
        newPassword: values.newPassword,
      });
      persistEmailPreference(pendingChallenge.email, true);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Password reset failed.');
    }
  };

  const chamberTitle =
    lang === 'bn' ? chamber?.chamber_name_bn || t.app.chamberName : chamber?.chamber_name || t.app.chamberName;
  const doctorSubtitle =
    lang === 'bn' ? chamber?.doctor_name_bn || t.app.doctorName : chamber?.doctor_name || t.app.doctorName;

  const cardTitle =
    activeStep === 'verify'
      ? t.auth.verifyTitle
      : activeStep === 'forgot'
        ? t.auth.forgotTitle
        : activeStep === 'reset'
          ? t.auth.resetOtpTitle
          : topTab === 'login'
            ? t.auth.loginTitle
            : registerRole === 'doctor'
              ? initialized
                ? t.auth.doctorRegTitle
                : t.auth.setupTitle
              : t.auth.assistantRegTitle;

  const cardDescription =
    activeStep === 'verify' && pendingChallenge
      ? t.auth.verifySubtitle.replace('{email}', pendingChallenge.email)
      : activeStep === 'forgot'
        ? t.auth.forgotSubtitle
        : activeStep === 'reset' && pendingChallenge
          ? t.auth.resetOtpSubtitle.replace('{email}', pendingChallenge.email)
          : topTab === 'login'
            ? t.auth.loginSubtitle
            : registerRole === 'doctor'
              ? initialized
                ? t.auth.doctorReplaceDesc.replace('{email}', doctorEmailHint || 'doctor')
                : t.auth.setupSubtitle
              : t.auth.assistantRegSubtitle;

  const doctorStatusText = initialized
    ? `${t.auth.slotRegistered}${doctorEmailHint ? ` (${doctorEmailHint})` : ''}`
    : hasPendingDoctor
      ? t.auth.slotPending
      : t.auth.slotAvailable;

  const assistantStatusText = hasAssistant
    ? `${t.auth.slotRegistered}${assistantEmailHint ? ` (${assistantEmailHint})` : ''}`
    : hasPendingAssistant
      ? t.auth.slotPending
      : t.auth.slotAvailable;

  return (
    <div className="min-h-screen bg-slate-50/80 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top 2-zone utility bar */}
      <header className="w-full max-w-5xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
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

      {/* Main 2-column Auth Workspace */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6 sm:py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Column: Chamber Overview & Access Guide */}
          <section className="lg:col-span-5 space-y-6 order-2 lg:order-1">
            <div className="space-y-2">
              <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                {t.app.qualifications} · {t.app.clinicSubtitle}
              </p>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                {doctorSubtitle}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {t.auth.chamberGuideDesc}
              </p>
            </div>

            <div className="divide-y divide-slate-200/80 dark:divide-slate-800 border-y border-slate-200/80 dark:border-slate-800">
              <div className="py-3.5 space-y-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.auth.guideStep1Title}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{t.auth.guideStep1Desc}</p>
              </div>
              <div className="py-3.5 space-y-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.auth.guideStep2Title}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{t.auth.guideStep2Desc}</p>
              </div>
              <div className="py-3.5 space-y-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.auth.guideStep3Title}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{t.auth.guideStep3Desc}</p>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <p className="font-medium text-slate-700 dark:text-slate-300">{t.auth.slotStatusHeading}</p>
              <div className="flex flex-col gap-1.5 text-slate-600 dark:text-slate-400">
                <div className="flex items-center justify-between gap-3">
                  <span>{t.auth.doctorStatusLabel}</span>
                  <span className="font-mono-tabular text-slate-800 dark:text-slate-200">{doctorStatusText}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span>{t.auth.assistantStatusLabel}</span>
                  <span className="font-mono-tabular text-slate-800 dark:text-slate-200">{assistantStatusText}</span>
                </div>
              </div>
            </div>
          </section>

          {/* Right Column: Clean Auth Card */}
          <section className="lg:col-span-7 order-1 lg:order-2">
            <div className="max-w-md mx-auto lg:ml-auto lg:mr-0 w-full space-y-4">
              <Card>
                <CardHeader className="space-y-4">
                  {activeStep === 'main' && (
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => resetToMain('login')}
                        className={`py-2 px-3 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          topTab === 'login'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {t.auth.tabSignIn}
                      </button>
                      <button
                        type="button"
                        onClick={() => resetToMain('register')}
                        className={`py-2 px-3 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          topTab === 'register'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {t.auth.tabRegister}
                      </button>
                    </div>
                  )}

                  <div>
                    <CardTitle className="flex items-center gap-2 text-lg">
                      {activeStep === 'verify' && <MailCheck className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
                      {(activeStep === 'forgot' || activeStep === 'reset') && (
                        <KeyRound className="h-5 w-5 text-teal-600 dark:text-teal-400" />
                      )}
                      <span>{cardTitle}</span>
                    </CardTitle>
                    <CardDescription className="mt-1 leading-relaxed">{cardDescription}</CardDescription>
                  </div>
                </CardHeader>

                <CardContent>
                  {serverError && (
                    <div
                      role="alert"
                      className="mb-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                    >
                      {serverError}
                    </div>
                  )}

                  {infoNotice && (
                    <div className="mb-4 rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 px-3.5 py-2.5 text-sm text-teal-800 dark:text-teal-200">
                      {infoNotice}
                    </div>
                  )}

                  {/* Step: Email OTP Verification */}
                  {activeStep === 'verify' && pendingChallenge && (
                    <form onSubmit={onVerifyOtpSubmit} className="space-y-4" noValidate>
                      {pendingChallenge.deliveryMode === 'preview' && pendingChallenge.previewCode && (
                        <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                              {t.auth.previewOtpTitle}
                            </p>
                            <button
                              type="button"
                              onClick={() => setOtpCode(pendingChallenge.previewCode || '')}
                              className="text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {t.auth.fillPreviewCodeBtn}
                            </button>
                          </div>
                          <p className="text-xs text-amber-800/90 dark:text-amber-300/80">{t.auth.previewOtpDesc}</p>
                          <p className="text-xl font-mono-tabular font-bold tracking-[0.3em] text-teal-700 dark:text-teal-300">
                            {pendingChallenge.previewCode}
                          </p>
                        </div>
                      )}

                      <div className="space-y-2">
                        <Label htmlFor="verify-otp-0">{t.auth.otpLabel}</Label>
                        <OtpBoxes
                          idPrefix="verify-otp"
                          value={otpCode}
                          onChange={setOtpCode}
                          disabled={otpSubmitting}
                        />
                      </div>

                      <Button
                        type="submit"
                        className="w-full h-10"
                        disabled={otpSubmitting || otpCode.length !== 6}
                      >
                        {otpSubmitting ? t.auth.verifyingBtn : t.auth.verifyBtn}
                      </Button>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={resendCooldown > 0 || resending}
                          onClick={handleResendCode}
                        >
                          {resendCooldown > 0
                            ? t.auth.resendCooldown.replace('{sec}', String(resendCooldown))
                            : t.auth.resendBtn}
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => resetToMain('login')}
                        >
                          {t.auth.backToSignIn}
                        </Button>
                      </div>
                    </form>
                  )}

                  {/* Step: Forgot Password (enter email) */}
                  {activeStep === 'forgot' && (
                    <form onSubmit={forgotForm.handleSubmit(onForgotSubmit)} className="space-y-4" noValidate>
                      <div className="space-y-1.5">
                        <Label htmlFor="forgot-email">{t.auth.emailLabel}</Label>
                        <Input
                          id="forgot-email"
                          type="email"
                          autoComplete="email"
                          placeholder="doctor@chamber.com"
                          {...forgotForm.register('email')}
                        />
                        {forgotForm.formState.errors.email && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {forgotForm.formState.errors.email.message}
                          </p>
                        )}
                      </div>

                      <Button
                        type="submit"
                        className="w-full h-10"
                        disabled={forgotForm.formState.isSubmitting}
                      >
                        {forgotForm.formState.isSubmitting ? t.auth.sendingResetCode : t.auth.sendResetCodeBtn}
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="w-full"
                        onClick={() => resetToMain('login')}
                      >
                        <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
                        {t.auth.backToSignIn}
                      </Button>
                    </form>
                  )}

                  {/* Step: Reset Password (6-digit OTP + new password) */}
                  {activeStep === 'reset' && pendingChallenge && (
                    <form onSubmit={resetForm.handleSubmit(onResetSubmit)} className="space-y-4" noValidate>
                      {pendingChallenge.deliveryMode === 'preview' && pendingChallenge.previewCode && (
                        <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                              {t.auth.previewOtpTitle}
                            </p>
                            <button
                              type="button"
                              onClick={() => setOtpCode(pendingChallenge.previewCode || '')}
                              className="text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {t.auth.fillPreviewCodeBtn}
                            </button>
                          </div>
                          <p className="text-xl font-mono-tabular font-bold tracking-[0.3em] text-teal-700 dark:text-teal-300">
                            {pendingChallenge.previewCode}
                          </p>
                        </div>
                      )}

                      <div className="space-y-2">
                        <Label htmlFor="reset-otp-0">{t.auth.otpLabel}</Label>
                        <OtpBoxes
                          idPrefix="reset-otp"
                          value={otpCode}
                          onChange={setOtpCode}
                          disabled={resetForm.formState.isSubmitting}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="reset-new-password">{t.auth.newPasswordLabel}</Label>
                          <span
                            className={`text-xs flex items-center gap-1 ${
                              resetPasswordVal.length >= 8
                                ? 'text-teal-600 dark:text-teal-400 font-medium'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {resetPasswordVal.length >= 8 && <Check className="h-3 w-3" />}
                            {resetPasswordVal.length >= 8 ? t.auth.passwordReady : t.auth.passwordHint}
                          </span>
                        </div>
                        <div className="relative">
                          <Input
                            id="reset-new-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            className="pr-10"
                            {...resetForm.register('newPassword')}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((p) => !p)}
                            aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1 cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                        {resetForm.formState.errors.newPassword && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {resetForm.formState.errors.newPassword.message}
                          </p>
                        )}
                      </div>

                      <Button
                        type="submit"
                        className="w-full h-10"
                        disabled={resetForm.formState.isSubmitting || otpCode.length !== 6}
                      >
                        {resetForm.formState.isSubmitting ? t.auth.resettingPassword : t.auth.resetPasswordBtn}
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="w-full"
                        onClick={() => resetToMain('login')}
                      >
                        <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
                        {t.auth.backToSignIn}
                      </Button>
                    </form>
                  )}

                  {/* Step: Sign In */}
                  {activeStep === 'main' && topTab === 'login' && (
                    <form onSubmit={loginForm.handleSubmit(onLoginSubmit)} className="space-y-4" noValidate>
                      <div className="space-y-1.5">
                        <Label htmlFor="login-email">{t.auth.emailLabel}</Label>
                        <Input
                          id="login-email"
                          type="email"
                          autoComplete="email"
                          placeholder="doctor@chamber.com"
                          {...loginForm.register('email')}
                        />
                        {loginForm.formState.errors.email && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {loginForm.formState.errors.email.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="login-password">{t.auth.passwordLabel}</Label>
                          <button
                            type="button"
                            onClick={() => {
                              const currentEmail = loginForm.getValues('email');
                              if (currentEmail) forgotForm.setValue('email', currentEmail);
                              setServerError(null);
                              setInfoNotice(null);
                              setActiveStep('forgot');
                            }}
                            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {t.auth.forgotPasswordLink}
                          </button>
                        </div>
                        <div className="relative">
                          <Input
                            id="login-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            className="pr-10"
                            {...loginForm.register('password')}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((p) => !p)}
                            aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1 cursor-pointer"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                        {loginForm.formState.errors.password && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {loginForm.formState.errors.password.message}
                          </p>
                        )}
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberEmail}
                          onChange={(e) => {
                            setRememberEmail(e.target.checked);
                            if (!e.target.checked) persistEmailPreference('', false);
                          }}
                          className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-teal-600 focus:ring-teal-600"
                        />
                        <span>{t.auth.rememberEmailLabel}</span>
                      </label>

                      <Button
                        type="submit"
                        className="w-full h-10"
                        disabled={loginForm.formState.isSubmitting}
                      >
                        {loginForm.formState.isSubmitting ? t.auth.signingIn : t.auth.signInBtn}
                      </Button>

                      {initialized === false && (
                        <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{t.auth.firstTimePrompt}</span>
                          <button
                            type="button"
                            onClick={() => resetToMain('register', 'doctor')}
                            className="font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {t.auth.firstTimeCta}
                          </button>
                        </div>
                      )}
                    </form>
                  )}

                  {/* Step: Register (Doctor or Assistant) */}
                  {activeStep === 'main' && topTab === 'register' && (
                    <div className="space-y-4">
                      {/* 2-button Role Picker */}
                      <div className="space-y-1.5">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          {t.auth.rolePickerLabel}
                        </span>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setRegisterRole('doctor');
                              setServerError(null);
                              setInfoNotice(null);
                            }}
                            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                              registerRole === 'doctor'
                                ? 'border-teal-600 dark:border-teal-500 bg-teal-50/70 dark:bg-teal-950/30'
                                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                                <Stethoscope className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                                {t.auth.tabRegisterDoctor}
                              </span>
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {initialized ? t.auth.slotRegistered : t.auth.slotAvailable}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                              {t.auth.doctorRoleDesc}
                            </p>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setRegisterRole('assistant');
                              setServerError(null);
                              setInfoNotice(null);
                            }}
                            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                              registerRole === 'assistant'
                                ? 'border-teal-600 dark:border-teal-500 bg-teal-50/70 dark:bg-teal-950/30'
                                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                                <UserCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                                {t.auth.tabRegisterAssistant}
                              </span>
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {hasAssistant ? t.auth.slotRegistered : t.auth.slotAvailable}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                              {t.auth.assistantRoleDesc}
                            </p>
                          </button>
                        </div>
                      </div>

                      {/* Doctor Registration Form */}
                      {registerRole === 'doctor' ? (
                        initialized && !showDoctorReplace ? (
                          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 text-center space-y-3">
                            <div className="mx-auto h-10 w-10 rounded-full bg-teal-600/10 dark:bg-teal-400/10 text-teal-700 dark:text-teal-400 flex items-center justify-center">
                              <Stethoscope className="h-4 w-4" />
                            </div>
                            <div className="space-y-1">
                              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                {t.auth.doctorReplaceTitle}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {t.auth.doctorReplaceDesc.replace('{email}', doctorEmailHint || 'doctor')}
                              </p>
                            </div>
                            <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => resetToMain('login')}
                                className="w-full sm:w-auto"
                              >
                                {t.auth.tabSignIn}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setShowDoctorReplace(true)}
                                className="w-full sm:w-auto text-xs"
                              >
                                {t.auth.doctorReplaceToggle}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <form
                            onSubmit={doctorForm.handleSubmit(onDoctorRegisterSubmit)}
                            className="space-y-4"
                            noValidate
                          >
                            <div className="space-y-1.5">
                              <Label htmlFor="doc-reg-name">{t.auth.fullNameLabel}</Label>
                              <Input id="doc-reg-name" type="text" {...doctorForm.register('fullName')} />
                              {doctorForm.formState.errors.fullName && (
                                <p className="text-xs text-red-600 dark:text-red-400">
                                  {doctorForm.formState.errors.fullName.message}
                                </p>
                              )}
                            </div>

                            <div className="space-y-1.5">
                              <Label htmlFor="doc-reg-email">{t.auth.emailLabel}</Label>
                              <Input
                                id="doc-reg-email"
                                type="email"
                                autoComplete="email"
                                placeholder="dr.masud@chamber.com"
                                {...doctorForm.register('email')}
                              />
                              {doctorForm.formState.errors.email && (
                                <p className="text-xs text-red-600 dark:text-red-400">
                                  {doctorForm.formState.errors.email.message}
                                </p>
                              )}
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <Label htmlFor="doc-reg-password">{t.auth.passwordLabel}</Label>
                                <span
                                  className={`text-xs flex items-center gap-1 ${
                                    docPasswordVal.length >= 8
                                      ? 'text-teal-600 dark:text-teal-400 font-medium'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                >
                                  {docPasswordVal.length >= 8 && <Check className="h-3 w-3" />}
                                  {docPasswordVal.length >= 8 ? t.auth.passwordReady : t.auth.passwordHint}
                                </span>
                              </div>
                              <div className="relative">
                                <Input
                                  id="doc-reg-password"
                                  type={showPassword ? 'text' : 'password'}
                                  autoComplete="new-password"
                                  className="pr-10"
                                  {...doctorForm.register('password')}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowPassword((p) => !p)}
                                  aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1 cursor-pointer"
                                >
                                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                              </div>
                              {doctorForm.formState.errors.password && (
                                <p className="text-xs text-red-600 dark:text-red-400">
                                  {doctorForm.formState.errors.password.message}
                                </p>
                              )}
                            </div>

                            {initialized && showDoctorReplace && (
                              <div className="space-y-1.5">
                                <Label htmlFor="doc-current-password">{t.auth.currentDoctorPasswordLabel}</Label>
                                <div className="relative">
                                  <Input
                                    id="doc-current-password"
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    className="pr-10"
                                    {...doctorForm.register('currentDoctorPassword')}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowPassword((p) => !p)}
                                    aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1 cursor-pointer"
                                  >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </button>
                                </div>
                                {doctorForm.formState.errors.currentDoctorPassword && (
                                  <p className="text-xs text-red-600 dark:text-red-400">
                                    {doctorForm.formState.errors.currentDoctorPassword.message}
                                  </p>
                                )}
                              </div>
                            )}

                            <Button
                              type="submit"
                              className="w-full h-10"
                              disabled={doctorForm.formState.isSubmitting}
                            >
                              {doctorForm.formState.isSubmitting
                                ? t.auth.registeringDoctor
                                : initialized
                                  ? t.auth.updateDoctorBtn
                                  : t.auth.registerDoctorBtn}
                            </Button>

                            {initialized && showDoctorReplace && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="w-full"
                                onClick={() => setShowDoctorReplace(false)}
                              >
                                {t.auth.doctorReplaceCancel}
                              </Button>
                            )}
                          </form>
                        )
                      ) : !initialized ? (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 text-center space-y-3">
                          <div className="mx-auto h-10 w-10 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                            <Lock className="h-4 w-4" />
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {t.auth.assistantRequiresDoctor}
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setRegisterRole('doctor')}
                          >
                            {t.auth.goToDoctorReg}
                          </Button>
                        </div>
                      ) : hasAssistant ? (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 text-center space-y-3">
                          <div className="mx-auto h-10 w-10 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                            <Lock className="h-4 w-4" />
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {t.auth.assistantSlotTakenTitle}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                              {t.auth.assistantSlotTakenDesc.replace('{email}', assistantEmailHint || 'assistant')}
                            </p>
                          </div>
                          <Button type="button" size="sm" onClick={() => resetToMain('login')}>
                            {t.auth.tabSignIn}
                          </Button>
                        </div>
                      ) : (
                        <form
                          onSubmit={assistantForm.handleSubmit(onAssistantRegisterSubmit)}
                          className="space-y-4"
                          noValidate
                        >
                          <div className="space-y-1.5">
                            <Label htmlFor="reg-asst-name">{t.auth.assistantFullNameLabel}</Label>
                            <Input
                              id="reg-asst-name"
                              type="text"
                              placeholder="Sadia Rahman"
                              {...assistantForm.register('fullName')}
                            />
                            {assistantForm.formState.errors.fullName && (
                              <p className="text-xs text-red-600 dark:text-red-400">
                                {assistantForm.formState.errors.fullName.message}
                              </p>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="reg-asst-email">{t.auth.emailLabel}</Label>
                            <Input
                              id="reg-asst-email"
                              type="email"
                              autoComplete="email"
                              placeholder="assistant@chamber.com"
                              {...assistantForm.register('email')}
                            />
                            {assistantForm.formState.errors.email && (
                              <p className="text-xs text-red-600 dark:text-red-400">
                                {assistantForm.formState.errors.email.message}
                              </p>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <Label htmlFor="reg-asst-password">{t.auth.passwordLabel}</Label>
                              <span
                                className={`text-xs flex items-center gap-1 ${
                                  asstPasswordVal.length >= 8
                                    ? 'text-teal-600 dark:text-teal-400 font-medium'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {asstPasswordVal.length >= 8 && <Check className="h-3 w-3" />}
                                {asstPasswordVal.length >= 8 ? t.auth.passwordReady : t.auth.passwordHint}
                              </span>
                            </div>
                            <div className="relative">
                              <Input
                                id="reg-asst-password"
                                type={showPassword ? 'text' : 'password'}
                                autoComplete="new-password"
                                className="pr-10"
                                {...assistantForm.register('password')}
                              />
                              <button
                                type="button"
                                onClick={() => setShowPassword((p) => !p)}
                                aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1 cursor-pointer"
                              >
                                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                              </button>
                            </div>
                            {assistantForm.formState.errors.password && (
                              <p className="text-xs text-red-600 dark:text-red-400">
                                {assistantForm.formState.errors.password.message}
                              </p>
                            )}
                          </div>

                          <Button
                            type="submit"
                            className="w-full h-10"
                            disabled={assistantForm.formState.isSubmitting}
                          >
                            {assistantForm.formState.isSubmitting
                              ? t.auth.registeringAssistant
                              : t.auth.registerAssistantBtn}
                          </Button>
                        </form>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              <p className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 text-center px-2">
                <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0" />
                <span>{t.auth.securityNote}</span>
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
