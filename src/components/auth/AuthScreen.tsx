import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, Leaf, Lock, MailCheck, Moon, ShieldCheck, Stethoscope, Sun } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Separator } from '@/src/components/ui/separator';
import { useAuth, type VerificationChallenge } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';

const loginFormSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const assistantRegisterSchema = z.object({
  fullName: z.string().trim().min(2, 'Assistant full name is required'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const doctorRegisterSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required'),
    email: z.string().trim().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    currentDoctorPassword: z.string().optional(),
    includeReceptionist: z.boolean().optional(),
    receptionistName: z.string().optional(),
    receptionistEmail: z.string().optional(),
    receptionistPassword: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.includeReceptionist) {
      if (!val.receptionistEmail || !z.string().email().safeParse(val.receptionistEmail.trim()).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['receptionistEmail'],
          message: 'Enter a valid assistant email',
        });
      }
      if (!val.receptionistPassword || val.receptionistPassword.length < 8) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['receptionistPassword'],
          message: 'Assistant password must be at least 8 characters',
        });
      }
      if (
        val.receptionistEmail &&
        val.receptionistEmail.trim().toLowerCase() === val.email.trim().toLowerCase()
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['receptionistEmail'],
          message: 'Must be different from doctor email',
        });
      }
    }
  });

const verifyOtpSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
});

type LoginValues = z.infer<typeof loginFormSchema>;
type AssistantRegisterValues = z.infer<typeof assistantRegisterSchema>;
type DoctorRegisterValues = z.infer<typeof doctorRegisterSchema>;
type VerifyOtpValues = z.infer<typeof verifyOtpSchema>;
type AuthMode = 'login' | 'register_doctor' | 'register_assistant';

