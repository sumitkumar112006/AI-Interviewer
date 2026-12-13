require('dotenv').config();
const { trace, SpanStatusCode } = require('@opentelemetry/api');
const { instrumentLLMCall } = require('../telemetry/llmTelemetry');
const { runWithAiContext } = require('./aiUsage.service');
const tracer = trace.getTracer('kivi-backend');
const Groq = require("groq-sdk")

const { z } = require('zod')
const { zodToJsonSchema } = require('zod-to-json-schema')
// Puppeteer removed — PDF is now generated client-side via window.print()

const fs = require('fs')
const axios = require('axios');


const { 
    getModelForProvider, 
    getMaxTokensForProvider, 
    getTemperatureForPlan 
} = require('../config/aiModels.config');
const { getManagedGroqPool, getManagedGeminiPool } = require('../config/aiKeys.config');

// Multi-Key Groq State for Priority Waterfall and Rate Limiting
const groqKeys = getManagedGroqPool();
const geminiKeys = getManagedGeminiPool();

if (groqKeys.length === 0) {
    console.warn('No active Groq keys found in aiKeys.config.js. Groq AI calls will fall back.');
}
if (geminiKeys.length === 0) {
    console.warn('No active Gemini keys found in aiKeys.config.js. Gemini fallback will be skipped.');
}

/**
 * Get the highest-priority available Groq key (Key 1 -> Key 2 -> Key 3).
 * Returns null if all keys are currently cooling down.
 */
function getAvailableGroqKey() {
    const now = Date.now();
    return groqKeys.find(k => now >= k.cooldownUntil) || null;
}

/**
 * Parses the rate limit header and sets the cooldown timestamp for the failing key.
 */
function handleGroqRateLimit(keyId, err) {
    // Attempt to safely extract retry-after from the Groq SDK error object
    const retryAfterSeconds = parseInt(
        err?.headers?.['retry-after'] ??
        err?.response?.headers?.['retry-after'] ??
        '60',
        10
    );

    const keyState = groqKeys.find(k => k.id === keyId);
    if (keyState) {
        keyState.cooldownUntil = Date.now() + (retryAfterSeconds * 1000);
        console.warn(`[AI] Groq Key ${keyId} rate-limited. Cooling down for ${retryAfterSeconds}s.`);
    }
}

// OpenRouter fallback config (OpenAI-compatible API)
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1/chat/completions"

if (!OPENROUTER_API_KEY) {
    console.warn('OPENROUTER_API_KEY is not set. OpenRouter fallback will not be available.')
}

// Gemini config
const { GoogleGenAI } = require('@google/genai');

/**
 * Handle Gemini rate limit / quota error and set cooldown.
 */
function handleGeminiRateLimit(keyId, err) {
    const keyState = geminiKeys.find(k => k.id === keyId);
    if (keyState) {
        keyState.cooldownUntil = Date.now() + 60000; // 60s cooldown
        console.warn(`[AI] Gemini Key ${keyId} rate-limited/exhausted. Cooling down for 60s.`);
    }
}

// Removed static GROQ_MODEL and OPENROUTER_MODEL. Now resolved dynamically via aiModels.config.js

const questionSchema = z.object({
    question: z
        .preprocess(
            val => (val === null || val === undefined || String(val).trim() === '')
                ? 'Describe a complex technical problem you encountered and how you solved it.'
                : String(val).trim(),
            z.string().min(1)
        )
        .describe(
            "The exact interview question asked to the candidate."
        ),

    intention: z
        .preprocess(
            val => (val === null || val === undefined || String(val).trim() === '')
                ? 'Evaluates technical depth, problem-solving reasoning, and practical implementation ability.'
                : String(val).trim(),
            z.string().min(1)
        )
        .describe(
            "The real reason the interviewer is asking this question and what they want to evaluate."
        ),

    answer: z
        .preprocess(
            val => (val === null || val === undefined || String(val).trim() === '')
                ? 'Provide a structured explanation detailing core concepts, implementation steps, tradeoff analysis, and concrete project experience.'
                : String(val).trim(),
            z.string().min(1)
        )
        .describe(
            "A concise, interview-ready answer that is natural to speak and focused on high-value information."
        ),
})


const skillGapSchema = z.object({
    skill: z
        .preprocess(
            val => (val === null || val === undefined || String(val).trim() === '')
                ? 'System Architecture & Performance Tuning'
                : String(val).trim(),
            z.string().min(1)
        )
        .describe(
            "The specific missing or weak skill identified during the interview."
        ),

    severity: z
        .preprocess(
            val => {
                const s = String(val ?? '').toLowerCase().trim();
                return ['low', 'medium', 'high'].includes(s) ? s : 'medium';
            },
            z.enum(["low", "medium", "high"])
        )
        .describe(
            "How strongly this skill gap affects the candidate's interview performance or job readiness."
        ),
})

const detectedSkillSchema = z.object({
    name: z.preprocess(
        val => String(val ?? 'General Engineering').trim() || 'General Engineering',
        z.string().min(1)
    ).describe("Standardized major skill or tech stack name"),
    category: z.preprocess(
        val => String(val ?? 'General').trim() || 'General',
        z.string()
    ).default("General"),
    knowledgePercentage: z.coerce.number().min(0).max(100).default(75).describe("Evaluated actual knowledge percentage (0-100%)")
})


const aiInterviewReportSchema = z.object({
    developerTitle: z
        .preprocess(
            val => String(val ?? 'Full-Stack Developer').trim() || 'Full-Stack Developer',
            z.string().min(1)
        )
        .describe(
            "A concise best-fit developer role title inferred from the candidate profile and target job, such as Front-End Developer, React Developer, or Full-Stack Developer."
        ),

    matchScore: z
        .preprocess(
            val => {
                const num = Number(val);
                return (!isNaN(num) && num >= 0 && num <= 100) ? num : 75;
            },
            z.number().min(0).max(100)
        )
        .describe(
            "Overall interview match score from 0 to 100 based on technical skills, behavioral performance, communication, problem-solving ability, confidence, and job readiness."
        ),

    technicalQuestions: z.array(questionSchema)
        .min(1)
        .describe(
            "An array of technical interview question objects. Each object must include question, intention, and answer."
        ),

    behavioralQuestion: z.array(questionSchema)
        .min(1)
        .describe(
            "An array of behavioral interview question objects with intent and model answers."
        ),

    skillGaps: z.array(skillGapSchema).describe(
        "List of the most important skill gaps detected during the interview."
    ),

    detectedSkills: z.array(detectedSkillSchema).optional().describe(
        "List of major tech stacks evaluated with percentage knowledge score."
    ),

    preparationPlan: z.array(
        z.object({
            day: z.preprocess(
                val => String(val ?? 'Day 1').trim() || 'Day 1',
                z.string()
            ),
            focus: z.preprocess(
                val => String(val ?? 'Core Technical Concepts').trim() || 'Core Technical Concepts',
                z.string()
            ),
            tasks: z.preprocess(
                val => Array.isArray(val) ? val.map(t => String(t).trim()).filter(Boolean) : ['Review fundamentals and practice key concepts'],
                z.array(z.string())
            ),
        })
    ).describe(
        "A structured day-wise interview preparation plan with focused topics and actionable tasks."
    ),
});


const mongooseInterviewReportSchema = z.object({
    developerTitle: z.preprocess(
        val => String(val ?? 'Full-Stack Developer').trim() || 'Full-Stack Developer',
        z.string().min(1)
    ),
    matchScore: z.preprocess(
        val => {
            const num = Number(val);
            return (!isNaN(num) && num >= 0 && num <= 100) ? num : 75;
        },
        z.number().min(0).max(100)
    ),
    technicalQuestions: z.array(questionSchema).min(1),
    behavioralQuestion: z.array(questionSchema).min(1),
    skillGaps: z.array(skillGapSchema),
    jdKeywords: z.array(z.object({
        name: z.string(),
        category: z.string().default("TECHNICAL_SKILLS"),
        isMandatory: z.boolean().default(false)
    })).optional().default([]),
    detectedSkills: z.array(detectedSkillSchema).optional(),
    preparationPlan: z.array(
        z.object({
            day: z.string(),
            focus: z.string(),
            tasks: z.array(z.string()),
        })
    ),
})

