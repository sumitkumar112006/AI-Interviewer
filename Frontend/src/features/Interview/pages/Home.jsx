function formatFileSize(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight } from 'lucide-react'
import '../style/home.scss'
import { useInterview } from '../hooks/useInterview'
import { useAuth } from '../../Auth/hooks/useAuth'
import { useNavigate } from 'react-router-dom'
import PageLoading from '../../Shared/components/PageLoading'
import ReportGenerationLoading from '../components/ReportGenerationLoading'
import ConfirmModal from '../../Shared/components/ConfirmModal'
import { WarpCarousel } from '@/components/ui/warp-carousel'
import { useTemplate } from '../../Shared/context/TemplateContext'
import { getActiveJob, pollJobUntilComplete } from '../services/interview.api'

function extractObjectId(value) {
    if (!value) return ''
    if (typeof value === 'string') return value
    if (typeof value === 'object' && '$oid' in value) return String(value.$oid ?? '').trim()
    return String(value).trim()
}

function extractDateValue(value) {
    if (!value) return ''
    if (typeof value === 'string' || value instanceof Date) return value
    if (typeof value === 'object' && '$date' in value) return value.$date
    return value
}

function formatDate(value) {
    if (!value) return 'Not available'
    const normalizedValue = extractDateValue(value)
    const date = new Date(normalizedValue)
    if (Number.isNaN(date.getTime())) return 'Not available'
    return new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    }).format(date)
}

function getMatchScoreColor(score) {
    if (!score) return '#6b7fa8'
    const num = parseInt(String(score).replace('%', ''))
    if (num >= 85) return '#22c55e'
    if (num >= 70) return '#f59e0b'
    return '#ef4444'
}

function getReportTitle(reportItem) {
    return (reportItem?.developerTitle || reportItem?.Title || reportItem?.title || 'Untitled Report').trim()
}

