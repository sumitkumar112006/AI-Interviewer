import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useNavigate, useParams, useBlocker } from 'react-router-dom'
import { generateResumePdf, getInterviewReportById, updateResumeHtml, rewriteResumeSection, getActiveJob, getResumeSkillsComparison, calculateResumeAtsScore, getResumeAtsImprovements } from '../services/interview.api'
import { useInterview } from '../hooks/useInterview'
import { useAuth } from '../../Auth/hooks/useAuth'
import { useTemplate } from '../../Shared/context/TemplateContext'
import ShimmerLoading from '../../Shared/components/ShimmerLoading'
import Loading from '../Loading'
import ResumeEditor from '../components/ResumeEditor'
import ResumeSkillsWindow from '../components/ResumeSkillsWindow'
import { exportElementToPdf } from '../utils/exportToPdf'
import { sanitizeResumeHtml, parseAndSanitizeSnippet, isResumeEmpty, areHtmlContentsEqual } from '../utils/sanitizeResumeHtml'
import ConfirmModal from '../../Shared/components/ConfirmModal'
import UnsavedChangesModal from '../components/UnsavedChangesModal'
import { toast } from 'sonner'
import { ChevronDown, Check, LayoutTemplate } from 'lucide-react'
import { 
    parseSkillsFromHtml, 
    mergeSkills,
    compareResumeSkills 
} from '../utils/resumeSkillsManager'
import '../style/resume.scss'

// ── helper: normalise MongoDB ObjectId ────────────────────────────────────
function extractObjectId(value) {
    if (!value) return ''
    if (typeof value === 'string') return value
    if (typeof value === 'object' && '$oid' in value) return String(value.$oid ?? '').trim()
    return String(value).trim()
}

// ── helper: validate that resume HTML is healthy and non-empty ────────────
function isHealthyResumeHtml(html) {
    if (!html || typeof html !== 'string') return false
    const stripped = html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()
    // Reject 24-character hexadecimal IDs (MongoDB ObjectIds like 6a8365bd727464329cdbd674)
    if (/^[a-f0-9]{24}$/i.test(stripped)) return false
    // Reject empty or tiny fragments
    if (stripped.length < 30) return false
    return true
}

