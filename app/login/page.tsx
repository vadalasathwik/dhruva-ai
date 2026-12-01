"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Eye, EyeOff, LoaderCircle, LogIn, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/browser";

type Language = "te" | "en";
const languageKey = "dhruva-language";
const copy = {
  te: {
    officer: "అధికారి లాగిన్", title: "విద్యుత్ వినియోగదారు పేరు మార్పు", description: "ఆస్తి కొనుగోలు కోసం ప్రాథమిక పత్రాల పరిశీలన కార్యప్రవాహానికి అధికారి ప్రవేశం.", email: "అధికారి ఇమెయిల్", password: "పాస్‌వర్డ్", show: "చూపించు", hide: "దాచు", signIn: "డ్యాష్‌బోర్డ్‌లో ప్రవేశించండి", signingIn: "ప్రవేశిస్తోంది…", authTitle: "అధీకృత అధికారి ప్రవేశం", auth: "మీ Supabase అధికారి ఖాతా ఇమెయిల్ మరియు పాస్‌వర్డ్‌ను ఉపయోగించండి.", disclaimer: "ప్రదర్శన కోసం మాత్రమే. ఇది ఉత్పత్తి ధృవీకరణ కాదు మరియు స్వయంచాలకంగా ఏ దరఖాస్తును ఆమోదించదు.", error: "కొనసాగడానికి ఇమెయిల్ మరియు పాస్‌వర్డ్ నమోదు చేయండి.", invalid: "ఇమెయిల్ లేదా పాస్‌వర్డ్ సరైనది కాదు. మళ్లీ ప్రయత్నించండి.", unconfirmed: "మీ ఇమెయిల్ నిర్ధారణ కోసం వేచి ఉంది.", unavailable: "లాగిన్ సేవ ప్రస్తుతం అందుబాటులో లేదు. తర్వాత ప్రయత్నించండి.", brandSub: "ప్రాథమిక పత్రాల పరిశీలన",
  },
  en: {
    officer: "Officer sign in", title: "Electricity consumer name transfer", description: "Officer access to the preliminary document-scrutiny workflow for a property-purchase transfer.", email: "Officer email", password: "Password", show: "Show", hide: "Hide", signIn: "Sign in to dashboard", signingIn: "Signing in…", authTitle: "Authorized officer access", auth: "Use the email and password for your Supabase officer account.", disclaimer: "Demonstration only. This is not production authentication and never automatically approves an application.", error: "Enter an email and password to continue.", invalid: "The email or password is incorrect. Please try again.", unconfirmed: "Your email is awaiting confirmation.", unavailable: "The sign-in service is currently unavailable. Please try again later.", brandSub: "Preliminary document scrutiny",
  },
} as const;

export default function LoginPage() {
  const router = useRouter();
  const [language, setLanguage] = useState<Language>("te");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const t = copy[language];

  useEffect(() => {
    let active = true;
    const stored = localStorage.getItem(languageKey);
    if (stored === "te" || stored === "en") setLanguage(stored);
    void (async () => {
      try { const result = await createClient().auth.getUser(); if (active && result.data.user) router.replace("/"); }
      catch { /* The login form will report provider errors when submitted. */ }
    })();
    return () => { active = false; };
  }, [router]);

  const switchLanguage = () => setLanguage((current) => {
    const next = current === "te" ? "en" : "te";
    localStorage.setItem(languageKey, next);
    return next;
  });
  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password.trim()) { setError(t.error); return; }
    setError(""); setLoading(true);
    try {
      const { error: signInError } = await createClient().auth.signInWithPassword({ email: username.trim(), password });
      if (signInError) {
        const message = signInError.message.toLowerCase();
        setError(message.includes("confirm") ? t.unconfirmed : message.includes("invalid") ? t.invalid : t.unavailable);
        return;
      }
      router.replace("/"); router.refresh();
    } catch { setError(t.unavailable); }
    finally { setLoading(false); }
  };

  return <main className="min-h-screen bg-slate-100">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6"><div className="flex items-center gap-2"><span className="brand-mark flex h-9 w-9">ధ</span><span><b>ధృవ AI</b><small className="block text-slate-500">Dhruva AI</small></span></div><button className="lang-toggle" onClick={switchLanguage}>{language === "te" ? "EN" : "తె"}</button></div></header>
    <div className="mx-auto flex min-h-[calc(100vh-65px)] max-w-6xl items-center px-4 py-10 sm:px-6"><div className="grid w-full items-center gap-8 lg:grid-cols-[1.1fr_.9fr]">
      <section className="max-w-xl"><p className="eyebrow">{t.brandSub}</p><h1 className="text-3xl font-semibold tracking-tight">{t.title}</h1><p className="mt-3 text-slate-600">{t.description}</p><div className="notice mt-6"><ShieldCheck size={18}/><p>{t.disclaimer}</p></div></section>
      <section className="panel w-full max-w-md justify-self-center p-6 sm:p-7"><p className="eyebrow">ధృవ AI</p><h2 className="text-2xl font-semibold">{t.officer}</h2><form className="mt-6" onSubmit={signIn}><label>{t.email}<input type="email" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} disabled={loading}/></label><label>{t.password}<span className="relative block"><input type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={loading}/><button type="button" className="password-toggle" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? t.hide : t.show}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button></span></label>{error && <div className="error"><AlertTriangle size={17}/><span>{error}</span></div>}<button className="primary mt-5 w-full" disabled={loading} type="submit">{loading ? <LoaderCircle className="animate-spin" size={18}/> : <LogIn size={18}/>} {loading ? t.signingIn : t.signIn}</button></form><div className="mt-5 rounded-lg bg-teal-50 p-3 text-sm text-teal-950"><b>{t.authTitle}</b><p className="mt-1">{t.auth}</p></div></section>
    </div></div>
  </main>;
}
