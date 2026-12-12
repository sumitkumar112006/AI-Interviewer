function formatFileSize(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

import React, { useEffect, useRef, useState } from 'react'
import '../style/home.scss'
import { useInterview } from '../hooks/useInterview'
import { useAuth } from '../../Auth/hooks/useAuth'
import { useNavigate } from 'react-router-dom'
import PageLoading from '../../Shared/components/PageLoading'
import ReportGenerationLoading from '../components/ReportGenerationLoading'
import ConfirmModal from '../../Shared/components/ConfirmModal'
import { getActiveJob, pollJobUntilComplete } from '../services/interview.api'
import { updateCareerProfile } from '../../Auth/services/auth.api'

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
    const { user, setUser } = useAuth()
    const { loading, setLoading, report, setReport, generateReport, reports, getReports, deleteReport } = useInterview()
    const isReportsBlocked = Boolean(user?.blockedFeatures?.interviewReports)
    const isResumeBlocked = Boolean(user?.blockedFeatures?.resumeGeneration)
    const isGenerationBlocked = isReportsBlocked || isResumeBlocked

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
                resumeFile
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

    const isJobDescReady = formData.jobDescription.trim().split(/\s+/).length >= 30 || Boolean(jdFile)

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

                {/* Workspace Header */}
                <div className="workspace-header">
                    <h1>Prepare Interview Inputs</h1>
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

                {/* Two-Column White-Framed Dark Twilight Purple Cards */}
                <div className="interview-input-group">

                    {/* LEFT: Job Description Card */}
                    <div className="camera-panel">
                        <div className="camera-top">
                            <span className="camera-label">
                                <span className="camera-dot" />
                                JOB DESCRIPTION
                            </span>
                            <span className={`camera-status ${isJobDescReady ? 'is-ready' : ''}`}>
                                {isJobDescReady ? '● Ready' : '● Step 1 of 2'}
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
                                    ref={jdInputRef}
                                    hidden
                                    type="file"
                                    id="jdFileInput"
                                    accept=".txt,.md,.pdf,.docx,.doc"
                                    onChange={handleJdFileChange}
                                />
                            </div>
                        </div>
                    </div>

                    {/* RIGHT: Resume Upload Card */}
                    <div className="camera-panel">
                        <div className="camera-top">
                            <span className="camera-label">
                                <span className="camera-dot" />
                                RESUME UPLOAD
                            </span>
                            <span className={`camera-status ${selectedFile ? 'is-ready' : ''}`}>
                                {selectedFile ? '● Ready' : '● Step 2 of 2'}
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
                                    ref={resumeInputRef}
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
                </div>

                {/* Bottom Animated Sparkle Purple CTA Button */}
                <div className="interview-cta-row">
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
