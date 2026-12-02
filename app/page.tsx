"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";
import { archiveApplication, createPendingApplication, downloadDocument, loadApplications, recordFinalDecision, removePendingDocument, saveCorrections, uploadDocuments } from "@/lib/application-persistence";
import type { ApplicationRecord, Status, StoredDocument } from "@/lib/application-persistence";
import { Archive, Check, CheckCircle2, ClipboardCopy, FileText, LoaderCircle, LogOut, ShieldCheck, Upload, X } from "lucide-react";
import { evidenceFindings, Extraction, Finding, summarySchema } from "@/lib/document-verification";
import type { z } from "zod";

type Language = "te" | "en";
const languageKey = "dhruva-language";
const acceptedTypes = ["application/pdf", "image/jpeg", "image/png"];
const maxFile = 10 * 1024 * 1024;
const maxTotal = 30 * 1024 * 1024;

const text = {
  te: {
    brand: "ధృవ AI", dashboard: "అధికారి డ్యాష్‌బోర్డ్", heading: "విద్యుత్ వినియోగదారు పేరు మార్పు", description: "ఆస్తి కొనుగోలు ఆధారంగా ప్రాథమిక పత్రాల పరిశీలన కార్యప్రవాహం.", logout: "లాగ్ అవుట్",
    total: "మొత్తం దరఖాస్తులు", pending: "పెండింగ్", approved: "ఆమోదించినవి", returned: "సవరణకు పంపినవి", rejected: "తిరస్కరించినవి",
    intake: "దరఖాస్తు నమోదు", verification: "ఆధారాల పరిశీలన", final: "తుది నిర్ణయం", uploadTitle: "పత్రాలను ఎంచుకోండి లేదా ఇక్కడకు లాగండి", uploadHint: "PDF, JPG, JPEG లేదా PNG · ఒక్కో ఫైల్ 10 MB వరకు · మొత్తం 30 MB వరకు", choose: "ఫైళ్లను ఎంచుకోండి", analyze: "AI తో విశ్లేషించండి", analyzing: "విశ్లేషిస్తోంది…", retry: "మళ్లీ ప్రయత్నించండి", download: "డౌన్‌లోడ్ చేయండి",
    extracted: "తీసుకున్న సమాచారం", classifications: "పత్రాల వర్గీకరణ", finding: "పరిశీలన ఫలితాలు", field: "నియమం", values: "విలువలు", result: "ఫలితం", evidence: "AI ఆధారాల వివరణ", fallback: "నియమాల ఆధారంగా వివరణ అందుబాటులో ఉంది.", confirm: "ఆధారాల ఫలితాలను నేను సమీక్షించాను మరియు సవరణలను నిర్ధారించాను.", continue: "కొనసాగించండి",
    assessment: "AI తుది పరిశీలన", preliminary: "ఆమోదం కేవలం ప్రాథమిక పత్రాల పరిశీలన మాత్రమే; ఇది యాజమాన్యాన్ని లేదా పత్రాల ప్రామాణికతను నిర్ధారించదు.", blocked: "ఆమోదాన్ని నిరోధిస్తున్న నియమాలు", ready: "ప్రాథమిక ఆమోదానికి కీలక నియమాలు సిద్ధంగా ఉన్నాయి.", approve: "ప్రాథమికంగా ఆమోదించండి", return: "సవరణకు పంపండి", reject: "తిరస్కరించండి", message: "దరఖాస్తుదారునికి సందేశం", record: "నిర్ణయాన్ని నమోదు చేయండి", saving: "నమోదు చేస్తోంది…", approvedMessage: "అధికారి సమీక్ష తర్వాత ప్రాథమిక పత్రాల పరిశీలన ఆమోదించబడింది. ఇది యాజమాన్యాన్ని లేదా పత్రాల ప్రామాణికతను నిర్ధారించదు.", returnMessage: "దయచేసి ఈ ఆధారాలను సరిచేయండి లేదా స్పష్టం చేయండి: ", rejectMessage: "అధికారి పరిష్కరించని ఆధారాలను గుర్తించారు: ", rejectionRequired: "తిరస్కరణకు ఆధారమైన కారణాలను అధికారి నమోదు చేయాలి.", invalidFiles: "PDF, JPG, JPEG లేదా PNG ఫైళ్లు మాత్రమే అనుమతించబడతాయి; ఒక్కో ఫైల్ 10 MB, మొత్తం 30 MB వరకు.",
    recent: "ఇటీవలి దరఖాస్తులు", history: "దరఖాస్తు చరిత్ర", attention: "శ్రద్ధ అవసరం", applicationId: "దరఖాస్తు ఐడి", applicant: "దరఖాస్తుదారు", service: "సర్వీస్ నంబర్", status: "స్థితి", updated: "నవీకరించిన సమయం", actions: "చర్యలు", viewEdit: "చూడండి / సవరించండి", archive: "భద్రపరచండి", copy: "సందేశాన్ని కాపీ చేయండి", none: "ఇంకా దరఖాస్తులు లేవు.", unknown: "తెలియదు", match: "సరిపోలింది", mismatch: "భిన్నం", missing: "లభించలేదు", review: "సమీక్షించండి",
    currentConsumer: "ప్రస్తుత వినియోగదారు", proposedConsumer: "ప్రతిపాదిత వినియోగదారు", transferReason: "పేరు మార్పు కారణం", requestedService: "అభ్యర్థించిన సేవ", applicationService: "దరఖాస్తు సర్వీస్ నంబర్", billService: "బిల్లు సర్వీస్ నంబర్", propertyPurchaser: "ఆస్తి కొనుగోలుదారు", supplyAddress: "విద్యుత్ సరఫరా చిరునామా", residentialAddress: "నివాస చిరునామా", propertyAddress: "ఆస్తి చిరునామా",
    event: { intake: "దరఖాస్తు నమోదు ప్రారంభమైంది; ఫైళ్లు స్థానికంగా నిల్వ చేయబడవు.", analysis: "AI పత్ర విశ్లేషణ పూర్తయింది.", corrections: "అధికారి సవరణలు మరియు ఆధారాల పరిశీలన నిర్ధారించబడ్డాయి.", decision: "అధికారి నిర్ణయం నమోదు చేశారు", archived: "దరఖాస్తు భద్రపరచబడింది." },
  },
  en: {
    brand: "Dhruva AI", dashboard: "Officer dashboard", heading: "Electricity consumer name transfer", description: "Preliminary document-scrutiny workflow for a property-purchase transfer.", logout: "Log out",
    total: "Total applications", pending: "Pending", approved: "Approved", returned: "Returned", rejected: "Rejected",
    intake: "Application intake", verification: "Evidence verification", final: "Final decision", uploadTitle: "Choose or drop documents here", uploadHint: "PDF, JPG, JPEG or PNG · 10 MB per file · 30 MB total", choose: "Choose files", analyze: "Analyze with AI", analyzing: "Analyzing…", retry: "Retry", download: "Download",
    extracted: "Extracted information", classifications: "Document classification", finding: "Verification findings", field: "Rule", values: "Values", result: "Result", evidence: "AI evidence explanation", fallback: "A rule-based explanation is available from the verification findings.", confirm: "I have reviewed the evidence findings and confirmed any corrections.", continue: "Continue",
    assessment: "AI final assessment", preliminary: "Approval represents preliminary document scrutiny only; it does not establish ownership or document authenticity.", blocked: "Rules blocking approval", ready: "Critical rules are ready for preliminary approval.", approve: "Approve preliminarily", return: "Return for correction", reject: "Reject", message: "Applicant-facing message", record: "Record decision", saving: "Recording…", approvedMessage: "Preliminary document scrutiny has been approved after officer review. This does not establish ownership or document authenticity.", returnMessage: "Please correct or clarify: ", rejectMessage: "The officer found unresolved evidence: ", rejectionRequired: "Officer must enter evidence-based grounds before rejection.", invalidFiles: "Only PDF, JPG, JPEG, or PNG files up to 10 MB each and 30 MB in total are accepted.",
    recent: "Recent applications", history: "Application history", attention: "Needs attention", applicationId: "Application ID", applicant: "Applicant", service: "Service number", status: "Status", updated: "Updated", actions: "Actions", viewEdit: "View / Edit", archive: "Archive", copy: "Copy message", none: "No applications have been recorded yet.", unknown: "Unknown", match: "Match", mismatch: "Mismatch", missing: "Missing", review: "Review",
    currentConsumer: "Current consumer", proposedConsumer: "Proposed consumer", transferReason: "Transfer reason", requestedService: "Requested service", applicationService: "Application service number", billService: "Bill service number", propertyPurchaser: "Property purchaser", supplyAddress: "Electricity supply address", residentialAddress: "Residential address", propertyAddress: "Property address",
    event: { intake: "Application intake started; uploaded files are not stored locally.", analysis: "AI document analysis completed.", corrections: "Officer corrections and evidence review confirmed.", decision: "Officer decision recorded", archived: "Application archived." },
  },
} as const;

