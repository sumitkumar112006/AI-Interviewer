import { sanitizeResumeHtml, parseAndSanitizeSnippet } from './sanitizeResumeHtml.js'

/**
 * Normalizes text for resilient comparisons (collapses whitespace, removes non-breaking spaces).
 */
function normalizeForDiff(str) {
    if (!str || typeof str !== 'string') return ''
    return str
        .replace(/&nbsp;/g, ' ')
        .replace(/[\u00a0\s]+/g, ' ')
        .trim()
}

/**
 * Escapes HTML characters for safe injection.
 */
function escapeHtml(str) {
    if (!str || typeof str !== 'string') return ''
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;')
}

/**
 * Determines whether an HTML fragment represents an entire full resume document
 * or just a targeted section/snippet.
 */
function checkIsFullResume(html, doc, oldHtmlLength) {
    if (!html || !doc) return false
    const text = (doc.body?.textContent || '').toLowerCase()
    const headings = Array.from(doc.body.querySelectorAll('h1, h2, h3, h4'))
    
    // Check for major section headings
    const sectionKeywords = ['summary', 'experience', 'education', 'skills', 'projects', 'certifications', 'technical skills', 'work history']
    const matchedSections = sectionKeywords.filter(k => text.includes(k))
    
    const hasNameOrHeader = Boolean(doc.body.querySelector('h1')) || headings.length >= 3
    
    // It is a full document ONLY if it has at least 3 distinct resume sections AND headings AND length >= 60% of old resume
    const isSufficientLength = oldHtmlLength > 0 ? (html.length / oldHtmlLength >= 0.6) : html.length > 700
    return (matchedSections.length >= 3 && hasNameOrHeader && isSufficientLength)
}

/**
 * Extracts normalized category key (e.g. "languages & frameworks" from "<li><strong>Languages & Frameworks:</strong> ...</li>").
 */
function getListCategoryKey(liEl) {
    if (!liEl) return ''
    const strong = liEl.querySelector?.('strong, b')
    const raw = strong?.textContent || liEl.textContent?.split(':')[0] || ''
    return normalizeForDiff(raw).replace(/:+$/, '').toLowerCase()
}

/**
 * Replaces or diffs an entire <ul>/<ol> cleanly so existing skill/bullet rows
 * are updated in-place rather than leaving stale duplicates underneath.
 */
function applyWholeListReplacement(mergedList, diffList, newListItems, mergedDoc, diffDoc, isFullReplace = true) {
    if (!mergedList || !diffList || !newListItems || newListItems.length === 0) return

    const oldMergedLis = Array.from(mergedList.children).filter(el => el.tagName === 'LI')
    const oldDiffLis = Array.from(diffList.children).filter(el => el.tagName === 'LI')

    const matchOldIndex = (newLi, usedSet) => {
        const newKey = getListCategoryKey(newLi)
        const newNorm = normalizeForDiff(newLi.textContent).toLowerCase()
        if (newKey && newKey.length >= 2) {
            const byKey = oldDiffLis.findIndex((oldLi, idx) => !usedSet.has(idx) && getListCategoryKey(oldLi) === newKey)
            if (byKey !== -1) return byKey
        }
        return oldDiffLis.findIndex((oldLi, idx) => !usedSet.has(idx) && normalizeForDiff(oldLi.textContent).toLowerCase() === newNorm)
    }

    if (isFullReplace) {
        // Merged doc: clean replacement of all old <li> items with newListItems
        oldMergedLis.forEach(li => li.remove())
        newListItems.forEach(li => mergedList.appendChild(li.cloneNode(true)))

        // Diff doc: pair each newLi against its matching oldLi so unchanged lines stay clean and changed/removed lines clearly show <del>/<ins>
        const oldSnapshots = oldDiffLis.map(li => ({ html: li.innerHTML, text: normalizeForDiff(li.textContent) }))
        const usedOldIndices = new Set()
        oldDiffLis.forEach(li => li.remove())

        newListItems.forEach(newLi => {
            const newNorm = normalizeForDiff(newLi.textContent)
            const matchedIdx = matchOldIndex(newLi, usedOldIndices)
            const liEl = diffDoc.createElement('li')

            if (matchedIdx !== -1) {
                usedOldIndices.add(matchedIdx)
                const oldEntry = oldSnapshots[matchedIdx]
                if (oldEntry.text === newNorm) {
                    liEl.innerHTML = newLi.innerHTML
                } else {
                    liEl.innerHTML = `<del class="kivi-diff-del">${oldEntry.html}</del> <ins class="kivi-diff-ins">${newLi.innerHTML}</ins>`
                }
            } else {
                liEl.innerHTML = `<ins class="kivi-diff-ins">${newLi.innerHTML}</ins>`
            }
            diffList.appendChild(liEl)
        })

        // Show any explicitly dropped old lines as struck-through <del> in diff preview only
        oldSnapshots.forEach((oldEntry, idx) => {
            if (!usedOldIndices.has(idx)) {
                const delLi = diffDoc.createElement('li')
                delLi.innerHTML = `<del class="kivi-diff-del">${oldEntry.html}</del>`
                diffList.appendChild(delLi)
            }
        })
        return
    }

    // Category-aware upsert when adding/updating a subset of items in an existing list
    const usedMerged = new Set()
    const usedDiff = new Set()
    newListItems.forEach(newLi => {
        const newKey = getListCategoryKey(newLi)
        const matchedIdx = newKey && newKey.length >= 2
            ? oldMergedLis.findIndex((oldLi, idx) => !usedMerged.has(idx) && getListCategoryKey(oldLi) === newKey)
            : -1

        if (matchedIdx !== -1 && oldMergedLis[matchedIdx] && oldDiffLis[matchedIdx]) {
            usedMerged.add(matchedIdx)
            usedDiff.add(matchedIdx)
            oldMergedLis[matchedIdx].innerHTML = newLi.innerHTML
            if (normalizeForDiff(oldDiffLis[matchedIdx].textContent) !== normalizeForDiff(newLi.textContent)) {
                oldDiffLis[matchedIdx].innerHTML = `<del class="kivi-diff-del">${oldDiffLis[matchedIdx].innerHTML}</del> <ins class="kivi-diff-ins">${newLi.innerHTML}</ins>`
            }
        } else {
            mergedList.appendChild(newLi.cloneNode(true))
            const insLi = diffDoc.createElement('li')
            insLi.innerHTML = `<ins class="kivi-diff-ins">${newLi.innerHTML}</ins>`
            diffList.appendChild(insLi)
        }
    })
}