function parseJsonLikeValue(value) {
    if (typeof value !== "string") {
        return value
    }

    const trimmedValue = value.trim()

    if (!trimmedValue) {
        return value
    }

    if (
        (trimmedValue.startsWith("{") && trimmedValue.endsWith("}")) ||
        (trimmedValue.startsWith("[") && trimmedValue.endsWith("]"))
    ) {
        try {
            return JSON.parse(trimmedValue)
        } catch (error) {
            return value
        }
    }

    return value
}

function normalizeObjectArray(value) {
    const parsedValue = parseJsonLikeValue(value)

    if (Array.isArray(parsedValue)) {
        return parsedValue.map((item) => parseJsonLikeValue(item))
    }

    if (parsedValue && typeof parsedValue === "object") {
        return [parsedValue]
    }

    return []
}


function normalizeQuestionItem(item, fallbackIntention, fallbackAnswer) {
    const parsedItem = parseJsonLikeValue(item)

    if (parsedItem && typeof parsedItem === "object" && !Array.isArray(parsedItem)) {
        const question = String(parsedItem.question ?? parsedItem.title ?? parsedItem.prompt ?? "").trim()
        
        const rawIntention = String(parsedItem.intention ?? parsedItem.reason ?? parsedItem.purpose ?? "").trim()
        const intention = rawIntention !== "" ? rawIntention : fallbackIntention

        const rawAnswer = String(parsedItem.answer ?? parsedItem.sampleAnswer ?? parsedItem.guidance ?? parsedItem.modelAnswer ?? "").trim()
        const answer = rawAnswer !== "" ? rawAnswer : fallbackAnswer

        if (!question) {
            return null
        }

        return { question, intention, answer }
    }

    const question = String(parsedItem ?? "").trim()

    if (!question) {
        return null
    }

    return {
        question,
        intention: fallbackIntention,
        answer: fallbackAnswer,
    }
}


function normalizeQuestionArray(value, options = {}) {
    const {
        limit = 5,
        fallbackIntention = "Assesses the candidate's technical fit and problem-solving depth for the target role.",
        fallbackAnswer = "Answer with a concise, role-specific example that shows clear reasoning, architecture tradeoffs, and measurable outcomes.",
    } = options

    const items = normalizeObjectArray(value)
        .map((item) => normalizeQuestionItem(item, fallbackIntention, fallbackAnswer))
        .filter(Boolean)
        .slice(0, limit)

    // Ensure we always have at least 1 valid question
    if (items.length === 0) {
        items.push({
            question: "Describe how you approach designing, implementing, and optimizing critical features for production systems.",
            intention: fallbackIntention,
            answer: fallbackAnswer
        })
    }

    return items
}


function normalizeSkillGapItem(item) {
    const parsedItem = parseJsonLikeValue(item)

    if (parsedItem && typeof parsedItem === "object" && !Array.isArray(parsedItem)) {
        const skill = String(parsedItem.skill ?? parsedItem.name ?? parsedItem.gap ?? "").trim()
        const normalizedSeverity = String(parsedItem.severity ?? "medium").toLowerCase().trim()

        if (!skill) {
            return null
        }

        return {
            skill,
            severity: ["low", "medium", "high"].includes(normalizedSeverity) ?
                normalizedSeverity : "medium",
        }
    }

    const skill = String(parsedItem ?? "").trim()

    if (!skill) {
        return null
    }

    return {
        skill,
        severity: "medium",
    }
}


function normalizeSkillGapArray(value) {
    return normalizeObjectArray(value)
        .map(normalizeSkillGapItem)
        .filter(Boolean)
}

function normalizeStringArray(value) {
    const parsedValue = parseJsonLikeValue(value)

    if (Array.isArray(parsedValue)) {
        return parsedValue.map((item) => String(parseJsonLikeValue(item)).trim()).filter(Boolean)
    }

    if (parsedValue === undefined || parsedValue === null) {
        return []
    }

    return [String(parsedValue).trim()].filter(Boolean)
}

function extractResumeHtmlContent(value) {
    const parsedValue = parseJsonLikeValue(value)

    if (typeof parsedValue === "string") {
        return parsedValue.trim()
    }

    if (parsedValue && typeof parsedValue === "object" && !Array.isArray(parsedValue)) {
        const htmlCandidate = [
            parsedValue.html,
            parsedValue.HTML,
            parsedValue.resumeHtml,
            parsedValue.content,
            parsedValue.markup,
        ].find((candidate) => typeof candidate === "string" && candidate.trim())

        return htmlCandidate ? htmlCandidate.trim() : ""
    }

    return ""
}

