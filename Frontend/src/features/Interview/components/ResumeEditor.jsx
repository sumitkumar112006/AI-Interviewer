import React, { useEffect, useImperativeHandle, forwardRef, useCallback, useState, useRef } from 'react'
import { useEditor, EditorContent, ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react'
import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import Link from '@tiptap/extension-link'
import TextAlign from '@tiptap/extension-text-align'
import Color from '@tiptap/extension-color'
import { TextStyle } from '@tiptap/extension-text-style'
import FontFamily from '@tiptap/extension-font-family'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import {
    Bold, Italic, Underline as UnderlineIcon, Strikethrough,
    Link as LinkIcon, AlignLeft, AlignCenter, AlignRight, AlignJustify,
    List, ListOrdered, Quote, Undo, Redo, Highlighter, Type,
    Heading1, Heading2, Heading3, Minus, ChevronDown, Check,
    ExternalLink, Trash2, X, Search, Volume2, VolumeX, Play, Pause, Square, Sparkles,
    PaintRoller, ImagePlus, Upload, Loader2
} from 'lucide-react'
import { parseAndSanitizeSnippet, isResumeEmpty } from '../utils/sanitizeResumeHtml'
import { uploadResumePhoto } from '../services/interview.api'
import '../style/editor.scss'

// ── Custom TipTap Marks for Google Docs-style Diff Preview ───────────────────
export const DiffDel = Mark.create({
    name: 'diffDel',
    priority: 1000,
    inclusive: false,
    addOptions() {
        return {
            HTMLAttributes: {
                class: 'kivi-diff-del',
                'data-kivi-diff': 'del',
            },
        }
    },
    parseHTML() {
        return [
            { tag: 'del', priority: 1000 },
            { tag: 'del.kivi-diff-del', priority: 1000 },
            { tag: 's.kivi-diff-del', priority: 1000 },
            { tag: 'span.kivi-diff-del', priority: 1000 },
            {
                tag: 'span',
                priority: 1000,
                getAttrs: (element) => element.classList?.contains('kivi-diff-del') && null,
            },
            {
                tag: 's',
                priority: 1000,
                getAttrs: (element) => element.classList?.contains('kivi-diff-del') && null,
            },
        ]
    },
    renderHTML({ HTMLAttributes }) {
        return ['del', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0]
    },
})

export const DiffIns = Mark.create({
    name: 'diffIns',
    priority: 1000,
    inclusive: false,
    addOptions() {
        return {
            HTMLAttributes: {
                class: 'kivi-diff-ins',
                'data-kivi-diff': 'ins',
            },
        }
    },
    parseHTML() {
        return [
            { tag: 'ins', priority: 1000 },
            { tag: 'ins.kivi-diff-ins', priority: 1000 },
            { tag: 'span.kivi-diff-ins', priority: 1000 },
            {
                tag: 'span',
                priority: 1000,
                getAttrs: (element) => element.classList?.contains('kivi-diff-ins') && null,
            },
        ]
    },
    renderHTML({ HTMLAttributes }) {
        return ['ins', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0]
    },
})

// ── Custom FontSize Extension for Tiptap ───────────────────────────────────
export const FontSize = Extension.create({
    name: 'fontSize',
    addOptions() {
        return {
            types: ['textStyle'],
        }
    },
    addGlobalAttributes() {
        return [
            {
                types: this.options.types,
                attributes: {
                    fontSize: {
                        default: null,
                        parseHTML: (element) => element.style.fontSize?.replace(/['"]+/g, '') || null,
                        renderHTML: (attributes) => {
                            if (!attributes.fontSize) {
                                return {}
                            }
                            return {
                                style: `font-size: ${attributes.fontSize}`,
                            }
                        },
                    },
                },
            },
        ]
    },
    addCommands() {
        return {
            setFontSize: (fontSize) => ({ chain }) => {
                return chain()
                    .setMark('textStyle', { fontSize })
                    .run()
            },
            unsetFontSize: () => ({ chain }) => {
                return chain()
                    .setMark('textStyle', { fontSize: null })
                    .removeEmptyTextStyle()
                    .run()
            },
        }
    },
})

// ── Curated Font Sizes ─────────────────────────────────────────────────────
const FONT_SIZE_OPTIONS = [
    { label: '8 pt', value: '8pt' },
    { label: '9 pt', value: '9pt' },
    { label: '10 pt', value: '10pt' },
    { label: '10.5 pt', value: '10.5pt' },
    { label: '11 pt', value: '11pt' },
    { label: '12 pt', value: '12pt' },
    { label: '14 pt', value: '14pt' },
    { label: '16 pt', value: '16pt' },
    { label: '18 pt', value: '18pt' },
    { label: '20 pt', value: '20pt' },
    { label: '24 pt', value: '24pt' },
    { label: '30 pt', value: '30pt' },
    { label: '36 pt', value: '36pt' },
]

// ── Curated Headings / Text Styles ─────────────────────────────────────────
const HEADING_OPTIONS = [
    { label: 'Normal text', level: 0 },
    { label: 'Heading 1', level: 1 },
    { label: 'Heading 2', level: 2 },
    { label: 'Heading 3', level: 3 },
]

// ── Google Docs Curated Font Families ──────────────────────────────────────
const FONT_OPTIONS = [
    { name: 'Calibri', value: 'Calibri, sans-serif' },
    { name: 'Arial', value: 'Arial, Helvetica, sans-serif' },
    { name: 'Inter', value: 'Inter, sans-serif' },
    { name: 'Roboto', value: 'Roboto, sans-serif' },
    { name: 'Caveat', value: 'Caveat, cursive' },
    { name: 'Comfortaa', value: 'Comfortaa, cursive' },
    { name: 'Courier New', value: '"Courier New", Courier, monospace' },
    { name: 'EB Garamond', value: '"EB Garamond", serif' },
    { name: 'Georgia', value: 'Georgia, serif' },
    { name: 'Lora', value: 'Lora, serif' },
    { name: 'Merriweather', value: 'Merriweather, serif' },
    { name: 'Montserrat', value: 'Montserrat, sans-serif' },
    { name: 'Oswald', value: 'Oswald, sans-serif' },
    { name: 'Pacifico', value: 'Pacifico, cursive' },
    { name: 'Playfair Display', value: '"Playfair Display", serif' },
    { name: 'Roboto Mono', value: '"Roboto Mono", monospace' },
    { name: 'Times New Roman', value: '"Times New Roman", Times, serif' },
]

// ── Toolbar button helper ──────────────────────────────────────────────────
const ToolBtn = ({ onClick, onDoubleClick, active, disabled, title, children, className = '' }) => (
    <button
        type="button"
        className={`tiptap-toolbar-btn${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
        onMouseDown={(e) => { e.preventDefault(); onClick?.(e) }}
        onDoubleClick={(e) => { e.preventDefault(); onDoubleClick?.(e) }}
        disabled={disabled}
        title={title}
        aria-label={title}
    >
        {children}
    </button>
)

const Divider = () => <span className="tiptap-divider" />

// ── Helper to convert hex / rgb color strings to safe hex for <input type="color"> ──
function toHexColor(color) {
    if (!color) return '#1e293b'
    if (color.startsWith('#')) {
        if (color.length === 7) return color
        if (color.length === 4) {
            return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`
        }
    }
    if (color.startsWith('rgb')) {
        const parts = color.match(/\d+/g)
        if (parts && parts.length >= 3) {
            const r = Math.min(255, parseInt(parts[0], 10)).toString(16).padStart(2, '0')
            const g = Math.min(255, parseInt(parts[1], 10)).toString(16).padStart(2, '0')
            const b = Math.min(255, parseInt(parts[2], 10)).toString(16).padStart(2, '0')
            return `#${r}${g}${b}`
        }
    }
    return '#1e293b'
}

// ── Helpers to index all text characters in ProseMirror document to absolute positions ──
function buildDocTextIndex(doc) {
    const charToPos = []
    let plainText = ''

    doc.descendants((node, pos) => {
        if (node.isText && node.text) {
            for (let i = 0; i < node.text.length; i++) {
                charToPos.push(pos + i)
                plainText += node.text[i]
            }
        } else if (node.isBlock && plainText.length > 0 && !plainText.endsWith('\n')) {
            charToPos.push(pos)
            plainText += '\n'
        }
    })

    return { charToPos, plainText }
}

function findTextRange(charToPos, plainText, target) {
    if (!target || !plainText || plainText.length === 0) return null

    let idx = plainText.indexOf(target)
    let matchLen = target.length

    if (idx === -1) {
        idx = plainText.toLowerCase().indexOf(target.toLowerCase())
    }

    if (idx === -1) {
        try {
            const escaped = target
                .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                .replace(/\s+/g, '[\\s\\u00a0]+')
            const rx = new RegExp(escaped, 'i')
            const match = rx.exec(plainText)
            if (match) {
                idx = match.index
                matchLen = match[0].length
            }
        } catch (e) {}
    }

    if (idx === -1 && target.length > 30) {
        const prefix = target.slice(0, 30).trim()
        const escapedPrefix = prefix
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            .replace(/\s+/g, '[\\s\\u00a0]+')
        try {
            const rx = new RegExp(escapedPrefix, 'i')
            const match = rx.exec(plainText)
            if (match) {
                idx = match.index
                matchLen = Math.min(target.length, plainText.length - idx)
            }
        } catch (e) {}
    }

    if (idx !== -1 && charToPos[idx] !== undefined) {
        const from = charToPos[idx]
        const endIdx = Math.min(idx + matchLen - 1, charToPos.length - 1)
        const to = (charToPos[endIdx] ?? from) + 1
        return { from, to }
    }

    return null
}

// ── Interactive Resizable NodeView for Profile Photo ──────────────────────
const ResizablePhotoView = ({ node, updateAttributes, selected }) => {
    const { src, alt, shape = 'rounded', align = 'inline', size = 104 } = node.attrs
    const numericSize = Number(size) || 104
    const [dragSize, setDragSize] = useState(null)
    const activeSize = dragSize ?? numericSize

    const handleResizeMouseDown = (e) => {
        e.preventDefault()
        e.stopPropagation()

        const startX = e.clientX
        const startY = e.clientY
        const startSize = numericSize
        let latest = startSize

        const onMouseMove = (moveEvt) => {
            const delta = Math.max(moveEvt.clientX - startX, moveEvt.clientY - startY)
            latest = Math.max(20, Math.min(240, Math.round(startSize + delta)))
            setDragSize(latest)
        }

        const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove)
            document.removeEventListener('mouseup', onMouseUp)
            setDragSize(null)
            if (latest !== startSize) {
                updateAttributes({ size: latest })
            }
        }

        document.addEventListener('mousemove', onMouseMove)
        document.addEventListener('mouseup', onMouseUp)
    }

    return (
        <NodeViewWrapper
            as="span"
            className={`kivi-photo-node-wrap align-${align} ${selected ? 'is-selected' : ''}`}
            data-drag-handle
        >
            <img
                src={src}
                alt={alt || 'Profile Photo'}
                crossOrigin="anonymous"
                className={`kivi-resume-photo shape-${shape}`}
                style={{ width: `${activeSize}px`, height: `${activeSize}px` }}
                draggable={false}
            />
            {selected && (
                <>
                    <span className="kivi-photo-size-badge" contentEditable={false}>
                        {activeSize}px · {Math.max(5, Math.round(activeSize / 4))}pt
                    </span>
                    <span
                        className="kivi-photo-resize-handle"
                        onMouseDown={handleResizeMouseDown}
                        title="Drag corner to resize photo"
                        contentEditable={false}
                    />
                </>
            )}
        </NodeViewWrapper>
    )
}