/**
 * Extracts inner content from new snippet (strips outer block tags if single element).
 */
function extractInnerSnippetHtml(html) {
    if (!html) return ''
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')

    const li = doc.body.querySelector('li')
    if (li) {
        return li.innerHTML.trim()
    }

    const children = Array.from(doc.body.children)
    if (children.length === 1 && (children[0].tagName === 'P' || children[0].tagName === 'DIV')) {
        return children[0].innerHTML.trim()
    }

    return html
        .replace(/^\s*<ul[^>]*>/i, '')
        .replace(/<\/ul>\s*$/i, '')
        .replace(/^\s*<ol[^>]*>/i, '')
        .replace(/<\/ol>\s*$/i, '')
        .replace(/^\s*<li[^>]*>/i, '')
        .replace(/<\/li>\s*$/i, '')
        .replace(/^\s*<p[^>]*>/i, '')
        .replace(/<\/p>\s*$/i, '')
        .trim()
}

/**
 * TrackUpdatePart - Core Diff Tracker for KIVI AI Assistant & TipTap Viewport
 *
 * Prioritizes EXACT Target Text matching on leaf nodes (li, p, h1-6) so only the
 * targeted line or bullet point is modified, without disturbing the rest of the section.
 *
 * @param {string} oldResumeHtml - Current HTML content from TipTap editor
 * @param {string|boolean} updatedResume - Full updated HTML or section snippet from LLM
 * @param {string|null} [explicitTargetText] - Explicit target text identified by LLM
 * @returns {Object} Structured diff descriptor
 */
