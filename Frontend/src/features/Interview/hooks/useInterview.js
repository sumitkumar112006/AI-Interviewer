import { getAllInterviewReport, getSkillAnalytics, generateInterviewReport, getInterviewReportById, generateResumePdf, deleteReportById, updateResumeHtml } from '../services/interview.api';
import { useContext } from 'react';
import { interviewContext } from '../interview.context';
import { useAuth } from '../../Auth/hooks/useAuth';




export const useInterview = () => {
    const context = useContext(interviewContext)
    const { fetchUsage } = useAuth()

    if (!context) {
        throw new Error("useInterview must be used within an InterviewProvider")
    }

    const { 
        loading, 
        setLoading, 
        report, 
        setReport, 
        reports, 
        setReports,
        updateReportInList,
        previousResume,
        jobDescription,
        newResume
    } = context

    const generateReport = async ({ jobDescription, selfDescription, resumeFile, saveSelfDescription = false, resumeTemplate = 'default' }) => {
        setLoading(true)
        try {
            const response = await generateInterviewReport({ jobDescription, selfDescription, resumeFile, saveSelfDescription, resumeTemplate })

            // 1. Set current report
            setReport(response.interviewReport)

            // 2. UPDATE HISTORY LIST IN REAL-TIME (Add this line):
            setReports(prevReports => prevReports ? [response.interviewReport, ...prevReports] : [response.interviewReport])
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('kivi:report-created', { detail: { report: response.interviewReport } }));
            }
            
            // 3. Refresh navbar credit limits in real-time
            if (fetchUsage) fetchUsage()
            
            return response.interviewReport
        } catch (err) {
            console.error('Generate report error:', err)
            throw err
        } finally {
            setLoading(false)
        }
    }

    const getReoprtById = async (interbiewId) => {
        setLoading(true)
        try {
            const response = await getInterviewReportById(interbiewId)
            setReport(response.interviewReport)
            return response.interviewReport
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[useInterview] getReportById notice:', error.message || error);
        } finally {
            setLoading(false)
        }
    }

    const getReports = async () => {
        setLoading(true)
        try {
            const response = await getAllInterviewReport()
            setReports(response.interviewReports)
            return response
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[useInterview] Notice:', error.message || error)
        } finally {
            setLoading(false)
        }
    }

    const getSkillsStats = async () => {
        try {
            const response = await getSkillAnalytics()
            return response.skillAnalytics
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[useInterview] getSkillsStats notice:', error.message || error);
            return null
        }
    }

    const getResumePdf = async (interviewReportId, options = {}) => {
        setLoading(true)

        try {
            const response = await generateResumePdf(interviewReportId, options)
            if (fetchUsage) fetchUsage()
            return response
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[useInterview] Notice:', error.message || error)
        } finally {
            setLoading(false)
        }
    }

    const deleteReport = async (interviewReportId) => {
        setLoading(true)
        try {
            const response = await deleteReportById(interviewReportId)
            setReports((prevReports) =>
                prevReports
                    ? prevReports.filter((r) => {
                        const id = r._id?.$oid || r._id
                        return id !== interviewReportId
                    })
                    : []
            )
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('kivi:report-deleted', { detail: { reportId: interviewReportId } }));
            }
            return response
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[useInterview] Notice:', error.message || error)
        } finally {
            setLoading(false)
        }
    }

    const updateNewResume = async (firstArg, secondArg) => {
        // Supports: updateNewResume(html) OR updateNewResume(reportId, html)
        const htmlContent = typeof secondArg === 'string' ? secondArg : (typeof firstArg === 'string' ? firstArg : '')
        const reportId = (typeof secondArg === 'string' && firstArg)
            ? firstArg
            : (report?._id?.$oid || report?._id)

        if (!reportId || !htmlContent) return

        const clean = htmlContent.replace(/<[^>]*>/g, '').trim()
        if (/^[a-f0-9]{24}$/i.test(clean) || clean.length < 30) {
            if (import.meta.env.DEV) console.warn('[useInterview] Rejecting update with invalid resume content')
            return
        }

        setLoading(true)
        try {
            const res = await updateResumeHtml(reportId, { generatedResumeHtml: htmlContent })
            if (res?.interviewReport) {
                setReport(res.interviewReport)
            }
            return res.interviewReport
        } catch (error) {
            if (import.meta.env.DEV) console.error("Error updating centralized resume:", error.message || error)
            throw error
        } finally {
            setLoading(false)
        }
    }

    return { 
        loading, 
        setLoading, 
        report, 
        reports, 
        getReoprtById, 
        getReports,
        getSkillsStats,
        generateReport, 
        getResumePdf, 
        deleteReport,
        updateReportInList,
        previousResume,
        jobDescription,
        newResume,
        updateNewResume
    }
}   
