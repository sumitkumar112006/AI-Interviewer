/**
 * @file resumeParser.js
 * @module services/ats/parsers/resumeParser
 *
 * Deterministic Resume Parser for plain text and TipTap editor HTML.
 * Preserves evidence context tiers and calculates ATS format compatibility.
 */

'use strict';

const { trace, SpanStatusCode } = require('@opentelemetry/api');
const tracer = trace.getTracer('kivi-backend');
const { TECH_CATALOG, CANONICAL_ALIASES } = require('../config/aliases.config');

const SECTION_PATTERNS = {
    PROFESSIONAL_EXP: /(?:work\s+experience|professional\s+experience|experience|employment\s+history|career)/i,
    INTERNSHIP: /(?:internships?|intern\s+experience)/i,
    PROJECT: /(?:projects?|personal\s+projects?|academic\s+projects?|side\s+projects?)/i,
    EDUCATION: /(?:education|academic\s+background|academics|qualifications)/i,
    CERTIFICATION: /(?:certifications?|certificates?|licenses?)/i,
    SKILL_LIST: /(?:technical\s+skills?|skills?|core\s+competencies|technologies|tech\s+stack)/i,
    SUMMARY: /(?:summary|professional\s+summary|profile|about\s+me|objective)/i
};

/**
 * Strip HTML tags and collapse whitespace.
 */
function htmlToPlainText(html = '') {
    if (!html || typeof html !== 'string') return '';
    return html
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<\/p>|<\/li>|<\/h[1-6]>|<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n+/g, '\n')
        .trim();
}

/**
 * Infer education level from resume text.
 */