const Home = () => {
    const { user } = useAuth()
    const { loading, setLoading, report, setReport, generateReport, reports, getReports } = useInterview()
    const {
        templates,
        selectedTemplate,
        selectedTemplateId,
        selectedTemplateIndex,
        setSelectedTemplateId,
        selectDefaultTemplate,
        setSelectedTemplateByIndex,
        resolveTemplateId
    } = useTemplate()
    const [carouselIdx, setCarouselIdx] = useState(selectedTemplateIndex)
    const focusedCarouselTemplate = templates[carouselIdx] || templates[0]
    const isReportsBlocked = Boolean(user?.blockedFeatures?.interviewReports)
    const isResumeBlocked = Boolean(user?.blockedFeatures?.resumeGeneration)
    const isGenerationBlocked = isReportsBlocked || isResumeBlocked

    const [activeStep, setActiveStep] = useState(0)
    const [exitingStep, setExitingStep] = useState(null)
    const [templateSelected, setTemplateSelected] = useState(false)
    const [swapDirection, setSwapDirection] = useState('next')
    const stepTimerRef = useRef(null)
    const [shellTheme, setShellTheme] = useState(() => {
        if (typeof window === 'undefined') return 'dark'
        return localStorage.getItem('kivi_theme') === 'light' ? 'light' : 'dark'
    })

    const [formData, setFormData] = useState({ jobDescription: '', selfDescription: '' })
    const [jdMode, setJdMode] = useState('paste')
    const [jdFile, setJdFile] = useState(null)
    const [jdPreviewUrl, setJdPreviewUrl] = useState(null)
    const [jdTextPreview, setJdTextPreview] = useState('')
    const [isJdDragOver, setIsJdDragOver] = useState(false)
    const [resumeMode, setResumeMode] = useState('upload')
    const [selectedFileName, setSelectedFileName] = useState('')
    const [selectedFile, setSelectedFile] = useState(null)
    const [previewUrl, setPreviewUrl] = useState(null)
    const [resumeTextPreview, setResumeTextPreview] = useState('')
    const [isDragOver, setIsDragOver] = useState(false)

    const [confirmModal, setConfirmModal] = useState({
        isOpen: false,
        title: '',
        message: '',
        details: null,
        confirmText: 'Confirm',
        cancelText: 'Cancel',
        type: 'danger',
        loading: false,
        onConfirm: () => {}
    })

    const resumeInputRef = useRef()
    const jdInputRef = useRef()
    const hasRequestedReportsRef = useRef(false)
    const navigate = useNavigate()

    useEffect(() => {
        return () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl)
        }
    }, [previewUrl])

    useEffect(() => {
        return () => {
            if (jdPreviewUrl) URL.revokeObjectURL(jdPreviewUrl)
        }
    }, [jdPreviewUrl])


    useEffect(() => {
        if (!report) return
        setFormData(prev => ({
            ...prev,
            jobDescription: report.jobDescription ?? ''
        }))
    }, [report])

    // Check for active background generation job on mount
    useEffect(() => {
        let isMounted = true;
        getActiveJob({ type: 'interview_report' }).then(res => {
            if (isMounted && res?.activeJob?.jobId) {
                setLoading(true);
                pollJobUntilComplete(res.activeJob.jobId).then(data => {
                    if (isMounted && data) {
                        setReport(data);
                        setLoading(false);
                        const interviewId = extractObjectId(data?._id);
                        if (interviewId) {
                            navigate(`/resume/${interviewId}`, { state: { interviewReport: data } });
                        }
                    }
                }).catch(err => {
                    if (isMounted) setLoading(false);
                    console.error("Active job tracking error:", err);
                });
            }
        }).catch(() => {});

        return () => { isMounted = false; };
    }, [navigate, setReport, setLoading]);

    useEffect(() => {
        if (reports !== null || hasRequestedReportsRef.current) return
        hasRequestedReportsRef.current = true
        void getReports()
    }, [getReports, reports])

    useEffect(() => {
        if (typeof document === 'undefined') return
        const shell = document.querySelector('.app-shell')
        if (!shell) return

        const syncTheme = () => {
            setShellTheme(shell.classList.contains('light-theme') ? 'light' : 'dark')
        }
        syncTheme()

        const observer = new MutationObserver(syncTheme)
        observer.observe(shell, { attributes: true, attributeFilter: ['class'] })
        return () => observer.disconnect()
    }, [])

    const handleSelectTemplateIndex = (idx) => {
        const len = templates.length
        const normalized = ((idx % len) + len) % len
        setCarouselIdx(normalized)
        setTemplateSelected(true)
        setSelectedTemplateByIndex(normalized)
    }

    const handleUseDefaultTemplate = () => {
        selectDefaultTemplate()
        setTemplateSelected(true)
        transitionToStep(1)
    }

    const isJobDescReady = formData.jobDescription.trim().split(/\s+/).length >= 30 || Boolean(jdFile)
    const isJdProvided = Boolean(formData.jobDescription.trim() || jdFile)
    const isResumeReady = Boolean(selectedFile || formData.selfDescription.trim())

    const canAccessStep = (stepId) => {
        if (stepId === 0) return true
        if (stepId === 1) return templateSelected
        if (stepId === 2) return templateSelected && isJdProvided
        return false
    }

    useEffect(() => {
        return () => {
            if (stepTimerRef.current) clearTimeout(stepTimerRef.current)
        }
    }, [])

    const transitionToStep = (nextStep) => {
        const clamped = Math.max(0, Math.min(2, nextStep))
        if (clamped === activeStep) return
        if (stepTimerRef.current) clearTimeout(stepTimerRef.current)
        setSwapDirection(clamped > activeStep ? 'next' : 'prev')
        setExitingStep(activeStep)
        setActiveStep(clamped)
        stepTimerRef.current = setTimeout(() => {
            setExitingStep(null)
            stepTimerRef.current = null
        }, 300)
    }

    const goToStep = (nextStep) => {
        const clamped = Math.max(0, Math.min(2, nextStep))
        if (clamped === activeStep || !canAccessStep(clamped)) return
        transitionToStep(clamped)
    }

    const handleNextStep = () => {
        if (activeStep === 0) {
            if (!templateSelected || selectedTemplateId === 'default') {
                setSelectedTemplateId(focusedCarouselTemplate.id)
            }
            setTemplateSelected(true)
            transitionToStep(1)
            return
        }
        if (activeStep === 1) {
            if (!formData.jobDescription?.trim() && !jdFile) {
                setConfirmModal({
                    isOpen: true,
                    title: 'Job Description Required',
                    message: 'Please paste or upload the target job description before moving to resume upload.',
                    details: null,
                    confirmText: 'Got it',
                    cancelText: 'Close',
                    type: 'warning',
                    loading: false,
                    onConfirm: () => setConfirmModal(prev => ({ ...prev, isOpen: false }))
                })
                return
            }
            transitionToStep(2)
        }
    }

    const handleInputChange = (e) => {
        const { name, value } = e.target
        setFormData(prev => ({ ...prev, [name]: value }))
    }

    const handleJdFileSelected = async (file) => {
        if (!file) return
        setJdFile(file)
        if (jdPreviewUrl) {
            URL.revokeObjectURL(jdPreviewUrl)
            setJdPreviewUrl(null)
        }
        setJdTextPreview('')

        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
        const isText = file.type === 'text/plain' || /\.(txt|md|csv)$/i.test(file.name)

        if (isPdf) {
            setJdPreviewUrl(URL.createObjectURL(file))
            setFormData(prev => ({
                ...prev,
                jobDescription: prev.jobDescription?.trim() ? prev.jobDescription : `Uploaded Job Description File: ${file.name}`
            }))
        } else if (isText) {
            try {
                const text = await file.text()
                setJdTextPreview(text)
                setFormData(prev => ({ ...prev, jobDescription: text }))
            } catch (_) {}
        } else {
            setFormData(prev => ({
                ...prev,
                jobDescription: prev.jobDescription?.trim() ? prev.jobDescription : `Uploaded Job Description File: ${file.name}`
            }))
        }
    }

    const handleJdFileChange = (e) => {
        const file = e.target.files?.[0]
        void handleJdFileSelected(file)
    }

    const handleJdDrop = (e) => {
        e.preventDefault()
        setIsJdDragOver(false)
        const file = e.dataTransfer.files?.[0]
        if (file) {
            if (jdInputRef.current) {
                const dt = new DataTransfer()
                dt.items.add(file)
                jdInputRef.current.files = dt.files
            }
            void handleJdFileSelected(file)
        }
    }

    const handleRemoveJdFile = (e) => {
        e?.stopPropagation()
        if (jdInputRef.current) jdInputRef.current.value = ''
        if (jdPreviewUrl) URL.revokeObjectURL(jdPreviewUrl)
        setJdFile(null)
        setJdPreviewUrl(null)
        setJdTextPreview('')
    }

    const handleResumeFileSelected = async (file) => {
        if (!file) return
        setSelectedFileName(file.name)
        setSelectedFile(file)
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl)
            setPreviewUrl(null)
        }
        setResumeTextPreview('')

        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
        const isText = file.type === 'text/plain' || /\.(txt|md|csv)$/i.test(file.name)

        if (isPdf) {
            setPreviewUrl(URL.createObjectURL(file))
        } else if (isText) {
            try {
                const text = await file.text()
                setResumeTextPreview(text)
            } catch (_) {}
        }
    }

    const handleFileChange = (e) => {
        const file = e.target.files[0]
        void handleResumeFileSelected(file)
    }

    const handleDrop = (e) => {
        e.preventDefault()
        setIsDragOver(false)
        const file = e.dataTransfer.files[0]
        if (file && (file.type === 'application/pdf' || /\.(pdf|docx|doc|txt)$/i.test(file.name))) {
            if (resumeInputRef.current) {
                const dt = new DataTransfer()
                dt.items.add(file)
                resumeInputRef.current.files = dt.files
            }
            void handleResumeFileSelected(file)
        }
    }

    const handleRemoveFile = (e) => {
        e?.stopPropagation()
        if (resumeInputRef.current) {
            resumeInputRef.current.value = ''
        }
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl)
        }
        setSelectedFileName('')
        setSelectedFile(null)
        setPreviewUrl(null)
        setResumeTextPreview('')
    }

    const handleGenerateReport = async () => {
        if (isGenerationBlocked) return
        try {
            const resumeFile = resumeInputRef.current?.files?.[0] || selectedFile
            if (!resumeFile) {
                setConfirmModal({
                    isOpen: true,
                    title: 'Resume Required',
                    message: 'Please upload your resume (PDF or DOCX) before generating an interview report.',
                    details: null,
                    confirmText: 'Upload Resume',
                    cancelText: 'Cancel',
                    type: 'warning',
                    loading: false,
                    onConfirm: () => {
                        setConfirmModal(prev => ({ ...prev, isOpen: false }))
                        setResumeMode('upload')
                        setTimeout(() => resumeInputRef.current?.click(), 0)
                    }
                })
                return
            }
            if (!formData.jobDescription?.trim()) {
                setConfirmModal({
                    isOpen: true,
                    title: 'Job Description Required',
                    message: 'Please paste or upload the target job description to match against your skills.',
                    details: null,
                    confirmText: 'Got it',
                    cancelText: 'Close',
                    type: 'warning',
                    loading: false,
                    onConfirm: () => setConfirmModal(prev => ({ ...prev, isOpen: false }))
                })
                return
            }
            const data = await generateReport({
                jobDescription: formData.jobDescription,
                selfDescription: formData.selfDescription,
                resumeFile,
                resumeTemplate: templateSelected ? resolveTemplateId(selectedTemplateId) : 'default'
            })

            const interviewId = extractObjectId(data?._id)
            if (interviewId) {
                navigate(`/resume/${interviewId}`, { state: { interviewReport: data } })
            }
        } catch (error) {
            console.error('Generate report error:', error)
            const rawMsg = error?.response?.data?.message || error?.message || 'Unknown error'
            const userMessage = rawMsg.includes('validation failed') || rawMsg.includes('required')
                ? "The AI generated an incomplete response format. Please try clicking 'Generate' again."
                : rawMsg

            if (window.triggerGlobalError) {
                window.triggerGlobalError(userMessage, '', true)
            } else {
                setConfirmModal({
                    isOpen: true,
                    title: 'Generation Error',
                    message: userMessage,
                    details: null,
                    confirmText: 'Dismiss',
                    cancelText: 'Close',
                    type: 'danger',
                    loading: false,
                    onConfirm: () => setConfirmModal(prev => ({ ...prev, isOpen: false }))
                })
            }
        }
    }

    const stepMeta = [
        {
            id: 0,
            num: '01',
            label: 'Select Template',
            title: 'Select Your Resume Template',
            done: templateSelected
        },
        {
            id: 1,
            num: '02',
            label: 'Job Description',
            title: 'Target Job Description',
            done: isJdProvided
        },
        {
            id: 2,
            num: '03',
            label: 'Upload Resume',
            title: 'Candidate Resume & Experience',
            done: isResumeReady
        }
    ]
    const currentStepInfo = stepMeta[activeStep]

    const renderSelectedFilePreview = ({ file, pdfUrl, textContent, onReplace, onRemove, removeLabel }) => (
        <div className="resume-selected-card is-previewing">
            <div className="resume-file-info">
                <div className="resume-file-icon" aria-hidden="true">📄</div>
                <div className="resume-file-details">
                    <strong title={file.name}>{file.name}</strong>
                    <span>{formatFileSize(file.size)} • Ready for analysis</span>
                </div>
                <div className="resume-file-actions">
                    <button
                        type="button"
                        className="resume-replace-btn"
                        onClick={onReplace}
                        title="Replace with another file"
                    >
                        Replace
                    </button>
                    <button
                        type="button"
                        className="resume-remove-btn"
                        onClick={onRemove}
                        title="Remove file"
                        aria-label={removeLabel}
                    >
                        ✕
                    </button>
                </div>
            </div>

            <div className="resume-preview-stage">
                {pdfUrl ? (
                    <iframe
                        src={`${pdfUrl}#toolbar=0&navpanes=0`}
                        title={`${file.name} preview`}
                        className="resume-preview-iframe"
                    />
                ) : textContent ? (
                    <pre className="resume-text-preview">{textContent}</pre>
                ) : (
                    <div className="resume-docx-preview">
                        <div className="resume-docx-icon" aria-hidden="true">📝</div>
                        <strong>{file.name}</strong>
                        <span>Document ready — text will be extracted automatically during analysis.</span>
                    </div>
                )}
            </div>
        </div>
    )

    if (loading && reports === null) {
        return <main><PageLoading title="Loading Dashboard..." subtitle="Syncing your interview analytics and recent sessions..." /></main>
    }

    return (
        <div className='home'>
            <div className="workspace">

                {/* Workspace Header & Interactive Stepper */}
                <div className="workspace-header workspace-stepper-header">
                    <div className="workspace-header-top">
                        <h1>{currentStepInfo.title}</h1>

                        {activeStep > 0 && (
                            <button
                                type="button"
                                className="selected-template-chip"
                                onClick={() => goToStep(0)}
                                title="Change selected resume template"
                            >
                                <span className="template-chip-dot" />
                                <span className="template-chip-label">Template:</span>
                                <strong>{selectedTemplate.title}</strong>
                                <span className="template-chip-change">Change</span>
                            </button>
                        )}
                    </div>

                    <div className="dashboard-stepper-track" role="tablist" aria-label="Dashboard input steps">
                        {stepMeta.map((step, idx) => {
                            const isActive = activeStep === step.id
                            const isEnabled = canAccessStep(step.id)
                            const isCompleted = idx < activeStep || step.done
                            return (
                                <React.Fragment key={step.id}>
                                    {idx > 0 && (
                                        <span className={`step-track-arrow ${isEnabled ? 'is-unlocked' : ''}`} aria-hidden="true">
                                            <ArrowRight size={14} />
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={isActive}
                                        disabled={!isEnabled}
                                        className={`dashboard-step-pill ${isActive ? 'is-active' : ''} ${isCompleted ? 'is-done' : ''}`}
                                        onClick={() => goToStep(step.id)}
                                    >
                                        <span className="step-pill-num">
                                            {idx < activeStep && step.done ? <Check size={12} strokeWidth={3} /> : step.num}
                                        </span>
                                        <span className="step-pill-label">{step.label}</span>
                                    </button>
                                </React.Fragment>
                            )
                        })}
                    </div>
                </div>

                {isReportsBlocked && (
                    <div className="blocked-feature-banner">
                        <span className="banner-icon">🔒</span>
                        <div className="banner-text">
                            <strong>Mock Interview & Report Generation Restricted</strong>
                            <p>Generation has been disabled for your account by an administrator. Please contact support to restore access.</p>
                        </div>
                    </div>
                )}

                {/* Single-Card Stage: Smooth 0.3s blur cross-transition between current & next card */}
                <div className="dashboard-step-stage">
                    {[0, 1, 2].map((stepId) => {
                        const isCurrent = activeStep === stepId
                        const isExiting = exitingStep === stepId && !isCurrent
                        if (!isCurrent && !isExiting) return null

                        return (
                            <div
                                key={`step-${stepId}`}
                                aria-hidden={isExiting || undefined}
                                className={`dashboard-step-card ${isExiting ? 'is-exiting' : 'is-entering'} is-${swapDirection}`}
                            >
                                {stepId === 0 && (
                                    <div className="dashboard-warp-panel">
                                        <div className="dashboard-warp-stage">
                                            <WarpCarousel
                                                cards={templates}
                                                index={carouselIdx}
                                                onIndexChange={handleSelectTemplateIndex}
                                                autoplay={false}
                                                step={1}
                                                background={shellTheme === 'light' ? '#f8f8fb' : '#0f0d17'}
                                                warp={1}
                                                ariaLabel="Select resume template"
                                                className="dashboard-warp-canvas"
                                                style={{ minHeight: 340, aspectRatio: 'auto' }}
                                            />

                                            <button
                                                type="button"
                                                className="warp-nav-arrow warp-nav-prev"
                                                onClick={() => handleSelectTemplateIndex(carouselIdx - 1)}
                                                title="Previous template"
                                                aria-label="Previous template"
                                            >
                                                <ChevronLeft size={18} />
                                            </button>
                                            <button
                                                type="button"
                                                className="warp-nav-arrow warp-nav-next"
                                                onClick={() => handleSelectTemplateIndex(carouselIdx + 1)}
                                                title="Next template"
                                                aria-label="Next template"
                                            >
                                                <ChevronRight size={18} />
                                            </button>
                                        </div>

                                        <div className="dashboard-template-info-bar">
                                            <div className="template-info-main">
                                                <span className="template-tag-badge">{focusedCarouselTemplate.tag}</span>
                                                <strong>{focusedCarouselTemplate.title}</strong>
                                                <span className="template-desc">{focusedCarouselTemplate.description}</span>
                                            </div>
                                            <span className="template-index-counter">{focusedCarouselTemplate.value} / 0{templates.length}</span>
                                        </div>
                                    </div>
                                )}

                                {stepId === 1 && (
                                    <div className="camera-panel is-single-step">
                                        <div className="camera-top">
                                            <span className="camera-label">
                                                <span className="camera-dot" />
                                                JOB DESCRIPTION
                                            </span>
                                            <span className={`camera-status ${isJobDescReady ? 'is-ready' : ''}`}>
                                                {isJobDescReady ? '● Ready' : '● Step 2 of 3'}
                                            </span>
                                        </div>

                                        <div className="jd-stage-viewport">
                                            <div className="jd-container">
                                                <div className="jd-header">
                                                    <div className="jd-title-wrap">
                                                        <strong>Target Job Description &amp; Role Requirements</strong>
                                                        <span>Upload or paste the role description and responsibilities.</span>
                                                    </div>
                                                    <div className="resume-mode-tabs" role="tablist" aria-label="Job description input mode">
                                                        <button
                                                            type="button"
                                                            role="tab"
                                                            aria-selected={jdMode === 'upload'}
                                                            className={`resume-tab ${jdMode === 'upload' ? 'active' : ''}`}
                                                            onClick={() => setJdMode('upload')}
                                                        >
                                                            📁 Upload File
                                                        </button>
                                                        <button
                                                            type="button"
                                                            role="tab"
                                                            aria-selected={jdMode === 'paste'}
                                                            className={`resume-tab ${jdMode === 'paste' ? 'active' : ''}`}
                                                            onClick={() => setJdMode('paste')}
                                                        >
                                                            📝 Paste Text
                                                        </button>
                                                    </div>
                                                </div>

                                                {jdMode === 'paste' ? (
                                                    <textarea
                                                        className="jd-textarea"
                                                        value={formData.jobDescription}
                                                        onChange={handleInputChange}
                                                        name="jobDescription"
                                                        id="jobDescription"
                                                        placeholder="Paste the job description (responsibilities, qualifications, and requirements)..."
                                                    />
                                                ) : jdFile ? (
                                                    renderSelectedFilePreview({
                                                        file: jdFile,
                                                        pdfUrl: jdPreviewUrl,
                                                        textContent: jdTextPreview,
                                                        onReplace: () => jdInputRef.current?.click(),
                                                        onRemove: handleRemoveJdFile,
                                                        removeLabel: 'Remove job description file'
                                                    })
                                                ) : (
                                                    <label
                                                        htmlFor="jdFileInput"
                                                        className={`resume-dropzone ${isJdDragOver ? 'is-dragover' : ''}`}
                                                        onDragOver={(e) => { e.preventDefault(); setIsJdDragOver(true) }}
                                                        onDragLeave={() => setIsJdDragOver(false)}
                                                        onDrop={handleJdDrop}
                                                    >
                                                        <div className="resume-dropzone-icon" aria-hidden="true">⇪</div>
                                                        <strong>Click to upload or drag &amp; drop job description</strong>
                                                        <span>Supports PDF, DOCX, DOC, or TXT up to 10MB</span>
                                                        <span className="resume-dropzone-btn">Browse File from Device</span>
                                                    </label>
                                                )}

                                                <input
                                                    ref={isExiting ? undefined : jdInputRef}
                                                    hidden
                                                    type="file"
                                                    id="jdFileInput"
                                                    accept=".txt,.md,.pdf,.docx,.doc"
                                                    onChange={handleJdFileChange}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {stepId === 2 && (
                                    <div className="camera-panel is-single-step">
                                        <div className="camera-top">
                                            <span className="camera-label">
                                                <span className="camera-dot" />
                                                RESUME UPLOAD
                                            </span>
                                            <span className={`camera-status ${selectedFile ? 'is-ready' : ''}`}>
                                                {selectedFile ? '● Ready' : '● Step 3 of 3'}
                                            </span>
                                        </div>

                                        <div className="jd-stage-viewport">
                                            <div className="jd-container">
                                                <div className="jd-header">
                                                    <div className="jd-title-wrap">
                                                        <strong>Candidate Resume &amp; Experience</strong>
                                                        <span>Add your resume so questions align with your past work.</span>
                                                    </div>
                                                    <div className="resume-mode-tabs" role="tablist" aria-label="Resume input mode">
                                                        <button
                                                            type="button"
                                                            role="tab"
                                                            aria-selected={resumeMode === 'upload'}
                                                            className={`resume-tab ${resumeMode === 'upload' ? 'active' : ''}`}
                                                            onClick={() => setResumeMode('upload')}
                                                        >
                                                            📁 Upload File
                                                        </button>
                                                        <button
                                                            type="button"
                                                            role="tab"
                                                            aria-selected={resumeMode === 'paste'}
                                                            className={`resume-tab ${resumeMode === 'paste' ? 'active' : ''}`}
                                                            onClick={() => setResumeMode('paste')}
                                                        >
                                                            📝 Paste Text
                                                        </button>
                                                    </div>
                                                </div>

                                                {resumeMode === 'upload' ? (
                                                    selectedFile ? (
                                                        renderSelectedFilePreview({
                                                            file: selectedFile,
                                                            pdfUrl: previewUrl,
                                                            textContent: resumeTextPreview,
                                                            onReplace: () => resumeInputRef.current?.click(),
                                                            onRemove: handleRemoveFile,
                                                            removeLabel: 'Remove uploaded resume'
                                                        })
                                                    ) : (
                                                        <label
                                                            htmlFor="resume"
                                                            className={`resume-dropzone ${isDragOver ? 'is-dragover' : ''}`}
                                                            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true) }}
                                                            onDragLeave={() => setIsDragOver(false)}
                                                            onDrop={handleDrop}
                                                        >
                                                            <div className="resume-dropzone-icon" aria-hidden="true">⇪</div>
                                                            <strong>Click to upload or drag &amp; drop resume</strong>
                                                            <span>Supports PDF, DOCX, DOC, or TXT up to 10MB</span>
                                                            <span className="resume-dropzone-btn">Browse File from Device</span>
                                                        </label>
                                                    )
                                                ) : (
                                                    <textarea
                                                        className="jd-textarea"
                                                        name="selfDescription"
                                                        id="selfDescription"
                                                        value={formData.selfDescription}
                                                        onChange={handleInputChange}
                                                        placeholder="Paste key highlights from your resume, recent projects, or self-description..."
                                                    />
                                                )}

                                                <input
                                                    ref={isExiting ? undefined : resumeInputRef}
                                                    hidden
                                                    type="file"
                                                    name="resume"
                                                    id="resume"
                                                    accept=".pdf,.docx,.doc,.txt"
                                                    onChange={handleFileChange}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>

                {/* Bottom Footer Bar: Back + Manual Swap / Generate CTA */}
                <div className="interview-cta-row dashboard-step-footer">
                    {activeStep > 0 ? (
                        <button
                            type="button"
                            className="step-back-btn"
                            onClick={() => goToStep(activeStep - 1)}
                            disabled={loading}
                        >
                            <ArrowLeft size={14} />
                            <span>Back</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="step-back-btn"
                            onClick={handleUseDefaultTemplate}
                            disabled={loading}
                        >
                            <span>Use Default Template</span>
                        </button>
                    )}

                    {activeStep < 2 ? (
                        <button
                            type="button"
                            onClick={handleNextStep}
                            className="sparkle-cta-btn"
                        >
                            <span className="dots_border" aria-hidden="true" />
                            <span className="sparkle-cta-content">
                                <span>
                                    {activeStep === 0
                                        ? `Continue with ${focusedCarouselTemplate.title}`
                                        : 'Next: Upload Resume'}
                                </span>
                                <ArrowRight size={14} />
                            </span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={handleGenerateReport}
                            className={`sparkle-cta-btn ${isGenerationBlocked ? 'is-blocked' : ''}`}
                            disabled={loading || isGenerationBlocked}
                            title={isGenerationBlocked ? 'Disabled by Administrator' : ''}
                        >
                            <span className="dots_border" aria-hidden="true" />
                            <span className="sparkle-cta-content">
                                {isGenerationBlocked ? (
                                    <span>🔒 Locked by Admin</span>
                                ) : loading ? (
                                    <>
                                        <span className="btn-spinner" />
                                        <span>Generating Interview Report...</span>
                                    </>
                                ) : (
                                    <>
                                        <svg
                                            className="sparkle-svg"
                                            viewBox="0 0 24 24"
                                            fill="currentColor"
                                            aria-hidden="true"
                                        >
                                            <path d="M10 2L11.8 7.2L17 9L11.8 10.8L10 16L8.2 10.8L3 9L8.2 7.2L10 2Z" />
                                            <path d="M18 14L19 16.5L21.5 17.5L19 18.5L18 21L17 18.5L14.5 17.5L17 16.5L18 14Z" />
                                            <path d="M18.5 3L19.2 5L21.2 5.7L19.2 6.4L18.5 8.4L17.8 6.4L15.8 5.7L17.8 5L18.5 3Z" />
                                        </svg>
                                        <span>Generate Interview Report</span>
                                    </>
                                )}
                            </span>
                        </button>
                    )}
                </div>

                {loading && <ReportGenerationLoading />}
            </div>

            {/* Custom Glassmorphism Confirm / Alert Modal */}
            <ConfirmModal
                {...confirmModal}
                onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
            />
        </div>
    )
}

export default Home
