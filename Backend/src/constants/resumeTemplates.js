const DEFAULT_RESUME_TEMPLATE_ID = 'default';

const RESUME_TEMPLATE_IDS = [
    'awesome-cv',
    'developer-cv',
    'header-banner',
    'jakes-resume',
    'timeline-cv'
];

const VALID_RESUME_TEMPLATE_IDS = [
    DEFAULT_RESUME_TEMPLATE_ID,
    ...RESUME_TEMPLATE_IDS
];

/**
 * Resolves any incoming or stored template identifier to a valid template ID,
 * falling back to 'default' so legacy DB resumes remain intact.
 */
function resolveResumeTemplate(templateId) {
    if (typeof templateId !== 'string') return DEFAULT_RESUME_TEMPLATE_ID;
    const normalized = templateId.trim().toLowerCase();
    return VALID_RESUME_TEMPLATE_IDS.includes(normalized)
        ? normalized
        : DEFAULT_RESUME_TEMPLATE_ID;
}

module.exports = {
    DEFAULT_RESUME_TEMPLATE_ID,
    RESUME_TEMPLATE_IDS,
    VALID_RESUME_TEMPLATE_IDS,
    resolveResumeTemplate
};
