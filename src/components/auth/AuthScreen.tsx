import React, { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, Leaf, Moon, Sun } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type LoginValues = z.infer<typeof loginSchema>;
type RegisterValues = z.infer<typeof registerSchema>;
type AuthMode = 'login' | 'register';
type RoleChoice = 'doctor' | 'receptionist';

export function AuthScreen() {
  const { initialized, hasAssistant, chamber, login, registerDoctor, registerAssistant } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const [mode, setMode] = useState<AuthMode>(initialized === false ? 'register' : 'login');
  const [role, setRole] = useState<RoleChoice>('doctor');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const syncedInitRef = useRef(false);
  useEffect(() => {
    if (initialized === null || syncedInitRef.current) return;
    syncedInitRef.current = true;
    if (!initialized) {
      setMode('register');
      setRole('doctor');
    }
  }, [initialized]);

  const loginForm = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const registerForm = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMsg(null);
  };

  const switchRole = (nextRole: RoleChoice) => {
    setRole(nextRole);
    setErrorMsg(null);
    registerForm.clearErrors();
  };

  const onLoginSubmit = async (values: LoginValues) => {
    setErrorMsg(null);
    try {
      await login(values.email, values.password);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in.');
    }
  };

  const onRegisterSubmit = async (values: RegisterValues) => {
    setErrorMsg(null);
    try {
      if (role === 'doctor') {
        await registerDoctor(values);
      } else {
        await registerAssistant(values);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    }
  };

  const chamberTitle =
    lang === 'bn' ? chamber?.chamber_name_bn || t.app.chamberName : chamber?.chamber_name || t.app.chamberName;
  const doctorName =
    lang === 'bn' ? chamber?.doctor_name_bn || t.app.doctorName : chamber?.doctor_name || t.app.doctorName;

  const doctorSlotTaken = mode === 'register' && role === 'doctor' && Boolean(initialized);
  const assistantNeedsDoctor = mode === 'register' && role === 'receptionist' && !initialized;
  const assistantSlotTaken = mode === 'register' && role === 'receptionist' && Boolean(initialized) && hasAssistant;

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Minimal top bar */}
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

      {/* Centered clean Login & Registration card */}
      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-[420px] space-y-5">
          <div className="text-center space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {doctorName}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.app.qualifications} · {t.app.clinicSubtitle}
            </p>
          </div>

          <Card>
            <CardHeader className="space-y-4 pb-4">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`py-2 px-3 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    mode === 'login'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.auth.tabSignIn}
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`py-2 px-3 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    mode === 'register'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.auth.tabRegister}
                </button>
              </div>

              <div>
                <CardTitle className="text-lg">
                  {mode === 'login' ? t.auth.loginTitle : t.auth.tabRegister}
                </CardTitle>
                <CardDescription className="mt-1">
                  {mode === 'login'
                    ? t.auth.loginSubtitle
                    : role === 'doctor'
                      ? t.auth.doctorRegSubtitle
                      : t.auth.assistantRegSubtitle}
                </CardDescription>
              </div>
            </CardHeader>

            <CardContent>
              {errorMsg && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                >
                  {errorMsg}
                </div>
              )}

              {mode === 'login' ? (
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

                  <Button type="submit" className="w-full h-10" disabled={loginForm.formState.isSubmitting}>
                    {loginForm.formState.isSubmitting ? t.auth.signingIn : t.auth.signInBtn}
                  </Button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => switchRole('doctor')}
                      className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        role === 'doctor'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {t.auth.tabRegisterDoctor}
                    </button>
                    <button
                      type="button"
                      onClick={() => switchRole('receptionist')}
                      className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        role === 'receptionist'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {t.auth.tabRegisterAssistant}
                    </button>
                  </div>

                  {doctorSlotTaken ? (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 text-center space-y-3">
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        {t.auth.doctorReplaceTitle}
                      </p>
                      <Button type="button" size="sm" onClick={() => switchMode('login')}>
                        {t.auth.tabSignIn}
                      </Button>
                    </div>
                  ) : assistantNeedsDoctor ? (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 text-center space-y-3">
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {t.auth.assistantRequiresDoctor}
                      </p>
                      <Button type="button" size="sm" variant="outline" onClick={() => switchRole('doctor')}>
                        {t.auth.goToDoctorReg}
                      </Button>
                    </div>
                  ) : assistantSlotTaken ? (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 text-center space-y-3">
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        {t.auth.assistantSlotTakenTitle}
                      </p>
                      <Button type="button" size="sm" onClick={() => switchMode('login')}>
                        {t.auth.tabSignIn}
                      </Button>
                    </div>
                  ) : (
                    <form onSubmit={registerForm.handleSubmit(onRegisterSubmit)} className="space-y-4" noValidate>
                      <div className="space-y-1.5">
                        <Label htmlFor="reg-name">
                          {role === 'doctor' ? t.auth.fullNameLabel : t.auth.assistantFullNameLabel}
                        </Label>
                        <Input
                          id="reg-name"
                          type="text"
                          placeholder={role === 'doctor' ? 'Dr. Mazharul Islam Masud' : 'Sadia Rahman'}
                          {...registerForm.register('fullName')}
                        />
                        {registerForm.formState.errors.fullName && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {registerForm.formState.errors.fullName.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="reg-email">{t.auth.emailLabel}</Label>
                        <Input
                          id="reg-email"
                          type="email"
                          autoComplete="email"
                          placeholder={role === 'doctor' ? 'doctor@chamber.com' : 'assistant@chamber.com'}
                          {...registerForm.register('email')}
                        />
                        {registerForm.formState.errors.email && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {registerForm.formState.errors.email.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="reg-password">{t.auth.passwordLabel}</Label>
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            {t.auth.passwordHint}
                          </span>
                        </div>
                        <div className="relative">
                          <Input
                            id="reg-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            className="pr-10"
                            {...registerForm.register('password')}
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
                        {registerForm.formState.errors.password && (
                          <p className="text-xs text-red-600 dark:text-red-400">
                            {registerForm.formState.errors.password.message}
                          </p>
                        )}
                      </div>

                      <Button
                        type="submit"
                        className="w-full h-10"
                        disabled={registerForm.formState.isSubmitting}
                      >
                        {registerForm.formState.isSubmitting
                          ? role === 'doctor'
                            ? t.auth.registeringDoctor
                            : t.auth.registeringAssistant
                          : role === 'doctor'
                            ? t.auth.registerDoctorBtn
                            : t.auth.registerAssistantBtn}
                      </Button>
                    </form>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
