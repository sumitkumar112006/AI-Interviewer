/**
 * @file embeddingService.js
 * @module services/ats/matchers/embeddingService
 *
 * Provides batch embedding generation using the configured embedding model with Redis caching.
 * Falls back gracefully to exact & canonical matching if embedding generation is unavailable.
 */

'use strict';

const { GoogleGenerativeAI } = require('@google/generative-ai');
const { GEMINI_API_KEYS } = require('../../../config/aiKeys.config');
const { ACTIVE_PROFILE } = require('../config/embedding.config');
const { getCache, setCache } = require('../../redis.service');
const crypto = require('crypto');

let _keyRotationIdx = 0;

function getValidGeminiKeys() {
    return (GEMINI_API_KEYS || [])
        .filter(k => typeof k === 'string' && k.trim().length > 0)
        .map(k => k.trim());
}

/**
 * Embed a single text string with Redis caching and multi-key failover rotation.
 */
async function embedTextWithCache(text) {
    if (!text || typeof text !== 'string') return null;
    const cleanText = text.trim();
    if (!cleanText) return null;

    const hash = crypto.createHash('sha256').update(`${ACTIVE_PROFILE.model}:${cleanText}`).digest('hex');
    const cacheKey = `ats_emb:${hash}`;

    const cached = await getCache(cacheKey);
    if (cached && Array.isArray(cached)) {
        return cached;
    }

    const keys = getValidGeminiKeys();
    if (!keys.length) return null;

    const startIdx = _keyRotationIdx % keys.length;
    _keyRotationIdx = (_keyRotationIdx + 1) % keys.length;

    for (let offset = 0; offset < keys.length; offset++) {
        const key = keys[(startIdx + offset) % keys.length];
        try {
            const genai = new GoogleGenerativeAI(key);
            const model = genai.getGenerativeModel({ model: ACTIVE_PROFILE.model });
            const result = await model.embedContent(cleanText);
            const vector = result?.embedding?.values || null;
            if (vector) {
                await setCache(cacheKey, vector, 604800); // 7-day TTL
                return vector;
            }
        } catch (err) {
            const msg = err?.message || '';
            const isQuotaOrRate = /429|quota|resource_exhausted|rate/i.test(msg);
            if (!isQuotaOrRate || offset === keys.length - 1) {
                console.warn(`[AtsEmbedder] Embedding notice for "${cleanText.slice(0, 30)}":`, msg);
            }
        }
    }

    return null;
}

/**
 * Generate embedding vectors in bounded concurrent batches (avoids sequential N+1 latency).
 */
async function embedBatch(texts = [], concurrency = 5) {
    if (!Array.isArray(texts) || texts.length === 0) return [];
    const results = [];
    for (let i = 0; i < texts.length; i += concurrency) {
        const slice = texts.slice(i, i + concurrency);
        const settled = await Promise.all(
            slice.map(async (item) => {
                const vec = await embedTextWithCache(item.text);
                return vec ? { ...item, vector: vec } : null;
            })
        );
        for (const entry of settled) {
            if (entry) results.push(entry);
        }
    }
    return results;
}

module.exports = {
    embedTextWithCache,
    embedBatch
};

