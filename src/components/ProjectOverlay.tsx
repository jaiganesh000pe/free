import { ArrowLeft, ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { WEBIFC_PROJECTS, WebifcProject } from '../data/projects';
import { getCardImage, warnCardImageOnce } from '../lib/cardImages';

interface ProjectOverlayProps {
  project: WebifcProject | null;
  onClose: () => void;
  onNavigate: (project: WebifcProject) => void;
}

export function ProjectOverlay({ project, onClose, onNavigate }: ProjectOverlayProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        const idx = WEBIFC_PROJECTS.findIndex((p) => p.id === project.id);
        if (idx >= 0 && idx < WEBIFC_PROJECTS.length - 1) {
          onNavigate(WEBIFC_PROJECTS[idx + 1]);
        }
      } else if (e.key === 'ArrowLeft') {
        const idx = WEBIFC_PROJECTS.findIndex((p) => p.id === project.id);
        if (idx > 0) {
          onNavigate(WEBIFC_PROJECTS[idx - 1]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [project, onClose, onNavigate]);

  if (!project) return null;

  const currentIdx = WEBIFC_PROJECTS.findIndex((p) => p.id === project.id);
  const prevProject = currentIdx > 0 ? WEBIFC_PROJECTS[currentIdx - 1] : null;
  const nextProject =
    currentIdx >= 0 && currentIdx < WEBIFC_PROJECTS.length - 1
      ? WEBIFC_PROJECTS[currentIdx + 1]
      : null;

  const activeSrc = getCardImage(project.slotIndex, project.categoryId);
  const showImage = Boolean(activeSrc) && !imgFailed;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-overlay-title"
      data-lenis-prevent
      className="fixed inset-0 z-50 overflow-y-auto bg-[#080809]/96 text-[#f4f1ea]"
    >
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col justify-between px-6 py-6 md:px-12 md:py-10">
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-white/12 pb-5">
          <div className="flex items-center gap-3 text-xs text-[#f4f1ea]/70">
            <span className="font-editorial text-lg italic text-[#f4f1ea]">WEBIFC</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{project.indexLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{project.category}</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close project view"
            className="flex h-10 items-center gap-2 border border-white/20 px-4 text-xs font-medium text-[#f4f1ea] transition-colors hover:bg-white hover:text-black focus-visible:outline-2 focus-visible:outline-[#f4f1ea]"
          >
            <span>Close</span>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Main 2-column showcase */}
        <div className="my-8 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-7">
            <div className="overflow-hidden border border-white/12 bg-[#111113]">
              {showImage ? (
                <img
                  src={activeSrc}
                  alt={`${project.title} preview crafted by WEBIFC`}
                  decoding="async"
                  onError={() => {
                    warnCardImageOnce('Project overlay card image failed to load:', activeSrc);
                    setImgFailed(true);
                  }}
                  className="aspect-video w-full object-contain"
                />
              ) : (
                <div
                  className="flex aspect-video w-full flex-col items-center justify-center p-8 text-center"
                  style={{ backgroundColor: project.fallbackColor }}
                >
                  <p className="font-editorial text-3xl text-[#f4f1ea]">{project.title}</p>
                  <p className="mt-2 text-xs text-[#f4f1ea]/60">{project.category}</p>
                </div>
              )}
            </div>

            {/* Key metrics strip */}
            <div className="mt-6 grid grid-cols-3 gap-4 border-t border-white/10 pt-5">
              {project.metrics.map((metric) => (
                <div key={metric.label}>
                  <p className="tabular-nums font-editorial text-2xl text-[#f4f1ea] md:text-3xl">
                    {metric.value}
                  </p>
                  <p className="mt-1 text-xs text-[#f4f1ea]/60">{metric.label}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col justify-between lg:col-span-5">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#f4f1ea]/65">
                <span>{project.client}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{project.year}</span>
              </div>

              <h2
                id="project-overlay-title"
                className="font-editorial mt-3 text-4xl leading-[1.05] font-normal tracking-tight text-[#f4f1ea] md:text-5xl"
              >
                {project.title}
              </h2>

              <p className="mt-5 text-sm leading-relaxed text-[#f4f1ea]/80 md:text-[15px]">
                {project.description}
              </p>

              <div className="mt-7 border-t border-white/10 pt-5">
                <h3 className="text-xs font-medium tracking-wide text-[#f4f1ea]/55">
                  Scope & Deliverables
                </h3>
                <ul className="mt-3 grid grid-cols-1 gap-2 text-sm text-[#f4f1ea]/85 sm:grid-cols-2">
                  {project.deliverables.map((item) => (
                    <li key={item} className="py-0.5">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 border-t border-white/10 pt-5">
                <h3 className="text-xs font-medium tracking-wide text-[#f4f1ea]/55">
                  Architecture Stack
                </h3>
                <p className="mt-2.5 text-sm text-[#f4f1ea]/80">
                  {project.stack.join(' · ')}
                </p>
              </div>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-white/10 pt-6">
              <a
                href={project.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center gap-2 bg-[#f4f1ea] px-6 text-xs font-semibold text-black transition-colors hover:bg-white"
              >
                <span>Open Project</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-11 items-center px-4 text-xs font-medium text-[#f4f1ea]/75 transition-colors hover:text-white"
              >
                Return to 3D gallery
              </button>
            </div>
          </div>
        </div>

        {/* Footer project pagination */}
        <div className="flex items-center justify-between border-t border-white/12 pt-5 text-xs text-[#f4f1ea]/75">
          {prevProject ? (
            <button
              type="button"
              onClick={() => onNavigate(prevProject)}
              className="editorial-link py-1.5 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{prevProject.title}</span>
            </button>
          ) : (
            <span />
          )}

          {nextProject ? (
            <button
              type="button"
              onClick={() => onNavigate(nextProject)}
              className="editorial-link py-1.5 hover:text-white"
            >
              <span>{nextProject.title}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : (
            <span />
          )}
        </div>
      </div>
    </div>
  );
}