function fallbackExplanation(findings: ReturnType<typeof evidenceFindings>) { const unresolved = findings.filter((finding) => finding.critical && finding.state !== "match"); return unresolved.length ? unresolved.map((finding) => `${finding.label}: ${finding.explanation}`).join(" ") : "All critical deterministic checks currently match."; }
function formatTimestamp(value: string, language: Language) { return new Intl.DateTimeFormat(language === "te" ? "te-IN" : "en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
function applicationNeedsAttention(record: ApplicationRecord) { return record.status === "pending" && Boolean(record.data && evidenceFindings(record.data).some((finding) => finding.critical && finding.state !== "match")); }

export default function Home() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [language, setLanguage] = useState<Language>("te");
  const [records, setRecords] = useState<ApplicationRecord[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stage, setStage] = useState(1);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [data, setData] = useState<Extraction | null>(null);
  const [analysis, setAnalysis] = useState<z.infer<typeof summarySchema> | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [decision, setDecision] = useState<Status | "">("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const t = text[language];

  const refreshRecords = useCallback(async () => {
    const saved = await loadApplications();
    setRecords(saved);
  }, []);

  useEffect(() => {
    let active = true;
    const storedLanguage = localStorage.getItem(languageKey);
    if (storedLanguage === "en" || storedLanguage === "te") setLanguage(storedLanguage);
    void (async () => {
      try {
        const result = await createClient().auth.getUser();
        if (!active) return;
        if (!result.data.user) { router.replace("/login"); return; }
        await refreshRecords();
        localStorage.removeItem("dhruva-synthetic-records");
        if (!active) return;
        setAuthorized(true); setHydrated(true);
      } catch { if (active) { setError("Unable to load saved applications."); setAuthorized(true); setHydrated(true); } }
    })();
    return () => { active = false; };
  }, [refreshRecords, router]);

  const switchLanguage = () => setLanguage((current) => { const next = current === "te" ? "en" : "te"; localStorage.setItem(languageKey, next); return next; });
  const logout = async () => { await createClient().auth.signOut(); setDocuments([]); setData(null); setAnalysis(null); router.replace("/login"); router.refresh(); };
  const reset = () => { setSelectedId(null); setStage(1); setDocuments([]); setData(null); setAnalysis(null); setConfirmed(false); setDecision(""); setMessage(""); setError(""); };

  const ensureIntake = async () => {
    if (selectedId) return selectedId;
    const id = await createPendingApplication();
    setSelectedId(id); await refreshRecords(); return id;
  };
  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const next = Array.from(list);
    if (next.some((file) => !acceptedTypes.includes(file.type) || !file.size || file.size > maxFile) || next.reduce((total, file) => total + file.size, 0) > maxTotal) { setError(t.invalidFiles); return; }
    setBusy(true);
    try { const applicationId = await ensureIntake(); const uploaded = await uploadDocuments(applicationId, next); setDocuments((current) => [...current.filter((document) => !uploaded.some((saved) => saved.id === document.id)), ...uploaded]); await refreshRecords(); setError(""); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to upload documents."); }
    finally { setBusy(false); }
  };
  const requestSummary = async (applicationId: string | Extraction | null = selectedId) => {
    const savedApplicationId = typeof applicationId === "string" ? applicationId : selectedId;
    try {
      const response = await fetch("/api/generate-summary", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId: savedApplicationId }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || "Summary generation failed.");
      const parsed = summarySchema.parse(body); setAnalysis(parsed);
      if (savedApplicationId) await refreshRecords();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "AI summary unavailable."); }
  };
  const analyze = async () => {
    const uploadedIds = documents.filter((document) => document.storageState === "uploaded").map((document) => document.id);
    if (!uploadedIds.length) return; setBusy(true); setError("");
    try {
      const applicationId = await ensureIntake();
      const response = await fetch("/api/verify-documents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId, documentIds: uploadedIds }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || "Document analysis failed.");
      const extraction = body.extraction as Extraction; setData(extraction); setStage(2);
      await refreshRecords(); await requestSummary(applicationId);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Document analysis failed."); } finally { setBusy(false); }
  };
  const findings = data ? evidenceFindings(data) : [];
  const blocked = findings.filter((finding) => finding.critical && finding.state !== "match");
  const chooseDecision = (choice: Status) => {
    setDecision(choice);
    if (choice === "approved") setMessage(t.approvedMessage);
    if (choice === "returned") setMessage(analysis?.suggestedCorrectionReason || `${t.returnMessage}${blocked.map((finding) => finding.label).join(", ") || t.classifications}.`);
    if (choice === "rejected") setMessage(blocked.length ? `${t.rejectMessage}${blocked.map((finding) => finding.label).join(", ")}.` : t.rejectionRequired);
  };
  const confirmEvidence = async (checked: boolean) => {
    setConfirmed(checked);
    if (checked && data && selectedId) {
      try { await saveCorrections(selectedId, data); await refreshRecords(); }
      catch (caught) { setConfirmed(false); setError(caught instanceof Error ? caught.message : "Unable to save officer corrections."); }
    }
  };
  const recordDecision = async () => {
    if (!selectedId || !data || !decision || !message.trim() || saving) return;
    setSaving(true);
    try { await recordFinalDecision(selectedId, decision as Exclude<Status, "pending">, message.trim()); await refreshRecords(); reset(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to record the final decision."); }
    finally { setSaving(false); }
  };
  const removeDocument = async (document: StoredDocument) => { if (!selectedId) return; try { await removePendingDocument(selectedId, document); setDocuments((current) => current.filter((item) => item.id !== document.id)); await refreshRecords(); } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to remove document."); } };
  const openRecord = (record: ApplicationRecord) => { setSelectedId(record.id); setDocuments(record.documents); setData(record.data || null); setAnalysis(record.analysis || null); setConfirmed(Boolean(record.data)); setDecision(record.status === "pending" ? "" : record.status); setMessage(record.message || ""); setStage(record.data ? record.workflowStage : 1); setError(""); };
  const archive = async (id: string) => { try { await archiveApplication(id); await refreshRecords(); } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to archive the application."); } };
  const visibleRecords = useMemo(() => records.filter((record) => !record.archived).sort((left, right) => Number(applicationNeedsAttention(right)) - Number(applicationNeedsAttention(left)) || Number(right.status === "pending") - Number(left.status === "pending") || new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()), [records]);
  const counts = useMemo(() => { const active = records.filter((record) => !record.archived); return { total: active.length, pending: active.filter((record) => record.status === "pending").length, approved: active.filter((record) => record.status === "approved").length, returned: active.filter((record) => record.status === "returned").length, rejected: active.filter((record) => record.status === "rejected").length }; }, [records]);
  const selected = records.find((record) => record.id === selectedId);
  const isCompleted = Boolean(selected && selected.status !== "pending");
  if (!authorized || !hydrated) return null;

  return <main className="min-h-screen bg-slate-100">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6"><div className="flex items-center gap-2"><span className="brand-mark flex h-9 w-9">ధ</span><span><b>{t.brand}</b><small className="block text-slate-500">Dhruva AI</small></span></div><div className="flex gap-2"><button className="lang-toggle" onClick={switchLanguage}>{language === "te" ? "EN" : "తె"}</button><button className="icon-button" onClick={logout}><LogOut size={17}/>{t.logout}</button></div></div></header>
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <section className="mb-5"><p className="eyebrow">{t.dashboard}</p><h1 className="text-2xl font-semibold">{t.heading}</h1><p className="text-slate-500">{t.description}</p></section>
      <div className="stats"><Stat label={t.total} value={counts.total}/><Stat label={t.pending} value={counts.pending}/><Stat label={t.approved} value={counts.approved}/><Stat label={t.returned} value={counts.returned}/><Stat label={t.rejected} value={counts.rejected}/></div>
      <section className="panel mt-5"><nav className="stages">{[t.intake, t.verification, t.final].map((label, index) => <button key={label} disabled={index + 1 > stage} onClick={() => setStage(index + 1)} className={stage === index + 1 ? "active" : stage > index + 1 ? "done" : ""}><span>{stage > index + 1 ? <Check size={15}/> : index + 1}</span>{label}</button>)}</nav><div className="stage">
        {stage === 1 && <><h2>{t.intake}</h2><p className="muted">{t.uploadHint}</p><label className="upload-box" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (!isCompleted) void addFiles(event.dataTransfer.files); }}><Upload className="text-teal-700"/><b>{t.uploadTitle}</b><small>{t.uploadHint}</small><span className="secondary cursor-pointer"><Upload size={16}/>{t.choose}<input className="hidden" type="file" multiple accept=".pdf,.jpg,.jpeg,.png" disabled={isCompleted} onChange={(event: ChangeEvent<HTMLInputElement>) => void addFiles(event.target.files)}/></span></label>{documents.map((document) => <div className="selected-file mt-2" key={document.id}><FileText size={16}/><span>{document.filename}</span><button aria-label={`Remove ${document.filename}`} disabled={busy || isCompleted} onClick={() => void removeDocument(document)}><X size={16}/></button></div>)}<ErrorNotice message={error} retry={analyze} retryLabel={t.retry}/><button className="primary ml-auto mt-5" disabled={isCompleted || !documents.some((document) => document.storageState === "uploaded") || busy} onClick={analyze}>{busy ? <LoaderCircle className="animate-spin" size={18}/> : <ShieldCheck size={18}/>} {busy ? t.analyzing : t.analyze}</button></>}
        {stage === 2 && data && <><h2>{t.verification}</h2><p className="muted">{t.preliminary}</p><fieldset disabled={isCompleted}><h3 className="mt-4 font-semibold">{t.extracted}</h3><div className="details mt-3"><Editable label={t.requestedService} value={data.requestedService} onChange={(value) => setData({ ...data, requestedService: value || null })}/><Editable label={t.transferReason} value={data.transferReason} onChange={(value) => setData({ ...data, transferReason: value || null })}/><Editable label={t.currentConsumer} value={data.currentConsumerName} onChange={(value) => setData({ ...data, currentConsumerName: value || null })}/><Editable label={t.proposedConsumer} value={data.proposedConsumerName || data.applicantName} onChange={(value) => setData({ ...data, proposedConsumerName: value || null, applicantName: value || null })}/><Editable label={t.applicationService} value={data.applicationServiceNumber} onChange={(value) => setData({ ...data, applicationServiceNumber: value || null })}/><Editable label={t.billService} value={data.serviceNumber} onChange={(value) => setData({ ...data, serviceNumber: value || null })}/><Editable label={t.propertyPurchaser} value={data.propertyPurchaserName} onChange={(value) => setData({ ...data, propertyPurchaserName: value || null })}/><Editable label={t.supplyAddress} value={data.supplyAddress.fullAddress} onChange={(value) => setData({ ...data, supplyAddress: { ...data.supplyAddress, fullAddress: value || null } })}/><Editable label={t.residentialAddress} value={data.residentialAddress.fullAddress} onChange={(value) => setData({ ...data, residentialAddress: { ...data.residentialAddress, fullAddress: value || null } })}/><Editable label={t.propertyAddress} value={data.propertyAddress.fullAddress} onChange={(value) => setData({ ...data, propertyAddress: { ...data.propertyAddress, fullAddress: value || null } })}/></div></fieldset><h3 className="font-semibold">{t.classifications}</h3><div className="details mt-3">{data.documents.map((document) => <div key={`${document.id}-${document.filename}`}><dt>{document.category}</dt><dd>{document.filename}{document.reference ? ` · ${document.reference}` : ""} {documents.find((saved) => saved.id === document.id)?.storageState === "uploaded" && <button className="secondary ml-2" onClick={() => void downloadDocument(documents.find((saved) => saved.id === document.id)!)}>{t.download}</button>}</dd></div>)}</div><h3 className="font-semibold">{t.finding}</h3><Findings rows={findings} language={language}/><section className="notice"><div><b>{t.evidence}</b><p className="mt-1">{analysis ? (language === "te" ? analysis.telugu : analysis.english) : fallbackExplanation(findings)}</p></div></section><ErrorNotice message={error} retry={() => requestSummary(data)} retryLabel={t.retry}/><label className="sample-option"><input type="checkbox" disabled={isCompleted} checked={confirmed} onChange={(event) => void confirmEvidence(event.target.checked)}/>{t.confirm}</label><button className="primary ml-auto mt-4" disabled={isCompleted || !confirmed} onClick={() => setStage(3)}>{t.continue}</button></>}
        {stage === 3 && data && <><h2>{t.final}</h2><section className="notice"><div><b>{t.assessment}</b><p className="mt-1">{analysis ? (language === "te" ? analysis.telugu : analysis.english) : fallbackExplanation(findings)}</p></div></section><p className="muted">{t.preliminary}</p>{blocked.length ? <section className="error"><span><b>{t.blocked}:</b> {blocked.map((finding) => finding.label).join(", ")}</span></section> : <p className="muted">{t.ready}</p>}<div className="actions"><button disabled={isCompleted || !confirmed || !!blocked.length} className={`approve ${decision === "approved" ? "selected" : ""}`} onClick={() => chooseDecision("approved")}><CheckCircle2 size={18}/>{t.approve}</button><button disabled={isCompleted} className={`return ${decision === "returned" ? "selected" : ""}`} onClick={() => chooseDecision("returned")}>{t.return}</button><button disabled={isCompleted} className={`reject ${decision === "rejected" ? "selected" : ""}`} onClick={() => chooseDecision("rejected")}>{t.reject}</button></div>{decision && <label className="mt-4">{t.message}<textarea readOnly={isCompleted} value={message} onChange={(event) => setMessage(event.target.value)}/></label>}<button className="primary ml-auto mt-4" disabled={isCompleted || !decision || !message.trim() || saving} onClick={recordDecision}>{saving && <LoaderCircle className="animate-spin" size={17}/>} {saving ? t.saving : t.record}</button></>}
      </div></section>
      <section className="panel mt-5"><div className="flex items-center justify-between p-4"><h2 className="font-semibold">{t.recent}</h2><span className="text-sm text-slate-500">{visibleRecords.length}</span></div><div className="table-wrap"><table><thead><tr><th>{t.applicationId}</th><th>{t.applicant}</th><th>{t.service}</th><th>{t.status}</th><th>{t.updated}</th><th>{t.actions}</th></tr></thead><tbody>{visibleRecords.map((record) => <tr key={record.id}><td>{record.id.slice(0, 8)}</td><td>{record.data?.applicantName || t.unknown}</td><td>{record.data?.serviceNumber || t.unknown}</td><td><StatusBadge status={record.status} label={t[record.status]}/>{applicationNeedsAttention(record) && <span className="status status-returned ml-2">{t.attention}</span>}</td><td>{formatTimestamp(record.updatedAt, language)}</td><td><div className="flex gap-2"><button className="secondary" onClick={() => openRecord(record)}>{t.viewEdit}</button>{record.message && <button className="secondary" aria-label={t.copy} onClick={() => navigator.clipboard.writeText(record.message || "")}><ClipboardCopy size={16}/></button>}<button className="secondary" aria-label={t.archive} onClick={() => archive(record.id)}><Archive size={16}/></button></div></td></tr>)}{!visibleRecords.length && <tr><td colSpan={6} className="text-center text-slate-500">{t.none}</td></tr>}</tbody></table></div></section>
      {selected && <section className="history"><h2>{t.history}</h2>{selected.history.map((item, index) => <p key={`${item.at}-${index}`}><span/> {formatTimestamp(item.at, language)} — {t.event[item.event]}{item.event === "decision" && item.decision ? `: ${t[item.decision]}` : ""}{item.detail ? ` — ${item.detail}` : ""}</p>)}</section>}
    </div>
  </main>;
}

function Stat({ label, value }: { label: string; value: number }) { return <div className="stat"><p>{label}</p><b>{value}</b></div>; }
function Editable({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string) => void }) { return <div><dt>{label}</dt><dd><input value={value || ""} onChange={(event) => onChange(event.target.value)}/></dd></div>; }
function StatusBadge({ status, label }: { status: Status; label: string }) { return <span className={`status status-${status}`}>{label}</span>; }
function ErrorNotice({ message, retry, retryLabel }: { message: string; retry: () => void; retryLabel: string }) { return message ? <div className="error"><span>{message}</span><button className="secondary" onClick={retry}>{retryLabel}</button></div> : null; }
function Findings({ rows, language }: { rows: ReturnType<typeof evidenceFindings>; language: Language }) { const t = text[language]; const labels: Record<string, string> = { "Requested service": t.requestedService, "Reason for transfer": t.transferReason, "Application service number / bill": `${t.applicationService} / ${t.billService}`, "Proposed consumer / applicant": t.proposedConsumer, "Applicant / property purchaser": `${t.applicant} / ${t.propertyPurchaser}`, "Property / supply address": `${t.propertyAddress} / ${t.supplyAddress}`, "Residential address": t.residentialAddress, "Four required documents": t.classifications }; const states: Record<Finding, string> = { match: t.match, mismatch: t.mismatch, missing: t.missing, review: t.review }; return <div className="table-wrap mt-3"><table><thead><tr><th>{t.field}</th><th>{t.values}</th><th>{t.result}</th></tr></thead><tbody>{rows.map((row) => <tr key={row.label}><td>{labels[row.label] || row.label}</td><td>{row.left || "—"} / {row.right || "—"}</td><td><span className={row.state === "match" ? "match" : "mismatch"}>{states[row.state]}</span></td></tr>)}</tbody></table></div>; }