export function TrackUpdatePart(oldResumeHtml = '', updatedResume = '', explicitTargetText = null, explicitTargetSection = null) {
    if (!updatedResume || updatedResume === false || typeof updatedResume !== 'string') {
        return {
            hasChanges: false,
            isFullDocument: false,
            changeType: 'none',
            sectionName: null,
            targetText: null,
            replacementHtml: null,
            diffPreviewHtml: oldResumeHtml,
            mergedFullResumeHtml: oldResumeHtml,
            oldFullResumeHtml: oldResumeHtml
        }
    }

    const cleanOldHtml = sanitizeResumeHtml(oldResumeHtml)
    let cleanUpdated = parseAndSanitizeSnippet(updatedResume)
    if (cleanUpdated && typeof cleanUpdated === 'string') {
        cleanUpdated = cleanUpdated
            .replace(/<p><strong>\s*(?:Role\/Entry|Role|Entry):\s*<\/strong>\s*(.*?)<\/p>/gi, '<h3><strong>$1</strong></h3>')
            .replace(/<strong>\s*(?:Role\/Entry|Role|Entry):\s*<\/strong>\s*/gi, '')
    }

    if (!cleanUpdated) {
        return {
            hasChanges: false,
            isFullDocument: false,
            changeType: 'none',
            sectionName: null,
            targetText: null,
            replacementHtml: null,
            diffPreviewHtml: cleanOldHtml,
            mergedFullResumeHtml: cleanOldHtml,
            oldFullResumeHtml: cleanOldHtml
        }
    }

    const parser = new DOMParser()
    const oldDoc = parser.parseFromString(cleanOldHtml, 'text/html')
    const newDoc = parser.parseFromString(cleanUpdated, 'text/html')
    const diffDoc = parser.parseFromString(cleanOldHtml, 'text/html')
    const mergedDoc = parser.parseFromString(cleanOldHtml, 'text/html')

    const isFullDoc = checkIsFullResume(cleanUpdated, newDoc, cleanOldHtml.length)

    // ── Case 1: Full Document Output ──────────────────────────────────────────
    if (isFullDoc) {
        return {
            hasChanges: true,
            isFullDocument: true,
            changeType: 'full_document',
            sectionName: null,
            targetText: explicitTargetText || null,
            replacementHtml: cleanUpdated,
            diffPreviewHtml: cleanUpdated,
            mergedFullResumeHtml: cleanUpdated,
            oldFullResumeHtml: cleanOldHtml
        }
    }

    // ── Case 2: Targeted Line / Bullet / Section Replacement ───────────────────
    // Collect all leaf/content nodes across old, diff, and merged documents
    const oldNodes = Array.from(oldDoc.body.querySelectorAll('li, p, h1, h2, h3, h4, h5, h6'))
    const diffNodes = Array.from(diffDoc.body.querySelectorAll('li, p, h1, h2, h3, h4, h5, h6'))
    const mergedNodes = Array.from(mergedDoc.body.querySelectorAll('li, p, h1, h2, h3, h4, h5, h6'))

    let bestMatchIndex = -1
    let bestMatchScore = 0

    // Priority 1: Match by explicit target text
    if (explicitTargetText && explicitTargetText.trim()) {
        const normTarget = normalizeForDiff(explicitTargetText).toLowerCase()
        const strippedTarget = normTarget.replace(/^[•\-\*\d\.]+\s*/, '').trim()

        oldNodes.forEach((node, idx) => {
            const nodeText = normalizeForDiff(node.textContent).toLowerCase()
            const strippedNodeText = nodeText.replace(/^[•\-\*\d\.]+\s*/, '').trim()

            if (nodeText === normTarget || strippedNodeText === strippedTarget) {
                if (bestMatchScore < 100) {
                    bestMatchScore = 100
                    bestMatchIndex = idx
                }
            } else if (nodeText.includes(normTarget) || strippedNodeText.includes(strippedTarget)) {
                const score = 80 - Math.min(20, Math.abs(nodeText.length - normTarget.length) / 5)
                if (score > bestMatchScore) {
                    bestMatchScore = score
                    bestMatchIndex = idx
                }
            } else if (normTarget.includes(nodeText) || strippedTarget.includes(strippedNodeText)) {
                if (nodeText.length >= 10) {
                    const score = 70
                    if (score > bestMatchScore) {
                        bestMatchScore = score
                        bestMatchIndex = idx
                    }
                }
            } else {
                // Token-overlap similarity for paraphrased or slightly edited lines
                const targetTokens = strippedTarget.split(/\s+/).filter(t => t.length > 3);
                const nodeTokens = strippedNodeText.split(/\s+/).filter(t => t.length > 3);
                if (targetTokens.length >= 2 && nodeTokens.length >= 2) {
                    const common = targetTokens.filter(t => nodeTokens.includes(t));
                    const overlapRatio = (common.length * 2) / (targetTokens.length + nodeTokens.length);
                    if (overlapRatio >= 0.50) {
                        const score = Math.round(overlapRatio * 65);
                        if (score > bestMatchScore) {
                            bestMatchScore = score;
                            bestMatchIndex = idx;
                        }
                    }
                }
            }
        })
    }

    // Priority 2: Match by Category Keyword Prefix (e.g. <strong>AI & ML APIs:</strong>)
    if (bestMatchIndex === -1) {
        const categoryMatch = cleanUpdated.match(/<strong>\s*([^:<]+?)\s*:?\s*<\/strong>/i)
        const categoryPrefix = categoryMatch ? categoryMatch[1].trim().toLowerCase() : ''

        if (categoryPrefix && categoryPrefix.length >= 3) {
            oldNodes.forEach((node, idx) => {
                const nodeText = normalizeForDiff(node.textContent).toLowerCase()
                if (nodeText.includes(categoryPrefix)) {
                    if (bestMatchScore < 75) {
                        bestMatchScore = 75
                        bestMatchIndex = idx
                    }
                }
            })
        }
    }

    // Priority 3: Match by Section Heading or Explicit Single-Block Section (e.g. SUMMARY/PROFILE)
    const newHeadingEl = newDoc.body.querySelector('h1, h2, h3, h4, h5, h6')
    const newHeadingText = newHeadingEl ? normalizeForDiff(newHeadingEl.textContent).toLowerCase() : ''

    const SECTION_ALIASES = {
        SUMMARY: ['summary', 'profile', 'professional summary', 'executive summary', 'objective', 'about me'],
        PROFILE: ['profile', 'summary', 'professional summary', 'executive summary', 'objective', 'about me'],
        SKILLS: ['skills', 'technical skills', 'core competencies', 'tech stack'],
        EXPERIENCE: ['experience', 'professional experience', 'work history', 'employment history', 'internship'],
        PROJECTS: ['projects', 'key projects', 'academic projects', 'personal projects'],
        EDUCATION: ['education', 'academic background', 'academics'],
        CERTIFICATIONS: ['certifications', 'certification', 'licenses', 'certificates'],
        ACHIEVEMENTS: ['achievements', 'awards', 'honors', 'accomplishments']
    }

    const headingMatchesTarget = (headingStr, targetUpper) => {
        const lower = normalizeForDiff(headingStr).toLowerCase()
        const aliases = SECTION_ALIASES[targetUpper] || [targetUpper.toLowerCase()]
        return aliases.some(alias => lower === alias || lower.includes(alias))
    }

    const normalizedExplicitSection = explicitTargetSection ? explicitTargetSection.trim().toUpperCase() : null
    const isReplaceableBodySection = normalizedExplicitSection === 'SUMMARY' || normalizedExplicitSection === 'PROFILE'

    if (bestMatchIndex === -1 && (newHeadingText || (isReplaceableBodySection && !explicitTargetText))) {
        const oldChildren = Array.from(oldDoc.body.children)
        const diffOldChildren = Array.from(diffDoc.body.children)
        const mergedOldChildren = Array.from(mergedDoc.body.children)

        let matchedOldHeadingIndex = -1
        oldChildren.forEach((child, idx) => {
            if (/^H[1-6]$/i.test(child.tagName)) {
                const hText = normalizeForDiff(child.textContent).toLowerCase()
                const matchesByHeading = newHeadingText && (hText === newHeadingText || hText.includes(newHeadingText) || newHeadingText.includes(hText))
                const matchesBySection = !newHeadingText && normalizedExplicitSection && headingMatchesTarget(child.textContent, normalizedExplicitSection)
                if ((matchesByHeading || matchesBySection) && matchedOldHeadingIndex === -1) {
                    matchedOldHeadingIndex = idx
                }
            }
        })

        if (matchedOldHeadingIndex !== -1) {
            const sectionNodes = [oldChildren[matchedOldHeadingIndex]]
            const diffSectionNodes = [diffOldChildren[matchedOldHeadingIndex]]
            const mergedSectionNodes = [mergedOldChildren[matchedOldHeadingIndex]]

            let endIdx = matchedOldHeadingIndex + 1
            while (endIdx < oldChildren.length) {
                const nextChild = oldChildren[endIdx]
                if (/^H[1-6]$/i.test(nextChild.tagName)) break
                sectionNodes.push(nextChild)
                diffSectionNodes.push(diffOldChildren[endIdx])
                mergedSectionNodes.push(mergedOldChildren[endIdx])
                endIdx++
            }

            const nonHeadingDiffNodes = diffSectionNodes.slice(1)
            const nonHeadingMergedNodes = mergedSectionNodes.slice(1)
            const nonHeadingNewNodes = Array.from(newDoc.body.children).filter(nc => !/^H[1-6]$/i.test(nc.tagName))
            const effectiveNewNodes = nonHeadingNewNodes.length > 0 ? nonHeadingNewNodes : Array.from(newDoc.body.children)

            // Merged doc: Keep section heading, replace old non-heading nodes with new content
            const mergedHeading = mergedSectionNodes[0]
            if (mergedHeading && mergedHeading.parentNode) {
                const frag = mergedDoc.createDocumentFragment()
                effectiveNewNodes.forEach(nc => frag.appendChild(nc.cloneNode(true)))
                if (mergedSectionNodes.length > 1) {
                    mergedHeading.parentNode.insertBefore(frag, mergedSectionNodes[1])
                    for (let i = 1; i < mergedSectionNodes.length; i++) {
                        mergedSectionNodes[i]?.remove()
                    }
                } else if (mergedHeading.nextSibling) {
                    mergedHeading.parentNode.insertBefore(frag, mergedHeading.nextSibling)
                } else {
                    mergedHeading.parentNode.appendChild(frag)
                }
            }

            // Diff doc: Keep section heading, add struck-through old content + highlighted new content
            const diffHeading = diffSectionNodes[0]
            if (diffHeading && diffHeading.parentNode) {
                const diffFrag = diffDoc.createDocumentFragment()
                nonHeadingDiffNodes.forEach(node => {
                    const clone = node.cloneNode(true)
                    if (clone.tagName === 'UL' || clone.tagName === 'OL') {
                        clone.querySelectorAll('li').forEach(li => {
                            li.innerHTML = `<del class="kivi-diff-del">${li.innerHTML}</del>`
                        })
                        diffFrag.appendChild(clone)
                    } else {
                        const p = diffDoc.createElement('p')
                        p.innerHTML = `<del class="kivi-diff-del">${clone.innerHTML}</del>`
                        diffFrag.appendChild(p)
                    }
                })

                effectiveNewNodes.forEach(nc => {
                    const clone = nc.cloneNode(true)
                    if (clone.tagName === 'UL' || clone.tagName === 'OL') {
                        clone.querySelectorAll('li').forEach(li => {
                            li.innerHTML = `<ins class="kivi-diff-ins">${li.innerHTML}</ins>`
                        })
                        diffFrag.appendChild(clone)
                    } else {
                        const p = diffDoc.createElement('p')
                        p.innerHTML = `<ins class="kivi-diff-ins">${clone.innerHTML}</ins>`
                        diffFrag.appendChild(p)
                    }
                })

                if (diffSectionNodes.length > 1) {
                    diffHeading.parentNode.insertBefore(diffFrag, diffSectionNodes[1])
                    for (let i = 1; i < diffSectionNodes.length; i++) {
                        diffSectionNodes[i]?.remove()
                    }
                } else if (diffHeading.nextSibling) {
                    diffHeading.parentNode.insertBefore(diffFrag, diffHeading.nextSibling)
                } else {
                    diffHeading.parentNode.appendChild(diffFrag)
                }
            }

            const diffPreviewHtml = sanitizeResumeHtml(diffDoc.body.innerHTML)
            const mergedFullResumeHtml = sanitizeResumeHtml(mergedDoc.body.innerHTML)

            return {
                hasChanges: true,
                isFullDocument: false,
                changeType: 'section_replace',
                sectionName: oldChildren[matchedOldHeadingIndex].textContent.trim(),
                targetText: explicitTargetText || sectionNodes.map(n => n.textContent).join(' '),
                replacementHtml: cleanUpdated,
                diffPreviewHtml: diffPreviewHtml || mergedFullResumeHtml,
                mergedFullResumeHtml,
                oldFullResumeHtml: cleanOldHtml
            }
        }
    }

    // ── Apply targeted line/bullet point replacement on matched leaf node ──
    if (bestMatchIndex !== -1 && bestMatchIndex < oldNodes.length) {
        const oldTargetNode = oldNodes[bestMatchIndex]
        const diffTargetNode = diffNodes[bestMatchIndex]
        const mergedTargetNode = mergedNodes[bestMatchIndex]

        const innerNewSnippet = extractInnerSnippetHtml(cleanUpdated)
        const isListItem = oldTargetNode.tagName === 'LI'
        const newListItems = Array.from(newDoc.body.querySelectorAll('li'))
        const newChildren = Array.from(newDoc.body.children)
        const hasEntryWithList = !isListItem && newChildren.length > 1 && newDoc.body.querySelector('ul, ol')

        const oldParentList = isListItem && oldTargetNode.parentNode && /^(UL|OL)$/i.test(oldTargetNode.parentNode.tagName)
            ? oldTargetNode.parentNode
            : null
        const oldSiblingLis = oldParentList
            ? Array.from(oldParentList.children).filter(el => el.tagName === 'LI')
            : []

        // Detect when multi-<li> output actually replaces the whole <ul> (e.g. Skills or full bullet block)
        let overlapsOtherSiblings = false
        if (isListItem && newListItems.length > 1 && oldSiblingLis.length >= 2) {
            const matchedSiblingIndices = new Set()
            newListItems.forEach(nLi => {
                const k = getListCategoryKey(nLi)
                const nTxt = normalizeForDiff(nLi.textContent).toLowerCase()
                const sIdx = oldSiblingLis.findIndex(oLi => {
                    if (k && k.length >= 2 && getListCategoryKey(oLi) === k) return true
                    return normalizeForDiff(oLi.textContent).toLowerCase() === nTxt
                })
                if (sIdx !== -1) matchedSiblingIndices.add(sIdx)
            })
            overlapsOtherSiblings = matchedSiblingIndices.size >= 2 || newListItems.length >= oldSiblingLis.length
        }

        if (isListItem && newListItems.length > 1 && overlapsOtherSiblings && mergedTargetNode?.parentNode && diffTargetNode?.parentNode) {
            applyWholeListReplacement(
                mergedTargetNode.parentNode,
                diffTargetNode.parentNode,
                newListItems,
                mergedDoc,
                diffDoc,
                true
            )
        } else {
            // 1. Merged Doc (Clean replacement for Accept)
            if (mergedTargetNode && mergedTargetNode.parentNode) {
                if (isListItem && newListItems.length <= 1) {
                    mergedTargetNode.innerHTML = innerNewSnippet
                } else if (isListItem && newListItems.length > 1) {
                    const frag = mergedDoc.createDocumentFragment()
                    newListItems.forEach(liNode => frag.appendChild(liNode.cloneNode(true)))
                    mergedTargetNode.parentNode.insertBefore(frag, mergedTargetNode)
                    mergedTargetNode.remove()
                } else {
                    // If replacing an entry heading (<p>/<h3>) followed immediately by a <ul>/<ol> AND new snippet includes a list, replace both together
                    if (hasEntryWithList && mergedTargetNode.nextElementSibling && (mergedTargetNode.nextElementSibling.tagName === 'UL' || mergedTargetNode.nextElementSibling.tagName === 'OL')) {
                        mergedTargetNode.nextElementSibling.remove()
                    }
                    const frag = mergedDoc.createDocumentFragment()
                    if (newChildren.length > 0) {
                        newChildren.forEach(nc => frag.appendChild(nc.cloneNode(true)))
                        mergedTargetNode.parentNode.insertBefore(frag, mergedTargetNode)
                        mergedTargetNode.remove()
                    } else {
                        mergedTargetNode.innerHTML = innerNewSnippet
                    }
                }
            }

            // 2. Diff Doc (Strikethrough Old + Green New ONLY on that specific node / entry)
            if (diffTargetNode && diffTargetNode.parentNode) {
                const oldInner = diffTargetNode.innerHTML
                if (isListItem && newListItems.length <= 1) {
                    diffTargetNode.innerHTML = `<del class="kivi-diff-del">${oldInner}</del> <ins class="kivi-diff-ins">${innerNewSnippet}</ins>`
                } else if (isListItem && newListItems.length > 1) {
                    diffTargetNode.innerHTML = `<del class="kivi-diff-del">${oldInner}</del>`
                    const frag = diffDoc.createDocumentFragment()
                    newListItems.forEach(liNode => {
                        const clonedLi = liNode.cloneNode(true)
                        clonedLi.innerHTML = `<ins class="kivi-diff-ins">${clonedLi.innerHTML}</ins>`
                        frag.appendChild(clonedLi)
                    })
                    if (diffTargetNode.nextSibling) {
                        diffTargetNode.parentNode.insertBefore(frag, diffTargetNode.nextSibling)
                    } else {
                        diffTargetNode.parentNode.appendChild(frag)
                    }
                } else {
                    const diffNext = diffTargetNode.nextElementSibling
                    const removeNextList = hasEntryWithList && diffNext && (diffNext.tagName === 'UL' || diffNext.tagName === 'OL')

                    diffTargetNode.innerHTML = `<del class="kivi-diff-del">${oldInner}</del>`
                    let anchorAfterOld = diffTargetNode
                    if (removeNextList) {
                        diffNext.querySelectorAll('li').forEach(li => {
                            li.innerHTML = `<del class="kivi-diff-del">${li.innerHTML}</del>`
                        })
                        anchorAfterOld = diffNext
                    }

                    const frag = diffDoc.createDocumentFragment()
                    newChildren.forEach(nc => {
                        const clone = nc.cloneNode(true)
                        if (clone.tagName === 'UL' || clone.tagName === 'OL') {
                            clone.querySelectorAll('li').forEach(li => {
                                li.innerHTML = `<ins class="kivi-diff-ins">${li.innerHTML}</ins>`
                            })
                        } else {
                            clone.innerHTML = `<ins class="kivi-diff-ins">${clone.innerHTML}</ins>`
                        }
                        frag.appendChild(clone)
                    })

                    if (anchorAfterOld.nextSibling) {
                        anchorAfterOld.parentNode.insertBefore(frag, anchorAfterOld.nextSibling)
                    } else {
                        anchorAfterOld.parentNode.appendChild(frag)
                    }
                }
            }
        }

        const mergedFullResumeHtml = sanitizeResumeHtml(mergedDoc.body.innerHTML)
        const diffPreviewHtml = sanitizeResumeHtml(diffDoc.body.innerHTML)
        const targetText = oldTargetNode.textContent.trim()

        return {
            hasChanges: true,
            isFullDocument: false,
            changeType: 'line_replace',
            sectionName: null,
            targetText,
            replacementHtml: cleanUpdated,
            diffPreviewHtml: diffPreviewHtml || mergedFullResumeHtml,
            mergedFullResumeHtml,
            oldFullResumeHtml: cleanOldHtml
        }
    }

    // ── Fallback Insertion into a Target Section (e.g. Adding Project to PROJECTS, Skill to SKILLS, Experience to EXPERIENCE) ──
    let targetSectionName = explicitTargetSection ? explicitTargetSection.trim().toUpperCase() : null
    const lowerUpdated = cleanUpdated.toLowerCase()
    const updatedPlain = (newDoc.body?.textContent || '').toLowerCase()

    if (!targetSectionName) {
        if (/\b(b\.?s\.?|b\.?tech|bachelor|master|m\.?s\.?|university|college|gpa|cgpa|degree)\b/i.test(updatedPlain)) {
            targetSectionName = 'EDUCATION'
        } else if (/\b(certified|certification|certificate|coursera|aws certified|issued by)\b/i.test(updatedPlain)) {
            targetSectionName = 'CERTIFICATIONS'
        } else if (/\b(experience|intern|engineer|developer|architect|manager|analyst|tech corp|present)\b/i.test(updatedPlain) && !/\blive demo\b/i.test(updatedPlain)) {
            targetSectionName = 'EXPERIENCE'
        } else if (/\b(project|live demo|github)\b/i.test(lowerUpdated)) {
            targetSectionName = 'PROJECTS'
        } else if (/\b(skill|language|framework|database|tool|cloud|devops)\b/i.test(lowerUpdated) || /^<li\b/i.test(cleanUpdated.trim())) {
            targetSectionName = 'SKILLS'
        } else if (/\b(award|honor|hackathon|achievement)\b/i.test(updatedPlain)) {
            targetSectionName = 'ACHIEVEMENTS'
        }
    }

    if (targetSectionName) {
        const headings = Array.from(mergedDoc.body.querySelectorAll('h1, h2, h3'))
        const matchedHeading = headings.find(h => headingMatchesTarget(h.textContent, targetSectionName))

        if (matchedHeading) {
            let insertBeforeNode = null
            let lastUlInSection = null
            let sibling = matchedHeading.nextElementSibling
            while (sibling) {
                if (/^H[12]$/i.test(sibling.tagName)) {
                    insertBeforeNode = sibling
                    break
                }
                if (sibling.tagName === 'UL' || sibling.tagName === 'OL') {
                    lastUlInSection = sibling
                }
                sibling = sibling.nextElementSibling
            }

            const tempDiv = mergedDoc.createElement('div')
            tempDiv.innerHTML = cleanUpdated
            const parsedChildren = Array.from(tempDiv.childNodes).filter(n => n.nodeType === 1 || (n.nodeType === 3 && n.textContent?.trim()))
            const arePureListItems = parsedChildren.length > 0 && parsedChildren.every(n => n.nodeType === 1 && n.tagName === 'LI')
            const sectionNewListItems = Array.from(tempDiv.querySelectorAll('li'))
            const isSkillsWholeOrUpsert = targetSectionName === 'SKILLS' && lastUlInSection && sectionNewListItems.length > 0 && (arePureListItems || parsedChildren.every(n => n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL')))

            const diffHeadings = Array.from(diffDoc.body.querySelectorAll('h1, h2, h3'))
            const matchedDiffHeading = diffHeadings.find(h => headingMatchesTarget(h.textContent, targetSectionName))
            let diffInsertBefore = null
            let diffLastUl = null
            if (matchedDiffHeading) {
                let diffSib = matchedDiffHeading.nextElementSibling
                while (diffSib) {
                    if (/^H[12]$/i.test(diffSib.tagName)) {
                        diffInsertBefore = diffSib
                        break
                    }
                    if (diffSib.tagName === 'UL' || diffSib.tagName === 'OL') {
                        diffLastUl = diffSib
                    }
                    diffSib = diffSib.nextElementSibling
                }
            }

            if (isSkillsWholeOrUpsert && diffLastUl) {
                const oldSkillCount = lastUlInSection.querySelectorAll('li').length
                const fullReplace = sectionNewListItems.length >= Math.max(2, oldSkillCount - 1)
                applyWholeListReplacement(lastUlInSection, diffLastUl, sectionNewListItems, mergedDoc, diffDoc, fullReplace)
            } else {
                const fragMerged = mergedDoc.createDocumentFragment()
                const fragDiff = diffDoc.createDocumentFragment()

                parsedChildren.forEach(child => {
                    fragMerged.appendChild(child.cloneNode(true))
                    const diffChild = child.cloneNode(true)
                    if (diffChild.nodeType === 1) {
                        if (diffChild.tagName === 'UL' || diffChild.tagName === 'OL') {
                            diffChild.querySelectorAll('li').forEach(li => {
                                li.innerHTML = `<ins class="kivi-diff-ins">${li.innerHTML}</ins>`
                            })
                        } else {
                            diffChild.innerHTML = `<ins class="kivi-diff-ins">${diffChild.innerHTML}</ins>`
                        }
                        fragDiff.appendChild(diffChild)
                    }
                })

                if (arePureListItems && lastUlInSection) {
                    lastUlInSection.appendChild(fragMerged)
                } else if (arePureListItems) {
                    const newUl = mergedDoc.createElement('ul')
                    newUl.appendChild(fragMerged)
                    if (insertBeforeNode) {
                        matchedHeading.parentNode.insertBefore(newUl, insertBeforeNode)
                    } else {
                        matchedHeading.parentNode.appendChild(newUl)
                    }
                } else if (insertBeforeNode) {
                    matchedHeading.parentNode.insertBefore(fragMerged, insertBeforeNode)
                } else {
                    matchedHeading.parentNode.appendChild(fragMerged)
                }

                if (matchedDiffHeading) {
                    if (arePureListItems && diffLastUl) {
                        diffLastUl.appendChild(fragDiff)
                    } else if (arePureListItems) {
                        const newDiffUl = diffDoc.createElement('ul')
                        newDiffUl.appendChild(fragDiff)
                        if (diffInsertBefore) {
                            matchedDiffHeading.parentNode.insertBefore(newDiffUl, diffInsertBefore)
                        } else {
                            matchedDiffHeading.parentNode.appendChild(newDiffUl)
                        }
                    } else if (diffInsertBefore) {
                        matchedDiffHeading.parentNode.insertBefore(fragDiff, diffInsertBefore)
                    } else {
                        matchedDiffHeading.parentNode.appendChild(fragDiff)
                    }
                }
            }

            const mergedFullResumeHtml = sanitizeResumeHtml(mergedDoc.body.innerHTML)
            const diffPreviewHtml = sanitizeResumeHtml(diffDoc.body.innerHTML)

            return {
                hasChanges: true,
                isFullDocument: false,
                changeType: 'section_insert',
                sectionName: targetSectionName,
                targetText: null,
                replacementHtml: cleanUpdated,
                diffPreviewHtml: diffPreviewHtml || mergedFullResumeHtml,
                mergedFullResumeHtml,
                oldFullResumeHtml: cleanOldHtml
            }
        }
    }

    // Default Fallback: If no section heading matched, append to end of document with visible diff highlight
    const fragMerged = mergedDoc.createDocumentFragment()
    const fragDiff = diffDoc.createDocumentFragment()
    const tempDiv = mergedDoc.createElement('div')
    tempDiv.innerHTML = cleanUpdated
    Array.from(tempDiv.childNodes).forEach(child => {
        fragMerged.appendChild(child.cloneNode(true))
        const diffChild = child.cloneNode(true)
        if (diffChild.nodeType === 1) {
            diffChild.innerHTML = `<ins class="kivi-diff-ins">${diffChild.innerHTML}</ins>`
            fragDiff.appendChild(diffChild)
        } else if (diffChild.nodeType === 3 && diffChild.textContent?.trim()) {
            const p = diffDoc.createElement('p')
            p.innerHTML = `<ins class="kivi-diff-ins">${diffChild.textContent}</ins>`
            fragDiff.appendChild(p)
        }
    })
    mergedDoc.body.appendChild(fragMerged)
    diffDoc.body.appendChild(fragDiff)

    const mergedFullResumeHtml = sanitizeResumeHtml(mergedDoc.body.innerHTML)
    const diffPreviewHtml = sanitizeResumeHtml(diffDoc.body.innerHTML)

    return {
        hasChanges: true,
        isFullDocument: false,
        changeType: 'insert',
        sectionName: null,
        targetText: explicitTargetText || null,
        replacementHtml: cleanUpdated,
        diffPreviewHtml: diffPreviewHtml || mergedFullResumeHtml,
        mergedFullResumeHtml,
        oldFullResumeHtml: cleanOldHtml
    }
}