// ── Custom TipTap Node for Profile Photos (persisted in Supabase Storage) ─────
export const ResumeImage = Node.create({
    name: 'resumeImage',
    inline: true,
    group: 'inline',
    atom: true,
    draggable: true,
    selectable: true,
    addAttributes() {
        return {
            src: {
                default: null,
                parseHTML: (el) => el.getAttribute('src'),
                renderHTML: (attrs) => (attrs.src ? { src: attrs.src } : {}),
            },
            alt: {
                default: 'Profile Photo',
                parseHTML: (el) => el.getAttribute('alt') || 'Profile Photo',
            },
            shape: {
                default: 'rounded',
                parseHTML: (el) =>
                    el.getAttribute('data-shape') ||
                    (el.classList?.contains('shape-circle')
                        ? 'circle'
                        : el.classList?.contains('shape-square')
                          ? 'square'
                          : 'rounded'),
                renderHTML: (attrs) => ({ 'data-shape': attrs.shape || 'rounded' }),
            },
            align: {
                default: 'inline',
                parseHTML: (el) =>
                    el.getAttribute('data-align') ||
                    (el.classList?.contains('align-left')
                        ? 'left'
                        : el.classList?.contains('align-center')
                          ? 'center'
                          : el.classList?.contains('align-right')
                            ? 'right'
                            : 'inline'),
                renderHTML: (attrs) => ({ 'data-align': attrs.align || 'inline' }),
            },
            size: {
                default: 104,
                parseHTML: (el) => {
                    const raw = el.getAttribute('data-size') || el.style?.width || el.getAttribute('width') || '104'
                    const num = parseInt(raw, 10)
                    return Number.isFinite(num) && num >= 20 && num <= 240 ? num : 104
                },
                renderHTML: (attrs) => {
                    const px = Math.max(20, Math.min(240, Number(attrs.size) || 104))
                    return {
                        'data-size': String(px),
                        style: `width: ${px}px; height: ${px}px;`,
                    }
                },
            },
        }
    },
    parseHTML() {
        return [{ tag: 'img[src]' }]
    },
    renderHTML({ node, HTMLAttributes }) {
        const shape = node.attrs.shape || 'rounded'
        const align = node.attrs.align || 'inline'
        return [
            'img',
            mergeAttributes(HTMLAttributes, {
                class: `kivi-resume-photo shape-${shape} align-${align}`,
                crossorigin: 'anonymous',
            }),
        ]
    },
    addNodeView() {
        return ReactNodeViewRenderer(ResizablePhotoView)
    },
})