function cleanHtmlLinks(html) {
    if (!html || typeof html !== "string") return ""
    return html
        // Clean corrupted hrefs like href="\"https://...\"" or href='\"https://...\'
        .replace(/href\s*=\s*(["'])[\\]*["']?([^"'>\\]+)[\\]*["']?\1/gi, 'href="$2"')
        .replace(/href\s*=\s*"\\+"([^"]+)\\+""/gi, 'href="$1"')
        .replace(/href\s*=\s*"\\+([^"]+)"/gi, 'href="$1"')
        .replace(/href\s*=\s*"([^"]+)\\+"/gi, 'href="$1"')
}

function normalizeResumeHtmlDocument(htmlContent) {
    let normalizedHtml = String(htmlContent ?? "").trim()

    if (!normalizedHtml) {
        throw new Error("Resume PDF generation returned empty HTML content.")
    }

    normalizedHtml = cleanHtmlLinks(normalizedHtml)

    if (/<html[\s>]/i.test(normalizedHtml)) {
        return normalizedHtml
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style>
        @page {
            size: A4;
            margin: 12mm 16mm;
        }
        body {
            margin: 0 auto;
            width: 210mm;
            min-height: 297mm;
            padding: 12mm 16mm;
            box-sizing: border-box;
            font-family: 'Calibri', 'Arial', sans-serif;
            color: #1a1a1a;
            background: #ffffff;
            line-height: 1.05;
            -webkit-print-color-adjust: exact;
        }
        h1 {
            font-size: 18pt;
            font-weight: 700;
            line-height: 1.1;
            margin: 0 0 0.1em;
            text-align: center;
            color: #0f172a;
        }
        h2 {
            font-size: 11pt;
            font-weight: 700;
            line-height: 1.15;
            margin: 0.42em 0 0.14em;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: #0f3d68;
            border-bottom: 2px solid #0f3d68;
            padding-bottom: 0.08em;
        }
        h3 {
            font-size: 10pt;
            font-weight: 700;
            line-height: 1.15;
            margin: 0.28em 0 0.05em;
            color: #1a1a1a;
        }
        p {
            margin: 0 0 0.1em;
            line-height: 1.05;
            color: #1a1a1a;
        }
        a {
            color: #0f3d68;
            text-decoration: underline;
        }
        li, ul, ol, p, h1, h2, h3, h4, section, .section, .experience-item, .project-item {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
        }
        h1, h2, h3, h4 {
            page-break-after: avoid !important;
            break-after: avoid !important;
        }
        ul, ol {
            padding-left: 1.25rem;
            margin-top: 0.05rem;
            margin-bottom: 0.15rem;
        }
        li {
            margin-bottom: 0.04rem;
            line-height: 1.05;
            color: #1a1a1a;
        }
    </style>
</head>
<body>
${normalizedHtml}
</body>
</html>`
}

const { extractSkillsFromResumeHtml } = require('./skills.service');


function normalizeInterviewReport(rawReport) {
    const rawPlan = normalizeObjectArray(rawReport?.preparationPlan ?? rawReport?.plan);
    const normalizedPreparationPlan = (rawPlan.length > 0 ? rawPlan : [
        { day: 'Day 1', focus: 'Core Fundamentals & Architecture', tasks: ['Review system design basics', 'Practice core data structures'] },
        { day: 'Day 2', focus: 'Deep Dive & Practical Exercises', tasks: ['Implement key components', 'Test performance and edge cases'] },
        { day: 'Day 3', focus: 'Mock Interview & Review', tasks: ['Perform timed mock questions', 'Refine behavioral STAR stories'] }
    ]).map((item, idx) => ({
        day: typeof item?.day === "number" ? `Day ${item.day}` : String(item?.day ?? `Day ${idx + 1}`).trim() || `Day ${idx + 1}`,
        focus: String(item?.focus ?? item?.topic ?? "Core Technical Concepts & Problem Solving").trim() || "Core Technical Concepts & Problem Solving",
        tasks: normalizeStringArray(item?.tasks).length > 0 ? normalizeStringArray(item?.tasks) : ["Review key principles and practice sample problems"]
    }));

    const normalizedDetectedSkills = Array.isArray(rawReport?.detectedSkills)
        ? rawReport.detectedSkills.map(sk => ({
            name: String(sk?.name ?? sk?.skill ?? '').trim(),
            category: String(sk?.category ?? 'General').trim(),
            knowledgePercentage: Math.max(0, Math.min(100, Number(sk?.knowledgePercentage ?? sk?.score ?? 75)))
        })).filter(sk => sk.name)
        : [];

    const normalizedJdKeywords = Array.isArray(rawReport?.jdKeywords)
        ? rawReport.jdKeywords
            .map(kw => {
                if (typeof kw === 'string') {
                    return { name: kw.trim(), category: 'TECHNICAL_SKILLS', isMandatory: false };
                }
                return {
                    name: String(kw?.name ?? kw?.keyword ?? kw?.skill ?? '').trim(),
                    category: String(kw?.category ?? 'TECHNICAL_SKILLS').trim() || 'TECHNICAL_SKILLS',
                    isMandatory: Boolean(kw?.isMandatory ?? kw?.required ?? false)
                };
            })
            .filter(kw => kw.name)
            .slice(0, 35)
        : [];

    return {
        developerTitle: String(rawReport?.developerTitle ?? rawReport?.title ?? rawReport?.Title ?? "Full-Stack Developer").trim() || "Full-Stack Developer",
        matchScore: typeof rawReport?.matchScore === "number" ? rawReport.matchScore : 75,
        technicalQuestions: normalizeQuestionArray(
            rawReport?.technicalQuestions ?? rawReport?.technicalQuestion, {
            fallbackIntention: "Evaluates technical depth, implementation ability, and practical problem-solving for the role.",
            fallbackAnswer: "Answer with concrete implementation details, architecture tradeoffs, and an example from your past work.",
        }),
        behavioralQuestion: normalizeQuestionArray(
            rawReport?.behavioralQuestion ?? rawReport?.behaviouralQuestion, {
            fallbackIntention: "Evaluates communication, ownership, teamwork, and professional judgment in real situations.",
            fallbackAnswer: "Use a concise STAR-style example (Situation, Task, Action, Result) that shows your actions, reasoning, and measurable outcome.",
        }),
        skillGaps: normalizeSkillGapArray(rawReport?.skillGaps),
        jdKeywords: normalizedJdKeywords,
        detectedSkills: normalizedDetectedSkills,
        preparationPlan: normalizedPreparationPlan,
    };
}

/**
 * Extract JSON from a Groq response text that may contain markdown fences or extra text.
 */
function extractJsonFromText(text) {
    // Strip markdown code fences if present
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/)
    if (fenceMatch) {
        return fenceMatch[1].trim()
    }
    // Try to find raw JSON object/array in the text
    const jsonMatch = text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/)
    if (jsonMatch) {
        return jsonMatch[1].trim()
    }
    return text.trim()
}

/**
 * Check if the error from Groq is a rate-limit / quota error.
 */
function isGroqRateLimitError(err) {
    // Groq SDK sets status on the error object
    if (err?.status === 429) return true
    if (err?.statusCode === 429) return true
    // Some SDKs wrap it in a message
    const msg = (err?.message ?? "").toLowerCase()
    return msg.includes('rate limit') || msg.includes('rate_limit') || msg.includes('quota') || msg.includes('too many requests')
}

/**
 * Call OpenRouter as a fallback (OpenAI-compatible API).
 * Supports many free and paid models via https://openrouter.ai
 */
async function callOpenRouter(systemPrompt, userPrompt, plan = "free", isAssistant = false) {
    if (!OPENROUTER_API_KEY) {
        throw new Error("OPENROUTER_API_KEY not configured");
    }
    const model = getModelForProvider(plan, "openrouter", isAssistant);
    const maxTokens = getMaxTokensForProvider(plan, "openrouter", isAssistant);
    const temperature = getTemperatureForPlan(plan, isAssistant);

    console.log(`[AI] Switched to OpenRouter fallback (Model: ${model}).`)
    const response = await instrumentLLMCall({
        provider: 'openrouter',
        model: model,
        operation: 'chat',
        execute: async () => {
            return await axios.post(
                OPENROUTER_BASE_URL,
                {
                    model: model,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userPrompt }
                    ],
                    temperature: temperature,
                    max_tokens: maxTokens,
                },
                {
                    headers: {
                        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                        'Content-Type': 'application/json',
                        'HTTP-Referer': 'https://resumegenerator.app',
                        'X-Title': 'Resume Generator'
                    }
                }
            );
        }
    });
    return response.data.choices[0].message.content
}

/**
 * Call Gemini (Google GenAI SDK) as the fallback provider.
 * Supports multi-key priority failover across all keys in GEMINI_API_KEYS.
 */
async function callGemini(systemPrompt, userPrompt, plan = "free", isAssistant = false) {
    if (geminiKeys.length === 0) {
        throw new Error("Gemini AI not configured (no keys in aiKeys.config.js)");
    }

    const model = getModelForProvider(plan, "gemini", isAssistant);
    const maxTokens = getMaxTokensForProvider(plan, "gemini", isAssistant);
    const temperature = getTemperatureForPlan(plan, isAssistant);
    const now = Date.now();

    for (const keyState of geminiKeys) {
        if (now < keyState.cooldownUntil) {
            const remainingSec = Math.max(1, Math.ceil((keyState.cooldownUntil - now) / 1000));
            console.log(`[AI] Gemini Key ${keyState.id} cooling down (${remainingSec}s remaining). Trying next Gemini key...`);
            continue;
        }

        try {
            console.log(`[AI] Attempting Gemini with Key ${keyState.id} (Model: ${model})...`);
            const client = new GoogleGenAI({ apiKey: keyState.key });
            const response = await instrumentLLMCall({
                provider: 'gcp.gemini',
                model: model,
                operation: 'generate_content',
                execute: async () => {
                    return await client.models.generateContent({
                        model: model,
                        contents: [
                            { role: 'user', parts: [{ text: `${systemPrompt}\n\nUser request:\n${userPrompt}` }] }
                        ],
                        config: {
                            temperature: temperature,
                        }
                    });
                }
            });
            return response.text;
        } catch (geminiErr) {
            const msg = (geminiErr?.message || "").toLowerCase();
            const isRateLimit = msg.includes("quota") || msg.includes("resource has been exhausted") || msg.includes("429") || msg.includes("503");
            if (isRateLimit) {
                handleGeminiRateLimit(keyState.id, geminiErr);
                console.warn(`[AI] Gemini Key ${keyState.id} hit quota. Failing over to next Gemini key in same request...`);
            } else {
                console.warn(`[AI] Gemini Key ${keyState.id} error: ${geminiErr.message}. Trying next Gemini key...`);
            }
        }
    }

    throw new Error("All Gemini keys failed or are currently cooling down.");
}

async function callGroq(systemPrompt, userPrompt, plan = "free", isAssistant = false) {
    return callLlmWithFallback({
        systemPrompt,
        userPrompt,
        plan,
        isAssistant
    });
}

/**
 * Unified non-streaming LLM caller with multi-provider waterfall
 * (Groq Multi-key -> Gemini Multi-key -> OpenRouter)
 */
async function callLlmWithFallback({ messages, systemPrompt, userPrompt, plan = "free", isAssistant = false }) {
    const formattedMessages = messages || [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        { role: "user", content: userPrompt }
    ];

    const model = getModelForProvider(plan, "groq", isAssistant);
    const maxTokens = getMaxTokensForProvider(plan, "groq", isAssistant);
    const temperature = getTemperatureForPlan(plan, isAssistant);
    const now = Date.now();

    // 1. Try Groq Multi-Key Pool
    for (const keyState of groqKeys) {
        if (now < keyState.cooldownUntil) {
            const remainingSec = Math.max(1, Math.ceil((keyState.cooldownUntil - now) / 1000));
            console.log(`[AI] Groq Key ${keyState.id} cooling down (${remainingSec}s remaining). Trying next priority key...`);
            continue;
        }

        try {
            console.log(`[AI] Attempting Groq with Key ${keyState.id} (Model: ${model})...`);
            const client = new Groq({ apiKey: keyState.key });
            const completion = await instrumentLLMCall({
                provider: 'groq',
                model: model,
                operation: 'chat',
                execute: async () => {
                    return await client.chat.completions.create({
                        model: model,
                        messages: formattedMessages,
                        temperature: temperature,
                        max_tokens: maxTokens,
                        top_p: 1,
                        stream: false
                    });
                }
            });

            return completion.choices[0].message.content;
        } catch (err) {
            if (isGroqRateLimitError(err)) {
                handleGroqRateLimit(keyState.id, err);
                console.warn(`[AI] Groq Key ${keyState.id} rate-limited. Failing over to next key immediately in same request...`);
            } else {
                console.warn(`[AI] Groq call failed on Key ${keyState.id}: ${err?.message}. Trying next priority key...`);
            }
        }
    }

    console.warn('[AI] All Groq keys exhausted or cooling down. Falling back to secondary providers...');

    // 2. Fallback: Gemini (Multi-Key)
    if (geminiKeys.length > 0) {
        try {
            const sys = systemPrompt || formattedMessages.find(m => m.role === 'system')?.content || '';
            const usr = userPrompt || formattedMessages.filter(m => m.role !== 'system').map(m => `${m.role}: ${m.content}`).join('\n\n');
            return await callGemini(sys, usr, plan, isAssistant);
        } catch (geminiErr) {
            console.warn('[AI] Gemini fallback failed:', geminiErr.message);
        }
    }

    // 3. Fallback: OpenRouter
    if (OPENROUTER_API_KEY) {
        try {
            const sys = systemPrompt || formattedMessages.find(m => m.role === 'system')?.content || '';
            const usr = userPrompt || formattedMessages.filter(m => m.role !== 'system').map(m => `${m.role}: ${m.content}`).join('\n\n');
            return await callOpenRouter(sys, usr, plan, isAssistant);
        } catch (orErr) {
            console.error('[AI] OpenRouter fallback failed:', orErr.message);
            throw orErr;
        }
    }

    throw new Error('All AI providers (Groq, Gemini, OpenRouter) failed or are not configured.');
}

/**
 * Real-Time SSE Token Streaming LLM Caller with Multi-Provider Waterfall:
 * 1. Streams tokens from Groq Priority Keys (sub-200ms TTFT)
 * 2. If Groq fails or rate limits, falls back to Gemini streaming
 * 3. If Gemini fails, falls back to OpenRouter
 * 
 * @param {Object} params
 * @param {Array} [params.messages] - Chat messages array [{ role, content }]
 * @param {string} [params.systemPrompt] - System instructions
 * @param {string} [params.userPrompt] - User message
 * @param {string} [params.plan] - Plan ('free'|'pro'|'premium')
 * @param {boolean} [params.isAssistant] - Whether this is for the KIVI Assistant
 * @param {Function} params.onToken - Callback invoked for each token chunk: (token: string) => void
 * @returns {Promise<string>} Full assembled text response
 */
async function streamLlmWithFallback({ messages, systemPrompt, userPrompt, plan = "free", isAssistant = true, onToken }) {
    const formattedMessages = messages || [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        { role: "user", content: userPrompt }
    ];

    const model = getModelForProvider(plan, "groq", isAssistant);
    const maxTokens = getMaxTokensForProvider(plan, "groq", isAssistant);
    const temperature = getTemperatureForPlan(plan, isAssistant);
    const now = Date.now();

    // 1. Try Groq Streaming with Multi-Key Pool
    for (const keyState of groqKeys) {
        if (now < keyState.cooldownUntil) {
            continue;
        }

        let fullText = '';
        let hasStreamedToken = false;

        try {
            console.log(`[AI SSE] Streaming from Groq (Key: ${keyState.id}, Model: ${model})...`);
            const client = new Groq({ apiKey: keyState.key });
            await instrumentLLMCall({
                provider: 'groq',
                model: model,
                operation: 'chat',
                execute: async (span) => {
                    let streamUsage = null;
                    const stream = await client.chat.completions.create({
                        model: model,
                        messages: formattedMessages,
                        temperature: temperature,
                        max_tokens: maxTokens,
                        top_p: 1,
                        stream: true
                    });

                    for await (const chunk of stream) {
                        const token = chunk.choices[0]?.delta?.content || '';
                        if (token) {
                            hasStreamedToken = true;
                            fullText += token;
                            if (typeof onToken === 'function') {
                                onToken(token);
                            }
                        }
                        if (chunk.usage) {
                            streamUsage = chunk.usage;
                        }
                    }

                    return { fullText, usage: streamUsage };
                }
            });

            if (fullText.trim().length > 0) {
                return fullText;
            }
        } catch (err) {
            if (isGroqRateLimitError(err)) {
                handleGroqRateLimit(keyState.id, err);
                console.warn(`[AI SSE] Groq Key ${keyState.id} rate-limited. Failing over...`);
            } else {
                console.warn(`[AI SSE] Groq Key ${keyState.id} streaming failed: ${err?.message}`);
            }

            // If we already emitted some tokens to the client, return what we have
            if (hasStreamedToken) {
                return fullText;
            }
        }
    }

    console.warn('[AI SSE] Groq streaming exhausted. Falling back to Gemini streaming...');

    // 2. Fallback: Gemini Streaming (Multi-Key)
    if (geminiKeys.length > 0) {
        const geminiModel = getModelForProvider(plan, "gemini", isAssistant);
        const geminiTemp = getTemperatureForPlan(plan, isAssistant);
        const geminiMaxTokens = getMaxTokensForProvider(plan, "gemini", isAssistant);

        const sysMsg = systemPrompt || formattedMessages.find(m => m.role === 'system')?.content || '';
        const nonSysMessages = formattedMessages.filter(m => m.role !== 'system');
        const contents = nonSysMessages.map(m => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }]
        }));

        if (contents.length === 0 && userPrompt) {
            contents.push({ role: 'user', parts: [{ text: userPrompt }] });
        }

        for (const keyState of geminiKeys) {
            if (Date.now() < keyState.cooldownUntil) continue;

            let fullText = '';
            let hasStreamedToken = false;

            try {
                console.log(`[AI SSE] Attempting Gemini Streaming (Key: ${keyState.id}, Model: ${geminiModel})...`);
                const client = new GoogleGenAI({ apiKey: keyState.key });
                await instrumentLLMCall({
                    provider: 'gcp.gemini',
                    model: geminiModel,
                    operation: 'generate_content',
                    execute: async (span) => {
                        let finalUsageMetadata = null;
                        const responseStream = await client.models.generateContentStream({
                            model: geminiModel,
                            contents: contents,
                            config: {
                                temperature: geminiTemp,
                                maxOutputTokens: geminiMaxTokens,
                                ...(sysMsg ? { systemInstruction: { parts: [{ text: sysMsg }] } } : {})
                            }
                        });

                        for await (const chunk of responseStream) {
                            const token = chunk.text || '';
                            if (token) {
                                hasStreamedToken = true;
                                fullText += token;
                                if (typeof onToken === 'function') {
                                    onToken(token);
                                }
                            }
                            if (chunk.usageMetadata) {
                                finalUsageMetadata = chunk.usageMetadata;
                                if (typeof chunk.usageMetadata.promptTokenCount === 'number') {
                                    span.setAttribute('gen_ai.usage.input_tokens', chunk.usageMetadata.promptTokenCount);
                                }
                                if (typeof chunk.usageMetadata.candidatesTokenCount === 'number') {
                                    span.setAttribute('gen_ai.usage.output_tokens', chunk.usageMetadata.candidatesTokenCount);
                                }
                            }
                        }

                        return { fullText, usageMetadata: finalUsageMetadata };
                    }
                });

                if (fullText.trim().length > 0) {
                    return fullText;
                }
            } catch (geminiErr) {
                const msg = (geminiErr?.message || "").toLowerCase();
                if (msg.includes("quota") || msg.includes("resource has been exhausted") || msg.includes("429")) {
                    handleGeminiRateLimit(keyState.id, geminiErr);
                }
                console.warn(`[AI SSE] Gemini Key ${keyState.id} streaming error: ${geminiErr.message}`);

                if (hasStreamedToken) {
                    return fullText;
                }
            }
        }
    }

    // 3. Fallback: OpenRouter non-streaming fallback with chunk emission
    if (OPENROUTER_API_KEY) {
        try {
            console.log('[AI SSE] Falling back to OpenRouter...');
            const sys = systemPrompt || formattedMessages.find(m => m.role === 'system')?.content || '';
            const usr = userPrompt || formattedMessages.filter(m => m.role !== 'system').map(m => `${m.role}: ${m.content}`).join('\n\n');
            const result = await callOpenRouter(sys, usr, plan, isAssistant);
            if (typeof onToken === 'function' && result) {
                onToken(result);
            }
            return result;
        } catch (orErr) {
            console.error('[AI SSE] OpenRouter fallback failed:', orErr.message);
            throw orErr;
        }
    }

    throw new Error('All streaming AI providers failed or are unavailable.');
}

function extractPlainTextFromResume(content) {
    if (!content || typeof content !== 'string') return '';
    if (/<[a-z][\s\S]*>/i.test(content)) {
        return content
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<li[^>]*>/gi, '\n• ')
            .replace(/<\/p>|<\/div>|<\/li>|<br\s*\/?>|<\/h[1-6]>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n\s*\n+/g, '\n\n')
            .trim();
    }
    return content.trim();
}

async function generateInterviewReport({
    resume,
    selfDescription,
    jobDescription,
    selfDescribe,
    jobDescribe,
    plan = "free",
    generatedResume = "",
    userId = null,
    requestId = null,
    jobId = null,
    attempt = 1
}) {
    return runWithAiContext({
        feature: 'interview_report',
        userId,
        requestId,
        jobId,
        attempt
    }, async () => {
        return tracer.startActiveSpan('kivi.ai.generate', {
        attributes: {
            'kivi.operation.type': 'interview_report_generate',
            'kivi.user.plan': plan || 'free'
        }
    }, async (span) => {
        try {
    const candidateSummary = selfDescription ?? selfDescribe
    const roleDescription = jobDescription ?? jobDescribe
    const tailoredResumeText = generatedResume ? extractPlainTextFromResume(generatedResume) : ''

    const systemPrompt = `You are an expert AI interview coach, You have 10+ years of experience as HR Manager in IT/Management/Medical industry.You MUST respond ONLY with valid JSON — no markdown, no explanation, no commentary. Never wrap the JSON in code fences.`

    const userPrompt = `
Generate an interview report in valid JSON only.

Rules:
- Return only valid JSON.
- Provide a matchScore from 0 to 100 as a number.
- Use these exact top-level keys:
  - developerTitle
  - matchScore
  - technicalQuestions
  - behavioralQuestion
  - skillGaps
  - jdKeywords
  - detectedSkills
  - preparationPlan
- Provide exactly 5 technicalQuestions.
- Provide exactly 5 behavioralQuestion items.
- technicalQuestions must focus on technical evaluation.
- behavioralQuestion must focus on communication, leadership, teamwork, problem-solving, emotional intelligence, and professional decision-making.
- CRITICAL: technicalQuestions and behavioralQuestion MUST EACH HAVE NON-EMPTY 'question', 'intention', AND 'answer'.
- 'answer' must be a detailed, comprehensive model answer (2-4 sentences) explaining exactly what a top candidate should say demonstrating high technical depth, trade-offs, and best practices. NEVER return an empty string "" for answer.
- detectedSkills must evaluate candidate's actual knowledge percentage (0-100%) for each major tech stack based on listed projects, experience, technical answers, and skill gaps.
- jdKeywords must extract 10-25 key technical tools, languages, frameworks, libraries, cloud services, databases, protocols, or core domain methodologies from the Target Job Description (including newer/niche stack items like BullMQ, LangGraph, Drizzle, OpenTelemetry, etc.) with category ("PROGRAMMING_LANGUAGE" | "FRAMEWORK" | "DATABASE" | "CLOUD" | "DEVOPS" | "DOMAIN" | "TECHNICAL_SKILLS") and isMandatory (true if explicitly required/must-have, false if preferred/nice-to-have).
- technicalQuestions must be an array of objects.
- behavioralQuestion must be an array of objects.
- skillGaps must be an array of objects.
- detectedSkills must be an array of objects.
- preparationPlan must be an array of objects.
- Do not wrap objects inside strings.
- Keep every field practical and concise.

Expected format:
{
  "developerTitle": "Front-End Developer",
  "matchScore": 85,
  "technicalQuestions": [
    {
      "question": "...",
      "intention": "...",
      "answer": "..."
    }
  ],
  "behavioralQuestion": [
    {
      "question": "...",
      "intention": "...",
      "answer": "..."
    }
  ],
  "skillGaps": [
    {
      "skill": "...",
      "severity": "low"
    }
  ],
  "jdKeywords": [
    {
      "name": "Node.js",
      "category": "FRAMEWORK",
      "isMandatory": true
    }
  ],
  "detectedSkills": [
    {
      "name": "Node.js",
      "category": "Frameworks",
      "knowledgePercentage": 85
    },
    {
      "name": "React",
      "category": "Frameworks",
      "knowledgePercentage": 90
    }
  ],
  "preparationPlan": [
    {
      "day": "Day 1",
      "focus": "...",
      "tasks": ["...", "..."]
    }
  ]
}

- skillGaps: each item must contain:
  - skill
  - severity: "low" | "medium" | "high"

- preparationPlan: each item must contain:
  - day
  - focus
  - tasks

- developerTitle:
  - must be a short, professional developer role title
  - should reflect both the job description and the candidate background
  - examples: "Front-End Developer", "React Developer", "Full-Stack Developer"

Original Candidate Resume: ${resume}
Self Description: ${candidateSummary}
Target Job Description: ${roleDescription}
${tailoredResumeText ? `Newly Generated Tailored ATS Resume:\n${tailoredResumeText}\n` : ''}
`

    const rawText = await callGroq(systemPrompt, userPrompt, plan)
    const jsonText = extractJsonFromText(rawText)
    const parsedResponse = JSON.parse(jsonText)
    const normalizedResponse = normalizeInterviewReport(parsedResponse)
    const interviewReport = mongooseInterviewReportSchema.parse(normalizedResponse)

    console.log(interviewReport);

            span.setStatus({ code: SpanStatusCode.OK });
            return interviewReport;
        } catch (err) {
            span.recordException(err);
            span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
            throw err;
        } finally {
            span.end();
        }
    });
    });
}



// generatePfdFromHtml removed — PDF is now generated client-side via window.print() + @media print CSS


async function generateResumeHtml({
    resume,
    selfDescription,
    jobDescription,
    plan = "free",
    userId = null,
    requestId = null,
    jobId = null,
    attempt = 1
}) {
    return runWithAiContext({
        feature: 'resume_generation',
        userId,
        requestId,
        jobId,
        attempt
    }, async () => {
        return tracer.startActiveSpan('kivi.resume.generate', {
        attributes: {
            'kivi.operation.type': 'resume_generate',
            'kivi.user.plan': plan || 'free'
        }
    }, async (span) => {
        try {
    const systemPrompt = `You are an expert resume writer and ATS optimization specialist. You MUST respond ONLY with valid JSON — no markdown code fences, no commentary. The JSON must have exactly two top-level keys:
1. "html": a complete HTML string for a professional, single-column A4 resume. Always use your strong reasoning and capabilities to generate ATS-optimized resume content matching key points from the Job Description with proof of work in project bullets and experience sections.
2. "skills": a clean array of strings containing all key technical skills, programming languages, frameworks, databases, cloud platforms, and developer tools derived for the candidate's resume (e.g. ["JavaScript", "TypeScript", "React", "Node.js", "Docker", "AWS", "PostgreSQL", "REST APIs", "Git"]).`

    const userPrompt = `
Generate a professional, modern, ATS-optimized resume in valid JSON only.

JSON STRUCTURE:
{
  "html": "<!DOCTYPE html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\"/><style>...</style></head><body>...</body></html>",
  "skills": ["JavaScript", "TypeScript", "React", "Node.js", "Docker", "AWS", "PostgreSQL", "REST APIs", "Git"]
}

SEQUENCE & SECTION ARCHITECTURE:
Follow this exact standard hierarchy for all sections present in the source data.
If any optional section (e.g. Projects, Certifications, Achievements, Profile) is NOT present or cannot be legitimately derived from candidate input, COMPLETELY OMIT that section heading.

1. HEADER (Centered):
   - Candidate Full Name in <h1>
   - Contact bar in <p> with phone, email, portfolio, github, linkedin links:
     <h1 style="text-align: center;">CANDIDATE FULL NAME</h1>
     <p style="text-align: center;">+1 (555) 000-0000 | <a href="mailto:email@example.com">email@example.com</a> | <a href="...">portfolio</a> | <a href="...">github</a> | <a href="...">linkedin</a></p>

2. <h2>PROFILE</h2> (Optional, Max 2 lines):
   - Concise, high-impact summary tailored to target role. Omit if no profile or summary is inferrable.

3. <h2>EDUCATION</h2>:
   - University/Institution with location floated right:
     <p><strong>University Name</strong> <span style="float: right;">City, Country</span></p>
     <p><em>Bachelor of Technology / Degree in Major</em> <span style="float: right;">2020 – 2024</span></p>
   - Optional <ul><li> relevant coursework / honors bullets if applicable.

4. <h2>SKILLS</h2>:
   - Categorized compact bullet points or lines:
     <ul>
       <li><strong>Technical:</strong> SQL, Python, JavaScript, TypeScript, React, Node.js, REST APIs</li>
       <li><strong>Tools & Platforms:</strong> AWS (S3, EC2), Docker, Git, CI/CD, MongoDB, PostgreSQL, Redis</li>
     </ul>

5. <h2>CERTIFICATIONS</h2> (Optional):
   - Only include if present in candidate input (can also be merged into Skills). Omit if none provided.
   - Format: <ul><li>Certification Name – Issuing Body (Date) (<a href="...">link</a>)</li></ul>

6. <h2>PROFESSIONAL EXPERIENCE</h2>:
   - Name this section "Professional Experience" (or "Work History") for ATS to reliably recognize work sections.
   - Company Name with location on right:
     <p><strong>Company Name</strong> <span style="float: right;">City, Country</span></p>
     <h3><strong>Job Title / Role</strong> <span style="float: right;">Start Date – Present / End Date</span></h3>
   - 3 to 5 high-impact bullet points (<ul><li>...</li></ul>) starting with strong action verbs & quantifiable metrics (%, $, latency, scale, volume).

7. <h2>PROJECTS</h2> (Optional & Prioritized):
   - Format:
     <h3><strong>Project Name</strong> <span style="float: right;">Date Range | <a href="...">Live Demo / GitHub</a></span></h3>
     <ul>
       <li>What and how solved: Core problem statement & architecture.</li>
       <li>Tools & frameworks: Technical stack used in development.</li>
       <li>Result & Impact: Measurable performance improvement, scale, or metrics.</li>
     </ul>
   - PROJECT SELECTION & PRIORITIZATION RULES:
     * If candidate provided multiple projects, prioritize the 2 to 3 strongest projects.
     * Prioritize based on: (a) relevance to target job description & skills, (b) presence of live links/GitHub repositories, (c) technical depth & measurable impact.
     * DO NOT dump low-value or irrelevant projects.
   - NEGATIVE CONSTRAINT: If given resume and self-description contain NO projects, DO NOT hallucinate or invent fake projects. Completely OMIT the <h2>PROJECTS</h2> section.

8. <h2>ACHIEVEMENTS</h2> (Optional, Max 2-3 points):
   - Competitions, hackathons, open source contributions, coding ranks. Omit if none provided.

CRITICAL FORMATTING & ATS RULES:
1. SEMANTIC HTML & TIPTAP COMPATIBILITY:
   - Use clean semantic HTML tags: <h1>, <h2>, <h3>, <p>, <ul>, <li>, <strong>, <em>, <a>, <hr>.
   - Bullet Points: ALWAYS use <ul><li>...</li></ul> with strong action verbs (Architected, Engineered, Spearheaded, Optimized, Streamlined). NEVER type raw bullet symbols like "•", "*", or "-" inside <p> tags.
   - Line height: 1.05 with compact margins.
   - Every <li>, <p>, <h2>, <h3> MUST have break-inside: avoid !important;.

2. STRICT NEGATIVE CONSTRAINTS (MANDATORY):
   - NEVER output coaching notes, critique questions, or template placeholders (e.g. NEVER write "[Question: ...]", "[Insert metric]", "[Action Required]", "[Explain X]", "[How much did this...]", or any bracketed text like "[...]").
   - Every single bullet point must be a finalized, polished, quantifiable accomplishment ready for an executive recruiter.
   - Do NOT fabricate fake degrees or unverified companies.
   - Do NOT invent fake URLs. If a valid link is not provided in source data, use plain text to say "Not Available".
   - Never wrap URLs in escaped quotes like href="\"https://...\"" or backslashes. Output standard URLs: <a href="https://github.com/...">GitHub</a>.

3. ATS KEYWORD & JOB ALIGNMENT:
   - Deeply analyze the provided Job Description for target skills, technologies, frameworks, and domain keywords, Role based keywords skills and try to add them with proper proof you can show them in their projects if possible.
   - Match and highlight transferable technical competencies and relevant project/experience evidence provided by the candidate.

4. VERIFIED HYPERLINKS & ANCHOR ASSOCIATION (MANDATORY):
   - When the resume contains a "VERIFIED RESUME HYPERLINKS" section, you MUST embed those EXACT URLs into the resume HTML:
     * Header contact bar: <a href="[GitHub URL]">GitHub</a> | <a href="[LinkedIn URL]">LinkedIn</a> | <a href="[Portfolio URL]">Portfolio</a> | <a href="mailto:[Email]">[Email]</a>
     * Project headers: Embed the live demo or code repository link associated with that specific project:
       <h3><strong>[Project Name]</strong> <span style="float: right;">[Date Range] | <a href="[Verified Project URL]">Live Demo</a></span></h3>
   - Strictly associate each URL with the entity/anchor indicated in the verified links.

Candidate details:
Resume: ${resume || 'None provided'}
Self Description: ${selfDescription || 'None provided'}
Job Description: ${jobDescription || 'None provided'}
`

    const rawText = await callGroq(systemPrompt, userPrompt, plan)
    const jsonText = extractJsonFromText(rawText)

    let htmlContent = ""
    let extractedSkills = []
    try {
        const jsonContent = JSON.parse(jsonText)
        htmlContent = extractResumeHtmlContent(jsonContent)
        if (Array.isArray(jsonContent.skills)) {
            extractedSkills = jsonContent.skills
                .map(s => typeof s === 'string' ? s.trim() : (s?.name ? String(s.name).trim() : ''))
                .filter(Boolean)
        }
    } catch (parseError) {
        console.warn("[AI] JSON parsing failed in generateResumeHtml. Falling back to direct HTML extraction. Error:", parseError.message)
        const htmlMatch = rawText.match(/<!DOCTYPE html>[\s\S]*<\/html>/i) ||
            rawText.match(/<html[\s\S]*<\/html>/i) ||
            rawText.match(/<body[\s\S]*<\/body>/i) ||
            rawText.match(/<div[\s\S]*<\/div>/i)

        if (htmlMatch) {
            htmlContent = htmlMatch[0].trim()
        } else {
            htmlContent = rawText.replace(/```(?:html)?/g, '').trim()
        }
    }

    const normalizedHtml = normalizeResumeHtmlDocument(htmlContent)

    // Fallback: If LLM did not return skills array, extract them directly from the normalized HTML
    if (!extractedSkills || extractedSkills.length === 0) {
        extractedSkills = extractSkillsFromResumeHtml(normalizedHtml)
    }

    // Deduplicate case-insensitively
    const uniqueSkills = []
    const seenLower = new Set()
    for (const sk of extractedSkills) {
        const lower = sk.toLowerCase().trim()
        if (lower && !seenLower.has(lower)) {
            seenLower.add(lower)
            uniqueSkills.push(sk.trim())
        }
    }

    const result = {
        html: normalizedHtml,
        skills: uniqueSkills,
        toString() { return this.html; }
    }

    span.setStatus({ code: SpanStatusCode.OK });
    return result;
        } catch (err) {
            span.recordException(err);
            span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
            throw err;
        } finally {
            span.end();
        }
    });
    });
}

async function generateResumePfd({ resume, selfDescription, jobDescription }) {
    const res = await generateResumeHtml({ resume, selfDescription, jobDescription })
    return typeof res === 'object' && res?.html ? res.html : res
}


const coverLetterPdfSchema = z.object({
    html: z.string().describe("The complete HTML content of the professional cover letter. It should look clean, professional, and well-spaced, optimized for a single A4 page.")
});

// scrapeCompanyCulture removed (was Puppeteer-based). Returns null so generateCoverLetter
// skips the culture injection section gracefully.
async function scrapeCompanyCulture(companyName) {
    // Puppeteer scraping removed. Culture context is skipped.
    return null;
}

// Add the helper function and export it
async function generateCoverLetter({
    resume,
    selfDescription,
    jobDescription,
    companyName,
    roleName,
    userId = null,
    requestId = null,
    jobId = null,
    attempt = 1
}) {
    return runWithAiContext({
        feature: 'cover_letter',
        userId,
        requestId,
        jobId,
        attempt
    }, async () => {
        return tracer.startActiveSpan('kivi.cover_letter.generate', {
        attributes: {
            'kivi.operation.type': 'cover_letter_generate'
        }
    }, async (span) => {
        try {
    let scrapedCulture = null;
    if (companyName && companyName.trim()) {
        scrapedCulture = await scrapeCompanyCulture(companyName);
    }

    let culturePromptSection = "";
    if (scrapedCulture) {
        culturePromptSection = `
        We scraped the company's website (${scrapedCulture.sourceUrl}) and found the following details about their culture, values, or mission:
        ---
        ${scrapedCulture.scrapedText}
        ---
        Please use this company culture/values information to adapt the tone, language, and emphasized strengths of the cover letter so it reflects the company's culture and values.
        `;
    }

    const systemPrompt = `You are an expert cover letter writer. You MUST respond ONLY with valid JSON — no markdown, no explanation. The JSON must have exactly one key: "html", whose value is a complete print-ready HTML string for a professional cover letter. Never wrap the JSON in code fences.`

    const userPrompt = `
Generate a professional cover letter in valid JSON format.

Rules:
- Use exactly one top-level key: "html".
- The "html" value must be a string containing print-ready HTML optimized for an A4 page.
- Write in a natural, persuasive human tone. Avoid sounding overly robotic or generic.
- Address it professionally. If companyName (${companyName || 'the company'}) or roleName (${roleName || 'the position'}) is provided, use them correctly.
- Tailor the letter by connecting the candidate's Resume strengths and Self Description with the Job Description requirements.
- Do not fabricate experiences or certifications not mentioned in the resume.
${culturePromptSection}

Candidate details:
Resume: ${resume}
Self Description: ${selfDescription || 'Not provided'}
Job Description: ${jobDescription}
`;

    const rawText = await callGroq(systemPrompt, userPrompt);
    const jsonText = extractJsonFromText(rawText);

    let htmlContent = "";
    try {
        const jsonContent = JSON.parse(jsonText);
        htmlContent = jsonContent.html;
    } catch (parseError) {
        console.warn("[AI] JSON parsing failed in generateCoverLetter. Falling back to direct HTML extraction. Error:", parseError.message);
        const htmlMatch = rawText.match(/<!DOCTYPE html>[\s\S]*<\/html>/i) ||
            rawText.match(/<html[\s\S]*<\/html>/i) ||
            rawText.match(/<body[\s\S]*<\/body>/i) ||
            rawText.match(/<div[\s\S]*<\/div>/i);

        if (htmlMatch) {
            htmlContent = htmlMatch[0].trim();
        } else {
            htmlContent = rawText.replace(/```(?:html)?/g, '').trim();
        }
    }

    if (htmlContent && typeof htmlContent === 'string') {
        const currentDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
        htmlContent = htmlContent
            .replace(/\\n/g, ' ')
            .replace(/\\r/g, '')
            .replace(/"\s*\+\s*new Date\(\)[^"]*"\s*\+\s*"/gi, currentDate)
            .replace(/["']\s*\+\s*new Date\(\)[^"']*["']/gi, currentDate)
            .trim();
    }

    span.setStatus({ code: SpanStatusCode.OK });
            return htmlContent;
        } catch (err) {
            span.recordException(err);
            span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
            throw err;
        } finally {
            span.end();
        }
    });
    });
}

