import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

export const TEMPLATE_STORAGE_KEY = "kivi_selected_template_id";
export const DEFAULT_TEMPLATE_ID = "default";

export const DEFAULT_RESUME_TEMPLATE = {
  id: DEFAULT_TEMPLATE_ID,
  title: "Default Template",
  value: "00",
  footer: "Classic ATS · Original Format",
  tag: "Default",
  description: "Preserves your classic single-column KIVI-AI ATS resume layout and existing saved resumes.",
  image: null,
  glow: "#7359ca",
  accent: "#9d86ec",
};

export const RESUME_TEMPLATES = [
  {
    id: "awesome-cv",
    title: "Awesome CV",
    value: "01",
    footer: "Executive · LaTeX Precision",
    tag: "Executive",
    description: "Sharp section dividers and bold leadership hierarchy built for senior engineering roles.",
    image: "/resumes/Awesome-CV.png",
    glow: "#8067d5",
    accent: "#a78bfa",
  },
  {
    id: "developer-cv",
    title: "Developer CV",
    value: "02",
    footer: "Full-Stack · Clean Hierarchy",
    tag: "Modern Tech",
    description: "Balanced skills matrix and crisp project highlights optimized for technical recruiters.",
    image: "/resumes/Developer CV.png",
    glow: "#6347bc",
    accent: "#c4b5fd",
  },
  {
    id: "header-banner",
    title: "Header Banner",
    value: "03",
    footer: "Two-Column · Senior Impact",
    tag: "Editorial",
    description: "Structured top identity banner paired with clean scannable two-column density.",
    image: "/resumes/Header Banner Two-Column.png",
    glow: "#7359ca",
    accent: "#9d86ec",
  },
  {
    id: "jakes-resume",
    title: "Jake's Resume",
    value: "04",
    footer: "ATS Gold Standard · SWE",
    tag: "ATS Favorite",
    description: "Single-column high-signal layout proven across FAANG and high-growth software loops.",
    image: "/resumes/Jake's Resume.png",
    glow: "#5b6ee1",
    accent: "#93c5fd",
  },
  {
    id: "timeline-cv",
    title: "Timeline CV",
    value: "05",
    footer: "Chronological · Career Arc",
    tag: "Progression",
    description: "Clean chronological timeline spotlighting growth, promotions, and architecture ownership.",
    image: "/resumes/Timeline.png",
    glow: "#8b5cf6",
    accent: "#ddd6fe",
  },
];

export const ALL_RESUME_TEMPLATES = [DEFAULT_RESUME_TEMPLATE, ...RESUME_TEMPLATES];

export function resolveTemplateId(templateId) {
  if (typeof templateId !== "string") return DEFAULT_TEMPLATE_ID;
  const normalized = templateId.trim().toLowerCase();
  return ALL_RESUME_TEMPLATES.some((t) => t.id === normalized)
    ? normalized
    : DEFAULT_TEMPLATE_ID;
}

export function getTemplateById(templateId) {
  const resolvedId = resolveTemplateId(templateId);
  return ALL_RESUME_TEMPLATES.find((t) => t.id === resolvedId) || DEFAULT_RESUME_TEMPLATE;
}

export function getReportTemplate(report) {
  return getTemplateById(report?.resumeTemplate);
}

const TemplateContext = createContext(null);

export function TemplateProvider({ children }) {
  const [selectedTemplateId, setSelectedTemplateIdState] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(TEMPLATE_STORAGE_KEY);
      if (saved) {
        return resolveTemplateId(saved);
      }
    }
    return DEFAULT_TEMPLATE_ID;
  });

  const setSelectedTemplateId = useCallback((id) => {
    const nextId = resolveTemplateId(id);
    setSelectedTemplateIdState(nextId);
    if (typeof window !== "undefined") {
      localStorage.setItem(TEMPLATE_STORAGE_KEY, nextId);
    }
  }, []);

  const selectDefaultTemplate = useCallback(() => {
    setSelectedTemplateId(DEFAULT_TEMPLATE_ID);
  }, [setSelectedTemplateId]);

  const selectedTemplateIndex = useMemo(() => {
    const idx = RESUME_TEMPLATES.findIndex((t) => t.id === selectedTemplateId);
    return idx >= 0 ? idx : 0;
  }, [selectedTemplateId]);

  const setSelectedTemplateByIndex = useCallback(
    (idx) => {
      const len = RESUME_TEMPLATES.length;
      const normalized = ((idx % len) + len) % len;
      setSelectedTemplateId(RESUME_TEMPLATES[normalized].id);
    },
    [setSelectedTemplateId]
  );

  const selectedTemplate = getTemplateById(selectedTemplateId);

  const value = useMemo(
    () => ({
      templates: RESUME_TEMPLATES,
      allTemplates: ALL_RESUME_TEMPLATES,
      defaultTemplate: DEFAULT_RESUME_TEMPLATE,
      selectedTemplateId,
      selectedTemplateIndex,
      selectedTemplate,
      setSelectedTemplateId,
      selectDefaultTemplate,
      setSelectedTemplateByIndex,
      resolveTemplateId,
      getTemplateById,
      getReportTemplate,
    }),
    [
      selectedTemplateId,
      selectedTemplateIndex,
      selectedTemplate,
      setSelectedTemplateId,
      selectDefaultTemplate,
      setSelectedTemplateByIndex,
    ]
  );

  return <TemplateContext.Provider value={value}>{children}</TemplateContext.Provider>;
}

export function useTemplate() {
  const ctx = useContext(TemplateContext);
  if (!ctx) {
    throw new Error("useTemplate must be used within a TemplateProvider");
  }
  return ctx;
}

export default TemplateContext;