function extractHighestDegree(text = '') {
    // Strip millisecond latencies (e.g. "< 1 ms", "200ms") so "ms" never matches Master of Science (M.S.)
    const sanitized = text.replace(/\b\d+(?:\.\d+)?\s*ms\b/gi, ' ');
    const lower = sanitized.toLowerCase();
    if (/\b(ph\.?d|doctorate)\b/i.test(lower)) return 'PHD';
    if (/\b(master'?s|master\s+of|m\.?tech|m\.sc|m\.?c\.?a|mba)\b/i.test(lower) || /\bM\.S\.?(?:\s+in\b|\b)/.test(sanitized)) return 'MASTER';
    if (/\b(bachelor'?s|b\.?tech|b\.?e|b\.?s|b\.?c\.?a|undergraduate)\b/i.test(lower)) return 'BACHELOR';
    return 'DIPLOMA';
}

/**
 * Infer candidate seniority based on titles and years.
 */
function inferSeniority(text = '', years = 0) {
    const lower = text.toLowerCase();
    if (/\b(staff|principal|director|vp|head of)\b/i.test(lower) || years >= 9) return 'STAFF';
    if (/\b(lead|architect|manager)\b/i.test(lower) || years >= 7) return 'LEAD';
    if (/\b(senior|sr\.)\b/i.test(lower) || years >= 4) return 'SENIOR';
    if (/\b(junior|jr\.|associate)\b/i.test(lower) || years <= 1) return 'JUNIOR';
    if (/\b(intern|internship|student|fresher)\b/i.test(lower) && years === 0) return 'INTERN';
    return 'MID';
}

/**
 * Infer total years of experience ONLY from work experience lines (ignoring Education/Projects/Certs)
 * plus explicit "X+ years of experience" claims, handling "Present"/"Current" properly.
 */
function estimateYearsOfExperience(workExpText = '', fullResumeText = '', internshipText = '') {
    const currentYear = new Date().getFullYear();
    const combinedExplicitSource = `${workExpText}\n${fullResumeText}`;

    let explicitYears = 0;
    const explicitRx = /(?:over|more\s+than|at\s+least)?\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:hands-on\s+|practical\s+|industry\s+|software\s+|relevant\s+)?experience\b/gi;
    let expMatch;
    while ((expMatch = explicitRx.exec(combinedExplicitSource)) !== null) {
        const val = parseInt(expMatch[1], 10);
        if (val > explicitYears && val <= 30) explicitYears = val;
    }

    // Parse date spans strictly inside work experience lines (never Education graduation years)
    const targetText = workExpText && workExpText.trim().length > 0 ? workExpText : '';
    const dateRangeYears = [];

    if (targetText) {
        // Explicit ranges like "2019 - Present" or "Jan 2020 - Dec 2023"
        const rangeRx = /\b(19\d\d|20\d\d)\b\s*(?:-|–|—|to)\s*\b(19\d\d|20\d\d|present|current|now)\b/gi;
        let rm;
        while ((rm = rangeRx.exec(targetText)) !== null) {
            const startY = parseInt(rm[1], 10);
            const endRaw = rm[2].toLowerCase();
            const endY = (endRaw === 'present' || endRaw === 'current' || endRaw === 'now')
                ? currentYear
                : parseInt(rm[2], 10);
            if (startY >= 1990 && endY >= startY && endY <= currentYear + 1) {
                dateRangeYears.push(startY, Math.min(currentYear, endY));
            }
        }

        if (dateRangeYears.length === 0) {
            const yearMatches = targetText.match(/\b(19\d\d|20\d\d)\b/g);
            if (yearMatches) {
                yearMatches.forEach(y => {
                    const num = parseInt(y, 10);
                    if (num >= 1990 && num <= currentYear) dateRangeYears.push(num);
                });
                if (/\b(?:present|current)\b/i.test(targetText) && dateRangeYears.length > 0) {
                    dateRangeYears.push(currentYear);
                }
            }
        }
    }

    let computedSpan = 0;
    if (dateRangeYears.length >= 2) {
        computedSpan = Math.max(...dateRangeYears) - Math.min(...dateRangeYears);
        if (computedSpan === 0 && dateRangeYears.length >= 2) computedSpan = 0.5;
    } else if (dateRangeYears.length === 1 && targetText.trim().length > 25) {
        computedSpan = 0.5;
    } else if (internshipText && internshipText.trim().length > 20) {
        computedSpan = 0.5;
    }

    return Math.max(0, Math.min(25, Math.max(computedSpan, explicitYears)));
}

/**
 * Computes ATS format compatibility signal (0.0 to 1.0).
 */
function evaluateAtsCompatibility(rawText = '', rawHtml = '') {
    let score = 1.0;

    // 1. Minimum content check
    if (rawText.length < 200) {
        score -= 0.35;
    }

    // 2. Standard section headers check
    let standardSectionsFound = 0;
    for (const pattern of Object.values(SECTION_PATTERNS)) {
        if (pattern.test(rawText)) standardSectionsFound++;
    }
    if (standardSectionsFound < 3) {
        score -= 0.15;
    }

    // 3. Excessive table layout / nested div risk
    if (rawHtml) {
        const tableCount = (rawHtml.match(/<table/gi) || []).length;
        if (tableCount > 2) {
            score -= 0.10; // complex tables can disrupt parsing in some ATS parsers
        }
    }

    // 4. Contact info presence
    const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(rawText);
    const hasPhone = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/.test(rawText);
    if (!hasEmail && !hasPhone) {
        score -= 0.10;
    }

    return Math.max(0.50, Math.min(1.0, Number(score.toFixed(2))));
}

/**
 * Parses resume text/HTML into structured evidence with context tiers.
 *
 * @param {string} resumeInput - Raw plain text or HTML
 * @returns {Object} Structured resume data
 */
function parseResume(resumeInput = '', extraKeywords = []) {
    const isHtml = /<[a-z][\s\S]*>/i.test(resumeInput);
    const normalizedExtraKeywords = Array.isArray(extraKeywords)
        ? [...new Set(extraKeywords.map(k => String(k || '').trim()).filter(k => k.length >= 2))]
        : [];
    return tracer.startActiveSpan('kivi.resume.parse', {
        attributes: {
            'kivi.operation.type': 'resume_parse',
            'kivi.document.format': isHtml ? 'html' : 'text'
        }
    }, (span) => {
        try {
            const plainText = isHtml ? htmlToPlainText(resumeInput) : resumeInput;
    const rawHtml = isHtml ? resumeInput : '';

    const lines = plainText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const evidenceList = [];
    const evidenceBullets = [];
    const projects = [];
    const workExpLines = [];
    const internshipLines = [];
    const summaryLines = [];

    let currentSection = 'SUMMARY';
    let currentTier = 'SUMMARY';

    for (const line of lines) {
        // Detect section changes only on clean standalone heading lines (prevents bullets like "Technical Projects: ..." or "Skills used: React" from downgrading work experience tier)
        let detectedTier = null;
        const looksLikeBullet = /^[•\-\*\d+\.]\s*/.test(line) && !/^\d+\.\s+[A-Z]/.test(line);
        const hasColonBody = /:/.test(line) && line.split(':')[1].trim().length > 10;
        const endsWithSentenceDot = /\.$/.test(line);

        if (!looksLikeBullet && !hasColonBody && !endsWithSentenceDot && line.length < 38) {
            for (const [tier, rx] of Object.entries(SECTION_PATTERNS)) {
                if (rx.test(line)) {
                    detectedTier = tier;
                    break;
                }
            }
        }

        if (detectedTier) {
            currentSection = detectedTier;
            currentTier = detectedTier;
            continue;
        }

        if (currentTier === 'PROFESSIONAL_EXP') workExpLines.push(line);
        else if (currentTier === 'INTERNSHIP') internshipLines.push(line);
        else if (currentTier === 'SUMMARY') summaryLines.push(line);

        // Project tracking
        if (currentTier === 'PROJECT' && line.length > 5 && line.length < 80 && !line.startsWith('•')) {
            projects.push(line);
        }

        // Capture full bullet statements for semantic RESPONSIBILITY matching
        const cleanFullLine = line.replace(/^[•\-\*\s]+/, '').trim();
        if (
            (currentTier === 'PROFESSIONAL_EXP' || currentTier === 'INTERNSHIP' || currentTier === 'PROJECT') &&
            cleanFullLine.length >= 25 &&
            cleanFullLine.length <= 240
        ) {
            evidenceBullets.push({
                name: cleanFullLine,
                rawText: cleanFullLine,
                section: currentSection,
                contextTier: currentTier,
                isBullet: true
            });
        }

        // Tokenize potential skills / tokens from bullet points or skill lines
        // e.g. "React, Node.js, TypeScript, PostgreSQL, Docker"
        const tokens = line.split(/[,|•·/]+/).map(t => t.trim().replace(/[.,;:()]+$/, '')).filter(t => t.length >= 2 && t.length <= 35);
        for (const token of tokens) {
            // Filter common stopwords
            if (/^(and|with|the|using|in|for|of|a|an|to|on|at|by)$/i.test(token)) continue;

            evidenceList.push({
                name: token,
                rawText: line,
                section: currentSection,
                contextTier: currentTier
            });
        }

        // Also scan line for known technologies from TECH_CATALOG + custom JD keywords embedded in natural prose
        const catalogSkills = new Set(normalizedExtraKeywords);
        for (const skills of Object.values(TECH_CATALOG)) {
            for (const skill of skills) {
                catalogSkills.add(skill);
            }
        }
        for (const skill of catalogSkills) {
            const escaped = skill.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
            const rx = new RegExp(`(?:^|[\\s,.;:()/"'|•·-])${escaped}(?:$|[\\s,.;:()/"'|•·-])`, 'i');
            if (rx.test(line)) {
                evidenceList.push({
                    name: skill,
                    rawText: line,
                    section: currentSection,
                    contextTier: currentTier
                });
            }
        }
    }

    const totalYearsExp = estimateYearsOfExperience(workExpLines.join('\n'), summaryLines.join('\n'), internshipLines.join('\n'));
    const highestDegree = extractHighestDegree(plainText);
    const seniorityLevel = inferSeniority(plainText, totalYearsExp);
    const atsFormattingScore = evaluateAtsCompatibility(plainText, rawHtml);

    span.setStatus({ code: SpanStatusCode.OK });
            return {
                plainText,
                evidenceList,
                evidenceBullets,
                totalYearsExp,
                education: { highestDegree },
                seniorityLevel,
                projects,
                atsFormattingScore
            };
        } catch (err) {
            span.recordException(err);
            span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
            throw err;
        } finally {
            span.end();
        }
    });
}

module.exports = {
    parseResume,
    htmlToPlainText,
    evaluateAtsCompatibility,
    estimateYearsOfExperience
};
