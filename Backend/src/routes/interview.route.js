const express = require('express')
const authMidleware = require('../middleware/auth.middleware')
const interviewController = require('../controller/interview.controller')
const atsController = require('../controller/ats.controller')
const upload = require('../middleware/file.middleware')
const { createRateLimiter, createTieredRateLimiter, fullGenerationLimiter } = require('../middleware/rateLimiter.middleware')
const { PLANS } = require('../constants/plans.constants')
const { enforceFeatureAccess } = require('../middleware/appSettings.middleware')
const { createModerationFilter } = require('../middleware/moderation.middleware')

const interviewRouter = express.Router();

const aiAssistantTieredLimiter = createTieredRateLimiter({
    prefix: 'ratelimit:ai-assistant',
    windowSeconds: 86400, // 24-hour daily limit
    limits: {
        free: PLANS?.FREE?.aiCreditsLimit ?? 10,
        pro: PLANS?.PRO?.aiCreditsLimit ?? 50,
        premium: PLANS?.PREMIUM?.aiCreditsLimit ?? 150
    },
    bonusMultiplier: 3,
    message: 'AI Assistant daily limit reached for your plan.'
});

const getAllReportLimiter = createRateLimiter({
    prefix: 'ratelimit:get-all-reports',
    windowSeconds: 60, // 1 minute
    maxRequests: 50,
    message: 'Get All Reports limit reached. Please wait a minute before getting another reports.'
});


const checkInterviewReportsAccess = enforceFeatureAccess('interviewReports');
const checkResumeGenerationAccess = enforceFeatureAccess('resumeGeneration');
const checkAiAssistantAccess = enforceFeatureAccess('aiAssistant');

function handleImageUploadMiddleware(req, res, next) {
    upload.uploadImage.single('image')(req, res, (err) => {
        if (err) {
            return res.status(400).json({
                message: err.message || 'Invalid image upload request.',
            });
        }
        next();
    });
}

const interviewModerationFilter = createModerationFilter({ fields: ['jobDescription', 'selfDescription'], contentType: 'interview_request' });
const resumeEditModerationFilter = createModerationFilter({ fields: ['selectedText', 'prompt'], contentType: 'resume_edit' });

/**
 * @route POST /api/interview
 * @description generate new interview report on the bassis of user self description, resume and job description.
 * @access private
 */
interviewRouter.post('/', authMidleware.authUser, checkInterviewReportsAccess, checkResumeGenerationAccess, fullGenerationLimiter, upload.single("resume"), interviewModerationFilter, interviewController.generateInterviewReportController)

/**
 * @route GET /api/interview/report/:interviewId
 * @description get interview report by interview id.
 * @access private
 */
interviewRouter.get('/report/:interviewId', authMidleware.authUser, interviewController.getInterviewReportByIdController)

/**
 * @route GET /api/interview/skill-analytics
 * @description Get aggregated major skill analytics and performance metrics.
 * @access private
 */
interviewRouter.get('/skill-analytics', authMidleware.authUser, interviewController.getSkillAnalyticsController)

/**
 * @route GET /api/interview/model-info
 * @description Get active AI model status and info
 * @access private
 */
interviewRouter.get('/model-info', authMidleware.authUser, interviewController.getAiModelInfoController)

/**
 * @route GET /api/interview 
 * @description get all interview reports of logged in user.
 * @access private
 */
interviewRouter.get("/", authMidleware.authUser, getAllReportLimiter, interviewController.getAllInterviewReportController)

/**
 * @description This route is for generating resume pdf/html from the interview report using shared full generation credits.
 * @access private
 */
interviewRouter.post('/resume/pdf/:interviewReportId', authMidleware.authUser, checkResumeGenerationAccess, fullGenerationLimiter, interviewController.generateResumePdfController)

// Rewrite a selected resume section/bullet point with AI Writer
interviewRouter.post('/resume/rewrite-section', authMidleware.authUser, checkAiAssistantAccess, aiAssistantTieredLimiter, resumeEditModerationFilter, interviewController.rewriteResumeSectionController)

/**
 * @description This api will delete the Reports by ReportID.
 * @access private
 */
interviewRouter.delete('/:interviewReportId', authMidleware.authUser, interviewController.deleteReportById)

// Update resume HTML content
interviewRouter.put('/resume/:interviewReportId', authMidleware.authUser, checkResumeGenerationAccess, interviewController.updateResumeHtmlController)

// Compress and upload resume/cover-letter photo to Supabase Storage (and persist URL on InterviewReport)
interviewRouter.post('/resume/photo', authMidleware.authUser, handleImageUploadMiddleware, interviewController.uploadResumePhotoController)
interviewRouter.post('/resume/photo/:interviewReportId', authMidleware.authUser, handleImageUploadMiddleware, interviewController.uploadResumePhotoController)

/**
 * @route POST /api/interview/resume/ats-score/:interviewReportId
 * @description Dynamically calculates and saves ATS match score comparing resume against target JD
 * @access private
 */
interviewRouter.post('/resume/ats-score/:interviewReportId', authMidleware.authUser, interviewController.calculateResumeAtsScoreController)

/**
 * @route POST /api/interview/resume/ats-improvements/:interviewReportId
 * @description Extracts local ATS diagnostics, context upgrades, weak bullets, and deterministic score gains
 * @access private
 */
interviewRouter.post('/resume/ats-improvements/:interviewReportId', authMidleware.authUser, interviewController.getResumeAtsImprovementsController)

// Update interview progress (questions responses, roadmap tasks)
interviewRouter.put('/progress/:interviewId', authMidleware.authUser, interviewController.updateInterviewProgressController)

// Grounded ATS Match Score Calculator
interviewRouter.post('/ats-score', authMidleware.authUser, atsController.calculateAtsScoreController)
interviewRouter.post('/ats-score/:interviewId', authMidleware.authUser, atsController.calculateAtsScoreController)

/**
 * @route GET /api/interview/resume/skills-comparison/:interviewReportId
 * @description Compares original uploaded resume skills vs. current resume skills with color tagging (green for new, blue for previous)
 * @access private
 */
interviewRouter.get('/resume/skills-comparison/:interviewReportId', authMidleware.authUser, interviewController.getResumeSkillsComparisonController)

/**
 * @route GET /api/interview/:interviewId
 * @description backward-compatible interview report lookup by interview id (MUST STAY AT END)
 * @access private
 */
interviewRouter.get('/:interviewId', authMidleware.authUser, interviewController.getInterviewReportByIdController)

module.exports = interviewRouter
