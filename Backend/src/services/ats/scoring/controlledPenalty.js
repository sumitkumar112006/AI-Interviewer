/**
 * @file controlledPenalty.js
 * @module services/ats/scoring/controlledPenalty
 *
 * Implements a bounded, proportional deficit penalty for missing mandatory requirements.
 * Replaces aggressive exponential multiplication with a calibrated penalty curve (max 0.45).
 */

'use strict';

/**
 * Calculates a controlled, bounded penalty factor for missing or partial mandatory requirements.
 *
 * @param {Array<Object>} mandatoryMatches - Matches for requirements marked as isMandatory: true
 * @returns {number} Penalty fraction between 0.00 and 0.45
 */
function calculateControlledPenalty(mandatoryMatches = []) {
    if (!mandatoryMatches || mandatoryMatches.length === 0) return 0.0;

    let totalDeficit = 0;
    let totalWeight = 0;

    for (const match of mandatoryMatches) {
        // Skills/requirements already present in the resume (e.g. score >= 0.35 in SKILLS/SUMMARY)
        // are already penalized in their category buckets; avoid triple-penalizing them globally.
        const matchScore = match.score || 0;
        if (matchScore >= 0.35) {
            // Count only weight baseline without adding artificial deficit for already-matched skills
            const baseWeight = match.criticality === 'CRITICAL' ? 1.5 : match.criticality === 'HIGH' ? 1.2 : 1.0;
            totalWeight += baseWeight;
            continue;
        }

        // Critical requirements weigh 1.5x, High weighs 1.2x, others 1.0x
        let weight = 1.0;
        if (match.criticality === 'CRITICAL') weight = 1.5;
        else if (match.criticality === 'HIGH') weight = 1.2;

        totalWeight += weight;

        // Apply penalty only for missing (0) or negligible (< 0.35) mandatory requirements
        const deficit = Math.max(0, 1.0 - matchScore);
        totalDeficit += deficit * weight;
    }

    if (totalWeight === 0) return 0.0;

    const normalizedDeficitRatio = totalDeficit / totalWeight;

    // Maximum penalty is bounded at 45% (0.45)
    // Prevents score collapse when 1-2 non-critical items are missed
    const penalty = Math.min(0.45, normalizedDeficitRatio * 0.45);

    return Number(penalty.toFixed(4));
}

module.exports = { calculateControlledPenalty };