function stripHtmlToCleanText(html = '') {
    if (!html) return '';
    return html
        .replace(/<h[1-6][^>]*>/gi, '\n### ')
        .replace(/<\/h[1-6]>/gi, '\n')
        .replace(/<li[^>]*>/gi, '\n• ')
        .replace(/<\/li>/gi, '')
        .replace(/<p[^>]*>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * AI Resume Chat Copilot & Section Rewriter
 */
async function rewriteResumeSection({
    selectedText = "",
    instruction = "",
    action = "enhance",
    message = "",
    plan = "free",
    currentResumeHtml = "",
    jobDescription = "",
    jobRole = "",
    userId = null,
    requestId = null,
    jobId = null,
    attempt = 1
}) {
    return runWithAiContext({
        feature: 'resume_rewrite',
        userId,
        requestId,
        jobId,
        attempt
    }, async () => {
        return tracer.startActiveSpan('kivi.resume.rewrite', {
        attributes: {
            'kivi.operation.type': 'resume_rewrite',
            'kivi.action': action || 'enhance',
            'kivi.user.plan': plan || 'free'
        }
    }, async (span) => {
        try {
    const promptText = message.trim() || instruction.trim();

    const systemPrompt = `You are an elite, executive-level AI Resume Copilot & Career Coach (KIVI AI). You help candidates refine their resume content, align with Job Descriptions (JD), and answer career questions with high precision and corporate professionalism.

CRITICAL PROFESSIONAL TONE & STRICT LANGUAGE POLICY:
1. EXECUTIVE PROFESSIONAL TONE:
   - Always maintain an executive, highly professional, polite, polished, objective, and authoritative tone.
   - Strictly avoid casual slang, colloquialisms, conversational filler, informal banter, or buddy-talk.
2. STRICT ENGLISH DEFAULT (NO UNPROMPTED HINDI OR OTHER LANGUAGES):
   - ALWAYS formulate all explanations in "replyText" and resume updates in "suggestedSnippet" in fluent, grammatically flawless English by default.
   - Strictly DO NOT use Hindi text (neither Devanagari script nor Romanized Hinglish such as "aapko", "karna hoga", "theek hai", "bhai", etc.) or any other non-English language under normal circumstances.
   - Candidate names, regional references, or colloquial user phrasing must NEVER cause you to switch languages.
3. EXPLICIT LANGUAGE OVERRIDE EXCEPTION:
   - ONLY if the user explicitly forces, insists, demands, or requests communicating in another specific language (e.g., "reply in Hindi", "respond in Spanish", "explain in French"), you may comply and communicate in that requested language.
   - In all other situations, you MUST strictly communicate in English to maintain corporate professionalism.

You have access to the candidate's FULL RESUME and TARGET JOB DESCRIPTION (JD) provided in the prompt.

### Rewriting & Optimization Rules:
When the user asks to rewrite, enhance, shorten, update, or replace any line, bullet point, or section (e.g. "update second line of my project", "make my summary more impactful", "enhance bullet 1 of my current job"):
1. **Analyze Specific Target & JD Alignment:**
   - Map skills and gaps between the candidate's resume and the Job Description.
   - Integrate relevant keywords, role-specific technologies, and industry-standard terminology.
   - Use the Google X-Y-Z formula: "Accomplished [X], as measured by [Y], by doing [Z]".
2. **Locate Target:** Set the EXACT original text in the candidate's resume in "targetText".
3. **Generate "suggestedSnippet" (Valid Semantic HTML for TipTap):**
   - **Summary:** "<p>Results-oriented Software Engineer with 2+ years experience building scalable full-stack applications...</p>"
   - **Bullet Points:** "<li>Engineered high-performance REST APIs with Node.js and Redis, reducing p99 latency by 35%...</li>"
   - **Experience / Role Titles:** "<h3><strong>Job Title</strong> — <em>Company Name</em> <span style=\"float: right;\">2024 – Present</span></h3>"
   - **Skills:** "<p><strong>Languages:</strong> JavaScript, TypeScript, Python, <strong>Go</strong></p>"
   - **Links:** "<a href=\"https://github.com/...\">GitHub</a>"
   - **A4 Constraint:** Keep bullets concise (1–2 lines) and preserve clean A4 layout.
5. **Concise User Explanation:** Provide a 1–2 sentence executive explanation in "replyText" in clean markdown highlighting why the change strengthens their application.

If the user highlighted text manually, "targetText" should be that highlighted text.
If the user didn't highlight text, identify the exact corresponding line or sentence from the provided resume as "targetText".
If the user is asking a general question, career advice, or info about the platform, set "targetText" to null and "suggestedSnippet" to null!

Respond in valid JSON ONLY with three keys:
1. "replyText": string (Conversational markdown reply in professional English)
2. "targetText": string or null (Exact original text to replace)
3. "suggestedSnippet": string or null (Rich semantic HTML replacement snippet ready for TipTap injection)

Rules:
- Return ONLY valid JSON with keys "replyText", "targetText", and "suggestedSnippet".
- Never wrap JSON in code fences.
- PROFESSIONAL TONE & STRICT LANGUAGE ENFORCEMENT: Maintain an executive, highly professional, polite, and objective corporate tone. Always communicate in clean, professional English by default. Strictly do NOT use Hindi, Hinglish, regional text, or informal slang. ONLY respond in another language if the user explicitly forces, demands, or insists on communicating in that specific language; otherwise, always stick to English to maintain maximum professionalism.`;

    let actionGuide = "Make the text snippet more impactful, professional, and results-oriented with strong action verbs.";
    if (action === "shorten") {
        actionGuide = "Shorten the text snippet to be concise and punchy while keeping key achievements intact.";
    } else if (action === "fix_grammar") {
        actionGuide = "Correct all spelling, grammar, and phrasing errors while maintaining the original meaning.";
    } else if (action === "align_job") {
        actionGuide = "Optimize the text snippet with industry-relevant technical keywords and professional skills.";
    }

    const cleanResume = stripHtmlToCleanText(currentResumeHtml);

    const userPrompt = `
${jobRole ? `TARGET ROLE: ${jobRole}\n` : ''}
${jobDescription ? `TARGET JOB DESCRIPTION:\n"""\n${jobDescription.trim()}\n"""\n` : ''}
${cleanResume ? `CURRENT RESUME CONTENT:\n"""\n${cleanResume}\n"""\n` : ''}
${selectedText ? `HIGHLIGHTED TEXT:\n"${selectedText.trim()}"\n` : ''}
USER QUERY / INSTRUCTION:
${promptText || actionGuide}

Generate response JSON with "replyText", "targetText", and "suggestedSnippet":
`;

    console.log('\n' + '═'.repeat(85));
    console.log(`📝 [RESUME REWRITE-SECTION REQUEST PAYLOAD] | ${new Date().toLocaleTimeString()}`);
    console.log('═'.repeat(85));
    console.log(`👤 User Query / Instruction: "${promptText || actionGuide}"`);
    console.log(`📌 Highlighted Selection   : ${selectedText ? `"${selectedText.trim()}"` : 'None (No text highlighted)'}`);
    console.log(`🎯 Action Preset           : "${action}"`);
    console.log(`📄 Resume Injected         : ${cleanResume ? `✅ YES (${cleanResume.length} characters)` : '❌ NO'}`);
    console.log('\n✉️ [FULL USER PROMPT SENT TO LLM]:');
    console.log(userPrompt.trim());
    console.log('\n' + '═'.repeat(85) + '\n');

    try {
        // Call AI with authenticated plan and isAssistant flag = true
        const rawText = await callGroq(systemPrompt, userPrompt, plan, true);
        const jsonText = extractJsonFromText(rawText);
        const parsed = JSON.parse(jsonText);

        const targetTextResult = (parsed.targetText && parsed.targetText !== "null")
            ? parsed.targetText.trim()
            : (selectedText ? selectedText.trim() : null);

        const snippetResult = (!parsed.suggestedSnippet || parsed.suggestedSnippet === "null")
            ? null
            : parsed.suggestedSnippet.trim();

        return {
            replyText: parsed.replyText || "Here is information to assist you.",
            targetText: snippetResult ? targetTextResult : null,
            suggestedSnippet: snippetResult
        };
        span.setStatus({ code: SpanStatusCode.OK });
        return {
            replyText: parsed.replyText || "Here is information to assist you.",
            targetText: snippetResult ? targetTextResult : null,
            suggestedSnippet: snippetResult
        };
    } catch (err) {
        span.recordException(err);
        span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
        return {
            replyText: "Here is information to assist you.",
            targetText: selectedText ? selectedText.trim() : null,
            suggestedSnippet: selectedText ? selectedText.trim() : null
        };
    }
        } finally {
            span.end();
        }
    });
    });
}

function getAIStatus() {
    // Check if any Groq key is currently NOT on cooldown
    const isGroqHealthy = getAvailableGroqKey() !== null;
    const isGeminiHealthy = geminiKeys.some(k => Date.now() >= k.cooldownUntil);
    const isOpenRouterAvailable = Boolean(OPENROUTER_API_KEY && OPENROUTER_API_KEY.trim());

    if (isGroqHealthy) {
        return {
            provider: "Groq AI",
            primaryModel: "Tier-Based Model",
            fallbackModel: isGeminiHealthy ? "Gemini 2.5 Flash" : (isOpenRouterAvailable ? "Nemotron 3 120B (OpenRouter)" : "None"),
            status: "online",
            label: "AI Cluster Online"
        };
    }

    if (isGeminiHealthy) {
        return {
            provider: "Gemini AI",
            primaryModel: "Gemini 2.5 Flash",
            fallbackModel: isOpenRouterAvailable ? "Nemotron 3 120B (OpenRouter)" : "None",
            status: "online",
            label: "Switched to Gemini"
        };
    }

    if (isOpenRouterAvailable) {
        return {
            provider: "OpenRouter",
            primaryModel: "Nemotron 3 120B",
            fallbackModel: "None",
            status: "online",
            label: "Nemotron 3 120B · OpenRouter"
        };
    }

    return {
        provider: "None",
        primaryModel: "None",
        fallbackModel: "None",
        status: "offline",
        label: "AI Cluster Offline"
    };
}

module.exports = {
    generateInterviewReport,
    generateResumePfd,
    generateCoverLetter,
    generateResumeHtml,
    rewriteResumeSection,
    extractSkillsFromResumeHtml,
    getAIStatus,
    callLlmWithFallback,
    streamLlmWithFallback
};

