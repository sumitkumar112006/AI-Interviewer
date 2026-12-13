import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import '../style/skillsWindow.scss';

/**
 * Clean display string for raw skill names (e.g. "- Languages: C++" -> "C++")
 * Preserves actual skills like "Operating Systems" or "Database" if there is no suffix.
 */
function cleanSkillName(name) {
    if (!name || typeof name !== 'string') return '';
    let cleaned = name.replace(/^[-•*–—\s]+/, '').replace(/[\s\r\n]+/g, ' ').trim();
    
    // Check if it has a category prefix followed by separator and content, e.g. "Languages: C++" or "Languages C++"
    const categoryPrefixRegex = /^(languages?|databases?|operating\s+systems?|tools?|frameworks?|libraries|technologies|skills|competencies)\s*[:\-–—]\s*(.+)$/i;
    const match = cleaned.match(categoryPrefixRegex);
    if (match && match[2] && match[2].trim()) {
        cleaned = match[2].trim();
    }
    return cleaned;
}

/**
 * ResumeSkillsWindow
 * 
 * Side-by-side flex window split into two distinct sub-windows:
 * 1. Current Resume Skills (Capsules: New skills in green #10b981, Retained in blue #3b82f6)
 * 2. Older / Original Resume Skills (Capsules: Retained in blue #3b82f6, Omitted / Not in resume in VIBRANT RED #ef4444)
 * 
 * Features:
 * - Each window has its own '>' icon to open and collapse independently
 * - Color diff: Green (New), Blue (Retained), Red (Not in Current Resume)
 * - Top header with collapse button
 * - Live filter and search bar
 * - Draggable slider edge for adjustable panel width
 */
