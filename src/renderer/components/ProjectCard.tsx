import type { ProcessStatus, ProjectRegistryEntry } from "../../shared/types";
import { getFrameworkBadge } from "../frameworkMeta";

interface ProjectCardProps {
  project: ProjectRegistryEntry;
  status: ProcessStatus;
  selected: boolean;
  onSelect: () => void;
  onTogglePin: () => void;
  /** quick start / stop from the list */
  onToggleRun?: () => void;
}

export function ProjectCard({ project, status, selected, onSelect, onTogglePin, onToggleRun }: ProjectCardProps) {
  const badge = getFrameworkBadge(project.frameworkId);

  return (
    <div className={`project-card ${selected ? "project-card-selected" : ""}`} onClick={onSelect}>
      <div className="project-card-top">
        <div className="project-badge" style={{ background: `${badge.color}22`, color: badge.color }}>
          {badge.label}
        </div>
        <button
          className={`pin-button ${project.pinned ? "pin-button-active" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
          }}
          title={project.pinned ? "Unpin" : "Pin"}
        >
          {project.pinned ? "★" : "☆"}
        </button>
      </div>

      {project.trust && project.trust !== "trusted" && (
        <span className="trust-chip" title="Commands have not been approved yet. Press Start to review them.">
          {project.trust === "changed" ? "Changed: review" : project.trust === "environments" ? "Review: existing environment" : "Needs review"}
        </span>
      )}
      <h3 className="project-card-name">{project.projectName}</h3>
      <p className="project-card-framework">{project.displayName}</p>
      <p className="project-card-path" title={project.projectPath}>
        {project.projectPath}
      </p>

      <div className="project-card-footer">
        <span className={`status-dot status-dot-${status}`} />
        <span className="project-card-status-label">{status}</span>
        {onToggleRun && (
          <button className="chip-button card-run" onClick={(e) => { e.stopPropagation(); onToggleRun(); }} title={status === "running" ? "Stop" : "Start"}>
            {status === "running" ? "■ Stop" : "▶ Start"}
          </button>
        )}
      </div>
    </div>
  );
}
