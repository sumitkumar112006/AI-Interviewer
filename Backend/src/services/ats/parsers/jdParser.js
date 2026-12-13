/**
 * @file jdParser.js
 * @module services/ats/parsers/jdParser
 *
 * Deterministic Job Description Parser & Taxonomy Classifier.
 * Extracts technical skills, domain signals, responsibilities, experience tenure, and degree requirements.
 */

'use strict';

const { trace, SpanStatusCode } = require('@opentelemetry/api');
const tracer = trace.getTracer('kivi-backend');
const { CANONICAL_ALIASES, TECH_CATALOG } = require('../config/aliases.config');
const { toCanonical } = require('../matchers/requirementMatcher');

const CRITICAL_KEYWORDS = [
    /\b(must have|mandatory|strictly required|essential|minimum of|required)\b/i
];

const PREFERRED_KEYWORDS = [
    /\b(preferred|nice to have|plus|bonus|optional|good to have|desired)\b/i
];

const DOMAIN_CATALOG = [
    'saas', 'fintech', 'healthtech', 'e-commerce', 'ecommerce', 'microservices',
    'distributed systems', 'real-time', 'b2b', 'cybersecurity', 'cloud-native',
    'payment', 'banking', 'analytics', 'edtech', 'ai platform'
];

/**
 * Infer the role archetype based on JD title/header first so phrases like
 * "mentor junior engineers" or "graduate degree" never misclassify Senior roles as Internships.
 */
function inferArchetype(text = '') {
    const lower = text.toLowerCase();
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const titleHeaderText = lines.slice(0, 3).join(' ').toLowerCase();
    const explicitTitleMatch = lower.match(/(?:title|role|position)\s*:\s*([^\n\r]+)/i);
    const roleHeader = `${explicitTitleMatch ? explicitTitleMatch[1].toLowerCase() : ''} ${titleHeaderText}`;

    const isSeniorRoleSignal = /\b(senior|sr\.?|staff|principal|lead|manager|director|architect|[3-9]\+?\s*(?:years?|yrs?))\b/i.test(roleHeader) ||
        /\b([3-9]\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience)\b/i.test(lower);

    const isExplicitInternTitle = /\b(intern|internship|trainee|fresher|entry[\s-]level|new\s+grad(?:uate)?|junior\s+(?:engineer|developer|analyst|designer|qa))\b/i.test(roleHeader);

    if (isExplicitInternTitle || (!isSeniorRoleSignal && /\b(internship|fresher|entry[\s-]level|0[\s\-–to]+1\s*years?)\b/i.test(lower))) {
        return 'INTERNSHIP_GRADUATE';
    }

    // 1. Check Role Header FIRST so body bullets mentioning "UI/UX designs", "SEO", or "analytics"
    //    never misclassify a Frontend/Backend/Full-Stack Software Engineer JD.
    if (/\b(ai[\s/-]?ml|machine learning|deep learning|data scientist|nlp|computer vision|llm engineer)\b/i.test(roleHeader)) {
        return 'AI_ML_ENGINEER';
    }
    if (/\b(data engineer|etl developer|bigquery)\b/i.test(roleHeader)) {
        return 'DATA_ENGINEER';
    }
    if (/\b(data analyst|business analyst|bi analyst)\b/i.test(roleHeader)) {
        return 'DATA_ANALYST';
    }
    if (/\b(product manager|scrum master|technical product manager|tpm)\b/i.test(roleHeader)) {
        return 'PRODUCT_MANAGER';
    }
    if (/\b(ui\/ux\s*designer|ux\s*designer|product\s*designer|ui\s*designer|interaction\s*designer)\b/i.test(roleHeader)) {
        return 'UI_UX_DESIGNER';
    }
    if (/\b(frontend|front-end|backend|back-end|full[\s-]?stack|software\s+(?:engineer|developer)|web\s+developer|sde|react|next\.?js|node\.?js|devops|mobile\s+(?:engineer|developer))\b/i.test(roleHeader)) {
        return 'SOFTWARE_ENGINEER';
    }

    // 2. Fallback to whole-JD body domain detection when header is generic
    if (/\b(machine learning|deep learning|data scientist|nlp|computer vision)\b/i.test(lower)) {
        return 'AI_ML_ENGINEER';
    }
    if (/\b(data engineer|etl|data pipeline|snowflake|spark|bigquery|hadoop)\b/i.test(lower)) {
        return 'DATA_ENGINEER';
    }
    if (/\b(data analyst|business analyst|bi analyst|tableau|power bi|looker)\b/i.test(lower)) {
        return 'DATA_ANALYST';
    }
    if (/\b(product manager|product management|scrum master|technical product manager|tpm)\b/i.test(lower)) {
        return 'PRODUCT_MANAGER';
    }
    if (/\b(ux designer|product designer|ui designer|interaction designer)\b/i.test(lower)) {
        return 'UI_UX_DESIGNER';
    }
    if (/\b(marketing manager|growth hacker|content strategist|performance marketing)\b/i.test(lower)) {
        return 'MARKETING';
    }
    if (/\b(sales executive|business development|human resources|recruiter|accountant)\b/i.test(lower)) {
        return 'BUSINESS_OPERATIONS';
    }
    return 'SOFTWARE_ENGINEER';
}