export default function ResumeSkillsWindow({
    isOpen = true,
    onToggle,
    olderSkills = [],
    currentSkills = { all: [], newSkills: [], previousSkills: [] },
    stats = {},
    loading = false,
    missingKeywords = [],
    onInsertKeyword = null,
    atsScore = 80,
    atsBreakdown = null,
    atsImprovements = null,
    onFixWithAi = null,
    fixingKey = null
}) {
    const [searchTerm, setSearchTerm] = useState('');
    const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'new' | 'previous' | 'omitted' | 'older' | 'missing'
    
    // Independent collapse/open states for all sub-windows with dropdown button
    const [isCurrentOpen, setIsCurrentOpen] = useState(true);
    const [isOlderOpen, setIsOlderOpen] = useState(true);
    const [isMissingOpen, setIsMissingOpen] = useState(true);
    // Horizontal scroll controls for metric pills strip (< > arrows)
    const metricsStripRef = useRef(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);
    const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(true);

    const updateScrollButtons = useCallback(() => {
        if (!metricsStripRef.current) return;
        const { scrollLeft, scrollWidth, clientWidth } = metricsStripRef.current;
        setCanScrollLeft(scrollLeft > 4);
        setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 6);
    }, []);

    const scrollStrip = (direction) => {
        if (!metricsStripRef.current) return;
        metricsStripRef.current.scrollBy({ left: direction, behavior: 'smooth' });
        setTimeout(updateScrollButtons, 250);
    };

    // Responsive Mobile Screen Detection
    const [isMobile, setIsMobile] = useState(() => {
        if (typeof window !== 'undefined') {
            return window.innerWidth <= 768;
        }
        return false;
    });

    useEffect(() => {
        const handleResize = () => {
            setIsMobile(window.innerWidth <= 768);
        };
        window.addEventListener('resize', handleResize, { passive: true });
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Touch gesture for mobile swipe down to dismiss
    const touchStartY = useRef(0);
    const handleTouchStart = (e) => {
        touchStartY.current = e.touches[0].clientY;
    };
    const handleTouchEnd = (e) => {
        const deltaY = e.changedTouches[0].clientY - touchStartY.current;
        if (deltaY > 60) {
            onToggle?.();
        }
    };

    // Dynamic width slider management (resizable edge)
    const [windowWidth, setWindowWidth] = useState(() => {
        try {
            const saved = localStorage.getItem('kivi_skills_window_width');
            return saved ? Math.max(260, Math.min(520, parseInt(saved, 10))) : 380;
        } catch {
            return 380;
        }
    });
    const [isResizing, setIsResizing] = useState(false);
    const asideRef = useRef(null);
    const startPosRef = useRef({ startX: 0, startWidth: 380 });

    const handleMouseDown = (e) => {
        if (isMobile) return;
        e.preventDefault();
        e.stopPropagation();
        
        const currentWidth = asideRef.current 
            ? Math.round(asideRef.current.getBoundingClientRect().width) 
            : windowWidth;

        startPosRef.current = {
            startX: e.clientX,
            startWidth: currentWidth
        };
        setIsResizing(true);
    };

    useEffect(() => {
        if (!isResizing) return;

        const handleMouseMove = (e) => {
            const delta = e.clientX - startPosRef.current.startX;
            const targetWidth = Math.round(startPosRef.current.startWidth + delta);
            const maxWidth = Math.min(520, Math.floor(window.innerWidth * 0.40));
            const clampedWidth = Math.max(260, Math.min(maxWidth, targetWidth));
            setWindowWidth(clampedWidth);
        };

        const handleMouseUp = () => {
            setIsResizing(false);
            setWindowWidth(current => {
                try {
                    localStorage.setItem('kivi_skills_window_width', String(current));
                } catch {}
                return current;
            });
        };

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
    }, [isResizing]);

    // Normalize inputs
    const olderList = useMemo(() => {
        return Array.isArray(olderSkills) ? olderSkills : [];
    }, [olderSkills]);

    const allCurrent = useMemo(() => {
        return Array.isArray(currentSkills?.all) ? currentSkills.all : [];
    }, [currentSkills]);

    const newSkillsList = useMemo(() => {
        return Array.isArray(currentSkills?.newSkills) ? currentSkills.newSkills : [];
    }, [currentSkills]);

    const prevSkillsList = useMemo(() => {
        return Array.isArray(currentSkills?.previousSkills) ? currentSkills.previousSkills : [];
    }, [currentSkills]);

    // Map to check which older skills are still retained in the current resume (matches both raw and cleaned)
    const currentSkillsLowerSet = useMemo(() => {
        const set = new Set();
        allCurrent.forEach(sk => {
            const raw = (sk?.name || '').trim().toLowerCase();
            const cleaned = cleanSkillName(sk?.name || '').trim().toLowerCase();
            if (raw) set.add(raw);
            if (cleaned) set.add(cleaned);
        });
        return set;
    }, [allCurrent]);

    // Search filtering
    const cleanSearch = searchTerm.trim().toLowerCase();

    const filteredCurrent = useMemo(() => {
        let list = allCurrent;
        if (activeFilter === 'new') {
            list = newSkillsList;
        } else if (activeFilter === 'previous') {
            list = prevSkillsList;
        }

        if (!cleanSearch) return list;
        return list.filter(item => {
            const raw = (item?.name || '').toLowerCase();
            const clean = cleanSkillName(item?.name || '').toLowerCase();
            return raw.includes(cleanSearch) || clean.includes(cleanSearch);
        });
    }, [allCurrent, newSkillsList, prevSkillsList, activeFilter, cleanSearch]);

    const filteredOlder = useMemo(() => {
        let list = olderList;
        if (activeFilter === 'omitted') {
            list = olderList.filter(sk => {
                const rawLower = String(sk || '').trim().toLowerCase();
                const cleanedLower = cleanSkillName(sk).trim().toLowerCase();
                const isRetained = currentSkillsLowerSet.has(rawLower) || (cleanedLower && currentSkillsLowerSet.has(cleanedLower));
                return !isRetained;
            });
        } else if (activeFilter === 'previous') {
            list = olderList.filter(sk => {
                const rawLower = String(sk || '').trim().toLowerCase();
                const cleanedLower = cleanSkillName(sk).trim().toLowerCase();
                const isRetained = currentSkillsLowerSet.has(rawLower) || (cleanedLower && currentSkillsLowerSet.has(cleanedLower));
                return isRetained;
            });
        }

        if (!cleanSearch) return list;
        return list.filter(sk => {
            const rawLower = String(sk || '').toLowerCase();
            const clean = cleanSkillName(sk).toLowerCase();
            return rawLower.includes(cleanSearch) || clean.includes(cleanSearch);
        });
    }, [olderList, activeFilter, currentSkillsLowerSet, cleanSearch]);

    const filteredMissing = useMemo(() => {
        if (!Array.isArray(missingKeywords)) return [];
        if (!cleanSearch) return missingKeywords;
        return missingKeywords.filter(kw => kw.toLowerCase().includes(cleanSearch));
    }, [missingKeywords, cleanSearch]);

    // Counts
    const newCount = newSkillsList.length;
    const previousCount = prevSkillsList.length;
    const olderCount = olderList.length;
    const totalCurrentCount = allCurrent.length;
    const missingCount = Array.isArray(missingKeywords) ? missingKeywords.length : 0;

    const omittedCount = useMemo(() => {
        return olderList.filter(sk => {
            const rawLower = String(sk || '').trim().toLowerCase();
            const cleanedLower = cleanSkillName(sk).trim().toLowerCase();
            const isRetained = currentSkillsLowerSet.has(rawLower) || (cleanedLower && currentSkillsLowerSet.has(cleanedLower));
            return !isRetained;
        }).length;
    }, [olderList, currentSkillsLowerSet]);

    // Actionable ATS Improvement Suggestions (Grounded live backend diagnostics + safe initial fallback)
    const potentialScore = useMemo(() => {
        if (typeof atsImprovements?.potentialAtsScore === 'number') {
            return Math.max(atsScore, atsImprovements.potentialAtsScore);
        }
        const fallbackGain = Math.min(20, (Array.isArray(missingKeywords) ? missingKeywords.length : 0) * 2);
        return Math.min(98, atsScore + fallbackGain);
    }, [atsImprovements, atsScore, missingKeywords]);

    const scoreGainPotential = Math.max(0, potentialScore - atsScore);

    const suggestionsList = useMemo(() => {
        const sec = atsImprovements?.sectionImprovements;
        if (sec) {
            const list = [];

            // 1. Missing Critical & High-Impact JD Keywords (with per-skill exact deterministic gains)
            (sec.SKILLS || []).forEach((item, idx) => {
                const skillItems = Array.isArray(item.skillItems) && item.skillItems.length > 0
                    ? item.skillItems
                    : (item.skillsToAdd || []).map(name => ({ name, estimatedGain: 2 }));
                if (skillItems.length > 0) {
                    list.push({
                        id: `skills-gap-${idx}`,
                        type: 'critical',
                        title: item.title || 'Add Missing Technical Skills',
                        badge: `+${item.estimatedGain || 4} pts`,
                        description: item.description,
                        actionableSkills: skillItems,
                    });
                }
            });

            // 2. Context Upgrades (Skills listed at ~40% weight -> prove in Experience for 100%)
            (sec.EXPERIENCE || []).forEach((item, idx) => {
                if (item.type === 'CONTEXT_UPGRADE') {
                    list.push({
                        id: `context-upgrade-${idx}`,
                        type: 'context',
                        title: item.title,
                        badge: `+${item.estimatedGain || 3} pts`,
                        description: item.description,
                        contextItems: item.contextItems || [],
                        example: item.skillsToProve?.length
                            ? `Weave "${item.skillsToProve.slice(0, 2).join(' & ')}" into a quantified project or work bullet.`
                            : null
                    });
                } else if (item.type === 'QUANTIFY_METRICS') {
                    const diagnostics = Array.isArray(item.bulletDiagnostics) && item.bulletDiagnostics.length > 0
                        ? item.bulletDiagnostics
                        : (item.targetBullets || []).map(text => ({
                            text,
                            reasonLabel: 'No measurable metric detected',
                            fixInstruction: 'Rewrite this bullet starting with a strong action verb and include measurable technical impact.'
                        }));
                    list.push({
                        id: `quantify-bullets-${idx}`,
                        type: 'metrics',
                        title: item.title,
                        badge: `+${item.estimatedGain || 6} pts`,
                        description: item.description,
                        bulletDiagnostics: diagnostics,
                        tip: item.examples?.[0]
                    });
                } else if (item.type === 'DOMAIN_CONTEXT') {
                    list.push({
                        id: `domain-ctx-${idx}`,
                        type: 'alignment',
                        title: item.title,
                        badge: `+${item.estimatedGain || 4} pts`,
                        description: item.description
                    });
                }
            });

            // 3. Profile Headline & Portfolio Verification
            (sec.PROFILE || []).forEach((item, idx) => {
                list.push({
                    id: `profile-${idx}`,
                    type: 'alignment',
                    title: item.title,
                    badge: `+${item.estimatedGain || 5} pts`,
                    description: item.description,
                    tip: item.suggestedSnippet ? `Suggested Headline: "${item.suggestedSnippet}"` : null
                });
            });

            (sec.PROJECTS || []).forEach((item, idx) => {
                list.push({
                    id: `projects-${idx}`,
                    type: 'formatting',
                    title: item.title,
                    badge: `+${item.estimatedGain || 3} pts`,
                    description: item.description
                });
            });

            if (list.length > 0) return list;
        }

        // Fallback before first live diagnostics payload finishes
        const fallback = [];
        if (Array.isArray(missingKeywords) && missingKeywords.length > 0) {
            const topMissing = missingKeywords.slice(0, 5);
            fallback.push({
                id: 'missing-keywords',
                type: 'critical',
                title: 'Add Missing Critical Skills',
                badge: `+${Math.min(15, topMissing.length * 3)} pts`,
                description: `Your resume is missing target keywords: ${topMissing.join(', ')}. Click to add directly.`,
                actionableSkills: topMissing.map(name => ({ name, estimatedGain: 2 }))
            });
        }

        fallback.push({
            id: 'quantifiable-metrics',
            type: 'metrics',
            title: 'Quantify Experience Bullet Points',
            badge: '+6 pts',
            description: 'Add measurable impact (percentages %, latency drops, scale) and strong action verbs to work bullets.',
            tip: 'Example: "Engineered Redis caching layer cutting API latency by 38%."'
        });

        return fallback;
    }, [atsImprovements, missingKeywords]);

    useEffect(() => {
        updateScrollButtons();
        window.addEventListener('resize', updateScrollButtons);
        return () => window.removeEventListener('resize', updateScrollButtons);
    }, [updateScrollButtons, newCount, previousCount, omittedCount, missingCount, olderCount, suggestionsList.length]);

    return (
        <>
            {/* ── Mobile Backdrop Overlay (Closes drawer on outside tap) ── */}
            {isOpen && isMobile && (
                <div 
                    className="skills-window-backdrop" 
                    onClick={onToggle}
                    aria-label="Close skills window"
                />
            )}

            <aside 
                ref={asideRef}
                className={`rp-skills-window ${isOpen ? 'open' : 'closed'} ${isResizing ? 'is-resizing' : ''} ${isMobile ? 'is-mobile-sheet' : ''}`}
                style={isOpen && !isMobile ? { 
                    width: `${windowWidth}px`, 
                    minWidth: `${windowWidth}px`, 
                    maxWidth: `${windowWidth}px`,
                    flex: `0 0 ${windowWidth}px`
                } : {}}
                aria-label="Resume Skills Comparison"
            >
                {/* ── Mobile Drag Handle Bar ── */}
                {isMobile && (
                    <div 
                        className="mobile-drag-handle-bar" 
                        onClick={onToggle} 
                        onTouchStart={handleTouchStart}
                        onTouchEnd={handleTouchEnd}
                        title="Swipe down or tap to close"
                    >
                        <div className="mobile-drag-handle" />
                    </div>
                )}

                {/* ── Toggle Handle / Chevron Trigger (Accessible when closed) ── */}
                <button
                    type="button"
                    className={`skills-docked-toggle-btn ${isOpen ? 'is-open' : 'is-closed'}`}
                    onClick={onToggle}
                    title={isOpen ? "Collapse Skills Difference Window (<)" : "Open Skills Difference Window (>)"}
                    aria-expanded={isOpen}
                >
                    <span className="toggle-chevron">{isMobile ? '⚡' : '>'}</span>
                    {!isOpen && (
                        <span className="toggle-label-vertical">
                            <span className="toggle-dot">●</span>
                            Skills Evolution {newCount > 0 ? `(+${newCount})` : ''}
                        </span>
                    )}
                </button>

            {/* ── Main Skills Window Content (Visible when open) ── */}
            <div className="skills-window-inner">
                {/* ── Top Header ── */}
                <div className="skills-window-header">
                    <div className="header-info">
                        <div className="header-eyebrow">
                            <span className="eyebrow-dot">●</span>
                            <span>SKILLS INTELLIGENCE</span>
                        </div>
                        <h2 className="header-title">Skills Evolution</h2>
                        <p className="header-subtitle">
                            Tracking new additions vs. original uploaded resume
                        </p>
                    </div>

                    <div className="header-controls">
                        <div className="header-filter-dropdown">
                            <select 
                                className="header-filter-select"
                                value={activeFilter}
                                onChange={(e) => setActiveFilter(e.target.value)}
                                title="Filter skills"
                                aria-label="Filter skills"
                            >
                                <option value="all">All Skills</option>
                                <option value="new">New Added (+{newCount})</option>
                                <option value="previous">Retained ({previousCount})</option>
                                <option value="omitted">Not in Resume ({omittedCount})</option>
                                <option value="older">Original Baseline ({olderCount})</option>
                                {missingCount > 0 && <option value="missing">Missing JD Keywords (+{missingCount})</option>}
                                <option value="improvements">✦ Suggestions (+{suggestionsList.length})</option>
                            </select>
                            <span className="select-chevron">▾</span>
                        </div>

                        <button
                            type="button"
                            className="skills-close-btn"
                            onClick={onToggle}
                            title="Collapse Skills Window (<)"
                            aria-label="Collapse Skills Window"
                        >
                            <span className="close-chevron">{isMobile ? '✕' : '<'}</span>
                        </button>
                    </div>
                </div>

                {/* ── Metric Summary Pill Bar with Horizontal Scroll and <> Arrows ── */}
                <div className="skills-metrics-strip-container">
                    <button
                        type="button"
                        className={`strip-scroll-btn left ${canScrollLeft ? 'active' : 'disabled'}`}
                        onClick={() => scrollStrip(-140)}
                        title="Scroll left (<)"
                        aria-label="Scroll left to see previous metrics"
                        disabled={!canScrollLeft}
                    >
                        ‹
                    </button>

                    <div 
                        className="skills-metrics-strip"
                        ref={metricsStripRef}
                        onScroll={updateScrollButtons}
                    >
                        <div 
                            className={`metric-chip new-metric ${activeFilter === 'new' ? 'active' : ''}`}
                            onClick={() => setActiveFilter(activeFilter === 'new' ? 'all' : 'new')}
                            title="Filter by newly added skills (Green)"
                        >
                            <span className="chip-badge-dot green"></span>
                            <span className="chip-label">New Added</span>
                            <span className="chip-count green">+{newCount}</span>
                        </div>

                        <div 
                            className={`metric-chip prev-metric ${activeFilter === 'previous' ? 'active' : ''}`}
                            onClick={() => setActiveFilter(activeFilter === 'previous' ? 'all' : 'previous')}
                            title="Filter by retained original skills (Blue)"
                        >
                            <span className="chip-badge-dot blue"></span>
                            <span className="chip-label">Retained</span>
                            <span className="chip-count blue">{previousCount}</span>
                        </div>

                        <div 
                            className={`metric-chip omitted-metric ${activeFilter === 'omitted' ? 'active' : ''}`}
                            onClick={() => setActiveFilter(activeFilter === 'omitted' ? 'all' : 'omitted')}
                            title="Filter by skills not in current resume (Red)"
                        >
                            <span className="chip-badge-dot red"></span>
                            <span className="chip-label">Not in Resume</span>
                            <span className="chip-count red">{omittedCount}</span>
                        </div>

                        {missingCount > 0 && (
                            <div 
                                className={`metric-chip missing-metric ${activeFilter === 'missing' ? 'active' : ''}`}
                                onClick={() => setActiveFilter(activeFilter === 'missing' ? 'all' : 'missing')}
                                title="Filter by missing JD keywords (Click to insert)"
                            >
                                <span className="chip-badge-dot amber"></span>
                                <span className="chip-label">Missing JD</span>
                                <span className="chip-count amber">+{missingCount}</span>
                            </div>
                        )}

                        <div 
                            className={`metric-chip older-metric ${activeFilter === 'older' ? 'active' : ''}`}
                            onClick={() => setActiveFilter(activeFilter === 'older' ? 'all' : 'older')}
                            title="Filter by all original baseline skills"
                        >
                            <span className="chip-badge-dot neutral"></span>
                            <span className="chip-label">Original</span>
                            <span className="chip-count neutral">{olderCount}</span>
                        </div>

                        <div 
                            className={`metric-chip suggestions-metric ${activeFilter === 'improvements' ? 'active' : ''}`}
                            onClick={() => setActiveFilter(activeFilter === 'improvements' ? 'all' : 'improvements')}
                            title="View ATS Improvement Suggestions & Score Boosts"
                        >
                            <span className="chip-badge-dot purple"></span>
                            <span className="chip-label">Suggestions</span>
                            <span className="chip-count purple">+{suggestionsList.length}</span>
                        </div>
                    </div>

                    <button
                        type="button"
                        className={`strip-scroll-btn right ${canScrollRight ? 'active' : 'disabled'}`}
                        onClick={() => scrollStrip(140)}
                        title="Scroll right (>)"
                        aria-label="Scroll right to see more metrics"
                        disabled={!canScrollRight}
                    >
                        ›
                    </button>
                </div>

                {/* ── Search & Filter Input ── */}
                <div className="skills-search-bar">
                    <span className="search-icon">🔍</span>
                    <input
                        type="text"
                        className="skills-search-input"
                        placeholder="Search skills in both windows..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                    {searchTerm && (
                        <button 
                            type="button" 
                            className="search-clear-btn"
                            onClick={() => setSearchTerm('')}
                            title="Clear search"
                        >
                            ✕
                        </button>
                    )}
                </div>

                {/* ── Sub-Windows Split via Flexbox (Two Separate Sections) ── */}
                <div className="skills-subwindows-container">
                    {/* ══════════════════════════════════════════════════════
                        SUB-WINDOW 1: Current Resume Skills (New & Retained)
                       ══════════════════════════════════════════════════════ */}
                    {(activeFilter !== 'older' && activeFilter !== 'omitted') && (
                        <section className="skills-card-subwindow current-window">
                            <div 
                                className="subwindow-header"
                                onClick={() => setIsCurrentOpen(prev => !prev)}
                                title={isCurrentOpen ? "Click to collapse window" : "Click to expand window"}
                            >
                                <div className="subwindow-header-left">
                                    <span className="subwindow-icon">⚡</span>
                                    <div className="subwindow-title-group">
                                        <h3 className="subwindow-title">Current Resume Skills</h3>
                                        <span className="subwindow-counter">
                                            {filteredCurrent.length} of {totalCurrentCount} Skills
                                        </span>
                                    </div>
                                </div>

                                <div className="subwindow-header-right">
                                    <button 
                                        type="button" 
                                        className={`subwindow-dropdown-btn ${isCurrentOpen ? 'is-open' : 'is-closed'}`}
                                        onClick={(e) => { e.stopPropagation(); setIsCurrentOpen(prev => !prev); }}
                                        title={isCurrentOpen ? "Collapse section" : "Expand section"}
                                        aria-label={isCurrentOpen ? "Collapse Current Skills Window" : "Expand Current Skills Window"}
                                    >
                                        <svg className="dropdown-chevron-icon" viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                                            <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {isCurrentOpen && (
                                <div className="capsules-scroll-area">
                                    {loading ? (
                                        <div className="capsules-loading-state">
                                            <span className="capsules-spinner"></span>
                                            <span>Analyzing resume skills...</span>
                                        </div>
                                    ) : filteredCurrent.length === 0 ? (
                                        <div className="capsules-empty-state">
                                            <span className="empty-icon">🌱</span>
                                            <p>
                                                {searchTerm 
                                                    ? `No current skills match "${searchTerm}"`
                                                    : "No skills detected yet. Type skills in your resume to see them appear live!"}
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="capsules-flex-grid">
                                            {filteredCurrent.map((skill, idx) => {
                                                const isNew = Boolean(skill.isNewlyAdded || skill.isNew || skill.color === 'green');
                                                const displayName = cleanSkillName(skill.name);
                                                return (
                                                    <div
                                                        key={`${skill.name}-${idx}`}
                                                        className={`skill-capsule ${isNew ? 'capsule-new' : 'capsule-previous'}`}
                                                        title={isNew ? `"${displayName}" was newly introduced in this resume version` : `"${displayName}" carried over from original resume`}
                                                    >
                                                        <span className={`capsule-indicator-dot ${isNew ? 'green' : 'blue'}`}></span>
                                                        <span className="capsule-text">{displayName || skill.name}</span>
                                                        <span className={`capsule-badge-pill ${isNew ? 'badge-new' : 'badge-prev'}`}>
                                                            {isNew ? '+ New' : 'Retained'}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                        </section>
                    )}

                    {/* ══════════════════════════════════════════════════════
                        SUB-WINDOW 2: Older / Original Uploaded Skills
                       ══════════════════════════════════════════════════════ */}
                    {(activeFilter === 'all' || activeFilter === 'older' || activeFilter === 'omitted') && (
                        <section className="skills-card-subwindow older-window">
                            <div 
                                className="subwindow-header"
                                onClick={() => setIsOlderOpen(prev => !prev)}
                                title={isOlderOpen ? "Click to collapse window" : "Click to expand window"}
                            >
                                <div className="subwindow-header-left">
                                    <span className="subwindow-icon">📁</span>
                                    <div className="subwindow-title-group">
                                        <h3 className="subwindow-title">Original Resume Skills</h3>
                                        <span className="subwindow-counter">
                                            {filteredOlder.length} Baseline Skills
                                        </span>
                                    </div>
                                </div>

                                <div className="subwindow-header-right">
                                    <button 
                                        type="button" 
                                        className={`subwindow-dropdown-btn ${isOlderOpen ? 'is-open' : 'is-closed'}`}
                                        onClick={(e) => { e.stopPropagation(); setIsOlderOpen(prev => !prev); }}
                                        title={isOlderOpen ? "Collapse section" : "Expand section"}
                                        aria-label={isOlderOpen ? "Collapse Original Skills Window" : "Expand Original Skills Window"}
                                    >
                                        <svg className="dropdown-chevron-icon" viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                                            <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {isOlderOpen && (
                                <div className="capsules-scroll-area">
                                    {loading ? (
                                        <div className="capsules-loading-state">
                                            <span className="capsules-spinner"></span>
                                            <span>Loading original skills...</span>
                                        </div>
                                    ) : filteredOlder.length === 0 ? (
                                        <div className="capsules-empty-state">
                                            <span className="empty-icon">📄</span>
                                            <p>No original skills found matching this filter.</p>
                                        </div>
                                    ) : (
                                        <div className="capsules-flex-grid">
                                            {filteredOlder.map((rawSkillName, idx) => {
                                                const rawLower = String(rawSkillName || '').trim().toLowerCase();
                                                const skillName = cleanSkillName(rawSkillName);
                                                const cleanedLower = skillName.trim().toLowerCase();
                                                const isRetained = currentSkillsLowerSet.has(rawLower) || (cleanedLower && currentSkillsLowerSet.has(cleanedLower));
                                                return (
                                                    <div
                                                        key={`${rawSkillName}-${idx}`}
                                                        className={`skill-capsule capsule-older ${isRetained ? 'capsule-retained is-retained' : 'capsule-omitted is-omitted'}`}
                                                        title={isRetained 
                                                            ? `"${skillName || rawSkillName}" is active in the current resume (Retained)` 
                                                            : `"${skillName || rawSkillName}" is NOT in the current resume (Omitted)`}
                                                    >
                                                        <span className={`capsule-indicator-dot ${isRetained ? 'blue' : 'red'}`}></span>
                                                        <span className="capsule-text">{skillName || rawSkillName}</span>
                                                        <span className={`capsule-badge-pill ${isRetained ? 'badge-kept' : 'badge-omitted'}`}>
                                                            {isRetained ? '✓ In Resume' : 'Not in Resume'}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                        </section>
                    )}

                    {/* ══════════════════════════════════════════════════════
                        SUB-WINDOW 3: Missing Job Description Keywords (1-Click Add)
                       ══════════════════════════════════════════════════════ */}
                    {(activeFilter === 'all' || activeFilter === 'missing') && missingKeywords && missingKeywords.length > 0 && (
                        <section className="skills-card-subwindow missing-window">
                            <div 
                                className="subwindow-header"
                                onClick={() => setIsMissingOpen(prev => !prev)}
                                title={isMissingOpen ? "Click to collapse window" : "Click to expand window"}
                            >
                                <div className="subwindow-header-left">
                                    <span className="subwindow-icon">🎯</span>
                                    <div className="subwindow-title-group">
                                        <h3 className="subwindow-title">Missing JD Keywords</h3>
                                        <span className="subwindow-counter">
                                            {filteredMissing.length} of {missingCount} Missing (1-Click Add)
                                        </span>
                                    </div>
                                </div>

                                <div className="subwindow-header-right">
                                    <button 
                                        type="button" 
                                        className={`subwindow-dropdown-btn ${isMissingOpen ? 'is-open' : 'is-closed'}`}
                                        onClick={(e) => { e.stopPropagation(); setIsMissingOpen(prev => !prev); }}
                                        title={isMissingOpen ? "Collapse section" : "Expand section"}
                                        aria-label={isMissingOpen ? "Collapse Missing Keywords Window" : "Expand Missing Keywords Window"}
                                    >
                                        <svg className="dropdown-chevron-icon" viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                                            <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {isMissingOpen && (
                                <div className="capsules-scroll-area">
                                    {filteredMissing.length === 0 ? (
                                        <div className="capsules-empty-state">
                                            <span className="empty-icon">🎉</span>
                                            <p>All target job keywords have been matched!</p>
                                        </div>
                                    ) : (
                                        <div className="capsules-flex-grid">
                                            {filteredMissing.map((kw, idx) => (
                                                <button
                                                    key={`${kw}-${idx}`}
                                                    type="button"
                                                    className="skill-capsule capsule-missing is-clickable-inserter"
                                                    onClick={() => onInsertKeyword && onInsertKeyword(kw)}
                                                    title={`Click to insert "${kw}" into resume and boost ATS score`}
                                                >
                                                    <span className="capsule-indicator-dot amber"></span>
                                                    <span className="capsule-text">{kw}</span>
                                                    <span className="capsule-badge-pill badge-insert">
                                                        + Add
                                                    </span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </section>
                    )}

                    {/* ══════════════════════════════════════════════════════
                        SUB-WINDOW 4: ATS Optimization Coach (Live Diagnostics & 1-Click AI Fixes)
                       ══════════════════════════════════════════════════════ */}
                    {(activeFilter === 'all' || activeFilter === 'improvements') && (
                        <section className="skills-card-subwindow suggestions-window">
                            <div
                                className="subwindow-header"
                                onClick={() => setIsSuggestionsOpen(prev => !prev)}
                                title={isSuggestionsOpen ? "Click to collapse window" : "Click to expand window"}
                            >
                                <div className="subwindow-header-left">
                                    <span className="subwindow-icon">✦</span>
                                    <div className="subwindow-title-group">
                                        <h3 className="subwindow-title">ATS Optimization Coach</h3>
                                        <span className="subwindow-counter">
                                            {suggestionsList.length} Actionable Boost{suggestionsList.length === 1 ? '' : 's'}
                                        </span>
                                    </div>
                                </div>

                                <div className="subwindow-header-right">
                                    <button
                                        type="button"
                                        className={`subwindow-dropdown-btn ${isSuggestionsOpen ? 'is-open' : 'is-closed'}`}
                                        onClick={(e) => { e.stopPropagation(); setIsSuggestionsOpen(prev => !prev); }}
                                        title={isSuggestionsOpen ? "Collapse section" : "Expand section"}
                                        aria-label={isSuggestionsOpen ? "Collapse ATS Coach Window" : "Expand ATS Coach Window"}
                                    >
                                        <svg className="dropdown-chevron-icon" viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                                            <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {isSuggestionsOpen && (
                                <div className="suggestions-scroll-area">
                                    <div className="score-projection-banner">
                                        <div className="projection-left">
                                            <span className="projection-label">Projected ATS Impact</span>
                                            <div className="projection-scores">
                                                <span className="score-current">{atsScore}%</span>
                                                <span className="score-arrow">→</span>
                                                <span className="score-potential">{potentialScore}%</span>
                                            </div>
                                        </div>
                                        <span className="projection-gain-pill">
                                            {scoreGainPotential > 0 ? `+${scoreGainPotential} pts upside` : 'Well Optimized'}
                                        </span>
                                    </div>

                                    <div className="suggestions-cards-list">
                                        {suggestionsList.map((card) => (
                                            <article key={card.id} className={`suggestion-card suggestion-${card.type}`}>
                                                <div className="suggestion-card-header">
                                                    <span className="suggestion-card-title">{card.title}</span>
                                                    {card.badge && (
                                                        <span className="suggestion-gain-badge">{card.badge}</span>
                                                    )}
                                                </div>
                                                <p className="suggestion-card-desc">{card.description}</p>

                                                {Array.isArray(card.actionableSkills) && card.actionableSkills.length > 0 && (
                                                    <div className="suggestion-action-chips">
                                                        {card.actionableSkills.map((sk) => (
                                                            <button
                                                                key={sk.name}
                                                                type="button"
                                                                className="suggestion-keyword-btn"
                                                                onClick={() => onInsertKeyword && onInsertKeyword(sk.name)}
                                                                title={`Insert "${sk.name}" (+${sk.estimatedGain || 1} pts)`}
                                                            >
                                                                <span className="kw-plus">+</span>
                                                                <span>{sk.name}</span>
                                                                {sk.estimatedGain > 0 && (
                                                                    <span className="kw-delta">+{sk.estimatedGain}</span>
                                                                )}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}

                                                {Array.isArray(card.contextItems) && card.contextItems.length > 0 && (
                                                    <div className="suggestion-context-chips">
                                                        {card.contextItems.map((cx) => (
                                                            <span key={cx.name} className="context-upgrade-pill" title={cx.suggestion}>
                                                                {cx.name}: {cx.currentCreditPct}% → 100% (+{cx.estimatedGain} pts)
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}

                                                {Array.isArray(card.bulletDiagnostics) && card.bulletDiagnostics.length > 0 && (
                                                    <div className="suggestion-bullets-list">
                                                        {card.bulletDiagnostics.slice(0, 3).map((b, bIdx) => {
                                                            const bKey = `${card.id}-bullet-${bIdx}`;
                                                            const isFixing = fixingKey === bKey;
                                                            return (
                                                                <div key={bKey} className="suggestion-bullet-row">
                                                                    <div className="bullet-row-body">
                                                                        <span className="bullet-issue-meta">{b.reasonLabel}</span>
                                                                        <p className="bullet-snippet-text">“{b.text}”</p>
                                                                    </div>
                                                                    {onFixWithAi && (
                                                                        <button
                                                                            type="button"
                                                                            className="fix-with-ai-btn"
                                                                            disabled={Boolean(fixingKey)}
                                                                            onClick={() => onFixWithAi({
                                                                                key: bKey,
                                                                                targetText: b.text,
                                                                                instruction: b.fixInstruction,
                                                                                action: 'make_ats'
                                                                            })}
                                                                        >
                                                                            {isFixing ? 'Drafting…' : '✨ Fix with AI'}
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}

                                                {(card.tip || card.example) && (
                                                    <div className="suggestion-example-tip">
                                                        <span className="tip-tag">TIP</span>
                                                        <span className="tip-text">{card.tip || card.example}</span>
                                                    </div>
                                                )}
                                            </article>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </section>
                    )}
                </div>

                {/* ── Footer Status Bar ── */}
                <div className="skills-window-footer">
                    <span className="footer-status-text">
                        Runtime extraction syncs automatically with edits
                    </span>
                    <span className="footer-version-tag">KIVI AI Diff Engine</span>
                </div>
            </div>

            {/* ── Slider Edge (Draggable right border to resize width on desktop) ── */}
            {isOpen && !isMobile && (
                <div 
                    className={`skills-window-slider-edge ${isResizing ? 'active' : ''}`}
                    onMouseDown={handleMouseDown}
                    onDoubleClick={() => setWindowWidth(380)}
                    title="Drag slider edge to manage width (Double-click to reset)"
                    role="separator"
                    aria-orientation="vertical"
                >
                    <div className="slider-handle-bar">
                        <span className="slider-grip-dot"></span>
                        <span className="slider-grip-dot"></span>
                        <span className="slider-grip-dot"></span>
                    </div>
                </div>
            )}
        </aside>
        </>
    );
}