export function AuthScreen() {
  const {
    initialized,
    hasAssistant,
    doctorEmailHint,
    chamber,
    login,
    registerDoctor,
    registerAssistant,
    setup,
    verifyEmail,
    resendVerification,
  } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [authMode, setAuthMode] = useState<AuthMode>(initialized === false ? 'register_doctor' : 'login');
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [includeReceptionist, setIncludeReceptionist] = useState(false);
  const [pendingVerification, setPendingVerification] = useState<VerificationChallenge | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (initialized === false) {
      setAuthMode('register_doctor');
    }
  }, [initialized]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const loginForm = useForm<LoginValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { email: '', password: '' },
  });

  const assistantForm = useForm<AssistantRegisterValues>({
    resolver: zodResolver(assistantRegisterSchema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const doctorForm = useForm<DoctorRegisterValues>({
    resolver: zodResolver(doctorRegisterSchema),
    defaultValues: {
      fullName: 'Dr. Mazharul Islam Masud',
      email: '',
      password: '',
      currentDoctorPassword: '',
      includeReceptionist: false,
      receptionistName: 'Chamber Assistant',
      receptionistEmail: '',
      receptionistPassword: '',
    },
  });

  const verifyForm = useForm<VerifyOtpValues>({
    resolver: zodResolver(verifyOtpSchema),
    defaultValues: { code: '' },
  });

  const beginVerification = (challenge: VerificationChallenge) => {
    setPendingVerification(challenge);
    setResendCooldown(30);
    setServerError(null);
    setInfoNotice(null);
    verifyForm.reset({ code: '' });
  };

  const onLoginSubmit = async (values: LoginValues) => {
    setServerError(null);
    setInfoNotice(null);
    try {
      const challenge = await login(values.email, values.password);
      if (challenge) {
        beginVerification(challenge);
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to sign in.');
    }
  };

  const onAssistantRegisterSubmit = async (values: AssistantRegisterValues) => {
    setServerError(null);
    setInfoNotice(null);
    try {
      const challenge = await registerAssistant(values);
      beginVerification(challenge);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Assistant registration failed.');
    }
  };

  const onDoctorRegisterSubmit = async (values: DoctorRegisterValues) => {
    setServerError(null);
    setInfoNotice(null);
    try {
      let challenge: VerificationChallenge;
      if (!initialized) {
        if (includeReceptionist) {
          challenge = await setup({
            fullName: values.fullName,
            email: values.email,
            password: values.password,
            receptionistName: values.receptionistName,
            receptionistEmail: values.receptionistEmail,
            receptionistPassword: values.receptionistPassword,
          });
        } else {
          challenge = await registerDoctor({
            fullName: values.fullName,
            email: values.email,
            password: values.password,
          });
        }
      } else {
        if (!values.currentDoctorPassword?.trim()) {
          doctorForm.setError('currentDoctorPassword', {
            type: 'manual',
            message: 'Current doctor password is required',
          });
          return;
        }
        challenge = await registerDoctor({
          fullName: values.fullName,
          email: values.email,
          password: values.password,
          currentDoctorPassword: values.currentDoctorPassword,
        });
      }
      beginVerification(challenge);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Doctor registration failed.');
    }
  };

  const onVerifyOtpSubmit = async (values: VerifyOtpValues) => {
    if (!pendingVerification) return;
    setServerError(null);
    setInfoNotice(null);
    try {
      await verifyEmail(pendingVerification.email, values.code);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const handleResendCode = async () => {
    if (!pendingVerification || resendCooldown > 0 || resending) return;
    setServerError(null);
    setInfoNotice(null);
    setResending(true);
    try {
      const result = await resendVerification(pendingVerification.email);
      setPendingVerification({
        email: result.email,
        deliveryMode: result.deliveryMode,
        previewCode: result.previewCode,
      });
      setResendCooldown(30);
      if (result.message) {
        setInfoNotice(result.message);
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to resend code.');
    } finally {
      setResending(false);
    }
  };

  const chamberTitle =
    lang === 'bn' ? chamber?.chamber_name_bn || t.app.chamberName : chamber?.chamber_name || t.app.chamberName;
  const doctorSubtitle =
    lang === 'bn' ? chamber?.doctor_name_bn || t.app.doctorName : chamber?.doctor_name || t.app.doctorName;

  const switchMode = (mode: AuthMode) => {
    setAuthMode(mode);
    setServerError(null);
    setInfoNotice(null);
  };

  const cardTitle = pendingVerification
    ? t.auth.verifyTitle
    : authMode === 'register_doctor'
      ? !initialized
        ? t.auth.setupTitle
        : t.auth.doctorRegTitle
      : authMode === 'register_assistant'
        ? t.auth.assistantRegTitle
        : t.auth.loginTitle;

  const cardDescription = pendingVerification
    ? t.auth.verifySubtitle.replace('{email}', pendingVerification.email)
    : authMode === 'register_doctor'
      ? !initialized
        ? t.auth.setupSubtitle
        : t.auth.doctorRegSubtitle
      : authMode === 'register_assistant'
        ? t.auth.assistantRegSubtitle
        : t.auth.loginSubtitle;

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top minimal utility controls */}
      <header className="w-full max-w-5xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-teal-600/10 dark:bg-teal-400/10 text-teal-700 dark:text-teal-400 flex items-center justify-center">
            <Leaf className="h-5 w-5" />
          </div>
          <span className="font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {chamberTitle}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap font-bengali ${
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

      {/* Main Auth Container */}
      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {doctorSubtitle}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {t.app.qualifications} · {t.app.clinicSubtitle}
            </p>
          </div>

          <Card>
            <CardHeader className="space-y-3">
              {!pendingVerification && (
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      authMode === 'login'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {t.auth.tabSignIn}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register_doctor')}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      authMode === 'register_doctor'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {t.auth.tabRegisterDoctor}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register_assistant')}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      authMode === 'register_assistant'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {t.auth.tabRegisterAssistant}
                  </button>
                </div>
              )}

              <div>
                <CardTitle className="flex items-center gap-2">
                  {pendingVerification && <MailCheck className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
                  <span>{cardTitle}</span>
                </CardTitle>
                <CardDescription className="mt-1">{cardDescription}</CardDescription>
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

              {pendingVerification ? (
                <form onSubmit={verifyForm.handleSubmit(onVerifyOtpSubmit)} className="space-y-4" noValidate>
                  {pendingVerification.deliveryMode === 'preview' && pendingVerification.previewCode && (
                    <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 p-3 space-y-1">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        {t.auth.previewOtpTitle}
                      </p>
                      <p className="text-xs text-amber-800/90 dark:text-amber-300/80">
                        {t.auth.previewOtpDesc}
                      </p>
                      <p className="text-lg font-mono-tabular font-bold tracking-widest text-teal-700 dark:text-teal-300 pt-0.5">
                        {pendingVerification.previewCode}
                      </p>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="verify-otp-code">{t.auth.otpLabel}</Label>
                    <Input
                      id="verify-otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder={t.auth.otpPlaceholder}
                      className="text-center font-mono-tabular text-lg tracking-[0.35em]"
                      {...verifyForm.register('code')}
                    />
                    {verifyForm.formState.errors.code && (
                      <p className="text-xs text-red-600 dark:text-red-400">
                        {verifyForm.formState.errors.code.message}
                      </p>
                    )}
                  </div>

                  <Button type="submit" className="w-full" disabled={verifyForm.formState.isSubmitting}>
                    {verifyForm.formState.isSubmitting ? t.auth.verifyingBtn : t.auth.verifyBtn}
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
                      onClick={() => {
                        setPendingVerification(null);
                        switchMode('login');
                      }}
                    >
                      {t.auth.backToSignIn}
                    </Button>
                  </div>
                </form>
              ) : authMode === 'login' ? (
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
                    <Label htmlFor="login-password">{t.auth.passwordLabel}</Label>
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

                  <Button type="submit" className="w-full" disabled={loginForm.formState.isSubmitting}>
                    {loginForm.formState.isSubmitting ? t.auth.signingIn : t.auth.signInBtn}
                  </Button>
                </form>
              ) : authMode === 'register_doctor' ? (
                <form onSubmit={doctorForm.handleSubmit(onDoctorRegisterSubmit)} className="space-y-4" noValidate>
                  {initialized && (
                    <div className="rounded-lg border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 p-3 flex items-start gap-2.5">
                      <Stethoscope className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-xs">
                        <p className="font-medium text-teal-900 dark:text-teal-200">{t.auth.doctorReplaceTitle}</p>
                        <p className="text-teal-800/80 dark:text-teal-300/80 leading-relaxed">
                          {t.auth.doctorReplaceDesc.replace('{email}', doctorEmailHint || 'doctor')}
                        </p>
                      </div>
                    </div>
                  )}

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
                    <div className="flex items-center justify-between">
                      <Label htmlFor="doc-reg-password">{t.auth.passwordLabel}</Label>
                      <span className="text-xs text-slate-400 dark:text-slate-500">{t.auth.passwordHint}</span>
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

                  {initialized ? (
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
                  ) : (
                    <>
                      <Separator className="my-2" />

                      <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeReceptionist}
                          onChange={(e) => {
                            setIncludeReceptionist(e.target.checked);
                            doctorForm.setValue('includeReceptionist', e.target.checked);
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                        />
                        <span>{t.auth.addReceptionistToggle}</span>
                      </label>

                      {includeReceptionist && (
                        <div className="space-y-3 pt-1">
                          <div className="space-y-1.5">
                            <Label htmlFor="rec-name">{t.auth.receptionistNameLabel}</Label>
                            <Input id="rec-name" type="text" {...doctorForm.register('receptionistName')} />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="rec-email">{t.auth.receptionistEmailLabel}</Label>
                            <Input
                              id="rec-email"
                              type="email"
                              placeholder="desk@chamber.com"
                              {...doctorForm.register('receptionistEmail')}
                            />
                            {doctorForm.formState.errors.receptionistEmail && (
                              <p className="text-xs text-red-600 dark:text-red-400">
                                {doctorForm.formState.errors.receptionistEmail.message}
                              </p>
                            )}
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="rec-password">{t.auth.receptionistPasswordLabel}</Label>
                            <Input
                              id="rec-password"
                              type={showPassword ? 'text' : 'password'}
                              {...doctorForm.register('receptionistPassword')}
                            />
                            {doctorForm.formState.errors.receptionistPassword && (
                              <p className="text-xs text-red-600 dark:text-red-400">
                                {doctorForm.formState.errors.receptionistPassword.message}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  <Button type="submit" className="w-full" disabled={doctorForm.formState.isSubmitting}>
                    {doctorForm.formState.isSubmitting
                      ? t.auth.registeringDoctor
                      : initialized
                        ? t.auth.updateDoctorBtn
                        : t.auth.registerDoctorBtn}
                  </Button>
                </form>
              ) : !initialized ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 text-center space-y-2.5">
                  <div className="mx-auto h-10 w-10 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                    <Lock className="h-4 w-4" />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.auth.assistantRequiresDoctor}
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => switchMode('register_doctor')}>
                    {t.auth.goToDoctorReg}
                  </Button>
                </div>
              ) : hasAssistant ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 text-center space-y-2.5">
                  <div className="mx-auto h-10 w-10 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                    <Lock className="h-4 w-4" />
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {t.auth.assistantSlotTakenTitle}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.auth.assistantSlotTakenDesc}
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => switchMode('login')} className="mt-1">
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
                    <div className="flex items-center justify-between">
                      <Label htmlFor="reg-asst-password">{t.auth.passwordLabel}</Label>
                      <span className="text-xs text-slate-400 dark:text-slate-500">{t.auth.passwordHint}</span>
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

                  <Button type="submit" className="w-full" disabled={assistantForm.formState.isSubmitting}>
                    {assistantForm.formState.isSubmitting ? t.auth.registeringAssistant : t.auth.registerAssistantBtn}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <p className="flex items-start justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 text-center px-2">
            <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
            <span>{t.auth.securityNote}</span>
          </p>
        </div>
      </main>
    </div>
  );
}