/**
 * Extract required years of experience across common phrasing variants.
 */
function extractRequiredYears(text = '') {
    const patterns = [
        /(?:minimum|at\s+least|min\.?)?\s*(\d{1,2})\s*(?:\+|(?:\s*(?:to|-|–)\s*\d{1,2}))?\s*(?:years?|yrs?)(?:\s+of)?\s+(?:[\w\s/-]{0,25})?\bexperience\b/i,
        /(\d{1,2})\s*\+\s*(?:years?|yrs?)\s+(?:building|developing|working|designing|leading|in)\b/i
    ];
    for (const rx of patterns) {
        const match = text.match(rx);
        if (match && match[1]) {
            const yrs = parseInt(match[1], 10);
            if (yrs >= 0 && yrs <= 25) return yrs;
        }
    }
    return 0;
}

/**
 * Extract required education level from JD text.
 */
function extractRequiredEducation(text = '') {
    // Strip timing tokens like "1 ms" / "200ms" so "ms" (milliseconds) is never mistaken for M.S. (Master of Science)
    const sanitized = text.replace(/\b\d+(?:\.\d+)?\s*ms\b/gi, ' ');
    const lower = sanitized.toLowerCase();
    let level = 'ANY';
    let isMandatory = false;

    if (/\b(ph\.?d|doctorate)\b/i.test(lower)) {
        level = 'PHD';
    } else if (/\b(master'?s|master\s+of|m\.?tech|m\.sc|m\.?c\.?a|mba)\b/i.test(lower) || /\bM\.S\.?(?:\s+in\b|\b)/.test(sanitized)) {
        level = 'MASTER';
    } else if (/\b(bachelor'?s|b\.?tech|b\.?e|b\.?s|b\.?c\.?a|degree in computer science)\b/i.test(lower)) {
        level = 'BACHELOR';
    }

    if (/\b(degree required|must possess a degree|minimum bachelor'?s)\b/i.test(lower)) {
        isMandatory = true;
    }

    return { requiredLevel: level, isMandatory };
}

/**
 * Parses raw JD text into typed requirements with importance and criticality.
 *
 * @param {string} jdText
 * @returns {Object} Structured JD
 */
function parseJobDescription(jdText = '') {
    return tracer.startActiveSpan('kivi.jd.parse', {
        attributes: {
            'kivi.operation.type': 'jd_parse'
        }
    }, (span) => {
        try {
            if (!jdText || typeof jdText !== 'string') {
                span.setStatus({ code: SpanStatusCode.OK });
                return {
                    archetype: 'SOFTWARE_ENGINEER',
                    requiredYearsExp: 0,
                    educationRequirement: { requiredLevel: 'ANY', isMandatory: false },
                    requirements: []
                };
            }

            const archetype = inferArchetype(jdText);
            span.setAttribute('kivi.job.archetype', archetype);
            const requiredYearsExp = extractRequiredYears(jdText);
            const educationRequirement = extractRequiredEducation(jdText);

            // Split inline JD section headers & clauses so Must-Have vs Good-to-Have vs Preferred never bleed together
            const normalizedJdText = jdText
                .replace(/\b(Must-Have Skills|Good-to-Have Skills|Nice to Have|Preferred Qualifications|Key Responsibilities|Responsibilities|Requirements|Qualifications|Keywords)\b/gi, '\n$1')
                .replace(/\s+-\s+(?=[A-Z])/g, '\n- ');
            const lines = normalizedJdText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            const requirements = [];
            const seenTech = new Set();
            const seenCanonicals = new Set();
            let reqIndex = 1;
            let sectionCriticality = 'NORMAL'; // 'CRITICAL' | 'PREFERRED' | 'NORMAL'

            for (const line of lines) {
                if (/^(?:must-have\s+skills?|requirements|mandatory)/i.test(line)) {
                    sectionCriticality = 'CRITICAL';
                } else if (/^(?:good-to-have\s+skills?|preferred\s+qualifications|nice\s+to\s+have|keywords|what\s+you'?ll\s+do|key\s+responsibilities)/i.test(line)) {
                    sectionCriticality = 'PREFERRED';
                }

                const isCriticalLine = (sectionCriticality === 'CRITICAL' || CRITICAL_KEYWORDS.some(rx => rx.test(line))) &&
                    !/\b(?:familiarity\s+with|knowledge\s+of|ability\s+to\s+work)\b/i.test(line);
                const isPreferredLine = sectionCriticality === 'PREFERRED' || PREFERRED_KEYWORDS.some(rx => rx.test(line));

                // 1. Scan for Technical Skills across lines (deduplicated by canonical skill so git/version control, html/html5 don't double-count)
                for (const [category, skills] of Object.entries(TECH_CATALOG)) {
                    for (const skill of skills) {
                        // Skip generic single-letter/noise false positives when appearing only inside unrelated phrases
                        if (skill === 'java' && /\bjava\s*frameworks?\b/i.test(line) && !/\bjava\b(?!\s*frameworks?)/i.test(line)) {
                            continue;
                        }
                        const escaped = skill.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
                        const rx = new RegExp(`(?:^|[\\s,.;:()/"'|•·-])${escaped}(?:$|[\\s,.;:()/"'|•·-])`, 'i');
                        const canon = toCanonical(skill);

                        if (rx.test(line) && !seenTech.has(skill) && (!canon || !seenCanonicals.has(canon))) {
                            seenTech.add(skill);
                            if (canon) seenCanonicals.add(canon);

                            // Items listed only as parenthetical examples `(e.g., Playwright, Jest, Cypress)` are alternatives, not strict solo blockers
                            const inExampleGroup = new RegExp(`\\((?:e\\.g\\.|like|such as)[^)]*\\b${escaped}\\b`, 'i').test(line);
                            const isMandatory = isCriticalLine && !isPreferredLine && !inExampleGroup;
                            requirements.push({
                                id: `req_tech_${reqIndex++}`,
                                name: skill,
                                category,
                                isMandatory,
                                criticality: isMandatory ? 'CRITICAL' : (isPreferredLine || inExampleGroup ? 'MEDIUM' : 'HIGH'),
                                aliases: [CANONICAL_ALIASES[skill.toLowerCase()]].filter(Boolean)
                            });
                        }
                    }
                }

                // 2. Scan for Domain signals in JD line
                for (const domainTerm of DOMAIN_CATALOG) {
                    const escapedDom = domainTerm.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
                    const domRx = new RegExp(`\\b${escapedDom}\\b`, 'i');
                    if (domRx.test(line) && !seenTech.has(`dom:${domainTerm}`)) {
                        seenTech.add(`dom:${domainTerm}`);
                        requirements.push({
                            id: `req_dom_${reqIndex++}`,
                            name: domainTerm,
                            category: 'DOMAIN',
                            isMandatory: false,
                            criticality: 'MEDIUM',
                            aliases: []
                        });
                    }
                }

                // 3. Scan for Responsibility statements (action verbs at bullet start)
                if (
                    /^[•\-\*\d\.]+\s*(?:design|build|develop|architect|lead|maintain|scale|collaborate|optimize|implement)\b/i.test(line) ||
                    /^(?:responsibilities|duties|what you will do)/i.test(line)
                ) {
                    const cleanResp = line.replace(/^[•\-\*\d\.]+\s*/, '').trim();
                    if (cleanResp.length > 20 && cleanResp.length < 200) {
                        requirements.push({
                            id: `req_resp_${reqIndex++}`,
                            name: cleanResp,
                            category: 'RESPONSIBILITY',
                            isMandatory: isCriticalLine,
                            criticality: isCriticalLine ? 'HIGH' : 'MEDIUM',
                            aliases: []
                        });
                    }
                }
            }

            span.setStatus({ code: SpanStatusCode.OK });
            return {
                archetype,
                requiredYearsExp,
                educationRequirement,
                requirements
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
    parseJobDescription,
    inferArchetype,
    extractRequiredYears,
    extractRequiredEducation
};