// ── Resume page ────────────────────────────────────────────────────────────
const Resume = () => {
    const { interviewId } = useParams()
    const navigate = useNavigate()
    const { report, loading, setLoading, getReoprtById, setReport, updateReportInList } = useInterview()
    const { user, fetchUsage } = useAuth()
    const { allTemplates, getTemplateById, resolveTemplateId } = useTemplate()
    const [runtimeTemplateId, setRuntimeTemplateId] = useState(() => resolveTemplateId(report?.resumeTemplate))
    const [isTemplateDropdownOpen, setIsTemplateDropdownOpen] = useState(false)
    const templateDropdownRef = useRef(null)

    useEffect(() => {
        if (report?.resumeTemplate) {
            setRuntimeTemplateId(resolveTemplateId(report.resumeTemplate))
        }
    }, [report?.resumeTemplate, resolveTemplateId])

    const activeTemplate = useMemo(
        () => getTemplateById(runtimeTemplateId),
        [getTemplateById, runtimeTemplateId]
    )

    const [error, setError]           = useState('')
    const [htmlContent, setHtmlContent] = useState('')
    const [resumeSkills, setResumeSkills] = useState([])
    const [dbLoading, setDbLoading]     = useState(true)
    const [aiGenerating, setAiGenerating] = useState(false)
    const [isDirty, setIsDirty]       = useState(false)
    const [saveLoading, setSaveLoading] = useState(false)
    const [printLoading, setPrintLoading] = useState(false)
    const [showEmptyModal, setShowEmptyModal] = useState(false)

    // ATS Score & Side Window state
    const [matchScore, setMatchScore] = useState(() => report?.matchScore ?? 85)

    const handleScoreUpdate = useCallback((newScore, extraUpdates = {}) => {
        if (typeof newScore !== 'number') return;
        setMatchScore(newScore);
        if (updateReportInList && interviewId) {
            updateReportInList(interviewId, { matchScore: newScore, ...extraUpdates });
        }
    }, [interviewId, updateReportInList]);

    const [atsBreakdown, setAtsBreakdown] = useState(() => report?.atsScoreBreakdown || null)
    const [atsImprovements, setAtsImprovements] = useState(null)
    const [atsLoading, setAtsLoading] = useState(false)
    const [fixingBulletKey, setFixingBulletKey] = useState(null)
    const [isSkillsWindowOpen, setIsSkillsWindowOpen] = useState(() => {
        try {
            return localStorage.getItem('resume_skills_window_open') === 'true'
        } catch {
            return false
        }
    })
    const [olderSkills, setOlderSkills] = useState([])
    const [skillsLoading, setSkillsLoading] = useState(false)

    // AI Copilot state
    const [isAiOpen, setIsAiOpen]     = useState(false)
    const [selectedText, setSelectedText] = useState('')
    const [chatMessages, setChatMessages] = useState([
        { id: 1, sender: 'ai', text: '👋 Hi! I\'m your AI Resume Copilot. Select any text in the editor, then send me instructions to refine it.' }
    ])
    const [chatInput, setChatInput]   = useState('')
    const [chatLoading, setChatLoading] = useState(false)

    const editorRef  = useRef(null)
    const chatEndRef = useRef(null)
    const atsDebounceTimerRef = useRef(null)
    const savedHtmlRef = useRef(null)
    const isDirtyRef = useRef(false)

    const setDirtyState = useCallback((dirty) => {
        isDirtyRef.current = dirty
        setIsDirty(dirty)
    }, [])

    const handleEditorReady = useCallback((normalizedInitialHtml) => {
        if (normalizedInitialHtml) {
            savedHtmlRef.current = normalizedInitialHtml
            setDirtyState(false)
        }
    }, [setDirtyState])

    // ── Load resume HTML with health validation & DB fallback ─────────────
    useEffect(() => {
        let mounted = true
        async function init() {
            setDbLoading(true)
            setError('')
            setHtmlContent('')

            // Clean up any legacy unencrypted plaintext resume drafts from browser storage
            try {
                localStorage.removeItem(`resume_draft_${interviewId}`);
                localStorage.removeItem(`resume_skills_${interviewId}`);
            } catch {}

            let cachedDraft = null;
            let cachedSkills = [];

            try {
                // 2. Fetch current report from database
                const fetched = await getReoprtById(interviewId)
                if (!mounted) return

                if (typeof fetched?.matchScore === 'number') {
                    handleScoreUpdate(fetched.matchScore)
                }
                if (fetched?.atsScoreBreakdown) {
                    setAtsBreakdown(fetched.atsScoreBreakdown)
                }

                // Determine initial skills array from DB report, local cache, or parsed HTML
                let currentSkills = cachedSkills
                if (Array.isArray(fetched?.resumeSkills) && fetched.resumeSkills.length > 0) {
                    currentSkills = mergeSkills(currentSkills, fetched.resumeSkills)
                } else {
                    const rawDoc = fetched?.generatedResumeHtml || cachedDraft || ''
                    const extracted = parseSkillsFromHtml(rawDoc)
                    if (extracted.length > 0) {
                        currentSkills = mergeSkills(currentSkills, extracted)
                    } else if (Array.isArray(fetched?.detectedSkills) && fetched.detectedSkills.length > 0) {
                        currentSkills = mergeSkills(currentSkills, fetched.detectedSkills.map(s => s.name))
                    }
                }

                if (mounted && currentSkills.length > 0) {
                    setResumeSkills(currentSkills)

                }

                // Extract older / original resume skills from report
                const rawOlder = Array.isArray(fetched?.older) && fetched.older.length > 0
                    ? fetched.older
                    : (Array.isArray(fetched?.olderSkills) && fetched.olderSkills.length > 0
                        ? fetched.olderSkills
                        : (Array.isArray(fetched?.originalSkills) ? fetched.originalSkills : []))
                if (mounted && rawOlder.length > 0) {
                    setOlderSkills(rawOlder)
                }

                // Asynchronously fetch canonical skills comparison from server
                getResumeSkillsComparison(interviewId).then(compRes => {
                    if (mounted && compRes?.skillsComparison) {
                        const sComp = compRes.skillsComparison
                        if (Array.isArray(sComp.originalSkills) && sComp.originalSkills.length > 0) {
                            setOlderSkills(sComp.originalSkills)
                        }
                    }
                }).catch(err => {
                    console.warn('[Resume] Initial skills comparison fetch notice:', err.message)
                })

                // Dynamically calculate and fetch the exact ATS score + live improvements in background
                setAtsLoading(true)
                const initialDocHtml = fetched?.generatedResumeHtml || cachedDraft
                calculateResumeAtsScore(interviewId, initialDocHtml)
                    .then(async (atsRes) => {
                        if (mounted && typeof atsRes?.matchScore === 'number') {
                            handleScoreUpdate(atsRes.matchScore, atsRes?.breakdown ? { atsScoreBreakdown: atsRes.breakdown } : {})
                        }
                        if (mounted && atsRes?.breakdown) {
                            setAtsBreakdown(atsRes.breakdown)
                        }
                        if (mounted && atsRes?.improvements) {
                            setAtsImprovements(atsRes.improvements)
                        } else if (mounted) {
                            const impRes = await getResumeAtsImprovements(interviewId, initialDocHtml)
                            if (mounted && impRes?.improvements) {
                                setAtsImprovements(impRes.improvements)
                            }
                        }
                    })
                    .catch(atsErr => {
                        console.warn('[Resume] Dynamic ATS score calculation notice:', atsErr.message)
                    })
                    .finally(() => {
                        if (mounted) setAtsLoading(false)
                    })

                // 3. Health check: Does DB already have a healthy generatedResumeHtml?
                if (isHealthyResumeHtml(fetched?.generatedResumeHtml)) {
                    const sanitized = sanitizeResumeHtml(fetched.generatedResumeHtml)
                    setHtmlContent(sanitized)
                    savedHtmlRef.current = sanitized
                    setDirtyState(false)
                    setDbLoading(false)
                    return
                }

                // 4. If DB generatedResumeHtml is missing or corrupted, but we have a healthy local draft:
                if (cachedDraft) {
                    const sanitizedDraft = sanitizeResumeHtml(cachedDraft)
                    setHtmlContent(sanitizedDraft)
                    savedHtmlRef.current = sanitizedDraft
                    setDirtyState(false)
                    setDbLoading(false)
                    // Sync this draft to the database
                    updateResumeHtml(interviewId, { generatedResumeHtml: cachedDraft, resumeSkills: currentSkills }).catch(err => {
                        console.warn('[Resume] Background draft recovery sync notice:', err.message)
                    })
                    return
                }

                // 5. Check if an active resume generation job is currently running on the server
                try {
                    const jobRes = await getActiveJob({ type: 'resume_html', resourceId: interviewId })
                    if (mounted && jobRes?.activeJob?.jobId) {
                        setDbLoading(false)
                        setAiGenerating(true)
                        const pollResult = await generateResumePdf(interviewId)
                        const reportWithHtml = pollResult?.interviewReport || pollResult
                        if (mounted && isHealthyResumeHtml(reportWithHtml?.generatedResumeHtml)) {
                            const sanitized = sanitizeResumeHtml(reportWithHtml.generatedResumeHtml)
                            setHtmlContent(sanitized)
                            const polledSkills = Array.isArray(reportWithHtml?.resumeSkills) && reportWithHtml.resumeSkills.length > 0
                                ? reportWithHtml.resumeSkills
                                : parseSkillsFromHtml(reportWithHtml.generatedResumeHtml)
                            if (polledSkills.length > 0) {
                                setResumeSkills(polledSkills)
                                
                            }
                            
                            if (fetchUsage) fetchUsage()
                        }
                        if (mounted) setAiGenerating(false)
                        return
                    }
                } catch (jobErr) {
                    console.warn('[Resume] Active job check notice:', jobErr.message)
                }

                // 6. If generatedResumeHtml is missing or unhealthy, trigger AI generation with force
                setDbLoading(false)
                setAiGenerating(true)
                const genRes = await generateResumePdf(interviewId, { force: true })
                const freshReport = genRes?.interviewReport || genRes
                if (mounted && isHealthyResumeHtml(freshReport?.generatedResumeHtml)) {
                    const sanitized = sanitizeResumeHtml(freshReport.generatedResumeHtml)
                    setHtmlContent(sanitized)
                    const freshSkills = Array.isArray(freshReport?.resumeSkills) && freshReport.resumeSkills.length > 0
                        ? freshReport.resumeSkills
                        : parseSkillsFromHtml(freshReport.generatedResumeHtml)
                    if (freshSkills.length > 0) {
                        setResumeSkills(freshSkills)
                        
                    }
                    
                    if (fetchUsage) fetchUsage()
                }
                if (mounted) setAiGenerating(false)

            } catch (err) {
                if (mounted) setError(err?.response?.data?.message || err?.message || 'Failed to load resume.')
                if (mounted) {
                    setDbLoading(false)
                    setAiGenerating(false)
                }
            }
        }
        init()
        return () => { mounted = false }
    }, [interviewId])

    // Scroll AI chat to bottom
    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, [chatMessages, chatLoading])

    // Listen to editor selection changes
    useEffect(() => {
        const onMouseUp = () => {
            const sel = window.getSelection()
            if (sel && sel.toString().trim().length > 3) {
                setSelectedText(sel.toString().trim())
            }
        }
        document.addEventListener('mouseup', onMouseUp, { passive: true })
        return () => document.removeEventListener('mouseup', onMouseUp)
    }, [])

    const displayTitle = useMemo(() => {
        if (!report) return 'Resume'
        return report.developerTitle || report?.Title || report?.title || 'Generated Resume'
    }, [report])

    // ── Toggle Skills Window ───────────────────────────────────────────────
    const toggleSkillsWindow = useCallback(() => {
        setIsSkillsWindowOpen(prev => {
            const next = !prev
            try {
                localStorage.setItem('resume_skills_window_open', String(next))
            } catch {}
            return next
        })
    }, [])

    // ── Live Reactive Skills Comparison Diff ───────────────────────────────
    const skillsDiff = useMemo(() => {
        return compareResumeSkills(olderSkills, resumeSkills)
    }, [olderSkills, resumeSkills])

    // ── Cleanup Debounce Timer on Unmount ─────────────────────────────────
    useEffect(() => {
        return () => {
            if (atsDebounceTimerRef.current) {
                clearTimeout(atsDebounceTimerRef.current)
            }
        }
    }, [])

    // ── Live ATS Score Recalculator (Debounced on keystroke / edit) ────────
    const triggerAtsRecalculation = useCallback((rawHtml) => {
        if (!interviewId) return
        const html = rawHtml || editorRef.current?.getHtml()
        if (!isHealthyResumeHtml(html)) return

        if (atsDebounceTimerRef.current) {
            clearTimeout(atsDebounceTimerRef.current)
        }

        atsDebounceTimerRef.current = setTimeout(async () => {
            setAtsLoading(true)
            try {
                const atsRes = await calculateResumeAtsScore(interviewId, html)
                if (typeof atsRes?.matchScore === 'number') {
                    handleScoreUpdate(atsRes.matchScore, atsRes?.breakdown ? { atsScoreBreakdown: atsRes.breakdown } : {})
                }
                if (atsRes?.breakdown) {
                    setAtsBreakdown(atsRes.breakdown)
                }
                if (atsRes?.improvements) {
                    setAtsImprovements(atsRes.improvements)
                } else {
                    const impRes = await getResumeAtsImprovements(interviewId, html)
                    if (impRes?.improvements) {
                        setAtsImprovements(impRes.improvements)
                    }
                }
            } catch (err) {
                console.warn('[Resume] Live ATS recalculation error:', err.message)
            } finally {
                setAtsLoading(false)
            }
        }, 750) // Responsive 750ms debounce
    }, [interviewId, handleScoreUpdate])

    // ── Missing ATS Keywords from JD Breakdown + Extracted Improvements ────
    const missingKeywords = useMemo(() => {
        const impMissing = Array.isArray(atsImprovements?.differencePanel?.notInResume)
            ? atsImprovements.differencePanel.notInResume.map(i => i?.name).filter(Boolean)
            : []
        if (!atsBreakdown && impMissing.length === 0) return []
        const skillsMissing = Array.isArray(atsBreakdown?.skillsMatch?.missing) ? atsBreakdown.skillsMatch.missing : []
        const kwMissing = Array.isArray(atsBreakdown?.keywordMatch?.missing) ? atsBreakdown.keywordMatch.missing : []

        const seen = new Set()
        const combined = []

        const addKw = (raw) => {
            if (!raw || typeof raw !== 'string') return
            const clean = raw.trim()
            const lower = clean.toLowerCase()
            if (clean.length < 2 || seen.has(lower)) return
            seen.add(lower)
            combined.push(clean)
        }

        // Prioritize ranked missing keywords from improvements extractor first, then engine breakdown
        impMissing.forEach(addKw)
        skillsMissing.forEach(addKw)
        kwMissing.forEach(addKw)

        const liveHtml = editorRef.current?.getHtml() || htmlContent || ''
        const liveLower = liveHtml.toLowerCase()
        return combined.filter(kw => !liveLower.includes(kw.toLowerCase()))
    }, [atsBreakdown, atsImprovements, htmlContent])

    // ── Targeted 1-Click AI Bullet Fix -> Inline Diff Preview in TipTap ────
    const handleFixWithAi = useCallback(async ({ key, targetText, instruction, action = 'make_ats' }) => {
        if (!targetText || fixingBulletKey) return
        setFixingBulletKey(key)
        try {
            const currentResumeHtml = editorRef.current?.getHtml() || htmlContent || ''
            const res = await rewriteResumeSection({
                selectedText: targetText,
                instruction,
                action,
                message: instruction,
                resourceId: interviewId,
                currentResumeHtml
            })
            if (fetchUsage) fetchUsage()
            const rewritten = res?.suggestedSnippet || res?.rewrittenText || ''
            if (rewritten) {
                window.dispatchEvent(new CustomEvent('kivi-show-diff', {
                    detail: {
                        diffData: {
                            targetText: res?.targetText || targetText,
                            replacementHtml: rewritten
                        }
                    }
                }))
                toast.info('AI suggestion ready in editor — review and click ✓ to apply.')
            } else {
                toast.error('Could not generate an inline rewrite for this bullet.')
            }
        } catch (err) {
            console.warn('[Resume] Inline AI rewrite failed:', err?.message || err)
            toast.error(err?.response?.data?.message || 'AI rewrite failed. Please try again.')
        } finally {
            setFixingBulletKey(null)
        }
    }, [fixingBulletKey, htmlContent, interviewId, fetchUsage])

    // ── 1-Click Missing Keyword Inserter ───────────────────────────────────
    const handleInsertKeyword = useCallback((kw) => {
        if (!kw || !editorRef.current) return
        const cleanKw = kw.trim()
        if (!cleanKw) return

        let inserted = false

        // 1. If editor is currently focused, insert directly at user cursor/selection
        if (editorRef.current.isFocused && editorRef.current.isFocused()) {
            editorRef.current.insertContent(` <strong>${cleanKw}</strong>, `)
            inserted = true
        } else {
            // 2. Intelligent section injection into Skills section
            const currentHtml = editorRef.current.getHtml() || htmlContent || ''

            const skillsHeadingRegex = /(<(?:h[1-6]|p|strong)[^>]*>(?:technical\s+|core\s+)?skills(?:[^<]*)<\/(?:h[1-6]|p|strong)>\s*<p[^>]*>)([\s\S]*?)(<\/p>)/i
            const match = currentHtml.match(skillsHeadingRegex)
            if (match) {
                const [fullMatch, startTag, innerContent, endTag] = match
                const needsComma = innerContent.trim().length > 0 && !innerContent.trim().endsWith(',') && !innerContent.trim().endsWith(':')
                const updatedSkillsSection = `${startTag}${innerContent.trimEnd()}${needsComma ? ', ' : ' '}<strong>${cleanKw}</strong>${endTag}`
                const newFullHtml = currentHtml.replace(fullMatch, updatedSkillsSection)
                editorRef.current.setContent(newFullHtml)
                inserted = true
            } else {
                const anySkillsRegex = /(<strong>\s*(?:Languages|Frameworks|Tools|Technologies|Skills|Technical Skills)\s*:?\s*<\/strong>\s*)([^<]*)(<\/p>)/i
                const match2 = currentHtml.match(anySkillsRegex)
                if (match2) {
                    const [fullMatch2, prefix, text, end] = match2
                    const needsComma = text.trim().length > 0 && !text.trim().endsWith(',')
                    const updated = `${prefix}${text.trimEnd()}${needsComma ? ', ' : ' '}<strong>${cleanKw}</strong>${end}`
                    const newFullHtml = currentHtml.replace(fullMatch2, updated)
                    editorRef.current.setContent(newFullHtml)
                    inserted = true
                } else {
                    editorRef.current.insertContent(` <strong>${cleanKw}</strong>, `)
                    inserted = true
                }
            }
        }

        if (inserted) {
            setDirtyState(true)
            setResumeSkills(prev => {
                const next = mergeSkills(prev, [cleanKw])
                
                return next
            })

            const updatedHtml = editorRef.current.getHtml()
            triggerAtsRecalculation(updatedHtml)

            setSaveNotification({
                message: `✨ Injected "${cleanKw}" into resume! ATS score recalculating…`,
                type: 'auto'
            })
            setTimeout(() => setSaveNotification(null), 3500)
        }
    }, [htmlContent, interviewId, triggerAtsRecalculation])

    // ── Unified Save & Auto-Save Function ──────────────────────────────────
    const saveResumeChanges = useCallback(async (isAuto = false, isLeaving = false) => {
        if (!editorRef.current) return false
        const html = editorRef.current.getHtml()
        if (isResumeEmpty(html)) {
            if (!isAuto) {
                setShowEmptyModal(true)
            }
            return false
        }
        if (!isHealthyResumeHtml(html)) return false

        if (atsDebounceTimerRef.current) {
            clearTimeout(atsDebounceTimerRef.current)
        }

        if (!isAuto) {
            setSaveLoading(true)
        }
        setError('')

        try {
            const res = await updateResumeHtml(interviewId, { 
                generatedResumeHtml: html,
                resumeSkills,
                resumeTemplate: activeTemplate.id
            })
            if (res?.interviewReport && setReport) {
                setReport(res.interviewReport)
            }
            if (typeof res?.matchScore === 'number') {
                handleScoreUpdate(res.matchScore)
            } else if (typeof res?.interviewReport?.matchScore === 'number') {
                handleScoreUpdate(res.interviewReport.matchScore)
            }
            if (res?.breakdown) {
                setAtsBreakdown(res.breakdown)
            } else if (res?.interviewReport?.atsScoreBreakdown) {
                setAtsBreakdown(res.interviewReport.atsScoreBreakdown)
            }

            // When navigating away after saving, skip domestic re-sanitization and ATS recalculation
            if (isLeaving) {
                savedHtmlRef.current = html
                setDirtyState(false)
                return true
            }

            setHtmlContent(sanitizeResumeHtml(html))
            savedHtmlRef.current = html
            setDirtyState(false)
            if (fetchUsage) fetchUsage()

            toast(isAuto ? 'resume auto-saved.' : 'resume updates saved.')

            // Automatically recalculate ATS score for latest saved edits
            triggerAtsRecalculation(html)
            return true
        } catch (err) {
            if (!isAuto) {
                const errMsg = err?.response?.data?.message || err?.message || 'failed to save resume.'
                setError(errMsg)
                toast(errMsg)
            } else {
                console.warn('[Auto-Save] Error saving draft:', err.message)
            }
            return false
        } finally {
            if (!isAuto) {
                setSaveLoading(false)
            }
        }
    }, [interviewId, resumeSkills, activeTemplate.id, setReport, fetchUsage, triggerAtsRecalculation, handleScoreUpdate, setDirtyState])

    // Close runtime template dropdown on click outside / Escape
    useEffect(() => {
        const handleOutside = (e) => {
            if (templateDropdownRef.current && !templateDropdownRef.current.contains(e.target)) {
                setIsTemplateDropdownOpen(false)
            }
        }
        const handleEsc = (e) => {
            if (e.key === 'Escape') setIsTemplateDropdownOpen(false)
        }
        document.addEventListener('mousedown', handleOutside)
        document.addEventListener('keydown', handleEsc)
        return () => {
            document.removeEventListener('mousedown', handleOutside)
            document.removeEventListener('keydown', handleEsc)
        }
    }, [])

    const handleSwitchTemplate = useCallback(async (nextTemplateId) => {
        const resolved = resolveTemplateId(nextTemplateId)
        setIsTemplateDropdownOpen(false)
        if (resolved === runtimeTemplateId) return

        const nextTemplate = getTemplateById(resolved)
        setRuntimeTemplateId(resolved)
        if (setReport) {
            setReport(prev => prev ? { ...prev, resumeTemplate: resolved } : prev)
        }
        if (updateReportInList && interviewId) {
            updateReportInList(interviewId, { resumeTemplate: resolved })
        }

        toast(`Switched template to ${nextTemplate.title}`)

        // Persist template choice quietly without regenerating resume content
        const currentHtml = editorRef.current?.getHtml() || htmlContent || ''
        if (interviewId && isHealthyResumeHtml(currentHtml)) {
            try {
                await updateResumeHtml(interviewId, {
                    generatedResumeHtml: currentHtml,
                    resumeSkills,
                    resumeTemplate: resolved,
                })
            } catch (err) {
                if (import.meta.env.DEV) {
                    console.warn('[TemplateSwitch] Failed to persist template selection:', err.message)
                }
            }
        }
    }, [resolveTemplateId, runtimeTemplateId, getTemplateById, setReport, updateReportInList, interviewId, htmlContent, resumeSkills])

    // ── Editor OnChange: Persist Draft Instantly & Update Skills & ATS Score at Runtime ──
    const handleEditorChange = useCallback((updatedHtml) => {
        const html = updatedHtml || editorRef.current?.getHtml() || ''
        if (savedHtmlRef.current !== null && savedHtmlRef.current !== undefined) {
            const hasChanged = !areHtmlContentsEqual(html, savedHtmlRef.current)
            setDirtyState(hasChanged)
        } else {
            setDirtyState(true)
        }
        if (isHealthyResumeHtml(html)) {
            // Detect any new skills added/typed in the editor at runtime
            const detected = parseSkillsFromHtml(html)
            if (detected && detected.length > 0) {
                setResumeSkills(prev => {
                    const next = mergeSkills(prev, detected)
                    if (JSON.stringify(next) !== JSON.stringify(prev)) {
                        return next
                    }
                    return prev
                })
            }

            // Immediately schedule debounced ATS recalculation as candidate updates resume
            triggerAtsRecalculation(html)
        }
    }, [triggerAtsRecalculation, setDirtyState])

    // ── 1-Minute Auto-Save Timer ──────────────────────────────────────────
    useEffect(() => {
        const AUTO_SAVE_INTERVAL = 60 * 1000 // 1 minute
        const timer = setInterval(() => {
            if (isDirtyRef.current) {
                saveResumeChanges(true)
            }
        }, AUTO_SAVE_INTERVAL)

        return () => clearInterval(timer)
    }, [saveResumeChanges])

    // ── Navigation Guard with useBlocker ───────────────────────────────────
    const blocker = useBlocker(
        useCallback(
            ({ currentLocation, nextLocation }) =>
                Boolean(isDirtyRef.current && currentLocation.pathname !== nextLocation.pathname),
            []
        )
    )

    // ── Browser Refresh / Close Tab Protection ─────────────────────────────
    useEffect(() => {
        const handleBeforeUnload = (e) => {
            if (isDirtyRef.current) {
                e.preventDefault()
                e.returnValue = ''
                return ''
            }
        }

        window.addEventListener('beforeunload', handleBeforeUnload)
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload)
        }
    }, [])

    // ── Modal Actions: Stay, Discard, Save & Leave ─────────────────────────
    const handleStayOnPage = useCallback(() => {
        if (blocker?.state === 'blocked') {
            blocker.reset()
        }
    }, [blocker])

    const handleDiscardChanges = useCallback(() => {
        setDirtyState(false)
        if (blocker?.state === 'blocked') {
            blocker.proceed()
        }
    }, [blocker, setDirtyState])

    const handleSaveAndLeave = useCallback(async () => {
        setSaveLoading(true)
        try {
            const saved = await saveResumeChanges(false, true)
            if (saved) {
                setDirtyState(false)
                if (blocker?.state === 'blocked') {
                    blocker.proceed()
                }
            }
        } catch {
            // Save failed, stay on page
        } finally {
            setSaveLoading(false)
        }
    }, [saveResumeChanges, blocker, setDirtyState])

    // ── Manual Save Button Click ──────────────────────────────────────────
    const handleSave = useCallback(() => {
        if (editorRef.current && isResumeEmpty(editorRef.current.getHtml())) {
            setShowEmptyModal(true)
            return
        }
        saveResumeChanges(false)
    }, [saveResumeChanges])

    // ── Direct 1-Click PDF Export ─────────────────────────────────────────
    const handlePrint = useCallback(async () => {
        if (editorRef.current && isResumeEmpty(editorRef.current.getHtml())) {
            setShowEmptyModal(true)
            return
        }
        setPrintLoading(true)
        setError('')
        try {
            // Auto-save edits first if dirty
            if (isDirty && editorRef.current) {
                await saveResumeChanges(false)
            }
            const el = document.querySelector('.tiptap-a4-page')
            const safeTitle = (displayTitle || 'Resume').replace(/[^a-z0-9_-]/gi, '_')
            await exportElementToPdf(el, `${safeTitle}_Resume.pdf`)
            if (fetchUsage) fetchUsage()
        } catch (err) {
            console.error('PDF Download Error:', err)
            setError(err?.message || 'Failed to generate PDF download.')
        } finally {
            setPrintLoading(false)
        }
    }, [isDirty, saveResumeChanges, displayTitle, fetchUsage])

    const isResumeBlocked = Boolean(user?.blockedFeatures?.resumeGeneration)

    // ── Regenerate ─────────────────────────────────────────────────────────
    const handleRegenerate = useCallback(async () => {
        if (isResumeBlocked) return
        if (!window.confirm('Regenerate the resume from scratch with AI? Your manual edits will be discarded.')) return
        setAiGenerating(true)
        setError('')
        try {
            const response = await generateResumePdf(interviewId, { force: true })
            const newReport = response?.interviewReport || response
            if (newReport?.generatedResumeHtml) {
                const sanitized = sanitizeResumeHtml(newReport.generatedResumeHtml)
                setHtmlContent(sanitized)
                savedHtmlRef.current = sanitized
                if (editorRef.current) {
                    editorRef.current.setContent(sanitized)
                }
                setDirtyState(false)
                if (fetchUsage) fetchUsage()
            } else {
                throw new Error('Failed to generate fresh resume content.')
            }
        } catch (err) {
            setError(err?.response?.data?.message || err?.message || 'Failed to regenerate resume.')
        } finally {
            setAiGenerating(false)
        }
    }, [interviewId, isResumeBlocked, fetchUsage])

    // ── AI Copilot ─────────────────────────────────────────────────────────
    const handleSendAi = useCallback(async (e, preset = null) => {
        if (e) e.preventDefault()
        const msg = preset || chatInput
        if (!msg.trim()) return

        const userMsg = {
            id: Date.now(),
            sender: 'user',
            text: msg,
            ctx: selectedText || null
        }
        setChatMessages(prev => [...prev, userMsg])
        if (!preset) setChatInput('')
        setChatLoading(true)

        try {
            const currentResumeHtml = editorRef.current?.getHtml() || ''
            const res = await rewriteResumeSection({
                selectedText,
                instruction: msg,
                action: preset || 'enhance',
                message: msg,
                resourceId: interviewId,
                currentResumeHtml
            })
            if (fetchUsage) fetchUsage()
            const aiMsg = {
                id: Date.now() + 1,
                sender: 'ai',
                text: res?.replyText || 'Here is the refined suggestion.',
                targetText: res?.targetText || selectedText || null,
                snippet: res?.suggestedSnippet || res?.rewrittenText || null
            }
            setChatMessages(prev => [...prev, aiMsg])
        } catch {
            setChatMessages(prev => [...prev, {
                id: Date.now() + 1,
                sender: 'ai',
                text: '⚠️ Something went wrong. Please try again.'
            }])
        } finally {
            setChatLoading(false)
        }
    }, [chatInput, selectedText, interviewId, fetchUsage])

    // ── Apply Snippet In-Place or to Selection ──────────────────────────────
    const handleApplySnippet = useCallback((snippet, targetText = null) => {
        if (!snippet || !editorRef.current) return
        const cleanSnippet = parseAndSanitizeSnippet(snippet)
        if (!cleanSnippet) return

        let changed = false
        if (editorRef.current.replaceExactText) {
            const replaced = editorRef.current.replaceExactText(targetText, cleanSnippet)
            if (replaced) {
                changed = true
            }
        }
        if (!changed && editorRef.current.isFocused && editorRef.current.isFocused()) {
            editorRef.current.insertContent(cleanSnippet)
            changed = true
        }
        if (changed) {
            setDirtyState(true)
            triggerAtsRecalculation(editorRef.current?.getHtml())
        }
    }, [triggerAtsRecalculation, setDirtyState])

    // ── Listen for in-place replacement & diff preview events from KIVI AI Assistant ───────
    useEffect(() => {
        window.__KIVI_GET_CURRENT_RESUME_HTML__ = () => editorRef.current?.getHtml() || htmlContent || ''

        const syncSkillsFromLiveDom = () => {
            setTimeout(() => {
                const liveHtml = editorRef.current?.getHtml()
                if (liveHtml) {
                    const detected = parseSkillsFromHtml(liveHtml)
                    if (detected && detected.length > 0) {
                        setResumeSkills(prev => {
                            const next = mergeSkills(prev, detected)
                            
                            return next
                        })
                    }
                    triggerAtsRecalculation(liveHtml)
                }
            }, 120)
        }

        const onKiviReplace = (e) => {
            const { targetText, snippet } = e.detail || {}
            if (snippet && editorRef.current) {
                const cleanSnippet = parseAndSanitizeSnippet(snippet)
                if (!cleanSnippet) return

                if (editorRef.current.replaceExactText) {
                    const replaced = editorRef.current.replaceExactText(targetText, cleanSnippet)
                    if (replaced) {
                        setDirtyState(true)
                        syncSkillsFromLiveDom()
                        if (typeof e.preventDefault === 'function') e.preventDefault()
                        return
                    }
                }
                if (editorRef.current.isFocused && editorRef.current.isFocused()) {
                    editorRef.current.insertContent(cleanSnippet)
                    setDirtyState(true)
                    syncSkillsFromLiveDom()
                    if (typeof e.preventDefault === 'function') e.preventDefault()
                }
            }
        }

        const onKiviApplyResumeUpdate = (e) => {
            const { isFullDocument, targetText, replacementHtml, mergedFullResumeHtml, newFullHtml } = e.detail || {}
            if (!editorRef.current) return

            // Case 1: If it is an explicit full document regeneration
            if (isFullDocument && (mergedFullResumeHtml || newFullHtml)) {
                const fullContent = mergedFullResumeHtml || newFullHtml
                if (fullContent && fullContent.trim().length > 50) {
                    editorRef.current.setContent(fullContent)
                    setDirtyState(true)
                    syncSkillsFromLiveDom()
                    return
                }
            }

            // Case 2: Targeted section / line / snippet replacement
            let applied = false

            if (targetText && replacementHtml && editorRef.current.replaceExactText) {
                const cleanReplacement = parseAndSanitizeSnippet(replacementHtml) || replacementHtml
                applied = editorRef.current.replaceExactText(targetText, cleanReplacement)
            }

            // If exact substring replacement didn't find the range, use mergedFullResumeHtml
            // which has ONLY the targeted section swapped in the tree and preserves all other sections
            if (!applied && mergedFullResumeHtml && mergedFullResumeHtml.trim().length > 50) {
                editorRef.current.setContent(mergedFullResumeHtml)
                applied = true
            } else if (!applied && replacementHtml && editorRef.current.isFocused && editorRef.current.isFocused()) {
                const cleanReplacement = parseAndSanitizeSnippet(replacementHtml) || replacementHtml
                editorRef.current.insertContent(cleanReplacement)
                applied = true
            }

            if (applied) {
                setDirtyState(true)
                syncSkillsFromLiveDom()
            }
        }

        const onKiviShowDiff = (e) => {
            const { diffData, updatedPart, newFullHtml, targetText, msgId } = e.detail || {}
            const payload = diffData || {
                targetText: targetText || updatedPart?.target,
                replacementHtml: updatedPart?.replacement || '',
                newFullResumeHtml: newFullHtml || updatedPart?.newFullHtml || '',
                msgId
            }
            if (editorRef.current?.showDiff) {
                editorRef.current.showDiff(payload)
            }
        }

        const onKiviAcceptDiff = (e) => {
            if (editorRef.current?.acceptDiff) {
                const handled = editorRef.current.acceptDiff()
                if (handled) {
                    setDirtyState(true)
                    syncSkillsFromLiveDom()
                    if (typeof e?.preventDefault === 'function') e.preventDefault()
                }
            }
        }

        const onKiviRejectDiff = () => {
            if (editorRef.current?.rejectDiff) {
                editorRef.current.rejectDiff()
            }
        }

        window.__KIVI_GET_CURRENT_RESUME_SKILLS__ = () => resumeSkills

        window.addEventListener('kivi-replace-text', onKiviReplace)
        window.addEventListener('kivi-apply-resume-update', onKiviApplyResumeUpdate)
        window.addEventListener('kivi-show-diff', onKiviShowDiff)
        window.addEventListener('kivi-accept-diff', onKiviAcceptDiff)
        window.addEventListener('kivi-reject-diff', onKiviRejectDiff)

        return () => {
            window.removeEventListener('kivi-replace-text', onKiviReplace)
            window.removeEventListener('kivi-apply-resume-update', onKiviApplyResumeUpdate)
            window.removeEventListener('kivi-show-diff', onKiviShowDiff)
            window.removeEventListener('kivi-accept-diff', onKiviAcceptDiff)
            window.removeEventListener('kivi-reject-diff', onKiviRejectDiff)
            delete window.__KIVI_GET_CURRENT_RESUME_HTML__
            delete window.__KIVI_GET_CURRENT_RESUME_SKILLS__
        }
    }, [htmlContent, resumeSkills, interviewId])

    const RESUME_STEPS = [
        { id: 1, label: "Analyzing profile & technical skills" },
        { id: 2, label: "Matching target job requirements" },
        { id: 3, label: "Structuring ATS-compliant sections" },
        { id: 4, label: "Polishing typography & design formatting" }
    ];

    if (aiGenerating) return <Loading steps={RESUME_STEPS} title="Resume Studio" subtitle="Drafting your document using AI..." />
    if (dbLoading && !htmlContent) return <ShimmerLoading type="resume" title="Loading Resume Studio..." />

    return (
        <div className="resume-page" data-template={activeTemplate.id}>
            {Boolean(user?.blockedFeatures?.resumeGeneration) && (
                <div className="blocked-feature-banner" style={{ margin: '1rem 1.5rem 0 1.5rem' }}>
                    <span className="banner-icon">🔒</span>
                    <div className="banner-text">
                        <strong>Resume Generation Restricted</strong>
                        <p>Resume generation has been disabled for your account by an administrator.</p>
                    </div>
                </div>
            )}
            {/* ── Header bar ─────────────────────────────────────────── */}
            <header className="rp-header">
                <div className="rp-header-left">
                    <span className="rp-eyebrow">Resume Studio</span>
                    <h1 className="rp-title">{displayTitle}</h1>
                    <span 
                        className={`rp-ats-badge ${atsLoading ? 'is-calculating' : ''}`} 
                        title={atsLoading ? "Recalculating ATS Score…" : `ATS Match Score: ${matchScore}%`}
                    >
                        <span className="rp-ats-dot" style={{ color: matchScore >= 80 ? '#10b981' : matchScore >= 60 ? '#f59e0b' : '#ef4444' }}>●</span>
                        ATS Score: {matchScore}%
                    </span>
                    <div className="rp-template-dropdown" ref={templateDropdownRef}>
                        <button
                            type="button"
                            className={`rp-template-badge rp-template-trigger ${isTemplateDropdownOpen ? 'open' : ''}`}
                            onClick={() => setIsTemplateDropdownOpen(prev => !prev)}
                            title={`Switch template live (${activeTemplate.footer})`}
                            aria-haspopup="listbox"
                            aria-expanded={isTemplateDropdownOpen}
                        >
                            <LayoutTemplate size={12} />
                            <span>{activeTemplate.title}</span>
                            <ChevronDown size={12} className="rp-template-chevron" />
                        </button>

                        {isTemplateDropdownOpen && (
                            <div className="rp-template-menu" role="listbox" aria-label="Choose resume template">
                                <div className="rp-template-menu-head">Switch Template Live</div>
                                {allTemplates.map((tmpl) => {
                                    const isSelected = tmpl.id === activeTemplate.id
                                    return (
                                        <button
                                            key={tmpl.id}
                                            type="button"
                                            role="option"
                                            aria-selected={isSelected}
                                            className={`rp-template-option ${isSelected ? 'selected' : ''}`}
                                            onClick={() => handleSwitchTemplate(tmpl.id)}
                                        >
                                            <div className="rp-template-opt-info">
                                                <span className="rp-template-opt-title">{tmpl.title}</span>
                                                <span className="rp-template-opt-sub">{tmpl.footer}</span>
                                            </div>
                                            {isSelected && <Check size={14} className="rp-template-opt-check" />}
                                        </button>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                    {isDirty && <span className="rp-unsaved-badge">● Unsaved</span>}

                    </div>

                <nav className="rp-actions" aria-label="Resume actions">
                    <button
                        type="button"
                        className="rp-btn rp-btn-ghost"
                        onClick={() => navigate(`/interview/${interviewId}`)}
                    >
                        ← Back
                    </button>

                    <button
                        type="button"
                        className="rp-btn rp-btn-save"
                        onClick={handleSave}
                        disabled={saveLoading || !isDirty}
                    >
                        {saveLoading ? 'Saving…' : '💾 Save'}
                    </button>

                    <button
                        type="button"
                        className={`rp-btn ${isResumeBlocked ? 'rp-btn-disabled' : 'rp-btn-ghost'}`}
                        onClick={handleRegenerate}
                        disabled={loading || saveLoading || isResumeBlocked}
                        style={isResumeBlocked ? { background: 'rgba(239, 68, 68, 0.2)', border: '1px solid rgba(239, 68, 68, 0.4)', color: '#f87171', cursor: 'not-allowed' } : {}}
                        title={isResumeBlocked ? "Resume generation disabled by administrator" : "Regenerate from scratch"}
                    >
                        {isResumeBlocked ? '🔒 Locked' : '↺ Regenerate'}
                    </button>

                    <button
                        type="button"
                        className="rp-btn rp-btn-primary"
                        onClick={handlePrint}
                        disabled={printLoading || loading || !htmlContent}
                        title="Download PDF directly"
                    >
                        {printLoading ? 'Generating PDF…' : '📥 Download PDF'}
                    </button>
                </nav>
            </header>

            {/* ── Error banner ───────────────────────────────────────── */}
            {error && (
                <div className="rp-error-bar" role="alert">
                    <span>❌ {error}</span>
                    <button type="button" onClick={() => setError('')} aria-label="Dismiss error">✕</button>
                </div>
            )}

            {/* ── Main workspace ─────────────────────────────────────── */}
            <div className="rp-workspace">
                {/* Left Side: Skills Difference & Evolution Window */}
                <ResumeSkillsWindow
                    isOpen={isSkillsWindowOpen}
                    onToggle={toggleSkillsWindow}
                    olderSkills={olderSkills}
                    currentSkills={skillsDiff?.currentSkills}
                    stats={skillsDiff?.stats}
                    loading={skillsLoading}
                    missingKeywords={missingKeywords}
                    onInsertKeyword={handleInsertKeyword}
                    atsScore={matchScore}
                    atsBreakdown={atsBreakdown}
                    atsImprovements={atsImprovements}
                    onFixWithAi={handleFixWithAi}
                    fixingKey={fixingBulletKey}
                />

                {/* Right Side: TipTap editor (Part 2: Resume Preview) */}
                <main className="rp-editor-col">
                    {/* Mobile Banner Trigger to Open Skills Evolution (Matches Image 3) */}
                    <div 
                        className="mobile-skills-evolution-banner" 
                        onClick={toggleSkillsWindow}
                        role="button"
                        tabIndex={0}
                        aria-label="Open Skills Evolution"
                    >
                        <div className="m-banner-content">
                            <span className="m-banner-icon">⚡</span>
                            <div className="m-banner-text">
                                <span className="m-banner-title">Skills Evolution</span>
                                <span className="m-banner-sub">Tracking new additions vs. original</span>
                            </div>
                            {skillsDiff?.stats?.newCount > 0 && (
                                <span className="m-banner-badge">+{skillsDiff.stats.newCount}</span>
                            )}
                        </div>
                        <span className="m-banner-chevron">&gt;</span>
                    </div>

                    {/* 1-Click Missing Keywords Inserter Bar */}
                    {missingKeywords && missingKeywords.length > 0 && (
                        <div className="rp-missing-keywords-bar" aria-label="1-Click Missing Keywords Inserter">
                            <div className="mkw-bar-header">
                                <span className="mkw-sparkle">✨</span>
                                <span className="mkw-title">1-Click ATS Keywords ({missingKeywords.length} missing):</span>
                            </div>
                            <div className="mkw-chips-scroll">
                                {missingKeywords.slice(0, 15).map((kw, idx) => (
                                    <button
                                        key={`${kw}-${idx}`}
                                        type="button"
                                        className="mkw-chip-btn"
                                        onClick={() => handleInsertKeyword(kw)}
                                        title={`Click to insert "${kw}" into resume and boost ATS score`}
                                    >
                                        <span className="mkw-plus">+</span>
                                        <span className="mkw-name">{kw}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {htmlContent ? (
                        <ResumeEditor
                            key={interviewId}
                            ref={editorRef}
                            interviewId={interviewId}
                            templateId={activeTemplate.id}
                            initialHtml={htmlContent}
                            placeholder="Your resume content will appear here. Start editing!"
                            onChange={handleEditorChange}
                            onReady={handleEditorReady}
                        />
                    ) : (
                        <Loading
                            inline={true}
                            title="Resume Studio"
                            subtitle="Drafting your ATS resume using Gemini AI..."
                            steps={[
                                { id: 1, label: "Analyzing interview report & candidate profile" },
                                { id: 2, label: "Extracting core technical skills & accomplishments" },
                                { id: 3, label: "Structuring ATS-compliant A4 layout & sections" },
                                { id: 4, label: "Polishing typography & design formatting" }
                            ]}
                        />
                    )}
                </main>
            </div>

            {/* ── Empty Resume Validation Popup Modal ───────── */}
            <ConfirmModal
                isOpen={showEmptyModal}
                onClose={() => setShowEmptyModal(false)}
                onConfirm={() => setShowEmptyModal(false)}
                title="Resume Is Empty"
                message="Your resume is empty. You cannot save a blank resume. Please add some content before saving."
                confirmText="OK"
                showCancel={false}
                type="warning"
            />

            {/* ── Unsaved Changes Protection Modal ───────────── */}
            <UnsavedChangesModal
                isOpen={blocker?.state === 'blocked'}
                onStay={handleStayOnPage}
                onDiscard={handleDiscardChanges}
                onSaveAndLeave={handleSaveAndLeave}
                saveLoading={saveLoading}
            />
        </div>
    )
}

export default Resume