// ── Main ResumeEditor component ────────────────────────────────────────────
const ResumeEditor = forwardRef(function ResumeEditor(
    { initialHtml = '', placeholder = 'Start editing...', onChange, onReady, interviewId = null, templateId = 'default' },
    ref
) {
    const [isFontDropdownOpen, setIsFontDropdownOpen] = useState(false)
    const [isFontSizeDropdownOpen, setIsFontSizeDropdownOpen] = useState(false)
    const [isHeadingDropdownOpen, setIsHeadingDropdownOpen] = useState(false)
    const [isListDropdownOpen, setIsListDropdownOpen] = useState(false)
    const [isAlignDropdownOpen, setIsAlignDropdownOpen] = useState(false)

    const fontDropdownRef = useRef(null)
    const fontSizeDropdownRef = useRef(null)
    const headingDropdownRef = useRef(null)
    const listDropdownRef = useRef(null)
    const alignDropdownRef = useRef(null)
    const lastSelectionRef = useRef(null)

    // Floating Link Popover state
    const [linkPopover, setLinkPopover] = useState({
        isOpen: false,
        text: '',
        url: '',
        isExisting: false,
    })
    const linkPopoverRef = useRef(null)
    const linkUrlInputRef = useRef(null)

    // Floating Image / Photo Popover state
    const [imagePopover, setImagePopover] = useState({
        isOpen: false,
        url: '',
        shape: 'rounded',
        align: 'inline',
        size: 104,
        isExisting: false,
        uploading: false,
        error: '',
        compressionNote: '',
    })
    const imagePopoverRef = useRef(null)
    const photoFileInputRef = useRef(null)

    // ── Paint format (Copy formatting) state ──────────────────────────────
    const [paintFormat, setPaintFormat] = useState(null)
    const [isPaintFormatLocked, setIsPaintFormatLocked] = useState(false)
    const paintFormatRef = useRef(null)
    const paintFormatLockedRef = useRef(false)
    const applyFormatRef = useRef(null)

    paintFormatRef.current = paintFormat
    paintFormatLockedRef.current = isPaintFormatLocked

    // ── Text & Highlight Color Pickers state & refs ────────────────────────
    const colorInputRef = useRef(null)
    const highlightInputRef = useRef(null)
    const [lastTextColor, setLastTextColor] = useState('#1e293b')
    const [lastHighlightColor, setLastHighlightColor] = useState('#fef08a')

    // ── Responsive A4 Scale (fits 794px sheet cleanly on phone/tablet without zooming toolbar) ──
    const canvasWrapRef = useRef(null)
    const [pageScale, setPageScale] = useState(1)

    useEffect(() => {
        const wrap = canvasWrapRef.current
        if (!wrap) return

        const updateScale = () => {
            const cs = window.getComputedStyle(wrap)
            const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
            const available = wrap.clientWidth - padX
            if (available > 0 && available < 794) {
                setPageScale(Math.max(0.32, Math.floor((available / 794) * 1000) / 1000))
            } else {
                setPageScale(1)
            }
        }

        updateScale()
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScale) : null
        if (ro) ro.observe(wrap)
        window.addEventListener('resize', updateScale, { passive: true })
        return () => {
            if (ro) ro.disconnect()
            window.removeEventListener('resize', updateScale)
        }
    }, [])

    // ── Active AI Diff State ──────────────────────────────────────────────────
    const [activeDiff, setActiveDiff] = useState(null)
    const activeDiffRef = useRef(null)
    activeDiffRef.current = activeDiff
    const prevInitialHtmlRef = useRef(initialHtml)
    const [diffPillPos, setDiffPillPos] = useState(null)
    const pageRef = useRef(null)

    const editor = useEditor({
        extensions: [
            DiffDel,
            DiffIns,
            StarterKit.configure({
                heading: { levels: [1, 2, 3] },
                bulletList: { keepMarks: true, keepAttributes: false },
                orderedList: { keepMarks: true, keepAttributes: false },
            }),
            Underline,
            TextStyle,
            FontFamily.configure({
                types: ['textStyle'],
            }),
            FontSize.configure({
                types: ['textStyle'],
            }),
            Color,
            Highlight.configure({ multicolor: true }),
            Link.configure({
                openOnClick: false,
                HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
            }),
            ResumeImage,
            TextAlign.configure({ types: ['heading', 'paragraph'] }),
            Placeholder.configure({ placeholder }),
        ],
        content: initialHtml || '',
        editorProps: {
            attributes: {
                class: 'tiptap-prose',
                spellcheck: 'true',
            },
            handleKeyDown: (view, event) => {
                // Escape key cancels paint format mode
                if (event.key === 'Escape' && paintFormatRef.current) {
                    setPaintFormat(null)
                    setIsPaintFormatLocked(false)
                    return true
                }
                // Ctrl+K or Cmd+K to open Link Popover
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
                    event.preventDefault()
                    openLinkPopover()
                    return true
                }
                return false
            },
            handleDOMEvents: {
                mouseup: (view, event) => {
                    if (!paintFormatRef.current) return false
                    const { from, to } = view.state.selection
                    if (from < to) {
                        applyFormatRef.current?.(paintFormatRef.current)
                        if (!paintFormatLockedRef.current) {
                            setPaintFormat(null)
                            setIsPaintFormatLocked(false)
                        }
                    }
                    return false
                }
            }
        },
        onCreate: ({ editor: ed }) => {
            onReady?.(ed.getHTML())
        },
        onSelectionUpdate: ({ editor: ed }) => {
            const { from, to } = ed.state.selection
            if (from < to) {
                const text = ed.state.doc.textBetween(from, to, ' ').trim()
                if (text) {
                    lastSelectionRef.current = { from, to, text }
                }
            }
            const currentTextColor = ed.getAttributes('textStyle').color
            if (currentTextColor) {
                setLastTextColor(currentTextColor)
            }
            const currentHighlightColor = ed.getAttributes('highlight').color
            if (currentHighlightColor) {
                setLastHighlightColor(currentHighlightColor)
            }
        },
        onUpdate: ({ editor }) => {
            onChange?.(editor.getHTML())
        },
    })

    const cleanDiffMarkup = useCallback((html = '', mode = 'accept') => {
        if (!html || typeof html !== 'string') return ''
        let out = html
        if (mode === 'accept') {
            out = out
                .replace(/<del\b[^>]*>[\s\S]*?<\/del>\s*/gi, '')
                .replace(/<s\b[^>]*class="[^"]*kivi-diff-del[^"]*"[^>]*>[\s\S]*?<\/s>\s*/gi, '')
                .replace(/<s\b[^>]*>[\s\S]*?<\/s>\s*(?=<ins\b)/gi, '')
                .replace(/<\/?ins\b[^>]*>/gi, '')
        } else {
            out = out
                .replace(/<ins\b[^>]*>[\s\S]*?<\/ins>\s*/gi, '')
                .replace(/<\/?del\b[^>]*>/gi, '')
                .replace(/<s\b[^>]*class="[^"]*kivi-diff-del[^"]*"[^>]*>([\s\S]*?)<\/s>/gi, '$1')
        }
        return out
            .replace(/\s*data-kivi-diff="(?:del|ins)"/gi, '')
            .replace(/\s*class="kivi-diff-[^"]*"/gi, '')
            .replace(/<li(?:\s[^>]*)?>\s*(?:<p(?:\s[^>]*)?>\s*(?:&nbsp;|<br\s*\/?>|\s)*<\/p>\s*)*<\/li>/gi, '')
            .replace(/<ul(?:\s[^>]*)?>\s*<\/ul>/gi, '')
    }, [])

    const toInlineDiffHtml = useCallback((html = '') => {
        if (!html || typeof html !== 'string') return ''
        let inline = html.trim()
        // Unwrap single outer <ul>/<ol>/<li> or <p> wrappers so inline <ins> never splits an existing <li>
        inline = inline
            .replace(/^<(?:ul|ol)\b[^>]*>\s*<li\b[^>]*>([\s\S]*?)<\/li>\s*<\/(?:ul|ol)>$/i, '$1')
            .replace(/^<li\b[^>]*>([\s\S]*?)<\/li>$/i, '$1')
            .replace(/^<p\b[^>]*>([\s\S]*?)<\/p>$/i, '$1')
            .replace(/<\/(?:li|p)>\s*<(?:li|p)\b[^>]*>/gi, ' · ')
            .replace(/<\/?(?:ul|ol|li|p)\b[^>]*>/gi, '')
            .replace(/^[•\-\*]\s+/, '')
            .trim()
        return inline
    }, [])

    const handleAcceptDiff = useCallback(() => {
        const diff = activeDiffRef.current
        if (!diff || !editor) return false
        const { mergedFullResumeHtml, newFullResumeHtml, replacementHtml, targetText, msgId } = diff
        const curHtml = editor.getHTML()

        const cleanMerged = mergedFullResumeHtml || newFullResumeHtml
        if (cleanMerged && cleanMerged.length > 50) {
            const strippedHtml = cleanDiffMarkup(cleanMerged, 'accept')
            editor.commands.setContent(strippedHtml, false)
        } else if (/kivi-diff-|<del\b|<ins\b/i.test(curHtml)) {
            // showDiff already placed inline <del> + <ins> in the live document:
            // strictly remove <del> and unwrap <ins> without re-inserting replacementHtml!
            const strippedHtml = cleanDiffMarkup(curHtml, 'accept')
            editor.commands.setContent(strippedHtml, false)
        } else if (targetText && replacementHtml) {
            const cleanTarget = (targetText || '').trim()
            const sanitized = parseAndSanitizeSnippet(replacementHtml) || replacementHtml.trim()
            const doc = editor.state.doc
            const { charToPos, plainText } = buildDocTextIndex(doc)
            const range = findTextRange(charToPos, plainText, cleanTarget)
            if (range) {
                const $pos = editor.state.doc.resolve(range.from)
                const isInsideBlock = $pos.parent.type.name === 'listItem' || $pos.node(-1)?.type.name === 'listItem' || $pos.parent.type.name === 'paragraph'
                const finalRep = isInsideBlock ? toInlineDiffHtml(sanitized) : sanitized
                editor.chain().focus().setTextSelection(range).insertContent(finalRep).run()
            } else {
                editor.commands.insertContent(toInlineDiffHtml(sanitized))
            }
        } else if (replacementHtml) {
            editor.commands.insertContent(toInlineDiffHtml(parseAndSanitizeSnippet(replacementHtml) || replacementHtml))
        } else {
            const strippedHtml = cleanDiffMarkup(curHtml, 'accept')
            editor.commands.setContent(strippedHtml, false)
        }

        activeDiffRef.current = null
        setActiveDiff(null)
        onChange?.(editor.getHTML())

        window.dispatchEvent(new CustomEvent('kivi-diff-status-change', {
            detail: { status: 'accepted', msgId }
        }))
        return true
    }, [editor, onChange, cleanDiffMarkup, toInlineDiffHtml])

    const handleRejectDiff = useCallback(() => {
        const diff = activeDiffRef.current
        if (!diff || !editor) return false
        const { oldFullResumeHtml, oldDocumentHtml, msgId } = diff

        const restoreHtml = oldFullResumeHtml || oldDocumentHtml
        if (restoreHtml && restoreHtml.length > 20) {
            editor.commands.setContent(cleanDiffMarkup(restoreHtml, 'reject'), false)
            onChange?.(editor.getHTML())
        } else {
            const curHtml = editor.getHTML()
            const revertedHtml = cleanDiffMarkup(curHtml, 'reject')
            editor.commands.setContent(revertedHtml, false)
            onChange?.(editor.getHTML())
        }

        activeDiffRef.current = null
        setActiveDiff(null)
        window.dispatchEvent(new CustomEvent('kivi-diff-status-change', {
            detail: { status: 'rejected', msgId }
        }))
        return true
    }, [editor, onChange, cleanDiffMarkup])

    const showDiff = useCallback((diffData) => {
        if (!diffData || !editor) return

        // Clear any leftover unresolved diff markup before showing a new inline diff
        const existingHtml = editor.getHTML()
        if (/kivi-diff-|<del\b|<ins\b/i.test(existingHtml)) {
            const prevBaseline = activeDiffRef.current?.oldFullResumeHtml || activeDiffRef.current?.oldDocumentHtml
            const cleanBase = prevBaseline && prevBaseline.length > 20
                ? cleanDiffMarkup(prevBaseline, 'reject')
                : cleanDiffMarkup(existingHtml, 'reject')
            editor.commands.setContent(cleanBase, false)
        }

        const currentDocHtml = editor.getHTML()
        const payload = {
            ...diffData,
            oldFullResumeHtml: diffData.oldFullResumeHtml || diffData.oldDocumentHtml || currentDocHtml
        }
        activeDiffRef.current = payload
        setActiveDiff(payload)

        // 1. If diffPreviewHtml is provided (with <del class="kivi-diff-del"> and <ins class="kivi-diff-ins">), apply directly
        if (diffData.diffPreviewHtml && diffData.diffPreviewHtml.length > 20) {
            editor.commands.setContent(diffData.diffPreviewHtml, false)
        } else if (diffData.targetText && diffData.replacementHtml) {
            // 2. Fallback: locate target text and replace strictly inline inside its existing bullet/paragraph
            const cleanTarget = (diffData.targetText || '').replace(/^[•\-\*\d\.]+\s*/, '').trim()
            const sanitized = parseAndSanitizeSnippet(diffData.replacementHtml) || diffData.replacementHtml.trim()
            const inlineReplacement = toInlineDiffHtml(sanitized)
            const doc = editor.state.doc
            const { charToPos, plainText } = buildDocTextIndex(doc)
            const range = findTextRange(charToPos, plainText, cleanTarget)
            if (range && inlineReplacement) {
                const targetMatchedText = editor.state.doc.textBetween(range.from, range.to, ' ').trim() || cleanTarget
                const diffSnippet = `<del class="kivi-diff-del">${targetMatchedText}</del> <ins class="kivi-diff-ins">${inlineReplacement}</ins>`
                editor.chain().focus().setTextSelection(range).insertContent(diffSnippet).run()
            }
        }

        // 3. Smooth scroll to the diff element & position the in-place pill
        setTimeout(() => {
            const diffNode = document.querySelector('.kivi-diff-del, .kivi-diff-ins')
            if (diffNode) {
                diffNode.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }
            updateDiffPillPosition()
        }, 80)
    }, [editor, cleanDiffMarkup, toInlineDiffHtml])

    // When initialHtml prop changes externally, update editor content without clobbering active diffs/edits
    useEffect(() => {
        const initialChanged = prevInitialHtmlRef.current !== initialHtml
        prevInitialHtmlRef.current = initialHtml

        if (editor && initialHtml && !activeDiffRef.current) {
            const currentHtml = editor.getHTML()
            if (editor.isEmpty || (initialChanged && currentHtml !== initialHtml && !editor.isFocused)) {
                editor.commands.setContent(initialHtml, false)
                onReady?.(editor.getHTML())
            }
        }
    }, [initialHtml, editor, onReady])

    // Position the in-place diff action pill directly where changes are occurring
    const updateDiffPillPosition = useCallback(() => {
        if (!activeDiff || !pageRef.current) {
            setDiffPillPos(null)
            return
        }
        const pageEl = pageRef.current
        const targetNode = pageEl.querySelector('.kivi-diff-ins, .kivi-diff-ins-block, .kivi-diff-del')
        if (targetNode) {
            const pageRect = pageEl.getBoundingClientRect()
            const nodeRect = targetNode.getBoundingClientRect()
            const scale = pageScale || 1

            // Position directly above the changed text (convert screen coords to unzoomed page coords)
            let top = ((nodeRect.top - pageRect.top) / scale) - 30
            if (top < 6) {
                top = ((nodeRect.bottom - pageRect.top) / scale) + 6
            }
            let left = Math.max(10, Math.min((pageRect.width / scale) - 65, (nodeRect.left - pageRect.left) / scale))

            setDiffPillPos({ top, left })
        }
    }, [activeDiff, pageScale])

    useEffect(() => {
        if (!activeDiff) {
            setDiffPillPos(null)
            return
        }

        updateDiffPillPosition()
        const t1 = setTimeout(updateDiffPillPosition, 60)
        const t2 = setTimeout(updateDiffPillPosition, 250)

        window.addEventListener('resize', updateDiffPillPosition, { passive: true })
        return () => {
            clearTimeout(t1)
            clearTimeout(t2)
            window.removeEventListener('resize', updateDiffPillPosition)
        }
    }, [activeDiff, updateDiffPillPosition])

    // Expose methods to parent via ref
    useImperativeHandle(ref, () => ({
        getHtml: () => editor?.getHTML() ?? '',
        getText: () => editor?.getText() ?? '',
        setContent: (html) => editor?.commands.setContent(html, false),
        insertContent: (html) => {
            const clean = parseAndSanitizeSnippet(html) || html
            return editor?.commands.insertContent(clean)
        },
        focus: () => editor?.commands.focus(),
        isEmpty: () => isResumeEmpty(editor?.getHTML() ?? ''),
        isFocused: () => editor?.isFocused ?? false,
        getLastSelection: () => lastSelectionRef.current,
        showDiff,
        acceptDiff: handleAcceptDiff,
        rejectDiff: handleRejectDiff,
        getActiveDiff: () => activeDiffRef.current,
        replaceExactText: (targetText, replacementText) => {
            if (!editor || !replacementText) return false

            let cleanTarget = (targetText || '').trim()
            let cleanReplacement = parseAndSanitizeSnippet(replacementText) || replacementText.trim()

            // Regex to detect standard resume section headers at start of replacement HTML/text
            const LEADING_HEADING_REGEX = /^(?:<h[1-6][^>]*>|<p[^>]*>(?:<strong>|\*\*|###?\s*)?)\s*(Summary|Professional Summary|Executive Summary|Technical Skills|Skills|Core Competencies|Experience|Work Experience|Employment History|Education|Projects|Certifications|Achievements)\s*(?:<\/strong>|\*\*|:)?\s*(?:<\/p>|<\/h[1-6]>)\s*/i

            // If replacement starts with a section heading (e.g. <h3>Summary</h3> or <p>Summary</p>)
            // but cleanTarget does NOT contain that heading title, strip the leading heading so we don't insert a duplicate heading!
            const leadingMatch = cleanReplacement.match(LEADING_HEADING_REGEX)
            if (leadingMatch) {
                const headingTitle = leadingMatch[1].toLowerCase()
                const targetHasHeading = cleanTarget.toLowerCase().includes(headingTitle)
                if (!targetHasHeading) {
                    const withoutHeading = cleanReplacement.replace(LEADING_HEADING_REGEX, '').trim()
                    if (withoutHeading.length > 5) {
                        cleanReplacement = withoutHeading
                    }
                }
            }

            // Prepare stripped versions (strip leading bullet markers or numbers)
            const strippedTarget = cleanTarget.replace(/^[•\-\*\d\.]+\s*/, '').trim()
            const strippedReplacement = cleanReplacement.replace(/^[•\-\*\d\.]+\s*/, '').trim()

            const targetsToTry = [cleanTarget, strippedTarget].filter(t => t && t.length >= 2)

            // 1. PRIMARY SEARCH: Search across the ProseMirror doc by character index (immune to marks)
            const doc = editor.state.doc
            const { charToPos, plainText } = buildDocTextIndex(doc)

            if (targetsToTry.length > 0 && plainText.length > 0) {
                for (const t of targetsToTry) {
                    const range = findTextRange(charToPos, plainText, t)
                    if (range) {
                        const { from, to } = range
                        const $pos = editor.state.doc.resolve(from)
                        const isInsideList = $pos.parent.type.name === 'listItem' ||
                            $pos.node(-1)?.type.name === 'listItem' ||
                            $pos.node(-2)?.type.name === 'listItem'
                        const rep = (isInsideList || (t === strippedTarget && cleanReplacement.startsWith('•')))
                            ? strippedReplacement
                            : cleanReplacement

                        editor.chain().focus().setTextSelection({ from, to }).insertContent(rep).run()
                        lastSelectionRef.current = null
                        onChange?.(editor.getHTML())
                        return true
                    }
                }
            }

            // 2. SECONDARY SEARCH: Match user's active/saved selection ONLY IF it genuinely matches targetText
            if (lastSelectionRef.current && lastSelectionRef.current.from < lastSelectionRef.current.to) {
                const { from, to } = lastSelectionRef.current
                const docSize = editor.state.doc.content.size
                if (from <= docSize && to <= docSize) {
                    const textAtSel = editor.state.doc.textBetween(from, to, ' ').trim()
                    const textAtSelNorm = textAtSel.replace(/[\u00a0\s]+/g, ' ').toLowerCase()
                    const cleanTargetNorm = cleanTarget.replace(/[\u00a0\s]+/g, ' ').toLowerCase()
                    const strippedTargetNorm = strippedTarget.replace(/[\u00a0\s]+/g, ' ').toLowerCase()

                    const isGenuineMatch = (cleanTargetNorm && (
                        textAtSelNorm === cleanTargetNorm ||
                        textAtSelNorm === strippedTargetNorm ||
                        (textAtSelNorm.length >= 10 && textAtSelNorm.includes(cleanTargetNorm)) ||
                        (cleanTargetNorm.length >= 10 && cleanTargetNorm.includes(textAtSelNorm) && textAtSelNorm.length / cleanTargetNorm.length >= 0.75)
                    ))

                    if (isGenuineMatch) {
                        const $pos = editor.state.doc.resolve(from)
                        const isInsideList = $pos.parent.type.name === 'listItem' ||
                            $pos.node(-1)?.type.name === 'listItem' ||
                            $pos.node(-2)?.type.name === 'listItem'
                        const rep = (isInsideList || (strippedTarget && cleanReplacement.startsWith('•')))
                            ? strippedReplacement
                            : cleanReplacement

                        editor.chain().focus().setTextSelection({ from, to }).insertContent(rep).run()
                        lastSelectionRef.current = null
                        onChange?.(editor.getHTML())
                        return true
                    }
                }
            }

            // 3. TERTIARY SEARCH: Textblock fallback (matches whole paragraph / heading / list item content)
            if (targetsToTry.length > 0) {
                let textblockMatch = null
                doc.descendants((node, pos) => {
                    if (textblockMatch) return false
                    if (node.isTextblock && node.textContent.trim()) {
                        const blockText = node.textContent.trim().replace(/[\u00a0\s]+/g, ' ').toLowerCase()
                        for (const t of targetsToTry) {
                            const normT = t.replace(/[\u00a0\s]+/g, ' ').toLowerCase()
                            if (
                                blockText === normT ||
                                blockText.includes(normT) ||
                                (normT.includes(blockText) && blockText.length >= 15 && blockText.length / normT.length >= 0.75)
                            ) {
                                textblockMatch = {
                                    from: pos + 1,
                                    to: pos + node.nodeSize - 1,
                                    isInsideList: node.type.name === 'listItem'
                                }
                                return false
                            }
                        }
                    }
                })

                if (textblockMatch) {
                    const { from, to } = textblockMatch
                    const $pos = editor.state.doc.resolve(from)
                    const isInsideList = textblockMatch.isInsideList ||
                        $pos.parent.type.name === 'listItem' ||
                        $pos.node(-1)?.type.name === 'listItem'
                    const rep = (isInsideList || cleanReplacement.startsWith('•'))
                        ? strippedReplacement
                        : cleanReplacement

                    editor.chain().focus().setTextSelection({ from, to }).insertContent(rep).run()
                    lastSelectionRef.current = null
                    onChange?.(editor.getHTML())
                    return true
                }
            }

            // 4. QUATERNARY SEARCH: Safe HTML replacement fallback (for complex spans or entities)
            if (targetsToTry.length > 0) {
                const currentHtml = editor.getHTML()
                for (const t of targetsToTry) {
                    const rep = (t === strippedTarget && cleanReplacement.startsWith('•'))
                        ? strippedReplacement
                        : cleanReplacement

                    if (currentHtml.includes(t)) {
                        editor.commands.setContent(currentHtml.replace(t, rep), true)
                        lastSelectionRef.current = null
                        onChange?.(editor.getHTML())
                        return true
                    }
                    const escapedAmpTarget = t.replace(/&/g, '&amp;')
                    if (currentHtml.includes(escapedAmpTarget)) {
                        editor.commands.setContent(currentHtml.replace(escapedAmpTarget, rep), true)
                        lastSelectionRef.current = null
                        onChange?.(editor.getHTML())
                        return true
                    }
                    try {
                        const escapedRegex = t
                            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                            .replace(/\s+/g, '[\\s\\u00a0]+')
                        const rx = new RegExp(escapedRegex, 'i')
                        if (rx.test(currentHtml)) {
                            editor.commands.setContent(currentHtml.replace(rx, rep), true)
                            lastSelectionRef.current = null
                            onChange?.(editor.getHTML())
                            return true
                        }
                    } catch {}
                }
            }

            return false
        },
    }), [editor, activeDiff, showDiff, handleAcceptDiff, handleRejectDiff, onChange])

    // Close dropdowns on click outside
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (fontDropdownRef.current && !fontDropdownRef.current.contains(e.target)) {
                setIsFontDropdownOpen(false)
            }
            if (fontSizeDropdownRef.current && !fontSizeDropdownRef.current.contains(e.target)) {
                setIsFontSizeDropdownOpen(false)
            }
            if (headingDropdownRef.current && !headingDropdownRef.current.contains(e.target)) {
                setIsHeadingDropdownOpen(false)
            }
            if (listDropdownRef.current && !listDropdownRef.current.contains(e.target)) {
                setIsListDropdownOpen(false)
            }
            if (alignDropdownRef.current && !alignDropdownRef.current.contains(e.target)) {
                setIsAlignDropdownOpen(false)
            }
            if (linkPopoverRef.current && !linkPopoverRef.current.contains(e.target) && !e.target.closest('.tiptap-link-trigger')) {
                setLinkPopover(prev => ({ ...prev, isOpen: false }))
            }
            if (imagePopoverRef.current && !imagePopoverRef.current.contains(e.target) && !e.target.closest('.tiptap-image-trigger')) {
                setImagePopover(prev => ({ ...prev, isOpen: false }))
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    // Focus link input when popover opens
    useEffect(() => {
        if (linkPopover.isOpen) {
            setTimeout(() => {
                linkUrlInputRef.current?.focus()
            }, 50)
        }
    }, [linkPopover.isOpen])

    // ── Font selector handler ────────────────────────────────────────────
    const currentFont = editor?.getAttributes('textStyle').fontFamily || 'Calibri'
    const activeFontObj = FONT_OPTIONS.find(f => f.value === currentFont || f.name.toLowerCase() === currentFont.toLowerCase()) || { name: 'Calibri', value: 'Calibri, sans-serif' }

    const handleSelectFont = (font) => {
        if (!editor) return
        editor.chain().focus().setFontFamily(font.value).run()
        setIsFontDropdownOpen(false)
    }

    // ── Font Size selector handler (also resizes selected or spanned ResumeImage nodes) ──
    const isImageSelected = Boolean(editor?.isActive('resumeImage'))
    const selectedImageSize = isImageSelected ? (Number(editor?.getAttributes('resumeImage')?.size) || 104) : null
    const currentFontSize = editor?.getAttributes('textStyle').fontSize || ''
    const activeFontSizeObj = selectedImageSize
        ? { label: `${Math.max(5, Math.round(selectedImageSize / 4))} pt`, value: `${Math.max(5, Math.round(selectedImageSize / 4))}pt` }
        : (FONT_SIZE_OPTIONS.find(s => s.value === currentFontSize || s.label === currentFontSize || s.value === `${currentFontSize}pt`) || (currentFontSize ? { label: currentFontSize, value: currentFontSize } : { label: '11 pt', value: '11pt' }))

    const handleSelectFontSize = (size) => {
        if (!editor) return
        const pt = parseFloat(size.value)
        const targetImgPx = Number.isFinite(pt) ? Math.max(20, Math.min(240, Math.round(pt * 4))) : 104

        if (editor.isActive('resumeImage')) {
            editor.chain().focus().updateAttributes('resumeImage', { size: targetImgPx }).run()
            onChange?.(editor.getHTML())
        } else {
            const { from, to } = editor.state.selection
            let updatedAnyImage = false
            const tr = editor.state.tr

            editor.state.doc.nodesBetween(from, to, (node, pos) => {
                if (node.type.name === 'resumeImage') {
                    tr.setNodeMarkup(pos, undefined, { ...node.attrs, size: targetImgPx })
                    updatedAnyImage = true
                }
            })

            if (updatedAnyImage) {
                editor.view.dispatch(tr)
            }
            editor.chain().focus().setFontSize(size.value).run()
        }
        setIsFontSizeDropdownOpen(false)
    }

    // ── Headings selector handler ────────────────────────────────────────
    const getActiveHeading = () => {
        if (!editor) return HEADING_OPTIONS[0]
        if (editor.isActive('heading', { level: 1 })) return HEADING_OPTIONS[1]
        if (editor.isActive('heading', { level: 2 })) return HEADING_OPTIONS[2]
        if (editor.isActive('heading', { level: 3 })) return HEADING_OPTIONS[3]
        return HEADING_OPTIONS[0]
    }
    const activeHeading = getActiveHeading()

    const handleSelectHeading = (heading) => {
        if (!editor) return
        if (heading.level === 0) {
            editor.chain().focus().setParagraph().run()
        } else {
            editor.chain().focus().toggleHeading({ level: heading.level }).run()
        }
        setIsHeadingDropdownOpen(false)
    }

    // ── Lists selector helpers ───────────────────────────────────────────
    const getActiveListIcon = () => {
        if (!editor) return <List size={14} />
        if (editor.isActive('orderedList')) return <ListOrdered size={14} />
        if (editor.isActive('blockquote')) return <Quote size={14} />
        return <List size={14} />
    }
    const isAnyListActive = Boolean(editor?.isActive('bulletList') || editor?.isActive('orderedList') || editor?.isActive('blockquote'))

    // ── Alignment selector helpers ───────────────────────────────────────
    const ALIGN_OPTIONS = [
        { value: 'left', label: 'Align Left', Icon: AlignLeft },
        { value: 'center', label: 'Align Center', Icon: AlignCenter },
        { value: 'right', label: 'Align Right', Icon: AlignRight },
        { value: 'justify', label: 'Justify', Icon: AlignJustify },
    ]
    const activeAlign = ALIGN_OPTIONS.find(opt => editor?.isActive({ textAlign: opt.value })) || ALIGN_OPTIONS[0]
    const ActiveAlignIcon = activeAlign.Icon
    const isNonDefaultAlignActive = Boolean(
        editor?.isActive({ textAlign: 'center' }) ||
        editor?.isActive({ textAlign: 'right' }) ||
        editor?.isActive({ textAlign: 'justify' })
    )

    // ── Link popover open handler ────────────────────────────────────────
    const openLinkPopover = useCallback(() => {
        if (!editor) return
        const { from, to } = editor.state.selection
        const selectedText = editor.state.doc.textBetween(from, to, ' ')
        const rawHref = editor.getAttributes('link').href || ''
        const cleanHref = rawHref
            .replace(/^[\s\\"']+|[\s\\"']+$/g, '')
            .replace(/\\"/g, '')
            .replace(/\\'/g, '')
            .replace(/\\\\/g, '')
            .trim()

        setLinkPopover({
            isOpen: true,
            text: selectedText || '',
            url: cleanHref || '',
            isExisting: Boolean(rawHref),
        })
    }, [editor])

    const handleApplyLink = useCallback((e) => {
        e?.preventDefault()
        if (!editor) return
        let targetUrl = (linkPopover.url || '')
            .replace(/^[\s\\"']+|[\s\\"']+$/g, '')
            .replace(/\\"/g, '')
            .replace(/\\'/g, '')
            .replace(/\\\\/g, '')
            .trim()
        
        if (!targetUrl) {
            editor.chain().focus().extendMarkRange('link').unsetLink().run()
            setLinkPopover(prev => ({ ...prev, isOpen: false }))
            return
        }

        if (!/^https?:\/\//i.test(targetUrl) && !/^mailto:/i.test(targetUrl)) {
            targetUrl = `https://${targetUrl}`
        }

        const { from, to } = editor.state.selection
        const currentText = editor.state.doc.textBetween(from, to, ' ')

        // If user changed the label text or there was no selection
        if (linkPopover.text && linkPopover.text !== currentText) {
            editor
                .chain()
                .focus()
                .insertContent({
                    type: 'text',
                    text: linkPopover.text,
                    marks: [{ type: 'link', attrs: { href: targetUrl } }],
                })
                .run()
        } else {
            editor
                .chain()
                .focus()
                .extendMarkRange('link')
                .setLink({ href: targetUrl })
                .run()
        }

        setLinkPopover(prev => ({ ...prev, isOpen: false }))
    }, [editor, linkPopover])

    const handleRemoveLink = useCallback(() => {
        if (!editor) return
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
        setLinkPopover(prev => ({ ...prev, isOpen: false }))
    }, [editor])

    // ── Insert / Edit Profile Photo handlers ──────────────────────────────
    const formatBytesLabel = (bytes) => {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
        if (bytes < 1024) return `${bytes} B`
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    }

    const openImagePopover = useCallback(() => {
        if (!editor) return
        const isExisting = editor.isActive('resumeImage')
        const attrs = isExisting ? editor.getAttributes('resumeImage') : {}

        setLinkPopover(prev => ({ ...prev, isOpen: false }))
        setIsFontDropdownOpen(false)
        setIsFontSizeDropdownOpen(false)
        setIsHeadingDropdownOpen(false)
        setIsListDropdownOpen(false)
        setIsAlignDropdownOpen(false)

        setImagePopover(prev => ({
            ...prev,
            isOpen: !prev.isOpen,
            url: attrs.src || '',
            shape: attrs.shape || prev.shape || 'rounded',
            align: attrs.align || prev.align || 'inline',
            size: Number(attrs.size) || prev.size || 104,
            isExisting,
            error: '',
        }))
    }, [editor])

    const insertOrUpdatePhotoNode = useCallback(({ src, shape, align, size }) => {
        if (!editor || !src) return
        const attrs = {
            src,
            alt: 'Profile Photo',
            shape: shape || 'rounded',
            align: align || 'inline',
            size: Number(size) || 104,
        }

        if (editor.isActive('resumeImage')) {
            editor.chain().focus().updateAttributes('resumeImage', attrs).run()
        } else {
            const shouldPlaceAtTop = !editor.isFocused
            if (shouldPlaceAtTop) {
                const targetPos = editor.state.doc.content.size >= 1 ? 1 : 0
                editor.chain().focus().insertContentAt(targetPos, { type: 'resumeImage', attrs }).run()
            } else {
                editor.chain().focus().insertContent({ type: 'resumeImage', attrs }).run()
            }
        }
        onChange?.(editor.getHTML())
    }, [editor, onChange])

    const handlePhotoOptionChange = useCallback((field, value) => {
        setImagePopover(prev => {
            const next = { ...prev, [field]: value }
            if (editor?.isActive('resumeImage')) {
                editor.chain().focus().updateAttributes('resumeImage', { [field]: value }).run()
                onChange?.(editor.getHTML())
            }
            return next
        })
    }, [editor, onChange])

    const handlePhotoFileChange = useCallback(async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return

        setImagePopover(prev => ({ ...prev, uploading: true, error: '', compressionNote: '' }))

        try {
            const res = await uploadResumePhoto(file, interviewId)
            const imageUrl = res?.imageUrl
            if (!imageUrl) {
                throw new Error('Server did not return an image URL.')
            }

            const origLabel = formatBytesLabel(res.originalBytes)
            const compLabel = formatBytesLabel(res.compressedBytes)
            const pct = typeof res.savedPercent === 'number' ? res.savedPercent : 0
            const note = `Stored on Supabase: ${origLabel} -> ${compLabel} (${pct}% compressed)`

            setImagePopover(prev => {
                insertOrUpdatePhotoNode({
                    src: imageUrl,
                    shape: prev.shape,
                    align: prev.align,
                    size: prev.size,
                })
                return {
                    ...prev,
                    url: imageUrl,
                    uploading: false,
                    isExisting: true,
                    isOpen: false,
                    compressionNote: note,
                    error: '',
                }
            })
        } catch (err) {
            const msg = err?.response?.data?.message || err?.message || 'Photo upload failed.'
            setImagePopover(prev => ({ ...prev, uploading: false, error: msg }))
        }
    }, [interviewId, insertOrUpdatePhotoNode])

    const handleApplyImageUrl = useCallback((e) => {
        e.preventDefault()
        const raw = (imagePopover.url || '').trim()
        if (!raw) return
        if (!/^https?:\/\//i.test(raw)) {
            setImagePopover(prev => ({ ...prev, error: 'Please enter a valid http:// or https:// image URL or upload a file.' }))
            return
        }

        insertOrUpdatePhotoNode({
            src: raw,
            shape: imagePopover.shape,
            align: imagePopover.align,
            size: imagePopover.size,
        })
        setImagePopover(prev => ({ ...prev, isOpen: false, isExisting: true, error: '' }))
    }, [imagePopover, insertOrUpdatePhotoNode])

    const handleRemoveImage = useCallback(() => {
        if (!editor) return
        if (editor.isActive('resumeImage')) {
            editor.chain().focus().deleteSelection().run()
            onChange?.(editor.getHTML())
        }
        setImagePopover(prev => ({ ...prev, isOpen: false, isExisting: false, url: '', compressionNote: '', error: '' }))
    }, [editor, onChange])

    // ── Paint Format (Copy formatting) handlers ───────────────────────────
    const copyCurrentFormat = useCallback(() => {
        if (!editor) return null
        const textStyle = editor.getAttributes('textStyle') || {}
        const highlightAttr = editor.getAttributes('highlight') || {}
        const headingLevel = [1, 2, 3].find(level => editor.isActive('heading', { level })) || 0

        return {
            bold: editor.isActive('bold'),
            italic: editor.isActive('italic'),
            underline: editor.isActive('underline'),
            strike: editor.isActive('strike'),
            fontFamily: textStyle.fontFamily || null,
            fontSize: textStyle.fontSize || null,
            color: textStyle.color || null,
            highlight: highlightAttr.color || (editor.isActive('highlight') ? '#fef08a' : null),
            textAlign: ['left', 'center', 'right', 'justify'].find(align => editor.isActive({ textAlign: align })) || 'left',
            headingLevel: headingLevel,
            isParagraph: editor.isActive('paragraph'),
        }
    }, [editor])

    const applyFormatToSelection = useCallback((format) => {
        if (!editor || !format) return
        let chain = editor.chain().focus()

        // 1. Font Family
        if (format.fontFamily) {
            chain = chain.setFontFamily(format.fontFamily)
        }

        // 2. Font Size
        if (format.fontSize) {
            chain = chain.setFontSize(format.fontSize)
        }

        // 3. Text Color
        if (format.color) {
            chain = chain.setColor(format.color)
        } else {
            chain = chain.unsetColor()
        }

        // 4. Highlight
        if (format.highlight) {
            chain = chain.setHighlight({ color: format.highlight })
        } else {
            chain = chain.unsetHighlight()
        }

        // 5. Basic Marks: Bold, Italic, Underline, Strike
        if (format.bold) {
            if (!editor.isActive('bold')) chain = chain.setBold()
        } else {
            if (editor.isActive('bold')) chain = chain.unsetBold()
        }

        if (format.italic) {
            if (!editor.isActive('italic')) chain = chain.setItalic()
        } else {
            if (editor.isActive('italic')) chain = chain.unsetItalic()
        }

        if (format.underline) {
            if (!editor.isActive('underline')) chain = chain.setUnderline()
        } else {
            if (editor.isActive('underline')) chain = chain.unsetUnderline()
        }

        if (format.strike) {
            if (!editor.isActive('strike')) chain = chain.setStrike()
        } else {
            if (editor.isActive('strike')) chain = chain.unsetStrike()
        }

        // 6. Text Alignment
        if (format.textAlign) {
            chain = chain.setTextAlign(format.textAlign)
        }

        // 7. Heading or Paragraph level
        if (format.headingLevel && format.headingLevel > 0) {
            chain = chain.setHeading({ level: format.headingLevel })
        } else if (format.isParagraph) {
            chain = chain.setParagraph()
        }

        chain.run()
        onChange?.(editor.getHTML())
    }, [editor, onChange])

    applyFormatRef.current = applyFormatToSelection

    const handlePaintFormatClick = useCallback(() => {
        if (paintFormat) {
            setPaintFormat(null)
            setIsPaintFormatLocked(false)
        } else {
            const format = copyCurrentFormat()
            if (format) {
                setPaintFormat(format)
                setIsPaintFormatLocked(false)
            }
        }
    }, [paintFormat, copyCurrentFormat])

    const handlePaintFormatDoubleClick = useCallback(() => {
        const format = copyCurrentFormat()
        if (format) {
            setPaintFormat(format)
            setIsPaintFormatLocked(true)
        }
    }, [copyCurrentFormat])

    // ── Text & Highlight Color Handlers & Active State ────────────────────
    const activeTextColor = editor?.getAttributes('textStyle').color || lastTextColor || '#1e293b'
    const activeHighlightColor = editor?.getAttributes('highlight').color || lastHighlightColor || '#fef08a'

    const handleTextColorChange = useCallback((e) => {
        const newColor = e.target.value
        if (!editor || !newColor) return
        editor.chain().focus().setColor(newColor).run()
        setLastTextColor(newColor)
        onChange?.(editor.getHTML())
    }, [editor, onChange])

    const handleHighlightColorChange = useCallback((e) => {
        const newColor = e.target.value
        if (!editor || !newColor) return
        editor.chain().focus().setHighlight({ color: newColor }).run()
        setLastHighlightColor(newColor)
        onChange?.(editor.getHTML())
    }, [editor, onChange])

    // ── Speech Synthesis & "Listen to this tab" state ─────────────────────────
    const [audioState, setAudioState] = useState({
        isPlaying: false,
        isPaused: false,
        rate: 1.0,
        showControls: false,
    })
    const synthUtteranceRef = useRef(null)

    // Cancel ongoing speech when component unmounts
    useEffect(() => {
        return () => {
            if (typeof window !== 'undefined' && window.speechSynthesis) {
                window.speechSynthesis.cancel()
            }
        }
    }, [])

    // Helper to get natural, professional reading text with cleaned symbols & pauses
    const getReadingText = useCallback(() => {
        if (!editor) return ''
        const { from, to } = editor.state.selection
        let rawText = ''
        const selected = editor.state.doc.textBetween(from, to, ' ').trim()
        if (selected && selected.length > 3) {
            rawText = selected
        } else {
            const html = editor.getHTML()
            if (!html) return ''

            const temp = document.createElement('div')
            temp.innerHTML = html

            // Ensure natural pauses between blocks and headings
            const blocks = temp.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote, tr')
            blocks.forEach(el => {
                const text = el.innerText.trim()
                if (text && !/[.!?:]$/.test(text)) {
                    el.innerText = text + '. '
                }
            })

            rawText = temp.innerText || temp.textContent || ''
        }

        // Clean & polish symbols for natural professional human speech
        return rawText
            .replace(/\bC\+\+/gi, 'C plus plus')
            .replace(/\bC#/gi, 'C sharp')
            .replace(/\bTCP\/IP\b/gi, 'TCP, IP')
            .replace(/([a-zA-Z0-9]+)\/([a-zA-Z0-9]+)/g, '$1 and $2') // Linux/Unix -> Linux and Unix
            .replace(/^[•\-\*\·▪▫–—\d\.]+\s*/gm, '') // Remove bullet glyphs
            .replace(/[•\·▪▫–—]/g, ', ')
            .replace(/\s+/g, ' ')
            .trim()
    }, [editor])

    const getBestVoice = useCallback(() => {
        if (typeof window === 'undefined' || !window.speechSynthesis) return null
        const voices = window.speechSynthesis.getVoices() || []
        const naturalVoices = voices.filter(v => (v.lang.startsWith('en') || v.lang.includes('EN')))
        return naturalVoices.find(v => v.name.includes('Natural') || v.name.includes('Neural') || v.name.includes('Online (Natural)'))
            || naturalVoices.find(v => v.name.includes('Google') || v.name.includes('Jenny') || v.name.includes('Guy') || v.name.includes('Andrew') || v.name.includes('Aria') || v.name.includes('Christopher'))
            || naturalVoices.find(v => v.name.includes('Samantha') || v.name.includes('Zira') || v.name.includes('David'))
            || naturalVoices[0]
            || null
    }, [])

    const handleStartSpeech = useCallback((rateOverride = null) => {
        if (typeof window === 'undefined' || !window.speechSynthesis) {
            alert('Speech synthesis is not supported in this browser.')
            return
        }

        const textToRead = getReadingText()
        if (!textToRead) {
            return
        }

        window.speechSynthesis.cancel()

        const utterance = new SpeechSynthesisUtterance(textToRead)
        const currentRate = rateOverride !== null ? rateOverride : audioState.rate
        utterance.rate = currentRate
        utterance.pitch = 1.0

        const preferredVoice = getBestVoice()
        if (preferredVoice) {
            utterance.voice = preferredVoice
        }

        utterance.onstart = () => {
            setAudioState(prev => ({ ...prev, isPlaying: true, isPaused: false, showControls: true }))
        }

        utterance.onend = () => {
            setAudioState(prev => ({ ...prev, isPlaying: false, isPaused: false, showControls: false }))
        }

        utterance.onerror = (e) => {
            console.warn('Speech synthesis ended/interrupted:', e)
            setAudioState(prev => ({ ...prev, isPlaying: false, isPaused: false }))
        }

        utterance.onpause = () => {
            setAudioState(prev => ({ ...prev, isPaused: true }))
        }

        utterance.onresume = () => {
            setAudioState(prev => ({ ...prev, isPaused: false }))
        }

        synthUtteranceRef.current = utterance
        window.speechSynthesis.speak(utterance)
    }, [getReadingText, getBestVoice, audioState.rate])

    const handleToggleListen = useCallback(() => {
        if (typeof window === 'undefined' || !window.speechSynthesis) return

        if (audioState.isPlaying) {
            if (audioState.isPaused) {
                window.speechSynthesis.resume()
                setAudioState(prev => ({ ...prev, isPaused: false, showControls: true }))
            } else {
                window.speechSynthesis.pause()
                setAudioState(prev => ({ ...prev, isPaused: true, showControls: true }))
            }
        } else {
            handleStartSpeech()
        }
    }, [audioState.isPlaying, audioState.isPaused, handleStartSpeech])

    const handleResumeSpeech = useCallback(() => {
        if (typeof window === 'undefined' || !window.speechSynthesis) return
        window.speechSynthesis.resume()
        setAudioState(prev => ({ ...prev, isPaused: false }))
    }, [])

    const handlePauseSpeech = useCallback(() => {
        if (typeof window === 'undefined' || !window.speechSynthesis) return
        window.speechSynthesis.pause()
        setAudioState(prev => ({ ...prev, isPaused: true }))
    }, [])

    const handleStopSpeech = useCallback(() => {
        if (typeof window === 'undefined' || !window.speechSynthesis) return
        window.speechSynthesis.cancel()
        setAudioState(prev => ({ ...prev, isPlaying: false, isPaused: false, showControls: false }))
    }, [])

    const handleChangeSpeed = useCallback((newRate) => {
        setAudioState(prev => ({ ...prev, rate: newRate }))
        if (audioState.isPlaying) {
            handleStartSpeech(newRate)
        }
    }, [audioState.isPlaying, handleStartSpeech])

    if (!editor) return null

    return (
        <div className={`tiptap-editor-root ${paintFormat ? 'paint-format-mode' : ''}`}>
            {/* ── Formatting Toolbar ── */}
            <div className="tiptap-toolbar" role="toolbar" aria-label="Text formatting">
                {/* History */}
                <ToolBtn onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()} title="Undo (Ctrl+Z)">
                    <Undo size={14} />
                </ToolBtn>
                <ToolBtn onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()} title="Redo (Ctrl+Y)">
                    <Redo size={14} />
                </ToolBtn>
                <ToolBtn
                    onClick={handlePaintFormatClick}
                    onDoubleClick={handlePaintFormatDoubleClick}
                    active={Boolean(paintFormat)}
                    className={paintFormat ? 'paint-format-active' : ''}
                    title={
                        isPaintFormatLocked
                            ? "Paint format locked (Click or Esc to exit)"
                            : paintFormat
                            ? "Paint format active (Click text/selection to apply, double-click for persistent mode)"
                            : "Paint format (Copy formatting: click to copy, double-click for persistent)"
                    }
                >
                    <PaintRoller size={14} />
                </ToolBtn>

                <Divider />

                {/* ── Google Docs Font Family Dropdown ── */}
                <div className="tiptap-font-dropdown-wrap" ref={fontDropdownRef}>
                    <button
                        type="button"
                        className={`tiptap-font-picker-btn ${isFontDropdownOpen ? 'open' : ''}`}
                        onClick={() => {
                            setIsFontDropdownOpen(!isFontDropdownOpen)
                            setIsFontSizeDropdownOpen(false)
                            setIsHeadingDropdownOpen(false)
                            setIsListDropdownOpen(false)
                            setIsAlignDropdownOpen(false)
                        }}
                        title="Font Family"
                    >
                        <span className="font-current-name" style={{ fontFamily: activeFontObj.value }}>
                            {activeFontObj.name}
                        </span>
                        <ChevronDown size={13} className="font-chevron" />
                    </button>

                    {isFontDropdownOpen && (
                        <div className="tiptap-font-menu" role="menu">
                            <div className="font-menu-header">Fonts</div>
                            <div className="font-menu-list">
                                {FONT_OPTIONS.map((font) => {
                                    const isSelected = activeFontObj.name === font.name
                                    return (
                                        <button
                                            key={font.name}
                                            type="button"
                                            className={`font-menu-item ${isSelected ? 'selected' : ''}`}
                                            onClick={() => handleSelectFont(font)}
                                        >
                                            <span className="font-preview-name" style={{ fontFamily: font.value }}>
                                                {font.name}
                                            </span>
                                            {isSelected && <Check size={14} className="font-check-icon" />}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* ── 3rd Dropdown: Font Size Dropdown ── */}
                <div className="tiptap-font-dropdown-wrap tiptap-fontsize-dropdown-wrap" ref={fontSizeDropdownRef}>
                    <button
                        type="button"
                        className={`tiptap-font-picker-btn tiptap-size-picker-btn ${isFontSizeDropdownOpen ? 'open' : ''}`}
                        onClick={() => {
                            setIsFontSizeDropdownOpen(!isFontSizeDropdownOpen)
                            setIsFontDropdownOpen(false)
                            setIsHeadingDropdownOpen(false)
                            setIsListDropdownOpen(false)
                            setIsAlignDropdownOpen(false)
                        }}
                        title="Font Size"
                    >
                        <span className="font-size-current-val">
                            {activeFontSizeObj.label}
                        </span>
                        <ChevronDown size={12} className="font-chevron" />
                    </button>

                    {isFontSizeDropdownOpen && (
                        <div className="tiptap-font-menu tiptap-size-menu" role="menu">
                            <div className="font-menu-header">Font Size</div>
                            <div className="font-menu-list">
                                {FONT_SIZE_OPTIONS.map((size) => {
                                    const isSelected = activeFontSizeObj.value === size.value || activeFontSizeObj.label === size.label
                                    return (
                                        <button
                                            key={size.value}
                                            type="button"
                                            className={`font-menu-item size-menu-item ${isSelected ? 'selected' : ''}`}
                                            onClick={() => handleSelectFontSize(size)}
                                        >
                                            <span className="font-size-label">{size.label}</span>
                                            {isSelected && <Check size={14} className="font-check-icon" />}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    )}
                </div>

                <Divider />

                {/* ── 1st Dropdown: Headings / Text Styles Dropdown ── */}
                <div className="tiptap-font-dropdown-wrap tiptap-heading-dropdown-wrap" ref={headingDropdownRef}>
                    <button
                        type="button"
                        className={`tiptap-font-picker-btn tiptap-heading-picker-btn ${isHeadingDropdownOpen ? 'open' : ''} ${activeHeading.level > 0 ? 'is-active' : ''}`}
                        onClick={() => {
                            setIsHeadingDropdownOpen(!isHeadingDropdownOpen)
                            setIsFontDropdownOpen(false)
                            setIsFontSizeDropdownOpen(false)
                            setIsListDropdownOpen(false)
                            setIsAlignDropdownOpen(false)
                        }}
                        title="Text Style / Heading"
                    >
                        <span className="heading-current-label">
                            {activeHeading.label}
                        </span>
                        <ChevronDown size={12} className="font-chevron" />
                    </button>

                    {isHeadingDropdownOpen && (
                        <div className="tiptap-font-menu tiptap-heading-menu" role="menu">
                            <div className="font-menu-header">Styles</div>
                            <div className="font-menu-list">
                                {HEADING_OPTIONS.map((heading) => {
                                    const isSelected = activeHeading.level === heading.level
                                    return (
                                        <button
                                            key={heading.label}
                                            type="button"
                                            className={`font-menu-item heading-menu-item heading-level-${heading.level} ${isSelected ? 'selected' : ''}`}
                                            onClick={() => handleSelectHeading(heading)}
                                        >
                                            <span className="heading-preview-text">
                                                {heading.label}
                                            </span>
                                            {isSelected && <Check size={14} className="font-check-icon" />}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    )}
                </div>

                <Divider />

                {/* Inline Formatting */}
                <ToolBtn onClick={() => editor.chain().focus().toggleBold().run()} active={editor.isActive('bold')} title="Bold (Ctrl+B)">
                    <Bold size={14} />
                </ToolBtn>
                <ToolBtn onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive('italic')} title="Italic (Ctrl+I)">
                    <Italic size={14} />
                </ToolBtn>
                <ToolBtn onClick={() => editor.chain().focus().toggleUnderline().run()} active={editor.isActive('underline')} title="Underline (Ctrl+U)">
                    <UnderlineIcon size={14} />
                </ToolBtn>
                <ToolBtn onClick={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive('strike')} title="Strikethrough">
                    <Strikethrough size={14} />
                </ToolBtn>

                <Divider />

                {/* ── 2nd Dropdown: Lists & Blocks Dropdown ── */}
                <div className="tiptap-font-dropdown-wrap tiptap-list-dropdown-wrap" ref={listDropdownRef}>
                    <button
                        type="button"
                        className={`tiptap-font-picker-btn tiptap-list-picker-btn ${isListDropdownOpen ? 'open' : ''} ${isAnyListActive ? 'is-active' : ''}`}
                        onClick={() => {
                            setIsListDropdownOpen(!isListDropdownOpen)
                            setIsFontDropdownOpen(false)
                            setIsFontSizeDropdownOpen(false)
                            setIsHeadingDropdownOpen(false)
                            setIsAlignDropdownOpen(false)
                        }}
                        title="Lists & Blocks"
                    >
                        <span className="list-current-icon">
                            {getActiveListIcon()}
                        </span>
                        <ChevronDown size={11} className="font-chevron" />
                    </button>

                    {isListDropdownOpen && (
                        <div className="tiptap-font-menu tiptap-list-menu" role="menu">
                            <div className="font-menu-header">Lists & Blocks</div>
                            <div className="font-menu-list">
                                <button
                                    type="button"
                                    className={`font-menu-item list-menu-item ${editor.isActive('bulletList') ? 'selected' : ''}`}
                                    onClick={() => {
                                        editor.chain().focus().toggleBulletList().run()
                                        setIsListDropdownOpen(false)
                                    }}
                                >
                                    <div className="item-label-with-icon">
                                        <List size={14} className="item-menu-icon" />
                                        <span>Bullet list</span>
                                    </div>
                                    {editor.isActive('bulletList') && <Check size={14} className="font-check-icon" />}
                                </button>

                                <button
                                    type="button"
                                    className={`font-menu-item list-menu-item ${editor.isActive('orderedList') ? 'selected' : ''}`}
                                    onClick={() => {
                                        editor.chain().focus().toggleOrderedList().run()
                                        setIsListDropdownOpen(false)
                                    }}
                                >
                                    <div className="item-label-with-icon">
                                        <ListOrdered size={14} className="item-menu-icon" />
                                        <span>Numbered list</span>
                                    </div>
                                    {editor.isActive('orderedList') && <Check size={14} className="font-check-icon" />}
                                </button>

                                <button
                                    type="button"
                                    className={`font-menu-item list-menu-item ${editor.isActive('blockquote') ? 'selected' : ''}`}
                                    onClick={() => {
                                        editor.chain().focus().toggleBlockquote().run()
                                        setIsListDropdownOpen(false)
                                    }}
                                >
                                    <div className="item-label-with-icon">
                                        <Quote size={14} className="item-menu-icon" />
                                        <span>Blockquote</span>
                                    </div>
                                    {editor.isActive('blockquote') && <Check size={14} className="font-check-icon" />}
                                </button>

                                <button
                                    type="button"
                                    className="font-menu-item list-menu-item"
                                    onClick={() => {
                                        editor.chain().focus().setHorizontalRule().run()
                                        setIsListDropdownOpen(false)
                                    }}
                                >
                                    <div className="item-label-with-icon">
                                        <Minus size={14} className="item-menu-icon" />
                                        <span>Horizontal line</span>
                                    </div>
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                <Divider />

                {/* Alignment Dropdown */}
                <div className="tiptap-font-dropdown-wrap tiptap-list-dropdown-wrap" ref={alignDropdownRef}>
                    <button
                        type="button"
                        className={`tiptap-font-picker-btn tiptap-list-picker-btn ${isAlignDropdownOpen ? 'open' : ''} ${isNonDefaultAlignActive ? 'is-active' : ''}`}
                        onClick={() => {
                            setIsAlignDropdownOpen(!isAlignDropdownOpen)
                            setIsFontDropdownOpen(false)
                            setIsFontSizeDropdownOpen(false)
                            setIsHeadingDropdownOpen(false)
                            setIsListDropdownOpen(false)
                        }}
                        title={`Text Alignment (${activeAlign.label})`}
                        aria-expanded={isAlignDropdownOpen}
                        aria-haspopup="menu"
                    >
                        <span className="list-current-icon">
                            <ActiveAlignIcon size={14} />
                        </span>
                        <ChevronDown size={11} className="font-chevron" />
                    </button>

                    {isAlignDropdownOpen && (
                        <div className="tiptap-font-menu tiptap-list-menu" role="menu">
                            <div className="font-menu-header">Alignment</div>
                            <div className="font-menu-list">
                                {ALIGN_OPTIONS.map(({ value, label, Icon }) => {
                                    const isSelected = editor.isActive({ textAlign: value }) || (value === 'left' && !isNonDefaultAlignActive)
                                    return (
                                        <button
                                            key={value}
                                            type="button"
                                            className={`font-menu-item list-menu-item ${isSelected ? 'selected' : ''}`}
                                            onClick={() => {
                                                editor.chain().focus().setTextAlign(value).run()
                                                setIsAlignDropdownOpen(false)
                                            }}
                                        >
                                            <div className="item-label-with-icon">
                                                <Icon size={14} className="item-menu-icon" />
                                                <span>{label}</span>
                                            </div>
                                            {isSelected && <Check size={14} className="font-check-icon" />}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    )}
                </div>

                <Divider />

                {/* ── Interactive Google Docs Link Button ── */}
                <div style={{ position: 'relative' }}>
                    <ToolBtn
                        onClick={openLinkPopover}
                        active={editor.isActive('link') || linkPopover.isOpen}
                        title="Insert or Edit Link (Ctrl+K)"
                        className="tiptap-link-trigger"
                    >
                        <LinkIcon size={14} />
                    </ToolBtn>

                    {/* ── Google Docs Floating Link Popover ── */}
                    {linkPopover.isOpen && (
                        <div className="tiptap-link-popover" ref={linkPopoverRef}>
                            <div className="link-popover-header">
                                <span className="popover-title">
                                    {linkPopover.isExisting ? 'Edit link' : 'Insert link'}
                                </span>
                                <button
                                    type="button"
                                    className="popover-close-btn"
                                    onClick={() => setLinkPopover(prev => ({ ...prev, isOpen: false }))}
                                >
                                    <X size={14} />
                                </button>
                            </div>

                            <form onSubmit={handleApplyLink} className="link-popover-body">
                                <div className="link-field-group">
                                    <div className="link-input-wrap">
                                        <Type size={13} className="field-icon" />
                                        <input
                                            type="text"
                                            className="link-field-input"
                                            placeholder="Text label..."
                                            value={linkPopover.text}
                                            onChange={(e) => setLinkPopover(prev => ({ ...prev, text: e.target.value }))}
                                        />
                                    </div>
                                </div>

                                <div className="link-field-group">
                                    <div className="link-input-wrap">
                                        <Search size={13} className="field-icon" />
                                        <input
                                            ref={linkUrlInputRef}
                                            type="text"
                                            className="link-field-input"
                                            placeholder="Paste link or search (e.g. github.com)..."
                                            value={linkPopover.url}
                                            onChange={(e) => setLinkPopover(prev => ({ ...prev, url: e.target.value }))}
                                        />
                                    </div>
                                </div>

                                {linkPopover.url && (() => {
                                    const cleanUrl = linkPopover.url
                                        .replace(/^[\s\\"']+|[\s\\"']+$/g, '')
                                        .replace(/\\"/g, '')
                                        .replace(/\\'/g, '')
                                        .replace(/\\\\/g, '')
                                        .trim()
                                    const hrefUrl = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`
                                    return (
                                        <div className="link-preview-row">
                                            <a
                                                href={hrefUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="preview-anchor"
                                            >
                                                <ExternalLink size={12} />
                                                <span>{cleanUrl}</span>
                                            </a>
                                        </div>
                                    )
                                })()}

                                <div className="link-popover-actions">
                                    {linkPopover.isExisting && (
                                        <button
                                            type="button"
                                            className="btn-link-remove"
                                            onClick={handleRemoveLink}
                                            title="Remove Link"
                                        >
                                            <Trash2 size={13} />
                                            <span>Remove</span>
                                        </button>
                                    )}
                                    <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
                                        <button
                                            type="button"
                                            className="btn-link-cancel"
                                            onClick={() => setLinkPopover(prev => ({ ...prev, isOpen: false }))}
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="submit"
                                            className="btn-link-apply"
                                            disabled={!linkPopover.url.trim()}
                                        >
                                            Apply
                                        </button>
                                    </div>
                                </div>
                            </form>
                        </div>
                    )}
                </div>

                {/* ── Insert / Edit Profile Photo (Supabase Compressed Upload) ── */}
                <div className="tiptap-dropdown-wrap tiptap-link-wrap" ref={imagePopoverRef}>
                    <button
                        type="button"
                        className={`tiptap-toolbar-btn tiptap-image-trigger ${editor.isActive('resumeImage') || imagePopover.isOpen ? 'active' : ''}`}
                        onClick={openImagePopover}
                        title="Insert or edit photo (compressed & saved to Supabase)"
                        aria-label="Insert photo"
                    >
                        <ImagePlus size={14} />
                    </button>

                    <input
                        ref={photoFileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                        onChange={handlePhotoFileChange}
                        style={{ display: 'none' }}
                    />

                    {imagePopover.isOpen && (
                        <div className="tiptap-link-popover tiptap-image-popover" onMouseDown={(e) => e.stopPropagation()}>
                            <div className="link-popover-header">
                                <span className="popover-title">{imagePopover.isExisting ? 'Edit Photo' : 'Insert Photo'}</span>
                                <button
                                    type="button"
                                    className="popover-close-btn"
                                    onClick={() => setImagePopover(prev => ({ ...prev, isOpen: false }))}
                                    aria-label="Close photo dialog"
                                >
                                    <X size={13} />
                                </button>
                            </div>

                            <form onSubmit={handleApplyImageUrl} className="link-popover-body">
                                <button
                                    type="button"
                                    className="image-upload-dropzone"
                                    disabled={imagePopover.uploading}
                                    onClick={() => photoFileInputRef.current?.click()}
                                >
                                    {imagePopover.uploading ? (
                                        <>
                                            <Loader2 size={14} className="spin" />
                                            <span>Compressing &amp; uploading…</span>
                                        </>
                                    ) : (
                                        <>
                                            <Upload size={14} />
                                            <span>{imagePopover.isExisting ? 'Replace Photo from Device' : 'Upload Photo (Auto-Compressed WebP)'}</span>
                                        </>
                                    )}
                                </button>

                                {imagePopover.compressionNote && (
                                    <div className="image-compression-badge">{imagePopover.compressionNote}</div>
                                )}

                                {imagePopover.error && (
                                    <div className="image-error-badge">{imagePopover.error}</div>
                                )}

                                <div className="image-options-row">
                                    <span className="image-option-label">Shape</span>
                                    <div className="image-pill-group">
                                        {[
                                            { id: 'circle', label: 'Circle' },
                                            { id: 'rounded', label: 'Rounded' },
                                            { id: 'square', label: 'Square' },
                                        ].map(opt => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                className={`image-option-pill ${imagePopover.shape === opt.id ? 'active' : ''}`}
                                                onClick={() => handlePhotoOptionChange('shape', opt.id)}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="image-options-row">
                                    <span className="image-option-label">Align</span>
                                    <div className="image-pill-group">
                                        {[
                                            { id: 'inline', label: 'Inline' },
                                            { id: 'left', label: 'Left' },
                                            { id: 'center', label: 'Center' },
                                            { id: 'right', label: 'Right' },
                                        ].map(opt => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                className={`image-option-pill ${imagePopover.align === opt.id ? 'active' : ''}`}
                                                onClick={() => handlePhotoOptionChange('align', opt.id)}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="image-options-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '6px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span className="image-option-label">Size ({Number(imagePopover.size) || 104}px · {Math.max(5, Math.round((Number(imagePopover.size) || 104) / 4))}pt)</span>
                                        <div className="image-pill-group">
                                            {[
                                                { px: 44, label: 'XS' },
                                                { px: 80, label: 'S' },
                                                { px: 104, label: 'M' },
                                                { px: 144, label: 'L' },
                                            ].map(opt => (
                                                <button
                                                    key={opt.px}
                                                    type="button"
                                                    className={`image-option-pill ${Number(imagePopover.size) === opt.px ? 'active' : ''}`}
                                                    onClick={() => handlePhotoOptionChange('size', opt.px)}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <input
                                        type="range"
                                        min={20}
                                        max={240}
                                        step={2}
                                        value={Number(imagePopover.size) || 104}
                                        onChange={(e) => handlePhotoOptionChange('size', Number(e.target.value))}
                                        className="image-size-slider"
                                        aria-label="Photo pixel size"
                                    />
                                </div>

                                <div className="link-field-group">
                                    <div className="link-input-wrap">
                                        <ImagePlus size={13} className="field-icon" />
                                        <input
                                            type="text"
                                            className="link-field-input"
                                            placeholder="Or paste HTTPS image URL..."
                                            value={imagePopover.url}
                                            onChange={(e) => setImagePopover(prev => ({ ...prev, url: e.target.value, error: '' }))}
                                        />
                                    </div>
                                </div>

                                <div className="link-popover-actions">
                                    {imagePopover.isExisting && (
                                        <button
                                            type="button"
                                            className="btn-link-remove"
                                            onClick={handleRemoveImage}
                                            title="Remove Photo"
                                        >
                                            <Trash2 size={13} />
                                            <span>Remove</span>
                                        </button>
                                    )}
                                    <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
                                        <button
                                            type="button"
                                            className="btn-link-cancel"
                                            onClick={() => setImagePopover(prev => ({ ...prev, isOpen: false }))}
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="submit"
                                            className="btn-link-apply"
                                            disabled={!imagePopover.url.trim() || imagePopover.uploading}
                                        >
                                            Apply URL
                                        </button>
                                    </div>
                                </div>
                            </form>
                        </div>
                    )}
                </div>

                <Divider />

                {/* ── Dynamic Text Color Picker (with current/last color indicator bar) ── */}
                <div className="tiptap-color-btn-wrap" title={`Text color (${activeTextColor})`}>
                    <button
                        type="button"
                        className="tiptap-color-trigger-btn"
                        onClick={() => colorInputRef.current?.click()}
                        title={`Text color (${activeTextColor})`}
                        aria-label="Text color"
                    >
                        <span className="tiptap-color-icon-inner">
                            <span className="color-icon-letter">A</span>
                            <span
                                className="color-bar-indicator"
                                style={{ backgroundColor: activeTextColor }}
                            />
                        </span>
                    </button>
                    <input
                        ref={colorInputRef}
                        type="color"
                        className="tiptap-hidden-color-input"
                        value={toHexColor(activeTextColor)}
                        onChange={handleTextColorChange}
                        title="Choose text color"
                        aria-label="Choose text color"
                    />
                </div>

                {/* ── Dynamic Highlight Color Picker (with current/last color indicator bar) ── */}
                <div className="tiptap-color-btn-wrap" title={`Highlight color (${activeHighlightColor})`}>
                    <button
                        type="button"
                        className="tiptap-color-trigger-btn"
                        onClick={() => highlightInputRef.current?.click()}
                        title={`Highlight color (${activeHighlightColor})`}
                        aria-label="Highlight color"
                    >
                        <span className="tiptap-color-icon-inner">
                            <Highlighter size={14} />
                            <span
                                className="color-bar-indicator"
                                style={{ backgroundColor: activeHighlightColor }}
                            />
                        </span>
                    </button>
                    <input
                        ref={highlightInputRef}
                        type="color"
                        className="tiptap-hidden-color-input"
                        value={toHexColor(activeHighlightColor)}
                        onChange={handleHighlightColorChange}
                        title="Choose highlight color"
                        aria-label="Choose highlight color"
                    />
                </div>

                <Divider />

                {/* Clear formatting */}
                <ToolBtn
                    onClick={() => editor.chain().focus().clearNodes().unsetAllMarks().run()}
                    title="Clear Formatting"
                    className="tiptap-clear-btn"
                >
                    <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '-0.5px' }}>Tx</span>
                </ToolBtn>

                <Divider />

                {/* ── Listen to this tab (Text-to-Speech) ── */}
                <div className="tiptap-listen-wrap">
                    <button
                        type="button"
                        className={`tiptap-listen-btn ${audioState.isPlaying ? 'is-playing' : ''} ${audioState.isPaused ? 'is-paused' : ''}`}
                        onClick={handleToggleListen}
                        title={audioState.isPlaying ? (audioState.isPaused ? "Resume listening" : "Pause listening") : "Listen to this tab"}
                        aria-label="Listen to this tab"
                    >
                        {/* Google Docs style icon: circle with play triangle and sparkle ray */}
                        <span className="listen-icon-circle">
                            <svg className="listen-icon-svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="9" />
                                <polygon points="10 8 16 12 10 16 10 8" fill="currentColor" stroke="none" />
                                <path d="M19 5l1.5-1.5M19 9l2-0.5M15 5l0.5-2" strokeWidth="1.5" />
                            </svg>
                        </span>
                        <span className="listen-btn-label">Listen</span>
                        {audioState.isPlaying && !audioState.isPaused && (
                            <span className="listen-equalizer-bars">
                                <span className="eq-bar eq-1"></span>
                                <span className="eq-bar eq-2"></span>
                                <span className="eq-bar eq-3"></span>
                            </span>
                        )}
                    </button>
                </div>
            </div>

            {/* ── Floating Speech Audio Player ── */}
            {audioState.showControls && (
                <div className="tiptap-audio-player-bar">
                    <div className="audio-player-info">
                        <div className="audio-badge">
                            <Volume2 size={14} className={`audio-pulse-icon ${!audioState.isPaused ? 'animating' : ''}`} />
                            <span className="audio-title">Listening to Document</span>
                        </div>
                        {audioState.isPaused && <span className="audio-status-tag">Paused</span>}
                    </div>

                    <div className="audio-player-actions">
                        {/* Play / Pause */}
                        <button
                            type="button"
                            className="audio-control-btn play-pause-btn"
                            onClick={audioState.isPaused ? handleResumeSpeech : handlePauseSpeech}
                            title={audioState.isPaused ? "Resume" : "Pause"}
                        >
                            {audioState.isPaused ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />}
                            <span>{audioState.isPaused ? 'Resume' : 'Pause'}</span>
                        </button>

                        {/* Stop */}
                        <button
                            type="button"
                            className="audio-control-btn stop-btn"
                            onClick={handleStopSpeech}
                            title="Stop listening"
                        >
                            <Square size={12} fill="currentColor" />
                            <span>Stop</span>
                        </button>

                        {/* Speed Selector */}
                        <div className="audio-speed-selector" title="Reading speed">
                            {[0.75, 1.0, 1.25, 1.5].map((speed) => (
                                <button
                                    key={speed}
                                    type="button"
                                    className={`speed-pill ${audioState.rate === speed ? 'active' : ''}`}
                                    onClick={() => handleChangeSpeed(speed)}
                                >
                                    {speed}x
                                </button>
                            ))}
                        </div>

                        {/* Dismiss Bar */}
                        <button
                            type="button"
                            className="audio-control-btn close-btn"
                            onClick={() => setAudioState(prev => ({ ...prev, showControls: false }))}
                            title="Close player panel (audio continues in background)"
                        >
                            <X size={13} />
                        </button>
                    </div>
                </div>
            )}

            {/* ── A4 Editor Canvas ── */}
            <div className="tiptap-canvas-wrap" id="print-root" ref={canvasWrapRef}>
                <div
                    className="tiptap-a4-page"
                    data-template={templateId || 'default'}
                    ref={pageRef}
                    style={{ position: 'relative', zoom: pageScale }}
                >
                    {/* In-Place Contextual Diff Action Pill (Only where changes are applied) */}
                    {activeDiff && diffPillPos && (
                        <div
                            className="kivi-inline-diff-pill"
                            style={{
                                top: `${diffPillPos.top}px`,
                                left: `${diffPillPos.left}px`,
                            }}
                            role="toolbar"
                            aria-label="Diff actions"
                        >
                            <button
                                type="button"
                                className="diff-pill-btn diff-pill-reject"
                                onClick={handleRejectDiff}
                                title="Reject (✕)"
                                aria-label="Reject change"
                            >
                                <X size={13} strokeWidth={1.3} />
                            </button>
                            <div className="diff-pill-divider" />
                            <button
                                type="button"
                                className="diff-pill-btn diff-pill-accept"
                                onClick={handleAcceptDiff}
                                title="Accept (✓)"
                                aria-label="Accept change"
                            >
                                <Check size={13} strokeWidth={1.4} />
                            </button>
                        </div>
                    )}
                    <EditorContent editor={editor} />
                </div>
            </div>
        </div>
    )
})

export default ResumeEditor

