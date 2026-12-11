import React from 'react';
import { Leaf, Moon, ShieldCheck, Sun } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';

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
  const { chamber, signingIn, authError, signInWithGoogle } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const chamberTitle =
    lang === 'bn' ? chamber?.chamber_name_bn || t.app.chamberName : chamber?.chamber_name || t.app.chamberName;
  const doctorName =
    lang === 'bn' ? chamber?.doctor_name_bn || t.app.doctorName : chamber?.doctor_name || t.app.doctorName;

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
            <CardHeader className="space-y-1.5 pb-4">
              <CardTitle className="text-lg">
                {lang === 'bn' ? 'চেম্বারে প্রবেশ করুন' : 'Sign in to Chamber'}
              </CardTitle>
              <CardDescription>
                {lang === 'bn'
                  ? 'ডাক্তার বা অনুমোদিত অ্যাসিস্ট্যান্টের Google অ্যাকাউন্ট দিয়ে একবার সাইন ইন করলেই হবে — বারবার রেজিস্ট্রেশন লাগবে না।'
                  : 'Sign in once with your authorized Doctor or Assistant Google account. No repeated registration required.'}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {authError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                >
                  {authError}
                </div>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={signInWithGoogle}
                disabled={signingIn}
                className="w-full h-11 text-sm font-medium bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700"
              >
                <GoogleGlyph />
                <span>
                  {signingIn
                    ? lang === 'bn'
                      ? 'প্রবেশ করা হচ্ছে...'
                      : 'Signing in...'
                    : lang === 'bn'
                      ? 'Google দিয়ে সাইন ইন করুন'
                      : 'Continue with Google'}
                </span>
              </Button>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 px-3.5 py-3 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <p>
                  {lang === 'bn'
                    ? 'রোগীর সকল তথ্য ও প্রেসক্রিপশন সুরক্ষিত ক্লাউড ডেটাবেসে স্থায়ীভাবে সংরক্ষিত থাকে। শুধুমাত্র ডাক্তার ও ১ জন অ্যাসিস্ট্যান্ট প্রবেশ করতে পারবেন।'
                    : 'All patient records, prescriptions, and payments are securely saved in encrypted cloud storage, restricted to the Doctor and 1 authorized Assistant.'}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
